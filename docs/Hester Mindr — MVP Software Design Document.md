# Hester Mindr

## Software Design Document

## 1. Technology Stack

Runtime:

- Bun
- TypeScript, strict mode

Terminal UI:

- OpenTUI
- `@opentui/core`

Host:

- Herdr plugin system

External integrations:

- Herdr CLI
- Git CLI
- Claude Code through Herdr agent automation

Persistence:

- JSON for MVP

Testing:

- Bun test

No frontend framework, server, database, or web application is required.

An optional local MCP stdio server exposes task operations to coding harnesses. It resolves the
current working directory to one registered Git project and does not accept project overrides.
Its task operations use the JSON store's cross-process lock for atomic decisions. Unlike the
dashboard's `D` action, MCP completion may mark a task done while an execution remains active;
the response advises ending the harness without stopping it. Subsequent execution updates must
preserve the completed status. The dashboard reloads shared state during its periodic refresh.

## 2. Architecture

Use a layered architecture:

```text
┌─────────────────────────────┐
│         OpenTUI UI          │
│                             │
│ Board / Forms / Dialogs     │
└──────────────┬──────────────┘
               │
┌──────────────▼──────────────┐
│      Application Layer      │
│                             │
│ ProjectService              │
│ TaskService                 │
│ TaskWorkflowService         │
│ ExecutionService            │
│ DiffStatService             │
└──────────────┬──────────────┘
               │
      ┌────────┴────────┐
      │                 │
┌─────▼─────┐     ┌─────▼─────┐
│ Adapters  │     │Persistence│
│           │     │           │
│ Herdr     │     │ JSON      │
│ Git       │     │ Store     │
│ Agents    │     │           │
└───────────┘     └───────────┘
```

The UI MUST NOT execute Git or Herdr commands directly.

All external system interaction must pass through adapters/services.

## 3. Project Structure

```text
hester-mindr/
├── herdr-plugin.toml
├── package.json
├── tsconfig.json
├── README.md
│
├── src/
│   ├── index.ts
│   │
│   ├── app/
│   │   ├── project-service.ts
│   │   ├── task-service.ts
│   │   ├── task-workflow-service.ts
│   │   ├── execution-service.ts
│   │   ├── diff-stat-service.ts
│   │   ├── task-image-service.ts
│   │   └── prompt-builder.ts
│   │
│   ├── domain/
│   │   ├── project.ts
│   │   ├── task.ts
│   │   ├── task-image.ts
│   │   ├── execution.ts
│   │   ├── diff-stat.ts
│   │   └── agent.ts
│   │
│   ├── infrastructure/
│   │   ├── git/
│   │   │   └── git-client.ts
│   │   ├── herdr/
│   │   │   └── herdr-client.ts
│   │   ├── agents/
│   │   │   ├── agent-adapter.ts
│   │   │   └── claude-adapter.ts
│   │   ├── images/
│   │   │   ├── file-image-store.ts
│   │   │   ├── http-image-downloader.ts
│   │   │   └── system-image-source.ts
│   │   └── persistence/
│   │       └── json-task-repository.ts
│   │
│   ├── ui/
│   │   ├── app.ts
│   │   ├── board.ts
│   │   ├── task-list.ts
│   │   ├── task-form.ts
│   │   ├── task-details.ts
│   │   ├── task-search.ts
│   │   └── confirmation-dialog.ts
│   │
│   └── config/
│       └── config.ts
│
└── tests/
    ├── task-service.test.ts
    ├── execution-service.test.ts
    └── prompt-builder.test.ts
```

Keep modules small and domain-oriented.

Do not create generic abstractions until at least two concrete use cases require them.

## 4. Domain Model

### Task

