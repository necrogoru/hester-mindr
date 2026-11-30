import { CliRenderEvents, type CliRenderer, type Selection } from "@opentui/core"
import type { ClipboardClient } from "../infrastructure/clipboard/clipboard-client.ts"

export function copySelections(renderer: CliRenderer, clipboard: ClipboardClient): () => void {
  const listener = (selection: Selection) => {
    const text = selection.getSelectedText()
    if (text.length === 0) return
    void (async () => {
      let copied = false
      try {
        copied = await clipboard.copy(text)
      } catch {
        // Use the terminal fallback if the system clipboard is unavailable.
      }
      if (!copied && !renderer.isDestroyed) {
        try {
          renderer.copyToClipboardOSC52(text)
        } catch {
          // Clipboard support is optional in terminal environments.
        }
      }
    })()
  }
  renderer.on(CliRenderEvents.SELECTION, listener)
  return () => renderer.off(CliRenderEvents.SELECTION, listener)
}
