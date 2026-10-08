import {
  BoxRenderable,
  ScrollBoxRenderable,
  TextRenderable,
  type CliRenderer,
  type KeyEvent,
} from "@opentui/core"
import type { Task } from "../domain/task.ts"
import type { TaskExecution } from "../domain/execution.ts"
import type { BranchDiffStat } from "../domain/diff-stat.ts"
import type { ClipboardClient } from "../infrastructure/clipboard/clipboard-client.ts"
import {
  buildCopyOptions,
  copyOptionForKey,
  formatTaskDetails,
  type CopyOption,
} from "./task-content.ts"

export class TaskDetailsDialog extends BoxRenderable {
  private readonly renderer: CliRenderer
  private readonly clipboard: ClipboardClient
  private readonly scroll: ScrollBoxRenderable
  private readonly content: TextRenderable
  private readonly status: TextRenderable
  private readonly hint: TextRenderable
  private options: CopyOption[] = []

  constructor(renderer: CliRenderer, clipboard: ClipboardClient) {
    super(renderer, {
      id: "task-details",
      visible: false,
      position: "absolute",
      left: "15%",
      top: "10%",
      width: "70%",
      height: "70%",
      zIndex: 100,
      backgroundColor: "#1e1e1e",
      border: true,
      borderStyle: "rounded",
      title: "Task Details",
      flexDirection: "column",
      padding: 1,
      gap: 1,
    })

    this.renderer = renderer
    this.clipboard = clipboard
    this.scroll = new ScrollBoxRenderable(renderer, {
      id: "task-details-scroll",
      flexGrow: 1,
      width: "100%",
      scrollY: true,
      scrollX: false,
      viewportCulling: false,
    })
    this.content = new TextRenderable(renderer, {
      id: "task-details-content",
      content: "",
      width: "100%",
      wrapMode: "word",
    })
    this.scroll.add(this.content)
    this.add(this.scroll)
    this.status = new TextRenderable(renderer, {
      id: "task-details-status",
      content: "",
      fg: "#88cc88",
    })
    this.add(this.status)
    this.hint = new TextRenderable(renderer, {
      id: "task-details-hint",
      content: "",
      fg: "#888888",
    })
    this.add(this.hint)
  }

  open(task: Task, execution: TaskExecution | undefined, diff?: BranchDiffStat): void {
    this.content.content = formatTaskDetails(task, execution, diff)
    this.options = buildCopyOptions(task, execution, diff)
    this.status.content = ""
    this.hint.content = `↑↓ scroll · ${this.options.map((option) => `${option.key} ${option.label}`).join(" · ")} · Esc close`
    this.scroll.scrollTo(0)
    this.visible = true
  }

  close(): void {
    this.visible = false
  }

  handleKey(key: KeyEvent): boolean {
    if (key.name === "up" || key.name === "k") {
      this.scroll.scrollBy({ x: 0, y: -1 })
      return true
    }
    if (key.name === "down" || key.name === "j") {
      this.scroll.scrollBy({ x: 0, y: 1 })
      return true
    }
    const option = copyOptionForKey(this.options, key.name)
    if (option) {
      void this.copy(option)
    }
    return true
  }

  private async copy(option: CopyOption): Promise<void> {
    let copied = false
    try {
      copied = await this.clipboard.copy(option.text)
    } catch {
      copied = false
    }
    if (!copied) {
      try {
        copied = this.renderer.copyToClipboardOSC52(option.text)
      } catch {
        copied = false
      }
    }
    this.status.content = copied
      ? `Copied ${option.label} to the clipboard.`
      : `Could not copy ${option.label} to the clipboard.`
  }
}
