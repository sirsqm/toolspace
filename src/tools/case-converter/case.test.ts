import { describe, expect, it } from 'vitest'
import {
  INPUT_LIMIT,
  PREVIEW_LIMIT,
  camelCase,
  clampInput,
  constantCase,
  detectCase,
  dotCase,
  kebabCase,
  lower,
  pascalCase,
  preview,
  reverse,
  sentenceCase,
  slugify,
  snakeCase,
  splitWords,
  textStats,
  titleCase,
  toggleCase,
  transformLines,
  upper,
  words,
} from './case'

describe('splitWords', () => {
  it('splits camel, snake, kebab and spaces', () => {
    expect(splitWords('fooBarBaz')).toEqual(['foo', 'Bar', 'Baz'])
    expect(splitWords('foo_bar-baz')).toEqual(['foo', 'bar', 'baz'])
    expect(splitWords('HTTPServer')).toEqual(['HTTP', 'Server'])
    expect(splitWords('version2Beta')).toEqual(['version', '2', 'Beta'])
  })

  it('keeps accents, scripts and digits instead of dropping them', () => {
    expect(splitWords('café au lait')).toEqual(['café', 'au', 'lait'])
    expect(splitWords('naïveCafé')).toEqual(['naïve', 'Café'])
    expect(splitWords('日本語 テキスト')).toEqual(['日本語', 'テキスト'])
    expect(splitWords('e\u0301te\u0301')).toEqual(['e\u0301te\u0301'])
    expect(words('Café')).toEqual(['café'])
  })

  it('returns nothing for punctuation, emoji and whitespace only', () => {
    expect(splitWords('   ')).toEqual([])
    expect(splitWords('!!!???')).toEqual([])
    expect(splitWords('🎉🎉')).toEqual([])
  })
})

describe('whole-string cases', () => {
  it('upper and lower', () => {
    expect(upper('Abc')).toBe('ABC')
    expect(lower('AbC')).toBe('abc')
    expect(upper('')).toBe('')
  })

  it('sentence case flattens whitespace and capitalises every sentence', () => {
    expect(sentenceCase('hello WORLD')).toBe('Hello world')
    expect(sentenceCase('  hello   world  ')).toBe('Hello world')
    expect(sentenceCase('one thing. another thing! and a third? done')).toBe(
      'One thing. Another thing! And a third? Done',
    )
    expect(sentenceCase('\n\t')).toBe('')
  })

  it('title case keeps the original punctuation', () => {
    expect(titleCase('the lord of the rings')).toBe('The Lord of the Rings')
    expect(titleCase('well-known: a "quote"')).toBe('Well-Known: A "Quote"')
    expect(titleCase('war and peace')).toBe('War and Peace')
  })

  it('title case preserves inner capitals and can keep acronyms', () => {
    expect(titleCase('the iPhone and the eBay store')).toBe('The iPhone and the eBay Store')
    expect(titleCase('the FOX jumps')).toBe('The Fox Jumps')
    expect(titleCase('the FOX jumps', { keepAcronyms: true })).toBe('The FOX Jumps')
    expect(titleCase('the lord of the rings', { smallWords: false })).toBe('The Lord Of The Rings')
  })

  it('title case leaves text without words alone', () => {
    expect(titleCase('')).toBe('')
    expect(titleCase('!!!')).toBe('!!!')
  })
})

describe('identifier cases', () => {
  it('converts basic cases', () => {
    expect(camelCase('hello world')).toBe('helloWorld')
    expect(pascalCase('hello world')).toBe('HelloWorld')
    expect(snakeCase('helloWorld')).toBe('hello_world')
    expect(kebabCase('hello_world')).toBe('hello-world')
    expect(constantCase('hello world')).toBe('HELLO_WORLD')
    expect(dotCase('hello world')).toBe('hello.world')
  })

  it('keeps accented letters rather than silently dropping them', () => {
    expect(camelCase('café au lait')).toBe('caféAuLait')
    expect(kebabCase('naïve Café')).toBe('naïve-café')
    expect(pascalCase('über alles')).toBe('ÜberAlles')
  })

  it('returns an empty string for input with no words', () => {
    expect(camelCase('---')).toBe('')
    expect(snakeCase('   ')).toBe('')
    expect(constantCase('🎉')).toBe('')
  })

  it('slugify folds accents and trims dashes', () => {
    expect(slugify('Café au lait')).toBe('cafe-au-lait')
    expect(slugify('  --Hello, World!--  ')).toBe('hello-world'
    )
    expect(slugify('日本語')).toBe('日本語')
  })
})

