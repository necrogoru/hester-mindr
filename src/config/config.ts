import { homedir } from "node:os"
import { isAbsolute, join, resolve } from "node:path"
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs"

export interface AppConfig {
  repository: string
  baseBranch: string
  worktreeDirectory: string
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "ConfigError"
  }
}

export function resolveConfigDir(): string {
  return process.env.HERDR_PLUGIN_CONFIG_DIR ?? join(homedir(), ".config", "herdr", "plugins", "config", "hester-mindr")
}

export function resolveStateDir(): string {
  return process.env.HERDR_PLUGIN_STATE_DIR ?? join(homedir(), ".local", "state", "herdr-hester-mindr")
}

export function expandHome(input: string): string {
  if (input === "~") return homedir()
  if (input.startsWith("~/")) return join(homedir(), input.slice(2))
  return input
}

function defaultWorktreeDirectory(): string {
  return join(homedir(), ".local", "share", "herdr-hester-mindr", "worktrees")
}

export function defaultConfig(): AppConfig {
  return {
    repository: process.cwd(),
    baseBranch: "main",
    worktreeDirectory: defaultWorktreeDirectory(),
  }
}

export function configFilePath(configDir: string = resolveConfigDir()): string {
  return join(configDir, "config.json")
}

export function loadConfig(configDir: string = resolveConfigDir()): AppConfig {
  const path = configFilePath(configDir)

  if (!existsSync(path)) {
    const config = defaultConfig()
    writeDefaultConfig(config, configDir)
    return config
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"))
  } catch (error) {
    throw new ConfigError(`Configuration at ${path} is not valid JSON: ${(error as Error).message}`)
  }

  if (typeof parsed !== "object" || parsed === null) {
    throw new ConfigError(`Configuration at ${path} must be a JSON object.`)
  }

  const record = parsed as Record<string, unknown>
  const repository = record.repository
  const baseBranch = record.baseBranch
  const worktreeDirectory = record.worktreeDirectory

  if (typeof repository !== "string" || repository.trim() === "") {
    throw new ConfigError(`Configuration at ${path} is missing a valid "repository" path.`)
  }
  if (typeof baseBranch !== "string" || baseBranch.trim() === "") {
    throw new ConfigError(`Configuration at ${path} is missing a valid "baseBranch".`)
  }
  if (typeof worktreeDirectory !== "string" || worktreeDirectory.trim() === "") {
    throw new ConfigError(`Configuration at ${path} is missing a valid "worktreeDirectory".`)
  }

  const expandedRepository = expandHome(repository)
  return {
    repository: isAbsolute(expandedRepository) ? expandedRepository : resolve(expandedRepository),
    baseBranch,
    worktreeDirectory: expandHome(worktreeDirectory),
  }
}

export function writeDefaultConfig(config: AppConfig = defaultConfig(), configDir: string = resolveConfigDir()): string {
  const dir = configDir
  mkdirSync(dir, { recursive: true })
  const path = join(dir, "config.json")
  writeFileSync(path, `${JSON.stringify(config, null, 2)}\n`, "utf8")
  return path
}
