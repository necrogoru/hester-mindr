import { describe, expect, test } from "bun:test"
import { OpenCodeAdapter } from "../src/infrastructure/agents/opencode-adapter.ts"
import { FakeHerdrClient } from "./fakes.ts"

describe("OpenCodeAdapter", () => {
  test("delegates start and prompt to the Herdr client", async () => {
    const herdr = new FakeHerdrClient()
    const adapter = new OpenCodeAdapter(herdr)

    expect(adapter.kind).toBe("opencode")

    await adapter.start({
      name: "agent-task-001-abcdef",
      kind: "opencode",
      paneId: "pane-1",
      cwd: "/worktrees/task-001-demo",
    })
    await adapter.prompt("agent-task-001-abcdef", "do the thing")

    expect(herdr.startAgentCalls).toEqual([
      { name: "agent-task-001-abcdef", kind: "opencode", paneId: "pane-1" },
    ])
    expect(herdr.promptCalls).toEqual([
      { agentName: "agent-task-001-abcdef", prompt: "do the thing" },
    ])
  })
})
