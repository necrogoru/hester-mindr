import type { Project } from "../domain/project.ts"
import type { GitClient } from "../infrastructure/git/git-client.ts"

export async function resolveMcpProject(
  git: Pick<GitClient, "resolveRepositoryRoot">,
  cwd: string,
  projects: Project[],
): Promise<Project> {
  const root = await git.resolveRepositoryRoot(cwd)
  if (!root) throw new Error("Unable to determine the current project from the working directory.")
  const matches = projects.filter((project) => project.repository === root)
  if (matches.length !== 1 || !matches[0]) {
    throw new Error("The current project must match exactly one registered project.")
  }
  return matches[0]
}