```ts
type TaskStatus =
  | "pending"
  | "in_progress"
  | "on_hold"
  | "cancelled"
  | "done"

type ResumableTaskStatus = "pending" | "in_progress"

interface Task {
  id: string
  repository: string
  title: string
  description: string
  images?: TaskImage[]
  status: TaskStatus
  resumeStatus?: ResumableTaskStatus

  activeExecutionId?: string

  createdAt: string
  updatedAt: string
  completedAt?: string
}

interface TaskImage {
  id: string
  fileName: string
  mimeType: string
  sizeBytes: number
  path: string
  source: "path" | "url" | "clipboard" | "picker"
  sourceRef?: string
  addedAt: string
}
```

### Execution

```ts
type ExecutionStatus =
  | "starting"
  | "running"
  | "blocked"
  | "idle"
  | "done"
  | "failed"
  | "cancelled"
  | "stopped"
  | "unknown"

type AgentKind = "opencode" | "claude"

interface TaskExecution {
  id: string
  repository: string
  taskId: string

  status: ExecutionStatus

  branch: string
  worktreePath: string

  workspaceId: string
  paneId: string

  agent: {
    kind: AgentKind
    name: string
  }

  createdAt: string
  startedAt?: string
  completedAt?: string
  error?: string
  harnessTabId?: string
  terminalTabId?: string
  terminalPaneId?: string
  workspaceClosed?: boolean
  worktreeRemoved?: boolean
  cleanupError?: string
}
```

`Project.repository` is the canonical repository root and project identity. A task is identified by
`(repository, id)`, and each execution carries the same repository so duplicate per-project task IDs
cannot collide.

```ts
interface Project {
  repository: string
  name: string
  baseBranch: string
  createdAt: string
}
```

Tasks and executions should be separate entities even though the MVP permits only one active execution per task.

## 5. Persistence

Use a single versioned JSON store at:

```text
~/hester-mindr/tasks.json
```

The persisted document should be versioned:

```json
{
  "version": 2,
  "projects": [],
  "tasks": [],
  "executions": []
}
```

Writes MUST be atomic and serialized across app processes. Each mutation acquires the state-file
lock, reloads the latest document, applies the change, fsyncs a temporary file, and renames it into
place so concurrent New Task and dashboard actions cannot overwrite each other.

Preferred strategy:

```text
tasks.json
      ↓
write tasks.json.tmp
      ↓
fsync/close
      ↓
rename
      ↓
tasks.json
```

Corrupt persistence must produce a visible error rather than silently resetting the board. On first
use, import the legacy version-1 `$HERDR_PLUGIN_STATE_DIR/tasks.json`, map its task statuses, and
leave the source untouched. Ambiguous legacy executions remain unassigned and produce a migration
warning rather than being attached to the wrong project.

## 6. Configuration

Use:

```text
$HERDR_PLUGIN_CONFIG_DIR/config.json
```

Example:

```json
{
  "repository": "/path/to/project",
  "baseBranch": "main"
}
```

The active repository is resolved from the New Task action's working directory
(`git rev-parse --show-toplevel`) and canonicalized (symlinks resolved). When New Task is opened from
the global dashboard without repository context, the user selects or registers a project first.
Project records store a per-repository base branch, initially taken from the current branch when
available and otherwise from the configured fallback.

Tasks from different repositories coexist in the dashboard and are grouped by project. Task IDs are
allocated per repository, and all task/execution queries use both repository and task ID.

Deleting a task removes only the task record, and only when it has no active execution. Its
executions stay as history, and their worktrees, branches, and workspaces are left untouched. Task
IDs are allocated past every ID referenced by a task or an execution in the same repository, so a
deleted task's ID is never reused and a new task cannot inherit its execution history, branch, or
worktree path.

Repository validation must occur before execution creation.

Per-execution worktrees live inside the repository at:

```text
<repository>/.herdr/worktrees/<task-id>-<slug>-<attempt>
```

`.herdr/` is added to the repository's `.git/info/exclude` so worktrees never appear as untracked
files.

## 7. Herdr Adapter

All Herdr commands MUST use:

```text
HERDR_BIN_PATH
```

with `herdr` only as a development fallback.

Never assume the Herdr binary is globally installed.

