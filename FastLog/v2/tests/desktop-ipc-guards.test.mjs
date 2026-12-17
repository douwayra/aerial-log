import fs from "node:fs/promises"
import { createRequire } from "node:module"
import os from "node:os"
import path from "node:path"
import { describe, expect, it } from "vitest"

const require = createRequire(import.meta.url)
const {
  assertAmPath,
  assertTrustedSender,
  resolveBatchFile,
  scanBatchDirectory
} = require("../../../desktop/ipc-guards.cjs")

describe("Electron IPC security guards (ENF-10)", () => {
  it("allows only matching loopback origin and .am write targets", () => {
    expect(() => assertTrustedSender("http://127.0.0.1:8765/FastLog/v2/", "http://127.0.0.1:8765/")).not.toThrow()
    expect(() => assertTrustedSender("https://evil.example/", "http://127.0.0.1:8765/")).toThrow(/non autorisée/)
    expect(() => assertTrustedSender("http://127.0.0.1:9999/", "http://127.0.0.1:8765/")).toThrow(/non autorisée/)

    expect(() => assertAmPath("sub/flight.am")).not.toThrow()
    expect(() => assertAmPath("sub/flight.exe")).toThrow(/\.am/)
  })

  it("blocks unapproved roots and directory traversal outside the approved folder", () => {
    const root = path.resolve("C:/logs/batch")
    const approved = new Set([root])

    expect(() => resolveBatchFile("C:/other", "flight.bin", approved)).toThrow(/non autorisé/)
    expect(() => resolveBatchFile(root, "../secret.txt", approved)).toThrow(/refusé/)
    expect(() => resolveBatchFile(root, "nested/flight.am", approved)).not.toThrow()
  })

  it("recursively scans .bin files and matches sibling .prf and .am files", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "fastlog-ipc-"))
    try {
      await fs.mkdir(path.join(tmp, "sub"), { recursive: true })
      await fs.writeFile(path.join(tmp, "a.bin"), "1")
      await fs.writeFile(path.join(tmp, "a.prf"), "Drone ID : A")
      await fs.writeFile(path.join(tmp, "sub", "b.bin"), "2")
      await fs.writeFile(path.join(tmp, "sub", "b.am"), "existing")

      const items = await scanBatchDirectory(tmp)
      expect(items).toEqual(expect.arrayContaining([
        expect.objectContaining({ relativePath: "a.bin", hasPrf: true, hasAm: false }),
        expect.objectContaining({ relativePath: "sub/b.bin", hasPrf: false, hasAm: true })
      ]))
    } finally {
      await fs.rm(tmp, { recursive: true, force: true })
    }
  })
})
