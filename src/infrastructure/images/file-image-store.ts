import { createHash } from "node:crypto"
import { mkdir, readdir, rm, writeFile } from "node:fs/promises"
import { basename, join, resolve } from "node:path"
import type { ImageStore } from "../../app/task-image-service.ts"

export class FileImageStore implements ImageStore {
  constructor(private readonly stateDir: string) {}

  async saveBytes(
    repository: string,
    taskId: string,
    fileName: string,
    bytes: Uint8Array,
  ): Promise<string> {
    const dir = this.taskDir(repository, taskId)
    await mkdir(dir, { recursive: true })
    const path = join(dir, safeSegment(fileName, "image"))
    await writeFile(path, bytes)
    return path
  }

  async prune(repository: string, taskId: string, keepPaths: readonly string[]): Promise<void> {
    const dir = this.taskDir(repository, taskId)
    let entries: string[]
    try {
      entries = await readdir(dir)
    } catch {
      return
    }
    const keep = new Set(keepPaths.map((path) => resolve(path)))
    for (const entry of entries) {
      const path = resolve(join(dir, entry))
      if (keep.has(path)) continue
      await rm(path, { recursive: true, force: true })
    }
  }

  async removeTask(repository: string, taskId: string): Promise<void> {
    await rm(this.taskDir(repository, taskId), { recursive: true, force: true })
  }

  taskDir(repository: string, taskId: string): string {
    return join(
      this.stateDir,
      "attachments",
      repositoryKey(repository),
      safeSegment(taskId, "task"),
    )
  }
}

function repositoryKey(repository: string): string {
  const name = safeSegment(basename(repository).toLowerCase(), "repo").slice(0, 24)
  const hash = createHash("sha256").update(repository).digest("hex").slice(0, 8)
  return `${name}-${hash}`
}

function safeSegment(value: string, fallback: string): string {
  const cleaned = value.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "")
  return cleaned.length > 0 ? cleaned : fallback
}
