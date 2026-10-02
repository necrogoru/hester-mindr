import { describe, expect, test } from "bun:test"
import {
  clipboardCommands,
  SystemClipboardClient,
} from "../src/infrastructure/clipboard/clipboard-client.ts"

describe("clipboardCommands", () => {
  test("uses the native clipboard command on macOS", () => {
    expect(clipboardCommands("darwin")).toEqual([["pbcopy"]])
  })

  test("provides Linux clipboard fallbacks", () => {
    expect(clipboardCommands("linux")).toEqual([
      ["wl-copy"],
      ["xclip", "-selection", "clipboard"],
      ["xsel", "--clipboard", "--input"],
    ])
  })

  test("returns no commands for unsupported platforms", () => {
    expect(clipboardCommands("freebsd")).toEqual([])
  })
})

describe("SystemClipboardClient", () => {
  test("tries commands until one succeeds", async () => {
    const calls: Array<{ command: string[]; text: string }> = []
    const client = new SystemClipboardClient("linux", async (command, text) => {
      calls.push({ command, text })
      return command[0] === "xclip"
    })

    expect(await client.copy("task description")).toBe(true)
    expect(calls).toEqual([
      { command: ["wl-copy"], text: "task description" },
      { command: ["xclip", "-selection", "clipboard"], text: "task description" },
    ])
  })

  test("returns false when no clipboard command is available", async () => {
    const client = new SystemClipboardClient("freebsd", async () => true)
    expect(await client.copy("text")).toBe(false)
  })
})
