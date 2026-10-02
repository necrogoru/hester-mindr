import type { TaskExecution } from "../domain/execution.ts"
import type { Task } from "../domain/task.ts"
import { ProjectService } from "./project-service.ts"
import {
  ExecutionService,
  type CancellationCleanupState,
} from "./execution-service.ts"
import { TaskService, type TaskInput } from "./task-service.ts"

export interface TaskWorkflowResult {
  task: Task
  execution?: TaskExecution
  error?: string
}

export interface TaskCancellationResult {
  task: Task
  cleanupState: CancellationCleanupState
  execution?: TaskExecution
  message?: string
}

export class TaskWorkflowService {
  constructor(
    private readonly projects: ProjectService,
    private readonly tasks: TaskService,
    private readonly executions: ExecutionService,
  ) {}

  async createAndStart(repositoryPath: string, input: TaskInput): Promise<TaskWorkflowResult> {
    const project = await this.projects.resolveProject(repositoryPath)
    const task = await this.tasks.createTask(project.repository, input)

    try {
      const execution = await this.executions.start(task.id, project.repository)
      return { task: this.tasks.getTask(project.repository, task.id) ?? task, execution }
    } catch (error) {
      const message = errorMessage(error)
      return {
        task: this.tasks.getTask(project.repository, task.id) ?? task,
        execution: this.executions.getExecutionForTask(task.id, project.repository),
        error: message,
      }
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

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
