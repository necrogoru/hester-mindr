import { expect, spyOn, test } from "bun:test"
import { createTestRenderer } from "@opentui/core/testing"
import { copySelections } from "../src/ui/selection-copy.ts"

test("falls back to the terminal clipboard when system copying fails", async () => {
  const { renderer } = await createTestRenderer({ width: 40, height: 10 })
  const fallback = spyOn(renderer, "copyToClipboardOSC52").mockReturnValue(true)
  const stop = copySelections(renderer, { copy: async () => { throw new Error("unavailable") } })
  try {
    renderer.emit("selection", { getSelectedText: () => "selected text" })
    await Promise.resolve()
    await Promise.resolve()
    expect(fallback).toHaveBeenCalledWith("selected text")
    renderer.emit("selection", { getSelectedText: () => "" })
    expect(fallback).toHaveBeenCalledTimes(1)
    stop()
    renderer.emit("selection", { getSelectedText: () => "ignored" })
    await Promise.resolve()
    expect(fallback).toHaveBeenCalledTimes(1)
  } finally {
    stop()
    renderer.destroy()
  }
})
