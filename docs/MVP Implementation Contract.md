# MVP Implementation Contract

This document freezes the interfaces that parallel implementation work must not change.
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
| Infrastructure | `src/infrastructure/git/git-client.ts`, `src/infrastructure/herdr/herdr-client.ts`, `src/infrastructure/agents/opencode-adapter.ts`, `src/infrastructure/persistence/json-task-repository.ts` |
| UI             | `src/ui/*.ts`, `src/index.ts` |
| Tests          | `tests/*.ts` |

Already written and frozen (do not edit):

- `src/domain/task.ts`, `src/domain/execution.ts`, `src/domain/agent.ts`
- `src/infrastructure/agents/agent-adapter.ts`
- `src/infrastructure/logging/logger.ts`
- `src/config/config.ts`
- `src/app/prompt-builder.ts`, `src/app/task-service.ts`, `src/app/execution-service.ts`

## 2. Frozen domain types

`src/domain/task.ts`:

```ts
export type TaskStatus = "todo" | "running" | "blocked" | "done" | "failed"
export interface Task {
  id: string
  title: string
  description: string
  status: TaskStatus
  activeExecutionId?: string
  createdAt: string
  updatedAt: string
  completedAt?: string
}
```

`src/domain/execution.ts`:

```ts
export type ExecutionStatus =
  | "starting" | "running" | "blocked" | "idle" | "done" | "failed" | "unknown"
export interface TaskExecution {
  id: string
  taskId: string
  status: ExecutionStatus
  branch: string
  worktreePath: string
  workspaceId: string
  paneId: string
  agent: { kind: AgentKind; name: string }
  createdAt: string
  startedAt?: string
  completedAt?: string
  error?: string
}
export const ACTIVE_EXECUTION_STATUSES: readonly ExecutionStatus[]
export function isTerminalExecutionStatus(status: ExecutionStatus): boolean
```

`src/domain/agent.ts`:

```ts
export type AgentKind = "opencode"
export type AgentStatus = "working" | "blocked" | "idle" | "done" | "unknown"
export interface AgentStartContext { name: string; kind: AgentKind; paneId: string; cwd: string }
export function isAgentStatus(value: string): value is AgentStatus
```

## 3. Infrastructure contract

### 3.1 Git (`src/infrastructure/git/git-client.ts`)

Keep the existing `GitClient` interface exactly. Add:

```ts
export class GitCommandError extends Error {
  constructor(message: string, readonly args: string[], readonly stderr: string, readonly exitCode: number)
}
export class BunGitClient implements GitClient {
  constructor(gitBin?: string) // default "git"
}
```

Behavior:

- All commands run with `Bun.spawn` argv arrays and `stdout: "pipe"`, `stderr: "pipe"`.
  Never shell-interpolate.
- `validateRepository(path)`: run `git -C <path> rev-parse --show-toplevel`. Non-zero exit
  throws `GitCommandError`. This is the only repository validation.
- `branchExists(branch, repository?)`: `git -C <repository ?? cwd> show-ref --verify --quiet refs/heads/<branch>`;
  return `false` on exit 1, `true` on exit 0, throw on other exits.
- `createWorktree({ repository, path, branch, baseBranch })`:
  - Ensure the parent directory of `path` exists (`mkdir -p`) using `node:fs`.
  - If `branchExists(branch, repository)`, run `git -C <repository> worktree add <path> <branch>`.
  - Otherwise run `git -C <repository> worktree add -b <branch> <path> <baseBranch>`.
  - Non-zero exit throws `GitCommandError` including stderr.
- `hasUncommittedChanges(worktree)`: `git -C <worktree> status --porcelain`; return `true`
  when stdout has any non-whitespace line.

### 3.2 Herdr (`src/infrastructure/herdr/herdr-client.ts`)

Keep the existing `HerdrClient`, `HerdrWorkspace`, `CreateWorkspaceInput`, `StartAgentInput`
types exactly. Add:

```ts
export class HerdrCommandError extends Error {
  constructor(message: string, readonly args: string[], readonly stderr: string, readonly exitCode: number)
}
export class BunHerdrClient implements HerdrClient {
  constructor(herdrBin?: string) // default process.env.HERDR_BIN_PATH ?? "herdr"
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
  - `startAgent`: `["agent","start",input.name,"--kind",input.kind,"--pane",input.paneId]`.
    This call blocks until Herdr detects the agent as ready (up to 30s). Pass through a
    `--timeout` of `"60000"` to give slow starts headroom.
  - `promptAgent`: `["agent","prompt",name,prompt]` — pass the prompt as ONE argv element.
  - `getAgentStatus(name)`: `["agent","get",name]`. Read
    `json.result.agent.agent_status`, fall back to `json.result.agent_status`. If the agent is
    not found, or the binary is missing, or the response cannot be parsed, return `"unknown"`
    (do not throw). Log nothing here; the caller logs. Reject only when `isAgentStatus` fails
    on a value that was actually present.
- On non-zero exit, throw `HerdrCommandError` with stderr included.

### 3.3 Agent adapter (`src/infrastructure/agents/opencode-adapter.ts`)

New file:

```ts
import type { AgentAdapter } from "./agent-adapter.ts"
import type { HerdrClient } from "../herdr/herdr-client.ts"
import type { AgentKind, AgentStartContext } from "../../domain/agent.ts"

