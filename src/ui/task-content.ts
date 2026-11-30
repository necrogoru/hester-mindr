import type { TaskExecution } from "../domain/execution.ts"
import type { Task } from "../domain/task.ts"
import type { BranchDiffStat } from "../domain/diff-stat.ts"
import { DEFAULT_AGENT_KIND } from "../domain/agent.ts"
import { buildTaskPrompt } from "../app/prompt-builder.ts"
import { formatDiffDetails } from "./diff-stat-format.ts"
import { harnessLabel } from "./harness.ts"
import { formatImageSize } from "./task-image-format.ts"

export interface CopyOption {
  key: string
  label: string
  text: string
}

export function formatTaskDetails(
  task: Task,
  execution: TaskExecution | undefined,
  diff?: BranchDiffStat,
): string {
  const { summary, metadata } = formatTaskDetailsSections(task, execution, diff)
  return `${summary}\n${task.description}\n\n${metadata}`
}

export function formatTaskDetailsSections(
  task: Task,
  execution: TaskExecution | undefined,
  diff?: BranchDiffStat,
): { summary: string; metadata: string } {
  const summary = [
    `ID: ${task.id}`,
    `Repository: ${task.repository}`,
    `Title: ${task.title}`,
    `Status: ${task.status}`,
    `Harness: ${harnessLabel(task.harness ?? DEFAULT_AGENT_KIND)}`,
    `Created: ${task.createdAt}`,
    `Updated: ${task.updatedAt}`,
    task.completedAt !== undefined ? `Completed: ${task.completedAt}` : undefined,
    "",
    "Description:",
  ].filter((line) => line !== undefined).join("\n")

  const lines: Array<string | undefined> = [
    "Images:",
    ...formatImages(task),
  ]

  if (execution) {
    lines.push(
      "",
      "Execution:",
      `  ID: ${execution.id}`,
      `  Status: ${execution.status}`,
      `  Branch: ${execution.branch}`,
      diff !== undefined ? `  Diff: ${formatDiffDetails(diff)}` : undefined,
      `  Worktree: ${execution.worktreePath}`,
      `  Worktree removed: ${execution.worktreeRemoved === true ? "yes" : "no"}`,
      `  Workspace: ${execution.workspaceId !== "" ? execution.workspaceId : "(none)"}`,
      `  Workspace closed: ${execution.workspaceClosed === true ? "yes" : "no"}`,
      `  Pane: ${execution.paneId !== "" ? execution.paneId : "(none)"}`,
      execution.harnessTabId !== undefined ? `  Harness tab: ${execution.harnessTabId}` : undefined,
      execution.terminalTabId !== undefined ? `  Terminal tab: ${execution.terminalTabId}` : undefined,
      execution.terminalPaneId !== undefined ? `  Terminal pane: ${execution.terminalPaneId}` : undefined,
      `  Agent: ${execution.agent.kind} (${execution.agent.name})`,
      `  Created: ${execution.createdAt}`,
    )
    if (execution.startedAt !== undefined) lines.push(`  Started: ${execution.startedAt}`)
    if (execution.completedAt !== undefined) lines.push(`  Completed: ${execution.completedAt}`)
    if (execution.error !== undefined && execution.error !== "") {
      lines.push("", "Error:", execution.error)
    }
    if (execution.cleanupError !== undefined && execution.cleanupError !== "") {
      lines.push("", "Cleanup:", execution.cleanupError)
    }
  } else {
    lines.push("", "Execution:", "  (none)")
  }

  return { summary, metadata: lines.filter((line) => line !== undefined).join("\n") }
}

function formatImages(task: Task): string[] {
  const images = task.images ?? []
  if (images.length === 0) return ["  (none)"]
  return images.flatMap((image, index) => [
    `  ${index + 1}. ${image.fileName} (${image.mimeType}, ${formatImageSize(image.sizeBytes)})`,
    `     Source: ${image.source}${image.sourceRef === undefined ? "" : ` (${image.sourceRef})`}`,
    `     Path: ${image.path}`,
  ])
}

export function buildCopyOptions(
  task: Task,
  execution: TaskExecution | undefined,
  diff?: BranchDiffStat,
): CopyOption[] {
  const options: CopyOption[] = [
    { key: "c", label: "all", text: formatTaskDetails(task, execution, diff) },
    { key: "t", label: "title", text: task.title },
    { key: "d", label: "description", text: task.description },
    { key: "p", label: "prompt", text: buildTaskPrompt(task) },
    { key: "r", label: "repository", text: task.repository },
  ]
  const images = task.images ?? []
  if (images.length > 0) {
    options.push({
      key: "i",
      label: "images",
      text: images.map((image) => image.path).join("\n"),
    })
  }

  if (execution) {
    options.push(
      { key: "b", label: "branch", text: execution.branch },
      { key: "w", label: "worktree", text: execution.worktreePath },
    )
    if (execution.workspaceId !== "") {
      options.push({ key: "s", label: "workspace", text: execution.workspaceId })
    }
  }

  return options
}

export function copyOptionForKey(
  options: readonly CopyOption[],
  key: string,
): CopyOption | undefined {
  return options.find((option) => option.key === key)
}
