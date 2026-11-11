import type { AgentKind, AgentStartContext } from "../../domain/agent.ts"
import type { HerdrClient } from "../herdr/herdr-client.ts"
import type { AgentAdapter } from "./agent-adapter.ts"

export class HerdrAgentAdapter implements AgentAdapter {
  constructor(
    private readonly herdr: HerdrClient,
    readonly kind: AgentKind,
  ) {}

  async start(context: AgentStartContext): Promise<void> {
    await this.herdr.startAgent({
      name: context.name,
      kind: this.kind,
      paneId: context.paneId,
    })
  }

  async prompt(agentName: string, prompt: string): Promise<void> {
    await this.herdr.promptAgent(agentName, prompt)
  }
}
