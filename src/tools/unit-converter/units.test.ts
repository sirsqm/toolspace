import { describe, expect, it } from 'vitest'
import {
  CATEGORIES,
  convertToAll,
  convertUnit,
  findCategory,
  findUnit,
  formatUnitValue,
  isBelowAbsoluteZero,
  parseUnitInput,
  UnitError,
} from './units'

function unitOf(categoryId: string, unitId: string) {
  const category = findCategory(categoryId)!
  const unit = findUnit(category, unitId)
  expect(unit).toBeDefined()
  return unit!
}

describe('catalogue integrity', () => {
  it('has unique category and unit ids', () => {
    const categoryIds = CATEGORIES.map((category) => category.id)
    expect(new Set(categoryIds).size).toBe(categoryIds.length)
    for (const category of CATEGORIES) {
      const ids = category.units.map((unit) => unit.id)
      expect(new Set(ids).size).toBe(ids.length)
      expect(ids).toContain(category.defaultUnit)
    }
  })

  it('keeps every factor finite and non-zero', () => {
    for (const category of CATEGORIES) {
      for (const unit of category.units) {
        expect(Number.isFinite(unit.factor)).toBe(true)
        expect(unit.factor).not.toBe(0)
      }
    }
  })
})

describe('convertUnit', () => {
  it('converts within the linear families', () => {
    expect(convertUnit(1, unitOf('length', 'km'), unitOf('length', 'm'))).toBeCloseTo(1000, 9)
    expect(convertUnit(1, unitOf('length', 'mi'), unitOf('length', 'km'))).toBeCloseTo(1.609344, 9)
    expect(convertUnit(1, unitOf('mass', 'lb'), unitOf('mass', 'g'))).toBeCloseTo(453.59237, 6)
    expect(convertUnit(1, unitOf('data-rate', 'mbps'), unitOf('data-rate', 'mbps-b'))).toBeCloseTo(0.125, 9)
  })

  it('converts temperatures through their offset', () => {
    expect(convertUnit(100, unitOf('temperature', 'c'), unitOf('temperature', 'f'))).toBeCloseTo(212, 9)
    expect(convertUnit(32, unitOf('temperature', 'f'), unitOf('temperature', 'c'))).toBeCloseTo(0, 9)
    expect(convertUnit(0, unitOf('temperature', 'c'), unitOf('temperature', 'k'))).toBeCloseTo(273.15, 9)
    expect(convertUnit(0, unitOf('temperature', 'k'), unitOf('temperature', 'f'))).toBeCloseTo(-459.67, 9)
  })

  it('round-trips', () => {
    for (const category of CATEGORIES) {
      for (const from of category.units) {
        const to = category.units[(category.units.indexOf(from) + 1) % category.units.length]
        const back = convertUnit(convertUnit(7.5, from, to), to, from)
        expect(back).toBeCloseTo(7.5, 6)
      }
    }
  })

  it('rejects non-finite input', () => {
    expect(() => convertUnit(Number.NaN, unitOf('length', 'm'), unitOf('length', 'km'))).toThrow(UnitError)
  })

  it('rejects a unit with a broken factor instead of returning nonsense', () => {
    const category = findCategory('length')!
    const broken = { id: 'broken', name: 'Broken', symbol: 'x', factor: 0 }
    expect(() => convertUnit(1, broken, findUnit(category, 'm')!)).toThrow(/not configured correctly/)
  })

  it('converts the added catalogue entries', () => {
    expect(convertUnit(1, unitOf('length', 'au'), unitOf('length', 'km'))).toBeCloseTo(149597870.7, 1)
    expect(convertUnit(1, unitOf('mass', 'ct'), unitOf('mass', 'g'))).toBeCloseTo(0.2, 9)
    expect(convertUnit(1, unitOf('volume', 'bbl'), unitOf('volume', 'l'))).toBeCloseTo(158.987294928, 9)
    expect(convertUnit(1, unitOf('speed', 'c'), unitOf('speed', 'mps'))).toBeCloseTo(299792458, 0)
    expect(convertUnit(1, unitOf('data-rate', 'tbps'), unitOf('data-rate', 'gbps'))).toBeCloseTo(1000, 9)
    expect(convertUnit(1, unitOf('pressure', 'hpa'), unitOf('pressure', 'pa'))).toBeCloseTo(100, 9)
    expect(convertUnit(1, unitOf('energy', 'mwh'), unitOf('energy', 'kwh'))).toBeCloseTo(1000, 9)
    expect(convertUnit(1, unitOf('power', 'gw'), unitOf('power', 'w'))).toBeCloseTo(1e9, 3)
  })
})

