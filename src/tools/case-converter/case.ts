/** Unicode-aware word splitting and case conversion for the text transformer. */

/** Longest input the converter will process; the rest is reported, not dropped silently. */
export const INPUT_LIMIT = 200_000

/** Longest single result rendered in a row; Copy still copies the whole value. */
export const PREVIEW_LIMIT = 400

/** Split an identifier-ish string into words, keeping accents and non-Latin scripts. */
export function splitWords(input: string): string[] {
  return input
    .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1 $2')
    .replace(/(\p{Lu}+)(\p{Lu}\p{Ll})/gu, '$1 $2')
    .replace(/([\p{L}\p{M}])(\p{N})/gu, '$1 $2')
    .replace(/(\p{N})(\p{L})/gu, '$1 $2')
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean)
}

/** Lowercase words, the shared base for the identifier cases. */
export function words(input: string): string[] {
  return splitWords(input).map((word) => word.toLowerCase())
}

export function upper(input: string): string {
  return input.toUpperCase()
}

export function lower(input: string): string {
  return input.toLowerCase()
}

/**
 * Sentence case: one line, one space between words, and the first letter of
 * every sentence capitalised — not just the first letter of the paste.
 */
export function sentenceCase(input: string): string {
  const flat = input.replace(/\s+/g, ' ').trim()
  if (!flat) return ''
  return flat
    .toLowerCase()
    .replace(/(^|[.!?]\s+)(\p{L})/gu, (_match, lead: string, letter: string) => lead + letter.toUpperCase())
}

export interface TitleOptions {
  /** Keep words that arrive fully uppercase (FOX, API) instead of title-casing them. */
  keepAcronyms?: boolean
  /** Lowercase short joining words (of, the, and) unless first or last. */
  smallWords?: boolean
}

const SMALL_WORDS = new Set([
  'a', 'an', 'the', 'and', 'but', 'or', 'nor', 'for', 'so', 'yet', 'as', 'at', 'by', 'in',
  'of', 'off', 'on', 'per', 'to', 'up', 'via', 'vs', 'from', 'into', 'onto', 'over', 'than',
  'with', 'within', 'is', 'it', 'if',
])

/** Words that already carry an interior capital — iPhone, McDonald, eBay. */
const MIXED_CASE = /^(\p{Ll}[\p{L}\p{M}]*\p{Lu}|\p{Lu}\p{Ll}+\p{Lu})/u

/**
 * Title case that keeps the original punctuation. Words are capitalised in
 * place, so `well-known: a "quote"` becomes `Well-Known: A "Quote"` rather
 * than collapsing to space-separated tokens.
 */
