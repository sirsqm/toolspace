/**
 * POSIX shell quoting and word splitting.
 *
 * Quoting follows the rule that keeps a string intact when it is re-read by a
 * shell: wrap in single quotes unless every character is already safe, and
 * close the quotes around an embedded single quote. Splitting understands the
 * three quoting forms a shell does, including the fact that inside single
 * quotes nothing is special.
 *
 * Nothing here ever runs a shell: `$HOME`, `*` and `$(id)` are copied as the
 * characters you typed. `findShellSyntax` reports those constructs so the tool
 * can say so instead of leaving the reader to guess.
 */

export class ShellError extends Error {
  constructor(message: string, readonly index?: number) {
    super(message)
    this.name = 'ShellError'
  }
}

export type QuoteStyle = 'single' | 'double' | 'escape'

export const QUOTE_STYLES: { value: QuoteStyle; label: string; hint: string }[] = [
  { value: 'single', label: 'Single quotes', hint: "'…'" },
  { value: 'double', label: 'Double quotes', hint: '"…"' },
  { value: 'escape', label: 'Backslashes', hint: '\\…' },
]

/** Characters that never need quoting on their own. */
const SAFE = /^[A-Za-z0-9@%_\-+=:,./]+$/

/** A newline cannot be backslash-escaped, so such a word falls back to quotes. */
const NEEDS_QUOTES = /[\n\r]/

/** A paste above this is refused rather than freezing the page. */
export const MAX_INPUT = 200_000

/** True when a word can be written without any quoting. */
export function isSafe(word: string): boolean {
  return SAFE.test(word)
}

/** Quote one word for a POSIX shell. */
export function quote(word: string): string {
  if (word === '') return "''"
  if (isSafe(word)) return word
  return `'${word.replace(/'/g, "'\\''")}'`
}

/** Wrap a value in double quotes, escaping what stays special inside them. */
export function doubleQuote(word: string): string {
  if (word !== '' && isSafe(word)) return word
  return `"${word.replace(/[\\$`"]/g, '\\$&')}"`
}

/**
 * Escape a value with backslashes, for `sh -c` fragments.
 *
 * `\<newline>` is a line continuation, so a word containing one is quoted
 * instead; an empty word keeps its pair of quotes. Both still read back as the
 * same single word.
 */
export function escape(word: string): string {
  if (word === '') return "''"
  if (NEEDS_QUOTES.test(word)) return quote(word)
  return word.replace(/([^A-Za-z0-9@%_\-+=:,./])/g, '\\$1')
}

/** Quote one word in the requested style. */
export function quoteWord(word: string, style: QuoteStyle = 'single'): string {
  if (style === 'double') return doubleQuote(word)
  if (style === 'escape') return escape(word)
  return quote(word)
}

/** Quote a whole command line, one word at a time. */
export function quoteAll(words: readonly string[], style: QuoteStyle = 'single'): string {
  return words.map((word) => quoteWord(word, style)).join(' ')
}

export interface SplitOptions {
  /** Throw on an unterminated quote instead of treating it as literal text. */
  strict?: boolean
}

/** Split a command line into words, honouring quotes and backslashes. */
export function splitWords(input: string, options: SplitOptions = {}): string[] {
  const words: string[] = []
  let current = ''
  let started = false
  let quoteChar: '"' | "'" | null = null
  let quoteStart = -1

  const push = () => {
    if (started) words.push(current)
    current = ''
    started = false
  }

  for (let i = 0; i < input.length; i++) {
    const char = input[i]

    if (quoteChar === "'") {
      if (char === "'") quoteChar = null
      else current += char
      continue
    }

    if (quoteChar === '"') {
      if (char === '"') quoteChar = null
      else if (char === '\\' && i + 1 < input.length && /["\\$`\n]/.test(input[i + 1])) {
        current += input[i + 1]
        i += 1
      } else current += char
      continue
    }

    if (char === "'" || char === '"') {
      quoteChar = char
      quoteStart = i
      started = true
      continue
    }

    if (char === '\\') {
      // A trailing backslash escapes nothing; a shell would be waiting for the
      // rest of a line continuation, so keep the character itself.
      if (i + 1 < input.length) {
        current += input[i + 1]
        i += 1
      } else {
        current += '\\'
      }
      started = true
      continue
    }

    if (/\s/.test(char)) {
      push()
      continue
    }

    current += char
    started = true
  }

  if (quoteChar) {
    const name = quoteChar === "'" ? 'single' : 'double'
    if (options.strict) {
      throw new ShellError(
        `Unterminated ${name} quote opened at character ${quoteStart + 1}. Add a closing ${quoteChar} or remove the opening one.`,
        quoteStart,
      )
    }
    // Re-read the raw text: the escapes processed above would change the
    // word's meaning if it were handed back to a shell.
    current = quoteChar + input.slice(quoteStart + 1)
    started = true
  }
  push()
  return words
}