describe('isBelowAbsoluteZero', () => {
  const temperature = findCategory('temperature')!

  it('flags temperatures under absolute zero and accepts the boundary', () => {
    expect(isBelowAbsoluteZero(-1, unitOf('temperature', 'k'), temperature)).toBe(true)
    expect(isBelowAbsoluteZero(0, unitOf('temperature', 'k'), temperature)).toBe(false)
    expect(isBelowAbsoluteZero(-274, unitOf('temperature', 'c'), temperature)).toBe(true)
    expect(isBelowAbsoluteZero(-273.15, unitOf('temperature', 'c'), temperature)).toBe(false)
    expect(isBelowAbsoluteZero(-460, unitOf('temperature', 'f'), temperature)).toBe(true)
    expect(isBelowAbsoluteZero(-459.67, unitOf('temperature', 'f'), temperature)).toBe(false)
  })

  it('does not invent a floor for other categories', () => {
    expect(isBelowAbsoluteZero(-100, unitOf('length', 'm'), findCategory('length')!)).toBe(false)
  })
})

describe('convertToAll', () => {
  it('returns one row per unit in the category', () => {
    const category = findCategory('length')!
    const rows = convertToAll(1, unitOf('length', 'm'), category)
    expect(rows).toHaveLength(category.units.length)
    expect(rows.find((row) => row.unit.id === 'mm')?.value).toBeCloseTo(1000, 9)
  })
})

describe('parseUnitInput', () => {
  it('tolerates pasted separators', () => {
    expect(parseUnitInput('1,000')).toBe(1000)
    expect(parseUnitInput(' 1_000 ')).toBe(1000)
    expect(parseUnitInput("1'000")).toBe(1000)
    expect(parseUnitInput('1 000')).toBe(1000)
    expect(parseUnitInput('1\u00a0000')).toBe(1000)
    expect(parseUnitInput('1\u202f000')).toBe(1000)
    expect(parseUnitInput('+2.5')).toBe(2.5)
    expect(parseUnitInput('-40')).toBe(-40)
    expect(parseUnitInput('\u221240')).toBe(-40)
  })

  it('reads decimal commas without turning them into thousands', () => {
    expect(parseUnitInput('1,5')).toBe(1.5)
    expect(parseUnitInput('1,25')).toBe(1.25)
    expect(parseUnitInput('1,2345')).toBe(1.2345)
    expect(parseUnitInput('1,234')).toBe(1234)
    expect(parseUnitInput('1,234,567')).toBe(1234567)
    expect(parseUnitInput('1.234,56')).toBe(1234.56)
    expect(parseUnitInput('1,234.56')).toBe(1234.56)
    expect(parseUnitInput('1.234.567')).toBe(1234567)
  })

  it('reads scientific notation', () => {
    expect(parseUnitInput('1e3')).toBe(1000)
    expect(parseUnitInput('-2.5E-2')).toBe(-0.025)
  })

  it('rejects hex, binary and octal with a decimal-only reason', () => {
    for (const text of ['0x10', '0b101', '0o17']) {
      expect(() => parseUnitInput(text)).toThrow(/decimal number/)
    }
  })

  it('throws with a reason on blank, junk or malformed separators', () => {
    expect(() => parseUnitInput('')).toThrow(UnitError)
    expect(() => parseUnitInput('12abc')).toThrow(UnitError)
    expect(() => parseUnitInput('1.2.3')).toThrow(/one decimal point/)
    expect(() => parseUnitInput('1,23,456')).toThrow(/decimal separator/)
    expect(() => parseUnitInput('--1')).toThrow(UnitError)
    expect(() => parseUnitInput('1e')).toThrow(UnitError)
    expect(() => parseUnitInput('Infinity')).toThrow(UnitError)
  })

  it('rejects a number too large to represent', () => {
    expect(() => parseUnitInput('1e999')).toThrow(/too large/)
  })
})

describe('formatUnitValue', () => {
  it('trims trailing zeros and handles the extremes', () => {
    expect(formatUnitValue(0)).toBe('0')
    expect(formatUnitValue(1000)).toBe('1000')
    expect(formatUnitValue(1 / 3)).toBe('0.33333333')
    expect(formatUnitValue(1e13)).toContain('e13')
    expect(formatUnitValue(1e-9)).toContain('e-9')
    expect(formatUnitValue(Number.POSITIVE_INFINITY)).toBe('—')
  })

  it('honours the significant-digit setting', () => {
    expect(formatUnitValue(1 / 3, 3)).toBe('0.333')
    expect(formatUnitValue(1 / 3, 6)).toBe('0.333333')
    expect(formatUnitValue(1234.5678, 6)).toBe('1234.57')
    expect(formatUnitValue(0.000123456789, 4)).toBe('0.0001235')
    expect(formatUnitValue(1e13, 4)).toBe('1e13')
    expect(formatUnitValue(123456789, 4)).toBe('123500000')
    expect(formatUnitValue(1e9)).toBe('1000000000')
    expect(formatUnitValue(-2.5, 4)).toBe('-2.5')
    expect(formatUnitValue(42, 100)).toBe('42')
  })
})
