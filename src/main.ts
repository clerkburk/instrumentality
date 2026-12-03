/// <reference types="node" />
import * as cr from "node:crypto"
import * as fs from "node:fs"; import { constants as fsc } from "node:fs"
import * as fp from "node:fs/promises"
import * as ph from "node:path"
import * as os from "node:os"
import { on } from "node:events"
import * as st from "node:stream"
import * as sp from "node:stream/promises"
import * as bs from "./base.ts"



/**
 * A map that keeps track of locked roads to prevent concurrent modifications.
 * 
 * @key The **absolute** and **normalized** (**resolved**) path of the road that is currently locked.
 * @value A promise that resolves when the lock on the road is released.
 * 
 * @remarks It's generally meant for read-only purposes. It's not advised to modify this map directly if there are built-in mechanisms that do the job for you as well.
 */
export const lockedRoads = new Map<string, Promise<void>>()



/**
 * The default path separator that is recognized/supported by this module.
 * 
 * \\ is intentionally not used as the default separator to maintain consistency across different operating systems. (Windows supports both \\ and /, but / is preferred here.)
 */
export const PH_SEP = '/' as const
export { PH_SEP as PATH_SEPARATOR }



/** Subclass of {@link bs.InsErr} that represents an error thrown from this specific module of the library */
export class Err extends bs.Err { override name = "Instrumentality-Road-Error" }
export { Err as RoadError, Err as RdErr }
/** Alias for the {@link Err} constructor. */
export const err = bs.factory(Err)
/** Represents the primitive/elementary road types in the file system that this module recognizes. */
export type Primitives = typeof File | typeof Folder | typeof BlockDevice | typeof CharacterDevice | typeof Symlink | typeof Fifo | typeof Socket
/** Constructor type for a subclass of {@link Road}. */
export type road_t<T extends Road> = new (...args_: ConstructorParameters<typeof Road>) => T



/**
 * Resolves the primitive road type based on the provided `statmode_` value.
 * 
 * @param statmode_ The mode value from a `fs.Stats` object, typically obtained from `stat.mode`.
 * @returns The corresponding primitive road type constructor (e.g., {@link File}, {@link Folder}, etc.).
 * @throws {Err} If the {@link statmode_} doesn't correspond to any recognized primitive road type.
 */
export function resolveStat(statmode_: number): Primitives {
  switch (statmode_ & fsc.S_IFMT) {
    case fsc.S_IFREG: return File
    case fsc.S_IFDIR: return Folder
    case fsc.S_IFBLK: return BlockDevice
    case fsc.S_IFCHR: return CharacterDevice
    case fsc.S_IFLNK: return Symlink
    case fsc.S_IFIFO: return Fifo
    case fsc.S_IFSOCK: return Socket
    default: throw err(`Unknown mode type ${statmode_} (statmode is most likely corrupted)`)
  }
}
export { resolveStat as resStat }

/**
 * Resolves the primitive road type based on the provided `fs.Dirent` object.
 * 
 * @param dirent_ The `fs.Dirent` object representing a directory entry.
 * @returns The corresponding primitive road type constructor (e.g., {@link File}, {@link Folder}, etc.).
 * @throws {Err} If the {@link dirent_} doesn't correspond to any recognized primitive road type.
 */
export function resolveDirent(dirent_: fs.Dirent): Primitives {
  // Order by likelihood: files/dicts are most common, followed by symbolic links
  if (dirent_.isFile()) return File
  if (dirent_.isDirectory()) return Folder
  if (dirent_.isSymbolicLink()) return Symlink
  if (dirent_.isBlockDevice()) return BlockDevice
  if (dirent_.isCharacterDevice()) return CharacterDevice
  if (dirent_.isFIFO()) return Fifo
  if (dirent_.isSocket()) return Socket
  throw err(`Unknown dirent type for ${dirent_.name}`)
}
export { resolveDirent as resDirent }



/**
 * Resolves a given path to an absolute path with normalized separators.
 * 
 * @param path_ Any path-like string that can be resolved to an absolute path.
 * @returns The absolute path with normalized separators.
 */
export function resolve(path_: string): string { return ph.resolve(path_).replace(/\\/g, PH_SEP) }
/**
 * Normalizes a given path without resolving it to an absolute path.
 * 
 * @param path_ Any path-like string that can be normalized.
 * @returns The normalized path with consistent separators.
 */
export function normalize(path_: string): string {
  return ph.normalize(path_).replace(/\\/g, PH_SEP)
}
/**
 * Remove a name's routing information, leaving only the base name along with its extension.
 * 
 * @param name The full path or name of the file or directory.
 * @returns The base name with its extension.
 */
export function nameify(name: string): string {
  return ph.basename(ph.normalize(name))
}


/**
 * Road is an OOP, pointer-like representation of an entry in the local file system. It wraps around the Node.js fs module and provides a more convenient access to it.
 * It's meant to help the user mentally model an entry and help them reason about it, as well as provide a more convenient API and guardrails for common operations.
 * 
 * @remarks This is by no means a one-to-one mapping of the underlying file system (after initialization).
 * It is more like a memory representation, similar to a pointer in low-level programming languages; other processes might mess with the underlying entry. There are methods to check for consistency, but they are not guaranteed to be foolproof.
 * But, let's be real, Road is most certainly superior to raw strings as paths.
 */
export abstract class Road {
  /** The absolute path to the entry that this Road instance represents.
   * @remarks Changing this value recklessly **WILL** lead to inconsistencies and unexpected behavior. */
  protected pointsTo: string
  /** The absolute path. */
  get isAt() { return this.pointsTo }

  // Quick accessors
  /** Name of the road without the path, excluding extensions. */
  get name() { return ph.basename(this.isAt, this.ext) }
  /** The file extension of the road's entry, including the leading dot. */
  get ext() { return ph.extname(this.isAt) }
  /** The file name with its extension. */
  get base() { return ph.basename(this.isAt) }
  /** The amount of path segments in the absolute path to the entry represented by this Road instance, minus one (i.e., the depth of the path in the file system hierarchy). */
  get depth() { return this.isAt.split(PH_SEP).length - 1 }
  /** Same as {@link isAt} but for compatibility with external APIs. */
  toString(): string { return this.isAt }
  /** Defines the custom tag for Object.prototype.toString */
  get [Symbol.toStringTag](): string { return this.constructor.name }

  /**
   * Creates a new instance of the Road class.
   * 
   * @param path_ Any path-like string that can be resolved to an absolute path.
   * @param typeCheck_ Check if the path corresponds to the expected type of road (e.g., file, folder, etc.) and throw an error if it doesn't. If false, no type checking will be performed.
   * @throws If {@link typeCheck_} is true and {@link checkSync} returns either false ({@link Err}) or throws an error.
   */
  constructor(path_: string, typeCheck_: boolean|0|1) {
    this.pointsTo = resolve(path_)
    if (typeCheck_ && !this.checkSync(true))
      throw err(`Type mismatch: '${this.isAt}'`)
  }

  /** @returns An instance of {@link Folder} representing the parent directory of the current road. */
  parent(): Folder { return folder(ph.dirname(this.isAt), false) }
  /** @returns An array of {@link Folder} instances representing all ancestor directories of the current road. */
  parents(): Folder[] {
    const ancestors: Folder[] = []
    let current: Folder = this.parent()
    let parent = current.parent()
    while (current.isAt !== parent.isAt) {
      ancestors.push(current)
      current = parent
      parent = current.parent()
    }
    return ancestors
  }

