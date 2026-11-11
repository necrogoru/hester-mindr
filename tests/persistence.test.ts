import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { TaskExecution } from "../src/domain/execution.ts"
import type { Project } from "../src/domain/project.ts"
import type { Task } from "../src/domain/task.ts"
import {
  CorruptStateError,
  JsonTaskRepository,
  PERSISTENCE_VERSION,
} from "../src/infrastructure/persistence/json-task-repository.ts"

let stateDir: string

beforeEach(() => {
  stateDir = mkdtempSync(join(tmpdir(), "hester-mindr-"))
})

afterEach(() => {
  rmSync(stateDir, { recursive: true, force: true })
})

function statePath(): string {
  return join(stateDir, "tasks.json")
}

function makeProject(repository: string): Project {
  return {
    repository,
    name: repository.split("/").filter(Boolean).at(-1) ?? repository,
    baseBranch: "main",
    createdAt: "2024-01-01T00:00:00.000Z",
  }
}

function makeTask(id: string, overrides: Partial<Task> = {}): Task {
  return {
    id,
    repository: "/repo",
    title: `Task ${id}`,
    description: "description",
    status: "pending",
    createdAt: "2024-01-01T00:00:00.000Z",
    updatedAt: "2024-01-01T00:00:00.000Z",
    ...overrides,
  }
}

function makeExecution(
  id: string,
  taskId: string,
  overrides: Partial<TaskExecution> = {},
): TaskExecution {
  return {
    id,
    repository: "/repo",
    taskId,
    status: "running",
    branch: `agent/${taskId.toLowerCase()}`,
    worktreePath: `/worktrees/${taskId.toLowerCase()}`,
    workspaceId: `ws-${id}`,
    paneId: `pane-${id}`,
    agent: { kind: "opencode", name: `agent-${id}` },
    createdAt: "2024-01-01T00:00:00.000Z",
    ...overrides,
  }
}

