import { expect, test } from "bun:test"
import { ProjectService } from "../src/app/project-service.ts"
import { TaskService } from "../src/app/task-service.ts"
import { TaskListView } from "../src/ui/task-list.ts"
import { filterWithHiddenStatus } from "../src/ui/task-filter.ts"
import { FakeGitClient, InMemoryTaskRepository } from "./fakes.ts"

test("starts with done tasks hidden and shows them when the status is enabled", async () => {
  const repository = new InMemoryTaskRepository()
  const timestamp = "2024-01-01T00:00:00.000Z"
  for (const [id, status] of [["TASK-001", "pending"], ["TASK-002", "done"]] as const) {
    await repository.upsertTask({
      id, status, repository: "/repos/shop", title: id, description: "",
      createdAt: timestamp, updatedAt: timestamp,
    })
  }
  const view = new TaskListView(
    new TaskService(repository),
    new ProjectService(repository, new FakeGitClient(), { baseBranch: "main" }),
  )

  view.refresh()
  expect(view.getRows().map((row) => row.task.id)).toEqual(["TASK-001"])

  view.setFilter(filterWithHiddenStatus(view.getFilter(), "done"))
  view.refresh()
  expect(view.getRows().map((row) => row.task.id)).toEqual(["TASK-001", "TASK-002"])
})
