import type { TaskStatus } from "../domain/task.ts"

export function taskStatusLabel(status: TaskStatus): string {
  switch (status) {
    case "pending":
      return "Pending"
    case "in_progress":
      return "In Progress"
    case "on_hold":
      return "On Hold"
    case "cancelled":
      return "Cancelled"
    case "done":
      return "Done"
  }
}

export function taskStatusMarker(status: TaskStatus): string {
  switch (status) {
    case "pending":
      return "○"
    case "in_progress":
      return "●"
    case "on_hold":
      return "Ⅱ"
    case "cancelled":
      return "×"
    case "done":
      return "✓"
  }
}

export function taskStatusColor(status: TaskStatus): string {
  switch (status) {
    case "pending":
      return "#cbd5e1"
    case "in_progress":
      return "#60a5fa"
    case "on_hold":
      return "#facc15"
    case "cancelled":
      return "#888888"
    case "done":
      return "#4ade80"
  }
}
