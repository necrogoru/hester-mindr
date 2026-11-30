export interface ProcessInfo {
  pid: number
  ppid: number
  uid: number
  command: string
}

export type ProcessSignal = "SIGTERM" | "SIGKILL"

/** Read and signal OS processes. Narrow so the reaping policy can be tested without real processes. */
export interface ProcessTable {
  list(): Promise<ProcessInfo[]>
  /** Current working directory per pid; pids that cannot be inspected are omitted. */
  workingDirectories(pids: number[]): Promise<Map<number, string>>
  /** Returns false when the process no longer exists or cannot be signalled. */
  signal(pid: number, signal: ProcessSignal): boolean
  isAlive(pid: number): boolean
}

export class SystemProcessTable implements ProcessTable {
  async list(): Promise<ProcessInfo[]> {
    const { stdout, exitCode } = await run(["ps", "-A", "-o", "pid=,ppid=,uid=,command="])
    if (exitCode !== 0) throw new Error(`ps failed with exit code ${exitCode}.`)
    return parsePsOutput(stdout)
  }

  async workingDirectories(pids: number[]): Promise<Map<number, string>> {
    if (pids.length === 0) return new Map()
    // lsof exits 1 when any pid has vanished; the remaining output is still valid.
    const { stdout } = await run(["lsof", "-a", "-w", "-d", "cwd", "-F", "pn", "-p", pids.join(",")])
    return parseLsofCwdOutput(stdout)
  }

  signal(pid: number, signal: ProcessSignal): boolean {
    try {
      process.kill(pid, signal)
      return true
    } catch {
      return false
    }
  }

  isAlive(pid: number): boolean {
    try {
      process.kill(pid, 0)
      return true
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === "EPERM"
    }
  }
}

export function parsePsOutput(stdout: string): ProcessInfo[] {
  const processes: ProcessInfo[] = []
  for (const line of stdout.split("\n")) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line)
    if (!match) continue
    processes.push({
      pid: Number(match[1]),
      ppid: Number(match[2]),
      uid: Number(match[3]),
      command: match[4]!,
    })
  }
  return processes
}

export function parseLsofCwdOutput(stdout: string): Map<number, string> {
  const cwds = new Map<number, string>()
  let pid: number | undefined
  for (const line of stdout.split("\n")) {
    if (line.startsWith("p")) pid = Number(line.slice(1))
    else if (line.startsWith("n") && pid !== undefined) cwds.set(pid, line.slice(1))
  }
  return cwds
}

async function run(argv: string[]): Promise<{ stdout: string; exitCode: number }> {
  try {
    const proc = Bun.spawn(argv, { stdout: "pipe", stderr: "ignore" })
    const [stdout, exitCode] = await Promise.all([new Response(proc.stdout).text(), proc.exited])
    return { stdout, exitCode }
  } catch {
    return { stdout: "", exitCode: -1 }
  }
}
