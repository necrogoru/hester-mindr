import { describe, expect, test } from "bun:test"
import { resolvePluginRepositoryContext } from "../src/app/herdr-plugin-context.ts"

describe("resolvePluginRepositoryContext", () => {
  test("prefers the focused pane working directory", () => {
    expect(resolvePluginRepositoryContext(JSON.stringify({
      focused_pane_cwd: "/projects/shop/packages/app",
      workspace_cwd: "/projects/shop",
    }))).toBe("/projects/shop/packages/app")
  })

  test("prefers the invocation directory passed separately from the plugin pane cwd", () => {
    expect(resolvePluginRepositoryContext(
      JSON.stringify({ focused_pane_cwd: "/plugins/hester-mindr" }),
      "/projects/shop",
    )).toBe("/projects/shop")
  })

  test("ignores a relative invocation-directory override", () => {
    expect(resolvePluginRepositoryContext(
      JSON.stringify({ focused_pane_cwd: "/projects/shop" }),
      "relative/path",
    )).toBe("/projects/shop")
  })

  test("falls back to workspace or worktree checkout context", () => {
    expect(resolvePluginRepositoryContext(JSON.stringify({ workspace_cwd: "/projects/api" })))
      .toBe("/projects/api")
    expect(resolvePluginRepositoryContext(JSON.stringify({
      worktree: { checkout_path: "/projects/shop/.herdr/worktrees/task" },
    }))).toBe("/projects/shop/.herdr/worktrees/task")
  })

  test("returns no repository context for missing, relative, or malformed input", () => {
    expect(resolvePluginRepositoryContext(undefined)).toBeUndefined()
    expect(resolvePluginRepositoryContext("not json")).toBeUndefined()
    expect(resolvePluginRepositoryContext(JSON.stringify({ focused_pane_cwd: "relative/path" })))
      .toBeUndefined()
  })
})
