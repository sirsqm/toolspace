/**
 * Password strength estimation.
 *
 * Pure and offline. The estimate starts from the Shannon entropy of the
 * character pool, then takes the *worst* case across the ways an attacker could
 * describe the password: as a whole, as a repeated unit or character run, as a
 * straight sequence, as a keyboard walk, as a dictionary word (including
 * leetspeak spellings), or as a year. That keeps "aaaaaaaa", "qwerty123" and
 * "P@ssw0rd2024" from scoring well.
 */

export interface StrengthResult {
  /** Guesses needed to crack the password, on a log10 scale. */
  guessesLog10: number
  /** Short label such as "weak" or "strong". */
  label: 'very weak' | 'weak' | 'fair' | 'strong' | 'very strong'
  /** 0-4, suitable for a meter width. Measured against the requested attacker. */
  score: number
  /** Shannon entropy of the character pool, i.e. the ceiling for random input. */
  entropyBits: number
  /** Human-readable estimate at the requested attack rate. */
  crackTime: string
  /** Concrete advice for improving the password. */
  suggestions: string[]
  /** Things that noticeably weaken the password. */
  weaknesses: string[]
  /** Distinct characters used. */
  uniqueCharacters: number
  /** Size of the character pool an attacker would try. */
  poolSize: number
  /** How many characters of each class the password uses. */
  breakdown: CharacterBreakdown
}

export interface CharacterBreakdown {
  lower: number
  upper: number
  digits: number
  symbols: number
  other: number
}

export interface AttackScenario {
  value: string
  label: string
  hint: string
  guessesPerSecond: number
}

/**
 * Attack rates, slowest first. The default is the fast offline case, which is
 * the realistic worst case for a stolen password database.
 */
export const ATTACK_SCENARIOS: AttackScenario[] = [
  { value: 'throttled', label: 'Online, throttled', hint: '100 guesses/s', guessesPerSecond: 100 },
  { value: 'unthrottled', label: 'Online, unthrottled', hint: '10k guesses/s', guessesPerSecond: 1e4 },
  { value: 'slow-hash', label: 'Offline, slow hash', hint: '10k guesses/s per GPU', guessesPerSecond: 1e4 },
  { value: 'fast-hash', label: 'Offline, fast hash', hint: '10B guesses/s', guessesPerSecond: 1e10 },
]

export const DEFAULT_SCENARIO = 'fast-hash'

/** The guesses-per-second rate for a scenario id, falling back to the default. */
export function rateForScenario(value: string): number {
  return (ATTACK_SCENARIOS.find((scenario) => scenario.value === value) ?? ATTACK_SCENARIOS[ATTACK_SCENARIOS.length - 1])
    .guessesPerSecond
}

const COMMON_PASSWORDS = new Set([
  'password', '123456', '123456789', 'qwerty', '111111', '123123', 'abc123',
  'password1', 'letmein', 'welcome', 'monkey', 'dragon', 'iloveyou', 'admin',
  'login', 'princess', 'sunshine', 'football', 'master', 'shadow', 'superman',
  'michael', 'trustno1', 'hunter2', 'passw0rd', 'root', 'toor', 'qwerty123',
  'iloveyou1', 'changeme', 'secret', 'whatever', 'starwars', 'batman',
])

const COMMON_WORDS = [
  'password', 'admin', 'welcome', 'letmein', 'secret', 'love', 'monkey',
  'dragon', 'master', 'shadow', 'summer', 'winter', 'spring', 'autumn',
  'football', 'soccer', 'baseball', 'princess', 'sunshine', 'qwerty',
  'hunter', 'computer', 'internet', 'family', 'freedom', 'cheese',
]

const KEYBOARD_WALKS = [
  'qwertyuiop', 'asdfghjkl', 'zxcvbnm', '1234567890',
  '1qaz', '2wsx', '3edc', '4rfv', '5tgb', '6yhn', '7ujm', '8ik,', '9ol.', '0p;/',
  'qaz', 'wsx', 'edc', 'rfv', 'tgb', 'yhn', 'ujm', 'ik,', 'ol.', 'p;/',
]

const SEQUENCES = [
  'abcdefghijklmnopqrstuvwxyz',
  '0123456789',
  'zyxwvutsrqponmlkjihgfedcba',
  '9876543210',
]

