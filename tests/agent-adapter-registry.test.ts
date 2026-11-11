import { describe, expect, test } from "bun:test"
import { AGENT_KINDS } from "../src/domain/agent.ts"
import { AgentAdapterRegistry } from "../src/infrastructure/agents/agent-adapter-registry.ts"
import { FakeAgentAdapter } from "./fakes.ts"

describe("AgentAdapterRegistry", () => {
  test("resolves the adapter registered for each kind", () => {
    const adapters = AGENT_KINDS.map((kind) => new FakeAgentAdapter(kind))
    const registry = new AgentAdapterRegistry(adapters)

    for (const adapter of adapters) {
      expect(registry.resolve(adapter.kind)).toBe(adapter)
    }
  })

  test("fails clearly for an unregistered kind", () => {
    const registry = new AgentAdapterRegistry([new FakeAgentAdapter("claude")])

    expect(() => registry.resolve("codex")).toThrow('No agent adapter registered for "codex".')
  })
})
