/** JSON parsing, formatting and inspection. */

export interface JsonIssue {
  /** Plain-English description of what is wrong. */
  message: string
  /** What to do about it. */
  hint: string
  /** 1-based; 0 when the position is unknown. */
  line: number
  column: number
}

export interface JsonWarning {
  kind: 'duplicate-key' | 'unsafe-number'
  /** Where in the document, e.g. `$.user.id` or `$[0].id`. */
  path: string
  message: string
}

export interface JsonParseResult {
  ok: boolean
  value: unknown
  issue: JsonIssue | null
  warnings: JsonWarning[]
}

const WHITESPACE = new Set([' ', '\t', '\n', '\r'])
/** Deeper than this and the browser cannot format the result reliably. */
const MAX_DEPTH = 500
const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y
const SIMPLE_KEY = /^[A-Za-z_$][\w$]*$/

class JsonSyntaxError extends Error {
  issue: JsonIssue
  constructor(issue: JsonIssue) {
    super(issue.message)
    this.issue = issue
  }
}

export function locate(text: string, position: number): { line: number; column: number } {
  const upTo = text.slice(0, Math.max(0, position))
  const lines = upTo.split('\n')
  return { line: lines.length, column: lines[lines.length - 1].length + 1 }
}

function childPath(parent: string, key: string): string {
  return SIMPLE_KEY.test(key) ? `${parent}.${key}` : `${parent}[${JSON.stringify(key)}]`
}

/**
 * A recursive-descent reader that keeps the exact line and column of the first
 * problem, the path of every duplicate key and every number that cannot be
 * held exactly. The engine's own message is no longer usable for this: modern
 * V8 reports "Unexpected token '}', ..." with no position at all.
 */
class Reader {
  private index = 0
  private line = 1
  private lineStart = 0
  readonly warnings: JsonWarning[] = []

  constructor(private readonly text: string) {}

  parse(): unknown {
    if (this.text.charCodeAt(0) === 0xfeff) {
      throw new JsonSyntaxError({
        message: 'The document starts with a byte-order mark (U+FEFF).',
        hint: 'Save the file as UTF-8 without a BOM, or delete the invisible first character.',
        line: 1,
        column: 1,
      })
    }
    const value = this.readValue('$')
    this.skipWhitespace()
    if (this.index < this.text.length) {
      throw this.fail(
        'There is extra text after the JSON value.',
        'A JSON document is exactly one value — remove whatever follows it.',
      )
    }
    return value
  }

  private fail(message: string, hint: string): JsonSyntaxError {
    return new JsonSyntaxError({
      message,
      hint,
      line: this.line,
      column: this.index - this.lineStart + 1,
    })
  }

  private peek(): string {
    return this.text[this.index] ?? ''
  }

  private next(): string {
    const char = this.text[this.index] ?? ''
    if (char === '') {
      throw this.fail('The document ends too early — a value is missing.', 'Look for a missing } or ], or a string that is never closed.')
    }
    this.index += 1
    if (char === '\n') {
      this.line += 1
      this.lineStart = this.index
    }
    return char
  }

  private skipWhitespace(): void {
    while (this.index < this.text.length && WHITESPACE.has(this.text[this.index])) {
      if (this.text[this.index] === '\n') {
        this.line += 1
        this.lineStart = this.index + 1
      }
      this.index += 1
    }
  }

