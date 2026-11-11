import { describe, expect, test } from "bun:test"
import { ExecutionService } from "../src/app/execution-service.ts"
import { TaskService } from "../src/app/task-service.ts"
import type { AgentKind } from "../src/domain/agent.ts"
import type { AppConfig } from "../src/config/config.ts"
import { NullLogger } from "../src/infrastructure/logging/logger.ts"
import {
  createFakeAgentAdapters,
  FakeGitClient,
  FakeHerdrClient,
  InMemoryTaskRepository,
  type FakeAgentAdapter,
} from "./fakes.ts"

const FIXED_ISO = "2024-01-01T00:00:00.000Z"
const fixedNow = (): Date => new Date(FIXED_ISO)

const BASE_CONFIG: AppConfig = {
  repository: "/repo",
  baseBranch: "main",
}

interface Harness {
  repository: InMemoryTaskRepository
  herdr: FakeHerdrClient
  agents: Record<AgentKind, FakeAgentAdapter>
  service: ExecutionService
  taskService: TaskService
}

function createHarness(): Harness {
  const repository = new InMemoryTaskRepository()
  const herdr = new FakeHerdrClient()
  const adapters = createFakeAgentAdapters()

  let counter = 0
  const service = new ExecutionService({
    repository,
    git: new FakeGitClient(),
    herdr,
    agents: adapters.registry,
    config: { ...BASE_CONFIG },
    logger: new NullLogger(),
    now: fixedNow,
    createExecutionId: () => {
      counter += 1
      return `exec-${String(counter).padStart(6, "0")}`
    },
  })

  return {
    repository,
    herdr,
    agents: adapters.byKind,
    service,
    taskService: new TaskService(repository, fixedNow),
  }
}

describe("ExecutionService.start harness selection", () => {
  test("uses Claude when the task has no harness", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask("/repo", { title: "Legacy task", description: "" })
    await h.repository.upsertTask({ ...task, harness: undefined })

    const execution = await h.service.start(task.id)

    expect(execution.agent.kind).toBe("claude")
    expect(execution.agent.name.startsWith("claude-")).toBe(true)
    expect(h.agents.claude.startCalls).toHaveLength(1)
    expect(h.agents.codex.startCalls).toHaveLength(0)
  })

  test("starts the harness chosen on the task", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask("/repo", {
      title: "Codex task",
      description: "Use Codex.",
      harness: "codex",
    })

    const execution = await h.service.start(task.id)

    expect(execution.agent.kind).toBe("codex")
    expect(execution.agent.name.startsWith("codex-")).toBe(true)
    expect(h.agents.codex.startCalls).toEqual([
      {
        name: execution.agent.name,
        kind: "codex",
        paneId: "pane-1",
        cwd: execution.worktreePath,
      },
    ])
    expect(h.agents.codex.promptCalls).toHaveLength(1)
    expect(h.agents.claude.startCalls).toHaveLength(0)
    expect(h.agents.claude.promptCalls).toHaveLength(0)
  })
})

describe("ExecutionService.open harness selection", () => {
  test("reopens a closed workspace with the kind recorded on its execution, not the task harness", async () => {
    const h = createHarness()
    const task = await h.taskService.createTask("/repo", {
      title: "Reopen Codex",
      description: "",
      harness: "codex",
    })
    const started = await h.service.start(task.id)
    await h.taskService.updateTask("/repo", task.id, {
      title: task.title,
      description: task.description,
      harness: "claude",
    })
    expect(h.repository.getTask("/repo", task.id)?.harness).toBe("claude")
    await h.herdr.closeWorkspace(started.workspaceId)

    await h.service.open(task.id, "/repo")

    expect(h.service.getExecutionForTask(task.id, "/repo")?.agent.kind).toBe("codex")
    expect(h.agents.codex.startCalls).toHaveLength(2)
    expect(h.agents.codex.promptCalls.at(-1)?.agentName).toBe(started.agent.name)
    expect(h.agents.claude.startCalls).toHaveLength(0)
    expect(h.agents.claude.promptCalls).toHaveLength(0)
  })
})