  /**
   * Watches the current entry for changes and resolves when the entry is changed.
   * 
   * @param abs_ An {@link AbortSignal} that stops the watching process when aborted.
   * @param cb_ An optional callback function that will be called when the entry is changed.
   * @returns The return value of the callback function, or null if no callback is provided.
   */
  async onChange<T>(abs_: AbortSignal, cb_?: () => T): Promise<T | null> {
    const watcher = fs.watch(this.isAt)
    try {
      for await (const _ of on(watcher, 'change', { signal: abs_ }))
        return await cb_?.() ?? null
      return null
    }
    finally { watcher.close() }
  }

  /** Confirms the validity of the current entry. */
  abstract check(throwOnError_: boolean): Promise<boolean>
  /** Sync version of {@link check}. */
  abstract checkSync(throwOnError_: boolean): boolean

  /** Type narrowing for {@link File} (similar to `instanceof` without unnecessary runtime checks). */
  isFile(): this is File { return false as const }
  /** Type narrowing for {@link Folder} (similar to `instanceof` without unnecessary runtime checks). */
  isFolder(): this is Folder { return false as const }
  /** Type narrowing for {@link Folder} (similar to `instanceof` without unnecessary runtime checks). */
  isDir(): this is Folder { return false as const }
  /** Type narrowing for {@link Symlink} (similar to `instanceof` without unnecessary runtime checks). */
  isSymbolicLink(): this is Symlink { return false as const }
  /** Type narrowing for {@link Symlink} (similar to `instanceof` without unnecessary runtime checks). */
  isSymlink(): this is Symlink { return false as const }
  /** Type narrowing for {@link RoadEdit} (similar to `instanceof` without unnecessary runtime checks). */
  isRoadEdit(): this is RoadEdit { return false as const }
  /** Type narrowing for {@link BlockDevice} (similar to `instanceof` without unnecessary runtime checks). */
  isBlockDevice(): this is BlockDevice { return false as const }
  /** Type narrowing for {@link CharacterDevice} (similar to `instanceof` without unnecessary runtime checks). */
  isCharacterDevice(): this is CharacterDevice { return false as const }
  /** Type narrowing for {@link Fifo} (similar to `instanceof` without unnecessary runtime checks). */
  isFifo(): this is Fifo { return false as const }
  /** Type narrowing for {@link Socket} (similar to `instanceof` without unnecessary runtime checks). */
  isSocket(): this is Socket { return false as const }
}


/**
 * Creates the appropriate subclass of {@link Road} based on the file mode of the specified path.
 *
 * @param path_ The path to follow.
 * @returns A new instance of {@link Road}.
 */
export async function road(path_: string) { return new (resolveStat((await fp.lstat(path_)).mode))(path_, false) }
/** Sync version of {@link road}. */
export function roadSync(path_: string) { return new (resolveStat((fs.lstatSync(path_).mode)))(path_, false) }



/** Abstract subclass of {@link Road} that represents a road type that can be natively modified. */
export abstract class RoadEdit extends Road {
  /** Are write operations allowed? */
  writable = true
  /** Are move operations allowed? */
  moveable = true
  /** Are delete operations allowed? */
  deletable = true
  /** Are copy operations allowed? */
  copyable = true
  /** Are rename operations allowed? */
  renameable = true
  /** Assert that write operations are allowed. */
  assertWrite(): void { if (!this.writable) throw err(`Road to '${this.isAt}' isn't writable.`) }
  /** Assert that move operations are allowed. */
  assertMove(): void { if (!this.moveable) throw err(`Road to '${this.isAt}' isn't moveable.`) }
  /** Assert that delete operations are allowed. */
  assertDelete(): void { if (!this.deletable) throw err(`Road to '${this.isAt}' isn't deletable.`) }
  /** Assert that copy operations are allowed. */
  assertCopy(): void { if (!this.copyable) throw err(`Road to '${this.isAt}' isn't copyable.`) }
  /** Assert that rename operations are allowed. */
  assertRename(): void { if (!this.renameable) throw err(`Road to '${this.isAt}' isn't renameable.`) }

  /**
   * Reserve a lock for the current road entry.
   *
   * @param allowConcurrent Whether to allow concurrent locks on the same road entry.
   * @returns An object containing the lock disposable and the previous lock promise, if any.
   * @throws {Err} If a lock is already held and concurrent locks are not allowed.
  */
  protected reserveLock(allowConcurrent: boolean): Disposable & { previous: Promise<void> | undefined } {
    const { promise, resolve } = Promise.withResolvers<void>()
    const isAt = this.isAt
    const previous = lockedRoads.get(this.isAt)
    if (!allowConcurrent && previous)
      throw err(`Road to '${this.isAt}' is already locked.`)
    lockedRoads.set(this.isAt, promise)
    return {
      [Symbol.dispose]: () => {
        resolve()
        if (lockedRoads.get(isAt) === promise)
          lockedRoads.delete(isAt)
      },
      previous
    }
  }
  /**
   * Acquire a lock for the current road entry, allowing concurrent locks.
   * 
   * @returns A disposable representing the acquired lock.
  */
  async lock(): Promise<Disposable> {
    const l = this.reserveLock(true)
    try { await l.previous } catch { null }
    return l
  }
  /**
   * Acquire a lock for the current road entry, disallowing concurrent locks.
   *
   * @throws If a lock is already held and concurrent locks are not allowed.
   */
  lockSync(): Disposable { return this.reserveLock(false) }

  /**
   * Provides a safe context in which to perform multiple operations (compatible with both async and sync usage).
   * 
   * @param cb_ A callback that receives an object containing wrapped versions of these methods.
   * @returns The result of the callback. If the provided callback returns a promise, the returned value can be awaited.
   */
  abstract duringLock<T>(cb_: never): Promise<T>
  /** Sync version of {@link duringLock}. */
  abstract duringLockSync<T>(cb_: never): T

  /** @returns The result of {@link fp.lstat} for the current entry. */
  lstat() { return fp.lstat(this.isAt) }
  /** @returns The result of {@link fs.lstatSync} for the current entry. */
  lstatSync() { return fs.lstatSync(this.isAt) }

  /** Get the size of the this entry in bytes. */
  abstract size(): Promise<number>
  /** Sync version of {@link size}. */
  abstract sizeSync(): number