Required operations:

```ts
interface HerdrClient {
  createWorkspace(input: {
    cwd: string
    label: string
  }): Promise<Workspace>

  createTab(input: { workspaceId: string; cwd: string; label: string }): Promise<HerdrTab>

  renameTab(tabId: string, label: string): Promise<void>

  closeWorkspace(workspaceId: string): Promise<void>

  workspaceExists(workspaceId: string): Promise<boolean>

  focusWorkspace(
    workspaceId: string
  ): Promise<void>

  startAgent(input: {
    name: string
    kind: AgentKind
    paneId: string
  }): Promise<void>

  promptAgent(
    name: string,
    prompt: string
  ): Promise<void>

  interruptAgent(target: string): Promise<void>

  isAgentPresent(target: string): Promise<boolean>

  getAgentStatus(
    target: string
  ): Promise<AgentStatus>
}

interface HerdrTab {
  tabId: string
  rootPaneId: string
}
```

Commands must be executed using Bun's process APIs with argument arrays.

Never construct:

```ts
$`herdr ${userInput}`
```

or equivalent shell-interpolated commands.

## 8. Git Adapter

Required interface:

```ts
interface GitClient {
  validateRepository(path: string): Promise<void>

  resolveRepositoryRoot(
    path: string
  ): Promise<string | undefined>

  getCurrentBranch(repository: string): Promise<string | undefined>

  branchExists(branch: string): Promise<boolean>

  createWorktree(input: {
    repository: string
    path: string
    branch: string
    baseBranch: string
  }): Promise<void>

  isWorktreeRegistered(
    repository: string,
    path: string,
    expected?: { executionId: string; branch: string }
  ): Promise<boolean>

  removeWorktree(input: {
    repository: string
    path: string
    executionId: string
    branch: string
    allowDirty: boolean
  }): Promise<void>

  hasUncommittedChanges(
    worktree: string
  ): Promise<boolean>

  getDiffStat(
    worktree: string,
    baseBranch: string
  ): Promise<DiffStat | undefined>
}
```

`getDiffStat` measures a task worktree against `git merge-base <baseBranch> HEAD`, not against the
base branch tip, so commits that land on the base branch later are never attributed to the task. It
counts committed, staged, unstaged, and untracked (non-ignored) changes, and runs with
`--no-optional-locks` because it is polled while the agent is working in the same worktree.

`resolveRepositoryRoot` returns the canonical root of the repository containing `path`, or
`undefined` when `path` is not inside a repository. Inside a linked worktree it returns the main
repository root, so worktrees are never nested inside other worktrees.

Branch and worktree naming:

```text
agent/<task-id>-<slug>-<attempt>
<repository>/.herdr/worktrees/<task-id>-<slug>-<attempt>
```

Example:

```text
agent/task-004-fix-vehicle-timezone-000001
```

The attempt suffix is derived from the execution ID. The task title MUST be sanitized before
becoming part of a branch or filesystem path. Every execution, including a retry, gets its own
branch and worktree; a prior failed attempt is never reused.

## 9. Agent Abstraction

Do not couple `ExecutionService` directly to Claude Code or another agent kind.

Use:

```ts
interface AgentAdapter {
  readonly kind: AgentKind

  start(context: AgentStartContext): Promise<void>

  prompt(
    agentName: string,
    prompt: string
  ): Promise<void>
}
```

MVP implementation:

```text
AgentAdapter
     │
     └── ClaudeAdapter
```

Other Herdr-supported adapters can be added later:

```text
AgentAdapter
     ├── ClaudeAdapter
     └── Other Herdr adapters as needed
```

However, because Herdr already abstracts agent kinds, these adapters should remain thin.

## 10. Start Execution Transaction

Starting a task is the most critical application workflow.

