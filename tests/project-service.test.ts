import { describe, expect, test } from "bun:test"
import { ProjectService } from "../src/app/project-service.ts"
import type { AppConfig } from "../src/config/config.ts"
import { FakeGitClient, InMemoryTaskRepository } from "./fakes.ts"

const FIXED_ISO = "2024-01-01T00:00:00.000Z"
const CONFIG: AppConfig = { repository: "/fallback", baseBranch: "main" }
const fixedNow = (): Date => new Date(FIXED_ISO)

describe("ProjectService", () => {
  test("resolves and registers the canonical repository with its checked-out branch", async () => {
    const repository = new InMemoryTaskRepository()
    const git = new FakeGitClient() as FakeGitClient & { currentBranchResult?: string }
    git.resolveRepositoryRootResult = "/projects/shop"
    git.currentBranchResult = "feature/catalog"
    const service = new ProjectService(repository, git, CONFIG, fixedNow)

    const project = await service.resolveProject("/projects/shop/packages/api")

    expect(project).toEqual({
      repository: "/projects/shop",
      name: "shop",
      baseBranch: "feature/catalog",
      createdAt: FIXED_ISO,
    })
    expect(repository.getProject("/projects/shop")).toEqual(project)
    expect(git.resolveRepositoryRootCalls).toEqual(["/projects/shop/packages/api"])
  })

  test("uses the configured base branch when Git has no current branch", async () => {
    const repository = new InMemoryTaskRepository()
    const git = new FakeGitClient()
    git.resolveRepositoryRootResult = "/projects/api"
    const service = new ProjectService(repository, git, CONFIG, fixedNow)

    const project = await service.resolveProject("/projects/api")

    expect(project.baseBranch).toBe("main")
  })

  test("returns a registered project without replacing its stored base branch", async () => {
    const repository = new InMemoryTaskRepository()
    const git = new FakeGitClient() as FakeGitClient & { currentBranchResult?: string }
    git.resolveRepositoryRootResult = "/projects/shop"
    git.currentBranchResult = "changed-branch"
    await repository.upsertProject({
      repository: "/projects/shop",
      name: "Shop source",
      baseBranch: "release",
      createdAt: FIXED_ISO,
    })
    const service = new ProjectService(repository, git, CONFIG, () => new Date("2025-01-01"))

    const project = await service.resolveProject("/projects/shop")

    expect(project.baseBranch).toBe("release")
    expect(project.name).toBe("Shop source")
  })

  test("rejects paths that are not inside a Git repository", async () => {
    const service = new ProjectService(new InMemoryTaskRepository(), new FakeGitClient(), CONFIG)

    await expect(service.resolveProject("/tmp/not-a-repository")).rejects.toThrow(
      "not inside a Git repository",
    )
  })

  test("reports registered projects whose paths are unavailable", async () => {
    const repository = new InMemoryTaskRepository()
    const git = new FakeGitClient()
    const service = new ProjectService(repository, git, CONFIG, fixedNow)
    await repository.upsertProject({
      repository: "/missing/shop",
      name: "shop",
      baseBranch: "main",
      createdAt: FIXED_ISO,
    })
    git.resolveRepositoryRootResult = undefined

    expect(await service.getProjectAvailability()).toEqual(new Map([["/missing/shop", false]]))
  })
})