/** Leetspeak substitutions, applied only for dictionary lookups. */
const LEET: Record<string, string> = {
  '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b', '@': 'a', '$': 's', '!': 'i',
}

/** Number of distinct characters an attacker would have to try. */
export function characterPool(password: string): number {
  let pool = 0
  if (/[a-z]/.test(password)) pool += 26
  if (/[A-Z]/.test(password)) pool += 26
  if (/[0-9]/.test(password)) pool += 10
  if (/[^A-Za-z0-9]/.test(password)) pool += 33
  if (/[^\u0000-\u007f]/.test(password)) pool += 100
  return Math.max(pool, 1)
}

/** Count the characters of each class the password uses. */
export function characterBreakdown(password: string): CharacterBreakdown {
  const breakdown: CharacterBreakdown = { lower: 0, upper: 0, digits: 0, symbols: 0, other: 0 }
  for (const char of password) {
    if (/[a-z]/.test(char)) breakdown.lower++
    else if (/[A-Z]/.test(char)) breakdown.upper++
    else if (/[0-9]/.test(char)) breakdown.digits++
    else if (/[^\u0000-\u007f]/.test(char)) breakdown.other++
    else breakdown.symbols++
  }
  return breakdown
}

function reverse(text: string): string {
  return text.split('').reverse().join('')
}

/** Longest run of a repeated character, e.g. "aaa" -> 3. */
export function longestRepeatRun(password: string): number {
  if (password.length === 0) return 0
  let best = 1
  let run = 1
  for (let i = 1; i < password.length; i++) {
    run = password[i] === password[i - 1] ? run + 1 : 1
    if (run > best) best = run
  }
  return best
}

/** Length of the longest ascending or descending run of consecutive characters. */
export function longestSequenceRun(password: string): number {
  if (password.length < 2) return password.length
  const lower = password.toLowerCase()
  let best = 1
  for (const sequence of SEQUENCES) {
    let run = 1
    for (let i = 1; i < lower.length; i++) {
      if (sequence.includes(lower[i - 1] + lower[i])) {
        run++
        if (run > best) best = run
      } else {
        run = 1
      }
    }
  }
  return best
}

/** True when the password is a straight walk along a keyboard row or column. */
export function isKeyboardWalk(password: string): boolean {
  if (password.length < 4) return false
  const lower = password.toLowerCase()
  return KEYBOARD_WALKS.some((walk) => {
    for (let start = 0; start < walk.length; start++) {
      const slice = walk.slice(start)
      if (slice.length < lower.length) break
      if (slice.startsWith(lower) || reverse(slice).startsWith(lower)) return true
    }
    return false
  })
}

/** Shortest repeated unit that tiles the whole string, or null. O(n) via KMP. */
export function repeatingUnit(password: string): string | null {
  const length = password.length
  if (length < 2) return null
  const prefix = new Int32Array(length)
  for (let i = 1, k = 0; i < length; i++) {
    while (k > 0 && password[i] !== password[k]) k = prefix[k - 1]
    if (password[i] === password[k]) k++
    prefix[i] = k
  }
  const unit = length - prefix[length - 1]
  return length % unit === 0 && unit < length ? password.slice(0, unit) : null
}

/** Lowercase, leetspeak-folded copy used for dictionary and word checks. */
export function foldLeet(password: string): string {
  let out = ''
  for (const char of password.toLowerCase()) out += LEET[char] ?? char
  return out
}

function romanNumeralPattern(password: string): boolean {
  return /^(?=.*[ivxlcdm])[ivxlcdm]+$/i.test(password) && password.length <= 9
}

/** A plausible year between 1900 and 2099, if the password contains one. */
export function findYear(password: string): string | null {
  const match = password.match(/(?:19|20)\d{2}/)
  return match ? match[0] : null
}

/** A run of 6-8 digits that reads as a date, e.g. 24051987. */
function looksLikeDate(password: string): boolean {
  const digits = password.replace(/\D/g, '')
  if (digits.length < 6 || digits.length > 8 || digits.length !== password.length) return false
  const day = Number(digits.slice(0, 2))
  const month = Number(digits.slice(2, 4))
  return day >= 1 && day <= 31 && month >= 1 && month <= 12
}