describe('toggle and reverse', () => {
  it('toggles each character', () => {
    expect(toggleCase('AbC')).toBe('aBc')
    expect(toggleCase('a1')).toBe('A1')
  })

  it('reverses by grapheme so emoji and accents survive', () => {
    expect(reverse('abc')).toBe('cba')
    expect(reverse('a😀b')).toBe('b😀a')
    expect(reverse('e\u0301x')).toBe('xe\u0301')
    expect(reverse('👨‍👩‍👧ab')).toBe('ba👨‍👩‍👧')
  })
})

describe('preview and clamping', () => {
  it('leaves short values alone', () => {
    expect(preview('short')).toBe('short')
    expect(preview('x'.repeat(PREVIEW_LIMIT))).toHaveLength(PREVIEW_LIMIT)
  })

  it('shortens long values and never splits a surrogate pair', () => {
    const long = 'a'.repeat(PREVIEW_LIMIT + 10)
    expect(preview(long)).toBe(`${'a'.repeat(PREVIEW_LIMIT)}…`)
    const emoji = `${'a'.repeat(PREVIEW_LIMIT - 1)}😀tail`
    expect(preview(emoji)).toBe(`${'a'.repeat(PREVIEW_LIMIT - 1)}…`)
    expect([...preview(emoji)].at(-1)).toBe('…')
  })

  it('clamps huge pastes at the limit', () => {
    const ok = clampInput('hello')
    expect(ok).toEqual({ text: 'hello', truncated: false })
    const huge = clampInput('a'.repeat(INPUT_LIMIT + 5))
    expect(huge.truncated).toBe(true)
    expect(huge.text).toHaveLength(INPUT_LIMIT)
    expect(clampInput('a'.repeat(INPUT_LIMIT)).truncated).toBe(false)
  })
})

describe('textStats', () => {
  it('counts code points, words and lines', () => {
    expect(textStats('')).toEqual({ characters: 0, words: 0, lines: 0 })
    expect(textStats('one two\nthree')).toEqual({ characters: 13, words: 3, lines: 2 })
    expect(textStats('😀')).toEqual({ characters: 1, words: 0, lines: 1 })
    expect(textStats('a\n')).toEqual({ characters: 2, words: 1, lines: 2 })
  })
})

describe('detectCase', () => {
  it('names the common styles', () => {
    expect(detectCase('')).toBe('')
    expect(detectCase('helloWorld')).toBe('camelCase')
    expect(detectCase('HelloWorld')).toBe('PascalCase')
    expect(detectCase('hello_world')).toBe('snake_case')
    expect(detectCase('HELLO_WORLD')).toBe('CONSTANT_CASE')
    expect(detectCase('hello-world')).toBe('kebab-case')
    expect(detectCase('hello.world')).toBe('dot.case')
    expect(detectCase('hello world')).toBe('lower case')
    expect(detectCase('HELLO WORLD')).toBe('UPPER CASE')
    expect(detectCase('Hello World')).toBe('Title Case')
    expect(detectCase('The Lord of the Rings')).toBe('Title Case')
    expect(detectCase('The quick brown fox.')).toBe('Sentence case')
    expect(detectCase('the Quick brown FOX')).toBe('mixed case')
  })
})

describe('transformLines', () => {
  const base = { trim: false, dedupe: false, reverse: false } as const

  it('trims, dedupes and reverses', () => {
    const input = '  b \n a \n b\n\n'
    expect(transformLines(input, { ...base, trim: true, dedupe: true, sort: 'az' })).toBe('a\nb')
    expect(transformLines('a\nb', { ...base, reverse: true })).toBe('b\na')
  })

  it('sorts naturally so 2 comes before 10', () => {
    const input = 'item10\nitem2\nitem1'
    expect(transformLines(input, { ...base, sort: 'az' })).toBe('item1\nitem2\nitem10')
    expect(transformLines(input, { ...base, sort: 'za' })).toBe('item10\nitem2\nitem1')
  })

  it('sorts by length with a stable alphabetical tie-break', () => {
    const input = 'bbb\na\naa\nccc'
    expect(transformLines(input, { ...base, sort: 'short' })).toBe('a\naa\nbbb\nccc')
    expect(transformLines(input, { ...base, sort: 'long' })).toBe('bbb\nccc\naa\na')
  })

  it('keeps the original order when sort is off', () => {
    expect(transformLines('b\na', base)).toBe('b\na')
  })

  it('applies reverse after sorting', () => {
    expect(transformLines('b\na', { ...base, sort: 'az', reverse: true })).toBe('b\na')
  })

  it('normalises CRLF and lone CR before splitting', () => {
    expect(transformLines('b\r\na\r\n', { ...base, trim: true, sort: 'az' })).toBe('a\nb')
    expect(transformLines('b\ra', { ...base })).toBe('b\na')
  })

  it('handles empty input and single lines', () => {
    expect(transformLines('', base)).toBe('')
    expect(transformLines('only', { ...base, trim: true, sort: 'az' })).toBe('only')
  })
})