  /** Unlocked implementation of {@link delete}. */
  async delete$(): Promise<void> {this.assertDelete(); await fp.rm(this.isAt, { recursive: true, force: true }) }
  /** Delete the current entry with recursive and force options. */
  async delete(): Promise<void> {
    using _ = await this.lock()
    await this.delete$()
  }
  /** Sync version of {@link delete$}. */
  deleteSync$(): void { this.assertDelete(); fs.rmSync(this.isAt, { recursive: true, force: true }) }
  /** Sync version of {@link delete}. */
  deleteSync(): void {
    using _ = this.lockSync()
    this.deleteSync$()
  }
  /**
   * Copy the current entry into the specified folder.
   * 
   * @param into_ The target folder where the current entry should be copied.
   * @returns The new entry representing the copied file or folder.
  */
  async copy(into_: Folder): Promise<this> {
    this.assertCopy()
    const newPath = into_.join(this.base)
    await fp.cp(this.isAt, newPath, { recursive: true, force: true })
    return new (this.constructor as new (p: string, tc: boolean|1|0) => this)(newPath, false)
  }
  /** Sync version of {@link copy}. */
  copySync(into_: Folder): this {
    this.assertCopy()
    const newPath = into_.join(this.base)
    fs.cpSync(this.isAt, newPath, { recursive: true, force: true })
    return new (this.constructor as new (p: string, tc: boolean|1|0) => this)(newPath, false)
  }
  /** Unlocked implementation of {@link move}. */
  async move$(into_: Folder): Promise<void> {
    this.assertMove()
    const newPath = into_.join(this.base)
    await fp.rename(this.isAt, newPath)
    this.pointsTo = newPath
  }
  /**
   * Move the current entry into the specified folder.
   *
   * @param into_ The target folder where the current entry should be moved.
   */
  async move(into_: Folder): Promise<void> {
    using _ = await this.lock()
    await this.move$(into_)
  }
  /** Sync version of {@link move$}. */
  moveSync$(into_: Folder): void {
    this.assertMove()
    const newPath = into_.join(this.base)
    fs.renameSync(this.isAt, newPath)
    this.pointsTo = newPath
  }
  /** Sync version of {@link move}. */
  moveSync(into_: Folder): void {
    using _ = this.lockSync()
    this.moveSync$(into_)
  }
  /** Unlocked implementation of {@link rename}. */
  async rename$(newName_: string): Promise<void> {
    this.assertRename()
    newName_ = nameify(newName_)
    if (newName_.includes('/') || newName_.includes('\\'))
      throw err('New name cannot contain path separators.')
    const newPath = this.parent().join(newName_)
    await fp.rename(this.isAt, newPath)
    this.pointsTo = newPath
  }
  /**
   * Renames the current entry to the specified new name.
   *
   * @param newName_ The new name for the current entry.
   * @throws {Err} If the new name contains path separators.
   */
  async rename(newName_: string): Promise<void> {
    using _ = await this.lock()
    await this.rename$(newName_)
  }
  /** Sync version of {@link rename$}. */
  renameSync$(newName_: string): void {
    this.assertRename()
    newName_ = nameify(newName_)
    if (newName_.includes('/') || newName_.includes('\\'))
      throw err('New name cannot contain path separators.')
    const newPath = this.parent().join(newName_)
    fs.renameSync(this.isAt, newPath)
    this.pointsTo = newPath
  }
  /** Sync version of {@link rename}. */
  renameSync(newName_: string): void {
    using _ = this.lockSync()
    this.renameSync$(newName_)
  }

  /** Always 'true'. */
  override isRoadEdit(): this is RoadEdit { return true as const }

  /**
   * Locks all mutation flags and permanently freezes this instance in memory against further property modifications.
   * 
   * @returns The read-only, frozen instance of the current object.
   * @remarks This is a pure in-memory operation and does NOT touch the filesystem.
   */
  freeze(): Readonly<this> {
    this.deletable = false
    this.moveable = false
    this.renameable = false
    this.copyable = false
    this.writable = false
    return Object.freeze(this)
  }
}



const GIBBERISH_TAG_LENGTH = 16
const GIBBERISH_MAX_BYTES = 2 ** 36 - 32
const GIBBERISH_BUFFER_SIZE = 64 * 1024


async function writeGibberishFile(source_: string, target_: string, key_: Buffer, decrypt_: boolean): Promise<void> {
  const source = await fp.open(source_, 'r')
  try {
    const size = (await source.stat()).size
    const dataSize = decrypt_ ? size - bs.AES_GCM_IV_LENGTH - GIBBERISH_TAG_LENGTH : size
    if (dataSize < 0 || dataSize > GIBBERISH_MAX_BYTES)
      throw err('Invalid or oversized AES-GCM file')

    async function readExactly(position_: number, length_: number): Promise<Buffer> {
      const buffer = Buffer.alloc(length_)
      let offset = 0
      while (offset < length_) {
        const { bytesRead } = await source.read(buffer, offset, length_ - offset, position_ + offset)
        if (bytesRead === 0) throw err('Unexpected end of input file')
        offset += bytesRead
      }
      return buffer
    }

    const iv = decrypt_ ? await readExactly(0, bs.AES_GCM_IV_LENGTH) : cr.randomBytes(bs.AES_GCM_IV_LENGTH)
    const cipher = decrypt_
      ? cr.createDecipheriv('aes-256-gcm', key_, iv)
      : cr.createCipheriv('aes-256-gcm', key_, iv)
    if (cipher instanceof cr.Decipheriv)
      cipher.setAuthTag(await readExactly(size - GIBBERISH_TAG_LENGTH, GIBBERISH_TAG_LENGTH))

    const tempDir = await fp.mkdtemp(ph.join(ph.dirname(target_), '.instrumentality-'))
    const tempPath = ph.join(tempDir, 'output')
    try {
      const output = await fp.open(tempPath, 'wx', 0o600)
      try {
        if (!decrypt_) await output.writeFile(iv)
        const start = decrypt_ ? bs.AES_GCM_IV_LENGTH : 0
        const input = dataSize === 0 ? undefined : source.createReadStream({
          start, end: start + dataSize - 1, highWaterMark: GIBBERISH_BUFFER_SIZE, autoClose: false,
        })
        const destination = output.createWriteStream({ autoClose: false })
        try {
          await sp.pipeline(input ?? st.Readable.from([]), cipher, destination)
          if (input && input.bytesRead !== dataSize) throw err('Unexpected end of input file')
          if (cipher instanceof cr.Cipheriv)
            await output.writeFile(cipher.getAuthTag())
        } finally {
          input?.destroy()
          destination.destroy()
        }
      } finally { await output.close() }
      await fp.link(tempPath, target_)
    } finally {
      await fp.rm(tempPath, { force: true })
      await fp.rmdir(tempDir)
    }
  } finally { await source.close() }
}


function writeGibberishFileSync(source_: string, target_: string, key_: Buffer, decrypt_: boolean): void {
  const source = fs.openSync(source_, 'r')
  try {
    const size = fs.fstatSync(source).size
    const dataSize = decrypt_ ? size - bs.AES_GCM_IV_LENGTH - GIBBERISH_TAG_LENGTH : size
    if (dataSize < 0 || dataSize > GIBBERISH_MAX_BYTES)
      throw err('Invalid or oversized AES-GCM file')

    function readExactly(position_: number, length_: number): Buffer {
      const buffer = Buffer.alloc(length_)
      let offset = 0
      while (offset < length_) {
        const bytesRead = fs.readSync(source, buffer, offset, length_ - offset, position_ + offset)
        if (bytesRead === 0) throw err('Unexpected end of input file')
        offset += bytesRead
      }
      return buffer
    }

    const iv = decrypt_ ? readExactly(0, bs.AES_GCM_IV_LENGTH) : cr.randomBytes(bs.AES_GCM_IV_LENGTH)
    const cipher = decrypt_
      ? cr.createDecipheriv('aes-256-gcm', key_, iv)
      : cr.createCipheriv('aes-256-gcm', key_, iv)
    if (cipher instanceof cr.Decipheriv)
      cipher.setAuthTag(readExactly(size - GIBBERISH_TAG_LENGTH, GIBBERISH_TAG_LENGTH))

    const tempDir = fs.mkdtempSync(ph.join(ph.dirname(target_), '.instrumentality-'))
    const tempPath = ph.join(tempDir, 'output')
    try {
      const output = fs.openSync(tempPath, 'wx', 0o600)
      try {
        if (!decrypt_) fs.writeFileSync(output, iv)
        let position = decrypt_ ? bs.AES_GCM_IV_LENGTH : 0
        let remaining = dataSize
        while (remaining > 0) {
          const chunk = readExactly(position, Math.min(remaining, GIBBERISH_BUFFER_SIZE))
          fs.writeFileSync(output, cipher.update(chunk))
          position += chunk.length
          remaining -= chunk.length
        }
        fs.writeFileSync(output, cipher.final())
        if (cipher instanceof cr.Cipheriv)
          fs.writeFileSync(output, cipher.getAuthTag())
      } finally { fs.closeSync(output) }
      fs.linkSync(tempPath, target_)
    } finally {
      fs.rmSync(tempPath, { force: true })
      fs.rmdirSync(tempDir)
    }
  } finally { fs.closeSync(source) }
}



