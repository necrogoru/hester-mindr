# Proposal

## Why

Hester Mindr currently scopes its board to one repository and requires a separate action to start a task. This change makes it practical to create and launch repository-specific work from a shared, cross-project dashboard while preserving isolated worktrees and showing task lifecycle separately from live agent state.

## What Changes

- Add a New Task action that collects a task name and description for a specific repository, then creates its isolated worktree and workspace and starts Claude Code.
- Create each task workspace with a `harness` tab for Claude Code and a `term` tab for a plain terminal. Give the execution and agent a recognizable task/worktree identity.
- Add a dashboard action and a global dashboard that groups tasks by repository and displays task status and available agent details.
- Keep New Task repository context per invocation rather than reusing the repository from which the dashboard was opened. Use `d` for Delete and `D` for Done.
- Support the task statuses Pending, In Progress, On Hold, Cancelled, and Done. On Hold is a task-level marker only and does not stop an agent. Cancelling stops the agent, closes its task workspace, and removes its worktree after safe-cleanup checks; its Git branch is retained.
- When a task workspace has been closed, focus it if it still exists; otherwise recreate it from the existing worktree. Resume Claude automatically only for In Progress tasks.
- Store project records, tasks, and execution metadata in one global data directory at `~/hester-mindr/`. Project records point to existing repositories; the app does not move or copy repository checkouts.

## Capabilities

### New Capabilities

- `task-lifecycle`: Create and manage tasks across pending, in-progress, on-hold, cancelled, and done states, independently of agent runtime state.
- `multi-project-dashboard`: View and navigate tasks grouped by repository, with task status and agent details, and access the dashboard through a host action.
- `task-execution-workspaces`: Create an isolated worktree and two-tab Herdr workspace for a task, start Claude Code in the harness tab, and keep execution identity recognizable.

### Modified Capabilities

None. The project has no existing OpenSpec capability specs.

## Impact

- Affects project, task, and execution domain types, application services, persistence, Herdr integration, plugin actions, and the terminal UI.
- Depends on Herdr workspace/tab, Claude agent, and plugin-action support; the installed Herdr CLI exposes the first two and plugin actions, but the plugin action declaration and invocation context must be verified during design.
- No new external service or database is proposed. The data directory contains a single global JSON store for projects, tasks, and executions.
