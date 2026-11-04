import { RGBA, StyledText, TextAttributes, type TextChunk } from "@opentui/core"
import { homedir } from "node:os"
import { basename } from "node:path"
import type { Project } from "../domain/project.ts"
import { TASK_STATUSES, type Task } from "../domain/task.ts"
import type { TaskExecution } from "../domain/execution.ts"
import type { BranchDiffStat } from "../domain/diff-stat.ts"
import type { ProjectService } from "../app/project-service.ts"
import type { TaskService } from "../app/task-service.ts"
import type { DiffStatService } from "../app/diff-stat-service.ts"
import {
  DIFF_BLOCK_COUNT,
  diffBlocks,
  formatDeletions,
  formatDiffSummary,
  formatInsertions,
} from "./diff-stat-format.ts"
import {
  isRepositoryVisible,
  isTaskVisible,
  NO_TASK_FILTER,
  type FilterProject,
  type TaskFilter,
} from "./task-filter.ts"
import {
  taskStatusColor,
  taskStatusLabel,
  taskStatusMarker,
} from "./task-status.ts"
import {
  executionStatusColor,
  executionStatusGlyph,
  isExecutionStatusAnimated,
} from "./execution-status.ts"

export interface TaskRow {
  key: string
  task: Task
  execution?: TaskExecution
  diff?: BranchDiffStat
  marker: string
  display: string
}

export interface ProjectTaskGroup {
  repository: string
  name: string
  available: boolean | undefined
  rows: TaskRow[]
}

/**
 * Where the cursor goes after a refresh rebuilds the rows. Without it the selected task is
 * kept by key, which is what the polling refresh and the dialogs rely on.
 */
export interface RefreshSelection {
  /** A task to focus, even when this refresh is the one that just added it. */
  task?: { repository: string; id: string }
  /** A row index to keep, instead of following the selected task to its new position. */
  index?: number
}

// Widths in terminal cells. A zero agent, run, or insertions width hides that column.
export interface TaskColumns {
  id: number
  title: number
  status: number
  agent: number
  run: number
  insertions: number
  deletions: number
}

const COLUMN_GAP = "  "
// Selection cursor, status marker, and the space after it.
const ROW_PREFIX_WIDTH = 4
const MIN_TITLE_WIDTH = 20
const MAX_TITLE_WIDTH = 60
const HEADERS = { id: "ID", title: "TASK", status: "STATUS", agent: "AGENT", run: "RUN", diff: "DIFF" }

const MUTED_COLOR = "#8b949e"
const UNAVAILABLE_COLOR = "#facc15"
const SELECTED_BACKGROUND = "#334155"
const DIFF_ADDED_COLOR = "#3fb950"
const DIFF_DELETED_COLOR = "#f85149"
const DIFF_NEUTRAL_COLOR = "#484f58"
const DIFF_BLOCK = "■"

const segmenter = new Intl.Segmenter()

function textWidth(value: string): number {
  return Bun.stringWidth(value)
}

// Pads or truncates to exactly `width` cells, ending truncated text with an ellipsis.
export function fitText(value: string, width: number): string {
  if (width <= 0) return ""
  const current = textWidth(value)
  if (current <= width) return value + " ".repeat(width - current)
  let kept = ""
  let used = 0
  for (const { segment } of segmenter.segment(value)) {
    const segmentWidth = textWidth(segment)
    if (used + segmentWidth > width - 1) break
    kept += segment
    used += segmentWidth
  }
  return `${kept}…${" ".repeat(width - 1 - used)}`
}

function padStart(value: string, width: number): string {
  return " ".repeat(Math.max(0, width - textWidth(value))) + value
}

export function displayPath(path: string, home: string): string {
  if (home === "" || home === "/") return path
  if (path === home) return "~"
  return path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path
}

function singleLine(value: string): string {
  return value.replace(/\s+/g, " ").trim()
}

function chunk(
  text: string,
  style: { fg?: string; bold?: boolean } = {},
): TextChunk {
  return {
    __isChunk: true,
    text,
    fg: style.fg === undefined ? undefined : RGBA.fromHex(style.fg),
    attributes: style.bold ? TextAttributes.BOLD : TextAttributes.NONE,
  }
}

function formatRow(task: Task, execution: TaskExecution | undefined): string {
  const base = `${taskStatusMarker(task.status)} ${task.id}  ${singleLine(task.title)}  ${taskStatusLabel(task.status)}`
  return execution === undefined ? base : `${base}  ${execution.agent.kind}  ${execution.status}`
}

function projectName(repository: string, project: Project | undefined): string {
  if (project) return project.name
  if (repository === "") return "Unassigned legacy tasks"
  return basename(repository) || repository
}

