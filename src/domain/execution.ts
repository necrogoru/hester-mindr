import type { AgentKind } from "./agent.ts"

export type ExecutionStatus =
  | "starting"
  | "running"
  | "blocked"
  | "idle"
  | "done"
  | "failed"
  | "cancelled"
  | "stopped"
  | "unknown"

export interface TaskExecution {
  id: string
  repository: string
  taskId: string

  status: ExecutionStatus

  branch: string
  worktreePath: string

  workspaceId: string
  paneId: string
  harnessTabId?: string
  terminalTabId?: string
  terminalPaneId?: string
  workspaceClosed?: boolean
  worktreeRemoved?: boolean

  agent: {
    kind: AgentKind
    name: string
  }

  createdAt: string
  startedAt?: string
  completedAt?: string
  error?: string
  cleanupError?: string
}

export const ACTIVE_EXECUTION_STATUSES: readonly ExecutionStatus[] = [
  "starting",
  "running",
  "blocked",
  "idle",
  "unknown",
]

export function isTerminalExecutionStatus(status: ExecutionStatus): boolean {
  return status === "done" || status === "failed" || status === "cancelled" || status === "stopped"
}
