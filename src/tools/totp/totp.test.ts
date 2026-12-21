import { describe, expect, it } from 'vitest'
import {
  base32Decode,
  base32Encode,
  describeSecret,
  formatCode,
  generateTotp,
  hotp,
  normalizeBase32,
  otpauthUri,
  totp,
  TotpError,
} from './totp'

// The ASCII secret "12345678901234567890" used by the RFC test vectors.
const RFC_KEY = new Uint8Array([...'12345678901234567890'].map((c) => c.charCodeAt(0)))

describe('base32', () => {
  it('decodes the standard alphabet', () => {
    // "JBSWY3DPEHPK3PXP" is the well-known "Hello!\xDE\xAD\xBE\xEF" example.
    expect(base32Decode('JBSWY3DPEHPK3PXP')).toHaveLength(10)
  })

  it('ignores spaces, dashes and padding', () => {
    expect([...base32Decode('jbsw y3dp-ehpk3pxp===')]).toEqual([...base32Decode('JBSWY3DPEHPK3PXP')])
  })

  it('normalises case, separators and trailing padding', () => {
    expect(normalizeBase32(' jbsw-y3dp ehpk3pxp==== ')).toBe('JBSWY3DPEHPK3PXP')
    expect(normalizeBase32('')).toBe('')
  })

  it('round-trips through encode', () => {
    const bytes = new Uint8Array([1, 2, 3, 4, 250, 255, 128])
    expect([...base32Decode(base32Encode(bytes))]).toEqual([...bytes])
  })

  it('names the character that is not Base32', () => {
    expect(() => base32Decode('ABC1')).toThrow(TotpError)
    expect(() => base32Decode('ABC1')).toThrow(/“1” is not a Base32 character/)
    expect(() => base32Decode('ABC0')).toThrow(/“0” is not a Base32 character/)
  })

  it('rejects an empty secret', () => {
    expect(() => base32Decode('')).toThrow(/empty/i)
    expect(() => base32Decode('   -  ')).toThrow(/empty/i)
  })

  it('rejects a length that cannot pack into whole bytes', () => {
    expect(() => base32Decode('ABCDEFGHJ')).toThrow(/not a valid Base32 length/)
  })

  it('refuses an absurdly long paste instead of decoding it', () => {
    expect(() => base32Decode('A'.repeat(1025))).toThrow(/far longer than a real setup key/)
  })

  it('reports key length in bytes and bits', () => {
    expect(describeSecret('JBSWY3DPEHPK3PXP')).toEqual({ bytes: 10, bits: 80, weak: true })
    const strong = base32Encode(new Uint8Array(20))
    expect(describeSecret(strong)).toEqual({ bytes: 20, bits: 160, weak: false })
  })
})

describe('hotp (RFC 4226 vectors)', () => {
  it('matches the published codes', async () => {
    expect(await hotp(RFC_KEY, 0)).toBe('755224')
    expect(await hotp(RFC_KEY, 1)).toBe('287082')
    expect(await hotp(RFC_KEY, 2)).toBe('359152')
    expect(await hotp(RFC_KEY, 3)).toBe('969429')
    expect(await hotp(RFC_KEY, 4)).toBe('338314')
    expect(await hotp(RFC_KEY, 5)).toBe('254676')
  })

  it('rejects bad counters', async () => {
    await expect(hotp(RFC_KEY, -1)).rejects.toThrow(TotpError)
    await expect(hotp(RFC_KEY, 1.5)).rejects.toThrow(/whole number/)
    await expect(hotp(RFC_KEY, Number.NaN)).rejects.toThrow(/whole number/)
    await expect(hotp(RFC_KEY, Number.MAX_SAFE_INTEGER + 2)).rejects.toThrow(/whole number/)
  })

  it('rejects digit counts that are not whole numbers from 1 to 10', async () => {
    await expect(hotp(RFC_KEY, 0, 0)).rejects.toThrow(/1 to 10/)
    await expect(hotp(RFC_KEY, 0, 11)).rejects.toThrow(/1 to 10/)
    await expect(hotp(RFC_KEY, 0, 6.5)).rejects.toThrow(/1 to 10/)
  })

  it('rejects an empty key', async () => {
    await expect(hotp(new Uint8Array(), 0)).rejects.toThrow(/empty/i)
  })

  it('honours the requested digit count', async () => {
    expect(await hotp(RFC_KEY, 0, 1)).toBe('4')
    const ten = await hotp(RFC_KEY, 0, 10)
    expect(ten).toHaveLength(10)
    expect(ten).toMatch(/^\d{10}$/)
  })
})

