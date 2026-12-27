/** Text statistics and common readability scores. */

export interface TextStats {
  characters: number
  charactersNoSpaces: number
  /**
   * Unicode code points. Differs from `characters` (UTF-16 code units) when
   * the text holds emoji or other astral characters, which count twice there.
   */
  codePoints: number
  words: number
  sentences: number
  paragraphs: number
  lines: number
  uniqueWords: number
  /** Average word length in characters. */
  averageWordLength: number
  /** Total syllables across every word. */
  syllables: number
  /** Words with three or more syllables — Gunning Fog's "complex" words. */
  complexWords: number
  readingSeconds: number
  speakingSeconds: number
  fleschReadingEase: number
  fleschKincaidGrade: number
  gunningFog: number
  longestWord: string
  /**
   * False when the text is not mostly Latin-script prose. The Flesch and
   * Gunning Fog formulas count English syllables, so on Cyrillic, CJK or
   * digit-only text they return a confident but meaningless score; callers
   * should hide those numbers rather than present them.
   */
  readabilityAvailable: boolean
}

/** A word starts and ends on a letter or digit, so a lone dash or quote is not one. */
const WORD_PATTERN = /[\p{L}\p{N}](?:[\p{L}\p{N}'’-]*[\p{L}\p{N}])?/gu

/** Split into words, ignoring punctuation. */
export function countWords(text: string): string[] {
  return text.match(WORD_PATTERN) ?? []
}

const TERMINATOR = /[.!?…]/
const CLOSING_MARK = /["'”’)\]]/

/** "J. Smith": a single capital followed by a full stop is an initial, not a sentence end. */
function isLoneInitial(text: string, index: number): boolean {
  if (!/[A-Z]/.test(text[index] ?? '')) return false
  const before = text[index - 1]
  if (before !== undefined && !/\s/.test(before)) return false
  let next = index + 1
  // Step over the full stop itself and any spaces before the next word.
  while (next < text.length && (TERMINATOR.test(text[next]) || /\s/.test(text[next]))) next++
  return next < text.length && /[\p{Lu}\p{N}]/u.test(text[next])
}

/** Lower-case word (letters and dots only) that ends at the full stop. */
function tokenBefore(text: string, dotIndex: number): string {
  let start = dotIndex
  while (start > 0 && /[A-Za-z.]/.test(text[start - 1])) start--
  return text.slice(start, dotIndex).toLowerCase()
}

/** Titles whose full stop never ends a sentence. "etc." is deliberately absent. */
const ABBREVIATIONS = new Set(['mr', 'mrs', 'ms', 'dr', 'prof', 'sr', 'jr', 'st', 'vs', 'fig'])

function isAbbreviation(text: string, dotIndex: number): boolean {
  const token = tokenBefore(text, dotIndex)
  if (token && ABBREVIATIONS.has(token)) return true
  // Initialisms: "U.S", "a.m" — every dotted segment is short.
  if (token.includes('.') && token.split('.').every((part) => part.length <= 2)) return true
  // The first stop of a dotted abbreviation: "e.g." / "i.e." / "a.m.".
  const next = text[dotIndex + 1] ?? ''
  return /[A-Za-z]/.test(next) && text[dotIndex + 2] === '.'
}

export function countSentences(text: string): number {
  const trimmed = text.trim()
  if (!trimmed) return 0
  let count = 0
  let hasContent = false
  let index = 0
  while (index < trimmed.length) {
    const ch = trimmed[index]
    if (TERMINATOR.test(ch)) {
      const prev = trimmed[index - 1] ?? ''
      const next = trimmed[index + 1] ?? ''
      // A full stop between digits is a decimal point ("3.14"), not an ending.
      if (ch === '.' && /\d/.test(prev) && /\d/.test(next)) {
        hasContent = true
        index++
        continue
      }
      if (ch === '.' && isLoneInitial(trimmed, index - 1)) {
        hasContent = true
        index++
        continue
      }
      if (ch === '.' && isAbbreviation(trimmed, index)) {
        hasContent = true
        index++
        continue
      }
      // "Really?!" and "Wait..." are one ending; trailing closing quotes stay with it.
      while (index < trimmed.length && (TERMINATOR.test(trimmed[index]) || CLOSING_MARK.test(trimmed[index]))) {
        index++
      }
      count++
      hasContent = false
      continue
    }
    if (!/\s/.test(ch)) hasContent = true
    index++
  }
  if (hasContent) count++
  return count
}

/** Lower-case Latin letters of a word, with accents folded off ("café" → "cafe"). */
function latinLetters(word: string): string {
  return word
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z]/g, '')
}

/** Rough English syllable count. Heuristic, but stable and testable. */
export function countSyllables(word: string): number {
  const w = latinLetters(word)
  if (!w) return 0
  if (w.length <= 3) return 1
  const cleaned = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '')
  const groups = cleaned.match(/[aeiouy]{1,2}/g)
  return Math.max(1, groups ? groups.length : 1)
}

