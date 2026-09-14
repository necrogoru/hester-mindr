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
- OpenCode through Herdr agent automation

Persistence:

- JSON for MVP

Testing:

- Bun test

No frontend framework, server, database, or web application is required.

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
│ TaskService                 │
│ ExecutionService            │
│ WorkspaceService            │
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
│   │   ├── task-service.ts
│   │   ├── execution-service.ts
│   │   └── prompt-builder.ts
│   │
│   ├── domain/
│   │   ├── task.ts
│   │   ├── execution.ts
│   │   └── agent.ts
│   │
│   ├── infrastructure/
│   │   ├── git/
│   │   │   └── git-client.ts
│   │   ├── herdr/
│   │   │   └── herdr-client.ts
│   │   ├── agents/
│   │   │   ├── agent-adapter.ts
│   │   │   └── opencode-adapter.ts
│   │   └── persistence/
│   │       └── json-task-repository.ts
│   │
│   ├── ui/
│   │   ├── app.ts
│   │   ├── board.ts
│   │   ├── task-list.ts
│   │   ├── task-form.ts
│   │   ├── task-details.ts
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
  | "todo"
  | "running"
  | "blocked"
  | "done"
  | "failed"

interface Task {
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

### Execution

```ts
type ExecutionStatus =
  | "starting"
  | "running"
  | "blocked"
  | "idle"
  | "done"
  | "failed"
  | "unknown"

interface TaskExecution {
  id: string
  taskId: string

  status: ExecutionStatus

  branch: string
  worktreePath: string

  workspaceId: string
  paneId: string

  agent: {
    kind: "opencode"
    name: string
  }

  createdAt: string
  startedAt?: string
  completedAt?: string
}
```

Tasks and executions should be separate entities even though the MVP permits only one active execution per task.

## 5. Persistence

Use:

```text
$HERDR_PLUGIN_STATE_DIR/tasks.json
```

The persisted document should be versioned:

```json
{
  "version": 1,
  "tasks": [],
  "executions": []
}
```

Writes MUST be atomic.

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

Corrupt persistence must produce a visible error rather than silently resetting the board.

## 6. Configuration

Use:

```text
$HERDR_PLUGIN_CONFIG_DIR/config.json
```

Example:

```json
{
  "repository": "/path/to/project",
  "baseBranch": "main",
  "worktreeDirectory": "~/.local/share/herdr-hester-mindr/worktrees"
}
```

Repository validation must occur before execution creation.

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

  getAgentStatus(
    name: string
  ): Promise<AgentStatus>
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

  branchExists(branch: string): Promise<boolean>

  createWorktree(input: {
    repository: string
    path: string
    branch: string
    baseBranch: string
  }): Promise<void>

  hasUncommittedChanges(
    worktree: string
  ): Promise<boolean>
}
```

Branch naming:

```text
agent/<task-id>-<slug>
```

Example:

```text
agent/task-004-fix-vehicle-timezone
```

The task title MUST be sanitized before becoming part of a branch or filesystem path.

## 9. Agent Abstraction

Do not couple `ExecutionService` directly to OpenCode.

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
     └── OpenCodeAdapter
```

Future:

```text
AgentAdapter
     ├── OpenCodeAdapter
     ├── CodexAdapter
     └── ClaudeAdapter
```

However, because Herdr already abstracts agent kinds, these adapters should remain thin.

## 10. Start Execution Transaction

Starting a task is the most critical application workflow.

```text
startTask(taskId)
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
create Herdr workspace
        │
        ▼
persist execution
        │
        ▼
start OpenCode
        │
        ▼
build task prompt
        │
        ▼
send prompt
        │
        ▼
execution = running
```

Pseudo-interface:

```ts
ExecutionService.start(taskId)
```

The operation must prevent two concurrent starts for the same task.

Implementation note: the order above is the logical sequence, not the exact persistence timing.
The execution is persisted with `status = "starting"` before any external side effect begins, so a
failure at any later step (worktree, workspace, agent, prompt) can be recorded and recovered rather
than leaving an untracked branch, worktree, or workspace behind.

## 11. Failure Handling

Partial execution creation is expected and must be handled explicitly.

Example:

```text
worktree ✓
workspace ✓
agent start ✗
```

Do NOT silently delete everything.

Persist:

```text
execution.status = "failed"
```

and preserve enough metadata to diagnose or recover the execution.

The UI should display:

```text
! TASK-004  Fix timezone     failed
```

and expose the error details.

The MVP may provide retry, but automatic retry is not required.

## 12. Status Synchronization

Task execution status should derive from Herdr agent status whenever an active agent exists.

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

Do not persist status on every refresh unless the domain state meaningfully changes.

## 13. TUI Design

Main board:

```text
┌─────────────────────────────────────────────────────────────┐
│ Hester Mindr                                               │
├─────────────────────────────────────────────────────────────┤
│ TODO                                                       │
│ ○ TASK-004  Add vehicle search filters                     │
│ ○ TASK-005  Improve validation                             │
│                                                             │
│ RUNNING                                                    │
│ ● TASK-002  Stripe webhook        opencode     working      │
│ ● TASK-003  Availability          opencode     blocked      │
│                                                             │
│ DONE                                                       │
│ ✓ TASK-001  Pagination            opencode     done         │
├─────────────────────────────────────────────────────────────┤
│ ↑↓ Navigate   Enter Open   a Start   n New   e Edit   q Quit│
└─────────────────────────────────────────────────────────────┘
```

Principles:

- keyboard first
- minimal visual noise
- status understandable without color
- color may reinforce status but MUST NOT be the only indicator
- no unnecessary animations
- important actions discoverable from the footer
- destructive actions require confirmation

## 14. Keyboard Commands

Initial bindings:

```text
↑ / k        previous task
↓ / j        next task

Enter        open task/workspace

n            new task
e            edit task
a            start task

d            mark done
x            delete task

r            refresh

?            help
q / Esc      close
```

Commands unavailable for the current task state should not execute.

## 15. Herdr Plugin Manifest

The plugin should expose the board as a pane.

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
- OpenCode
- real Git repositories
- OpenTUI

Use adapter fakes.

Critical tests:

```text
create task
edit task
delete unused task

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
$HERDR_PLUGIN_STATE_DIR/logs/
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
10. Keep OpenCode-specific behavior replaceable.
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
OpenCode launched
  ↓
Task prompt delivered
  ↓
Board displays live agent state
  ↓
Enter focuses agent workspace
```

This workflow must work reliably from beginning to end without manual Git, Herdr workspace, or OpenCode setup.