# Hester Mindr — project instructions

Herdr plugin: a terminal task board that runs each task in its own Git worktree and Herdr workspace.

Read these before changing architecture:

- `docs/Hester Mindr — MVP PRD.md`
- `docs/Hester Mindr — MVP Software Design Document.md`
- `docs/MVP Implementation Contract.md` (frozen interfaces and file ownership)

## Commands

```sh
bun install          # install dependencies
bun run typecheck    # tsc --noEmit, must be clean
bun test             # bun test, must be green
bun run src/index.ts # run the TUI standalone
```

## Rules

- Domain and application code must not import OpenTUI.
- The UI must not call Git or Herdr directly; go through services.
- All external commands use argv arrays, never interpolated shell strings.
- Never reuse a Herdr workspace or worktree across task executions.
- Add application-level tests for behavior changes.
- Update the SDD when an architectural decision intentionally changes.
