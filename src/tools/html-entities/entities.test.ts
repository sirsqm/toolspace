import { describe, expect, it } from 'vitest'
import {
  codePointCount,
  codePoints,
  decode,
  decodeReport,
  encode,
  entityCatalogue,
  NAMED,
  namedEntities,
  searchEntities,
  stripTags,
} from './entities'

describe('encode', () => {
  it('escapes the characters that break HTML', () => {
    expect(encode('<a href="x">')).toBe('&lt;a href=&quot;x&quot;&gt;')
    expect(encode('Tom & Jerry')).toBe('Tom &amp; Jerry')
  })

  it('escapes apostrophes', () => {
    expect(encode("it's")).toBe('it&#39;s')
  })

  it('can leave quotes alone', () => {
    expect(encode(`<a href="x">`, { quotes: false })).toBe('&lt;a href="x"&gt;')
  })

  it('can escape every non-ASCII character', () => {
    expect(encode('café', { all: true })).toBe('caf&#233;')
    expect(encode('☕', { all: true })).toBe('&#9749;')
  })

  it('writes numeric references in hex when asked', () => {
    expect(encode('café', { all: true, hex: true })).toBe('caf&#xe9;')
    expect(encode('☕', { all: true, hex: true })).toBe('&#x2615;')
    expect(encode('😀', { all: true, hex: true })).toBe('&#x1f600;')
  })

  it('keeps the ampersand named even in hex mode', () => {
    expect(encode('a & b', { all: true, hex: true })).toBe('a &amp; b')
  })

  it('leaves plain text untouched', () => {
    expect(encode('Hello world')).toBe('Hello world')
  })

  it('escapes the ampersand only once', () => {
    expect(encode('&amp;')).toBe('&amp;amp;')
  })

  it('handles an empty string', () => {
    expect(encode('')).toBe('')
  })
})

describe('decode', () => {
  it('decodes named entities', () => {
    expect(decode('&lt;p&gt;')).toBe('<p>')
    expect(decode('Tom &amp; Jerry')).toBe('Tom & Jerry')
    expect(decode('&copy; 2024')).toBe('© 2024')
  })

  it('decodes decimal and hex references', () => {
    expect(decode('&#169;')).toBe('©')
    expect(decode('&#xA9;')).toBe('©')
    expect(decode('&#x1F600;')).toBe('😀')
  })

  it('decodes the wider named set', () => {
    expect(decode('a&emsp;b')).toBe('a\u2003b')
    expect(decode('&micro;m')).toBe('\u00b5m')
    expect(decode('&shy;')).toBe('\u00ad')
  })

  it('leaves unknown entities alone', () => {
    expect(decode('&notreal;')).toBe('&notreal;')
    expect(decode('a & b')).toBe('a & b')
  })

  it('round-trips what encode produces', () => {
    for (const text of ['<p class="x">', 'Tom & Jerry', "it's", 'café ☕']) {
      expect(decode(encode(text))).toBe(text)
    }
  })

  it('round-trips hex references', () => {
    for (const text of ['café ☕', '😀 ok']) {
      expect(decode(encode(text, { all: true, hex: true }))).toBe(text)
    }
  })

  it('ignores invalid code points', () => {
    expect(decode('&#xD800;')).toBe('&#xD800;')
    expect(decode('&#9999999999;')).toBe('&#9999999999;')
  })
})