/** Best guess count for a substring, in log10. */
function segmentGuessesLog10(segment: string): number {
  if (!segment) return 0
  return segment.length * Math.log10(characterPool(segment))
}

/**
 * Estimate the number of guesses, in log10.
 *
 * Considers the password as a whole, as a repetition, as a repeated character
 * run, as a numeric value, as a keyboard walk, as a dictionary word (plain or
 * leetspeak) and as a year, then returns whichever an attacker would prefer
 * (smallest). Every step is linear in the password length, so a long paste
 * cannot stall the page.
 */
export function estimateGuessesLog10(password: string): number {
  if (!password) return 0

  const pool = characterPool(password)
  const length = password.length
  let best = length * Math.log10(pool)

  const unit = repeatingUnit(password)
  if (unit) {
    best = Math.min(best, segmentGuessesLog10(unit) + Math.log10(length / unit.length))
  }

  // A repeated character costs the attacker almost nothing: "aaaaaaaaX" is a
  // single varied character plus a guessable run.
  const repeat = longestRepeatRun(password)
  if (repeat >= 3) {
    best = Math.min(best, (length - repeat + 1) * Math.log10(pool) + Math.log10(length))
  }

  const lower = password.toLowerCase()
  const folded = foldLeet(password)
  if (COMMON_PASSWORDS.has(lower) || COMMON_PASSWORDS.has(folded)) {
    best = Math.min(best, Math.log10(1000 + length))
  } else {
    const word = COMMON_WORDS.find((candidate) => folded.includes(candidate))
    if (word) {
      // The attacker guesses a word plus a short tail, not the raw entropy.
      const extra = length - word.length
      best = Math.min(best, Math.log10(COMMON_WORDS.length * 40) + extra * Math.log10(pool))
    }
  }

  if (/^\d+$/.test(password) && length <= 20) {
    // A numeric PIN is guessed by value, not by digit entropy.
    best = Math.min(best, Math.log10(Number(password) + 1))
  }

  if (looksLikeDate(password)) {
    // 365 days x 100 years of plausible dates.
    best = Math.min(best, Math.log10(365 * 100))
  } else if (findYear(password)) {
    best = Math.min(best, Math.log10(100) + (length - 4) * Math.log10(pool))
  }

  if (isKeyboardWalk(password)) {
    best = Math.min(best, length * Math.log10(pool) - length * 0.35)
  }

  if (romanNumeralPattern(password)) {
    best = Math.min(best, length * Math.log10(7))
  }

  return Math.max(best, 0)
}

/** Human-readable duration. Caps out rather than printing exponents. */
export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 1) return 'instantly'
  const units: [number, string][] = [
    [60, 'second'],
    [60, 'minute'],
    [24, 'hour'],
    [365, 'day'],
    [1000, 'year'],
    [1000, 'thousand years'],
    [1000, 'million years'],
    [1000, 'billion years'],
    [1000, 'trillion years'],
    [1000, 'quadrillion years'],
  ]
  let value = seconds
  let index = 0
  while (index < units.length - 1 && value >= units[index][0]) {
    value /= units[index][0]
    index++
  }
  if (index === units.length - 1 && value >= 1000) return 'far longer than the age of the universe'
  const rounded = value >= 10 ? Math.round(value) : Math.round(value * 10) / 10
  return `${rounded} ${units[index][1]}${rounded === 1 ? '' : 's'}`
}

/** Time to crack at a given rate, for a log10 guess count. */
export function crackTimeAt(guessesLog10: number, guessesPerSecond: number): string {
  return formatDuration(Math.pow(10, guessesLog10) / Math.max(guessesPerSecond, 1))
}

function labelFor(score: number): StrengthResult['label'] {
  return (['very weak', 'weak', 'fair', 'strong', 'very strong'] as const)[score]
}

/**
 * Map a crack time in seconds to the 0-4 score used by the meter.
 *
 * The score is a property of the password *against a given attacker*, not of
 * the password alone: "P@ssw0rd2024" is worth seconds to someone holding a
 * stolen fast-hash database and decades to someone guessing at a login form.
 * Thresholds are the ones a person can reason about — a minute, a day, a year,
 * a century.
 */
