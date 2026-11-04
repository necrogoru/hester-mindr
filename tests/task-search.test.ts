import { afterEach, describe, expect, test } from "bun:test"
import type { KeyEvent } from "@opentui/core"
import { createTestRenderer } from "@opentui/core/testing"
import {
  filterCandidates,
  TaskSearchDialog,
  type SearchCandidate,
} from "../src/ui/task-search.ts"

const CANDIDATES: readonly SearchCandidate[] = [
  {
    repository: "/repos/shop",
    id: "TASK-001",
    title: "Add pagination to orders",
    projectName: "shop",
    updatedAt: "2024-01-01T00:00:00.000Z",
  },
  {
    repository: "/repos/shop",
    id: "TASK-002",
    title: "Implement Stripe webhook",
    projectName: "shop",
    updatedAt: "2024-01-01T00:00:00.000Z",
  },
  {
    repository: "/repos/billing",
    id: "TASK-003",
    title: "Invoice PDF export",
    projectName: "billing",
    updatedAt: "2024-01-01T00:00:00.000Z",
  },
  {
    repository: "/repos/billing",
    id: "TASK-004",
    title: "Migración anual de facturas",
    projectName: "billing",
    updatedAt: "2024-01-01T00:00:00.000Z",
  },
]

function ids(candidates: readonly SearchCandidate[]): string[] {
  return candidates.map((candidate) => candidate.id)
}

describe("filterCandidates", () => {
  test("returns every task for an empty query", () => {
    expect(ids(filterCandidates("", CANDIDATES))).toEqual([
      "TASK-001",
      "TASK-002",
      "TASK-003",
      "TASK-004",
    ])
  })

  test("shows the most recently updated task first for an empty query", () => {
    const candidates: readonly SearchCandidate[] = [
      { ...CANDIDATES[0]!, id: "TASK-030", updatedAt: "2024-03-01T00:00:00.000Z" },
      { ...CANDIDATES[1]!, id: "TASK-031", updatedAt: "2024-05-01T00:00:00.000Z" },
      { ...CANDIDATES[2]!, id: "TASK-032", updatedAt: "2024-04-01T00:00:00.000Z" },
    ]

    expect(ids(filterCandidates("", candidates))).toEqual(["TASK-031", "TASK-032", "TASK-030"])
  })

  test("matches characters in order, not only whole words", () => {
    expect(ids(filterCandidates("webhk", CANDIDATES))).toEqual(["TASK-002"])
  })

  test("matches a task id", () => {
    expect(ids(filterCandidates("004", CANDIDATES))).toEqual(["TASK-004"])
  })

  test("matches the project name", () => {
    expect(ids(filterCandidates("bill", CANDIDATES))).toEqual(["TASK-003", "TASK-004"])
  })

  test("requires every space-separated term to match", () => {
    expect(ids(filterCandidates("shop webh", CANDIDATES))).toEqual(["TASK-002"])
    expect(ids(filterCandidates("billing webh", CANDIDATES))).toEqual([])
  })

  test("ignores accents and case", () => {
    expect(ids(filterCandidates("MIGRACION", CANDIDATES))).toEqual(["TASK-004"])
  })

  test("breaks equal recency by relevance", () => {
    const candidates: readonly SearchCandidate[] = [
      {
        repository: "/repos/shop",
        id: "TASK-010",
        title: "Reimplement the webhook retry policy",
        projectName: "shop",
        updatedAt: "2024-01-01T00:00:00.000Z",
      },
      {
        repository: "/repos/shop",
        id: "TASK-011",
        title: "Write everything before hooking",
        projectName: "shop",
        updatedAt: "2024-01-01T00:00:00.000Z",
      },
    ]

    expect(ids(filterCandidates("webhook", candidates))).toEqual(["TASK-010", "TASK-011"])
  })

  test("shows the most recently updated match first even when an older task matches better", () => {
    const candidates: readonly SearchCandidate[] = [
      {
        repository: "/repos/shop",
        id: "TASK-012",
        title: "webhook",
        projectName: "shop",
        updatedAt: "2024-01-01T00:00:00.000Z",
      },
      {
        repository: "/repos/shop",
        id: "TASK-013",
        title: "Write everything before hooking",
        projectName: "shop",
        updatedAt: "2024-06-01T00:00:00.000Z",
      },
    ]

    expect(ids(filterCandidates("webhook", candidates))).toEqual(["TASK-013", "TASK-012"])
  })

  test("returns no match when a character is missing", () => {
    expect(filterCandidates("webhookz", CANDIDATES)).toEqual([])
  })
})

describe("TaskSearchDialog", () => {
  let destroyRenderer: (() => void) | undefined

  afterEach(() => {
    destroyRenderer?.()
    destroyRenderer = undefined
  })

  test("uses an opaque background so the board stays hidden behind it", async () => {
    const setup = await createTestRenderer({ width: 100, height: 30 })
    destroyRenderer = () => setup.renderer.destroy()

    const dialog = new TaskSearchDialog(setup.renderer)
    setup.renderer.root.add(dialog)
    void dialog.open(CANDIDATES)
    await setup.flush()

    expect(dialog.backgroundColor.a).toBe(1)
    const resultSpan = setup
      .captureSpans()
      .lines.flatMap((line) => line.spans)
      .find((span) => span.text.includes("TASK-001"))
    expect(resultSpan?.bg.a).toBeGreaterThan(0)
  })

  test("filters as the user types and jumps to the highlighted task with Enter", async () => {
    const setup = await createTestRenderer({ width: 100, height: 30 })
    destroyRenderer = () => setup.renderer.destroy()

    const dialog = new TaskSearchDialog(setup.renderer)
    setup.renderer.root.add(dialog)
    const selection = dialog.open(CANDIDATES)
    await setup.flush()

    await setup.mockInput.typeText("stripe")
    await setup.flush()
    expect(setup.captureCharFrame()).toContain("Implement Stripe webhook")
    expect(setup.captureCharFrame()).not.toContain("Add pagination to orders")

    dialog.handleKey({ name: "return" } as KeyEvent)
    await setup.flush()

    expect(await selection).toEqual({ repository: "/repos/shop", id: "TASK-002" })
    expect(dialog.visible).toBe(false)
  })

  test("moves through the matches with the arrow keys", async () => {
    const setup = await createTestRenderer({ width: 100, height: 30 })
    destroyRenderer = () => setup.renderer.destroy()

    const dialog = new TaskSearchDialog(setup.renderer)
    setup.renderer.root.add(dialog)
    const selection = dialog.open(CANDIDATES)
    await setup.flush()

    await setup.mockInput.typeText("bill")
    dialog.handleKey({ name: "down" } as KeyEvent)
    dialog.handleKey({ name: "return" } as KeyEvent)
    await setup.flush()

    expect(await selection).toEqual({ repository: "/repos/billing", id: "TASK-004" })
  })

  test("escape closes the dialog without choosing a task", async () => {
    const setup = await createTestRenderer({ width: 100, height: 30 })
    destroyRenderer = () => setup.renderer.destroy()

    const dialog = new TaskSearchDialog(setup.renderer)
    setup.renderer.root.add(dialog)
    const selection = dialog.open(CANDIDATES)
    await setup.flush()

    dialog.handleKey({ name: "escape" } as KeyEvent)
    await setup.flush()

    expect(await selection).toBeUndefined()
    expect(dialog.visible).toBe(false)
  })
})
