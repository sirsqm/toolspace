/**
 * HTML entity encoding and decoding.
 *
 * A small table covers the characters that actually need escaping, and
 * decoding additionally understands numeric references (&#169; and &#xA9;).
 * Encoding leaves every other character alone, so accented text stays readable
 * rather than turning into a wall of numeric references.
 *
 * Decoding reports what it could not read instead of silently handing back the
 * source text: a reference that is malformed, out of range or missing its
 * semicolon is the usual reason "unescape" looks like it did nothing.
 */

export class EntityError extends Error {}

/** Named entities for the characters that matter in HTML output. */
export const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
  ensp: '\u2002',
  emsp: '\u2003',
  thinsp: '\u2009',
  shy: '\u00ad',
  micro: '\u00b5',
  copy: '\u00a9',
  reg: '\u00ae',
  trade: '\u2122',
  hellip: '\u2026',
  mdash: '\u2014',
  ndash: '\u2013',
  lsquo: '\u2018',
  rsquo: '\u2019',
  ldquo: '\u201c',
  rdquo: '\u201d',
  bull: '\u2022',
  middot: '\u00b7',
  laquo: '\u00ab',
  raquo: '\u00bb',
  deg: '\u00b0',
  plusmn: '\u00b1',
  times: '\u00d7',
  divide: '\u00f7',
  not: '\u00ac',
  euro: '\u20ac',
  pound: '\u00a3',
  yen: '\u00a5',
  cent: '\u00a2',
  sect: '\u00a7',
  para: '\u00b6',
  dagger: '\u2020',
  permil: '\u2030',
  prime: '\u2032',
  frac12: '\u00bd',
  frac14: '\u00bc',
  frac34: '\u00be',
  larr: '\u2190',
  uarr: '\u2191',
  rarr: '\u2192',
  darr: '\u2193',
  harr: '\u2194',
  ne: '\u2260',
  le: '\u2264',
  ge: '\u2265',
  asymp: '\u2248',
  infin: '\u221e',
  radic: '\u221a',
  sum: '\u2211',
  alpha: '\u03b1',
  beta: '\u03b2',
  gamma: '\u03b3',
  delta: '\u03b4',
  pi: '\u03c0',
  omega: '\u03c9',
  check: '\u2713',
  cross: '\u2717',
  star: '\u2605',
  heart: '\u2665',
}

const REVERSE = new Map<string, string>()
for (const [name, char] of Object.entries(NAMED)) {
  // Keep the shortest name when several map to the same character.
  if (!REVERSE.has(char) || name.length < REVERSE.get(char)!.length) REVERSE.set(char, name)
}

