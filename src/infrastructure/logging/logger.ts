import { appendFileSync, mkdirSync } from "node:fs"
import { join } from "node:path"

export type LogFields = Record<string, unknown>

export interface Logger {
  info(operation: string, fields?: LogFields): void
  error(operation: string, fields?: LogFields, error?: unknown): void
}

export class JsonlLogger implements Logger {
  private readonly path: string

  constructor(logDirectory: string) {
    mkdirSync(logDirectory, { recursive: true })
    this.path = join(logDirectory, "hester-mindr.log")
  }

  info(operation: string, fields?: LogFields): void {
    this.write("info", operation, fields)
  }

  error(operation: string, fields?: LogFields, error?: unknown): void {
    this.write("error", operation, fields, error)
  }

  private write(level: "info" | "error", operation: string, fields?: LogFields, error?: unknown): void {
    const record: Record<string, unknown> = {
      timestamp: new Date().toISOString(),
      level,
      operation,
      ...(fields ?? {}),
    }
    if (error !== undefined) {
      record.error = error instanceof Error ? error.message : String(error)
    }
    try {
      appendFileSync(this.path, `${JSON.stringify(record)}\n`, "utf8")
    } catch {
      // Logging must never break the UI.
    }
  }
}

export class NullLogger implements Logger {
  info(_operation: string, _fields?: LogFields): void {}

  error(_operation: string, _fields?: LogFields, _error?: unknown): void {}
}
