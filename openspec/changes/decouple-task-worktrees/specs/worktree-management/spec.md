# Spec Delta

## Purpose

Lets users explicitly create, discover, optionally assign, and review Git worktrees without making task lifecycle or dashboard loading depend on those worktrees.

## ADDED Requirements

### Requirement: Task creation does not create a worktree or agent workspace
Saving a task MUST NOT create or search for a Git worktree, create a Herdr workspace, or launch an agent.

#### Scenario: Save a new task
- **WHEN** a user saves a valid task
- **THEN** the task is persisted without any Git or Herdr worktree, workspace, or agent operation

### Requirement: Start creates a task worktree explicitly
The system MUST create a task worktree only after an explicit Start action and MUST leave task status unchanged during that operation.

#### Scenario: Start a task with no valid assignment
- **WHEN** a user starts a task that has no assigned registered worktree
- **THEN** the system creates and assigns a Git worktree for the task, and does not create a Herdr workspace or launch an agent

#### Scenario: Start a task with an existing registered assignment
- **WHEN** a user starts a task whose assigned worktree is still registered
- **THEN** the system reuses that assignment without creating another worktree or changing task status

#### Scenario: Assigned worktree is missing
- **WHEN** a user starts a task whose saved worktree assignment is no longer registered
- **THEN** the system reports the missing assignment and requires an explicit choice to search for or create a replacement

### Requirement: Search discovers and optionally assigns registered worktrees
The system MUST allow users to search a repository's registered non-primary Git worktrees and optionally assign a selected worktree to a task without requiring a branch or path naming convention.

#### Scenario: Search finds one or more worktrees
- **WHEN** a user searches worktrees for a task's repository
- **THEN** the system lists registered non-primary worktrees for user selection and does not silently choose among multiple candidates

#### Scenario: Assign a selected worktree
- **WHEN** a user selects a registered worktree in Search
- **THEN** the system records an optional informational assignment and leaves task status unchanged

#### Scenario: Search finds no worktrees
- **WHEN** a user searches a repository with no registered non-primary worktrees
- **THEN** the system reports that no worktree was found and leaves the task and board usable

### Requirement: Board loading does not depend on worktree availability
Loading or refreshing the task board MUST NOT create worktrees and MUST NOT require a Git worktree scan to display or manage tasks.

#### Scenario: Load board while Git metadata is unavailable
- **WHEN** the task board loads while a repository is unavailable or Git worktree discovery fails
- **THEN** stored tasks remain visible and task creation and status changes remain available

### Requirement: Cleanup review identifies stale and unlinked worktrees
The system MUST provide a cleanup review that identifies non-primary registered worktrees with no task assignment, task assignments whose worktrees are no longer registered, and worktrees with no explicit Start/Search interaction in more than 30 days.

#### Scenario: Find an unassigned registered worktree
- **WHEN** cleanup review scans a repository containing a registered non-primary worktree with no task assignment
- **THEN** it lists that worktree as unassigned

#### Scenario: Find a broken task assignment
- **WHEN** cleanup review finds a task assignment whose worktree is no longer registered
- **THEN** it lists the broken assignment separately from registered worktrees

#### Scenario: Find a stale worktree
- **WHEN** a worktree has a recorded Start/Search interaction more than 30 days ago
- **THEN** cleanup review lists it as stale and shows the reason and last recorded interaction time

#### Scenario: Worktree has no recorded Start/Search interaction
- **WHEN** a discovered worktree has no recorded Hester Mindr interaction time
- **THEN** cleanup review does not assume it is older than 30 days and may still list it as unassigned

### Requirement: Worktree removal is explicit and safe
The system MUST NOT remove a worktree automatically. Removal MUST require explicit user confirmation, MUST never target the repository's primary worktree or a worktree protected by a legacy active-execution record, MUST retain the branch, and MUST require additional confirmation when the worktree contains uncommitted changes.

#### Scenario: Review candidates without removing them
- **WHEN** cleanup review displays one or more candidates
- **THEN** no worktree or branch is removed unless the user explicitly selects a removal action and confirms it

#### Scenario: Remove a dirty worktree
- **WHEN** a user selects a dirty worktree for removal
- **THEN** the system asks for explicit dirty-worktree confirmation and retains the worktree if confirmation is declined

#### Scenario: Remove a confirmed worktree
- **WHEN** a user confirms removal of an eligible registered non-primary worktree
- **THEN** the system removes the worktree, retains its Git branch, and clears any assignment to the removed worktree

#### Scenario: Primary worktree is encountered
- **WHEN** cleanup review or a removal action encounters the repository's primary worktree
- **THEN** the system excludes it from removal candidates and refuses to remove it

#### Scenario: Legacy active execution references a worktree
- **WHEN** cleanup review finds a worktree referenced by an unresolved legacy active-execution record
- **THEN** it shows a legacy-active warning and does not offer removal
