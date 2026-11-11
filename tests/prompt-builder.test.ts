import { describe, expect, test } from "bun:test"
import { AGENT_KINDS } from "../src/domain/agent.ts"
import type { Task } from "../src/domain/task.ts"
import {
  buildAgentName,
  buildBranchName,
  buildTaskPrompt,
  buildTaskResumePrompt,
  buildWorktreePath,
  slugify,
} from "../src/app/prompt-builder.ts"

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "TASK-004",
    repository: "/repo",
    title: "Fix vehicle timezone",
    description: "Availability calculations currently use UTC.",
    status: "pending",
    createdAt: "2024-01-01T00:00:00.000Z",
    updatedAt: "2024-01-01T00:00:00.000Z",
    ...overrides,
  }
}

describe("slugify", () => {
  test("lowercases and hyphenates words", () => {
    expect(slugify("Fix Vehicle Timezone")).toBe("fix-vehicle-timezone")
  })

  test("strips punctuation and collapses separators", () => {
    expect(slugify("Fix: vehicle, availability!")).toBe("fix-vehicle-availability")
    expect(slugify("  multiple   spaces  ")).toBe("multiple-spaces")
  })

  test("normalizes unicode", () => {
    expect(slugify("Call André before the release")).toBe("call-andre-before-the-release")
    expect(slugify("André")).toBe("andre")
  })

  test("falls back to task for empty or non-alphanumeric input", () => {
    expect(slugify("")).toBe("task")
    expect(slugify("   ")).toBe("task")
    expect(slugify("...")).toBe("task")
    expect(slugify("🎉🚀")).toBe("task")
  })

  test("truncates to the requested length without trailing hyphens", () => {
    expect(slugify("a".repeat(60))).toBe("a".repeat(48))
    expect(slugify("a".repeat(60), 10)).toBe("a".repeat(10))
    const long = slugify(`${"a".repeat(47)}-bbb`, 48)
    expect(long.length).toBeLessThanOrEqual(48)
    expect(long.endsWith("-")).toBe(false)
  })
})

describe("branch and worktree names", () => {
  test("builds agent/<id>-<slug> branch names", () => {
    expect(buildBranchName(makeTask())).toBe("agent/task-004-fix-vehicle-timezone")
    expect(buildBranchName(makeTask(), "000123")).toBe(
      "agent/task-004-fix-vehicle-timezone-000123",
    )
  })

  test("builds sanitized worktree paths under the repository .herdr directory", () => {
    const task = makeTask({ id: "TASK-007", title: "Fix André: paths/& worktrees!" })
    expect(buildWorktreePath(task)).toBe(
      "/repo/.herdr/worktrees/task-007-fix-andre-paths-worktrees",
    )
    expect(buildWorktreePath(task, "000123")).toBe(
      "/repo/.herdr/worktrees/task-007-fix-andre-paths-worktrees-000123",
    )
  })

  test("does not allow path traversal in worktree paths", () => {
    const task = makeTask({ id: "TASK-008", title: "../../etc/passwd" })
    const path = buildWorktreePath(task)
    expect(path).toBe("/repo/.herdr/worktrees/task-008-etc-passwd")
    expect(path).not.toContain("..")
  })

  test("strips trailing slashes from the repository path", () => {
    expect(buildWorktreePath(makeTask({ repository: "/repo/" }))).toBe(
      "/repo/.herdr/worktrees/task-004-fix-vehicle-timezone",
    )
  })
})

describe("buildAgentName", () => {
  test("matches the Herdr agent name pattern", () => {
    const task = makeTask()
    for (const kind of AGENT_KINDS) {
      for (const suffix of ["000001", "ABC-123!!!", "", "deadbeef"]) {
        expect(buildAgentName(kind, task, suffix)).toMatch(/^[a-z][a-z0-9_-]{0,31}$/)
      }
    }
  })

  test("prefixes the agent name with the harness kind", () => {
    const task = makeTask({ repository: "/projects/shop" })
    expect(buildAgentName("claude", task, "1")).toBe("claude-shop-task-004-fix-1")
    expect(buildAgentName("codex", task, "1")).toBe("codex-shop-task-004-fix-1")
    expect(buildAgentName("kimi", task, "1")).toBe("kimi-shop-task-004-fix-1")
    expect(buildAgentName("opencode", task, "1")).toBe("opencode-shop-task-004-fix-1")
  })

  test("truncates names to 32 characters after the kind prefix", () => {
    for (const kind of AGENT_KINDS) {
      const name = buildAgentName(
        kind,
        makeTask({ id: "TASK-1234567890123456789012345" }),
        "suffix123",
      )
      expect(name.length).toBeLessThanOrEqual(32)
      expect(name.startsWith(`${kind}-`)).toBe(true)
      expect(name).toMatch(/^[a-z][a-z0-9_-]{0,31}$/)
    }
  })
})

describe("buildTaskPrompt", () => {
  test("includes id, title, description and working rules", () => {
    const prompt = buildTaskPrompt(makeTask())
    expect(prompt).toContain("You are working on TASK-004.")
    expect(prompt).toContain("Fix vehicle timezone")
    expect(prompt).toContain("Availability calculations currently use UTC.")
    expect(prompt).toContain("Working rules:")
    expect(prompt).toContain("- Work only inside this task's workspace.")
    expect(prompt).toContain("- Do not perform destructive Git operations.")
  })

  test("includes attached images with their stored paths", () => {
    const task = makeTask({
      images: [
        {
          id: "image-1",
          fileName: "bug.png",
          mimeType: "image/png",
          sizeBytes: 24576,
          path: "/home/user/hester-mindr/attachments/shop/task-004/bug.png",
          source: "clipboard",
          addedAt: "2024-01-01T00:00:00.000Z",
        },
      ],
    })

    const prompt = buildTaskPrompt(task)

    expect(prompt).toContain("Attached images:")
    expect(prompt).toContain("/home/user/hester-mindr/attachments/shop/task-004/bug.png")
    expect(prompt).toContain("image/png, 24576 bytes")
    expect(prompt).toContain("Open them before starting.")
  })

  test("omits the image section when a task has no images", () => {
    expect(buildTaskPrompt(makeTask())).not.toContain("Attached images:")
  })

  test("builds a continuation prompt for reopening an In Progress execution", () => {
    const task = makeTask({
      images: [
        {
          id: "image-1",
          fileName: "mockup.jpg",
          mimeType: "image/jpeg",
          sizeBytes: 512000,
          path: "/tmp/mockup.jpg",
          source: "url",
          sourceRef: "https://example.com/mockup.jpg",
          addedAt: "2024-01-01T00:00:00.000Z",
        },
      ],
    })
    const prompt = buildTaskResumePrompt(task)
    expect(prompt).toContain("Continue the existing task execution")
    expect(prompt).toContain("Inspect the current worktree before making changes")
    expect(prompt).toContain("Fix vehicle timezone")
    expect(prompt).toContain("Availability calculations currently use UTC.")
    expect(prompt).toContain("/tmp/mockup.jpg")
  })
})
