import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs"
import { basename, dirname, join, relative, resolve, sep, isAbsolute } from "node:path"
import { DEFAULT_AGENT_KIND, isAgentKind, type AgentKind } from "../../domain/agent.ts"
import type { ResumableTaskStatus, Task, TaskStatus } from "../../domain/task.ts"
import type { TaskImage, TaskImageSource } from "../../domain/task-image.ts"
import type { Project } from "../../domain/project.ts"
import { mergeTaskUpdate } from "./merge-task-update.ts"
import { deleteInactiveTask } from "./delete-inactive-task.ts"
import {
  ACTIVE_EXECUTION_STATUSES,
  type TaskExecution,
} from "../../domain/execution.ts"

export const PERSISTENCE_VERSION = 2

export interface PersistedState {
  version: number
  projects: Project[]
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

  listProjects(): Project[]

  getProject(repository: string): Project | undefined

  upsertProject(project: Project): Promise<void>

  listTasks(): Task[]

  listTasksForRepository(repository: string): Task[]

  getTask(repository: string, id: string): Task | undefined

  listExecutions(): TaskExecution[]

  getExecution(id: string): TaskExecution | undefined

  getActiveExecutionForTask(repository: string, taskId: string): TaskExecution | undefined

  getLatestExecutionForTask(repository: string, taskId: string): TaskExecution | undefined

  upsertTask(task: Task): Promise<void>

  upsertExecution(execution: TaskExecution): Promise<void>

  deleteTask(repository: string, id: string): Promise<void>

  deleteTaskIfInactive?(repository: string, id: string): Promise<void>
}

function createEmptyState(): PersistedState {
  return { version: PERSISTENCE_VERSION, projects: [], tasks: [], executions: [] }
}

function cloneProject(project: Project): Project {
  return { ...project }
}

function cloneTask(task: Task): Task {
  return {
    ...task,
    ...(task.images === undefined ? {} : { images: task.images.map(cloneImage) }),
  }
}

function cloneImage(image: TaskImage): TaskImage {
  return { ...image }
}

function cloneExecution(execution: TaskExecution): TaskExecution {
  return { ...execution, agent: { ...execution.agent } }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isAlreadyExistsError(error: unknown): boolean {
  return isRecord(error) && error.code === "EEXIST"
}

function isNoSuchProcessError(error: unknown): boolean {
  return isRecord(error) && error.code === "ESRCH"
}

function isTask(value: unknown): value is Task {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.title === "string" &&
    typeof value.status === "string"
  )
}

function resolveHarness(value: unknown): AgentKind {
  return typeof value === "string" && isAgentKind(value) ? value : DEFAULT_AGENT_KIND
}

const IMAGE_SOURCES: readonly TaskImageSource[] = ["path", "url", "clipboard", "picker"]

function isImageSource(value: unknown): value is TaskImageSource {
  return typeof value === "string" && (IMAGE_SOURCES as readonly string[]).includes(value)
}

function isTaskImage(value: unknown): value is TaskImage {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.fileName === "string" &&
    typeof value.mimeType === "string" &&
    typeof value.sizeBytes === "number" &&
    typeof value.path === "string" &&
    isImageSource(value.source) &&
    typeof value.addedAt === "string" &&
    (value.sourceRef === undefined || typeof value.sourceRef === "string")
  )
}

function normalizeImages(value: unknown): TaskImage[] | undefined {
  if (!Array.isArray(value)) return undefined
  return value.filter(isTaskImage).map(cloneImage)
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
  if (!Array.isArray(raw.projects)) {
    throw new CorruptStateError(path, new Error("projects must be an array."))
  }

  const projects = raw.projects.map((project) => {
    if (
      !isRecord(project) ||
      typeof project.repository !== "string" ||
      typeof project.name !== "string" ||
      typeof project.baseBranch !== "string" ||
      typeof project.createdAt !== "string"
    ) {
      throw new CorruptStateError(path, new Error("Invalid project entry."))
    }
    return project as unknown as Project
  })

  const tasks = raw.tasks.map((task) => {
    if (!isTask(task)) {
      throw new CorruptStateError(path, new Error("Invalid task entry."))
    }
    const images = normalizeImages(task.images)
    return {
      ...task,
      repository: typeof task.repository === "string" ? task.repository : "",
      harness: resolveHarness(task.harness),
      ...(images === undefined ? {} : { images }),
    }
  })
  const executions = raw.executions.map((execution) => {
    if (!isExecution(execution)) {
      throw new CorruptStateError(path, new Error("Invalid execution entry."))
    }
    return {
      ...execution,
      repository: typeof execution.repository === "string" ? execution.repository : "",
    }
  })

  return { version: PERSISTENCE_VERSION, projects, tasks, executions }
}

