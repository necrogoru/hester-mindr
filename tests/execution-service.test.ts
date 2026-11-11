import { describe, expect, test } from "bun:test"
import {
  ActiveExecutionError,
  CancelledTaskError,
  ExecutionError,
  ExecutionService,
  TaskNotFoundError,
  mapAgentStatus,
  taskStatusFromExecution,
} from "../src/app/execution-service.ts"
import { TaskService } from "../src/app/task-service.ts"
import type { AgentStatus } from "../src/domain/agent.ts"
import type { ExecutionStatus, TaskExecution } from "../src/domain/execution.ts"
import type { TaskStatus } from "../src/domain/task.ts"
import type { TaskImage } from "../src/domain/task-image.ts"
import type { AppConfig } from "../src/config/config.ts"
import { NullLogger } from "../src/infrastructure/logging/logger.ts"
import {
  createFakeAgentAdapters,
  type FakeAgentAdapter,
  FakeGitClient,
  FakeHerdrClient,
  InMemoryTaskRepository,
} from "./fakes.ts"

const FIXED_ISO = "2024-01-01T00:00:00.000Z"
const fixedNow = (): Date => new Date(FIXED_ISO)

const BASE_CONFIG: AppConfig = {
  repository: "/repo",
  baseBranch: "main",
}

interface Harness {
  repository: InMemoryTaskRepository
  git: FakeGitClient
  herdr: FakeHerdrClient
  agents: FakeAgentAdapter
  config: AppConfig
  service: ExecutionService
  taskService: TaskService
}

function createHarness(now: () => Date = fixedNow): Harness {
  const repository = new InMemoryTaskRepository()
  const git = new FakeGitClient()
  const herdr = new FakeHerdrClient()
  const agents = createFakeAgentAdapters()
  const config: AppConfig = { ...BASE_CONFIG }

  let counter = 0
  const service = new ExecutionService({
    repository,
    git,
    herdr,
    agents: agents.registry,
    config,
    logger: new NullLogger(),
    now,
    createExecutionId: () => {
      counter += 1
      return `exec-${String(counter).padStart(6, "0")}`
    },
  })
  const taskService = new TaskService(repository, fixedNow)

  return {
    repository,
    git,
    herdr,
    agents: agents.byKind.claude,
    config,
    service,
    taskService,
  }
}

function makeExecution(overrides: Partial<TaskExecution> = {}): TaskExecution {
  return {
    id: "exec-manual",
    repository: "/repo",
    taskId: "TASK-999",
    status: "running",
    branch: "agent/task-999-manual",
    worktreePath: "/worktrees/task-999-manual",
    workspaceId: "ws-manual",
    paneId: "pane-manual",
    agent: { kind: "opencode", name: "agent-task-999-manual" },
    createdAt: FIXED_ISO,
    ...overrides,
  }
}

async function captureError(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (error) {
    return error
  }
  throw new Error("Expected the promise to reject.")
}

