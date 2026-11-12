import { McpServer } from "@modelcontextprotocol/server"
import * as z from "zod/v4"
import { AGENT_KINDS } from "../domain/agent.ts"
import type { McpTaskService } from "../app/mcp-task-service.ts"

export function createTaskMcpServer(tasks: McpTaskService): McpServer {
  const server = new McpServer({ name: "hester-mindr", version: "0.1.0" })
  const id = z.string().min(1)
  const harness = z.enum(AGENT_KINDS).optional()
  const response = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value) }] })

  server.registerTool("list_tasks", { description: "List tasks in the current project.", inputSchema: z.object({}).strict() },
    async () => response(await tasks.list()))
  server.registerTool("get_task", { description: "Get a task in the current project.", inputSchema: z.object({ id }).strict() },
    async ({ id }) => response(await tasks.get(id)))
  server.registerTool("create_task", { description: "Create a task in the current project.", inputSchema: z.object({ title: z.string(), description: z.string(), harness }).strict() },
    async (input) => response(await tasks.create(input)))
  server.registerTool("update_task", { description: "Update a task's title, description, or harness.", inputSchema: z.object({ id, title: z.string().optional(), description: z.string().optional(), harness }).strict() },
    async ({ id, ...input }) => response(await tasks.updatePartial(id, input)))
  server.registerTool("delete_task", { description: "Delete a task without an active execution.", inputSchema: z.object({ id }).strict() },
    async ({ id }) => { await tasks.delete(id); return response({ deleted: id }) })
  server.registerTool("mark_task_done", { description: "Mark a task done; active harnesses are not stopped.", inputSchema: z.object({ id }).strict() },
    async ({ id }) => {
      const result = await tasks.complete(id)
      return response({ ...result, ...(result.activeExecution ? { message: "The harness is still active; consider ending it." } : {}) })
    })
  return server
}
