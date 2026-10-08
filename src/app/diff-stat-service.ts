import type { BranchDiffStat } from "../domain/diff-stat.ts"
import type { TaskExecution } from "../domain/execution.ts"
import type { TaskRepository } from "../infrastructure/persistence/json-task-repository.ts"
import type { GitClient } from "../infrastructure/git/git-client.ts"
import type { AppConfig } from "../config/config.ts"
import type { Logger } from "../infrastructure/logging/logger.ts"

export interface DiffStatServiceDeps {
  repository: TaskRepository
  git: GitClient
  config: Pick<AppConfig, "baseBranch">
  logger: Logger
}

/**
 * Tracks how far each task's worktree has diverged from its project base branch.
 * Stats live in memory only and are recomputed on every refresh.
 */
export class DiffStatService {
  private stats = new Map<string, BranchDiffStat>()
  private readonly failing = new Set<string>()
  private refreshing: Promise<void> | undefined

  constructor(private readonly deps: DiffStatServiceDeps) {}

  getDiffStat(executionId: string): BranchDiffStat | undefined {
    return this.stats.get(executionId)
  }

  refreshAll(): Promise<void> {
    this.refreshing ??= this.collect().finally(() => {
      this.refreshing = undefined
    })
    return this.refreshing
  }

  private async collect(): Promise<void> {
    const executions = this.deps.repository
      .listTasks()
      .map((task) => this.deps.repository.getLatestExecutionForTask(task.repository, task.id))
      .filter(
        (execution): execution is TaskExecution =>
          execution !== undefined &&
          execution.worktreeRemoved !== true &&
          execution.worktreePath !== "",
      )
    const entries = await Promise.all(executions.map((execution) => this.collectOne(execution)))
    this.stats = new Map(
      entries.filter((entry): entry is [string, BranchDiffStat] => entry !== undefined),
    )
  }

  private async collectOne(
    execution: TaskExecution,
  ): Promise<[string, BranchDiffStat] | undefined> {
    const baseBranch =
      this.deps.repository.getProject(execution.repository)?.baseBranch ??
      this.deps.config.baseBranch
    try {
      const stat = await this.deps.git.getDiffStat(execution.worktreePath, baseBranch)
      this.failing.delete(execution.id)
      return stat === undefined ? undefined : [execution.id, { ...stat, baseBranch }]
    } catch (error) {
      if (!this.failing.has(execution.id)) {
        this.failing.add(execution.id)
        this.deps.logger.error(
          "diff-stat.failed",
          {
            taskId: execution.taskId,
            executionId: execution.id,
            repository: execution.repository,
          },
          error,
        )
      }
      const previous = this.stats.get(execution.id)
      return previous === undefined ? undefined : [execution.id, previous]
    }
  }
}
