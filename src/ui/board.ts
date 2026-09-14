import {
  BoxRenderable,
  ScrollBoxRenderable,
  TextRenderable,
  TextAttributes,
  type CliRenderer,
  type KeyEvent,
} from "@opentui/core"
import type { TaskService } from "../app/task-service.ts"
import type { ExecutionService } from "../app/execution-service.ts"
import type { Logger } from "../infrastructure/logging/logger.ts"
import { SECTION_ORDER, TaskListView, type BoardSection, type TaskRow } from "./task-list.ts"
import { TaskFormDialog } from "./task-form.ts"
import { TaskDetailsDialog } from "./task-details.ts"
import { ConfirmationDialog } from "./confirmation-dialog.ts"

export interface BoardOptions {
  renderer: CliRenderer
  taskService: TaskService
  executionService: ExecutionService
  logger: Logger
  onQuit: () => void
}

type Modal = "form" | "details" | "confirm" | "help" | null

const FOOTER = "↑↓ Navigate  Enter Open  a Start  n New  e Edit  d Done  x Delete  r Refresh  ? Help  q Quit"

const HELP_TEXT = [
  "Keyboard",
  "",
  "↑ / k    previous task",
  "↓ / j    next task",
  "Enter    open task or workspace",
  "n        new task",
  "e        edit task",
  "a        start task",
  "d        mark done",
  "x        delete task",
  "r        refresh",
  "?        help",
  "q / Esc  quit",
].join("\n")

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export class Board extends BoxRenderable {
  private readonly renderer: CliRenderer
  private readonly taskService: TaskService
  private readonly executionService: ExecutionService
  private readonly logger: Logger
  private readonly onQuit: () => void
  private readonly view: TaskListView
  private readonly sections: ScrollBoxRenderable
  private readonly status: TextRenderable
  private readonly form: TaskFormDialog
  private readonly details: TaskDetailsDialog
  private readonly confirm: ConfirmationDialog
  private readonly help: BoxRenderable
  private readonly keyListener: (key: KeyEvent) => void
  private modal: Modal = null
  private signature = ""

  constructor(options: BoardOptions) {
    super(options.renderer, {
      id: "board",
      flexGrow: 1,
      flexDirection: "column",
      border: true,
      borderStyle: "rounded",
      padding: 1,
      gap: 1,
    })

    this.renderer = options.renderer
    this.taskService = options.taskService
    this.executionService = options.executionService
    this.logger = options.logger
    this.onQuit = options.onQuit
    this.view = new TaskListView(options.taskService)

    this.add(
      new TextRenderable(this.renderer, {
        id: "board-header",
        content: "Hester Mindr",
        attributes: TextAttributes.BOLD,
      }),
    )

    this.sections = new ScrollBoxRenderable(this.renderer, {
      id: "board-sections",
      flexGrow: 1,
      width: "100%",
      scrollY: true,
      scrollX: false,
      viewportCulling: false,
    })
    this.add(this.sections)

    this.status = new TextRenderable(this.renderer, {
      id: "board-status",
      content: "",
      fg: "#aaaaaa",
    })
    this.add(this.status)

    this.add(
      new TextRenderable(this.renderer, {
        id: "board-footer",
        content: FOOTER,
        fg: "#888888",
      }),
    )

    this.form = new TaskFormDialog(this.renderer)
    this.details = new TaskDetailsDialog(this.renderer)
    this.confirm = new ConfirmationDialog(this.renderer)
    this.help = new BoxRenderable(this.renderer, {
      id: "board-help",
      visible: false,
      position: "absolute",
      left: "20%",
      top: "10%",
      width: "60%",
      height: "80%",
      zIndex: 100,
      border: true,
      borderStyle: "rounded",
      title: "Help",
      padding: 1,
    })
    this.help.add(new TextRenderable(this.renderer, { id: "board-help-text", content: HELP_TEXT }))

    this.add(this.help)
    this.add(this.form)
    this.add(this.details)
    this.add(this.confirm)

    this.keyListener = (key) => this.handleKey(key)
    this.renderer.keyInput.on("keypress", this.keyListener)
    this.setStatus("Ready")
  }

  override destroy(): void {
    this.renderer.keyInput.off("keypress", this.keyListener)
    super.destroy()
  }

  setStatus(message: string): void {
    this.status.content = message
  }

  refresh(): boolean {
    this.view.refresh()
    const signature = this.view.signature()
    if (signature === this.signature) return false
    this.signature = signature
    this.renderRows()
    return true
  }

  private renderRows(): void {
    for (const child of [...this.sections.getChildren()]) {
      this.sections.remove(child)
    }

    for (const section of SECTION_ORDER) {
      this.sections.add(this.sectionHeader(section))
      for (const row of this.view.getRows()) {
        if (row.section === section) {
          this.sections.add(this.rowRenderable(row))
        }
      }
    }

    const selected = this.view.getSelectedRow()
    if (selected) {
      const id = `row-${selected.task.id}`
      if (this.sections.getRenderable(id)) {
        this.sections.scrollChildIntoView(id)
      }
    }
  }

  private sectionHeader(section: BoardSection): TextRenderable {
    return new TextRenderable(this.renderer, {
      id: `section-${section}`,
      content: section,
      attributes: TextAttributes.BOLD,
    })
  }

  private rowRenderable(row: TaskRow): TextRenderable {
    const selected = this.view.isSelected(row)
    return new TextRenderable(this.renderer, {
      id: `row-${row.task.id}`,
      content: this.view.line(row),
      attributes: selected ? TextAttributes.INVERSE : TextAttributes.NONE,
    })
  }

  private handleKey(key: KeyEvent): void {
    if (this.modal === "form") {
      if (this.form.handleKey(key)) {
        key.stopPropagation()
        key.preventDefault()
      }
      return
    }
    if (this.modal === "details") {
      if (key.name === "escape" || key.name === "q" || key.name === "return") {
        this.details.close()
        this.modal = null
      } else {
        this.details.handleKey(key)
      }
      key.stopPropagation()
      key.preventDefault()
      return
    }
    if (this.modal === "confirm") {
      if (this.confirm.handleKey(key)) {
        key.stopPropagation()
        key.preventDefault()
      }
      return
    }
    if (this.modal === "help") {
      if (key.name === "escape" || key.name === "q" || key.name === "?" || key.name === "return") {
        this.help.visible = false
        this.modal = null
      }
      key.stopPropagation()
      key.preventDefault()
      return
    }

    this.handleBoardKey(key)
  }

  private handleBoardKey(key: KeyEvent): void {
    switch (key.name) {
      case "up":
      case "k":
        this.navigate(-1)
        break
      case "down":
      case "j":
        this.navigate(1)
        break
      case "return":
        this.openSelected()
        break
      case "n":
        this.newTask()
        break
      case "e":
        this.editSelected()
        break
      case "a":
        this.startSelected()
        break
      case "d":
        this.markSelectedDone()
        break
      case "x":
        this.deleteSelected()
        break
      case "r":
        this.refreshNow()
        break
      case "?":
        this.help.visible = true
        this.modal = "help"
        break
      case "q":
      case "escape":
        this.onQuit()
        break
      default:
        return
    }
    key.stopPropagation()
    key.preventDefault()
  }

  private navigate(delta: number): void {
    if (this.view.move(delta)) this.renderRows()
  }

  private newTask(): void {
    this.modal = "form"
    void this.form
      .open({ heading: "New Task", title: "", description: "" })
      .then(async (result) => {
        this.modal = null
        if (!result) {
          this.refresh()
          return
        }
        try {
          const task = await this.taskService.createTask(result)
          this.setStatus(`Created ${task.id}.`)
        } catch (error) {
          this.setStatus(errorMessage(error))
        }
        this.refresh()
      })
  }

  private editSelected(): void {
    const row = this.view.getSelectedRow()
    if (!row) return
    if (row.task.status === "running" || row.task.status === "blocked") {
      this.setStatus(`Cannot edit ${row.task.id} while it is ${row.task.status}.`)
      return
    }
    this.modal = "form"
    void this.form
      .open({ heading: `Edit ${row.task.id}`, title: row.task.title, description: row.task.description })
      .then(async (result) => {
        this.modal = null
        if (!result) {
          this.refresh()
          return
        }
        try {
          await this.taskService.updateTask(row.task.id, result)
          this.setStatus(`Updated ${row.task.id}.`)
        } catch (error) {
          this.setStatus(errorMessage(error))
        }
        this.refresh()
      })
  }

  private startSelected(): void {
    const row = this.view.getSelectedRow()
    if (!row) return
    const task = row.task
    if (task.status !== "todo" && task.status !== "failed") {
      this.setStatus(`Cannot start ${task.id} while it is ${task.status}.`)
      return
    }
    if (this.executionService.getActiveExecution(task.id) || this.executionService.isStarting(task.id)) {
      this.setStatus(`${task.id} is already starting or active.`)
      return
    }

    this.setStatus(`Starting ${task.id}...`)
    void this.executionService
      .start(task.id)
      .then(() => {
        this.setStatus(`Started ${task.id}.`)
        this.refresh()
      })
      .catch((error: unknown) => {
        this.logger.error("ui.start.failed", { taskId: task.id }, error)
        this.setStatus(`Failed to start ${task.id}: ${errorMessage(error)}`)
        this.refresh()
      })
    this.refresh()
  }

  private markSelectedDone(): void {
    const row = this.view.getSelectedRow()
    if (!row) return
    if (row.task.status === "done") {
      this.setStatus(`${row.task.id} is already done.`)
      return
    }
    if (this.executionService.getActiveExecution(row.task.id)) {
      this.setStatus(`Cannot mark ${row.task.id} done while it is active.`)
      return
    }
    void this.taskService
      .markDone(row.task.id)
      .then(() => {
        this.setStatus(`Marked ${row.task.id} done.`)
        this.refresh()
      })
      .catch((error: unknown) => {
        this.setStatus(errorMessage(error))
      })
  }

  private deleteSelected(): void {
    const row = this.view.getSelectedRow()
    if (!row) return
    if (this.taskService.hasExecutions(row.task.id)) {
      this.setStatus(`Cannot delete ${row.task.id}: it has an execution.`)
      return
    }
    this.modal = "confirm"
    void this.confirm.open(`Delete ${row.task.id} "${row.task.title}"?`).then(async (confirmed) => {
      this.modal = null
      if (!confirmed) {
        this.refresh()
        return
      }
      try {
        await this.taskService.deleteTask(row.task.id)
        this.setStatus(`Deleted ${row.task.id}.`)
      } catch (error) {
        this.setStatus(errorMessage(error))
      }
      this.refresh()
    })
  }

  private openSelected(): void {
    const row = this.view.getSelectedRow()
    if (!row) return
    const execution = this.executionService.getExecutionForTask(row.task.id)
    if (execution && execution.workspaceId !== "") {
      void this.executionService.open(row.task.id).catch((error: unknown) => {
        this.logger.error("ui.open.failed", { taskId: row.task.id }, error)
        this.setStatus(`Failed to open ${row.task.id}: ${errorMessage(error)}`)
      })
      return
    }
    this.modal = "details"
    this.details.open(row.task, execution)
  }

  private refreshNow(): void {
    void this.executionService
      .refreshAll()
      .then(() => {
        this.refresh()
        this.setStatus("Refreshed.")
      })
      .catch((error: unknown) => {
        this.logger.error("ui.refresh.failed", {}, error)
        this.setStatus(`Refresh failed: ${errorMessage(error)}`)
      })
  }
}
