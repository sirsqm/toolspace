/**
 * Infer TypeScript types from a JSON sample.
 *
 * The hard part is arrays: a field that is sometimes missing and sometimes
 * present should be optional, and an array of differing objects should become
 * one interface with unioned fields. Shapes are merged first, then names are
 * assigned once the merged tree is stable.
 */

type Primitive = 'string' | 'number' | 'boolean' | 'null' | 'unknown'

type TypeNode =
  | { kind: 'primitive'; name: Primitive }
  | { kind: 'array'; element: TypeNode }
  | { kind: 'object'; fields: Field[]; name?: string }
  | { kind: 'union'; options: TypeNode[] }

interface Field {
  name: string
  type: TypeNode
  optional: boolean
}

export type RenderStyle = 'interface' | 'type'

export interface InferOptions {
  /** Name for the root type. Sanitised to PascalCase. */
  rootName?: string
  /** Emit `interface` declarations (default) or `type` aliases. */
  style?: RenderStyle
  /** Prefix declarations with `export`. Default true. */
  exported?: boolean
}

export interface InferResult {
  /** The generated TypeScript source. */
  code: string
  /** The type name given to the root value. */
  rootType: string
  /** How many named types the sample produced, including the root. */
  typeCount: number
  /** How many fields across all named types. */
  fieldCount: number
}

/** Deep nesting beyond this would overflow the stack, so refuse it clearly. */
export const MAX_DEPTH = 200

export class JsonTypeError extends Error {
  line?: number
  column?: number

  constructor(message: string, position?: { line: number; column: number }) {
    super(message)
    this.name = 'JsonTypeError'
    if (position) {
      this.line = position.line
      this.column = position.column
    }
  }
}

/** Build a type tree from a parsed JSON value. */
export function infer(value: unknown, depth = 0): TypeNode {
  if (depth > MAX_DEPTH) {
    throw new JsonTypeError(
      `This JSON nests more than ${MAX_DEPTH} levels deep, which is deeper than generated types should reasonably go. Flatten it or split it into separate samples.`,
    )
  }
  if (value === null) return { kind: 'primitive', name: 'null' }
  if (Array.isArray(value)) {
    if (value.length === 0) return { kind: 'array', element: { kind: 'primitive', name: 'unknown' } }
    const elements = value.map((item) => infer(item, depth + 1))
    return { kind: 'array', element: elements.reduce(merge) }
  }
  if (typeof value === 'object') {
    const fields: Field[] = Object.entries(value as Record<string, unknown>).map(([name, v]) => ({
      name,
      type: infer(v, depth + 1),
      optional: false,
    }))
    return { kind: 'object', fields }
  }
  if (typeof value === 'string') return { kind: 'primitive', name: 'string' }
  if (typeof value === 'number') return { kind: 'primitive', name: 'number' }
  if (typeof value === 'boolean') return { kind: 'primitive', name: 'boolean' }
  return { kind: 'primitive', name: 'unknown' }
}

/** Combine two type trees, widening as needed. */
export function merge(a: TypeNode, b: TypeNode): TypeNode {
  if (a.kind === 'primitive' && b.kind === 'primitive') {
    return a.name === b.name ? a : { kind: 'union', options: dedupe([a, b]) }
  }
  if (a.kind === 'array' && b.kind === 'array') {
    return { kind: 'array', element: merge(a.element, b.element) }
  }
  if (a.kind === 'object' && b.kind === 'object') {
    // Index both sides so a wide object is not rescanned once per merged field.
    const left = new Map(a.fields.map((field) => [field.name, field]))
    const right = new Map(b.fields.map((field) => [field.name, field]))
    const fields: Field[] = []
    for (const field of a.fields) {
      const other = right.get(field.name)
      if (other) {
        fields.push({ name: field.name, type: merge(field.type, other.type), optional: field.optional && other.optional })
      } else {
        fields.push({ name: field.name, type: field.type, optional: true })
      }
    }
    for (const field of b.fields) {
      if (!left.has(field.name)) fields.push({ name: field.name, type: field.type, optional: true })
    }
    return { kind: 'object', fields }
  }
  const options = [...(a.kind === 'union' ? a.options : [a]), ...(b.kind === 'union' ? b.options : [b])]
  return { kind: 'union', options: dedupeTypes(options) }
}

function dedupe<T>(items: T[]): T[] {
  return items.filter((item, index) => items.indexOf(item) === index)
}

/** Drop options that are structurally identical, e.g. `string | string`. */
function dedupeTypes(nodes: TypeNode[]): TypeNode[] {
  const out: TypeNode[] = []
  for (const node of nodes) {
    if (!out.some((existing) => sameType(existing, node))) out.push(node)
  }
  return out
}

