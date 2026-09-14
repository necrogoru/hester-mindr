import type { Task, TaskStatus } from "../domain/task.ts"
import type { ExecutionStatus, TaskExecution } from "../domain/execution.ts"
import type { AgentStatus } from "../domain/agent.ts"
import type { TaskRepository } from "../infrastructure/persistence/json-task-repository.ts"
import type { GitClient } from "../infrastructure/git/git-client.ts"
import type { HerdrClient } from "../infrastructure/herdr/herdr-client.ts"
import type { AgentAdapter } from "../infrastructure/agents/agent-adapter.ts"
import type { AppConfig } from "../config/config.ts"
import type { Logger } from "../infrastructure/logging/logger.ts"
import {
  buildAgentName,
  buildBranchName,
  buildTaskPrompt,
  buildWorktreePath,
} from "./prompt-builder.ts"

export class ExecutionError extends Error {
  constructor(
    message: string,
    readonly execution?: TaskExecution,
  ) {
    super(message)
    this.name = "ExecutionError"
  }
}

export class TaskNotFoundError extends Error {
  constructor(taskId: string) {
    super(`Task ${taskId} was not found.`)
    this.name = "TaskNotFoundError"
  }
}

export class ActiveExecutionError extends Error {
  constructor(taskId: string) {
    super(`Task ${taskId} already has an active execution.`)
    this.name = "ActiveExecutionError"
  }
}

export interface ExecutionServiceDeps {
  repository: TaskRepository
  git: GitClient
  herdr: HerdrClient
  agents: AgentAdapter
  config: AppConfig
  logger: Logger
  now?: () => Date
  createExecutionId?: () => string
}

export class ExecutionService {
  private readonly starting = new Set<string>()

  constructor(private readonly deps: ExecutionServiceDeps) {}

  isStarting(taskId: string): boolean {
    return this.starting.has(taskId)
  }

  getExecutionForTask(taskId: string): TaskExecution | undefined {
    return this.deps.repository.getLatestExecutionForTask(taskId)
  }

  getActiveExecution(taskId: string): TaskExecution | undefined {
    return this.deps.repository.getActiveExecutionForTask(taskId)
  }

  async start(taskId: string): Promise<TaskExecution> {
    if (this.starting.has(taskId)) {
      throw new ActiveExecutionError(taskId)
    }

    const task = this.deps.repository.getTask(taskId)
    if (!task) throw new TaskNotFoundError(taskId)

    if (this.deps.repository.getActiveExecutionForTask(taskId)) {
      throw new ActiveExecutionError(taskId)
    }

    this.starting.add(taskId)
    try {
      return await this.runStartTransaction(task)
    } finally {
      this.starting.delete(taskId)
    }
  }

  async retry(taskId: string): Promise<TaskExecution> {
    return this.start(taskId)
  }

  async open(taskId: string): Promise<void> {
    const execution = this.deps.repository.getLatestExecutionForTask(taskId)
    if (!execution || execution.workspaceId === "") {
      throw new ExecutionError(`Task ${taskId} has no workspace to open.`)
    }
    await this.deps.herdr.focusWorkspace(execution.workspaceId)
  }

  /**
   * Pulls the live Herdr agent status for a task and persists any meaningful
   * change. Returns the updated execution, or undefined when there is none.
   */
  async refresh(taskId: string): Promise<TaskExecution | undefined> {
    const execution = this.deps.repository.getActiveExecutionForTask(taskId)
    if (!execution) return undefined
    if (execution.workspaceId === "" || execution.agent.name === "") return execution

    let agentStatus: AgentStatus
    try {
      agentStatus = await this.deps.herdr.getAgentStatus(execution.agent.name)
    } catch (error) {
      this.deps.logger.error("agent.status.failed", this.fields(execution), error)
      return execution
    }

    const nextStatus = mapAgentStatus(agentStatus)
    if (nextStatus === execution.status) return execution

    const timestamp = this.nowIso()
    const updated: TaskExecution = { ...execution, status: nextStatus }
    if (nextStatus === "done" || nextStatus === "failed") {
      updated.completedAt = timestamp
    }
    await this.deps.repository.upsertExecution(updated)

    const task = this.deps.repository.getTask(taskId)
    if (task) {
      await this.deps.repository.upsertTask({
        ...task,
        status: taskStatusFromExecution(nextStatus),
        activeExecutionId: isTerminalExecution(nextStatus) ? undefined : updated.id,
        updatedAt: timestamp,
        completedAt: nextStatus === "done" ? timestamp : task.completedAt,
      })
    }

    this.deps.logger.info("execution.status.changed", {
      ...this.fields(updated),
      status: nextStatus,
      agentStatus,
    })
    return updated
  }