```text
createAndStartTask(project, input)
        │
        ▼
validate task
        │
        ▼
validate repository
        │
        ▼
generate execution ID
        │
        ▼
generate branch
        │
        ▼
create Git worktree
        │
        ▼
create Herdr workspace at the worktree
        │
        ▼
rename initial tab harness; create term tab
        │
        ▼
persist execution
        │
        ▼
start Claude Code in harness
        │
        ▼
build task prompt
        │
        ▼
send prompt
        │
        ▼
execution = running; task = in_progress
```

Pseudo-interface:

```ts
TaskWorkflowService.createAndStart(project, input)
```

The operation must prevent two concurrent starts for the same task.

Implementation note: the order above is the logical sequence, not the exact persistence timing.
The execution is persisted with `status = "starting"` before any external side effect begins, so a
failure at any later step (worktree, workspace, agent, prompt) can be recorded with its error and
metadata. A failed startup returns the task to Pending. A later retry uses a fresh
execution-specific branch, worktree, and workspace rather than reusing the failed attempt.

### Task images

A task may carry up to five reference images. They are attached from the new-task and edit-task
forms through four sources: a typed local path, an http(s) URL, the system file picker, or a
clipboard image (`ctrl+v`). The form also accepts clipboard text, which becomes a path or URL in
the image input rather than an attachment.

`TaskImageService` validates the bytes, not the extension: PNG, JPEG, GIF, and WebP signatures are
accepted, each image is capped at 10 MB, and rejected input returns a user-visible error. URL
downloads use a 15-second timeout and a capped stream. The system adapters are:

- `SystemClipboardImageReader`: NSPasteboard through JXA on macOS, `wl-paste`/`xclip` on Linux.
- `SystemImageFilePicker`: `osascript` on macOS, `zenity`/`kdialog` on Linux.
- `HttpImageDownloader`: fetch with redirects, timeout, and byte cap.
- `FileImageStore`: writes under
  `~/hester-mindr/attachments/<repository-name>-<hash>/<task-id>/<image-id>-<slug>.<ext>`.

Images live outside the repository and its worktrees, so they never appear in the diff or get
committed. The form preallocates the task id, which lets attachments be written before the task is
saved: cancelling a new task removes its directory, cancelling an edit prunes files added during
that edit, saving prunes images removed from the list, and deleting a task removes its directory.
Legacy tasks without `images` load unchanged.

`buildTaskPrompt` and `buildTaskResumePrompt` append an "Attached images" section with the absolute
path, MIME type, and byte size of every image; the agent is asked to open them before starting.
The details view lists each image with its source and path, and `i` copies all image paths.

## 11. Failure Handling

Partial execution creation is expected and must be handled explicitly.

Example:

```text
worktree ✓
workspace ✓
agent start ✗
```

Do NOT silently delete everything. When `agent start` returns an error, check Herdr before deciding
whether startup failed. If the agent is present and idle or done, continue and submit the task prompt
once. If it is present but not ready, do not start or prompt it again; preserve the failure so refresh
can reconcile the live agent. If it is absent, retry startup once after 250 ms. If Herdr presence
cannot be checked, do not retry because a duplicate may already be running.

Only after the bounded retry confirms that no agent started should Hester Mindr persist the execution
failure and return the task to Pending:

```text
execution.status = "failed"
task.status = "pending"
```

and preserve enough metadata to diagnose or recover the execution.

The UI should display:

```text
○ TASK-004  Fix timezone     Pending · last execution failed
```

and expose the error details.

The user can retry a Pending task with a failed execution using `a`. A retry creates a new execution ID, branch, worktree,
and Herdr workspace, leaving the failed attempt metadata available for diagnosis. Automatic retries
across separate executions are not required.

## 12. Status Synchronization

Execution status derives from Herdr agent status whenever an active agent exists. Task lifecycle is
independent and is never overwritten by agent refresh: Herdr `done` does not mark a task Done, and
On Hold remains On Hold while its agent continues.

Mapping:

```text
Herdr        Execution
-----------------------
working   →  running
blocked   →  blocked
idle      →  idle
done      →  done
unknown   →  unknown
```

