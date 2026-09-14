# Hester Mindr

A Herdr plugin: a terminal task board for tasks executed by AI coding agents.

Every task execution runs in its own Git worktree and its own Herdr workspace, so agents never
share a working directory. From the board you can create a task, start an OpenCode agent for it,
watch the live agent status, and jump straight into the agent's workspace.

See `docs/Hester Mindr — MVP PRD.md` for the product requirements and
`docs/Hester Mindr — MVP Software Design Document.md` for the architecture.

## Requirements

- [Bun](https://bun.sh) 1.3+
- [Herdr](https://herdr.dev) 0.8.0+
- Git
- OpenCode, supported through Herdr's `opencode` agent kind

## Install as a Herdr plugin

From a local checkout:

```sh
herdr plugin link /path/to/hester-mindr
```

From GitHub (once published):

```sh
herdr plugin install owner/repo
```

Then bind a key in `~/.config/herdr/config.toml`:

```toml
[[keys.command]]
key = "prefix+t"
type = "plugin_action"
command = "hester-mindr.board"
```

Or open the pane directly:

```sh
herdr plugin pane open --plugin hester-mindr --entrypoint board
```

## Run standalone

```sh
bun install
bun run src/index.ts
```

## Configuration

Configuration lives at `$HERDR_PLUGIN_CONFIG_DIR/config.json`, or
`~/.config/herdr/plugins/config/hester-mindr/config.json` in a normal Herdr install. A default file
is written on first run if none exists.

```json
{
  "repository": "/Users/you/projects/my-project",
  "baseBranch": "main",
  "worktreeDirectory": "~/.local/share/herdr-hester-mindr/worktrees"
}
```

- `repository` — the single Git repository this board operates against.
- `baseBranch` — the branch new task branches are based on.
- `worktreeDirectory` — where per-task Git worktrees are created.

The repository is validated before an execution is created.

Task and execution state lives at `$HERDR_PLUGIN_STATE_DIR/tasks.json`. Writes are atomic. A corrupt
state file produces a visible error instead of silently resetting the board. Operational logs are
written to `$HERDR_PLUGIN_STATE_DIR/logs/hester-mindr.log`.

## Keyboard

```text
↑ / k    previous task
↓ / j    next task
Enter    open task, or focus the task's workspace
n        new task
e        edit task
a        start task
d        mark done
x        delete task (never started only, with confirmation)
r        refresh
?        help
q / Esc  quit
```

Status is readable without color: `○` todo, `●` running, `▲` blocked, `!` failed, `✓` done.

## Architecture

```text
OpenTUI UI  ->  Application services  ->  Adapters (Git / Herdr / Agent)  ->  JSON persistence
```

- `src/domain` — task, execution, and agent types.
- `src/app` — `TaskService`, `ExecutionService`, `prompt-builder`.
- `src/infrastructure` — Git CLI, Herdr CLI, OpenCode adapter, JSON repository, logger.
- `src/ui` — OpenTUI board, forms, details, confirmation dialog.

The UI never runs Git or Herdr directly. All external commands use argument arrays, never
interpolated shell strings. Agent-specific behavior sits behind `AgentAdapter`.

## Development

```sh
bun install
bun run typecheck
bun test
```
