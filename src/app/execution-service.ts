import type { Task, TaskStatus } from "../domain/task.ts"
import { basename } from "node:path"
import type { ExecutionStatus, TaskExecution } from "../domain/execution.ts"
import type { AgentStatus } from "../domain/agent.ts"
import type { TaskRepository } from "../infrastructure/persistence/json-task-repository.ts"
import type { GitClient } from "../infrastructure/git/git-client.ts"
import type { HerdrClient } from "../infrastructure/herdr/herdr-client.ts"
import type { AgentAdapter } from "../infrastructure/agents/agent-adapter.ts"
import type { AppConfig } from "../config/config.ts"
import type { Logger } from "../infrastructure/logging/logger.ts"
import {
  buildAgentName,
  buildBranchName,
  buildTaskPrompt,
  buildTaskResumePrompt,
  buildWorktreePath,
} from "./prompt-builder.ts"

export class ExecutionError extends Error {
  constructor(
    message: string,
    readonly execution?: TaskExecution,
  ) {
    super(message)
    this.name = "ExecutionError"
  }
}

export class TaskNotFoundError extends Error {
  constructor(taskId: string) {
    super(`Task ${taskId} was not found.`)
    this.name = "TaskNotFoundError"
  }
}

export class ActiveExecutionError extends Error {
  constructor(taskId: string) {
    super(`Task ${taskId} already has an active execution.`)
    this.name = "ActiveExecutionError"
  }
}

export class CancelledTaskError extends Error {
  constructor(taskId: string) {
    super(`Task ${taskId} is Cancelled and cannot be started.`)
    this.name = "CancelledTaskError"
  }
}

export interface ExecutionServiceDeps {
  repository: TaskRepository
  git: GitClient
  herdr: HerdrClient
  agents: AgentAdapter
  config: AppConfig
  logger: Logger
  now?: () => Date
  createExecutionId?: () => string
  agentStopTimeoutMs?: number
  agentStopPollIntervalMs?: number
}

export type CancellationCleanupState = "complete" | "retained" | "incomplete"

export interface ExecutionCancellationResult {
  state: CancellationCleanupState
  execution?: TaskExecution
  message?: string
}

export class ExecutionService {
  private readonly starting = new Set<string>()
  private readonly opening = new Set<string>()

  constructor(private readonly deps: ExecutionServiceDeps) {}

  isStarting(taskId: string, repository = this.deps.config.repository): boolean {
    return this.starting.has(taskKey(repository, taskId))
  }

  getExecutionForTask(
    taskId: string,
    repository = this.deps.config.repository,
  ): TaskExecution | undefined {
    return this.deps.repository.getLatestExecutionForTask(repository, taskId)
  }

  getActiveExecution(
    taskId: string,
    repository = this.deps.config.repository,
  ): TaskExecution | undefined {
    return this.deps.repository.getActiveExecutionForTask(repository, taskId)
  }

  async start(
    taskId: string,
    repository = this.deps.config.repository,
  ): Promise<TaskExecution> {
    const startingKey = taskKey(repository, taskId)
    if (this.starting.has(startingKey) || this.opening.has(startingKey)) {
      throw new ActiveExecutionError(taskId)
    }

    const task = this.deps.repository.getTask(repository, taskId)
    if (!task) throw new TaskNotFoundError(taskId)
    if (task.status === "cancelled") throw new CancelledTaskError(taskId)

    if (this.deps.repository.getActiveExecutionForTask(repository, taskId)) {
      throw new ActiveExecutionError(taskId)
    }

    this.starting.add(startingKey)
    try {
      return await this.runStartTransaction(task)
    } finally {
      this.starting.delete(startingKey)
    }
  }

  async retry(
    taskId: string,
    repository = this.deps.config.repository,
  ): Promise<TaskExecution> {
    return this.start(taskId, repository)
  }

  async open(taskId: string, repository = this.deps.config.repository): Promise<void> {
    const openingKey = taskKey(repository, taskId)
    if (this.starting.has(openingKey)) throw new ActiveExecutionError(taskId)
    if (this.opening.has(openingKey)) return

    this.opening.add(openingKey)
    try {
      await this.openExecutionWorkspace(taskId, repository)
    } finally {
      this.opening.delete(openingKey)
    }
  }

