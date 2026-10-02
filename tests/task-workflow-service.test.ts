import { describe, expect, test } from "bun:test"
import { ProjectService } from "../src/app/project-service.ts"
import { ExecutionService } from "../src/app/execution-service.ts"
import { TaskService } from "../src/app/task-service.ts"
import { TaskWorkflowService } from "../src/app/task-workflow-service.ts"
import type { AppConfig } from "../src/config/config.ts"
import { NullLogger } from "../src/infrastructure/logging/logger.ts"
import { FakeAgentAdapter, FakeGitClient, FakeHerdrClient, InMemoryTaskRepository } from "./fakes.ts"

const FIXED_ISO = "2024-01-01T00:00:00.000Z"
const fixedNow = (): Date => new Date(FIXED_ISO)
const config: AppConfig = { repository: "/repo", baseBranch: "main" }

function createHarness(options: { agentStopTimeoutMs?: number } = {}) {
  const repository = new InMemoryTaskRepository()
  const git = new FakeGitClient()
  git.resolveRepositoryRootResult = "/repo"
  git.currentBranchResult = "develop"
  const herdr = new FakeHerdrClient()
  const agents = new FakeAgentAdapter()
  const projectService = new ProjectService(repository, git, config, fixedNow)
  const taskService = new TaskService(repository, fixedNow)
  const executionService = new ExecutionService({
    repository,
    git,
    herdr,
    agents,
    config,
    logger: new NullLogger(),
    now: fixedNow,
    createExecutionId: () => "exec-123456",
    agentStopTimeoutMs: options.agentStopTimeoutMs,
  })
  const workflow = new TaskWorkflowService(projectService, taskService, executionService)
  return { repository, git, herdr, agents, workflow }
}

describe("TaskWorkflowService.createAndStart", () => {
  test("saves a task and starts its first execution in the resolved project", async () => {
    const h = createHarness()

    const result = await h.workflow.createAndStart("/repo/packages/app", {
      title: "Build search",
      description: "Add search support.",
    })

    expect(result.task.repository).toBe("/repo")
    expect(result.task.status).toBe("in_progress")
    expect(result.execution?.status).toBe("running")
    expect(h.repository.getProject("/repo")?.baseBranch).toBe("develop")
    expect(h.git.createWorktreeCalls).toHaveLength(1)
    expect(h.agents.startCalls).toHaveLength(1)
    expect(h.agents.promptCalls).toHaveLength(1)
  })

  test("returns the Pending task and failed execution details when startup fails", async () => {
    const h = createHarness()
    h.herdr.createWorkspaceError = new Error("workspace unavailable")

    const result = await h.workflow.createAndStart("/repo", {
      title: "Build search",
      description: "Add search support.",
    })

    expect(result.task.status).toBe("pending")
    expect(result.execution?.status).toBe("failed")
    expect(result.execution?.error).toContain("workspace unavailable")
    expect(result.error).toContain("workspace unavailable")
  })

  test("does not save a task when the selected path is not a repository", async () => {
    const h = createHarness()
    h.git.resolveRepositoryRootResult = undefined

    await expect(
      h.workflow.createAndStart("/tmp/not-a-repository", {
        title: "Invalid project",
        description: "",
      }),
    ).rejects.toThrow("not inside a Git repository")
    expect(h.repository.listTasks()).toHaveLength(0)
  })
})

describe("TaskWorkflowService.cancel", () => {
  test("stops the agent, closes its workspace, and removes its clean worktree", async () => {
    const h = createHarness()
    const created = await h.workflow.createAndStart("/repo", {
      title: "Cancel me",
      description: "",
    })
    const execution = created.execution
    if (execution === undefined) throw new Error("Expected the task to have an execution.")

    const result = await h.workflow.cancel("/repo", created.task.id, async () => false)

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
    const created = await h.workflow.createAndStart("/repo", {
      title: "Keep my changes",
      description: "",
    })
    const execution = created.execution
    if (execution === undefined) throw new Error("Expected the task to have an execution.")
    h.git.uncommittedChangesResult = true

    const result = await h.workflow.cancel("/repo", created.task.id, async () => false)

    expect(result.task.status).toBe("cancelled")
    expect(result.cleanupState).toBe("retained")
    expect(result.execution?.cleanupError).toContain(execution.worktreePath)
    expect(h.herdr.closeWorkspaceCalls).toEqual([execution.workspaceId])
    expect(h.git.removeWorktreeCalls).toHaveLength(0)
  })

  test("removes a dirty worktree only after explicit confirmation", async () => {
    const h = createHarness()
    const created = await h.workflow.createAndStart("/repo", {
      title: "Confirm removal",
      description: "",
    })
    h.git.uncommittedChangesResult = true

    const result = await h.workflow.cancel("/repo", created.task.id, async () => true)

    expect(result.cleanupState).toBe("complete")
    expect(h.git.removeWorktreeCalls[0]?.allowDirty).toBe(true)
  })

  test("retains the workspace and worktree if agent exit cannot be verified", async () => {
    const h = createHarness({ agentStopTimeoutMs: 0 })
    const created = await h.workflow.createAndStart("/repo", {
      title: "Still working",
      description: "",
    })
    h.herdr.interruptAgentStops = false

    const result = await h.workflow.cancel("/repo", created.task.id, async () => true)

    expect(result.cleanupState).toBe("incomplete")
    expect(result.task.status).toBe("cancelled")
    expect(result.execution?.status).toBe("running")
    expect(result.execution?.cleanupError).toContain("did not stop")
    expect(h.herdr.closeWorkspaceCalls).toHaveLength(0)
    expect(h.git.removeWorktreeCalls).toHaveLength(0)
  })

  test("cancels a failed attempt without trying to remove a worktree that was never created", async () => {
    const h = createHarness()
    h.git.createWorktreeError = new Error("worktree creation failed")
    const created = await h.workflow.createAndStart("/repo", {
      title: "No worktree",
      description: "",
    })

    const result = await h.workflow.cancel("/repo", created.task.id, async () => false)

    expect(result.task.status).toBe("cancelled")
    expect(result.cleanupState).toBe("complete")
    expect(h.herdr.interruptAgentCalls).toHaveLength(0)
    expect(h.herdr.closeWorkspaceCalls).toHaveLength(0)
    expect(h.git.hasUncommittedChangesCalls).toHaveLength(0)
    expect(h.git.removeWorktreeCalls).toHaveLength(0)
  })
})