export class OpenCodeAdapter implements AgentAdapter {
  readonly kind: AgentKind = "opencode"
  constructor(private readonly herdr: HerdrClient) {}
  start(context: AgentStartContext): Promise<void>   // delegates to herdr.startAgent({name,kind,paneId})
  prompt(agentName: string, prompt: string): Promise<void> // delegates to herdr.promptAgent
}
```

The adapter is intentionally thin: Herdr owns agent-kind behavior.

### 3.4 Persistence (`src/infrastructure/persistence/json-task-repository.ts`)

Keep `PersistedState`, `CorruptStateError`, `PERSISTENCE_VERSION`, and the `TaskRepository`
interface exactly. Add:

```ts
export class JsonTaskRepository implements TaskRepository {
  constructor(stateDir: string) // file is join(stateDir, "tasks.json")
}
```

Behavior:

- `load()`: if the file does not exist, initialize `{version: 1, tasks: [], executions: []}`
  in memory and do not write yet. If it exists:
  - read, `JSON.parse`; on parse failure or shape mismatch (not object, wrong version, `tasks`
    or `executions` not arrays) throw `CorruptStateError(path, cause)`.
  - Validate each task minimally (`id`, `title`, `status` strings) and each execution minimally
    (`id`, `taskId`, `status` strings). Throw `CorruptStateError` on violation.
  - Never silently reset a corrupt board.
- Writes MUST be atomic:
  1. `writeFile(tmpPath, data)` where `tmpPath = file + ".tmp"`.
  2. `openSync(tmpPath, "r+")`, `fsyncSync(fd)`, `closeSync(fd)`.
  3. `renameSync(tmpPath, file)`.
  Then write a directory fsync if convenient (optional).
- `snapshot()` returns a deep copy so callers cannot mutate internal state.
- `upsertTask`/`upsertExecution` replace by `id` or append, then persist.
- `deleteTask(id)` removes the task and persists. Executions are never deleted by the MVP.
- `getActiveExecutionForTask(taskId)`: the most recent execution (by `createdAt`, then array
  order) whose status is in `ACTIVE_EXECUTION_STATUSES`.
- `getLatestExecutionForTask(taskId)`: the most recent execution regardless of status.
- Keep an in-memory array; `load()` must be called once before reads/writes. Reads before
  `load()` return the empty initial state.

## 4. Application layer (already written, do not edit)

`TaskService`:

```ts
listTasks(): Task[]
getTask(id): Task | undefined
getLatestExecution(taskId): TaskExecution | undefined
getActiveExecution(taskId): TaskExecution | undefined
hasExecutions(taskId): boolean
createTask(input: { title: string; description: string }): Promise<Task>
updateTask(id, input): Promise<Task>
deleteTask(id): Promise<void>
markDone(id): Promise<Task>
```

`ExecutionService`:

```ts
isStarting(taskId): boolean
getExecutionForTask(taskId): TaskExecution | undefined
getActiveExecution(taskId): TaskExecution | undefined
start(taskId): Promise<TaskExecution>
retry(taskId): Promise<TaskExecution>
open(taskId): Promise<void>
refresh(taskId): Promise<TaskExecution | undefined>
refreshAll(): Promise<void>
```

Constructors:

```ts
new TaskService(repository, now?)
new ExecutionService({ repository, git, herdr, agents, config, logger, now?, createExecutionId? })
```

## 5. UI contract

### 5.1 Wiring (`src/index.ts`)

The entrypoint must:

1. Resolve `configDir = resolveConfigDir()`, `stateDir = resolveStateDir()`.
2. `const config = loadConfig(configDir)`.
3. Build adapters and services:

```ts
import { BunGitClient } from "./infrastructure/git/git-client.ts"
import { BunHerdrClient } from "./infrastructure/herdr/herdr-client.ts"
import { OpenCodeAdapter } from "./infrastructure/agents/opencode-adapter.ts"
import { JsonTaskRepository } from "./infrastructure/persistence/json-task-repository.ts"
import { JsonlLogger } from "./infrastructure/logging/logger.ts"

