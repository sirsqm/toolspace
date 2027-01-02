import { describe, expect, it } from 'vitest'
import {
  analyzePassword,
  ATTACK_SCENARIOS,
  characterBreakdown,
  characterPool,
  crackTimeAt,
  DEFAULT_SCENARIO,
  estimateGuessesLog10,
  findYear,
  foldLeet,
  formatDuration,
  isKeyboardWalk,
  longestRepeatRun,
  longestSequenceRun,
  rateForScenario,
  repeatingUnit,
  scoreFromSeconds,
} from './strength'

describe('estimateGuessesLog10', () => {
  it('returns 0 for an empty password', () => {
    expect(estimateGuessesLog10('')).toBe(0)
  })

  it('treats a numeric password by value, not digit entropy', () => {
    // "1234" is at most ~1234 guesses, i.e. ~3.1 log10
    expect(estimateGuessesLog10('1234')).toBeLessThan(4)
  })

  it('penalises a repeated character hard', () => {
    expect(estimateGuessesLog10('aaaaaaaaaaaaaaaa')).toBeLessThan(6)
  })

  it('penalises a short keyboard walk', () => {
    expect(estimateGuessesLog10('qwerty')).toBeLessThan(estimateGuessesLog10('mK7#xQ'))
  })

  it('rewards length for random-looking input', () => {
    expect(estimateGuessesLog10('Tr0ub4dour&3xK9z')).toBeGreaterThan(estimateGuessesLog10('Tr0ub4dour&3'))
  })

  it('handles a repeated unit such as "abcabcabc"', () => {
    expect(estimateGuessesLog10('abcabcabcabc')).toBeLessThan(estimateGuessesLog10('abcXYZpqr912'))
  })
})

describe('analyzePassword', () => {
  it('gives an empty password the weakest score', () => {
    const result = analyzePassword('')
    expect(result.score).toBe(0)
    expect(result.label).toBe('very weak')
    expect(result.suggestions.length).toBeGreaterThan(0)
  })

  it('flags a common password', () => {
    const result = analyzePassword('password')
    expect(result.label).toBe('very weak')
    expect(result.weaknesses.join(' ')).toMatch(/common/i)
  })

  it('flags a keyboard pattern', () => {
    const result = analyzePassword('qwerty123')
    expect(result.score).toBeLessThanOrEqual(1)
    expect(result.weaknesses.join(' ')).toMatch(/keyboard|common/i)
  })

  it('flags repeats and sequences', () => {
    expect(analyzePassword('aaaaaaBBBBBB').weaknesses.join(' ')).toMatch(/repeats a character/i)
    expect(analyzePassword('abcd9876efgh').weaknesses.join(' ')).toMatch(/sequential|straight run/i)
  })

  it('rates a long random password highly', () => {
    const result = analyzePassword('gT7#pLq2$Xw9mVz4')
    expect(result.score).toBeGreaterThanOrEqual(3)
    expect(result.label).toMatch(/strong/)
  })

  it('rates a long passphrase reasonably without calling it weak', () => {
    const result = analyzePassword('correct-horse-battery-staple-42')
    expect(result.score).toBeGreaterThanOrEqual(2)
  })

  it('reports a crack time string', () => {
    expect(analyzePassword('gT7#pLq2$Xw9mVz4').crackTime).toMatch(/year/)
  })

  it('reports entropy in bits', () => {
    expect(analyzePassword('abcdef').entropyBits).toBeGreaterThan(0)
  })

  it('suggests more length for short passwords', () => {
    expect(analyzePassword('Ab3$x').suggestions.join(' ')).toMatch(/12 characters/)
  })

  it('is deterministic', () => {
    const a = analyzePassword('Some-Pass-123')
    const b = analyzePassword('Some-Pass-123')
    expect(a).toEqual(b)
  })
})

describe('characterBreakdown', () => {
  it('counts each class', () => {
    expect(characterBreakdown('aB3-é')).toEqual({ lower: 1, upper: 1, digits: 1, symbols: 1, other: 1 })
  })

  it('is all zeros for an empty password', () => {
    expect(characterBreakdown('')).toEqual({ lower: 0, upper: 0, digits: 0, symbols: 0, other: 0 })
  })
})

