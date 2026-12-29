/** CSS length conversion and fluid clamp() generation. */

export type LengthUnit = 'px' | 'rem' | 'em' | 'pt' | 'pc' | 'in' | 'cm' | 'mm' | 'q'

/** Absolute units expressed in CSS pixels, at the standard 96dpi. */
const ABSOLUTE_PX: Record<string, number> = {
  px: 1,
  pt: 96 / 72,
  pc: 16,
  in: 96,
  cm: 96 / 2.54,
  mm: 96 / 25.4,
  q: 96 / 101.6,
}

export const UNITS: LengthUnit[] = ['px', 'rem', 'em', 'pt', 'pc', 'in', 'cm', 'mm', 'q']

export class UnitError extends Error {}

/** Convert any supported length to pixels given a root font size. */
export function toPixels(value: number, unit: LengthUnit, root = 16): number {
  if (!Number.isFinite(value)) throw new UnitError('Enter a number, for example 16.')
  if (unit === 'rem' || unit === 'em') {
    if (!Number.isFinite(root) || root <= 0) throw new UnitError('Root font size must be a number greater than 0.')
    return value * root
  }
  const factor = ABSOLUTE_PX[unit]
  if (factor === undefined) throw new UnitError(`Unknown unit "${unit}".`)
  return value * factor
}

export interface ConversionRow {
  unit: LengthUnit
  value: number
}

/**
 * Round to a fixed number of decimals, but fall back to significant digits for
 * magnitudes that would otherwise collapse to 0 (`0.00005rem` is information,
 * `0` is not). Also normalises negative zero so a copied value never reads "-0".
 */
function tidy(raw: number, precision: number): number {
  if (raw === 0) return 0
  const fixed = Number(raw.toFixed(precision))
  if (fixed !== 0) return fixed
  return Number(raw.toPrecision(Math.max(precision, 1)))
}

/** Express a length in every supported unit. */
export function convertAll(value: number, unit: LengthUnit, root = 16, precision = 4): ConversionRow[] {
  if (!Number.isFinite(root) || root <= 0) throw new UnitError('Root font size must be a number greater than 0.')
  const px = toPixels(value, unit, root)
  if (!Number.isFinite(px)) throw new UnitError('That value is too large to convert. Try a smaller number.')
  return UNITS.map((target) => {
    const factor = target === 'rem' || target === 'em' ? root : ABSOLUTE_PX[target]
    return { unit: target, value: tidy(px / factor, precision) }
  })
}

export interface ClampInput {
  minSize: number
  maxSize: number
  minViewport: number
  maxViewport: number
  root: number
}

export interface ClampResult {
  css: string
  pxFallback: string
  /** Preferred-term slope in `vw` units. */
  slope: number
  /** Preferred-term intercept in `rem`. */
  intercept: number
  /** True when the size shrinks as the viewport grows. */
  descending: boolean
}

function round(value: number, places = 4): number {
  return tidy(value, places)
}

interface Ramp {
  slopePx: number
  interceptPx: number
  low: number
  high: number
  descending: boolean
  root: number
}

/** Validate the inputs and resolve the linear ramp shared by the builders. */
function ramp(input: ClampInput): Ramp {
  const { minSize, maxSize, minViewport, maxViewport, root } = input
  if (![minSize, maxSize, minViewport, maxViewport, root].every(Number.isFinite)) {
    throw new UnitError('Every field needs a number.')
  }
  if (root <= 0) throw new UnitError('Root font size must be a number greater than 0.')
  if (minSize < 0 || maxSize < 0) throw new UnitError('Font sizes must be zero or more.')
  if (minViewport < 0) throw new UnitError('Viewport widths must be zero or more.')
  if (maxViewport <= minViewport) {
    throw new UnitError('The widest viewport must be wider than the narrowest one.')
  }
  const slopePx = (maxSize - minSize) / (maxViewport - minViewport)
  const interceptPx = minSize - slopePx * minViewport
  return {
    slopePx,
    interceptPx,
    low: Math.min(minSize, maxSize),
    high: Math.max(minSize, maxSize),
    descending: maxSize < minSize,
    root,
  }
}

/** ` - 0.9091vw` / ` + 0.9091vw`, or nothing when the term is zero. */
function signedTerm(value: number, unit: string): string {
  if (value === 0) return ''
  return `${value < 0 ? ' - ' : ' + '}${Math.abs(value)}${unit}`
}

/**
 * Build a fluid `clamp()` whose middle term ramps linearly between two viewport
 * widths. The preferred value is `intercept + slope * 100vw`.
 */
export function buildClamp(input: ClampInput): ClampResult {
  const { slopePx, interceptPx, low, high, descending, root } = ramp(input)

  const slopeVw = round(slopePx * 100)
  const interceptRem = round(interceptPx / root)
  const middle = slopeVw === 0 ? `${interceptRem}rem` : `calc(${interceptRem}rem${signedTerm(slopeVw, 'vw')})`

  const css = `clamp(${round(low / root)}rem, ${middle}, ${round(high / root)}rem)`
  const pxMiddle =
    slopeVw === 0 ? `${round(interceptPx)}px` : `calc(${round(interceptPx)}px${signedTerm(slopeVw, 'vw')})`
  const pxFallback = `clamp(${round(low)}px, ${pxMiddle}, ${round(high)}px)`

  return { css, pxFallback, slope: slopeVw, intercept: interceptRem, descending }
}

/**
 * The size this ramp resolves to at a given viewport width, clamped to the
 * configured bounds. Lets the UI preview the ramp at an arbitrary width.
 */
export function clampAt(viewport: number, input: ClampInput): number {
  if (!Number.isFinite(viewport)) throw new UnitError('Enter a viewport width in pixels.')
  const { slopePx, interceptPx, low, high } = ramp(input)
  const raw = interceptPx + slopePx * viewport
  return round(Math.min(high, Math.max(low, raw)), 2)
}
