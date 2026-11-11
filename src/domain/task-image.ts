export type TaskImageSource = "path" | "url" | "clipboard" | "picker"

export interface TaskImage {
  id: string
  fileName: string
  mimeType: string
  sizeBytes: number
  path: string
  source: TaskImageSource
  sourceRef?: string
  addedAt: string
}

export interface DetectedImageType {
  mimeType: "image/png" | "image/jpeg" | "image/gif" | "image/webp"
  extension: "png" | "jpg" | "gif" | "webp"
}

export const MAX_TASK_IMAGE_BYTES = 10 * 1024 * 1024
export const MAX_TASK_IMAGES = 10

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff]
const GIF_SIGNATURE = "GIF8"
const RIFF_SIGNATURE = "RIFF"
const WEBP_SIGNATURE = "WEBP"

export function detectImageType(bytes: Uint8Array): DetectedImageType | undefined {
  if (matchesBytes(bytes, PNG_SIGNATURE)) {
    return { mimeType: "image/png", extension: "png" }
  }
  if (matchesBytes(bytes, JPEG_SIGNATURE)) {
    return { mimeType: "image/jpeg", extension: "jpg" }
  }
  if (matchesAscii(bytes, 0, GIF_SIGNATURE)) {
    return { mimeType: "image/gif", extension: "gif" }
  }
  if (matchesAscii(bytes, 0, RIFF_SIGNATURE) && matchesAscii(bytes, 8, WEBP_SIGNATURE)) {
    return { mimeType: "image/webp", extension: "webp" }
  }
  return undefined
}

function matchesBytes(bytes: Uint8Array, signature: readonly number[]): boolean {
  if (bytes.length < signature.length) return false
  return signature.every((value, index) => bytes[index] === value)
}

function matchesAscii(bytes: Uint8Array, offset: number, signature: string): boolean {
  if (bytes.length < offset + signature.length) return false
  for (let index = 0; index < signature.length; index += 1) {
    if (bytes[offset + index] !== signature.charCodeAt(index)) return false
  }
  return true
}
