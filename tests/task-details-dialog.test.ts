import { afterEach, describe, expect, test } from "bun:test"
import { CodeRenderable, TextAttributes, type KeyEvent, type Renderable } from "@opentui/core"
import { createTestRenderer } from "@opentui/core/testing"
import type { Task } from "../src/domain/task.ts"
import { TaskDetailsDialog } from "../src/ui/task-details.ts"

const task: Task = {
  id: "TASK-001",
  repository: "/repo",
  title: "Readable task details",
  description: "The view dialog should cover the board behind it.",
  status: "pending",
  createdAt: "2024-01-01T00:00:00.000Z",
  updatedAt: "2024-01-01T00:00:00.000Z",
}

async function waitForHighlighting(node: Renderable): Promise<void> {
  if (node instanceof CodeRenderable) await node.highlightingDone
  await Promise.all(node.getChildren().map(waitForHighlighting))
}

describe("task details dialog", () => {
  let destroyRenderer: (() => void) | undefined

  afterEach(() => {
    destroyRenderer?.()
    destroyRenderer = undefined
  })

  test("uses an opaque background so view content is readable", async () => {
    const setup = await createTestRenderer({ width: 80, height: 24 })
    const { renderer } = setup
    destroyRenderer = () => renderer.destroy()

    const dialog = new TaskDetailsDialog(renderer, { copy: async () => false })
    renderer.root.add(dialog)
    dialog.open(task, undefined)
    await setup.flush()
    await waitForHighlighting(dialog)

    const titleSpan = setup
      .captureSpans()
      .lines.flatMap((line) => line.spans)
      .find((span) => span.text.includes(task.title))

    expect(titleSpan?.bg.a).toBeGreaterThan(0)
  })

  test("renders Markdown descriptions while copying the original source", async () => {
    const setup = await createTestRenderer({ width: 100, height: 42 })
    const { renderer } = setup
    destroyRenderer = () => renderer.destroy()
    const copied: string[] = []
    const dialog = new TaskDetailsDialog(renderer, {
      async copy(text) {
        copied.push(text)
        return true
      },
    })
    renderer.root.add(dialog)
    const description = "## Checklist\n\n- Run **all** checks\n"
    dialog.open({ ...task, title: "Release *candidate*", description }, undefined)
    await setup.flush()
    await waitForHighlighting(dialog)
    await setup.flush()

    const frame = setup.captureCharFrame()
    expect(frame).toContain("Checklist")
    expect(frame).not.toContain("## Checklist")
    expect(frame).not.toContain("**all**")
    expect(frame).toContain("Title: Release *candidate*")
    expect(frame).toContain("Images:")
    const bold = setup.captureSpans().lines.flatMap((line) => line.spans)
      .find((span) => span.text === "all")
    expect((bold?.attributes ?? 0) & TextAttributes.BOLD).toBe(TextAttributes.BOLD)

    dialog.handleKey({ name: "d" } as KeyEvent)
    expect(copied).toEqual([description])
  })

  test("scrolls from a long Markdown description to the task metadata", async () => {
    const setup = await createTestRenderer({ width: 100, height: 30 })
    const { renderer } = setup
    destroyRenderer = () => renderer.destroy()
    const dialog = new TaskDetailsDialog(renderer, { copy: async () => false })
    renderer.root.add(dialog)
    dialog.open({ ...task, description: `${"A paragraph of task details.\n\n".repeat(18)}**Last step**` }, undefined)
    await setup.flush()
    await waitForHighlighting(dialog)
    await setup.flush()
    expect(setup.captureCharFrame()).not.toContain("Images:")

    for (let row = 0; row < 60; row++) dialog.handleKey({ name: "down" } as KeyEvent)
    await setup.flush()

    const frame = setup.captureCharFrame()
    expect(frame).toContain("Last step")
    expect(frame).toContain("Images:")
    expect(frame).toContain("Execution:")
  })
})
