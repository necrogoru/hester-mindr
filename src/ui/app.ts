import { CliRenderEvents, createCliRenderer, type CliRenderer } from "@opentui/core"
import type { TaskService } from "../app/task-service.ts"
import type { ExecutionService } from "../app/execution-service.ts"
import type { AppConfig } from "../config/config.ts"
import type { Logger } from "../infrastructure/logging/logger.ts"
import { Board } from "./board.ts"

export interface AppServices {
  taskService: TaskService
  executionService: ExecutionService
  config: AppConfig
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
        taskService: this.services.taskService,
        executionService: this.services.executionService,
        logger: this.services.logger,
        onQuit: () => this.shutdown(),
      })
      this.board = board
      renderer.root.add(board)
      board.refresh()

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
      await this.services.executionService.refreshAll()
      board.refresh()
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
