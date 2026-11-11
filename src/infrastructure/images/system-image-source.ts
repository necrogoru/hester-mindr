import { readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { randomUUID } from "node:crypto"
import {
  ImagePickerUnavailableError,
  type ClipboardImageReader,
  type ImageFilePicker,
} from "../../app/task-image-service.ts"

export interface ProcessResult {
  code: number
  stdout: Uint8Array
  stderr: string
}

export type ProcessRunner = (command: string[]) => Promise<ProcessResult>

export function clipboardImageCommands(platform: NodeJS.Platform): string[][] {
  if (platform !== "linux") return []
  return [
    ["wl-paste", "--type", "image/png", "--no-newline"],
    ["xclip", "-selection", "clipboard", "-t", "image/png", "-o"],
  ]
}

export function filePickerCommands(platform: NodeJS.Platform): string[][] {
  switch (platform) {
    case "darwin":
      return [["osascript", "-e", MACOS_FILE_PICKER_SCRIPT]]
    case "linux":
      return [
        [
          "zenity",
          "--file-selection",
          "--title=Choose an image",
          "--file-filter=Images | *.png *.jpg *.jpeg *.webp *.gif",
        ],
        ["kdialog", "--getopenfilename", ".", "Images (*.png *.jpg *.jpeg *.webp *.gif)"],
      ]
    default:
      return []
  }
}

const MACOS_FILE_PICKER_SCRIPT = [
  'set chosenFile to choose file with prompt "Choose an image" of type {"public.image"}',
  "return POSIX path of chosenFile",
].join("\n")

const MACOS_CLIPBOARD_SCRIPT = `
ObjC.import("AppKit");

function run(argv) {
  const target = argv[0];
  const pasteboard = $.NSPasteboard.generalPasteboard;
  const png = pasteboard.dataForType("public.png");
  if (!png.isNil()) {
    return png.writeToFileAtomically(target, true) ? "written" : "error";
  }
  const tiff = pasteboard.dataForType("public.tiff");
  if (tiff.isNil()) return "none";
  const image = $.NSImage.alloc.initWithData(tiff);
  const representation = $.NSBitmapImageRep.imageRepWithData(image.TIFFRepresentation);
  const converted = representation.representationUsingTypeProperties($.NSPNGFileType, $());
  if (converted.isNil()) return "error";
  return converted.writeToFileAtomically(target, true) ? "written" : "error";
}
`

export class SystemClipboardImageReader implements ClipboardImageReader {
  constructor(
    private readonly platform: NodeJS.Platform = process.platform,
    private readonly run: ProcessRunner = runProcess,
  ) {}

  async read(): Promise<Uint8Array | undefined> {
    if (this.platform === "darwin") return this.readMacClipboard()
    for (const command of clipboardImageCommands(this.platform)) {
      const result = await this.run(command)
      if (result.code === 127) continue
      if (result.code !== 0 || result.stdout.length === 0) return undefined
      return result.stdout
    }
    return undefined
  }

  private async readMacClipboard(): Promise<Uint8Array | undefined> {
    const target = join(tmpdir(), `hester-mindr-clipboard-${randomUUID()}.png`)
    try {
      const result = await this.run([
        "osascript",
        "-l",
        "JavaScript",
        "-e",
        MACOS_CLIPBOARD_SCRIPT,
        target,
      ])
      if (result.code !== 0) {
        throw new Error(`Could not read the clipboard image: ${result.stderr}`)
      }
      const outcome = new TextDecoder().decode(result.stdout).trim()
      if (outcome === "none") return undefined
      if (outcome !== "written") {
        throw new Error("Could not convert the clipboard image to PNG.")
      }
      return new Uint8Array(await readFile(target))
    } finally {
      await rm(target, { force: true })
    }
  }
}

export class SystemImageFilePicker implements ImageFilePicker {
  constructor(
    private readonly platform: NodeJS.Platform = process.platform,
    private readonly run: ProcessRunner = runProcess,
  ) {}

  async pick(): Promise<string | undefined> {
    const commands = filePickerCommands(this.platform)
    if (commands.length === 0) throw new ImagePickerUnavailableError()

    let available = false
    for (const command of commands) {
      const result = await this.run(command)
      if (result.code === 127) continue
      available = true
      if (result.code === 0) {
        const path = new TextDecoder().decode(result.stdout).trim()
        return path.length > 0 ? path : undefined
      }
      // Both dialogs exit 1 when the user cancels; other failures are real errors.
      if (result.code === 1) return undefined
      throw new Error(`Image picker failed: ${result.stderr.trim()}`)
    }

    if (!available) throw new ImagePickerUnavailableError()
    return undefined
  }
}

export async function runProcess(command: string[]): Promise<ProcessResult> {
  try {
    const process = Bun.spawn(command, {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    })
    const [stdout, stderr] = await Promise.all([
      new Response(process.stdout).arrayBuffer(),
      new Response(process.stderr).text(),
    ])
    return {
      code: await process.exited,
      stdout: new Uint8Array(stdout),
      stderr,
    }
  } catch (error) {
    return {
      code: 127,
      stdout: new Uint8Array(),
      stderr: error instanceof Error ? error.message : String(error),
    }
  }
}
