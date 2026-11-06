import type { ExecutionStatus } from "../domain/execution.ts"

/**
 * Spinner frames for a working agent. Each glyph is a Nerd Font Material Design
 * `circle_slice` icon, so the row animates without depending on a braille font.
 */
export const WORKING_STATUS_FRAMES: readonly string[] = [
  "\u{f0a9e}",
  "\u{f0a9f}",
  "\u{f0aa0}",
  "\u{f0aa1}",
  "\u{f0aa2}",
  "\u{f0aa3}",
  "\u{f0aa4}",
  "\u{f0aa5}",
]

const STATIC_GLYPHS: Record<Exclude<ExecutionStatus, "starting" | "running">, string> = {
  blocked: "\u{f479}",
  idle: "\u{f03e5}",
  done: "\u{f05e0}",
  failed: "\u{f0159}",
  cancelled: "\u{f073a}",
  stopped: "\u{f0666}",
  unknown: "\u{f02d7}",
}

const STATUS_COLORS: Record<ExecutionStatus, string> = {
  starting: "#f9e2af",
  running: "#89b4fa",
  blocked: "#f38ba8",
  idle: "#a6e3a1",
  done: "#94e2d5",
  failed: "#f38ba8",
  cancelled: "#6c7086",
  stopped: "#6c7086",
  unknown: "#6c7086",
}

/** Returns the Herdr-style agent glyph, cycling the spinner while the agent works. */
export function executionStatusGlyph(status: ExecutionStatus, frame = 0): string {
  if (status === "starting" || status === "running") {
    const normalized = Number.isFinite(frame) ? Math.trunc(frame) : 0
    const index =
      ((normalized % WORKING_STATUS_FRAMES.length) + WORKING_STATUS_FRAMES.length) %
      WORKING_STATUS_FRAMES.length
    return WORKING_STATUS_FRAMES[index] ?? (WORKING_STATUS_FRAMES[0] as string)
  }
  return STATIC_GLYPHS[status]
}

/** Uses the workspace blue for running agents and the matching status colors otherwise. */
export function executionStatusColor(status: ExecutionStatus): string {
  return STATUS_COLORS[status]
}

export function isExecutionStatusAnimated(status: ExecutionStatus): boolean {
  return status === "starting" || status === "running"
}
