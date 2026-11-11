import {
  DEFAULT_AGENT_KIND,
  type AgentKind,
  type AgentStartContext,
  type AgentStatus,
} from "../src/domain/agent.ts"
import type { Task } from "../src/domain/task.ts"
import type { TaskImage, TaskImageSource } from "../src/domain/task-image.ts"
import type { TaskImageOperations } from "../src/app/task-image-service.ts"
import type { Project } from "../src/domain/project.ts"
import type { DiffStat } from "../src/domain/diff-stat.ts"
import {
  ACTIVE_EXECUTION_STATUSES,
  type TaskExecution,
} from "../src/domain/execution.ts"
import {
  PERSISTENCE_VERSION,
  type PersistedState,
  type TaskRepository,
} from "../src/infrastructure/persistence/json-task-repository.ts"
import type { AgentAdapter } from "../src/infrastructure/agents/agent-adapter.ts"
import { AgentAdapterRegistry } from "../src/infrastructure/agents/agent-adapter-registry.ts"
import type {
  CreateWorktreeInput,
  GitClient,
  RemoveWorktreeInput,
  WorktreeIdentity,
} from "../src/infrastructure/git/git-client.ts"
import type {
  CreateWorkspaceInput,
  CreateTabInput,
  HerdrTab,
  HerdrClient,
  HerdrWorkspace,
  StartAgentInput,
} from "../src/infrastructure/herdr/herdr-client.ts"

export interface AgentPromptCall {
  agentName: string
  prompt: string
}

export interface BranchExistsCall {
  branch: string
  repository?: string
}

function cloneTask(task: Task): Task {
  return {
    ...task,
    ...(task.images === undefined ? {} : { images: task.images.map((image) => ({ ...image })) }),
  }
}

function cloneExecution(execution: TaskExecution): TaskExecution {
  return { ...execution, agent: { ...execution.agent } }
}

function isActive(execution: TaskExecution): boolean {
  return (ACTIVE_EXECUTION_STATUSES as readonly string[]).includes(execution.status)
}

export class InMemoryTaskRepository implements TaskRepository {
  private projects: Project[] = []
  private tasks: Task[] = []
  private executions: TaskExecution[] = []

  async load(): Promise<void> {
    this.tasks = []
    this.executions = []
    this.projects = []
  }

  snapshot(): PersistedState {
    return {
      version: PERSISTENCE_VERSION,
      projects: this.projects.map((project) => ({ ...project })),
      tasks: this.tasks.map(cloneTask),
      executions: this.executions.map(cloneExecution),
    }
  }

  listProjects(): Project[] {
    return this.projects.map((project) => ({ ...project }))
  }

  getProject(repository: string): Project | undefined {
    const project = this.projects.find((candidate) => candidate.repository === repository)
    return project === undefined ? undefined : { ...project }
  }

  async upsertProject(project: Project): Promise<void> {
    const index = this.projects.findIndex(
      (candidate) => candidate.repository === project.repository,
    )
    if (index === -1) this.projects.push({ ...project })
    else this.projects[index] = { ...project }
  }

  listTasks(): Task[] {
    return this.tasks.map(cloneTask)
  }

  listTasksForRepository(repository: string): Task[] {
    return this.tasks
      .filter((candidate) => candidate.repository === repository)
      .map(cloneTask)
  }

  getTask(repository: string, id: string): Task | undefined {
    const task = this.tasks.find(
      (candidate) => candidate.repository === repository && candidate.id === id,
    )
    return task === undefined ? undefined : cloneTask(task)
  }

  listExecutions(): TaskExecution[] {
    return this.executions.map(cloneExecution)
  }

  getExecution(id: string): TaskExecution | undefined {
    const execution = this.executions.find((candidate) => candidate.id === id)
    return execution === undefined ? undefined : cloneExecution(execution)
  }

  getActiveExecutionForTask(repository: string, taskId: string): TaskExecution | undefined {
    return this.mostRecent(repository, taskId, isActive)
  }

  getLatestExecutionForTask(repository: string, taskId: string): TaskExecution | undefined {
    return this.mostRecent(repository, taskId, () => true)
  }

  async upsertTask(task: Task): Promise<void> {
    const index = this.tasks.findIndex(
      (candidate) => candidate.repository === task.repository && candidate.id === task.id,
    )
    if (index === -1) {
      this.tasks.push(cloneTask(task))
    } else {
      this.tasks[index] = cloneTask(task)
    }
  }

