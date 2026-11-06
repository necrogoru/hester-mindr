import { isAgentStatus, type AgentKind, type AgentStatus } from "../../domain/agent.ts"

export interface HerdrWorkspace {
  workspaceId: string
  tabId: string
  rootPaneId: string
}

export interface CreateWorkspaceInput {
  cwd: string
  label: string
}

export interface CreateTabInput {
  workspaceId: string
  cwd: string
  label: string
}

export interface HerdrTab {
  tabId: string
  rootPaneId: string
}

export interface StartAgentInput {
  name: string
  kind: AgentKind
  paneId: string
}

export interface HerdrClient {
  createWorkspace(input: CreateWorkspaceInput): Promise<HerdrWorkspace>

  createTab(input: CreateTabInput): Promise<HerdrTab>

  renameTab(tabId: string, label: string): Promise<void>

  closeWorkspace(workspaceId: string): Promise<void>

  workspaceExists(workspaceId: string): Promise<boolean>

  focusWorkspace(workspaceId: string): Promise<void>

  startAgent(input: StartAgentInput): Promise<void>

  promptAgent(name: string, prompt: string): Promise<void>

  interruptAgent(target: string): Promise<void>

  isAgentPresent(target: string): Promise<boolean>

  getAgentStatus(target: string): Promise<AgentStatus>
}

export class HerdrCommandError extends Error {
  constructor(
    message: string,
    readonly args: string[],
    readonly stderr: string,
    readonly exitCode: number,
  ) {
    super(message)
    this.name = "HerdrCommandError"
  }
}

interface HerdrRunResult {
  stdout: string
  stderr: string
  exitCode: number
}

export class BunHerdrClient implements HerdrClient {
  private readonly herdrBin: string

  constructor(herdrBin: string = process.env.HERDR_BIN_PATH ?? "herdr") {
    this.herdrBin = herdrBin
  }

  async createWorkspace(input: CreateWorkspaceInput): Promise<HerdrWorkspace> {
    const args = [
      "workspace",
      "create",
      "--cwd",
      input.cwd,
      "--label",
      input.label,
      "--no-focus",
    ]
    const json = await this.runJson(args)
    const result = isRecord(json) ? json.result : undefined
    const workspaceId =
      getString(result, "workspace", "workspace_id") ??
      getString(result, "workspace_id") ??
      ""
    const tabId = getString(result, "tab", "tab_id") ?? getString(result, "tab_id") ?? ""
    const rootPaneId = getString(result, "root_pane", "pane_id") ?? ""
    if (workspaceId === "" || tabId === "" || rootPaneId === "") {
      throw new HerdrCommandError(
        "herdr workspace create response is missing workspace, tab, or root pane identifiers.",
        args,
        "",
        0,
      )
    }
    return { workspaceId, tabId, rootPaneId }
  }

  async createTab(input: CreateTabInput): Promise<HerdrTab> {
    const args = [
      "tab",
      "create",
      "--workspace",
      input.workspaceId,
      "--cwd",
      input.cwd,
      "--label",
      input.label,
      "--no-focus",
    ]
    const json = await this.runJson(args)
    const result = isRecord(json) ? json.result : undefined
    const tabId = getString(result, "tab", "tab_id") ?? ""
    const rootPaneId = getString(result, "root_pane", "pane_id") ?? ""
    if (tabId === "" || rootPaneId === "") {
      throw new HerdrCommandError(
        "herdr tab create response is missing tab or root pane identifiers.",
        args,
        "",
        0,
      )
    }
    return { tabId, rootPaneId }
  }

  async renameTab(tabId: string, label: string): Promise<void> {
    await this.runOrThrow(["tab", "rename", tabId, label])
  }

  async closeWorkspace(workspaceId: string): Promise<void> {
    await this.runOrThrow(["workspace", "close", workspaceId])
  }

  async workspaceExists(workspaceId: string): Promise<boolean> {
    const args = ["workspace", "list"]
    const json = await this.runJson(args)
    const result = isRecord(json) ? json.result : undefined
    const workspaces =
      isRecord(result) && Array.isArray(result.workspaces) ? result.workspaces : undefined
    if (!workspaces) {
      throw new HerdrCommandError(
        "herdr workspace list response is missing its workspaces array.",
        args,
        "",
        0,
      )
    }
    return workspaces.some(
      (workspace) => isRecord(workspace) && workspace.workspace_id === workspaceId,
    )
  }