describe('characterPool', () => {
  it('grows with every class in use', () => {
    expect(characterPool('abc')).toBe(26)
    expect(characterPool('aB3!')).toBe(95)
  })

  it('adds a block for non-ASCII scripts', () => {
    expect(characterPool('pässwörd')).toBeGreaterThan(characterPool('passw0rd'))
  })

  it('never returns zero', () => {
    expect(characterPool('')).toBe(1)
  })
})

describe('repeatingUnit', () => {
  it('finds the shortest tiling unit', () => {
    expect(repeatingUnit('abcabcabc')).toBe('abc')
    expect(repeatingUnit('abababab')).toBe('ab')
  })

  it('returns null when the string does not tile', () => {
    expect(repeatingUnit('abcdef')).toBeNull()
    expect(repeatingUnit('a')).toBeNull()
  })

  it('stays linear on a long input', () => {
    const long = 'xY7#'.repeat(50_000)
    const started = performance.now()
    expect(repeatingUnit(long)).toBe('xY7#')
    expect(performance.now() - started).toBeLessThan(500)
  })
})

describe('longestRepeatRun and longestSequenceRun', () => {
  it('measures runs of one character', () => {
    expect(longestRepeatRun('aaXbbb')).toBe(3)
    expect(longestRepeatRun('')).toBe(0)
  })

  it('measures ascending and descending runs', () => {
    expect(longestSequenceRun('abc')).toBe(3)
    expect(longestSequenceRun('cba')).toBe(3)
    expect(longestSequenceRun('a1b2')).toBe(1)
  })
})

describe('isKeyboardWalk', () => {
  it('catches rows and columns', () => {
    expect(isKeyboardWalk('qwerty')).toBe(true)
    expect(isKeyboardWalk('1qaz')).toBe(true)
    expect(isKeyboardWalk('poiuy')).toBe(true)
  })

  it('ignores short or scattered input', () => {
    expect(isKeyboardWalk('qwe')).toBe(false)
    expect(isKeyboardWalk('gT7#pLq2$Xw9mVz4')).toBe(false)
  })
})

describe('foldLeet and findYear', () => {
  it('folds the usual substitutions', () => {
    expect(foldLeet('P@ssw0rd')).toBe('password')
    expect(foldLeet('l3tm31n')).toBe('letmein')
  })

  it('finds a plausible year only', () => {
    expect(findYear('Summer2024')).toBe('2024')
    expect(findYear('in1999')).toBe('1999')
    expect(findYear('summer42')).toBeNull()
    expect(findYear('abc1234')).toBeNull()
  })
})

describe('formatDuration', () => {
  it('names the unit it stops at', () => {
    expect(formatDuration(0.5)).toBe('instantly')
    expect(formatDuration(1)).toBe('1 second')
    expect(formatDuration(90)).toBe('1.5 minutes')
    expect(formatDuration(3600)).toBe('1 hour')
    expect(formatDuration(86_400)).toBe('1 day')
    expect(formatDuration(31_536_000)).toBe('1 year')
  })

  it('keeps going past a billion years instead of printing an exponent', () => {
    const text = formatDuration(1e30)
    expect(text).not.toMatch(/e\+/)
    expect(text).toMatch(/years|age of the universe/)
  })

  it('does not print NaN or Infinity', () => {
    expect(formatDuration(Number.POSITIVE_INFINITY)).toBe('instantly')
    expect(formatDuration(Number.NaN)).toBe('instantly')
  })
})

describe('attack models', () => {
  it('lists rates slowest to fastest', () => {
    const rates = ATTACK_SCENARIOS.map((scenario) => scenario.guessesPerSecond)
    expect([...rates].sort((a, b) => a - b)).toEqual(rates)
  })

  it('resolves a rate by id, falling back to the default', () => {
    expect(rateForScenario('throttled')).toBe(100)
    expect(rateForScenario(DEFAULT_SCENARIO)).toBe(1e10)
    expect(rateForScenario('nonsense')).toBe(1e10)
  })

  it('gives a shorter time at a faster rate', () => {
    expect(crackTimeAt(12, 1e10)).not.toBe(crackTimeAt(12, 100))
    expect(analyzePassword('gT7#pLq2$Xw9mVz4', 1e10).crackTime).not.toBe(
      analyzePassword('gT7#pLq2$Xw9mVz4', 100).crackTime,
    )
  })
})