describe("ExecutionService.start", () => {
  test("happy path creates worktree, workspace, agent, prompt and marks running", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask("/repo", {
      title: "Fix vehicle timezone",
      description: "Use the vehicle timezone.",
    })

    const execution = await h.service.start(task.id)

    const slug = "fix-vehicle-timezone"
    expect(execution.id).toBe("exec-000001")
    expect(execution.status).toBe("running")
    expect(execution.branch).toBe(`agent/task-001-${slug}-000001`)
    expect(execution.worktreePath).toBe(`/repo/.herdr/worktrees/task-001-${slug}-000001`)
    expect(execution.workspaceId).toBe("ws-1")
    expect(execution.paneId).toBe("pane-1")
    expect(execution.harnessTabId).toBe("tab-1")
    expect(execution.terminalTabId).toBe("tab-term")
    expect(execution.terminalPaneId).toBe("pane-term")
    expect(execution.harnessTabId).toBe("tab-1")
    expect(execution.terminalTabId).toBe("tab-term")
    expect(execution.terminalPaneId).toBe("pane-term")
    expect(execution.createdAt).toBe(FIXED_ISO)
    expect(execution.startedAt).toBe(FIXED_ISO)
    expect(execution.agent).toEqual({
      kind: "claude",
      name: "claude-repo-task-001-fix-000001",
    })

    expect(h.git.validateRepositoryCalls).toEqual(["/repo"])
    expect(h.git.createWorktreeCalls).toEqual([
      {
        repository: "/repo",
        path: `/repo/.herdr/worktrees/task-001-${slug}-000001`,
        branch: `agent/task-001-${slug}-000001`,
        baseBranch: "main",
      },
    ])
    expect(h.herdr.createWorkspaceCalls).toEqual([
      {
        cwd: `/repo/.herdr/worktrees/task-001-${slug}-000001`,
        label: "repo TASK-001 Fix vehicle timezone",
      },
    ])
    expect(h.herdr.renameTabCalls).toEqual([{ tabId: "tab-1", label: "harness" }])
    expect(h.herdr.createTabCalls).toEqual([
      {
        workspaceId: "ws-1",
        cwd: `/repo/.herdr/worktrees/task-001-${slug}-000001`,
        label: "term",
      },
    ])
    expect(h.herdr.renameTabCalls).toEqual([{ tabId: "tab-1", label: "harness" }])
    expect(h.herdr.createTabCalls).toEqual([
      {
        workspaceId: "ws-1",
        cwd: `/repo/.herdr/worktrees/task-001-${slug}-000001`,
        label: "term",
      },
    ])
    expect(h.agents.startCalls).toEqual([
      {
        name: "claude-repo-task-001-fix-000001",
        kind: "claude",
        paneId: "pane-1",
        cwd: `/repo/.herdr/worktrees/task-001-${slug}-000001`,
      },
    ])
    expect(h.agents.promptCalls).toHaveLength(1)
    const promptCall = h.agents.promptCalls[0]
    expect(promptCall?.agentName).toBe("claude-repo-task-001-fix-000001")
    expect(promptCall?.prompt).toContain("TASK-001")
    expect(promptCall?.prompt).toContain("Fix vehicle timezone")
    expect(promptCall?.prompt).toContain("Use the vehicle timezone.")
    expect(h.herdr.focusWorkspaceCalls).toEqual(["ws-1"])

    const stored = h.repository.getActiveExecutionForTask("/repo", task.id)
    expect(stored?.status).toBe("running")
    const storedTask = h.repository.getTask("/repo", task.id)
    expect(storedTask?.status).toBe("in_progress")
    expect(storedTask?.activeExecutionId).toBe("exec-000001")
  })

  test("includes attached image paths in the agent prompt", async () => {
    const h = createHarness()
    const image: TaskImage = {
      id: "image-1",
      fileName: "shot.png",
      mimeType: "image/png",
      sizeBytes: 1024,
      path: "/state/attachments/repo/TASK-001/shot.png",
      source: "clipboard",
      addedAt: FIXED_ISO,
    }
    const task = await h.taskService.createTask(
      "/repo",
      { title: "With image", description: "See the screenshot." },
      { images: [image] },
    )

    await h.service.start(task.id)

    const prompt = h.agents.promptCalls[0]?.prompt
    expect(prompt).toContain("Attached images:")
    expect(prompt).toContain(image.path)
    expect(prompt).toContain("image/png, 1024 bytes")
  })

  test("retries agent start once after Herdr confirms no agent was launched", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask("/repo", { title: "Shell startup race", description: "" })
    h.agents.startErrors.push(new Error("pane shell is not ready"))
    h.herdr.agentPresent = false

    const execution = await h.service.start(task.id)

    expect(execution.status).toBe("running")
    expect(h.agents.startCalls).toHaveLength(2)
    expect(h.agents.promptCalls).toHaveLength(1)
    expect(h.herdr.isAgentPresentCalls).toEqual([execution.agent.name, execution.paneId])
  })

  test("uses a present ready agent after a non-zero start result and prompts it once", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask("/repo", { title: "Ready after error", description: "" })
    h.agents.startErrors.push(new Error("Herdr reported a startup error"))
    h.herdr.agentPresent = true
    h.herdr.agentStatus = "idle"

    const execution = await h.service.start(task.id)

    expect(execution.status).toBe("running")
    expect(h.agents.startCalls).toHaveLength(1)
    expect(h.agents.promptCalls).toHaveLength(1)
  })

  test("duplicate start for an active task is rejected", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask("/repo", { title: "Dup", description: "" })
    await h.service.start(task.id)

    await expect(h.service.start(task.id)).rejects.toBeInstanceOf(ActiveExecutionError)
  })

  test("a concurrent start while an execution is starting is rejected", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask("/repo", {
      title: "Concurrent",
      description: "",
    })

    const first = h.service.start(task.id)
    await expect(h.service.start(task.id)).rejects.toBeInstanceOf(ActiveExecutionError)

    const execution = await first
    expect(execution.status).toBe("running")
  })

  test("start rejects for an unknown task", async () => {
    const h = createHarness()
    await expect(h.service.start("TASK-404")).rejects.toBeInstanceOf(TaskNotFoundError)
  })

  test("start rejects a Cancelled task before creating an execution", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask("/repo", { title: "Cancelled", description: "" })
    await h.taskService.markCancelled("/repo", task.id)

    await expect(h.service.start(task.id)).rejects.toBeInstanceOf(CancelledTaskError)
    expect(h.git.createWorktreeCalls).toHaveLength(0)
    expect(h.repository.listExecutions()).toHaveLength(0)
  })

  test("starts from the base branch recorded for the task's project", async () => {
    const h = createHarness()
    await h.repository.upsertProject({
      repository: "/repo",
      name: "repo",
      baseBranch: "release/next",
      createdAt: FIXED_ISO,
    })
    const task = await h.taskService.createTask("/repo", { title: "Project branch", description: "" })

    await h.service.start(task.id, task.repository)

    expect(h.git.createWorktreeCalls[0]?.baseBranch).toBe("release/next")
  })

  test("workspace creation failure fails execution and preserves worktree metadata", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask("/repo", {
      title: "Workspace fails",
      description: "",
    })
    h.herdr.createWorkspaceError = new Error("workspace boom")

    const error = await captureError(h.service.start(task.id))
    expect(error).toBeInstanceOf(ExecutionError)
    const execution = (error as ExecutionError).execution
    expect(execution?.status).toBe("failed")
    expect(execution?.error).toContain("workspace boom")
    expect(execution?.branch).toBe("agent/task-001-workspace-fails-000001")
    expect(execution?.worktreePath).toBe("/repo/.herdr/worktrees/task-001-workspace-fails-000001")
    expect(execution?.workspaceId).toBe("")

    expect(h.git.createWorktreeCalls).toHaveLength(1)
    const stored = h.repository.getLatestExecutionForTask("/repo", task.id)
    expect(stored?.status).toBe("failed")
    expect(stored?.error).toContain("workspace boom")
    expect(stored?.branch).toBe(execution?.branch)
    expect(stored?.worktreePath).toBe(execution?.worktreePath)
    expect(h.service.getActiveExecution(task.id)).toBeUndefined()
    expect(h.service.getExecutionForTask(task.id)?.status).toBe("failed")
    expect(h.repository.getTask("/repo", task.id)?.status).toBe("pending")
    expect(h.repository.getTask("/repo", task.id)?.activeExecutionId).toBeUndefined()
  })

  test("terminal tab creation failure preserves the harness and worktree metadata", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask("/repo", { title: "Term tab fails", description: "" })
    h.herdr.createTabError = new Error("term tab unavailable")

    const error = await captureError(h.service.start(task.id))
    expect(error).toBeInstanceOf(ExecutionError)
    const execution = (error as ExecutionError).execution
    expect(execution?.status).toBe("failed")
    expect(execution?.workspaceId).toBe("ws-1")
    expect(execution?.harnessTabId).toBe("tab-1")
    expect(execution?.worktreePath).toContain(".herdr/worktrees/")
    expect(execution?.error).toContain("term tab unavailable")
    expect(h.agents.startCalls).toHaveLength(0)
    expect(h.repository.getTask("/repo", task.id)?.status).toBe("pending")
  })

  test("tab setup failure preserves the workspace metadata and returns the task to Pending", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask("/repo", { title: "Tab fails", description: "" })
    h.herdr.createTabError = new Error("terminal tab boom")

    const error = await captureError(h.service.start(task.id))
    expect(error).toBeInstanceOf(ExecutionError)
    const execution = (error as ExecutionError).execution
    expect(execution?.status).toBe("failed")
    expect(execution?.error).toContain("terminal tab boom")
    expect(execution?.workspaceId).toBe("ws-1")
    expect(execution?.harnessTabId).toBe("tab-1")
    expect(execution?.terminalTabId).toBeUndefined()
    expect(h.agents.startCalls).toHaveLength(0)
    expect(h.repository.getTask("/repo", task.id)?.status).toBe("pending")
  })

  test("workspace focus failure does not turn a started execution into a failure", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask("/repo", { title: "Focus fails", description: "" })
    h.herdr.focusWorkspaceError = new Error("focus boom")

    const execution = await h.service.start(task.id)

    expect(execution.status).toBe("running")
    expect(h.repository.getTask("/repo", task.id)?.status).toBe("in_progress")
  })

  test("agent start failure marks execution failed and preserves workspace", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask("/repo", {
      title: "Agent fails",
      description: "",
    })
    h.agents.startError = new Error("agent boom")
    h.herdr.agentPresent = false

    const error = await captureError(h.service.start(task.id))
    expect(error).toBeInstanceOf(ExecutionError)

    const stored = h.repository.getLatestExecutionForTask("/repo", task.id)
    expect(stored?.status).toBe("failed")
    expect(stored?.error).toContain("agent boom")
    expect(stored?.workspaceId).toBe("ws-1")
    expect(stored?.paneId).toBe("pane-1")
    expect(stored?.worktreePath).toBe("/repo/.herdr/worktrees/task-001-agent-fails-000001")
    expect(h.repository.getTask("/repo", task.id)?.status).toBe("pending")
    expect(h.agents.startCalls).toHaveLength(2)
    expect(h.agents.promptCalls).toHaveLength(0)
  })

  test("does not retry or prompt an agent Herdr reports as blocked during startup", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask("/repo", { title: "Blocked startup", description: "" })
    h.agents.startError = new Error("agent_not_ready")
    h.herdr.agentPresent = true
    h.herdr.agentStatus = "blocked"

    await captureError(h.service.start(task.id))

    expect(h.agents.startCalls).toHaveLength(1)
    expect(h.agents.promptCalls).toHaveLength(0)
    await h.service.refreshAll()
    expect(h.repository.getLatestExecutionForTask("/repo", task.id)?.status).toBe("blocked")
    expect(h.repository.getActiveExecutionForTask("/repo", task.id)?.id).toBe("exec-000001")
  })

  test("prompt failure fails the execution after the agent started", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask("/repo", {
      title: "Prompt fails",
      description: "",
    })
    h.agents.promptError = new Error("prompt boom")

    const error = await captureError(h.service.start(task.id))
    expect(error).toBeInstanceOf(ExecutionError)

    expect(h.agents.startCalls).toHaveLength(1)
    const stored = h.repository.getLatestExecutionForTask("/repo", task.id)
    expect(stored?.status).toBe("failed")
    expect(stored?.error).toContain("prompt boom")
    expect(stored?.workspaceId).toBe("ws-1")
    expect(stored?.startedAt).toBe(FIXED_ISO)
    expect(h.repository.getTask("/repo", task.id)?.status).toBe("pending")
  })

  test("retry starts a new execution after a failure", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask("/repo", { title: "Retry", description: "" })
    h.herdr.createWorkspaceError = new Error("workspace boom")
    await captureError(h.service.start(task.id))

    h.herdr.createWorkspaceError = undefined
    const execution = await h.service.retry(task.id)
    expect(execution.status).toBe("running")
    expect(execution.id).toBe("exec-000002")
    expect(execution.branch).toBe("agent/task-001-retry-000002")
    expect(execution.worktreePath).toBe("/repo/.herdr/worktrees/task-001-retry-000002")
    expect(h.repository.listExecutions()[0]?.worktreePath).toBe(
      "/repo/.herdr/worktrees/task-001-retry-000001",
    )
    expect(h.repository.getTask("/repo", task.id)?.status).toBe("in_progress")
    expect(h.repository.getTask("/repo", task.id)?.activeExecutionId).toBe("exec-000002")
  })

  test("does not retry when the failed execution's agent was started manually", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask("/repo", { title: "Manual start", description: "" })
    const failed = makeExecution({
      id: "exec-failed-manual-start",
      repository: "/repo",
      taskId: task.id,
      status: "failed",
      agent: { kind: "claude", name: "claude-manual-start" },
    })
    await h.repository.upsertExecution(failed)
    h.herdr.agentPresent = true
    h.herdr.agentStatus = "blocked"

    await expect(h.service.start(task.id)).rejects.toBeInstanceOf(ActiveExecutionError)

    expect(h.repository.getLatestExecutionForTask("/repo", task.id)).toMatchObject({
      id: failed.id,
      status: "blocked",
    })
    expect(h.repository.getTask("/repo", task.id)).toMatchObject({
      status: "in_progress",
      activeExecutionId: failed.id,
    })
    expect(h.git.createWorktreeCalls).toHaveLength(0)
  })

  test("refuses to retry when the previous agent's presence cannot be verified", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask("/repo", { title: "Unknown harness", description: "" })
    const failed = makeExecution({
      id: "exec-unverified-agent",
      repository: "/repo",
      taskId: task.id,
      status: "failed",
      agent: { kind: "claude", name: "claude-unverified-agent" },
    })
    await h.repository.upsertExecution(failed)
    h.herdr.isAgentPresentError = new Error("Herdr is unavailable")

    const error = await captureError(h.service.start(task.id))

    expect(error).toBeInstanceOf(ExecutionError)
    expect((error as Error).message).toContain("refusing to start a duplicate")
    expect(h.repository.getLatestExecutionForTask("/repo", task.id)?.id).toBe(failed.id)
    expect(h.git.createWorktreeCalls).toHaveLength(0)
  })
})

