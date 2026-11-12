import type { Task } from "../../domain/task.ts"

function equal(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

export function mergeTaskUpdate(base: Task, current: Task, incoming: Task): Task {
  const changes: Record<string, unknown> = {}
  for (const key of new Set([...Object.keys(base), ...Object.keys(incoming)])) {
    const field = key as keyof Task
    if (equal(base[field], incoming[field])) continue
    if (current.status === "done" && (field === "status" || field === "completedAt" || field === "resumeStatus")) continue
    if (field !== "updatedAt" && !equal(base[field], current[field]) && !equal(incoming[field], current[field])) {
      throw new Error(`Task ${incoming.id} changed in another process; refresh and retry.`)
    }
    changes[field] = incoming[field]
  }
  return { ...current, ...changes }
}