function isActive(execution: TaskExecution): boolean {
  return (ACTIVE_EXECUTION_STATUSES as readonly string[]).includes(execution.status)
}

export class JsonTaskRepository implements TaskRepository {
  private readonly file: string
  private readonly lockFile: string
  private state: PersistedState = createEmptyState()
  private migrationNotice: string[] = []

  constructor(stateDir: string, private readonly legacyStateDir?: string) {
    this.file = join(stateDir, "tasks.json")
    this.lockFile = `${this.file}.lock`
  }

  async load(): Promise<void> {
    this.migrationNotice = []
    const legacyFile = this.legacyFile()
    if (existsSync(this.file)) {
      this.state = this.readState()
      if (legacyFile !== undefined && existsSync(legacyFile)) {
        this.migrationNotice.push("Legacy task data remains at the previous Herdr state path.")
      }
      return
    }
    if (legacyFile === undefined || !existsSync(legacyFile)) {
      this.state = createEmptyState()
      return
    }

    await this.withFileLock(() => {
      if (existsSync(this.file)) {
        this.state = this.readState()
        this.migrationNotice.push("Legacy task data remains at the previous Herdr state path.")
        return
      }
      const migrated = this.readLegacyState(legacyFile)
      this.state = migrated.state
      this.migrationNotice = migrated.warnings
      this.persist()
    })
  }

  listMigrationWarnings(): string[] {
    return [...this.migrationNotice]
  }

  snapshot(): PersistedState {
    return {
      version: this.state.version,
      projects: this.state.projects.map(cloneProject),
      tasks: this.state.tasks.map(cloneTask),
      executions: this.state.executions.map(cloneExecution),
    }
  }

  listProjects(): Project[] {
    return this.state.projects.map(cloneProject)
  }

  getProject(repository: string): Project | undefined {
    const project = this.state.projects.find((candidate) => candidate.repository === repository)
    return project === undefined ? undefined : cloneProject(project)
  }

  async upsertProject(project: Project): Promise<void> {
    await this.mutate((state) => {
      const index = state.projects.findIndex(
        (candidate) => candidate.repository === project.repository,
      )
      if (index === -1) state.projects.push(cloneProject(project))
      else state.projects[index] = cloneProject(project)
    })
  }

  listTasks(): Task[] {
    return this.state.tasks.map(cloneTask)
  }

  listTasksForRepository(repository: string): Task[] {
    return this.state.tasks
      .filter((candidate) => candidate.repository === repository)
      .map(cloneTask)
  }

  getTask(repository: string, id: string): Task | undefined {
    const task = this.state.tasks.find(
      (candidate) => candidate.repository === repository && candidate.id === id,
    )
    return task === undefined ? undefined : cloneTask(task)
  }

  listExecutions(): TaskExecution[] {
    return this.state.executions.map(cloneExecution)
  }

  getExecution(id: string): TaskExecution | undefined {
    const execution = this.state.executions.find((candidate) => candidate.id === id)
    return execution === undefined ? undefined : cloneExecution(execution)
  }

  getActiveExecutionForTask(repository: string, taskId: string): TaskExecution | undefined {
    return this.mostRecent(repository, taskId, isActive)
  }

  getLatestExecutionForTask(repository: string, taskId: string): TaskExecution | undefined {
    return this.mostRecent(repository, taskId, () => true)
  }

  async upsertTask(task: Task): Promise<void> {
    const known = this.getTask(task.repository, task.id)
    await this.mutate((state) => {
      const index = state.tasks.findIndex(
        (candidate) => candidate.repository === task.repository && candidate.id === task.id,
      )
      if ((index === -1) !== (known === undefined)) {
        throw new Error(`Task ${task.id} changed in another process; refresh and retry.`)
      }
      if (index === -1) state.tasks.push(cloneTask(task))
      else {
        const current = state.tasks[index]
        if (!current || !known) throw new Error(`Task ${task.id} changed in another process; refresh and retry.`)
        state.tasks[index] = cloneTask(mergeTaskUpdate(known, current, task))
      }
    })
  }

