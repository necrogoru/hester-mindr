import { mkdirSync, readFileSync, writeFileSync, existsSync, lstatSync, realpathSync, statSync } from "node:fs"
import { lstat, readFile } from "node:fs/promises"
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path"
import type { DiffStat } from "../../domain/diff-stat.ts"

// New files above this size are listed but their lines are not counted on every refresh.
const MAX_NEW_FILE_LINE_COUNT_BYTES = 1024 * 1024
const BINARY_SNIFF_BYTES = 8000

export interface ValidateRepositoryResult {
  root: string
}

export interface CreateWorktreeInput {
  repository: string
  path: string
  branch: string
  baseBranch: string
}

export interface RemoveWorktreeInput {
  repository: string
  path: string
  executionId: string
  branch: string
  allowDirty: boolean
}

export interface WorktreeIdentity {
  executionId: string
  branch: string
}

export class DirtyWorktreeError extends Error {
  constructor(readonly worktree: string) {
    super(`Worktree ${worktree} has uncommitted changes and requires explicit confirmation.`)
    this.name = "DirtyWorktreeError"
  }
}

export class UnsafeWorktreeRemovalError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "UnsafeWorktreeRemovalError"
  }
}

export interface GitClient {
  validateRepository(path: string): Promise<void>

  resolveRepositoryRoot(path: string): Promise<string | undefined>

  getCurrentBranch(repository: string): Promise<string | undefined>

  branchExists(branch: string, repository?: string): Promise<boolean>

  createWorktree(input: CreateWorktreeInput): Promise<void>

  isWorktreeRegistered(
    repository: string,
    path: string,
    expected?: WorktreeIdentity,
  ): Promise<boolean>

  removeWorktree(input: RemoveWorktreeInput): Promise<void>

  hasUncommittedChanges(worktree: string): Promise<boolean>

  getDiffStat(worktree: string, baseBranch: string): Promise<DiffStat | undefined>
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

  async resolveRepositoryRoot(path: string): Promise<string | undefined> {
    const top = await this.run(["-C", path, "rev-parse", "--show-toplevel"])
    if (top.exitCode !== 0) return undefined

    const toplevel = top.stdout.trim()
    if (toplevel === "") return undefined

    const common = await this.run(["-C", path, "rev-parse", "--git-common-dir"])
    if (common.exitCode === 0) {
      const commonDirRaw = common.stdout.trim()
      if (commonDirRaw !== "") {
        const commonDir = isAbsolute(commonDirRaw)
          ? commonDirRaw
          : resolve(path, commonDirRaw)
        if (basename(commonDir) === ".git") {
          return canonicalPath(dirname(commonDir))
        }
      }
    }

    return canonicalPath(toplevel)
  }

