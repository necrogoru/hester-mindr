import {
  BoxRenderable,
  InputRenderable,
  InputRenderableEvents,
  TextareaRenderable,
  TextRenderable,
  type CliRenderer,
  type KeyEvent,
} from "@opentui/core"
import { DEFAULT_AGENT_KIND, type AgentKind } from "../domain/agent.ts"
import type { TaskImage } from "../domain/task-image.ts"
import type { TaskImageAttacher } from "../app/task-image-service.ts"
import type { ClipboardClient } from "../infrastructure/clipboard/clipboard-client.ts"
import { cycleHarness, harnessLabel } from "./harness.ts"
import { TaskImageField } from "./task-image-field.ts"

export interface TaskFormResult {
  title: string
  description: string
  harness: AgentKind
  images: TaskImage[]
}

export interface TaskFormOpenOptions {
  heading: string
  repository: string
  taskId: string
  title: string
  description: string
  harness?: AgentKind
  images?: readonly TaskImage[]
}

type FormFocus = "title" | "description" | "images" | "harness"

const FOCUS_ORDER: readonly FormFocus[] = ["title", "description", "images", "harness"]

export class TaskFormDialog extends BoxRenderable {
  private readonly titleInput: InputRenderable
  private readonly descriptionInput: TextareaRenderable
  private readonly imageField: TaskImageField
  private readonly harnessText: TextRenderable
  private readonly errorText: TextRenderable
  private resolve: ((value: TaskFormResult | undefined) => void) | undefined
  private focusTarget: FormFocus = "title"
  private harness: AgentKind = DEFAULT_AGENT_KIND

  constructor(
    renderer: CliRenderer,
    imageAttacher: TaskImageAttacher,
    clipboard: ClipboardClient,
  ) {
    super(renderer, {
      id: "task-form",
      visible: false,
      position: "absolute",
      left: "15%",
      top: "15%",
      width: "70%",
      height: "70%",
      zIndex: 100,
      backgroundColor: "#282a36",
      border: true,
      borderStyle: "rounded",
      flexDirection: "column",
      padding: 1,
      gap: 1,
    })

    this.titleInput = new InputRenderable(renderer, {
      id: "task-form-title",
      width: "100%",
      placeholder: "Task title",
    })
    this.descriptionInput = new TextareaRenderable(renderer, {
      id: "task-form-description",
      width: "100%",
      flexGrow: 1,
      placeholder: "Describe the work to be done",
    })
    this.imageField = new TaskImageField(renderer, imageAttacher, clipboard)
    this.harnessText = new TextRenderable(renderer, {
      id: "task-form-harness",
      content: "",
    })
    this.errorText = new TextRenderable(renderer, {
      id: "task-form-error",
      content: "",
      fg: "#ff5555",
    })

    this.titleInput.on(InputRenderableEvents.ENTER, () => this.setFocus("description"))

    this.add(new TextRenderable(renderer, { id: "task-form-title-label", content: "Title" }))
    this.add(this.titleInput)
    this.add(new TextRenderable(renderer, { id: "task-form-description-label", content: "Description (Markdown)" }))
    this.add(this.descriptionInput)
    this.add(this.imageField)
    this.add(new TextRenderable(renderer, { id: "task-form-harness-label", content: "Harness" }))
    this.add(this.harnessText)
    this.add(this.errorText)
    this.add(
      new TextRenderable(renderer, {
        id: "task-form-hint",
        content: "Tab switch · ←→ harness · ctrl+s save · Esc cancel",
        fg: "#888888",
      }),
    )
  }

  open(options: TaskFormOpenOptions): Promise<TaskFormResult | undefined> {
    this.title = options.heading
    this.titleInput.value = options.title
    this.descriptionInput.setText(options.description)
    this.imageField.open(options.repository, options.taskId, options.images ?? [])
    this.harness = options.harness ?? DEFAULT_AGENT_KIND
    this.errorText.content = ""
    this.visible = true
    this.setFocus("title")
    return new Promise<TaskFormResult | undefined>((resolve) => {
      this.resolve = resolve
    })
  }

  handleKey(key: KeyEvent): boolean {
    if (key.name === "escape") {
      this.finish(undefined)
      return true
    }
    if (key.name === "tab") {
      const nextFocus = FOCUS_ORDER[(FOCUS_ORDER.indexOf(this.focusTarget) + 1) % FOCUS_ORDER.length]!
      this.setFocus(nextFocus)
      return true
    }
    if (this.focusTarget === "images" && this.imageField.handleKey(key)) {
      return true
    }
    if (key.name === "left" && this.focusTarget === "harness") {
      this.setHarness(cycleHarness(this.harness, -1))
      return true
    }
    if (key.name === "right" && this.focusTarget === "harness") {
      this.setHarness(cycleHarness(this.harness, 1))
      return true
    }
    if (key.ctrl && key.name === "s") {
      this.submit()
      return true
    }
    return false
  }

  private submit(): void {
    const title = this.titleInput.value.trim()
    const description = this.descriptionInput.plainText
    if (title.length === 0) {
      this.errorText.content = "A task title is required."
      this.setFocus("title")
      return
    }
    this.finish({
      title,
      description,
      harness: this.harness,
      images: this.imageField.value,
    })
  }

  private setHarness(harness: AgentKind): void {
    this.harness = harness
    this.renderHarness()
  }

  private renderHarness(): void {
    this.harnessText.content = `‹ ${harnessLabel(this.harness)} ›`
    this.harnessText.fg = this.focusTarget === "harness" ? "#ffffff" : "#888888"
  }

  private setFocus(target: FormFocus): void {
    this.focusTarget = target
    this.titleInput.blur()
    this.descriptionInput.blur()
    this.imageField.blur()
    if (target === "title") {
      this.titleInput.focus()
    } else if (target === "description") {
      this.descriptionInput.focus()
    } else if (target === "images") {
      this.imageField.focus()
    }
    this.renderHarness()
  }

  private finish(value: TaskFormResult | undefined): void {
    this.visible = false
    this.titleInput.blur()
    this.descriptionInput.blur()
    this.imageField.blur()
    const resolve = this.resolve
    this.resolve = undefined
    resolve?.(value)
  }
}
