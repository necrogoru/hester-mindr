import { afterEach, describe, expect, test } from "bun:test"
import { createTestRenderer } from "@opentui/core/testing"
import { TaskService } from "../src/app/task-service.ts"
import { ProjectService } from "../src/app/project-service.ts"
import { ExecutionService } from "../src/app/execution-service.ts"
import { TaskWorkflowService } from "../src/app/task-workflow-service.ts"
import { DiffStatService } from "../src/app/diff-stat-service.ts"
import { NullLogger } from "../src/infrastructure/logging/logger.ts"
import { Board } from "../src/ui/board.ts"
import { FakeAgentAdapter, FakeGitClient, FakeHerdrClient, InMemoryTaskRepository } from "./fakes.ts"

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
    agents: new FakeAgentAdapter(),
    config,
    logger,
  })
  return {
    taskService,
    projectService,
    executionService,
    taskWorkflowService: new TaskWorkflowService(projectService, taskService, executionService),
    diffStatService: new DiffStatService({ repository, git, config, logger }),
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
    expect(lines[row("↑↓ Navigate")]).toContain("D Done")
    expect(lines[row("↑↓ Navigate") + 1]).toContain("r Refresh  ? Help  q Quit")
  })
})
