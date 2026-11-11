import { afterEach, describe, expect, test } from "bun:test"
import type { KeyEvent } from "@opentui/core"
import { createTestRenderer } from "@opentui/core/testing"
import { AGENT_KINDS, type AgentKind } from "../src/domain/agent.ts"
import { cycleHarness, harnessLabel } from "../src/ui/harness.ts"
import { TaskFormDialog } from "../src/ui/task-form.ts"

describe("cycleHarness", () => {
  test("cycles forward and wraps", () => {
    expect(cycleHarness("claude", 1)).toBe("codex")
    expect(cycleHarness("codex", 1)).toBe("kimi")
    expect(cycleHarness("kimi", 1)).toBe("opencode")
    expect(cycleHarness("opencode", 1)).toBe("claude")
  })

  test("cycles backward and wraps", () => {
    expect(cycleHarness("claude", -1)).toBe("opencode")
    expect(cycleHarness("opencode", -1)).toBe("kimi")
    expect(cycleHarness("kimi", -1)).toBe("codex")
    expect(cycleHarness("codex", -1)).toBe("claude")
  })

  test("labels every kind", () => {
    expect(AGENT_KINDS.map(harnessLabel)).toEqual(["Claude", "Codex", "Kimi Code", "OpenCode"])
  })
})

describe("TaskFormDialog", () => {
  let destroyRenderer: (() => void) | undefined

  afterEach(() => {
    destroyRenderer?.()
    destroyRenderer = undefined
  })

  async function openForm(harness?: AgentKind) {
    const setup = await createTestRenderer({ width: 100, height: 30 })
    destroyRenderer = () => setup.renderer.destroy()

    const dialog = new TaskFormDialog(setup.renderer)
    setup.renderer.root.add(dialog)
    const result = dialog.open({ heading: "New Task", title: "Task", description: "", harness })
    await setup.flush()
    return { setup, dialog, result }
  }

  test("uses an opaque background so form text stays separate from the board", async () => {
    const { dialog } = await openForm()

    expect(dialog.backgroundColor.a).toBe(1)
  })

  test("reaches the harness with Tab, cycles it with the arrows, and returns the choice", async () => {
    const { setup, dialog, result } = await openForm("codex")

    dialog.handleKey({ name: "tab" } as KeyEvent)
    dialog.handleKey({ name: "tab" } as KeyEvent)
    dialog.handleKey({ name: "right" } as KeyEvent)
    await setup.flush()
    expect(setup.captureCharFrame()).toContain("‹ Kimi Code ›")

    dialog.handleKey({ ctrl: true, name: "s" } as KeyEvent)
    await setup.flush()

    expect(await result).toEqual({ title: "Task", description: "", harness: "kimi" })
  })

  test("defaults the harness to Claude", async () => {
    const { dialog, result } = await openForm()

    dialog.handleKey({ ctrl: true, name: "s" } as KeyEvent)

    expect(await result).toEqual({ title: "Task", description: "", harness: "claude" })
  })
})
