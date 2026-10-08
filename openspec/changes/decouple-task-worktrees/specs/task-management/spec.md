# Spec Delta

## Purpose

Lets users create, edit, and manage task lifecycle independently from Git worktree availability or agent execution, while recording a task type for generated Conventional Commit-style PR titles.

## ADDED Requirements

### Requirement: Task lifecycle is independent of worktree and agent state
The system MUST allow users to create and change task lifecycle status without requiring an assigned worktree or a running agent. New tasks MUST start Pending, and worktree actions MUST NOT change task status.

#### Scenario: Create a task without a worktree
- **WHEN** a user saves a task for a registered repository
- **THEN** the task is saved as Pending without creating or searching for a worktree, workspace, or agent

#### Scenario: Change status without a worktree
- **WHEN** a user changes the status of a task with no worktree assigned
- **THEN** the selected status is saved and displayed without requiring Git or Herdr operations

#### Scenario: Create or find a task worktree
- **WHEN** a user starts or searches for a task worktree
- **THEN** the task lifecycle status remains unchanged

### Requirement: Task rows show lifecycle and worktree assignment separately
The system MUST show each task's lifecycle status independently from its worktree assignment, including an explicit indication when no worktree is assigned.

#### Scenario: Task has no assigned worktree
- **WHEN** the task list displays a task without an assigned worktree
- **THEN** it shows the task status, such as Pending or In Progress, and separately indicates that no worktree is assigned

#### Scenario: Task has a missing assigned worktree
- **WHEN** the assigned worktree is no longer registered in Git
- **THEN** the task remains visible with its lifecycle status and its assignment is shown as missing or unlinked

### Requirement: Tasks have a Conventional Commit type
The system MUST support `feat`, `fix`, and `chore` as task types, default new tasks to `feat`, and allow the type to be changed when editing a task.

#### Scenario: Create task with default type
- **WHEN** a user creates a task without selecting a type
- **THEN** the saved task type is `feat`

#### Scenario: Select or edit a task type
- **WHEN** a user creates or edits a task and selects `fix` or `chore`
- **THEN** the selected type is saved and displayed with the task

### Requirement: Generate a PR title from task type and title
The system MUST generate a Conventional Commit-style PR title by prefixing the task title with its type and a colon and MUST NOT create a PR as part of title generation.

#### Scenario: Generate a feature PR title
- **WHEN** a task has type `feat` and title `Add search`
- **THEN** the generated PR title is `feat: Add search`

#### Scenario: Generate a fix PR title
- **WHEN** a task has type `fix` and title `Correct timezone handling`
- **THEN** the generated PR title is `fix: Correct timezone handling` and no PR is created

### Requirement: Deleting a task does not delete its worktree
The system MUST keep worktree lifecycle separate from task deletion; deleting a task MUST NOT remove a registered worktree or its Git branch.

#### Scenario: Delete a task with an assigned worktree
- **WHEN** a user confirms deletion of a task that has an assigned worktree
- **THEN** the task is deleted, the worktree remains registered, and the worktree is unassigned for cleanup review
