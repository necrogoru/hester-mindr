import type { AgentKind } from "./agent.ts"

export type ExecutionStatus =
  | "starting"
  | "running"
  | "blocked"
  | "idle"
  | "done"
  | "failed"
  | "unknown"

export interface TaskExecution {
  id: string
  taskId: string

  status: ExecutionStatus

  branch: string
  worktreePath: string

  workspaceId: string
  paneId: string

  agent: {
    kind: AgentKind
    name: string
  }

  createdAt: string
  startedAt?: string
  completedAt?: string
  error?: string
}

export const ACTIVE_EXECUTION_STATUSES: readonly ExecutionStatus[] = [
  "starting",
  "running",
  "blocked",
  "idle",
  "unknown",
]

export function isTerminalExecutionStatus(status: ExecutionStatus): boolean {
  return status === "done" || status === "failed"
}
