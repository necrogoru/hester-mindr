# task-lifecycle Specification

## Purpose

Defines the user-visible lifecycle of a task independently from the live state of the agent executing it.

## Requirements

### Requirement: Tasks have an explicit lifecycle status
The system MUST persist and display each task as Pending, In Progress, On Hold, Cancelled, or Done. New tasks start Pending, and a task becomes In Progress when its execution starts successfully.

#### Scenario: New task is pending
- **WHEN** a task is saved before execution starts
- **THEN** its lifecycle status is Pending

#### Scenario: Execution starts
- **WHEN** the task's execution starts successfully
- **THEN** its lifecycle status becomes In Progress

#### Scenario: Execution startup fails
- **WHEN** worktree, workspace, agent, or prompt setup fails
- **THEN** the task returns to Pending and the failed execution error remains available to inspect

### Requirement: On Hold is a non-interrupting task status
The system MUST allow a task to be marked On Hold without pausing, stopping, or changing the live state of its agent.

#### Scenario: Hold a task with a running agent
- **WHEN** a user marks an In Progress task On Hold
- **THEN** its task status becomes On Hold and its agent continues without receiving a stop or pause command

#### Scenario: Agent status changes while task is on hold
- **WHEN** Herdr reports a new agent state for an On Hold task
- **THEN** the task remains On Hold and the new agent state is shown separately

#### Scenario: Release a hold
- **WHEN** a user releases an On Hold task
- **THEN** its prior task status is restored without creating another execution

### Requirement: Agent runtime does not determine task completion
The system MUST keep Herdr agent status separate from task lifecycle and MUST change a task to Done or Cancelled only through an explicit task action.

#### Scenario: Agent reports done
- **WHEN** Herdr reports the agent state as done
- **THEN** the task lifecycle does not automatically become Done

#### Scenario: Cancelled task is selected for start
- **WHEN** a user attempts to start or retry a Cancelled task
- **THEN** the system rejects the start and explains that the task is Cancelled

#### Scenario: Mark an active task done
- **WHEN** a user attempts to mark a task Done while it has an active execution
- **THEN** the system rejects the action and preserves the task and execution states

### Requirement: Delete and Done use distinct case-sensitive shortcuts
The system MUST bind lowercase `d` to Delete and uppercase `D` to Done, while preserving confirmation for deletion.

#### Scenario: Delete an eligible task
- **WHEN** the user selects a task with no execution and presses lowercase `d`
- **THEN** the system asks for deletion confirmation before removing the task

#### Scenario: Delete a task whose executions have finished
- **WHEN** the user selects a task whose execution history contains no active execution and presses lowercase `d`
- **THEN** the system asks for deletion confirmation, removes only the task, keeps its execution history, leaves any worktree or branch on disk, and never reallocates the task's ID in that repository

#### Scenario: Delete a task with an active execution
- **WHEN** the user selects a task with an active execution and presses lowercase `d`
- **THEN** the task and its execution history remain unchanged and the system explains the task must stop first

#### Scenario: Mark a task Done
- **WHEN** the user selects an eligible task and presses uppercase `D`
- **THEN** the task is marked Done subject to the active-execution guard
