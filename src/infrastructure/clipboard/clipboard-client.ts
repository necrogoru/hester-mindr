export type ClipboardRunner = (command: string[], text: string) => Promise<boolean>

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

export interface ClipboardClient {
  copy(text: string): Promise<boolean>
}

export class SystemClipboardClient implements ClipboardClient {
  constructor(
    private readonly platform: NodeJS.Platform = process.platform,
    private readonly runCommand: ClipboardRunner = runClipboardCommand,
  ) {}

  async copy(text: string): Promise<boolean> {
    for (const command of clipboardCommands(this.platform)) {
      if (await this.runCommand(command, text)) return true
    }
    return false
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
