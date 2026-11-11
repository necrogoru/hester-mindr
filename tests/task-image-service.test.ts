import { afterEach, describe, expect, test } from "bun:test"
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { MAX_TASK_IMAGES } from "../src/domain/task-image.ts"
import {
  NoClipboardImageError,
  TaskImageService,
  type ClipboardImageReader,
  type ImageDownloader,
  type ImageFilePicker,
  type ImageStore,
} from "../src/app/task-image-service.ts"

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01])
const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00])

class FakeImageStore implements ImageStore {
  readonly files = new Map<string, Uint8Array>()
  readonly savedFrom: Array<{ fileName: string; sourcePath: string }> = []
  pruned: Array<{ repository: string; taskId: string; keepPaths: readonly string[] }> = []
  removed: Array<{ repository: string; taskId: string }> = []

  taskDir(repository: string, taskId: string): string {
    return `/state/attachments/${repository.replaceAll("/", "_")}/${taskId}`
  }

  async saveFile(
    repository: string,
    taskId: string,
    fileName: string,
    sourcePath: string,
  ): Promise<string> {
    const bytes = new Uint8Array(await Bun.file(sourcePath).arrayBuffer())
    const path = `${this.taskDir(repository, taskId)}/${fileName}`
    this.files.set(path, bytes)
    this.savedFrom.push({ fileName, sourcePath })
    return path
  }

  async saveBytes(
    repository: string,
    taskId: string,
    fileName: string,
    bytes: Uint8Array,
  ): Promise<string> {
    const path = `${this.taskDir(repository, taskId)}/${fileName}`
    this.files.set(path, bytes)
    return path
  }

  async prune(repository: string, taskId: string, keepPaths: readonly string[]): Promise<void> {
    this.pruned.push({ repository, taskId, keepPaths })
    for (const path of [...this.files.keys()]) {
      if (path.startsWith(`${this.taskDir(repository, taskId)}/`) && !keepPaths.includes(path)) {
        this.files.delete(path)
      }
    }
  }

  async removeTask(repository: string, taskId: string): Promise<void> {
    this.removed.push({ repository, taskId })
    for (const path of [...this.files.keys()]) {
      if (path.startsWith(`${this.taskDir(repository, taskId)}/`)) this.files.delete(path)
    }
  }
}

class FakeClipboardImageReader implements ClipboardImageReader {
  image: Uint8Array | undefined
  error: Error | undefined

  async read(): Promise<Uint8Array | undefined> {
    if (this.error) throw this.error
    return this.image
  }
}

class FakeImageFilePicker implements ImageFilePicker {
  path: string | undefined
  async pick(): Promise<string | undefined> {
    return this.path
  }
}

class FakeImageDownloader implements ImageDownloader {
  bytes = JPEG_BYTES
  fileName: string | undefined = "photo.jpg"
  error: Error | undefined
  readonly calls: Array<{ url: string; maxBytes: number }> = []

  async download(url: string, maxBytes: number): Promise<{ bytes: Uint8Array; fileName?: string }> {
    this.calls.push({ url, maxBytes })
    if (this.error) throw this.error
    return { bytes: this.bytes, fileName: this.fileName }
  }
}

interface Harness {
  service: TaskImageService
  store: FakeImageStore
  clipboard: FakeClipboardImageReader
  picker: FakeImageFilePicker
  downloader: FakeImageDownloader
  dir: string
}

let cleanupDir: string | undefined

afterEach(async () => {
  if (cleanupDir !== undefined) {
    await rm(cleanupDir, { recursive: true, force: true })
    cleanupDir = undefined
  }
})

async function makeHarness(): Promise<Harness> {
  const dir = await mkdtemp(join(tmpdir(), "hester-images-"))
  cleanupDir = dir
  const store = new FakeImageStore()
  const clipboard = new FakeClipboardImageReader()
  const picker = new FakeImageFilePicker()
  const downloader = new FakeImageDownloader()
  const service = new TaskImageService({
    store,
    clipboard,
    picker,
    downloader,
    now: () => new Date("2024-01-02T03:04:05.000Z"),
    createId: () => "image-id-12345678",
  })
  return { service, store, clipboard, picker, downloader, dir }
}

async function writeTempFile(dir: string, name: string, bytes: Uint8Array): Promise<string> {
  const path = join(dir, name)
  await writeFile(path, bytes)
  return path
}

