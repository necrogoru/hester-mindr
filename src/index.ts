import { join } from "node:path"
import { BunGitClient } from "./infrastructure/git/git-client.ts"
import { BunHerdrClient } from "./infrastructure/herdr/herdr-client.ts"
import { OpenCodeAdapter } from "./infrastructure/agents/opencode-adapter.ts"
import { JsonTaskRepository } from "./infrastructure/persistence/json-task-repository.ts"
import { JsonlLogger } from "./infrastructure/logging/logger.ts"
import {
  configFilePath,
  loadConfig,
  resolveConfigDir,
  resolveStateDir,
  type AppConfig,
} from "./config/config.ts"
import { TaskService } from "./app/task-service.ts"
import { ExecutionService } from "./app/execution-service.ts"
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

  const config = loadConfigOrFail(configDir)

  const repository = new JsonTaskRepository(stateDir)
  await loadRepository(repository)

  const git = new BunGitClient()
  const herdr = new BunHerdrClient()
  const agents = new OpenCodeAdapter(herdr)
  const logger = new JsonlLogger(join(stateDir, "logs"))
  const taskService = new TaskService(repository)
  const executionService = new ExecutionService({ repository, git, herdr, agents, config, logger })

  await new HesterMindrApp({
    taskService,
    executionService,
    config,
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
