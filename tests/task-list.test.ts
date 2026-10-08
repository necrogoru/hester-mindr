import { describe, expect, test } from "bun:test"
import { ProjectService } from "../src/app/project-service.ts"
import { TaskService } from "../src/app/task-service.ts"
import { DiffStatService } from "../src/app/diff-stat-service.ts"
import { NullLogger } from "../src/infrastructure/logging/logger.ts"
import { TaskListView, styledTaskLine, taskStatusColor, type TaskRow } from "../src/ui/task-list.ts"
import type { TaskExecution } from "../src/domain/execution.ts"
import { FakeGitClient, InMemoryTaskRepository } from "./fakes.ts"

const FIXED_ISO = "2024-01-01T00:00:00.000Z"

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

  test("styles only the status marker and preserves the selected-row prefix", () => {
    const row: TaskRow = {
      key: JSON.stringify(["/repos/api", "TASK-002"]),
      task: {
        id: "TASK-002",
        repository: "/repos/api",
        title: "Add endpoint",
        description: "",
        status: "in_progress",
        createdAt: FIXED_ISO,
        updatedAt: FIXED_ISO,
      },
      marker: "●",
      display: "● TASK-002  Add endpoint  In Progress",
    }
    const styled = styledTaskLine(row, "> ● TASK-002  Add endpoint  In Progress")

    expect(styled.chunks.map((chunk) => chunk.text).join("")).toBe(
      "> ● TASK-002  Add endpoint  In Progress",
    )
    expect(styled.chunks.find((chunk) => chunk.text === "●")?.fg?.toInts()).toEqual([
      96,
      165,
      250,
      255,
    ])
    expect(styled.chunks.find((chunk) => chunk.text.includes("TASK-002"))?.fg).toBeUndefined()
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
    expect(withDiff && view.line(withDiff).length).toBe(withoutDiff && view.line(withoutDiff).length)

    const before = view.signature()
    git.diffStats.set(running.worktreePath, { files: 2, newFiles: 1, insertions: 41, deletions: 2 })
    await diffStatService.refreshAll()
    view.refresh()
    expect(view.signature()).not.toBe(before)
  })
})
