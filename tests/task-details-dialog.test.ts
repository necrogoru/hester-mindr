import { afterEach, describe, expect, test } from "bun:test"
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

    const titleSpan = setup
      .captureSpans()
      .lines.flatMap((line) => line.spans)
      .find((span) => span.text.includes(task.title))

    expect(titleSpan?.bg.a).toBeGreaterThan(0)
  })
})
