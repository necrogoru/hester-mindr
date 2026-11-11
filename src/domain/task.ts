import type { AgentKind } from "./agent.ts"
import type { TaskImage } from "./task-image.ts"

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

export const TASK_STATUSES: readonly TaskStatus[] = [
  "pending",
  "in_progress",
  "on_hold",
  "cancelled",
  "done",
]

export function isActiveTaskStatus(status: TaskStatus): boolean {
  return status === "in_progress"
}
