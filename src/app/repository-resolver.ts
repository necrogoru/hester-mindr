import type { GitClient } from "../infrastructure/git/git-client.ts"

export type RepositorySource = "detected" | "config"

export interface RepositoryResolution {
  repository: string
  source: RepositorySource
}

/**
 * Chooses the repository for a session. The working directory wins so the app
 * can be launched inside any repository; the configured value is the fallback
 * for when the working directory is not inside a Git repository.
 */
export async function resolveSessionRepository(
  git: Pick<GitClient, "resolveRepositoryRoot">,
  cwd: string,
  configured: string,
): Promise<RepositoryResolution> {
  try {
    const detected = await git.resolveRepositoryRoot(cwd)
    if (detected !== undefined && detected.trim() !== "") {
      return { repository: detected, source: "detected" }
    }
  } catch {
    // Fall back to configuration when detection fails for any reason.
  }
  return { repository: configured, source: "config" }
}
