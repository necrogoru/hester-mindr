import { describe, expect, test } from "bun:test"
import {
  clipboardCommands,
  clipboardReadCommands,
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

describe("clipboardReadCommands", () => {
  test("uses pbpaste on macOS", () => {
    expect(clipboardReadCommands("darwin")).toEqual([["pbpaste"]])
  })

  test("provides Linux read fallbacks", () => {
    expect(clipboardReadCommands("linux")).toEqual([
      ["wl-paste", "--no-newline"],
      ["xclip", "-selection", "clipboard", "-o"],
      ["xsel", "--clipboard", "--output"],
    ])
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

  test("reads clipboard text through the first working command", async () => {
    const calls: string[][] = []
    const client = new SystemClipboardClient(
      "linux",
      async () => false,
      async (command) => {
        calls.push(command)
        return command[0] === "xclip" ? "/tmp/shot.png" : undefined
      },
    )

    expect(await client.readText()).toBe("/tmp/shot.png")
    expect(calls.map((command) => command[0])).toEqual(["wl-paste", "xclip"])
  })

  test("returns undefined when the clipboard has no readable text", async () => {
    const client = new SystemClipboardClient("linux", async () => false, async () => undefined)
    expect(await client.readText()).toBeUndefined()
  })
})
