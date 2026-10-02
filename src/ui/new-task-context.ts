export type NewTaskSource = "dashboard" | "host-action"

export function repositoryContextForNewTask(
  source: NewTaskSource,
  invocationRepository: string | undefined,
): string | undefined {
  return source === "host-action" ? invocationRepository : undefined
}
