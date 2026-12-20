import { describe, expect, it } from 'vitest'
import {
  errorSnippet,
  formatBytes,
  formatJson,
  jsonStats,
  locate,
  parseJsonText,
  sortJsonValue,
  validateJson,
} from './json'

describe('parseJsonText', () => {
  it('reads the same values as JSON.parse', () => {
    const corpus = [
      '{"a":1}',
      '[1,2,3]',
      '"text"',
      '42',
      '-0.5e3',
      'true',
      'null',
      '{"nested":{"a":[{"b":null},[],{}]}}',
      '{"escaped":"line\\nbreak \\"quoted\\" \\\\ backslash \\/ \\u00e9"}',
      '{"emoji":"\\ud83d\\ude00"}',
      '{"unicode":"héllo — ünïcode ☃"}',
      ' \n\t{"spaced" : [ 1 , 2 ] } \r\n',
      '{"big":9007199254740991,"small":-9007199254740991}',
      '[0.1, 1e-7, 12345678901234567890]',
    ]
    for (const text of corpus) {
      const result = parseJsonText(text)
      expect(result.ok, text).toBe(true)
      expect(result.value, text).toEqual(JSON.parse(text))
    }
  })

  it('rejects an empty document with guidance instead of an engine message', () => {
    const result = parseJsonText('   \n ')
    expect(result.ok).toBe(false)
    expect(result.issue!.message).toMatch(/no json yet/i)
    expect(result.issue!.hint).toMatch(/paste/i)
  })

  it('points at a trailing comma in an object', () => {
    const result = parseJsonText('{\n  "a": 1,\n  "b": 2,\n}')
    expect(result.ok).toBe(false)
    expect(result.issue!.line).toBe(4)
    expect(result.issue!.column).toBe(1)
    expect(result.issue!.message).toMatch(/trailing comma/i)
    expect(result.issue!.hint).toMatch(/remove the comma/i)
  })

  it('points at a trailing comma in an array', () => {
    const result = parseJsonText('[1, 2, ]')
    expect(result.ok).toBe(false)
    expect(result.issue!.column).toBe(8)
    expect(result.issue!.message).toMatch(/trailing comma/i)
  })

  it('explains an unquoted key', () => {
    const result = parseJsonText('{a: 1}')
    expect(result.ok).toBe(false)
    expect(result.issue!.column).toBe(2)
    expect(result.issue!.message).toMatch(/key/i)
    expect(result.issue!.hint).toMatch(/double-quoted key/i)
  })

  it('explains single quotes', () => {
    expect(parseJsonText("{'a': 1}").issue!.message).toMatch(/double quotes/i)
    expect(parseJsonText("{'a': 1}").issue!.hint).toMatch(/change/i)
  })

  it('explains an unterminated string', () => {
    const result = parseJsonText('{"a": "never ends}')
    expect(result.ok).toBe(false)
    expect(result.issue!.message).toMatch(/never closed/i)
    expect(result.issue!.hint).toMatch(/double quote/i)
  })

  it('explains extra text after the value', () => {
    const result = parseJsonText('{"a": 1} and then')
    expect(result.ok).toBe(false)
    expect(result.issue!.message).toMatch(/extra text/i)
    expect(result.issue!.hint).toMatch(/one value/i)
  })

  it('explains a leading zero and a stray dot', () => {
    expect(parseJsonText('{"a": 01}').issue!.message).toMatch(/runs straight into/i)
    expect(parseJsonText('[.5]').issue!.message).toMatch(/not a valid number/i)
  })

  it('explains a bad escape and a raw control character', () => {
    expect(parseJsonText('{"a": "\\q"}').issue!.message).toMatch(/escape/i)
    expect(parseJsonText('{"a": "line\nbreak"}').issue!.message).toMatch(/control character/i)
  })

  it('explains a truncated document', () => {
    const result = parseJsonText('{"a": [1, 2')
    expect(result.ok).toBe(false)
    expect(result.issue!.message).toMatch(/ends too early|never closed/i)
  })

  it('names a byte-order mark instead of a mystery character', () => {
    const result = parseJsonText('\ufeff{"a": 1}')
    expect(result.ok).toBe(false)
    expect(result.issue!.message).toMatch(/byte-order mark/i)
    expect(result.issue!.line).toBe(1)
    expect(result.issue!.column).toBe(1)
  })

  it('always carries a hint', () => {
    for (const text of ['{', '[1,]', '{a:1}', 'nope', '"open', '{"a":1}x']) {
      const issue = parseJsonText(text).issue!
      expect(issue, text).not.toBeNull()
      expect(issue.hint.length, text).toBeGreaterThan(10)
    }
  })

  it('refuses absurd nesting instead of blowing the stack', () => {
    const result = parseJsonText('['.repeat(600) + ']'.repeat(600))
    expect(result.ok).toBe(false)
    expect(result.issue!.message).toMatch(/500 levels/)
    expect(result.issue!.hint).toMatch(/flatten/i)
  })

  it('still reads and formats reasonable nesting', () => {
    const result = parseJsonText('['.repeat(200) + ']'.repeat(200))
    expect(result.ok).toBe(true)
    expect(formatJson(result.value, 2).length).toBeGreaterThan(200)
  })
})