The UI can periodically refresh active agent statuses.

`DiffStatService` refreshes on the same tick and keeps each task's diff against its project base
branch in memory only; it is derived from Git and never persisted.

Do not persist status on every refresh unless the domain state meaningfully changes.

When an execution's Herdr workspace is missing, opening it requires its recorded worktree to remain
registered and present. Recreate `harness` and `term` tabs at that same path and update execution
metadata. Resume Claude with a continuation prompt only when the task is In Progress. Recreate other
task workspaces without an agent. If an On Hold task's agent is confirmed absent, mark its execution
Stopped and clear its active-execution pointer while keeping the task On Hold. Releasing that hold
restores the saved pre-hold task status; a task that was In Progress may start a fresh execution
when no execution is active. If an agent
is still present but its workspace is missing, report the mismatch and preserve state rather than
starting a duplicate.

During refresh, a latest execution recorded as Failed may be reconciled when it has saved workspace
and agent metadata, is not marked closed, no newer execution is active, and Herdr confirms that the
agent is present. Read the current Herdr status and restore the execution's live state without
resending the task prompt; a user may have continued the harness manually. Keep the failure when the
agent is absent or its status cannot be read. Do not reconcile an older failed
attempt over a newer execution. This covers Herdr startup errors that leave an agent present,
without treating a failed attempt as live when Herdr confirms it has stopped. Resolve Herdr targets by
saved agent name first, then the execution's recorded pane ID, because a live agent may not have a
name in Herdr's current session. Cache absent-agent checks for at most 30 seconds so periodic refreshes
do not repeatedly spawn Herdr commands, but a user retry must always check again. If the presence
check is unavailable, refuse to create a second execution until the existing Herdr state can be
verified. When a failed start is retried, check for an agent after each start error: adopt it only if
Herdr reports it ready, and retry once after 250 ms only when Herdr confirms no agent is present.

### Cancellation cleanup

Cancellation marks the task Cancelled and prevents another start, then requests an agent interrupt
through Herdr and verifies that the agent is absent from Herdr's agent list. Only after stop is
confirmed does Hester Mindr close the task-owned workspace and inspect the worktree. A clean
worktree can be removed; a dirty worktree requires explicit confirmation. Git cleanup also verifies
the canonical repository root, direct-child worktree path, registered Git worktree, execution
suffix, and branch before deleting. Keep the branch. If stop or cleanup fails, retain the remaining
resources and surface the error and worktree path.

### Leftover worktree processes

Agents often detach dev servers, watchers, and pollers that outlive the agent and its workspace.
After a cancellation confirms the agent stopped, and after a task is marked Done,
`TaskWorkflowService` asks a `WorktreeProcessCleanup` port to stop them. The system adapter
(`SystemWorktreeProcessReaper` over `SystemProcessTable`, using `ps` and `lsof` argv) targets only
processes owned by the current user that are orphaned (parent pid 1) and whose command line
references the worktree path as a whole path or whose cwd is inside it, plus their descendants. It
sends SIGTERM, waits up to 3 seconds, then SIGKILL. Processes with a live parent, such as a server
running in an open pane or an editor language server, are never touched. Cleanup is best effort:
a failure never blocks cancelling or finishing a task. On Linux, orphans re-parented to a
subreaper (for example `systemd --user`) instead of pid 1 are not detected.

## 13. TUI Design

Main board:

