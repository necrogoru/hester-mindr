import type { ProjectTaskGroup, TaskRow } from "./task-list.ts"

type Entry = { repository: string; row?: TaskRow }

export class BoardSelection {
  private entries: Entry[] = []
  private index = 0

  refresh(groups: readonly ProjectTaskGroup[], taskKey?: string, index?: number): void {
    const previous = this.entries[this.index]
    this.entries = groups.flatMap((group) =>
      group.rows.length === 0
        ? [{ repository: group.repository }]
        : group.rows.map((row) => ({ repository: group.repository, row })),
    )
    const key = taskKey ?? previous?.row?.key
    const match = key === undefined
      ? this.entries.findIndex((entry) => entry.repository === previous?.repository)
      : this.entries.findIndex((entry) => entry.row?.key === key)
    this.index = Math.min(Math.max(0, index ?? (match >= 0 ? match : this.index)), Math.max(0, this.entries.length - 1))
  }

  get selected(): Entry | undefined { return this.entries[this.index] }
  get selectedIndex(): number { return this.index }
  get count(): number { return this.entries.length }

  select(index: number): boolean {
    if (this.entries.length === 0) return false
    const next = Math.min(this.entries.length - 1, Math.max(0, Math.floor(index)))
    if (next === this.index) return false
    this.index = next
    return true
  }

  selectProjectStart(): boolean {
    const repository = this.selected?.repository
    if (repository === undefined) return false
    return this.select(this.entries.findIndex((entry) => entry.repository === repository))
  }
}
