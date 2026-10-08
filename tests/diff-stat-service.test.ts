import { describe, expect, test } from "bun:test"
import { DiffStatService } from "../src/app/diff-stat-service.ts"
import type { DiffStat } from "../src/domain/diff-stat.ts"
import type { TaskExecution } from "../src/domain/execution.ts"
import type { Logger, LogFields } from "../src/infrastructure/logging/logger.ts"
import { FakeGitClient, InMemoryTaskRepository } from "./fakes.ts"

const FIXED_ISO = "2024-01-01T00:00:00.000Z"
const LATER_ISO = "2024-01-02T00:00:00.000Z"
const STAT: DiffStat = { files: 3, newFiles: 1, insertions: 120, deletions: 34 }

class RecordingLogger implements Logger {
  readonly errors: Array<{ operation: string; fields?: LogFields }> = []

  info(_operation: string, _fields?: LogFields): void {}

  error(operation: string, fields?: LogFields, _error?: unknown): void {
    this.errors.push({ operation, fields })
  }
}

function execution(
  repository: string,
  taskId: string,
  overrides: Partial<TaskExecution> = {},
): TaskExecution {
  return {
    id: `exec-${taskId}`,
    repository,
    taskId,
    status: "running",
    branch: `agent/${taskId.toLowerCase()}`,
    worktreePath: `${repository}/.herdr/worktrees/${taskId.toLowerCase()}`,
    workspaceId: "ws-1",
    paneId: "pane-1",
    agent: { kind: "claude", name: `claude-${taskId.toLowerCase()}` },
    createdAt: FIXED_ISO,
    ...overrides,
  }
}

async function setup() {
  const repository = new InMemoryTaskRepository()
  const git = new FakeGitClient()
  const logger = new RecordingLogger()
  const service = new DiffStatService({
    repository,
    git,
    config: { baseBranch: "main" },
    logger,
  })
  async function addTask(repositoryPath: string, id: string): Promise<void> {
    await repository.upsertTask({
      id,
      repository: repositoryPath,
      title: id,
      description: "",
      status: "in_progress",
      createdAt: FIXED_ISO,
      updatedAt: FIXED_ISO,
    })
  }
  return { repository, git, logger, service, addTask }
}

describe("DiffStatService", () => {
  test("collects the latest execution of each task against its project base branch", async () => {
    const { repository, git, service, addTask } = await setup()
    await repository.upsertProject({
      repository: "/repos/shop",
      name: "shop",
      baseBranch: "develop",
      createdAt: FIXED_ISO,
    })
    await addTask("/repos/shop", "TASK-001")
    await addTask("/repos/legacy", "TASK-001")
    const old = execution("/repos/shop", "TASK-001", {
      id: "exec-old",
      status: "failed",
      worktreePath: "/repos/shop/.herdr/worktrees/old",
    })
    const latest = execution("/repos/shop", "TASK-001", { id: "exec-new", createdAt: LATER_ISO })
    const legacy = execution("/repos/legacy", "TASK-001", { id: "exec-legacy" })
    await repository.upsertExecution(old)
    await repository.upsertExecution(latest)
    await repository.upsertExecution(legacy)
    git.diffStats.set(old.worktreePath, STAT)
    git.diffStats.set(latest.worktreePath, STAT)
    git.diffStats.set(legacy.worktreePath, { ...STAT, insertions: 7 })

    await service.refreshAll()

    expect(service.getDiffStat("exec-new")).toEqual({ ...STAT, baseBranch: "develop" })
    expect(service.getDiffStat("exec-legacy")).toEqual({
      ...STAT,
      insertions: 7,
      baseBranch: "main",
    })
    expect(service.getDiffStat("exec-old")).toBeUndefined()
    expect(git.getDiffStatCalls.map((call) => call.worktree)).not.toContain(old.worktreePath)
  })

  test("skips executions whose worktree was removed", async () => {
    const { repository, git, service, addTask } = await setup()
    await addTask("/repos/shop", "TASK-002")
    const removed = execution("/repos/shop", "TASK-002", {
      status: "cancelled",
      worktreeRemoved: true,
    })
    await repository.upsertExecution(removed)
    git.diffStats.set(removed.worktreePath, STAT)

    await service.refreshAll()

    expect(service.getDiffStat(removed.id)).toBeUndefined()
    expect(git.getDiffStatCalls).toHaveLength(0)
  })

  test("drops the stat once the worktree no longer exists", async () => {
    const { repository, git, service, addTask } = await setup()
    await addTask("/repos/shop", "TASK-003")
    const current = execution("/repos/shop", "TASK-003")
    await repository.upsertExecution(current)
    git.diffStats.set(current.worktreePath, STAT)
    await service.refreshAll()
    expect(service.getDiffStat(current.id)).toBeDefined()

    git.diffStats.delete(current.worktreePath)
    await service.refreshAll()

    expect(service.getDiffStat(current.id)).toBeUndefined()
  })

  test("keeps the last known stat when Git fails and logs the failure once", async () => {
    const { repository, git, logger, service, addTask } = await setup()
    await addTask("/repos/shop", "TASK-004")
    const current = execution("/repos/shop", "TASK-004")
    await repository.upsertExecution(current)
    git.diffStats.set(current.worktreePath, STAT)
    await service.refreshAll()

    git.diffStatErrors.set(current.worktreePath, new Error("merge-base failed"))
    await service.refreshAll()
    await service.refreshAll()

    expect(service.getDiffStat(current.id)).toEqual({ ...STAT, baseBranch: "main" })
    expect(logger.errors).toEqual([
      {
        operation: "diff-stat.failed",
        fields: { taskId: "TASK-004", executionId: current.id, repository: "/repos/shop" },
      },
    ])
  })

  test("shares one in-flight refresh between overlapping callers", async () => {
    const { repository, git, service, addTask } = await setup()
    await addTask("/repos/shop", "TASK-005")
    const current = execution("/repos/shop", "TASK-005")
    await repository.upsertExecution(current)
    git.diffStats.set(current.worktreePath, STAT)

    await Promise.all([service.refreshAll(), service.refreshAll()])

    expect(git.getDiffStatCalls).toHaveLength(1)
  })
})
