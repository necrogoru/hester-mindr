import { describe, expect, test } from "bun:test"
import type { ProjectService } from "../src/app/project-service.ts"
import type { TaskInput, TaskService } from "../src/app/task-service.ts"
import type { TaskWorkflowService } from "../src/app/task-workflow-service.ts"
import type { Task } from "../src/domain/task.ts"
import type { ProjectPickerDialog } from "../src/ui/project-picker.ts"
import type { TaskFormDialog, TaskFormOpenOptions, TaskFormResult } from "../src/ui/task-form.ts"
import { TaskFormFlow } from "../src/ui/task-form-flow.ts"

const FIXED_ISO = "2024-01-01T00:00:00.000Z"
const REPOSITORY = "/repos/shop"

function heldTask(): Task {
  return {
    id: "TASK-001",
    repository: REPOSITORY,
    title: "Held task",
    description: "Waiting on review.",
    harness: "kimi",
    status: "on_hold",
    createdAt: FIXED_ISO,
    updatedAt: FIXED_ISO,
  }
}

interface UpdateCall {
  repository: string
  id: string
  input: TaskInput
}

function createEditFlow(options: {
  task: Task
  formResult?: TaskFormResult
  hasActiveExecution?: boolean
}) {
  const opens: TaskFormOpenOptions[] = []
  const updates: UpdateCall[] = []
  const statuses: string[] = []
  let finish: () => void = () => {}
  const finished = new Promise<void>((resolve) => {
    finish = resolve
  })

  const flow = new TaskFormFlow({
    // The edit flow never reaches the new-task path, so these dependencies stay unused.
    projectService: null as unknown as ProjectService,
    taskWorkflowService: null as unknown as TaskWorkflowService,
    projectPicker: null as unknown as ProjectPickerDialog,
    taskService: {
      updateTask: (repository: string, id: string, input: TaskInput): Promise<Task> => {
        updates.push({ repository, id, input })
        return Promise.resolve({ ...options.task, ...input })
      },
    } as unknown as TaskService,
    form: {
      open: (openOptions: TaskFormOpenOptions) => {
        opens.push(openOptions)
        return Promise.resolve(options.formResult)
      },
    } as unknown as TaskFormDialog,
    setModal: () => {},
    setStatus: (message) => statuses.push(message),
    refresh: () => finish(),
    isVisible: () => true,
    hasActiveExecution: () => options.hasActiveExecution ?? false,
  })

  return { flow, opens, updates, statuses, finished }
}

describe("TaskFormFlow.editTask", () => {
  test("opens an On Hold task without an active execution using its stored harness", async () => {
    const task = heldTask()
    const { flow, opens, finished } = createEditFlow({ task })

    flow.editTask(task)
    await finished

    expect(opens).toEqual([
      {
        heading: "Edit TASK-001",
        title: "Held task",
        description: "Waiting on review.",
        harness: "kimi",
      },
    ])
  })

  test("refuses to edit a task with an active execution", () => {
    const task = heldTask()
    const { flow, opens, statuses } = createEditFlow({
      task,
      formResult: { title: "Held task", description: "", harness: "claude" },
      hasActiveExecution: true,
    })

    flow.editTask(task)

    expect(opens).toHaveLength(0)
    expect(statuses).toEqual(["Cannot edit TASK-001 while it has an active execution."])
  })

  test("saves the form result, including the harness, through TaskService.updateTask", async () => {
    const task = heldTask()
    const { flow, updates, statuses, finished } = createEditFlow({
      task,
      formResult: { title: "Renamed task", description: "New details.", harness: "codex" },
    })

    flow.editTask(task)
    await finished

    expect(updates).toEqual([
      {
        repository: REPOSITORY,
        id: "TASK-001",
        input: { title: "Renamed task", description: "New details.", harness: "codex" },
      },
    ])
    expect(statuses).toEqual(["Updated TASK-001."])
  })
})
