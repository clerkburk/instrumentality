/**
 * A generic factory type that represents a function capable of creating instances of a given class constructor.
 *
 * @template C - The class constructor type.
 *
 * @remarks This type is useful for creating factory functions that instantiate objects of a specific class without directly using the `new` keyword.
 */
export function factory<Args extends unknown[], Instance>(class_: new (...args: Args) => Instance) {
  return (...args: Args): Instance => new class_(...args)
}



/** Subclass of {@link Error} that represents an error thrown from this library, providing a specific name for easier identification. */
export class Err extends Error { override name = 'Instrumentality-Error' }
/** Alias for the {@link Err} constructor. */
export const err = factory(Err)



/**
 * Retries a function multiple times until it succeeds or the maximum number of attempts is reached, or the error callback indicates to stop.
 *
 * @param fn_ - The function to be retried.
 * @param maxAttempts_ - The maximum number of attempts to execute the function.
 * @param cbErr_ - An optional callback function that is invoked when an error occurs. It receives the error and the remaining number of attempts as arguments and should return `true` to continue retrying or `false` to stop.
 * @returns The result of {@link fn_} if it succeeds within the allowed attempts.
 * @throws the last error thrown by {@link fn_} if it fails after the maximum attempts or if the error callback indicates to stop.
 * @throws If {@link cbErr_} throws or returns a rejected promise, the error is propagated immediately.
 * @throws {InsErr} If {@link maxAttempts_} isn't a positive integer.
 */
export async function retry<T>(fn_: () => T | PromiseLike<T>, maxAttempts_: number, cbErr_?: (err: unknown, remainingAttempts: number) => boolean | PromiseLike<boolean>): Promise<T> {
  if (!Number.isInteger(maxAttempts_) || maxAttempts_ < 1)
    throw err("Max attempts isn't a positive integer")
  while (true)
    try {
      return await fn_()
    } catch (err: unknown) {
      if (--maxAttempts_ <= 0 || (cbErr_ && !(await cbErr_(err, maxAttempts_))))
        throw err
    }
}



/**
 * Alias for `setTimeout`.
 *
 * @param ms_ - The number of milliseconds to sleep.
 * @remarks The delay is a minimum, not an exact duration. The actual elapsed time also includes timer scheduling, event-loop latency, and promise-continuation overhead, so it may exceed {@link ms_}, especially for short delays.
 */
export function sleep(ms_: number): Promise<void> { return new Promise<void>(r => setTimeout(r, ms_)) }



/**
 * Build a tuple of a specified length.
 *
 * @template N - The desired length of the tuple.
 * @template T - The tuple being built (used for recursion).
 */
type BuildTuple<N extends number, T extends number[] = []> =
  T['length'] extends N ? T : BuildTuple<N, [...T, T['length']]>


/**
 * Add two number types together.
 *
 * @template A - The first number type.
 * @template B - The second number type.
 */
export type Add<A extends number, B extends number> =
  [...BuildTuple<A>, ...BuildTuple<B>]['length']


/**
 * Enumerate numbers from 0 to N-1 as a union type.
 *
 * @template N - The upper limit (exclusive) for the enumeration.
 * @template A - The accumulator array used for recursion.
 */
export type Enumerate<N extends number, A extends number[] = []> =
  A['length'] extends N ? A[number] : Enumerate<N, [...A, A['length']]>



/**
 * Wrapper around {@link performance.now}
 *
 * @property {@link rounds} - An array that stores the recorded elapsed times from each round.
 * @property {@link timer} - The initial timestamp when the benchmark was created or last reset.
 * @method {@link round} - Records the current elapsed time and restarts the timer.
 * @method {@link reset} - Resets the benchmark timer to the current time and clears recorded rounds.
 * @accessor {@link y} (years)
 * @accessor {@link mn} (months)
 * @accessor {@link w} (weeks)
 * @accessor {@link d} (days)
 * @accessor {@link h} (hours)
 * @accessor {@link m} (minutes)
 * @accessor {@link s} (seconds)
 * @accessor {@link ms} (milliseconds)
 * @accessor {@link μs} (microseconds)
 * @accessor {@link ns} (nanoseconds)
 * @accessor {@link ps} (picoseconds)
 */
