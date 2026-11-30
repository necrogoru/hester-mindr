import { describe, expect, test } from "bun:test"
import { ProjectService } from "../src/app/project-service.ts"
import { TaskService } from "../src/app/task-service.ts"
import { DiffStatService } from "../src/app/diff-stat-service.ts"
import { NullLogger } from "../src/infrastructure/logging/logger.ts"
import { TaskListView, displayPath, fitText } from "../src/ui/task-list.ts"
import { filterWithHiddenRepository, filterWithHiddenStatus, NO_TASK_FILTER } from "../src/ui/task-filter.ts"
import { taskStatusColor } from "../src/ui/task-status.ts"
import {
  WORKING_STATUS_FRAMES,
  executionStatusGlyph,
} from "../src/ui/execution-status.ts"
import type { TaskExecution } from "../src/domain/execution.ts"
import type { TaskStatus } from "../src/domain/task.ts"
import { FakeGitClient, InMemoryTaskRepository } from "./fakes.ts"

const FIXED_ISO = "2024-01-01T00:00:00.000Z"
const HOME = "/home/dev"

type SeedTask = {
  id: string
  title: string
  status: TaskStatus
  run?: TaskExecution["status"]
  updatedAt?: string
}

async function boardView(repositoryPath: string, seeds: readonly SeedTask[]) {
  const repository = new InMemoryTaskRepository()
  const git = new FakeGitClient()
  const taskService = new TaskService(repository)
  const projectService = new ProjectService(repository, git, { baseBranch: "main" })
  const diffStatService = new DiffStatService({
    repository,
    git,
    config: { baseBranch: "main" },
    logger: new NullLogger(),
  })
  await repository.upsertProject({
    repository: repositoryPath,
    name: "shop",
    baseBranch: "main",
    createdAt: FIXED_ISO,
  })
  for (const seed of seeds) {
    await repository.upsertTask({
      id: seed.id,
      repository: repositoryPath,
      title: seed.title,
      description: "",
      status: seed.status,
      createdAt: FIXED_ISO,
      updatedAt: seed.updatedAt ?? FIXED_ISO,
    })
    if (seed.run) await repository.upsertExecution(execution(repositoryPath, seed.id, seed.run))
  }
  const view = new TaskListView(taskService, projectService, diffStatService, HOME)
  view.setFilter(NO_TASK_FILTER)
  return { view, git, repository, taskService, diffStatService }
}

function rowFor(view: TaskListView, id: string) {
  const row = view.getRows().find((candidate) => candidate.task.id === id)
  if (!row) throw new Error(`missing row ${id}`)
  return row
}

async function twoProjectView() {
  const repository = new InMemoryTaskRepository()
  const taskService = new TaskService(repository)
  const projectService = new ProjectService(repository, new FakeGitClient(), { baseBranch: "main" })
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
  const view = new TaskListView(taskService, projectService, undefined, HOME)
  view.setFilter(NO_TASK_FILTER)
  return { view, repository }
}

function execution(repository: string, taskId: string, status: TaskExecution["status"]): TaskExecution {
  return {
    id: `exec-${repository.slice(-1)}-${taskId}`,
    repository,
    taskId,
    status,
    branch: `agent/${taskId.toLowerCase()}`,
    worktreePath: `${repository}/.herdr/worktrees/${taskId}`,
    workspaceId: `ws-${repository.slice(-1)}`,
    paneId: `pane-${repository.slice(-1)}`,
    agent: { kind: "claude", name: `claude-${repository.slice(-1)}-${taskId.toLowerCase()}` },
    createdAt: FIXED_ISO,
  }
}

