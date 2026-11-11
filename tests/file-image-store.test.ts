import { afterEach, describe, expect, test } from "bun:test"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { FileImageStore } from "../src/infrastructure/images/file-image-store.ts"

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47])

let stateDir: string | undefined

afterEach(async () => {
  if (stateDir !== undefined) {
    await rm(stateDir, { recursive: true, force: true })
    stateDir = undefined
  }
})

async function makeStore(): Promise<FileImageStore> {
  stateDir = await mkdtemp(join(tmpdir(), "hester-store-"))
  return new FileImageStore(stateDir)
}

describe("FileImageStore", () => {
  test("writes attachments under the state directory", async () => {
    const store = await makeStore()

    const path = await store.saveBytes("/repo/shop", "TASK-001", "shot.png", PNG_BYTES)

    expect(path.startsWith(join(stateDir!, "attachments"))).toBe(true)
    expect(path.endsWith("/TASK-001/shot.png")).toBe(true)
    expect(new Uint8Array(await readFile(path))).toEqual(PNG_BYTES)
  })

  test("keeps attachment directories separate per repository", async () => {
    const store = await makeStore()

    const first = await store.saveBytes("/repo/shop", "TASK-001", "a.png", PNG_BYTES)
    const second = await store.saveBytes("/repo/api", "TASK-001", "a.png", PNG_BYTES)

    expect(first).not.toBe(second)
  })

  test("prunes files that are no longer referenced", async () => {
    const store = await makeStore()
    const keep = await store.saveBytes("/repo/shop", "TASK-001", "keep.png", PNG_BYTES)
    const drop = await store.saveBytes("/repo/shop", "TASK-001", "drop.png", PNG_BYTES)

    await store.prune("/repo/shop", "TASK-001", [keep])

    expect(await Bun.file(keep).exists()).toBe(true)
    expect(await Bun.file(drop).exists()).toBe(false)
  })

  test("removes the whole task attachment directory", async () => {
    const store = await makeStore()
    const path = await store.saveBytes("/repo/shop", "TASK-001", "shot.png", PNG_BYTES)

    await store.removeTask("/repo/shop", "TASK-001")

    expect(await Bun.file(path).exists()).toBe(false)
  })

  test("does not let file names or task ids escape the attachment directory", async () => {
    const store = await makeStore()

    const path = await store.saveBytes("/repo/shop", "../../TASK-001", "../../evil.png", PNG_BYTES)
    const taskDir = join(stateDir!, "attachments")

    expect(path.startsWith(taskDir)).toBe(true)
    expect(await Bun.file(path).exists()).toBe(true)
  })
})
