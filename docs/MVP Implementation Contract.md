# MVP Implementation Contract

This document records the current implementation interfaces and ownership boundaries. The
`task-dashboard-workflows` change intentionally evolves the original MVP contract for multi-project
identity, persistence, lifecycle states, and Claude Code execution.
Read `docs/Hester Mindr — MVP Software Design Document.md` and `docs/Hester Mindr — MVP PRD.md` first.

The documents define product and architecture. This file defines the exact module boundaries,
exports, constructor signatures, and external command shapes that the code must honor.

## 0. Rules for every implementer

- Bun + TypeScript strict mode. No `any`. No non-null `!` unless provably safe.
- Never build shell strings from task content. Spawn with argv arrays (`Bun.spawn([bin, ...args])`).
- Never log task descriptions or prompts.
- Domain and application code must not import OpenTUI.
- UI must not run Git or Herdr directly; it only calls services.
- Do not add comments unless a comment is essential to explain a non-obvious decision.
- Do not create abstractions beyond the MVP.
- Every file must pass `bun run typecheck`. Run `bun test` for tests.

## 1. Ownership map

Do not edit files outside your ownership:

| Owner          | Files |
| -------------- | ----- |
| Domain/Application | `src/domain/*.ts`, `src/app/*.ts` |
| Infrastructure | `src/infrastructure/git/git-client.ts`, `src/infrastructure/herdr/herdr-client.ts`, `src/infrastructure/agents/*.ts`, `src/infrastructure/images/*.ts`, `src/infrastructure/processes/*.ts`, `src/infrastructure/persistence/json-task-repository.ts` |
| UI             | `src/ui/*.ts`, `src/index.ts` |
| Tests          | `tests/*.ts` |

Existing modules whose interfaces may evolve as required by the approved change:

- `src/domain/task.ts`, `src/domain/execution.ts`, `src/domain/agent.ts`
- `src/infrastructure/agents/agent-adapter.ts`
- `src/infrastructure/logging/logger.ts`
- `src/config/config.ts`
- `src/app/prompt-builder.ts`, `src/app/task-service.ts`, `src/app/task-image-service.ts`,
  `src/app/execution-service.ts`

## 2. Domain types

`src/domain/task.ts`:

```ts
export type TaskStatus = "pending" | "in_progress" | "on_hold" | "cancelled" | "done"
export type ResumableTaskStatus = "pending" | "in_progress"
export interface Task {
  id: string
  repository: string
  title: string
  description: string
  harness?: AgentKind
  images?: TaskImage[]
  status: TaskStatus
  resumeStatus?: ResumableTaskStatus
  activeExecutionId?: string
  createdAt: string
  updatedAt: string
  completedAt?: string
}
```

`src/domain/task-image.ts`:

```ts
export type TaskImageSource = "path" | "url" | "clipboard" | "picker"
export interface TaskImage {
  id: string
  fileName: string
  mimeType: string
  sizeBytes: number
  path: string
  source: TaskImageSource
  sourceRef?: string
  addedAt: string
}
export const MAX_TASK_IMAGE_BYTES = 10 * 1024 * 1024
export const MAX_TASK_IMAGES = 5
export function detectImageType(bytes: Uint8Array): DetectedImageType | undefined
```

Images are optional so state written before attachments existed still loads unchanged. The
repository normalizes malformed image entries by dropping them; it never rejects the board for
them.

`repository` is the canonical repository root the task belongs to. Task identifiers are allocated
per repository, so `TASK-001` may exist once per repository. Repository path plus task ID is the
task's unique identity.

`src/domain/project.ts`:

```ts
export interface Project {
  repository: string
  name: string
  baseBranch: string
  createdAt: string
}
```

`src/domain/execution.ts`:

```ts
export type ExecutionStatus =
  | "starting" | "running" | "blocked" | "idle" | "done" | "failed" | "cancelled" | "stopped" | "unknown"
export interface TaskExecution {
  id: string
  repository: string
  taskId: string
  status: ExecutionStatus
  branch: string
  worktreePath: string
  workspaceId: string
  paneId: string
  harnessTabId?: string
  terminalTabId?: string
  terminalPaneId?: string
  workspaceClosed?: boolean
  worktreeRemoved?: boolean
  agent: { kind: AgentKind; name: string }
  createdAt: string
  startedAt?: string
  completedAt?: string
  error?: string
  cleanupError?: string
}
export const ACTIVE_EXECUTION_STATUSES: readonly ExecutionStatus[]
export function isTerminalExecutionStatus(status: ExecutionStatus): boolean
```

`src/domain/diff-stat.ts`:

```ts
export interface DiffStat { files: number; newFiles: number; insertions: number; deletions: number }
export interface BranchDiffStat extends DiffStat { baseBranch: string }
```

