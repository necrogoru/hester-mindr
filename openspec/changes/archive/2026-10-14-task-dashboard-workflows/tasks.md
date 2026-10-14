# Tasks

## 1. Domain and global persistence

- [x] 1.1 Add project identity and the Pending/In Progress/On Hold/Cancelled/Done task lifecycle, associating executions with their project; verify application tests cover duplicate task IDs across repositories and independent agent status.
- [x] 1.2 Implement the versioned global JSON store at `~/hester-mindr/tasks.json` for projects, tasks, and executions, including atomic replacement and cross-process write serialization; verify tests cover round-trips, concurrent updates, invalid state, and unavailable repository paths.
- [x] 1.3 Implement first-run import from `$HERDR_PLUGIN_STATE_DIR/tasks.json`, including legacy status mapping and execution-to-project association; verify tests cover every mapping, ambiguous executions, corrupt input, and preservation of the source file.
- [x] 1.4 Update the PRD, SDD, and MVP Implementation Contract for the global data root, project-aware identities, new task/agent status separation, migration, and changed interfaces; verify each document agrees with the specs and implemented types.

## 2. Project-aware task and execution workflows

- [x] 2.1 Implement project registration and explicit repository-context resolution for New Task, including canonical roots and per-project base-branch selection; verify tests cover invocation inside a repository, dashboard project selection, invalid paths, and registration.
- [x] 2.2 Implement task lifecycle transitions, preserving the prior status when placing a task On Hold and rejecting starts for Cancelled tasks; verify application tests confirm On Hold is status-only and Done is rejected for active executions.
- [x] 2.3 Implement the application workflow that saves a task and starts its execution automatically, returning failed startup tasks to Pending with inspectable execution errors; verify tests cover success and partial failures without reusing worktrees or workspaces.
- [x] 2.4 Extend Herdr adapters for tab creation/rename, Claude Code startup, agent interruption, and closing task-owned workspaces; make execution operations project-aware and add a Git worktree-removal adapter; verify tests cover argv-only commands, focus, stop confirmation, and failure recovery.
- [x] 2.5 Implement cancellation cleanup in stop-before-delete order, with explicit confirmation for dirty worktrees and branch retention; verify tests cover stop failure, clean removal, declined/confirmed dirty removal, and preserved metadata.

## 3. Global dashboard and host actions

- [x] 3.1 Update the dashboard/task-list views to group tasks by project and display task lifecycle separately from agent identity/state; verify view tests cover multiple repositories, duplicate task IDs, On Hold tasks with active agents, and unavailable projects.
- [x] 3.2 Add New Task and project-selection interactions plus controls for On Hold/release, Cancelled, and Done; verify application/UI tests cover each action, cancellation confirmation, dirty-worktree protection, and invalid-state feedback.
- [x] 3.3 Verify the installed Herdr plugin-action declaration and invocation-context contract, then expose separate Dashboard and New Task actions; verify both actions open the expected view/context using Herdr's action-list/invoke behavior.
- [x] 3.4 Document both action shortcuts, project context selection, data location, and migration behavior in the README; verify the documented keybinding examples match the implemented action IDs and configuration format.

## 4. User-reported behavior corrections

- [x] 4.1 Map lowercase `d` to confirmed Delete and uppercase `D` to Done; verify key tests cover both key states and deletion eligibility, then update README bindings and verify examples match the implementation.
- [x] 4.2 Make dashboard `n` always request a project while the direct New Task action uses its invocation context; verify a dashboard launched from one repository cannot create tasks there by stale context, and update README project-context guidance.
- [x] 4.3 Reopen closed workspaces only from registered, present worktrees; recreate tabs and execution metadata, resume Claude only for In Progress tasks, record stopped On Hold agents without changing task status, and never recreate a removed worktree; verify workspace/task-status tests and update the SDD/implementation contract.

## 5. Integration verification

- [x] 5.1 Run `bun run typecheck` and `bun test`, then exercise task creation from two repositories through Herdr and verify the global dashboard shows both projects, Claude Code in `harness`, a plain terminal in `term`, and independent task/agent states.
