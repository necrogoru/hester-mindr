import type { DownloadedImage, ImageDownloader } from "../../app/task-image-service.ts"

export class HttpImageDownloader implements ImageDownloader {
  constructor(
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly timeoutMs = 15_000,
  ) {}

  async download(url: string, maxBytes: number): Promise<DownloadedImage> {
    const response = await this.fetchImpl(url, {
      redirect: "follow",
      signal: AbortSignal.timeout(this.timeoutMs),
    })
    if (!response.ok) {
      throw new Error(`Image download failed with HTTP ${response.status}.`)
    }

    const declared = Number(response.headers.get("content-length"))
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new Error(`Image download is larger than ${Math.floor(maxBytes / 1024 / 1024)} MB.`)
    }

    const bytes = await readCapped(response, maxBytes)
    const fileName = fileNameFromDisposition(response.headers.get("content-disposition"))
    return fileName === undefined ? { bytes } : { bytes, fileName }
  }
}

async function readCapped(response: Response, maxBytes: number): Promise<Uint8Array> {
  if (response.body === null) {
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.length > maxBytes) throw tooLarge(maxBytes)
    return bytes
  }

  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.length
      if (total > maxBytes) {
        await reader.cancel()
        throw tooLarge(maxBytes)
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }

  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.length
  }
  return bytes
}

function tooLarge(maxBytes: number): Error {
  return new Error(`Image download is larger than ${Math.floor(maxBytes / 1024 / 1024)} MB.`)
}

function fileNameFromDisposition(header: string | null): string | undefined {
  if (header === null) return undefined
  const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(header)
  if (match?.[1] === undefined) return undefined
  try {
    return decodeURIComponent(match[1])
  } catch {
    return match[1]
  }
}