`src/domain/agent.ts`:

```ts
export type AgentKind = "opencode" | "claude"
export type AgentStatus = "working" | "blocked" | "idle" | "done" | "unknown"
export interface AgentStartContext { name: string; kind: AgentKind; paneId: string; cwd: string }
export function isAgentStatus(value: string): value is AgentStatus
```

## 3. Infrastructure contract

### 3.1 Git (`src/infrastructure/git/git-client.ts`)

Keep the existing `GitClient` interface and add
`resolveRepositoryRoot(path: string): Promise<string | undefined>` and
`getCurrentBranch(repository: string): Promise<string | undefined>`. Add:

```ts
export class GitCommandError extends Error {
  constructor(message: string, readonly args: string[], readonly stderr: string, readonly exitCode: number)
}
export class BunGitClient implements GitClient {
  constructor(gitBin?: string) // default "git"
}
export interface RemoveWorktreeInput {
  repository: string
  path: string
  executionId: string
  branch: string
  allowDirty: boolean
}
export interface WorktreeIdentity { executionId: string; branch: string }
```

Add `removeWorktree(input: RemoveWorktreeInput): Promise<void>` and
`getDiffStat(worktree: string, baseBranch: string): Promise<DiffStat | undefined>` to `GitClient`.

Behavior:

- All commands run with `Bun.spawn` argv arrays and `stdout: "pipe"`, `stderr: "pipe"`.
  Never shell-interpolate.
- `validateRepository(path)`: run `git -C <path> rev-parse --show-toplevel`. Non-zero exit
  throws `GitCommandError`. This is the only repository validation.
- `resolveRepositoryRoot(path)`: run `git -C <path> rev-parse --show-toplevel`. Return
  `undefined` on non-zero exit or empty output. Otherwise resolve the main repository root via
  `git -C <path> rev-parse --git-common-dir` (resolve a relative result against `<path>`, not the
  toplevel, because Git reports it relative to the working directory); when the common dir basename
  is `.git`, return its parent. Canonicalize the result with `realpathSync` (fall back to the raw
  path on failure) so symlinked launch paths map to one repository identity.
- `branchExists(branch, repository?)`: `git -C <repository ?? cwd> show-ref --verify --quiet refs/heads/<branch>`;
  return `false` on exit 1, `true` on exit 0, throw on other exits.
- `createWorktree({ repository, path, branch, baseBranch })`:
  - Ensure the parent directory of `path` exists (`mkdir -p`) using `node:fs`.
  - Ensure `.herdr/` is present in the repository's `.git/info/exclude` (resolve `--git-dir`,
    expanding an absolute result; append the line only when absent). Worktrees live under
    `<repository>/.herdr/worktrees/`, so this keeps them out of `git status`. The execution suffix
    is included in the worktree name, so retries never reuse a prior execution's worktree.
  - If `branchExists(branch, repository)`, run `git -C <repository> worktree add <path> <branch>`.
  - Otherwise run `git -C <repository> worktree add -b <branch> <path> <baseBranch>`.
   - Non-zero exit throws `GitCommandError` including stderr.
- `isWorktreeRegistered(repository, path, expected?: WorktreeIdentity)`: return `true` only when Git lists the path
  as an existing direct child of `<repository>/.herdr/worktrees/`. When `expected` is supplied,
  require both its branch and execution-ID suffix to match the registered worktree.
- `hasUncommittedChanges(worktree)`: `git -C <worktree> status --porcelain`; return `true`
  when stdout has any non-whitespace line.
- `removeWorktree({ repository, path, executionId, branch, allowDirty })`: resolve both paths through symlinks; require
  `path` to be one direct child of `<repository>/.herdr/worktrees/`; verify it is listed by
  `git worktree list --porcelain` with the recorded branch and execution suffix; refuse dirty
  removal unless `allowDirty` is true; and retain the branch.
- `getDiffStat(worktree, baseBranch)`: return `undefined` when `<worktree>/.git` is absent. Otherwise,
  with `--no-optional-locks` so polling never takes the agent's index lock, resolve
  `git merge-base <baseBranch> HEAD` and sum `git diff --numstat --summary <merge-base>` (committed,
  staged, and unstaged changes; binary files count as files with zero lines; `create mode` summary
  lines count as new files). Add `git ls-files --others --exclude-standard -z` as new files whose
  lines are counted in-process; binary files (NUL in the first 8000 bytes), non-regular files, and
  files over 1 MiB count as files with zero lines. Commits that land on the base branch after the
  merge base are never counted. Non-zero exits throw `GitCommandError`.

### 3.2 Herdr (`src/infrastructure/herdr/herdr-client.ts`)

Extend the existing `HerdrClient` with task-tab and safe cancellation operations. Add:

