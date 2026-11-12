import { StdioServerTransport } from "@modelcontextprotocol/server/stdio"
import { resolveMcpProject } from "../app/mcp-project-resolver.ts"
import { McpTaskService } from "../app/mcp-task-service.ts"
import { resolveLegacyStateDir, resolveStateDir } from "../config/config.ts"
import { BunGitClient } from "../infrastructure/git/git-client.ts"
import { FileImageStore } from "../infrastructure/images/file-image-store.ts"
import { JsonTaskRepository } from "../infrastructure/persistence/json-task-repository.ts"
import { createTaskMcpServer } from "./server.ts"

try {
  const stateDir = resolveStateDir()
  const repository = new JsonTaskRepository(stateDir, resolveLegacyStateDir())
  await repository.load()
  const project = await resolveMcpProject(new BunGitClient(), process.cwd(), repository.listProjects())
  const service = new McpTaskService(repository, project.repository, new FileImageStore(stateDir))
  await createTaskMcpServer(service).connect(new StdioServerTransport())
} catch (error) {
  process.stderr.write(`Hester Mindr MCP failed to start: ${error instanceof Error ? error.message : String(error)}\n`)
  process.exitCode = 1
}