  async upsertExecution(execution: TaskExecution): Promise<void> {
    const taskWasPresent = this.getTask(execution.repository, execution.taskId) !== undefined
    await this.mutate((state) => {
      const index = state.executions.findIndex(
        (candidate) => candidate.id === execution.id,
      )
      if (index === -1 && taskWasPresent && !state.tasks.some((task) => task.repository === execution.repository && task.id === execution.taskId)) {
        throw new Error(`Task ${execution.taskId} changed in another process; refresh and retry.`)
      }
      if (index === -1) state.executions.push(cloneExecution(execution))
      else state.executions[index] = cloneExecution(execution)
    })
  }

  async deleteTask(repository: string, id: string): Promise<void> {
    await this.mutate((state) => {
      const index = state.tasks.findIndex(
        (candidate) => candidate.repository === repository && candidate.id === id,
      )
      if (index !== -1) state.tasks.splice(index, 1)
    })
  }

  async deleteTaskIfInactive(repository: string, id: string): Promise<void> {
    await this.mutate((state) => deleteInactiveTask(state, repository, id))
  }

  private mostRecent(
    repository: string,
    taskId: string,
    predicate: (execution: TaskExecution) => boolean,
  ): TaskExecution | undefined {
    let selected: TaskExecution | undefined
    for (const execution of this.state.executions) {
      if (execution.repository !== repository || execution.taskId !== taskId) continue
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

  private readState(): PersistedState {
    if (!existsSync(this.file)) return createEmptyState()
    let parsed: unknown
    try {
      parsed = JSON.parse(readFileSync(this.file, "utf8"))
    } catch (error) {
      throw new CorruptStateError(this.file, error)
    }
    return parseState(parsed, this.file)
  }

  async transaction<T>(change: (state: PersistedState) => T): Promise<T> {
    return this.withFileLock(() => {
      const latest = this.readState()
      const result = change(latest)
      this.state = latest
      this.persist()
      return result
    })
  }

  private async mutate(change: (state: PersistedState) => void): Promise<void> {
    await this.transaction(change)
  }

  private async withFileLock<T>(operation: () => T | Promise<T>): Promise<T> {
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 })
    const deadline = Date.now() + 10_000
    let lockFd: number | undefined
    while (lockFd === undefined) {
      try {
        const fd = openSync(this.lockFile, "wx", 0o600)
        try {
          writeFileSync(fd, `${process.pid}\n${Date.now()}\n`, "utf8")
          lockFd = fd
        } catch (error) {
          closeSync(fd)
          unlinkSync(this.lockFile)
          throw error
        }
      } catch (error) {
        if (!isAlreadyExistsError(error)) throw error
        if (await this.removeStaleLock()) continue
        if (Date.now() >= deadline) {
          throw new Error(`Timed out waiting for task store lock at ${this.lockFile}.`)
        }
        await new Promise<void>((resolve) => setTimeout(resolve, 20))
      }
    }

    try {
      return await operation()
    } finally {
      closeSync(lockFd)
      if (existsSync(this.lockFile)) {
        const owner = readFileSync(this.lockFile, "utf8").split("\n")[0]
        if (owner === String(process.pid)) {
          unlinkSync(this.lockFile)
        }
      }
    }
  }

  private legacyFile(): string | undefined {
    return this.legacyStateDir === undefined
      ? undefined
      : join(this.legacyStateDir, "tasks.json")
  }