```ts
export class HerdrCommandError extends Error {
  constructor(message: string, readonly args: string[], readonly stderr: string, readonly exitCode: number)
}
export class BunHerdrClient implements HerdrClient {
  constructor(herdrBin?: string) // default process.env.HERDR_BIN_PATH ?? "herdr"
}
export interface CreateTabInput { workspaceId: string; cwd: string; label: string }
export interface HerdrTab { tabId: string; rootPaneId: string }
export interface HerdrClient {
  createTab(input: CreateTabInput): Promise<HerdrTab>
  renameTab(tabId: string, label: string): Promise<void>
  closeWorkspace(workspaceId: string): Promise<void>
  workspaceExists(workspaceId: string): Promise<boolean>
  interruptAgent(target: string): Promise<void>
  isAgentPresent(target: string): Promise<boolean>
  getAgentStatus(target: string): Promise<AgentStatus>
}
```

Behavior:

- Commands run with `Bun.spawn` argv arrays: `[this.herdrBin, ...args]`, stdout/stderr piped.
- Never assume `herdr` is globally installed; `HERDR_BIN_PATH` is the primary source.
- All commands return a single JSON line. Parse with `JSON.parse(stdout.trim())`.
- Command shapes:
  - `createWorkspace`: `["workspace","create","--cwd",input.cwd,"--label",input.label,"--no-focus"]`.
    Read IDs from `json.result.workspace.workspace_id`, `json.result.tab.tab_id`,
    `json.result.root_pane.pane_id`. Fall back to `json.result.workspace_id` and
    `json.result.root_pane.pane_id` if nested fields are missing.
  - `focusWorkspace`: `["workspace","focus",workspaceId]`.
  - `createTab`: `["tab","create","--workspace",workspaceId,"--cwd",cwd,"--label",label,"--no-focus"]`.
    Read `tab.tab_id` and `root_pane.pane_id` from the result.
  - `renameTab`: `["tab","rename",tabId,label]`.
  - `closeWorkspace`: `["workspace","close",workspaceId]`.
  - `workspaceExists`: `["workspace","list"]`; inspect `result.workspaces[].workspace_id` and
    return whether the stored workspace ID is present. Reject malformed list responses.
  - `startAgent`: `["agent","start",input.name,"--kind",input.kind,"--pane",input.paneId]`.
    This call blocks until Herdr detects the agent as ready (up to 30s). Pass through a
    `--timeout` of `"60000"` to give slow starts headroom.
  - `promptAgent`: `["agent","prompt",name,prompt]` — pass the prompt as ONE argv element.
  - `interruptAgent`: `["agent","send-keys",target,"ctrl+c"]`; targets may be agent names or pane IDs.
  - `isAgentPresent`: `["agent","list"]`; match `result.agents[].name` for a named agent or
    `result.agents[].pane_id` for a pane target.
  - `getAgentStatus(target)`: `["agent","get",target]`. Read
    `json.result.agent.agent_status`, fall back to `json.result.agent_status`. If the agent is
    not found, or the binary is missing, or the response cannot be parsed, return `"unknown"`
    (do not throw). Log nothing here; the caller logs. Reject only when `isAgentStatus` fails
    on a value that was actually present.
- On non-zero exit, throw `HerdrCommandError` with stderr included in both its `stderr` property and
  user-facing message.

### 3.3 Agent adapters (`src/infrastructure/agents/*.ts`)

New file:

```ts
import type { AgentAdapter } from "./agent-adapter.ts"
import type { HerdrClient } from "../herdr/herdr-client.ts"
import type { AgentKind, AgentStartContext } from "../../domain/agent.ts"

export class ClaudeAdapter implements AgentAdapter {
  readonly kind: AgentKind = "claude"
  constructor(private readonly herdr: HerdrClient) {}
  start(context: AgentStartContext): Promise<void>   // delegates to herdr.startAgent({name,kind,paneId})
  prompt(agentName: string, prompt: string): Promise<void> // delegates to herdr.promptAgent
}
```

The Claude adapter is intentionally thin: Herdr owns agent-kind behavior. Keep the existing
OpenCode adapter available for persisted legacy executions, but new task executions use Claude.

### 3.4 Persistence (`src/infrastructure/persistence/json-task-repository.ts`)

`PersistedState` version 2 contains `projects`, `tasks`, and `executions`. `TaskRepository` keys tasks
by `(repository, id)` and execution queries by `(repository, taskId)`:

```ts
listTasksForRepository(repository: string): Task[]
listTasks(): Task[]
getTask(repository: string, id: string): Task | undefined
listProjects(): Project[]
getProject(repository: string): Project | undefined
upsertProject(project: Project): Promise<void>
getActiveExecutionForTask(repository: string, taskId: string): TaskExecution | undefined
getLatestExecutionForTask(repository: string, taskId: string): TaskExecution | undefined
deleteTask(repository: string, id: string): Promise<void>
```

