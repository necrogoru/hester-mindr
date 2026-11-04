import { describe, expect, test } from "bun:test"
import type { Task } from "../src/domain/task.ts"
import {
  filterWithHiddenRepository,
  filterWithHiddenStatus,
  isEmptyFilter,
  isRepositoryVisible,
  isTaskVisible,
  NO_TASK_FILTER,
  toggleMember,
} from "../src/ui/task-filter.ts"

function task(status: Task["status"], repository = "/repos/shop"): Task {
  return {
    id: "TASK-001",
    repository,
    title: "Task",
    description: "",
    status,
    createdAt: "2024-01-01T00:00:00.000Z",
    updatedAt: "2024-01-01T00:00:00.000Z",
  }
}

describe("task filter", () => {
  test("the default filter hides nothing", () => {
    expect(isTaskVisible(NO_TASK_FILTER, task("done"))).toBe(true)
    expect(isRepositoryVisible(NO_TASK_FILTER, "/repos/shop")).toBe(true)
    expect(isEmptyFilter(NO_TASK_FILTER)).toBe(true)
  })

  test("hides a status without touching the other statuses", () => {
    const filter = filterWithHiddenStatus(NO_TASK_FILTER, "done")
    expect(isTaskVisible(filter, task("done"))).toBe(false)
    expect(isTaskVisible(filter, task("pending"))).toBe(true)
    expect(isEmptyFilter(filter)).toBe(false)
  })

  test("hides a repository and only that repository", () => {
    const filter = filterWithHiddenRepository(NO_TASK_FILTER, "/repos/api")
    expect(isRepositoryVisible(filter, "/repos/api")).toBe(false)
    expect(isRepositoryVisible(filter, "/repos/shop")).toBe(true)
    expect(isTaskVisible(filter, task("pending", "/repos/api"))).toBe(false)
    expect(isTaskVisible(filter, task("pending", "/repos/shop"))).toBe(true)
  })

  test("toggles a value back into visibility without mutating the original filter", () => {
    const hidden = filterWithHiddenStatus(NO_TASK_FILTER, "cancelled")
    const shown = filterWithHiddenStatus(hidden, "cancelled")
    expect(hidden.hiddenStatuses.has("cancelled")).toBe(true)
    expect(shown.hiddenStatuses.has("cancelled")).toBe(false)
    expect(isEmptyFilter(shown)).toBe(true)
  })

  test("toggleMember returns a new set", () => {
    const original = new Set(["a"])
    const added = toggleMember(original, "b")
    expect(original).toEqual(new Set(["a"]))
    expect(added).toEqual(new Set(["a", "b"]))
    expect(toggleMember(added, "a")).toEqual(new Set(["b"]))
  })
})