  private async openExecutionWorkspace(taskId: string, repository: string): Promise<void> {
    const execution = this.deps.repository.getLatestExecutionForTask(repository, taskId)
    if (!execution) {
      throw new ExecutionError(`Task ${taskId} has no workspace to open.`)
    }
    const task = this.deps.repository.getTask(repository, taskId)
    if (!task) throw new TaskNotFoundError(taskId)

    if (execution.workspaceId !== "" && await this.deps.herdr.workspaceExists(execution.workspaceId)) {
      if (execution.workspaceClosed === true) {
        await this.deps.repository.upsertExecution({ ...execution, workspaceClosed: false })
      }
      await this.deps.herdr.focusWorkspace(execution.workspaceId)
      return
    }

    if (
      execution.worktreePath === "" ||
      execution.worktreeRemoved === true ||
      !(await this.deps.git.isWorktreeRegistered(repository, execution.worktreePath, {
        executionId: execution.id,
        branch: execution.branch,
      }))
    ) {
      throw new ExecutionError(
        `Task ${taskId} workspace is closed and its worktree is unavailable; it cannot be reopened.`,
        execution,
      )
    }

    const resumeAgent = task.status === "in_progress"
    const stoppedOnHold = task.status === "on_hold"
    if (resumeAgent || stoppedOnHold) {
      if (await this.deps.herdr.isAgentPresent(execution.agent.name)) {
        throw new ExecutionError(
          `Task ${taskId} workspace is missing but its agent is still present in Herdr; refusing to start a duplicate.`,
          execution,
        )
      }
    }

    let updated: TaskExecution = { ...execution }
    if (resumeAgent || stoppedOnHold) {
      updated = {
        ...updated,
        status: "stopped",
        completedAt: this.nowIso(),
      }
      await this.deps.repository.upsertExecution(updated)
      if (task.activeExecutionId === execution.id) {
        await this.deps.repository.upsertTask({
          ...task,
          activeExecutionId: undefined,
          updatedAt: this.nowIso(),
        })
      }
    }

    let agentStarted = false
    try {
      const workspace = await this.deps.herdr.createWorkspace({
        cwd: execution.worktreePath,
        label: `${basename(repository)} ${task.id} ${task.title}`.trim(),
      })
      updated = {
        ...updated,
        workspaceId: workspace.workspaceId,
        paneId: workspace.rootPaneId,
        harnessTabId: workspace.tabId,
        terminalTabId: undefined,
        terminalPaneId: undefined,
        workspaceClosed: false,
      }
      await this.deps.repository.upsertExecution(updated)

      await this.deps.herdr.renameTab(workspace.tabId, "harness")
      const terminal = await this.deps.herdr.createTab({
        workspaceId: workspace.workspaceId,
        cwd: execution.worktreePath,
        label: "term",
      })
      updated = {
        ...updated,
        terminalTabId: terminal.tabId,
        terminalPaneId: terminal.rootPaneId,
      }
      await this.deps.repository.upsertExecution(updated)

      if (resumeAgent) {
        await this.deps.agents.start({
          name: execution.agent.name,
          kind: execution.agent.kind,
          paneId: workspace.rootPaneId,
          cwd: execution.worktreePath,
        })
        agentStarted = true
        await this.deps.agents.prompt(execution.agent.name, buildTaskResumePrompt(task))
        updated = { ...updated, status: "running", completedAt: undefined, error: undefined }
        await this.deps.repository.upsertExecution(updated)
        await this.deps.repository.upsertTask({
          ...task,
          activeExecutionId: execution.id,
          updatedAt: this.nowIso(),
        })
      }

      await this.deps.herdr.focusWorkspace(workspace.workspaceId)
    } catch (error) {
      if (resumeAgent) {
        const agentMayBeRunning = agentStarted || await this.agentPresenceUnknownOrPresent(execution.agent.name)
        updated = {
          ...updated,
          status: agentMayBeRunning ? "running" : "stopped",
          ...(agentMayBeRunning ? {} : { completedAt: updated.completedAt ?? this.nowIso() }),
          error: `Workspace reopen failed: ${errorMessage(error)}`,
        }
        await this.deps.repository.upsertExecution(updated)
        await this.deps.repository.upsertTask({
          ...task,
          activeExecutionId: agentMayBeRunning ? execution.id : undefined,
          updatedAt: this.nowIso(),
        })
      } else {
        updated = { ...updated, error: `Workspace reopen failed: ${errorMessage(error)}` }
        await this.deps.repository.upsertExecution(updated)
      }
      throw new ExecutionError(`Failed to reopen ${taskId}: ${errorMessage(error)}`, updated)
    }
  }

