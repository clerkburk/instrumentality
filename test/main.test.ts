/// <reference types="node" />
import * as v from "vitest"
import * as rd from "../src/main.ts"
import * as bs from "../src/base.ts"
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"




v.describe("Err", () => {
  v.it("creates instances of Err with the correct properties", () => {
    const error = new rd.Err("Something went wrong")

    v.expect(error).toBeInstanceOf(Error)
    v.expect(error).toBeInstanceOf(rd.Err)
    v.expect(error.name).toBe("Instrumentality-Road-Error")
    v.expect(error.message).toBe("Something went wrong")
  })
})



v.describe("err should do the EXACT same as the Err constructor", () => {
  v.it("creates instances of Err with the correct properties using the err function", () => {
    const error = rd.err("Something went wrong")

    v.expect(error).toBeInstanceOf(Error)
    v.expect(error).toBeInstanceOf(rd.Err)
    v.expect(error.name).toBe("Instrumentality-Road-Error")
    v.expect(error.message).toBe("Something went wrong")
  })
})

v.describe("file gibberish", () => {
  let dir: string
  let folder: rd.Folder

  v.beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "instrumentality-test-"))
    folder = rd.folder(dir, true)
  })

  v.afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true })
  })

  v.it.each([0, 150_000])("round-trips %i bytes across async and sync methods", async size => {
    const data = Buffer.alloc(size)
    for (let i = 0; i < size; i++) data[i] = i % 251
    const sourcePath = path.join(dir, "source")
    fs.writeFileSync(sourcePath, data)
    const source = rd.file(sourcePath, true)

    const asyncKey = await source.gibberishify(folder, "async.gib")
    const asyncFile = rd.file(path.join(dir, "async.gib"), true)
    const syncRestored = asyncFile.degibberishifySync(asyncKey, folder, "sync.out")
    v.expect(fs.readFileSync(syncRestored.isAt)).toEqual(data)
    v.expect(Buffer.from(await bs.degibberishify({
      encryptedData: fs.readFileSync(asyncFile.isAt),
      key: asyncKey,
    }))).toEqual(data)

    const syncKey = source.gibberishifySync(folder, "sync.gib")
    const syncFile = rd.file(path.join(dir, "sync.gib"), true)
    const asyncRestored = await syncFile.degibberishify(syncKey, folder, "async.out")
    v.expect(fs.readFileSync(asyncRestored.isAt)).toEqual(data)
  })

  v.it("rejects tampering and wrong keys without publishing plaintext", async () => {
    fs.writeFileSync(path.join(dir, "source"), Buffer.alloc(100_000, 7))
    const key = await rd.file(path.join(dir, "source"), true).gibberishify(folder, "data.gib")
    const encryptedPath = path.join(dir, "data.gib")
    const encrypted = rd.file(encryptedPath, true)
    await v.expect(encrypted.degibberishify(Buffer.alloc(32), folder, "wrong.out")).rejects.toThrow()
    v.expect(fs.existsSync(path.join(dir, "wrong.out"))).toBe(false)

    const data = fs.readFileSync(encryptedPath)
    data[20] = data[20]! ^ 1
    fs.writeFileSync(encryptedPath, data)
    v.expect(() => encrypted.degibberishifySync(key, folder, "tampered.out")).toThrow()
    v.expect(fs.existsSync(path.join(dir, "tampered.out"))).toBe(false)
    v.expect(fs.readdirSync(dir).filter(name => name.startsWith(".instrumentality-"))).toEqual([])
  })

  v.it("decrypts data produced by the base API", async () => {
    const data = Buffer.from("base encryption")
    const encrypted = await bs.gibberishify(data)
    const encryptedPath = path.join(dir, "base.gib")
    fs.writeFileSync(encryptedPath, encrypted.encryptedData)
    const result = await rd.file(encryptedPath, true).degibberishify(Buffer.from(encrypted.key), folder, "base.out")
    v.expect(fs.readFileSync(result.isAt)).toEqual(data)
  })

  v.it("rejects a source truncated while streaming without publishing output", async () => {
    const sourcePath = path.join(dir, "source")
    fs.writeFileSync(sourcePath, Buffer.alloc(100_000, 7))
    const read = fs.ReadStream.prototype._read
    const spy = v.vi.spyOn(fs.ReadStream.prototype, "_read").mockImplementation(function (this: fs.ReadStream, size: number) {
      spy.mockRestore()
      fs.truncateSync(sourcePath, 0)
      read.call(this, size)
    })
    try {
      await v.expect(rd.file(sourcePath, true).gibberishify(folder, "truncated.gib")).rejects.toThrow("Unexpected end of input file")
      v.expect(fs.existsSync(path.join(dir, "truncated.gib"))).toBe(false)
      v.expect(fs.readdirSync(dir).filter(name => name.startsWith(".instrumentality-"))).toEqual([])
    } finally { spy.mockRestore() }
  })

  v.it("rejects truncated inputs and preserves existing destinations", async () => {
    fs.writeFileSync(path.join(dir, "short.gib"), Buffer.alloc(27))
    const short = rd.file(path.join(dir, "short.gib"), true)
    await v.expect(short.degibberishify(Buffer.alloc(32), folder, "short.out")).rejects.toThrow()
    v.expect(() => short.degibberishifySync(Buffer.alloc(32), folder, "short-sync.out")).toThrow()
    fs.writeFileSync(path.join(dir, "existing.gib"), "unchanged")
    await v.expect(short.gibberishify(folder, "existing.gib")).rejects.toThrow()
    v.expect(fs.readFileSync(path.join(dir, "existing.gib"), "utf8")).toBe("unchanged")

    fs.writeFileSync(path.join(dir, "source"), "plaintext")
    const key = rd.file(path.join(dir, "source"), true).gibberishifySync(folder, "valid.gib")
    const encrypted = rd.file(path.join(dir, "valid.gib"), true)
    await v.expect(encrypted.degibberishify(key, folder, "existing.gib")).rejects.toThrow()
    v.expect(() => encrypted.degibberishifySync(key, folder, "existing.gib")).toThrow()
    v.expect(fs.readFileSync(path.join(dir, "existing.gib"), "utf8")).toBe("unchanged")
    v.expect(fs.readdirSync(dir).filter(name => name.startsWith(".instrumentality-"))).toEqual([])
  })
})



