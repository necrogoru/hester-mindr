import {
  BoxRenderable,
  RGBA,
  StyledText,
  TextAttributes,
  TextRenderable,
  type CliRenderer,
  type KeyEvent,
  type TextChunk,
} from "@opentui/core"
import type { TaskStatus } from "../domain/task.ts"
import { TASK_STATUSES } from "../domain/task.ts"
import {
  filterWithHiddenRepository,
  filterWithHiddenStatus,
  NO_TASK_FILTER,
  type FilterProject,
  type TaskFilter,
} from "./task-filter.ts"
import { fitText } from "./task-list.ts"
import { taskStatusLabel } from "./task-status.ts"

const DIALOG_BACKGROUND = "#282a36"
const SELECTED_BACKGROUND = "#334155"
const ROW_COLOR = "#cbd5e1"
const SELECTED_ROW_COLOR = "#ffffff"
const MUTED_COLOR = "#8b949e"
const CHECKED_COLOR = "#4ade80"
const CHECKED_MARK = "[x]"
const UNCHECKED_MARK = "[ ]"

const DIALOG_HEIGHT_RATIO = 0.7
const DIALOG_WIDTH_RATIO = 0.7
// Border, padding, instruction, hint, gaps between them, and a spare row.
const DIALOG_CHROME_ROWS = 8
// Border and padding on both sides.
const DIALOG_CHROME_WIDTH = 4
// Cursor, checkbox, and the space after it.
const ROW_PREFIX_WIDTH = 6
const MIN_ROW_WIDTH = 30

export interface FilterDialogOptions {
  projects: readonly FilterProject[]
}

type FilterEntry =
  | { kind: "status"; status: TaskStatus }
  | { kind: "project"; repository: string }

type FilterLine =
  | { kind: "heading"; text: string }
  | { kind: "note"; text: string }
  | { kind: "entry"; entryIndex: number }
  | { kind: "blank" }

function chunk(text: string, style: { fg?: string; bold?: boolean; bg?: string } = {}): TextChunk {
  return {
    __isChunk: true,
    text,
    fg: style.fg === undefined ? undefined : RGBA.fromHex(style.fg),
    bg: style.bg === undefined ? undefined : RGBA.fromHex(style.bg),
    attributes: style.bold ? TextAttributes.BOLD : TextAttributes.NONE,
  }
}

/**
 * Board filter modal. Statuses and projects are listed as a single checklist where a checked
 * row means visible; changes are applied as they happen and closing keeps them.
 */
export class TaskFilterDialog extends BoxRenderable {
  private readonly renderer: CliRenderer
  private readonly content: TextRenderable
  private projects: readonly FilterProject[] = []
  private entries: readonly FilterEntry[] = []
  private filter: TaskFilter = NO_TASK_FILTER
  private selectedIndex = 0
  private resolve: ((value: TaskFilter) => void) | undefined
  private onChange: ((value: TaskFilter) => void) | undefined

  constructor(renderer: CliRenderer) {
    super(renderer, {
      id: "task-filter",
      visible: false,
      position: "absolute",
      left: "15%",
      top: "15%",
      width: "70%",
      height: "70%",
      zIndex: 103,
      backgroundColor: DIALOG_BACKGROUND,
      border: true,
      borderStyle: "rounded",
      title: "Filters",
      flexDirection: "column",
      padding: 1,
      gap: 1,
    })

    this.renderer = renderer
    this.content = new TextRenderable(renderer, {
      id: "task-filter-content",
      content: "",
      flexGrow: 1,
      flexShrink: 1,
      wrapMode: "none",
    })

    this.add(
      new TextRenderable(renderer, {
        id: "task-filter-instruction",
        content: "Checked statuses and projects are visible on the board.",
        fg: MUTED_COLOR,
        flexShrink: 0,
      }),
    )
    this.add(this.content)
    this.add(
      new TextRenderable(renderer, {
        id: "task-filter-hint",
        content: "↑↓ move · Space toggle · a show all · Esc close",
        fg: MUTED_COLOR,
        flexShrink: 0,
      }),
    )
  }

  open(
    filter: TaskFilter,
    options: FilterDialogOptions,
    onChange: (value: TaskFilter) => void,
  ): Promise<TaskFilter> {
    this.filter = filter
    this.projects = [...options.projects].sort(
      (left, right) => left.name.localeCompare(right.name) || left.repository.localeCompare(right.repository),
    )
    this.entries = [
      ...TASK_STATUSES.map((status): FilterEntry => ({ kind: "status", status })),
      ...this.projects.map((project): FilterEntry => ({ kind: "project", repository: project.repository })),
    ]
    this.selectedIndex = 0
    this.onChange = onChange
    this.renderContent()
    this.visible = true
    return new Promise<TaskFilter>((resolve) => {
      this.resolve = resolve
    })
  }