  async cancel(
    taskId: string,
    repository: string,
    confirmDirtyWorktree: (path: string) => Promise<boolean>,
  ): Promise<ExecutionCancellationResult> {
    const execution = this.deps.repository.getLatestExecutionForTask(repository, taskId)
    if (!execution) return { state: "complete" }

    if (execution.workspaceId !== "" && execution.agent.name !== "") {
      try {
        if (await this.deps.herdr.isAgentPresent(execution.agent.name)) {
          await this.deps.herdr.interruptAgent(execution.agent.name)
          if (!(await this.waitForAgentExit(execution.agent.name))) {
            return this.recordCancellationFailure(
              execution,
              taskId,
              "Agent did not stop after the interrupt request; workspace and worktree were retained.",
              "incomplete",
              false,
            )
          }
        }
      } catch (error) {
        return this.recordCancellationFailure(
          execution,
          taskId,
          `Could not confirm the agent stopped: ${errorMessage(error)}. Workspace and worktree were retained.`,
          "incomplete",
          false,
        )
      }
    }

    let updated: TaskExecution = {
      ...execution,
      status: "cancelled",
      completedAt: this.nowIso(),
      cleanupError: undefined,
    }
    await this.deps.repository.upsertExecution(updated)
    await this.clearActiveTaskExecution(repository, taskId)

    if (updated.workspaceId !== "" && updated.workspaceClosed !== true) {
      try {
        await this.deps.herdr.closeWorkspace(updated.workspaceId)
        updated = { ...updated, workspaceClosed: true }
        await this.deps.repository.upsertExecution(updated)
      } catch (error) {
        return this.recordCancellationFailure(
          updated,
          taskId,
          `Agent stopped, but its workspace could not be closed: ${errorMessage(error)}. Worktree was retained.`,
          "incomplete",
          true,
        )
      }
    }

    if (updated.worktreePath !== "" && updated.worktreeRemoved !== true) {
      let registered: boolean
      try {
        registered = await this.deps.git.isWorktreeRegistered(
          updated.repository,
          updated.worktreePath,
          { executionId: updated.id, branch: updated.branch },
        )
      } catch (error) {
        return this.recordCancellationFailure(
          updated,
          taskId,
          `Agent stopped, but worktree ownership could not be verified: ${errorMessage(error)}. Worktree was retained at ${updated.worktreePath}.`,
          "incomplete",
          true,
        )
      }

      if (!registered) {
        updated = { ...updated, worktreeRemoved: true }
        await this.deps.repository.upsertExecution(updated)
      } else {
        let dirty: boolean
        try {
          dirty = await this.deps.git.hasUncommittedChanges(updated.worktreePath)
        } catch (error) {
          return this.recordCancellationFailure(
            updated,
            taskId,
            `Agent stopped, but worktree state could not be checked: ${errorMessage(error)}. Worktree was retained at ${updated.worktreePath}.`,
            "incomplete",
            true,
          )
        }

        if (dirty) {
          let confirmed: boolean
          try {
            confirmed = await confirmDirtyWorktree(updated.worktreePath)
          } catch (error) {
            return this.recordCancellationFailure(
              updated,
              taskId,
              `Dirty worktree confirmation failed: ${errorMessage(error)}. Worktree was retained at ${updated.worktreePath}.`,
              "retained",
              true,
            )
          }
          if (!confirmed) {
            return this.recordCancellationFailure(
              updated,
              taskId,
              `Worktree retained because it contains uncommitted changes: ${updated.worktreePath}`,
              "retained",
              true,
            )
          }
        }

        try {
          await this.deps.git.removeWorktree({
            repository: updated.repository,
            path: updated.worktreePath,
            executionId: updated.id,
            branch: updated.branch,
            allowDirty: dirty,
          })
          updated = { ...updated, worktreeRemoved: true, cleanupError: undefined }
          await this.deps.repository.upsertExecution(updated)
        } catch (error) {
          return this.recordCancellationFailure(
            updated,
            taskId,
            `Agent stopped, but worktree removal failed: ${errorMessage(error)}. Worktree retained at ${updated.worktreePath}.`,
            "retained",
            true,
          )
        }
      }
    }

    return { state: "complete", execution: updated }
  }