describe('decodeReport', () => {
  it('reports nothing for text it can read', () => {
    const report = decodeReport('<p>Tom &amp; Jerry</p> &#169;')
    expect(report.text).toBe('<p>Tom & Jerry</p> ©')
    expect(report.problems).toEqual([])
  })

  it('names an unknown entity and leaves it in place', () => {
    const report = decodeReport('a &bogus; b')
    expect(report.text).toBe('a &bogus; b')
    expect(report.problems).toHaveLength(1)
    expect(report.problems[0]).toMatchObject({ kind: 'unknown-entity', raw: '&bogus;', index: 2 })
    expect(report.problems[0].message).toContain('not a known entity name')
  })

  it('flags a reference above the Unicode range', () => {
    const report = decodeReport('&#9999999999;')
    expect(report.problems[0]).toMatchObject({ kind: 'invalid-code-point', raw: '&#9999999999;' })
    expect(report.problems[0].message).toContain('U+10FFFF')
  })

  it('flags a surrogate half', () => {
    const report = decodeReport('&#xD800;')
    expect(report.problems[0]).toMatchObject({ kind: 'invalid-code-point', raw: '&#xD800;' })
    expect(report.problems[0].message).toContain('surrogate')
  })

  it('flags the null character', () => {
    const report = decodeReport('&#0;')
    expect(report.problems[0].kind).toBe('invalid-code-point')
    expect(report.problems[0].message).toContain('null character')
  })

  it('flags a reference with no closing semicolon', () => {
    const report = decodeReport('&amp please')
    expect(report.text).toBe('&amp please')
    expect(report.problems[0]).toMatchObject({ kind: 'unterminated', raw: '&amp' })
    expect(report.problems[0].message).toContain('no closing semicolon')
  })

  it('flags a numeric reference with no semicolon', () => {
    expect(decodeReport('&#169 x').problems[0]).toMatchObject({ kind: 'unterminated', raw: '&#169' })
  })

  it('does not flag a bare ampersand', () => {
    expect(decodeReport('Tom & Jerry').problems).toEqual([])
    expect(decodeReport('a & 1').problems).toEqual([])
  })

  it('reports the offset of each problem in the input', () => {
    const report = decodeReport('&amp; &bogus;')
    expect(report.problems.map((problem) => problem.index)).toEqual([6])
  })

  it('collects several problems from one input', () => {
    const report = decodeReport('&bogus; &#xD800; &amp')
    expect(report.problems.map((problem) => problem.kind)).toEqual([
      'unknown-entity',
      'invalid-code-point',
      'unterminated',
    ])
    expect(report.text).toBe('&bogus; &#xD800; &amp')
  })

  it('keeps readable text around a problem', () => {
    const report = decodeReport('&lt;b&gt; &bogus; &lt;/b&gt;')
    expect(report.text).toBe('<b> &bogus; </b>')
    expect(report.problems).toHaveLength(1)
  })

  it('handles empty input', () => {
    expect(decodeReport('')).toEqual({ text: '', problems: [] })
  })

  it('decodes every reference in a long run', () => {
    const source = '&lt;'.repeat(500)
    const report = decodeReport(source)
    expect(report.text).toBe('<'.repeat(500))
    expect(report.problems).toEqual([])
  })
})

describe('stripTags', () => {
  it('removes markup and decodes entities', () => {
    expect(stripTags('<p>Hello <b>world</b></p>')).toBe('Hello world')
    expect(stripTags('<a title="x">link</a>')).toBe('link')
  })

  it('collapses runs of spaces', () => {
    expect(stripTags('<p>a</p>   <p>b</p>')).toBe('a b')
  })

  it('decodes entities inside the text', () => {
    expect(stripTags('<p>Tom &amp; Jerry</p>')).toBe('Tom & Jerry')
  })

  it('keeps a greater-than sign inside an attribute', () => {
    expect(stripTags('<a title="a > b">x</a>')).toBe('x')
    expect(stripTags(`<a title='a > b'>y</a>`)).toBe('y')
  })

  it('keeps a less-than sign that is not markup', () => {
    expect(stripTags('1 < 2 and 3 > 2')).toBe('1 < 2 and 3 > 2')
    expect(stripTags('<3')).toBe('<3')
  })

  it('drops comments, doctypes and processing instructions', () => {
    expect(stripTags('a<!-- hidden -->b')).toBe('ab')
    expect(stripTags('<!DOCTYPE html><p>hi</p>')).toBe('hi')
    expect(stripTags('<?xml version="1.0"?>hi')).toBe('hi')
  })

  it('drops script and style contents', () => {
    expect(stripTags('<style>p { color: red }</style><p>hi</p>')).toBe('hi')
    expect(stripTags('<script>if (1 < 2) alert("x")</script>done')).toBe('done')
  })

  it('survives an unclosed tag or script', () => {
    expect(stripTags('<p>open')).toBe('open')
    expect(stripTags('<script>never closed')).toBe('')
  })

  it('keeps self-closing and void tags out of the text', () => {
    expect(stripTags('a<br>b<hr/>c')).toBe('abc')
  })

  it('handles empty input', () => {
    expect(stripTags('')).toBe('')
  })
})

