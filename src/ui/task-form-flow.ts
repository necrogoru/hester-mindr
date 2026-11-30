import { DEFAULT_AGENT_KIND } from "../domain/agent.ts"
import type { Project } from "../domain/project.ts"
import type { Task } from "../domain/task.ts"
import type { TaskImage } from "../domain/task-image.ts"
import type { ProjectService } from "../app/project-service.ts"
import type { TaskService } from "../app/task-service.ts"
import type { TaskWorkflowService } from "../app/task-workflow-service.ts"
import type { TaskImageOperations } from "../app/task-image-service.ts"
import type { RefreshSelection } from "./task-list.ts"
import type { ProjectPickerDialog } from "./project-picker.ts"
import type { TaskFormDialog } from "./task-form.ts"
import { harnessLabel } from "./harness.ts"
import { repositoryContextForNewTask, type NewTaskSource } from "./new-task-context.ts"
import { registerProjectFromDialog } from "./project-registration-flow.ts"

type FormModal = "project-picker" | "form" | null

export interface TaskFormFlowDeps {
  projectService: ProjectService
  taskService: TaskService
  taskWorkflowService: TaskWorkflowService
  images: TaskImageOperations
  form: TaskFormDialog
  projectPicker: ProjectPickerDialog
  repositoryContext?: string
  setModal: (modal: FormModal) => void
  setStatus: (message: string) => void
  refresh: (selection?: RefreshSelection) => void
  isVisible: (task: Task) => boolean
  hasActiveExecution: (task: Task) => boolean
}

/** Runs the new-task and edit-task form flows while the board keeps its own modal and status. */
export class TaskFormFlow {
  constructor(private readonly deps: TaskFormFlowDeps) {}

  beginDashboardTask(repository: string | undefined): void {
    if (repository === undefined) {
      this.deps.setStatus("Select a project before creating a task.")
      return
    }
    void this.openNewTaskForm(repository)
  }

  beginNewProject(): void {
    registerProjectFromDialog(this.deps)
  }

  beginNewTask(source: NewTaskSource): void {
    const repositoryContext = repositoryContextForNewTask(source, this.deps.repositoryContext)
    if (repositoryContext !== undefined) {
      void this.openNewTaskForm(repositoryContext)
      return
    }

    this.chooseProject()
  }

  editTask(task: Task): void {
    if (this.deps.hasActiveExecution(task)) {
      this.deps.setStatus(`Cannot edit ${task.id} while it has an active execution.`)
      return
    }

    const originalImages = task.images ?? []
    this.deps.setModal("form")
    void this.deps.form
      .open({
        heading: `Edit ${task.id}`,
        repository: task.repository,
        taskId: task.id,
        title: task.title,
        description: task.description,
        harness: task.harness ?? DEFAULT_AGENT_KIND,
        images: originalImages,
      })
      .then(async (result) => {
        this.deps.setModal(null)
        if (!result) {
          await this.pruneImages(task.repository, task.id, originalImages)
          this.deps.refresh()
          return
        }
        try {
          await this.deps.taskService.updateTask(
            task.repository,
            task.id,
            {
              title: result.title,
              description: result.description,
              harness: result.harness,
            },
            result.images,
          )
          await this.pruneImages(task.repository, task.id, result.images)
          this.deps.setStatus(`Updated ${task.id}.`)
        } catch (error) {
          await this.pruneImages(task.repository, task.id, originalImages)
          this.deps.setStatus(errorMessage(error))
        }
        this.deps.refresh()
      })
  }

  private chooseProject(): void {
    this.deps.setStatus("Loading projects...")
    void this.deps.projectService
      .getProjectAvailability()
      .then((availability) => {
        this.deps.setModal("project-picker")
        return this.deps.projectPicker.open(this.deps.projectService.listProjects(), availability)
      })
      .then((repository) => {
        this.deps.setModal(null)
        if (repository === undefined) {
          this.deps.refresh()
          return
        }
        return this.openNewTaskForm(repository)
      })
      .catch((error: unknown) => {
        this.deps.setModal(null)
        this.deps.setStatus(errorMessage(error))
        this.deps.refresh()
      })
  }

  private async openNewTaskForm(repositoryPath: string): Promise<void> {
    let project: Project
    try {
      project = await this.deps.projectService.resolveProject(repositoryPath)
    } catch (error) {
      this.deps.setStatus(errorMessage(error))
      this.deps.refresh()
      return
    }

    const taskId = this.deps.taskService.allocateTaskId(project.repository)
    this.deps.setModal("form")
    void this.deps.form
      .open({
        heading: `New Task · ${project.name}`,
        repository: project.repository,
        taskId,
        title: "",
        description: "",
        harness: DEFAULT_AGENT_KIND,
        images: [],
      })
      .then(async (result) => {
        this.deps.setModal(null)
        if (!result) {
          await this.deleteImages(project.repository, taskId)
          this.deps.refresh()
          return
        }
        let selection: RefreshSelection | undefined
        try {
          const task = await this.deps.taskWorkflowService.create(
            project.repository,
            {
              title: result.title,
              description: result.description,
              harness: result.harness,
            },
            { id: taskId, images: result.images },
          )
          const harness = harnessLabel(task.harness ?? DEFAULT_AGENT_KIND)
          const message = `Created ${task.id} with ${harness}. Press s to start it.`
          this.deps.setStatus(
            this.deps.isVisible(task) ? message : `${message} Hidden by the active filters.`,
          )
          // Focus the task that was just created instead of leaving the cursor on the old task.
          selection = { task: { repository: task.repository, id: task.id } }
        } catch (error) {
          await this.deleteImages(project.repository, taskId)
          this.deps.setStatus(errorMessage(error))
        }
        this.deps.refresh(selection)
      })
  }

  private async pruneImages(
    repository: string,
    taskId: string,
    images: readonly TaskImage[],
  ): Promise<void> {
    try {
      await this.deps.images.pruneTaskDir(repository, taskId, images)
    } catch {
      // Orphaned attachment files must not block the form flow.
    }
  }

  private async deleteImages(repository: string, taskId: string): Promise<void> {
    try {
      // A concurrent create may have claimed this id; never delete another task's images.
      if (this.deps.taskService.getTask(repository, taskId) !== undefined) return
      await this.deps.images.deleteTaskDir(repository, taskId)
    } catch {
      // Orphaned attachment files must not block the form flow.
    }
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