describe("TaskListView", () => {
  test("assigns distinct semantic colors to task statuses", () => {
    expect({
      pending: taskStatusColor("pending"),
      inProgress: taskStatusColor("in_progress"),
      onHold: taskStatusColor("on_hold"),
      cancelled: taskStatusColor("cancelled"),
      done: taskStatusColor("done"),
    }).toEqual({
      pending: "#cbd5e1",
      inProgress: "#60a5fa",
      onHold: "#facc15",
      cancelled: "#888888",
      done: "#4ade80",
    })
  })

  test("aligns every column regardless of title length", async () => {
    const { view } = await boardView("/repos/shop", [
      { id: "TASK-001", title: "Short", status: "in_progress", run: "running" },
      { id: "TASK-002", title: "A much longer task title than the first", status: "done", run: "failed" },
      { id: "TASK-003", title: "No execution yet", status: "pending" },
    ])
    view.refresh()

    const header = view.columnHeader()
    const lines = ["TASK-001", "TASK-002", "TASK-003"].map((id) => view.line(rowFor(view, id)))
    const statusColumn = header.indexOf("STATUS")
    const runColumn = header.indexOf("RUN")
    expect(lines.map((line) => line.indexOf("TASK-0"))).toEqual([4, 4, 4])
    expect(header.indexOf("ID")).toBe(4)
    expect(lines[0]?.slice(statusColumn)).toStartWith(
      `In Progress  claude  ${executionStatusGlyph("running")}`,
    )
    expect(lines[1]?.slice(statusColumn)).toStartWith(
      `Done         claude  ${executionStatusGlyph("failed")}`,
    )
    expect(lines[2]?.slice(statusColumn).trimEnd()).toBe("Pending")
    expect(lines[0]?.slice(runColumn)).toStartWith(executionStatusGlyph("running"))
    expect(view.columns().run).toBe("RUN".length)
    expect(new Set(lines.map((line) => Bun.stringWidth(line))).size).toBe(1)
  })

  test("animates the running glyph without changing the refresh signature", async () => {
    const { view } = await boardView("/repos/shop", [
      { id: "TASK-001", title: "Running", status: "in_progress", run: "running" },
      { id: "TASK-002", title: "Blocked", status: "in_progress", run: "blocked" },
    ])
    view.refresh()
    const running = rowFor(view, "TASK-001")
    const blocked = rowFor(view, "TASK-002")
    const signature = view.signature()
    const blockedLine = view.line(blocked)

    expect(view.hasAnimatedRows()).toBe(true)
    expect(view.line(running)).toContain(WORKING_STATUS_FRAMES[0] as string)
    expect(
      view
        .styledLine(running)
        .chunks.find((chunk) => chunk.text.includes(WORKING_STATUS_FRAMES[0] as string))?.fg?.toInts(),
    ).toEqual([137, 180, 250, 255])
    expect(
      view
        .styledLine(blocked)
        .chunks.find((chunk) => chunk.text.includes(executionStatusGlyph("blocked")))?.fg?.toInts(),
    ).toEqual([243, 139, 168, 255])

    view.setAnimationFrame(1)

    expect(view.line(running)).toContain(WORKING_STATUS_FRAMES[1] as string)
    expect(view.line(blocked)).toBe(blockedLine)
    expect(view.signature()).toBe(signature)
  })

  test("does not animate when no execution is working", async () => {
    const { view } = await boardView("/repos/shop", [
      { id: "TASK-001", title: "Blocked", status: "in_progress", run: "blocked" },
      { id: "TASK-002", title: "Idle", status: "in_progress", run: "idle" },
      { id: "TASK-003", title: "Done", status: "in_progress", run: "done" },
      { id: "TASK-004", title: "Failed", status: "in_progress", run: "failed" },
    ])
    view.refresh()

    expect(view.hasAnimatedRows()).toBe(false)
  })

  test("truncates long titles so rows fit the available width", async () => {
    const title = "Is it possible to add colors and improve the UI of the plugin dashboard?"
    const { view } = await boardView("/repos/shop", [
      { id: "TASK-001", title, status: "done", run: "failed" },
      { id: "TASK-002", title: "Short", status: "pending" },
    ])
    view.refresh()
    view.setWidth(80)
    view.refresh()

    const line = view.line(rowFor(view, "TASK-001"))
    expect(Bun.stringWidth(line)).toBe(80)
    expect(line).toContain("…  Done")
    expect(line).not.toContain(title)
    expect(Bun.stringWidth(view.line(rowFor(view, "TASK-002")))).toBe(80)
    expect(view.columns().title).toBeGreaterThanOrEqual(20)
    expect(view.columns().title).toBeLessThan(title.length)
  })

  test("caps the title column on wide terminals and never shrinks it below a readable width", async () => {
    const { view } = await boardView("/repos/shop", [
      { id: "TASK-001", title: "x".repeat(120), status: "pending" },
    ])
    view.refresh()
    view.setWidth(300)
    expect(view.columns().title).toBe(60)
    view.setWidth(30)
    expect(view.columns().title).toBe(20)
  })

  test("right-aligns diff counts so the blocks line up", async () => {
    const { view, git, diffStatService } = await boardView("/repos/shop", [
      { id: "TASK-001", title: "Small change", status: "in_progress", run: "running" },
      { id: "TASK-002", title: "Big change", status: "in_progress", run: "running" },
    ])
    git.diffStats.set("/repos/shop/.herdr/worktrees/TASK-001", { files: 1, newFiles: 0, insertions: 3, deletions: 0 })
    git.diffStats.set("/repos/shop/.herdr/worktrees/TASK-002", { files: 9, newFiles: 2, insertions: 2048, deletions: 68 })
    await diffStatService.refreshAll()
    view.refresh()

    const small = view.line(rowFor(view, "TASK-001"))
    const big = view.line(rowFor(view, "TASK-002"))
    expect(small.endsWith("    +3  -0 ■■■■■")).toBe(true)
    expect(big.endsWith("+2,048 -68 ■■■■■")).toBe(true)
  })

  test("marks the selected row with a cursor and a full-width background", async () => {
    const { view } = await boardView("/repos/shop", [
      { id: "TASK-001", title: "First", status: "in_progress", run: "running" },
      { id: "TASK-002", title: "Second", status: "pending" },
    ])
    view.refresh()
    view.setWidth(70)
    // Pending sorts before In Progress, so the in-progress task is the second row.
    expect(view.move(1)).toBe(true)

    const selected = view.styledLine(rowFor(view, "TASK-001")).chunks
    const other = view.styledLine(rowFor(view, "TASK-002")).chunks
    expect(selected.map((chunk) => chunk.text).join("")).toStartWith("> ● TASK-001")
    expect(Bun.stringWidth(selected.map((chunk) => chunk.text).join(""))).toBe(70)
    expect(selected.every((chunk) => chunk.bg !== undefined)).toBe(true)
    expect(other.map((chunk) => chunk.text).join("")).toStartWith("  ○ TASK-002")
    expect(other.some((chunk) => chunk.bg !== undefined)).toBe(false)
    expect(selected.find((chunk) => chunk.text === "●")?.fg?.toInts()).toEqual([96, 165, 250, 255])
    expect(selected.find((chunk) => chunk.text.includes("In Progress"))?.fg?.toInts()).toEqual([
      96,
      165,
      250,
      255,
    ])
  })

  test("shows project name, home-relative path, task count, and availability", async () => {
    const { view } = await boardView(`${HOME}/code/shop`, [
      { id: "TASK-001", title: "Only task", status: "pending" },
    ])
    view.refresh(new Map([[`${HOME}/code/shop`, false]]))

    const group = view.getProjectGroups()[0]
    expect(group && view.styledProjectHeader(group).chunks.map((chunk) => chunk.text).join("")).toBe(
      "shop  ~/code/shop  1 task  [unavailable]",
    )
  })

  test("re-renders when the available width changes", async () => {
    const { view } = await boardView("/repos/shop", [
      { id: "TASK-001", title: "Only task", status: "pending" },
    ])
    view.refresh()
    view.setWidth(100)
    const before = view.signature()
    view.setWidth(120)
    expect(view.signature()).not.toBe(before)
  })

  test("keeps the selection on the task itself when a refresh moves it", async () => {
    const { view, taskService } = await boardView("/repos/shop", [
      { id: "TASK-001", title: "First", status: "pending" },
      { id: "TASK-002", title: "Second", status: "pending" },
    ])
    view.refresh()
    expect(view.getSelectedTask()?.id).toBe("TASK-001")

    await taskService.markDone("/repos/shop", "TASK-001")
    view.refresh()

    expect(view.getRows().map((row) => row.task.id)).toEqual(["TASK-002", "TASK-001"])
    expect(view.getSelectedTask()?.id).toBe("TASK-001")
  })

  test("focuses a task the refresh just added instead of keeping the old selection", async () => {
    const { view, repository } = await boardView("/repos/shop", [
      { id: "TASK-001", title: "Existing", status: "pending" },
    ])
    view.refresh()
    await repository.upsertTask({
      id: "TASK-002",
      repository: "/repos/shop",
      title: "Brand new",
      description: "",
      status: "pending",
      createdAt: FIXED_ISO,
      updatedAt: FIXED_ISO,
    })

    view.refresh(undefined, { task: { repository: "/repos/shop", id: "TASK-002" } })

    expect(view.getSelectedTask()?.id).toBe("TASK-002")
    expect(view.getSelectedIndex()).toBe(1)
  })

  test("keeps a row index on request so the ended task does not drag the cursor down", async () => {
    const { view, taskService } = await boardView("/repos/shop", [
      { id: "TASK-001", title: "First", status: "pending" },
      { id: "TASK-002", title: "Second", status: "pending" },
      { id: "TASK-003", title: "Third", status: "pending" },
    ])
    view.refresh()
    expect(view.move(1)).toBe(true)
    expect(view.getSelectedTask()?.id).toBe("TASK-002")

    await taskService.markDone("/repos/shop", "TASK-002")
    view.refresh(undefined, { index: 1 })

    expect(view.getRows().map((row) => row.task.id)).toEqual([
      "TASK-001",
      "TASK-003",
      "TASK-002",
    ])
    expect(view.getSelectedTask()?.id).toBe("TASK-003")
  })

  test("selects by index and clamps it to the rows on the board", async () => {
    const { view } = await boardView("/repos/shop", [
      { id: "TASK-001", title: "First", status: "pending" },
      { id: "TASK-002", title: "Second", status: "pending" },
    ])
    view.refresh()

    expect(view.selectIndex(1)).toBe(true)
    expect(view.getSelectedTask()?.id).toBe("TASK-002")
    expect(view.selectIndex(1)).toBe(false)
    expect(view.selectIndex(99)).toBe(false)
    expect(view.getSelectedTask()?.id).toBe("TASK-002")
    expect(view.selectIndex(-5)).toBe(true)
    expect(view.getSelectedTask()?.id).toBe("TASK-001")
  })

  test("groups projects and keeps duplicate task IDs and agent state project-scoped", async () => {
    const repository = new InMemoryTaskRepository()
    const taskService = new TaskService(repository, () => new Date(FIXED_ISO))
    const projectService = new ProjectService(repository, new FakeGitClient(), {
      baseBranch: "main",
    })
    const shop = {
      repository: "/repos/shop",
      name: "shop",
      baseBranch: "main",
      createdAt: FIXED_ISO,
    }
    const api = {
      repository: "/repos/api",
      name: "api",
      baseBranch: "main",
      createdAt: FIXED_ISO,
    }
    await repository.upsertProject(shop)
    await repository.upsertProject(api)
    await repository.upsertTask({
      id: "TASK-001",
      repository: shop.repository,
      title: "Wait for review",
      description: "",
      status: "on_hold",
      resumeStatus: "in_progress",
      createdAt: FIXED_ISO,
      updatedAt: FIXED_ISO,
    })
    await repository.upsertTask({
      id: "TASK-001",
      repository: api.repository,
      title: "Add endpoint",
      description: "",
      status: "in_progress",
      createdAt: FIXED_ISO,
      updatedAt: FIXED_ISO,
    })
    await repository.upsertExecution(execution(shop.repository, "TASK-001", "blocked"))
    await repository.upsertExecution(execution(api.repository, "TASK-001", "running"))

    const view = new TaskListView(taskService, projectService)
    view.refresh(new Map([[shop.repository, true], [api.repository, true]]))

    expect(view.getProjectGroups().map((group) => group.repository)).toEqual([
      api.repository,
      shop.repository,
    ])
    const rows = view.getRows()
    expect(rows).toHaveLength(2)
    expect(rows[0]?.task.id).toBe("TASK-001")
    expect(rows[1]?.task.id).toBe("TASK-001")
    expect(rows[0]?.key).not.toBe(rows[1]?.key)
    expect(rows.find((row) => row.task.repository === shop.repository)?.display).toContain(
      "On Hold",
    )
    expect(rows.find((row) => row.task.repository === shop.repository)?.display).toContain(
      "blocked",
    )
    expect(view.move(1)).toBe(true)
    expect(view.getSelectedTask()?.repository).toBe(shop.repository)
    view.refresh(new Map([[shop.repository, true], [api.repository, true]]))
    expect(view.getSelectedTask()?.repository).toBe(shop.repository)
  })

  test("shows unavailable project paths and preserves selection by project plus task ID", async () => {
    const repository = new InMemoryTaskRepository()
    const taskService = new TaskService(repository)
    const projectService = new ProjectService(repository, new FakeGitClient(), {
      baseBranch: "main",
    })
    await repository.upsertProject({
      repository: "/missing/repo",
      name: "repo",
      baseBranch: "main",
      createdAt: FIXED_ISO,
    })
    await repository.upsertTask({
      id: "TASK-001",
      repository: "/missing/repo",
      title: "Unavailable task",
      description: "",
      status: "pending",
      createdAt: FIXED_ISO,
      updatedAt: FIXED_ISO,
    })

    const view = new TaskListView(taskService, projectService)
    view.refresh(new Map([["/missing/repo", false]]))

    expect(view.getProjectGroups()[0]?.available).toBe(false)
    expect(view.getProjectGroups()[0]?.repository).toBe("/missing/repo")
    expect(view.getRows()[0]?.display).toContain("Pending")
  })

  test("attaches the latest diff stat and aligns the diff column across rows", async () => {
    const repository = new InMemoryTaskRepository()
    const git = new FakeGitClient()
    const taskService = new TaskService(repository)
    const projectService = new ProjectService(repository, git, { baseBranch: "main" })
    const diffStatService = new DiffStatService({
      repository,
      git,
      config: { baseBranch: "main" },
      logger: new NullLogger(),
    })
    const shop = "/repos/shop"
    for (const [id, title, status] of [
      ["TASK-001", "Short", "in_progress"],
      ["TASK-002", "A pending task", "pending"],
    ] as const) {
      await repository.upsertTask({
        id,
        repository: shop,
        title,
        description: "",
        status,
        createdAt: FIXED_ISO,
        updatedAt: FIXED_ISO,
      })
    }
    const running = execution(shop, "TASK-001", "running")
    await repository.upsertExecution(running)
    git.diffStats.set(running.worktreePath, { files: 2, newFiles: 1, insertions: 40, deletions: 2 })
    await diffStatService.refreshAll()

    const view = new TaskListView(taskService, projectService, diffStatService)
    view.refresh()

    const withDiff = view.getRows().find((row) => row.task.id === "TASK-001")
    const withoutDiff = view.getRows().find((row) => row.task.id === "TASK-002")
    expect(withDiff?.diff).toEqual({
      files: 2,
      newFiles: 1,
      insertions: 40,
      deletions: 2,
      baseBranch: "main",
    })
    expect(withoutDiff?.diff).toBeUndefined()
    const withDiffWidth = withDiff ? Bun.stringWidth(view.line(withDiff)) : undefined
    const withoutDiffWidth = withoutDiff ? Bun.stringWidth(view.line(withoutDiff)) : undefined
    expect(withDiffWidth).toBe(withoutDiffWidth)

    const before = view.signature()
    git.diffStats.set(running.worktreePath, { files: 2, newFiles: 1, insertions: 41, deletions: 2 })
    await diffStatService.refreshAll()
    view.refresh()
    expect(view.signature()).not.toBe(before)
  })

  test("shows the most recently updated task first inside a status", async () => {
    const { view } = await boardView("/repos/shop", [
      { id: "TASK-001", title: "Oldest", status: "pending", updatedAt: "2024-01-01T00:00:00.000Z" },
      { id: "TASK-003", title: "Newest", status: "pending", updatedAt: "2024-03-01T00:00:00.000Z" },
      { id: "TASK-002", title: "Middle", status: "pending", updatedAt: "2024-02-01T00:00:00.000Z" },
    ])
    view.refresh()

    expect(view.getRows().map((row) => row.task.id)).toEqual([
      "TASK-003",
      "TASK-002",
      "TASK-001",
    ])
  })

  test("keeps the status order ahead of recency inside a project", async () => {
    const { view } = await boardView("/repos/shop", [
      { id: "TASK-001", title: "Old pending", status: "pending", updatedAt: "2024-01-01T00:00:00.000Z" },
      { id: "TASK-002", title: "Fresh done", status: "done", updatedAt: "2024-05-01T00:00:00.000Z" },
      { id: "TASK-003", title: "Fresh pending", status: "pending", updatedAt: "2024-03-01T00:00:00.000Z" },
    ])
    view.refresh()

    expect(view.getRows().map((row) => row.task.id)).toEqual([
      "TASK-003",
      "TASK-001",
      "TASK-002",
    ])
  })

  test("hides tasks by status while keeping their project group", async () => {
    const { view } = await twoProjectView()
    view.refresh()
    expect(view.getRows().map((row) => row.task.id)).toEqual([
      "TASK-001",
      "TASK-002",
      "TASK-003",
      "TASK-004",
    ])

    view.setFilter(filterWithHiddenStatus(NO_TASK_FILTER, "done"))
    view.refresh()

    expect(view.getProjectGroups().map((group) => group.repository)).toEqual(["/repos/api", "/repos/shop"])
    expect(view.getRows().map((row) => row.task.id)).toEqual(["TASK-001", "TASK-003"])
    expect(view.signature()).toContain("done")
  })

  test("hides whole projects and their tasks", async () => {
    const { view } = await twoProjectView()
    view.refresh()

    view.setFilter(filterWithHiddenRepository(NO_TASK_FILTER, "/repos/api"))
    view.refresh()

    expect(view.getProjectGroups().map((group) => group.repository)).toEqual(["/repos/shop"])
    expect(view.getRows().map((row) => row.task.id)).toEqual(["TASK-003", "TASK-004"])
    // The hidden project is still offered by the filter modal so it can be shown again.
    expect(view.getFilterProjects().map((project) => project.repository)).toEqual([
      "/repos/api",
      "/repos/shop",
    ])
  })

  test("explains an empty group when a status filter is active", async () => {
    const { view } = await twoProjectView()
    view.refresh()
    expect(view.emptyProjectLine()).toBe("    No tasks")

    view.setFilter(filterWithHiddenStatus(NO_TASK_FILTER, "pending"))
    view.refresh()
    expect(view.emptyProjectLine()).toBe("    No tasks match the filters")
  })

  test("moves the cursor to the first task of the project it is navigating", async () => {
    const { view } = await twoProjectView()
    view.refresh()
    expect(view.selectIndex(3)).toBe(true)
    expect(view.getSelectedTask()?.id).toBe("TASK-004")

    expect(view.selectProjectStart()).toBe(true)
    expect(view.getSelectedTask()?.id).toBe("TASK-003")

    expect(view.selectProjectStart()).toBe(false)
  })
})

describe("task list text helpers", () => {
  test("fits text to an exact cell width, counting wide characters", () => {
    expect(fitText("abc", 5)).toBe("abc  ")
    expect(fitText("abcdef", 4)).toBe("abc…")
    expect(fitText("日本語テキスト", 6)).toBe("日本… ")
    expect(fitText("anything", 0)).toBe("")
  })

  test("shortens paths under the home directory", () => {
    expect(displayPath("/home/dev/code/shop", "/home/dev")).toBe("~/code/shop")
    expect(displayPath("/home/dev", "/home/dev")).toBe("~")
    expect(displayPath("/home/developer/shop", "/home/dev")).toBe("/home/developer/shop")
    expect(displayPath("/srv/shop", "/home/dev")).toBe("/srv/shop")
  })
})
