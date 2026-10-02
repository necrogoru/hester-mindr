import { describe, expect, test } from "bun:test"
import { resolveSessionRepository } from "../src/app/repository-resolver.ts"
import { FakeGitClient } from "./fakes.ts"

describe("resolveSessionRepository", () => {
  test("prefers the detected repository root", async () => {
    const git = new FakeGitClient()
    git.resolveRepositoryRootResult = "/detected/repo"

    const resolution = await resolveSessionRepository(git, "/cwd", "/configured/repo")

    expect(resolution).toEqual({ repository: "/detected/repo", source: "detected" })
    expect(git.resolveRepositoryRootCalls).toEqual(["/cwd"])
  })

  test("falls back to the configured repository when detection returns undefined", async () => {
    const git = new FakeGitClient()

    const resolution = await resolveSessionRepository(git, "/cwd", "/configured/repo")

    expect(resolution).toEqual({ repository: "/configured/repo", source: "config" })
  })

  test("falls back to the configured repository when detection fails", async () => {
    const git = new FakeGitClient()
    git.resolveRepositoryRootError = new Error("git missing")

    const resolution = await resolveSessionRepository(git, "/cwd", "/configured/repo")

    expect(resolution).toEqual({ repository: "/configured/repo", source: "config" })
  })

  test("treats a blank detection as no detection", async () => {
    const git = new FakeGitClient()
    git.resolveRepositoryRootResult = "   "

    const resolution = await resolveSessionRepository(git, "/cwd", "/configured/repo")

    expect(resolution).toEqual({ repository: "/configured/repo", source: "config" })
  })
})
