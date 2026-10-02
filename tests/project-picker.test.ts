import { describe, expect, test } from "bun:test"
import type { Project } from "../src/domain/project.ts"
import { resolveProjectSelection } from "../src/ui/project-picker.ts"

const project: Project = {
  repository: "/projects/shop",
  name: "shop",
  baseBranch: "main",
  createdAt: "2024-01-01T00:00:00.000Z",
}

describe("resolveProjectSelection", () => {
  test("uses an explicitly entered repository path", () => {
    expect(resolveProjectSelection("  /projects/new  ", [project], 0)).toBe("/projects/new")
  })

  test("uses the selected registered project when no path is entered", () => {
    expect(resolveProjectSelection("", [project], 0)).toBe(project.repository)
  })

  test("requires a path when there are no registered projects", () => {
    expect(resolveProjectSelection("", [], 0)).toBeUndefined()
  })
})
