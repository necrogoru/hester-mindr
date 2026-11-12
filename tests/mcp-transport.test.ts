import { afterEach, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Client } from "@modelcontextprotocol/client"
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio"
import { JsonTaskRepository } from "../src/infrastructure/persistence/json-task-repository.ts"

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

describe("MCP stdio transport", () => {
  test("lists and invokes project-scoped task tools", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hester-mcp-transport-"))
    dirs.push(dir)
    const client = new Client({ name: "test", version: "1.0.0" })
    const transport = new StdioClientTransport({ command: process.execPath, args: ["run", "tests/support/mcp-server.ts", dir] })
    try {
      await client.connect(transport)
      const { tools } = await client.listTools()
      expect(tools.map((tool) => tool.name).sort()).toEqual(["create_task", "delete_task", "get_task", "list_tasks", "mark_task_done", "update_task"])
      const created = await client.callTool({ name: "create_task", arguments: { title: "Example", description: "Details" } })
      expect(created.isError).not.toBe(true)
      expect(JSON.stringify(created.content)).toContain("TASK-001")
      const done = await client.callTool({ name: "mark_task_done", arguments: { id: "TASK-001" } })
      expect(JSON.stringify(done.content)).toContain("done")
      const list = await client.callTool({ name: "list_tasks", arguments: {} })
      expect(JSON.stringify(list.content)).toContain("Example")
      const update = await client.callTool({ name: "update_task", arguments: { id: "TASK-001", title: "Changed" } })
      expect(JSON.stringify(update.content)).toContain("Changed")
      const get = await client.callTool({ name: "get_task", arguments: { id: "TASK-001" } })
      expect(JSON.stringify(get.content)).toContain("Details")
      const rejected = await client.callTool({ name: "list_tasks", arguments: { repository: "/other" } })
      expect(rejected.isError).toBe(true)
      const deleted = await client.callTool({ name: "delete_task", arguments: { id: "TASK-001" } })
      expect(deleted.isError).not.toBe(true)
      const missing = await client.callTool({ name: "get_task", arguments: { id: "TASK-001" } })
      expect(missing.isError).toBe(true)
    } finally {
      await client.close()
    }
  })

  test("the real entry point resolves a registered project from its working directory", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hester-mcp-entry-")); dirs.push(dir)
    const project = join(dir, "project")
    mkdirSync(project)
    expect(Bun.spawnSync(["git", "init", "-q", project]).exitCode).toBe(0)
    const repository = new JsonTaskRepository(join(dir, "hester-mindr"))
    await repository.load()
    const canonicalProject = realpathSync(project)
    await repository.upsertProject({ repository: canonicalProject, name: "project", baseBranch: "main", createdAt: "now" })
    const client = new Client({ name: "test", version: "1.0.0" })
    const transport = new StdioClientTransport({
      command: process.execPath, args: ["run", join(import.meta.dir, "../src/mcp/index.ts")],
      cwd: project, env: { HOME: dir, PATH: process.env.PATH ?? "" },
    })
    try {
      await client.connect(transport)
      const result = await client.callTool({ name: "create_task", arguments: { title: "Real project", description: "" } })
      expect(result.isError).not.toBe(true)
      await repository.load()
      expect(repository.listTasksForRepository(canonicalProject)[0]?.title).toBe("Real project")
    } finally {
      await client.close()
    }
  })
})
