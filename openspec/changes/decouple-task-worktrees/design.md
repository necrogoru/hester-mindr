# Design

## Context

See `proposal.md` for motivation and `specs/` for user-visible requirements. The current implementation stores tasks and executions in a version-2 JSON document. `TaskWorkflowService.createAndStart` creates a task and immediately invokes `ExecutionService`; that service creates the Git worktree, Herdr workspace, and agent, and its refresh path can update task status. The Git adapter currently restricts removal to Hester-managed worktree paths and execution-specific names.

The project requires domain/application independence from OpenTUI, Git and Herdr operations behind services/adapters, argv-only external commands, and application-level tests. The separate `task-dashboard-workflows` change is still in progress and contains requirements for automatic workspace/agent startup. This change intentionally replaces that workflow; its implementation must be reconciled with that change without editing its artifacts as part of this proposal.

## Goals / Non-Goals

**Goals:**

- Make task CRUD and lifecycle state independent of Git discovery and Herdr runtime state.
- Give worktrees their own persisted identity and activity history, with an optional, non-exclusive task reference.
- Keep Git scans and worktree creation/removal behind application services and infrastructure adapters.
- Preserve existing task/execution data and avoid deleting legacy resources during migration.

**Non-Goals:**

- Starting or supervising agents, creating Herdr workspaces, or syncing task status from an agent.
- Creating GitHub pull requests; only generate a type-prefixed title.
- Automatically deleting stale, unassigned, dirty, or legacy worktrees; automatically deleting branches; or merging branches.
- Scanning Git worktrees during ordinary board startup or refresh.

## Decisions

### Use independent worktree records and optional task references

Add a `Worktree` record to the existing versioned JSON state. It identifies a canonical repository and registered worktree path, stores its branch and creation/discovery metadata, and may store `lastInteractedAt`. Tasks gain an optional worktree path reference. The path reference is informational, does not establish ownership, and is not unique across tasks; deleting or editing a task never removes or mutates the referenced worktree. A worktree is unassigned when no task references its repository/path pair.

This keeps one global store and existing task identity `(repository, task ID)` while avoiding a task-owned execution abstraction for a Git worktree. An in-memory-only scan was considered, but cannot retain the explicit Start/Search activity signal needed by cleanup or preserve broken references across app launches.

### Separate task services from worktree services

Task creation and status operations stay in the task service and do not call Git or Herdr. Remove automatic start from task creation. A small worktree service owns explicit Start, Search, and cleanup operations and calls the Git adapter; the UI calls that service and never executes Git directly.

Start reuses a task's existing assignment only when Git confirms it is registered. With no valid assignment, it creates a worktree under `<repository>/.herdr/worktrees/`, records it, and assigns its path to the selected task. If an existing assignment is missing, require the user to choose Search or create a replacement rather than silently replacing it. Search lists all registered non-primary worktrees for the task's repository, including paths outside `.herdr/worktrees/`, and assigns only the user's selection. It uses Git's registered-worktree inventory rather than a branch/path naming convention. Multiple tasks may reference one worktree; Start does not impose a one-task/one-worktree ownership rule.

Neither action creates a Herdr workspace, starts an agent, or changes task status. The existing base branch remains the source for new worktree branches. Task type affects generated PR title only; it does not select a branch prefix.

### Scan only on explicit worktree actions

Ordinary board loading and refresh read persisted tasks and assignment metadata only. Start checks its selected task's current assignment; Search and Cleanup scan the selected repository's Git-registered worktrees. A failed scan is reported in the action/view and does not hide tasks or prevent task CRUD/status changes.

Persist `lastInteractedAt` only when Start creates or reuses a worktree, or when Search's user-selected worktree is assigned. Merely listing candidates, loading the board, or opening Cleanup does not refresh activity. For worktrees with no recorded Hester Mindr interaction, treat age as unknown rather than assuming they are older than 30 days; they can still appear as unassigned candidates.

### Keep lifecycle state explicit; derive PR titles from task fields