```text
╭──────────────────────────────────────────────────────────────────────────────────────────╮
│                                                                                          │
│ Hester Mindr                                                                             │
│                                                                                          │
│     ID        TASK                       STATUS       AGENT     RUN      DIFF            │
│                                                                                          │
│ api  ~/projects/api  2 tasks                                                             │
│ > × TASK-002  Remove old endpoint        Cancelled                                       │
│   ✓ TASK-001  Add pagination             Done         opencode  done                     │
│                                                                                          │
│ shop  ~/projects/shop  3 tasks                                                           │
│   ○ TASK-004  Add vehicle search filte…  Pending                                         │
│   ● TASK-005  Stripe webhook             In Progress  claude    󰪟        +120 -34 ■■■■■  │
│   Ⅱ TASK-006  Add tax rules              On Hold      claude              +8  -0 ■■■■■  │
│                                                                                          │
│ Ready                                                                                    │
│                                                                                          │
│ ↑↓ Navigate  Enter Open  v View  n New Task  a Start  h Hold  c Cancel  d Delete  D Done │
│ r Refresh  ? Help  q Quit                                                                │
│                                                                                          │
╰──────────────────────────────────────────────────────────────────────────────────────────╯
```

`RUN` shows the live agent state as a Nerd Font glyph: `nf-md-circle_slice_1..8` animated while
starting or running, `nf-oct-blocked`,
`nf-md-check_circle`, `nf-md-pause_circle`, and `nf-md-help_circle`. Failed, cancelled, and stopped
executions use `nf-md-close_circle`, `nf-md-cancel`, and `nf-md-stop_circle`. The glyph shape
distinguishes states without relying on color, and the full word remains in the task details. This
is the only animation on the board; it stops when no visible execution is working. Running uses the
board blue (`#89b4fa`); blocked and failed use the alert red (`#f38ba8`), with the remaining states
using their existing muted, green, teal, or yellow colors.

Task rows form one table across all projects: every column has a single width taken from its
widest value, so columns line up regardless of title length. The column header stays above the
scrolling list. The title column fits the terminal width (capped at 60 cells, never below 20) and
truncates with `…`; the board re-lays out when the terminal resizes. The selected row has a `>`
cursor and a full-row background highlight. The header, status line, and footer keep their height
and only the task list shrinks, so short terminals scroll the list instead of squeezing the chrome.
Keyboard navigation follows the selection: moving it off-screen scrolls the list by the minimum
needed to reveal the selected row, and a refresh, resize, or status change keeps the selected row
visible. A refresh keeps the selected task selected, with two deliberate exceptions: a task created
from the form becomes the selection, and marking a task done moves it to the end of its group while
the cursor stays on the row it was on, so it lands on the next task instead of travelling to the
bottom. The footer wraps between key hints, never between a key and its label.

The board can be filtered by task status and by project. One modal lists both groups as checklists
where a checked row means visible; changes apply immediately, `a` restores every row, and filters
last only for the session. Hidden projects disappear with their tasks, hidden statuses leave their
projects listed (empty groups say `No tasks match the filters`), and the header keeps a
`[filtered: N of M tasks]` count while a filter is active.

A task whose worktree still exists shows its diff against the base branch in the `DIFF` column,
GitHub-style: `+120 -34 ■■■■■` (insertions green, deletions red, five blocks split by each side's
share, counts right-aligned so the blocks line up).

Principles:

- keyboard first
- minimal visual noise
- status understandable without color
- color may reinforce status but MUST NOT be the only indicator
- no unnecessary animations
- important actions discoverable from the footer
- destructive actions require confirmation

## 14. Keyboard Commands

Initial board bindings:

```text
↑ / k        previous task
↓ / j        next task
gg           first task
G            last task
go           first task of the project under the cursor
/            search tasks and jump to one (fuzzy; most recently updated first)
f            filters: statuses and projects, checked rows stay visible

Enter        open task/workspace; recreate a closed workspace from its existing worktree
v            view full task content

n            new task in the selected project
N            register a Git repository as a project
e            edit task
a            start/retry Pending or In Progress tasks with no active execution
h            hold/release task
c            cancel task and clean its execution

d            delete task (confirmation required)
D            mark done

r            refresh

?            help
q / Esc      close
```

The task details view renders the description as Markdown. The new-task and edit-task forms store
the Markdown source with its whitespace intact. Copying the description gives the original source.

The task details view also supports `c` (all details), `t` (title), `d` (description), `p` (agent
prompt), `r` (repository), `i` (image paths), `b` (branch), `w` (worktree), and `s` (workspace) to
copy content to the clipboard.

