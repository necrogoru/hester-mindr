import { CliRenderEvents, createCliRenderer, type CliRenderer } from "@opentui/core"
import type { TaskService } from "../app/task-service.ts"
import type { ProjectService } from "../app/project-service.ts"
import type { TaskWorkflowService } from "../app/task-workflow-service.ts"
import type { ExecutionService } from "../app/execution-service.ts"
import type { DiffStatService } from "../app/diff-stat-service.ts"
import type { TaskImageOperations } from "../app/task-image-service.ts"
import type { AppConfig } from "../config/config.ts"
import type { Logger } from "../infrastructure/logging/logger.ts"
import type { ClipboardClient } from "../infrastructure/clipboard/clipboard-client.ts"
import { Board } from "./board.ts"

export interface AppServices {
  taskService: TaskService
  projectService: ProjectService
  taskWorkflowService: TaskWorkflowService
  executionService: ExecutionService
  diffStatService: DiffStatService
  imageService: TaskImageOperations
  clipboard: ClipboardClient
  config: AppConfig
  repositoryContext?: string
  initialAction?: "new-task"
  logger: Logger
  configPath: string
  stateDir: string
}

const REFRESH_INTERVAL_MS = 3000

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export class HesterMindrApp {
  private renderer: CliRenderer | undefined
  private board: Board | undefined
  private timer: ReturnType<typeof setInterval> | undefined
  private resolveRun: (() => void) | undefined
  private shuttingDown = false

  constructor(private readonly services: AppServices) {}

  async run(): Promise<void> {
    const renderer = await createCliRenderer({ exitOnCtrlC: true })
    this.renderer = renderer
    this.services.logger.info("app.started", {
      configPath: this.services.configPath,
      stateDir: this.services.stateDir,
    })

    const onDestroy = () => this.shutdown()
    renderer.on(CliRenderEvents.DESTROY, onDestroy)

    try {
      const board = new Board({
        renderer,
        repositoryContext: this.services.repositoryContext,
        taskService: this.services.taskService,
        projectService: this.services.projectService,
        taskWorkflowService: this.services.taskWorkflowService,
        executionService: this.services.executionService,
        diffStatService: this.services.diffStatService,
        imageService: this.services.imageService,
        clipboard: this.services.clipboard,
        logger: this.services.logger,
        onQuit: () => this.shutdown(),
      })
      this.board = board
      renderer.root.add(board)
      board.refresh(await this.services.projectService.getProjectAvailability())
      if (this.services.initialAction === "new-task") board.openNewTask()
      void this.refreshBoard()

      this.timer = setInterval(() => {
        void this.refreshBoard()
      }, REFRESH_INTERVAL_MS)

      await new Promise<void>((resolve) => {
        this.resolveRun = resolve
      })
    } finally {
      if (this.timer !== undefined) {
        clearInterval(this.timer)
        this.timer = undefined
      }
      if (!renderer.isDestroyed) renderer.destroy()
      renderer.off(CliRenderEvents.DESTROY, onDestroy)
    }
  }

  private async refreshBoard(): Promise<void> {
    const board = this.board
    if (!board) return
    try {
      await this.services.taskService.refresh()
      const [, availability] = await Promise.all([
        this.services.executionService.refreshAll(),
        this.services.projectService.getProjectAvailability(),
        this.services.diffStatService.refreshAll(),
      ])
      board.refresh(availability)
    } catch (error) {
      this.services.logger.error("ui.refresh.failed", {}, error)
      board.setStatus(`Refresh failed: ${errorMessage(error)}`)
    }
  }

  private shutdown(): void {
    if (this.shuttingDown) return
    this.shuttingDown = true
    this.services.logger.info("app.stopped", {})
    const resolve = this.resolveRun
    this.resolveRun = undefined
    resolve?.()
  }
}