  private readValue(path: string, depth = 0): unknown {
    if (depth > MAX_DEPTH) {
      throw this.fail(
        `This document nests more than ${MAX_DEPTH} levels deep.`,
        'Flatten it — no JSON consumer needs that, and a browser tab cannot format it reliably.',
      )
    }
    this.skipWhitespace()
    const char = this.peek()
    if (char === '{') return this.readObject(path, depth)
    if (char === '[') return this.readArray(path, depth)
    if (char === '"') return this.readString()
    if (char === '-' || (char >= '0' && char <= '9')) return this.readNumber(path)
    if (char === 't' || char === 'f' || char === 'n') return this.readLiteral()
    if (char === '') {
      throw this.fail('The document ends too early — a value is missing.', 'Close the open object or array, or add the missing value.')
    }
    if (char === '}' || char === ']') {
      throw this.fail(
        `A value was expected before the closing ${char}.`,
        'This is usually a trailing comma — remove the comma after the last item.',
      )
    }
    if (char === ',') {
      throw this.fail('A value was expected before this comma.', 'Remove the stray comma, or add the value it was meant to separate.')
    }
    if (char === "'") {
      throw this.fail('Strings must be in double quotes.', 'JSON has no single-quoted strings — change \' to ".')
    }
    if (char === '.' || char === '+') {
      throw this.fail(
        'This is not a valid number.',
        'Numbers look like 12, -3.5 or 1e6 — a leading dot, a trailing dot or a leading zero is not allowed.',
      )
    }
    throw this.fail(
      `Unexpected character ${JSON.stringify(char)} where a value was expected.`,
      'Values are a string, number, true, false, null, an object or an array.',
    )
  }

  private readLiteral(): unknown {
    for (const [word, value] of [
      ['true', true],
      ['false', false],
      ['null', null],
    ] as const) {
      if (this.text.startsWith(word, this.index)) {
        this.index += word.length
        return value
      }
    }
    throw this.fail(
      `Expected true, false or null but found ${JSON.stringify(this.text.slice(this.index, this.index + 5))}.`,
      'These three words are lower-case and unquoted in JSON.',
    )
  }

  private readNumber(path: string): number {
    NUMBER.lastIndex = this.index
    const match = NUMBER.exec(this.text)
    if (!match) {
      throw this.fail(
        'This is not a valid number.',
        'Numbers look like 12, -3.5 or 1e6 — a leading dot, a trailing dot or a leading zero is not allowed.',
      )
    }
    const token = match[0]
    const end = this.index + token.length
    const following = this.text[end] ?? ''
    if (/[\w.]/.test(following)) {
      throw this.fail(
        `The number ${token} runs straight into ${JSON.stringify(following)}.`,
        'A number cannot contain letters or a second dot — check for a missing comma or quote.',
      )
    }
    this.index = end
    const value = Number(token)
    if (!Number.isFinite(value)) {
      this.warnings.push({
        kind: 'unsafe-number',
        path,
        message: `${token} is too large to store as a number, so it becomes Infinity. Keep it as a string if the exact value matters.`,
      })
    } else if (!token.includes('.') && !/[eE]/.test(token) && !Number.isSafeInteger(value)) {
      this.warnings.push({
        kind: 'unsafe-number',
        path,
        message: `${token} is past the exact-integer limit, so it is rounded to ${value}. Keep it as a string if the exact value matters.`,
      })
    }
    return value
  }

