import {
  actions,
  button,
  checkbox,
  chips,
  copyButton,
  field,
  note,
  outputBlock,
  panel,
  select,
  stats,
  textarea,
  toolLayout,
} from '../../core/components'
import { el } from '../../core/dom'
import type { Tool } from '../../core/types'
import {
  INPUT_LIMIT,
  PREVIEW_LIMIT,
  camelCase,
  clampInput,
  constantCase,
  detectCase,
  dotCase,
  kebabCase,
  lower,
  pascalCase,
  preview,
  reverse,
  sentenceCase,
  slugify,
  snakeCase,
  textStats,
  titleCase,
  toggleCase,
  transformLines,
  upper,
  type SortMode,
} from './case'

const SAMPLE = 'the Quick brown FOX jumps over the lazy dog'

const EXAMPLES = ['hello world', 'HTTPServer', 'user_id', 'Café au lait', 'naïve café 2024']

const tool: Tool = {
  slug: 'case-converter',
  name: 'Case Converter & Text Transformer',
  description: 'Convert text between cases and clean up lines without leaving the page.',
  category: 'Text',
  keywords: ['case', 'uppercase', 'lowercase', 'camel', 'snake', 'kebab', 'title', 'slug', 'sort lines', 'dedupe'],
  render(root) {
    let trim = false
    let dedupe = false
    let reverseLines = false
    let sortMode: SortMode = 'keep'
    let keepAcronyms = false
    let timer = 0

    const input = textarea({ rows: 7, mono: false, onInput: () => schedule() })
    input.id = 'ts-case-input'
    input.setAttribute('aria-describedby', 'ts-case-hint ts-case-detect')

    const hint = el('p', { class: 'ts-k-hint', id: 'ts-case-hint' },
      'Splits on spaces, punctuation, letter case and underscores — so “userID” and “user_id” both read as two words.')
    const detected = el('p', { class: 'ts-k-hint ts-case-detect', id: 'ts-case-detect' })
    detected.hidden = true

    const characters = el('span', { class: 'ts-k-stat__value ts-k-mono' })
    const wordCount = el('span', { class: 'ts-k-stat__value ts-k-mono' })
    const lineCount = el('span', { class: 'ts-k-stat__value ts-k-mono' })
    const statStrip = stats(
      el('div', { class: 'ts-k-stat' }, characters, el('span', { class: 'ts-k-stat__label' }, 'Characters')),
      el('div', { class: 'ts-k-stat' }, wordCount, el('span', { class: 'ts-k-stat__label' }, 'Words')),
      el('div', { class: 'ts-k-stat' }, lineCount, el('span', { class: 'ts-k-stat__label' }, 'Lines')),
    )

    const truncated = note(`Only the first ${INPUT_LIMIT.toLocaleString()} characters are converted.`, 'warn')
    truncated.hidden = true
    const shortened = note('Long results are shortened in the list; Copy still copies the whole value.')
    shortened.hidden = true

    const status = el('p', { class: 'ts-case-sr', role: 'status', 'aria-live': 'polite' })

    const list = el('div', { class: 'ts-case-list' })
    const empty = el('div', { class: 'ts-case-empty' },
      el('p', { class: 'ts-case-empty__lead' }, 'Type or paste text above — every conversion updates as you type.'),
      el('p', { class: 'ts-k-hint' }, 'Or start from an example:'),
      chips(EXAMPLES.map((example) => ({
        label: example,
        onClick: () => {
          input.value = example
          refresh()
          input.focus()
        },
      }))),
    )

    const transforms: { label: string; run: (text: string) => string }[] = [
      { label: 'UPPER CASE', run: upper },
      { label: 'lower case', run: lower },
      { label: 'Sentence case', run: sentenceCase },
      { label: 'Title Case', run: (text) => titleCase(text, { keepAcronyms }) },
      { label: 'camelCase', run: camelCase },
      { label: 'PascalCase', run: pascalCase },
      { label: 'snake_case', run: snakeCase },
      { label: 'kebab-case', run: kebabCase },
      { label: 'CONSTANT_CASE', run: constantCase },
      { label: 'dot.case', run: dotCase },
      { label: 'slug-case', run: slugify },
      { label: 'tOGGLE cASE', run: toggleCase },
      { label: 'esreveR', run: reverse },
    ]

    const rows = transforms.map((transform) => {
      const value = el('span', { class: 'ts-case-row__value ts-k-mono' })
      const state = { current: '' }
      const copy = copyButton(() => state.current, { label: 'Copy', size: 'sm' })
      copy.setAttribute('aria-label', `Copy ${transform.label} result`)
      const row = el(
        'div',
        { class: 'ts-case-row' },
        el('span', { class: 'ts-case-row__label' }, transform.label),
        value,
        copy,
      )
      return {
        transform,
        row,
        set(text: string) {
          state.current = text
          value.textContent = preview(text)
          return text.length > PREVIEW_LIMIT
        },
      }
    })
    list.append(...rows.map((row) => row.row))

    const copyAll = copyButton(
      () => rows.map((row) => `${row.transform.label}: ${row.transform.run(clamped().text)}`).join('\n'),
      { label: 'Copy all', size: 'sm' },
    )

    const acronymToggle = checkbox({
      label: 'Keep acronyms in Title Case',
      hint: '(FOX, API)',
      onChange: (checked) => {
        keepAcronyms = checked
        refresh()
      },
    })

    function clamped() {
      return clampInput(input.value)
    }

    function renderLines(text: string) {
      const out = transformLines(text, { trim, dedupe, reverse: reverseLines, sort: sortMode })
      linesOut.value = out
      const before = text === '' ? 0 : text.split('\n').length
      const after = out === '' ? 0 : out.split('\n').length
      linesBlock.setMeta(before === after ? `${after} lines` : `${before} lines → ${after}`)
    }

    function refresh() {
      window.clearTimeout(timer)
      const { text, truncated: wasTruncated } = clamped()
      truncated.hidden = !wasTruncated

      const figures = textStats(input.value)
      characters.textContent = figures.characters.toLocaleString()
      wordCount.textContent = figures.words.toLocaleString()
      lineCount.textContent = figures.lines.toLocaleString()

      const guess = detectCase(input.value)
      detected.textContent = guess ? `Looks like ${guess}` : ''
      detected.hidden = !guess

      const hasText = text.trim().length > 0
      empty.hidden = hasText
      list.hidden = !hasText
      let anyShortened = false
      for (const row of rows) {
        if (row.set(hasText ? row.transform.run(text) : '')) anyShortened = true
      }
      shortened.hidden = !anyShortened
      status.textContent = hasText ? `Conversions updated: ${rows.length} results, ${figures.words} words.` : 'Input is empty.'

      renderLines(text)
    }

    function schedule() {
      window.clearTimeout(timer)
      timer = window.setTimeout(refresh, 90)
    }

    const linesOut = textarea({ rows: 5, readonly: true, mono: true })
    linesOut.id = 'ts-case-lines'
    const linesBlock = outputBlock(linesOut, { label: 'Cleaned lines', copy: () => linesOut.value })

    const sortControl = select({
      options: [
        { value: 'keep', label: 'Keep the original order' },
        { value: 'az', label: 'A → Z' },
        { value: 'za', label: 'Z → A' },
        { value: 'short', label: 'Shortest first' },
        { value: 'long', label: 'Longest first' },
      ],
      value: 'keep',
      onChange: (value) => {
        sortMode = value as SortMode
        renderLines(clamped().text)
      },
    })
    sortControl.id = 'ts-case-sort'

    const loadSample = () => {
      input.value = SAMPLE
      refresh()
      input.focus()
    }

    root.append(
      toolLayout(
        { wide: true },
        panel(
          { title: 'Input', icon: 'text' },
          field(input, { label: 'Text to convert', forId: input.id }),
          hint,
          detected,
          actions(
            button('Load sample', { icon: 'refresh', onClick: loadSample }),
            button('Clear', {
              icon: 'x',
              onClick: () => {
                input.value = ''
                refresh()
                input.focus()
              },
            }),
          ),
          statStrip,
        ),
        panel(
          { title: 'Converted', icon: 'type', meta: `${rows.length} conversions`, flush: true },
          el('div', { class: 'ts-case-head' }, actions(acronymToggle, copyAll), truncated, shortened),
          empty,
          list,
          status,
        ),
        panel(
          { title: 'Line tools', icon: 'sliders' },
          actions(
            checkbox({
              label: 'Trim spaces and drop blank lines',
              onChange: (checked) => {
                trim = checked
                renderLines(clamped().text)
              },
            }),
            checkbox({
              label: 'Remove duplicate lines',
              onChange: (checked) => {
                dedupe = checked
                renderLines(clamped().text)
              },
            }),
            checkbox({
              label: 'Reverse the order',
              onChange: (checked) => {
                reverseLines = checked
                renderLines(clamped().text)
              },
            }),
          ),
          field(sortControl, { label: 'Sort', forId: sortControl.id }),
          linesBlock,
        ),
      ),
    )

    refresh()
  },
}

export default tool
