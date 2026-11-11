import { readFile, stat } from "node:fs/promises"
import { homedir } from "node:os"
import { basename, extname, isAbsolute, join, resolve } from "node:path"
import {
  detectImageType,
  MAX_TASK_IMAGE_BYTES,
  MAX_TASK_IMAGES,
  type DetectedImageType,
  type TaskImage,
  type TaskImageSource,
} from "../domain/task-image.ts"

export interface ImageStore {
  saveBytes(
    repository: string,
    taskId: string,
    fileName: string,
    bytes: Uint8Array,
  ): Promise<string>
  prune(repository: string, taskId: string, keepPaths: readonly string[]): Promise<void>
  removeTask(repository: string, taskId: string): Promise<void>
}

export interface ClipboardImageReader {
  read(): Promise<Uint8Array | undefined>
}

export interface ImageFilePicker {
  pick(): Promise<string | undefined>
}

export interface DownloadedImage {
  bytes: Uint8Array
  fileName?: string
}

export interface ImageDownloader {
  download(url: string, maxBytes: number): Promise<DownloadedImage>
}

export class TaskImageError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "TaskImageError"
  }
}

export class ImageValidationError extends TaskImageError {
  constructor(message: string) {
    super(message)
    this.name = "ImageValidationError"
  }
}

export class NoClipboardImageError extends TaskImageError {
  constructor() {
    super("No image found in the clipboard.")
    this.name = "NoClipboardImageError"
  }
}

export class ImagePickerUnavailableError extends TaskImageError {
  constructor() {
    super("No system file picker is available. Type the image path instead.")
    this.name = "ImagePickerUnavailableError"
  }
}

export interface TaskImageServiceDeps {
  store: ImageStore
  clipboard: ClipboardImageReader
  picker: ImageFilePicker
  downloader: ImageDownloader
  now?: () => Date
  createId?: () => string
}

/** The image operations the task form needs; it depends on this narrow port, not the service. */
export interface TaskImageAttacher {
  addFromPath(
    repository: string,
    taskId: string,
    input: string,
    existingCount?: number,
    source?: Extract<TaskImageSource, "path" | "picker">,
  ): Promise<TaskImage>
  addFromUrl(repository: string, taskId: string, input: string, existingCount?: number): Promise<TaskImage>
  addFromClipboard(repository: string, taskId: string, existingCount?: number): Promise<TaskImage>
  pickImageFile(): Promise<string | undefined>
}

export interface TaskImageOperations extends TaskImageAttacher {
  pruneTaskDir(repository: string, taskId: string, keep: readonly TaskImage[]): Promise<void>
  deleteTaskDir(repository: string, taskId: string): Promise<void>
}

export class TaskImageService implements TaskImageOperations {
  private readonly now: () => Date
  private readonly createId: () => string

  constructor(private readonly deps: TaskImageServiceDeps) {
    this.now = deps.now ?? (() => new Date())
    this.createId = deps.createId ?? (() => crypto.randomUUID())
  }

  async addFromPath(
    repository: string,
    taskId: string,
    input: string,
    existingCount = 0,
    source: Extract<TaskImageSource, "path" | "picker"> = "path",
  ): Promise<TaskImage> {
    this.ensureBudget(existingCount)
    const path = resolveInputPath(repository, input)
    let info
    try {
      info = await stat(path)
    } catch {
      throw new ImageValidationError(`Image not found: ${path}`)
    }
    if (!info.isFile()) {
      throw new ImageValidationError(`Image path is not a file: ${path}`)
    }
    if (info.size > MAX_TASK_IMAGE_BYTES) {
      throw new ImageValidationError(this.tooLargeMessage())
    }

    const bytes = new Uint8Array(await readFile(path))
    const type = this.requireImageType(bytes)
    return this.storeImage(repository, taskId, bytes, type, basename(path), source, path)
  }

