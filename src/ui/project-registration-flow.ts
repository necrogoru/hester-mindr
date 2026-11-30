import type { ProjectService } from "../app/project-service.ts"
import type { ProjectPickerDialog } from "./project-picker.ts"

export function registerProjectFromDialog(deps: {
  projectService: ProjectService
  projectPicker: ProjectPickerDialog
  setModal: (modal: "project-picker" | null) => void
  setStatus: (message: string) => void
  refresh: () => void
}): void {
  deps.setModal("project-picker")
  void deps.projectPicker.open([], new Map(), true).then(async (path) => {
    deps.setModal(null)
    if (path === undefined) return
    try {
      const project = await deps.projectService.registerProject(path)
      deps.setStatus(`Registered project ${project.name}.`)
    } catch (error) {
      deps.setStatus(error instanceof Error ? error.message : String(error))
    }
    deps.refresh()
  })
}
