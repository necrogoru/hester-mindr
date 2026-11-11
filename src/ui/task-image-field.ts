import {
  BoxRenderable,
  InputRenderable,
  TextRenderable,
  type CliRenderer,
  type KeyEvent,
} from "@opentui/core"
import {
  MAX_TASK_IMAGES,
  type TaskImage,
} from "../domain/task-image.ts"
import {
  NoClipboardImageError,
  type TaskImageAttacher,
} from "../app/task-image-service.ts"
import type { ClipboardClient } from "../infrastructure/clipboard/clipboard-client.ts"
import { formatImageSize } from "./task-image-format.ts"

export class TaskImageField extends BoxRenderable {
  private readonly input: InputRenderable
  private readonly list: TextRenderable
  private readonly status: TextRenderable
  private readonly attacher: TaskImageAttacher
  private readonly clipboard: ClipboardClient
  private attached: TaskImage[] = []
  private repository = ""
  private taskId = ""
  private busy = false

  constructor(renderer: CliRenderer, attacher: TaskImageAttacher, clipboard: ClipboardClient) {
    super(renderer, {
      id: "task-form-images",
      width: "100%",
      flexDirection: "column",
      gap: 0,
    })

    this.attacher = attacher
    this.clipboard = clipboard
    this.input = new InputRenderable(renderer, {
      id: "task-form-image-input",
      width: "100%",
      placeholder: "Image path or URL",
    })
    this.list = new TextRenderable(renderer, {
      id: "task-form-image-list",
      content: "No images attached.",
      width: "100%",
      wrapMode: "word",
    })
    this.status = new TextRenderable(renderer, {
      id: "task-form-image-status",
      content: "",
      width: "100%",
      wrapMode: "word",
      fg: "#888888",
    })

    this.add(
      new TextRenderable(renderer, {
        id: "task-form-images-label",
        content: "Images",
      }),
    )
    this.add(this.input)
    this.add(this.list)
    this.add(this.status)
    this.add(
      new TextRenderable(renderer, {
        id: "task-form-images-hint",
        content: "Enter attach · ctrl+v paste image · ctrl+o file · ctrl+x remove last",
        fg: "#888888",
      }),
    )
  }

  get value(): TaskImage[] {
    return [...this.attached]
  }

  open(repository: string, taskId: string, images: readonly TaskImage[]): void {
    this.repository = repository
    this.taskId = taskId
    this.attached = images.map((image) => ({ ...image }))
    this.input.value = ""
    this.busy = false
    this.setStatus("")
    this.renderList()
  }

  override focus(): void {
    this.input.focus()
  }

  override blur(): void {
    this.input.blur()
  }

  handleKey(key: KeyEvent): boolean {
    if (key.name === "return") {
      void this.attachTyped()
      return true
    }
    if (key.ctrl && key.name === "v") {
      void this.pasteImage()
      return true
    }
    if (key.ctrl && key.name === "o") {
      void this.pickFile()
      return true
    }
    if (key.ctrl && key.name === "x") {
      this.removeLast()
      return true
    }
    return false
  }

  private async attachTyped(): Promise<void> {
    const value = this.input.value.trim()
    if (value.length === 0) {
      this.setStatus("Type an image path or URL.", true)
      return
    }
    await this.run(async () => {
      const image = /^https?:\/\//i.test(value)
        ? await this.attacher.addFromUrl(
          this.repository,
          this.taskId,
          value,
          this.attached.length,
        )
        : await this.attacher.addFromPath(
          this.repository,
          this.taskId,
          value,
          this.attached.length,
        )
      this.attached.push(image)
      this.input.value = ""
      this.renderList()
    })
  }

  private async pasteImage(): Promise<void> {
    await this.run(async () => {
      try {
        const image = await this.attacher.addFromClipboard(
          this.repository,
          this.taskId,
          this.attached.length,
        )
        this.attached.push(image)
        this.input.value = ""
        this.renderList()
      } catch (error) {
        if (!(error instanceof NoClipboardImageError)) throw error
        const text = await this.clipboard.readText?.()
        if (text !== undefined && text.trim().length > 0) {
          this.input.insertText(text.trim())
          this.setStatus("Clipboard text pasted. Press Enter to attach it.")
          return
        }
        throw error
      }
    })
  }

  private async pickFile(): Promise<void> {
    await this.run(async () => {
      const path = await this.attacher.pickImageFile()
      if (path === undefined) {
        this.setStatus("No file selected.")
        return
      }
      const image = await this.attacher.addFromPath(
        this.repository,
        this.taskId,
        path,
        this.attached.length,
        "picker",
      )
      this.attached.push(image)
      this.renderList()
    })
  }

  private removeLast(): void {
    if (this.busy) return
    const removed = this.attached.pop()
    if (removed === undefined) {
      this.setStatus("There is no image to remove.", true)
      return
    }
    this.renderList()
    this.setStatus(`Removed ${removed.fileName}. Save the task to apply it.`)
  }

  private async run(action: () => Promise<void>): Promise<void> {
    if (this.busy) return
    if (this.attached.length >= MAX_TASK_IMAGES) {
      this.setStatus(`A task can have at most ${MAX_TASK_IMAGES} images.`, true)
      return
    }
    this.busy = true
    this.setStatus("Adding image...")
    try {
      await action()
    } catch (error) {
      this.setStatus(error instanceof Error ? error.message : String(error), true)
    } finally {
      this.busy = false
    }
  }

  private renderList(): void {
    if (this.attached.length === 0) {
      this.list.content = "No images attached."
      return
    }
    this.list.content = this.attached
      .map((image, index) => {
        const source = image.source === "url" ? image.sourceRef ?? "URL" : image.source
        return `${index + 1}. ${image.fileName} · ${formatImageSize(image.sizeBytes)} · ${truncate(source, 48)}`
      })
      .join("\n")
  }

  private setStatus(message: string, error = false): void {
    this.status.content = message
    this.status.fg = error ? "#ff5555" : "#888888"
  }
}

function truncate(value: string, maxLength: number): string {
  return value.length <= maxLength ? value : `${value.slice(0, maxLength - 1)}…`
}
