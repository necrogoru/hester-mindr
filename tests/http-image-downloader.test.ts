import { describe, expect, test } from "bun:test"
import { HttpImageDownloader } from "../src/infrastructure/images/http-image-downloader.ts"

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47])

function downloaderFor(response: Response): HttpImageDownloader {
  const fetchImpl = (async () => response) as unknown as typeof fetch
  return new HttpImageDownloader(fetchImpl)
}

describe("HttpImageDownloader", () => {
  test("returns downloaded bytes", async () => {
    const downloader = downloaderFor(new Response(PNG_BYTES))

    const image = await downloader.download("https://example.com/a.png", 1024)

    expect(image.bytes).toEqual(PNG_BYTES)
    expect(image.fileName).toBeUndefined()
  })

  test("reads a file name from content-disposition", async () => {
    const downloader = downloaderFor(
      new Response(PNG_BYTES, {
        headers: { "content-disposition": 'attachment; filename="design.png"' },
      }),
    )

    const image = await downloader.download("https://example.com/download", 1024)

    expect(image.fileName).toBe("design.png")
  })

  test("rejects failed HTTP responses", async () => {
    const downloader = downloaderFor(new Response("missing", { status: 404 }))

    await expect(
      downloader.download("https://example.com/a.png", 1024),
    ).rejects.toThrow("HTTP 404")
  })

  test("rejects images that exceed the byte budget", async () => {
    const big = new Uint8Array(32)
    const downloader = downloaderFor(new Response(big))

    await expect(
      downloader.download("https://example.com/a.png", 16),
    ).rejects.toThrow("larger than")
  })

  test("rejects declared content lengths over the budget before reading", async () => {
    const downloader = downloaderFor(
      new Response(PNG_BYTES, { headers: { "content-length": "4096" } }),
    )

    await expect(
      downloader.download("https://example.com/a.png", 16),
    ).rejects.toThrow("larger than")
  })
})
