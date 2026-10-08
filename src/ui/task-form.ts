import {
  BoxRenderable,
  InputRenderable,
  InputRenderableEvents,
  TextareaRenderable,
  TextRenderable,
  type CliRenderer,
  type KeyEvent,
} from "@opentui/core"

export interface TaskFormResult {
  title: string
  description: string
}

export interface TaskFormOpenOptions {
  heading: string
  title: string
  description: string
}

type FormFocus = "title" | "description"

export class TaskFormDialog extends BoxRenderable {
  private readonly titleInput: InputRenderable
  private readonly descriptionInput: TextareaRenderable
  private readonly errorText: TextRenderable
  private resolve: ((value: TaskFormResult | undefined) => void) | undefined
  private focusTarget: FormFocus = "title"

  constructor(renderer: CliRenderer) {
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
    this.errorText = new TextRenderable(renderer, {
      id: "task-form-error",
      content: "",
      fg: "#ff5555",
    })

    this.titleInput.on(InputRenderableEvents.ENTER, () => this.setFocus("description"))

    this.add(new TextRenderable(renderer, { id: "task-form-title-label", content: "Title" }))
    this.add(this.titleInput)
    this.add(new TextRenderable(renderer, { id: "task-form-description-label", content: "Description" }))
    this.add(this.descriptionInput)
    this.add(this.errorText)
    this.add(
      new TextRenderable(renderer, {
        id: "task-form-hint",
        content: "Tab switch · ctrl+s save · Esc cancel",
        fg: "#888888",
      }),
    )
  }

  open(options: TaskFormOpenOptions): Promise<TaskFormResult | undefined> {
    this.title = options.heading
    this.titleInput.value = options.title
    this.descriptionInput.setText(options.description)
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
      this.setFocus(this.focusTarget === "title" ? "description" : "title")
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
    const description = this.descriptionInput.plainText.trim()
    if (title.length === 0) {
      this.errorText.content = "A task title is required."
      this.setFocus("title")
      return
    }
    this.finish({ title, description })
  }

  private setFocus(target: FormFocus): void {
    this.focusTarget = target
    if (target === "title") {
      this.titleInput.focus()
    } else {
      this.descriptionInput.focus()
    }
  }

  private finish(value: TaskFormResult | undefined): void {
    this.visible = false
    this.titleInput.blur()
    this.descriptionInput.blur()
    const resolve = this.resolve
    this.resolve = undefined
    resolve?.(value)
  }
}
