import { describe, expect, test } from "bun:test"
import type { ExecutionStatus } from "../src/domain/execution.ts"
import {
  WORKING_STATUS_FRAMES,
  executionStatusColor,
  executionStatusGlyph,
  isExecutionStatusAnimated,
} from "../src/ui/execution-status.ts"

const STATIC_GLYPHS: Array<[ExecutionStatus, string]> = [
  ["blocked", "\u{f479}"],
  ["idle", "\u{f03e5}"],
  ["done", "\u{f05e0}"],
  ["failed", "\u{f0159}"],
  ["cancelled", "\u{f073a}"],
  ["stopped", "\u{f0666}"],
  ["unknown", "\u{f02d7}"],
]

describe("execution status presentation", () => {
  test("uses the agreed Nerd Font glyph for each static status", () => {
    for (const [status, glyph] of STATIC_GLYPHS) {
      expect(executionStatusGlyph(status, 0)).toBe(glyph)
      expect(executionStatusGlyph(status, 5)).toBe(glyph)
    }
  })

  test("cycles the working glyph through its eight frames and wraps", () => {
    expect(executionStatusGlyph("starting", 0)).toBe(WORKING_STATUS_FRAMES[0] as string)
    expect(executionStatusGlyph("running", 0)).toBe(WORKING_STATUS_FRAMES[0] as string)
    expect(executionStatusGlyph("running", 1)).toBe(WORKING_STATUS_FRAMES[1] as string)
    expect(executionStatusGlyph("running", 7)).toBe(WORKING_STATUS_FRAMES[7] as string)
    expect(executionStatusGlyph("running", 8)).toBe(WORKING_STATUS_FRAMES[0] as string)
    expect(executionStatusGlyph("running", 9)).toBe(WORKING_STATUS_FRAMES[1] as string)
  })

  test("normalizes negative and fractional animation frames", () => {
    expect(executionStatusGlyph("running", -1)).toBe(WORKING_STATUS_FRAMES[7] as string)
    expect(executionStatusGlyph("running", 1.9)).toBe(WORKING_STATUS_FRAMES[1] as string)
  })

  test("uses the workspace blue for running while preserving other status colors", () => {
    expect(executionStatusColor("starting")).toBe("#f9e2af")
    expect(executionStatusColor("running")).toBe("#89b4fa")
    expect(executionStatusColor("blocked")).toBe("#f38ba8")
    expect(executionStatusColor("failed")).toBe("#f38ba8")
    expect(executionStatusColor("done")).toBe("#94e2d5")
    expect(executionStatusColor("idle")).toBe("#a6e3a1")
    expect(executionStatusColor("unknown")).toBe("#6c7086")
  })

  test("animates only the states that mean the agent is working", () => {
    expect(isExecutionStatusAnimated("starting")).toBe(true)
    expect(isExecutionStatusAnimated("running")).toBe(true)
    for (const status of [
      "blocked",
      "idle",
      "done",
      "failed",
      "cancelled",
      "stopped",
      "unknown",
    ] as const) {
      expect(isExecutionStatusAnimated(status)).toBe(false)
    }
  })
})
