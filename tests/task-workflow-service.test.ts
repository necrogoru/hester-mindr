import { describe, expect, test } from "bun:test"
import { ExecutionService } from "../src/app/execution-service.ts"
import { TaskService } from "../src/app/task-service.ts"
import { TaskWorkflowService } from "../src/app/task-workflow-service.ts"
import type { AppConfig } from "../src/config/config.ts"
import { NullLogger } from "../src/infrastructure/logging/logger.ts"
import {
  createFakeAgentAdapters,
  FakeGitClient,
  FakeHerdrClient,
  InMemoryTaskRepository,
} from "./fakes.ts"

const FIXED_ISO = "2024-01-01T00:00:00.000Z"
const fixedNow = (): Date => new Date(FIXED_ISO)
const config: AppConfig = { repository: "/repo", baseBranch: "main" }

class FakeImageCleanup {
  readonly removed: Array<{ repository: string; taskId: string }> = []

  async deleteTaskDir(repository: string, taskId: string): Promise<void> {
    this.removed.push({ repository, taskId })
  }
}

class FakeProcessCleanup {
  readonly worktrees: string[] = []
  error?: Error

  async stopOrphans(worktreePath: string): Promise<number[]> {
    this.worktrees.push(worktreePath)
    if (this.error !== undefined) throw this.error
    return []
  }
}

function createHarness(options: { agentStopTimeoutMs?: number } = {}) {
  const repository = new InMemoryTaskRepository()
  const git = new FakeGitClient()
  git.resolveRepositoryRootResult = "/repo"
  git.currentBranchResult = "develop"
  const herdr = new FakeHerdrClient()
  const agents = createFakeAgentAdapters()
  const taskService = new TaskService(repository, fixedNow)
  const executionService = new ExecutionService({
    repository,
    git,
    herdr,
    agents: agents.registry,
    config,
    logger: new NullLogger(),
    now: fixedNow,
    createExecutionId: () => "exec-123456",
    agentStopTimeoutMs: options.agentStopTimeoutMs,
  })
  const images = new FakeImageCleanup()
  const processes = new FakeProcessCleanup()
  const workflow = new TaskWorkflowService(taskService, executionService, images, processes)
  return { repository, git, herdr, agents, executionService, workflow, images, processes }
}

async function createStartedTask(h: ReturnType<typeof createHarness>, title: string) {
  const task = await h.workflow.create("/repo", { title, description: "" })
  const execution = await h.executionService.start(task.id, task.repository)
  return { task, execution }
}

describe("TaskWorkflowService.create", () => {
  test("saves a Pending task without touching Git or starting it", async () => {
    const h = createHarness()

    const task = await h.workflow.create("/repo", {
      title: "Build search",
      description: "Add search support.",
    })

    expect(task.repository).toBe("/repo")
    expect(task.status).toBe("pending")
    expect(task.harness).toBe("claude")
    expect(h.git.resolveRepositoryRootCalls).toHaveLength(0)
    expect(h.git.validateRepositoryCalls).toHaveLength(0)
    expect(h.git.createWorktreeCalls).toHaveLength(0)
    expect(h.herdr.createWorkspaceCalls).toHaveLength(0)
    expect(h.herdr.startAgentCalls).toHaveLength(0)
    for (const adapter of Object.values(h.agents.byKind)) {
      expect(adapter.startCalls).toHaveLength(0)
      expect(adapter.promptCalls).toHaveLength(0)
    }
  })

  test("forwards a preallocated id and attached images", async () => {
    const h = createHarness()
    const image = {
      id: "image-1",
      fileName: "shot.png",
      mimeType: "image/png",
      sizeBytes: 1024,
      path: "/state/attachments/repo/TASK-009/shot.png",
      source: "clipboard" as const,
      addedAt: FIXED_ISO,
    }

    const task = await h.workflow.create(
      "/repo",
      { title: "With image", description: "" },
      { id: "TASK-009", images: [image] },
    )

    expect(task.id).toBe("TASK-009")
    expect(task.images).toEqual([image])
  })
})

describe("TaskWorkflowService.delete", () => {
  test("deletes the task and its attachment directory", async () => {
    const h = createHarness()
    const task = await h.workflow.create("/repo", { title: "Delete me", description: "" })

    await h.workflow.delete("/repo", task.id)

    expect(h.repository.getTask("/repo", task.id)).toBeUndefined()
    expect(h.images.removed).toEqual([{ repository: "/repo", taskId: task.id }])
  })
})

