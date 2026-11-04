export type TaskShortcutAction = "delete" | "done"

/**
 * Directions the board cursor can move, including Vim's first and last row jumps and the first
 * task of the project that owns the cursor.
 */
export type BoardMove = "up" | "down" | "top" | "bottom" | "project-top"

export interface MovementResolution {
  move?: BoardMove
  /** True while the first `g` waits for a second `g` that jumps to the top. */
  gPending: boolean
}

export function taskActionForKey(name: string, shift: boolean): TaskShortcutAction | undefined {
  if (name === "D" || (name === "d" && shift)) return "done"
  if (name === "d" && !shift) return "delete"
  return undefined
}

/**
 * Resolves board movement keys: `gg` (top), `G` (bottom), and `go` (first task in the current
 * project). OpenTUI reports shifted letters as either the uppercase name or the lowercase name
 * plus `shift`, so both spellings are accepted. The `g` prefix is disarmed by the next key.
 */
export function movementForKey(name: string, shift: boolean, gPending: boolean): MovementResolution {
  if (name === "g" && !shift) {
    return gPending ? { move: "top", gPending: false } : { gPending: true }
  }
  if (name === "G" || (name === "g" && shift)) return { move: "bottom", gPending: false }
  if (gPending && name === "o" && !shift) return { move: "project-top", gPending: false }
  switch (name) {
    case "up":
    case "k":
      return { move: "up", gPending: false }
    case "down":
    case "j":
      return { move: "down", gPending: false }
    default:
      return { gPending: false }
  }
}