export class Benchmark {
  /** An array that stores the recorded elapsed times from each round (relative to the previous). */
  rounds: number[] = []
  /** The initial timestamp when the benchmark was created or last reset. */
  timer = performance.now()
  /** Records the current elapsed time and restarts the timer. */
  round() { this.rounds.push(this.ms); this.timer = performance.now() }
  /** Resets the benchmark timer to the current time and clears recorded rounds. */
  reset() { this.rounds = []; this.timer = performance.now() }
  /** Total time passed since the benchmark was created or last reset, in milliseconds. */
  get total() { return this.rounds.reduce((a, b) => a + b, 0) + this.ms }
  /** Elapsed time in years, assuming 12 28-day months per year. */
  get y() { return this.mn / 12 }
  /** Elapsed time in months, assuming each month has 28 days. */
  get mn() { return this.w / 4 }
  /** Elapsed time in weeks. */
  get w() { return this.d / 7 }
  /** Elapsed time in days. */
  get d() { return this.h / 24 }
  /** Elapsed time in hours. */
  get h() { return this.m / 60 }
  /** Elapsed time in minutes. */
  get m() { return this.s / 60 }
  /** Elapsed time in seconds. */
  get s() { return this.ms / 1000 }
  /** Elapsed time in milliseconds. */
  get ms() { return performance.now() - this.timer }
  /** Elapsed time in microseconds. */
  get μs() { return this.ms * 1e3 }
  /** Elapsed time in nanoseconds. */
  get ns() { return this.μs * 1e3 }
  /** Elapsed time in picoseconds. */
  get ps() { return this.ns * 1e3 }
}
export { Benchmark as Bench, Benchmark as Timer, Benchmark as Stopwatch }
/** Alias for creating a new Benchmark instance. */
export const bench = factory(Benchmark)
export { bench as benchmark }



/** Compiler sugar to hide mutating methods/properties for read-only operations (no runtime effect). */
export type Uint8ArrayView = Pick<Uint8Array,
  | 'at'
  | 'includes'
  | 'indexOf'
  | 'lastIndexOf'
  | 'find'
  | 'findIndex'
  | 'findLast'
  | 'findLastIndex'
  | 'every'
  | 'some'
  | 'forEach'
  | 'entries'
  | 'keys'
  | 'values'
  | typeof Symbol.iterator
  | 'reduce'
  | 'reduceRight'
  | 'join'
  | 'toLocaleString'
  | 'toString'
  | 'map'
  | 'filter'
  | 'slice'
  | 'toReversed'
  | 'toSorted'
  | 'with'
  | 'length'
  | 'byteLength'
  | 'byteOffset'
> & { readonly [n: number]: number }



/** Specific reserved 7-bit values codes that must be escaped when encoding data into base-122, as they are considered illegal in the encoding scheme. */
export const BASE122_ILLEGAL = [0, 10, 13, 34, 38, 92] as const
/** Mapping of illegal ascii codes to their corresponding indices in {@link BASE122_ILLEGAL} (reverse lookup). */
export const BASE122_ILLEGAL_INDEX: Readonly<Record<number, number>> = {
  0: 0,
  10: 1,
  13: 2,
  34: 3,
  38: 4,
  92: 5,
} as const
/** Shortened payload marker used when escaping an illegal 7-bit value and no subsequent 7-bit chunk is available (the current chunk is reused as payload). */
export const BASE122_SHORT = 0b111 as const


/**
 * Encodes indexed data into a base-122 representation.
 *
 * @param data_ - An array-like object containing the data to be encoded.
 * @returns A string representing the base-122 encoded data.
 * @remarks The high density might not be suitable for all use cases, especially if the medium used to transmit the data has limitations on character sets or encoding.
 * @see {@link TextDecoder} how the output string is generated from the byte array (this step is necessary for accurate translation to a string).
 */