Preserve the current task status vocabulary, but remove status transitions driven by starting, failing, or refreshing an execution. New task type is a validated enum (`feat`, `fix`, `chore`) with a `feat` default for new and migrated tasks. A centralized pure function returns `<type>: <task title>` for display/copy; it does not call a PR provider. Status, task type, and worktree assignment are rendered as separate fields.

### Make cleanup advisory and safe for any linked worktree

Cleanup enumerates Git-registered linked worktrees for each available project, excludes its primary checkout, and compares them with optional task references and persisted interaction timestamps. It reports unassigned trees, stale trees older than 30 days, and task references that no longer appear in Git as distinct reasons. Unavailable repositories or failed Git commands produce a visible incomplete result; they do not erase records.

No scan removes resources. Removal requires an explicit selection and confirmation; dirty worktrees require a second confirmation. Before removal, the Git adapter must verify the path is a currently registered non-primary worktree in the selected canonical repository. Removal retains the branch and clears matching task references only after Git confirms success. Unlike the current adapter's Hester-directory restriction, review/removal includes other registered linked worktrees because Search is intentionally not limited to generated paths.

Legacy worktrees referenced by executions whose persisted status is active are displayed with a legacy-active warning and are not offered for removal. The new workflow does not query Herdr to decide whether those agents are alive.

### Migrate data without Git side effects

Version the persisted document forward from version 2. During data migration, add `feat` to tasks with no type, initialize the independent worktree-record collection, and preserve all execution records unchanged. Convert non-empty legacy execution paths into unverified worktree references. Assign a task automatically only when its legacy records identify one unambiguous path; retain ambiguous paths for explicit Search/Cleanup review. Do not run Git or Herdr during load and do not remove or stop any existing resource. An explicit Search/Cleanup scan later verifies whether a preserved path is still registered. Legacy active-execution references protect their worktrees from cleanup removal.

This data-only migration avoids making board availability depend on repository access. Rollback keeps the prior JSON file available; migration writes use the repository's existing atomic/locked persistence path.

## Risks / Trade-offs

- **Two OpenSpec changes describe incompatible task-save behavior** → Keep this change separate as requested, make the supersession explicit, and reconcile the in-progress `task-dashboard-workflows` change before implementation.
- **Git inventory may include user-created worktrees outside Hester's directory** → Show repository, path, branch, dirty state, and reason; require explicit confirmation; validate exact Git registration; never remove the primary checkout or a branch.
- **Hester Mindr cannot observe work done outside Start/Search** → Label the timestamp as last Hester Mindr interaction, treat unknown age as unknown, and use cleanup as a review list rather than an automatic policy.
- **Legacy execution records may refer to running agents** → Preserve records and resources; show protected worktrees but do not offer removal without Herdr liveness information.
- **One worktree may be referenced by multiple tasks** → Treat references as non-exclusive labels, show all referencing tasks in cleanup/details, and do not infer ownership or remove a tree when clearing one task's reference.
- **Repository access may fail during Search/Cleanup** → Keep task records visible and report that worktree status could not be refreshed; never reinterpret a failed scan as proof that paths are missing.

## Migration Plan

1. Stop task creation from invoking the automatic task-execution workflow; leave existing task and execution records untouched.
2. Extend the versioned store to add task type and worktree records. Default absent task types to `feat`; preserve legacy paths and mark their Git registration unverified until an explicit scan.
3. Add task-level optional worktree references only for unambiguous legacy paths. Preserve all ambiguous or missing legacy references for review, and protect paths tied to legacy active execution records.
4. Add explicit Start/Search/Cleanup service operations. Verify Git registrations only on those actions, leaving board load and task CRUD/status operations independent.
5. Update the PRD, SDD, and MVP Implementation Contract to describe the separated lifecycle and changed service/domain interfaces.

Rollback must preserve the prior JSON store and must not delete worktrees, branches, workspaces, or execution history. The new application must not stop legacy agents as a migration side effect.

## Open Questions

None. Search and cleanup operate on the repository selected by the task/project context; the user chooses among multiple registered Search results.