/* -------------------------------------------------------------------------
   Shell syntax that this tool keeps literal
   ------------------------------------------------------------------------- */

export type SyntaxKind = 'expansion' | 'command' | 'glob' | 'operator' | 'comment' | 'tilde'

export interface SyntaxHit {
  kind: SyntaxKind
  /** The exact characters found, e.g. `$HOME` or `&&`. */
  text: string
  /** 0-based offset in the input. */
  index: number
}

export interface SyntaxFinding {
  kind: SyntaxKind
  text: string
  count: number
  /** One plain sentence naming what a shell would have done with it. */
  note: string
}

const KIND_NOTES: Record<SyntaxKind, string> = {
  expansion: 'A shell would substitute a value here; the quoted copy keeps the characters as typed.',
  command: 'A shell would run this and paste in its output; here it stays as text.',
  glob: 'A shell would expand this to matching file names; quoting keeps the pattern literal.',
  operator: 'A shell would read this as syntax rather than an argument; quoting makes it one plain word.',
  comment: 'A shell would treat the rest of the line as a comment; quoting keeps it as a word.',
  tilde: 'A shell would expand this to your home directory; quoting keeps the tilde literal.',
}

/**
 * Walk the input with the same quoting rules as `splitWords` and collect the
 * constructs a shell would act on. Quoted text is skipped, because quoting is
 * exactly what this tool produces: literal words.
 */
export function findShellSyntax(input: string): SyntaxHit[] {
  const hits: SyntaxHit[] = []
  let quoteChar: '"' | "'" | null = null
  let atWordStart = true

  const add = (kind: SyntaxKind, text: string, index: number) => hits.push({ kind, text, index })

  for (let i = 0; i < input.length; i++) {
    const char = input[i]

    if (quoteChar === "'") {
      if (char === "'") quoteChar = null
      continue
    }

    if (quoteChar === '"') {
      if (char === '"') quoteChar = null
      else if (char === '`') {
        const close = input.indexOf('`', i + 1)
        const end = close === -1 ? input.length - 1 : close
        add('command', input.slice(i, end + 1), i)
        i = end
      } else if (char === '$') {
        const scanned = scanSubstitution(input, i)
        add(scanned.text.startsWith('$(') ? 'command' : 'expansion', scanned.text, i)
        i = scanned.end
      }
      continue
    }

    if (char === "'" || char === '"') {
      quoteChar = char
      atWordStart = false
      continue
    }

    if (char === '\\') {
      i += 1
      atWordStart = false
      continue
    }

    if (/\s/.test(char)) {
      atWordStart = true
      continue
    }

    if (char === '`') {
      const close = input.indexOf('`', i + 1)
      const end = close === -1 ? input.length - 1 : close
      add('command', input.slice(i, end + 1), i)
      i = end
      atWordStart = false
      continue
    }

    if (char === '$') {
      const scanned = scanSubstitution(input, i)
      add(scanned.text.startsWith('$(') ? 'command' : 'expansion', scanned.text, i)
      i = scanned.end
      atWordStart = false
      continue
    }

    if (char === '*' || char === '?') {
      add('glob', char, i)
      atWordStart = false
      continue
    }

    if (char === '[') {
      const close = input.indexOf(']', i + 1)
      if (close !== -1 && !/\s/.test(input.slice(i + 1, close))) {
        add('glob', input.slice(i, close + 1), i)
        i = close
      }
      atWordStart = false
      continue
    }

    if (';|&<>()'.includes(char)) {
      let end = i
      while (end + 1 < input.length && ';|&<>'.includes(input[end + 1])) end += 1
      add('operator', input.slice(i, end + 1), i)
      i = end
      atWordStart = true
      continue
    }

    if (char === '#' && atWordStart) {
      const newline = input.indexOf('\n', i)
      const end = newline === -1 ? input.length : newline
      add('comment', input.slice(i, end), i)
      i = Math.max(i, end - 1)
      atWordStart = true
      continue
    }

    if (char === '~' && atWordStart) {
      add('tilde', '~', i)
      atWordStart = false
      continue
    }

    atWordStart = false
  }

  return hits
}

