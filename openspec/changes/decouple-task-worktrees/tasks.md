# Tasks

## 1. Resolve change sequencing

- [ ] 1.1 Before replacing the task-save workflow, complete or explicitly reconcile the in-progress `task-dashboard-workflows` change; verify the implementation order will not leave both automatic agent startup and worktree-only Start/Search active.

## 2. Domain and persistence

- [ ] 2.1 Add the task type enum, optional worktree reference, and independent worktree record; add a pure PR-title generator and application-level tests for valid types, `feat` defaults, and generated titles.
- [ ] 2.2 Migrate the persisted document from version 2 to the new shape, default old tasks to `feat`, preserve execution/worktree history, retain only unambiguous task references, and protect legacy active-execution paths; add migration tests for unambiguous, ambiguous, missing, and active legacy records, and update the Implementation Contract's persistence/types section.

## 3. Git and application workflows

- [ ] 3.1 Extend the Git adapter to list registered worktrees and identify the primary checkout; safely remove only an explicitly selected, currently registered non-primary worktree while retaining its branch, and add adapter tests for argv use, external registered paths, dirty worktrees, and primary-worktree refusal.
- [ ] 3.2 Separate task CRUD/status operations from worktree operations; implement explicit Start and Search with optional informational assignment, no task-status changes, and no Herdr calls; add fake-based tests for creation, reuse, missing assignment, user-selected search, and task operations when Git is unavailable, and update the PRD/SDD workflow and service descriptions.
- [ ] 3.3 Implement cleanup candidate discovery and confirmed removal for unassigned, broken-assignment, and known-stale worktrees; preserve unknown activity as unknown and protect legacy active-execution worktrees; add fake-clock/application tests for the 30-day threshold, confirmation paths, dirty state, and legacy protection, and document the cleanup behavior in the SDD.

## 4. Terminal interface

- [ ] 4.1 Add task type selection/editing, display type and lifecycle/worktree assignment separately, and expose the generated PR title in task details; add task-list/form/detail tests and update the README's task-field and shortcut documentation.
- [ ] 4.2 Change task save to persist only, wire explicit Start/Search and a Cleanup review view through application services, and preserve usable task management when worktree discovery fails; add application/UI behavior tests proving board load does not scan/create worktrees and Start/Search does not launch agents or change status.

## 5. Integration verification

- [ ] 5.1 Run `bun run typecheck` and `bun test`; verify the documented workflow covers task creation/status changes without Git, explicit Start and user-selected Search across projects, PR-title generation, cleanup review/removal safeguards, and legacy migration without deleting resources.
