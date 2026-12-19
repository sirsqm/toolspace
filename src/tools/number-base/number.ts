/** Arbitrary-precision base conversion, so huge integers survive round trips. */

export interface ConversionResult {
  decimal: string
  hex: string
  octal: string
  binary: string
  /** Bits needed to hold the magnitude; 0 for zero. */
  bitLength: number
  /** Bytes needed to hold the magnitude; 0 for zero. */
  byteLength: number
}

const DIGITS = '0123456789abcdefghijklmnopqrstuvwxyz'

/**
 * Upper bound on the digits accepted in one conversion. Parsing is quadratic
 * in the digit count, so an unbounded paste would lock the tab; this is far
 * beyond any real use (200,000 bits ≈ 25 KB of binary) while staying snappy.
 */
export const MAX_DIGITS = 200_000

/** Zero code point of each Unicode decimal-digit block we fold to ASCII. */
const UNICODE_ZEROS = [
  0x0660, 0x06f0, 0x07c0, 0x0966, 0x09e6, 0x0a66, 0x0ae6, 0x0b66, 0x0be6,
  0x0c66, 0x0ce6, 0x0d66, 0x0de6, 0x0e50, 0x0ed0, 0x0f20, 0x1040, 0x1090,
  0x17e0, 0x1810, 0x1946, 0x19d0, 0x1a80, 0x1a90, 0x1b50, 0x1bb0, 0x1c40,
  0x1c50, 0xa620, 0xa8d0, 0xa900, 0xa9d0, 0xa9f0, 0xaa50, 0xabf0, 0x104a0,
  0x11066, 0x110f0, 0x11136, 0x111d0, 0x112f0, 0x11450, 0x114d0, 0x11650,
  0x116c0, 0x11730, 0x118e0, 0x11950, 0x11c50, 0x11d50, 0x11da0, 0x16a60,
  0x16ac0, 0x16b50, 0x1e140, 0x1e2f0, 0x1e950, 0x1fbf0,
]

/**
 * The digit value of one character, or -1 when it is not a digit.
 *
 * NFKC already folds full-width and other compatibility digits, but the
 * "native" digit blocks (Arabic-Indic, Devanagari, Thai, …) are left alone, so
 * a pasted `١٢٣` would otherwise be rejected as garbage. Those are folded here
 * by locating their block's zero.
 */
function digitValue(char: string): number {
  const ascii = DIGITS.indexOf(char)
  if (ascii !== -1) return ascii
  const code = char.codePointAt(0)
  if (code === undefined) return -1
  // Mathematical digits: five 10-digit blocks, one after another.
  if (code >= 0x1d7ce && code <= 0x1d7ff) return (code - 0x1d7ce) % 10
  for (const zero of UNICODE_ZEROS) {
    if (code >= zero && code <= zero + 9) return code - zero
  }
  return -1
}

/** Human description of the digits a base accepts, for error messages. */
export function digitRange(base: number): string {
  if (base <= 10) return `0–${base - 1}`
  return `0–9 and a–${DIGITS[base - 1]}`
}

/** The conventional prefix for a power-of-two base, or '' when there is none. */
export function basePrefix(base: number): string {
  return base === 16 ? '0x' : base === 8 ? '0o' : base === 2 ? '0b' : ''
}

/**
 * Put the conventional `0x`/`0o`/`0b` prefix on formatted digits, keeping any
 * leading minus sign in front: `-ff` becomes `-0xff`.
 */
export function withPrefix(text: string, base: number): string {
  const prefix = basePrefix(base)
  if (!prefix || !text) return text
  return text.startsWith('-') ? `-${prefix}${text.slice(1)}` : `${prefix}${text}`
}

function assertBase(base: number): void {
  if (!Number.isInteger(base) || base < 2 || base > 36) {
    throw new Error('Base must be a whole number between 2 and 36')
  }
}

/**
 * Parse a string in `base` (2–36) into a BigInt, validating every digit.
 *
 * Separators (spaces, underscores, commas, apostrophes) are ignored so pasted
 * values like `1,000,000` or `dead_beef` work. Unicode digits are folded to
 * ASCII with NFKC and by their block (see `digitValue`). A leading `+`/`-` and
 * a matching `0x`/`0o`/`0b` prefix are accepted.
 */