/** File representation. */
export class File extends RoadEdit {
  /**
   * Creates a new file at the specified path if it does not already exist.
   * 
   * @param at_ The path at which to create the file.
   * @returns A promise that resolves to the newly created `File` instance.
   */
  static async mk(at_: string, data: string | Buffer = "") {
    await fp.writeFile(at_, data, { flag: 'wx' })
    return file(at_, true)
  }
  /** Synchronous version of {@link mk}. */
  static mkSync(at_: string, data: string | Buffer = "") {
    fs.writeFileSync(at_, data, { flag: 'wx' })
    return file(at_, true)
  }

  override async duringLock<T>(cb_: (self: {
    delete: File['delete$'],
    deleteSync: File['deleteSync$'],
    move: File['move$'],
    moveSync: File['moveSync$'],
    rename: File['rename$'],
    renameSync: File['renameSync$'],
    write: File['write$'],
    writeSync: File['writeSync$'],
  }) => Promise<T>) {
    using _ = await this.lock()
    return await cb_({
      delete: this.delete$.bind(this),
      deleteSync: this.deleteSync$.bind(this),
      move: this.move$.bind(this),
      moveSync: this.moveSync$.bind(this),
      rename: this.rename$.bind(this),
      renameSync: this.renameSync$.bind(this),
      write: this.write$.bind(this),
      writeSync: this.writeSync$.bind(this),
    })
  }
  override duringLockSync<T>(cb_: (self: {
    delete: File['delete$'],
    deleteSync: File['deleteSync$'],
    move: File['move$'],
    moveSync: File['moveSync$'],
    rename: File['rename$'],
    renameSync: File['renameSync$'],
    write: File['write$'],
    writeSync: File['writeSync$'],
  }) => T): T {
    using _ = this.lockSync()
    return cb_({
      delete: this.delete$.bind(this),
      deleteSync: this.deleteSync$.bind(this),
      move: this.move$.bind(this),
      moveSync: this.moveSync$.bind(this),
      rename: this.rename$.bind(this),
      renameSync: this.renameSync$.bind(this),
      write: this.write$.bind(this),
      writeSync: this.writeSync$.bind(this),
    })
  }

  /**
   * Reads the contents of the file.
   * 
   * @param options_ Optional parameters for reading the file, such as encoding.
   * @returns A promise that resolves to the contents of the file as a `Buffer` or `string`, depending on the specified encoding.
   */
  async read(): Promise<Buffer>
  async read(options_: Parameters<typeof fp.readFile>[1]): Promise<string>
  async read(options_?: Parameters<typeof fp.readFile>[1]): Promise<Buffer | string> {
    return await fp.readFile(this.isAt, options_!)
  }
  /** Sync version of {@link read}. */
  readSync(): Buffer
  readSync(options_: Parameters<typeof fs.readFileSync>[1]): string
  readSync(options_?: Parameters<typeof fs.readFileSync>[1]): Buffer | string {
    return fs.readFileSync(this.isAt, options_!)
  }

  /**
   * Reads a portion of the file starting from the specified offset.
   * 
   * @param offset_ The starting position in the file.
   * @param length_ The number of bytes to read.
   * @returns A promise that resolves to a `Buffer` containing the read data.
   */
  async readFrom(offset_: number, length_: number): Promise<Buffer> {
    const fd = await fs.promises.open(this.isAt, 'r')
    try {
      const buffer = Buffer.alloc(length_)
      const { bytesRead } = await fd.read(buffer, 0, length_, offset_)
      return buffer.subarray(0, bytesRead)
    }
    finally { await fd.close() }
  }
  /** Sync version of {@link readFrom}. */
  readFromSync(offset_: number, length_: number): Buffer {
    const fd = fs.openSync(this.isAt, 'r')
    try {
      const buffer = Buffer.alloc(length_)
      const bytesRead = fs.readSync(fd, buffer, 0, length_, offset_)
      return buffer.subarray(0, bytesRead)
    }
    finally { fs.closeSync(fd) }
  }

  /**
   * Asynchronously iterates over the file's contents in chunks as `Buffer` objects.
   * 
   * @param options_ Optional parameters for creating the read stream, excluding encoding.
   * @returns An async generator yielding `Buffer` chunks of the file's contents.
   */
  async *itBuff(options_?: Exclude<Parameters<typeof fs.createReadStream>[1], BufferEncoding> & {encoding?:never}): AsyncGenerator<Buffer> {
    const stream = fs.createReadStream(this.isAt, { ...options_ })
    try {
      for await (const chunk of stream)
        yield chunk
    }
    finally { stream.destroy() }
  }
  /**
   * Synchronously iterates over the file's contents in chunks as `Buffer` objects.
   * 
   * @param chunkSize_ The size of each chunk to read. Defaults to 64 KB.
   * @param flags_ Flags for opening the file. Defaults to 'r' (read).
   * @param mode_ Optional file mode.
   * @returns A generator yielding `Buffer` chunks of the file's contents.
   */
  *itBuffSync(chunkSize_: number = 64 * 1024, flags_: string | number = 'r', mode_?: fs.Mode): Generator<Buffer> {
    const fd = fs.openSync(this.isAt, flags_, mode_)
    try {
      const buffer = Buffer.alloc(chunkSize_)
      let bytesRead: number
      do {
        bytesRead = fs.readSync(fd, buffer, 0, chunkSize_, null)
        if (bytesRead > 0)
          yield Buffer.from(buffer.subarray(0, bytesRead))
      } while (bytesRead > 0)
    }
    finally { fs.closeSync(fd) }
  }

  /**
   * Compares the contents of this file with another file.
   * 
   * @param other_ The other file to compare with.
   * @returns `true` if the files have the same contents, `false` otherwise.
   */
  async sameAs(other_: File): Promise<boolean> {
    if (this.isAt === other_.isAt) return true
    const [s1, s2] = await Promise.all([this.size(), other_.size()])
    if (s1 !== s2) return false
    if (s1 === 0) return true
    const iter1 = this.itBuff()
    const iter2 = other_.itBuff()
    try {
      while (true) {
        const [a, b] = await Promise.all([iter1.next(), iter2.next()])
        if (a.done && b.done) return true
        if (a.done !== b.done) return false
        if (!a.value.equals(b.value)) return false
      }
    }
    finally { await Promise.all([iter1.return?.(undefined), iter2.return?.(undefined)]) }
  }
  /** Sync version of {@link sameAs}. */
  sameAsSync(other_: File): boolean {
    if (this.isAt === other_.isAt) return true
    const [s1, s2] = [this.sizeSync(), other_.sizeSync()]
    if (s1 !== s2) return false
    if (s1 === 0) return true
    const iter1 = this.itBuffSync()
    const iter2 = other_.itBuffSync()
    try {
      while (true) {
        const a = iter1.next()
        const b = iter2.next()
        if (a.done && b.done) return true
        if (a.done !== b.done) return false
        if (!a.value!.equals(b.value!)) return false
      }
    }
    finally {
      try { iter1.return?.(undefined) } catch { null }
      try { iter2.return?.(undefined) } catch { null }
    }
  }

