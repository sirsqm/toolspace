/**
 * A schema-less Protocol Buffers decoder.
 *
 * Without a .proto file the field names are unknowable, so this walks the wire
 * format and shows field numbers, wire types and the best guess at each value:
 * text, a nested message, a packed list or raw bytes. Every field remembers the
 * byte offset it started at, so an error can point at the byte that caused it
 * instead of failing somewhere vague.
 */

export class ProtobufError extends Error {
  /** Zero-based byte offset in the payload where the problem was found. */
  readonly offset: number | undefined

  constructor(message: string, offset?: number) {
    super(message)
    this.name = 'ProtobufError'
    this.offset = offset
  }
}

export const WIRE_TYPES: Record<number, string> = {
  0: 'varint',
  1: 'fixed64',
  2: 'length-delimited',
  3: 'start-group',
  4: 'end-group',
  5: 'fixed32',
}

/** 2^29 - 1, the largest field number the wire format allows. */
export const MAX_FIELD_NUMBER = 536870911

/** Give up rather than freeze the page on a pathological payload. */
export const MAX_FIELDS = 50000

export const MAX_DEPTH = 10

export type Guess = 'varint' | 'fixed' | 'text' | 'message' | 'packed' | 'bytes' | 'empty'

export interface ProtoField {
  number: number
  wireType: number
  wireName: string
  /** Human-readable rendering of the value. */
  value: string
  /** A second line of context: the other readings of the same bytes. */
  detail?: string
  /** Zero-based byte offset of the field's tag. */
  offset: number
  /** Bytes the field occupies, tag included. */
  size: number
  guess: Guess
  /** Nested fields when the payload itself parsed as a message. */
  children?: ProtoField[]
  /** Present when the value came from a packed repeated field. */
  packed?: number[]
  packedKind?: 'varint' | 'fixed32' | 'fixed64'
  /** Full hex for byte strings that are too long to show inline. */
  hex?: string
}

export interface ProtoSummary {
  bytes: number
  fields: number
  depth: number
  messages: number
  text: number
  packed: number
}

interface Reader {
  bytes: Uint8Array
  pos: number
}

interface Context {
  base: number
  count: number
}

function readVarint(reader: Reader, offset: number): bigint {
  let result = 0n
  let shift = 0n
  for (let i = 0; i < 10; i++) {
    if (reader.pos >= reader.bytes.length) {
      throw new ProtobufError(`The input ends in the middle of a number at byte ${offset}.`, offset)
    }
    const byte = reader.bytes[reader.pos++]
    result |= BigInt(byte & 0x7f) << shift
    if ((byte & 0x80) === 0) return result
    shift += 7n
  }
  throw new ProtobufError(`The number at byte ${offset} runs longer than 10 bytes, so it is not a valid varint.`, offset)
}

function zigzag(value: bigint): bigint {
  return (value >> 1n) ^ -(value & 1n)
}

function utf8(bytes: Uint8Array): string | null {
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return null
  }
  // Control characters other than tab and newline suggest this is not text.
  return /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text) ? null : text
}

function toHex(bytes: Uint8Array): string {
  let out = ''
  for (const byte of bytes) out += byte.toString(16).padStart(2, '0')
  return out
}

function shortHex(bytes: Uint8Array, limit = 32): { value: string; hex: string } {
  const hex = toHex(bytes)
  if (bytes.length <= limit) return { value: `0x${hex}`, hex }
  return { value: `0x${hex.slice(0, limit * 2)}…`, hex }
}

function readBytes(reader: Reader, length: number, offset: number): Uint8Array {
  if (length > reader.bytes.length - reader.pos) {
    const left = reader.bytes.length - reader.pos
    throw new ProtobufError(
      `A field at byte ${offset} says its value is ${length} bytes long, but only ${left} byte${left === 1 ? '' : 's'} remain.`,
      offset,
    )
  }
  const slice = reader.bytes.subarray(reader.pos, reader.pos + length)
  reader.pos += length
  return slice
}

function varintField(number: number, value: bigint, offset: number, size: number): ProtoField {
  const bool = value === 1n ? ' · bool true' : value === 0n ? ' · bool false' : ''
  return {
    number,
    wireType: 0,
    wireName: WIRE_TYPES[0],
    value: `${value} (int)`,
    detail: `sint ${zigzag(value)}${bool}`,
    offset,
    size,
    guess: 'varint',
  }
}

