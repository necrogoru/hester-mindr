import type { AgentAdapter } from "./agent-adapter.ts"
import type { HerdrClient } from "../herdr/herdr-client.ts"
import type { AgentKind, AgentStartContext } from "../../domain/agent.ts"

export class OpenCodeAdapter implements AgentAdapter {
  readonly kind: AgentKind = "opencode"

  constructor(private readonly herdr: HerdrClient) {}

  start(context: AgentStartContext): Promise<void> {
    return this.herdr.startAgent({
      name: context.name,
      kind: context.kind,
      paneId: context.paneId,
    })
  }

  prompt(agentName: string, prompt: string): Promise<void> {
    return this.herdr.promptAgent(agentName, prompt)
  }
}
