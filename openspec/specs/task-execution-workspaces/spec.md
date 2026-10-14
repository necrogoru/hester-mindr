# task-execution-workspaces Specification

## Purpose

Creates a ready-to-use, isolated Claude Code workspace whenever a user saves a new task for a project.

## Requirements

### Requirement: Saving a new task starts an isolated execution
The system MUST save the task and automatically start an execution for its selected project without requiring a second Start action.

#### Scenario: Save a valid task
- **WHEN** a user saves a task with a title, description, and valid project
- **THEN** the system creates a fresh execution, Git branch, and worktree for that task

#### Scenario: Worktree is isolated
- **WHEN** an execution is created
- **THEN** its worktree is under the owning repository's `.herdr/worktrees/` directory and is not the primary working tree

#### Scenario: Retry a task
- **WHEN** a user retries a task after a failed execution
- **THEN** the retry uses a new execution-specific branch, worktree, and Herdr workspace

### Requirement: Each execution workspace has harness and terminal tabs
The system MUST create a Herdr workspace rooted at the execution worktree with a `harness` tab and a `term` tab.

#### Scenario: Workspace is created
- **WHEN** the execution workspace is created
- **THEN** it contains a `harness` tab and a `term` tab, both using the execution worktree as their working directory

#### Scenario: Terminal tab is opened
- **WHEN** the user enters the `term` tab
- **THEN** it provides a plain interactive terminal without an agent started by Hester Mindr

### Requirement: Claude Code starts in the harness tab
The system MUST start Claude Code in the harness tab, send it the task instructions, and focus the task workspace after setup.

#### Scenario: Agent starts successfully
- **WHEN** a new execution workspace is ready
- **THEN** Herdr starts a Claude Code agent in the harness pane, delivers the task prompt, and Hester Mindr opens the workspace

#### Scenario: Agent identity is recognizable
- **WHEN** the agent is created
- **THEN** its Herdr name and workspace label identify the task and project, and distinguish separate execution attempts

#### Scenario: Agent startup fails
- **WHEN** Herdr cannot start Claude Code or accept the task prompt
- **THEN** the execution error and any created worktree or workspace metadata remain inspectable, and no resource is silently reused or deleted

### Requirement: External operations preserve isolation and safety
The system MUST perform Git and Herdr operations through application adapters and MUST NOT build shell commands by interpolating task content.

#### Scenario: Task content contains shell metacharacters
- **WHEN** a task title or description contains shell metacharacters
- **THEN** task content is passed as an argument value or prompt data and is not evaluated as a shell command

### Requirement: Cancelling an execution stops and cleans its task-owned resources safely
The system MUST stop an active agent and close its task-owned workspace before removing its worktree. It MUST retain the branch and MUST NOT remove a dirty worktree without explicit confirmation.

#### Scenario: Cancel an active execution
- **WHEN** a user cancels a task with an active agent
- **THEN** the task becomes Cancelled, new starts are rejected, and Herdr receives an agent interruption request

#### Scenario: Agent stop is confirmed
- **WHEN** Herdr confirms the agent has exited
- **THEN** Hester Mindr closes that task's workspace, removes a clean worktree, and retains the branch

#### Scenario: Agent stop cannot be confirmed
- **WHEN** the agent remains active or its exit cannot be verified
- **THEN** Hester Mindr retains the workspace and worktree and reports that cleanup is incomplete

#### Scenario: Worktree contains uncommitted changes
- **WHEN** the agent has stopped and the worktree is dirty
- **THEN** Hester Mindr requests explicit confirmation before removal

#### Scenario: User declines dirty worktree removal
- **WHEN** the user declines the dirty-worktree confirmation
- **THEN** Hester Mindr retains the worktree, reports its path, and keeps the branch

#### Scenario: User confirms dirty worktree removal
- **WHEN** the user explicitly confirms removal of the dirty worktree
- **THEN** Hester Mindr removes the worktree and retains the branch

### Requirement: Opening a task recovers a closed workspace from its existing worktree
The system MUST focus a task's existing Herdr workspace when available, and otherwise recreate its workspace only when its recorded worktree is a present, registered direct child of the owning repository's `.herdr/worktrees/` directory and matches the recorded execution branch and suffix.

#### Scenario: Stored workspace still exists
- **WHEN** a user opens a task whose stored Herdr workspace still exists
- **THEN** Hester Mindr focuses that workspace without creating another workspace

#### Scenario: In Progress workspace was closed
- **WHEN** a user opens an In Progress task whose workspace is missing but whose worktree remains registered and present
- **THEN** Hester Mindr recreates `harness` and `term` tabs at the same worktree, updates workspace metadata, starts Claude with continuation instructions, and focuses the new workspace

#### Scenario: Non-active task workspace was closed
- **WHEN** a user opens a Pending, On Hold, Done, or Cancelled task whose workspace is missing but whose worktree remains registered and present
- **THEN** Hester Mindr recreates the workspace tabs and focuses the workspace without starting an agent

#### Scenario: On Hold execution has no live agent after workspace closure
- **WHEN** a user's On Hold task workspace is missing and Herdr confirms its agent is absent
- **THEN** the execution is recorded as Stopped while the task remains On Hold

#### Scenario: Releasing a hold after the agent stopped
- **WHEN** a user releases an On Hold task that was In Progress before the hold and whose latest execution is Stopped
- **THEN** the task returns to In Progress and can start a fresh isolated execution when no execution is active

#### Scenario: Worktree is no longer available
- **WHEN** a user's task workspace is missing and its worktree was removed or is no longer registered
- **THEN** Hester Mindr reports that the workspace cannot be reopened and does not create a new worktree or execution
