import { afterEach, describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { JsonTaskRepository } from "../src/infrastructure/persistence/json-task-repository.ts"
import { TaskService } from "../src/app/task-service.ts"

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe("task store transactions", () => {
  test("serializes decisions against the latest state across repository instances", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hester-transaction-"))
    dirs.push(dir)
    const first = new JsonTaskRepository(dir)
    const second = new JsonTaskRepository(dir)
    await first.load()
    await second.load()

    const create = (repository: JsonTaskRepository) => repository.transaction((state) => {
      const id = `TASK-${state.tasks.length + 1}`
      state.tasks.push({ id, repository: "/project", title: id, description: "", status: "pending", createdAt: "now", updatedAt: "now" })
      return id
    })
    expect(await Promise.all([create(first), create(second)])).toEqual(["TASK-1", "TASK-2"])
    await first.load()
    expect(first.listTasks().map((task) => task.id)).toEqual(["TASK-1", "TASK-2"])
  })

  test("does not persist a transaction that throws", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hester-transaction-"))
    dirs.push(dir)
    const repository = new JsonTaskRepository(dir)
    await repository.load()
    await expect(repository.transaction((state) => {
      state.projects.push({ repository: "/project", name: "project", baseBranch: "main", createdAt: "now" })
      throw new Error("rejected")
    })).rejects.toThrow("rejected")
    await repository.load()
    expect(repository.listProjects()).toEqual([])
  })

  test("a stale board creation cannot overwrite a task created elsewhere", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hester-transaction-"))
    dirs.push(dir)
    const board = new JsonTaskRepository(dir)
    const agent = new JsonTaskRepository(dir)
    await board.load()
    await agent.load()
    await new TaskService(agent).createTask("/project", { title: "Agent", description: "" })
    await expect(new TaskService(board).createTask("/project", { title: "Board", description: "" })).rejects.toThrow()
    await board.load()
    expect(board.listTasks().map((task) => task.title)).toEqual(["Agent"])
  })

  test("refreshing the task service sees changes from another process", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hester-transaction-"))
    dirs.push(dir)
    const board = new TaskService(new JsonTaskRepository(dir))
    const agent = new TaskService(new JsonTaskRepository(dir))
    await agent.createTask("/project", { title: "Agent", description: "" })
    expect(board.listTasks()).toEqual([])
    await board.refresh()
    expect(board.listTasks()[0]?.title).toBe("Agent")
  })

  test("a stale board cannot delete a task with a newly active execution", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hester-transaction-")); dirs.push(dir)
    const board = new JsonTaskRepository(dir)
    const agent = new JsonTaskRepository(dir)
    await board.load()
    const task = await new TaskService(board).createTask("/project", { title: "Active", description: "" })
    await agent.load()
    await agent.upsertExecution({ id: "exec", repository: "/project", taskId: task.id, status: "running", branch: "branch", worktreePath: "/tree", workspaceId: "workspace", paneId: "pane", agent: { kind: "opencode", name: "agent" }, createdAt: "now" })
    await expect(new TaskService(board).deleteTask("/project", task.id)).rejects.toThrow("active execution")
    await board.load()
    expect(board.getTask("/project", task.id)).toBeDefined()
  })

  test("an execution cannot start from a task deleted by another process", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hester-transaction-")); dirs.push(dir)
    const board = new JsonTaskRepository(dir)
    const agent = new JsonTaskRepository(dir)
    await board.load()
    const task = await new TaskService(board).createTask("/project", { title: "Task", description: "" })
    await agent.load()
    await new TaskService(board).deleteTask("/project", task.id)
    await expect(agent.upsertExecution({ id: "exec", repository: "/project", taskId: task.id, status: "starting", branch: "branch", worktreePath: "/tree", workspaceId: "workspace", paneId: "pane", agent: { kind: "opencode", name: "agent" }, createdAt: "now" })).rejects.toThrow("changed")
  })
})
