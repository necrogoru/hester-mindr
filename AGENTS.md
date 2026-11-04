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

- Code is always written in English: identifiers, comments, doc comments, test names, and
  developer-facing messages. Never write code, comments, or any codebase text in Spanish. Spanish
  belongs in conversation with the user, not in the repository.
- Keep files small and focused on one responsibility. Split a module when it starts mixing layout,
  state, I/O, or unrelated behaviors; never let a file grow into a monolith.
- Follow SOLID principles wherever they fit: one reason to change per class/module (SRP), depend on
  interfaces at boundaries (DIP), keep interfaces narrow (ISP), and extend behavior without editing
  existing callers when a new variant appears (OCP).
- Domain and application code must not import OpenTUI.
- The UI must not call Git or Herdr directly; go through services.
- All external commands use argv arrays, never interpolated shell strings.
- Never reuse a Herdr workspace or worktree across task executions.
- Add application-level tests for behavior changes.
- Update the SDD when an architectural decision intentionally changes.
