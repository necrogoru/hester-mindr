import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"

const manifest = readFileSync(new URL("../herdr-plugin.toml", import.meta.url), "utf8")
const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8")

function actionBlocks(): string[] {
  return [...manifest.matchAll(/\[\[actions\]\]([\s\S]*?)(?=\n\[\[|$)/g)].map((match) => match[1] ?? "")
}

describe("Herdr plugin actions", () => {
  test("declares unique Dashboard and New Task actions using the pane-opening dispatcher", () => {
    const actions = actionBlocks()
    expect(actions).toHaveLength(2)
    expect(actions.filter((block) => block.includes('id = "dashboard"'))).toHaveLength(1)
    expect(actions.filter((block) => block.includes('id = "new-task"'))).toHaveLength(1)
    expect(actions.some((block) => block.includes('command = ["bun", "run", "src/actions/open-pane.ts", "board"]'))).toBe(true)
    expect(actions.some((block) => block.includes('command = ["bun", "run", "src/actions/open-pane.ts", "new-task"]'))).toBe(true)
    expect(actions.every((block) => block.includes('contexts = ["global", "workspace", "tab", "pane"]'))).toBe(true)
  })

  test("describes the New Task action as save-only", () => {
    const newTask = actionBlocks().find((block) => block.includes('id = "new-task"')) ?? ""
    expect(newTask).toContain(
      'description = "Create a task as Pending; press s to start the chosen harness"',
    )
  })

  test("declares separate board and initial-New-Task pane entrypoints", () => {
    expect(manifest).toContain('id = "board"')
    expect(manifest).toContain('id = "new-task"')
    expect(manifest).toContain('command = ["bun", "run", "src/index.ts", "--new-task"]')
  })

  test("documents the action IDs and global task store used by the manifest", () => {
    expect(readme).toContain('command = "hester-mindr.dashboard"')
    expect(readme).toContain('command = "hester-mindr.new-task"')
    expect(readme).toContain("~/hester-mindr/tasks.json")
  })
})
