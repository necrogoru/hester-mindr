import { describe, expect, test } from "bun:test"
import { repositoryContextForNewTask } from "../src/ui/new-task-context.ts"

describe("repositoryContextForNewTask", () => {
  test("dashboard shortcut always defers to project selection", () => {
    expect(repositoryContextForNewTask("dashboard", "/repo/from-dashboard"))
      .toBeUndefined()
  })

  test("direct New Task action keeps its invoking repository", () => {
    expect(repositoryContextForNewTask("host-action", "/repo/invoking"))
      .toBe("/repo/invoking")
  })

  test("missing invocation context defers to project selection", () => {
    expect(repositoryContextForNewTask("host-action", undefined)).toBeUndefined()
  })
})