export function encode122(data_: ArrayLike<number>): string {
  const out = new Uint8Array(2 * Math.ceil(data_.length * 8 / 7))
  let outIndex = 0
  let byteIndex = 0
  let bitIndex = 0
  function next7(): number | undefined {
    if (byteIndex >= data_.length)
      return undefined
    const first = data_[byteIndex]!
    const head = (((0b11111110 >>> bitIndex) & first) << bitIndex) >>> 1
    bitIndex += 7
    if (bitIndex < 8)
      return head
    bitIndex -= 8
    byteIndex++
    if (byteIndex >= data_.length)
      return head
    const tail = ((((0xff00 >>> bitIndex) & data_[byteIndex]!) & 0xff) >>> (8 - bitIndex))
    return head | tail
  }
  for (let value = next7(); value !== undefined; value = next7()) {
    const illegalIndex = BASE122_ILLEGAL_INDEX[value]
    if (illegalIndex === undefined)
      out[outIndex++] = value
    else {
      const next = next7()
      const payload = next ?? value
      out[outIndex++] =
        0b11000010 | ((next === undefined ? BASE122_SHORT : illegalIndex) << 2) | (payload >>> 6),
      out[outIndex++] = 0b10000000 | (payload & 0b00111111)
    }
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(out.subarray(0, outIndex))
}


/**
 * Decodes a base-122 encoded string back into its original byte representation.
 * 
 * @param base122_ - The base-122 encoded string to decode.
 * @returns A Uint8Array containing the original byte data.
 * @throws If an invalid base-122 illegal index is encountered during decoding (shouldn't happen if the input was generated by {@link encode122}).
 */
export function decode122(base122_: string) {
  const out: number[] = []
  let current = 0
  let bitIndex = 0
  function push7(value_: number) {
    let bits = (value_ & 0b01111111) << 1
    current |= bits >>> bitIndex
    bitIndex += 7
    if (bitIndex < 8)
      return
    out.push(current & 0xff)
    bitIndex -= 8
    bits = (bits << (7 - bitIndex)) & 0xff
    current = bits
  }
  for (let i = 0; i < base122_.length; i++) {
    const code = base122_.charCodeAt(i)
    if (code <= 0x7f) {
      push7(code)
      continue
    }
    const illegalIndex = (code >>> 8) & 0b111
    if (illegalIndex < BASE122_ILLEGAL.length)
      push7(BASE122_ILLEGAL[illegalIndex]!)
    else if (illegalIndex !== BASE122_SHORT)
      throw err(`Invalid base-122 illegal index ${illegalIndex} at position ${i}`)
    push7(code & 0b01111111)
  }
  return Uint8Array.from(out)
}



/**
 * The length of the AES-GCM key in bytes.
 * For AES-256-GCM, this is 32 bytes (256 bits).
 */
export const AES_GCM_KEY_LENGTH = 32 as const
/**
 * The length of the AES-GCM initialization vector (IV) in bytes.
 * AES-GCM typically uses a 12-byte IV for optimal security and performance.
 */
export const AES_GCM_IV_LENGTH = 12 as const


/**
 * Encrypts data into self-contained gibberish with a randomly generated AES-GCM key.
 *
 * @param data_ - The input data to be encrypted, either as a Blob or BufferSource (Uint8Array, ArrayBuffer, etc.).
 * @returns Both the encrypted data payload ([12-byte IV + ciphertext]) and the key used for encryption.
 * @throws If the encryption process fails for any reason.
 */
export async function gibberishify(data_: BufferSource) {
  const key = globalThis.crypto.getRandomValues(new Uint8Array(AES_GCM_KEY_LENGTH))
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(AES_GCM_IV_LENGTH)) // 12-byte IV for AES-GCM
  const ciphertext = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    await globalThis.crypto.subtle.importKey(
      'raw', key, { name: 'AES-GCM' }, false, ['encrypt']),
    data_
  )
  const payload = new Uint8Array(AES_GCM_IV_LENGTH + ciphertext.byteLength)
  payload.set(iv, 0)
  payload.set(new Uint8Array(ciphertext), AES_GCM_IV_LENGTH)
  return { encryptedData: payload, key: key }
}


/**
 * Decrypts data produced by {@link gibberishify}.
 * 
 * @param gibberish_ - The object containing the [12-byte IV + ciphertext] payload and the raw AES key.
 * @returns The decrypted raw ArrayBuffer.
 * @remarks It's highly recommended to only use this function with gibberish produced by {@link gibberishify}.
 */
export async function degibberishify(gibberish_: Awaited<ReturnType<typeof gibberishify>>): Promise<ArrayBuffer> {
  const iv = gibberish_.encryptedData.subarray(0, AES_GCM_IV_LENGTH)
  return globalThis.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv },
    await globalThis.crypto.subtle.importKey(
      'raw', gibberish_.key, { name: 'AES-GCM' }, false, ['decrypt']),
    gibberish_.encryptedData.subarray(AES_GCM_IV_LENGTH)
  )
}