function pascal(text: string): string {
  const cleaned = text.replace(/[^a-zA-Z0-9]+/g, ' ').trim()
  if (!cleaned) return 'Type'
  const joined = cleaned
    .split(' ')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join('')
  return /^\d/.test(joined) ? `Type${joined}` : joined
}

const IRREGULAR_PLURALS: Record<string, string> = {
  people: 'person',
  children: 'child',
  men: 'man',
  women: 'woman',
  teeth: 'tooth',
  feet: 'foot',
  mice: 'mouse',
  geese: 'goose',
  indices: 'index',
  matrices: 'matrix',
  vertices: 'vertex',
  criteria: 'criterion',
  phenomena: 'phenomenon',
}

/** Words that are already singular (or uncountable) and must not be trimmed. */
const SINGULAR_WORDS = new Set([
  'data', 'media', 'series', 'species', 'news', 'information', 'metadata', 'content',
  'status', 'address', 'analysis', 'basis', 'crisis', 'physics', 'mathematics',
])

/** "users" -> "User", "statuses" -> "Status", "people" -> "Person". */
function singular(text: string): string {
  const lower = text.toLowerCase()
  if (SINGULAR_WORDS.has(lower)) return text
  if (IRREGULAR_PLURALS[lower]) return IRREGULAR_PLURALS[lower]
  if (/ies$/i.test(text) && text.length > 4) return text.replace(/ies$/i, 'y')
  if (/(ses|xes|zes|ches|shes)$/i.test(text)) return text.replace(/es$/i, '')
  if (/s$/i.test(text) && !/ss$/i.test(text)) return text.replace(/s$/i, '')
  return text
}

/** Infer types and render them as TypeScript declarations. */
export function inferTypes(json: string, options: InferOptions = {}): InferResult {
  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch (error) {
    throw toJsonTypeError(json, error)
  }

  const style = options.style ?? 'interface'
  const exported = options.exported ?? true
  const rootName = pascal(options.rootName ?? 'Root')
  const tree = infer(parsed)

  const interfaces: { name: string; fields: Field[] }[] = []
  const used = new Set<string>()

  // Assign a unique name to an object, reusing an identical shape that is
  // already declared under the same preferred name.
  function nameObject(node: Extract<TypeNode, { kind: 'object' }>, preferred: string): string {
    let name = pascal(preferred)
    if (used.has(name)) {
      const existing = interfaces.find((iface) => iface.name === name)
      if (existing && sameShape(existing.fields, node.fields)) {
        node.name = name
        return name
      }
      let counter = 2
      while (used.has(`${name}${counter}`)) counter++
      name = `${name}${counter}`
    }
    used.add(name)
    node.name = name

    // Record before recursing so self-references resolve by name.
    interfaces.push({ name, fields: node.fields })
    for (const field of node.fields) {
      assignNames(field.type, pascal(singular(field.name)))
    }
    return name
  }

  function assignNames(node: TypeNode, preferred: string) {
    if (node.kind === 'object') {
      nameObject(node, preferred)
    } else if (node.kind === 'array') {
      assignNames(node.element, preferred)
    } else if (node.kind === 'union') {
      for (const option of node.options) assignNames(option, preferred)
    }
  }

  let rootType: string
  if (tree.kind === 'object') {
    rootType = nameObject(tree, rootName)
  } else {
    // Root is an array or primitive: name any objects it contains, then emit
    // a type alias for the root itself.
    if (tree.kind === 'array') assignNames(tree.element, `${rootName}Item`)
    rootType = rootName
  }

  const prefix = exported ? 'export ' : ''
  const blocks = interfaces.map((iface) => renderInterface(iface, style, prefix))
  if (tree.kind !== 'object') {
    blocks.unshift(`${prefix}type ${rootName} = ${renderInline(tree)}`)
  }

  const fieldCount = interfaces.reduce((total, iface) => total + iface.fields.length, 0)
  return {
    code: blocks.join('\n\n') + '\n',
    rootType,
    typeCount: interfaces.length + (tree.kind === 'object' ? 0 : 1),
    fieldCount,
  }
}

/** Structural equality of two type trees, ignoring object names. */
function sameType(a: TypeNode, b: TypeNode): boolean {
  if (a.kind !== b.kind) return false
  switch (a.kind) {
    case 'primitive':
      return a.name === (b as Extract<TypeNode, { kind: 'primitive' }>).name
    case 'array':
      return sameType(a.element, (b as Extract<TypeNode, { kind: 'array' }>).element)
    case 'object':
      return sameShape(a.fields, (b as Extract<TypeNode, { kind: 'object' }>).fields)
    case 'union': {
      const other = (b as Extract<TypeNode, { kind: 'union' }>).options
      return a.options.length === other.length && a.options.every((option, index) => sameType(option, other[index]))
    }
  }
}