/** How much of the text's letters are Latin-script — the formulas assume it. */
function latinLetterShare(text: string): { letters: number; latin: number } {
  // Two regex scans beat a per-character loop with a property test each.
  const letters = text.match(/\p{L}/gu)?.length ?? 0
  const latin = text.match(/\p{Script=Latin}/gu)?.length ?? 0
  return { letters, latin }
}

export function analyzeText(text: string): TextStats {
  const words = countWords(text)
  const sentences = countSentences(text)
  const paragraphs = text.split(/\n\s*\n/).filter((p) => p.trim().length > 0).length
  const lower = words.map((w) => w.toLowerCase())
  const syllableCounts = words.map((w) => countSyllables(w))
  const totalSyllables = syllableCounts.reduce((sum, n) => sum + n, 0)
  const wordCount = words.length

  const safeWords = Math.max(1, wordCount)
  const safeSentences = Math.max(1, sentences)
  const syllablesPerWord = totalSyllables / safeWords
  const wordsPerSentence = wordCount / safeSentences
  const { letters, latin } = latinLetterShare(text)
  const readabilityAvailable = letters > 0 && latin / letters >= 0.6

  const fleschReadingEase = readabilityAvailable
    ? 206.835 - 1.015 * wordsPerSentence - 84.6 * syllablesPerWord
    : 0
  const fleschKincaidGrade = readabilityAvailable
    ? 0.39 * wordsPerSentence + 11.8 * syllablesPerWord - 15.59
    : 0
  const complexWords = syllableCounts.filter((n) => n >= 3).length
  const gunningFog = readabilityAvailable ? 0.4 * (wordsPerSentence + 100 * (complexWords / safeWords)) : 0

  const longest = words.reduce((longest, w) => (w.length > longest.length ? w : longest), '')

  return {
    characters: text.length,
    charactersNoSpaces: text.replace(/\s/g, '').length,
    codePoints: [...text].length,
    words: wordCount,
    sentences,
    paragraphs,
    lines: text.length === 0 ? 0 : text.split('\n').length,
    uniqueWords: new Set(lower).size,
    averageWordLength: wordCount ? words.reduce((sum, w) => sum + w.length, 0) / wordCount : 0,
    syllables: totalSyllables,
    complexWords,
    readingSeconds: Math.round((wordCount / 225) * 60),
    speakingSeconds: Math.round((wordCount / 140) * 60),
    fleschReadingEase,
    fleschKincaidGrade,
    gunningFog,
    longestWord: longest,
    readabilityAvailable,
  }
}

/** Human-readable label for a Flesch reading-ease score. */
export function readingEaseLabel(score: number): string {
  if (score >= 90) return 'very easy (5th grade)'
  if (score >= 80) return 'easy (6th grade)'
  if (score >= 70) return 'fairly easy (7th grade)'
  if (score >= 60) return 'standard (8th–9th grade)'
  if (score >= 50) return 'fairly hard (10th–12th)'
  if (score >= 30) return 'hard (college)'
  return 'very hard (college graduate)'
}

/** Short verdict for a Flesch–Kincaid grade: what school year it reads like. */
export function gradeLabel(grade: number): string {
  if (grade <= 1) return 'first grade or below'
  if (grade <= 5) return 'primary school'
  if (grade <= 8) return 'middle school'
  if (grade <= 12) return 'high school'
  if (grade <= 16) return 'college'
  return 'college graduate'
}