function taskKey(repository: string, id: string): string {
  return JSON.stringify([repository, id])
}

/**
 * Orders the rows of a project group: status first, then the most recently updated task, so what
 * was touched last sits at the top of its status. The ID breaks ties, which keeps the order stable
 * when two tasks share an update timestamp.
 */
function compareGroupTasks(left: Task, right: Task): number {
  const statusDifference = TASK_STATUSES.indexOf(left.status) - TASK_STATUSES.indexOf(right.status)
  return statusDifference || compareRecency(left, right) || left.id.localeCompare(right.id)
}

function compareRecency(left: Task, right: Task): number {
  const difference = Date.parse(right.updatedAt) - Date.parse(left.updatedAt)
  return Number.isNaN(difference) ? 0 : difference
}

function diffWidth(columns: TaskColumns): number {
  return columns.insertions === 0 ? 0 : columns.insertions + 1 + columns.deletions + 1 + DIFF_BLOCK_COUNT
}

export class TaskListView {
  private groups: ProjectTaskGroup[] = []
  private rows: TaskRow[] = []
  private selectedIndex = 0
  private availability = new Map<string, boolean>()
  private width: number | undefined
  private animationFrame = 0
  private filter: TaskFilter = NO_TASK_FILTER
  private filterProjects: readonly FilterProject[] = []
  private naturalColumns: TaskColumns = {
    id: HEADERS.id.length,
    title: HEADERS.title.length,
    status: HEADERS.status.length,
    agent: 0,
    run: 0,
    insertions: 0,
    deletions: 0,
  }

  constructor(
    private readonly taskService: TaskService,
    private readonly projectService: ProjectService,
    private readonly diffStats?: Pick<DiffStatService, "getDiffStat">,
    private readonly home: string = homedir(),
  ) {}

  refresh(availability?: ReadonlyMap<string, boolean>, selection?: RefreshSelection): void {
    if (availability) this.availability = new Map(availability)
    const previousKey = this.getSelectedRow()?.key
    const tasks = this.taskService.listTasks()
    const projects = this.projectService.listProjects()
    const projectByRepository = new Map(projects.map((project) => [project.repository, project]))
    const repositoryPaths = new Set<string>([
      ...projects.map((project) => project.repository),
      ...tasks.map((task) => task.repository),
    ])
    const orderedRepositories = [...repositoryPaths].sort((left, right) => {
      const leftName = projectName(left, projectByRepository.get(left))
      const rightName = projectName(right, projectByRepository.get(right))
      return leftName.localeCompare(rightName) || left.localeCompare(right)
    })
    this.filterProjects = orderedRepositories.map((repository) => ({
      repository,
      name: projectName(repository, projectByRepository.get(repository)),
    }))

    this.groups = orderedRepositories
      .filter((repository) => isRepositoryVisible(this.filter, repository))
      .map((repository) => {
        const rows = tasks
          .filter((task) => task.repository === repository && isTaskVisible(this.filter, task))
          .sort(compareGroupTasks)
          .map((task) => {
            const execution = this.taskService.getLatestExecution(repository, task.id)
            return {
              key: taskKey(repository, task.id),
              task,
              execution,
              diff: execution === undefined ? undefined : this.diffStats?.getDiffStat(execution.id),
              marker: taskStatusMarker(task.status),
              display: formatRow(task, execution),
            }
          })

        return {
          repository,
          name: projectName(repository, projectByRepository.get(repository)),
          available: this.availability.get(repository),
          rows,
        }
      })
    this.rows = this.groups.flatMap((group) => group.rows)
    this.naturalColumns = this.measureColumns()
    if (selection?.task) {
      this.selectByKey(taskKey(selection.task.repository, selection.task.id))
    } else if (selection?.index !== undefined) {
      this.selectIndex(selection.index)
    } else {
      this.selectByKey(previousKey)
    }
  }

  /** Replaces the filter used by the next refresh. */
  setFilter(filter: TaskFilter): void {
    this.filter = filter
  }

  getFilter(): TaskFilter {
    return this.filter
  }

  /** Every project the board can show, ignoring the current filter. */
  getFilterProjects(): readonly FilterProject[] {
    return this.filterProjects
  }

  /** Sets the cells available to each row; `undefined` sizes columns to their content. */
  setWidth(width: number | undefined): void {
    this.width = width === undefined ? undefined : Math.max(0, Math.floor(width))
  }

  /** Advances the working spinner without rebuilding rows or changing the refresh signature. */
  setAnimationFrame(frame: number): void {
    this.animationFrame = Number.isFinite(frame) ? Math.max(0, Math.trunc(frame)) : 0
  }

