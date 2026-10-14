# multi-project-dashboard Specification

## Purpose

Provides one durable, keyboard-accessible view of tasks and registered repositories across a developer's local projects.

## Requirements

### Requirement: Project records and tasks use one global home directory
The system MUST store project records, tasks, and execution metadata under `~/hester-mindr/` while leaving Git repository checkouts at their existing paths.

#### Scenario: Register a repository
- **WHEN** a user creates a task for a valid repository
- **THEN** the system records its canonical repository path in the global project store without copying or moving the repository

#### Scenario: Load the global dashboard
- **WHEN** the dashboard starts
- **THEN** it loads tasks and projects from the global store regardless of the repository from which the dashboard was opened

#### Scenario: Existing state is migrated
- **WHEN** the global store does not exist and a legacy Herdr plugin state file exists
- **THEN** the system imports its data without deleting or modifying the legacy file

### Requirement: Dashboard groups tasks by project
The system MUST display tasks from all registered projects grouped by canonical repository identity, including projects whose repository path is currently unavailable.

#### Scenario: Tasks from multiple repositories exist
- **WHEN** the dashboard renders tasks belonging to more than one repository
- **THEN** it displays separate project groups and each task appears under its owning project

#### Scenario: Task identifiers repeat across projects
- **WHEN** two projects contain the same task identifier
- **THEN** each task and execution remains associated with the correct project

#### Scenario: Repository is unavailable
- **WHEN** a registered repository path cannot be reached
- **THEN** its project and stored tasks remain visible with the unavailable path indicated

### Requirement: Dashboard shows task and agent information separately
The system MUST show each task's lifecycle status and, when an execution exists, its agent identity and latest available Herdr state as separate fields.

#### Scenario: Task has an execution
- **WHEN** a task row has execution metadata
- **THEN** the row or its details show the agent identity and live state without replacing the task lifecycle status

#### Scenario: Task is on hold with an active agent
- **WHEN** an On Hold task still has an active agent
- **THEN** the dashboard shows On Hold and the agent's current state together

### Requirement: Dashboard and New Task have host actions
The system MUST expose separate Herdr actions for opening the dashboard and opening New Task, and both actions MUST be bindable to user-configured shortcuts.

#### Scenario: Open dashboard shortcut is invoked
- **WHEN** the user invokes the configured dashboard action
- **THEN** Hester Mindr opens or focuses the global dashboard

#### Scenario: New task shortcut is invoked
- **WHEN** the user invokes the configured New Task action
- **THEN** Hester Mindr opens the task form with an explicit repository context

#### Scenario: Dashboard New Task does not reuse launch-time repository context
- **WHEN** a user presses `n` from the global dashboard
- **THEN** the system requires the user to select or register a valid repository, even if the dashboard was opened from inside another repository

### Requirement: Keyboard navigation keeps the selected task visible

When the selection changes in the task list, the system MUST scroll the list so the selected task row is fully visible. The previous selection does not change scroll behavior otherwise.

#### Scenario: Selection moves past the last visible row
- **WHEN** the user moves the selection down to a task row below the visible area
- **THEN** the task list scrolls so that row is fully visible

#### Scenario: Selection moves above the first visible row
- **WHEN** the user moves the selection up to a task row above the visible area
- **THEN** the task list scrolls so that row is fully visible

#### Scenario: Selected row is already visible
- **WHEN** the user moves the selection to a row that is already fully within the visible area
- **THEN** the task list does not scroll

#### Scenario: Selection is preserved across a re-render
- **WHEN** the task list re-renders because of a refresh, resize, or status change while a task is selected
- **THEN** the selected task row remains fully visible