Add:

```ts
export class JsonTaskRepository implements TaskRepository {
  constructor(stateDir: string, legacyStateDir?: string)
  // new file is join(stateDir, "tasks.json"); legacy source is left untouched
}
```

Behavior:

- `load()`: if the file does not exist, initialize `{version: 2, projects: [], tasks: [], executions: []}`
  in memory and do not write yet. If it exists:
  - read, `JSON.parse`; on parse failure or shape mismatch (not object, wrong version, `tasks`
    or `executions`/`projects` not arrays) throw `CorruptStateError(path, cause)`.
  - Validate each task minimally (`id`, `title`, `status` strings) and each execution minimally
    (`id`, `taskId`, `status` strings). Throw `CorruptStateError` on violation. A task missing a
    string `repository` is normalized to `""` (legacy state written before repositories existed).
  - Never silently reset a corrupt board.
- Writes MUST be atomic:
  1. `writeFile(tmpPath, data)` where `tmpPath = file + ".tmp"`.
  2. `openSync(tmpPath, "r+")`, `fsyncSync(fd)`, `closeSync(fd)`.
  3. `renameSync(tmpPath, file)`.
  Then write a directory fsync if convenient (optional).
- `snapshot()` returns a deep copy so callers cannot mutate internal state.
- `upsertTask`/`upsertExecution` replace by key or append, then persist. Tasks key on
  `(repository, id)`; executions key on execution ID and carry their repository.
- `deleteTask(repository, id)` removes the task and persists. Executions are never deleted by the
  MVP.
- `listTasksForRepository(repository)` returns only tasks whose `repository` matches.
- `getActiveExecutionForTask(repository, taskId)`: the most recent execution (by `createdAt`, then array
  order) whose status is in `ACTIVE_EXECUTION_STATUSES`.
- `getLatestExecutionForTask(repository, taskId)`: the most recent execution regardless of status.
- Keep an in-memory array; `load()` must be called once before reads/writes. Reads before
  `load()` return the empty initial state.
- The global store lives at `~/hester-mindr/tasks.json`; mutations use a cross-process lock and
  atomic replacement. First load imports version-1 `$HERDR_PLUGIN_STATE_DIR/tasks.json`, maps old
  statuses, and preserves the old file.

## 4. Application layer

`ProjectService` and `TaskService` operate over the global repository:

```ts
listProjects(): Project[]
getProject(repository: string): Project | undefined
registerProject(repository: string): Promise<Project>

listTasks(): Task[] // all projects
listTasksForProject(repository: string): Task[]
getTask(repository: string, id: string): Task | undefined
getLatestExecution(repository: string, taskId: string): TaskExecution | undefined
getActiveExecution(repository: string, taskId: string): TaskExecution | undefined
allocateTaskId(repository: string): string
createTask(
  repository: string,
  input: { title: string; description: string },
  options?: { id?: string; images?: TaskImage[] },
): Promise<Task>
updateTask(repository: string, id: string, input, images?: TaskImage[]): Promise<Task>
deleteTask(repository: string, id: string): Promise<void>
markDone(repository: string, id: string): Promise<Task>
markOnHold(repository: string, id: string): Promise<Task>
releaseHold(repository: string, id: string): Promise<Task>
```

`resolveSessionRepository(git, cwd, configured)` returns `{ repository, source }`, preferring the
repository detected at `cwd` and falling back to `configured` (`source: "config"`).

`ExecutionService`:

```ts
isStarting(taskId, repository?): boolean
getExecutionForTask(taskId, repository?): TaskExecution | undefined
getActiveExecution(taskId, repository?): TaskExecution | undefined
start(taskId, repository?): Promise<TaskExecution>
retry(taskId, repository?): Promise<TaskExecution>
open(taskId, repository?): Promise<void>
cancel(
  taskId: string,
  repository: string,
  confirmDirtyWorktree: (path: string) => Promise<boolean>,
): Promise<ExecutionCancellationResult>
refresh(taskId, repository?): Promise<TaskExecution | undefined>
refreshAll(): Promise<void>
```

`open` focuses a workspace that still exists. Otherwise, it may recreate tabs only when the
execution's existing worktree is registered and present. It resumes Claude with a continuation
prompt only for an In Progress task. If an On Hold task's agent is confirmed absent, store execution
status `stopped`, clear its active-execution pointer, and leave the task On Hold. A live agent whose
workspace is missing is reported without changing task/execution state rather than duplicated; a
missing worktree is never recreated.

`cancel` requests a Herdr interrupt, confirms the agent is absent before closing its workspace, then
removes the worktree only after ownership and dirty-state checks. It retains the branch and returns
`complete`, `retained`, or `incomplete` cleanup state.

