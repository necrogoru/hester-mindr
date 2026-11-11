import { join } from "node:path"
import { BunGitClient } from "./infrastructure/git/git-client.ts"
import { BunHerdrClient } from "./infrastructure/herdr/herdr-client.ts"
import { AgentAdapterRegistry } from "./infrastructure/agents/agent-adapter-registry.ts"
import { HerdrAgentAdapter } from "./infrastructure/agents/herdr-agent-adapter.ts"
import { AGENT_KINDS } from "./domain/agent.ts"
import { JsonTaskRepository } from "./infrastructure/persistence/json-task-repository.ts"
import { JsonlLogger } from "./infrastructure/logging/logger.ts"
import { SystemClipboardClient } from "./infrastructure/clipboard/clipboard-client.ts"
import {
  configFilePath,
  loadConfig,
  resolveConfigDir,
  resolveLegacyStateDir,
  resolveStateDir,
  type AppConfig,
} from "./config/config.ts"
import { TaskService } from "./app/task-service.ts"
import { ProjectService } from "./app/project-service.ts"
import { TaskWorkflowService } from "./app/task-workflow-service.ts"
import { ExecutionService } from "./app/execution-service.ts"
import { DiffStatService } from "./app/diff-stat-service.ts"
import { resolveSessionRepository } from "./app/repository-resolver.ts"
import { resolvePluginRepositoryContext } from "./app/herdr-plugin-context.ts"
import { HesterMindrApp } from "./ui/app.ts"

function fail(error: unknown): never {
  const message = error instanceof Error ? error.message : String(error)
  process.stderr.write(`Hester Mindr failed to start: ${message}\n`)
  process.exit(1)
}

function loadConfigOrFail(configDir: string): AppConfig {
  try {
    return loadConfig(configDir)
  } catch (error) {
    fail(error)
  }
}

async function loadRepository(repository: JsonTaskRepository): Promise<void> {
  try {
    await repository.load()
  } catch (error) {
    fail(error)
  }
}

async function main(): Promise<void> {
  const configDir = resolveConfigDir()
  const stateDir = resolveStateDir()
  const configPath = configFilePath(configDir)

  const loadedConfig = loadConfigOrFail(configDir)

  const git = new BunGitClient()
  const inHerdr = process.env.HERDR_ENV === "1"
  const invocationDirectory = inHerdr
    ? resolvePluginRepositoryContext(
      process.env.HERDR_PLUGIN_CONTEXT_JSON,
      process.env.HESTER_MINDR_INVOCATION_DIRECTORY,
    )
    : process.cwd()
  const resolution = invocationDirectory === undefined
    ? { repository: loadedConfig.repository, source: "config" as const }
    : await resolveSessionRepository(git, invocationDirectory, loadedConfig.repository)
  const config: AppConfig = { ...loadedConfig, repository: resolution.repository }
  const repositoryContext =
    invocationDirectory !== undefined && resolution.source === "detected"
      ? resolution.repository
      : undefined

  const repository = new JsonTaskRepository(stateDir, resolveLegacyStateDir())
  await loadRepository(repository)

  const herdr = new BunHerdrClient()
  const agents = new AgentAdapterRegistry(
    AGENT_KINDS.map((kind) => new HerdrAgentAdapter(herdr, kind)),
  )
  const clipboard = new SystemClipboardClient()
  const logger = new JsonlLogger(join(stateDir, "logs"))
  for (const warning of repository.listMigrationWarnings()) {
    logger.info("state.migration.warning", { warning })
  }
  logger.info("repository.resolved", {
    repository: config.repository,
    source: resolution.source,
  })
  const taskService = new TaskService(repository)
  const projectService = new ProjectService(repository, git, config)
  const executionService = new ExecutionService({ repository, git, herdr, agents, config, logger })
  const taskWorkflowService = new TaskWorkflowService(taskService, executionService)
  const diffStatService = new DiffStatService({ repository, git, config, logger })

  await new HesterMindrApp({
    taskService,
    projectService,
    taskWorkflowService,
    executionService,
    diffStatService,
    clipboard,
    config,
    repositoryContext,
    initialAction:
      process.env.HERDR_PLUGIN_ENTRYPOINT_ID === "new-task" || process.argv.includes("--new-task")
        ? "new-task"
        : undefined,
    logger,
    configPath,
    stateDir,
  }).run()
}

try {
  await main()
} catch (error) {
  fail(error)
}
