import { ACTIVE_EXECUTION_STATUSES } from "../../domain/execution.ts"
import type { PersistedState } from "./json-task-repository.ts"

export function deleteInactiveTask(state: PersistedState, repository: string, id: string): void {
  if (state.executions.some((execution) => execution.repository === repository && execution.taskId === id && ACTIVE_EXECUTION_STATUSES.includes(execution.status))) {
    throw new Error(`Task ${id} has an active execution. Stop the agent before deleting it.`)
  }
  state.tasks = state.tasks.filter((task) => task.repository !== repository || task.id !== id)
}
