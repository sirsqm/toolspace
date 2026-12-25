import {
  actions,
  button,
  chips,
  copyRow,
  field,
  grid,
  kvList,
  note,
  outputBlock,
  panel,
  stat,
  stats as statStrip,
  toolLayout,
} from '../../core/components'
import { el } from '../../core/dom'
import type { Tool } from '../../core/types'
import {
  addDuration,
  countWeekdays,
  DURATION_PRESETS,
  DURATION_UNITS,
  DateError,
  dayOfYear,
  daysInMonth,
  diffDates,
  formatDate,
  isoDuration,
  isoWeek,
  parseDate,
  presetValues,
  quarter,
  type DurationUnit,
} from './date'

function today(): string {
  return formatDate(new Date())
}

function weekday(date: Date): string {
  return date.toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' })
}

const tool: Tool = {
  slug: 'date-math',
  name: 'Date Calculator',
  description: 'Add or subtract durations from a date and measure the exact gap between two dates.',
  category: 'Numbers',
  keywords: ['date', 'days between', 'duration', 'add days', 'weekday', 'age', 'calendar', 'deadline'],
  render(root) {
    const start = el('input', { class: 'ts-k-input ts-k-mono', type: 'date', value: today(), id: 'ts-date-start' }) as HTMLInputElement
    const end = el('input', { class: 'ts-k-input ts-k-mono', type: 'date', value: today(), id: 'ts-date-end' }) as HTMLInputElement

    const error = note('', 'danger')
    error.hidden = true
    error.setAttribute('role', 'alert')
    const direction = note('', 'warn')
    direction.hidden = true

    const diffRows = kvList()
    const added = outputBlock('—', { label: 'Result date', copy: () => added.body.textContent ?? '' })
    const facts = statStrip()
    const status = el('p', { class: 'ts-date-sr', role: 'status', 'aria-live': 'polite' })

    const durationInputs = DURATION_UNITS.map((unit) => ({
      unit,
      input: el('input', {
        class: 'ts-k-input ts-k-mono',
        type: 'number',
        step: '1',
        inputmode: 'numeric',
        id: `ts-date-${unit.key}`,
        value: unit.key === 'days' ? '30' : '0',
      }) as HTMLInputElement,
    }))

    function duration(): Partial<Record<DurationUnit, number>> {
      const value: Partial<Record<DurationUnit, number>> = {}
      for (const { unit, input } of durationInputs) {
        const amount = Number(input.value)
        value[unit.key] = Number.isFinite(amount) ? amount : 0
      }
      return value
    }

    /** An empty native date field cannot be typed into, so name the field. */
    function parseField(input: HTMLInputElement, label: string): Date {
      if (!input.value.trim()) {
        input.setAttribute('aria-invalid', 'true')
        throw new DateError(`Choose a ${label}.`)
      }
      try {
        return parseDate(input.value)
      } catch (err) {
        input.setAttribute('aria-invalid', 'true')
        throw err
      }
    }

    function fail(err: unknown, fallback: string) {
      error.textContent = err instanceof Error ? err.message : fallback
      error.hidden = false
    }

    function run() {
      error.hidden = true
      direction.hidden = true
      diffRows.replaceChildren()
      start.removeAttribute('aria-invalid')
      end.removeAttribute('aria-invalid')

      let from: Date
      let to: Date
      try {
        from = parseField(start, 'start date')
        to = parseField(end, 'end date')
      } catch (err) {
        added.setValue('—')
        added.setMeta('')
        status.textContent = ''
        fail(err, 'Could not read those dates.')
        refreshFacts()
        return
      }

      const diff = diffDates(from, to)
      if (diff.negative) {
        direction.textContent =
          'The end date is before the start date, so the gap below is shown as a positive span. Swap the dates if you meant it the other way round.'
        direction.hidden = false
      }

      const span = `${diff.years} y ${diff.months} m ${diff.days} d`
      const entries: [string, string][] = [
        ['Years, months, days', span],
        ['Weeks and days', `${diff.weeks} w ${diff.remainderDays} d`],
        ['Total days', String(diff.totalDays)],
        ['Total hours', String(diff.totalHours)],
        ['Total minutes', String(diff.totalMinutes)],
        ['Weekdays (Mon–Fri, both dates counted)', String(diff.weekdays)],
        ['ISO 8601 duration', isoDuration(diff)],
      ]
      diffRows.replaceChildren(...entries.map(([label, value]) => copyRow(label, value)))

      try {
        const result = addDuration(from, duration())
        added.setValue(formatDate(result))
        added.setMeta(weekday(result))
        status.textContent = `Gap ${span}, ${diff.totalDays} days. Result date ${formatDate(result)}, ${weekday(result)}.`
      } catch (err) {
        added.setValue('—')
        added.setMeta('')
        status.textContent = `Gap ${span}, ${diff.totalDays} days.`
        fail(err, 'Could not add that duration.')
      }

      refreshFacts()
    }

    function refreshFacts() {
      facts.replaceChildren()
      let date: Date
      try {
        date = parseDate(start.value)
      } catch {
        return
      }
      const year = date.getUTCFullYear()
      const week = isoWeek(date)
      // Anchoring on the start date avoids re-parsing "YYYY-01-01", which would
      // lose the year for dates below 1000.
      const yearStart = addDuration(date, { days: 1 - dayOfYear(date) })
      const yearEnd = addDuration(yearStart, { years: 1, days: -1 })
      facts.append(
        stat({ label: 'Weekday', value: weekday(date) }),
        stat({ label: 'Day of year', value: String(dayOfYear(date)) }),
        stat({ label: 'Quarter', value: `Q${quarter(date)}` }),
        stat({ label: 'ISO week', value: `${week.year}-W${String(week.week).padStart(2, '0')}` }),
        stat({ label: 'Days in month', value: String(daysInMonth(year, date.getUTCMonth() + 1)) }),
        stat({ label: 'Weekdays in year', value: String(countWeekdays(yearStart, yearEnd)) }),
      )
    }

    function setDates(nextStart: string, nextEnd: string) {
      start.value = nextStart
      end.value = nextEnd
      run()
    }

    for (const input of [start, end]) input.addEventListener('input', run)
    for (const { input } of durationInputs) input.addEventListener('input', run)

    const layout = toolLayout(
      { wide: true },
      panel(
        { title: 'Dates', icon: 'calendar' },
        grid(200, field(start, { label: 'Start date', forId: start.id }), field(end, { label: 'End date', forId: end.id })),
        actions(
          button('Swap dates', { icon: 'swap', onClick: () => setDates(end.value, start.value) }),
          button('Match start date', { icon: 'copy', onClick: () => setDates(start.value, start.value) }),
          button('Today', { icon: 'calendar', onClick: () => setDates(today(), today()) }),
        ),
        error,
      ),
      facts,
      panel(
        { title: 'Difference', icon: 'chart', meta: 'end date − start date' },
        direction,
        diffRows,
      ),
      panel(
        { title: 'Add or subtract', icon: 'plus' },
        grid(
          90,
          ...durationInputs.map(({ unit, input }) => field(input, { label: unit.label, forId: input.id })),
        ),
        chips(
          DURATION_PRESETS.map((preset) => ({
            label: preset.label,
            title: `Set the duration to ${preset.label}`,
            onClick: () => {
              const values = presetValues(preset)
              for (const { unit, input } of durationInputs) input.value = String(values[unit.key])
              run()
            },
          })),
        ),
        actions(
          button('Clear duration', {
            variant: 'ghost',
            onClick: () => {
              for (const { input } of durationInputs) input.value = '0'
              run()
            },
          }),
        ),
        added,
        note('Negative numbers subtract, so −7 days moves the date back a week.'),
      ),
      note('All arithmetic is done in UTC so the answer is the same in every timezone. Month addition clamps to the last day, so 31 January plus one month is 28 or 29 February.'),
      status,
    )
    layout.classList.add('ts-date-math')
    root.append(layout)

    run()
  },
}

export default tool