  /**
   * Computes the hash of the file's contents.
   * 
   * @param algorithm_ The hash algorithm to use. Defaults to 'sha256'.
   * @param options_ Optional hash options.
   * @param encoding_ Optional encoding for the resulting hash. If not provided, a `Buffer` is returned.
   * @returns The computed hash as a `Buffer` or a string, depending on the encoding.
   */
  async hash(algorithm_?: string, options_?: cr.HashOptions): Promise<Buffer>
  async hash(algorithm_?: string, options_?: cr.HashOptions, encoding_?: Parameters<typeof cr.Hash.prototype.digest>[0]): Promise<string>
  async hash(algorithm_ = "sha256", options_?: cr.HashOptions, encoding_?: Parameters<typeof cr.Hash.prototype.digest>[0]): Promise<Buffer | string> {
    const hash = cr.createHash(algorithm_, options_)
    for await (const chunk of this.itBuff())
      hash.update(chunk)
    return encoding_ ? hash.digest(encoding_) : hash.digest()
  }
  /** Sync version of {@link hash}. */
  hashSync(algorithm_?: string, options_?: cr.HashOptions): Buffer
  hashSync(algorithm_?: string, options_?: cr.HashOptions, encoding_?: Parameters<typeof cr.Hash.prototype.digest>[0]): string
  hashSync(algorithm_ = "sha256", options_?: cr.HashOptions, encoding_?: Parameters<typeof cr.Hash.prototype.digest>[0]): Buffer | string {
    const hash = cr.createHash(algorithm_, options_)
    for (const chunk of this.itBuffSync())
      hash.update(chunk)
    return encoding_ ? hash.digest(encoding_) : hash.digest()
  }

  /**
   * Encrypts the file incrementally using AES-256-GCM. The output contains the IV, ciphertext, and authentication tag.
   *
   * @param into_ The folder where the encrypted output should be stored.
   * @param name_ Optional name for the encrypted output file. Defaults to the source name without its extension followed by `.gib`.
   * @returns The key used for encryption; store it separately from the output.
   * @remarks The destination must not exist. The destination filesystem must support hard links.
   */
  async gibberishify(into_: Folder, name_ = `${this.name}.gib`): Promise<Buffer> {
    into_.assertWrite()
    const key = cr.randomBytes(bs.AES_GCM_KEY_LENGTH)
    await writeGibberishFile(this.isAt, into_.join(nameify(name_)), key, false)
    return key
  }
  /** Sync version of {@link gibberishify}. */
  gibberishifySync(into_: Folder, name_ = `${this.name}.gib`): Buffer {
    into_.assertWrite()
    const key = cr.randomBytes(bs.AES_GCM_KEY_LENGTH)
    writeGibberishFileSync(this.isAt, into_.join(nameify(name_)), key, false)
    return key
  }
  /**
   * Decrypts a file that was previously encrypted using {@link gibberishify} or {@link gibberishifySync} and writes the decrypted content to a specified output file.
   *
   * @param key_ The AES-GCM key used for decryption.
   * @param into_ The folder where the decrypted output should be stored.
   * @param name_ Optional name for the decrypted output file. Defaults to the source name without its extension followed by `.dec`.
   * @returns A promise that resolves to the decrypted output file.
   * @remarks The destination must not exist. Plaintext is temporarily stored in the destination directory and is published only after authentication succeeds.
   * Ensure the destination directory's permissions or ACLs protect temporary plaintext. The filesystem must support hard links.
   */
  async degibberishify(key_: Buffer, into_: Folder, name_ = `${this.name}.dec`): Promise<File> {
    into_.assertWrite()
    const target = into_.join(nameify(name_))
    await writeGibberishFile(this.isAt, target, key_, true)
    return file(target, false)
  }
  /** Sync version of {@link degibberishify}. */
  degibberishifySync(key_: Buffer, into_: Folder, name_ = `${this.name}.dec`): File {
    into_.assertWrite()
    const target = into_.join(nameify(name_))
    writeGibberishFileSync(this.isAt, target, key_, true)
    return file(target, false)
  }

  override async size(): Promise<number> { return (await this.lstat()).size }
  override sizeSync(): number { return this.lstatSync().size }

  /** Unlocked implementation of {@link writeAtomic}. */
  async writeAtomic$(data_: Buffer | string, options_?: fs.WriteFileOptions) {
    this.assertWrite()
    await this.parent().borrow(File, t => t.duringLock(async s => {
      await s.write(data_, options_)
      await fp.rename(t.isAt, this.isAt) // using methods on `t` would update its location, thus deleting the original in the process
    }))
  }
  /**
   * Writes data to the file atomically by first writing to a temporary file (within the same Folder) and then renaming it to the target file.
   * 
   * @param data_ The data to write.
   * @param options_ Optional write options.
   */
  async writeAtomic(data_: Buffer | string, options_?: fs.WriteFileOptions) {
    using _ = await this.lock()
    await this.writeAtomic$(data_, options_)
  }
  /** Unlocked implementation of {@link writeAtomicSync}. */
  writeAtomicSync$(data_: Buffer | string, options_?: fs.WriteFileOptions) {
    this.assertWrite()
    this.parent().borrowSync(File, t => t.duringLockSync(s => {
      s.writeSync(data_, options_)
      fs.renameSync(t.isAt, this.isAt) // using methods on `t` would update its location, thus deleting the original in the process
    }))
  }
  /** Sync version of {@link writeAtomic}. */
  writeAtomicSync(data_: Buffer | string, options_?: fs.WriteFileOptions) {
    using _ = this.lockSync()
    this.writeAtomicSync$(data_, options_)
  }

