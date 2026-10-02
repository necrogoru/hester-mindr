export type TaskShortcutAction = "delete" | "done"

export function taskActionForKey(name: string, shift: boolean): TaskShortcutAction | undefined {
  if (name === "D" || (name === "d" && shift)) return "done"
  if (name === "d" && !shift) return "delete"
  return undefined
}
