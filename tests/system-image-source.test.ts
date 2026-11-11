import { describe, expect, test } from "bun:test"
import {
  ImagePickerUnavailableError,
} from "../src/app/task-image-service.ts"
import {
  clipboardImageCommands,
  filePickerCommands,
  SystemClipboardImageReader,
  SystemImageFilePicker,
  type ProcessResult,
  type ProcessRunner,
} from "../src/infrastructure/images/system-image-source.ts"

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47])

function result(overrides: Partial<ProcessResult> = {}): ProcessResult {
  return { code: 0, stdout: new Uint8Array(), stderr: "", ...overrides }
}

function runner(...results: ProcessResult[]): ProcessRunner & { calls: string[][] } {
  const calls: string[][] = []
  const run = (async (command: string[]) => {
    calls.push(command)
    return results.shift() ?? result({ code: 127, stderr: "not found" })
  }) as ProcessRunner & { calls: string[][] }
  run.calls = calls
  return run
}

describe("image source commands", () => {
  test("uses osascript for the macOS file picker", () => {
    expect(filePickerCommands("darwin")[0]?.[0]).toBe("osascript")
  })

  test("uses zenity and kdialog on Linux", () => {
    const commands = filePickerCommands("linux")
    expect(commands.map((command) => command[0])).toEqual(["zenity", "kdialog"])
  })

  test("offers wl-paste and xclip for Linux clipboard images", () => {
    const commands = clipboardImageCommands("linux")
    expect(commands.map((command) => command[0])).toEqual(["wl-paste", "xclip"])
  })

  test("uses osascript for the macOS clipboard", () => {
    expect(clipboardImageCommands("darwin")).toEqual([])
  })
})

describe("SystemImageFilePicker", () => {
  test("returns the selected path", async () => {
    const run = runner(result({ stdout: new TextEncoder().encode("/tmp/shot.png") }))
    const picker = new SystemImageFilePicker("linux", run)

    expect(await picker.pick()).toBe("/tmp/shot.png")
  })

  test("treats a cancelled dialog as no selection", async () => {
    const run = runner(result({ code: 1, stderr: "User canceled" }))
    const picker = new SystemImageFilePicker("linux", run)

    expect(await picker.pick()).toBeUndefined()
  })

  test("falls through to the next picker when the first is missing", async () => {
    const run = runner(
      result({ code: 127, stderr: "not found" }),
      result({ stdout: new TextEncoder().encode("/tmp/shot.png") }),
    )
    const picker = new SystemImageFilePicker("linux", run)

    expect(await picker.pick()).toBe("/tmp/shot.png")
    expect(run.calls.map((command) => command[0])).toEqual(["zenity", "kdialog"])
  })

  test("explains when the platform has no picker", async () => {
    const picker = new SystemImageFilePicker("win32", runner())

    await expect(picker.pick()).rejects.toBeInstanceOf(ImagePickerUnavailableError)
  })
})

describe("SystemClipboardImageReader", () => {
  test("returns image bytes from the first working clipboard command", async () => {
    const run = runner(result({ stdout: PNG_BYTES }))
    const reader = new SystemClipboardImageReader("linux", run)

    expect(await reader.read()).toEqual(PNG_BYTES)
    expect(run.calls[0]?.[0]).toBe("wl-paste")
  })

  test("returns undefined when no clipboard command finds an image", async () => {
    const run = runner(result({ code: 1 }), result({ code: 1 }))
    const reader = new SystemClipboardImageReader("linux", run)

    expect(await reader.read()).toBeUndefined()
  })

  test("returns undefined when every clipboard command is missing", async () => {
    const run = runner(result({ code: 127 }), result({ code: 127 }))
    const reader = new SystemClipboardImageReader("linux", run)

    expect(await reader.read()).toBeUndefined()
  })
})
