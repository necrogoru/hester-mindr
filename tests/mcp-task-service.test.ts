import { afterEach, describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { McpTaskService } from "../src/app/mcp-task-service.ts"
import { JsonTaskRepository } from "../src/infrastructure/persistence/json-task-repository.ts"

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

describe("McpTaskService", () => {
  test("isolates projects and allocates ids atomically", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hester-mcp-")); dirs.push(dir)
    const a = new McpTaskService(new JsonTaskRepository(dir), "/a")
    const b = new McpTaskService(new JsonTaskRepository(dir), "/b")
    const [first, second] = await Promise.all([
      a.create({ title: "First", description: "" }), a.create({ title: "Second", description: "" }),
    ])
    await b.create({ title: "Other", description: "" })
    expect([first.id, second.id]).toEqual(["TASK-001", "TASK-002"])
    expect((await a.list()).map((task) => task.title)).toEqual(["First", "Second"])
    expect((await b.list()).map((task) => task.title)).toEqual(["Other"])
  })

  test("preserves Markdown source when updating only a task title", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hester-mcp-")); dirs.push(dir)
    const store = new JsonTaskRepository(dir)
    const service = new McpTaskService(store, "/a")
    const description = "    bun test\n\n## Steps\n"
    const task = await service.create({ title: "Task", description })
    expect((await service.get(task.id)).description).toBe(description)

    await service.updatePartial(task.id, { title: "Renamed" })
    expect((await service.get(task.id)).description).toBe(description)
  })

  test("completes active tasks without ending their execution", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hester-mcp-")); dirs.push(dir)
    const store = new JsonTaskRepository(dir)
    const service = new McpTaskService(store, "/a")
    const task = await service.create({ title: "Active", description: "" })
    await store.transaction((state) => {
      state.executions.push({ id: "exec", repository: "/a", taskId: task.id, status: "running", branch: "branch", worktreePath: "/tree", workspaceId: "workspace", paneId: "pane", agent: { kind: "opencode", name: "agent" }, createdAt: "now" })
    })
    const result = await service.complete(task.id)
    expect(result.task.status).toBe("done")
    expect(result.activeExecution).toBe(true)
    await store.load()
    expect(store.getActiveExecutionForTask("/a", task.id)?.id).toBe("exec")
    await expect(service.delete(task.id)).rejects.toThrow("active execution")
  })

  test("a stale execution update does not undo explicit completion", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hester-mcp-")); dirs.push(dir)
    const store = new JsonTaskRepository(dir)
    const other = new JsonTaskRepository(dir)
    const service = new McpTaskService(store, "/a")
    const task = await service.create({ title: "Active", description: "" })
    await other.load()
    const stale = other.getTask("/a", task.id)
    if (!stale) throw new Error("task missing")
    const result = await service.complete(task.id)
    await other.upsertTask({ ...stale, status: "in_progress", updatedAt: "later" })
    await store.load()
    expect(store.getTask("/a", task.id)?.status).toBe("done")
    expect(store.getTask("/a", task.id)?.completedAt).toBe(result.task.completedAt)
  })

  test("a stale execution update does not overwrite a task edited by MCP", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hester-mcp-")); dirs.push(dir)
    const store = new JsonTaskRepository(dir)
    const board = new JsonTaskRepository(dir)
    const service = new McpTaskService(store, "/a")
    const task = await service.create({ title: "Original", description: "" })
    await board.load()
    const stale = board.getTask("/a", task.id)
    if (!stale) throw new Error("task missing")
    await service.updatePartial(task.id, { title: "Edited" })
    await board.upsertTask({ ...stale, status: "in_progress", updatedAt: "later" })
    await store.load()
    expect(store.getTask("/a", task.id)?.title).toBe("Edited")
  })

  test("deleting a task attempts attachment cleanup", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hester-mcp-")); dirs.push(dir)
    const removed: string[] = []
    const service = new McpTaskService(new JsonTaskRepository(dir), "/a", {
      removeTask: async (project, id) => { removed.push(`${project}:${id}`) },
    })
    const task = await service.create({ title: "Attachment", description: "" })
    await service.delete(task.id)
    expect(removed).toEqual([`/a:${task.id}`])
    await expect(service.get(task.id)).rejects.toThrow("not found")
  })
})