  /**
   * Pulls the live Herdr agent status for a task and persists any meaningful
   * change. Returns the updated execution, or undefined when there is none.
   */
  async refresh(
    taskId: string,
    repository = this.deps.config.repository,
  ): Promise<TaskExecution | undefined> {
    const execution = this.deps.repository.getActiveExecutionForTask(repository, taskId)
    if (!execution) return undefined
    if (execution.workspaceId === "" || execution.agent.name === "") return execution

    let agentStatus: AgentStatus
    try {
      agentStatus = await this.deps.herdr.getAgentStatus(execution.agent.name)
    } catch (error) {
      this.deps.logger.error("agent.status.failed", this.fields(execution), error)
      return execution
    }

    let nextStatus = mapAgentStatus(agentStatus)
    if (nextStatus === "unknown") {
      try {
        if (!(await this.deps.herdr.isAgentPresent(execution.agent.name))) {
          nextStatus = "stopped"
        }
      } catch (error) {
        this.deps.logger.error("agent.presence.failed", this.fields(execution), error)
      }
    }
    if (nextStatus === execution.status) return execution

    const timestamp = this.nowIso()
    const updated: TaskExecution = { ...execution, status: nextStatus }
    if (nextStatus === "done" || nextStatus === "failed") {
      updated.completedAt = timestamp
    }
    await this.deps.repository.upsertExecution(updated)

    const task = this.deps.repository.getTask(execution.repository, taskId)
    if (task) {
      await this.deps.repository.upsertTask({
        ...task,
        status:
          task.status === "on_hold" || task.status === "cancelled" || task.status === "done"
            ? task.status
            : taskStatusFromExecution(nextStatus),
        activeExecutionId: isTerminalExecution(nextStatus) ? undefined : updated.id,
        updatedAt: timestamp,
      })
    }

    this.deps.logger.info("execution.status.changed", {
      ...this.fields(updated),
      status: nextStatus,
      agentStatus,
    })
    return updated
  }

  async refreshAll(): Promise<void> {
    for (const execution of this.deps.repository.listExecutions()) {
      if (isTerminalExecution(execution.status)) continue
      if (execution.workspaceId === "") continue
      await this.refresh(execution.taskId, execution.repository)
    }
  }

  private async runStartTransaction(task: Task): Promise<TaskExecution> {
    const config = this.deps.config
    const executionId = this.deps.createExecutionId?.() ?? crypto.randomUUID()
    const suffix = shortSuffix(executionId)
    const timestamp = this.nowIso()

    const execution: TaskExecution = {
      id: executionId,
      repository: task.repository,
      taskId: task.id,
      status: "starting",
      branch: buildBranchName(task, suffix),
      worktreePath: buildWorktreePath(task, suffix),
      workspaceId: "",
      paneId: "",
      agent: { kind: this.deps.agents.kind, name: buildAgentName(task, suffix) },
      createdAt: timestamp,
    }

    await this.deps.repository.upsertExecution(execution)
    await this.updateTaskState(task.id, {
      status: "in_progress",
      activeExecutionId: execution.id,
    }, task.repository)

    const fields = this.fields(execution)

    try {
      this.deps.logger.info("execution.starting", fields)

      await this.deps.git.validateRepository(task.repository)
      this.deps.logger.info("repository.validated", fields)

      await this.deps.git.createWorktree({
        repository: task.repository,
        path: execution.worktreePath,
        branch: execution.branch,
        baseBranch:
          this.deps.repository.getProject(task.repository)?.baseBranch ?? config.baseBranch,
      })
      this.deps.logger.info("worktree.created", fields)

      const workspace = await this.deps.herdr.createWorkspace({
        cwd: execution.worktreePath,
        label: `${basename(task.repository)} ${task.id} ${task.title}`.trim(),
      })
      execution.workspaceId = workspace.workspaceId
      execution.paneId = workspace.rootPaneId
      execution.harnessTabId = workspace.tabId
      await this.deps.repository.upsertExecution(execution)
      this.deps.logger.info("workspace.created", {
        ...fields,
        workspaceId: workspace.workspaceId,
        paneId: workspace.rootPaneId,
      })

      await this.deps.herdr.renameTab(workspace.tabId, "harness")
      const terminal = await this.deps.herdr.createTab({
        workspaceId: workspace.workspaceId,
        cwd: execution.worktreePath,
        label: "term",
      })
      execution.terminalTabId = terminal.tabId
      execution.terminalPaneId = terminal.rootPaneId
      await this.deps.repository.upsertExecution(execution)

      await this.deps.agents.start({
        name: execution.agent.name,
        kind: execution.agent.kind,
        paneId: workspace.rootPaneId,
        cwd: execution.worktreePath,
      })

      execution.startedAt = this.nowIso()
      await this.deps.repository.upsertExecution(execution)
      this.deps.logger.info("agent.started", fields)

      await this.deps.agents.prompt(execution.agent.name, buildTaskPrompt(task))
      this.deps.logger.info("agent.prompted", fields)

      execution.status = "running"
      await this.deps.repository.upsertExecution(execution)
      this.deps.logger.info("execution.running", fields)
      try {
        await this.deps.herdr.focusWorkspace(workspace.workspaceId)
      } catch (error) {
        this.deps.logger.error("workspace.focus.failed", fields, error)
      }
      return execution
    } catch (error) {
      execution.status = "failed"
      execution.error = errorMessage(error)
      await this.deps.repository.upsertExecution(execution)
      await this.updateTaskState(task.id, {
        status: "pending",
        activeExecutionId: undefined,
      }, task.repository)
      this.deps.logger.error("execution.failed", fields, error)
      throw new ExecutionError(
        `Failed to start ${task.id}: ${execution.error}`,
        execution,
      )
    }
  }

