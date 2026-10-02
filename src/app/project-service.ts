import { basename } from "node:path"
import type { AppConfig } from "../config/config.ts"
import type { Project } from "../domain/project.ts"
import type { GitClient } from "../infrastructure/git/git-client.ts"
import type { TaskRepository } from "../infrastructure/persistence/json-task-repository.ts"

export class ProjectValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "ProjectValidationError"
  }
}

export class ProjectService {
  constructor(
    private readonly repository: TaskRepository,
    private readonly git: Pick<GitClient, "resolveRepositoryRoot" | "getCurrentBranch">,
    private readonly config: Pick<AppConfig, "baseBranch">,
    private readonly now: () => Date = () => new Date(),
  ) {}

  listProjects(): Project[] {
    return this.repository.listProjects()
  }

  getProject(repository: string): Project | undefined {
    return this.repository.getProject(repository)
  }

  async getProjectAvailability(): Promise<Map<string, boolean>> {
    const availability = await Promise.all(
      this.listProjects().map(async (project) => {
        try {
          const root = await this.git.resolveRepositoryRoot(project.repository)
          return [project.repository, root === project.repository] as const
        } catch {
          return [project.repository, false] as const
        }
      }),
    )
    return new Map(availability)
  }

  async resolveProject(path: string): Promise<Project> {
    return this.registerProject(path)
  }

  async registerProject(path: string): Promise<Project> {
    let repository: string | undefined
    try {
      repository = await this.git.resolveRepositoryRoot(path)
    } catch {
      repository = undefined
    }
    if (repository === undefined || repository.trim() === "") {
      throw new ProjectValidationError(`${path} is not inside a Git repository.`)
    }

    const existing = this.repository.getProject(repository)
    if (existing) return existing

    const baseBranch = await this.git.getCurrentBranch(repository) || this.config.baseBranch
    const project: Project = {
      repository,
      name: basename(repository) || repository,
      baseBranch,
      createdAt: this.now().toISOString(),
    }
    await this.repository.upsertProject(project)
    return project
  }
}
