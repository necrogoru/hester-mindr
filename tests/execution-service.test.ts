import { describe, expect, test } from "bun:test"
import {
  ActiveExecutionError,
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
import type { AppConfig } from "../src/config/config.ts"
import { NullLogger } from "../src/infrastructure/logging/logger.ts"
import {
  FakeAgentAdapter,
  FakeGitClient,
  FakeHerdrClient,
  InMemoryTaskRepository,
} from "./fakes.ts"

const FIXED_ISO = "2024-01-01T00:00:00.000Z"
const fixedNow = (): Date => new Date(FIXED_ISO)

const BASE_CONFIG: AppConfig = {
  repository: "/repo",
  baseBranch: "main",
  worktreeDirectory: "/worktrees",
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

function createHarness(): Harness {
  const repository = new InMemoryTaskRepository()
  const git = new FakeGitClient()
  const herdr = new FakeHerdrClient()
  const agents = new FakeAgentAdapter()
  const config: AppConfig = { ...BASE_CONFIG }

  let counter = 0
  const service = new ExecutionService({
    repository,
    git,
    herdr,
    agents,
    config,
    logger: new NullLogger(),
    now: fixedNow,
    createExecutionId: () => {
      counter += 1
      return `exec-${String(counter).padStart(6, "0")}`
    },
  })
  const taskService = new TaskService(repository, fixedNow)

  return { repository, git, herdr, agents, config, service, taskService }
}

function makeExecution(overrides: Partial<TaskExecution> = {}): TaskExecution {
  return {
    id: "exec-manual",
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
    const task = await h.taskService.createTask({
      title: "Fix vehicle timezone",
      description: "Use the vehicle timezone.",
    })

    const execution = await h.service.start(task.id)

    const slug = "fix-vehicle-timezone"
    expect(execution.id).toBe("exec-000001")
    expect(execution.status).toBe("running")
    expect(execution.branch).toBe(`agent/task-001-${slug}`)
    expect(execution.worktreePath).toBe(`/worktrees/task-001-${slug}`)
    expect(execution.workspaceId).toBe("ws-1")
    expect(execution.paneId).toBe("pane-1")
    expect(execution.createdAt).toBe(FIXED_ISO)
    expect(execution.startedAt).toBe(FIXED_ISO)
    expect(execution.agent).toEqual({
      kind: "opencode",
      name: "agent-task-001-000001",
    })

    expect(h.git.validateRepositoryCalls).toEqual(["/repo"])
    expect(h.git.createWorktreeCalls).toEqual([
      {
        repository: "/repo",
        path: `/worktrees/task-001-${slug}`,
        branch: `agent/task-001-${slug}`,
        baseBranch: "main",
      },
    ])
    expect(h.herdr.createWorkspaceCalls).toEqual([
      {
        cwd: `/worktrees/task-001-${slug}`,
        label: "TASK-001 Fix vehicle timezone",
      },
    ])
    expect(h.agents.startCalls).toEqual([
      {
        name: "agent-task-001-000001",
        kind: "opencode",
        paneId: "pane-1",
        cwd: `/worktrees/task-001-${slug}`,
      },
    ])
    expect(h.agents.promptCalls).toHaveLength(1)
    const promptCall = h.agents.promptCalls[0]
    expect(promptCall?.agentName).toBe("agent-task-001-000001")
    expect(promptCall?.prompt).toContain("TASK-001")
    expect(promptCall?.prompt).toContain("Fix vehicle timezone")
    expect(promptCall?.prompt).toContain("Use the vehicle timezone.")

    const stored = h.repository.getActiveExecutionForTask(task.id)
    expect(stored?.status).toBe("running")
    const storedTask = h.repository.getTask(task.id)
    expect(storedTask?.status).toBe("running")
    expect(storedTask?.activeExecutionId).toBe("exec-000001")
  })

  test("duplicate start for an active task is rejected", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask({ title: "Dup", description: "" })
    await h.service.start(task.id)

    await expect(h.service.start(task.id)).rejects.toBeInstanceOf(ActiveExecutionError)
  })

  test("a concurrent start while an execution is starting is rejected", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask({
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

  test("workspace creation failure fails execution and preserves worktree metadata", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask({
      title: "Workspace fails",
      description: "",
    })
    h.herdr.createWorkspaceError = new Error("workspace boom")

    const error = await captureError(h.service.start(task.id))
    expect(error).toBeInstanceOf(ExecutionError)
    const execution = (error as ExecutionError).execution
    expect(execution?.status).toBe("failed")
    expect(execution?.error).toContain("workspace boom")
    expect(execution?.branch).toBe("agent/task-001-workspace-fails")
    expect(execution?.worktreePath).toBe("/worktrees/task-001-workspace-fails")
    expect(execution?.workspaceId).toBe("")

    expect(h.git.createWorktreeCalls).toHaveLength(1)
    const stored = h.repository.getLatestExecutionForTask(task.id)
    expect(stored?.status).toBe("failed")
    expect(stored?.error).toContain("workspace boom")
    expect(stored?.branch).toBe(execution?.branch)
    expect(stored?.worktreePath).toBe(execution?.worktreePath)
    expect(h.service.getActiveExecution(task.id)).toBeUndefined()
    expect(h.service.getExecutionForTask(task.id)?.status).toBe("failed")
    expect(h.repository.getTask(task.id)?.status).toBe("failed")
    expect(h.repository.getTask(task.id)?.activeExecutionId).toBeUndefined()
  })

  test("agent start failure marks execution failed and preserves workspace", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask({
      title: "Agent fails",
      description: "",
    })
    h.agents.startError = new Error("agent boom")

    const error = await captureError(h.service.start(task.id))
    expect(error).toBeInstanceOf(ExecutionError)

    const stored = h.repository.getLatestExecutionForTask(task.id)
    expect(stored?.status).toBe("failed")
    expect(stored?.error).toContain("agent boom")
    expect(stored?.workspaceId).toBe("ws-1")
    expect(stored?.paneId).toBe("pane-1")
    expect(stored?.worktreePath).toBe("/worktrees/task-001-agent-fails")
    expect(h.repository.getTask(task.id)?.status).toBe("failed")
  })

  test("prompt failure fails the execution after the agent started", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask({
      title: "Prompt fails",
      description: "",
    })
    h.agents.promptError = new Error("prompt boom")

    const error = await captureError(h.service.start(task.id))
    expect(error).toBeInstanceOf(ExecutionError)

    expect(h.agents.startCalls).toHaveLength(1)
    const stored = h.repository.getLatestExecutionForTask(task.id)
    expect(stored?.status).toBe("failed")
    expect(stored?.error).toContain("prompt boom")
    expect(stored?.workspaceId).toBe("ws-1")
    expect(stored?.startedAt).toBe(FIXED_ISO)
    expect(h.repository.getTask(task.id)?.status).toBe("failed")
  })

  test("retry starts a new execution after a failure", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask({ title: "Retry", description: "" })
    h.herdr.createWorkspaceError = new Error("workspace boom")
    await captureError(h.service.start(task.id))

    h.herdr.createWorkspaceError = undefined
    const execution = await h.service.retry(task.id)
    expect(execution.status).toBe("running")
    expect(execution.id).toBe("exec-000002")
    expect(h.repository.getTask(task.id)?.status).toBe("running")
    expect(h.repository.getTask(task.id)?.activeExecutionId).toBe("exec-000002")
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
      ["starting", "running"],
      ["running", "running"],
      ["idle", "running"],
      ["unknown", "running"],
      ["blocked", "blocked"],
      ["done", "done"],
      ["failed", "failed"],
    ]
    for (const [executionStatus, taskStatus] of cases) {
      expect(taskStatusFromExecution(executionStatus)).toBe(taskStatus)
    }
  })
})

