import {
  BoxRenderable,
  InputRenderable,
  InputRenderableEvents,
  RGBA,
  StyledText,
  TextRenderable,
  type CliRenderer,
  type KeyEvent,
  type TextChunk,
} from "@opentui/core"
import { fitText } from "./task-list.ts"

export interface SearchCandidate {
  repository: string
  id: string
  title: string
  projectName: string
  updatedAt: string
}

export interface SearchResult {
  repository: string
  id: string
}

const DIALOG_BACKGROUND = "#282a36"
const SELECTED_BACKGROUND = "#334155"
const ROW_COLOR = "#cbd5e1"
const SELECTED_ROW_COLOR = "#ffffff"
const MUTED_COLOR = "#8b949e"

const DIALOG_HEIGHT_RATIO = 0.6
const DIALOG_WIDTH_RATIO = 0.7
// Border, padding, query input, counter, hint, and the gaps between them.
const DIALOG_CHROME_ROWS = 10
// Border and padding on both sides.
const DIALOG_CHROME_WIDTH = 4
const MIN_ROW_WIDTH = 20

const DIACRITICS = /\p{Diacritic}/gu
const WORD_BOUNDARY = /[\s\-_/.:]/

function normalize(value: string): string {
  return value.normalize("NFD").replace(DIACRITICS, "").toLowerCase()
}

function singleLine(value: string): string {
  return value.replace(/\s+/g, " ").trim()
}

/**
 * Fuzzy score for a subsequence match, or `undefined` when `query` characters do not appear in
 * `value` in order. Contiguous runs and matches at a word start score higher than scattered ones.
 */
export function fuzzyScore(query: string, value: string): number | undefined {
  const needle = normalize(query)
  if (needle.length === 0) return 0
  const haystack = normalize(value)
  let score = 0
  let cursor = 0
  let previous = -2
  for (const char of needle) {
    const found = haystack.indexOf(char, cursor)
    if (found < 0) return undefined
    score += 1
    if (found === previous + 1) {
      score += 1.5
    } else {
      score -= Math.min(1.5, (found - cursor) * 0.05)
    }
    if (found === 0 || WORD_BOUNDARY.test(haystack[found - 1] ?? "")) score += 3
    previous = found
    cursor = found + 1
  }
  if (haystack.includes(needle)) score += 4
  return score
}

function candidateFields(candidate: SearchCandidate): readonly string[] {
  return [candidate.title, candidate.id, candidate.projectName, candidate.repository]
}

interface ScoredCandidate {
  candidate: SearchCandidate
  score: number
  index: number
}

function updatedAtMs(candidate: SearchCandidate): number {
  const parsed = Date.parse(candidate.updatedAt)
  return Number.isNaN(parsed) ? 0 : parsed
}

function compareMatches(left: ScoredCandidate, right: ScoredCandidate): number {
  return (
    updatedAtMs(right.candidate) - updatedAtMs(left.candidate) ||
    right.score - left.score ||
    left.index - right.index
  )
}

/**
 * Keeps the candidates that fuzzy-match every space-separated term. Most recently updated first;
 * equal timestamps rank by match score and then by board order. An empty query keeps every task,
 * most recently updated first.
 */
export function filterCandidates(
  query: string,
  candidates: readonly SearchCandidate[],
): SearchCandidate[] {
  const terms = normalize(query).split(/\s+/).filter((term) => term.length > 0)
  if (terms.length === 0) {
    return candidates
      .map((candidate, index) => ({ candidate, score: 0, index }))
      .sort(compareMatches)
      .map((entry) => entry.candidate)
  }

  const scored: ScoredCandidate[] = []
  for (const [index, candidate] of candidates.entries()) {
    const fields = candidateFields(candidate)
    let total = 0
    let matchedAll = true
    for (const term of terms) {
      let best: number | undefined
      for (const field of fields) {
        const score = fuzzyScore(term, field)
        if (score !== undefined && (best === undefined || score > best)) best = score
      }
      if (best === undefined) {
        matchedAll = false
        break
      }
      total += best
    }
    if (matchedAll) scored.push({ candidate, score: total, index })
  }

  return scored.sort(compareMatches).map((entry) => entry.candidate)
}

export class TaskSearchDialog extends BoxRenderable {
  private readonly renderer: CliRenderer
  private readonly input: InputRenderable
  private readonly results: TextRenderable
  private readonly counter: TextRenderable
  private candidates: readonly SearchCandidate[] = []
  private matches: readonly SearchCandidate[] = []
  private selectedIndex = 0
  private resolve: ((value: SearchResult | undefined) => void) | undefined

