import { afterEach, describe, expect, test } from "bun:test"
import { createTestRenderer, KeyCodes } from "@opentui/core/testing"
import { TaskService } from "../src/app/task-service.ts"
import { ProjectService } from "../src/app/project-service.ts"
import { ExecutionService } from "../src/app/execution-service.ts"
import { TaskWorkflowService } from "../src/app/task-workflow-service.ts"
import { DiffStatService } from "../src/app/diff-stat-service.ts"
import { NullLogger } from "../src/infrastructure/logging/logger.ts"
import { Board } from "../src/ui/board.ts"
import type { AgentKind } from "../src/domain/agent.ts"
import {
  createFakeAgentAdapters,
  FakeGitClient,
  FakeHerdrClient,
  FakeTaskImageService,
  InMemoryTaskRepository,
} from "./fakes.ts"

const FIXED_ISO = "2024-01-01T00:00:00.000Z"
const REPOSITORY = "/repos/shop"

async function seededServices(taskCount: number, harness?: AgentKind) {
  const repository = new InMemoryTaskRepository()
  const git = new FakeGitClient()
  const herdr = new FakeHerdrClient()
  const agents = createFakeAgentAdapters()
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
      harness,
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
    herdr,
    agents: agents.registry,
    config,
    logger,
  })
  return {
    repository,
    git,
    herdr,
    agents,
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

async function twoProjectServices() {
  const repository = new InMemoryTaskRepository()
  const git = new FakeGitClient()
  const config = { repository: "/repos/api", baseBranch: "main" }
  const logger = new NullLogger()
  for (const [path, name] of [["/repos/api", "api"], ["/repos/shop", "shop"]] as const) {
    await repository.upsertProject({
      repository: path,
      name,
      baseBranch: "main",
      createdAt: FIXED_ISO,
    })
  }
  for (const [path, id, title, status] of [
    ["/repos/api", "TASK-001", "Api pending", "pending"],
    ["/repos/api", "TASK-002", "Api done", "done"],
    ["/repos/shop", "TASK-003", "Shop pending", "pending"],
    ["/repos/shop", "TASK-004", "Shop done", "done"],
  ] as const) {
    await repository.upsertTask({
      id,
      repository: path,
      title,
      description: "",
      status,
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
    agents: createFakeAgentAdapters().registry,
    config,
    logger,
  })
  return {
    repository,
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

  test("navigates to an empty project and keeps its focus on refresh", async () => {
    const setup = await createTestRenderer({ width: 90, height: 24 })
    const { renderer } = setup
    destroyRenderer = () => renderer.destroy()
    const services = await seededServices(1)
    await services.repository.upsertProject({
      repository: "/repos/zoo", name: "zoo", baseBranch: "main", createdAt: FIXED_ISO,
    })
    const board = new Board({ renderer, ...services, onQuit: () => {} })
    renderer.root.add(board)
    board.refresh()
    await setup.flush()

    await setup.mockInput.pressKey(KeyCodes.ARROW_DOWN)
    await setup.flush()
    expect(setup.captureCharFrame()).toMatch(/>\s+No tasks match the filters/)
    board.refresh()
    await setup.flush()
    expect(setup.captureCharFrame()).toMatch(/>\s+No tasks match the filters/)

    await setup.mockInput.pressKey(KeyCodes.ARROW_UP)
    await setup.flush()
    expect(selectedTaskId(setup.captureCharFrame())).toBe("TASK-001")
  })

  test("copies text selected with the mouse when the drag ends", async () => {
    const setup = await createTestRenderer({ width: 90, height: 24 })
    destroyRenderer = () => setup.renderer.destroy()
    const services = await seededServices(1)
    const copied: string[] = []
    const board = new Board({
      renderer: setup.renderer, ...services,
      clipboard: { copy: async (text) => { copied.push(text); return true } },
      onQuit: () => {},
    })
    setup.renderer.root.add(board)
    board.refresh()
    await setup.flush()
    const lines = setup.captureCharFrame().split("\n")
    const y = lines.findIndex((line) => line.includes("Task 1"))
    const x = lines[y]?.indexOf("Task 1") ?? -1
    expect(x).toBeGreaterThan(0)
    await setup.mockMouse.click(x, y)
    expect(copied).toEqual([])
    await setup.mockMouse.drag(x, y, x + 6, y)
    await setup.flush()
    expect(copied).toEqual(["Task 1"])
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

  test("go jumps to the first task of the project under the cursor", async () => {
    const setup = await createTestRenderer({ width: 90, height: 24 })
    const { renderer } = setup
    destroyRenderer = () => renderer.destroy()
    const board = new Board({ renderer, ...(await twoProjectServices()), onQuit: () => {} })
    renderer.root.add(board)
    board.refresh()
    await setup.flush()
    expect(selectedTaskId(setup.captureCharFrame())).toBe("TASK-001")

    await setup.mockInput.pressKeys(["f", "a", "q"])
    await setup.flush()
    await setup.mockInput.pressKeys([
      KeyCodes.ARROW_DOWN,
      KeyCodes.ARROW_DOWN,
      KeyCodes.ARROW_DOWN,
    ])
    await setup.flush()
    expect(selectedTaskId(setup.captureCharFrame())).toBe("TASK-004")

    await setup.mockInput.pressKeys(["g", "o"])
    await setup.flush()
    expect(selectedTaskId(setup.captureCharFrame())).toBe("TASK-003")

    // A bare `o` is not a shortcut and must leave the cursor alone.
    await setup.mockInput.pressKey("o")
    await setup.flush()
    expect(selectedTaskId(setup.captureCharFrame())).toBe("TASK-003")

    await setup.mockInput.pressKey(KeyCodes.ARROW_UP)
    await setup.flush()
    expect(selectedTaskId(setup.captureCharFrame())).toBe("TASK-002")
    await setup.mockInput.pressKeys(["g", "o"])
    await setup.flush()
    expect(selectedTaskId(setup.captureCharFrame())).toBe("TASK-001")
  })

  test("filters hide statuses and projects without a transparent dialog", async () => {
    const setup = await createTestRenderer({ width: 100, height: 30 })
    const { renderer } = setup
    destroyRenderer = () => renderer.destroy()
    const board = new Board({ renderer, ...(await twoProjectServices()), onQuit: () => {} })
    renderer.root.add(board)
    board.refresh()
    await setup.flush()

    await setup.mockInput.pressKey("f")
    await setup.waitFor(() => setup.captureCharFrame().includes("Filters"))
    await setup.flush()

    let frame = setup.captureCharFrame()
    expect(frame).toContain("[x] Pending")
    expect(frame).toContain("[ ] Done")
    expect(frame).toContain("api")
    expect(frame).toContain("shop")

    const dialog = board.findDescendantById("task-filter") as unknown as {
      backgroundColor: { toInts(): number[] }
      visible: boolean
      handleKey(key: { name: string }): boolean
    }
    expect(dialog.visible).toBe(true)
    expect(dialog.backgroundColor.toInts()).toEqual([40, 42, 54, 255])

    // Status order is Pending, In Progress, On Hold, Cancelled, Done.
    await setup.mockInput.pressKeys(Array.from({ length: 4 }, () => KeyCodes.ARROW_DOWN))
    await setup.mockInput.pressKey(" ")
    await setup.flush()
    expect(setup.captureCharFrame()).toContain("[x] Done")
    await setup.mockInput.pressKey("q")
    await setup.waitFor(() => setup.captureCharFrame().includes("TASK-004"))
    expect(setup.captureCharFrame()).toContain("TASK-002")

    await setup.mockInput.pressKey("f")
    await setup.waitFor(() => setup.captureCharFrame().includes("Filters"))
    await setup.mockInput.pressKeys(Array.from({ length: 4 }, () => KeyCodes.ARROW_DOWN))
    await setup.mockInput.pressKey(" ")
    await setup.flush()
    expect(setup.captureCharFrame()).toContain("[ ] Done")

    await setup.mockInput.pressKey("q")
    await setup.waitFor(() => setup.captureCharFrame().includes("Filters: showing 2 of 4 tasks."))
    await setup.flush()

    frame = setup.captureCharFrame()
    expect(frame).toContain("TASK-001")
    expect(frame).toContain("TASK-003")
    expect(frame).not.toContain("TASK-002")
    expect(frame).not.toContain("TASK-004")
    expect(frame).toContain("[filtered: 2 of 4 tasks]")

    // The project filter starts at the first project, and hides just that project.
    await setup.mockInput.pressKey("f")
    await setup.waitFor(() => setup.captureCharFrame().includes("Filters"))
    await setup.mockInput.pressKeys(Array.from({ length: 5 }, () => KeyCodes.ARROW_DOWN))
    await setup.mockInput.pressKey(" ")
    await setup.flush()
    expect(setup.captureCharFrame()).toContain("[ ] api")
    // Escape closes the dialog and keeps the applied filters.
    expect(dialog.handleKey({ name: "escape" })).toBe(true)
    await setup.waitFor(() => setup.captureCharFrame().includes("Filters: showing 1 of 4 tasks."))
    await setup.flush()

    frame = setup.captureCharFrame()
    expect(frame).toContain("TASK-003")
    expect(frame).not.toContain("TASK-001")
    expect(frame).not.toContain("api  /repos/api")
  })

  test("marking done hides the task and keeps the cursor on the next task", async () => {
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
    expect(listedTaskIds(frame, "✓")).toEqual([])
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
    await setup.waitFor(() => setup.captureCharFrame().includes("Title"))
    await setup.flush()

    await setup.mockInput.typeText("Fresh task")
    await setup.mockInput.pressKey("s", { ctrl: true })
    await setup.waitFor(() => setup.captureCharFrame().includes("TASK-003"))
    await setup.flush()

    const frame = setup.captureCharFrame()
    expect(frame).toContain("Fresh task")
    expect(frame).toContain("Created TASK-003 with Claude. Press s to start it.")
    expect(selectedTaskId(frame)).toBe("TASK-003")
    expect(services.git.createWorktreeCalls).toHaveLength(0)
  })

  test("creates a task in the selected empty project", async () => {
    const setup = await createTestRenderer({ width: 90, height: 24 })
    const { renderer } = setup
    destroyRenderer = () => renderer.destroy()
    const services = await seededServices(1)
    await services.repository.upsertProject({
      repository: "/repos/zoo", name: "zoo", baseBranch: "main", createdAt: FIXED_ISO,
    })
    services.git.resolveRepositoryRootResult = "/repos/zoo"
    const board = new Board({ renderer, ...services, onQuit: () => {} })
    renderer.root.add(board)
    board.refresh()
    await setup.flush()
    await setup.mockInput.pressKey(KeyCodes.ARROW_DOWN)
    await setup.mockInput.pressKey("n")
    await setup.waitFor(() => setup.captureCharFrame().includes("New Task · zoo"))
    await setup.mockInput.typeText("Zoo task")
    await setup.mockInput.pressKey("s", { ctrl: true })
    await setup.waitFor(() => setup.captureCharFrame().includes("Zoo task"))
    expect(services.taskService.listTasks().find((task) => task.title === "Zoo task")?.repository).toBe("/repos/zoo")
  })

  test("registers a project with uppercase N without creating a task", async () => {
    const setup = await createTestRenderer({ width: 90, height: 24 })
    const { renderer } = setup
    destroyRenderer = () => renderer.destroy()
    const services = await seededServices(0)
    services.git.resolveRepositoryRootResult = "/repos/zoo"
    const board = new Board({ renderer, ...services, onQuit: () => {} })
    renderer.root.add(board)
    board.refresh()
    await setup.flush()
    await setup.mockInput.pressKey("N")
    await setup.waitFor(() => setup.captureCharFrame().includes("Repository directory"))
    await setup.mockInput.typeText("/repos/zoo")
    await setup.mockInput.pressKey(KeyCodes.RETURN)
    await setup.waitFor(() => setup.captureCharFrame().includes("zoo  /repos/zoo"))
    expect(services.projectService.getProject("/repos/zoo")).toBeDefined()
    expect(services.taskService.listTasks()).toHaveLength(0)
  })

  test("rejects an invalid project path without creating a project", async () => {
    const setup = await createTestRenderer({ width: 90, height: 24 })
    destroyRenderer = () => setup.renderer.destroy()
    const services = await seededServices(0)
    services.git.resolveRepositoryRootResult = undefined
    const board = new Board({ renderer: setup.renderer, ...services, onQuit: () => {} })
    setup.renderer.root.add(board)
    board.refresh()
    await setup.flush()
    await setup.mockInput.pressKey("N")
    await setup.waitFor(() => setup.captureCharFrame().includes("Repository directory"))
    await setup.mockInput.typeText("/not-a-repo")
    await setup.mockInput.pressKey(KeyCodes.RETURN)
    await setup.waitFor(() => setup.captureCharFrame().includes("is not inside a Git repository"))
    expect(services.projectService.listProjects()).toHaveLength(1)
  })

  test("starts the selected task only with s, using the harness recorded on it", async () => {
    const setup = await createTestRenderer({ width: 90, height: 24 })
    const { renderer } = setup
    destroyRenderer = () => renderer.destroy()
    const services = await seededServices(2, "codex")
    const board = new Board({ renderer, ...services, onQuit: () => {} })
    renderer.root.add(board)
    board.refresh()
    await setup.flush()
    expect(selectedTaskId(setup.captureCharFrame())).toBe("TASK-001")

    await setup.mockInput.pressKey("a")
    await setup.flush()
    expect(services.git.createWorktreeCalls).toHaveLength(0)
    expect(services.herdr.createWorkspaceCalls).toHaveLength(0)
    expect(services.agents.byKind.codex.startCalls).toHaveLength(0)

    await setup.mockInput.pressKey("s")
    await setup.waitFor(() => setup.captureCharFrame().includes("Started TASK-001."))
    await setup.flush()

    expect(services.git.createWorktreeCalls).toHaveLength(1)
    expect(services.agents.byKind.codex.startCalls).toHaveLength(1)
    expect(services.agents.byKind.claude.startCalls).toHaveLength(0)
  })
})