describe('parseJsonText warnings', () => {
  it('finds duplicate keys and gives their path', () => {
    const result = parseJsonText('{"id": 1, "user": {"id": 2, "id": 3}}')
    expect(result.ok).toBe(true)
    expect(result.warnings).toHaveLength(1)
    expect(result.warnings[0].kind).toBe('duplicate-key')
    expect(result.warnings[0].path).toBe('$.user.id')
    expect(result.warnings[0].message).toMatch(/last value/i)
  })

  it('quotes paths that are not plain identifiers', () => {
    const result = parseJsonText('{"odd key": 1, "odd key": 2}')
    expect(result.warnings[0].path).toBe('$["odd key"]')
  })

  it('says where the first copy of a duplicate key was', () => {
    const result = parseJsonText('{\n  "id": 1,\n  "id": 2\n}')
    expect(result.warnings[0].message).toMatch(/first on line 2/)
  })

  it('leaves unique keys alone', () => {
    expect(parseJsonText('{"a": 1, "b": 2}').warnings).toEqual([])
  })

  it('flags an integer past the exact range and says what it became', () => {
    const result = parseJsonText('{"items": [{"id": 12345678901234567890}]}')
    expect(result.warnings).toHaveLength(1)
    expect(result.warnings[0].kind).toBe('unsafe-number')
    expect(result.warnings[0].path).toBe('$.items[0].id')
    expect(result.warnings[0].message).toMatch(/rounded to 12345678901234567000/)
  })

  it('accepts the largest exact integer and decimals', () => {
    expect(parseJsonText('{"id": 9007199254740991}').warnings).toEqual([])
    expect(parseJsonText('{"id": 9007199254740993.5}').warnings).toEqual([])
    expect(parseJsonText('{"id": 1e21}').warnings).toEqual([])
  })

  it('flags a number that overflows to Infinity', () => {
    const result = parseJsonText('{"n": 1e400}')
    expect(result.warnings[0].kind).toBe('unsafe-number')
    expect(result.warnings[0].message).toMatch(/infinity/i)
  })
})

describe('validateJson', () => {
  it('returns null for valid JSON', () => {
    expect(validateJson('{"a":1}')).toBeNull()
    expect(validateJson('[1,2,3]')).toBeNull()
    expect(validateJson('"text"')).toBeNull()
    expect(validateJson('42')).toBeNull()
  })

  it('reports a line and column for a syntax error', () => {
    const issue = validateJson('{\n  "a": 1,\n  "b": 2,\n}')
    expect(issue).not.toBeNull()
    expect(issue!.line).toBeGreaterThan(1)
    expect(issue!.message).not.toMatch(/in JSON at position/i)
  })
})

describe('locate', () => {
  it('converts an offset to line and column', () => {
    expect(locate('abc', 0)).toEqual({ line: 1, column: 1 })
    expect(locate('a\nb', 2)).toEqual({ line: 2, column: 1 })
    expect(locate('a\nbc', 3)).toEqual({ line: 2, column: 2 })
  })
})

