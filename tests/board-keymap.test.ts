import { describe, expect, test } from "bun:test"
import { movementForKey, taskActionForKey } from "../src/ui/board-keymap.ts"

describe("taskActionForKey", () => {
  test("lowercase d maps to Delete", () => {
    expect(taskActionForKey("d", false)).toBe("delete")
  })

  test("uppercase D maps to Done", () => {
    expect(taskActionForKey("d", true)).toBe("done")
    expect(taskActionForKey("D", true)).toBe("done")
    expect(taskActionForKey("D", false)).toBe("done")
  })

  test("other keys have no task action", () => {
    expect(taskActionForKey("x", false)).toBeUndefined()
  })
})

describe("movementForKey", () => {
  test("arrows and hjkl move one row", () => {
    expect(movementForKey("up", false, false)).toEqual({ move: "up", gPending: false })
    expect(movementForKey("down", false, false)).toEqual({ move: "down", gPending: false })
    expect(movementForKey("k", false, false)).toEqual({ move: "up", gPending: false })
    expect(movementForKey("j", false, false)).toEqual({ move: "down", gPending: false })
  })

  test("a single g only arms the prefix", () => {
    expect(movementForKey("g", false, false)).toEqual({ gPending: true })
  })

  test("a second g jumps to the top and re-arms nothing", () => {
    expect(movementForKey("g", false, true)).toEqual({ move: "top", gPending: false })
  })

  test("G jumps to the bottom whether it arrives shifted or uppercase", () => {
    expect(movementForKey("g", true, true)).toEqual({ move: "bottom", gPending: false })
    expect(movementForKey("G", false, false)).toEqual({ move: "bottom", gPending: false })
  })

  test("go jumps to the first task of the current project", () => {
    expect(movementForKey("o", false, true)).toEqual({ move: "project-top", gPending: false })
    // Without the armed prefix, `o` is not a movement key.
    expect(movementForKey("o", false, false)).toEqual({ gPending: false })
    expect(movementForKey("o", true, true)).toEqual({ gPending: false })
  })

  test("any other key disarms a pending g", () => {
    expect(movementForKey("j", false, true)).toEqual({ move: "down", gPending: false })
    expect(movementForKey("x", false, true)).toEqual({ gPending: false })
    expect(movementForKey("g", false, false)).toEqual({ gPending: true })
  })
})