describe("status mapping", () => {
  test("mapAgentStatus translates Herdr statuses", () => {
    const cases: Array<[AgentStatus, ExecutionStatus]> = [
      ["working", "running"],
      ["blocked", "blocked"],
      ["idle", "idle"],
      ["done", "done"],
      ["unknown", "unknown"],
    ]
    for (const [agentStatus, executionStatus] of cases) {
      expect(mapAgentStatus(agentStatus)).toBe(executionStatus)
    }
  })

  test("taskStatusFromExecution translates execution statuses", () => {
    const cases: Array<[ExecutionStatus, TaskStatus]> = [
      ["stopped", "pending"],
      ["starting", "in_progress"],
      ["running", "in_progress"],
      ["idle", "in_progress"],
      ["unknown", "in_progress"],
      ["blocked", "in_progress"],
      ["done", "in_progress"],
      ["failed", "pending"],
    ]
    for (const [executionStatus, taskStatus] of cases) {
      expect(taskStatusFromExecution(executionStatus)).toBe(taskStatus)
    }
  })
})

describe("ExecutionService.refresh", () => {
  test("reconciles a failed latest execution when Herdr still has its agent", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask("/repo", { title: "Surviving agent", description: "" })
    const execution = makeExecution({
      id: "exec-surviving",
      repository: "/repo",
      taskId: task.id,
      status: "failed",
      agent: { kind: "claude", name: "claude-surviving" },
      completedAt: FIXED_ISO,
    })
    await h.repository.upsertExecution(execution)
    h.herdr.agentPresent = true
    h.herdr.agentStatus = "working"

    await h.service.refreshAll()

    expect(h.repository.getLatestExecutionForTask("/repo", task.id)?.status).toBe("running")
    expect(h.repository.getLatestExecutionForTask("/repo", task.id)?.completedAt).toBeUndefined()
    expect(h.repository.getTask("/repo", task.id)).toMatchObject({
      status: "in_progress",
      activeExecutionId: execution.id,
    })
    expect(h.agents.promptCalls).toHaveLength(0)
  })

  test("reconciles a failed execution by pane ID when Herdr has no matching agent name", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask("/repo", { title: "Unlabelled agent", description: "" })
    const execution = makeExecution({
      id: "exec-unlabelled",
      repository: "/repo",
      taskId: task.id,
      status: "failed",
      paneId: "w3M:p1",
      agent: { kind: "claude", name: "claude-generated-name" },
    })
    await h.repository.upsertExecution(execution)
    h.herdr.agentPresenceByTarget = new Set([execution.paneId])
    h.herdr.agentStatusByTarget = new Map([[execution.paneId, "done"]])

    await h.service.refreshAll()

    expect(h.repository.getLatestExecutionForTask("/repo", task.id)?.status).toBe("done")
    expect(h.repository.getTask("/repo", task.id)).toMatchObject({
      status: "in_progress",
      activeExecutionId: undefined,
    })
    expect(h.herdr.isAgentPresentCalls).toEqual([execution.agent.name, execution.paneId])
    expect(h.herdr.getAgentStatusCalls).toEqual([execution.paneId])
  })

  test("keeps a failed execution when Herdr confirms its agent is absent", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask("/repo", { title: "Failed run", description: "" })
    const execution = makeExecution({
      id: "exec-absent",
      repository: "/repo",
      taskId: task.id,
      status: "failed",
      agent: { kind: "claude", name: "claude-absent" },
    })
    await h.repository.upsertExecution(execution)
    h.herdr.agentPresent = false

    await h.service.refreshAll()
    await h.service.refreshAll()

    expect(h.repository.getLatestExecutionForTask("/repo", task.id)?.status).toBe("failed")
    expect(h.repository.getTask("/repo", task.id)?.status).toBe("pending")
    expect(h.herdr.isAgentPresentCalls).toEqual([execution.agent.name, execution.paneId])
    expect(h.herdr.getAgentStatusCalls).toHaveLength(0)
  })

  test("rechecks an absent failed execution later to discover a manually started agent", async () => {
    let currentTime = new Date(FIXED_ISO)
    const h = createHarness(() => currentTime)
    const task = await h.taskService.createTask("/repo", { title: "Manual harness", description: "" })
    const execution = makeExecution({
      id: "exec-manual-harness",
      repository: "/repo",
      taskId: task.id,
      status: "failed",
      paneId: "w3M:p1",
      agent: { kind: "claude", name: "claude-manual-harness" },
    })
    await h.repository.upsertExecution(execution)
    h.herdr.agentPresent = false

    await h.service.refreshAll()
    expect(h.repository.getLatestExecutionForTask("/repo", task.id)?.status).toBe("failed")

    h.herdr.agentPresenceByTarget = new Set([execution.paneId])
    h.herdr.agentStatusByTarget = new Map([[execution.paneId, "working"]])
    currentTime = new Date(currentTime.getTime() + 30_001)

    await h.service.refreshAll()

    expect(h.repository.getLatestExecutionForTask("/repo", task.id)?.status).toBe("running")
    expect(h.repository.getTask("/repo", task.id)).toMatchObject({
      status: "in_progress",
      activeExecutionId: execution.id,
    })
  })

  test("does not reconcile an older failed execution while a newer execution is active", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask("/repo", { title: "Retried task", description: "" })
    const active = await h.service.start(task.id)
    const failed = makeExecution({
      id: "exec-older-failed",
      repository: "/repo",
      taskId: task.id,
      status: "failed",
      createdAt: "2023-12-31T00:00:00.000Z",
      agent: { kind: "claude", name: "claude-older" },
    })
    await h.repository.upsertExecution(failed)
    h.herdr.agentStatus = "working"

    await h.service.refreshAll()

    expect(h.repository.getLatestExecutionForTask("/repo", task.id)?.id).toBe(active.id)
    expect(h.repository.getActiveExecutionForTask("/repo", task.id)?.id).toBe(active.id)
    expect(h.herdr.getAgentStatusCalls).toEqual([active.agent.name])
  })

  test("marks an unknown execution stopped when Herdr confirms its agent is absent", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask("/repo", { title: "Orphaned run", description: "" })
    const execution = makeExecution({
      id: "exec-orphaned",
      repository: "/repo",
      taskId: task.id,
      status: "unknown",
    })
    await h.repository.upsertTask({
      ...task,
      status: "in_progress",
      activeExecutionId: execution.id,
    })
    await h.repository.upsertExecution(execution)
    h.herdr.agentStatus = "unknown"
    h.herdr.agentPresent = false

    const refreshed = await h.service.refresh(task.id, "/repo")

    expect(refreshed?.status).toBe("stopped")
    expect(h.repository.getActiveExecutionForTask("/repo", task.id)).toBeUndefined()
    expect(h.repository.getTask("/repo", task.id)).toMatchObject({
      status: "pending",
      activeExecutionId: undefined,
    })
    await h.taskService.deleteTask("/repo", task.id)
    expect(h.repository.getTask("/repo", task.id)).toBeUndefined()
  })

  test("keeps an unknown execution active when Herdr cannot verify agent presence", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask("/repo", { title: "Unverified run", description: "" })
    const execution = makeExecution({
      id: "exec-unverified",
      repository: "/repo",
      taskId: task.id,
      status: "unknown",
    })
    await h.repository.upsertTask({
      ...task,
      status: "in_progress",
      activeExecutionId: execution.id,
    })
    await h.repository.upsertExecution(execution)
    h.herdr.agentStatus = "unknown"
    h.herdr.isAgentPresentError = new Error("Herdr unavailable")

    const refreshed = await h.service.refresh(task.id, "/repo")

    expect(refreshed?.status).toBe("unknown")
    expect(h.repository.getActiveExecutionForTask("/repo", task.id)?.id).toBe(execution.id)
    expect(h.repository.getTask("/repo", task.id)?.activeExecutionId).toBe(execution.id)
  })

  test("agent refresh does not release an On Hold task", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask("/repo", { title: "Hold refresh", description: "" })
    const started = await h.service.start(task.id)
    await h.taskService.markOnHold("/repo", task.id)

    h.herdr.agentStatus = "working"
    await h.service.refresh(task.id)

    expect(h.repository.getTask("/repo", task.id)?.status).toBe("on_hold")
    expect(h.repository.getActiveExecutionForTask("/repo", task.id)?.id).toBe(started.id)
  })

  test("syncs execution and task status from Herdr", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask("/repo", { title: "Refresh", description: "" })
    const started = await h.service.start(task.id)

    h.herdr.agentStatus = "idle"
    const idle = await h.service.refresh(task.id)
    expect(idle?.status).toBe("idle")
    expect(h.repository.getTask("/repo", task.id)?.status).toBe("in_progress")
    expect(h.repository.getTask("/repo", task.id)?.activeExecutionId).toBe(started.id)

    h.herdr.agentStatus = "unknown"
    expect((await h.service.refresh(task.id))?.status).toBe("unknown")
    expect(h.repository.getTask("/repo", task.id)?.status).toBe("in_progress")

    h.herdr.agentStatus = "working"
    expect((await h.service.refresh(task.id))?.status).toBe("running")

    h.herdr.agentStatus = "blocked"
    expect((await h.service.refresh(task.id))?.status).toBe("blocked")
    expect(h.repository.getTask("/repo", task.id)?.status).toBe("in_progress")
    expect(h.repository.getTask("/repo", task.id)?.activeExecutionId).toBe(started.id)

    h.herdr.agentStatus = "done"
    const done = await h.service.refresh(task.id)
    expect(done?.status).toBe("done")
    expect(done?.completedAt).toBe(FIXED_ISO)
    expect(h.repository.getTask("/repo", task.id)?.status).toBe("in_progress")
    expect(h.repository.getTask("/repo", task.id)?.completedAt).toBeUndefined()
    expect(h.repository.getTask("/repo", task.id)?.activeExecutionId).toBeUndefined()
    expect(h.herdr.getAgentStatusCalls).toEqual([
      started.agent.name,
      started.agent.name,
      started.paneId,
      started.agent.name,
      started.agent.name,
      started.agent.name,
    ])
  })

  test("returns undefined without an active execution", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask("/repo", { title: "No exec", description: "" })
    expect(await h.service.refresh(task.id)).toBeUndefined()
    expect(h.herdr.getAgentStatusCalls).toHaveLength(0)
  })

  test("keeps the execution when the mapped status is unchanged", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask("/repo", { title: "Same", description: "" })
    const started = await h.service.start(task.id)

    h.herdr.agentStatus = "working"
    const refreshed = await h.service.refresh(task.id)
    expect(refreshed?.status).toBe("running")
    expect(refreshed?.completedAt).toBeUndefined()
    expect(h.repository.getLatestExecutionForTask("/repo", task.id)?.id).toBe(started.id)
  })
})

