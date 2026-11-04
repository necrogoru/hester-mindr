import { BoxRenderable, TextRenderable, type CliRenderer, type KeyEvent } from "@opentui/core"

// Solid surface shared with the other modals so the board never shows through the prompt.
const DIALOG_BACKGROUND = "#282a36"

export class ConfirmationDialog extends BoxRenderable {
  private readonly message: TextRenderable
  private resolve: ((value: boolean) => void) | undefined

  constructor(renderer: CliRenderer) {
    super(renderer, {
      id: "confirmation",
      visible: false,
      position: "absolute",
      left: "20%",
      top: "40%",
      width: "60%",
      height: 7,
      zIndex: 100,
      backgroundColor: DIALOG_BACKGROUND,
      border: true,
      borderStyle: "rounded",
      title: "Confirm",
      flexDirection: "column",
      padding: 1,
      gap: 1,
    })

    this.message = new TextRenderable(renderer, {
      id: "confirmation-message",
      content: "",
      width: "100%",
      wrapMode: "word",
      bg: DIALOG_BACKGROUND,
    })
    this.add(this.message)
    this.add(
      new TextRenderable(renderer, {
        id: "confirmation-hint",
        content: "y / Enter confirm · n / Esc cancel",
        fg: "#888888",
        bg: DIALOG_BACKGROUND,
      }),
    )
  }

  open(prompt: string): Promise<boolean> {
    this.message.content = prompt
    this.visible = true
    return new Promise<boolean>((resolve) => {
      this.resolve = resolve
    })
  }

  handleKey(key: KeyEvent): boolean {
    if (key.name === "y" || key.name === "return") {
      this.finish(true)
      return true
    }
    if (key.name === "n" || key.name === "escape") {
      this.finish(false)
      return true
    }
    return true
  }

  private finish(value: boolean): void {
    this.visible = false
    const resolve = this.resolve
    this.resolve = undefined
    resolve?.(value)
  }
}
