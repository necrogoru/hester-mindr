import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { BunGitClient } from "../src/infrastructure/git/git-client.ts"

const git = new BunGitClient()
let root: string

async function runGit(args: string[]): Promise<void> {
  const proc = Bun.spawn(["git", ...args], { stdout: "pipe", stderr: "pipe" })
  const code = await proc.exited
  if (code !== 0) {
    const stderr = await new Response(proc.stderr).text()
    throw new Error(`git ${args.join(" ")} failed: ${stderr}`)
  }
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "hester-mindr-git-"))
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

describe("BunGitClient.resolveRepositoryRoot", () => {
  test("returns the repository root for the repository directory", async () => {
    await runGit(["init", "-q", root])
    expect(await git.resolveRepositoryRoot(root)).toBe(realpathSync(root))
  })

  test("returns the repository root from a nested subdirectory", async () => {
    await runGit(["init", "-q", root])
    const nested = join(root, "packages", "app")
    mkdirSync(nested, { recursive: true })
    expect(await git.resolveRepositoryRoot(nested)).toBe(realpathSync(root))
  })

  test("returns the main repository root from inside a linked worktree", async () => {
    await runGit(["init", "-q", root])
    await runGit([
      "-C",
      root,
      "-c",
      "user.email=test@example.com",
      "-c",
      "user.name=Test",
      "commit",
      "--allow-empty",
      "-q",
      "-m",
      "init",
    ])

    const worktree = mkdtempSync(join(tmpdir(), "hester-mindr-wt-"))
    try {
      await runGit(["-C", root, "worktree", "add", "-q", "-b", "feature", worktree])
      expect(await git.resolveRepositoryRoot(worktree)).toBe(realpathSync(root))
    } finally {
      rmSync(worktree, { recursive: true, force: true })
    }
  })

  test("returns undefined outside a repository", async () => {
    expect(await git.resolveRepositoryRoot(root)).toBeUndefined()
  })
})

describe("BunGitClient.getCurrentBranch", () => {
  test("returns the checked-out branch for a repository", async () => {
    await runGit(["init", "-q", root])
    await runGit(["-C", root, "checkout", "-b", "feature/project-base"])

    expect(await git.getCurrentBranch(root)).toBe("feature/project-base")
  })
})

describe("BunGitClient.removeWorktree", () => {
  async function createCommittedRepository(): Promise<string> {
    await runGit(["init", "-q", root])
    await runGit([
      "-C",
      root,
      "-c",
      "user.email=test@example.com",
      "-c",
      "user.name=Test",
      "commit",
      "--allow-empty",
      "-q",
      "-m",
      "init",
    ])
    return root
  }

  test("removes only the registered task worktree and retains its branch", async () => {
    await createCommittedRepository()
    const worktree = join(root, ".herdr", "worktrees", "task-001-shop-a1b2c3")
    await git.createWorktree({
      repository: root,
      path: worktree,
      branch: "agent/task-001-shop-a1b2c3",
      baseBranch: "HEAD",
    })

    await git.removeWorktree({
      repository: root,
      path: worktree,
      executionId: "exec-a1b2c3",
      branch: "agent/task-001-shop-a1b2c3",
      allowDirty: false,
    })

    expect(existsSync(worktree)).toBe(false)
    expect(await git.branchExists("agent/task-001-shop-a1b2c3", root)).toBe(true)
  })

  test("requires explicit authorization before removing a dirty worktree", async () => {
    await createCommittedRepository()
    const worktree = join(root, ".herdr", "worktrees", "task-002-shop-dirty")
    await git.createWorktree({
      repository: root,
      path: worktree,
      branch: "agent/task-002-shop-dirty",
      baseBranch: "HEAD",
    })
    writeFileSync(join(worktree, "uncommitted.txt"), "keep unless confirmed", "utf8")

    await expect(
      git.removeWorktree({
        repository: root,
        path: worktree,
        executionId: "dirty",
        branch: "agent/task-002-shop-dirty",
        allowDirty: false,
      }),
    ).rejects.toThrow("uncommitted changes")
    expect(existsSync(join(worktree, "uncommitted.txt"))).toBe(true)

    await git.removeWorktree({
      repository: root,
      path: worktree,
      executionId: "dirty",
      branch: "agent/task-002-shop-dirty",
      allowDirty: true,
    })
    expect(existsSync(worktree)).toBe(false)
    expect(await git.branchExists("agent/task-002-shop-dirty", root)).toBe(true)
  })

  test("rejects paths outside the task worktree root", async () => {
    await createCommittedRepository()
    await expect(
      git.removeWorktree({
        repository: root,
        path: join(root, "src"),
        executionId: "exec-123456",
        branch: "agent/task-src-123456",
        allowDirty: true,
      }),
    ).rejects.toThrow("Refusing to remove")
  })

  test("rejects an unregistered directory directly under the worktree root", async () => {
    await createCommittedRepository()
    const unregistered = join(root, ".herdr", "worktrees", "not-a-git-worktree")
    mkdirSync(unregistered, { recursive: true })

    await expect(
      git.removeWorktree({
        repository: root,
        path: unregistered,
        executionId: "exec-123456",
        branch: "agent/task-123456",
        allowDirty: true,
      }),
    ).rejects.toThrow("does not match execution")
    expect(existsSync(unregistered)).toBe(true)
  })

  test("rejects a worktree symlink that resolves outside the allowed root", async () => {
    await createCommittedRepository()
    const allowedRoot = join(root, ".herdr", "worktrees")
    mkdirSync(allowedRoot, { recursive: true })
    const outside = mkdtempSync(join(tmpdir(), "hester-mindr-outside-"))
    const symlink = join(allowedRoot, "task-link")
    try {
      symlinkSync(outside, symlink)
      await expect(
        git.removeWorktree({
          repository: root,
          path: symlink,
          executionId: "exec-123456",
          branch: "agent/task-123456",
          allowDirty: true,
        }),
      ).rejects.toThrow("outside the task worktree root")
      expect(existsSync(outside)).toBe(true)
    } finally {
      rmSync(outside, { recursive: true, force: true })
    }
  })

  test("rejects a symlinked task worktree root", async () => {
    await createCommittedRepository()
    const herdrDirectory = join(root, ".herdr")
    mkdirSync(herdrDirectory, { recursive: true })
    const outside = mkdtempSync(join(tmpdir(), "hester-mindr-outside-root-"))
    symlinkSync(outside, join(herdrDirectory, "worktrees"))
    try {
      await expect(
        git.removeWorktree({
          repository: root,
          path: join(outside, "task-001-a1b2c3"),
          executionId: "exec-a1b2c3",
          branch: "agent/task-001-a1b2c3",
          allowDirty: true,
        }),
      ).rejects.toThrow("symlinked worktree root")
      expect(existsSync(outside)).toBe(true)
    } finally {
      rmSync(outside, { recursive: true, force: true })
    }
  })
})

