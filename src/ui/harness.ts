import { AGENT_KINDS, type AgentKind } from "../domain/agent.ts"

const HARNESS_LABELS: Record<AgentKind, string> = {
  claude: "Claude",
  codex: "Codex",
  kimi: "Kimi Code",
  opencode: "OpenCode",
}

export function harnessLabel(kind: AgentKind): string {
  return HARNESS_LABELS[kind]
}

export function cycleHarness(kind: AgentKind, direction: 1 | -1): AgentKind {
  const index = AGENT_KINDS.indexOf(kind)
  return AGENT_KINDS[(index + direction + AGENT_KINDS.length) % AGENT_KINDS.length]!
}
