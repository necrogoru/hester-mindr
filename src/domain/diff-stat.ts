export interface DiffStat {
  files: number
  newFiles: number
  insertions: number
  deletions: number
}

export interface BranchDiffStat extends DiffStat {
  baseBranch: string
}