  private async updateTaskState(
    taskId: string,
    patch: Partial<Pick<Task, "status" | "activeExecutionId">>,
    repository = this.deps.config.repository,
  ): Promise<void> {
    const task = this.deps.repository.getTask(repository, taskId)
    if (!task) return
    await this.deps.repository.upsertTask({
      ...task,
      ...patch,
      updatedAt: this.nowIso(),
    })
  }

  private async clearActiveTaskExecution(repository: string, taskId: string): Promise<void> {
    const task = this.deps.repository.getTask(repository, taskId)
    if (!task || task.activeExecutionId === undefined) return
    await this.deps.repository.upsertTask({
      ...task,
      activeExecutionId: undefined,
      updatedAt: this.nowIso(),
    })
  }

  private async recordCancellationFailure(
    execution: TaskExecution,
    taskId: string,
    message: string,
    state: Exclude<CancellationCleanupState, "complete">,
    agentStopped: boolean,
  ): Promise<ExecutionCancellationResult> {
    const updated: TaskExecution = {
      ...execution,
      ...(agentStopped
        ? { status: "cancelled" as const, completedAt: execution.completedAt ?? this.nowIso() }
        : {}),
      cleanupError: message,
    }
    await this.deps.repository.upsertExecution(updated)
    if (agentStopped) await this.clearActiveTaskExecution(execution.repository, taskId)
    this.deps.logger.error("execution.cancellation.incomplete", this.fields(updated), message)
    return { state, execution: updated, message }
  }

  private async waitForAgentExit(agentName: string): Promise<boolean> {
    const timeoutMs = this.deps.agentStopTimeoutMs ?? 5_000
    const intervalMs = this.deps.agentStopPollIntervalMs ?? 100
    const deadline = Date.now() + timeoutMs
    while (true) {
      if (!(await this.deps.herdr.isAgentPresent(agentName))) return true
      if (Date.now() >= deadline) return false
      await new Promise<void>((resolve) => setTimeout(resolve, intervalMs))
    }
  }

  private async agentPresenceUnknownOrPresent(agentName: string): Promise<boolean> {
    try {
      return await this.deps.herdr.isAgentPresent(agentName)
    } catch {
      return true
    }
  }

  private fields(execution: TaskExecution): Record<string, unknown> {
    return {
      taskId: execution.taskId,
      executionId: execution.id,
      workspaceId: execution.workspaceId || undefined,
      agentName: execution.agent.name,
    }
  }

  private nowIso(): string {
    return (this.deps.now ?? (() => new Date()))().toISOString()
  }
}

export function mapAgentStatus(status: AgentStatus): ExecutionStatus {
  switch (status) {
    case "working":
      return "running"
    case "blocked":
      return "blocked"
    case "idle":
      return "idle"
    case "done":
      return "done"
    case "unknown":
      return "unknown"
  }
}

export function taskStatusFromExecution(status: ExecutionStatus): TaskStatus {
  switch (status) {
    case "failed":
    case "stopped":
      return "pending"
    case "cancelled":
      return "cancelled"
    case "starting":
    case "running":
    case "blocked":
    case "idle":
    case "done":
    case "unknown":
      return "in_progress"
  }
}

function taskKey(repository: string, taskId: string): string {
  return `${repository}\u0000${taskId}`
}

function isTerminalExecution(status: ExecutionStatus): boolean {
  return status === "done" || status === "failed" || status === "cancelled" || status === "stopped"
}

function shortSuffix(executionId: string): string {
  const cleaned = executionId.replace(/[^a-z0-9]/gi, "").toLowerCase()
  return cleaned.length >= 6 ? cleaned.slice(-6) : cleaned
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  return String(error)
}