/** Same field names, types and optionality, in any order. */
function sameShape(a: Field[], b: Field[]): boolean {
  if (a.length !== b.length) return false
  const right = new Map(b.map((field) => [field.name, field]))
  return a.every((field) => {
    const other = right.get(field.name)
    return other != null && other.optional === field.optional && sameType(field.type, other.type)
  })
}

/** A TypeScript identifier, including the unicode letters TS allows. */
const IDENTIFIER = /^[\p{L}_$][\p{L}\p{N}_$]*$/u

function renderInterface(iface: { name: string; fields: Field[] }, style: RenderStyle, prefix: string): string {
  const keyword = style === 'type' ? `${prefix}type ${iface.name} =` : `${prefix}interface ${iface.name}`
  if (iface.fields.length === 0) {
    return style === 'type' ? `${keyword} Record<string, never>` : `${keyword} {}`
  }
  const lines = iface.fields.map((field) => {
    const key = IDENTIFIER.test(field.name) ? field.name : JSON.stringify(field.name)
    return `  ${key}${field.optional ? '?' : ''}: ${renderInline(field.type)};`
  })
  return `${keyword} {\n${lines.join('\n')}\n}`
}

/** Render a type reference inline, using named interfaces where available. */
function renderInline(node: TypeNode): string {
  switch (node.kind) {
    case 'primitive':
      return node.name
    case 'array':
      return `${needsParens(node.element) ? `(${renderInline(node.element)})` : renderInline(node.element)}[]`
    case 'union':
      return node.options.map((option) => renderInline(option)).join(' | ')
    case 'object':
      return node.name ?? 'unknown'
  }
}

function needsParens(node: TypeNode): boolean {
  return node.kind === 'union'
}

/* -------------------------------------------------------------------------
   Errors
   ------------------------------------------------------------------------- */

const HINTS: { test: RegExp; hint: string }[] = [
  {
    test: /unterminated|unexpected end|end of json input/i,
    hint: 'The JSON ends before a value is complete — a brace, bracket or quote is still open.',
  },
  {
    test: /expected property name|unexpected token ['"}]?}['"]?|trailing comma/i,
    hint: 'A trailing comma or an empty slot is not valid JSON. Remove the last comma before a closing brace or bracket.',
  },
  {
    test: /unexpected token '?'|double-quoted property name|single-quoted/i,
    hint: 'JSON needs double quotes around keys and strings. Replace any single quotes or unquoted keys.',
  },
  {
    test: /unexpected token '?n|NaN|Infinity/i,
    hint: 'NaN and Infinity are not valid JSON numbers. Use a plain number or a string.',
  },
  {
    test: /unexpected non-whitespace character after json/i,
    hint: 'There is more than one JSON value here. Paste a single value, or wrap the values in an array.',
  },
]

function hintFor(message: string): string {
  const match = HINTS.find((entry) => entry.test.test(message))
  return match?.hint ?? 'Check for a missing comma, a missing quote, or a brace that does not match.'
}

/** Turn a JSON.parse failure into a message that names the line and a fix. */
function toJsonTypeError(text: string, error: unknown): JsonTypeError {
  const raw = error instanceof Error ? error.message : 'Invalid JSON.'

  // V8 reports "at position N"; newer builds also append "(line L column C)".
  const lineColumn = /line (\d+) column (\d+)/i.exec(raw)
  let line = lineColumn ? Number(lineColumn[1]) : undefined
  let column = lineColumn ? Number(lineColumn[2]) : undefined
  const position = /position (\d+)/i.exec(raw)
  if (line == null && position) {
    const offset = Math.min(Number(position[1]), text.length)
    const before = text.slice(0, offset)
    line = before.split('\n').length
    column = offset - before.lastIndexOf('\n')
  }

  const reason = raw
    .replace(/^JSON\.parse:\s*/i, '')
    .replace(/\s*in JSON at position \d+.*$/i, '')
    .replace(/\s*\(line \d+ column \d+\)\s*$/i, '')
    .replace(/,\s*"[\s\S]*"\s*is not valid JSON$/i, '')
    .trim()
  const where = line != null ? `Line ${line}, column ${column}: ` : ''
  const message = `Not valid JSON. ${where}${reason || 'the parser rejected it'}. ${hintFor(raw)}`
  return new JsonTypeError(message, line != null ? { line, column: column ?? 1 } : undefined)
}