  /** Unlocked implementation of {@link write}. */
  protected async write$(data_: Buffer | string, options_?: fs.WriteFileOptions) { this.assertWrite(); await fp.writeFile(this.isAt, data_, options_) }
  /**
   * Writes data to the file.
   * 
   * @param data_ The data to write.
   * @param options_ Optional write options.
   */
  async write(data_: Buffer | string, options_?: fs.WriteFileOptions) {
    using _ = await this.lock()
    await this.write$(data_, options_)
  }
  /** Sync version of {@link write$}. */
  protected writeSync$(data_: Buffer | string, options_?: fs.WriteFileOptions) { this.assertWrite(); fs.writeFileSync(this.isAt, data_, options_) }
  /** Sync version of {@link write}. */
  writeSync(data_: Buffer | string, options_?: fs.WriteFileOptions) {
    using _ = this.lockSync()
    this.writeSync$(data_, options_)
  }
  /** Unlocked implementation of {@link writePast}. */
  async writePast$(offset_: number, data_: Buffer | string) {
    this.assertWrite()
    const fd = await fp.open(this.isAt, 'r+')
    try {
      const buf = typeof data_ === 'string' ? Buffer.from(data_) : data_
      await fd.write(buf, 0, buf.length, offset_)
    } finally { await fd.close() }
  }
  /**
   * Writes data to the file at the specified offset.
   * 
   * @param offset_ The offset at which to start writing.
   * @param data_ The data to write.
   */
  async writePast(offset_: number, data_: Buffer | string) {
    using _ = await this.lock()
    await this.writePast$(offset_, data_)
  }
  /** Sync version of {@link writePast$}. */
  protected writePastSync$(offset_: number, data_: Buffer | string) {
    this.assertWrite()
    const fd = fs.openSync(this.isAt, 'r+')
    try {
      const buf = typeof data_ === 'string' ? Buffer.from(data_) : data_
      fs.writeSync(fd, buf, 0, buf.length, offset_)
    } finally { fs.closeSync(fd) }
  }
  /** Sync version of {@link writePast}. */
  writePastSync(offset_: number, data_: Buffer | string) {
    using _ = this.lockSync()
    this.writePastSync$(offset_, data_)
  }
  /** Unlocked implementation of {@link truncWritePast}. */
  protected async truncWritePast$(offset_: number, data_: Buffer | string) {
    this.assertWrite()
    const fd = await fp.open(this.isAt, 'r+')
    try {
      const buf = typeof data_ === 'string' ? Buffer.from(data_) : data_
      await fd.write(buf, 0, buf.length, offset_)
      await fd.truncate(offset_ + buf.length)
    } finally { await fd.close() }
  }
  /**
   * Writes data to the file at the specified offset and then truncates the file to the new length.
   * 
   * @param offset_ The offset at which to start writing.
   * @param data_ The data to write.
   */
  async truncWritePast(offset_: number, data_: Buffer | string) {
    using _ = await this.lock()
    await this.truncWritePast$(offset_, data_)
  }
  /** Unlocked implementation of {@link truncWritePastSync}. */
  protected truncWritePastSync$(offset_: number, data_: Buffer | string) {
    this.assertWrite()
    const fd = fs.openSync(this.isAt, 'r+')
    try {
      const buf = typeof data_ === 'string' ? Buffer.from(data_) : data_
      fs.writeSync(fd, buf, 0, buf.length, offset_)
      fs.truncateSync(this.isAt, offset_ + buf.length)
    } finally { fs.closeSync(fd) }
  }

  /** Sync version of {@link truncWritePast}. */
  truncWritePastSync(offset_: number, data_: Buffer | string) {
    using _ = this.lockSync()
    this.truncWritePastSync$(offset_, data_)
  }
  /** Unlocked implementation of {@link append}. */
  async append$(data_: Buffer | string) {
    this.assertWrite()
    const fd = await fp.open(this.isAt, 'a')
    try {
      const buf = typeof data_ === 'string' ? Buffer.from(data_) : data_
      await fd.write(buf, 0, buf.length, null)
    } finally { await fd.close() }
  }
  async append(data_: Buffer | string,) {
    using _ = await this.lock()
    await this.append$(data_)
  }
  /** Unlocked implementation of {@link appendSync}. */
  appendSync$(data_: Buffer | string, options_?: fs.WriteFileOptions) {
    this.assertWrite()
    fs.appendFileSync(this.isAt, data_, options_)
  }
  /** Sync version of {@link append}. */
  appendSync(data_: Buffer | string, options_?: fs.WriteFileOptions) {
    using _ = this.lockSync()
    this.appendSync$(data_, options_)
  }

  override async check(throwOnError_: boolean): Promise<boolean> { try { return (await this.lstat()).isFile() } catch (e) { if (throwOnError_) throw e; return false } }
  override checkSync(throwOnError_: boolean): boolean { try { return this.lstatSync().isFile() } catch (e) { if (throwOnError_) throw e; return false } }

  /** Always 'true'. */
  override isFile(): this is File { return true as const }
}


/** Alias for the {@link File.mk} function. */
export async function mkFile(...args: Parameters<typeof File.mk>): Promise<File> { return File.mk(...args) }
/** Alias for the {@link File.mkSync} function. */
export function mkFileSync(...args: Parameters<typeof File.mkSync>): File { return File.mkSync(...args) }
/** Alias for the {@link File} constructor. */
export const file = bs.factory(File)



/** Helper type for filtering {@link Road} instances. */
export type filter_t<T extends Road> = ((found: Road) => found is T)



/** Folder/directory representation. */
export class Folder extends RoadEdit {
  /**
   * Creates a new folder at the specified path if it does not already exist.
   * 
   * @param at_ The path where the folder should be created.
   * @returns A new {@link Folder} instance representing the created folder.
  */
  static async mk(at_: string) {
    await fp.mkdir(at_, { recursive: true })
    return folder(at_, true)
  }
  /** Sync version of {@link Folder.mk}. */
  static mkSync(at_: string) {
    fs.mkdirSync(at_, { recursive: true })
    return folder(at_, true)
  }

  override async size(): Promise<number> {
    let total = 0
    for await (const entry of this.it(r=>r.isRoadEdit()))
      total += await entry.size()
    return total
  }
  override sizeSync(): number {
    let total = 0
    for (const entry of this.itSync(r=>r.isRoadEdit()))
      total += entry.sizeSync()
    return total
  }

  override async duringLock<T>(cb_: (self: {
    delete: Folder['delete$'],
    deleteSync: Folder['deleteSync$'],
    move: Folder['move$'],
    moveSync: Folder['moveSync$'],
    rename: Folder['rename$'],
    renameSync: Folder['renameSync$'],
  }) => Promise<T>): Promise<T> {
    using _ = await this.lock()
    return await cb_({
      delete: this.delete$.bind(this),
      deleteSync: this.deleteSync$.bind(this),
      move: this.move$.bind(this),
      moveSync: this.moveSync$.bind(this),
      rename: this.rename$.bind(this),
      renameSync: this.renameSync$.bind(this),
    })
  }
  override duringLockSync<T>(cb_: (self: {
    delete: Folder['delete$'],
    deleteSync: Folder['deleteSync$'],
    move: Folder['move$'],
    moveSync: Folder['moveSync$'],
    rename: Folder['rename$'],
    renameSync: Folder['renameSync$'],
  }) => T): T {
    using _ = this.lockSync()
    return cb_({
      delete: this.delete$.bind(this),
      deleteSync: this.deleteSync$.bind(this),
      move: this.move$.bind(this),
      moveSync: this.moveSync$.bind(this),
      rename: this.rename$.bind(this),
      renameSync: this.renameSync$.bind(this),
    })
  }

  /**
   * Joins the current folder path with the specified subpaths.
   * 
   * @param paths_ The subpaths to join with the current folder path.
   * @returns a string representing the joined path.
   */
  join(...paths_: string[]) { return resolve(ph.join(this.isAt, ...paths_)) }

  /**
   * Iterates over the folder's entries, optionally filtered by the provided filter function.
   *
   * @param filter_ An optional filter function to select specific entries.
   * @returns An async iterable of the folder's entries, filtered if a filter function is provided.
   * @example
   * ```ts
   * for await (const f of dir.it(r=>r.isFile()))
   *   f.write(...) // type is inferred as File
   * ```
   */
  it(): AsyncIterable<Road>
  it<T extends Road>(filter_: filter_t<T>): AsyncIterable<T>
  async *it<T extends Road>(filter_?: filter_t<T>): AsyncIterable<Road> | AsyncIterable<T> {
    for (const entry of await fp.readdir(this.isAt, { withFileTypes: true })) {
      const road = new (resolveDirent(entry))(this.join(entry.name), false)
      if (!filter_ || filter_(road))
        yield road
    }
  }
  /** Sync version of {@link it} */
  itSync(): Iterable<Road>
  itSync<T extends Road>(filter_: filter_t<T>): Iterable<T>
  *itSync<T extends Road>(filter_?: filter_t<T>): Iterable<Road> | Iterable<T> {
    for (const entry of fs.readdirSync(this.isAt, { withFileTypes: true })) {
      const road = new (resolveDirent(entry))(this.join(entry.name), false)
      if (!filter_ || filter_(road))
        yield road
    }
  }