  private readLegacyState(path: string): { state: PersistedState; warnings: string[] } {
    let raw: unknown
    try {
      raw = JSON.parse(readFileSync(path, "utf8"))
    } catch (error) {
      throw new CorruptStateError(path, error)
    }
    if (!isRecord(raw) || raw.version !== 1 || !Array.isArray(raw.tasks) || !Array.isArray(raw.executions)) {
      throw new CorruptStateError(path, new Error("Legacy state has an unsupported or invalid shape."))
    }

    const warnings: string[] = []
    const tasks = raw.tasks.map((entry) => {
      if (!isTask(entry)) throw new CorruptStateError(path, new Error("Invalid legacy task entry."))
      const repository = typeof entry.repository === "string" ? entry.repository : ""
      const status = migrateTaskStatus(entry.status)
      if (status === undefined) {
        warnings.push(`Task ${entry.id} had an unknown status and was imported as Pending.`)
      }
      return {
        ...entry,
        repository,
        status: status ?? "pending",
      }
    })

    const legacyExecutions = raw.executions.map((entry) => {
      if (!isExecution(entry)) {
        throw new CorruptStateError(path, new Error("Invalid legacy execution entry."))
      }
      return entry
    })

    const executions = legacyExecutions.map((entry) => {
      const associatedRepository = associateLegacyExecution(entry, tasks)
      if (associatedRepository === undefined) {
        warnings.push(`Execution ${entry.id} could not be associated with a project.`)
      }
      return {
        ...entry,
        repository: associatedRepository ?? "",
      }
    })

    const projectPaths = new Set<string>()
    for (const task of tasks) {
      if (task.repository !== "") projectPaths.add(task.repository)
    }
    for (const execution of executions) {
      if (execution.repository !== "") projectPaths.add(execution.repository)
    }
    const projects: Project[] = [...projectPaths].map((repository) => {
      const firstTask = tasks.find((task) => task.repository === repository)
      const firstExecution = executions.find((execution) => execution.repository === repository)
      return {
        repository,
        name: basename(repository) || repository,
        baseBranch: "main",
        createdAt: firstTask?.createdAt ?? firstExecution?.createdAt ?? new Date().toISOString(),
      }
    })

    return {
      state: { version: PERSISTENCE_VERSION, projects, tasks, executions },
      warnings,
    }
  }

  private async removeStaleLock(): Promise<boolean> {
    if (!existsSync(this.lockFile)) return true
    let pid: number | undefined
    try {
      const value = readFileSync(this.lockFile, "utf8").split("\n")[0]
      const parsed = Number.parseInt(value ?? "", 10)
      if (Number.isInteger(parsed) && parsed > 0) pid = parsed
    } catch {
      return false
    }
    if (pid === undefined) return false
    try {
      process.kill(pid, 0)
      return false
    } catch (error) {
      if (!isNoSuchProcessError(error)) return false
      try {
        unlinkSync(this.lockFile)
        return true
      } catch {
        return !existsSync(this.lockFile)
      }
    }
  }

  private persist(): void {
    mkdirSync(dirname(this.file), { recursive: true })
    const tmpPath = `${this.file}.tmp`
    writeFileSync(tmpPath, `${JSON.stringify(this.state, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    })
    const fd = openSync(tmpPath, "r+")
    try {
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    renameSync(tmpPath, this.file)
  }
}

function migrateTaskStatus(status: string): TaskStatus | undefined {
  switch (status) {
    case "todo":
      return "pending"
    case "running":
    case "blocked":
      return "in_progress"
    case "failed":
      return "pending"
    case "done":
      return "done"
    default:
      return undefined
  }
}

function associateLegacyExecution(
  execution: TaskExecution,
  tasks: Task[],
): string | undefined {
  const candidates = tasks.filter((task) => task.id === execution.taskId)
  const activeMatch = candidates.filter((task) => task.activeExecutionId === execution.id)
  if (activeMatch.length === 1 && activeMatch[0]?.repository !== "") {
    return activeMatch[0]?.repository
  }

  if (execution.worktreePath !== "") {
    const pathMatches = candidates.filter(
      (task) => task.repository !== "" && isPathWithin(
        execution.worktreePath,
        join(task.repository, ".herdr", "worktrees"),
      ),
    )
    if (pathMatches.length === 1) return pathMatches[0]?.repository
  }

  if (candidates.length === 1 && candidates[0]?.repository !== "") {
    return candidates[0]?.repository
  }
  return undefined
}

function isPathWithin(path: string, root: string): boolean {
  const relativePath = relative(resolve(root), resolve(path))
  return relativePath !== "" && relativePath !== ".." &&
    !relativePath.startsWith(`..${sep}`) && !isAbsolute(relativePath)
}
