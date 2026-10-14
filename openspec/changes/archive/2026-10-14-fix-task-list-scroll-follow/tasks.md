# Tasks

## 1. Scroll the list to follow the selection

- [x] 1.1 In `src/ui/board.ts`, replace the synchronous `sections.scrollChildIntoView(id)` call in `renderRows()` with a one-shot `pendingScrollId` request plus `renderer.requestRender()`, and consume it from a `CliRenderEvents.FRAME` listener registered in the constructor and removed in `destroy()`; verify `bun run typecheck` is clean and the existing `tests/board-layout.test.ts` tests still pass.
- [x] 1.2 Add an application test to `tests/board-layout.test.ts` that seeds more tasks than fit in a short terminal, moves the selection below the visible area with `down`, flushes, and asserts the selected row is present in the captured frame and that the list scrolled; also assert that a move to an already-visible row does not change the scroll position.

## 2. Documentation

- [x] 2.1 Update the scrolling-list description in `docs/Hester Mindr — MVP Software Design Document.md` and `docs/MVP Implementation Contract.md` to state that keyboard navigation keeps the selected task row visible, and verify each document agrees with the implemented behavior and the spec.

## 3. Integration verification

- [x] 3.1 Run `bun run typecheck` and `bun test`, then run `bun run src/index.ts` with enough tasks to overflow the list and confirm the view scrolls while navigating with the arrows.