  private readString(): string {
    this.next()
    let out = ''
    for (;;) {
      if (this.index >= this.text.length) {
        throw this.fail('This string is never closed.', 'Add the missing double quote.')
      }
      const char = this.next()
      if (char === '"') return out
      if (char === '\\') {
        const escape = this.next()
        if (escape === 'u') {
          const hex = this.text.slice(this.index, this.index + 4)
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) {
            throw this.fail(
              `The escape \\u${hex} is not four hexadecimal digits.`,
              'Write the character as \\uXXXX, for example \\u00e9 for é.',
            )
          }
          out += String.fromCharCode(Number.parseInt(hex, 16))
          this.index += 4
          continue
        }
        const simple: Record<string, string> = {
          '"': '"',
          '\\': '\\',
          '/': '/',
          b: '\b',
          f: '\f',
          n: '\n',
          r: '\r',
          t: '\t',
        }
        if (!(escape in simple)) {
          throw this.fail(
            `The escape \\${escape} is not allowed in JSON.`,
            'JSON allows only \\" \\\\ \\/ \\b \\f \\n \\r \\t and \\uXXXX.',
          )
        }
        out += simple[escape]
        continue
      }
      if (char.charCodeAt(0) < 0x20) {
        throw this.fail(
          'A raw control character sits inside a string.',
          'Escape it — a line break inside a string has to be written as \\n.',
        )
      }
      out += char
    }
  }

  private readObject(path: string, depth: number): Record<string, unknown> {
    this.next()
    const out: Record<string, unknown> = {}
    const seen = new Map<string, number>()
    this.skipWhitespace()
    if (this.peek() === '}') {
      this.next()
      return out
    }
    for (;;) {
      this.skipWhitespace()
      const char = this.peek()
      if (char === '}') {
        throw this.fail('A trailing comma sits before the closing brace.', 'Remove the comma after the last member.')
      }
      if (char === "'") {
        throw this.fail('Object keys must be in double quotes.', 'Change the single quotes around the key to double quotes.')
      }
      if (char !== '"') {
        throw this.fail(
          char === '' ? 'The object is never closed.' : `A key was expected but found ${JSON.stringify(char)}.`,
          'Every member is a double-quoted key, a colon, then a value — for example "id": 1.',
        )
      }
      const keyLine = this.line
      const key = this.readString()
      const keyPath = childPath(path, key)
      const firstLine = seen.get(key)
      if (firstLine === undefined) {
        seen.set(key, keyLine)
      } else {
        this.warnings.push({
          kind: 'duplicate-key',
          path: keyPath,
          message: `The key ${JSON.stringify(key)} appears more than once in this object — first on line ${firstLine}. Only the last value is kept, so the earlier one is dropped.`,
        })
      }
      this.skipWhitespace()
      if (this.peek() !== ':') {
        throw this.fail(`A colon is missing after the key ${JSON.stringify(key)}.`, 'Write the member as "key": value.')
      }
      this.next()
      out[key] = this.readValue(keyPath, depth + 1)
      this.skipWhitespace()
      const separator = this.peek()
      if (separator === ',') {
        this.next()
        continue
      }
      if (separator === '}') {
        this.next()
        return out
      }
      throw this.fail(
        separator === '' ? 'The object is never closed.' : `A comma or } was expected but found ${JSON.stringify(separator)}.`,
        'After a member comes , for the next one or } to close the object.',
      )
    }
  }

  private readArray(path: string, depth: number): unknown[] {
    this.next()
    const out: unknown[] = []
    this.skipWhitespace()
    if (this.peek() === ']') {
      this.next()
      return out
    }
    for (;;) {
      this.skipWhitespace()
      if (this.peek() === ']') {
        throw this.fail('A trailing comma sits before the closing bracket.', 'Remove the comma after the last item.')
      }
      out.push(this.readValue(`${path}[${out.length}]`, depth + 1))
      this.skipWhitespace()
      const separator = this.peek()
      if (separator === ',') {
        this.next()
        continue
      }
      if (separator === ']') {
        this.next()
        return out
      }
      throw this.fail(
        separator === '' ? 'The array is never closed.' : `A comma or ] was expected but found ${JSON.stringify(separator)}.`,
        'After an item comes , for the next one or ] to close the array.',
      )
    }
  }
}

/** Read JSON, reporting the exact spot of the first problem. */
export function parseJsonText(text: string): JsonParseResult {
  if (!text.trim()) {
    return {
      ok: false,
      value: null,
      issue: {
        message: 'There is no JSON yet.',
        hint: 'Paste a document above, or open a .json file.',
        line: 1,
        column: 1,
      },
      warnings: [],
    }
  }
  const reader = new Reader(text)
  try {
    const value = reader.parse()
    return { ok: true, value, issue: null, warnings: reader.warnings }
  } catch (error) {
    if (error instanceof JsonSyntaxError) {
      return { ok: false, value: null, issue: error.issue, warnings: reader.warnings }
    }
    const message = error instanceof Error ? error.message : ''
    const tooDeep = /call stack/i.test(message)
    return {
      ok: false,
      value: null,
      issue: {
        message: tooDeep ? 'This document is nested too deeply to read in a browser tab.' : 'This document could not be read.',
        hint: tooDeep
          ? 'Flatten the nesting — a few hundred levels is already far more than any consumer needs.'
          : 'Check the document for a syntax problem near the start.',
        line: 0,
        column: 0,
      },
      warnings: reader.warnings,
    }
  }
}

/** Validate JSON and, when it fails, point at the offending character. */
export function validateJson(text: string): JsonIssue | null {
  return parseJsonText(text).issue
}

