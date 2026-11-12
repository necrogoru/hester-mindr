import { DEFAULT_AGENT_KIND, isAgentKind, type AgentKind } from "../domain/agent.ts"
import type { TaskExecution } from "../domain/execution.ts"
import type { Task } from "../domain/task.ts"
import type { TaskImage } from "../domain/task-image.ts"
import type { TaskRepository } from "../infrastructure/persistence/json-task-repository.ts"

export interface TaskInput {
  title: string
  description: string
  harness?: AgentKind
}

export interface TaskCreateOptions {
  id?: string
  images?: TaskImage[]
}

export class TaskValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "TaskValidationError"
  }
}

export class TaskNotFoundError extends Error {
  constructor(taskId: string) {
    super(`Task ${taskId} was not found.`)
    this.name = "TaskNotFoundError"
  }
}

export class TaskService {
  constructor(
    private readonly repository: TaskRepository,
    private readonly now: () => Date = () => new Date(),
  ) {}

  refresh(): Promise<void> {
    return this.repository.load()
  }

  listTasks(): Task[] {
    return this.repository.listTasks()
  }

  listTasksForRepository(repository: string): Task[] {
    return this.repository.listTasksForRepository(repository)
  }

  getTask(repository: string, id: string): Task | undefined {
    return this.repository.getTask(repository, id)
  }

  getLatestExecution(repository: string, taskId: string): TaskExecution | undefined {
    return this.repository.getLatestExecutionForTask(repository, taskId)
  }

  getActiveExecution(repository: string, taskId: string): TaskExecution | undefined {
    return this.repository.getActiveExecutionForTask(repository, taskId)
  }

  hasExecutions(repository: string, taskId: string): boolean {
    return this.repository
      .listExecutions()
      .some((execution) => execution.repository === repository && execution.taskId === taskId)
  }

  allocateTaskId(repository: string): string {
    return this.allocateId(repository)
  }

  async createTask(
    repository: string,
    input: TaskInput,
    options: TaskCreateOptions = {},
  ): Promise<Task> {
    const { title, description, harness } = validateInput(input)
    const id = options.id ?? this.allocateId(repository)
    if (this.repository.getTask(repository, id)) {
      throw new TaskValidationError(`Task ${id} already exists in ${repository}.`)
    }

    const timestamp = this.now().toISOString()
    const task: Task = {
      id,
      repository,
      title,
      description,
      harness: harness ?? DEFAULT_AGENT_KIND,
      status: "pending",
      createdAt: timestamp,
      updatedAt: timestamp,
    }
    if (options.images !== undefined) task.images = options.images
    await this.repository.upsertTask(task)
    return task
  }

  async updateTask(
    repository: string,
    id: string,
    input: TaskInput,
    images?: TaskImage[],
  ): Promise<Task> {
    const existing = this.repository.getTask(repository, id)
    if (!existing) throw new TaskNotFoundError(id)

    const { title, description, harness } = validateInput(input)
    const updated: Task = {
      ...existing,
      title,
      description,
      harness: harness ?? existing.harness ?? DEFAULT_AGENT_KIND,
      updatedAt: this.now().toISOString(),
    }
    if (images !== undefined) updated.images = images
    await this.repository.upsertTask(updated)
    return updated
  }

  /**
   * Removes the task from the board. Finished executions are kept as history and
   * their worktrees and branches are left on disk; only an active execution blocks
   * deletion, so a live agent is never orphaned.
   */
  async deleteTask(repository: string, id: string): Promise<void> {
    const existing = this.repository.getTask(repository, id)
    if (!existing) throw new TaskNotFoundError(id)
    if (this.repository.getActiveExecutionForTask(repository, id)) {
      throw new TaskValidationError(
        `Task ${id} has an active execution. Stop the agent before deleting it.`,
      )
    }
    if (this.repository.deleteTaskIfInactive) await this.repository.deleteTaskIfInactive(repository, id)
    else await this.repository.deleteTask(repository, id)
  }

  async markDone(repository: string, id: string): Promise<Task> {
    const existing = this.repository.getTask(repository, id)
    if (!existing) throw new TaskNotFoundError(id)

    const active = this.repository.getActiveExecutionForTask(repository, id)
    if (active) {
      throw new TaskValidationError(
        `Task ${id} has an active execution. Stop the agent before marking it done.`,
      )
    }

    const timestamp = this.now().toISOString()
    const updated: Task = {
      ...existing,
      status: "done",
      resumeStatus: undefined,
      activeExecutionId: undefined,
      completedAt: timestamp,
      updatedAt: timestamp,
    }
    await this.repository.upsertTask(updated)
    return updated
  }

  async markOnHold(repository: string, id: string): Promise<Task> {
    const existing = this.repository.getTask(repository, id)
    if (!existing) throw new TaskNotFoundError(id)
    if (existing.status === "on_hold") return existing
    if (existing.status === "done" || existing.status === "cancelled") {
      throw new TaskValidationError(`Task ${id} cannot be put on hold while it is ${existing.status}.`)
    }

    const updated: Task = {
      ...existing,
      status: "on_hold",
      resumeStatus: existing.status === "in_progress" ? "in_progress" : "pending",
      updatedAt: this.now().toISOString(),
    }
    await this.repository.upsertTask(updated)
    return updated
  }

  async releaseHold(repository: string, id: string): Promise<Task> {
    const existing = this.repository.getTask(repository, id)
    if (!existing) throw new TaskNotFoundError(id)
    if (existing.status !== "on_hold") {
      throw new TaskValidationError(`Task ${id} is not On Hold.`)
    }

    const updated: Task = {
      ...existing,
      status: existing.resumeStatus ?? "pending",
      resumeStatus: undefined,
      updatedAt: this.now().toISOString(),
    }
    await this.repository.upsertTask(updated)
    return updated
  }

  async markCancelled(repository: string, id: string): Promise<Task> {
    const existing = this.repository.getTask(repository, id)
    if (!existing) throw new TaskNotFoundError(id)
    if (existing.status === "done") {
      throw new TaskValidationError(`Done task ${id} cannot be cancelled.`)
    }
    if (existing.status === "cancelled") return existing

    const updated: Task = {
      ...existing,
      status: "cancelled",
      resumeStatus: undefined,
      updatedAt: this.now().toISOString(),
    }
    await this.repository.upsertTask(updated)
    return updated
  }

  private allocateId(repository: string): string {
    // Executions outlive deleted tasks, so their ids stay reserved: a new task must
    // not inherit another task's execution history, branch, or worktree path.
    const usedIds = [
      ...this.repository.listTasksForRepository(repository).map((task) => task.id),
      ...this.repository
        .listExecutions()
        .filter((execution) => execution.repository === repository)
        .map((execution) => execution.taskId),
    ]
    let max = 0
    for (const id of usedIds) {
      const match = /^TASK-(\d+)$/i.exec(id)
      if (match && match[1] !== undefined) {
        max = Math.max(max, Number.parseInt(match[1], 10))
      }
    }
    return `TASK-${String(max + 1).padStart(3, "0")}`
  }
}

function validateInput(input: TaskInput): TaskInput {
  const title = input.title.trim()
  const description = input.description.trim()
  const harness = input.harness
  if (title.length === 0) {
    throw new TaskValidationError("A task title is required.")
  }
  if (harness !== undefined && !isAgentKind(harness)) {
    throw new TaskValidationError(`Unknown harness "${harness}".`)
  }
  return { title, description, harness }
}
