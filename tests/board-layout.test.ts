import { afterEach, describe, expect, test } from "bun:test"
import { createTestRenderer, KeyCodes } from "@opentui/core/testing"
import { TaskService } from "../src/app/task-service.ts"
import { ProjectService } from "../src/app/project-service.ts"
import { ExecutionService } from "../src/app/execution-service.ts"
import { TaskWorkflowService } from "../src/app/task-workflow-service.ts"
import { DiffStatService } from "../src/app/diff-stat-service.ts"
import { NullLogger } from "../src/infrastructure/logging/logger.ts"
import { Board } from "../src/ui/board.ts"
import type { TaskExecution } from "../src/domain/execution.ts"
import { WORKING_STATUS_FRAMES } from "../src/ui/execution-status.ts"
import {
  createFakeAgentAdapters,
  FakeGitClient,
  FakeHerdrClient,
  FakeTaskImageService,
  InMemoryTaskRepository,
} from "./fakes.ts"

const FIXED_ISO = "2024-01-01T00:00:00.000Z"
const LONG_TITLE = "Is it possible to add colors and improve the UI of the plugin dashboard?"

async function seededServices() {
  const repository = new InMemoryTaskRepository()
  const git = new FakeGitClient()
  const config = { repository: "/repos/shop", baseBranch: "main" }
  const logger = new NullLogger()
  await repository.upsertProject({
    repository: "/repos/shop",
    name: "shop",
    baseBranch: "main",
    createdAt: FIXED_ISO,
  })
  for (const [id, title] of [["TASK-001", LONG_TITLE], ["TASK-002", "Short"]] as const) {
    await repository.upsertTask({
      id,
      repository: "/repos/shop",
      title,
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

function frameLine(frame: string, text: string): string {
  return frame.split("\n").find((line) => line.includes(text)) ?? ""
}

describe("board layout", () => {
  let destroyRenderer: (() => void) | undefined

  afterEach(() => {
    destroyRenderer?.()
    destroyRenderer = undefined
  })

  test("aligns task columns under a header and reflows titles when the terminal resizes", async () => {
    const setup = await createTestRenderer({ width: 70, height: 24 })
    const { renderer } = setup
    destroyRenderer = () => renderer.destroy()
    const board = new Board({ renderer, ...(await seededServices()), onQuit: () => {} })
    renderer.root.add(board)
    board.refresh()
    await setup.flush()

    let frame = setup.captureCharFrame()
    const header = frameLine(frame, "STATUS")
    const long = frameLine(frame, "TASK-001")
    const short = frameLine(frame, "TASK-002")
    expect(header).toContain("ID")
    expect(long).toContain("…")
    expect(long).not.toContain(LONG_TITLE)
    expect(long.indexOf("Pending")).toBe(header.indexOf("STATUS"))
    expect(short.indexOf("Pending")).toBe(header.indexOf("STATUS"))
    expect(frameLine(frame, "shop")).toContain("/repos/shop  2 tasks")

    setup.resize(140, 24)
    await setup.flush()
    frame = setup.captureCharFrame()
    expect(frameLine(frame, "TASK-001")).toContain(LONG_TITLE.slice(0, 59))
    expect(frameLine(frame, "TASK-001").indexOf("Pending")).toBe(frameLine(frame, "STATUS").indexOf("STATUS"))
  })

  test("keeps the header, gaps, status, and full footer visible in a short, narrow terminal", async () => {
    const setup = await createTestRenderer({ width: 92, height: 14 })
    const { renderer } = setup
    destroyRenderer = () => renderer.destroy()
    const board = new Board({ renderer, ...(await seededServices()), onQuit: () => {} })
    renderer.root.add(board)
    board.refresh()
    await setup.flush()

    const lines = setup.captureCharFrame().split("\n")
    const row = (text: string) => lines.findIndex((line) => line.includes(text))
    expect(row("STATUS")).toBe(row("Hester Mindr") + 2)
    expect(row("Ready")).toBeGreaterThan(row("STATUS"))
    expect(row("↑↓ Navigate")).toBe(row("Ready") + 2)
    const footer = [lines[row("↑↓ Navigate")], lines[row("↑↓ Navigate") + 1]].join(" ")
    expect(footer).toContain("gg Top")
    expect(footer).toContain("G Bottom")
    expect(footer).toContain("s Start")
    expect(footer).not.toContain("a Start")
    expect(footer).toContain("D Done")
    expect(footer).toContain("q Quit")
  })

  test("animates the working status glyph on the board", async () => {
    const setup = await createTestRenderer({ width: 90, height: 20 })
    const { renderer } = setup
    const services = await seededServices()
    await services.repository.upsertTask({
      id: "TASK-001",
      repository: "/repos/shop",
      title: LONG_TITLE,
      description: "",
      status: "in_progress",
      createdAt: FIXED_ISO,
      updatedAt: FIXED_ISO,
    })
    const execution: TaskExecution = {
      id: "exec-1",
      repository: "/repos/shop",
      taskId: "TASK-001",
      status: "running",
      branch: "agent/task-001",
      worktreePath: "/repos/shop/.herdr/worktrees/TASK-001",
      workspaceId: "ws-1",
      paneId: "pane-1",
      agent: { kind: "claude", name: "claude-task-001" },
      createdAt: FIXED_ISO,
    }
    await services.repository.upsertExecution(execution)

    const board = new Board({ renderer, ...services, onQuit: () => {} })
    destroyRenderer = () => {
      board.destroy()
      renderer.destroy()
    }
    renderer.root.add(board)
    board.refresh()
    await setup.flush()

    const first = frameLine(setup.captureCharFrame(), "TASK-001")
    expect(WORKING_STATUS_FRAMES.some((frame) => first.includes(frame))).toBe(true)

    let second = first
    const deadline = Date.now() + 1_000
    while (second === first && Date.now() < deadline) {
      await Bun.sleep(50)
      await setup.flush()
      second = frameLine(setup.captureCharFrame(), "TASK-001")
    }

    expect(second).not.toBe(first)
    expect(WORKING_STATUS_FRAMES.some((frame) => second.includes(frame))).toBe(true)
  })

  test("scrolls the list to keep the selected row visible", async () => {
    const setup = await createTestRenderer({ width: 70, height: 16 })
    const { renderer } = setup
    destroyRenderer = () => renderer.destroy()
    const services = await seededServices()
    for (let index = 3; index <= 20; index++) {
      await services.repository.upsertTask({
        id: `TASK-${String(index).padStart(3, "0")}`,
        repository: "/repos/shop",
        title: `Task ${index}`,
        description: "",
        status: "pending",
        createdAt: FIXED_ISO,
        updatedAt: FIXED_ISO,
      })
    }
    const board = new Board({ renderer, ...services, onQuit: () => {} })
    renderer.root.add(board)
    board.refresh()
    await setup.flush()

    const sections = board.findDescendantById("board-sections") as unknown as { scrollTop: number }
    expect(sections.scrollTop).toBe(0)

    await setup.mockInput.pressKeys(Array.from({ length: 15 }, () => KeyCodes.ARROW_DOWN), 0)
    await setup.flush()

    const frame = setup.captureCharFrame()
    expect(sections.scrollTop).toBeGreaterThan(0)
    expect(frame.split("\n").some((line) => line.includes(">") && line.includes("TASK-016"))).toBe(true)

    const scrolled = sections.scrollTop
    await setup.mockInput.pressKeys([KeyCodes.ARROW_UP], 0)
    await setup.flush()
    expect(sections.scrollTop).toBe(scrolled)
    expect(
      setup.captureCharFrame().split("\n").some((line) => line.includes(">") && line.includes("TASK-015")),
    ).toBe(true)
  })
})