/** A complete reference: `&`, a decimal, hex or named body, then `;`. */
const REFERENCE = /&(#[0-9]+|#[xX][0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g
/** An attempted reference with no closing semicolon. */
const UNTERMINATED = /&(#[0-9]+|#[xX][0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*)/g

export interface EncodeOptions {
  /** Also escape characters that do not strictly need it, like quotes. */
  quotes?: boolean
  /** Escape every non-ASCII character as a numeric reference. */
  all?: boolean
  /** Write numeric references in hex (`&#xa9;`) rather than decimal (`&#169;`). */
  hex?: boolean
}

/** Escape the characters that would otherwise break HTML. */
export function encode(input: string, options: EncodeOptions = {}): string {
  const quotes = options.quotes ?? true
  const map: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
  // The `u` flag matters: without it an astral character matches as two
  // surrogate halves and encodes to a pair of invalid references.
  const pattern = options.all
    ? quotes
      ? /[&<>"']|[^\x20-\x7e]/gu
      : /[&<>]|[^\x20-\x7e]/gu
    : quotes
      ? /[&<>"']/g
      : /[&<>]/g
  return input.replace(pattern, (char) => {
    const named = map[char]
    if (named) return named
    const code = char.codePointAt(0)!
    return options.hex ? `&#x${code.toString(16)};` : `&#${code};`
  })
}

export type ProblemKind = 'invalid-code-point' | 'unknown-entity' | 'unterminated'

export interface ReferenceProblem {
  kind: ProblemKind
  /** The source text that could not be read, e.g. `&#xD800;`. */
  raw: string
  /** Offset of the `&` in the input. */
  index: number
  /** Plain explanation that says how to fix it. */
  message: string
}

export interface DecodeReport {
  /** The decoded text; anything unreadable is left exactly as it was. */
  text: string
  problems: ReferenceProblem[]
}

function describeProblem(kind: ProblemKind, raw: string, index: number, message: string): ReferenceProblem {
  return { kind, raw, index, message }
}

function numericIssue(raw: string, body: string): string | null {
  const hex = body[1] === 'x' || body[1] === 'X'
  const code = parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10)
  if (!Number.isFinite(code)) {
    return `${raw} has no digits, so it is left as text. Write ${hex ? '&#x1F600;' : '&#128512;'} for a code point.`
  }
  if (code > 0x10ffff) {
    return `${raw} is above U+10FFFF, the highest Unicode code point, so it is left as text.`
  }
  if (code >= 0xd800 && code <= 0xdfff) {
    return `${raw} is half of a surrogate pair, not a character on its own, so it is left as text. Use the whole character, for example &#x1F600;.`
  }
  if (code === 0) {
    return `${raw} is the null character, which browsers drop, so it is left as text.`
  }
  return null
}

/** Read one reference body, returning either the character or the reason. */
function readReference(body: string, raw: string, index: number): { value: string } | { problem: ReferenceProblem } {
  if (body.startsWith('#')) {
    const issue = numericIssue(raw, body)
    if (issue) return { problem: describeProblem('invalid-code-point', raw, index, issue) }
    const hex = body[1] === 'x' || body[1] === 'X'
    return { value: String.fromCodePoint(parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10)) }
  }
  const named = NAMED[body]
  if (named == null) {
    return {
      problem: describeProblem(
        'unknown-entity',
        raw,
        index,
        `${raw} is not a known entity name, so it is left as text. Use the character itself, or a numeric reference such as &#169;.`,
      ),
    }
  }
  return { value: named }
}

/**
 * Decode entities and report every reference that could not be read.
 *
 * Unknown and malformed references are left untouched, so the result never
 * silently loses text.
 */
export function decodeReport(input: string): DecodeReport {
  const problems: ReferenceProblem[] = []
  const pieces: string[] = []
  let cursor = 0

  const scanLoose = (segment: string, offset: number) => {
    for (const match of segment.matchAll(UNTERMINATED)) {
      problems.push(
        describeProblem(
          'unterminated',
          match[0],
          offset + match.index!,
          `${match[0]} has no closing semicolon, so it is left as text. Write ${match[0]}; — or &amp; for a literal ampersand.`,
        ),
      )
    }
  }

  for (const match of input.matchAll(REFERENCE)) {
    const index = match.index!
    const gap = input.slice(cursor, index)
    scanLoose(gap, cursor)
    pieces.push(gap)
    const read = readReference(match[1], match[0], index)
    if ('value' in read) pieces.push(read.value)
    else {
      problems.push(read.problem)
      pieces.push(match[0])
    }
    cursor = index + match[0].length
  }

  const tail = input.slice(cursor)
  scanLoose(tail, cursor)
  pieces.push(tail)

  return { text: pieces.join(''), problems }
}

/** Decode entities, leaving anything unknown untouched. */
export function decode(input: string): string {
  return decodeReport(input).text
}

interface TagInfo {
  name: string
  /** Index just past the closing `>`. */
  end: number
  closing: boolean
  selfClosing: boolean
}

const NAME_CHAR = /[a-zA-Z0-9:-]/
/** Elements whose contents are never text a reader would see. */
const OPAQUE = /^(script|style|template|noscript|iframe)$/i

/** Read the tag that starts at `start`, or null when the `<` is literal text. */
function readTag(input: string, start: number): TagInfo | null {
  let i = start + 1
  const closing = input[i] === '/'
  if (closing) i += 1
  const nameStart = i
  while (i < input.length && NAME_CHAR.test(input[i])) i += 1
  const name = input.slice(nameStart, i)
  // "<3", "a < b" and "< b" are text, not markup.
  if (!name) return null
  let quote = ''
  for (; i < input.length; i += 1) {
    const char = input[i]
    if (quote) {
      if (char === quote) quote = ''
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      continue
    }
    if (char === '>') return { name, end: i + 1, closing, selfClosing: input[i - 1] === '/' }
  }
  return null
}

/** Index just past `</name>`, or the end of the input when it is unclosed. */
function endOfOpaque(input: string, name: string, from: number): number {
  const match = new RegExp(`</${name}\\s*>`, 'i').exec(input.slice(from))
  return match ? from + match.index + match[0].length : input.length
}

/**
 * Decode and strip tags, giving readable plain text.
 *
 * Attributes are skipped rather than truncated at their first `>`, so
 * `<a title="a > b">x</a>` gives `x`, and a `<` that is not markup (`1 < 2`)
 * survives. Comments, doctypes and the contents of `script`/`style` are
 * dropped, because none of them is text a reader would see.
 */
export function stripTags(input: string): string {
  let out = ''
  let i = 0
  while (i < input.length) {
    const open = input.indexOf('<', i)
    if (open === -1) {
      out += input.slice(i)
      break
    }
    out += input.slice(i, open)

    if (input.startsWith('<!--', open)) {
      const close = input.indexOf('-->', open + 4)
      i = close === -1 ? input.length : close + 3
      continue
    }
    if (input[open + 1] === '!' || input[open + 1] === '?') {
      const close = input.indexOf('>', open)
      i = close === -1 ? input.length : close + 1
      continue
    }

    const tag = readTag(input, open)
    if (!tag) {
      out += '<'
      i = open + 1
      continue
    }
    if (!tag.closing && !tag.selfClosing && OPAQUE.test(tag.name)) {
      i = endOfOpaque(input, tag.name, tag.end)
      continue
    }
    i = tag.end
  }
  return decode(out)
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export interface EntityInfo {
  char: string
  codePoint: number
  name: string | null
  entity: string
}

/** The characters in a string that have a named entity, in order of first use. */
export function namedEntities(input: string): EntityInfo[] {
  const seen = new Set<string>()
  const rows: EntityInfo[] = []
  for (const char of input) {
    const codePoint = char.codePointAt(0)!
    if (codePoint < 0x20 || seen.has(char)) continue
    const name = REVERSE.get(char)
    if (!name) continue
    seen.add(char)
    rows.push({ char, codePoint, name, entity: `&${name};` })
  }
  return rows
}

/**
 * How many code points a string holds, counted without building an array of
 * them — a 1 MB paste should not allocate a million objects just to print a
 * count.
 */
export function codePointCount(input: string): number {
  let count = 0
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i)
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < input.length) i += 1
    count += 1
  }
  return count
}