/** Read `$NAME`, `${…}`, `$(…)` or a lone `$` starting at `start`. */
function scanSubstitution(input: string, start: number): { text: string; end: number } {
  const next = input[start + 1] ?? ''
  if (next === '(' || next === '{') {
    const close = next === '(' ? ')' : '}'
    const found = input.indexOf(close, start + 2)
    const end = found === -1 ? input.length - 1 : found
    return { text: input.slice(start, end + 1), end }
  }
  const match = /^\$[A-Za-z_][A-Za-z0-9_]*/.exec(input.slice(start))
  if (match) return { text: match[0], end: start + match[0].length - 1 }
  return { text: '$', end: start }
}

/** Group hits by construct so the UI shows one row per distinct piece. */
export function summariseSyntax(hits: readonly SyntaxHit[]): SyntaxFinding[] {
  const order: string[] = []
  const groups = new Map<string, SyntaxFinding>()
  for (const hit of hits) {
    const key = `${hit.kind}:${hit.text}`
    const existing = groups.get(key)
    if (existing) existing.count += 1
    else {
      groups.set(key, { kind: hit.kind, text: hit.text, count: 1, note: KIND_NOTES[hit.kind] })
      order.push(key)
    }
  }
  return order.map((key) => groups.get(key)!)
}

/* -------------------------------------------------------------------------
   Analysis
   ------------------------------------------------------------------------- */

export interface RoundTrip {
  ok: boolean
  checked: number
  /** Words whose quoted form would not read back as the same word. */
  failures: string[]
}

/** Re-split the quoted output and confirm every word comes back unchanged. */
export function verifyRoundTrip(words: readonly string[], style: QuoteStyle = 'single'): RoundTrip {
  let checked = 0
  const failures: string[] = []
  for (const word of words) {
    checked += 1
    let back: string[]
    try {
      back = splitWords(quoteWord(word, style), { strict: true })
    } catch {
      back = []
    }
    if (back.length !== 1 || back[0] !== word) failures.push(word)
  }
  return { ok: failures.length === 0, checked, failures }
}

export interface ShellAnalysis {
  words: string[]
  style: QuoteStyle
  /** The quoted command line in the chosen style. */
  output: string
  /** Single-quoted form, the one a script should use. */
  quoted: string
  unsafe: string[]
  longest: number
  syntax: SyntaxFinding[]
  roundTrip: RoundTrip
}

/**
 * One pass over the input: the words, the chosen quoting style, the shell
 * syntax being kept literal, and a round-trip check of the result.
 */
export function analyse(input: string, style: QuoteStyle = 'single', options: SplitOptions = {}): ShellAnalysis {
  if (input.length > MAX_INPUT) {
    throw new ShellError(
      `That is ${input.length.toLocaleString('en-US')} characters. The tool reads up to ${MAX_INPUT.toLocaleString('en-US')} at a time — shorten the paste or quote it in smaller pieces.`,
    )
  }
  const words = splitWords(input, options)
  return {
    words,
    style,
    output: quoteAll(words, style),
    quoted: quoteAll(words),
    unsafe: words.filter((word) => !isSafe(word)),
    longest: words.reduce((max, word) => Math.max(max, word.length), 0),
    syntax: summariseSyntax(findShellSyntax(input)),
    roundTrip: verifyRoundTrip(words, style),
  }
}