function roundNumber(value: number): string {
  if (Number.isInteger(value)) return value.toFixed(1)
  return String(Number(value.toPrecision(7)))
}

function fixedReadings(bytes: Uint8Array, kind: 'fixed32' | 'fixed64'): string {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (kind === 'fixed32') {
    const float = view.getFloat32(0, true)
    const extra = Number.isFinite(float) ? ` · float ${roundNumber(float)}` : ''
    return `uint32 ${view.getUint32(0, true)}${extra}`
  }
  const double = view.getFloat64(0, true)
  const extra = Number.isFinite(double) ? ` · double ${roundNumber(double)}` : ''
  return `uint64 ${view.getBigUint64(0, true)}${extra}`
}

function decodeMessage(bytes: Uint8Array, depth: number, ctx: Context): ProtoField[] {
  const reader: Reader = { bytes, pos: 0 }
  const fields: ProtoField[] = []
  while (reader.pos < bytes.length) {
    const start = reader.pos
    const tagOffset = ctx.base + start
    const tag = readVarint(reader, tagOffset)
    const number = Number(tag >> 3n)
    const wireType = Number(tag & 7n)
    if (number === 0) {
      throw new ProtobufError(`Field number 0 is not allowed (tag at byte ${tagOffset}).`, tagOffset)
    }
    if (number > MAX_FIELD_NUMBER) {
      throw new ProtobufError(
        `Field number ${number} at byte ${tagOffset} is above the maximum of ${MAX_FIELD_NUMBER}. This may not be a protobuf payload.`,
        tagOffset,
      )
    }
    ctx.count += 1
    if (ctx.count > MAX_FIELDS) {
      throw new ProtobufError(
        `The payload has more than ${MAX_FIELDS.toLocaleString('en-US')} fields, so it was not fully decoded.`,
        tagOffset,
      )
    }
    const reserved = number >= 19000 && number <= 19999 ? ' · field number is reserved by protobuf' : ''
    const size = () => reader.pos - start

    if (wireType === 0) {
      const value = readVarint(reader, tagOffset)
      const field = varintField(number, value, tagOffset, size())
      if (reserved) field.detail += reserved
      fields.push(field)
    } else if (wireType === 1 || wireType === 5) {
      const kind = wireType === 1 ? 'fixed64' : 'fixed32'
      const slice = readBytes(reader, wireType === 1 ? 8 : 4, tagOffset)
      fields.push({
        number,
        wireType,
        wireName: WIRE_TYPES[wireType],
        value: `0x${toHex(slice)}`,
        detail: `${fixedReadings(slice, kind)}, little-endian${reserved}`,
        offset: tagOffset,
        size: size(),
        guess: 'fixed',
      })
    } else if (wireType === 2) {
      const rawLength = readVarint(reader, tagOffset)
      if (rawLength > BigInt(bytes.length - reader.pos)) {
        const left = bytes.length - reader.pos
        throw new ProtobufError(
          `The field at byte ${tagOffset} declares ${rawLength} bytes of value, but only ${left} byte${left === 1 ? '' : 's'} remain.`,
          tagOffset,
        )
      }
      const slice = readBytes(reader, Number(rawLength), tagOffset)
      fields.push(
        decodeLengthDelimited(number, slice, depth, tagOffset, size(), ctx.base + start + size() - slice.length, reserved),
      )
    } else if (wireType === 3 || wireType === 4) {
      throw new ProtobufError(
        `Field ${number} at byte ${tagOffset} uses wire type ${wireType} (${WIRE_TYPES[wireType]}). Groups were removed from protobuf and this decoder does not read them.`,
        tagOffset,
      )
    } else {
      throw new ProtobufError(
        `Wire type ${wireType} on field ${number} at byte ${tagOffset} is not one of the six defined types, so this is probably not protobuf.`,
        tagOffset,
      )
    }
  }
  return fields
}