describe("TaskWorkflowService.cancel", () => {
  test("stops the agent, closes its workspace, and removes its clean worktree", async () => {
    const h = createHarness()
    const { task, execution } = await createStartedTask(h, "Cancel me")

    const result = await h.workflow.cancel("/repo", task.id, async () => false)

    expect(result.task.status).toBe("cancelled")
    expect(result.cleanupState).toBe("complete")
    expect(result.execution?.status).toBe("cancelled")
    expect(h.herdr.interruptAgentCalls).toEqual([execution.agent.name])
    expect(h.herdr.closeWorkspaceCalls).toEqual([execution.workspaceId])
    expect(h.git.removeWorktreeCalls).toEqual([
      {
        repository: "/repo",
        path: execution.worktreePath,
        executionId: execution.id,
        branch: execution.branch,
        allowDirty: false,
      },
    ])
  })

  test("retains a dirty worktree when the user declines removal", async () => {
    const h = createHarness()
    const { task, execution } = await createStartedTask(h, "Keep my changes")
    h.git.uncommittedChangesResult = true

    const result = await h.workflow.cancel("/repo", task.id, async () => false)

    expect(result.task.status).toBe("cancelled")
    expect(result.cleanupState).toBe("retained")
    expect(result.execution?.cleanupError).toContain(execution.worktreePath)
    expect(h.herdr.closeWorkspaceCalls).toEqual([execution.workspaceId])
    expect(h.git.removeWorktreeCalls).toHaveLength(0)
  })

  test("removes a dirty worktree only after explicit confirmation", async () => {
    const h = createHarness()
    const { task } = await createStartedTask(h, "Confirm removal")
    h.git.uncommittedChangesResult = true

    const result = await h.workflow.cancel("/repo", task.id, async () => true)

    expect(result.cleanupState).toBe("complete")
    expect(h.git.removeWorktreeCalls[0]?.allowDirty).toBe(true)
  })

  test("retains the workspace and worktree if agent exit cannot be verified", async () => {
    const h = createHarness({ agentStopTimeoutMs: 0 })
    const { task } = await createStartedTask(h, "Still working")
    h.herdr.interruptAgentStops = false

    const result = await h.workflow.cancel("/repo", task.id, async () => true)

    expect(result.cleanupState).toBe("incomplete")
    expect(result.task.status).toBe("cancelled")
    expect(result.execution?.status).toBe("running")
    expect(result.execution?.cleanupError).toContain("did not stop")
    expect(h.herdr.closeWorkspaceCalls).toHaveLength(0)
    expect(h.git.removeWorktreeCalls).toHaveLength(0)
  })

  test("cancels a failed attempt without trying to remove a worktree that was never created", async () => {
    const h = createHarness()
    const task = await h.workflow.create("/repo", { title: "No worktree", description: "" })
    h.git.createWorktreeError = new Error("worktree creation failed")
    await expect(h.executionService.start(task.id, task.repository)).rejects.toThrow(
      "worktree creation failed",
    )

    const result = await h.workflow.cancel("/repo", task.id, async () => false)

    expect(result.task.status).toBe("cancelled")
    expect(result.cleanupState).toBe("complete")
    expect(h.herdr.interruptAgentCalls).toHaveLength(0)
    expect(h.herdr.closeWorkspaceCalls).toHaveLength(0)
    expect(h.git.hasUncommittedChangesCalls).toHaveLength(0)
    expect(h.git.removeWorktreeCalls).toHaveLength(0)
  })
})

describe("TaskWorkflowService leftover worktree processes", () => {
  async function finishAgent(h: ReturnType<typeof createHarness>, taskId: string) {
    h.herdr.agentStatus = "done"
    await h.executionService.refresh(taskId, "/repo")
  }

  test("cancel stops orphaned processes in the task worktree after the agent stops", async () => {
    const h = createHarness()
    const { task, execution } = await createStartedTask(h, "Cancel with a dev server")

    await h.workflow.cancel("/repo", task.id, async () => false)

    expect(h.processes.worktrees).toEqual([execution.worktreePath])
  })

  test("cancel leaves processes alone when the agent could not be stopped", async () => {
    const h = createHarness({ agentStopTimeoutMs: 0 })
    const { task } = await createStartedTask(h, "Agent still running")
    h.herdr.interruptAgentStops = false

    const result = await h.workflow.cancel("/repo", task.id, async () => true)

    expect(result.cleanupState).toBe("incomplete")
    expect(h.processes.worktrees).toEqual([])
  })

  test("cancel still succeeds when stopping processes fails", async () => {
    const h = createHarness()
    const { task } = await createStartedTask(h, "Reaper fails")
    h.processes.error = new Error("ps unavailable")

    const result = await h.workflow.cancel("/repo", task.id, async () => false)

    expect(result.cleanupState).toBe("complete")
    expect(result.task.status).toBe("cancelled")
  })

  test("markDone stops orphaned processes in the latest execution worktree", async () => {
    const h = createHarness()
    const { task, execution } = await createStartedTask(h, "Finish with a dev server")
    await finishAgent(h, task.id)

    const done = await h.workflow.markDone("/repo", task.id)

    expect(done.status).toBe("done")
    expect(h.processes.worktrees).toEqual([execution.worktreePath])
  })

  test("markDone still succeeds when stopping processes fails", async () => {
    const h = createHarness()
    const { task } = await createStartedTask(h, "Reaper fails on done")
    await finishAgent(h, task.id)
    h.processes.error = new Error("ps unavailable")

    expect((await h.workflow.markDone("/repo", task.id)).status).toBe("done")
  })

  test("markDone of a never-started task does not look for processes", async () => {
    const h = createHarness()
    const task = await h.workflow.create("/repo", { title: "Done by hand", description: "" })

    await h.workflow.markDone("/repo", task.id)

    expect(h.processes.worktrees).toEqual([])
  })

  test("markDone does not stop processes when the task is still active", async () => {
    const h = createHarness()
    const { task } = await createStartedTask(h, "Still active")

    await expect(h.workflow.markDone("/repo", task.id)).rejects.toThrow("active execution")
    expect(h.processes.worktrees).toEqual([])
  })
})