describe('sortJsonValue', () => {
  it('sorts keys recursively but keeps array order', () => {
    expect(sortJsonValue({ b: 1, a: { d: 1, c: 2 } })).toEqual({ a: { c: 2, d: 1 }, b: 1 })
    expect(sortJsonValue([3, 1, 2])).toEqual([3, 1, 2])
  })

  it('sorts by code point, not by locale', () => {
    const sorted = Object.keys(sortJsonValue({ a: 1, B: 2, _: 3, é: 4 }) as object)
    expect(sorted).toEqual(['B', '_', 'a', 'é'])
  })

  it('leaves primitives alone', () => {
    expect(sortJsonValue(5)).toBe(5)
    expect(sortJsonValue(null)).toBeNull()
  })
})

describe('formatJson', () => {
  it('honours the indent', () => {
    expect(formatJson({ a: 1 }, 2)).toBe('{\n  "a": 1\n}')
    expect(formatJson({ a: 1 }, 0)).toBe('{"a":1}')
    expect(formatJson({ a: 1 }, '\t')).toBe('{\n\t"a": 1\n}')
  })

  it('clamps an indent the way JSON.stringify does', () => {
    expect(formatJson({ a: 1 }, 20)).toBe(formatJson({ a: 1 }, 10))
    expect(formatJson({ a: 1 }, -4)).toBe('{"a":1}')
    expect(formatJson({ a: 1 }, 2.7)).toBe(formatJson({ a: 1 }, 2))
  })
})

describe('jsonStats', () => {
  it('counts nodes, depth and bytes', () => {
    const stats = jsonStats({ a: [1, 2] }, '{"a":[1,2]}')
    expect(stats.nodes).toBe(4)
    expect(stats.depth).toBe(3)
    expect(stats.bytes).toBe(11)
  })

  it('counts containers and keys, and the minified size', () => {
    const text = '{\n  "a": [1, 2],\n  "b": { "c": null }\n}'
    const value = JSON.parse(text)
    const stats = jsonStats(value, text)
    expect(stats.objects).toBe(2)
    expect(stats.arrays).toBe(1)
    expect(stats.keys).toBe(3)
    expect(stats.compactBytes).toBe(JSON.stringify(value).length)
    expect(stats.compactBytes).toBeLessThan(stats.bytes)
  })

  it('counts multi-byte characters in bytes, not characters', () => {
    expect(jsonStats({ a: 'é' }, '{"a":"é"}').bytes).toBe(10)
  })
})

describe('formatBytes', () => {
  it('switches units at a thousand', () => {
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(999)).toBe('999 B')
    expect(formatBytes(1000)).toBe('1.0 kB')
    expect(formatBytes(12_345)).toBe('12 kB')
    expect(formatBytes(1_500_000)).toBe('1.5 MB')
    expect(formatBytes(2_500_000_000)).toBe('2.5 GB')
  })

  it('refuses nonsense', () => {
    expect(formatBytes(-1)).toBe('—')
    expect(formatBytes(Number.NaN)).toBe('—')
  })
})

describe('errorSnippet', () => {
  it('shows the offending line and a caret under the column', () => {
    const text = '{\n  "a": 1,\n}'
    const issue = parseJsonText(text).issue!
    const snippet = errorSnippet(text, issue)
    expect(snippet.line).toBe('}')
    expect(snippet.caret).toBe('^')
    expect(snippet.truncatedLeft).toBe(false)
    expect(snippet.truncatedRight).toBe(false)
  })

  it('aligns the caret after tabs, which are two spaces wide', () => {
    const text = '[\n\t1,\n\t]'
    const issue = parseJsonText(text).issue!
    const snippet = errorSnippet(text, issue)
    expect(snippet.line).toBe('  ]')
    expect(snippet.caret).toBe('  ^')
  })

  it('windows a very long line around the caret', () => {
    const text = `[${'1'.repeat(400)},]`
    const issue = parseJsonText(text).issue!
    const snippet = errorSnippet(text, issue, 40)
    expect(snippet.line).toHaveLength(40)
    expect(snippet.caret).toHaveLength(40)
    expect(snippet.truncatedLeft).toBe(true)
    expect(snippet.truncatedRight).toBe(false)
    expect(snippet.caret.endsWith('^')).toBe(true)
  })

  it('survives a column past the end of the line', () => {
    const snippet = errorSnippet('abc', { message: '', hint: '', line: 1, column: 99 })
    expect(snippet.line).toBe('abc')
    expect(snippet.caret).toBe('  ^')
  })
})