  /**
   * Lists the folder's entries as an array, optionally filtered by the provided filter function.
   *
   * @param filter_ An optional filter function to select specific entries.
   * @returns A promise that resolves to an array of the folder's entries, filtered if a filter function is provided.
   * @example
   * ```ts
   * const files = await dir.list(r => r.isFile())
   * files.forEach(f=>f.write(...)) // type is inferred as File
   * ```
   */
  async list(): Promise<Road[]>
  async list<T extends Road>(filter_: filter_t<T>): Promise<T[]>
  async list<T extends Road>(filter_?: filter_t<T>): Promise<Road[] | T[]> {
    const entries = (await fp.readdir(this.isAt, { withFileTypes: true })).map(e => new (resolveDirent(e))(this.join(e.name), false))
    return filter_ ? entries.filter(entry => filter_(entry)) : entries
  }
  /** Sync version of {@link list} */
  listSync(): Road[]
  listSync<T extends Road>(filter_: filter_t<T>): T[]
  listSync<T extends Road>(filter_?: filter_t<T>): Road[] | T[] {
    const entries = fs.readdirSync(this.isAt, { withFileTypes: true }).map(e => new (resolveDirent(e))(this.join(e.name), false))
    return filter_ ? entries.filter(entry => filter_(entry)) : entries
  }

  /**
   * Recursively walks through the folder's entries, optionally filtered by the provided filter function.
   *
   * @param filter_ An optional filter function to select specific entries.
   * @returns An async iterable of the folder's entries, filtered if a filter function is provided.
   * @remarks An iterator instead of an array is used to ensure efficient memory usage when dealing with large folder structures.
   */
  walk(): AsyncIterable<Road>
  walk<T extends Road>(filter_: filter_t<T>): AsyncIterable<T>
  walk(filter_: (r: Road) => boolean): AsyncIterable<Road>
  async *walk<T extends Road>(filter_?: filter_t<T> | ((r: Road) => boolean)): AsyncIterable<T> | AsyncIterable<Road> {
    for await (const entry of this.it()) {
      if (!filter_ || filter_(entry))
        yield entry
      if (entry.isDir())
        yield* entry.walk(filter_!)
    }
  }
  /** Sync version of {@link walk} */
  walkSync(): Iterable<Road>
  walkSync<T extends Road>(filter_: filter_t<T>): Iterable<T>
  walkSync(filter_: (r: Road) => boolean): Iterable<Road>
  *walkSync<T extends Road>(filter_?: filter_t<T> | ((r: Road) => boolean)): Iterable<T> | Iterable<Road> {
    for (const entry of this.itSync()) {
      if (!filter_ || filter_(entry))
        yield entry
      if (entry.isDir())
        yield* entry.walkSync(filter_!)
    }
  }

  /**
   * Finds an entry by its name within the folder, optionally filtered by the provided filter function.
   *
   * @param name_ The name of the entry to find.
   * @param filter_ An optional filter function to select the specific entry.
   * @returns A promise that resolves to the found entry if it exists and passes the filter, or `null` otherwise.
   */
  async find(name_: string): Promise<Road | null>
  async find<T extends Road>(name_: string, filter_: filter_t<T>): Promise<T | null>
  async find<T extends Road>(name_: string, filter_?: filter_t<T>): Promise<Road | T | null> {
    name_ = nameify(name_)
    try {
      const found = await road(this.join(name_))
      if (!filter_ || filter_(found))
        return found
      return null
    } catch { return null }
  }
  /** Sync version of {@link find} */
  findSync(name_: string): Road | null
  findSync<T extends Road>(name_: string, filter_: filter_t<T>): T | null
  findSync<T extends Road>(name_: string, filter_?: filter_t<T>): Road | T | null {
    name_ = nameify(name_)
    try {
      const found = roadSync(this.join(name_))
      if (!filter_ || filter_(found))
        return found
      return null
    } catch { return null }
  }

  /**
   * Adds a new entry to the folder using the provided createable object.
   *
   * @param name_ The name of the new entry.
   * @param createable_ An object with a `mk` method to create the entry.
   * @returns A promise that resolves to the newly created entry.
   */
  async add<T extends Road>(name_: string, createable_: { mk: (at: string) => Promise<T> }): Promise<T> {
    this.assertWrite()
    name_ = nameify(name_)
    const newPath = this.join(name_)
    await createable_.mk(newPath)
    return (await road(newPath)) as unknown as T
  }
  /** Sync version of {@link add} */
  addSync<T extends Road>(name_: string, createable_: { mkSync: (at: string) => T }): T {
    this.assertWrite()
    name_ = nameify(name_)
    const newPath = this.join(name_)
    createable_.mkSync(newPath)
    return roadSync(newPath) as unknown as T
  }

  /**
   * Creates a temporary entry created by the provided createable object, executes the callback with it, and then cleans it up.
   *
   * @param createable_ An object with a `mk` method to create the entry.
   * @param cb_ A callback function that receives the created entry.
   * @returns A promise that resolves when the callback has been executed and the entry has been cleaned up.
   * @remarks Flag {@link RoadEdit.deletable} is ignored for the cleanup attempt.
   */
  async borrow<T extends RoadEdit>(createable_: { mk: (at: string) => Promise<T> }, cb_: (r: T) => Promise<void> | void): Promise<void> {
    this.assertWrite()
    const created = await createable_.mk(this.join(`instrumentality@${crypto.randomUUID()}`))
    try { await cb_(created) }
    finally { await fp.rm(created.isAt, { recursive: true, force: true }) }
  }
  /** Sync version of {@link borrow} */
  borrowSync<T extends RoadEdit>(createable_: { mkSync: (at: string) => T }, cb_: (r: T) => void): void {
    this.assertWrite()
    const created = createable_.mkSync(this.join(`instrumentality@${crypto.randomUUID()}`))
    try { cb_(created) }
    finally { fs.rmSync(created.isAt, { recursive: true, force: true }) }
  }

  override async check(throwOnError_: boolean): Promise<boolean> { try { return (await fp.lstat(this.isAt)).isDirectory() } catch (e) { if (throwOnError_) throw e; return false } }
  override checkSync(throwOnError_: boolean): boolean { try { return fs.lstatSync(this.isAt).isDirectory() } catch (e) { if (throwOnError_) throw e; return false } }

  /** Always 'true'. */
  override isFolder(): this is Folder { return true as const }
  /** Always 'true'. */
  override isDir(): this is Folder { return true as const }
}


/** Alias for the {@link Folder.mk} function. */
export const mkFolder = Folder.mk
export { mkFolder as mkDir }
/** Alias for the {@link Folder.mkSync} function. */
export const mkFolderSync = Folder.mkSync
export { mkFolderSync as mkDirSync }
/** Alias for the {@link Folder} constructor */
export const folder = bs.factory(Folder)
/** Alias for the {@link Folder} constructor */
export const dir = bs.factory(Folder)
export { Folder as Dir }


/** @returns Returns the system root folder. */
export function sysRoot() { return folder(ph.parse(process.cwd()).root, false) }
/** @returns Returns the user's home folder. */
export function home() { return folder(os.homedir(), false) }
/** @returns Returns the system temporary folder. */
export function tmp() { return folder(os.tmpdir(), false) }
/** @returns Returns the current working directory as a folder. */
export function here() { return folder(process.cwd(), false) }



