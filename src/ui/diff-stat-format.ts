import type { BranchDiffStat, DiffStat } from "../domain/diff-stat.ts"

export const DIFF_BLOCK_COUNT = 5

export interface DiffBlocks {
  added: number
  deleted: number
  neutral: number
}

// Matches GitHub's diffstat: each side gets floor(share * 5) blocks, the rest stay neutral.
export function diffBlocks(insertions: number, deletions: number): DiffBlocks {
  const total = insertions + deletions
  if (total === 0) return { added: 0, deleted: 0, neutral: DIFF_BLOCK_COUNT }
  const added = Math.floor((insertions / total) * DIFF_BLOCK_COUNT)
  const deleted = Math.floor((deletions / total) * DIFF_BLOCK_COUNT)
  return { added, deleted, neutral: DIFF_BLOCK_COUNT - added - deleted }
}

export function formatInsertions(stat: DiffStat): string {
  return `+${stat.insertions.toLocaleString("en-US")}`
}

export function formatDeletions(stat: DiffStat): string {
  return `-${stat.deletions.toLocaleString("en-US")}`
}

export function formatDiffSummary(stat: DiffStat): string {
  return `${formatInsertions(stat)} ${formatDeletions(stat)}`
}

export function formatDiffDetails(stat: BranchDiffStat): string {
  const files = `${stat.files} ${stat.files === 1 ? "file" : "files"}`
  const newFiles = stat.newFiles > 0 ? ` (${stat.newFiles} new)` : ""
  return `${formatDiffSummary(stat)} in ${files}${newFiles} vs ${stat.baseBranch}`
}