  async getCurrentBranch(repository: string): Promise<string | undefined> {
    const result = await this.run(["-C", repository, "branch", "--show-current"])
    if (result.exitCode !== 0) return undefined
    const branch = result.stdout.trim()
    return branch === "" ? undefined : branch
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
    await this.ensureHerdrExcluded(input.repository)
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

  async getDiffStat(worktree: string, baseBranch: string): Promise<DiffStat | undefined> {
    if (!existsSync(join(worktree, ".git"))) return undefined

    // Polled while the agent works, so never take the worktree's index lock.
    const base = ["--no-optional-locks", "-C", worktree]
    const mergeBase = await this.runOrThrow([...base, "merge-base", baseBranch, "HEAD"])
    const [tracked, untracked] = await Promise.all([
      this.runOrThrow([...base, "diff", "--numstat", "--summary", mergeBase.stdout.trim()]),
      this.runOrThrow([...base, "ls-files", "--others", "--exclude-standard", "-z"]),
    ])

    const stat: DiffStat = { files: 0, newFiles: 0, insertions: 0, deletions: 0 }
    for (const line of tracked.stdout.split("\n")) {
      if (line.startsWith(" create mode ")) {
        stat.newFiles += 1
        continue
      }
      const [insertions, deletions] = line.split("\t")
      if (insertions === undefined || deletions === undefined) continue
      stat.files += 1
      stat.insertions += Number.parseInt(insertions, 10) || 0
      stat.deletions += Number.parseInt(deletions, 10) || 0
    }
    for (const path of untracked.stdout.split("\0")) {
      if (path === "") continue
      stat.files += 1
      stat.newFiles += 1
      stat.insertions += await countNewFileLines(join(worktree, path))
    }
    return stat
  }

  async isWorktreeRegistered(
    repositoryPath: string,
    path: string,
    expected?: WorktreeIdentity,
  ): Promise<boolean> {
    const repository = await this.resolveRepositoryRoot(repositoryPath)
    if (repository === undefined) return false
    const allowedRootPath = join(repository, ".herdr", "worktrees")
    let target: string
    let allowedRoot: string
    try {
      if (
        lstatSync(join(repository, ".herdr")).isSymbolicLink() ||
        lstatSync(allowedRootPath).isSymbolicLink()
      ) {
        return false
      }
      allowedRoot = realpathSync(allowedRootPath)
      target = realpathSync(resolve(path))
      if (!statSync(target).isDirectory()) return false
    } catch {
      return false
    }
    const relativePath = relative(allowedRoot, target)
    if (
      relativePath === "" ||
      relativePath === ".." ||
      relativePath.startsWith(`..${sep}`) ||
      isAbsolute(relativePath) ||
      relativePath.includes(sep)
    ) {
      return false
    }
    const registered = await this.listRegisteredWorktrees(repository)
    const entry = registered.find((candidate) => candidate.path === target)
    if (entry === undefined) return false
    if (expected === undefined) return true

    const executionSuffix = expected.executionId.replace(/[^a-z0-9]/gi, "").toLowerCase().slice(-6)
    return (
      entry.branch === `refs/heads/${expected.branch}` &&
      basename(target).endsWith(`-${executionSuffix}`)
    )
  }

  async removeWorktree(input: RemoveWorktreeInput): Promise<void> {
    const repository = await this.resolveRepositoryRoot(input.repository)
    if (repository === undefined) {
      throw new UnsafeWorktreeRemovalError("Refusing to remove a worktree from an invalid repository.")
    }

    const allowedRootPath = join(repository, ".herdr", "worktrees")
    let allowedRoot: string
    let worktree: string
    try {
      if (
        lstatSync(join(repository, ".herdr")).isSymbolicLink() ||
        lstatSync(allowedRootPath).isSymbolicLink()
      ) {
        throw new UnsafeWorktreeRemovalError(
          "Refusing to remove a task worktree through a symlinked worktree root.",
        )
      }
      allowedRoot = realpathSync(allowedRootPath)
      worktree = realpathSync(input.path)
      if (!isPathWithin(repository, allowedRoot)) {
        throw new UnsafeWorktreeRemovalError(
          "Refusing to remove a worktree root outside the canonical repository.",
        )
      }
    } catch (error) {
      if (error instanceof UnsafeWorktreeRemovalError) throw error
      throw new UnsafeWorktreeRemovalError("Refusing to remove an unresolvable task worktree path.")
    }

    const relativePath = relative(allowedRoot, worktree)
    if (
      relativePath === "" ||
      relativePath === ".." ||
      relativePath.startsWith(`..${sep}`) ||
      isAbsolute(relativePath) ||
      relativePath.includes(sep)
    ) {
      throw new UnsafeWorktreeRemovalError(
        `Refusing to remove worktree outside the task worktree root: ${worktree}`,
      )
    }

    const registered = await this.listRegisteredWorktrees(repository)
    const matchingWorktree = registered.find((entry) => entry.path === worktree)
    const executionSuffix = input.executionId.replace(/[^a-z0-9]/gi, "").toLowerCase().slice(-6)
    if (
      matchingWorktree === undefined ||
      matchingWorktree.branch !== `refs/heads/${input.branch}` ||
      !basename(worktree).endsWith(`-${executionSuffix}`)
    ) {
      throw new UnsafeWorktreeRemovalError(
        `Refusing to remove a worktree that does not match execution ${input.executionId}: ${worktree}`,
      )
    }

    const dirty = await this.hasUncommittedChanges(worktree)
    if (dirty && !input.allowDirty) throw new DirtyWorktreeError(worktree)

    const args = ["-C", repository, "worktree", "remove"]
    if (dirty) args.push("--force")
    args.push(worktree)
    await this.runOrThrow(args)
  }

  private async ensureHerdrExcluded(repository: string): Promise<void> {
    const result = await this.run(["-C", repository, "rev-parse", "--git-dir"])
    if (result.exitCode !== 0) return
    const gitDir = result.stdout.trim()
    const gitDirPath = isAbsolute(gitDir) ? gitDir : join(repository, gitDir)
    const excludePath = join(gitDirPath, "info", "exclude")
    const marker = ".herdr/"

    mkdirSync(dirname(excludePath), { recursive: true })

    let content = ""
    if (existsSync(excludePath)) {
      content = readFileSync(excludePath, "utf8")
    }

    if (content.split("\n").some((line) => line.trim() === marker)) return
    const separator = content.length > 0 && !content.endsWith("\n") ? "\n" : ""
    writeFileSync(excludePath, `${content}${separator}${marker}\n`, "utf8")
  }

  private async listRegisteredWorktrees(
    repository: string,
  ): Promise<Array<{ path: string; branch?: string }>> {
    const listed = await this.runOrThrow(["-C", repository, "worktree", "list", "--porcelain"])
    return listed.stdout.split("\n").reduce<Array<{ path: string; branch?: string }>>(
      (worktrees, line) => {
        if (line === "") return worktrees
        if (line.startsWith("worktree ")) {
          worktrees.push({ path: canonicalPath(line.slice("worktree ".length)) })
        } else if (line.startsWith("branch ")) {
          const current = worktrees.at(-1)
          if (current) current.branch = line.slice("branch ".length)
        }
        return worktrees
      },
      [],
    )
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

async function countNewFileLines(path: string): Promise<number> {
  try {
    const stats = await lstat(path)
    if (!stats.isFile() || stats.size > MAX_NEW_FILE_LINE_COUNT_BYTES) return 0
    const content = await readFile(path)
    if (content.subarray(0, BINARY_SNIFF_BYTES).includes(0)) return 0
    let lines = 0
    for (const byte of content) {
      if (byte === 10) lines += 1
    }
    return content.length > 0 && content[content.length - 1] !== 10 ? lines + 1 : lines
  } catch {
    return 0
  }
}

function canonicalPath(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

function isPathWithin(root: string, path: string): boolean {
  const relativePath = relative(root, path)
  return relativePath !== "" && relativePath !== ".." &&
    !relativePath.startsWith(`..${sep}`) && !isAbsolute(relativePath)
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
