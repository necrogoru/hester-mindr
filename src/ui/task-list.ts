import { fg, t, type StyledText } from "@opentui/core"
import { basename } from "node:path"
import type { Project } from "../domain/project.ts"
import type { Task, TaskStatus } from "../domain/task.ts"
import type { TaskExecution } from "../domain/execution.ts"
import type { BranchDiffStat } from "../domain/diff-stat.ts"
import type { ProjectService } from "../app/project-service.ts"
import type { TaskService } from "../app/task-service.ts"
import type { DiffStatService } from "../app/diff-stat-service.ts"
import { formatDiffSummary } from "./diff-stat-format.ts"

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

const TITLE_WIDTH = 34
const STATUS_ORDER: readonly TaskStatus[] = [
  "pending",
  "in_progress",
  "on_hold",
  "cancelled",
  "done",
]

function statusLabel(status: TaskStatus): string {
  switch (status) {
    case "pending":
      return "Pending"
    case "in_progress":
      return "In Progress"
    case "on_hold":
      return "On Hold"
    case "cancelled":
      return "Cancelled"
    case "done":
      return "Done"
  }
}

function markerFor(status: TaskStatus): string {
  switch (status) {
    case "pending":
      return "○"
    case "in_progress":
      return "●"
    case "on_hold":
      return "Ⅱ"
    case "cancelled":
      return "×"
    case "done":
      return "✓"
  }
}

export function taskStatusColor(status: TaskStatus): string {
  switch (status) {
    case "pending":
      return "#cbd5e1"
    case "in_progress":
      return "#60a5fa"
    case "on_hold":
      return "#facc15"
    case "cancelled":
      return "#888888"
    case "done":
      return "#4ade80"
  }
}

export function styledTaskLine(row: TaskRow, line: string): StyledText {
  const markerStart = line.indexOf(row.marker)
  const beforeMarker = line.slice(0, markerStart)
  const afterMarker = line.slice(markerStart + row.marker.length)
  return t`${beforeMarker}${fg(taskStatusColor(row.task.status))(row.marker)}${afterMarker}`
}

function padEnd(value: string, width: number): string {
  return value.length >= width ? value : value + " ".repeat(width - value.length)
}

function formatRow(task: Task, execution: TaskExecution | undefined): string {
  const base = `${markerFor(task.status)} ${task.id}  ${padEnd(task.title, TITLE_WIDTH)}  ${statusLabel(task.status)}`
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

export class TaskListView {
  private groups: ProjectTaskGroup[] = []
  private rows: TaskRow[] = []
  private selectedIndex = 0
  private availability = new Map<string, boolean>()
  private displayWidth = 0

  constructor(
    private readonly taskService: TaskService,
    private readonly projectService: ProjectService,
    private readonly diffStats?: Pick<DiffStatService, "getDiffStat">,
  ) {}

  refresh(availability?: ReadonlyMap<string, boolean>): void {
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

    this.groups = orderedRepositories.map((repository) => {
      const rows = tasks
        .filter((task) => task.repository === repository)
        .sort((left, right) => {
          const statusDifference = STATUS_ORDER.indexOf(left.status) - STATUS_ORDER.indexOf(right.status)
          return statusDifference || left.id.localeCompare(right.id) || left.title.localeCompare(right.title)
        })
        .map((task) => {
          const execution = this.taskService.getLatestExecution(repository, task.id)
          return {
            key: taskKey(repository, task.id),
            task,
            execution,
            diff: execution === undefined ? undefined : this.diffStats?.getDiffStat(execution.id),
            marker: markerFor(task.status),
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
    this.displayWidth = Math.max(0, ...this.rows.map((row) => row.display.length))
    this.selectByKey(previousKey)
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
    if (this.rows.length === 0) return false
    const next = Math.min(this.rows.length - 1, Math.max(0, this.selectedIndex + delta))
    if (next === this.selectedIndex) return false
    this.selectedIndex = next
    return true
  }

  isSelected(row: TaskRow): boolean {
    return this.rows[this.selectedIndex] === row
  }

  line(row: TaskRow): string {
    return `${this.isSelected(row) ? "> " : "  "}${padEnd(row.display, this.displayWidth)}`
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
    return `${this.selectedIndex}\n${groups.join("\n")}`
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
