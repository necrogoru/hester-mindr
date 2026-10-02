import { describe, expect, test } from "bun:test"
import { taskActionForKey } from "../src/ui/board-keymap.ts"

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
