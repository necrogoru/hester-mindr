import type { TaskExecution } from "../domain/execution.ts"
import type { Task } from "../domain/task.ts"
import {
  ExecutionService,
  type CancellationCleanupState,
} from "./execution-service.ts"
import { TaskService, type TaskInput } from "./task-service.ts"

export interface TaskCancellationResult {
  task: Task
  cleanupState: CancellationCleanupState
  execution?: TaskExecution
  message?: string
}

export class TaskWorkflowService {
  constructor(
    private readonly tasks: TaskService,
    private readonly executions: ExecutionService,
  ) {}

  async create(repository: string, input: TaskInput): Promise<Task> {
    return this.tasks.createTask(repository, input)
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
