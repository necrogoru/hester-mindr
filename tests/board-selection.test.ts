import { afterEach, describe, expect, test } from "bun:test"
import { createTestRenderer, KeyCodes } from "@opentui/core/testing"
import { TaskService } from "../src/app/task-service.ts"
import { ProjectService } from "../src/app/project-service.ts"
import { ExecutionService } from "../src/app/execution-service.ts"
import { TaskWorkflowService } from "../src/app/task-workflow-service.ts"
import { DiffStatService } from "../src/app/diff-stat-service.ts"
import { NullLogger } from "../src/infrastructure/logging/logger.ts"
import { Board } from "../src/ui/board.ts"
import { FakeAgentAdapter, FakeGitClient, FakeHerdrClient, InMemoryTaskRepository } from "./fakes.ts"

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
      updatedAt: FIXED_ISO,
    })
  }
  const taskService = new TaskService(repository)
  const projectService = new ProjectService(repository, git, config)
  const executionService = new ExecutionService({
    repository,
    git,
    herdr: new FakeHerdrClient(),
    agents: new FakeAgentAdapter(),
    config,
    logger,
  })
  return {
    repository,
    git,
    taskService,
    projectService,
    executionService,
    taskWorkflowService: new TaskWorkflowService(projectService, taskService, executionService),
    diffStatService: new DiffStatService({ repository, git, config, logger }),
    clipboard: { copy: async () => false },
    logger,
  }
}

function selectedTaskId(frame: string): string | undefined {
  const line = frame.split("\n").find((candidate) => />\s*[○●Ⅱ×✓]/.test(candidate))
  return /TASK-\d{3}/.exec(line ?? "")?.[0]
}

function listedTaskIds(frame: string, marker: string): string[] {
  return frame
    .split("\n")
    .filter((line) => line.includes(marker))
    .map((line) => /TASK-\d{3}/.exec(line)?.[0])
    .filter((id): id is string => id !== undefined)
}

describe("board selection", () => {
  let destroyRenderer: (() => void) | undefined

  afterEach(() => {
    destroyRenderer?.()
    destroyRenderer = undefined
  })

  test("gg jumps to the first task and G jumps to the last", async () => {
    const setup = await createTestRenderer({ width: 90, height: 24 })
    const { renderer } = setup
    destroyRenderer = () => renderer.destroy()
    const board = new Board({ renderer, ...(await seededServices(12)), onQuit: () => {} })
    renderer.root.add(board)
    board.refresh()
    await setup.flush()
    expect(selectedTaskId(setup.captureCharFrame())).toBe("TASK-001")

    await setup.mockInput.pressKeys([KeyCodes.ARROW_DOWN, KeyCodes.ARROW_DOWN, KeyCodes.ARROW_DOWN])
    await setup.flush()
    expect(selectedTaskId(setup.captureCharFrame())).toBe("TASK-004")

    await setup.mockInput.pressKeys(["g", "g"])
    await setup.flush()
    expect(selectedTaskId(setup.captureCharFrame())).toBe("TASK-001")

    // A `g` that is not followed by another `g` must not jump anywhere.
    await setup.mockInput.pressKeys(["g", KeyCodes.ARROW_DOWN])
    await setup.flush()
    expect(selectedTaskId(setup.captureCharFrame())).toBe("TASK-002")

    await setup.mockInput.pressKey("G")
    await setup.flush()
    expect(selectedTaskId(setup.captureCharFrame())).toBe("TASK-012")
  })

  test("marking done sends the task to the end and keeps the cursor on the next task", async () => {
    const setup = await createTestRenderer({ width: 90, height: 24 })
    const { renderer } = setup
    destroyRenderer = () => renderer.destroy()
    const board = new Board({ renderer, ...(await seededServices(4)), onQuit: () => {} })
    renderer.root.add(board)
    board.refresh()
    await setup.flush()

    await setup.mockInput.pressKeys([KeyCodes.ARROW_DOWN, KeyCodes.ARROW_DOWN])
    await setup.flush()
    expect(selectedTaskId(setup.captureCharFrame())).toBe("TASK-003")

    await setup.mockInput.pressKey("D")
    await setup.waitFor(() => setup.captureCharFrame().includes("Marked TASK-003 done."))
    await setup.flush()

    const frame = setup.captureCharFrame()
    expect(listedTaskIds(frame, "○")).toEqual(["TASK-001", "TASK-002", "TASK-004"])
    expect(listedTaskIds(frame, "✓")).toEqual(["TASK-003"])
    expect(selectedTaskId(frame)).toBe("TASK-004")
  })

  test("focuses the task created from the new-task form", async () => {
    const setup = await createTestRenderer({ width: 90, height: 24 })
    const { renderer } = setup
    destroyRenderer = () => renderer.destroy()
    const services = await seededServices(2)
    services.git.resolveRepositoryRootResult = REPOSITORY
    const board = new Board({
      renderer,
      repositoryContext: REPOSITORY,
      ...services,
      onQuit: () => {},
    })
    renderer.root.add(board)
    board.refresh()
    await setup.flush()
    expect(selectedTaskId(setup.captureCharFrame())).toBe("TASK-001")

    await setup.mockInput.pressKey("n")
    await setup.waitFor(() => setup.captureCharFrame().includes("Choose a registered project"))
    await setup.mockInput.pressKey(KeyCodes.RETURN)
    await setup.waitFor(() => setup.captureCharFrame().includes("Title"))
    await setup.flush()

    await setup.mockInput.typeText("Fresh task")
    await setup.mockInput.pressKey("s", { ctrl: true })
    await setup.waitFor(() => setup.captureCharFrame().includes("TASK-003"))
    await setup.flush()

    const frame = setup.captureCharFrame()
    expect(frame).toContain("Fresh task")
    expect(selectedTaskId(frame)).toBe("TASK-003")
  })
})