  async upsertExecution(execution: TaskExecution): Promise<void> {
    const index = this.executions.findIndex(
      (candidate) => candidate.id === execution.id,
    )
    if (index === -1) {
      this.executions.push(cloneExecution(execution))
    } else {
      this.executions[index] = cloneExecution(execution)
    }
  }

  async deleteTask(repository: string, id: string): Promise<void> {
    const index = this.tasks.findIndex(
      (candidate) => candidate.repository === repository && candidate.id === id,
    )
    if (index === -1) return
    this.tasks.splice(index, 1)
  }

  private mostRecent(
    repository: string,
    taskId: string,
    predicate: (execution: TaskExecution) => boolean,
  ): TaskExecution | undefined {
    let selected: TaskExecution | undefined
    for (const execution of this.executions) {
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
}

export class FakeGitClient implements GitClient {
  private worktreePaths = new Set<string>()
  validateRepositoryError?: Error
  resolveRepositoryRootError?: Error
  currentBranchError?: Error
  createWorktreeError?: Error
  removeWorktreeError?: Error
  branchExistsError?: Error
  uncommittedChangesError?: Error
  resolveRepositoryRootResult?: string
  currentBranchResult?: string
  branchExistsResult = false
  uncommittedChangesResult = false

  readonly validateRepositoryCalls: string[] = []
  readonly resolveRepositoryRootCalls: string[] = []
  readonly getCurrentBranchCalls: string[] = []
  readonly branchExistsCalls: BranchExistsCall[] = []
  readonly createWorktreeCalls: CreateWorktreeInput[] = []
  readonly removeWorktreeCalls: RemoveWorktreeInput[] = []
  readonly isWorktreeRegisteredCalls: Array<{
    repository: string
    path: string
    expected?: WorktreeIdentity
  }> = []
  readonly hasUncommittedChangesCalls: string[] = []
  readonly diffStats = new Map<string, DiffStat>()
  readonly diffStatErrors = new Map<string, Error>()
  readonly getDiffStatCalls: Array<{ worktree: string; baseBranch: string }> = []

  async validateRepository(path: string): Promise<void> {
    this.validateRepositoryCalls.push(path)
    if (this.validateRepositoryError !== undefined) {
      throw this.validateRepositoryError
    }
  }

  async resolveRepositoryRoot(path: string): Promise<string | undefined> {
    this.resolveRepositoryRootCalls.push(path)
    if (this.resolveRepositoryRootError !== undefined) {
      throw this.resolveRepositoryRootError
    }
    return this.resolveRepositoryRootResult
  }

  async getCurrentBranch(repository: string): Promise<string | undefined> {
    this.getCurrentBranchCalls.push(repository)
    if (this.currentBranchError !== undefined) throw this.currentBranchError
    return this.currentBranchResult
  }

  async branchExists(branch: string, repository?: string): Promise<boolean> {
    this.branchExistsCalls.push(
      repository === undefined ? { branch } : { branch, repository },
    )
    if (this.branchExistsError !== undefined) {
      throw this.branchExistsError
    }
    return this.branchExistsResult
  }

  async createWorktree(input: CreateWorktreeInput): Promise<void> {
    this.createWorktreeCalls.push({ ...input })
    if (this.createWorktreeError !== undefined) {
      throw this.createWorktreeError
    }
    this.worktreePaths.add(input.path)
  }

  async isWorktreeRegistered(
    repository: string,
    path: string,
    expected?: WorktreeIdentity,
  ): Promise<boolean> {
    this.isWorktreeRegisteredCalls.push(
      expected === undefined ? { repository, path } : { repository, path, expected },
    )
    return this.worktreePaths.has(path)
  }

  async removeWorktree(input: RemoveWorktreeInput): Promise<void> {
    this.removeWorktreeCalls.push({ ...input })
    if (this.removeWorktreeError !== undefined) throw this.removeWorktreeError
    this.worktreePaths.delete(input.path)
  }

  async hasUncommittedChanges(worktree: string): Promise<boolean> {
    this.hasUncommittedChangesCalls.push(worktree)
    if (this.uncommittedChangesError !== undefined) {
      throw this.uncommittedChangesError
    }
    return this.uncommittedChangesResult
  }

  async getDiffStat(worktree: string, baseBranch: string): Promise<DiffStat | undefined> {
    this.getDiffStatCalls.push({ worktree, baseBranch })
    const error = this.diffStatErrors.get(worktree)
    if (error !== undefined) throw error
    const stat = this.diffStats.get(worktree)
    return stat === undefined ? undefined : { ...stat }
  }
}

export class FakeHerdrClient implements HerdrClient {
  private readonly workspaces = new Set<string>()
  createWorkspaceResult: HerdrWorkspace = {
    workspaceId: "ws-1",
    tabId: "tab-1",
    rootPaneId: "pane-1",
  }
  createWorkspaceError?: Error
  createTabResult: HerdrTab = { tabId: "tab-term", rootPaneId: "pane-term" }
  createTabError?: Error
  renameTabError?: Error
  closeWorkspaceError?: Error
  interruptAgentError?: Error
  isAgentPresentError?: Error
  agentPresent = true
  interruptAgentStops = true
  focusWorkspaceError?: Error
  startAgentError?: Error
  promptError?: Error
  getAgentStatusError?: Error
  workspaceExistsError?: Error
  agentStatus: AgentStatus = "unknown"
  agentPresenceByTarget?: Set<string>
  agentStatusByTarget?: ReadonlyMap<string, AgentStatus>

  readonly createWorkspaceCalls: CreateWorkspaceInput[] = []
  readonly createTabCalls: CreateTabInput[] = []
  readonly renameTabCalls: Array<{ tabId: string; label: string }> = []
  readonly closeWorkspaceCalls: string[] = []
  readonly workspaceExistsCalls: string[] = []
  readonly interruptAgentCalls: string[] = []
  readonly isAgentPresentCalls: string[] = []
  readonly focusWorkspaceCalls: string[] = []
  readonly startAgentCalls: StartAgentInput[] = []
  readonly promptCalls: AgentPromptCall[] = []
  readonly getAgentStatusCalls: string[] = []

  async createWorkspace(input: CreateWorkspaceInput): Promise<HerdrWorkspace> {
    this.createWorkspaceCalls.push({ ...input })
    if (this.createWorkspaceError !== undefined) {
      throw this.createWorkspaceError
    }
    this.workspaces.add(this.createWorkspaceResult.workspaceId)
    return { ...this.createWorkspaceResult }
  }

  async createTab(input: CreateTabInput): Promise<HerdrTab> {
    this.createTabCalls.push({ ...input })
    if (this.createTabError !== undefined) throw this.createTabError
    return { ...this.createTabResult }
  }

  async renameTab(tabId: string, label: string): Promise<void> {
    this.renameTabCalls.push({ tabId, label })
    if (this.renameTabError !== undefined) throw this.renameTabError
  }

  async closeWorkspace(workspaceId: string): Promise<void> {
    this.closeWorkspaceCalls.push(workspaceId)
    if (this.closeWorkspaceError !== undefined) throw this.closeWorkspaceError
    this.workspaces.delete(workspaceId)
    this.agentPresent = false
  }

  async workspaceExists(workspaceId: string): Promise<boolean> {
    this.workspaceExistsCalls.push(workspaceId)
    if (this.workspaceExistsError !== undefined) throw this.workspaceExistsError
    return this.workspaces.has(workspaceId)
  }

  async focusWorkspace(workspaceId: string): Promise<void> {
    this.focusWorkspaceCalls.push(workspaceId)
    if (this.focusWorkspaceError !== undefined) {
      throw this.focusWorkspaceError
    }
  }

  async startAgent(input: StartAgentInput): Promise<void> {
    this.startAgentCalls.push({ ...input })
    if (this.startAgentError !== undefined) {
      throw this.startAgentError
    }
  }

  async promptAgent(name: string, prompt: string): Promise<void> {
    this.promptCalls.push({ agentName: name, prompt })
    if (this.promptError !== undefined) {
      throw this.promptError
    }
  }

  async interruptAgent(name: string): Promise<void> {
    this.interruptAgentCalls.push(name)
    if (this.interruptAgentError !== undefined) throw this.interruptAgentError
    if (this.interruptAgentStops) {
      this.agentPresent = false
      this.agentPresenceByTarget?.delete(name)
    }
  }

  async isAgentPresent(name: string): Promise<boolean> {
    this.isAgentPresentCalls.push(name)
    if (this.isAgentPresentError !== undefined) throw this.isAgentPresentError
    if (this.agentPresenceByTarget !== undefined) {
      return this.agentPresenceByTarget.has(name)
    }
    return this.agentPresent
  }

  async getAgentStatus(name: string): Promise<AgentStatus> {
    this.getAgentStatusCalls.push(name)
    if (this.getAgentStatusError !== undefined) {
      throw this.getAgentStatusError
    }
    if (this.agentStatusByTarget?.has(name)) {
      return this.agentStatusByTarget.get(name) ?? "unknown"
    }
    return this.agentStatus
  }
}

export class FakeAgentAdapter implements AgentAdapter {
  constructor(readonly kind: AgentKind = DEFAULT_AGENT_KIND) {}
  startError?: Error
  readonly startErrors: Error[] = []
  promptError?: Error

  readonly startCalls: AgentStartContext[] = []
  readonly promptCalls: AgentPromptCall[] = []

  async start(context: AgentStartContext): Promise<void> {
    this.startCalls.push({ ...context })
    const queuedError = this.startErrors.shift()
    if (queuedError !== undefined) {
      throw queuedError
    }
    if (this.startError !== undefined) {
      throw this.startError
    }
  }

  async prompt(agentName: string, prompt: string): Promise<void> {
    this.promptCalls.push({ agentName, prompt })
    if (this.promptError !== undefined) {
      throw this.promptError
    }
  }
}

export interface FakeAgentAdapters {
  registry: AgentAdapterRegistry
  byKind: Record<AgentKind, FakeAgentAdapter>
}

export function createFakeAgentAdapters(): FakeAgentAdapters {
  const byKind: Record<AgentKind, FakeAgentAdapter> = {
    claude: new FakeAgentAdapter("claude"),
    codex: new FakeAgentAdapter("codex"),
    kimi: new FakeAgentAdapter("kimi"),
    opencode: new FakeAgentAdapter("opencode"),
  }
  return { registry: new AgentAdapterRegistry(Object.values(byKind)), byKind }
}

export interface ImageCall {
  repository: string
  taskId: string
  input?: string
  source: TaskImageSource
}

export class FakeTaskImageService implements TaskImageOperations {
  readonly added: ImageCall[] = []
  readonly pruned: Array<{ repository: string; taskId: string; keep: readonly TaskImage[] }> = []
  readonly removed: Array<{ repository: string; taskId: string }> = []
  pickedPath: string | undefined

  async addFromPath(
    repository: string,
    taskId: string,
    input: string,
    _existingCount = 0,
    source: "path" | "picker" = "path",
  ): Promise<TaskImage> {
    this.added.push({ repository, taskId, input, source })
    return makeImage(taskId, input.split("/").at(-1) ?? "image.png", source, input)
  }

  async addFromUrl(
    repository: string,
    taskId: string,
    input: string,
    _existingCount = 0,
  ): Promise<TaskImage> {
    this.added.push({ repository, taskId, input, source: "url" })
    return makeImage(taskId, input.split("/").at(-1) ?? "image.png", "url", input)
  }

  async addFromClipboard(
    repository: string,
    taskId: string,
    _existingCount = 0,
  ): Promise<TaskImage> {
    this.added.push({ repository, taskId, source: "clipboard" })
    return makeImage(taskId, "clipboard.png", "clipboard")
  }

  async pickImageFile(): Promise<string | undefined> {
    return this.pickedPath
  }

  async pruneTaskDir(
    repository: string,
    taskId: string,
    keep: readonly TaskImage[],
  ): Promise<void> {
    this.pruned.push({ repository, taskId, keep })
  }

  async deleteTaskDir(repository: string, taskId: string): Promise<void> {
    this.removed.push({ repository, taskId })
  }
}

function makeImage(
  taskId: string,
  fileName: string,
  source: TaskImageSource,
  sourceRef?: string,
): TaskImage {
  return {
    id: `image-${taskId}-${fileName}`,
    fileName,
    mimeType: "image/png",
    sizeBytes: 1024,
    path: `/state/attachments/${taskId}/${fileName}`,
    source,
    ...(sourceRef === undefined ? {} : { sourceRef }),
    addedAt: "2024-01-01T00:00:00.000Z",
  }
}
