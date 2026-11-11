import { afterEach, describe, expect, test } from "bun:test"
import { createTestRenderer, KeyCodes } from "@opentui/core/testing"
import { TaskService } from "../src/app/task-service.ts"
import { ProjectService } from "../src/app/project-service.ts"
import { ExecutionService } from "../src/app/execution-service.ts"
import { TaskWorkflowService } from "../src/app/task-workflow-service.ts"
import { DiffStatService } from "../src/app/diff-stat-service.ts"
import { NullLogger } from "../src/infrastructure/logging/logger.ts"
import { Board } from "../src/ui/board.ts"
import {
  createFakeAgentAdapters,
  FakeGitClient,
  FakeHerdrClient,
  FakeTaskImageService,
  InMemoryTaskRepository,
} from "./fakes.ts"

const FIXED_ISO = "2024-01-01T00:00:00.000Z"
const REPOSITORY = "/repos/shop"

async function seededServices(taskCount: number) {
  const repository = new InMemoryTaskRepository()
  const git = new FakeGitClient()
  const config = { repository: REPOSITORY, baseBranch: "main" }
  const logger = new NullLogger()
  await repository.upsertProject({
    repository: REPOSITORY,
    name: "shop",
    baseBranch: "main",
    createdAt: FIXED_ISO,
  })
  for (let index = 1; index <= taskCount; index++) {
    await repository.upsertTask({
      id: `TASK-${String(index).padStart(3, "0")}`,
      repository: REPOSITORY,
      title: `Task ${index}`,
      description: "",
      status: "pending",
      createdAt: FIXED_ISO,
      updatedAt: `2024-01-${String(index).padStart(2, "0")}T00:00:00.000Z`,
    })
  }
  const taskService = new TaskService(repository)
  const projectService = new ProjectService(repository, git, config)
  const executionService = new ExecutionService({
    repository,
    git,
    herdr: new FakeHerdrClient(),
    agents: createFakeAgentAdapters().registry,
    config,
    logger,
  })
  return {
    repository,
    git,
    taskService,
    projectService,
    executionService,
    taskWorkflowService: new TaskWorkflowService(taskService, executionService),
    diffStatService: new DiffStatService({ repository, git, config, logger }),
    imageService: new FakeTaskImageService(),
    clipboard: { copy: async () => false },
    logger,
  }
}

function selectedTaskId(frame: string): string | undefined {
  const line = frame.split("\n").find((candidate) => />\s*[○●Ⅱ×✓]/.test(candidate))
  return /TASK-\d{3}/.exec(line ?? "")?.[0]
}

describe("board task search", () => {
  let destroyRenderer: (() => void) | undefined

  afterEach(() => {
    destroyRenderer?.()
    destroyRenderer = undefined
  })

  test("/ opens the search and Enter moves the cursor to the chosen task", async () => {
    const setup = await createTestRenderer({ width: 90, height: 30 })
    destroyRenderer = () => setup.renderer.destroy()
    const board = new Board({ renderer: setup.renderer, ...(await seededServices(12)), onQuit: () => {} })
    setup.renderer.root.add(board)
    board.refresh()
    await setup.flush()
    expect(selectedTaskId(setup.captureCharFrame())).toBe("TASK-012")

    await setup.mockInput.pressKey("/")
    await setup.waitFor(() => setup.captureCharFrame().includes("Search Tasks"))

    await setup.mockInput.typeText("Task 11")
    await setup.flush()
    await setup.mockInput.pressKey(KeyCodes.RETURN)
    await setup.waitFor(() => selectedTaskId(setup.captureCharFrame()) === "TASK-011")

    expect(selectedTaskId(setup.captureCharFrame())).toBe("TASK-011")
    expect(setup.captureCharFrame()).not.toContain("Search Tasks")
  })

  test("opens with the most recently updated task first", async () => {
    const setup = await createTestRenderer({ width: 90, height: 30 })
    destroyRenderer = () => setup.renderer.destroy()
    const board = new Board({ renderer: setup.renderer, ...(await seededServices(6)), onQuit: () => {} })
    setup.renderer.root.add(board)
    board.refresh()
    await setup.flush()
    // The most recently updated task is the first row, so it is where the cursor starts.
    expect(selectedTaskId(setup.captureCharFrame())).toBe("TASK-006")

    // Leave the cursor elsewhere so jumping back proves the search order, not the cursor.
    await setup.mockInput.pressKey(KeyCodes.ARROW_DOWN)
    await setup.flush()
    expect(selectedTaskId(setup.captureCharFrame())).toBe("TASK-005")

    await setup.mockInput.pressKey("/")
    await setup.waitFor(() => setup.captureCharFrame().includes("Search Tasks"))
    await setup.mockInput.pressKey(KeyCodes.RETURN)
    await setup.waitFor(() => selectedTaskId(setup.captureCharFrame()) === "TASK-006")

    expect(selectedTaskId(setup.captureCharFrame())).toBe("TASK-006")
  })

  test("typing in the search never triggers board shortcuts", async () => {
    const setup = await createTestRenderer({ width: 90, height: 30 })
    destroyRenderer = () => setup.renderer.destroy()
    let quitCalls = 0
    const board = new Board({
      renderer: setup.renderer,
      ...(await seededServices(3)),
      onQuit: () => {
        quitCalls += 1
      },
    })
    setup.renderer.root.add(board)
    board.refresh()
    await setup.flush()

    await setup.mockInput.pressKey("/")
    await setup.waitFor(() => setup.captureCharFrame().includes("Search Tasks"))
    await setup.mockInput.typeText("qd")
    await setup.flush()

    expect(quitCalls).toBe(0)
    expect(setup.captureCharFrame()).toContain("Search Tasks")
  })
})