describe("BunGitClient.isWorktreeRegistered", () => {
  test("accepts a registered task worktree but not the primary repository checkout", async () => {
    await runGit(["init", "-q", root])
    await runGit([
      "-C",
      root,
      "-c",
      "user.email=test@example.com",
      "-c",
      "user.name=Test",
      "commit",
      "--allow-empty",
      "-q",
      "-m",
      "init",
    ])
    const worktree = join(root, ".herdr", "worktrees", "task-001-shop-a1b2c3")
    await git.createWorktree({
      repository: root,
      path: worktree,
      branch: "agent/task-001-shop-a1b2c3",
      baseBranch: "HEAD",
    })

    expect(await git.isWorktreeRegistered(root, worktree)).toBe(true)
    expect(await git.isWorktreeRegistered(root, worktree, {
      executionId: "exec-a1b2c3",
      branch: "agent/task-001-shop-a1b2c3",
    })).toBe(true)
    expect(await git.isWorktreeRegistered(root, worktree, {
      executionId: "exec-a1b2c3",
      branch: "agent/another-task-a1b2c3",
    })).toBe(false)
    expect(await git.isWorktreeRegistered(root, worktree, {
      executionId: "exec-999999",
      branch: "agent/task-001-shop-a1b2c3",
    })).toBe(false)
    expect(await git.isWorktreeRegistered(root, root)).toBe(false)
  })

  test("returns false when Git retains a registration for a missing worktree directory", async () => {
    await runGit(["init", "-q", root])
    await runGit([
      "-C",
      root,
      "-c",
      "user.email=test@example.com",
      "-c",
      "user.name=Test",
      "commit",
      "--allow-empty",
      "-q",
      "-m",
      "init",
    ])
    const worktree = join(root, ".herdr", "worktrees", "task-001-missing-a1b2c3")
    await git.createWorktree({
      repository: root,
      path: worktree,
      branch: "agent/task-001-missing-a1b2c3",
      baseBranch: "HEAD",
    })
    rmSync(worktree, { recursive: true, force: true })

    expect(await git.isWorktreeRegistered(root, worktree)).toBe(false)
  })
})

describe("BunGitClient.getDiffStat", () => {
  async function commitAll(repository: string, message: string): Promise<void> {
    await runGit(["-C", repository, "add", "-A"])
    await runGit([
      "-C",
      repository,
      "-c",
      "user.email=test@example.com",
      "-c",
      "user.name=Test",
      "commit",
      "-q",
      "-m",
      message,
    ])
  }

  test("counts committed, uncommitted, and new files against the merge base", async () => {
    await runGit(["init", "-q", "-b", "main", root])
    writeFileSync(join(root, "a.txt"), "1\n2\n3\n", "utf8")
    writeFileSync(join(root, "gone.txt"), "x\ny\n", "utf8")
    await commitAll(root, "init")
    const worktree = join(root, ".herdr", "worktrees", "task-001-diff-a1b2c3")
    await git.createWorktree({
      repository: root,
      path: worktree,
      branch: "agent/task-001-diff-a1b2c3",
      baseBranch: "main",
    })

    writeFileSync(join(worktree, "a.txt"), "1\nchanged\n3\n", "utf8")
    await commitAll(worktree, "change a")
    rmSync(join(worktree, "gone.txt"))
    writeFileSync(join(worktree, "staged.txt"), "s1\ns2\n", "utf8")
    await runGit(["-C", worktree, "add", "staged.txt"])
    writeFileSync(join(worktree, "new.txt"), "n1\nn2", "utf8")
    writeFileSync(join(worktree, "bin.dat"), new Uint8Array([0, 1, 10, 2, 10]))
    writeFileSync(join(root, ".git", "info", "exclude"), "ignored.txt\n", { flag: "a" })
    writeFileSync(join(worktree, "ignored.txt"), "i1\ni2\ni3\n", "utf8")
    writeFileSync(join(root, "main-only.txt"), "m1\nm2\nm3\nm4\nm5\n", "utf8")
    await commitAll(root, "main moves ahead")

    expect(await git.getDiffStat(worktree, "main")).toEqual({
      files: 5,
      newFiles: 3,
      insertions: 5,
      deletions: 3,
    })
  })

  test("returns undefined when the worktree no longer exists", async () => {
    expect(await git.getDiffStat(join(root, "missing"), "main")).toBeUndefined()
  })
})
