import {
  actions,
  button,
  copyButton,
  copyRow,
  field,
  kvList,
  note,
  outputBlock,
  panel,
  select,
  textField,
  toolLayout,
} from '../../core/components'
import { el } from '../../core/dom'
import type { Tool } from '../../core/types'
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
  type Unit,
} from './units'

const PRECISIONS = [4, 6, 8, 10, 12]

const tool: Tool = {
  slug: 'unit-converter',
  name: 'Unit Converter',
  description: 'Convert length, mass, temperature, area, volume, speed, data rate and more.',
  category: 'Numbers',
  icon: 'ruler',
  keywords: [
    'unit',
    'converter',
    'convert',
    'measurement',
    'metric',
    'imperial',
    'length',
    'mass',
    'weight',
    'temperature',
    'celsius',
    'fahrenheit',
    'area',
    'volume',
    'speed',
    'data rate',
    'pressure',
    'energy',
    'power',
    'angle',
  ],
  render(root) {
    let category = CATEGORIES[0]
    let fromId = category.defaultUnit
    let toId = category.units[1]?.id ?? category.defaultUnit
    let precision = 8
    let rows: { unit: Unit; value: number }[] = []

    const categorySelect = select({
      options: CATEGORIES.map((item) => ({ value: item.id, label: item.name })),
      value: category.id,
      onChange: (value) => {
        category = findCategory(value) ?? CATEGORIES[0]
        fromId = category.defaultUnit
        toId = category.units.find((unit) => unit.id !== fromId)?.id ?? fromId
        syncUnits()
        run()
      },
    })
    categorySelect.id = 'ts-unit-category'

    const fromSelect = select({
      options: [],
      onChange: (value) => {
        fromId = value
        run()
      },
    })
    fromSelect.id = 'ts-unit-from'

    const toSelect = select({
      options: [],
      onChange: (value) => {
        toId = value
        run()
      },
    })
    toSelect.id = 'ts-unit-to'

    const precisionSelect = select({
      options: PRECISIONS.map((digits) => ({ value: String(digits), label: `${digits} significant digits` })),
      value: String(precision),
      onChange: (value) => {
        precision = Number(value)
        run()
      },
    })
    precisionSelect.id = 'ts-unit-precision'

    const valueId = 'ts-unit-value'
    const input = textField({ value: '1', mono: true, onInput: () => run() })
    input.id = valueId
    input.setAttribute('inputmode', 'decimal')
    input.setAttribute('autocomplete', 'off')
    input.setAttribute('spellcheck', 'false')

    const error = note('', 'danger')
    error.hidden = true
    error.setAttribute('role', 'alert')

    const warning = note('', 'warn')
    warning.hidden = true
    warning.setAttribute('role', 'status')

    const result = outputBlock('—', { label: 'Result', copy: () => result.body.textContent ?? '' })
    result.classList.add('ts-unit-result')
    result.body.setAttribute('aria-live', 'polite')
    result.body.setAttribute('aria-atomic', 'true')

    const all = kvList()
    const allPanel = panel(
      { title: 'All units', icon: 'chart', meta: `${category.units.length} units` },
      actions(copyButton(() => allText(), { label: 'Copy all', size: 'sm' })),
      all,
    )
    allPanel.classList.add('ts-unit-all')
    const allMeta = allPanel.querySelector('.ts-k-panel__meta')

    function allText(): string {
      return rows
        .map((row) => `${row.unit.name} (${row.unit.symbol}): ${formatUnitValue(row.value, precision)} ${row.unit.symbol}`)
        .join('\n')
    }

    function syncUnits() {
      const options = category.units.map((unit) => ({ value: unit.id, label: `${unit.name} (${unit.symbol})` }))
      fromSelect.replaceChildren(
        ...options.map((option) =>
          el('option', { value: option.value, selected: option.value === fromId }, option.label),
        ),
      )
      toSelect.replaceChildren(
        ...options.map((option) =>
          el('option', { value: option.value, selected: option.value === toId }, option.label),
        ),
      )
      fromSelect.value = fromId
      toSelect.value = toId
    }

    function swap() {
      const previousFrom = fromId
      fromId = toId
      toId = previousFrom
      syncUnits()
      run()
    }

    function fail(message: string) {
      rows = []
      result.setValue('—')
      result.setMeta('')
      all.replaceChildren()
      error.textContent = message
      error.hidden = false
      warning.hidden = true
    }

    function run() {
      const from = findUnit(category, fromId)
      const to = findUnit(category, toId)
      if (!from || !to) return

      warning.hidden = true
      let value: number
      try {
        value = parseUnitInput(input.value)
      } catch (err) {
        fail(err instanceof UnitError ? err.message : 'Could not read that value.')
        return
      }
      error.hidden = true

      if (isBelowAbsoluteZero(value, from, category)) {
        warning.textContent = `${formatUnitValue(value, precision)} ${from.symbol} is below absolute zero (0 K). The conversion is mathematical only.`
        warning.hidden = false
      }

      let converted: number
      try {
        converted = convertUnit(value, from, to)
      } catch (err) {
        fail(err instanceof UnitError ? err.message : 'Could not convert that value.')
        return
      }
      if (!Number.isFinite(converted)) {
        fail('That value is too large to convert in this range.')
        return
      }

      result.setValue(`${formatUnitValue(converted, precision)} ${to.symbol}`)
      result.setMeta(`${formatUnitValue(value, precision)} ${from.symbol} → ${to.symbol}`)

      rows = convertToAll(value, from, category)
      all.replaceChildren(
        ...rows.map((row) => copyRow(`${row.unit.name} (${row.unit.symbol})`, formatUnitValue(row.value, precision))),
      )
      if (allMeta) allMeta.textContent = `${category.units.length} units`
    }

    syncUnits()

    const valueField = field(input, {
      label: 'Value',
      grow: true,
      forId: valueId,
      hint: 'Commas, spaces and scientific notation are fine — 1,5 reads as 1.5.',
    })
    valueField.querySelector('.ts-k-hint')?.setAttribute('id', 'ts-unit-value-hint')
    input.setAttribute('aria-describedby', 'ts-unit-value-hint')

    const precisionField = field(precisionSelect, {
      label: 'Precision',
      forId: precisionSelect.id,
      hint: 'Significant digits shown in results.',
    })
    precisionField.querySelector('.ts-k-hint')?.setAttribute('id', 'ts-unit-precision-hint')
    precisionSelect.setAttribute('aria-describedby', 'ts-unit-precision-hint')

    const swapButton = button('Swap', {
      icon: 'swap',
      title: 'Swap the from and to units (Alt+S)',
      onClick: swap,
    })
    swapButton.setAttribute('aria-keyshortcuts', 'Alt+S')

    const layout = toolLayout(
      { wide: true },
      panel(
        { title: 'Convert', icon: 'ruler' },
        el(
          'div',
          { class: 'ts-k-split' },
          field(categorySelect, { label: 'Category', forId: categorySelect.id }),
          precisionField,
        ),
        actions(valueField, swapButton),
        el(
          'div',
          { class: 'ts-k-split' },
          field(fromSelect, { label: 'From', forId: fromSelect.id }),
          field(toSelect, { label: 'To', forId: toSelect.id }),
        ),
        error,
        warning,
      ),
      result,
      allPanel,
    )

    root.append(layout)
    root.addEventListener('keydown', (event) => {
      if (event.altKey && !event.ctrlKey && !event.metaKey && (event.key === 's' || event.key === 'S')) {
        event.preventDefault()
        swap()
      }
    })

    run()
  },
}

export default tool
