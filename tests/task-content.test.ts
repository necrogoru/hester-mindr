import { describe, expect, test } from "bun:test"
import type { TaskExecution } from "../src/domain/execution.ts"
import type { Task } from "../src/domain/task.ts"
import {
  buildCopyOptions,
  copyOptionForKey,
  formatTaskDetails,
} from "../src/ui/task-content.ts"

const task: Task = {
  id: "TASK-004",
  repository: "/repo",
  title: "Fix vehicle timezone",
  description: "Use the vehicle timezone.",
  status: "pending",
  createdAt: "2024-01-01T00:00:00.000Z",
  updatedAt: "2024-01-01T00:00:00.000Z",
}

const execution: TaskExecution = {
  id: "exec-000001",
  repository: "/repo",
  taskId: task.id,
  status: "failed",
  branch: "agent/task-004-fix-vehicle-timezone-000001",
  worktreePath: "/repo/.herdr/worktrees/task-004-fix-vehicle-timezone-000001",
  workspaceId: "ws-1",
  paneId: "pane-1",
  agent: { kind: "opencode", name: "agent-task-004-000001" },
  createdAt: task.createdAt,
  error: "workspace boom",
}

describe("task content", () => {
  test("formats repository, description, and execution details", () => {
    const details = formatTaskDetails(task, execution)

    expect(details).toContain("Repository: /repo")
    expect(details).toContain("Description:\nUse the vehicle timezone.")
    expect(details).toContain("Branch: agent/task-004-fix-vehicle-timezone-000001")
    expect(details).toContain("Error:\nworkspace boom")
    expect(details).toContain("Worktree removed: no")
    expect(details).toContain("Workspace closed: no")
  })

  test("shows the harness, defaulting to Claude when the task has none", () => {
    expect(formatTaskDetails(task, execution)).toContain("Harness: Claude")
    expect(formatTaskDetails({ ...task, harness: "codex" }, execution)).toContain(
      "Harness: Codex",
    )
  })

  test("shows the diff against the base branch when known", () => {
    const details = formatTaskDetails(task, execution, {
      files: 5,
      newFiles: 2,
      insertions: 1200,
      deletions: 34,
      baseBranch: "main",
    })

    expect(details).toContain("  Diff: +1,200 -34 in 5 files (2 new) vs main")
    expect(formatTaskDetails(task, execution)).not.toContain("Diff:")
  })

  test("shows cancellation cleanup state and failure details", () => {
    const details = formatTaskDetails(task, {
      ...execution,
      status: "cancelled",
      workspaceClosed: true,
      worktreeRemoved: false,
      cleanupError: "Worktree retained at /repo/.herdr/worktrees/task-004",
    })

    expect(details).toContain("Workspace closed: yes")
    expect(details).toContain("Worktree removed: no")
    expect(details).toContain("Cleanup:\nWorktree retained at /repo/.herdr/worktrees/task-004")
  })

  test("lists attached images with their source and stored path", () => {
    const details = formatTaskDetails(
      {
        ...task,
        images: [
          {
            id: "image-1",
            fileName: "shot.png",
            mimeType: "image/png",
            sizeBytes: 24576,
            path: "/state/attachments/repo/TASK-004/shot.png",
            source: "clipboard",
            addedAt: "2024-01-01T00:00:00.000Z",
          },
        ],
      },
      execution,
    )

    expect(details).toContain("Images:")
    expect(details).toContain("1. shot.png (image/png, 24 KB)")
    expect(details).toContain("Source: clipboard")
    expect(details).toContain("Path: /state/attachments/repo/TASK-004/shot.png")
  })

  test("shows an empty image section when the task has no images", () => {
    expect(formatTaskDetails(task, execution)).toContain("Images:\n  (none)")
  })

  test("offers a copy option with all image paths", () => {
    const withImages: Task = {
      ...task,
      images: [
        {
          id: "image-1",
          fileName: "a.png",
          mimeType: "image/png",
          sizeBytes: 10,
          path: "/state/a.png",
          source: "path",
          addedAt: "2024-01-01T00:00:00.000Z",
        },
        {
          id: "image-2",
          fileName: "b.jpg",
          mimeType: "image/jpeg",
          sizeBytes: 20,
          path: "/state/b.jpg",
          source: "url",
          sourceRef: "https://example.com/b.jpg",
          addedAt: "2024-01-01T00:00:00.000Z",
        },
      ],
    }

    const options = buildCopyOptions(withImages, undefined)

    expect(options.map((option) => option.key)).toEqual(["c", "t", "d", "p", "r", "i"])
    expect(copyOptionForKey(options, "i")?.text).toBe("/state/a.png\n/state/b.jpg")
  })

  test("builds copy options for task and execution content", () => {
    const options = buildCopyOptions(task, execution)

    expect(options.map((option) => option.key)).toEqual([
      "c",
      "t",
      "d",
      "p",
      "r",
      "b",
      "w",
      "s",
    ])
    expect(copyOptionForKey(options, "d")?.text).toBe(task.description)
    expect(copyOptionForKey(options, "b")?.text).toBe(execution.branch)
    expect(copyOptionForKey(options, "missing")).toBeUndefined()
  })

  test("does not offer execution copy options when there is no execution", () => {
    const keys = buildCopyOptions(task, undefined).map((option) => option.key)
    expect(keys).toEqual(["c", "t", "d", "p", "r"])
  })
})