`refreshAll()` maps Herdr status for active executions. It may also reconcile the latest failed
execution with saved workspace and agent metadata when it is not marked closed, no newer execution is
active, and Herdr confirms that the agent is present. In that case, update the execution from Herdr's
current status without resending the task prompt; the harness may have been continued manually.
Otherwise retain the failure. Resolve Herdr targets by saved agent name first, then
recorded pane ID, because an agent may be present without a name. Never reconcile an older failed
execution over a newer run. Cache absent-agent checks for at most 30 seconds; a user retry bypasses
the cache and checks Herdr before creating another execution. If the presence check fails, refuse the
retry rather than risk duplicating a live agent.

When `AgentAdapter.start()` fails, `ExecutionService` checks Herdr before retrying. If an agent is
present and `idle` or `done`, continue with the task prompt once. If it is present in another state,
do not restart or prompt it; preserve the failure for refresh reconciliation. If absent, retry once
after 250 ms. If presence cannot be verified, do not retry. A failed execution retry checks its
previous agent again before creating a new worktree and workspace.

Constructors:

```ts
new ProjectService(repository, git, config, now?)
new TaskService(repository, now?)
new ExecutionService({ repository, git, herdr, agents, config, logger, now?, createExecutionId? })
new DiffStatService({ repository, git, config, logger })
```

`DiffStatService` keeps an in-memory map of `BranchDiffStat` by execution ID for the latest
execution of every task whose worktree was not removed, using the project's `baseBranch` (falling
back to `config.baseBranch`). `refreshAll()` shares one in-flight run between overlapping callers.
A Git failure keeps the last known stat and is logged once per execution as `diff-stat.failed`; a
missing worktree drops the stat. Stats are never persisted.

`TaskImageService`:

```ts
interface TaskImageOperations {
  addFromPath(repository, taskId, input, existingCount?, source?): Promise<TaskImage>
  addFromUrl(repository, taskId, input, existingCount?): Promise<TaskImage>
  addFromClipboard(repository, taskId, existingCount?): Promise<TaskImage>
  pickImageFile(): Promise<string | undefined>
  pruneTaskDir(repository, taskId, keep: readonly TaskImage[]): Promise<void>
  deleteTaskDir(repository, taskId): Promise<void>
}
```

It depends on four ports: `ImageStore`, `ClipboardImageReader`, `ImageFilePicker`, and
`ImageDownloader`. The system adapters are `FileImageStore`, `SystemClipboardImageReader`,
`SystemImageFilePicker`, and `HttpImageDownloader`. The service validates image signatures, the
10 MB per-image budget, and the 5-image task budget. `TaskWorkflowService.create` forwards
`{ id, images }` to `TaskService`; `TaskWorkflowService.delete` removes the task and then its
attachment directory (best effort). The form preallocates the task id so images can be written
before the task exists; cancelling a new task removes that directory, while cancelling an edit
prunes files added during the edit.

`TaskWorkflowService` takes an optional fourth constructor argument, `WorktreeProcessCleanup`
(`stopOrphans(worktreePath): Promise<number[]>`). `cancel` calls it once the execution is
`cancelled` (agent confirmed stopped); `markDone` calls it for the latest execution's worktree. Both
swallow its errors. The board marks tasks Done through `TaskWorkflowService.markDone`.

## 5. UI contract

### 5.1 Wiring (`src/index.ts`)

The entrypoint must:

1. Resolve `configDir = resolveConfigDir()`, `stateDir = resolveStateDir()` (default
   `~/hester-mindr`), and `legacyStateDir = resolveLegacyStateDir()`.
2. `const loadedConfig = loadConfig(configDir)`.
3. Resolve project context from the invoking working directory; when absent, ask the user to select
   or register a project. Keep the configured repository as the standalone fallback:

```ts
const git = new BunGitClient()
const resolution = await resolveSessionRepository(git, process.cwd(), loadedConfig.repository)
const config: AppConfig = { ...loadedConfig, repository: resolution.repository }
```

4. Build adapters and services:

```ts
import { BunGitClient } from "./infrastructure/git/git-client.ts"
import { BunHerdrClient } from "./infrastructure/herdr/herdr-client.ts"
import { ClaudeAdapter } from "./infrastructure/agents/claude-adapter.ts"
import { JsonTaskRepository } from "./infrastructure/persistence/json-task-repository.ts"
import { JsonlLogger } from "./infrastructure/logging/logger.ts"

const repository = new JsonTaskRepository(stateDir, legacyStateDir)
await repository.load()
const herdr = new BunHerdrClient()
const agents = new ClaudeAdapter(herdr)
const logger = new JsonlLogger(join(stateDir, "logs"))
const projectService = new ProjectService(repository, git, config)
const taskService = new TaskService(repository)
const executionService = new ExecutionService({ repository, git, herdr, agents, config, logger })
const taskWorkflowService = new TaskWorkflowService({ taskService, executionService, projectService })
const diffStatService = new DiffStatService({ repository, git, config, logger })
await new HesterMindrApp({ projectService, taskService, taskWorkflowService, executionService, diffStatService, config, logger, configPath, stateDir }).run()
```

