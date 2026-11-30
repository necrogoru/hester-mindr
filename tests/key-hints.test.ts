import { describe, expect, test } from "bun:test"
import { BOARD_KEY_HINTS, keyHintsText, packKeyHints, styledKeyHints } from "../src/ui/key-hints.ts"

describe("key hints", () => {
  test("keeps every board hint on one line when the width allows", () => {
    expect(keyHintsText(BOARD_KEY_HINTS, 200)).toBe(
      "↑↓ Navigate  gg Top  G Bottom  go Project Top  / Search  f Filters  Enter Open  v View  n/N Task/Project  s Start  h Hold  c Cancel  d Delete  D Done  r Refresh  ? Help  q Quit",
    )
  })

  test("wraps only between hints so a key never separates from its label", () => {
    const text = keyHintsText(BOARD_KEY_HINTS, 86)
    expect(text).toBe(
      "↑↓ Navigate  gg Top  G Bottom  go Project Top  / Search  f Filters  Enter Open  v View\n" +
        "n/N Task/Project  s Start  h Hold  c Cancel  d Delete  D Done  r Refresh  ? Help\n" +
        "q Quit",
    )
    for (const line of text.split("\n")) expect(Bun.stringWidth(line)).toBeLessThanOrEqual(86)
  })

  test("keeps a hint wider than the line on a line of its own", () => {
    expect(packKeyHints([{ key: "x", label: "Very long label" }, { key: "y", label: "Yes" }], 5)).toEqual([
      [{ key: "x", label: "Very long label" }],
      [{ key: "y", label: "Yes" }],
    ])
  })

  test("colors keys brighter than their labels", () => {
    const chunks = styledKeyHints([{ key: "q", label: "Quit" }], 80).chunks
    expect(chunks.map((chunk) => chunk.text)).toEqual(["q", " Quit"])
    expect(chunks[0]?.fg?.toInts()).toEqual([203, 213, 225, 255])
    expect(chunks[1]?.fg?.toInts()).toEqual([136, 136, 136, 255])
  })
})