  constructor(renderer: CliRenderer) {
    super(renderer, {
      id: "task-search",
      visible: false,
      position: "absolute",
      left: "15%",
      top: "20%",
      width: "70%",
      height: "60%",
      zIndex: 102,
      backgroundColor: DIALOG_BACKGROUND,
      border: true,
      borderStyle: "rounded",
      title: "Search Tasks",
      flexDirection: "column",
      padding: 1,
      gap: 1,
    })

    this.renderer = renderer
    this.input = new InputRenderable(renderer, {
      id: "task-search-query",
      width: "100%",
      placeholder: "Type to fuzzy search by id, title, or project",
    })
    this.results = new TextRenderable(renderer, {
      id: "task-search-results",
      content: "",
      flexGrow: 1,
      wrapMode: "none",
    })
    this.counter = new TextRenderable(renderer, {
      id: "task-search-counter",
      content: "",
      fg: MUTED_COLOR,
      flexShrink: 0,
    })

    this.input.on(InputRenderableEvents.INPUT, () => this.applyFilter())

    this.add(this.input)
    this.add(this.results)
    this.add(this.counter)
    this.add(
      new TextRenderable(renderer, {
        id: "task-search-hint",
        content: "↑↓ move · Enter jump to task · Esc cancel",
        fg: MUTED_COLOR,
        flexShrink: 0,
      }),
    )
  }

  open(candidates: readonly SearchCandidate[]): Promise<SearchResult | undefined> {
    this.candidates = [...candidates]
    this.input.value = ""
    this.selectedIndex = 0
    this.applyFilter()
    this.visible = true
    this.input.focus()
    return new Promise<SearchResult | undefined>((resolve) => {
      this.resolve = resolve
    })
  }

  handleKey(key: KeyEvent): boolean {
    if (key.name === "escape") {
      this.finish(undefined)
      return true
    }
    if (key.name === "up" || (key.ctrl && key.name === "p")) {
      this.move(-1)
      return true
    }
    if (key.name === "down" || (key.ctrl && key.name === "n")) {
      this.move(1)
      return true
    }
    if (key.name === "return") {
      this.finish(this.selectedMatch())
      return true
    }
    // Printable keys and backspace belong to the query input, which filters on its own event.
    return false
  }

  private applyFilter(): void {
    this.matches = filterCandidates(this.input.value, this.candidates)
    this.selectedIndex = 0
    this.renderResults()
  }

  private move(delta: number): void {
    if (this.matches.length === 0) return
    const next = Math.min(this.matches.length - 1, Math.max(0, this.selectedIndex + delta))
    if (next === this.selectedIndex) return
    this.selectedIndex = next
    this.renderResults()
  }

  private selectedMatch(): SearchResult | undefined {
    const candidate = this.matches[this.selectedIndex]
    return candidate === undefined
      ? undefined
      : { repository: candidate.repository, id: candidate.id }
  }

  private visibleRowCount(): number {
    return Math.max(
      1,
      Math.floor(this.renderer.height * DIALOG_HEIGHT_RATIO) - DIALOG_CHROME_ROWS,
    )
  }

  private rowWidth(): number {
    return Math.max(
      MIN_ROW_WIDTH,
      Math.floor(this.renderer.width * DIALOG_WIDTH_RATIO) - DIALOG_CHROME_WIDTH,
    )
  }

  private rowText(candidate: SearchCandidate, selected: boolean): string {
    const cursor = selected ? "> " : "  "
    return `${cursor}${candidate.id}  ${singleLine(candidate.title)}  ${candidate.projectName}`
  }

  private renderResults(): void {
    const total = this.candidates.length
    if (this.matches.length === 0) {
      this.results.content = total === 0 ? "No tasks on the board." : "No tasks match."
      this.counter.content = total === 0 ? "" : `0 of ${total} tasks`
      return
    }

    const visible = this.visibleRowCount()
    const lastStart = Math.max(0, this.matches.length - visible)
    const start = Math.min(
      Math.max(0, this.selectedIndex - Math.floor(visible / 2)),
      lastStart,
    )
    const end = Math.min(this.matches.length, start + visible)
    const width = this.rowWidth()
    const selectedBackground = RGBA.fromHex(SELECTED_BACKGROUND)
    const rowColor = RGBA.fromHex(ROW_COLOR)
    const selectedRowColor = RGBA.fromHex(SELECTED_ROW_COLOR)
    const chunks: TextChunk[] = []

    for (let index = start; index < end; index++) {
      if (index > start) chunks.push({ __isChunk: true, text: "\n" })
      const candidate = this.matches[index]!
      const selected = index === this.selectedIndex
      chunks.push({
        __isChunk: true,
        text: fitText(this.rowText(candidate, selected), width),
        fg: selected ? selectedRowColor : rowColor,
        bg: selected ? selectedBackground : undefined,
      })
    }

    this.results.content = new StyledText(chunks)
    this.counter.content = `${this.matches.length} of ${total} tasks`
  }

  private finish(result: SearchResult | undefined): void {
    this.visible = false
    this.input.blur()
    const resolve = this.resolve
    this.resolve = undefined
    resolve?.(result)
  }
}