  async addFromUrl(
    repository: string,
    taskId: string,
    input: string,
    existingCount = 0,
  ): Promise<TaskImage> {
    this.ensureBudget(existingCount)
    let url: URL
    try {
      url = new URL(input)
    } catch {
      throw new ImageValidationError(`Invalid image URL: ${input}`)
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw new ImageValidationError("Only http and https URLs are supported.")
    }

    const downloaded = await this.deps.downloader.download(input, MAX_TASK_IMAGE_BYTES)
    if (downloaded.bytes.length > MAX_TASK_IMAGE_BYTES) {
      throw new ImageValidationError(this.tooLargeMessage())
    }
    const type = this.requireImageType(downloaded.bytes)
    const fileName = downloaded.fileName ?? fileNameFromUrl(url) ?? "image"
    return this.storeImage(repository, taskId, downloaded.bytes, type, fileName, "url", input)
  }

  async addFromClipboard(
    repository: string,
    taskId: string,
    existingCount = 0,
  ): Promise<TaskImage> {
    this.ensureBudget(existingCount)
    const bytes = await this.deps.clipboard.read()
    if (bytes === undefined) throw new NoClipboardImageError()
    if (bytes.length > MAX_TASK_IMAGE_BYTES) {
      throw new ImageValidationError(this.tooLargeMessage())
    }
    const type = this.requireImageType(bytes)
    return this.storeImage(repository, taskId, bytes, type, "clipboard", "clipboard")
  }

  async pickImageFile(): Promise<string | undefined> {
    return this.deps.picker.pick()
  }

  async pruneTaskDir(
    repository: string,
    taskId: string,
    keep: readonly TaskImage[],
  ): Promise<void> {
    await this.deps.store.prune(repository, taskId, keep.map((image) => image.path))
  }

  async deleteTaskDir(repository: string, taskId: string): Promise<void> {
    await this.deps.store.removeTask(repository, taskId)
  }

  private ensureBudget(existingCount: number): void {
    if (existingCount >= MAX_TASK_IMAGES) {
      throw new ImageValidationError(`A task can have at most ${MAX_TASK_IMAGES} images.`)
    }
  }

  private tooLargeMessage(): string {
    return `Image is larger than ${Math.floor(MAX_TASK_IMAGE_BYTES / 1024 / 1024)} MB.`
  }

  private requireImageType(bytes: Uint8Array): DetectedImageType {
    const type = detectImageType(bytes)
    if (type === undefined) {
      throw new ImageValidationError("Unsupported image format. Use PNG, JPEG, GIF, or WebP.")
    }
    return type
  }

  private async storeImage(
    repository: string,
    taskId: string,
    bytes: Uint8Array,
    type: DetectedImageType,
    originalName: string,
    source: TaskImageSource,
    sourceRef?: string,
  ): Promise<TaskImage> {
    const id = this.createId()
    const fileName = normalizeFileName(originalName, type.extension)
    const storedName = `${id.slice(0, 8)}-${fileName}`
    const storedPath = await this.deps.store.saveBytes(repository, taskId, storedName, bytes)
    const image: TaskImage = {
      id,
      fileName,
      mimeType: type.mimeType,
      sizeBytes: bytes.length,
      path: storedPath,
      source,
      addedAt: this.now().toISOString(),
    }
    if (sourceRef !== undefined) image.sourceRef = sourceRef
    return image
  }
}

function resolveInputPath(repository: string, input: string): string {
  const trimmed = input.trim()
  const expanded =
    trimmed === "~"
      ? homedir()
      : trimmed.startsWith("~/")
        ? join(homedir(), trimmed.slice(2))
        : trimmed
  return isAbsolute(expanded) ? expanded : resolve(repository, expanded)
}

function fileNameFromUrl(url: URL): string | undefined {
  const last = url.pathname.split("/").filter((segment) => segment !== "").at(-1)
  if (last === undefined) return undefined
  try {
    return decodeURIComponent(last)
  } catch {
    return last
  }
}

function normalizeFileName(originalName: string, extension: string): string {
  const base = basename(originalName, extname(originalName))
  const slug = base
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "")
  return `${slug.length > 0 ? slug : "image"}.${extension}`
}
