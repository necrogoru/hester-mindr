import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs"
import { dirname, join } from "node:path"
import type { Task } from "../../domain/task.ts"
import {
  ACTIVE_EXECUTION_STATUSES,
  type TaskExecution,
} from "../../domain/execution.ts"

export const PERSISTENCE_VERSION = 1

export interface PersistedState {
  version: number
  tasks: Task[]
  executions: TaskExecution[]
}

export class CorruptStateError extends Error {
  constructor(
    readonly path: string,
    cause?: unknown,
  ) {
    super(
      `Task state at ${path} is corrupt and could not be loaded. ` +
        `Refusing to reset the board. Fix or move the file and retry.`,
    )
    this.name = "CorruptStateError"
    if (cause !== undefined) {
      this.cause = cause
    }
  }
}

export interface TaskRepository {
  load(): Promise<void>

  snapshot(): PersistedState

  listTasks(): Task[]

  getTask(id: string): Task | undefined

  listExecutions(): TaskExecution[]

  getExecution(id: string): TaskExecution | undefined

  getActiveExecutionForTask(taskId: string): TaskExecution | undefined

  getLatestExecutionForTask(taskId: string): TaskExecution | undefined

  upsertTask(task: Task): Promise<void>

  upsertExecution(execution: TaskExecution): Promise<void>

  deleteTask(id: string): Promise<void>
}

function createEmptyState(): PersistedState {
  return { version: PERSISTENCE_VERSION, tasks: [], executions: [] }
}

function cloneTask(task: Task): Task {
  return { ...task }
}

function cloneExecution(execution: TaskExecution): TaskExecution {
  return { ...execution, agent: { ...execution.agent } }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isTask(value: unknown): value is Task {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.title === "string" &&
    typeof value.status === "string"
  )
}

function isExecution(value: unknown): value is TaskExecution {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.taskId === "string" &&
    typeof value.status === "string"
  )
}

function parseState(raw: unknown, path: string): PersistedState {
  if (!isRecord(raw)) {
    throw new CorruptStateError(path, new Error("State is not an object."))
  }
  if (raw.version !== PERSISTENCE_VERSION) {
    throw new CorruptStateError(
      path,
      new Error(`Unsupported persistence version: ${String(raw.version)}.`),
    )
  }
  if (!Array.isArray(raw.tasks)) {
    throw new CorruptStateError(path, new Error("tasks must be an array."))
  }
  if (!Array.isArray(raw.executions)) {
    throw new CorruptStateError(path, new Error("executions must be an array."))
  }

  const tasks = raw.tasks.map((task) => {
    if (!isTask(task)) {
      throw new CorruptStateError(path, new Error("Invalid task entry."))
    }
    return task
  })
  const executions = raw.executions.map((execution) => {
    if (!isExecution(execution)) {
      throw new CorruptStateError(path, new Error("Invalid execution entry."))
    }
    return execution
  })

  return { version: PERSISTENCE_VERSION, tasks, executions }
}

function isActive(execution: TaskExecution): boolean {
  return (ACTIVE_EXECUTION_STATUSES as readonly string[]).includes(execution.status)
}

export class JsonTaskRepository implements TaskRepository {
  private readonly file: string
  private state: PersistedState = createEmptyState()

  constructor(stateDir: string) {
    this.file = join(stateDir, "tasks.json")
  }

  async load(): Promise<void> {
    if (!existsSync(this.file)) {
      this.state = createEmptyState()
      return
    }

    let parsed: unknown
    try {
      parsed = JSON.parse(readFileSync(this.file, "utf8"))
    } catch (error) {
      throw new CorruptStateError(this.file, error)
    }

    this.state = parseState(parsed, this.file)
  }

  snapshot(): PersistedState {
    return {
      version: this.state.version,
      tasks: this.state.tasks.map(cloneTask),
      executions: this.state.executions.map(cloneExecution),
    }
  }

  listTasks(): Task[] {
    return this.state.tasks.map(cloneTask)
  }

  getTask(id: string): Task | undefined {
    const task = this.state.tasks.find((candidate) => candidate.id === id)
    return task === undefined ? undefined : cloneTask(task)
  }

  listExecutions(): TaskExecution[] {
    return this.state.executions.map(cloneExecution)
  }

  getExecution(id: string): TaskExecution | undefined {
    const execution = this.state.executions.find((candidate) => candidate.id === id)
    return execution === undefined ? undefined : cloneExecution(execution)
  }

  getActiveExecutionForTask(taskId: string): TaskExecution | undefined {
    return this.mostRecent(taskId, isActive)
  }

  getLatestExecutionForTask(taskId: string): TaskExecution | undefined {
    return this.mostRecent(taskId, () => true)
  }

  async upsertTask(task: Task): Promise<void> {
    const index = this.state.tasks.findIndex((candidate) => candidate.id === task.id)
    if (index === -1) {
      this.state.tasks.push(cloneTask(task))
    } else {
      this.state.tasks[index] = cloneTask(task)
    }
    this.persist()
  }

  async upsertExecution(execution: TaskExecution): Promise<void> {
    const index = this.state.executions.findIndex(
      (candidate) => candidate.id === execution.id,
    )
    if (index === -1) {
      this.state.executions.push(cloneExecution(execution))
    } else {
      this.state.executions[index] = cloneExecution(execution)
    }
    this.persist()
  }

  async deleteTask(id: string): Promise<void> {
    const index = this.state.tasks.findIndex((candidate) => candidate.id === id)
    if (index === -1) return
    this.state.tasks.splice(index, 1)
    this.persist()
  }

  private mostRecent(
    taskId: string,
    predicate: (execution: TaskExecution) => boolean,
  ): TaskExecution | undefined {
    let selected: TaskExecution | undefined
    for (const execution of this.state.executions) {
      if (execution.taskId !== taskId) continue
      if (!predicate(execution)) continue
      if (selected === undefined) {
        selected = execution
        continue
      }
      const current = Date.parse(execution.createdAt)
      const previous = Date.parse(selected.createdAt)
      if (Number.isNaN(current) || Number.isNaN(previous) || current >= previous) {
        selected = execution
      }
    }
    return selected === undefined ? undefined : cloneExecution(selected)
  }

  private persist(): void {
    mkdirSync(dirname(this.file), { recursive: true })
    const tmpPath = `${this.file}.tmp`
    writeFileSync(tmpPath, `${JSON.stringify(this.state, null, 2)}\n`, "utf8")
    const fd = openSync(tmpPath, "r+")
    try {
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    renameSync(tmpPath, this.file)
  }
}
