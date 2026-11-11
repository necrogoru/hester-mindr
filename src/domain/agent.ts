export type AgentKind = "claude" | "codex" | "kimi" | "opencode"

export type AgentStatus = "working" | "blocked" | "idle" | "done" | "unknown"

export interface AgentStartContext {
  name: string
  kind: AgentKind
  paneId: string
  cwd: string
}

export const AGENT_KINDS: readonly AgentKind[] = ["claude", "codex", "kimi", "opencode"]

export const DEFAULT_AGENT_KIND: AgentKind = "claude"

export const AGENT_STATUSES: readonly AgentStatus[] = [
  "working",
  "blocked",
  "idle",
  "done",
  "unknown",
]

export function isAgentKind(value: string): value is AgentKind {
  return (AGENT_KINDS as readonly string[]).includes(value)
}

export function isAgentStatus(value: string): value is AgentStatus {
  return (AGENT_STATUSES as readonly string[]).includes(value)
}
