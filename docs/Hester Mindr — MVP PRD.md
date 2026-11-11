# Hester Mindr

## 1. Product Overview

Hester Mindr is a Herdr plugin for managing development tasks executed by AI coding agents.

It provides a terminal-based task board where developers can create tasks, inspect their status, see which agent is working on each task, and start an agent for tasks that are not currently assigned.

The fundamental isolation rule is:

**Every task execution must run in its own Git worktree and its own Herdr workspace.**

This ensures that agents never share a working directory and can work independently without interfering with one another.

## 2. MVP Goal

Allow a developer to go from:

**Task → isolated workspace → running chosen harness**

with a single keypress from a terminal UI.

The MVP should make it easy to answer:

- What tasks exist?
- Which tasks are waiting?
- Which tasks have an agent?
- Which agent is working on a task?
- What is the agent doing?
- Which tasks require attention?
- How do I open the agent's workspace?
- How do I start an agent for an unassigned task?

## 3. Target User

Developers using Herdr to run multiple AI coding agents simultaneously.

The initial implementation targets a single developer working locally with one or more Git repositories.

## 4. Core Concepts

### Task

A unit of work that describes something an AI agent should accomplish.

A task exists independently of an agent or workspace.

### Execution

An attempt to complete a task.

An execution owns:

- one Git worktree
- one Git branch
- one Herdr workspace
- one primary AI agent

A task can eventually have multiple executions, although the MVP only needs one active execution at a time.

### Agent

The AI coding agent performing the execution.

The MVP launches the harness chosen for the task: **Claude Code** (the default), Codex, Kimi Code, or
OpenCode. Agent behavior remains behind an adapter so every Herdr-supported kind shares one execution
path.

### Workspace

A Herdr workspace created specifically for a task execution.

Workspaces MUST NOT be reused between unrelated task executions.

### Worktree

An isolated Git worktree created for the execution.

Agents MUST NOT operate directly on the user's primary repository working tree.

### Project

A registered local Git repository identified by its canonical root path. Project records live in the
global Hester Mindr data directory; repository checkouts remain at their existing paths.

## 5. User Experience

The primary interface is an OpenTUI terminal application opened through a Herdr plugin pane.

The dashboard shows tasks from all registered projects, grouped by repository.

Example:

```text
Hester Mindr

PROJECT  /Users/user/projects/shop
○ TASK-004  Add vehicle search filters      Pending
● TASK-005  Improve payment validation      In Progress  claude  working
Ⅱ TASK-006  Add tax rules                   On Hold      claude  blocked

PROJECT  /Users/user/projects/api
✓ TASK-001  Add pagination                  Done
× TASK-002  Remove old endpoint              Cancelled

↑↓ Navigate   Enter Open   n New Task   h Hold   c Cancel   d Delete   D Done   q Close
```

The interface should be keyboard-first.

## 6. MVP Features

### Task Management

Users can:

- create a task
- provide title and description
- edit a task
- delete a task that is not running (its execution history, worktrees, and branches are kept)
- view all tasks
- mark a task complete
- place a task on hold or cancel it
- view tasks grouped by every registered repository

Task statuses:

- `pending`
- `in_progress`
- `on_hold`
- `cancelled`
- `done`

Task lifecycle status is independent of the Herdr agent state. On Hold only changes the task status; the agent continues. Cancelled stops the agent and closes the task workspace before removing its worktree. If stopping cannot be confirmed, resources are retained and cleanup is reported. Dirty worktrees require explicit confirmation before removal; the branch is retained.

Pressing `v` opens the full task content without focusing an execution workspace. The details view
supports copying the complete task, description, agent prompt, repository, branch, worktree path,
and workspace identifier when available.

### Save and Start Task

Saving a new task stores it as Pending and makes no Git, Herdr, or agent call. Pressing `s` starts the
selected task. Pending tasks and In Progress tasks with no active execution can also be started or
retried from the dashboard.

Starting a task automatically:

1. validates the selected project repository and its base branch
2. creates a dedicated Git branch
3. creates a Git worktree
4. creates a new Herdr workspace using the worktree as `cwd`
5. obtains the workspace/root pane
6. renames the initial tab `harness` and creates a `term` tab at the worktree
7. starts the task's chosen harness in the harness pane
8. sends the task instructions to that harness
9. stores the execution metadata
10. focuses the task workspace and updates the UI

The user should not manually create any of these resources.

### Agent Status

For executions, the board displays the agent state reported by Herdr separately from task lifecycle status.

