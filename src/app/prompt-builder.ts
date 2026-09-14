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

export function buildBranchName(task: Task): string {
  return `agent/${taskKey(task)}-${slugify(task.title)}`
}

export function buildWorktreePath(worktreeDirectory: string, task: Task): string {
  const separator = worktreeDirectory.endsWith("/") ? "" : "/"
  return `${worktreeDirectory}${separator}${taskKey(task)}-${slugify(task.title)}`
}

export function buildAgentName(task: Task, suffix: string): string {
  const safeSuffix = slugify(suffix, 6)
  const base = `agent-${taskKey(task)}`
  const candidate = `${base}-${safeSuffix}`
  return candidate.slice(0, MAX_AGENT_NAME_LENGTH).replace(/-+$/g, "")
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