  async focusWorkspace(workspaceId: string): Promise<void> {
    await this.runOrThrow(["workspace", "focus", workspaceId])
  }

  async startAgent(input: StartAgentInput): Promise<void> {
    await this.runOrThrow([
      "agent",
      "start",
      input.name,
      "--kind",
      input.kind,
      "--pane",
      input.paneId,
      "--timeout",
      "60000",
    ])
  }

  async promptAgent(name: string, prompt: string): Promise<void> {
    await this.runOrThrow(["agent", "prompt", name, prompt])
  }

  async interruptAgent(target: string): Promise<void> {
    await this.runOrThrow(["agent", "send-keys", target, "ctrl+c"])
  }

  async isAgentPresent(target: string): Promise<boolean> {
    const args = ["agent", "list"]
    const json = await this.runJson(args)
    const result = isRecord(json) ? json.result : undefined
    const agents = isRecord(result) && Array.isArray(result.agents) ? result.agents : undefined
    if (!agents) {
      throw new HerdrCommandError(
        "herdr agent list response is missing its agents array.",
        args,
        "",
        0,
      )
    }
    return agents.some(
      (agent) =>
        isRecord(agent) &&
        (agent.name === target || agent.pane_id === target),
    )
  }

  async getAgentStatus(target: string): Promise<AgentStatus> {
    const args = ["agent", "get", target]
    const result = await this.run(args)
    if (result.exitCode !== 0) return "unknown"

    let parsed: unknown
    try {
      parsed = JSON.parse(result.stdout.trim())
    } catch {
      return "unknown"
    }

    const root = isRecord(parsed) ? parsed : undefined
    const nested = root && isRecord(root.result) ? root.result : undefined
    const agent = nested && isRecord(nested.agent) ? nested.agent : undefined
    const value =
      getString(agent, "agent_status") ?? getString(nested, "agent_status")
    if (value === undefined) return "unknown"
    if (!isAgentStatus(value)) {
      throw new HerdrCommandError(
        `Unexpected agent status "${value}" for ${target}.`,
        args,
        result.stderr,
        result.exitCode,
      )
    }
    return value
  }

  private async runJson(args: string[]): Promise<unknown> {
    const result = await this.runOrThrow(args)
    try {
      return JSON.parse(result.stdout.trim())
    } catch (error) {
      throw new HerdrCommandError(
        `Failed to parse JSON from herdr ${args.join(" ")}: ${errorMessage(error)}`,
        args,
        result.stderr,
        result.exitCode,
      )
    }
  }

  private async runOrThrow(args: string[]): Promise<HerdrRunResult> {
    const result = await this.run(args)
    if (result.exitCode !== 0) {
      const stderr = result.stderr.trim().replace(/\s+/g, " ")
      throw new HerdrCommandError(
        `herdr ${args.join(" ")} failed with exit code ${result.exitCode}.${
          stderr === "" ? "" : ` Herdr said: ${stderr}`
        }`,
        args,
        result.stderr,
        result.exitCode,
      )
    }
    return result
  }

  private async run(args: string[]): Promise<HerdrRunResult> {
    try {
      const proc = Bun.spawn([this.herdrBin, ...args], {
        stdout: "pipe",
        stderr: "pipe",
      })
      const [stdout, stderr, exitCode] = await Promise.all([
        readStream(proc.stdout),
        readStream(proc.stderr),
        proc.exited,
      ])
      return { stdout, stderr, exitCode }
    } catch (error) {
      return { stdout: "", stderr: errorMessage(error), exitCode: -1 }
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function getString(source: unknown, ...path: string[]): string | undefined {
  let current: unknown = source
  for (const key of path) {
    if (!isRecord(current)) return undefined
    current = current[key]
  }
  return typeof current === "string" ? current : undefined
}

async function readStream(
  stream: ReadableStream<Uint8Array> | undefined,
): Promise<string> {
  if (stream === undefined) return ""
  return await new Response(stream).text()
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
