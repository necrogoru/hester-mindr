# Proposal

## Why

Task creation and status management are currently coupled to creating a Git worktree, a Herdr workspace, and an agent execution. Separating those concerns will let users manage tasks independently while explicitly finding or creating worktrees and reviewing stale or unlinked worktrees when needed.

## What Changes

- Make task creation and lifecycle changes independent of Git worktrees and agent execution. New tasks start Pending; Start/Search does not change task status.
- Add a task type (`feat`, `fix`, or `chore`), defaulting to `feat`, and generate a Conventional Commit-style PR title (`<type>: <task title>`). PR creation remains out of scope.
- Introduce independent worktree records and service operations. Start creates a worktree when needed; Search lists registered non-primary worktrees for the selected repository so the user can optionally assign one to a task. The assignment is informational, and loading the board neither scans nor creates worktrees.
- Remove the task-save workflow's automatic Herdr workspace and agent launch. Worktree actions operate on Git only.
- Add a cleanup review view for worktrees unassigned to a task, task assignments whose worktree is no longer registered, and worktrees without a Start/Search interaction in more than 30 days. Review never deletes automatically; explicit confirmation is required for removal, with additional confirmation for dirty worktrees. Retain branches.
- Migrate existing task records with type `feat` by default and preserve execution history and worktree resources. Preserve legacy worktree references for explicit verification, and protect worktrees referenced by legacy active-execution records from cleanup removal.

## Capabilities

The published `openspec/specs` inventory is empty. The in-progress `task-dashboard-workflows` change has related delta specs; this new change intentionally replaces its task-save-to-workspace/agent coupling and will need reconciliation with that separate change before implementation.

### New Capabilities

- `task-management`: Create and manage task lifecycle independently of worktrees, including task types and generated PR titles.
- `worktree-management`: Create, discover, optionally assign, and review Git worktrees independently of task lifecycle.

### Modified Capabilities

None in the published `openspec/specs` inventory.

## Impact

- Changes task/worktree domain types, JSON persistence and migration, application services, Git adapter operations, task forms/list/details, and cleanup UI.
- Removes automatic Herdr workspace and agent startup from task creation; Herdr is not required for new task/worktree operations.
- Requires application tests for independent task/worktree behavior, worktree discovery and cleanup safety, type/title generation, and legacy-state preservation.
- Requires updates to the PRD, SDD, and MVP Implementation Contract. External commands remain argv-based; the UI continues to call services rather than Git directly.