export function scoreFromSeconds(seconds: number): number {
  if (Number.isNaN(seconds) || seconds < 60) return 0
  if (seconds < 86_400) return 1
  if (seconds < 31_536_000) return 2
  if (seconds < 3_153_600_000) return 3
  return 4
}

/**
 * Score a password.
 *
 * `guessesPerSecond` defaults to a fast offline attack against a weak hash,
 * which is the realistic worst case for a stolen password database.
 */
export function analyzePassword(password: string, guessesPerSecond = 1e10): StrengthResult {
  const breakdown = characterBreakdown(password)
  const poolSize = characterPool(password)
  const uniqueCharacters = new Set(password).size

  if (!password) {
    return {
      guessesLog10: 0,
      label: 'very weak',
      score: 0,
      entropyBits: 0,
      crackTime: 'instantly',
      suggestions: ['Enter a password to analyse.'],
      weaknesses: [],
      uniqueCharacters: 0,
      poolSize: 0,
      breakdown,
    }
  }

  const guessesLog10 = estimateGuessesLog10(password)
  const entropyBits = password.length * Math.log2(poolSize)
  const weaknesses: string[] = []
  const suggestions: string[] = []

  const lower = password.toLowerCase()
  const folded = foldLeet(password)
  const repeat = longestRepeatRun(password)
  const sequence = longestSequenceRun(password)
  const length = password.length

  if (COMMON_PASSWORDS.has(lower) || COMMON_PASSWORDS.has(folded)) {
    weaknesses.push('This is one of the most common passwords in the world.')
    suggestions.push('Avoid passwords from breach lists entirely.')
  }
  const word = COMMON_WORDS.find((candidate) => folded.includes(candidate))
  if (word) {
    weaknesses.push(
      folded === lower
        ? `Contains the common word "${word}".`
        : `Spells the common word "${word}" with character substitutions.`,
    )
    suggestions.push('Substituting characters in a dictionary word does not help; pick unrelated words.')
  }
  if (repeat >= 3) {
    weaknesses.push(`Repeats a character ${repeat} times in a row.`)
    suggestions.push('Break up repeated characters.')
  }
  if (sequence >= 4) {
    weaknesses.push('Contains a straight run like "abcd" or "1234".')
    suggestions.push('Avoid sequential characters.')
  }
  if (isKeyboardWalk(password)) {
    weaknesses.push('Follows a straight keyboard pattern.')
    suggestions.push('Avoid keyboard walks such as "qwerty", "asdf" or "1qaz".')
  }
  const year = findYear(password)
  if (year) {
    weaknesses.push(`Contains the year ${year}, which an attacker tries first.`)
    suggestions.push('Drop years, birthdays and anniversaries.')
  }
  if (looksLikeDate(password)) {
    weaknesses.push('Reads as a date.')
    suggestions.push('Avoid dates in any order.')
  }
  if (breakdown.digits === length) {
    weaknesses.push('Made only of digits.')
    suggestions.push('Mix letters and symbols in, not just digits.')
  }
  if (uniqueCharacters === 1) {
    weaknesses.push('Uses only one distinct character.')
  } else if (uniqueCharacters <= 4 && length >= 8) {
    weaknesses.push(`Uses only ${uniqueCharacters} distinct characters.`)
    suggestions.push('Use more distinct characters.')
  }
  if (length < 12) suggestions.push('Aim for at least 12 characters.')
  if (breakdown.symbols === 0 && breakdown.other === 0) suggestions.push('Add a symbol or two.')
  if (breakdown.upper === 0 && breakdown.lower > 0) suggestions.push('Mix upper and lower case.')
  const seconds = Math.pow(10, guessesLog10) / Math.max(guessesPerSecond, 1)
  const score = scoreFromSeconds(seconds)
  if (length >= 12 && score >= 3) {
    suggestions.push('Store it in a password manager so length does not cost you anything.')
  }

  return {
    guessesLog10,
    label: labelFor(score),
    score,
    entropyBits,
    crackTime: crackTimeAt(guessesLog10, guessesPerSecond),
    suggestions: [...new Set(suggestions)],
    weaknesses,
    uniqueCharacters,
    poolSize,
    breakdown,
  }
}
