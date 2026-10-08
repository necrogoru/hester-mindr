import { describe, expect, test } from "bun:test"
import type { CliRenderer } from "@opentui/core"
import { TaskFormDialog } from "../src/ui/task-form.ts"

describe("TaskFormDialog", () => {
  test("uses an opaque background so form text stays separate from the board", () => {
    const renderer = {
      requestRender() {},
      registerLifecyclePass() {},
      unregisterLifecyclePass() {},
    } as unknown as CliRenderer
    const dialog = new TaskFormDialog(renderer)

    expect(dialog.backgroundColor.a).toBe(1)

    dialog.destroy()
  })
})