describe('namedEntities', () => {
  it('lists the characters that have a named entity', () => {
    const rows = namedEntities('© ® &')
    expect(rows.map((row) => row.name)).toEqual(['copy', 'reg', 'amp'])
    expect(rows[0].entity).toBe('&copy;')
  })

  it('does not repeat a character', () => {
    expect(namedEntities('&&').map((row) => row.name)).toEqual(['amp'])
  })

  it('ignores characters without a name', () => {
    expect(namedEntities('abc')).toEqual([])
  })

  it('ignores control characters', () => {
    expect(namedEntities('\n\t')).toEqual([])
  })
})

describe('codePoints', () => {
  it('lists every character with its code point', () => {
    const rows = codePoints('Aé')
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({ char: 'A', codePoint: 65 })
    expect(rows[1]).toMatchObject({ char: 'é', codePoint: 233, entity: '&#233;' })
  })

  it('handles astral characters as one entry', () => {
    const rows = codePoints('😀')
    expect(rows).toHaveLength(1)
    expect(rows[0].codePoint).toBe(128512)
  })

  it('stops at the limit', () => {
    expect(codePoints('abcdef', 3).map((row) => row.char)).toEqual(['a', 'b', 'c'])
    expect(codePoints('abc', 0)).toEqual([])
  })

  it('names the entity when the character has one', () => {
    expect(codePoints('©')[0].entity).toBe('&copy;')
  })
})

describe('codePointCount', () => {
  it('counts ASCII by its length', () => {
    expect(codePointCount('hello')).toBe(5)
    expect(codePointCount('')).toBe(0)
  })

  it('counts an astral character once', () => {
    expect(codePointCount('😀')).toBe(1)
    expect(codePointCount('a😀b')).toBe(3)
  })

  it('agrees with the inspector row count', () => {
    const text = 'a😀b é'
    expect(codePointCount(text)).toBe(codePoints(text).length)
  })
})

describe('entityCatalogue', () => {
  it('lists every named entity sorted by name', () => {
    const rows = entityCatalogue()
    expect(rows.length).toBe(Object.keys(NAMED).length)
    const names = rows.map((row) => row.name)
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)))
    expect(rows.find((row) => row.name === 'copy')).toMatchObject({ entity: '&copy;', char: '©', code: 'U+00A9' })
  })

  it('writes a padded four-digit code point', () => {
    expect(entityCatalogue().find((row) => row.name === 'amp')!.code).toBe('U+0026')
  })
})

describe('searchEntities', () => {
  it('returns the whole catalogue for an empty query', () => {
    expect(searchEntities('')).toHaveLength(entityCatalogue().length)
    expect(searchEntities('   ')).toHaveLength(entityCatalogue().length)
  })

  it('matches part of a name', () => {
    const quotes = searchEntities('quo').map((row) => row.name)
    expect(quotes).toContain('quot')
    expect(quotes.every((name) => name.includes('quo'))).toBe(true)
    expect(searchEntities('arr').map((row) => row.name)).toEqual(['darr', 'harr', 'larr', 'rarr', 'uarr'])
  })

  it('ignores the ampersand and semicolon around a name', () => {
    expect(searchEntities('&copy;').map((row) => row.name)).toEqual(['copy'])
    expect(searchEntities('&copy').map((row) => row.name)).toEqual(['copy'])
  })

  it('matches the character itself', () => {
    expect(searchEntities('©').map((row) => row.name)).toEqual(['copy'])
    expect(searchEntities('…').map((row) => row.name)).toEqual(['hellip'])
  })

  it('matches a code point in hex, bare hex or decimal', () => {
    expect(searchEntities('U+00A9').map((row) => row.name)).toEqual(['copy'])
    expect(searchEntities('a9').map((row) => row.name)).toEqual(['copy'])
    expect(searchEntities('169').map((row) => row.name)).toEqual(['copy'])
  })

  it('finds nothing for an unknown query', () => {
    expect(searchEntities('notanentity')).toEqual([])
  })

  it('is case insensitive', () => {
    expect(searchEntities('COPY').map((row) => row.name)).toEqual(['copy'])
    expect(searchEntities('u+00e9').map((row) => row.name)).toEqual([])
  })
})
