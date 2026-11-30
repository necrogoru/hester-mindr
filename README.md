<img width="80" height="80" alt="image_22d8117da001E41pXkf4vnKHyu" src="https://github.com/user-attachments/assets/7d9bbada-5ca2-44fb-ad0f-029231521e97" />

# Hester Mindr

A Herdr plugin: a global, keyboard-first terminal dashboard for tasks across local Git projects.

https://github.com/user-attachments/assets/7021347f-8bee-428e-8d23-ad9563d6938d

Every task execution runs in its own Git worktree and Herdr workspace, with the chosen harness in a
`harness` tab and a plain terminal in a `term` tab. New Task only saves the task as Pending; press
`s` to create its worktree and start the harness. The dashboard groups tasks by repository and shows
task lifecycle separately from the agent's live state.

See `docs/Hester Mindr — MVP PRD.md` for the product requirements and
`docs/Hester Mindr — MVP Software Design Document.md` for the architecture.

## Requirements

- [Bun](https://bun.sh) 1.3+
- [Herdr](https://herdr.dev) 0.8.0+
- Git
- Claude Code (the default), Codex, Kimi Code, or OpenCode, through Herdr's agent kinds
- A [Nerd Font](https://www.nerdfonts.com/) in the terminal, for the agent status glyphs

## Install as a Herdr plugin

From a local checkout:

```sh
herdr plugin link /path/to/hester-mindr
```

From GitHub (once published):

```sh
herdr plugin install owner/repo
```

Bind the dashboard and New Task actions in `~/.config/herdr/config.toml`:

```toml
[[keys.command]]
key = "prefix+h"
type = "plugin_action"
command = "hester-mindr.dashboard"
description = "Open Hester Mindr"

[[keys.command]]
key = "prefix+n"
type = "plugin_action"
command = "hester-mindr.new-task"
description = "Create a task for the current project"
```

The actions are globally available. The dedicated New Task action uses the repository containing its
invoking pane when Herdr supplies one; otherwise it asks you to choose a registered project or enter
a repository path. In the dashboard, `n` creates a task in the selected project and `N` registers
another Git repository. Empty project rows can be selected with the navigation keys. You can also
open the dashboard pane directly:

```sh
herdr plugin pane open --plugin hester-mindr --entrypoint board --cwd /path/to/hester-mindr
```

The `--cwd` value must point to the linked plugin checkout so the pane can resolve its entrypoint.
Use the dashboard action above to open it from any repository.

## Run standalone

```sh
bun install
bun run src/index.ts
```

## MCP for coding agents

The local MCP server exposes `list_tasks`, `get_task`, `create_task`, `update_task`,
`delete_task`, and `mark_task_done` over stdio. Install this checkout's dependencies with
`bun install`, then register the target project in Hester Mindr before connecting. The server uses
the Git project containing its working directory, including linked worktrees; it refuses to start
outside a registered project. No tool accepts a project override.

Replace `/absolute/path/to/hester-mindr` below with the installed checkout. The server process must
start in the project being managed, not in the Hester Mindr checkout. Do not pool one connection
across projects. Task deletion requires no active execution and cleans up attachments on a
best-effort basis. Marking done succeeds even while a harness is active, reports that the harness
should be ended, and does not stop it; the dashboard's `D` key still blocks active executions.

For OpenCode V2, add this to the project's `opencode.json`:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": { "servers": { "hester-mindr": {
    "type": "local", "command": ["bun", "run", "/absolute/path/to/hester-mindr/src/mcp/index.ts"]
  } } }
}
```

For Claude Code, from the project directory:

```sh
claude mcp add --transport stdio hester-mindr -- bun run /absolute/path/to/hester-mindr/src/mcp/index.ts
```

For Codex, add this to the trusted project's `.codex/config.toml`:

```toml
[mcp_servers.hester-mindr]
command = "bun"
args = ["run", "/absolute/path/to/hester-mindr/src/mcp/index.ts"]
```

Claude Code and Codex must start the server with the current project as its working directory.
Configure their server working directory explicitly if your host does not inherit it. Treat MCP
write tools as access to your local task data and review the harness's tool-approval settings.

## Configuration

Configuration lives at `$HERDR_PLUGIN_CONFIG_DIR/config.json`, or
`~/.config/herdr/plugins/config/hester-mindr/config.json` in a normal Herdr install. A default file
is written on first run if none exists.

```json
{
  "repository": "/Users/you/projects/my-project",
  "baseBranch": "main"
}
```

- `repository` — standalone fallback repository. In Herdr, task creation uses an explicit project
  context or the project picker.
- `baseBranch` — fallback base branch; each registered project stores its own base branch, initially
  taken from its checked-out branch when available.

Each project is identified by its canonical repository path. Projects and tasks are stored globally;
actual Git checkouts remain in their existing locations.

Per-execution Git worktrees are created inside the repository at
`<repository>/.herdr/worktrees/<task-id>-<slug>-<attempt>`. Branches use the matching
`agent/<task-id>-<slug>-<attempt>` name. Hester Mindr adds `.herdr/` to the repository's
`.git/info/exclude` so worktrees never show up as untracked files. A retry always gets a new
worktree and branch; earlier failed attempts remain available for inspection.

Project, task, and execution state lives at `~/hester-mindr/tasks.json`. Writes are atomic and
serialized across app instances. On first use, legacy data at `$HERDR_PLUGIN_STATE_DIR/tasks.json`
is imported without deleting the source; ambiguous legacy executions are retained and reported. A
corrupt state file produces a visible error instead of silently resetting the board. Operational
logs are written to `~/hester-mindr/logs/hester-mindr.log`.

## Keyboard

```text
↑ / k    previous task
↓ / j    next task
gg       first task
G        last task
go       first task of the project under the cursor
/        search tasks (fuzzy, most recently updated first) and jump to one
f        filters: statuses and projects (checked means visible)
Enter    open task/workspace, recreating a closed workspace when its worktree remains available
v        view full task content
n        new task in the selected project
N        register a project
e        edit task
s        start/retry a pending task or In Progress task with no active execution
h        place on hold / release hold (does not stop the agent)
c        cancel (stops agent and safely removes task worktree)
d        delete task (not while active, with confirmation; any worktree and branch are kept)
D        mark done (hidden by default; enable Done in filters to show it)
r        refresh
?        help
q / Esc  quit
```

Mouse-selected text is copied to the clipboard when selection ends.

The `/` search is a case- and accent-insensitive fuzzy match over task id, title, and project
name. Every space-separated term must match, and results show the most recently updated tasks
first (match quality breaks ties). `↑↓` moves through the results, `Enter` closes the search and
leaves the cursor on the chosen task, and `Esc` cancels without moving.

The `f` dialog filters the board with two checklists in one modal: task status and project.
A checked row is visible, so unchecking a status or a project hides it immediately. `↑↓` moves,
`Space`/`Enter` toggles, `a` shows everything again, and `Esc`/`q` closes. The header shows
`[filtered: N of M tasks]` while a filter is active, the status line reports each change, and
filters live only for the current session.

Write Markdown in the Description field when creating or editing a task. Press `v` on the board
to see the formatted description, or press `d` inside View to copy its Markdown source.

Inside the task details view:

```text
c        copy all details
t        copy title
d        copy description
p        copy agent prompt
r        copy repository
i        copy image paths (when the task has images)
b        copy branch
w        copy worktree path
s        copy workspace id (when available)
```

Copy uses the native clipboard command when available and falls back to the terminal's OSC52
clipboard protocol.

The new-task and edit-task forms have an Images section (reach it with `Tab`). Type a local path or
an http(s) URL and press `Enter`, press `ctrl+o` to choose a file with the system picker, or press
`ctrl+v` to attach an image from the clipboard. `ctrl+x` removes the last attached image. Images
are copied under `~/hester-mindr/attachments/`, outside the repository, and are included as
absolute paths in the prompt the agent receives when the task starts.

Task status is readable without color: `○` Pending, `●` In Progress, `Ⅱ` On Hold, `×` Cancelled,
`✓` Done. Agent state is displayed separately in the `RUN` column with the same Nerd Font glyphs
as Herdr: `` blocked, an animated `󰪞…󰪥` spinner in workspace blue while working, `󰗠` done,
`󰏥` idle, and `󰋗` unknown; failed, cancelled, and stopped executions use `󰅙`, `󰜺`, and `󰙦`.
The full word remains in the task details. On Hold does not itself stop the agent. If its closed
workspace is reopened and Herdr confirms the agent is gone, the execution is recorded as `stopped`
while the task remains On Hold. Cancelling stops the agent and closes its task workspace before
worktree cleanup; dirty worktrees require explicit confirmation, and the branch is retained.

Enter focuses an existing workspace. If it has been closed, Hester Mindr recreates `harness` and
`term` tabs only when the original worktree is still registered and present. The harness receives a
continuation prompt only for In Progress tasks; no agent starts for Pending, On Hold, Done, or
Cancelled tasks. A missing worktree is never recreated automatically.

## Architecture

```text
OpenTUI UI  ->  Application services  ->  Adapters (Git / Herdr / Agent)  ->  JSON persistence
```

- `src/domain` — project, task, execution, and agent types.
- `src/app` — project/task/workflow/execution services and prompt/context resolution.
- `src/infrastructure` — Git CLI, Herdr CLI, agent adapters, JSON repository, logger.
- `src/ui` — OpenTUI project dashboard, forms, details, and confirmation dialogs.

The UI never runs Git or Herdr directly. All external commands use argument arrays, never
interpolated shell strings. Agent-specific behavior sits behind `AgentAdapter`.

## Development

```sh
bun install
bun run typecheck
bun test
```
