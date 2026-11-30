import { describe, expect, test } from "bun:test"
import {
  TaskNotFoundError,
  TaskService,
  TaskValidationError,
} from "../src/app/task-service.ts"
import type { AgentKind } from "../src/domain/agent.ts"
import type { TaskExecution } from "../src/domain/execution.ts"
import { TASK_STATUSES } from "../src/domain/task.ts"
import type { TaskImage } from "../src/domain/task-image.ts"
import { InMemoryTaskRepository } from "./fakes.ts"

const FIXED_ISO = "2024-01-01T00:00:00.000Z"
const fixedNow = (): Date => new Date(FIXED_ISO)

function makeService(): {
  repository: InMemoryTaskRepository
  service: TaskService
} {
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
    repository: "/repo",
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

function makeImage(overrides: Partial<TaskImage> = {}): TaskImage {
  return {
    id: "image-1",
    fileName: "shot.png",
    mimeType: "image/png",
    sizeBytes: 1024,
    path: "/state/attachments/repo/TASK-001/shot.png",
    source: "clipboard",
    addedAt: FIXED_ISO,
    ...overrides,
  }
}

describe("TaskService", () => {
  test("task lifecycle contains only user-facing states", () => {
    expect(TASK_STATUSES).toEqual([
      "pending",
      "in_progress",
      "on_hold",
      "cancelled",
      "done",
    ])
  })

  test("createTask allocates sequential TASK ids scoped to the repository", async () => {
    const { service } = makeService()
    const first = await service.createTask("/repo", { title: "First", description: "one" })
    const second = await service.createTask("/repo", { title: "Second", description: "two" })

    expect(first.id).toBe("TASK-001")
    expect(second.id).toBe("TASK-002")
    expect(first.repository).toBe("/repo")
    expect(first.status).toBe("pending")
    expect(first.createdAt).toBe(FIXED_ISO)
    expect(first.updatedAt).toBe(FIXED_ISO)
    expect(first.activeExecutionId).toBeUndefined()
  })

  test("global service creates and lists tasks using repository-scoped identity", async () => {
    const repository = new InMemoryTaskRepository()
    const service = new TaskService(repository, fixedNow)

    const a = await service.createTask("/repo-a", { title: "A", description: "" })
    const b = await service.createTask("/repo-b", { title: "B", description: "" })

    expect(a.id).toBe("TASK-001")
    expect(b.id).toBe("TASK-001")
    expect(service.listTasks().map((task) => task.repository)).toEqual([
      "/repo-a",
      "/repo-b",
    ])
    expect(service.getTask("/repo-a", "TASK-001")?.title).toBe("A")
    expect(service.getTask("/repo-b", "TASK-001")?.title).toBe("B")
  })

  test("createTask allocates ids independently per repository", async () => {
    const { repository } = makeService()
    const service = new TaskService(repository, fixedNow)

    const a1 = await service.createTask("/repo-a", { title: "A1", description: "" })
    const b1 = await service.createTask("/repo-b", { title: "B1", description: "" })
    const a2 = await service.createTask("/repo-a", { title: "A2", description: "" })

    expect(a1.id).toBe("TASK-001")
    expect(b1.id).toBe("TASK-001")
    expect(a2.id).toBe("TASK-002")
    expect(a1.repository).toBe("/repo-a")
    expect(b1.repository).toBe("/repo-b")
  })

  test("allocateTaskId exposes the next repository-scoped id without persisting it", async () => {
    const { service } = makeService()

    expect(service.allocateTaskId("/repo")).toBe("TASK-001")
    expect(service.allocateTaskId("/repo")).toBe("TASK-001")

    await service.createTask("/repo", { title: "First", description: "" })
    expect(service.allocateTaskId("/repo")).toBe("TASK-002")
  })

  test("createTask uses a preallocated id and stores attached images", async () => {
    const { service } = makeService()
    const images = [makeImage()]

    const task = await service.createTask(
      "/repo",
      { title: "With image", description: "see screenshot" },
      { id: "TASK-007", images },
    )

    expect(task.id).toBe("TASK-007")
    expect(task.images).toEqual(images)
  })

  test("createTask refuses to overwrite an existing task id", async () => {
    const { service } = makeService()
    await service.createTask("/repo", { title: "First", description: "" })

    await expect(
      service.createTask("/repo", { title: "Duplicate", description: "" }, { id: "TASK-001" }),
    ).rejects.toBeInstanceOf(TaskValidationError)
  })

  test("updateTask replaces images only when they are provided", async () => {
    const { service } = makeService()
    const images = [makeImage()]
    const task = await service.createTask(
      "/repo",
      { title: "Task", description: "" },
      { images },
    )

    const withoutImageChange = await service.updateTask("/repo", task.id, {
      title: "Renamed",
      description: "",
    })
    expect(withoutImageChange.images).toEqual(images)

    const replaced = await service.updateTask(
      "/repo",
      task.id,
      { title: "Renamed", description: "" },
      [],
    )
    expect(replaced.images).toEqual([])
  })

  test("createTask trims the title and rejects an empty title", async () => {
    const { service } = makeService()
    const task = await service.createTask("/repo", {
      title: "  Trimmed  ",
      description: "",
    })
    expect(task.title).toBe("Trimmed")

    await expect(
      service.createTask("/repo", { title: "   ", description: "x" }),
    ).rejects.toBeInstanceOf(TaskValidationError)
  })

  test("preserves Markdown source when creating and editing a task", async () => {
    const { service } = makeService()
    const description = "    bun test\n\n## Steps\n"
    const task = await service.createTask("/repo", { title: "Task", description })
    expect(service.getTask("/repo", task.id)?.description).toBe(description)

    const edited = `${description}\n- Run **all** checks\n`
    await service.updateTask("/repo", task.id, { title: "Task", description: edited })
    expect(service.getTask("/repo", task.id)?.description).toBe(edited)
  })

  test("updateTask persists edits", async () => {
    const { repository, service } = makeService()
    const task = await service.createTask("/repo", { title: "Old", description: "old" })

    const updated = await service.updateTask("/repo", task.id, {
      title: "New",
      description: "new",
    })
    expect(updated.title).toBe("New")
    expect(updated.description).toBe("new")
    expect(updated.updatedAt).toBe(FIXED_ISO)
    expect(repository.getTask("/repo", task.id)?.title).toBe("New")

    await expect(
      service.updateTask("/repo", "TASK-999", { title: "x", description: "" }),
    ).rejects.toBeInstanceOf(TaskNotFoundError)
  })

  test("createTask defaults the harness to Claude", async () => {
    const { service } = makeService()

    const task = await service.createTask("/repo", { title: "Default", description: "" })

    expect(task.harness).toBe("claude")
  })

  test("updateTask keeps the stored harness when omitted", async () => {
    const { repository, service } = makeService()
    const task = await service.createTask("/repo", {
      title: "Codex",
      description: "",
      harness: "codex",
    })

    const updated = await service.updateTask("/repo", task.id, {
      title: "Keep",
      description: "",
    })

    expect(updated.harness).toBe("codex")
    expect(repository.getTask("/repo", task.id)?.harness).toBe("codex")
  })

  test("createTask stores a chosen harness and updateTask replaces it", async () => {
    const { repository, service } = makeService()
    const task = await service.createTask("/repo", {
      title: "Kimi",
      description: "",
      harness: "kimi",
    })
    expect(task.harness).toBe("kimi")

    const updated = await service.updateTask("/repo", task.id, {
      title: "Kimi",
      description: "",
      harness: "opencode",
    })

    expect(updated.harness).toBe("opencode")
    expect(repository.getTask("/repo", task.id)?.harness).toBe("opencode")
  })

  test("createTask and updateTask reject an unknown harness", async () => {
    const { service } = makeService()
    const unknown = "gemini" as unknown as AgentKind

    await expect(
      service.createTask("/repo", { title: "Unknown", description: "", harness: unknown }),
    ).rejects.toBeInstanceOf(TaskValidationError)

    const task = await service.createTask("/repo", { title: "Known", description: "" })
    await expect(
      service.updateTask("/repo", task.id, {
        title: "Known",
        description: "",
        harness: unknown,
      }),
    ).rejects.toBeInstanceOf(TaskValidationError)
  })

  test("deleteTask removes a task that never started", async () => {
    const { repository, service } = makeService()
    const task = await service.createTask("/repo", { title: "Delete me", description: "" })

    await service.deleteTask("/repo", task.id)
    expect(repository.getTask("/repo", task.id)).toBeUndefined()
    expect(repository.listTasks()).toHaveLength(0)

    await expect(service.deleteTask("/repo", task.id)).rejects.toBeInstanceOf(
      TaskNotFoundError,
    )
  })

  test("deleteTask rejects a task with an active execution", async () => {
    const { repository, service } = makeService()
    const task = await service.createTask("/repo", { title: "Running", description: "" })
    await repository.upsertExecution(makeExecution(task.id, { status: "running" }))

    await expect(service.deleteTask("/repo", task.id)).rejects.toBeInstanceOf(
      TaskValidationError,
    )
    expect(repository.getTask("/repo", task.id)).toBeDefined()
  })

  test("deleteTask removes a task whose executions finished and keeps their history", async () => {
    const { repository, service } = makeService()
    const done = await service.createTask("/repo", { title: "Done", description: "" })
    const failed = await service.createTask("/repo", { title: "Failed", description: "" })
    const cancelled = await service.createTask("/repo", { title: "Cancelled", description: "" })
    await repository.upsertExecution(makeExecution(done.id, { status: "done" }))
    await repository.upsertExecution(makeExecution(failed.id, { status: "failed" }))
    await repository.upsertExecution(makeExecution(cancelled.id, { status: "cancelled" }))

    await service.deleteTask("/repo", done.id)
    await service.deleteTask("/repo", failed.id)
    await service.deleteTask("/repo", cancelled.id)

    expect(repository.listTasks()).toHaveLength(0)
    expect(repository.listExecutions().map((execution) => execution.taskId)).toEqual([
      done.id,
      failed.id,
      cancelled.id,
    ])
  })

  test("createTask never reuses the id of a deleted task that has executions", async () => {
    const { repository, service } = makeService()
    await service.createTask("/repo", { title: "Keep", description: "" })
    const ran = await service.createTask("/repo", { title: "Ran", description: "" })
    await repository.upsertExecution(makeExecution(ran.id, { status: "done" }))
    await service.deleteTask("/repo", ran.id)

    const next = await service.createTask("/repo", { title: "Ran", description: "" })

    expect(next.id).toBe("TASK-003")
    expect(service.hasExecutions("/repo", next.id)).toBe(false)
  })

  test("executions only reserve ids within their own repository", async () => {
    const { repository, service } = makeService()
    await repository.upsertExecution(
      makeExecution("TASK-005", { repository: "/other", status: "done" }),
    )

    const task = await service.createTask("/repo", { title: "First", description: "" })

    expect(task.id).toBe("TASK-001")
  })

  test("markDone sets completedAt and clears the active execution", async () => {
    const { repository, service } = makeService()
    const task = await service.createTask("/repo", { title: "Finish", description: "" })

    const done = await service.markDone("/repo", task.id)
    expect(done.status).toBe("done")
    expect(done.completedAt).toBe(FIXED_ISO)
    expect(done.activeExecutionId).toBeUndefined()
    expect(repository.getTask("/repo", task.id)?.status).toBe("done")
  })

  test("markDone rejects while an active execution exists", async () => {
    const { repository, service } = makeService()
    const task = await service.createTask("/repo", { title: "Active", description: "" })
    await repository.upsertExecution(makeExecution(task.id))

    await expect(service.markDone("/repo", task.id)).rejects.toBeInstanceOf(
      TaskValidationError,
    )
  })

  test("markOnHold restores the previous lifecycle state without changing the execution", async () => {
    const { repository, service } = makeService()
    const task = await service.createTask("/repo", { title: "Hold", description: "" })
    const active = makeExecution(task.id, { id: "exec-hold", status: "running" })
    await repository.upsertTask({ ...task, status: "in_progress", activeExecutionId: active.id })
    await repository.upsertExecution(active)

    const held = await service.markOnHold("/repo", task.id)

    expect(held.status).toBe("on_hold")
    expect(held.resumeStatus).toBe("in_progress")
    expect(repository.getActiveExecutionForTask("/repo", task.id)?.id).toBe(active.id)

    const released = await service.releaseHold("/repo", task.id)
    expect(released.status).toBe("in_progress")
    expect(released.resumeStatus).toBeUndefined()
    expect(repository.getActiveExecutionForTask("/repo", task.id)?.id).toBe(active.id)
  })

  test("releasing a held pending task restores Pending", async () => {
    const { service } = makeService()
    const task = await service.createTask("/repo", { title: "Pending hold", description: "" })

    const held = await service.markOnHold("/repo", task.id)
    const released = await service.releaseHold("/repo", task.id)

    expect(held.resumeStatus).toBe("pending")
    expect(released.status).toBe("pending")
  })

  test("markCancelled prevents future execution but does not alter execution metadata", async () => {
    const { repository, service } = makeService()
    const task = await service.createTask("/repo", { title: "Cancel", description: "" })
    const execution = makeExecution(task.id, { id: "exec-cancel" })
    await repository.upsertExecution(execution)

    const cancelled = await service.markCancelled("/repo", task.id)

    expect(cancelled.status).toBe("cancelled")
    expect(repository.getExecution(execution.id)).toEqual(execution)
  })

  test("queries expose latest and active executions and execution existence", async () => {
    const { repository, service } = makeService()
    const task = await service.createTask("/repo", { title: "Queries", description: "" })

    expect(service.hasExecutions("/repo", task.id)).toBe(false)
    expect(service.getLatestExecution("/repo", task.id)).toBeUndefined()
    expect(service.getActiveExecution("/repo", task.id)).toBeUndefined()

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

    expect(service.hasExecutions("/repo", task.id)).toBe(true)
    expect(service.getLatestExecution("/repo", task.id)?.id).toBe("exec-done")
    expect(service.getActiveExecution("/repo", task.id)?.id).toBe("exec-active")
  })
})
