import { describe, expect, test } from "bun:test"
import { afterEach, beforeEach } from "bun:test"
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { buildPluginPaneOpenArgs } from "../src/actions/open-pane.ts"

let root: string
let herdrBin: string
let callsFile: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "hester-mindr-plugin-action-"))
  herdrBin = join(root, "herdr-stub.mjs")
  callsFile = join(root, "calls.json")
  writeFileSync(
    herdrBin,
    [
      `#!${process.execPath}`,
      'import { writeFileSync } from "node:fs"',
      `writeFileSync(${JSON.stringify(callsFile)}, JSON.stringify(process.argv.slice(2)))`,
      'process.stdout.write("{}\\n")',
      "",
    ].join("\n"),
    "utf8",
  )
  chmodSync(herdrBin, 0o700)
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

describe("buildPluginPaneOpenArgs", () => {
  test("opens the New Task pane in the invoking repository directory", () => {
    expect(buildPluginPaneOpenArgs("new-task", JSON.stringify({
      focused_pane_cwd: "/projects/shop",
    }))).toEqual([
      "plugin",
      "pane",
      "open",
      "--plugin",
      "hester-mindr",
      "--entrypoint",
      "new-task",
      "--focus",
      "--cwd",
      "/projects/shop",
    ])
  })

  test("opens the dashboard without inventing a repository context", () => {
    expect(buildPluginPaneOpenArgs("board", undefined)).toEqual([
      "plugin",
      "pane",
      "open",
      "--plugin",
      "hester-mindr",
      "--entrypoint",
      "board",
      "--focus",
    ])
  })

  test("action command invokes Herdr with the selected pane entrypoint and invocation context", async () => {
    const proc = Bun.spawn(
      [process.execPath, "run", join(process.cwd(), "src/actions/open-pane.ts"), "new-task"],
      {
        env: {
          ...process.env,
          HERDR_BIN_PATH: herdrBin,
          HERDR_PLUGIN_CONTEXT_JSON: JSON.stringify({ focused_pane_cwd: "/projects/shop" }),
        },
        stdout: "pipe",
        stderr: "pipe",
      },
    )
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ])
    expect(exitCode).toBe(0)
    expect(stderr).toBe("")
    expect(stdout).toContain("{}")
    expect(JSON.parse(readFileSync(callsFile, "utf8"))).toEqual([
      "plugin",
      "pane",
      "open",
      "--plugin",
      "hester-mindr",
      "--entrypoint",
      "new-task",
      "--focus",
      "--cwd",
      "/projects/shop",
    ])
  })
})
