import { mkdirSync } from "node:fs"
import { dirname } from "node:path"

export interface ValidateRepositoryResult {
  root: string
}

export interface CreateWorktreeInput {
  repository: string
  path: string
  branch: string
  baseBranch: string
}

export interface GitClient {
  validateRepository(path: string): Promise<void>

  branchExists(branch: string, repository?: string): Promise<boolean>

  createWorktree(input: CreateWorktreeInput): Promise<void>

  hasUncommittedChanges(worktree: string): Promise<boolean>
}

export class GitCommandError extends Error {
  constructor(
    message: string,
    readonly args: string[],
    readonly stderr: string,
    readonly exitCode: number,
  ) {
    super(message)
    this.name = "GitCommandError"
  }
}

interface GitRunResult {
  stdout: string
  stderr: string
  exitCode: number
}

export class BunGitClient implements GitClient {
  private readonly gitBin: string

  constructor(gitBin = "git") {
    this.gitBin = gitBin
  }

  async validateRepository(path: string): Promise<void> {
    await this.runOrThrow(["-C", path, "rev-parse", "--show-toplevel"])
  }

  async branchExists(branch: string, repository?: string): Promise<boolean> {
    const cwd = repository ?? process.cwd()
    const args = ["-C", cwd, "show-ref", "--verify", "--quiet", `refs/heads/${branch}`]
    const result = await this.run(args)
    if (result.exitCode === 0) return true
    if (result.exitCode === 1) return false
    throw new GitCommandError(
      `git ${args.join(" ")} failed with exit code ${result.exitCode}.`,
      args,
      result.stderr,
      result.exitCode,
    )
  }

  async createWorktree(input: CreateWorktreeInput): Promise<void> {
    mkdirSync(dirname(input.path), { recursive: true })
    if (await this.branchExists(input.branch, input.repository)) {
      await this.runOrThrow([
        "-C",
        input.repository,
        "worktree",
        "add",
        input.path,
        input.branch,
      ])
      return
    }
    await this.runOrThrow([
      "-C",
      input.repository,
      "worktree",
      "add",
      "-b",
      input.branch,
      input.path,
      input.baseBranch,
    ])
  }

  async hasUncommittedChanges(worktree: string): Promise<boolean> {
    const result = await this.runOrThrow(["-C", worktree, "status", "--porcelain"])
    return result.stdout.split("\n").some((line) => line.trim().length > 0)
  }

  private async runOrThrow(args: string[]): Promise<GitRunResult> {
    const result = await this.run(args)
    if (result.exitCode !== 0) {
      throw new GitCommandError(
        `git ${args.join(" ")} failed with exit code ${result.exitCode}.`,
        args,
        result.stderr,
        result.exitCode,
      )
    }
    return result
  }

  private async run(args: string[]): Promise<GitRunResult> {
    try {
      const proc = Bun.spawn([this.gitBin, ...args], {
        stdout: "pipe",
        stderr: "pipe",
      })
      const [stdout, stderr, exitCode] = await Promise.all([
        readStream(proc.stdout),
        readStream(proc.stderr),
        proc.exited,
      ])
      return { stdout, stderr, exitCode }
    } catch (error) {
      return { stdout: "", stderr: errorMessage(error), exitCode: -1 }
    }
  }
}

async function readStream(
  stream: ReadableStream<Uint8Array> | undefined,
): Promise<string> {
  if (stream === undefined) return ""
  return await new Response(stream).text()
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