describe('scoreFromSeconds', () => {
  it('steps at the thresholds a person can reason about', () => {
    expect(scoreFromSeconds(0)).toBe(0)
    expect(scoreFromSeconds(59.9)).toBe(0)
    expect(scoreFromSeconds(60)).toBe(1)
    expect(scoreFromSeconds(86_399)).toBe(1)
    expect(scoreFromSeconds(86_400)).toBe(2)
    expect(scoreFromSeconds(31_535_999)).toBe(2)
    expect(scoreFromSeconds(31_536_000)).toBe(3)
    expect(scoreFromSeconds(3_153_599_999)).toBe(3)
    expect(scoreFromSeconds(3_153_600_000)).toBe(4)
  })

  it('treats an unbounded time as the top score', () => {
    expect(scoreFromSeconds(Number.POSITIVE_INFINITY)).toBe(4)
  })
})

describe('the verdict depends on the attacker', () => {
  it('calls a substituted word and a year weak offline, strong online', () => {
    const offline = analyzePassword('P@ssw0rd2024', 1e10)
    const online = analyzePassword('P@ssw0rd2024', 100)
    expect(offline.score).toBe(0)
    expect(online.score).toBeGreaterThanOrEqual(2)
    expect(offline.crackTime).not.toBe(online.crackTime)
  })

  it('keeps a 16-character random password at the top at every rate', () => {
    for (const scenario of ATTACK_SCENARIOS) {
      expect(analyzePassword('gT7#pLq2$Xw9mVz4', scenario.guessesPerSecond).score).toBe(4)
    }
  })
})

describe('harder cases', () => {
  it('sees through leetspeak spellings of common words', () => {
    const result = analyzePassword('P@ssw0rd')
    expect(result.score).toBeLessThanOrEqual(1)
    expect(result.weaknesses.join(' ')).toMatch(/substitutions/i)
  })

  it('flags a year inside a password', () => {
    const result = analyzePassword('Summer2024')
    expect(result.weaknesses.join(' ')).toMatch(/2024/)
  })

  it('flags a date', () => {
    const result = analyzePassword('24051987')
    expect(result.weaknesses.join(' ')).toMatch(/date/i)
  })

  it('flags a single repeated character', () => {
    const result = analyzePassword('aaaaaaaaaaaa')
    expect(result.uniqueCharacters).toBe(1)
    expect(result.weaknesses.join(' ')).toMatch(/one distinct character|repeats a character/i)
  })

  it('penalises a repeated character with a tail', () => {
    expect(estimateGuessesLog10('aaaaaaaaaaX')).toBeLessThan(estimateGuessesLog10('aq7Xm2pL9Wz'))
  })

  it('suggests upper case when the password is all lower case', () => {
    expect(analyzePassword('correcthorsebatterystaple').suggestions.join(' ')).toMatch(/upper and lower case/i)
  })

  it('suggests a password manager for long strong passwords', () => {
    expect(analyzePassword('gT7#pLq2$Xw9mVz4').suggestions.join(' ')).toMatch(/password manager/i)
  })

  it('handles unicode without breaking the pool or the score', () => {
    const result = analyzePassword('pässwörd-üben-42')
    expect(result.poolSize).toBeGreaterThan(95)
    expect(Number.isFinite(result.guessesLog10)).toBe(true)
  })

  it('keeps a very long numeric string finite', () => {
    const result = analyzePassword('9'.repeat(40))
    expect(Number.isFinite(result.guessesLog10)).toBe(true)
    expect(Number.isFinite(result.entropyBits)).toBe(true)
  })

  it('stays responsive on a 200k-character paste', () => {
    const long = 'xY7#pLq2$Xw9mVz4'.repeat(12_500)
    const started = performance.now()
    const result = analyzePassword(long)
    expect(performance.now() - started).toBeLessThan(1000)
    expect(result.score).toBe(4)
  })
})