describe("JsonTaskRepository", () => {
  test("load without an existing file keeps empty state and does not write", async () => {
    const repository = new JsonTaskRepository(stateDir)
    await repository.load()

    expect(repository.listTasks()).toEqual([])
    expect(repository.listExecutions()).toEqual([])
    expect(repository.snapshot()).toEqual({
      version: PERSISTENCE_VERSION,
      projects: [],
      tasks: [],
      executions: [],
    })
    expect(existsSync(statePath())).toBe(false)
  })

  test("round-trips projects, tasks, and executions through disk", async () => {
    const project = makeProject("/repo")
    const task = makeTask("TASK-001", { harness: "opencode" })
    const execution = makeExecution("exec-1", task.id)

    const first = new JsonTaskRepository(stateDir)
    await first.load()
    await first.upsertProject(project)
    await first.upsertTask(task)
    await first.upsertExecution(execution)

    const second = new JsonTaskRepository(stateDir)
    await second.load()
    expect(second.listProjects()).toEqual([project])
    expect(second.listTasks()).toEqual([task])
    expect(second.listExecutions()).toEqual([execution])
    expect(second.getTask("/repo", "TASK-001")).toEqual(task)
    expect(second.getExecution("exec-1")).toEqual(execution)
  })

  test("normalizes a task without a harness to Claude on load", async () => {
    writeFileSync(
      statePath(),
      JSON.stringify({
        version: PERSISTENCE_VERSION,
        projects: [],
        tasks: [makeTask("TASK-001")],
        executions: [],
      }),
      "utf8",
    )

    const repository = new JsonTaskRepository(stateDir)
    await repository.load()

    expect(repository.getTask("/repo", "TASK-001")?.harness).toBe("claude")
  })

  test("normalizes an invalid task harness to Claude on load", async () => {
    writeFileSync(
      statePath(),
      JSON.stringify({
        version: PERSISTENCE_VERSION,
        projects: [],
        tasks: [{ ...makeTask("TASK-001"), harness: "gpt" }],
        executions: [],
      }),
      "utf8",
    )

    const repository = new JsonTaskRepository(stateDir)
    await repository.load()

    expect(repository.getTask("/repo", "TASK-001")?.harness).toBe("claude")
  })

  test("round-trips task images through disk", async () => {
    const image = {
      id: "image-1",
      fileName: "shot.png",
      mimeType: "image/png",
      sizeBytes: 1024,
      path: "/state/attachments/repo/TASK-001/shot.png",
      source: "clipboard" as const,
      addedAt: "2024-01-01T00:00:00.000Z",
    }
    const first = new JsonTaskRepository(stateDir)
    await first.load()
    await first.upsertTask(makeTask("TASK-001", { images: [image] }))

    const second = new JsonTaskRepository(stateDir)
    await second.load()

    expect(second.getTask("/repo", "TASK-001")?.images).toEqual([image])
  })

  test("leaves tasks without images unchanged", async () => {
    writeFileSync(
      statePath(),
      JSON.stringify({
        version: PERSISTENCE_VERSION,
        projects: [],
        tasks: [makeTask("TASK-001")],
        executions: [],
      }),
      "utf8",
    )

    const repository = new JsonTaskRepository(stateDir)
    await repository.load()

    expect(repository.getTask("/repo", "TASK-001")?.images).toBeUndefined()
  })

  test("drops malformed image entries instead of rejecting the board", async () => {
    writeFileSync(
      statePath(),
      JSON.stringify({
        version: PERSISTENCE_VERSION,
        projects: [],
        tasks: [
          {
            ...makeTask("TASK-001"),
            images: [
              {
                id: "good",
                fileName: "shot.png",
                mimeType: "image/png",
                sizeBytes: 10,
                path: "/state/shot.png",
                source: "path",
                addedAt: "2024-01-01T00:00:00.000Z",
              },
              { id: "bad", fileName: 42 },
            ],
          },
        ],
        executions: [],
      }),
      "utf8",
    )

    const repository = new JsonTaskRepository(stateDir)
    await repository.load()

    expect(repository.getTask("/repo", "TASK-001")?.images).toHaveLength(1)
    expect(repository.getTask("/repo", "TASK-001")?.images?.[0]?.id).toBe("good")
  })

  test("returns defensive copies of task images", async () => {
    const repository = new JsonTaskRepository(stateDir)
    await repository.load()
    await repository.upsertTask(
      makeTask("TASK-001", {
        images: [
          {
            id: "image-1",
            fileName: "shot.png",
            mimeType: "image/png",
            sizeBytes: 10,
            path: "/state/shot.png",
            source: "path",
            addedAt: "2024-01-01T00:00:00.000Z",
          },
        ],
      }),
    )

    const task = repository.getTask("/repo", "TASK-001")
    task?.images?.push({
      id: "image-2",
      fileName: "other.png",
      mimeType: "image/png",
      sizeBytes: 10,
      path: "/state/other.png",
      source: "path",
      addedAt: "2024-01-01T00:00:00.000Z",
    })

    expect(repository.getTask("/repo", "TASK-001")?.images).toHaveLength(1)
  })

  test("round-trips a chosen harness through disk", async () => {
    const first = new JsonTaskRepository(stateDir)
    await first.load()
    await first.upsertTask(makeTask("TASK-001", { harness: "codex" }))

    const second = new JsonTaskRepository(stateDir)
    await second.load()

    expect(second.getTask("/repo", "TASK-001")?.harness).toBe("codex")
  })

  test("concurrent repository instances preserve each other's writes", async () => {
    const first = new JsonTaskRepository(stateDir)
    const second = new JsonTaskRepository(stateDir)
    await Promise.all([first.load(), second.load()])

    await Promise.all([
      first.upsertProject(makeProject("/missing/repo-a")),
      second.upsertProject(makeProject("/missing/repo-b")),
      first.upsertTask(makeTask("TASK-001", { repository: "/missing/repo-a" })),
      second.upsertTask(makeTask("TASK-001", { repository: "/missing/repo-b" })),
    ])

    const reloaded = new JsonTaskRepository(stateDir)
    await reloaded.load()
    expect(reloaded.listProjects().map((project) => project.repository).sort()).toEqual([
      "/missing/repo-a",
      "/missing/repo-b",
    ])
    expect(reloaded.listTasks().map((task) => task.repository).sort()).toEqual([
      "/missing/repo-a",
      "/missing/repo-b",
    ])
  })

  test("upsert replaces entries by id", async () => {
    const repository = new JsonTaskRepository(stateDir)
    await repository.load()

    await repository.upsertTask(makeTask("TASK-001", { title: "Old" }))
    await repository.upsertTask(makeTask("TASK-001", { title: "New" }))
    expect(repository.listTasks()).toHaveLength(1)
    expect(repository.getTask("/repo", "TASK-001")?.title).toBe("New")

    await repository.upsertExecution(
      makeExecution("exec-1", "TASK-001", { status: "starting" }),
    )
    await repository.upsertExecution(
      makeExecution("exec-1", "TASK-001", { status: "running" }),
    )
    expect(repository.listExecutions()).toHaveLength(1)
    expect(repository.getExecution("exec-1")?.status).toBe("running")
  })

  test("snapshot and reads return deep copies", async () => {
    const repository = new JsonTaskRepository(stateDir)
    await repository.load()
    await repository.upsertTask(makeTask("TASK-001"))
    await repository.upsertExecution(makeExecution("exec-1", "TASK-001"))

    const snapshot = repository.snapshot()
    const snapTask = snapshot.tasks[0]
    const snapExecution = snapshot.executions[0]
    if (snapTask) snapTask.title = "Mutated"
    if (snapExecution) snapExecution.agent.name = "Mutated"

    expect(repository.getTask("/repo", "TASK-001")?.title).toBe("Task TASK-001")
    expect(repository.getExecution("exec-1")?.agent.name).toBe("agent-exec-1")

    const listed = repository.listTasks()
    const listedTask = listed[0]
    if (listedTask) listedTask.title = "Mutated again"
    expect(repository.getTask("/repo", "TASK-001")?.title).toBe("Task TASK-001")
  })

  test("writes atomically and leaves no temporary file", async () => {
    const repository = new JsonTaskRepository(stateDir)
    await repository.load()
    await repository.upsertTask(makeTask("TASK-001"))
    await repository.upsertExecution(makeExecution("exec-1", "TASK-001"))

    expect(existsSync(`${statePath()}.tmp`)).toBe(false)
    const parsed = JSON.parse(readFileSync(statePath(), "utf8")) as {
      version: number
    }
    expect(parsed.version).toBe(PERSISTENCE_VERSION)
  })

  test("corrupt JSON throws CorruptStateError", async () => {
    writeFileSync(statePath(), "{ not json", "utf8")
    const repository = new JsonTaskRepository(stateDir)
    await expect(repository.load()).rejects.toBeInstanceOf(CorruptStateError)
  })

  test("CorruptStateError reports the file path", async () => {
    writeFileSync(statePath(), "nope", "utf8")
    const repository = new JsonTaskRepository(stateDir)

    const error = await repository.load().then(
      () => undefined,
      (cause: unknown) => cause,
    )
    expect(error).toBeInstanceOf(CorruptStateError)
    expect((error as CorruptStateError).path).toBe(statePath())
  })

  test("shape mismatches throw CorruptStateError", async () => {
    writeFileSync(
      statePath(),
      JSON.stringify({ version: PERSISTENCE_VERSION, tasks: {}, executions: [] }),
      "utf8",
    )
    await expect(new JsonTaskRepository(stateDir).load()).rejects.toBeInstanceOf(
      CorruptStateError,
    )

    writeFileSync(
      statePath(),
      JSON.stringify({ version: 99, tasks: [], executions: [] }),
      "utf8",
    )
    await expect(new JsonTaskRepository(stateDir).load()).rejects.toBeInstanceOf(
      CorruptStateError,
    )

    writeFileSync(
      statePath(),
      JSON.stringify({ version: PERSISTENCE_VERSION, tasks: [{ id: 1 }], executions: [] }),
      "utf8",
    )
    await expect(new JsonTaskRepository(stateDir).load()).rejects.toBeInstanceOf(
      CorruptStateError,
    )
  })

  test("selects the most recent active and latest executions", async () => {
    const repository = new JsonTaskRepository(stateDir)
    await repository.load()

    await repository.upsertExecution(
      makeExecution("exec-old-active", "TASK-001", {
        status: "running",
        createdAt: "2024-01-01T00:00:00.000Z",
      }),
    )
    await repository.upsertExecution(
      makeExecution("exec-new-active", "TASK-001", {
        status: "blocked",
        createdAt: "2024-01-03T00:00:00.000Z",
      }),
    )
    await repository.upsertExecution(
      makeExecution("exec-done", "TASK-001", {
        status: "done",
        createdAt: "2024-01-02T00:00:00.000Z",
      }),
    )
    await repository.upsertExecution(
      makeExecution("exec-other-task", "TASK-002", {
        status: "running",
        createdAt: "2024-01-05T00:00:00.000Z",
      }),
    )

    expect(repository.getActiveExecutionForTask("/repo", "TASK-001")?.id).toBe(
      "exec-new-active",
    )
    expect(repository.getLatestExecutionForTask("/repo", "TASK-001")?.id).toBe(
      "exec-new-active",
    )
    expect(repository.getActiveExecutionForTask("/repo", "TASK-002")?.id).toBe(
      "exec-other-task",
    )
    expect(repository.getActiveExecutionForTask("/repo", "TASK-003")).toBeUndefined()
  })

  test("scopes duplicate task ids by repository and keeps task and agent states separate", async () => {
    const repository = new JsonTaskRepository(stateDir)
    await repository.load()

    await repository.upsertTask(
      makeTask("TASK-001", {
        repository: "/repo-a",
        status: "on_hold",
        resumeStatus: "in_progress",
      }),
    )
    await repository.upsertTask(
      makeTask("TASK-001", { repository: "/repo-b", status: "in_progress" }),
    )
    await repository.upsertExecution(
      makeExecution("exec-a", "TASK-001", {
        repository: "/repo-a",
        status: "idle",
        createdAt: "2024-01-01T00:00:00.000Z",
      }),
    )
    await repository.upsertExecution(
      makeExecution("exec-b", "TASK-001", {
        repository: "/repo-b",
        status: "running",
        createdAt: "2024-01-02T00:00:00.000Z",
      }),
    )

    expect(repository.getLatestExecutionForTask("/repo-a", "TASK-001")?.id).toBe(
      "exec-a",
    )
    expect(repository.getLatestExecutionForTask("/repo-b", "TASK-001")?.id).toBe(
      "exec-b",
    )
    expect(repository.getTask("/repo-a", "TASK-001")?.status).toBe("on_hold")
    expect(repository.getLatestExecutionForTask("/repo-a", "TASK-001")?.status).toBe(
      "idle",
    )
  })

  test("breaks createdAt ties by array order", async () => {
    const repository = new JsonTaskRepository(stateDir)
    await repository.load()
    const same = "2024-01-01T00:00:00.000Z"

    await repository.upsertExecution(
      makeExecution("exec-first", "TASK-001", { status: "running", createdAt: same }),
    )
    await repository.upsertExecution(
      makeExecution("exec-second", "TASK-001", { status: "running", createdAt: same }),
    )

    expect(repository.getActiveExecutionForTask("/repo", "TASK-001")?.id).toBe("exec-second")
  })

  test("deleteTask removes only the task and keeps executions", async () => {
    const repository = new JsonTaskRepository(stateDir)
    await repository.load()
    await repository.upsertTask(makeTask("TASK-001"))
    await repository.upsertExecution(makeExecution("exec-1", "TASK-001"))

    await repository.deleteTask("/repo", "TASK-001")

    expect(repository.getTask("/repo", "TASK-001")).toBeUndefined()
    expect(repository.listExecutions()).toHaveLength(1)
    expect(repository.getExecution("exec-1")?.taskId).toBe("TASK-001")
  })

  test("reads before load return empty state", () => {
    const repository = new JsonTaskRepository(stateDir)
    expect(repository.listTasks()).toEqual([])
    expect(repository.listExecutions()).toEqual([])
    expect(repository.getTask("/repo", "TASK-001")).toBeUndefined()
  })
})