Relevant states:

- working
- blocked
- idle
- done
- unknown

Agent states do not automatically mark a task Done, On Hold, or Cancelled.

### Open Workspace

Pressing Enter focuses an existing task workspace. If the workspace was closed, Hester Mindr
recreates its tabs from the existing registered worktree. It resumes the harness recorded on the
execution with continuation instructions only for In Progress tasks; it does not start an agent for
Pending, On Hold, Done, or Cancelled tasks. If an On Hold task's agent is confirmed absent, its
execution is recorded as Stopped while the task remains On Hold. A missing or unregistered worktree
is never recreated automatically.

### Persistence

Tasks and execution metadata survive:

- closing the task board
- restarting Herdr
- restarting the terminal

Projects, tasks, and executions are stored together in the global JSON store at `~/hester-mindr/tasks.json`. This directory stores project records and task data, not repository checkouts. The previous `$HERDR_PLUGIN_STATE_DIR/tasks.json` is imported on first use and left intact.

## 7. Task Creation

Minimum required fields:

```text
Title
Description
```

Example:

```text
Title
Fix vehicle availability timezone

Description
Availability calculations currently use UTC.
Use the vehicle's configured timezone and add tests.
```

New Task requires an explicit project context. The dedicated host action uses the repository
containing its invoking directory when available. The dashboard `n` shortcut always asks the user to
select or register a repository and never reuses the dashboard's launch-time repository.

The MVP does not require:

- labels
- priorities
- due dates
- dependencies
- subtasks
- estimates

## 8. Task Execution Prompt

Starting a task generates a structured prompt similar to:

```text
You are working on TASK-004.

Title:
Fix vehicle availability timezone

Description:
Availability calculations currently use UTC.
Use the vehicle's configured timezone and add tests.

Working rules:
- Work only inside this task's workspace.
- Inspect the existing implementation before changing it.
- Do not modify unrelated code.
- Add or update tests where appropriate.
- Run relevant validation before finishing.
- Do not perform destructive Git operations.
```

The exact prompt construction must be centralized and testable.

## 9. Repository Configuration

The board operates across registered projects. New Task uses the Git repository containing its
invoking working directory when available; otherwise the user selects or registers a repository.

Example configuration:

```text
repository = "/Users/user/projects/my-project"
base_branch = "main"
```

`repository` is a fallback used only when the working directory is not inside a Git repository.

Each project record stores its canonical repository path, display name, and base branch. Tasks from
all projects coexist in one global dashboard and are grouped by canonical repository path. Task
identifiers are allocated per repository; task and execution identity is `(repository, task ID)`.

Per-execution worktrees are created inside the repository at
`<repository>/.herdr/worktrees/<task-id>-<slug>-<attempt>` and excluded from Git tracking via
`.git/info/exclude`. Branches use the matching `agent/<task-id>-<slug>-<attempt>` name.

## 10. Safety Requirements

The application MUST NOT:

- create an execution in the primary working tree instead of a dedicated worktree
- reuse another task's worktree
- reuse another task's Herdr workspace
- delete worktrees containing uncommitted changes without explicit confirmation
- automatically merge branches
- automatically delete completed branches
- reuse a failed execution's worktree or branch for a retry
- stop an agent merely because its task is On Hold
- delete a cancelled task's worktree before confirming its agent has stopped
- delete a dirty worktree without explicit confirmation
- delete a task's Git branch during cancellation
- execute arbitrary shell strings constructed from task content

External commands must use argument arrays rather than interpolated shell commands.

## 11. Out of Scope

The MVP does not include:

- GitHub Issues synchronization
- Linear synchronization
- Jira synchronization
- pull request creation
- automatic merges
- remote agents
- multi-user collaboration
- task dependencies
- subtasks
- scheduling
- cost/token tracking
- multiple simultaneous agents per task
- web UI
- cloud persistence

## 12. Success Criteria

The MVP is successful when a developer can:

1. open the global Hester Mindr dashboard from Herdr
2. create a task for a selected project and see it saved as Pending
3. press `s` to start it and receive a new Git worktree and Herdr workspace
4. have the chosen harness start in the `harness` tab and receive the task
5. use the `term` tab as a plain terminal at the same worktree
6. see task lifecycle and agent status separately
7. view tasks grouped across all registered projects
8. place a task On Hold without stopping its agent
9. cancel a task with stop-before-delete and dirty-worktree safety handling
10. jump from a task directly to its workspace

No manual workspace, worktree, or agent setup should be required.