describe("ExecutionService.refresh", () => {
  test("syncs execution and task status from Herdr", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask({ title: "Refresh", description: "" })
    const started = await h.service.start(task.id)

    h.herdr.agentStatus = "idle"
    const idle = await h.service.refresh(task.id)
    expect(idle?.status).toBe("idle")
    expect(h.repository.getTask(task.id)?.status).toBe("running")
    expect(h.repository.getTask(task.id)?.activeExecutionId).toBe(started.id)

    h.herdr.agentStatus = "unknown"
    expect((await h.service.refresh(task.id))?.status).toBe("unknown")
    expect(h.repository.getTask(task.id)?.status).toBe("running")

    h.herdr.agentStatus = "working"
    expect((await h.service.refresh(task.id))?.status).toBe("running")

    h.herdr.agentStatus = "blocked"
    expect((await h.service.refresh(task.id))?.status).toBe("blocked")
    expect(h.repository.getTask(task.id)?.status).toBe("blocked")
    expect(h.repository.getTask(task.id)?.activeExecutionId).toBe(started.id)

    h.herdr.agentStatus = "done"
    const done = await h.service.refresh(task.id)
    expect(done?.status).toBe("done")
    expect(done?.completedAt).toBe(FIXED_ISO)
    expect(h.repository.getTask(task.id)?.status).toBe("done")
    expect(h.repository.getTask(task.id)?.completedAt).toBe(FIXED_ISO)
    expect(h.repository.getTask(task.id)?.activeExecutionId).toBeUndefined()
    expect(h.herdr.getAgentStatusCalls).toEqual([
      started.agent.name,
      started.agent.name,
      started.agent.name,
      started.agent.name,
      started.agent.name,
    ])
  })

  test("returns undefined without an active execution", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask({ title: "No exec", description: "" })
    expect(await h.service.refresh(task.id)).toBeUndefined()
    expect(h.herdr.getAgentStatusCalls).toHaveLength(0)
  })

  test("keeps the execution when the mapped status is unchanged", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask({ title: "Same", description: "" })
    const started = await h.service.start(task.id)

    h.herdr.agentStatus = "working"
    const refreshed = await h.service.refresh(task.id)
    expect(refreshed?.status).toBe("running")
    expect(refreshed?.completedAt).toBeUndefined()
    expect(h.repository.getLatestExecutionForTask(task.id)?.id).toBe(started.id)
  })
})

describe("ExecutionService.open", () => {
  test("focuses the latest execution workspace", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask({ title: "Open", description: "" })
    await h.service.start(task.id)

    await h.service.open(task.id)
    expect(h.herdr.focusWorkspaceCalls).toEqual(["ws-1"])
  })

  test("throws when there is no workspace", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask({
      title: "No workspace",
      description: "",
    })

    await expect(h.service.open(task.id)).rejects.toBeInstanceOf(ExecutionError)

    await h.repository.upsertExecution(
      makeExecution({ taskId: task.id, workspaceId: "" }),
    )
    await expect(h.service.open(task.id)).rejects.toBeInstanceOf(ExecutionError)
  })
})