/** Symbolic link representation. */
export class Symlink extends RoadEdit {
  /**
   * Creates a new symbolic link at the specified location pointing to the target.
   * 
   * @param at_ The path where the symbolic link will be created.
   * @param target_ The target path or Road object the symbolic link will point to.
   * @returns A Promise that resolves to the newly created SymbolicLink object.
  */
  static async mk(at_: string, target_: string | RoadEdit) {
    await fp.symlink(target_.toString(), at_)
    return symlink(at_, true)
  }
  /** Sync version of {@link Symlink.mk}. */
  static mkSync(at_: string, target_: string | RoadEdit) {
    fs.symlinkSync(target_.toString(), at_)
    return symlink(at_, true)
  }

  override async duringLock<T>(cb_: (self: {
    delete: Symlink['delete$'],
    deleteSync: Symlink['deleteSync$'],
    retarget: Symlink['retarget$'],
    retargetSync: Symlink['retargetSync$'],
  }) => Promise<T>): Promise<T> {
    using _ = await this.lock()
    return await cb_({
      delete: this.delete$.bind(this),
      deleteSync: this.deleteSync$.bind(this),
      retarget: this.retarget$.bind(this),
      retargetSync: this.retargetSync$.bind(this),
    })
  }
  override duringLockSync<T>(cb_: (self: {
    delete: Symlink['delete$'],
    deleteSync: Symlink['deleteSync$'],
    retarget: Symlink['retarget$'],
    retargetSync: Symlink['retargetSync$'],
  }) => T): T {
    using _ = this.lockSync()
    return cb_({
      delete: this.delete$.bind(this),
      deleteSync: this.deleteSync$.bind(this),
      retarget: this.retarget$.bind(this),
      retargetSync: this.retargetSync$.bind(this),
    })
  }

  /** @returns Returns the target of the symbolic link as a primitive */
  async target() { return await road(ph.resolve(ph.dirname(this.isAt), await fp.readlink(this.isAt))) }
  /** Sync version of {@link target}. */
  targetSync() { return roadSync(ph.resolve(ph.dirname(this.isAt), fs.readlinkSync(this.isAt))) }
  /** Unlocked implementation of {@link retarget}. */
  async retarget$(to_: RoadEdit) {
    this.assertDelete()
    this.assertWrite()
    await fp.unlink(this.isAt)
    await fp.symlink(to_.isAt, this.isAt)
  }
  /**
   * Retargets the symbolic link to point to a new target.
   * 
   * @param to_ The new target Road object the symbolic link will point to.
   * @returns A Promise that resolves when the retargeting is complete.
   */
  async retarget(to_: RoadEdit) {
    using _1 = await this.lock()
    using _2 = await to_.lock()
    await this.retarget$(to_)
  }
  /** Unlocked implementation of {@link retargetSync}. */
  retargetSync$(to_: RoadEdit) {
    this.assertDelete()
    this.assertWrite()
    fs.unlinkSync(this.isAt)
    fs.symlinkSync(to_.isAt, this.isAt)
  }
  /** Sync version of {@link retarget}. */
  retargetSync(to_: RoadEdit) {
    using _1 = this.lockSync()
    using _2 = to_.lockSync()
    this.retargetSync$(to_)
  }

  override async size(): Promise<number> { return (await this.lstat()).size }
  override sizeSync(): number { return this.lstatSync().size }

  /** Unlocked implementation of {@link delete}. */
  override async delete$() {
    this.assertDelete()
    await fp.unlink(this.isAt)
  } 
  /** Deletes the symbolic link. (the target remains untouched) */
  override async delete() {
    using _ = await this.lock()
    await this.delete$()
  }
  /** Unlocked implementation of {@link deleteSync}. */
  override deleteSync$() {
    this.assertDelete()
    fs.unlinkSync(this.isAt)
  }
  /** Sync version of {@link delete}. */
  override deleteSync() {
    using _ = this.lockSync()
    this.deleteSync$()
  }

  async check(throwOnError_: boolean): Promise<boolean> { try { return (await fp.lstat(this.isAt)).isSymbolicLink() } catch (e) { if (throwOnError_) throw e; return false } }
  checkSync(throwOnError_: boolean): boolean { try { return fs.lstatSync(this.isAt).isSymbolicLink() } catch (e) { if (throwOnError_) throw e; return false } }

  /** Always `true` */
  override isSymlink(): this is Symlink { return true as const }
  /** Always `true` */
  override isSymbolicLink(): this is Symlink { return true as const }
}


export { Symlink as SymbolicLink }


/** Alias for the {@link Symlink.mk} function. */
export const mkSymlink = Symlink.mk
export { mkSymlink as mkSymbolicLink }
/** Alias for the {@link Symlink.mkSync} function. */
export const mkSymlinkSync = Symlink.mkSync
export { mkSymlinkSync as mkSymbolicLinkSync }
/** Alias for the {@link Symlink} constructor */
export const symlink = bs.factory(Symlink)
export { symlink as symbolicLink }



/** Block device representation */
export class BlockDevice extends Road {
  async check(throwOnError_: boolean): Promise<boolean> { try { return (await fp.lstat(this.isAt)).isBlockDevice() } catch (e) { if (throwOnError_) throw e; return false } }
  checkSync(throwOnError_: boolean): boolean { try { return fs.lstatSync(this.isAt).isBlockDevice() } catch (e) { if (throwOnError_) throw e; return false } }
  /** Always `true` */
  override isBlockDevice(): this is BlockDevice { return true as const }
}
/** Alias for the {@link BlockDevice} constructor */
export const blockDevice = bs.factory(BlockDevice)
/** Character device representation */
export class CharacterDevice extends Road {
  async check(throwOnError_: boolean): Promise<boolean> { try { return (await fp.lstat(this.isAt)).isCharacterDevice() } catch (e) { if (throwOnError_) throw e; return false } }
  checkSync(throwOnError_: boolean): boolean { try { return fs.lstatSync(this.isAt).isCharacterDevice() } catch (e) { if (throwOnError_) throw e; return false } }
  /** Always `true` */
  override isCharacterDevice(): this is CharacterDevice { return true as const }
}
/** Alias for the {@link CharacterDevice} constructor */
export const characterDevice = bs.factory(CharacterDevice)
/** FIFO (named pipe) representation */
export class Fifo extends Road {
  async check(throwOnError_: boolean): Promise<boolean> { try { return (await fp.lstat(this.isAt)).isFIFO() } catch (e) { if (throwOnError_) throw e; return false } }
  checkSync(throwOnError_: boolean): boolean { try { return fs.lstatSync(this.isAt).isFIFO() } catch (e) { if (throwOnError_) throw e; return false } }
  /** Always `true` */
  override isFifo(): this is Fifo { return true as const }
}
/** Alias for the {@link Fifo} constructor */
export const fifo = bs.factory(Fifo)
/** Socket representation */
export class Socket extends Road {
  async check(throwOnError_: boolean): Promise<boolean> { try { return (await fp.lstat(this.isAt)).isSocket() } catch (e) { if (throwOnError_) throw e; return false } }
  checkSync(throwOnError_: boolean): boolean { try { return fs.lstatSync(this.isAt).isSocket() } catch (e) { if (throwOnError_) throw e; return false } }
  /** Always `true` */
  override isSocket(): this is Socket { return true as const }
}
/** Alias for the {@link Socket} constructor */
export const socket = bs.factory(Socket)