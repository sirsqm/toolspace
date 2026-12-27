import { describe, expect, it } from 'vitest'
import {
  analyzeText,
  countSentences,
  countSyllables,
  countWords,
  gradeLabel,
  readingEaseLabel,
} from './stats'

describe('countWords', () => {
  it('ignores punctuation', () => {
    expect(countWords('Hello, world!')).toEqual(['Hello', 'world'])
    expect(countWords("don't stop")).toEqual(["don't", 'stop'])
  })

  it('keeps hyphenated and curly-apostrophe words whole', () => {
    expect(countWords('well-known don’t')).toEqual(['well-known', 'don’t'])
  })

  it('does not count lone punctuation as a word', () => {
    expect(countWords('— - " \' )')).toEqual([])
    expect(countWords('a - b')).toEqual(['a', 'b'])
  })

  it('counts letters from any script and mixes with digits', () => {
    expect(countWords('Привет мир')).toEqual(['Привет', 'мир'])
    expect(countWords('v2 is out')).toEqual(['v2', 'is', 'out'])
  })

  it('ignores emoji', () => {
    expect(countWords('Hello 👋 world')).toEqual(['Hello', 'world'])
  })
})

describe('countSentences', () => {
  it('counts terminators', () => {
    expect(countSentences('One. Two! Three?')).toBe(3)
  })

  it('counts a trailing fragment as a sentence', () => {
    expect(countSentences('One. Two')).toBe(2)
  })

  it('returns zero for empty input', () => {
    expect(countSentences('   ')).toBe(0)
  })

  it('treats a run of terminators and closing quotes as one ending', () => {
    expect(countSentences('Really?! Yes... "Fine."')).toBe(3)
  })

  it('does not split decimals into sentences', () => {
    expect(countSentences('Pi is 3.14. Done.')).toBe(2)
  })

  it('does not split after a single-letter initial', () => {
    expect(countSentences('J. Smith met A. Jones.')).toBe(1)
  })

  it('handles text with no terminator at all', () => {
    expect(countSentences('just a fragment')).toBe(1)
  })
})

describe('countSyllables', () => {
  it('counts vowel groups', () => {
    expect(countSyllables('cat')).toBe(1)
    expect(countSyllables('hello')).toBe(2)
    expect(countSyllables('banana')).toBe(3)
  })

  it('folds accents off before counting', () => {
    expect(countSyllables('café')).toBeGreaterThan(0)
  })

  it('returns zero for words with no Latin letters', () => {
    expect(countSyllables('Привет')).toBe(0)
    expect(countSyllables('123')).toBe(0)
  })
})

describe('analyzeText', () => {
  it('counts basics', () => {
    const stats = analyzeText('The quick brown fox. It jumps!')
    expect(stats.words).toBe(6)
    expect(stats.sentences).toBe(2)
    expect(stats.characters).toBe(30)
    expect(stats.longestWord).toBe('quick')
  })

  it('computes reading times from word count', () => {
    const stats = analyzeText(Array.from({ length: 450 }, () => 'word').join(' '))
    expect(stats.readingSeconds).toBe(120)
    expect(stats.speakingSeconds).toBeGreaterThan(150)
  })

  it('handles empty input without NaN', () => {
    const stats = analyzeText('')
    expect(stats.fleschReadingEase).toBe(0)
    expect(stats.fleschKincaidGrade).toBe(0)
    expect(Number.isNaN(stats.gunningFog)).toBe(false)
  })

  it('reports zero lines for empty input but one line per newline otherwise', () => {
    expect(analyzeText('').lines).toBe(0)
    expect(analyzeText('a\nb\nc').lines).toBe(3)
  })

  it('counts unique words case-insensitively', () => {
    expect(analyzeText('The the THE').uniqueWords).toBe(1)
  })

  it('counts paragraphs split by blank lines', () => {
    expect(analyzeText('one\n\ntwo\n\nthree').paragraphs).toBe(3)
  })

  it('reports total syllables and complex words', () => {
    const stats = analyzeText('The cat sat. Communication is important.')
    expect(stats.syllables).toBeGreaterThan(0)
    expect(stats.complexWords).toBeGreaterThanOrEqual(1)
  })

  it('scores Latin-script English prose', () => {
    const stats = analyzeText('The quick brown fox jumps over the lazy dog.')
    expect(stats.readabilityAvailable).toBe(true)
    expect(stats.fleschReadingEase).not.toBe(0)
    expect(stats.gunningFog).toBeGreaterThan(0)
  })

  it('withholds readability scores for non-Latin or digit-only text', () => {
    for (const text of ['Привет мир. Как дела?', '你好 世界。', '123 456 789']) {
      const stats = analyzeText(text)
      expect(stats.words).toBeGreaterThan(0)
      expect(stats.readabilityAvailable).toBe(false)
      expect(stats.fleschReadingEase).toBe(0)
      expect(stats.gunningFog).toBe(0)
    }
  })

  it('never returns a negative average word length', () => {
    expect(analyzeText('').averageWordLength).toBe(0)
  })
})

describe('readingEaseLabel', () => {
  it('maps ranges to labels', () => {
    expect(readingEaseLabel(95)).toMatch(/very easy/)
    expect(readingEaseLabel(65)).toMatch(/standard/)
    expect(readingEaseLabel(10)).toMatch(/very hard/)
  })

  it('uses inclusive lower bounds at each band', () => {
    expect(readingEaseLabel(90)).toMatch(/very easy/)
    expect(readingEaseLabel(89.9)).toMatch(/^easy/)
    expect(readingEaseLabel(80)).toMatch(/^easy/)
    expect(readingEaseLabel(79.9)).toMatch(/fairly easy/)
    expect(readingEaseLabel(60)).toMatch(/standard/)
    expect(readingEaseLabel(50)).toMatch(/fairly hard/)
    expect(readingEaseLabel(30)).toMatch(/^hard/)
    expect(readingEaseLabel(29.9)).toMatch(/very hard/)
  })
})

describe('gradeLabel', () => {
  it('maps grade numbers to school stages', () => {
    expect(gradeLabel(0)).toBe('first grade or below')
    expect(gradeLabel(5)).toBe('primary school')
    expect(gradeLabel(8)).toBe('middle school')
    expect(gradeLabel(12)).toBe('high school')
    expect(gradeLabel(16)).toBe('college')
    expect(gradeLabel(20)).toBe('college graduate')
  })
})

describe('countSentences abbreviations', () => {
  it('does not end a sentence after a title', () => {
    expect(countSentences('Dr. Smith arrived. He smiled.')).toBe(2)
  })

  it('handles dotted abbreviations like e.g. and U.S.', () => {
    expect(countSentences('Use e.g. this example. It works.')).toBe(2)
    expect(countSentences('The U.S. team won. Great.')).toBe(2)
    expect(countSentences('Meet at 10 a.m. tomorrow.')).toBe(1)
  })

  it('still ends a sentence at etc.', () => {
    expect(countSentences('Bring pens, etc. Then leave.')).toBe(2)
  })
})

describe('analyzeText unicode accounting', () => {
  it('reports UTF-16 characters and code points separately', () => {
    const stats = analyzeText('Hi 👋')
    expect(stats.characters).toBe(5)
    expect(stats.codePoints).toBe(4)
    expect(stats.words).toBe(1)
  })

  it('keeps the two counts equal for plain text', () => {
    const stats = analyzeText('plain ascii')
    expect(stats.codePoints).toBe(stats.characters)
  })
})