  /** Whether any visible row is showing a working agent. */
  hasAnimatedRows(): boolean {
    return this.rows.some(
      (row) => row.execution !== undefined && isExecutionStatusAnimated(row.execution.status),
    )
  }

  getProjectGroups(): readonly ProjectTaskGroup[] {
    return this.groups
  }

  getRows(): readonly TaskRow[] {
    return this.rows
  }

  getSelectedIndex(): number {
    return this.selectedIndex
  }

  getSelectedRow(): TaskRow | undefined {
    return this.rows[this.selectedIndex]
  }

  getSelectedTask(): Task | undefined {
    return this.getSelectedRow()?.task
  }

  move(delta: number): boolean {
    return this.selectIndex(this.selectedIndex + delta)
  }

  /** Moves the selection to `index`, clamped to the rows on the board. */
  selectIndex(index: number): boolean {
    if (this.rows.length === 0) return false
    const next = Math.min(this.rows.length - 1, Math.max(0, Math.floor(index)))
    if (next === this.selectedIndex) return false
    this.selectedIndex = next
    return true
  }

  /** Moves the selection to the first row of the project group that owns the cursor. */
  selectProjectStart(): boolean {
    const selected = this.getSelectedRow()
    if (!selected) return false
    const group = this.groups.find((candidate) => candidate.rows.includes(selected))
    const first = group?.rows[0]
    if (!first) return false
    return this.selectIndex(this.rows.indexOf(first))
  }

  isSelected(row: TaskRow): boolean {
    return this.rows[this.selectedIndex] === row
  }

  /** Column widths shared by every row and the column header. */
  columns(): TaskColumns {
    const natural = this.naturalColumns
    const title = Math.min(natural.title, MAX_TITLE_WIDTH)
    if (this.width === undefined) return { ...natural, title }
    const fixed = this.lineWidth({ ...natural, title: 0 })
    return { ...natural, title: Math.max(MIN_TITLE_WIDTH, Math.min(title, this.width - fixed)) }
  }

  line(row: TaskRow): string {
    return plainText(this.rowChunks(row))
  }

  styledLine(row: TaskRow): StyledText {
    return new StyledText(this.rowChunks(row))
  }

  columnHeader(): string {
    return plainText(this.columnHeaderChunks())
  }

  styledColumnHeader(): StyledText {
    return new StyledText(this.columnHeaderChunks())
  }

  styledProjectHeader(group: ProjectTaskGroup): StyledText {
    const chunks = [chunk(group.name, { bold: true })]
    if (group.repository !== "") {
      chunks.push(chunk(`${COLUMN_GAP}${displayPath(group.repository, this.home)}`, { fg: MUTED_COLOR }))
    }
    if (group.rows.length > 0) {
      const count = `${group.rows.length} ${group.rows.length === 1 ? "task" : "tasks"}`
      chunks.push(chunk(`${COLUMN_GAP}${count}`, { fg: MUTED_COLOR }))
    }
    if (group.available === false) {
      chunks.push(chunk(`${COLUMN_GAP}[unavailable]`, { fg: UNAVAILABLE_COLOR }))
    }
    return new StyledText(chunks)
  }

  emptyProjectLine(): string {
    const reason = this.filter.hiddenStatuses.size > 0 ? "No tasks match the filters" : "No tasks"
    return `${" ".repeat(ROW_PREFIX_WIDTH)}${reason}`
  }

  renderableId(row: TaskRow): string {
    return `row-${encodeURIComponent(row.key)}`
  }

  signature(): string {
    const groups = this.groups.map((group) =>
      `${group.repository}:${group.name}:${String(group.available)}\n${group.rows
        .map((row) => `${row.key}:${row.display}:${row.diff ? formatDiffSummary(row.diff) : ""}`)
        .join("\n")}`,
    )
    const filter = `${[...this.filter.hiddenStatuses].sort().join(",")}|${[...this.filter.hiddenRepositories].sort().join(",")}`
    return `${this.selectedIndex}:${String(this.width)}:${filter}\n${groups.join("\n")}`
  }

  private measureColumns(): TaskColumns {
    const executions = this.rows.flatMap((row) => (row.execution ? [row.execution] : []))
    const diffs = this.rows.flatMap((row) => (row.diff ? [row.diff] : []))
    const widest = (values: readonly string[], header: string) =>
      Math.max(textWidth(header), ...values.map(textWidth))
    return {
      id: widest(this.rows.map((row) => row.task.id), HEADERS.id),
      title: widest(this.rows.map((row) => singleLine(row.task.title)), HEADERS.title),
      status: widest(this.rows.map((row) => taskStatusLabel(row.task.status)), HEADERS.status),
      agent: executions.length === 0 ? 0 : widest(executions.map((e) => e.agent.kind), HEADERS.agent),
      run:
        executions.length === 0
          ? 0
          : widest(
              executions.map((e) => executionStatusGlyph(e.status, this.animationFrame)),
              HEADERS.run,
            ),
      insertions: diffs.length === 0 ? 0 : widest(diffs.map(formatInsertions), ""),
      deletions: diffs.length === 0 ? 0 : widest(diffs.map(formatDeletions), ""),
    }
  }