export function titleCase(input: string, options: TitleOptions = {}): string {
  const keepAcronyms = options.keepAcronyms ?? false
  const smallWords = options.smallWords ?? true
  const parts = input.split(/(\p{L}[\p{L}\p{M}\p{N}'’]*)/gu)
  const wordIndexes = parts
    .map((part, index) => (index % 2 === 1 && part.length > 0 ? index : -1))
    .filter((index) => index >= 0)
  if (wordIndexes.length === 0) return input
  const first = wordIndexes[0]
  const last = wordIndexes[wordIndexes.length - 1]
  for (const index of wordIndexes) {
    const word = parts[index]
    // A word after a colon, dash or full stop starts a new clause, so it is
    // capitalised even when it is otherwise a small joining word.
    const afterBreak = index > 0 && /[:.!?—–]\s*$/.test(parts[index - 1])
    const edge = index === first || index === last || afterBreak
    if (keepAcronyms && word.length > 1 && /\p{Lu}/u.test(word) && word === word.toUpperCase()) continue
    if (MIXED_CASE.test(word) && word !== word.toUpperCase()) continue
    const lowered = word.toLowerCase()
    if (!edge && smallWords && SMALL_WORDS.has(lowered)) {
      parts[index] = lowered
      continue
    }
    parts[index] = capitalize(lowered)
  }
  return parts.join('')
}

export function camelCase(input: string): string {
  return words(input)
    .map((word, index) => (index === 0 ? word : capitalize(word)))
    .join('')
}

export function pascalCase(input: string): string {
  return words(input).map(capitalize).join('')
}

export function snakeCase(input: string): string {
  return words(input).join('_')
}

export function kebabCase(input: string): string {
  return words(input).join('-')
}

export function constantCase(input: string): string {
  return words(input).join('_').toUpperCase()
}

export function dotCase(input: string): string {
  return words(input).join('.')
}

/** URL slug: accents folded to ASCII, everything but letters and digits becomes a dash. */
export function slugify(input: string): string {
  return input
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
}

export function toggleCase(input: string): string {
  return [...input]
    .map((char) => (char === char.toUpperCase() ? char.toLowerCase() : char.toUpperCase()))
    .join('')
}

interface SegmenterLike {
  segment(input: string): Iterable<{ segment: string }>
}

const graphemes: SegmenterLike | null = (() => {
  const ctor = (Intl as unknown as { Segmenter?: new (locale?: string, options?: { granularity: string }) => SegmenterLike })
    .Segmenter
  return ctor ? new ctor(undefined, { granularity: 'grapheme' }) : null
})()

/** Reverse the order of characters, keeping emoji and accents whole. */
export function reverse(input: string): string {
  const units = graphemes ? [...graphemes.segment(input)].map((part) => part.segment) : [...input]
  return units.reverse().join('')
}

/** Shorten a result for display without touching what Copy writes. */
export function preview(value: string, limit = PREVIEW_LIMIT): string {
  if (value.length <= limit) return value
  const cut = value.slice(0, limit)
  // Never leave half a surrogate pair at the cut.
  const safe = /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut
  return `${safe}…`
}

/** Clamp a paste to the workable limit, reporting whether anything was dropped. */
export function clampInput(input: string): { text: string; truncated: boolean } {
  if (input.length <= INPUT_LIMIT) return { text: input, truncated: false }
  const cut = input.slice(0, INPUT_LIMIT)
  return { text: /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut, truncated: true }
}

export interface TextStats {
  characters: number
  words: number
  lines: number
}

export function textStats(input: string): TextStats {
  return {
    characters: [...input].length,
    words: (input.match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).length,
    lines: input === '' ? 0 : input.split('\n').length,
  }
}

/** Best guess at the style of the input, for the "looks like" hint. */
export function detectCase(input: string): string {
  const text = input.trim()
  if (!text) return ''
  if (/\s/.test(text) || /[^\p{L}\p{M}\p{N}_.\-]/u.test(text)) {
    if (!/\p{L}/u.test(text)) return 'numbers'
    if (text === text.toUpperCase()) return 'UPPER CASE'
    if (text === text.toLowerCase()) return 'lower case'
    // Ask the converters themselves which style reproduces the text, so the
    // readout cannot disagree with what the rows above actually do.
    if (titleCase(text) === text) return 'Title Case'
    if (sentenceCase(text) === text) return 'Sentence case'
    return 'mixed case'
  }
  if (text.includes('_')) return /^\p{Lu}[\p{Lu}\p{N}_]*$/u.test(text) ? 'CONSTANT_CASE' : 'snake_case'
  if (text.includes('-')) return 'kebab-case'
  if (text.includes('.')) return 'dot.case'
  const rest = [...text].slice(1).join('')
  if (/^\p{Ll}/u.test(text) && /\p{Lu}/u.test(rest)) return 'camelCase'
  if (/^\p{Lu}/u.test(text) && /\p{Lu}/u.test(rest)) return 'PascalCase'
  return /^\p{Lu}/u.test(text) ? 'PascalCase' : 'lower case'
}

export type SortMode = 'keep' | 'az' | 'za' | 'short' | 'long'

export interface LineOptions {
  /** Trim each line and drop the ones that end up empty. */
  trim: boolean
  /** Keep only the first occurrence of each line. */
  dedupe: boolean
  /** Reverse the order after sorting. */
  reverse: boolean
  sort?: SortMode
}

const collator = new Intl.Collator(undefined, { numeric: true })

function sortLines(lines: string[], mode: SortMode): string[] {
  if (mode === 'keep') return lines
  if (mode === 'short') return [...lines].sort((a, b) => a.length - b.length || collator.compare(a, b))
  if (mode === 'long') return [...lines].sort((a, b) => b.length - a.length || collator.compare(a, b))
  const sorted = [...lines].sort(collator.compare)
  return mode === 'za' ? sorted.reverse() : sorted
}

/** Apply the line-level transforms in a predictable order: trim, dedupe, sort, reverse. */
export function transformLines(input: string, options: LineOptions): string {
  // CRLF and lone CR pastes must not leave a stray \r glued to every line.
  let lines = input.replace(/\r\n?/g, '\n').split('\n')
  if (options.trim) lines = lines.map((line) => line.trim()).filter((line) => line.length > 0)
  if (options.dedupe) lines = [...new Set(lines)]
  lines = sortLines(lines, options.sort ?? 'keep')
  if (options.reverse) lines = [...lines].reverse()
  return lines.join('\n')
}

function capitalize(word: string): string {
  return word.replace(/^\p{Ll}/u, (letter) => letter.toUpperCase())
}
