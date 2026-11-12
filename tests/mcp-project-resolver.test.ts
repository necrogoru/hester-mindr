import { describe, expect, test } from "bun:test"
import { resolveMcpProject } from "../src/app/mcp-project-resolver.ts"

const project = { repository: "/projects/example", name: "example", baseBranch: "main", createdAt: "2026-01-01T00:00:00.000Z" }

describe("resolveMcpProject", () => {
  test("selects the registered project returned by Git for a checkout or linked worktree", async () => {
    const git = { resolveRepositoryRoot: async () => project.repository }
    expect(await resolveMcpProject(git, "/worktree/nested", [project])).toEqual(project)
  })

  test("rejects a directory that is not a Git repository", async () => {
    const git = { resolveRepositoryRoot: async () => undefined }
    await expect(resolveMcpProject(git, "/outside", [project])).rejects.toThrow("current project")
  })

  test("rejects an unregistered or ambiguous project", async () => {
    const git = { resolveRepositoryRoot: async () => project.repository }
    await expect(resolveMcpProject(git, "/cwd", [])).rejects.toThrow("registered")
    await expect(resolveMcpProject(git, "/cwd", [project, project])).rejects.toThrow("registered")
  })
})
