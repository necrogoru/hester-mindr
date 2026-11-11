export type ClipboardRunner = (command: string[], text: string) => Promise<boolean>
export type ClipboardTextReader = (command: string[]) => Promise<string | undefined>

export function clipboardCommands(platform: NodeJS.Platform): string[][] {
  switch (platform) {
    case "darwin":
      return [["pbcopy"]]
    case "win32":
      return [["clip"]]
    case "linux":
      return [
        ["wl-copy"],
        ["xclip", "-selection", "clipboard"],
        ["xsel", "--clipboard", "--input"],
      ]
    default:
      return []
  }
}

export function clipboardReadCommands(platform: NodeJS.Platform): string[][] {
  switch (platform) {
    case "darwin":
      return [["pbpaste"]]
    case "win32":
      return [["powershell", "-NoProfile", "-Command", "Get-Clipboard"]]
    case "linux":
      return [
        ["wl-paste", "--no-newline"],
        ["xclip", "-selection", "clipboard", "-o"],
        ["xsel", "--clipboard", "--output"],
      ]
    default:
      return []
  }
}

export interface ClipboardClient {
  copy(text: string): Promise<boolean>
  readText?(): Promise<string | undefined>
}

export class SystemClipboardClient implements ClipboardClient {
  constructor(
    private readonly platform: NodeJS.Platform = process.platform,
    private readonly runCommand: ClipboardRunner = runClipboardCommand,
    private readonly readCommand: ClipboardTextReader = runClipboardReadCommand,
  ) {}

  async copy(text: string): Promise<boolean> {
    for (const command of clipboardCommands(this.platform)) {
      if (await this.runCommand(command, text)) return true
    }
    return false
  }

  async readText(): Promise<string | undefined> {
    for (const command of clipboardReadCommands(this.platform)) {
      const text = await this.readCommand(command)
      if (text !== undefined && text.length > 0) return text
    }
    return undefined
  }
}

async function runClipboardReadCommand(command: string[]): Promise<string | undefined> {
  try {
    const process = Bun.spawn(command, {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
    })
    const text = await new Response(process.stdout).text()
    return (await process.exited) === 0 ? text : undefined
  } catch {
    return undefined
  }
}

async function runClipboardCommand(command: string[], text: string): Promise<boolean> {
  try {
    const process = Bun.spawn(command, {
      stdin: Buffer.from(text, "utf8"),
      stdout: "ignore",
      stderr: "ignore",
    })
    return (await process.exited) === 0
  } catch {
    return false
  }
}
