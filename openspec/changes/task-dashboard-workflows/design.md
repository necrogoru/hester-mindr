# Design

## Context

See `proposal.md` for motivation and the capability specs for user-visible behavior. The current app scopes task operations to the repository resolved at launch, stores JSON under `HERDR_PLUGIN_STATE_DIR`, and starts OpenCode in the initial pane of a newly created workspace. The installed Herdr CLI supports Claude agents, tab creation/renaming, and plugin actions. Existing Git repositories remain the source of code and worktrees.

## Goals / Non-Goals

**Goals:**

- Make one local data root the source of truth for project records, tasks, and executions across repositories.
- Preserve project/task identity when multiple repositories contain the same task number.
- Keep user task lifecycle separate from Herdr's live agent state.
- Route task creation through the existing isolated-execution service boundary.

**Non-Goals:**

- Copying, importing, or relocating Git repository checkouts into `~/hester-mindr/`.
- Pausing or stopping an agent when a task is put On Hold.
- Cloud synchronization, multi-user access, or a database migration.

## Decisions

### One global state file; repositories remain external

Store a versioned `tasks.json` under `~/hester-mindr/`. Include project records (canonical repository path, display name, and base-branch setting), tasks, and executions in the same atomic document. Register a project when a user creates a task for that repository. Derive task identity from `(canonical repository path, task ID)` so per-repository task numbering can remain intact; associate every new execution with that same project identity.

Keep each repository and its worktrees at their existing paths. Resolve and canonicalize repository roots through Git before registration, grouping, or execution. Use the current repository's branch as its initial base branch when available, with the existing configured base branch as fallback; retain the selected value in the project record.

On first startup with no `~/hester-mindr/tasks.json`, import the existing `$HERDR_PLUGIN_STATE_DIR/tasks.json` without deleting or modifying the source. Populate project records from task repository paths and associate legacy executions using their task's `activeExecutionId` or worktree path. Preserve ambiguous legacy execution records and report them instead of silently assigning them to the wrong project. Map legacy task states as follows: `todo` to Pending, `running` and `blocked` to In Progress (retaining the live blocked agent state separately), `failed` to Pending with its execution error retained, and `done` to Done. If both stores already exist, treat the home-directory store as authoritative and report that the legacy file remains available for manual recovery.

Use atomic replacement and serialize writes across app instances so a dashboard action and a New Task action cannot overwrite each other's updates.

### Keep task lifecycle independent from agent runtime

Persist `pending`, `in_progress`, `on_hold`, `cancelled`, and `done` as task-level states. Preserve the prior task state when entering On Hold so the user can release the hold without changing the execution. Do not translate Herdr `working`, `blocked`, `idle`, `done`, or `unknown` into task lifecycle state. On Hold does not send a stop signal. Cancellation is an explicit cleanup workflow: it prevents future starts, stops the agent, closes the task-owned workspace, and removes the worktree only after safety checks. Marking a task Done remains an explicit user action and is disallowed while its execution is active.

An execution startup failure remains execution metadata with its error; the task returns to Pending so it can be retried. Each retry gets a new execution ID, branch, worktree, and workspace.

### Resolve project context explicitly for task creation

When the host New Task action is invoked inside a repository, use that invocation's canonical repository. The dashboard's `n` key always opens the project picker, even if the dashboard itself was launched from a repository; this avoids reusing stale launch-time context. If invoked globally without a repository, require selection of a registered project or a repository path to register before accepting the task. Do not save a task with an ambiguous or invalid repository.

### Build the requested two-tab workspace through Herdr adapters

Create the workspace at the execution worktree. Rename its initial tab `harness`, retain its root pane for the Claude agent, and create a second `term` tab at the same worktree with a plain shell. Start Claude Code with Herdr kind `claude`; send the centralized task prompt only after Herdr reports the agent ready. Name the workspace, tabs, and agent using the task ID and a sanitized project/task slug, with an execution suffix to keep concurrent attempts unique and within Herdr's agent-name limit. Focus the workspace after setup so the user lands in it.

When opening an execution, check whether its stored Herdr workspace still exists. Focus an existing workspace. If it has been closed, only recreate a workspace when the execution worktree is a present, registered direct child of the owning repository's `.herdr/worktrees/` directory and its branch/execution suffix match the recorded execution; update the stored workspace and tab IDs. Restart Claude with a continuation prompt only for an In Progress task. Reopened Pending, On Hold, Done, and Cancelled tasks get their tabs without an agent; if the worktree was removed or is no longer registered, report that it cannot be reopened.

If a closed workspace's agent is still present in Herdr, do not create a duplicate; report the mismatch and preserve task/execution state. If an On Hold task's workspace is closed and Herdr confirms its agent is absent, record the execution as Stopped while leaving the task On Hold. Releasing that hold restores the task's saved pre-hold status; if it was In Progress, the user may then start a fresh execution because no execution is active.

Keep all Herdr and Git operations behind infrastructure adapters and pass command arguments as argv arrays. Plugin actions enter the same application/services: Dashboard opens or focuses the board, while New Task opens the task form with its resolved project context. Bind both actions through Herdr key configuration. Verify the exact action declaration format against the installed Herdr version before implementation; if the host does not provide the invoking directory, the explicit project selector remains the fallback.

### Cancel in a stop-before-delete order

Mark the task Cancelled first so it cannot be started again. If an agent is active, request interruption through Herdr (using the agent's pane) and verify that it has exited before closing the task-owned workspace. If the stop cannot be confirmed, keep the workspace and worktree and report the cleanup failure. After the workspace closes, check the worktree for uncommitted changes. Remove a clean worktree directly; require a separate explicit confirmation before removing a dirty worktree. If confirmation is declined, preserve the worktree and show its path. Retain the Git branch in all cases. Record and display partial cleanup failures rather than silently discarding metadata.

### Keep the existing terminal UI and persistence architecture

Extend the current OpenTUI board and JSON repository rather than adding a web UI or database. Add project-aware service queries and keys instead of creating one task repository per project. Preserve atomic persistence, visible corruption/migration errors, and application-level tests with adapter fakes.

## Risks / Trade-offs

- **Existing records may have ambiguous project association** → Preserve the original store, surface a migration report, and never silently discard or reassign executions.
- **Multiple action invocations may write concurrently** → Use cross-process write serialization plus atomic replacement, and test concurrent updates.
- **An On Hold task or a cancellation with unconfirmed stop may still have a running agent** → Keep agent state visible; On Hold never interrupts, while cancellation retains resources and reports incomplete cleanup until stop is confirmed.
- **Agent interruption or worktree cleanup may fail** → Verify stop before closing/deleting; retain the workspace and worktree on stop failure, and require confirmation for dirty worktree removal.
- **Herdr action invocation details may differ by installed version** → Verify manifest and context behavior before wiring; retain explicit project selection as a safe fallback.
- **A repository may not use the configured base branch** → Store a per-project base branch resolved from its current branch when possible, with the existing setting as fallback.

## Migration Plan

1. Resolve `~/hester-mindr/` and ensure it is created with user-only permissions where supported.
2. If the new store is absent, import the legacy plugin-state JSON, populate project records, validate execution associations, and atomically write the new version. Leave the legacy file untouched.
3. If the new store exists, load it as authoritative and show a non-destructive notice when a legacy store also exists.
4. On migration or schema errors, stop startup with a readable error and preserve both files for recovery; never reset or overwrite corrupt state.

Rollback uses the untouched legacy file or a backup of the global store; rollback must not delete repository worktrees or branches.
