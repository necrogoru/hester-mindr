import {
  BoxRenderable,
  CliRenderEvents,
  RGBA,
  ScrollBoxRenderable,
  StyledText,
  TextRenderable,
  TextAttributes,
  type CliRenderer,
  type KeyEvent,
  type TextChunk,
} from "@opentui/core"
import type { TaskService } from "../app/task-service.ts"
import type { ProjectService } from "../app/project-service.ts"
import type { TaskWorkflowService } from "../app/task-workflow-service.ts"
import type { ExecutionService } from "../app/execution-service.ts"
import type { DiffStatService } from "../app/diff-stat-service.ts"
import type { Logger } from "../infrastructure/logging/logger.ts"
import { TaskListView, type ProjectTaskGroup, type RefreshSelection, type TaskRow } from "./task-list.ts"
import { TaskFormDialog } from "./task-form.ts"
import { TaskDetailsDialog } from "./task-details.ts"
import { ProjectPickerDialog } from "./project-picker.ts"
import { TaskSearchDialog, type SearchCandidate } from "./task-search.ts"
import { TaskFilterDialog } from "./task-filter-dialog.ts"
import { isEmptyFilter, isTaskVisible, type TaskFilter } from "./task-filter.ts"
import { movementForKey, taskActionForKey, type BoardMove } from "./board-keymap.ts"
import { repositoryContextForNewTask, type NewTaskSource } from "./new-task-context.ts"
import { ConfirmationDialog } from "./confirmation-dialog.ts"
import { BOARD_KEY_HINTS, styledKeyHints } from "./key-hints.ts"
import { isExecutionStatusAnimated } from "./execution-status.ts"
import type { ClipboardClient } from "../infrastructure/clipboard/clipboard-client.ts"
import type { Project } from "../domain/project.ts"

export interface BoardOptions {
  renderer: CliRenderer
  repositoryContext?: string
  taskService: TaskService
  projectService: ProjectService
  taskWorkflowService: TaskWorkflowService
  executionService: ExecutionService
  diffStatService: DiffStatService
  clipboard: ClipboardClient
  logger: Logger
  onQuit: () => void
}

type Modal = "project-picker" | "form" | "details" | "confirm" | "help" | "search" | "filters" | null

const HELP_TEXT = [
  "Keyboard",
  "",
  "↑ / k    previous task",
  "↓ / j    next task",
  "gg       first task",
  "G        last task",
  "go       first task in the current project",
  "/        search tasks and jump to one",
  "f        filters (status and project)",
  "Enter    open task or workspace",
  "v        view full task content",
  "n        new task",
  "e        edit task",
  "a        start task",
  "h        hold / release task",
  "c        cancel task and clean its execution",
  "d        delete task",
  "D        mark done",
  "r        refresh",
  "?        help",
  "q / Esc  quit",
].join("\n")