5. If `loadConfig` or `repository.load()` throws, render a readable error to the terminal and
   exit non-zero instead of crashing with a stack trace. Do not write errors to stdout while
   the OpenTUI renderer owns the terminal.

### 5.2 `HesterMindrApp` (`src/ui/app.ts`)

```ts
export interface TaskWorkflowService {
  create(
    repository: string,
    input: { title: string; description: string },
    options?: { id?: string; images?: TaskImage[] },
  ): Promise<Task>
  delete(repository: string, taskId: string): Promise<void>
  cancel(repository: string, taskId: string, confirmDirtyWorktree: (path: string) => Promise<boolean>): Promise<TaskCancellationResult>
  markDone(repository: string, taskId: string): Promise<Task>
}

export type CancellationCleanupState = "complete" | "retained" | "incomplete"
export interface TaskCancellationResult {
  task: Task
  cleanupState: CancellationCleanupState
  execution?: TaskExecution
  message?: string
}

export interface ExecutionCancellationResult {
  state: CancellationCleanupState
  execution?: TaskExecution
  message?: string
}

export interface AppServices {
  projectService: ProjectService
  taskService: TaskService
  taskWorkflowService: TaskWorkflowService
  executionService: ExecutionService
  diffStatService: DiffStatService
  config: AppConfig
  logger: Logger
  configPath: string
  stateDir: string
}
export class HesterMindrApp {
  constructor(services: AppServices)
  run(): Promise<void>
}
```

- Creates the `CliRenderer` (`exitOnCtrlC: true`), mounts the `Board`, starts a refresh timer,
  and destroys the renderer on quit.
- Refresh loop: once on mount and every 3000ms call `executionService.refreshAll()` and
  `diffStatService.refreshAll()`, then re-render if anything changed. Wrap refresh in try/catch and log failures; never crash the UI.

### 5.3 Board (`src/ui/board.ts`)

- Renders the header `Hester Mindr`, project groups, task lifecycle status, and a footer.
- Displays agent identity and live execution status separately from task lifecycle.
- Rows are a table with the columns `ID  TASK  STATUS  AGENT  RUN  DIFF`, shown once in a muted
  column header above the scrolling list. Every row in every project shares the same column widths,
  so columns align across projects (no color needed to read status):
  - pending: `○ TASK-004  Add vehicle search filters  Pending`
  - in progress: `● TASK-002  Implement Stripe webhook    In Progress  claude  working`
  - on hold: `Ⅱ TASK-003  Availability                On Hold      claude  blocked`
  - cancelled: `× TASK-005  Remove old endpoint         Cancelled`
  - done: `✓ TASK-001  Add pagination              Done`
- `RUN` uses a blue `#89b4fa` for running, and the existing alert color for blocked and failed
  executions. Glyphs distinguish statuses without relying on color.
- Column widths come from the widest value in each column. The title column is capped at 60 cells
  and shrinks to fit the terminal (`renderer.width` minus board chrome), never below 20 cells; longer
  titles end in `…` and are read in full with `v`. The board re-lays out on terminal resize. `AGENT`,
  `RUN`, and `DIFF` are omitted when no row has a value for them. Rows never wrap.
- Project headers read `shop  ~/projects/shop  3 tasks` (name bold, home-relative path and count
  muted, `[unavailable]` appended when the repository is missing), separated by a blank line.
- Selected row has a `>` cursor and a background highlight spanning the full row, so it is readable
  without color and the status and diff colors stay visible.
- A task whose latest execution has a known diff stat shows it GitHub-style in the `DIFF` column:
  `+6,196 -209 ■■■■■`, with insertions green, deletions red, and five blocks split by
  `floor(share * 5)` per side, the remainder neutral. Counts are right-aligned so the blocks line
  up. The numbers carry the information; color only reinforces it. The details view shows
  `Diff: +1,200 -34 in 5 files (2 new) vs main`.
- Footer shows the available keys for the current selection, e.g.
  `↑↓ Navigate  gg Top  G Bottom  go Project Top  / Search  f Filters  Enter Open  v View  n New Task  a Start  h Hold  c Cancel  d Delete  D Done  r Refresh  ? Help  q Quit`.
  Keys are brighter than their labels. When the terminal is too narrow for one line the footer
  wraps between hints (`src/ui/key-hints.ts`), never splitting a key from its label.
