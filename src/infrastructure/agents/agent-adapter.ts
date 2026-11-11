import type { AgentKind, AgentStartContext } from "../../domain/agent.ts"

export interface AgentAdapter {
  readonly kind: AgentKind

  start(context: AgentStartContext): Promise<void>

  prompt(agentName: string, prompt: string): Promise<void>
}

export interface AgentAdapterResolver {
  resolve(kind: AgentKind): AgentAdapter
}
