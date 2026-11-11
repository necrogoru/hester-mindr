import { describe, expect, test } from "bun:test"
import {
  detectImageType,
  MAX_TASK_IMAGE_BYTES,
  MAX_TASK_IMAGES,
} from "../src/domain/task-image.ts"

function bytes(...values: number[]): Uint8Array {
  return new Uint8Array(values)
}

describe("detectImageType", () => {
  test("detects PNG bytes", () => {
    const png = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00)
    expect(detectImageType(png)).toEqual({ mimeType: "image/png", extension: "png" })
  })

  test("detects JPEG bytes", () => {
    const jpeg = bytes(0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10)
    expect(detectImageType(jpeg)).toEqual({ mimeType: "image/jpeg", extension: "jpg" })
  })

  test("detects GIF bytes", () => {
    const gif = new TextEncoder().encode("GIF89a...")
    expect(detectImageType(gif)).toEqual({ mimeType: "image/gif", extension: "gif" })
  })

  test("detects WebP bytes", () => {
    const webp = new Uint8Array(12)
    webp.set(new TextEncoder().encode("RIFF"), 0)
    webp.set(new TextEncoder().encode("WEBP"), 8)
    expect(detectImageType(webp)).toEqual({ mimeType: "image/webp", extension: "webp" })
  })

  test("rejects content that is not a supported image", () => {
    expect(detectImageType(new TextEncoder().encode("hello world"))).toBeUndefined()
    expect(detectImageType(bytes(0x50, 0x4b, 0x03, 0x04))).toBeUndefined()
  })

  test("rejects truncated signatures", () => {
    expect(detectImageType(bytes(0x89, 0x50))).toBeUndefined()
    expect(detectImageType(new Uint8Array())).toBeUndefined()
  })

  test("defines a bounded attachment budget", () => {
    expect(MAX_TASK_IMAGES).toBeGreaterThan(1)
    expect(MAX_TASK_IMAGE_BYTES).toBe(10 * 1024 * 1024)
  })
})
