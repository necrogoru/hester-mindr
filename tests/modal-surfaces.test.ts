import { afterEach, describe, expect, test } from "bun:test"
import { createTestRenderer } from "@opentui/core/testing"
import type { CapturedFrame } from "@opentui/core"
import { TaskService } from "../src/app/task-service.ts"
import { ProjectService } from "../src/app/project-service.ts"
import { ExecutionService } from "../src/app/execution-service.ts"
import { TaskWorkflowService } from "../src/app/task-workflow-service.ts"
import { DiffStatService } from "../src/app/diff-stat-service.ts"
import { NullLogger } from "../src/infrastructure/logging/logger.ts"
import { Board } from "../src/ui/board.ts"
import { ConfirmationDialog } from "../src/ui/confirmation-dialog.ts"
import {
  createFakeAgentAdapters,
  FakeGitClient,
  FakeHerdrClient,
  FakeTaskImageService,
  InMemoryTaskRepository,
} from "./fakes.ts"

const FIXED_ISO = "2024-01-01T00:00:00.000Z"
const REPOSITORY = "/repos/shop"

async function seededServices() {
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
  await repository.upsertTask({
    id: "TASK-001",
    repository: REPOSITORY,
    title: "First task",
    description: "",
    status: "pending",
    createdAt: FIXED_ISO,
    updatedAt: FIXED_ISO,
  })
  const projectService = new ProjectService(repository, git, config)
  const taskService = new TaskService(repository)
  const executionService = new ExecutionService({
    repository,
    git,
    herdr: new FakeHerdrClient(),
    agents: createFakeAgentAdapters().registry,
    config,
    logger,
  })
  return {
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

/** Background of the cell that paints `text`, or undefined when the frame never renders it. */
function backgroundAt(frame: CapturedFrame, text: string): number[] | undefined {
  for (const line of frame.lines) {
    const span = line.spans.find((candidate) => candidate.text.includes(text))
    if (span) return span.bg.toInts()
  }
  return undefined
}

describe("modal surfaces", () => {
  let destroyRenderer: (() => void) | undefined

  afterEach(() => {
    destroyRenderer?.()
    destroyRenderer = undefined
  })

  test("the help modal paints an opaque surface behind the shortcut list", async () => {
    const setup = await createTestRenderer({ width: 90, height: 34 })
    destroyRenderer = () => setup.renderer.destroy()
    const board = new Board({ renderer: setup.renderer, ...(await seededServices()), onQuit: () => {} })
    setup.renderer.root.add(board)
    board.refresh()
    await setup.flush()

    await setup.mockInput.pressKey("?")
    await setup.waitFor(() => setup.captureCharFrame().includes("previous task"))

    const frame = setup.captureSpans()
    for (const text of ["Help", "Keyboard", "previous task", "mark done"]) {
      const background = backgroundAt(frame, text)
      expect(background).toBeDefined()
      expect(background?.[3]).toBeGreaterThan(0)
    }
  })

  test("the confirmation prompt paints an opaque surface over the board", async () => {
    const setup = await createTestRenderer({ width: 80, height: 20 })
    destroyRenderer = () => setup.renderer.destroy()
    const confirm = new ConfirmationDialog(setup.renderer)
    setup.renderer.root.add(confirm)
    void confirm.open("Delete TASK-001?")

    await setup.waitFor(() => setup.captureCharFrame().includes("Delete TASK-001?"))

    const frame = setup.captureSpans()
    for (const text of ["Confirm", "Delete TASK-001?", "Esc cancel"]) {
      const background = backgroundAt(frame, text)
      expect(background).toBeDefined()
      expect(background?.[3]).toBeGreaterThan(0)
    }
  })
})