- The header, status line, and footer never shrink; the task list takes the remaining rows and
  scrolls, following the selection so the selected row stays visible. Moving the selection to an
  off-screen row scrolls the list by the minimum needed to reveal it; moving within the visible rows
  does not scroll. A refresh, resize, or status change that rebuilds the rows keeps the selected row
  visible.
- Keyboard (global `renderer.keyInput.on("keypress", ...)`):
  - `up`/`k` previous task, `down`/`j` next task, `gg` first task, `G` last task, `go` first task
    of the project that owns the cursor
  - `/` opens the task search dialog; `return` on a result closes it and moves the board cursor to
    that task without opening it
  - `f` opens the filter modal: a status checklist and a project checklist where a checked row is
    visible. Changes apply immediately, `a` shows everything, `escape`/`q` closes. Filters live in
    `TaskFilter` for the session only and never touch persisted state.
  - `return` open: if the task has an execution, call
    `executionService.open(task.id, task.repository)` to focus or recover its workspace; otherwise
    show task details; `v` always shows task details without focusing a workspace
  - `n` always opens project selection; the dedicated New Task host action uses its invocation
    repository context when available
  - `a` starts/retries Pending tasks or In Progress tasks with no active execution; `h` hold/release,
    `c` cancel through safe cleanup, `d` delete with confirmation, `D` mark done, `r` refresh,
    `?` help overlay, `q`/`escape` quit
- Selection follows the user, not the row: `TaskListView.refresh(availability?, selection?)` keeps
  the selected task by `repository` + id by default, so polling, resizes, and dialogs never move the
  cursor. `selection.task` focuses a task a refresh just added (a task created from the form), and
  `selection.index` keeps the cursor on the same row (marking a task done, whose row re-sorts to the
  end of its group).
- Commands that do not apply to the selected task state must be ignored (e.g. `a` on a running
  task, `e` on a running task).
- Long start transactions must not block the UI: call `start` without awaiting the render, and
  update the board when the promise settles. Surface errors in the status line and details view.

### 5.4 Dialogs

- `src/ui/task-form.ts`: `TaskFormDialog` with a title `InputRenderable`, description
  `TextareaRenderable`, and a `TaskImageField`. `Tab` switches focus, `ctrl+s` saves, `escape`
  cancels. Returns `{title, description, harness, images}` or `undefined` on cancel.
- `src/ui/task-image-field.ts`: the images section. `Enter` attaches a typed path or URL,
  `ctrl+v` attaches a clipboard image (falling back to clipboard text in the input), `ctrl+o` opens
  the system picker, and `ctrl+x` removes the last image. It lists each image with size and source.
- `src/ui/task-details.ts`: `TaskDetailsDialog` shows title, description, images, repository,
  status, execution id, branch, worktree path, workspace id, agent name/status, and any
  `execution.error`. `c` copies all details; `t`, `d`, `p`, `r`, `i`, `b`, `w`, and `s` copy title,
  description, prompt, repository, image paths, branch, worktree, and workspace respectively when
  available. `escape` closes.
- `src/ui/confirmation-dialog.ts`: `ConfirmationDialog` with a yes/no prompt. `y`/`return`
  confirm, `n`/`escape` cancel. Used for cancellation cleanup and dirty-worktree deletion; deleting
  a dirty worktree requires explicit confirmation.
- `src/ui/task-search.ts`: `TaskSearchDialog` with an opaque background, a focused query
  `InputRenderable`, a result list, and a match counter. `filterCandidates(query, candidates)` is a
  pure, case- and accent-insensitive fuzzy match over id, title, project name, and repository: every
  space-separated term must match, results show the most recently updated task first with match
  score as the tie-breaker, and an empty query lists the most recently updated tasks first. `↑`/`↓`
  move, `return` resolves the highlighted `{repository, id}`, `escape` resolves `undefined`.
- `src/ui/task-list.ts`: `TaskListView` responsible for turning tasks + executions into
  display rows and tracking the selected index (`move`, `selectIndex`, and the `RefreshSelection`
  passed to `refresh`). Keep rendering logic here so `Board` stays small.

### 5.5 OpenTUI API notes (v0.4.x, `@opentui/core`)

Core only; do not use React/Solid bindings.