  async refreshAll(): Promise<void> {
    for (const execution of this.deps.repository.listExecutions()) {
      if (isTerminalExecution(execution.status)) continue
      if (execution.workspaceId === "") continue
      await this.refresh(execution.taskId)
    }
  }

  private async runStartTransaction(task: Task): Promise<TaskExecution> {
    const config = this.deps.config
    const executionId = this.deps.createExecutionId?.() ?? crypto.randomUUID()
    const suffix = shortSuffix(executionId)
    const timestamp = this.nowIso()

    const execution: TaskExecution = {
      id: executionId,
      taskId: task.id,
      status: "starting",
      branch: buildBranchName(task),
      worktreePath: buildWorktreePath(config.worktreeDirectory, task),
      workspaceId: "",
      paneId: "",
      agent: { kind: this.deps.agents.kind, name: buildAgentName(task, suffix) },
      createdAt: timestamp,
    }

    await this.deps.repository.upsertExecution(execution)
    await this.updateTaskState(task.id, {
      status: "running",
      activeExecutionId: execution.id,
    })

    const fields = this.fields(execution)

    try {
      this.deps.logger.info("execution.starting", fields)

      await this.deps.git.validateRepository(config.repository)
      this.deps.logger.info("repository.validated", fields)

      await this.deps.git.createWorktree({
        repository: config.repository,
        path: execution.worktreePath,
        branch: execution.branch,
        baseBranch: config.baseBranch,
      })
      this.deps.logger.info("worktree.created", fields)

      const workspace = await this.deps.herdr.createWorkspace({
        cwd: execution.worktreePath,
        label: `${task.id} ${task.title}`.trim(),
      })
      execution.workspaceId = workspace.workspaceId
      execution.paneId = workspace.rootPaneId
      await this.deps.repository.upsertExecution(execution)
      this.deps.logger.info("workspace.created", {
        ...fields,
        workspaceId: workspace.workspaceId,
        paneId: workspace.rootPaneId,
      })

      await this.deps.agents.start({
        name: execution.agent.name,
        kind: execution.agent.kind,
        paneId: workspace.rootPaneId,
        cwd: execution.worktreePath,
      })

      execution.startedAt = this.nowIso()
      await this.deps.repository.upsertExecution(execution)
      this.deps.logger.info("agent.started", fields)

      await this.deps.agents.prompt(execution.agent.name, buildTaskPrompt(task))
      this.deps.logger.info("agent.prompted", fields)

      execution.status = "running"
      await this.deps.repository.upsertExecution(execution)
      this.deps.logger.info("execution.running", fields)
      return execution
    } catch (error) {
      execution.status = "failed"
      execution.error = errorMessage(error)
      await this.deps.repository.upsertExecution(execution)
      await this.updateTaskState(task.id, {
        status: "failed",
        activeExecutionId: undefined,
      })
      this.deps.logger.error("execution.failed", fields, error)
      throw new ExecutionError(
        `Failed to start ${task.id}: ${execution.error}`,
        execution,
      )
    }
  }

  private async updateTaskState(
    taskId: string,
    patch: Partial<Pick<Task, "status" | "activeExecutionId">>,
  ): Promise<void> {
    const task = this.deps.repository.getTask(taskId)
    if (!task) return
    await this.deps.repository.upsertTask({
      ...task,
      ...patch,
      updatedAt: this.nowIso(),
    })
  }

  private fields(execution: TaskExecution): Record<string, unknown> {
    return {
      taskId: execution.taskId,
      executionId: execution.id,
      workspaceId: execution.workspaceId || undefined,
      agentName: execution.agent.name,
    }
  }

  private nowIso(): string {
    return (this.deps.now ?? (() => new Date()))().toISOString()
  }
}

export function mapAgentStatus(status: AgentStatus): ExecutionStatus {
  switch (status) {
    case "working":
      return "running"
    case "blocked":
      return "blocked"
    case "idle":
      return "idle"
    case "done":
      return "done"
    case "unknown":
      return "unknown"
  }
}

export function taskStatusFromExecution(status: ExecutionStatus): TaskStatus {
  switch (status) {
    case "blocked":
      return "blocked"
    case "done":
      return "done"
    case "failed":
      return "failed"
    case "starting":
    case "running":
    case "idle":
    case "unknown":
      return "running"
  }
}

function isTerminalExecution(status: ExecutionStatus): boolean {
  return status === "done" || status === "failed"
}

function shortSuffix(executionId: string): string {
  const cleaned = executionId.replace(/[^a-z0-9]/gi, "").toLowerCase()
  return cleaned.length >= 6 ? cleaned.slice(-6) : cleaned
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  return String(error)
}
