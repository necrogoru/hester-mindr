import { describe, expect, test } from "bun:test"
import type {
  ProcessInfo,
  ProcessSignal,
  ProcessTable,
} from "../src/infrastructure/processes/process-table.ts"
import {
  commandReferences,
  SystemWorktreeProcessReaper,
} from "../src/infrastructure/processes/worktree-process-reaper.ts"

const UID = 501
const WORKTREE = "/repos/shop/.herdr/worktrees/task-085-buttons-4be257"

class FakeProcessTable implements ProcessTable {
  readonly signals: Array<{ pid: number; signal: ProcessSignal }> = []
  readonly alive: Set<number>
  readonly ignoresTerm = new Set<number>()
  cwdLookups: number[][] = []

  constructor(
    readonly processes: ProcessInfo[],
    readonly cwds: Map<number, string> = new Map(),
  ) {
    this.alive = new Set(processes.map((proc) => proc.pid))
  }

  async list(): Promise<ProcessInfo[]> {
    return this.processes
  }

  async workingDirectories(pids: number[]): Promise<Map<number, string>> {
    this.cwdLookups.push(pids)
    return new Map([...this.cwds].filter(([pid]) => pids.includes(pid)))
  }

  signal(pid: number, signal: ProcessSignal): boolean {
    this.signals.push({ pid, signal })
    if (signal === "SIGKILL" || !this.ignoresTerm.has(pid)) this.alive.delete(pid)
    return true
  }

  isAlive(pid: number): boolean {
    return this.alive.has(pid)
  }

  signalled(signal: ProcessSignal): number[] {
    return this.signals.filter((entry) => entry.signal === signal).map((entry) => entry.pid)
  }
}

function proc(pid: number, ppid: number, command: string, uid = UID): ProcessInfo {
  return { pid, ppid, uid, command }
}

function reaper(table: ProcessTable): SystemWorktreeProcessReaper {
  return new SystemWorktreeProcessReaper(table, {
    uid: UID,
    protectedPids: [9000],
    graceMs: 30,
    pollMs: 5,
  })
}

describe("SystemWorktreeProcessReaper.stopOrphans", () => {
  test("stops an orphaned dev server that references the worktree, with its children", async () => {
    const table = new FakeProcessTable([
      proc(100, 1, `node ${WORKTREE}/node_modules/vite/bin/vite.js --port 3017`),
      proc(101, 100, "/opt/esbuild --service=0.21.5 --ping"),
      proc(102, 101, "/opt/esbuild-worker"),
    ])

    const stopped = await reaper(table).stopOrphans(WORKTREE)

    expect(stopped.sort()).toEqual([100, 101, 102])
    expect(table.signalled("SIGTERM").sort()).toEqual([100, 101, 102])
    expect(table.signalled("SIGKILL")).toEqual([])
  })

  test("stops an orphan whose working directory is inside the worktree", async () => {
    const table = new FakeProcessTable(
      [proc(200, 1, "node server.js"), proc(201, 1, "node other.js")],
      new Map([
        [200, `${WORKTREE}/apps/api`],
        [201, "/repos/shop"],
      ]),
    )

    expect(await reaper(table).stopOrphans(WORKTREE)).toEqual([200])
  })

  test("leaves processes with a live parent, other users, and sibling worktrees alone", async () => {
    const table = new FakeProcessTable([
      proc(300, 1, "/Applications/Editor.app/editor"),
      proc(301, 300, `node ${WORKTREE}/node_modules/typescript/lib/tsserver.js`),
      proc(302, 1, `node ${WORKTREE}/node_modules/vite/bin/vite.js`, 0),
      proc(303, 1, "node /repos/shop/.herdr/worktrees/task-085-buttons-4be257-old/vite.js"),
      proc(9000, 1, `bun ${WORKTREE}/src/index.ts`),
    ])

    expect(await reaper(table).stopOrphans(WORKTREE)).toEqual([])
    expect(table.signals).toEqual([])
  })

  test("kills processes that ignore SIGTERM after the grace period", async () => {
    const table = new FakeProcessTable([proc(400, 1, `node ${WORKTREE}/watch.js`)])
    table.ignoresTerm.add(400)

    await reaper(table).stopOrphans(WORKTREE)

    expect(table.signalled("SIGTERM")).toEqual([400])
    expect(table.signalled("SIGKILL")).toEqual([400])
    expect(table.isAlive(400)).toBe(false)
  })

  test("only inspects working directories of orphans not already matched by command", async () => {
    const table = new FakeProcessTable([
      proc(500, 1, `node ${WORKTREE}/vite.js`),
      proc(501, 1, "node idle.js"),
      proc(502, 77, "node child-of-live-parent.js"),
    ])

    await reaper(table).stopOrphans(WORKTREE)

    expect(table.cwdLookups).toEqual([[501]])
  })

  test("does nothing for an empty worktree path", async () => {
    const table = new FakeProcessTable([proc(600, 1, "node /vite.js")])

    expect(await reaper(table).stopOrphans("")).toEqual([])
    expect(table.signals).toEqual([])
  })
})

describe("commandReferences", () => {
  test("matches the path as a whole path segment", () => {
    expect(commandReferences(`node ${WORKTREE}/a.js`, WORKTREE)).toBe(true)
    expect(commandReferences(`tsc -p ${WORKTREE}`, WORKTREE)).toBe(true)
    expect(commandReferences(`vite --root=${WORKTREE} --port 1`, WORKTREE)).toBe(true)
    expect(commandReferences(`node "${WORKTREE}"`, WORKTREE)).toBe(true)
  })

  test("does not match a sibling directory that shares the prefix", () => {
    expect(commandReferences(`node ${WORKTREE}-old/a.js`, WORKTREE)).toBe(false)
    expect(commandReferences(`node ${WORKTREE}2/a.js`, WORKTREE)).toBe(false)
  })
})
