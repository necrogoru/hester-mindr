# Proposal

## Why

On the global dashboard, arrows and `j`/`k` move the selection through the task list but the list does not scroll to follow it. Once the selection passes the last visible row the user loses sight of what is selected and has to scroll manually, which contradicts the keyboard-first board. The selected row must always be kept in view.

## What Changes

- Keep the selected task row within the visible list area whenever navigation changes the selection, scrolling the list by the minimum needed to reveal it.
- Apply the same follow behavior after the list re-renders for any reason (refresh, resize, status change) instead of relying on the selection index alone.
- Do not change the selection model, the scroll position when the selection does not change, or the user's ability to scroll the list independently.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `multi-project-dashboard`: Add a requirement that keyboard navigation keeps the selected task visible in the scrolling task list. The published `openspec/specs` inventory is empty; this capability is currently only defined by the in-flight `task-dashboard-workflows` change, whose delta spec this one builds on. The delta will merge cleanly once that change is archived.

## Impact

- Affects `src/ui/board.ts` (list rendering and scroll calls) and `TaskListView` selection/navigation signals in `src/ui/task-list.ts` if a row-position signal is needed.
- Test coverage in `tests/board-layout.test.ts` (and possibly `tests/task-list.test.ts`) for selection-follows-scroll behavior.
- The SDD and MVP Implementation Contract sections describing the scrolling task list may need a clarifying sentence if the interface changes.
- No domain, persistence, Herdr, or Git behavior changes.