describe("TaskImageService.addFromPath", () => {
  test("copies a supported image and records its metadata", async () => {
    const { service, store, dir } = await makeHarness()
    const source = await writeTempFile(dir, "Screenshot 2024.PNG", PNG_BYTES)

    const image = await service.addFromPath("/repo/shop", "TASK-001", source)

    expect(image.fileName).toBe("screenshot-2024.png")
    expect(image.mimeType).toBe("image/png")
    expect(image.sizeBytes).toBe(PNG_BYTES.length)
    expect(image.source).toBe("path")
    expect(image.sourceRef).toBe(source)
    expect(image.addedAt).toBe("2024-01-02T03:04:05.000Z")
    expect(image.id).toBe("image-id-12345678")
    expect(store.files.get(image.path)).toEqual(PNG_BYTES)
    expect([...store.files.keys()]).toEqual(["/state/attachments/_repo_shop/TASK-001/image-id-screenshot-2024.png"])
  })

  test("accepts a picker source", async () => {
    const { service, dir } = await makeHarness()
    const source = await writeTempFile(dir, "mockup.jpg", JPEG_BYTES)

    const image = await service.addFromPath("/repo/shop", "TASK-001", source, 0, "picker")

    expect(image.source).toBe("picker")
  })

  test("rejects files that are not supported images", async () => {
    const { service, dir } = await makeHarness()
    const source = await writeTempFile(dir, "notes.txt", new TextEncoder().encode("hello"))

    await expect(service.addFromPath("/repo/shop", "TASK-001", source)).rejects.toThrow(
      "Unsupported image format",
    )
  })

  test("rejects missing files", async () => {
    const { service } = await makeHarness()

    await expect(
      service.addFromPath("/repo/shop", "TASK-001", "/does/not/exist.png"),
    ).rejects.toThrow("Image not found")
  })

  test("rejects tasks that reached the attachment limit", async () => {
    const { service, dir } = await makeHarness()
    const source = await writeTempFile(dir, "shot.png", PNG_BYTES)

    await expect(
      service.addFromPath("/repo/shop", "TASK-001", source, MAX_TASK_IMAGES),
    ).rejects.toThrow(`at most ${MAX_TASK_IMAGES} images`)
  })

  test("resolves relative paths against the task repository", async () => {
    const { service, dir } = await makeHarness()
    const repository = await realpath(dir)
    await writeTempFile(repository, "relative.png", PNG_BYTES)

    const image = await service.addFromPath(repository, "TASK-001", "relative.png")

    expect(image.sourceRef).toBe(join(repository, "relative.png"))
  })
})

describe("TaskImageService.addFromUrl", () => {
  test("downloads and stores an image", async () => {
    const { service, store, downloader } = await makeHarness()

    const image = await service.addFromUrl(
      "/repo/shop",
      "TASK-001",
      "https://example.com/designs/photo.jpg?size=large",
    )

    expect(downloader.calls[0]?.url).toBe("https://example.com/designs/photo.jpg?size=large")
    expect(downloader.calls[0]?.maxBytes).toBeGreaterThan(0)
    expect(image.fileName).toBe("photo.jpg")
    expect(image.source).toBe("url")
    expect(image.sourceRef).toBe("https://example.com/designs/photo.jpg?size=large")
    expect(store.files.get(image.path)).toEqual(JPEG_BYTES)
  })

  test("falls back to a generated name when the download has none", async () => {
    const { service, downloader } = await makeHarness()
    downloader.fileName = undefined

    const image = await service.addFromUrl("/repo/shop", "TASK-001", "https://example.com/")

    expect(image.fileName).toBe("image.jpg")
  })

  test("rejects non-http URLs", async () => {
    const { service } = await makeHarness()

    await expect(
      service.addFromUrl("/repo/shop", "TASK-001", "file:///etc/passwd"),
    ).rejects.toThrow("Only http and https URLs")
  })

  test("rejects downloads that are not images", async () => {
    const { service, downloader } = await makeHarness()
    downloader.bytes = new TextEncoder().encode("not an image")

    await expect(
      service.addFromUrl("/repo/shop", "TASK-001", "https://example.com/a.txt"),
    ).rejects.toThrow("Unsupported image format")
  })
})

describe("TaskImageService.addFromClipboard", () => {
  test("stores a clipboard image as PNG when it has no name", async () => {
    const { service, clipboard, store } = await makeHarness()
    clipboard.image = PNG_BYTES

    const image = await service.addFromClipboard("/repo/shop", "TASK-001")

    expect(image.fileName).toBe("clipboard.png")
    expect(image.source).toBe("clipboard")
    expect(image.sourceRef).toBeUndefined()
    expect(store.files.get(image.path)).toEqual(PNG_BYTES)
  })

  test("throws a specific error when the clipboard has no image", async () => {
    const { service, clipboard } = await makeHarness()
    clipboard.image = undefined

    await expect(
      service.addFromClipboard("/repo/shop", "TASK-001"),
    ).rejects.toBeInstanceOf(NoClipboardImageError)
  })

  test("surfaces clipboard reader failures", async () => {
    const { service, clipboard } = await makeHarness()
    clipboard.error = new Error("osascript failed")

    await expect(service.addFromClipboard("/repo/shop", "TASK-001")).rejects.toThrow(
      "osascript failed",
    )
  })
})

describe("TaskImageService housekeeping", () => {
  test("returns the selected file path", async () => {
    const { service, picker } = await makeHarness()
    picker.path = "/tmp/shot.png"

    expect(await service.pickImageFile()).toBe("/tmp/shot.png")
  })

  test("prunes files that are no longer referenced", async () => {
    const { service, store } = await makeHarness()
    store.files.set("/state/attachments/_repo_shop/TASK-001/keep.png", PNG_BYTES)
    store.files.set("/state/attachments/_repo_shop/TASK-001/remove.png", PNG_BYTES)

    await service.pruneTaskDir("/repo/shop", "TASK-001", [
      {
        id: "1",
        fileName: "keep.png",
        mimeType: "image/png",
        sizeBytes: PNG_BYTES.length,
        path: "/state/attachments/_repo_shop/TASK-001/keep.png",
        source: "path",
        addedAt: "2024-01-02T03:04:05.000Z",
      },
    ])

    expect(store.files.has("/state/attachments/_repo_shop/TASK-001/keep.png")).toBe(true)
    expect(store.files.has("/state/attachments/_repo_shop/TASK-001/remove.png")).toBe(false)
  })

  test("removes a task attachment directory", async () => {
    const { service, store } = await makeHarness()

    await service.deleteTaskDir("/repo/shop", "TASK-001")

    expect(store.removed).toEqual([{ repository: "/repo/shop", taskId: "TASK-001" }])
  })
})
