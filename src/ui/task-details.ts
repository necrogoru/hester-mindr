import {
  BoxRenderable,
  ScrollBoxRenderable,
  TextRenderable,
  type CliRenderer,
  type KeyEvent,
} from "@opentui/core"
import type { Task } from "../domain/task.ts"
import type { TaskExecution } from "../domain/execution.ts"

function formatDetails(task: Task, execution: TaskExecution | undefined): string {
  const lines: Array<string | undefined> = [
    `ID: ${task.id}`,
    `Title: ${task.title}`,
    `Status: ${task.status}`,
    `Created: ${task.createdAt}`,
    `Updated: ${task.updatedAt}`,
    task.completedAt !== undefined ? `Completed: ${task.completedAt}` : undefined,
    "",
    "Description:",
    task.description,
  ]

  if (execution) {
    lines.push(
      "",
      "Execution:",
      `  ID: ${execution.id}`,
      `  Status: ${execution.status}`,
      `  Branch: ${execution.branch}`,
      `  Worktree: ${execution.worktreePath}`,
      `  Workspace: ${execution.workspaceId !== "" ? execution.workspaceId : "(none)"}`,
      `  Pane: ${execution.paneId !== "" ? execution.paneId : "(none)"}`,
      `  Agent: ${execution.agent.kind} (${execution.agent.name})`,
      `  Created: ${execution.createdAt}`,
    )
    if (execution.startedAt !== undefined) lines.push(`  Started: ${execution.startedAt}`)
    if (execution.completedAt !== undefined) lines.push(`  Completed: ${execution.completedAt}`)
    if (execution.error !== undefined && execution.error !== "") {
      lines.push("", "Error:", execution.error)
    }
  } else {
    lines.push("", "Execution:", "  (none)")
  }

  return lines.filter((line): line is string => line !== undefined).join("\n")
}

export class TaskDetailsDialog extends BoxRenderable {
  private readonly scroll: ScrollBoxRenderable
  private readonly content: TextRenderable

  constructor(renderer: CliRenderer) {
    super(renderer, {
      id: "task-details",
      visible: false,
      position: "absolute",
      left: "15%",
      top: "10%",
      width: "70%",
      height: "70%",
      zIndex: 100,
      border: true,
      borderStyle: "rounded",
      title: "Task Details",
      flexDirection: "column",
      padding: 1,
      gap: 1,
    })

    this.scroll = new ScrollBoxRenderable(renderer, {
      id: "task-details-scroll",
      flexGrow: 1,
      width: "100%",
      scrollY: true,
      scrollX: false,
      viewportCulling: false,
    })
    this.content = new TextRenderable(renderer, {
      id: "task-details-content",
      content: "",
      width: "100%",
      wrapMode: "word",
    })
    this.scroll.add(this.content)
    this.add(this.scroll)
    this.add(
      new TextRenderable(renderer, {
        id: "task-details-hint",
        content: "↑↓ scroll · Esc close",
        fg: "#888888",
      }),
    )
  }

  open(task: Task, execution: TaskExecution | undefined): void {
    this.content.content = formatDetails(task, execution)
    this.scroll.scrollTo(0)
    this.visible = true
  }

  close(): void {
    this.visible = false
  }

  handleKey(key: KeyEvent): boolean {
    if (key.name === "up" || key.name === "k") {
      this.scroll.scrollBy({ x: 0, y: -1 })
      return true
    }
    if (key.name === "down" || key.name === "j") {
      this.scroll.scrollBy({ x: 0, y: 1 })
      return true
    }
    return true
  }
}