In the new-task and edit-task forms, `Tab` moves through title, description, images, and harness.
While the images field is focused, `Enter` attaches the typed path or URL, `ctrl+v` attaches a
clipboard image (or pastes clipboard text into the field), `ctrl+o` opens the system file picker,
and `ctrl+x` removes the last attached image. `ctrl+s` saves and `Esc` cancels.

`/` opens the task search dialog (`src/ui/task-search.ts`, opaque background). It is a case- and
accent-insensitive fuzzy match over task id, title, and project name; every space-separated term
must match, and the query input filters as you type. Results show the most recently updated tasks
first, with match quality breaking ties; an empty query also lists the most recently updated tasks.
`↑↓` moves through the results, `Enter` closes the dialog and leaves the board cursor on that task,
and `Esc` cancels without moving.

Commands unavailable for the current task state should not execute. Herdr also exposes separate
bindable plugin actions for Dashboard and New Task; example keybindings are documented in the
README.

The board cursor can focus an empty project row, including when filters hide all its tasks, so a
task can be created for that project. Completed mouse text selections are copied to the clipboard.

## 15. Herdr Plugin Manifest

The plugin exposes the board as a pane plus separate host actions for Dashboard and New Task. Both
actions enter the same application and services; the New Task action must resolve or request project
context. The exact action declaration is verified against the installed Herdr version.

Conceptually:

```toml
id = "hester-mindr"
name = "Hester Mindr"
version = "0.1.0"
min_herdr_version = "0.7.0"

platforms = ["linux", "macos"]

[[build]]
command = ["bun", "install"]

[[panes]]
id = "board"
title = "Hester Mindr"
placement = "overlay"
command = ["bun", "run", "src/index.ts"]
```

The final manifest MUST be validated against the Herdr version targeted by the project.

## 16. Testing Strategy

Business logic should be testable without:

- Herdr
- Claude Code
- real Git repositories
- OpenTUI

Use adapter fakes.

Critical tests:

```text
create task
edit task
delete unused task
delete finished task (history kept, id never reused)
reject deleting an active task

start task
  → creates worktree
  → creates workspace
  → starts agent
  → sends prompt

prevent duplicate execution

workspace creation failure

agent start failure

prompt failure

status mapping

prompt construction

branch/path sanitization

persistence/reload
```

The application layer should contain the majority of unit tests.

## 17. Logging

Write operational logs under:

```text
~/hester-mindr/logs/
```

Never use the TUI stdout stream for application logging because it can corrupt terminal rendering.

Logs should include:

```text
timestamp
operation
taskId
executionId
workspaceId
agentName
result
error
```

Task descriptions and prompts should not be logged by default.

## 18. Engineering Rules for Coding Agents

Agents implementing this project MUST:

1. Read the PRD and SDD before making architectural changes.
2. Keep domain logic independent from OpenTUI.
3. Keep Herdr and Git interactions behind adapters.
4. Never bypass the isolated-worktree rule.
5. Never reuse a Herdr workspace between task executions.
6. Never interpolate task content into shell commands.
7. Add tests for application-level behavior.
8. Prefer small modules and explicit types.
9. Avoid speculative abstractions outside MVP requirements.
10. Keep Claude-specific behavior replaceable.
11. Update the SDD when an architectural decision intentionally changes.
12. Do not expand product scope without an explicit requirement.

## 19. MVP Definition of Done

The MVP is complete when:

```text
Herdr
  ↓
Open Hester Mindr
  ↓
Create task
  ↓
Select task
  ↓
Start
  ↓
Git worktree created
  ↓
Herdr workspace created
  ↓
Claude Code launched in harness tab
  ↓
Task prompt delivered
  ↓
Board displays live agent state
  ↓
Enter opens or recovers the task workspace
```

This workflow must work reliably from beginning to end without manual Git, Herdr workspace, or Claude Code setup.
