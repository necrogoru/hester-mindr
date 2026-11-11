import { describe, expect, test } from "bun:test"
import type { ProjectService } from "../src/app/project-service.ts"
import type { TaskCreateOptions, TaskInput, TaskService } from "../src/app/task-service.ts"
import type { TaskWorkflowService } from "../src/app/task-workflow-service.ts"
import type { Task } from "../src/domain/task.ts"
import type { TaskImage } from "../src/domain/task-image.ts"
import type { ProjectPickerDialog } from "../src/ui/project-picker.ts"
import type { TaskFormDialog, TaskFormOpenOptions, TaskFormResult } from "../src/ui/task-form.ts"
import { TaskFormFlow } from "../src/ui/task-form-flow.ts"
import { FakeTaskImageService } from "./fakes.ts"

const FIXED_ISO = "2024-01-01T00:00:00.000Z"
const REPOSITORY = "/repos/shop"

function makeImage(overrides: Partial<TaskImage> = {}): TaskImage {
  return {
    id: "image-1",
    fileName: "shot.png",
    mimeType: "image/png",
    sizeBytes: 1024,
    path: "/state/attachments/shop/TASK-001/shot.png",
    source: "clipboard",
    addedAt: FIXED_ISO,
    ...overrides,
  }
}

function heldTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "TASK-001",
    repository: REPOSITORY,
    title: "Held task",
    description: "Waiting on review.",
    harness: "kimi",
    status: "on_hold",
    createdAt: FIXED_ISO,
    updatedAt: FIXED_ISO,
    ...overrides,
  }
}

interface UpdateCall {
  repository: string
  id: string
  input: TaskInput
  images?: TaskImage[]
}

function createEditFlow(options: {
  task: Task
  formResult?: TaskFormResult
  hasActiveExecution?: boolean
}) {
  const opens: TaskFormOpenOptions[] = []
  const updates: UpdateCall[] = []
  const statuses: string[] = []
  const images = new FakeTaskImageService()
  let finish: () => void = () => {}
  const finished = new Promise<void>((resolve) => {
    finish = resolve
  })

  const flow = new TaskFormFlow({
    // The edit flow never reaches the new-task path, so these dependencies stay unused.
    projectService: null as unknown as ProjectService,
    taskWorkflowService: null as unknown as TaskWorkflowService,
    projectPicker: null as unknown as ProjectPickerDialog,
    images,
    taskService: {
      updateTask: (
        repository: string,
        id: string,
        input: TaskInput,
        nextImages?: TaskImage[],
      ): Promise<Task> => {
        updates.push({ repository, id, input, images: nextImages })
        return Promise.resolve({ ...options.task, ...input, images: nextImages })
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

  return { flow, opens, updates, statuses, finished, images }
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
        repository: REPOSITORY,
        taskId: "TASK-001",
        title: "Held task",
        description: "Waiting on review.",
        harness: "kimi",
        images: [],
      },
    ])
  })

  test("refuses to edit a task with an active execution", () => {
    const task = heldTask()
    const { flow, opens, statuses } = createEditFlow({
      task,
      formResult: { title: "Held task", description: "", harness: "claude", images: [] },
      hasActiveExecution: true,
    })

    flow.editTask(task)

    expect(opens).toHaveLength(0)
    expect(statuses).toEqual(["Cannot edit TASK-001 while it has an active execution."])
  })

  test("saves the form result, including images, through TaskService.updateTask", async () => {
    const task = heldTask()
    const image = makeImage()
    const { flow, updates, statuses, finished, images } = createEditFlow({
      task,
      formResult: {
        title: "Renamed task",
        description: "New details.",
        harness: "codex",
        images: [image],
      },
    })

    flow.editTask(task)
    await finished

    expect(updates).toEqual([
      {
        repository: REPOSITORY,
        id: "TASK-001",
        input: { title: "Renamed task", description: "New details.", harness: "codex" },
        images: [image],
      },
    ])
    expect(images.pruned).toEqual([
      { repository: REPOSITORY, taskId: "TASK-001", keep: [image] },
    ])
    expect(statuses).toEqual(["Updated TASK-001."])
  })

  test("prunes newly added files when the user cancels an edit", async () => {
    const existing = makeImage({ id: "existing", path: "/state/attachments/shop/TASK-001/old.png" })
    const task = heldTask({ images: [existing] })
    const { flow, updates, finished, images } = createEditFlow({ task })

    flow.editTask(task)
    await finished

    expect(updates).toHaveLength(0)
    expect(images.pruned).toEqual([
      { repository: REPOSITORY, taskId: "TASK-001", keep: [existing] },
    ])
  })
})

function createNewFlow(options: { formResult?: TaskFormResult; existingTask?: Task }) {
  const opens: TaskFormOpenOptions[] = []
  const creates: Array<{ repository: string; input: TaskInput; options?: TaskCreateOptions }> = []
  const statuses: string[] = []
  const images = new FakeTaskImageService()
  let finish: () => void = () => {}
  const finished = new Promise<void>((resolve) => {
    finish = resolve
  })

  const flow = new TaskFormFlow({
    projectService: {
      resolveProject: async () => ({
        repository: REPOSITORY,
        name: "shop",
        baseBranch: "main",
        createdAt: FIXED_ISO,
      }),
    } as unknown as ProjectService,
    taskWorkflowService: {
      create: async (repository: string, input: TaskInput, createOptions?: TaskCreateOptions) => {
        creates.push({ repository, input, options: createOptions })
        return heldTask({ id: createOptions?.id ?? "TASK-001", images: createOptions?.images })
      },
    } as unknown as TaskWorkflowService,
    projectPicker: null as unknown as ProjectPickerDialog,
    repositoryContext: REPOSITORY,
    images,
    taskService: {
      allocateTaskId: () => "TASK-014",
      getTask: () => options.existingTask,
      updateTask: async () => heldTask(),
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
    hasActiveExecution: () => false,
  })

  return { flow, opens, creates, statuses, finished, images }
}

describe("TaskFormFlow new task images", () => {
  test("preallocates a task id and creates the task with its images", async () => {
    const image = makeImage()
    const { flow, opens, creates, finished } = createNewFlow({
      formResult: { title: "New", description: "", harness: "claude", images: [image] },
    })

    flow.beginNewTask("host-action")
    await finished

    expect(opens[0]?.taskId).toBe("TASK-014")
    expect(opens[0]?.images).toEqual([])
    expect(creates[0]?.options).toEqual({ id: "TASK-014", images: [image] })
  })

  test("deletes staged images when the user cancels the new-task form", async () => {
    const { flow, creates, finished, images } = createNewFlow({ formResult: undefined })

    flow.beginNewTask("host-action")
    await finished

    expect(creates).toHaveLength(0)
    expect(images.removed).toEqual([{ repository: REPOSITORY, taskId: "TASK-014" }])
  })

  test("does not delete attachment files when another task already owns the id", async () => {
    const { flow, finished, images } = createNewFlow({
      formResult: undefined,
      existingTask: heldTask({ id: "TASK-014" }),
    })

    flow.beginNewTask("host-action")
    await finished

    expect(images.removed).toEqual([])
  })
})
