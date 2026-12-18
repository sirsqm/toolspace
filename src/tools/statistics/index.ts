import {
  actions,
  button,
  chips,
  copyButton,
  copyRow,
  field,
  grid,
  kvList,
  note,
  panel,
  stat,
  stats as statStrip,
  textField,
  textarea,
  toolLayout,
} from '../../core/components'
import { el } from '../../core/dom'
import type { Tool } from '../../core/types'
import {
  describeShape,
  formatNumber,
  histogram,
  MAX_VALUES,
  parseNumbers,
  percentileRank,
  summarise,
  summaryText,
  zScores,
} from './stats'

/** One-click examples that show a symmetric set, a skew and an outlier. */
const EXAMPLES: { label: string; value: string }[] = [
  { label: 'Test scores', value: '2, 4, 4, 4, 5, 5, 7, 9' },
  { label: 'Right skew', value: '1, 1, 1, 2, 2, 3, 10, 24' },
  { label: 'With an outlier', value: '12, 14, 13, 15, 14, 13, 15, 120' },
  { label: 'Just two', value: '3, 9' },
]

/** Rendering a row per value would freeze the page on a large paste. */
const MAX_Z_ROWS = 100
const MAX_OUTLIER_ROWS = 20

const tool: Tool = {
  slug: 'statistics',
  name: 'Statistics Calculator',
  description: 'Mean, median, spread, quartiles, outliers and shape for a list of numbers.',
  category: 'Numbers',
  keywords: ['statistics', 'mean', 'median', 'mode', 'variance', 'standard deviation', 'quartile', 'outlier', 'percentile'],
  render(root) {
    const input = textarea({ rows: 6, value: EXAMPLES[0].value, onInput: () => run() })
    input.id = 'ts-stats-input'
    input.spellcheck = false
    input.setAttribute('aria-describedby', 'ts-stats-hint')

    const hint = el(
      'p',
      { class: 'ts-k-hint', id: 'ts-stats-hint' },
      `Separate values with spaces, commas, semicolons or new lines — decimals, negatives and scientific notation all work. Up to ${MAX_VALUES.toLocaleString('en-US')} values.`,
    )

    const error = note('', 'danger')
    error.hidden = true
    error.setAttribute('aria-live', 'polite')

    // The visible figures are decorative to a screen reader; this one sentence
    // carries the answer, so a keystroke is not announced dozens of times.
    const sr = el('p', { class: 'ts-stats-sr', role: 'status', 'aria-live': 'polite' })

    const empty = el('p', { class: 'ts-stats-empty' }, 'Paste or type a list of numbers to see its summary.')

    const headline = statStrip()
    headline.classList.add('ts-stats-block')

    const summaryRows = kvList()
    const reportButton = copyButton(() => report, { label: 'Copy report' })
    reportButton.classList.add('ts-stats-report')
    const summaryPanel = panel({ title: 'Summary', icon: 'layers' }, actions(reportButton), summaryRows)
    summaryPanel.classList.add('ts-stats-block')

    const shapeText = el('p', { class: 'ts-stats-shape' })
    const fiveRows = kvList()
    const outlierText = el('p', { class: 'ts-k-hint' })
    const shapePanel = panel({ title: 'Shape', icon: 'chart' }, shapeText, fiveRows, outlierText)
    shapePanel.classList.add('ts-stats-block')

    const histRows = el('div', { class: 'ts-stats-hist' })
    const rankInput = textField({ type: 'number', placeholder: 'e.g. 5', onInput: () => updateRank() })
    rankInput.id = 'ts-stats-rank'
    rankInput.setAttribute('inputmode', 'decimal')
    rankInput.setAttribute('step', 'any')
    const rankResult = el('p', { class: 'ts-k-hint', role: 'status', 'aria-live': 'polite' })
    rankResult.hidden = true
    const distributionPanel = panel(
      { title: 'Distribution', icon: 'chart' },
      histRows,
      field(rankInput, {
        label: 'Rank a value',
        forId: rankInput.id,
        hint: 'Shows the percent of values at or below it.',
      }),
      rankResult,
    )
    distributionPanel.classList.add('ts-stats-block')

    const zRows = kvList()
    const zNote = el('p', { class: 'ts-k-hint' })
    const zPanel = panel({ title: 'Z-scores', icon: 'chart' }, zRows, zNote)
    zPanel.classList.add('ts-stats-block')

    const clear = button('Clear', {
      icon: 'eraser',
      variant: 'ghost',
      onClick: () => {
        input.value = ''
        rankInput.value = ''
        run()
        input.focus()
      },
    })

    let report = ''
    let currentValues: number[] = []

    function showResults(visible: boolean) {
      for (const node of [headline, summaryPanel, shapePanel, distributionPanel]) node.hidden = !visible
      reportButton.hidden = !visible
    }

    function updateRank() {
      const raw = rankInput.value.trim()
      if (!raw || currentValues.length === 0) {
        rankResult.hidden = true
        rankResult.textContent = ''
        return
      }
      const target = Number(raw)
      if (!Number.isFinite(target)) {
        rankResult.textContent = 'Enter a number to rank.'
        rankResult.hidden = false
        return
      }
      const percent = percentileRank(currentValues, target)
      rankResult.textContent = `${formatNumber(target, 6)} is at or above ${formatNumber(percent, 1)}% of the values.`
      rankResult.hidden = false
    }

    function showEmpty() {
      currentValues = []
      report = ''
      showResults(false)
      zPanel.hidden = true
      empty.hidden = false
      error.hidden = true
      rankResult.hidden = true
      input.removeAttribute('aria-invalid')
      sr.textContent = 'Paste some numbers to see the summary.'
    }

    function run() {
      if (!input.value.trim()) {
        showEmpty()
        return
      }
      try {
        const values = parseNumbers(input.value)
        const summary = summarise(values)
        currentValues = values
        report = summaryText(summary)

        empty.hidden = true
        error.hidden = true
        input.removeAttribute('aria-invalid')
        showResults(true)

        headline.replaceChildren(
          stat({ label: 'Count', value: summary.count.toLocaleString('en-US') }),
          stat({ label: 'Mean', value: formatNumber(summary.mean) }),
          stat({ label: 'Median', value: formatNumber(summary.median) }),
          stat({ label: 'Std dev (sample)', value: formatNumber(summary.standardDeviationSample) }),
        )

        const variation = summary.coefficientOfVariation
        const entries: [string, string][] = [
          ['Sum', formatNumber(summary.sum, 6)],
          ['Minimum', formatNumber(summary.min, 6)],
          ['Maximum', formatNumber(summary.max, 6)],
          ['Range', formatNumber(summary.range, 6)],
          ['Mode', summary.mode.length ? summary.mode.map((value) => formatNumber(value, 6)).join(', ') : 'none'],
          ['Sample variance', formatNumber(summary.varianceSample)],
          ['Population variance', formatNumber(summary.variancePopulation)],
          ['Std dev (population)', formatNumber(summary.standardDeviationPopulation)],
          ['Q1', formatNumber(summary.quartiles.q1)],
          ['Q3', formatNumber(summary.quartiles.q3)],
          ['Interquartile range', formatNumber(summary.quartiles.iqr)],
          ['Median absolute deviation', formatNumber(summary.medianAbsoluteDeviation)],
          ['Coefficient of variation', variation == null ? '—' : `${formatNumber(variation * 100, 2)}%`],
          ['Standard error', formatNumber(summary.standardError)],
          ['Skewness', formatNumber(summary.skewness)],
          ['Kurtosis (excess)', formatNumber(summary.kurtosis)],
          ['Geometric mean', formatNumber(summary.geometricMean)],
          ['Harmonic mean', formatNumber(summary.harmonicMean)],
          [
            '95% confidence interval',
            summary.interval95
              ? `${formatNumber(summary.interval95.low)} to ${formatNumber(summary.interval95.high)}`
              : '—',
          ],
          [
            '99% confidence interval',
            summary.interval99
              ? `${formatNumber(summary.interval99.low)} to ${formatNumber(summary.interval99.high)}`
              : '—',
          ],
        ]
        summaryRows.replaceChildren(...entries.map(([label, value]) => copyRow(label, value)))

        shapeText.textContent = describeShape(summary)
        const five = summary.fiveNumber
        fiveRows.replaceChildren(
          copyRow('Minimum', formatNumber(five.min, 6)),
          copyRow('Q1', formatNumber(five.q1)),
          copyRow('Median', formatNumber(five.median)),
          copyRow('Q3', formatNumber(five.q3)),
          copyRow('Maximum', formatNumber(five.max, 6)),
        )
        if (summary.outlierCount === 0) {
          outlierText.textContent = 'No values sit outside 1.5 × the interquartile range.'
        } else {
          const shown = summary.outliers.slice(0, MAX_OUTLIER_ROWS).map((value) => formatNumber(value, 6))
          const rest = summary.outlierCount - shown.length
          outlierText.textContent = `${summary.outlierCount} outlier${summary.outlierCount === 1 ? '' : 's'} outside 1.5 × the interquartile range: ${shown.join(', ')}${rest > 0 ? ` and ${rest} more` : ''}.`
        }

        const buckets = histogram(values, 10)
        let peak = 1
        for (const bucket of buckets) if (bucket.count > peak) peak = bucket.count
        histRows.replaceChildren(
          ...buckets.map((bucket) => {
            const label =
              bucket.from === bucket.to
                ? formatNumber(bucket.from, 6)
                : `${formatNumber(bucket.from, 4)} – ${formatNumber(bucket.to, 4)}`
            const bar = el('span', {
              class: 'ts-stats-hist__bar',
              style: `width:${(bucket.count / peak) * 100}%`,
              'aria-hidden': 'true',
            })
            return el(
              'div',
              { class: 'ts-stats-hist__row' },
              el('span', { class: 'ts-stats-hist__label' }, label),
              el('span', { class: 'ts-stats-hist__track' }, bar),
              el('span', { class: 'ts-stats-hist__count' }, `${bucket.count} · ${formatNumber(bucket.share, 1)}%`),
            )
          }),
        )

        const scores = values.length >= 2 ? zScores(values) : []
        if (scores.length === 0) {
          zPanel.hidden = true
        } else {
          zPanel.hidden = false
          zRows.replaceChildren(
            ...scores
              .slice(0, MAX_Z_ROWS)
              .map((score, index) => copyRow(`#${index + 1} = ${formatNumber(values[index], 6)}`, formatNumber(score))),
          )
          zNote.textContent =
            scores.length > MAX_Z_ROWS
              ? `Showing the first ${MAX_Z_ROWS} of ${scores.length.toLocaleString('en-US')} scores; the summary covers every value.`
              : 'A score is how many sample standard deviations a value sits from the mean.'
        }

        sr.textContent = `${summary.count} value${summary.count === 1 ? '' : 's'}. Mean ${formatNumber(summary.mean)}, median ${formatNumber(summary.median)}. ${describeShape(summary)}`
        updateRank()
      } catch (err) {
        currentValues = []
        report = ''
        showResults(false)
        zPanel.hidden = true
        empty.hidden = true
        rankResult.hidden = true
        error.textContent = err instanceof Error ? err.message : 'Could not read those numbers.'
        error.hidden = false
        input.setAttribute('aria-invalid', 'true')
        sr.textContent = error.textContent
      }
    }

    root.append(
      toolLayout(
        { wide: true },
        panel(
          { title: 'Numbers', icon: 'hash' },
          field(input, { label: 'Numbers', forId: input.id }),
          hint,
          actions(
            clear,
            chips(
              EXAMPLES.map((example) => ({
                label: example.label,
                title: `Use the ${example.label.toLowerCase()} example`,
                onClick: () => {
                  input.value = example.value
                  run()
                  input.focus()
                },
              })),
            ),
          ),
          error,
        ),
        empty,
        headline,
        grid(320, summaryPanel, shapePanel),
        grid(320, distributionPanel, zPanel),
        note(
          'Quartiles and percentiles interpolate between ranks, matching a spreadsheet. Sample figures need two values, skewness three and kurtosis four; otherwise they show a dash.',
        ),
        sr,
      ),
    )

    run()
  },
}

export default tool