export function parseInBase(value: string, base: number): bigint {
  assertBase(base)
  const clean = value.normalize('NFKC').trim().toLowerCase().replace(/[\s_',]/g, '')
  if (!clean) throw new Error('Enter a value to convert')

  let negative = false
  let body = clean
  if (body.startsWith('-')) {
    negative = true
    body = body.slice(1)
  } else if (body.startsWith('+')) {
    body = body.slice(1)
  }
  if (body.startsWith('-') || body.startsWith('+')) {
    throw new Error('Use a single leading + or -, not several signs')
  }

  const prefix = /^0([xob])/.exec(body)
  if (prefix) {
    const implied = prefix[1] === 'x' ? 16 : prefix[1] === 'o' ? 8 : 2
    if (base !== implied) {
      throw new Error(
        `The 0${prefix[1]} prefix means base ${implied}, but From is set to base ${base}. Change From, or remove the prefix.`,
      )
    }
    body = body.slice(2)
  }

  if (!body) throw new Error('Enter digits after the sign or prefix')
  if (body.length > MAX_DIGITS) {
    throw new Error(
      `That is ${body.length.toLocaleString('en')} digits; the limit is ${MAX_DIGITS.toLocaleString('en')}. Convert a shorter value.`,
    )
  }

  // Every digit is validated up front so an error names the offending
  // character, then the digits are folded in chunks that fit in a double
  // instead of one BigInt multiply per character.
  const values = new Array<number>(body.length)
  for (let index = 0; index < body.length; index++) {
    const digit = digitValue(body[index])
    if (digit === -1 || digit >= base) {
      throw new Error(`“${body[index]}” is not a digit in base ${base}. Use ${digitRange(base)}.`)
    }
    values[index] = digit
  }

  const bigBase = BigInt(base)
  const chunkSize = Math.max(1, Math.floor(52 / Math.log2(base)))
  let result = 0n
  for (let start = 0; start < values.length; start += chunkSize) {
    const end = Math.min(start + chunkSize, values.length)
    let chunk = 0n
    for (let index = start; index < end; index++) chunk = chunk * bigBase + BigInt(values[index])
    result = result * bigBase ** BigInt(end - start) + chunk
  }
  return negative ? -result : result
}

/** Bits in the magnitude of a BigInt (0 has 0 bits); the sign is ignored. */
export function bitLength(value: bigint): number {
  const magnitude = value < 0n ? -value : value
  return magnitude === 0n ? 0 : magnitude.toString(2).length
}

/**
 * Render a BigInt in `base`, optionally padded to at least `bits` bits and
 * upper-casing any letters when `uppercase` is set.
 *
 * Padding is a minimum width in the target base: the fewest digits that can
 * hold `bits` bits (4 for 16 bits in hex, 3 in decimal). It never truncates a
 * wider value and is skipped for negative values, which have no fixed width.
 */
export function formatInBase(value: bigint, base: number, padBits = 0, uppercase = false): string {
  assertBase(base)
  const negative = value < 0n
  let magnitude = negative ? -value : value
  let digits = ''
  const bigBase = BigInt(base)
  if (magnitude === 0n) digits = '0'
  while (magnitude > 0n) {
    digits = DIGITS[Number(magnitude % bigBase)] + digits
    magnitude /= bigBase
  }
  // Count the width with integers: `ceil(bits / log2(base))` drifts for bases
  // whose logarithm is not exact, so it could round a pad one digit short.
  if (padBits > 0 && !negative) {
    const target = 1n << BigInt(padBits)
    let width = 0
    let power = 1n
    while (power < target) {
      power *= bigBase
      width += 1
    }
    digits = digits.padStart(Math.max(width, digits.length), '0')
  }
  if (uppercase) digits = digits.toUpperCase()
  return (negative ? '-' : '') + digits
}

export function convert(value: string, base: number, padBits = 0, uppercase = false): ConversionResult {
  return describe(parseInBase(value, base), padBits, uppercase)
}

/**
 * Render an already-parsed integer in the four standard bases plus its size.
 * Split out from `convert` so a caller that has a BigInt in hand (e.g. after
 * `swap`) does not parse the same digits twice.
 */
export function describe(n: bigint, padBits = 0, uppercase = false): ConversionResult {
  const bits = bitLength(n)
  return {
    decimal: n.toString(),
    hex: formatInBase(n, 16, padBits, uppercase),
    octal: formatInBase(n, 8, padBits),
    binary: formatInBase(n, 2, padBits),
    bitLength: bits,
    byteLength: Math.ceil(bits / 8),
  }
}

/**
 * Group a digit string into readable chunks without changing its value.
 * Grouping runs from the right so thousands separators read naturally and a
 * full byte of bits stays intact; a non-positive or non-integer size returns
 * the value untouched.
 */
export function groupDigits(value: string, size: number): string {
  if (!Number.isInteger(size) || size < 1) return value
  const negative = value.startsWith('-')
  const body = negative ? value.slice(1) : value
  let grouped = ''
  for (let end = body.length; end > 0; end -= size) {
    const chunk = body.slice(Math.max(0, end - size), end)
    grouped = grouped ? `${chunk} ${grouped}` : chunk
  }
  return (negative ? '-' : '') + grouped
}