const repository = new JsonTaskRepository(stateDir)
await repository.load()
const git = new BunGitClient()
const herdr = new BunHerdrClient()
const agents = new OpenCodeAdapter(herdr)
const logger = new JsonlLogger(join(stateDir, "logs"))
const taskService = new TaskService(repository)
const executionService = new ExecutionService({ repository, git, herdr, agents, config, logger })
await new HesterMindrApp({ taskService, executionService, config, logger, configPath, stateDir }).run()
```

4. If `loadConfig` or `repository.load()` throws, render a readable error to the terminal and
   exit non-zero instead of crashing with a stack trace. Do not write errors to stdout while
   the OpenTUI renderer owns the terminal.

### 5.2 `HesterMindrApp` (`src/ui/app.ts`)

```ts
export interface AppServices {
  taskService: TaskService
  executionService: ExecutionService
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
- Refresh loop: every 3000ms call `executionService.refreshAll()`, then re-render if anything
  changed. Wrap refresh in try/catch and log failures; never crash the UI.

### 5.3 Board (`src/ui/board.ts`)

- Renders the header `Hester Mindr`, three sections (`TODO`, `RUNNING`, `DONE`), and a footer.
- Grouping: `todo` -> TODO; `running`, `blocked`, `failed` -> RUNNING; `done` -> DONE.
- Row shape (no color needed to read status):
  - todo: `○ TASK-004  Add vehicle search filters`
  - running/blocked/failed: `● TASK-002  Implement Stripe webhook    opencode  working`
    (use `●` for running, `▲` for blocked, `!` for failed, and print the execution status word)
  - done: `✓ TASK-001  Add pagination`
- Selected row is visibly highlighted (inverse or `>` prefix) and readable without color.
- Footer shows the available keys for the current selection, e.g.
  `↑↓ Navigate  Enter Open  a Start  n New  e Edit  d Done  x Delete  r Refresh  ? Help  q Quit`.
- Keyboard (global `renderer.keyInput.on("keypress", ...)`):
  - `up`/`k` previous task, `down`/`j` next task
  - `return` open: if the task has an execution with a workspace, `executionService.open(task.id)`;
    otherwise show task details
  - `n` new task form, `e` edit form, `a` start (launch `executionService.start` in the
    background; show a transient status line; refresh on completion), `d` mark done,
    `x` delete with confirmation, `r` refresh, `?` help overlay, `q`/`escape` quit
- Commands that do not apply to the selected task state must be ignored (e.g. `a` on a running
  task, `e` on a running task).
- Long start transactions must not block the UI: call `start` without awaiting the render, and
  update the board when the promise settles. Surface errors in the status line and details view.

### 5.4 Dialogs

- `src/ui/task-form.ts`: `TaskFormDialog` with a title `InputRenderable` and description
  `TextareaRenderable`. `Tab` switches focus, `ctrl+s` saves, `escape` cancels. Returns a
  `{title, description}` result or `undefined` on cancel.
- `src/ui/task-details.ts`: `TaskDetailsDialog` shows title, description, status, execution id,
  branch, worktree path, workspace id, agent name/status, and any `execution.error`. `escape`
  closes.
- `src/ui/confirmation-dialog.ts`: `ConfirmationDialog` with a yes/no prompt. `y`/`return`
  confirm, `n`/`escape` cancel. Used for delete (destructive actions require confirmation).
- `src/ui/task-list.ts`: `TaskListView` responsible for turning tasks + executions into
  display rows and tracking the selected index. Keep rendering logic here so `Board` stays small.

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

Write fakes implementing the port interfaces (no real Git, Herdr, OpenCode, or OpenTUI):

```ts
class InMemoryTaskRepository implements TaskRepository
class FakeGitClient implements GitClient
class FakeHerdrClient implements HerdrClient
class FakeAgentAdapter implements AgentAdapter
```

Required coverage:

- prompt-builder: prompt includes id/title/description and working rules; `slugify` handles
  unicode, punctuation, length, and empty input; branch is `agent/<id>-<slug>`; agent names match
  `/^[a-z][a-z0-9_-]{0,31}$/`; worktree paths are sanitized.
- task-service: create allocates `TASK-001`, `TASK-002`; empty title rejected; edit persists;
  delete unused task works; delete after an execution exists is rejected; mark done sets
  `completedAt`.
- execution-service:
  - start happy path: worktree created, workspace created, agent started, prompt sent, execution
    persisted `running`, task `running` with `activeExecutionId`.
  - duplicate start for an active task is rejected.
  - workspace creation failure: execution persisted `failed` with `error`, task `failed`, and
    the earlier worktree metadata preserved (no silent cleanup).
  - agent start failure and prompt failure behave the same way.
  - `mapAgentStatus` and `taskStatusFromExecution` mappings.
  - `refresh` maps Herdr `working`/`blocked`/`done` to execution status and updates the task.
  - `open` focuses the latest workspace; throws when there is no workspace.
- persistence: `JsonTaskRepository` round-trips tasks/executions; corrupt JSON throws
  `CorruptStateError`; writes are atomic (no `.tmp` left behind).
