import { describe, expect, test } from "bun:test"
import { homedir } from "node:os"
import { join } from "node:path"
import { resolveLegacyStateDir, resolveStateDir } from "../src/config/config.ts"

describe("resolveStateDir", () => {
  test("uses the global Hester Mindr directory under the user's home", () => {
    const previous = process.env.HERDR_PLUGIN_STATE_DIR
    delete process.env.HERDR_PLUGIN_STATE_DIR
    try {
      expect(resolveStateDir()).toBe(join(homedir(), "hester-mindr"))
    } finally {
      if (previous === undefined) delete process.env.HERDR_PLUGIN_STATE_DIR
      else process.env.HERDR_PLUGIN_STATE_DIR = previous
    }
  })

  test("resolves the previous plugin state directory for migration", () => {
    const previous = process.env.HERDR_PLUGIN_STATE_DIR
    process.env.HERDR_PLUGIN_STATE_DIR = "/legacy/herdr/state"
    try {
      expect(resolveLegacyStateDir()).toBe("/legacy/herdr/state")
    } finally {
      if (previous === undefined) delete process.env.HERDR_PLUGIN_STATE_DIR
      else process.env.HERDR_PLUGIN_STATE_DIR = previous
    }
  })
})
