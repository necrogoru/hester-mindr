---
name: clean-code
description: Use when writing, changing, or reviewing TypeScript code in the Bun and OpenTUI application.
metadata:
  version: "1.0.0"
---

# Clean code

Checkable rules for code in this Bun + TypeScript codebase. Each one has a yes/no answer for an
agent or a reviewer. In a review, name the section (§4) and the fix it prescribes.

- **Scope: code you write or change.** The rules never justify refactoring untouched code. Report
  an old problem in one line and stay on the asked task.
- **Do not grow a hotspot.** In a file that already breaks §3, new logic goes in a focused module.
  The old file only gains the lines that wire it in.
- **One source of truth.** A topic covered elsewhere gets a one-line pointer here, never a copy.

## 1. Simple first

The base is `AGENTS.md`: less is more, no dead code, no speculative abstraction.

- **Rule of three.** A new abstraction waits for its third real use. Code that already exists
  (§5, a near-identical component) is reused or extended from the second use.
- **Nothing for later.** No option, interface or wrapper that no caller uses yet.
- **A function before a structure.** No class or factory where a function does the job.

## 2. SOLID

`AGENTS.md` asks for SOLID. In this stack it means:

| Principle | Here | Check |
|---|---|---|
| **S**ingle responsibility | Separate layout, state, I/O and unrelated behaviors. | Can you name the file's job without "and"? |
| **O**pen/closed | Extend behavior through appropriate interfaces or existing registries. | Can a new variant avoid changes to existing callers? |
| **L**iskov substitution | Adapters honor their interface contracts. | Can a caller substitute implementations safely? |
| **I**nterface segregation | Expose only the operations a caller needs. | Is each boundary narrow? |
| **D**ependency inversion | Application logic depends on interfaces at external boundaries. | Can tests provide a fake dependency? |

## 3. One job per file, shallow folders

Follow `AGENTS.md` size limits: new production modules under 300 lines and new test files
under 500. Extract new responsibilities from production files already over 300 lines; keep
necessary wiring edits to about 20 lines. Put new coverage for tests over 500 lines in a focused
test file. Split functions and modules when they mix responsibilities.

## 4. Layers

Follow the actual boundaries in `src/` and the architectural rules in `AGENTS.md`.

| Layer | Does | Never |
|---|---|---|
| Domain (`src/domain/`) | Defines domain concepts | OpenTUI imports |
| Application (`src/app/`) | Coordinates use cases through services and interfaces | OpenTUI imports |
| UI (`src/ui/`) | Renders OpenTUI and handles interaction | Calling Git or Herdr directly |
| Infrastructure (`src/infrastructure/`) | Implements external boundaries and adapters | Bypassing application contracts |

- External commands use argv arrays, never interpolated shell strings.
- Never reuse a Herdr workspace or worktree across task executions.

## 5. Reuse before writing

Before writing a helper, search `src/` for existing services, formatters, UI helpers and adapters.

| Need | Use | Not |
|---|---|---|
| Terminal interactions | Existing `src/ui/` patterns and key hints | A separate inconsistent keybinding |
| Git or Herdr | Existing application services and infrastructure clients | Direct calls from UI |
| Clipboard and logging | Existing infrastructure clients | Duplicated platform-specific handling |

Search by the behavior's domain terms before creating a new abstraction.

## 6. Clean code

- **Early return.** Guard clauses first; no `if` nested more than two levels.
- **Thin UI.** Keep rendering and input handling focused; extract reusable logic into named helpers.
- **Named constants.** A number or string with meaning (a limit, a timeout, a status) is an UPPER_SNAKE constant (e.g., `MAX_UPLOAD_BYTES`).
- **No `any`.** Type the value explicitly with `import type` and proper interfaces/unions.
- **Logging.** Follow the existing infrastructure logger and avoid corrupting the terminal UI.
- **No commented-out code.** Git keeps it.
- **No unused code.** No unused option, import, export or variable.
- **Comments only for a non-obvious why.**
- **English only** for code identifiers, comments, and developer docs.

## 7. Naming

Names follow existing TypeScript conventions in this repository.

| What | Convention | Example |
|---|---|---|
| Module | kebab-case | `task-service.ts`, `board-selection.ts` |
| Type | PascalCase | `Task`, `Execution` |
| Function or variable | camelCase, named for behavior | `createTask`, `selectedTask` |
| Constant | Follow surrounding conventions | `MAX_UPLOAD_BYTES` |

A name says what the thing is or does, not merely how it looks.

## 8. Terminal UI

- Follow existing OpenTUI patterns and reuse shared UI helpers.
- Account for terminal columns and rows, resizing, clipping and visible focus.
- Keep keyboard handling and displayed key hints consistent.
- Use `anti-ai-design-slop` for terminal design review.

## 9. Verification

- Add application-level tests for behavior changes and focused UI tests for interaction or layout.
- Run focused tests with Bun. Run typechecks and full test suites through `heavy` per machine rules:
  `heavy bun run typecheck` and `heavy bun test`.

## Red flags

| Thought | Reality |
|---|---|
| "The file is already too large, a few more lines won't matter" | Extract new responsibilities into a focused module. |
| "While I'm here I'll clean up this old file" | Stay on the task. Report it in one line. |
| "The UI can call Git directly" | Go through an application service. |
| "I'll make it configurable in case we need it" | Nothing for later. Add the option when a caller needs it. |
| "The shortcut works, so no hint is needed" | Keep discoverable key hints consistent with actual behavior. |
