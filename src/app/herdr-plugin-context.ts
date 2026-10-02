import { isAbsolute } from "node:path"

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function absoluteString(value: unknown): string | undefined {
  if (typeof value !== "string" || value.trim() === "") return undefined
  return isAbsolute(value) ? value : undefined
}

export function resolvePluginRepositoryContext(
  rawContext: string | undefined,
  invocationDirectoryOverride?: string,
): string | undefined {
  const override = absoluteString(invocationDirectoryOverride)
  if (override !== undefined) return override
  if (rawContext === undefined || rawContext.trim() === "") return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(rawContext)
  } catch {
    return undefined
  }
  if (!isRecord(parsed)) return undefined

  const direct = absoluteString(parsed.focused_pane_cwd) ?? absoluteString(parsed.workspace_cwd)
  if (direct !== undefined) return direct
  if (!isRecord(parsed.worktree)) return undefined
  return absoluteString(parsed.worktree.checkout_path) ?? absoluteString(parsed.worktree.repo_root)
}