  private lineWidth(columns: TaskColumns): number {
    const optional = [columns.agent, columns.run, diffWidth(columns)]
      .filter((width) => width > 0)
      .reduce((total, width) => total + COLUMN_GAP.length + width, 0)
    return ROW_PREFIX_WIDTH + columns.id + COLUMN_GAP.length + columns.title +
      COLUMN_GAP.length + columns.status + optional
  }

  private rowChunks(row: TaskRow): TextChunk[] {
    const columns = this.columns()
    const selected = this.isSelected(row)
    const chunks = [
      chunk(selected ? "> " : "  ", { bold: selected }),
      chunk(row.marker, { fg: taskStatusColor(row.task.status) }),
      chunk(` ${fitText(row.task.id, columns.id)}`, { fg: MUTED_COLOR }),
      chunk(`${COLUMN_GAP}${fitText(singleLine(row.task.title), columns.title)}`, { bold: selected }),
      chunk(`${COLUMN_GAP}${fitText(taskStatusLabel(row.task.status), columns.status)}`, {
        fg: taskStatusColor(row.task.status),
      }),
    ]
    if (columns.agent > 0) {
      chunks.push(chunk(`${COLUMN_GAP}${fitText(row.execution?.agent.kind ?? "", columns.agent)}`, { fg: MUTED_COLOR }))
    }
    if (columns.run > 0) {
      const execution = row.execution
      const glyph =
        execution === undefined ? "" : executionStatusGlyph(execution.status, this.animationFrame)
      const color = execution === undefined ? MUTED_COLOR : executionStatusColor(execution.status)
      chunks.push(chunk(`${COLUMN_GAP}${fitText(glyph, columns.run)}`, { fg: color }))
    }
    if (columns.insertions > 0) {
      chunks.push(...(row.diff ? diffChunks(row.diff, columns) : [chunk(" ".repeat(COLUMN_GAP.length + diffWidth(columns)))]))
    }
    chunks.push(chunk(" ".repeat(Math.max(0, (this.width ?? 0) - this.lineWidth(columns)))))
    if (!selected) return chunks
    const background = RGBA.fromHex(SELECTED_BACKGROUND)
    return chunks.map((part) => ({ ...part, bg: background }))
  }

  private columnHeaderChunks(): TextChunk[] {
    const columns = this.columns()
    const cells = [
      fitText(HEADERS.id, columns.id),
      fitText(HEADERS.title, columns.title),
      fitText(HEADERS.status, columns.status),
    ]
    if (columns.agent > 0) cells.push(fitText(HEADERS.agent, columns.agent))
    if (columns.run > 0) cells.push(fitText(HEADERS.run, columns.run))
    if (columns.insertions > 0) cells.push(fitText(HEADERS.diff, diffWidth(columns)))
    const text = `${" ".repeat(ROW_PREFIX_WIDTH)}${cells.join(COLUMN_GAP)}`
    return [chunk(text.trimEnd(), { fg: MUTED_COLOR, bold: true })]
  }

  private selectByKey(key: string | undefined): void {
    if (key !== undefined) {
      const index = this.rows.findIndex((row) => row.key === key)
      if (index >= 0) {
        this.selectedIndex = index
        return
      }
    }
    this.selectedIndex = Math.min(this.selectedIndex, Math.max(0, this.rows.length - 1))
  }
}

function diffChunks(stat: BranchDiffStat, columns: TaskColumns): TextChunk[] {
  const blocks = diffBlocks(stat.insertions, stat.deletions)
  return [
    chunk(COLUMN_GAP),
    chunk(padStart(formatInsertions(stat), columns.insertions), { fg: DIFF_ADDED_COLOR }),
    chunk(" "),
    chunk(padStart(formatDeletions(stat), columns.deletions), { fg: DIFF_DELETED_COLOR }),
    chunk(" "),
    chunk(DIFF_BLOCK.repeat(blocks.added), { fg: DIFF_ADDED_COLOR }),
    chunk(DIFF_BLOCK.repeat(blocks.deleted), { fg: DIFF_DELETED_COLOR }),
    chunk(DIFF_BLOCK.repeat(blocks.neutral), { fg: DIFF_NEUTRAL_COLOR }),
  ]
}

function plainText(chunks: readonly TextChunk[]): string {
  return chunks.map((part) => part.text).join("")
}