function decodeLengthDelimited(
  number: number,
  slice: Uint8Array,
  depth: number,
  offset: number,
  size: number,
  childBase: number,
  reserved: string,
): ProtoField {
  const base = { number, wireType: 2, wireName: WIRE_TYPES[2], offset, size }
  if (slice.length === 0) return { ...base, value: '(empty)', detail: `0 bytes${reserved}`, guess: 'empty' }

  const asText = utf8(slice)
  if (asText !== null && asText.length > 0) {
    return {
      ...base,
      value: asText,
      detail: `utf-8 text, ${slice.length} byte${slice.length === 1 ? '' : 's'}${reserved}`,
      guess: 'text',
    }
  }

  const asMessage = depth < MAX_DEPTH ? tryMessage(slice, depth, childBase) : null
  if (asMessage && asMessage.length > 0) {
    return {
      ...base,
      value: `${asMessage.length} nested field${asMessage.length === 1 ? '' : 's'}`,
      detail: `${slice.length} bytes${reserved}`,
      children: asMessage,
      guess: 'message',
    }
  }

  const packed = tryPacked(slice)
  if (packed) {
    const shown = packed.values.length > 24 ? `${packed.values.slice(0, 24).join(', ')}, …` : packed.values.join(', ')
    return {
      ...base,
      value: `packed [${shown}]`,
      detail: `${packed.values.length} ${packed.kind} values${reserved}`,
      packed: packed.values,
      packedKind: packed.kind,
      guess: 'packed',
    }
  }

  const { value, hex } = shortHex(slice)
  const tooDeep = depth >= MAX_DEPTH ? ` · too deep to expand (limit ${MAX_DEPTH} levels)` : ''
  return {
    ...base,
    value,
    hex,
    detail: `${slice.length} byte${slice.length === 1 ? '' : 's'}${tooDeep}${reserved}`,
    guess: 'bytes',
  }
}

function tryMessage(slice: Uint8Array, depth: number, base: number): ProtoField[] | null {
  try {
    return decodeMessage(slice, depth + 1, { base, count: 0 })
  } catch {
    return null
  }
}

function tryPacked(slice: Uint8Array): { kind: 'varint' | 'fixed32' | 'fixed64'; values: number[] } | null {
  if (slice.length === 0) return null
  const reader: Reader = { bytes: slice, pos: 0 }
  const values: number[] = []
  try {
    while (reader.pos < slice.length) {
      values.push(Number(readVarint(reader, reader.pos)))
      if (values.length > 4096) return null
    }
    if (values.length > 1) return { kind: 'varint', values }
  } catch {
    /* Not a packed varint list; try the fixed widths below. */
  }

  const view = new DataView(slice.buffer, slice.byteOffset, slice.byteLength)
  if (slice.length % 4 === 0 && slice.length >= 8) {
    const fixed32: number[] = []
    for (let i = 0; i < slice.length; i += 4) fixed32.push(view.getUint32(i, true))
    // Two random floats usually read back as billions; modest values look like
    // a real repeated int32 field.
    if (fixed32.every((value) => value < 0x100000)) return { kind: 'fixed32', values: fixed32 }
  }
  if (slice.length % 8 === 0 && slice.length >= 16) {
    const fixed64: number[] = []
    for (let i = 0; i < slice.length; i += 8) fixed64.push(Number(view.getBigUint64(i, true)))
    if (fixed64.every((value) => Number.isSafeInteger(value))) return { kind: 'fixed64', values: fixed64 }
  }
  return null
}

export function decodeProtobuf(bytes: Uint8Array): ProtoField[] {
  if (bytes.length === 0) throw new ProtobufError('The input is empty.')
  return decodeMessage(bytes, 0, { base: 0, count: 0 })
}

export type PayloadFormat = 'auto' | 'hex' | 'base64'

export interface ParsedPayload {
  bytes: Uint8Array
  format: 'hex' | 'base64'
}

function fromHex(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  return out
}

/** Hex with every separator and `0x` prefix removed, or null when not hex. */
function hexCandidate(text: string): string | null {
  const stripped = text.replace(/0x/gi, '').replace(/[\s:,_-]/g, '')
  return /^[0-9a-f]*$/i.test(stripped) ? stripped.toLowerCase() : null
}

function base64Candidate(text: string): string | null {
  const compact = text.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/')
  return /^[A-Za-z0-9+/]*={0,2}$/.test(compact) ? compact : null
}

function firstBadPosition(text: string, allowed: RegExp): number {
  for (let i = 0; i < text.length; i++) if (!allowed.test(text[i])) return i
  return -1
}

function decodeBase64(compact: string): Uint8Array {
  const pad = compact.length % 4
  if (pad === 1) {
    throw new ProtobufError(
      `Base64 cannot end with one extra character: the text is ${compact.length} characters long. Remove the last character.`,
    )
  }
  const padded = pad === 0 ? compact : compact + '='.repeat(4 - pad)
  let binary: string
  try {
    binary = atob(padded)
  } catch {
    throw new ProtobufError('That base64 could not be decoded. Check it was copied in full and has no extra characters.')
  }
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
  return out
}