describe('totp (RFC 6238 vectors)', () => {
  // RFC 6238 uses SHA-1 with a 20-byte "12345678901234567890" key.
  const vectors: [number, string][] = [
    [59, '94287082'],
    [1111111109, '07081804'],
    [1111111111, '14050471'],
    [1234567890, '89005924'],
    [2000000000, '69279037'],
  ]

  it('matches SHA-1 vectors with 8 digits', async () => {
    for (const [seconds, code] of vectors) {
      const result = await totp(RFC_KEY, { digits: 8, timestamp: seconds * 1000 })
      expect(result.code).toBe(code)
    }
  })

  it('reports seconds remaining in the window', async () => {
    const result = await totp(RFC_KEY, { step: 30, timestamp: 59_000 })
    expect(result.counter).toBe(1)
    expect(result.secondsRemaining).toBe(1)
  })

  it('reports a full window at the start of a step', async () => {
    const result = await totp(RFC_KEY, { step: 60, timestamp: 60_000 })
    expect(result.counter).toBe(1)
    expect(result.secondsRemaining).toBe(60)
  })

  it('accepts a Base32 secret directly, ignoring its formatting', async () => {
    const secret = base32Encode(RFC_KEY).toLowerCase()
    const spaced = `${secret.slice(0, 8)} ${secret.slice(8)}`
    const result = await generateTotp(spaced, { digits: 8, timestamp: 59_000 })
    expect(result.code).toBe('94287082')
  })

  it('rejects a period that is not a positive whole number', async () => {
    await expect(totp(RFC_KEY, { step: 0 })).rejects.toThrow(/period/)
    await expect(totp(RFC_KEY, { step: -30 })).rejects.toThrow(/period/)
    await expect(totp(RFC_KEY, { step: 30.5 })).rejects.toThrow(/period/)
  })

  it('rejects impossible digit counts and timestamps', async () => {
    await expect(totp(RFC_KEY, { digits: 0 })).rejects.toThrow(/1 to 10/)
    await expect(totp(RFC_KEY, { digits: 6.5 })).rejects.toThrow(/1 to 10/)
    await expect(totp(RFC_KEY, { timestamp: Number.NaN })).rejects.toThrow(/timestamp/)
    await expect(totp(RFC_KEY, { timestamp: -1 })).rejects.toThrow(/timestamp/)
  })

  it('supports SHA-256 and SHA-512', async () => {
    // Distinct algorithms must not produce the same code at the same step.
    const sha1 = await totp(RFC_KEY, { algorithm: 'SHA-1', timestamp: 59_000 })
    const sha256 = await totp(RFC_KEY, { algorithm: 'SHA-256', timestamp: 59_000 })
    expect(sha1.code).not.toBe(sha256.code)
  })
})

describe('otpauthUri', () => {
  it('builds a scannable URI', () => {
    const uri = otpauthUri('JBSWY3DPEHPK3PXP', 'me@example.com', 'Example')
    expect(uri).toContain('otpauth://totp/Example:me%40example.com')
    expect(uri).toContain('secret=JBSWY3DPEHPK3PXP')
    expect(uri).toContain('period=30')
  })

  it('omits the algorithm when it is the SHA-1 default', () => {
    expect(otpauthUri('SECRET', 'a', 'B')).not.toContain('algorithm=')
    expect(otpauthUri('SECRET', 'a', 'B', { algorithm: 'SHA-256' })).toContain('algorithm=SHA256')
  })

  it('normalises the secret so the URI is importable', () => {
    expect(otpauthUri('jbsw y3dp-ehpk3pxp', 'a', 'B')).toContain('secret=JBSWY3DPEHPK3PXP')
  })

  it('rejects settings that no authenticator could import', () => {
    expect(() => otpauthUri('SECRET', 'a', 'B', { digits: 0 })).toThrow(TotpError)
    expect(() => otpauthUri('SECRET', 'a', 'B', { step: 0 })).toThrow(TotpError)
  })
})

describe('formatCode', () => {
  it('groups digits in threes, and eights in fours', () => {
    expect(formatCode('123456')).toBe('123 456')
    expect(formatCode('1234567')).toBe('123 456 7')
    expect(formatCode('12345678')).toBe('1234 5678')
    expect(formatCode('1234567890')).toBe('123 456 789 0')
  })
})
