import type { TaskExecution } from "../domain/execution.ts"
import type { Task } from "../domain/task.ts"
import {
  ExecutionService,
  type CancellationCleanupState,
} from "./execution-service.ts"
import { TaskService, type TaskCreateOptions, type TaskInput } from "./task-service.ts"

export interface TaskCancellationResult {
  task: Task
  cleanupState: CancellationCleanupState
  execution?: TaskExecution
  message?: string
}

export interface TaskImageCleanup {
  deleteTaskDir(repository: string, taskId: string): Promise<void>
}

export class TaskWorkflowService {
  constructor(
    private readonly tasks: TaskService,
    private readonly executions: ExecutionService,
    private readonly images?: TaskImageCleanup,
  ) {}

  async create(
    repository: string,
    input: TaskInput,
    options?: TaskCreateOptions,
  ): Promise<Task> {
    return this.tasks.createTask(repository, input, options)
  }

  async delete(repository: string, taskId: string): Promise<void> {
    await this.tasks.deleteTask(repository, taskId)
    if (this.images === undefined) return
    try {
      await this.images.deleteTaskDir(repository, taskId)
    } catch {
      // The task is gone; orphaned attachment files are harmless and can be cleaned later.
    }
  }

  async cancel(
    repository: string,
    taskId: string,
    confirmDirtyWorktree: (path: string) => Promise<boolean>,
  ): Promise<TaskCancellationResult> {
    const task = await this.tasks.markCancelled(repository, taskId)
    const cleanup = await this.executions.cancel(taskId, repository, confirmDirtyWorktree)
    return {
      task: this.tasks.getTask(repository, taskId) ?? task,
      cleanupState: cleanup.state,
      execution: cleanup.execution,
      message: cleanup.message,
    }
  }
}