/**
 * Accept hex (spaced, `0x`-prefixed or colon-separated) or base64/base64url and
 * return the raw bytes. `format` lets the user override the guess when a string
 * happens to be valid in both alphabets.
 */
export function parsePayload(text: string, format: PayloadFormat = 'auto'): Uint8Array {
  return parsePayloadDetailed(text, format).bytes
}

export function parsePayloadDetailed(text: string, format: PayloadFormat = 'auto'): ParsedPayload {
  const trimmed = text.trim()
  if (!trimmed) return { bytes: new Uint8Array(), format: format === 'base64' ? 'base64' : 'hex' }

  const hex = hexCandidate(text)
  if (format === 'hex') {
    if (hex === null) {
      const position = firstBadPosition(trimmed, /[0-9a-fA-F\s:,_xX-]/)
      throw new ProtobufError(
        position >= 0
          ? `Hex can only use 0–9 and a–f, but found “${trimmed[position]}” at character ${position + 1}. Remove it, or switch the input to base64.`
          : 'That is not hex. Hex uses 0–9 and a–f only.',
      )
    }
    if (hex.length % 2 !== 0) {
      throw new ProtobufError(`Hex needs an even number of digits, but there are ${hex.length}. Add or remove one digit.`)
    }
    return { bytes: fromHex(hex), format: 'hex' }
  }

  const base64 = base64Candidate(text)
  if (format === 'base64') {
    if (base64 === null) {
      const position = firstBadPosition(trimmed, /[A-Za-z0-9+/\s=_-]/)
      throw new ProtobufError(
        position >= 0
          ? `Base64 can only use A–Z, a–z, 0–9, +, / and =, but found “${trimmed[position]}” at character ${position + 1}.`
          : 'That is not base64.',
      )
    }
    return { bytes: decodeBase64(base64), format: 'base64' }
  }

  if (hex !== null && hex.length % 2 === 0) return { bytes: fromHex(hex), format: 'hex' }
  if (base64 !== null) return { bytes: decodeBase64(base64), format: 'base64' }
  if (hex !== null) {
    throw new ProtobufError(`Hex needs an even number of digits, but there are ${hex.length}. Add or remove one digit.`)
  }
  const position = firstBadPosition(trimmed, /[A-Za-z0-9+/\s=]/)
  throw new ProtobufError(
    position >= 0
      ? `That is neither hex nor base64: “${trimmed[position]}” at character ${position + 1} belongs to neither alphabet.`
      : 'Input must be hex (0–9, a–f) or base64.',
  )
}

/** Flatten the tree into indented lines so it can be copied out. */
export function formatFields(fields: ProtoField[], level = 0): string {
  const pad = '  '.repeat(level)
  return fields
    .map((field) => {
      const line = `${pad}${field.number}: ${field.value}  [${field.wireName}]`
      const detail = field.detail ? `\n${pad}  # ${field.detail}` : ''
      const children = field.children ? `\n${formatFields(field.children, level + 1)}` : ''
      return `${line}${detail}${children}`
    })
    .join('\n')
}

/** The same tree as JSON, keeping the full hex for truncated byte values. */
export function toJson(fields: ProtoField[]): string {
  function plain(field: ProtoField): Record<string, unknown> {
    const out: Record<string, unknown> = {
      field: field.number,
      wireType: field.wireName,
      value: field.value,
      offset: field.offset,
      bytes: field.size,
      guess: field.guess,
    }
    if (field.detail) out.detail = field.detail
    if (field.hex) out.hex = `0x${field.hex}`
    if (field.packed) out.packed = field.packed
    if (field.children) out.children = field.children.map(plain)
    return out
  }
  return JSON.stringify(fields.map(plain), null, 2)
}

/** Counts for the summary strip. */
export function summarize(bytes: number, fields: ProtoField[]): ProtoSummary {
  const summary: ProtoSummary = { bytes, fields: 0, depth: 0, messages: 0, text: 0, packed: 0 }
  function walk(list: ProtoField[], depth: number): void {
    summary.depth = Math.max(summary.depth, depth)
    for (const field of list) {
      summary.fields += 1
      if (field.guess === 'message') summary.messages += 1
      if (field.guess === 'text') summary.text += 1
      if (field.guess === 'packed') summary.packed += 1
      if (field.children) walk(field.children, depth + 1)
    }
  }
  walk(fields, 1)
  return summary
}
