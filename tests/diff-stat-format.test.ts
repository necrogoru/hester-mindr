import { describe, expect, test } from "bun:test"
import {
  diffBlocks,
  formatDiffDetails,
  formatDiffSummary,
} from "../src/ui/diff-stat-format.ts"

describe("diff stat format", () => {
  test("splits five blocks like GitHub, rounding each share down", () => {
    expect(diffBlocks(6196, 209)).toEqual({ added: 4, deleted: 0, neutral: 1 })
    expect(diffBlocks(10, 10)).toEqual({ added: 2, deleted: 2, neutral: 1 })
    expect(diffBlocks(0, 42)).toEqual({ added: 0, deleted: 5, neutral: 0 })
    expect(diffBlocks(3, 0)).toEqual({ added: 5, deleted: 0, neutral: 0 })
    expect(diffBlocks(0, 0)).toEqual({ added: 0, deleted: 0, neutral: 5 })
  })

  test("formats line counts with thousands separators", () => {
    expect(formatDiffSummary({ files: 9, newFiles: 2, insertions: 6196, deletions: 209 })).toBe(
      "+6,196 -209",
    )
  })

  test("describes files, new files, and the base branch for details", () => {
    expect(
      formatDiffDetails({
        files: 5,
        newFiles: 2,
        insertions: 1200,
        deletions: 34,
        baseBranch: "main",
      }),
    ).toBe("+1,200 -34 in 5 files (2 new) vs main")
    expect(
      formatDiffDetails({ files: 1, newFiles: 0, insertions: 1, deletions: 0, baseBranch: "develop" }),
    ).toBe("+1 -0 in 1 file vs develop")
  })
})
