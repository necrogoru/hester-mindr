import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  CorruptStateError,
  JsonTaskRepository,
  PERSISTENCE_VERSION,
} from "../src/infrastructure/persistence/json-task-repository.ts"

let root: string
let stateDir: string
let legacyDir: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "hester-mindr-migration-"))
  stateDir = join(root, "global")
  legacyDir = join(root, "legacy")
  mkdirSync(legacyDir)
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

function task(id: string, repository: string, status: string, activeExecutionId?: string) {
  return {
    id,
    repository,
    title: id,
    description: "legacy description",
    status,
    ...(activeExecutionId === undefined ? {} : { activeExecutionId }),
    createdAt: "2024-01-01T00:00:00.000Z",
    updatedAt: "2024-01-01T00:00:00.000Z",
  }
}

function execution(id: string, taskId: string, worktreePath: string) {
  return {
    id,
    taskId,
    status: "running",
    branch: `agent/${id}`,
    worktreePath,
    workspaceId: `ws-${id}`,
    paneId: `pane-${id}`,
    agent: { kind: "opencode", name: `agent-${id}` },
    createdAt: "2024-01-02T00:00:00.000Z",
  }
}

describe("legacy task-state migration", () => {
  test("maps task statuses, associates executions, and leaves the source untouched", async () => {
    const legacyFile = join(legacyDir, "tasks.json")
    const legacy = {
      version: 1,
      tasks: [
        task("TASK-001", "/repo-a", "running", "exec-active-a"),
        task("TASK-001", "/repo-b", "blocked"),
        task("TASK-003", "/repo-c", "failed"),
        task("TASK-004", "/repo-d", "todo"),
        task("TASK-005", "/repo-e", "done"),
      ],
      executions: [
        execution("exec-active-a", "TASK-001", "/repo-a/.herdr/worktrees/TASK-001"),
        execution("exec-ambiguous", "TASK-001", ""),
        execution("exec-unique", "TASK-003", "/repo-c/.herdr/worktrees/TASK-003"),
      ],
    }
    writeFileSync(legacyFile, JSON.stringify(legacy), "utf8")
    const original = readFileSync(legacyFile, "utf8")

    const repository = new JsonTaskRepository(stateDir, legacyDir)
    await repository.load()

    expect(repository.snapshot().version).toBe(PERSISTENCE_VERSION)
    expect(repository.listTasks().map((entry) => [entry.repository, entry.status])).toEqual([
      ["/repo-a", "in_progress"],
      ["/repo-b", "in_progress"],
      ["/repo-c", "pending"],
      ["/repo-d", "pending"],
      ["/repo-e", "done"],
    ])
    expect(repository.getExecution("exec-active-a")?.repository).toBe("/repo-a")
    expect(repository.getExecution("exec-unique")?.repository).toBe("/repo-c")
    expect(repository.getExecution("exec-ambiguous")?.repository).toBe("")
    expect(repository.listMigrationWarnings()).toContain(
      "Execution exec-ambiguous could not be associated with a project.",
    )
    expect(readFileSync(legacyFile, "utf8")).toBe(original)
    expect(existsSync(join(stateDir, "tasks.json"))).toBe(true)
  })

  test("corrupt legacy input is reported without creating or overwriting the global store", async () => {
    const legacyFile = join(legacyDir, "tasks.json")
    writeFileSync(legacyFile, JSON.stringify({ version: 1, tasks: "invalid", executions: [] }), "utf8")
    const original = readFileSync(legacyFile, "utf8")

    const repository = new JsonTaskRepository(stateDir, legacyDir)
    await expect(repository.load()).rejects.toBeInstanceOf(CorruptStateError)

    expect(existsSync(join(stateDir, "tasks.json"))).toBe(false)
    expect(readFileSync(legacyFile, "utf8")).toBe(original)
  })

  test("an existing global store remains authoritative when a legacy file also exists", async () => {
    const legacyFile = join(legacyDir, "tasks.json")
    writeFileSync(
      legacyFile,
      JSON.stringify({ version: 1, tasks: [task("TASK-OLD", "/old", "todo")], executions: [] }),
      "utf8",
    )
    const current = new JsonTaskRepository(stateDir)
    await current.load()
    await current.upsertTask({
      id: "TASK-NEW",
      repository: "/new",
      title: "new",
      description: "",
      status: "pending",
      createdAt: "2024-01-01T00:00:00.000Z",
      updatedAt: "2024-01-01T00:00:00.000Z",
    })

    const repository = new JsonTaskRepository(stateDir, legacyDir)
    await repository.load()

    expect(repository.listTasks().map((entry) => entry.id)).toEqual(["TASK-NEW"])
    expect(repository.listMigrationWarnings()).toContain(
      "Legacy task data remains at the previous Herdr state path.",
    )
  })
})
