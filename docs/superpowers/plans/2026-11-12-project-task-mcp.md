# Project Task MCP Implementation Plan

**Goal:** Let MCP-compatible harnesses manage tasks for their current Hester Mindr project.

**Architecture:** Add a local stdio MCP adapter over application services. Resolve linked worktrees to their owning registered project and perform task mutations against current state under the existing cross-process lock. Preserve a manually completed task across execution updates.

**Tech Stack:** Bun, TypeScript, MCP, JSON persistence, Bun test.

**Spec:** The agreed conversation: project-scoped task CRUD and immediate completion even with an active harness, accompanied by a suggestion to end it; do not stop the harness automatically. The TUI's D key retains its existing active-execution restriction.

## Global Constraints

- Preserve task and execution isolation; never reuse worktrees or Herdr workspaces.
- Application and domain code must not import OpenTUI; invoke external commands with argv arrays.
- New production files stay below 300 lines and new test files below 500 lines.
- Do not expose other projects through MCP, including through caller-provided paths or IDs.
- Update the software design document for the new MCP and completion behavior.

## Review Focus

- A harness in a linked worktree must resolve to the owning project, not a different project or an ambiguous fallback.
- Missing or ambiguous project resolution must fail closed.
- Concurrent task creation must not reuse an ID or overwrite a different task.
- Concurrent execution updates must not undo explicit completion or bypass active-execution guards.
- MCP errors and diagnostics must not corrupt its stdio protocol or leak task descriptions into logs.

## Task 1: Project resolution

**Files:** `src/app/repository-resolver.ts`, a focused Git adapter module if needed, `tests/repository-resolver.test.ts` or a new focused test file.

- [ ] Add failing tests for a primary checkout, nested directory, linked worktree, missing Git repository, and ambiguous project mapping.
- [ ] Resolve to one canonical registered project and fail closed otherwise; do not accept a repository override from tool inputs.
- [ ] Run focused tests with `bun test` and `bun run typecheck`.

## Task 2: Atomic task operations and completion

**Files:** `src/app/task-service.ts`, `src/app/execution-service.ts` (small wiring edits only), persistence modules, focused tests in `tests/`.

- [ ] Add failing multi-instance tests covering simultaneous creation, task updates, active execution guards, and completion racing with execution updates.
- [ ] Introduce a narrow transactional persistence operation that reads, validates, allocates IDs, and writes while holding the same cross-process lock. Refresh reads used by long-lived MCP and UI processes.
- [ ] Add a completion operation for MCP that keeps the execution active, records done immediately, and preserves done through later execution updates; retain the existing TUI completion guard.
- [ ] Verify deleted-task attachment cleanup and execution history behavior remain consistent with the existing workflow.
- [ ] Run focused tests and `bun run typecheck`.

## Task 3: MCP adapter and documentation

**Files:** new focused `src/` MCP modules, `package.json`, lockfile, `README.md`, `docs/Hester Mindr — MVP Software Design Document.md`, focused tests in `tests/`.

- [ ] Add failing application and stdio integration tests for list, get, create, update, delete, and complete, including project isolation, validation, missing tasks, and active-harness completion advice.
- [ ] Implement a stdio MCP server using the project's Bun runtime and an MCP SDK. Expose only current-project tools; send diagnostics to stderr.
- [ ] Document setup for Claude Code, OpenCode, and Codex, including how each server inherits or determines the project working directory.
- [ ] Run the focused tests, `bun run typecheck`, and `bun test`.

## Closing

- [ ] Review the diff against the agreed behavior and verify all acceptance cases with current test results.
- [ ] Report any unsupported harness setup or remaining concurrency limitations explicitly.
