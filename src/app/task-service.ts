import type { Task } from "../domain/task.ts"
import type { TaskExecution } from "../domain/execution.ts"
import type { TaskRepository } from "../infrastructure/persistence/json-task-repository.ts"

export interface TaskInput {
  title: string
  description: string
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

  listTasks(): Task[] {
    return this.repository.listTasks()
  }

  getTask(id: string): Task | undefined {
    return this.repository.getTask(id)
  }

  getLatestExecution(taskId: string): TaskExecution | undefined {
    return this.repository.getLatestExecutionForTask(taskId)
  }

  getActiveExecution(taskId: string): TaskExecution | undefined {
    return this.repository.getActiveExecutionForTask(taskId)
  }

  hasExecutions(taskId: string): boolean {
    return this.repository.listExecutions().some((execution) => execution.taskId === taskId)
  }

  async createTask(input: TaskInput): Promise<Task> {
    const { title, description } = validateInput(input)
    const timestamp = this.now().toISOString()
    const task: Task = {
      id: this.allocateId(),
      title,
      description,
      status: "todo",
      createdAt: timestamp,
      updatedAt: timestamp,
    }
    await this.repository.upsertTask(task)
    return task
  }

  async updateTask(id: string, input: TaskInput): Promise<Task> {
    const existing = this.repository.getTask(id)
    if (!existing) throw new TaskNotFoundError(id)

    const { title, description } = validateInput(input)
    const updated: Task = {
      ...existing,
      title,
      description,
      updatedAt: this.now().toISOString(),
    }
    await this.repository.upsertTask(updated)
    return updated
  }

  async deleteTask(id: string): Promise<void> {
    const existing = this.repository.getTask(id)
    if (!existing) throw new TaskNotFoundError(id)
    if (this.hasExecutions(id)) {
      throw new TaskValidationError(
        `Task ${id} has an execution and cannot be deleted. Mark it done instead.`,
      )
    }
    await this.repository.deleteTask(id)
  }

  async markDone(id: string): Promise<Task> {
    const existing = this.repository.getTask(id)
    if (!existing) throw new TaskNotFoundError(id)

    const active = this.repository.getActiveExecutionForTask(id)
    if (active) {
      throw new TaskValidationError(
        `Task ${id} has an active execution. Stop the agent before marking it done.`,
      )
    }

    const timestamp = this.now().toISOString()
    const updated: Task = {
      ...existing,
      status: "done",
      activeExecutionId: undefined,
      completedAt: timestamp,
      updatedAt: timestamp,
    }
    await this.repository.upsertTask(updated)
    return updated
  }

  private allocateId(): string {
    let max = 0
    for (const task of this.repository.listTasks()) {
      const match = /^TASK-(\d+)$/i.exec(task.id)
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
  if (title.length === 0) {
    throw new TaskValidationError("A task title is required.")
  }
  return { title, description }
}
