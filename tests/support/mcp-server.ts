import { StdioServerTransport } from "@modelcontextprotocol/server/stdio"
import { McpTaskService } from "../../src/app/mcp-task-service.ts"
import { JsonTaskRepository } from "../../src/infrastructure/persistence/json-task-repository.ts"
import { createTaskMcpServer } from "../../src/mcp/server.ts"

const stateDir = process.argv[2]
if (!stateDir) throw new Error("Missing test state directory")
const server = createTaskMcpServer(new McpTaskService(new JsonTaskRepository(stateDir), "/test-project"))
await server.connect(new StdioServerTransport())
