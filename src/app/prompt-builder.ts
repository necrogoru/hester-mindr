import { basename } from "node:path"
import type { AgentKind } from "../domain/agent.ts"
import type { Task } from "../domain/task.ts"

const MAX_SLUG_LENGTH = 48
const MAX_AGENT_NAME_LENGTH = 32

export function slugify(input: string, maxLength: number = MAX_SLUG_LENGTH): string {
  const slug = input
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, maxLength)
    .replace(/-+$/g, "")

  return slug.length > 0 ? slug : "task"
}

export function taskKey(task: Pick<Task, "id">): string {
  return task.id.toLowerCase()
}

export function buildBranchName(task: Task, suffix?: string): string {
  const base = `agent/${taskKey(task)}-${slugify(task.title)}`
  return suffix === undefined ? base : `${base}-${slugify(suffix, 8)}`
}

export function buildWorktreePath(
  task: Pick<Task, "id" | "repository" | "title">,
  suffix?: string,
): string {
  const repo = task.repository.replace(/\/+$/, "")
  const base = `${taskKey(task)}-${slugify(task.title)}`
  const name = suffix === undefined ? base : `${base}-${slugify(suffix, 8)}`
  return `${repo}/.herdr/worktrees/${name}`
}

export function buildAgentName(kind: AgentKind, task: Task, suffix: string): string {
  const projectName = basename(task.repository) || "project"
  const parts = [
    kind,
    slugify(projectName, 4),
    slugify(task.id, 8),
    slugify(task.title, 4),
    slugify(suffix, 6),
  ]
  return parts.join("-").slice(0, MAX_AGENT_NAME_LENGTH).replace(/-+$/g, "")
}

export function buildTaskPrompt(task: Task): string {
  return [
    `You are working on ${task.id}.`,
    "",
    "Title:",
    task.title,
    "",
    "Description:",
    task.description,
    ...buildImageSection(task),
    "",
    "Working rules:",
    "- Work only inside this task's workspace.",
    "- Inspect the existing implementation before changing it.",
    "- Do not modify unrelated code.",
    "- Add or update tests where appropriate.",
    "- Run relevant validation before finishing.",
    "- Do not perform destructive Git operations.",
  ].join("\n")
}

function buildImageSection(task: Task): string[] {
  const images = task.images ?? []
  if (images.length === 0) return []
  return [
    "",
    "Attached images:",
    ...images.map((image) => `- ${image.path} (${image.mimeType}, ${image.sizeBytes} bytes)`),
    "",
    "Open them before starting.",
  ]
}

export function buildTaskResumePrompt(task: Task): string {
  return [
    `Continue the existing task execution for ${task.id}.`,
    "",
    "This is the same task worktree, not a new attempt.",
    "Inspect the current worktree before making changes and continue from the existing work.",
    "Do not discard or overwrite changes already present.",
    "",
    "Title:",
    task.title,
    "",
    "Description:",
    task.description,
    ...buildImageSection(task),
    "",
    "Working rules:",
    "- Work only inside this task's workspace.",
    "- Inspect the existing implementation and worktree changes before editing.",
    "- Do not modify unrelated code.",
    "- Add or update tests where appropriate.",
    "- Run relevant validation before finishing.",
    "- Do not perform destructive Git operations.",
  ].join("\n")
}
