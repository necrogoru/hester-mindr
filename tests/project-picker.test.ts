import { describe, expect, test } from "bun:test"
import type { CliRenderer } from "@opentui/core"
import type { Project } from "../src/domain/project.ts"
import { ProjectPickerDialog, resolveProjectSelection } from "../src/ui/project-picker.ts"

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

describe("ProjectPickerDialog", () => {
  test("uses an opaque background so picker text stays separate from the board", () => {
    const renderer = {
      requestRender() {},
      registerLifecyclePass() {},
      unregisterLifecyclePass() {},
    } as unknown as CliRenderer
    const dialog = new ProjectPickerDialog(renderer)

    expect(dialog.backgroundColor.a).toBe(1)

    dialog.destroy()
  })
})