```ts
import {
  BoxRenderable, TextRenderable, InputRenderable, TextareaRenderable,
  createCliRenderer, InputRenderableEvents, TextAttributes, RGBA,
  type KeyEvent, type CliRenderer,
} from "@opentui/core"

const renderer = await createCliRenderer({ exitOnCtrlC: true })
const box = new BoxRenderable(renderer, { id, width, height, flexDirection, padding, gap,
  border: true, borderStyle: "rounded", title, backgroundColor, alignItems, justifyContent })
const text = new TextRenderable(renderer, { id, content, fg, attributes })
box.add(text)
renderer.root.add(box)
text.content = "updated"           // property setter triggers re-render
renderer.keyInput.on("keypress", (key: KeyEvent) => { key.name /* "up","return","escape","a"... */
  // key.stopPropagation(); key.preventDefault();
})
renderer.root.remove(child)        // detach
child.visible = false              // hide without detaching
renderer.destroy()                 // required on every shutdown path
```

- `InputRenderable` events: `input.on(InputRenderableEvents.ENTER, (value) => ...)`,
  `.value` get/set, `.focus()`.
- `TextareaRenderable`: `.plainText` getter, `.initialValue`, `.focus()`,
  `.keyBindings: [{ name: "return", ctrl: true, action: "submit" }]`, `.onSubmit`.
- Global `keyInput` listeners run before the focused renderable. Use
  `key.stopPropagation()` so dialog keys do not leak into inputs.
- Layout: `renderer.root` fills the terminal; use `flexGrow: 1`, `flexDirection`, `gap`,
  `padding`, `alignItems`, `justifyContent`. `position: "absolute"` plus
  `left/right/top/bottom` centers overlays.
- No automatic Tab traversal: call `.focus()` explicitly.

## 6. Tests contract

Write fakes implementing the port interfaces (no real Git, Herdr, Claude Code, or OpenTUI):

```ts
class InMemoryTaskRepository implements TaskRepository
class FakeGitClient implements GitClient
class FakeHerdrClient implements HerdrClient
class FakeAgentAdapter implements AgentAdapter
```

Required coverage:

- task-image-service: path copies, URL downloads, clipboard reads, signature detection, byte and
  count limits, relative path resolution, prune/delete housekeeping, and the no-image clipboard
  error. System source tests cover command selection, picker fallback/cancel, and missing commands.
- prompt-builder: prompt includes id/title/description, attached image paths, and working rules; `slugify` handles
  unicode, punctuation, length, and empty input; branch is `agent/<id>-<slug>`; agent names match
  `/^[a-z][a-z0-9_-]{0,31}$/`; worktree paths are sanitized and live under
  `<repository>/.herdr/worktrees/`.
- repository-resolver: detected root wins; fall back to configured on `undefined`, thrown error, or
  blank detection.
- git-client: `resolveRepositoryRoot` returns the canonical root from the repo dir, from a nested
  subdirectory, and from inside a linked worktree; returns `undefined` outside a repository.
- herdr-client: agent presence matches a saved name or pane ID, `getAgentStatus` accepts either
  target form, and non-zero command errors include Herdr stderr in their message.
- task-service: create allocates `TASK-001`, `TASK-002` scoped per repository (two repositories can
  both allocate `TASK-001`); empty title rejected; edit persists;
  delete unused task works; delete while an execution is active is rejected; delete after
  executions finish keeps them and the deleted id is never reallocated; mark done sets
  `completedAt`.
- execution-service:
  - start happy path: worktree created, workspace created, agent started, prompt sent, execution
    persisted `running`, task `in_progress` with `activeExecutionId`.
  - duplicate start for an active task is rejected.
  - workspace creation failure: execution persisted `failed` with `error`, task `pending`, and
    the earlier worktree metadata preserved (no silent cleanup).
  - refresh reconciles a latest failed execution when Herdr confirms its agent is still present,
    rechecks absence after the cooldown, and does not reconcile an older failure over a newer active
    execution.
  - retry checks for an agent in the failed execution's workspace before creating a new execution;
    it refuses to duplicate a live or unverifiable agent.
  - Herdr presence/status lookup falls back to the execution pane ID when its agent name is absent.
  - an agent start failure preserves Herdr stderr and remains failed when no agent exists; if a later
    manual start is detected, refresh reconciles it and a retry does not launch a duplicate.
  - agent start retries once only when Herdr confirms no agent was launched, and adopts a present
    ready agent without launching it again.
  - prompt failure after a successful agent start preserves the live agent and workspace metadata.
  - `mapAgentStatus` and `taskStatusFromExecution` mappings.
  - `refresh` maps Herdr `working`/`blocked`/`done` to execution status without overwriting task
    lifecycle; On Hold remains On Hold.
  - `open` focuses an existing workspace; if closed, recreates tabs only from a registered,
    present worktree; resumes only In Progress tasks; records an absent On Hold agent as Stopped
    without changing task status; throws when the worktree is missing.
- persistence: `JsonTaskRepository` round-trips projects/tasks/executions; corrupt JSON throws
  `CorruptStateError`; concurrent writers preserve updates; writes are atomic (no `.tmp` left
  behind); legacy migration maps statuses and preserves its source.
