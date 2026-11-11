import type { AgentKind } from "../../domain/agent.ts"
import type { AgentAdapter, AgentAdapterResolver } from "./agent-adapter.ts"

export class AgentAdapterRegistry implements AgentAdapterResolver {
  private readonly adapters = new Map<AgentKind, AgentAdapter>()

  constructor(adapters: Iterable<AgentAdapter>) {
    for (const adapter of adapters) {
      this.adapters.set(adapter.kind, adapter)
    }
  }

  resolve(kind: AgentKind): AgentAdapter {
    const adapter = this.adapters.get(kind)
    if (adapter === undefined) {
      throw new Error(`No agent adapter registered for "${kind}".`)
    }
    return adapter
  }
}
