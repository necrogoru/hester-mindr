import { DEFAULT_AGENT_KIND, isAgentKind } from "../domain/agent.ts"
import { ACTIVE_EXECUTION_STATUSES } from "../domain/execution.ts"
import type { Task } from "../domain/task.ts"
import type { PersistedState } from "../infrastructure/persistence/json-task-repository.ts"
import { TaskNotFoundError, TaskValidationError, type TaskInput } from "./task-service.ts"

interface TransactionStore {
  transaction<T>(change: (state: PersistedState) => T): Promise<T>
}

export class McpTaskService {
  constructor(
    private readonly store: TransactionStore,
    private readonly project: string,
    private readonly images?: { removeTask(project: string, id: string): Promise<void> },
  ) {}

  list(): Promise<Task[]> {
    return this.store.transaction((state) => state.tasks.filter((task) => task.repository === this.project))
  }

  get(id: string): Promise<Task> {
    return this.store.transaction((state) => this.find(state, id))
  }

  create(input: TaskInput): Promise<Task> {
    const valid = validate(input)
    return this.store.transaction((state) => {
      const ids = [...state.tasks, ...state.executions]
        .filter((item) => item.repository === this.project)
        .map((item) => "taskId" in item ? item.taskId : item.id)
      const maximum = ids.reduce((max, id) => {
        const match = /^TASK-(\d+)$/i.exec(id)
        return match?.[1] ? Math.max(max, Number(match[1])) : max
      }, 0)
      const timestamp = new Date().toISOString()
      const task: Task = {
        id: `TASK-${String(maximum + 1).padStart(3, "0")}`, repository: this.project,
        ...valid, harness: valid.harness ?? DEFAULT_AGENT_KIND, status: "pending",
        createdAt: timestamp, updatedAt: timestamp,
      }
      state.tasks.push(task)
      return task
    })
  }

  updatePartial(id: string, input: Partial<TaskInput>): Promise<Task> {
    return this.store.transaction((state) => {
      const task = this.find(state, id)
      const valid = validate({ title: input.title ?? task.title, description: input.description ?? task.description, harness: input.harness ?? task.harness })
      Object.assign(task, valid, { harness: valid.harness ?? DEFAULT_AGENT_KIND, updatedAt: new Date().toISOString() })
      return task
    })
  }

  async delete(id: string): Promise<void> {
    await this.store.transaction((state) => {
      this.find(state, id)
      if (this.active(state, id)) throw new TaskValidationError(`Task ${id} has an active execution. Stop the agent before deleting it.`)
      state.tasks = state.tasks.filter((task) => task.repository !== this.project || task.id !== id)
    })
    try {
      await this.images?.removeTask(this.project, id)
    } catch {
      // The task is already deleted; orphaned attachments can be cleaned later.
    }
  }

  complete(id: string): Promise<{ task: Task; activeExecution: boolean }> {
    return this.store.transaction((state) => {
      const task = this.find(state, id)
      const activeExecution = this.active(state, id)
      if (task.status !== "done") {
        const timestamp = new Date().toISOString()
        Object.assign(task, { status: "done", resumeStatus: undefined, completedAt: timestamp, updatedAt: timestamp })
      }
      return { task, activeExecution }
    })
  }

  private find(state: PersistedState, id: string): Task {
    const task = state.tasks.find((item) => item.repository === this.project && item.id === id)
    if (!task) throw new TaskNotFoundError(id)
    return task
  }

  private active(state: PersistedState, id: string): boolean {
    return state.executions.some((item) => item.repository === this.project && item.taskId === id && ACTIVE_EXECUTION_STATUSES.includes(item.status))
  }
}

function validate(input: TaskInput): TaskInput {
  const title = input.title.trim()
  if (!title) throw new TaskValidationError("A task title is required.")
  if (input.harness !== undefined && !isAgentKind(input.harness)) throw new TaskValidationError(`Unknown harness "${input.harness}".`)
  return { title, description: input.description.trim(), harness: input.harness }
}
