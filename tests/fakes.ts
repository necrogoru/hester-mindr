import type { AgentKind, AgentStartContext, AgentStatus } from "../src/domain/agent.ts"
import type { Task } from "../src/domain/task.ts"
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
import type {
  CreateWorktreeInput,
  GitClient,
} from "../src/infrastructure/git/git-client.ts"
import type {
  CreateWorkspaceInput,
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
  return { ...task }
}

function cloneExecution(execution: TaskExecution): TaskExecution {
  return { ...execution, agent: { ...execution.agent } }
}

function isActive(execution: TaskExecution): boolean {
  return (ACTIVE_EXECUTION_STATUSES as readonly string[]).includes(execution.status)
}

export class InMemoryTaskRepository implements TaskRepository {
  private tasks: Task[] = []
  private executions: TaskExecution[] = []

  async load(): Promise<void> {
    this.tasks = []
    this.executions = []
  }

  snapshot(): PersistedState {
    return {
      version: PERSISTENCE_VERSION,
      tasks: this.tasks.map(cloneTask),
      executions: this.executions.map(cloneExecution),
    }
  }

  listTasks(): Task[] {
    return this.tasks.map(cloneTask)
  }

  getTask(id: string): Task | undefined {
    const task = this.tasks.find((candidate) => candidate.id === id)
    return task === undefined ? undefined : cloneTask(task)
  }

  listExecutions(): TaskExecution[] {
    return this.executions.map(cloneExecution)
  }

  getExecution(id: string): TaskExecution | undefined {
    const execution = this.executions.find((candidate) => candidate.id === id)
    return execution === undefined ? undefined : cloneExecution(execution)
  }

  getActiveExecutionForTask(taskId: string): TaskExecution | undefined {
    return this.mostRecent(taskId, isActive)
  }

  getLatestExecutionForTask(taskId: string): TaskExecution | undefined {
    return this.mostRecent(taskId, () => true)
  }

  async upsertTask(task: Task): Promise<void> {
    const index = this.tasks.findIndex((candidate) => candidate.id === task.id)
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

  async deleteTask(id: string): Promise<void> {
    const index = this.tasks.findIndex((candidate) => candidate.id === id)
    if (index === -1) return
    this.tasks.splice(index, 1)
  }

  private mostRecent(
    taskId: string,
    predicate: (execution: TaskExecution) => boolean,
  ): TaskExecution | undefined {
    let selected: TaskExecution | undefined
    for (const execution of this.executions) {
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
}

export class FakeGitClient implements GitClient {
  validateRepositoryError?: Error
  createWorktreeError?: Error
  branchExistsError?: Error
  uncommittedChangesError?: Error
  branchExistsResult = false
  uncommittedChangesResult = false

  readonly validateRepositoryCalls: string[] = []
  readonly branchExistsCalls: BranchExistsCall[] = []
  readonly createWorktreeCalls: CreateWorktreeInput[] = []
  readonly hasUncommittedChangesCalls: string[] = []

  async validateRepository(path: string): Promise<void> {
    this.validateRepositoryCalls.push(path)
    if (this.validateRepositoryError !== undefined) {
      throw this.validateRepositoryError
    }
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
  }

  async hasUncommittedChanges(worktree: string): Promise<boolean> {
    this.hasUncommittedChangesCalls.push(worktree)
    if (this.uncommittedChangesError !== undefined) {
      throw this.uncommittedChangesError
    }
    return this.uncommittedChangesResult
  }
}

export class FakeHerdrClient implements HerdrClient {
  createWorkspaceResult: HerdrWorkspace = {
    workspaceId: "ws-1",
    tabId: "tab-1",
    rootPaneId: "pane-1",
  }
  createWorkspaceError?: Error
  focusWorkspaceError?: Error
  startAgentError?: Error
  promptError?: Error
  getAgentStatusError?: Error
  agentStatus: AgentStatus = "unknown"

  readonly createWorkspaceCalls: CreateWorkspaceInput[] = []
  readonly focusWorkspaceCalls: string[] = []
  readonly startAgentCalls: StartAgentInput[] = []
  readonly promptCalls: AgentPromptCall[] = []
  readonly getAgentStatusCalls: string[] = []

  async createWorkspace(input: CreateWorkspaceInput): Promise<HerdrWorkspace> {
    this.createWorkspaceCalls.push({ ...input })
    if (this.createWorkspaceError !== undefined) {
      throw this.createWorkspaceError
    }
    return { ...this.createWorkspaceResult }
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

  async getAgentStatus(name: string): Promise<AgentStatus> {
    this.getAgentStatusCalls.push(name)
    if (this.getAgentStatusError !== undefined) {
      throw this.getAgentStatusError
    }
    return this.agentStatus
  }
}

export class FakeAgentAdapter implements AgentAdapter {
  readonly kind: AgentKind = "opencode"
  startError?: Error
  promptError?: Error

  readonly startCalls: AgentStartContext[] = []
  readonly promptCalls: AgentPromptCall[] = []

  async start(context: AgentStartContext): Promise<void> {
    this.startCalls.push({ ...context })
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