/**
 * Every character as its code point, for the inspector view.
 *
 * `limit` stops the walk early, so a huge paste only builds the rows that are
 * actually shown.
 */
export function codePoints(input: string, limit = Number.POSITIVE_INFINITY): EntityInfo[] {
  const rows: EntityInfo[] = []
  if (limit <= 0) return rows
  for (const char of input) {
    if (rows.length >= limit) break
    const codePoint = char.codePointAt(0)!
    const name = REVERSE.get(char) ?? null
    rows.push({ char, codePoint, name, entity: name ? `&${name};` : `&#${codePoint};` })
  }
  return rows
}

export interface EntityRow {
  name: string
  /** The reference as it is written, e.g. `&copy;`. */
  entity: string
  char: string
  codePoint: number
  /** Hex code point, e.g. `U+00A9`. */
  code: string
}

function toRow(name: string, char: string): EntityRow {
  const codePoint = char.codePointAt(0)!
  return {
    name,
    entity: `&${name};`,
    char,
    codePoint,
    code: `U+${codePoint.toString(16).toUpperCase().padStart(4, '0')}`,
  }
}

/** Every named entity the decoder knows, sorted by name, for browsing. */
export function entityCatalogue(): EntityRow[] {
  return Object.keys(NAMED)
    .sort((a, b) => a.localeCompare(b))
    .map((name) => toRow(name, NAMED[name]))
}

/**
 * Filter the catalogue by entity name, the character itself, or a code point.
 *
 * The code point is matched in the three forms people actually have to hand —
 * `U+00A9`, `a9` and `169` — because pasting one from a spec or a bug report is
 * the usual reason to look a name up at all.
 */
export function searchEntities(query: string): EntityRow[] {
  const catalogue = entityCatalogue()
  const needle = query.trim().toLowerCase().replace(/^&|;$/g, '')
  if (!needle) return catalogue

  const hex = needle.replace(/^u\+/, '')
  const asHex = /^[0-9a-f]{1,6}$/.test(hex) ? parseInt(hex, 16) : null
  const asDecimal = /^[0-9]{1,7}$/.test(needle) ? Number(needle) : null

  return catalogue.filter((row) => {
    if (row.name.toLowerCase().includes(needle)) return true
    if (row.char === query.trim()) return true
    if (asHex != null && row.codePoint === asHex) return true
    return asDecimal != null && row.codePoint === asDecimal
  })
}