// Board border and padding on both sides.
const BOARD_CHROME_WIDTH = 4
// Solid surface shared by the modal overlays so the board never shows through them.
const MODAL_BACKGROUND = "#282a36"
const HELP_TEXT_COLOR = "#e5e7eb"
// The task list's vertical scrollbar.
const SCROLLBAR_WIDTH = 1
// One frame of the working-agent spinner. Fast enough to read as motion, slow enough to stay calm.
const ANIMATION_INTERVAL_MS = 130

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export class Board extends BoxRenderable {
  private readonly renderer: CliRenderer
  private readonly taskService: TaskService
  private readonly projectService: ProjectService
  private readonly taskWorkflowService: TaskWorkflowService
  private readonly executionService: ExecutionService
  private readonly diffStatService: DiffStatService
  private readonly clipboard: ClipboardClient
  private readonly logger: Logger
  private readonly onQuit: () => void
  private readonly repositoryContext: string | undefined
  private readonly view: TaskListView
  private readonly header: TextRenderable
  private readonly columnHeader: TextRenderable
  private readonly sections: ScrollBoxRenderable
  private readonly status: TextRenderable
  private readonly footer: TextRenderable
  private readonly form: TaskFormDialog
  private readonly projectPicker: ProjectPickerDialog
  private readonly search: TaskSearchDialog
  private readonly filters: TaskFilterDialog
  private readonly details: TaskDetailsDialog
  private readonly confirm: ConfirmationDialog
  private readonly help: BoxRenderable
  private readonly keyListener: (key: KeyEvent) => void
  private readonly resizeListener: () => void
  private readonly frameListener: () => void
  private readonly rowRenderables = new Map<string, TextRenderable>()
  private modal: Modal = null
  private signature = ""
  private pendingScrollId: string | null = null
  private animationTimer: ReturnType<typeof setInterval> | undefined
  private animationFrame = 0
  // Vim's `gg` needs the previous key, so a first `g` stays armed for the next keystroke.
  private gPending = false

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
    this.projectService = options.projectService
    this.taskWorkflowService = options.taskWorkflowService
    this.executionService = options.executionService
    this.diffStatService = options.diffStatService
    this.clipboard = options.clipboard
    this.logger = options.logger
    this.onQuit = options.onQuit
    this.repositoryContext = options.repositoryContext
    this.view = new TaskListView(
      options.taskService,
      options.projectService,
      options.diffStatService,
    )
    this.view.setWidth(this.rowWidth())

    this.header = new TextRenderable(this.renderer, {
      id: "board-header",
      content: "Hester Mindr",
      flexShrink: 0,
    })
    this.add(this.header)

    // A zero basis makes the list take only the rows left over, so the fixed lines keep their size.
    const list = new BoxRenderable(this.renderer, {
      id: "board-list",
      flexGrow: 1,
      flexShrink: 1,
      flexBasis: 0,
      flexDirection: "column",
      overflow: "hidden",
    })
    this.columnHeader = new TextRenderable(this.renderer, {
      id: "board-columns",
      content: "",
      wrapMode: "none",
      flexShrink: 0,
      marginBottom: 1,
    })
    list.add(this.columnHeader)
    this.sections = new ScrollBoxRenderable(this.renderer, {
      id: "board-sections",
      flexGrow: 1,
      flexShrink: 1,
      flexBasis: 0,
      width: "100%",
      scrollY: true,
      scrollX: false,
      viewportCulling: false,
    })
    list.add(this.sections)
    this.add(list)

    this.status = new TextRenderable(this.renderer, {
      id: "board-status",
      content: "",
      fg: "#aaaaaa",
      flexShrink: 0,
    })
    this.add(this.status)

    this.footer = new TextRenderable(this.renderer, {
      id: "board-footer",
      content: "",
      wrapMode: "none",
      flexShrink: 0,
    })
    this.add(this.footer)
    this.renderFooter()

    this.form = new TaskFormDialog(this.renderer)
    this.projectPicker = new ProjectPickerDialog(this.renderer)
    this.search = new TaskSearchDialog(this.renderer)
    this.filters = new TaskFilterDialog(this.renderer)
    this.details = new TaskDetailsDialog(this.renderer, this.clipboard)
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
      backgroundColor: MODAL_BACKGROUND,
      border: true,
      borderStyle: "rounded",
      title: "Help",
      padding: 1,
    })
    this.help.add(
      new TextRenderable(this.renderer, {
        id: "board-help-text",
        content: HELP_TEXT,
        bg: MODAL_BACKGROUND,
        fg: HELP_TEXT_COLOR,
      }),
    )

    this.add(this.help)
    this.add(this.form)
    this.add(this.projectPicker)
    this.add(this.search)
    this.add(this.filters)
    this.add(this.details)
    this.add(this.confirm)

    this.keyListener = (key) => this.handleKey(key)
    this.renderer.keyInput.on("keypress", this.keyListener)
    this.resizeListener = () => {
      this.view.setWidth(this.rowWidth())
      this.renderFooter()
      this.refresh()
    }
    this.renderer.on(CliRenderEvents.RESIZE, this.resizeListener)
    this.frameListener = () => this.applyPendingScroll()
    this.renderer.on(CliRenderEvents.FRAME, this.frameListener)
    this.setStatus("Ready")
  }

  override destroy(): void {
    this.stopAnimationTimer()
    this.renderer.keyInput.off("keypress", this.keyListener)
    this.renderer.off(CliRenderEvents.RESIZE, this.resizeListener)
    this.renderer.off(CliRenderEvents.FRAME, this.frameListener)
    super.destroy()
  }

  setStatus(message: string): void {
    this.status.content = message
  }

  openNewTask(): void {
    this.beginNewTask("host-action")
  }

  refresh(availability?: ReadonlyMap<string, boolean>, selection?: RefreshSelection): boolean {
    this.view.refresh(availability, selection)
    const signature = this.view.signature()
    if (signature === this.signature) return false
    this.renderRows()
    return true
  }

  private rowWidth(): number {
    return this.renderer.width - BOARD_CHROME_WIDTH - SCROLLBAR_WIDTH
  }

  private renderFooter(): void {
    this.footer.content = styledKeyHints(BOARD_KEY_HINTS, this.renderer.width - BOARD_CHROME_WIDTH)
  }

  /** Keeps the visible/total task count in the header while a filter is active. */
  private renderHeader(): void {
    const total = this.taskService.listTasks().length
    const visible = this.view.getRows().length
    const chunks: TextChunk[] = [
      { __isChunk: true, text: "Hester Mindr", attributes: TextAttributes.BOLD },
    ]
    if (!isEmptyFilter(this.view.getFilter())) {
      chunks.push({
        __isChunk: true,
        text: `  [filtered: ${visible} of ${total} ${total === 1 ? "task" : "tasks"}]`,
        attributes: TextAttributes.NONE,
        fg: RGBA.fromHex("#8b949e"),
      })
    }
    this.header.content = new StyledText(chunks)
  }

  private renderRows(): void {
    // Moving the cursor renders the rows without going through `refresh`, so the cached signature
    // is updated here too. Otherwise a later refresh back to a cached selection would skip the
    // repaint and leave the cursor on the wrong row.
    this.signature = this.view.signature()
    this.renderHeader()
    this.columnHeader.content = this.view.styledColumnHeader()
    for (const child of [...this.sections.getChildren()]) {
      this.sections.remove(child)
    }
    this.rowRenderables.clear()

    for (const [index, group] of this.view.getProjectGroups().entries()) {
      this.sections.add(this.projectHeader(group, index))
      if (group.rows.length === 0) {
        this.sections.add(
          new TextRenderable(this.renderer, {
            id: `project-empty-${index}`,
            content: this.view.emptyProjectLine(),
            fg: "#888888",
          }),
        )
      }
      for (const row of group.rows) {
        this.sections.add(this.rowRenderable(row))
      }
    }

    const selected = this.view.getSelectedRow()
    this.pendingScrollId = selected ? this.view.renderableId(selected) : null
    this.syncAnimationTimer()
    this.renderer.requestRender()
  }

  // Rows have no layout until the next frame, so scroll only once the frame that added them has rendered.
  private applyPendingScroll(): void {
    const id = this.pendingScrollId
    if (id === null) return
    this.pendingScrollId = null
    if (this.sections.getRenderable(id)) {
      this.sections.scrollChildIntoView(id)
    }
  }

  private projectHeader(group: ProjectTaskGroup, index: number): TextRenderable {
    return new TextRenderable(this.renderer, {
      id: `project-${index}`,
      content: this.view.styledProjectHeader(group),
      wrapMode: "none",
      marginTop: index === 0 ? 0 : 1,
    })
  }

  private rowRenderable(row: TaskRow): TextRenderable {
    const id = this.view.renderableId(row)
    const renderable = new TextRenderable(this.renderer, {
      id,
      content: this.view.styledLine(row),
      wrapMode: "none",
    })
    this.rowRenderables.set(id, renderable)
    return renderable
  }

  /** Runs the spinner only while at least one visible execution is working. */
  private syncAnimationTimer(): void {
    if (!this.view.hasAnimatedRows()) {
      this.stopAnimationTimer()
      return
    }
    if (this.animationTimer !== undefined) return
    this.animationTimer = setInterval(() => this.advanceAnimation(), ANIMATION_INTERVAL_MS)
  }

  private stopAnimationTimer(): void {
    if (this.animationTimer === undefined) return
    clearInterval(this.animationTimer)
    this.animationTimer = undefined
  }

  private advanceAnimation(): void {
    this.animationFrame += 1
    this.view.setAnimationFrame(this.animationFrame)
    let repainted = false
    for (const row of this.view.getRows()) {
      if (row.execution === undefined || !isExecutionStatusAnimated(row.execution.status)) continue
      const renderable = this.rowRenderables.get(this.view.renderableId(row))
      if (renderable === undefined) continue
      renderable.content = this.view.styledLine(row)
      repainted = true
    }
    if (repainted) this.renderer.requestRender()
  }

  private handleKey(key: KeyEvent): void {
    // A key pressed in a dialog never completes a board shortcut, so `g` does not stay armed.
    if (this.modal !== null) this.gPending = false
    if (this.modal === "search") {
      if (this.search.handleKey(key)) {
        key.stopPropagation()
        key.preventDefault()
      }
      return
    }
    if (this.modal === "filters") {
      if (this.filters.handleKey(key)) {
        key.stopPropagation()
        key.preventDefault()
      }
      return
    }
    if (this.modal === "project-picker") {
      if (this.projectPicker.handleKey(key)) {
        key.stopPropagation()
        key.preventDefault()
      }
      return
    }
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
    const taskAction = taskActionForKey(key.name, key.shift)
    if (taskAction === "delete") {
      this.deleteSelected()
      key.stopPropagation()
      key.preventDefault()
      return
    }
    if (taskAction === "done") {
      this.markSelectedDone()
      key.stopPropagation()
      key.preventDefault()
      return
    }

    const { move, gPending } = movementForKey(key.name, key.shift, this.gPending)
    this.gPending = gPending
    if (move !== undefined) {
      this.moveSelection(move)
    } else {
      switch (key.name) {
        case "return":
          this.openSelected()
          break
        case "v":
          this.viewSelected()
          break
        case "/":
          this.openSearch()
          break
        case "f":
          this.openFilters()
          break
        case "n":
          this.beginNewTask("dashboard")
          break
        case "e":
          this.editSelected()
          break
        case "a":
          this.startSelected()
          break
        case "h":
          this.toggleHoldSelected()
          break
        case "c":
          this.cancelSelected()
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
    }
    key.stopPropagation()
    key.preventDefault()
  }

  private moveSelection(move: BoardMove): void {
    switch (move) {
      case "up":
        if (this.view.move(-1)) this.renderRows()
        break
      case "down":
        if (this.view.move(1)) this.renderRows()
        break
      case "top":
        if (this.view.selectIndex(0)) this.renderRows()
        break
      case "bottom":
        if (this.view.selectIndex(this.view.getRows().length - 1)) this.renderRows()
        break
      case "project-top":
        if (this.view.selectProjectStart()) this.renderRows()
        break
    }
  }

  private beginNewTask(source: NewTaskSource): void {
    const repositoryContext = repositoryContextForNewTask(source, this.repositoryContext)
    if (repositoryContext !== undefined) {
      void this.openNewTaskForm(repositoryContext)
      return
    }

    this.chooseProject()
  }

  private chooseProject(): void {
    this.setStatus("Loading projects...")
    void this.projectService
      .getProjectAvailability()
      .then((availability) => {
        this.modal = "project-picker"
        return this.projectPicker.open(this.projectService.listProjects(), availability)
      })
      .then((repository) => {
        this.modal = null
        if (repository === undefined) {
          this.refresh()
          return
        }
        return this.openNewTaskForm(repository)
      })
      .catch((error: unknown) => {
        this.modal = null
        this.setStatus(errorMessage(error))
        this.refresh()
      })
  }

  private async openNewTaskForm(repositoryPath: string): Promise<void> {
    let project: Project
    try {
      project = await this.projectService.resolveProject(repositoryPath)
    } catch (error) {
      this.setStatus(errorMessage(error))
      this.refresh()
      return
    }

    this.modal = "form"
    void this.form
      .open({ heading: `New Task · ${project.name}`, title: "", description: "" })
      .then(async (result) => {
        this.modal = null
        if (!result) {
          this.refresh()
          return
        }
        let selection: RefreshSelection | undefined
        try {
          const outcome = await this.taskWorkflowService.createAndStart(project.repository, result)
          const message = outcome.error
            ? `Created ${outcome.task.id}; start failed: ${outcome.error}`
            : `Started ${outcome.task.id}.`
          this.setStatus(
            isTaskVisible(this.view.getFilter(), outcome.task)
              ? message
              : `${message} Hidden by the active filters.`,
          )
          // Focus the task that was just created instead of leaving the cursor on the old task.
          selection = { task: { repository: outcome.task.repository, id: outcome.task.id } }
        } catch (error) {
          this.setStatus(errorMessage(error))
        }
        this.refresh(undefined, selection)
      })
  }

  private editSelected(): void {
    const row = this.view.getSelectedRow()
    if (!row) return
    if (row.task.status === "in_progress" || row.task.status === "on_hold") {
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
          await this.taskService.updateTask(row.task.repository, row.task.id, result)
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
    if (task.status !== "pending" && task.status !== "in_progress") {
      this.setStatus(`Cannot start ${task.id} while it is ${task.status}.`)
      return
    }
    if (
      this.executionService.getActiveExecution(task.id, task.repository) ||
      this.executionService.isStarting(task.id, task.repository)
    ) {
      this.setStatus(`${task.id} is already starting or active.`)
      return
    }

    this.setStatus(`Starting ${task.id}...`)
    void this.executionService
      .start(task.id, task.repository)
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
    if (this.executionService.getActiveExecution(row.task.id, row.task.repository)) {
      this.setStatus(`Cannot mark ${row.task.id} done while it is active.`)
      return
    }
    // Done tasks sort to the end of their group. Keep the cursor at the index it was on so it
    // stays on the next task instead of following the finished one to the bottom.
    const index = this.view.getSelectedIndex()
    void this.taskService
      .markDone(row.task.repository, row.task.id)
      .then(() => {
        this.setStatus(`Marked ${row.task.id} done.`)
        this.refresh(undefined, { index })
      })
      .catch((error: unknown) => {
        this.setStatus(errorMessage(error))
      })
  }

  private toggleHoldSelected(): void {
    const row = this.view.getSelectedRow()
    if (!row) return
    const { repository, id, status } = row.task
    const update = status === "on_hold"
      ? this.taskService.releaseHold(repository, id)
      : status === "pending" || status === "in_progress"
        ? this.taskService.markOnHold(repository, id)
        : undefined
    if (update === undefined) {
      this.setStatus(`Cannot change hold state while ${id} is ${status}.`)
      return
    }

    void update
      .then((task) => {
        this.setStatus(task.status === "on_hold" ? `Placed ${id} On Hold.` : `Released ${id} from On Hold.`)
        this.refresh()
      })
      .catch((error: unknown) => this.setStatus(errorMessage(error)))
  }

  private cancelSelected(): void {
    const row = this.view.getSelectedRow()
    if (!row) return
    const task = row.task
    if (task.status === "done") {
      this.setStatus(`Done task ${task.id} cannot be cancelled.`)
      return
    }

    this.modal = "confirm"
    void this.confirm
      .open(`Cancel ${task.id} "${task.title}"? Its agent will be stopped and its task workspace closed.`)
      .then(async (confirmed) => {
        this.modal = null
        if (!confirmed) {
          this.refresh()
          return
        }

        this.setStatus(`Cancelling ${task.id}...`)
        try {
          const result = await this.taskWorkflowService.cancel(
            task.repository,
            task.id,
            async (worktreePath) => {
              this.modal = "confirm"
              const remove = await this.confirm.open(
                `Worktree has uncommitted changes. Permanently remove ${worktreePath}? The branch will be retained.`,
              )
              this.modal = null
              return remove
            },
          )
          this.setStatus(
            result.cleanupState === "complete"
              ? `Cancelled ${task.id}; worktree removed and branch retained.`
              : result.message ?? `Cancelled ${task.id}; cleanup needs attention.`,
          )
        } catch (error) {
          this.setStatus(errorMessage(error))
        }
        this.refresh()
      })
  }

  private deleteSelected(): void {
    const row = this.view.getSelectedRow()
    if (!row) return
    if (this.executionService.getActiveExecution(row.task.id, row.task.repository)) {
      this.setStatus(`Cannot delete ${row.task.id} while it is active.`)
      return
    }
    const hasRun = this.taskService.hasExecutions(row.task.repository, row.task.id)
    this.modal = "confirm"
    void this.confirm.open(`Delete ${row.task.id} "${row.task.title}"?`).then(async (confirmed) => {
      this.modal = null
      if (!confirmed) {
        this.refresh()
        return
      }
      try {
        await this.taskService.deleteTask(row.task.repository, row.task.id)
        this.setStatus(
          hasRun
            ? `Deleted ${row.task.id}. Any worktree or branch it created was left on disk.`
            : `Deleted ${row.task.id}.`,
        )
      } catch (error) {
        this.setStatus(errorMessage(error))
      }
      this.refresh()
    })
  }

  private openSelected(): void {
    const row = this.view.getSelectedRow()
    if (!row) return
    const execution = this.executionService.getExecutionForTask(row.task.id, row.task.repository)
    if (execution) {
      void this.executionService.open(row.task.id, row.task.repository).catch((error: unknown) => {
        this.logger.error("ui.open.failed", { taskId: row.task.id }, error)
        this.setStatus(`Failed to open ${row.task.id}: ${errorMessage(error)}`)
      })
      return
    }
    this.modal = "details"
    this.details.open(row.task, execution)
  }

  private openSearch(): void {
    const candidates: SearchCandidate[] = this.view.getProjectGroups().flatMap((group) =>
      group.rows.map((row) => ({
        repository: group.repository,
        id: row.task.id,
        title: row.task.title,
        projectName: group.name,
        updatedAt: row.task.updatedAt,
      })),
    )
    this.modal = "search"
    void this.search.open(candidates).then((result) => {
      this.modal = null
      if (!result) {
        this.refresh()
        return
      }
      this.setStatus(`Jumped to ${result.id}.`)
      this.refresh(undefined, { task: { repository: result.repository, id: result.id } })
    })
  }

  private openFilters(): void {
    this.modal = "filters"
    void this.filters
      .open(this.view.getFilter(), { projects: this.view.getFilterProjects() }, (filter) => {
        this.applyFilter(filter)
      })
      .then((filter) => {
        this.modal = null
        this.applyFilter(filter)
      })
  }

  private applyFilter(filter: TaskFilter): void {
    this.view.setFilter(filter)
    this.refresh()
    const total = this.taskService.listTasks().length
    const visible = this.view.getRows().length
    this.setStatus(
      isEmptyFilter(filter)
        ? `Showing all ${total} ${total === 1 ? "task" : "tasks"}.`
        : `Filters: showing ${visible} of ${total} tasks.`,
    )
  }

  private viewSelected(): void {
    const row = this.view.getSelectedRow()
    if (!row) return
    const execution = this.executionService.getExecutionForTask(row.task.id, row.task.repository)
    this.modal = "details"
    this.details.open(
      row.task,
      execution,
      execution ? this.diffStatService.getDiffStat(execution.id) : undefined,
    )
  }

  private refreshNow(): void {
    void Promise.all([this.executionService.refreshAll(), this.diffStatService.refreshAll()])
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
