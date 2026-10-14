# Design

## Context

See `proposal.md` — Why. The board renders the task list into a `ScrollBoxRenderable` (`board-sections`). `Board.renderRows()` currently rebuilds every row renderable and immediately calls `sections.scrollChildIntoView(selectedId)`. Navigation (`navigate` in `src/ui/board.ts`) moves the selection and calls `renderRows()` synchronously from the `keypress` handler.

`ScrollBoxRenderable.scrollChildIntoView` is geometry-based: it compares the child's computed `y`/`height` with the viewport's. In `renderRows()` those values are stale, because the newly created row renderables have not gone through a layout pass yet. A local probe against `@opentui/core` confirms it: after moving the selection down 15 rows, `scrollTop` stays `0` and the selected row is off-screen; calling the same `scrollChildIntoView` after a render pass yields `scrollTop: 10` and shows the selected row.

The renderer emits `CliRenderEvents.FRAME` after each render pass, once layout is current. The board already subscribes to `CliRenderEvents.RESIZE` in the same place.

## Goals / Non-Goals

**Goals:**

- Make selection navigation scroll the list so the selected row is visible, using the renderer's own layout timing.
- Keep the change inside the UI layer (`Board`), without adding services or touching domain/application code.

**Non-Goals:**

- Changing how rows are rebuilt on navigation (removing and re-adding renderables stays as-is).
- Adding new key bindings, changing the selection model, or adopting `viewportCulling`.
- Changing persistence, Herdr, Git, or agent behavior.

## Decisions

### Defer the scroll to the frame after the rows are laid out

`renderRows()` records the selected row's renderable id in a `pendingScrollId` field instead of scrolling immediately, and requests a render. A `CliRenderEvents.FRAME` listener performs the pending `scrollChildIntoView` and clears the field. The listener is registered in the constructor and removed in `destroy()`, next to the existing `RESIZE` listener.

Why this over alternatives:

- **`setTimeout(0)` / `queueMicrotask`**: a probe showed the callback runs before the layout pass, so `scrollTop` still does not move. Not deterministic.
- **Computing `scrollTop` from the row index and estimated line heights**: avoids timing but duplicates the layout rules (group headers, `marginTop` of `1` between projects, empty-project lines, viewport height). It would drift as soon as the list layout changes, and still needs a valid viewport height on the first frame.
- **Updating row renderables in place instead of rebuilding, then scrolling**: valid, but a larger refactor of `renderRows()`; not required to fix the bug.

Setting `pendingScrollId` in `renderRows()` (rather than only in `navigate`) also covers the spec's re-render scenario: after a refresh or resize rebuilds the rows, the selected row is scrolled back into view. Because the pending flag is cleared each frame and the `signature` check already suppresses no-op re-renders, the selection is not forced back on every periodic refresh or while the user scrolls with the selection unchanged.

### Keep the scroll request one-shot per render

The `FRAME` listener only acts when `pendingScrollId` is set. It must not force the selected row into view on every frame, or the user could never scroll away from the selection. Clearing the field on the first frame that consumes it makes the behavior one-shot, and the id lookup guards against a refresh that removed the previously selected row.

## Risks / Trade-offs

- [A navigation could happen when no frame follows, leaving the row unscrolled] → `renderRows()` calls `renderer.requestRender()`, so a frame is always scheduled; the frame handler clears the pending id, so this cannot loop.
- [The frame handler runs before the rebuilt rows have layout in some future `@opentui/core` version] → the timing assumption is covered by the application test that navigates past the viewport and asserts the selected row is visible in the captured frame.
- [Extra per-frame listener] → the listener is a single field check and is removed in `destroy()`.

## Migration Plan

Not applicable: a UI-only behavior fix with no stored state. Reverting the commit restores the previous behavior.

## Open Questions

None.
