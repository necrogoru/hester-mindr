import { describe, expect, test } from "bun:test"
import { ClaudeAdapter } from "../src/infrastructure/agents/claude-adapter.ts"
import { FakeHerdrClient } from "./fakes.ts"

describe("ClaudeAdapter", () => {
  test("starts Claude Code and submits the task prompt through Herdr", async () => {
    const herdr = new FakeHerdrClient()
    const adapter = new ClaudeAdapter(herdr)

    expect(adapter.kind).toBe("claude")
    await adapter.start({
      name: "claude-task-001-shop-a1b2c3",
      kind: "claude",
      paneId: "pane-harness",
      cwd: "/repo/.herdr/worktrees/task-001-shop-a1b2c3",
    })
    await adapter.prompt("claude-task-001-shop-a1b2c3", "Implement the requested change.")

    expect(herdr.startAgentCalls).toEqual([
      { name: "claude-task-001-shop-a1b2c3", kind: "claude", paneId: "pane-harness" },
    ])
    expect(herdr.promptCalls).toEqual([
      {
        agentName: "claude-task-001-shop-a1b2c3",
        prompt: "Implement the requested change.",
      },
    ])
  })
})
