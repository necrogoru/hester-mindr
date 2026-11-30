import { describe, expect, test } from "bun:test"
import {
  parseLsofCwdOutput,
  parsePsOutput,
  SystemProcessTable,
} from "../src/infrastructure/processes/process-table.ts"

describe("parsePsOutput", () => {
  test("parses padded columns and keeps spaces inside the command", () => {
    const stdout = [
      "    1     0     0 /sbin/launchd",
      "60871     1   501 node /repo/.herdr/worktrees/task 1/vite.js --port 3017",
      "",
      "garbage line",
    ].join("\n")

    expect(parsePsOutput(stdout)).toEqual([
      { pid: 1, ppid: 0, uid: 0, command: "/sbin/launchd" },
      { pid: 60871, ppid: 1, uid: 501, command: "node /repo/.herdr/worktrees/task 1/vite.js --port 3017" },
    ])
  })
})

describe("parseLsofCwdOutput", () => {
  test("maps each pid to its cwd name field", () => {
    const stdout = ["p100", "fcwd", "n/repo/wt", "p200", "fcwd", "n/tmp/with space"].join("\n")

    expect(parseLsofCwdOutput(stdout)).toEqual(
      new Map([
        [100, "/repo/wt"],
        [200, "/tmp/with space"],
      ]),
    )
  })
})

describe("SystemProcessTable", () => {
  test("lists the current process and reads its working directory", async () => {
    const table = new SystemProcessTable()

    const self = (await table.list()).find((proc) => proc.pid === process.pid)
    const cwds = await table.workingDirectories([process.pid])

    expect(self?.ppid).toBe(process.ppid)
    expect(table.isAlive(process.pid)).toBe(true)
    expect(cwds.get(process.pid)).toBe(process.cwd())
  })

  test("reports a missing pid as not alive and not signalled", () => {
    const table = new SystemProcessTable()

    expect(table.isAlive(2_147_483_646)).toBe(false)
    expect(table.signal(2_147_483_646, "SIGTERM")).toBe(false)
  })
})