describe("ExecutionService.open", () => {
  test("focuses the latest execution workspace", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask("/repo", { title: "Open", description: "" })
    await h.service.start(task.id)

    await h.service.open(task.id)
    expect(h.herdr.focusWorkspaceCalls).toEqual(["ws-1", "ws-1"])
    expect(h.herdr.workspaceExistsCalls).toEqual(["ws-1"])
  })

  test("recreates a closed In Progress workspace and resumes Claude in its harness tab", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask("/repo", { title: "Resume work", description: "Keep going." })
    const started = await h.service.start(task.id)
    await h.herdr.closeWorkspace(started.workspaceId)
    h.herdr.createWorkspaceResult = {
      workspaceId: "ws-reopened",
      tabId: "tab-harness-reopened",
      rootPaneId: "pane-harness-reopened",
    }
    h.herdr.createTabResult = {
      tabId: "tab-term-reopened",
      rootPaneId: "pane-term-reopened",
    }

    await h.service.open(task.id, "/repo")

    const reopened = h.service.getExecutionForTask(task.id, "/repo")
    expect(reopened?.workspaceId).toBe("ws-reopened")
    expect(reopened?.harnessTabId).toBe("tab-harness-reopened")
    expect(reopened?.terminalTabId).toBe("tab-term-reopened")
    expect(reopened?.terminalPaneId).toBe("pane-term-reopened")
    expect(reopened?.workspaceClosed).toBe(false)
    expect(reopened?.status).toBe("running")
    expect(h.herdr.renameTabCalls.at(-1)).toEqual({ tabId: "tab-harness-reopened", label: "harness" })
    expect(h.herdr.createTabCalls.at(-1)).toEqual({
      workspaceId: "ws-reopened",
      cwd: started.worktreePath,
      label: "term",
    })
    expect(h.repository.getTask("/repo", task.id)?.activeExecutionId).toBe(started.id)
    expect(h.agents.startCalls).toHaveLength(2)
    expect(h.agents.promptCalls.at(-1)?.prompt).toContain("Continue the existing task execution")
    expect(h.herdr.focusWorkspaceCalls.at(-1)).toBe("ws-reopened")
    expect(h.herdr.isAgentPresentCalls).toEqual([started.agent.name, started.paneId])
  })

  test("reopens an On Hold workspace, records its absent agent as stopped, and keeps the task On Hold", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask("/repo", { title: "Paused", description: "Wait." })
    const started = await h.service.start(task.id)
    await h.taskService.markOnHold("/repo", task.id)
    await h.herdr.closeWorkspace(started.workspaceId)

    await h.service.open(task.id, "/repo")

    expect(h.agents.startCalls).toHaveLength(1)
    expect(h.repository.getTask("/repo", task.id)?.status).toBe("on_hold")
    expect(h.repository.getTask("/repo", task.id)?.activeExecutionId).toBeUndefined()
    expect(h.service.getExecutionForTask(task.id, "/repo")?.status).toBe("stopped")
    expect(h.service.getExecutionForTask(task.id, "/repo")?.workspaceClosed).toBe(false)
    expect(h.repository.getActiveExecutionForTask("/repo", task.id)).toBeUndefined()

    const released = await h.taskService.releaseHold("/repo", task.id)
    expect(released.status).toBe("in_progress")
    h.herdr.createWorkspaceResult = {
      workspaceId: "ws-next-attempt",
      tabId: "tab-next-attempt",
      rootPaneId: "pane-next-attempt",
    }
    const next = await h.service.start(task.id, "/repo")
    expect(next.id).not.toBe(started.id)
    expect(next.status).toBe("running")
  })

  test("does not mark an On Hold execution stopped when its agent is still present", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask("/repo", { title: "Held agent", description: "" })
    const started = await h.service.start(task.id)
    await h.taskService.markOnHold("/repo", task.id)
    await h.herdr.closeWorkspace(started.workspaceId)
    h.herdr.agentPresent = true

    await expect(h.service.open(task.id, "/repo")).rejects.toThrow("agent is still present")

    expect(h.repository.getTask("/repo", task.id)?.status).toBe("on_hold")
    expect(h.service.getExecutionForTask(task.id, "/repo")?.status).toBe("running")
    expect(h.herdr.createWorkspaceCalls).toHaveLength(1)
  })

  test("does not start a duplicate agent when the closed In Progress agent is still present", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask("/repo", { title: "Still alive", description: "" })
    const started = await h.service.start(task.id)
    await h.herdr.closeWorkspace(started.workspaceId)
    h.herdr.agentPresent = true

    await expect(h.service.open(task.id, "/repo")).rejects.toThrow("agent is still present")

    expect(h.herdr.createWorkspaceCalls).toHaveLength(1)
    expect(h.agents.startCalls).toHaveLength(1)
    expect(h.repository.getActiveExecutionForTask("/repo", task.id)?.id).toBe(started.id)
  })

  test("deduplicates concurrent attempts to reopen the same workspace", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask("/repo", { title: "Open once", description: "" })
    const started = await h.service.start(task.id)
    await h.herdr.closeWorkspace(started.workspaceId)

    const results = await Promise.allSettled([
      h.service.open(task.id, "/repo"),
      h.service.open(task.id, "/repo"),
    ])

    expect(results.every((result) => result.status === "fulfilled")).toBe(true)
    expect(h.herdr.createWorkspaceCalls).toHaveLength(2)
    expect(h.agents.startCalls).toHaveLength(2)
  })

  test("does not recreate a workspace when its worktree was removed", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask("/repo", { title: "Missing worktree", description: "" })
    const started = await h.service.start(task.id)
    await h.herdr.closeWorkspace(started.workspaceId)
    await h.git.removeWorktree({
      repository: "/repo",
      path: started.worktreePath,
      executionId: started.id,
      branch: started.branch,
      allowDirty: false,
    })

    await expect(h.service.open(task.id, "/repo")).rejects.toThrow("worktree is unavailable")

    expect(h.herdr.createWorkspaceCalls).toHaveLength(1)
    expect(h.agents.startCalls).toHaveLength(1)
    expect(h.git.createWorktreeCalls).toHaveLength(1)
  })

  test("reopens a Pending task's failed execution without starting an agent", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask("/repo", { title: "Inspect failure", description: "" })
    h.agents.startError = new Error("agent start failed")
    await captureError(h.service.start(task.id))
    const failed = h.service.getExecutionForTask(task.id, "/repo")
    expect(failed?.status).toBe("failed")
    expect(h.repository.getTask("/repo", task.id)?.status).toBe("pending")

    await h.herdr.closeWorkspace(failed?.workspaceId ?? "")
    h.herdr.createWorkspaceResult = {
      workspaceId: "ws-pending-reopened",
      tabId: "tab-pending-reopened",
      rootPaneId: "pane-pending-reopened",
    }

    await h.service.open(task.id, "/repo")

    expect(h.agents.startCalls).toHaveLength(1)
    expect(h.repository.getTask("/repo", task.id)?.status).toBe("pending")
    expect(h.service.getExecutionForTask(task.id, "/repo")?.workspaceId).toBe("ws-pending-reopened")
  })

  test("throws when there is no workspace", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask("/repo", {
      title: "No workspace",
      description: "",
    })

    await expect(h.service.open(task.id)).rejects.toBeInstanceOf(ExecutionError)

    await h.repository.upsertExecution(
      makeExecution({ taskId: task.id, workspaceId: "" }),
    )
    await expect(h.service.open(task.id)).rejects.toBeInstanceOf(ExecutionError)
  })

  test("does not focus a workspace already closed during cancellation", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask("/repo", { title: "Closed", description: "" })
    await h.repository.upsertExecution(
      makeExecution({ taskId: task.id, workspaceClosed: true }),
    )

    await expect(h.service.open(task.id)).rejects.toBeInstanceOf(ExecutionError)
    expect(h.herdr.focusWorkspaceCalls).toHaveLength(0)
  })
})

describe("ExecutionService.cancel", () => {
  test("interrupts an unlabelled Herdr agent by its pane ID", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask("/repo", { title: "Cancel live agent", description: "" })
    const execution = await h.service.start(task.id)
    h.herdr.agentPresenceByTarget = new Set([execution.paneId])

    const result = await h.service.cancel(task.id, "/repo", async () => false)

    expect(result.state).toBe("complete")
    expect(h.herdr.interruptAgentCalls).toEqual([execution.paneId])
    expect(h.herdr.isAgentPresentCalls).toEqual([
      execution.agent.name,
      execution.paneId,
      execution.paneId,
    ])
    expect(h.git.removeWorktreeCalls).toHaveLength(1)
  })
})
