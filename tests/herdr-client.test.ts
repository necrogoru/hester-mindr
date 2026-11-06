import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { BunHerdrClient, HerdrCommandError } from "../src/infrastructure/herdr/herdr-client.ts"

let root: string
let responseFile: string
let callsFile: string
let stderrFile: string
let exitCodeFile: string
let herdrBin: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "hester-mindr-herdr-"))
  responseFile = join(root, "response.json")
  callsFile = join(root, "calls.jsonl")
  stderrFile = join(root, "stderr.txt")
  exitCodeFile = join(root, "exit-code.txt")
  herdrBin = join(root, "herdr-stub.mjs")
  const script = [
    `#!${process.execPath}`,
    'import { appendFileSync, readFileSync } from "node:fs"',
    `appendFileSync(${JSON.stringify(callsFile)}, JSON.stringify(process.argv.slice(2)) + "\\n")`,
    `process.stdout.write(readFileSync(${JSON.stringify(responseFile)}, "utf8"))`,
    `process.stderr.write(readFileSync(${JSON.stringify(stderrFile)}, "utf8"))`,
    `process.exitCode = Number(readFileSync(${JSON.stringify(exitCodeFile)}, "utf8"))`,
    "",
  ].join("\n")
  writeFileSync(herdrBin, script, "utf8")
  chmodSync(herdrBin, 0o700)
  writeFileSync(responseFile, JSON.stringify({ result: {} }), "utf8")
  writeFileSync(callsFile, "", "utf8")
  writeFileSync(stderrFile, "", "utf8")
  writeFileSync(exitCodeFile, "0", "utf8")
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

function calls(): string[][] {
  return readFileSync(callsFile, "utf8")
    .trim()
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as string[])
}

describe("BunHerdrClient task workspace operations", () => {
  test("includes Herdr stderr in an agent start error", async () => {
    const client = new BunHerdrClient(herdrBin)
    const stderr = JSON.stringify({
      error: { code: "agent_not_ready", message: "The agent is blocked during startup." },
    })
    writeFileSync(stderrFile, stderr, "utf8")
    writeFileSync(exitCodeFile, "1", "utf8")

    const error = await client
      .startAgent({ name: "claude-task-001", kind: "claude", paneId: "pane-harness" })
      .then(() => undefined, (value: unknown) => value)

    expect(error).toBeInstanceOf(HerdrCommandError)
    expect((error as HerdrCommandError).stderr).toBe(stderr)
    expect((error as HerdrCommandError).message).toContain("agent_not_ready")
    expect((error as HerdrCommandError).message).toContain("The agent is blocked during startup.")
  })

  test("creates a terminal tab, renames the harness tab, interrupts an agent, detects exit, and closes its workspace", async () => {
    const client = new BunHerdrClient(herdrBin)
    writeFileSync(
      responseFile,
      JSON.stringify({ result: { tab: { tab_id: "tab-term" }, root_pane: { pane_id: "pane-term" } } }),
      "utf8",
    )

    const terminal = await client.createTab({
      workspaceId: "ws-task",
      cwd: "/repo/.herdr/worktrees/task-001-shop",
      label: "term",
    })
    expect(terminal).toEqual({ tabId: "tab-term", rootPaneId: "pane-term" })

    await client.renameTab("tab-harness", "harness")
    await client.interruptAgent("claude-task-001-shop-a1b2c3")

    writeFileSync(
      responseFile,
      JSON.stringify({
        result: {
          type: "agent_list",
          agents: [{ name: "claude-task-001-shop-a1b2c3", agent_status: "working", pane_id: "pane-harness" }],
        },
      }),
      "utf8",
    )
    expect(await client.isAgentPresent("claude-task-001-shop-a1b2c3")).toBe(true)
    writeFileSync(responseFile, JSON.stringify({ result: { type: "agent_list", agents: [] } }), "utf8")
    expect(await client.isAgentPresent("claude-task-001-shop-a1b2c3")).toBe(false)

    await client.closeWorkspace("ws-task")

    expect(calls()).toEqual([
      ["tab", "create", "--workspace", "ws-task", "--cwd", "/repo/.herdr/worktrees/task-001-shop", "--label", "term", "--no-focus"],
      ["tab", "rename", "tab-harness", "harness"],
      ["agent", "send-keys", "claude-task-001-shop-a1b2c3", "ctrl+c"],
      ["agent", "list"],
      ["agent", "list"],
      ["workspace", "close", "ws-task"],
    ])
  })

  test("checks for an existing workspace using Herdr workspace list", async () => {
    const client = new BunHerdrClient(herdrBin)
    writeFileSync(
      responseFile,
      JSON.stringify({ result: { type: "workspace_list", workspaces: [{ workspace_id: "ws-open" }] } }),
      "utf8",
    )
    expect(await client.workspaceExists("ws-open")).toBe(true)
    expect(await client.workspaceExists("ws-closed")).toBe(false)
    expect(calls()).toEqual([
      ["workspace", "list"],
      ["workspace", "list"],
    ])
  })

  test("finds an agent by pane ID when the Herdr agent record has no name", async () => {
    const client = new BunHerdrClient(herdrBin)
    writeFileSync(
      responseFile,
      JSON.stringify({
        result: {
          type: "agent_list",
          agents: [{ agent: "claude", pane_id: "w3M:p1" }],
        },
      }),
      "utf8",
    )

    expect(await client.isAgentPresent("w3M:p1")).toBe(true)
    expect(await client.isAgentPresent("w3M:p2")).toBe(false)
    expect(calls()).toEqual([["agent", "list"], ["agent", "list"]])
  })

  test("reads agent status by pane ID", async () => {
    const client = new BunHerdrClient(herdrBin)
    writeFileSync(
      responseFile,
      JSON.stringify({ result: { agent: { agent_status: "done", pane_id: "w3M:p1" } } }),
      "utf8",
    )

    expect(await client.getAgentStatus("w3M:p1")).toBe("done")
    expect(calls()).toEqual([["agent", "get", "w3M:p1"]])
  })
})
