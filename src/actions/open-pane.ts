import { resolvePluginRepositoryContext } from "../app/herdr-plugin-context.ts"

export type PluginPaneEntrypoint = "board" | "new-task"

export function buildPluginPaneOpenArgs(
  entrypoint: PluginPaneEntrypoint,
  rawContext: string | undefined,
  pluginRoot: string,
): string[] {
  const args = [
    "plugin",
    "pane",
    "open",
    "--plugin",
    "hester-mindr",
    "--entrypoint",
    entrypoint,
    "--focus",
    "--cwd",
    pluginRoot,
  ]
  const invocationDirectory = resolvePluginRepositoryContext(rawContext)
  if (invocationDirectory !== undefined) {
    args.push("--env", `HESTER_MINDR_INVOCATION_DIRECTORY=${invocationDirectory}`)
  }
  return args
}

async function run(): Promise<void> {
  const value = process.argv[2]
  if (value !== "board" && value !== "new-task") {
    process.stderr.write("Expected plugin pane entrypoint 'board' or 'new-task'.\n")
    process.exitCode = 2
    return
  }

  const herdrBin = process.env.HERDR_BIN_PATH ?? "herdr"
  const pluginRoot = process.env.HERDR_PLUGIN_ROOT ?? process.cwd()
  try {
    const proc = Bun.spawn(
      [
        herdrBin,
        ...buildPluginPaneOpenArgs(value, process.env.HERDR_PLUGIN_CONTEXT_JSON, pluginRoot),
      ],
      { stdout: "pipe", stderr: "pipe" },
    )
    const [stdout, stderr, exitCode] = await Promise.all([
      readStream(proc.stdout),
      readStream(proc.stderr),
      proc.exited,
    ])
    if (stdout !== "") process.stdout.write(stdout)
    if (stderr !== "") process.stderr.write(stderr)
    if (exitCode !== 0) process.exitCode = exitCode
  } catch (error) {
    process.stderr.write(`Unable to open Hester Mindr: ${errorMessage(error)}\n`)
    process.exitCode = 1
  }
}

async function readStream(stream: ReadableStream<Uint8Array> | undefined): Promise<string> {
  return stream === undefined ? "" : await new Response(stream).text()
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

if (import.meta.main) void run()
