import { realpathSync } from "node:fs"
import type { ProcessInfo, ProcessTable } from "./process-table.ts"

const DEFAULT_GRACE_MS = 3_000
const DEFAULT_POLL_MS = 100

export interface WorktreeProcessReaperOptions {
  /** Only processes owned by this uid are touched. */
  uid?: number
  /** Pids that must never be signalled, such as Hester Mindr itself. */
  protectedPids?: number[]
  graceMs?: number
  pollMs?: number
}

/**
 * Stops processes a task left behind in its worktree: dev servers, watchers, and pollers that an
 * agent detached and that outlived their parent (re-parented to pid 1). Processes with a live
 * parent, such as a server running in an open pane or an editor's language server, are left alone.
 */
export class SystemWorktreeProcessReaper {
  private readonly uid: number
  private readonly protectedPids: Set<number>
  private readonly graceMs: number
  private readonly pollMs: number

  constructor(
    private readonly table: ProcessTable,
    options: WorktreeProcessReaperOptions = {},
  ) {
    this.uid = options.uid ?? process.getuid?.() ?? -1
    this.protectedPids = new Set(options.protectedPids ?? [process.pid, process.ppid])
    this.graceMs = options.graceMs ?? DEFAULT_GRACE_MS
    this.pollMs = options.pollMs ?? DEFAULT_POLL_MS
  }

  /** Returns the pids that were signalled. */
  async stopOrphans(worktreePath: string): Promise<number[]> {
    const roots = worktreeRoots(worktreePath)
    if (roots.length === 0) return []

    const processes = await this.table.list()
    const orphans = processes.filter(
      (proc) => proc.ppid === 1 && proc.uid === this.uid && proc.pid > 1 && !this.protectedPids.has(proc.pid),
    )
    const byCommand = orphans.filter((proc) => roots.some((root) => commandReferences(proc.command, root)))
    const unmatched = orphans.filter((proc) => !byCommand.includes(proc))
    const cwds = await this.table.workingDirectories(unmatched.map((proc) => proc.pid))
    const byCwd = unmatched.filter((proc) => {
      const cwd = cwds.get(proc.pid)
      return cwd !== undefined && roots.some((root) => isInside(cwd, root))
    })

    const targets = withDescendants([...byCommand, ...byCwd], processes).filter(
      (pid) => !this.protectedPids.has(pid),
    )
    if (targets.length === 0) return []

    for (const pid of targets) this.table.signal(pid, "SIGTERM")
    const survivors = await this.waitForExit(targets)
    for (const pid of survivors) this.table.signal(pid, "SIGKILL")
    return targets
  }

  private async waitForExit(pids: number[]): Promise<number[]> {
    const deadline = Date.now() + this.graceMs
    let alive = pids.filter((pid) => this.table.isAlive(pid))
    while (alive.length > 0 && Date.now() < deadline) {
      await new Promise<void>((resolve) => setTimeout(resolve, this.pollMs))
      alive = alive.filter((pid) => this.table.isAlive(pid))
    }
    return alive
  }
}

function worktreeRoots(worktreePath: string): string[] {
  const trimmed = worktreePath.replace(/\/+$/, "")
  if (trimmed === "") return []
  const roots = [trimmed]
  try {
    const real = realpathSync(trimmed)
    if (real !== trimmed) roots.push(real)
  } catch {
    // The worktree may already be removed; its recorded path still identifies the processes.
  }
  return roots
}

/** True when `command` mentions `root` as a whole path, not as a prefix of a sibling directory. */
export function commandReferences(command: string, root: string): boolean {
  let index = command.indexOf(root)
  while (index !== -1) {
    const next = command[index + root.length]
    if (next === undefined || next === "/" || /[\s"'=:]/.test(next)) return true
    index = command.indexOf(root, index + 1)
  }
  return false
}

function isInside(path: string, root: string): boolean {
  return path === root || path.startsWith(`${root}/`)
}

function withDescendants(roots: ProcessInfo[], processes: ProcessInfo[]): number[] {
  const children = new Map<number, number[]>()
  for (const proc of processes) {
    const siblings = children.get(proc.ppid) ?? []
    siblings.push(proc.pid)
    children.set(proc.ppid, siblings)
  }
  const result: number[] = []
  const seen = new Set<number>()
  const queue = roots.map((proc) => proc.pid)
  while (queue.length > 0) {
    const pid = queue.shift()!
    if (seen.has(pid)) continue
    seen.add(pid)
    result.push(pid)
    queue.push(...(children.get(pid) ?? []))
  }
  return result
}