  handleKey(key: KeyEvent): boolean {
    if (key.name === "escape" || key.name === "q") {
      this.finish()
      return true
    }
    if (key.name === "up") {
      this.move(-1)
      return true
    }
    if (key.name === "down") {
      this.move(1)
      return true
    }
    if (key.name === "space" || key.name === "return") {
      this.toggleSelected()
      return true
    }
    if (key.name === "a" && !key.shift) {
      this.filter = NO_TASK_FILTER
      this.onChange?.(this.filter)
      this.renderContent()
      return true
    }
    return false
  }

  private move(delta: number): void {
    if (this.entries.length === 0) return
    const next = Math.min(this.entries.length - 1, Math.max(0, this.selectedIndex + delta))
    if (next === this.selectedIndex) return
    this.selectedIndex = next
    this.renderContent()
  }

  private toggleSelected(): void {
    const entry = this.entries[this.selectedIndex]
    if (!entry) return
    this.filter =
      entry.kind === "status"
        ? filterWithHiddenStatus(this.filter, entry.status)
        : filterWithHiddenRepository(this.filter, entry.repository)
    this.onChange?.(this.filter)
    this.renderContent()
  }

  private visibleRowCount(): number {
    return Math.max(1, Math.floor(this.renderer.height * DIALOG_HEIGHT_RATIO) - DIALOG_CHROME_ROWS)
  }

  private rowWidth(): number {
    return Math.max(
      MIN_ROW_WIDTH,
      Math.floor(this.renderer.width * DIALOG_WIDTH_RATIO) - DIALOG_CHROME_WIDTH,
    )
  }

  private lines(): FilterLine[] {
    const lines: FilterLine[] = [{ kind: "heading", text: "Status" }]
    for (let index = 0; index < TASK_STATUSES.length; index++) {
      lines.push({ kind: "entry", entryIndex: index })
    }
    lines.push({ kind: "blank" })
    lines.push({ kind: "heading", text: "Project" })
    if (this.projects.length === 0) {
      lines.push({ kind: "note", text: "No registered projects" })
      return lines
    }
    for (let index = TASK_STATUSES.length; index < this.entries.length; index++) {
      lines.push({ kind: "entry", entryIndex: index })
    }
    return lines
  }

  private renderContent(): void {
    const lines = this.lines()
    const selectedLine = lines.findIndex(
      (line) => line.kind === "entry" && line.entryIndex === this.selectedIndex,
    )
    const visible = this.visibleRowCount()
    const start = Math.min(
      Math.max(0, selectedLine - Math.floor(visible / 2)),
      Math.max(0, lines.length - visible),
    )
    const end = Math.min(lines.length, start + visible)
    const width = this.rowWidth()
    const chunks: TextChunk[] = []

    for (let index = start; index < end; index++) {
      if (index > start) chunks.push(chunk("\n"))
      const line = lines[index]!
      switch (line.kind) {
        case "heading":
          chunks.push(chunk(line.text, { fg: MUTED_COLOR, bold: true }))
          break
        case "note":
          chunks.push(chunk(`  ${line.text}`, { fg: MUTED_COLOR }))
          break
        case "blank":
          break
        case "entry":
          chunks.push(...this.entryChunks(line.entryIndex, width))
          break
      }
    }

    this.content.content = new StyledText(chunks)
  }

  private entryChunks(entryIndex: number, width: number): TextChunk[] {
    const entry = this.entries[entryIndex]!
    const selected = entryIndex === this.selectedIndex
    const background = selected ? SELECTED_BACKGROUND : undefined
    const labelColor = selected ? SELECTED_ROW_COLOR : ROW_COLOR
    const checked = this.isChecked(entry)
    const cursor = selected ? "> " : "  "
    const labelWidth = width - ROW_PREFIX_WIDTH
    const chunks: TextChunk[] = [
      chunk(`${cursor}${checked ? CHECKED_MARK : UNCHECKED_MARK} `, {
        fg: checked ? CHECKED_COLOR : MUTED_COLOR,
        bg: background,
      }),
    ]

    if (entry.kind === "status") {
      chunks.push(chunk(fitText(taskStatusLabel(entry.status), labelWidth), { fg: labelColor, bg: background }))
      return chunks
    }

    const project = this.projects.find((candidate) => candidate.repository === entry.repository)
    const name = project?.name ?? entry.repository
    const nameWidth = Math.min(Bun.stringWidth(name), labelWidth)
    chunks.push(chunk(fitText(name, nameWidth), { fg: labelColor, bg: background }))
    if (nameWidth < labelWidth) {
      const path = project === undefined ? "" : `  ${project.repository}`
      chunks.push(chunk(fitText(path, labelWidth - nameWidth), { fg: MUTED_COLOR, bg: background }))
    }
    return chunks
  }

  private isChecked(entry: FilterEntry): boolean {
    return entry.kind === "status"
      ? !this.filter.hiddenStatuses.has(entry.status)
      : !this.filter.hiddenRepositories.has(entry.repository)
  }

  private finish(): void {
    this.visible = false
    const resolve = this.resolve
    this.resolve = undefined
    this.onChange = undefined
    resolve?.(this.filter)
  }
}
