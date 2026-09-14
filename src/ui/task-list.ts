import type { Task, TaskStatus } from "../domain/task.ts"
import type { TaskExecution } from "../domain/execution.ts"
import type { TaskService } from "../app/task-service.ts"

export type BoardSection = "TODO" | "RUNNING" | "DONE"

export const SECTION_ORDER: readonly BoardSection[] = ["TODO", "RUNNING", "DONE"]

export interface TaskRow {
  task: Task
  section: BoardSection
  execution?: TaskExecution
  marker: string
  display: string
}

const TITLE_WIDTH = 34
const AGENT_WIDTH = 8

function sectionFor(status: TaskStatus): BoardSection {
  if (status === "done") return "DONE"
  if (status === "todo") return "TODO"
  return "RUNNING"
}

function markerFor(status: TaskStatus): string {
  switch (status) {
    case "todo":
      return "○"
    case "running":
      return "●"
    case "blocked":
      return "▲"
    case "failed":
      return "!"
    case "done":
      return "✓"
  }
}

function padEnd(value: string, width: number): string {
  return value.length >= width ? value : value + " ".repeat(width - value.length)
}

function formatRow(task: Task, execution: TaskExecution | undefined, section: BoardSection): string {
  const marker = markerFor(task.status)
  if (section !== "RUNNING") {
    return `${marker} ${task.id}  ${task.title}`
  }
  const agentKind = execution?.agent.kind ?? ""
  const statusWord = execution?.status ?? task.status
  return (
    `${marker} ${task.id}  ${padEnd(task.title, TITLE_WIDTH)}  ` +
    `${padEnd(agentKind, AGENT_WIDTH)}  ${statusWord}`
  )
}

export class TaskListView {
  private rows: TaskRow[] = []
  private selectedIndex = 0

  constructor(private readonly taskService: TaskService) {}

  refresh(): void {
    const previousId = this.getSelectedTask()?.id
    const tasks = [...this.taskService.listTasks()].sort((a, b) => a.id.localeCompare(b.id))

    const buckets: Record<BoardSection, TaskRow[]> = { TODO: [], RUNNING: [], DONE: [] }
    for (const task of tasks) {
      const execution = this.taskService.getLatestExecution(task.id)
      const section = sectionFor(task.status)
      buckets[section].push({
        task,
        section,
        execution,
        marker: markerFor(task.status),
        display: formatRow(task, execution, section),
      })
    }

    this.rows = [...buckets.TODO, ...buckets.RUNNING, ...buckets.DONE]
    this.selectById(previousId)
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
    return `${this.isSelected(row) ? "> " : "  "}${row.display}`
  }

  signature(): string {
    return `${this.selectedIndex}\n${this.rows.map((row) => row.display).join("\n")}`
  }

  private selectById(taskId: string | undefined): void {
    if (taskId !== undefined) {
      const index = this.rows.findIndex((row) => row.task.id === taskId)
      if (index >= 0) {
        this.selectedIndex = index
        return
      }
    }
    this.selectedIndex = Math.min(this.selectedIndex, Math.max(0, this.rows.length - 1))
  }
}
