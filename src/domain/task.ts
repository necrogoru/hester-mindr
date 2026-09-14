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

export const TASK_STATUSES: readonly TaskStatus[] = [
  "todo",
  "running",
  "blocked",
  "done",
  "failed",
]

export function isActiveTaskStatus(status: TaskStatus): boolean {
  return status === "running" || status === "blocked"
}
