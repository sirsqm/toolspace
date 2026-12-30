import { describe, expect, it } from 'vitest'
import {
  decodeProtobuf,
  formatFields,
  MAX_FIELD_NUMBER,
  parsePayload,
  parsePayloadDetailed,
  ProtobufError,
  summarize,
  toJson,
} from './proto'

function hex(text: string): Uint8Array {
  const out = new Uint8Array(text.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(text.slice(i * 2, i * 2 + 2), 16)
  return out
}

describe('parsePayload', () => {
  it('reads hex, ignoring spaces', () => {
    expect(Array.from(parsePayload('08 96 01'))).toEqual([8, 150, 1])
  })

  it('reads hex with colons, commas or 0x prefixes', () => {
    expect(Array.from(parsePayload('08:96:01'))).toEqual([8, 150, 1])
    expect(Array.from(parsePayload('0x08, 0x96, 0x01'))).toEqual([8, 150, 1])
  })

  it('reads base64', () => {
    // "hi" in base64 is aGk=
    expect(Array.from(parsePayload('aGk='))).toEqual([104, 105])
  })

  it('reads unpadded base64 and base64url', () => {
    expect(Array.from(parsePayload('aGk'))).toEqual([104, 105])
    expect(Array.from(parsePayload('-_8'))).toEqual([251, 255])
  })

  it('reports which format it used', () => {
    expect(parsePayloadDetailed('089601').format).toBe('hex')
    expect(parsePayloadDetailed('aGk=').format).toBe('base64')
  })

  it('lets the caller force hex or base64 when a string is valid in both', () => {
    // "aabb" is hex for two bytes, but also base64.
    expect(parsePayloadDetailed('aabb', 'hex').format).toBe('hex')
    expect(Array.from(parsePayload('aabb', 'hex'))).toEqual([0xaa, 0xbb])
    expect(Array.from(parsePayload('aabb', 'base64'))).toEqual([0x69, 0xa6, 0xdb])
  })

  it('rejects junk with a helpful message', () => {
    expect(() => parsePayload('not$hex!')).toThrow(ProtobufError)
    expect(() => parsePayload('not$hex!')).toThrow(/neither hex nor base64/)
  })

  it('names the character that is not hex', () => {
    expect(() => parsePayload('08zz', 'hex')).toThrow(/“z” at character 3/)
  })

  it('names the character that is not base64', () => {
    expect(() => parsePayload('aGk!!', 'base64')).toThrow(/“!” at character 4/)
  })

  it('explains an odd number of hex digits', () => {
    expect(() => parsePayload('089', 'hex')).toThrow(/even number of digits/)
  })

  it('explains a base64 length that cannot be right', () => {
    expect(() => parsePayload('aGkx1', 'base64')).toThrow(/one extra character/)
  })

  it('returns empty bytes for empty input', () => {
    expect(parsePayload('  ').length).toBe(0)
  })
})

describe('decodeProtobuf', () => {
  it('decodes a varint field', () => {
    const fields = decodeProtobuf(hex('089601'))
    expect(fields).toHaveLength(1)
    expect(fields[0].number).toBe(1)
    expect(fields[0].wireName).toBe('varint')
    expect(fields[0].value).toContain('150')
    expect(fields[0].guess).toBe('varint')
  })

  it('reports the signed interpretation of a varint', () => {
    const fields = decodeProtobuf(hex('0801'))
    expect(fields[0].detail).toContain('sint')
    expect(fields[0].detail).toContain('bool true')
  })

  it('records the byte offset and size of each field', () => {
    const fields = decodeProtobuf(hex('08960112026869'))
    expect(fields.map((field) => [field.offset, field.size])).toEqual([
      [0, 3],
      [3, 4],
    ])
  })

  it('decodes a string field', () => {
    const fields = decodeProtobuf(hex('12026869'))
    expect(fields[0].value).toBe('hi')
    expect(fields[0].guess).toBe('text')
    expect(fields[0].detail).toContain('2 bytes')
  })

  it('shows an empty length-delimited field as empty', () => {
    const fields = decodeProtobuf(hex('1200'))
    expect(fields[0].value).toBe('(empty)')
    expect(fields[0].guess).toBe('empty')
  })

  it('decodes a nested message', () => {
    const fields = decodeProtobuf(hex('1a020801'))
    expect(fields[0].children).toHaveLength(1)
    expect(fields[0].children![0].number).toBe(1)
    expect(fields[0].children![0].offset).toBe(2)
    expect(fields[0].guess).toBe('message')
  })

  it('decodes a packed repeated field', () => {
    const fields = decodeProtobuf(hex('2203010203'))
    expect(fields[0].packed).toEqual([1, 2, 3])
    expect(fields[0].packedKind).toBe('varint')
    expect(fields[0].value).toBe('packed [1, 2, 3]')
  })

  it('decodes fixed32 and its little-endian readings', () => {
    const fields = decodeProtobuf(hex('2d01020304'))
    expect(fields[0].wireName).toBe('fixed32')
    expect(fields[0].value).toBe('0x01020304')
    expect(fields[0].detail).toContain('uint32 67305985')
  })

  it('decodes fixed64 and its little-endian readings', () => {
    const fields = decodeProtobuf(hex('29000000000000f03f'))
    expect(fields[0].wireName).toBe('fixed64')
    expect(fields[0].detail).toContain('double 1.0')
  })

  it('keeps the full hex of a long byte string', () => {
    const payload = hex('7a' + '28' + 'ab'.repeat(40))
    const fields = decodeProtobuf(payload)
    expect(fields[0].value.endsWith('…')).toBe(true)
    expect(fields[0].hex).toBe('ab'.repeat(40))
  })

  it('falls back to hex bytes for tiny packed-looking runs', () => {
    // A single varint is not a repeated field.
    const fields = decodeProtobuf(hex('120105'))
    expect(fields[0].guess).toBe('bytes')
  })

  it('flags a reserved field number', () => {
    // Field 19000, wire type 0 -> tag varint.
    const fields = decodeProtobuf(new Uint8Array([0xc0, 0xa3, 0x09, 0x01]))
    expect(fields[0].number).toBe(19000)
    expect(fields[0].detail).toContain('reserved')
  })

  it('throws on empty input', () => {
    expect(() => decodeProtobuf(new Uint8Array())).toThrow(ProtobufError)
  })

  it('throws when a length runs past the end, naming the byte', () => {
    expect(() => decodeProtobuf(hex('120a6869'))).toThrow(/at byte 0/)
    try {
      decodeProtobuf(hex('120a6869'))
    } catch (err) {
      expect((err as ProtobufError).offset).toBe(0)
    }
  })

  it('throws when a varint is cut off', () => {
    expect(() => decodeProtobuf(hex('0880'))).toThrow(/ends in the middle/)
  })

  it('rejects field number 0', () => {
    expect(() => decodeProtobuf(hex('0001'))).toThrow(/Field number 0/)
  })

  it('rejects a field number above the maximum', () => {
    const tooBig = MAX_FIELD_NUMBER + 1
    // Hand-encode the tag: (number << 3) | 0
    let value = BigInt(tooBig) << 3n
    const bytes: number[] = []
    while (value > 0x7fn) {
      bytes.push(Number(value & 0x7fn) | 0x80)
      value >>= 7n
    }
    bytes.push(Number(value))
    expect(() => decodeProtobuf(new Uint8Array(bytes))).toThrow(/above the maximum/)
  })

  it('throws on a group wire type and says why', () => {
    // Field 1, wire type 3 (start-group).
    expect(() => decodeProtobuf(hex('0b'))).toThrow(/Groups were removed/)
  })

  it('throws on an undefined wire type', () => {
    // Field 1, wire type 6.
    expect(() => decodeProtobuf(hex('0e'))).toThrow(/not one of the six defined types/)
  })

  it('stops rather than expanding unbounded nesting', () => {
    // 11 levels of a single nested field: field 1, wire 2, length ...
    let inner = hex('0801')
    for (let i = 0; i < 11; i++) {
      const next = new Uint8Array(inner.length + 2)
      next[0] = 0x0a
      next[1] = inner.length
      next.set(inner, 2)
      inner = next
    }
    const fields = decodeProtobuf(inner)
    expect(fields[0].guess).toBe('message')
    expect(() => decodeProtobuf(inner)).not.toThrow()
  })
})

describe('formatFields', () => {
  it('indents nested fields', () => {
    const text = formatFields(decodeProtobuf(hex('1a020801')))
    expect(text.split('\n').filter((line) => !line.trim().startsWith('#'))).toHaveLength(2)
    expect(text.split('\n').some((line) => line.startsWith('  1:'))).toBe(true)
  })

  it('includes the detail line for each field', () => {
    const text = formatFields(decodeProtobuf(hex('089601')))
    expect(text).toContain('# sint')
  })
})

describe('toJson', () => {
  it('keeps numbers, guesses and nesting', () => {
    const json = JSON.parse(toJson(decodeProtobuf(hex('1a020801'))))
    expect(json[0].field).toBe(3)
    expect(json[0].children[0].wireType).toBe('varint')
    expect(json[0].bytes).toBe(4)
  })
})

describe('summarize', () => {
  it('counts fields, depth and value kinds', () => {
    const bytes = hex('0896011a02080112026869')
    const summary = summarize(bytes.length, decodeProtobuf(bytes))
    expect(summary.bytes).toBe(bytes.length)
    expect(summary.fields).toBe(4)
    expect(summary.messages).toBe(1)
    expect(summary.text).toBe(1)
    expect(summary.depth).toBe(2)
  })
})
