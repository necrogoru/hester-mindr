import { RGBA, StyledText, type TextChunk } from "@opentui/core"

export interface KeyHint {
  key: string
  label: string
}

export const BOARD_KEY_HINTS: readonly KeyHint[] = [
  { key: "↑↓", label: "Navigate" },
  { key: "gg", label: "Top" },
  { key: "G", label: "Bottom" },
  { key: "go", label: "Project Top" },
  { key: "/", label: "Search" },
  { key: "f", label: "Filters" },
  { key: "Enter", label: "Open" },
  { key: "v", label: "View" },
  { key: "n/N", label: "Task/Project" },
  { key: "s", label: "Start" },
  { key: "h", label: "Hold" },
  { key: "c", label: "Cancel" },
  { key: "d", label: "Delete" },
  { key: "D", label: "Done" },
  { key: "r", label: "Refresh" },
  { key: "?", label: "Help" },
  { key: "q", label: "Quit" },
]

const HINT_GAP = "  "
const KEY_COLOR = "#cbd5e1"
const LABEL_COLOR = "#888888"

function hintText(hint: KeyHint): string {
  return `${hint.key} ${hint.label}`
}

/** Packs hints into lines no wider than `width`, breaking only between hints. */
export function packKeyHints(hints: readonly KeyHint[], width: number): KeyHint[][] {
  const lines: KeyHint[][] = []
  let current: KeyHint[] = []
  let used = 0
  for (const hint of hints) {
    const hintWidth = Bun.stringWidth(hintText(hint))
    const needed = current.length === 0 ? hintWidth : used + HINT_GAP.length + hintWidth
    if (current.length > 0 && needed > width) {
      lines.push(current)
      current = [hint]
      used = hintWidth
    } else {
      current.push(hint)
      used = needed
    }
  }
  if (current.length > 0) lines.push(current)
  return lines
}

export function keyHintsText(hints: readonly KeyHint[], width: number): string {
  return packKeyHints(hints, width)
    .map((line) => line.map(hintText).join(HINT_GAP))
    .join("\n")
}

export function styledKeyHints(hints: readonly KeyHint[], width: number): StyledText {
  const key = RGBA.fromHex(KEY_COLOR)
  const label = RGBA.fromHex(LABEL_COLOR)
  const chunks: TextChunk[] = []
  for (const [lineIndex, line] of packKeyHints(hints, width).entries()) {
    if (lineIndex > 0) chunks.push({ __isChunk: true, text: "\n" })
    for (const [hintIndex, hint] of line.entries()) {
      const gap = hintIndex === 0 ? "" : HINT_GAP
      chunks.push({ __isChunk: true, text: `${gap}${hint.key}`, fg: key })
      chunks.push({ __isChunk: true, text: ` ${hint.label}`, fg: label })
    }
  }
  return new StyledText(chunks)
}
