import { describe, expect, test } from "bun:test"
import { AGENT_KINDS } from "../src/domain/agent.ts"
import { HerdrAgentAdapter } from "../src/infrastructure/agents/herdr-agent-adapter.ts"
import { FakeHerdrClient } from "./fakes.ts"

describe("HerdrAgentAdapter", () => {
  for (const kind of AGENT_KINDS) {
    test(`${kind} starts and prompts through Herdr with its own kind`, async () => {
      const herdr = new FakeHerdrClient()
      const adapter = new HerdrAgentAdapter(herdr, kind)
      const name = `${kind}-task-001-shop-a1b2c3`

      expect(adapter.kind).toBe(kind)

      await adapter.start({
        name,
        kind,
        paneId: "pane-harness",
        cwd: "/repo/.herdr/worktrees/task-001-shop-a1b2c3",
      })
      await adapter.prompt(name, "Implement the requested change.")

      expect(herdr.startAgentCalls).toEqual([{ name, kind, paneId: "pane-harness" }])
      expect(herdr.promptCalls).toEqual([
        { agentName: name, prompt: "Implement the requested change." },
      ])
    })
  }
})
