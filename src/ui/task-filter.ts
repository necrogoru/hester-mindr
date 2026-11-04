import type { Task, TaskStatus } from "../domain/task.ts"

/**
 * Which tasks the board hides. Hidden values are stored instead of visible ones so the default
 * filter is empty and does not need to know the status or project universe in advance.
 */
export interface TaskFilter {
  readonly hiddenStatuses: ReadonlySet<TaskStatus>
  readonly hiddenRepositories: ReadonlySet<string>
}

export interface FilterProject {
  repository: string
  name: string
}

export const NO_TASK_FILTER: TaskFilter = {
  hiddenStatuses: new Set(),
  hiddenRepositories: new Set(),
}

export function isTaskVisible(filter: TaskFilter, task: Task): boolean {
  return !filter.hiddenStatuses.has(task.status) && !filter.hiddenRepositories.has(task.repository)
}

export function isRepositoryVisible(filter: TaskFilter, repository: string): boolean {
  return !filter.hiddenRepositories.has(repository)
}

export function isEmptyFilter(filter: TaskFilter): boolean {
  return filter.hiddenStatuses.size === 0 && filter.hiddenRepositories.size === 0
}

/** Returns a new set with `value` added when absent and removed when present. */
export function toggleMember<T>(values: ReadonlySet<T>, value: T): Set<T> {
  const next = new Set(values)
  if (next.has(value)) {
    next.delete(value)
  } else {
    next.add(value)
  }
  return next
}

export function filterWithHiddenStatus(filter: TaskFilter, status: TaskStatus): TaskFilter {
  return { ...filter, hiddenStatuses: toggleMember(filter.hiddenStatuses, status) }
}

export function filterWithHiddenRepository(filter: TaskFilter, repository: string): TaskFilter {
  return { ...filter, hiddenRepositories: toggleMember(filter.hiddenRepositories, repository) }
}
