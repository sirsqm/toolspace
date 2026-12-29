import { describe, expect, it } from 'vitest'
import { buildClamp, clampAt, convertAll, toPixels, UNITS, UnitError } from './units'

describe('toPixels', () => {
  it('treats px as the base', () => {
    expect(toPixels(10, 'px')).toBe(10)
  })

  it('converts rem and em using the root size', () => {
    expect(toPixels(2, 'rem', 16)).toBe(32)
    expect(toPixels(1, 'em', 20)).toBe(20)
  })

  it('converts absolute units at 96dpi', () => {
    expect(toPixels(1, 'in')).toBe(96)
    expect(toPixels(72, 'pt')).toBeCloseTo(96)
    expect(toPixels(1, 'pc')).toBe(16)
    expect(toPixels(2.54, 'cm')).toBeCloseTo(96)
    expect(toPixels(25.4, 'mm')).toBeCloseTo(96)
  })

  it('rejects non-numbers', () => {
    expect(() => toPixels(Number.NaN, 'px')).toThrow(UnitError)
  })
})

describe('convertAll', () => {
  it('returns a row for every unit', () => {
    const rows = convertAll(16, 'px')
    expect(rows).toHaveLength(9)
    expect(rows.find((r) => r.unit === 'rem')!.value).toBe(1)
    expect(rows.find((r) => r.unit === 'pt')!.value).toBeCloseTo(12)
  })

  it('rounds to the requested precision', () => {
    const rows = convertAll(1, 'px', 16, 2)
    expect(rows.find((r) => r.unit === 'rem')!.value).toBe(0.06)
  })
})

describe('buildClamp', () => {
  it('builds a clamp from a linear ramp', () => {
    const result = buildClamp({ minSize: 16, maxSize: 24, minViewport: 320, maxViewport: 1200, root: 16 })
    expect(result.css).toBe('clamp(1rem, calc(0.8182rem + 0.9091vw), 1.5rem)')
  })

  it('produces a slope of zero for equal sizes', () => {
    const result = buildClamp({ minSize: 16, maxSize: 16, minViewport: 320, maxViewport: 1200, root: 16 })
    expect(result.slope).toBe(0)
    expect(result.intercept).toBe(1)
  })

  it('rejects an inverted viewport range', () => {
    expect(() => buildClamp({ minSize: 16, maxSize: 24, minViewport: 1200, maxViewport: 320, root: 16 })).toThrow(UnitError)
  })

  it('rejects a non-positive root', () => {
    expect(() => buildClamp({ minSize: 16, maxSize: 24, minViewport: 320, maxViewport: 1200, root: 0 })).toThrow(UnitError)
  })
})

describe('toPixels edge cases', () => {
  it('keeps negative lengths, which are valid CSS', () => {
    expect(toPixels(-8, 'px')).toBe(-8)
    expect(toPixels(-2, 'rem', 10)).toBe(-20)
  })

  it('rejects a non-positive root for rem and em', () => {
    expect(() => toPixels(1, 'rem', 0)).toThrow(UnitError)
    expect(() => toPixels(1, 'em', -16)).toThrow(UnitError)
  })

  it('rejects an unknown unit', () => {
    expect(() => toPixels(1, 'furlong' as never)).toThrow(UnitError)
  })
})

describe('convertAll boundaries', () => {
  it('rejects a non-positive root instead of returning Infinity', () => {
    expect(() => convertAll(16, 'px', 0)).toThrow(UnitError)
    expect(() => convertAll(1, 'rem', -16)).toThrow(UnitError)
  })

  it('rejects values that overflow to Infinity', () => {
    expect(() => convertAll(1e308, 'in')).toThrow(UnitError)
  })

  it('keeps significant digits for tiny results instead of showing 0', () => {
    const rows = convertAll(0.0000001, 'px')
    expect(rows.find((r) => r.unit === 'rem')!.value).toBeCloseTo(6.25e-9, 15)
  })

  it('never emits negative zero', () => {
    for (const row of convertAll(0, 'px')) {
      expect(Object.is(row.value, -0)).toBe(false)
      expect(`${row.value}`).toBe('0')
    }
  })

  it('round-trips through every unit', () => {
    for (const unit of UNITS) {
      const px = toPixels(1, unit, 16)
      const back = convertAll(px, 'px', 16).find((r) => r.unit === unit)!
      expect(back.value).toBeCloseTo(1, 3)
    }
  })
})

describe('buildClamp formatting', () => {
  const base = { minSize: 16, maxSize: 24, minViewport: 320, maxViewport: 1200, root: 16 }

  it('writes a negative slope as a subtraction, never as "+ -"', () => {
    const result = buildClamp({ ...base, minSize: 24, maxSize: 16 })
    expect(result.slope).toBe(-0.9091)
    expect(result.css).toBe('clamp(1rem, calc(1.6818rem - 0.9091vw), 1.5rem)')
    expect(result.css).not.toContain('+ -')
    expect(result.descending).toBe(true)
  })

  it('sorts the clamp bounds so a shrinking ramp still resolves correctly', () => {
    const result = buildClamp({ ...base, minSize: 24, maxSize: 16 })
    expect(result.css).toBe('clamp(1rem, calc(1.6818rem - 0.9091vw), 1.5rem)')
  })

  it('emits a valid px fallback with calc() around the mixed term', () => {
    const result = buildClamp(base)
    expect(result.pxFallback).toBe('clamp(16px, calc(13.0909px + 0.9091vw), 24px)')
  })

  it('drops the calc() when the slope is zero', () => {
    const result = buildClamp({ ...base, minSize: 18, maxSize: 18 })
    expect(result.css).toBe('clamp(1.125rem, 1.125rem, 1.125rem)')
    expect(result.pxFallback).toBe('clamp(18px, 18px, 18px)')
    expect(result.css).not.toContain('NaN')
  })

  it('rejects negative sizes and viewports', () => {
    expect(() => buildClamp({ ...base, minSize: -1 })).toThrow(UnitError)
    expect(() => buildClamp({ ...base, maxViewport: -1 })).toThrow(UnitError)
  })

  it('rejects a zero-width viewport range', () => {
    expect(() => buildClamp({ ...base, minViewport: 800, maxViewport: 800 })).toThrow(UnitError)
  })

  it('rejects incomplete input', () => {
    expect(() => buildClamp({ ...base, minSize: Number.NaN })).toThrow(UnitError)
  })
})

describe('clampAt', () => {
  const base = { minSize: 16, maxSize: 24, minViewport: 320, maxViewport: 1200, root: 16 }

  it('hits both ends of the ramp', () => {
    expect(clampAt(320, base)).toBe(16)
    expect(clampAt(1200, base)).toBe(24)
  })

  it('interpolates linearly between them', () => {
    expect(clampAt(760, base)).toBe(20)
  })

  it('clamps outside the configured viewport range', () => {
    expect(clampAt(0, base)).toBe(16)
    expect(clampAt(4000, base)).toBe(24)
  })

  it('follows a shrinking ramp', () => {
    expect(clampAt(320, { ...base, minSize: 24, maxSize: 16 })).toBe(24)
    expect(clampAt(1200, { ...base, minSize: 24, maxSize: 16 })).toBe(16)
  })

  it('rejects a non-numeric viewport', () => {
    expect(() => clampAt(Number.NaN, base)).toThrow(UnitError)
  })
})
