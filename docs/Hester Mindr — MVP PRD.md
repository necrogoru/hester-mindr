# Hester Mindr

## 1. Product Overview

Hester Mindr is a Herdr plugin for managing development tasks executed by AI coding agents.

It provides a terminal-based task board where developers can create tasks, inspect their status, see which agent is working on each task, and start an agent for tasks that are not currently assigned.

The fundamental isolation rule is:

**Every task execution must run in its own Git worktree and its own Herdr workspace.**

This ensures that agents never share a working directory and can work independently without interfering with one another.

## 2. MVP Goal

Allow a developer to go from:

**Task → isolated workspace → running OpenCode agent**

with a single action from a terminal UI.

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

The MVP supports:

**OpenCode only.**

The internal architecture must nevertheless use an agent abstraction so Codex, Claude Code, or other Herdr-supported agents can be added later.

### Workspace

A Herdr workspace created specifically for a task execution.

Workspaces MUST NOT be reused between unrelated task executions.

### Worktree

An isolated Git worktree created for the execution.

Agents MUST NOT operate directly on the user's primary repository working tree.

## 5. User Experience

The primary interface is an OpenTUI terminal application opened through a Herdr plugin pane.

Example:

```text
Hester Mindr

TODO
○ TASK-004  Add vehicle search filters
○ TASK-005  Improve payment validation

RUNNING
● TASK-002  Implement Stripe webhook       opencode   working
● TASK-003  Refactor availability service  opencode   blocked

DONE
✓ TASK-001  Add pagination                 opencode   done

↑↓ Navigate   Enter Open   a Start   n New   e Edit   q Close
```

The interface should be keyboard-first.

## 6. MVP Features

### Task Management

Users can:

- create a task
- provide title and description
- edit a task
- delete a task that has never started
- view all tasks
- mark a task complete

Task statuses:

- `todo`
- `running`
- `blocked`
- `done`
- `failed`

### Start Task

For a task without an active execution, the user can select:

**Start**

The system automatically:

1. validates the configured repository
2. creates a dedicated Git branch
3. creates a Git worktree
4. creates a new Herdr workspace using the worktree as `cwd`
5. obtains the workspace/root pane
6. starts OpenCode in that pane
7. sends the task instructions to OpenCode
8. stores the execution metadata
9. updates the UI

The user should not manually create any of these resources.

### Agent Status

For active executions, the board displays the state reported by Herdr.

Relevant states:

- working
- blocked
- idle
- done
- unknown

The application should prefer Herdr's agent state over maintaining an independent duplicated agent-state machine.

### Open Workspace

Pressing Enter on a running task focuses its associated Herdr workspace.

This allows the developer to immediately inspect or interact with the agent.

### Persistence

Tasks and execution metadata survive:

- closing the task board
- restarting Herdr
- restarting the terminal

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

The MVP operates against one configured Git repository.

Example configuration:

```text
repository = "/Users/user/projects/my-project"
base_branch = "main"
```

Future versions may support multiple repositories per board.

## 10. Safety Requirements

The application MUST NOT:

- create an execution inside the main repository working tree
- reuse another task's worktree
- reuse another task's Herdr workspace
- delete worktrees containing uncommitted changes without explicit confirmation
- automatically merge branches
- automatically delete completed branches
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
- agent selection
- multiple simultaneous agents per task
- web UI
- cloud persistence

## 12. Success Criteria

The MVP is successful when a developer can:

1. open Hester Mindr from Herdr
2. create a task
3. select the task
4. start it
5. automatically receive a new Git worktree
6. automatically receive a new Herdr workspace
7. have OpenCode start in that workspace
8. have OpenCode receive the task
9. see the agent status from the task board
10. jump from the task directly to its workspace

No manual workspace, worktree, or agent setup should be required.