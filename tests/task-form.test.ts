import { afterEach, describe, expect, test } from "bun:test"
import type { KeyEvent } from "@opentui/core"
import { createTestRenderer } from "@opentui/core/testing"
import { AGENT_KINDS, type AgentKind } from "../src/domain/agent.ts"
import { cycleHarness, harnessLabel } from "../src/ui/harness.ts"
import { TaskFormDialog } from "../src/ui/task-form.ts"
import { FakeTaskImageService } from "./fakes.ts"

const clipboard = { copy: async () => false }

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
    const setup = await createTestRenderer({ width: 100, height: 40 })
    destroyRenderer = () => setup.renderer.destroy()

    const images = new FakeTaskImageService()
    const dialog = new TaskFormDialog(setup.renderer, images, clipboard)
    setup.renderer.root.add(dialog)
    const result = dialog.open({
      heading: "New Task",
      repository: "/repo/shop",
      taskId: "TASK-001",
      title: "Task",
      description: "",
      harness,
    })
    await setup.flush()
    return { setup, dialog, result, images }
  }

  test("uses an opaque background so form text stays separate from the board", async () => {
    const { dialog } = await openForm()

    expect(dialog.backgroundColor.a).toBe(1)
  })

  test("saves Markdown with its indentation and line breaks intact", async () => {
    const { setup, dialog, result } = await openForm()
    const markdown = "    bun test\n\n## Steps\n\n- Run **all** checks\n"

    dialog.handleKey({ name: "tab" } as KeyEvent)
    await setup.mockInput.pasteBracketedText(markdown)
    dialog.handleKey({ ctrl: true, name: "s" } as KeyEvent)

    expect((await result)?.description).toBe(markdown)
  })

  test("reaches the harness with Tab, cycles it with the arrows, and returns the choice", async () => {
    const { setup, dialog, result } = await openForm("codex")

    dialog.handleKey({ name: "tab" } as KeyEvent)
    dialog.handleKey({ name: "tab" } as KeyEvent)
    dialog.handleKey({ name: "tab" } as KeyEvent)
    dialog.handleKey({ name: "right" } as KeyEvent)
    await setup.flush()
    expect(setup.captureCharFrame()).toContain("‹ Kimi Code ›")

    dialog.handleKey({ ctrl: true, name: "s" } as KeyEvent)
    await setup.flush()

    expect(await result).toEqual({
      title: "Task",
      description: "",
      harness: "kimi",
      images: [],
    })
  })

  test("defaults the harness to Claude", async () => {
    const { dialog, result } = await openForm()

    dialog.handleKey({ ctrl: true, name: "s" } as KeyEvent)

    expect(await result).toEqual({
      title: "Task",
      description: "",
      harness: "claude",
      images: [],
    })
  })

  test("attaches an image typed as a path", async () => {
    const { setup, dialog, result, images } = await openForm()

    dialog.handleKey({ name: "tab" } as KeyEvent)
    dialog.handleKey({ name: "tab" } as KeyEvent)
    await setup.mockInput.typeText("/tmp/screenshot.png")
    dialog.handleKey({ name: "return" } as KeyEvent)
    await setup.waitFor(() => images.added.length === 1)
    await setup.flush()

    expect(setup.captureCharFrame()).toContain("screenshot.png")

    dialog.handleKey({ ctrl: true, name: "s" } as KeyEvent)
    const form = await result

    expect(form?.images).toHaveLength(1)
    expect(form?.images[0]?.fileName).toBe("screenshot.png")
    expect(images.added[0]?.source).toBe("path")
  })

  test("attaches an image typed as a URL", async () => {
    const { setup, dialog, result, images } = await openForm()

    dialog.handleKey({ name: "tab" } as KeyEvent)
    dialog.handleKey({ name: "tab" } as KeyEvent)
    await setup.mockInput.typeText("https://example.com/design.png")
    dialog.handleKey({ name: "return" } as KeyEvent)
    await setup.waitFor(() => images.added.length === 1)

    dialog.handleKey({ ctrl: true, name: "s" } as KeyEvent)
    const form = await result

    expect(form?.images).toHaveLength(1)
    expect(images.added[0]).toMatchObject({
      input: "https://example.com/design.png",
      source: "url",
    })
  })

  test("attaches a file chosen with the system picker", async () => {
    const { setup, dialog, result, images } = await openForm()
    images.pickedPath = "/tmp/from-picker.jpg"

    dialog.handleKey({ name: "tab" } as KeyEvent)
    dialog.handleKey({ name: "tab" } as KeyEvent)
    dialog.handleKey({ ctrl: true, name: "o" } as KeyEvent)
    await setup.waitFor(() => images.added.length === 1)

    dialog.handleKey({ ctrl: true, name: "s" } as KeyEvent)
    const form = await result

    expect(form?.images[0]?.fileName).toBe("from-picker.jpg")
    expect(images.added[0]?.source).toBe("picker")
  })

  test("keeps multiple images attached", async () => {
    const { setup, dialog, result, images } = await openForm()

    dialog.handleKey({ name: "tab" } as KeyEvent)
    dialog.handleKey({ name: "tab" } as KeyEvent)
    dialog.handleKey({ ctrl: true, name: "v" } as KeyEvent)
    await setup.waitFor(() => images.added.length === 1)
    dialog.handleKey({ ctrl: true, name: "v" } as KeyEvent)
    await setup.waitFor(() => images.added.length === 2)

    dialog.handleKey({ ctrl: true, name: "s" } as KeyEvent)

    expect((await result)?.images).toHaveLength(2)
  })

  test("attaches an image pasted from the clipboard", async () => {
    const { setup, dialog, result, images } = await openForm()

    dialog.handleKey({ name: "tab" } as KeyEvent)
    dialog.handleKey({ name: "tab" } as KeyEvent)
    dialog.handleKey({ ctrl: true, name: "v" } as KeyEvent)
    await setup.waitFor(() => images.added.length === 1)

    dialog.handleKey({ ctrl: true, name: "s" } as KeyEvent)
    const form = await result

    expect(form?.images[0]?.source).toBe("clipboard")
  })

  test("removes the last attached image with ctrl+x", async () => {
    const { setup, dialog, result, images } = await openForm()

    dialog.handleKey({ name: "tab" } as KeyEvent)
    dialog.handleKey({ name: "tab" } as KeyEvent)
    dialog.handleKey({ ctrl: true, name: "v" } as KeyEvent)
    await setup.waitFor(() => images.added.length === 1)
    dialog.handleKey({ ctrl: true, name: "x" } as KeyEvent)
    await setup.flush()

    dialog.handleKey({ ctrl: true, name: "s" } as KeyEvent)

    expect((await result)?.images).toEqual([])
  })
})