export function parseJson(text: string): unknown {
  return JSON.parse(text)
}

/** Compare by UTF-16 code unit, so ordering is the same in every locale. */
function byCodepoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

/**
 * Recursively sort object keys, leaving arrays in order. Note that JavaScript
 * objects always list integer-like keys first, so "10" and "2" cannot be moved
 * past the others — that ordering is the language's, not the formatter's.
 */
export function sortJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortJsonValue)
  if (value && typeof value === 'object') {
    const source = value as Record<string, unknown>
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(source).sort(byCodepoint)) {
      out[key] = sortJsonValue(source[key])
    }
    return out
  }
  return value
}

/** `indent` is clamped the way JSON.stringify clamps it: 0–10, or a tab. */
export function formatJson(value: unknown, indent: number | '\t'): string {
  const space = indent === '\t' ? '\t' : Math.min(10, Math.max(0, Math.trunc(indent)))
  return JSON.stringify(value, null, space) ?? ''
}

export interface JsonStats {
  /** Every value in the document, the root included. */
  nodes: number
  /** Nesting levels; a flat object is depth 1. */
  depth: number
  objects: number
  arrays: number
  keys: number
  /** UTF-8 size of the text as it was pasted. */
  bytes: number
  /** UTF-8 size once minified. */
  compactBytes: number
}

/** Count the shape and size of a document so its weight is obvious. */
export function jsonStats(value: unknown, text: string): JsonStats {
  let nodes = 0
  let depth = 0
  let objects = 0
  let arrays = 0
  let keys = 0

  const walk = (node: unknown, level: number): void => {
    nodes++
    depth = Math.max(depth, level)
    if (Array.isArray(node)) {
      arrays++
      for (const item of node) walk(item, level + 1)
    } else if (node && typeof node === 'object') {
      objects++
      for (const item of Object.values(node as Record<string, unknown>)) {
        keys++
        walk(item, level + 1)
      }
    }
  }

  walk(value, 1)
  const encoder = new TextEncoder()
  return {
    nodes,
    depth,
    objects,
    arrays,
    keys,
    bytes: encoder.encode(text).length,
    compactBytes: encoder.encode(JSON.stringify(value) ?? '').length,
  }
}

/** Bytes in decimal units, matching how file sizes are quoted elsewhere. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—'
  if (bytes < 1000) return `${bytes} B`
  const units = ['kB', 'MB', 'GB']
  let value = bytes / 1000
  let unit = 0
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000
    unit++
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`
}

export interface Snippet {
  /** The offending line, with tabs expanded so the caret lines up. */
  line: string
  /** A caret line of the same length, pointing at the column. */
  caret: string
  truncatedLeft: boolean
  truncatedRight: boolean
}

/**
 * The offending line plus a caret under the column. Long lines are windowed
 * around the caret rather than cut at the start, so the caret is never off
 * screen, and tabs are expanded to two spaces in both lines to stay aligned.
 */
export function errorSnippet(text: string, issue: JsonIssue, maxWidth = 100): Snippet {
  const rawLine = (text.split('\n')[issue.line - 1] ?? '').replace(/\r$/, '')
  const column = Math.max(1, issue.column)
  let display = ''
  let caretAt = -1
  for (let index = 0; index < rawLine.length; index++) {
    if (index === column - 1) caretAt = display.length
    display += rawLine[index] === '\t' ? '  ' : rawLine[index]
  }
  if (caretAt < 0) caretAt = display.length

  let start = 0
  if (display.length > maxWidth) {
    start = Math.max(0, Math.min(caretAt - Math.floor(maxWidth / 3), display.length - maxWidth))
  }
  const truncatedLeft = start > 0
  const truncatedRight = start + maxWidth < display.length
  let shown = display.slice(start, start + maxWidth)
  if (truncatedLeft) shown = `…${shown.slice(1)}`
  if (truncatedRight) shown = `${shown.slice(0, -1)}…`
  const caretIndex = Math.max(0, Math.min(shown.length - 1, caretAt - start))
  return {
    line: shown,
    caret: `${' '.repeat(caretIndex)}^`,
    truncatedLeft,
    truncatedRight,
  }
}
