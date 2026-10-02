export type AgentKind = "opencode" | "claude"

export type AgentStatus = "working" | "blocked" | "idle" | "done" | "unknown"

export interface AgentStartContext {
  name: string
  kind: AgentKind
  paneId: string
  cwd: string
}

export const AGENT_KINDS: readonly AgentKind[] = ["opencode", "claude"]

export const AGENT_STATUSES: readonly AgentStatus[] = [
  "working",
  "blocked",
  "idle",
  "done",
  "unknown",
]

export function isAgentStatus(value: string): value is AgentStatus {
  return (AGENT_STATUSES as readonly string[]).includes(value)
}
