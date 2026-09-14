import { describe, expect, test } from "bun:test"
import {
  TaskNotFoundError,
  TaskService,
  TaskValidationError,
} from "../src/app/task-service.ts"
import type { TaskExecution } from "../src/domain/execution.ts"
import { InMemoryTaskRepository } from "./fakes.ts"

const FIXED_ISO = "2024-01-01T00:00:00.000Z"
const fixedNow = (): Date => new Date(FIXED_ISO)

function makeService(): { repository: InMemoryTaskRepository; service: TaskService } {
  const repository = new InMemoryTaskRepository()
  const service = new TaskService(repository, fixedNow)
  return { repository, service }
}

function makeExecution(
  taskId: string,
  overrides: Partial<TaskExecution> = {},
): TaskExecution {
  return {
    id: `exec-${taskId.toLowerCase()}`,
    taskId,
    status: "running",
    branch: `agent/${taskId.toLowerCase()}-x`,
    worktreePath: `/worktrees/${taskId.toLowerCase()}-x`,
    workspaceId: "ws-1",
    paneId: "pane-1",
    agent: { kind: "opencode", name: "agent-x" },
    createdAt: FIXED_ISO,
    ...overrides,
  }
}

describe("TaskService", () => {
  test("createTask allocates sequential TASK ids", async () => {
    const { service } = makeService()
    const first = await service.createTask({ title: "First", description: "one" })
    const second = await service.createTask({ title: "Second", description: "two" })

    expect(first.id).toBe("TASK-001")
    expect(second.id).toBe("TASK-002")
    expect(first.status).toBe("todo")
    expect(first.createdAt).toBe(FIXED_ISO)
    expect(first.updatedAt).toBe(FIXED_ISO)
    expect(first.activeExecutionId).toBeUndefined()
  })

  test("createTask trims input and rejects an empty title", async () => {
    const { service } = makeService()
    const task = await service.createTask({
      title: "  Trimmed  ",
      description: "  desc  ",
    })
    expect(task.title).toBe("Trimmed")
    expect(task.description).toBe("desc")

    await expect(
      service.createTask({ title: "   ", description: "x" }),
    ).rejects.toBeInstanceOf(TaskValidationError)
  })

  test("updateTask persists edits", async () => {
    const { repository, service } = makeService()
    const task = await service.createTask({ title: "Old", description: "old" })

    const updated = await service.updateTask(task.id, {
      title: "New",
      description: "new",
    })
    expect(updated.title).toBe("New")
    expect(updated.description).toBe("new")
    expect(updated.updatedAt).toBe(FIXED_ISO)
    expect(repository.getTask(task.id)?.title).toBe("New")

    await expect(
      service.updateTask("TASK-999", { title: "x", description: "" }),
    ).rejects.toBeInstanceOf(TaskNotFoundError)
  })

  test("deleteTask removes a task that never started", async () => {
    const { repository, service } = makeService()
    const task = await service.createTask({ title: "Delete me", description: "" })

    await service.deleteTask(task.id)
    expect(repository.getTask(task.id)).toBeUndefined()
    expect(repository.listTasks()).toHaveLength(0)

    await expect(service.deleteTask(task.id)).rejects.toBeInstanceOf(
      TaskNotFoundError,
    )
  })

  test("deleteTask rejects a task that has executions", async () => {
    const { repository, service } = makeService()
    const task = await service.createTask({ title: "Has run", description: "" })
    await repository.upsertExecution(makeExecution(task.id))

    await expect(service.deleteTask(task.id)).rejects.toBeInstanceOf(
      TaskValidationError,
    )
    expect(repository.getTask(task.id)).toBeDefined()
  })

  test("markDone sets completedAt and clears the active execution", async () => {
    const { repository, service } = makeService()
    const task = await service.createTask({ title: "Finish", description: "" })

    const done = await service.markDone(task.id)
    expect(done.status).toBe("done")
    expect(done.completedAt).toBe(FIXED_ISO)
    expect(done.activeExecutionId).toBeUndefined()
    expect(repository.getTask(task.id)?.status).toBe("done")
  })

  test("markDone rejects while an active execution exists", async () => {
    const { repository, service } = makeService()
    const task = await service.createTask({ title: "Active", description: "" })
    await repository.upsertExecution(makeExecution(task.id))

    await expect(service.markDone(task.id)).rejects.toBeInstanceOf(
      TaskValidationError,
    )
  })

  test("queries expose latest and active executions and execution existence", async () => {
    const { repository, service } = makeService()
    const task = await service.createTask({ title: "Queries", description: "" })

    expect(service.hasExecutions(task.id)).toBe(false)
    expect(service.getLatestExecution(task.id)).toBeUndefined()
    expect(service.getActiveExecution(task.id)).toBeUndefined()

    const active = makeExecution(task.id, {
      id: "exec-active",
      status: "running",
      createdAt: "2024-01-03T00:00:00.000Z",
    })
    const terminal = makeExecution(task.id, {
      id: "exec-done",
      status: "done",
      createdAt: "2024-01-04T00:00:00.000Z",
    })
    await repository.upsertExecution(active)
    await repository.upsertExecution(terminal)

    expect(service.hasExecutions(task.id)).toBe(true)
    expect(service.getLatestExecution(task.id)?.id).toBe("exec-done")
    expect(service.getActiveExecution(task.id)?.id).toBe("exec-active")
  })
})
