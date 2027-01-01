import {
  actions,
  button,
  checkbox,
  chips,
  field,
  findings,
  findingRow,
  note,
  outputBlock,
  panel,
  segmented,
  table,
  textField,
  textarea,
  toolLayout,
} from '../../core/components'
import { el } from '../../core/dom'
import type { Tool } from '../../core/types'
import {
  codePointCount,
  codePoints,
  decodeReport,
  encode,
  namedEntities,
  searchEntities,
  stripTags,
  type ReferenceProblem,
} from './entities'

/** Rows the inspector will build; a 1 MB paste must not build a million. */
const INSPECT_LIMIT = 200
/** Problems listed in full before the rest are summarised. */
const PROBLEM_LIMIT = 25
/** Reference rows shown at once; the table scrolls past this. */
const LOOKUP_LIMIT = 100

const EXAMPLES: { label: string; value: string; mode: 'encode' | 'decode' }[] = [
  { label: '<a href="x">', value: '<a class="note">Tom & Jerry</a>', mode: 'encode' },
  { label: 'Tom & Jerry', value: 'Tom & Jerry', mode: 'encode' },
  { label: 'café ☕', value: 'café ☕', mode: 'encode' },
  { label: '&lt;p&gt;', value: '&lt;p&gt;Hi &amp; bye&lt;/p&gt;', mode: 'decode' },
  { label: '&#x1F600;', value: '&#x1F600; &#169; &#xA9;', mode: 'decode' },
  { label: 'broken &', value: '&amp no semicolon &bogus; &#xD800;', mode: 'decode' },
]

const PROBLEM_STATUS: Record<ReferenceProblem['kind'], { status: string; tone: 'danger' | 'warn' }> = {
  'invalid-code-point': { status: 'Invalid', tone: 'danger' },
  'unknown-entity': { status: 'Unknown', tone: 'warn' },
  unterminated: { status: 'Unfinished', tone: 'warn' },
}

const tool: Tool = {
  slug: 'html-entities',
  name: 'HTML Entity Encoder',
  description: 'Escape and unescape HTML entities, with a character inspector for the result.',
  category: 'Web',
  keywords: ['html', 'entity', 'escape', 'unescape', 'entities', 'amp', 'nbsp', 'code point'],
  render(root) {
    let direction: 'encode' | 'decode' = 'encode'
    let quotes = true
    let all = false
    let hex = false
    let strip = false
    let result = ''

    const directionControl = segmented({
      label: 'Direction',
      items: [
        { value: 'encode', label: 'Escape', hint: 'text → entities' },
        { value: 'decode', label: 'Unescape', hint: 'entities → text' },
      ],
      value: direction,
      onChange: (value) => {
        direction = value as 'encode' | 'decode'
        paintOptions()
        run()
      },
    })

    const quotesBox = checkbox({
      label: 'Escape quotes',
      hint: '(“ and ’ become entities)',
      checked: quotes,
      onChange: (checked) => {
        quotes = checked
        run()
      },
    })
    const allBox = checkbox({
      label: 'Escape all non-ASCII',
      hint: '(café → caf&#233;)',
      onChange: (checked) => {
        all = checked
        run()
      },
    })
    const hexBox = checkbox({
      label: 'Write numeric references in hex',
      hint: '(caf&#xE9;)',
      onChange: (checked) => {
        hex = checked
        run()
      },
    })
    const stripBox = checkbox({
      label: 'Strip tags too',
      hint: '(keep the readable text only)',
      onChange: (checked) => {
        strip = checked
        run()
      },
    })

    const swap = button('Swap', { icon: 'swap', onClick: () => swapSides() })

    function setDisabled(node: HTMLLabelElement, disabled: boolean) {
      node.classList.toggle('is-disabled', disabled)
      const box = node.querySelector('input')
      if (box) box.disabled = disabled
    }

    /** Only the options that apply to the current direction stay live. */
    function paintOptions() {
      const encoding = direction === 'encode'
      for (const node of [quotesBox, allBox, hexBox]) setDisabled(node, !encoding)
      setDisabled(stripBox, encoding)
    }

    const optionsPanel = panel({ title: 'Options', icon: 'sliders' }, directionControl, actions(quotesBox, allBox, hexBox, stripBox, swap))

    const input = textarea({ rows: 6, value: '<p class="note">Tom & Jerry</p>', onInput: () => run() })
    input.id = 'ts-entity-input'
    input.setAttribute('spellcheck', 'false')

    const inputHint = el(
      'p',
      { class: 'ts-k-hint', id: 'ts-entity-hint' },
      'Escape turns the characters that break HTML (&, <, > and the quotes) into entities. Unescape reads named entities and numeric references like &#169; or &#xA9;, and leaves anything it cannot read exactly as it is.',
    )
    input.setAttribute('aria-describedby', inputHint.id)

    const outputArea = textarea({ rows: 6, readonly: true })
    outputArea.id = 'ts-entity-output'
    outputArea.setAttribute('aria-label', 'Result')
    const output = outputBlock('', { label: 'Entities', copy: () => outputArea.value })
    output.body.replaceChildren(outputArea)

    const error = note('', 'danger')
    error.hidden = true
    error.setAttribute('role', 'alert')

    const characters = panel({ title: 'Characters', icon: 'type', meta: 'first 200' })
    const names = panel({ title: 'Named entities', icon: 'star' })
    const problems = panel({ title: 'Unreadable references', icon: 'info', meta: '0' })
    characters.body.classList.add('ts-entity-table')
    names.body.classList.add('ts-entity-table')
    problems.body.classList.add('ts-entity-table')
    problems.classList.add('ts-entity-block')
    problems.hidden = true

    const inspectorHost = characters.body
    const namedHost = names.body
    const problemHost = problems.body

    // The visible panels carry the answer; this one line is what a screen
    // reader hears, so typing is not announced once per panel.
    const srStatus = el('p', { class: 'ts-entity-sr', role: 'status', 'aria-live': 'polite' })

    const lookupInput = textField({
      placeholder: 'copy, ©, U+00A9',
      onInput: () => paintLookup(),
    })
    lookupInput.id = 'ts-entity-lookup'
    lookupInput.setAttribute('autocomplete', 'off')
    lookupInput.setAttribute('spellcheck', 'false')
    // The kit only renders the meta slot when it starts non-empty, so seed it with
    // the catalogue size; paintLookup overwrites it with the match count.
    const lookup = panel({ title: 'Find an entity', icon: 'search', meta: `${searchEntities('').length} names` })
    const lookupHost = el('div', { class: 'ts-entity-table' })
    const lookupStatus = el('p', { class: 'ts-entity-sr', role: 'status', 'aria-live': 'polite' })

    /** Browse or search the names the decoder knows. */
    function paintLookup() {
      const query = lookupInput.value.trim()
      const rows = searchEntities(query)
      const meta = lookup.querySelector('.ts-k-panel__meta')
      if (meta) meta.textContent = `${rows.length.toLocaleString('en-US')} ${rows.length === 1 ? 'name' : 'names'}`
      lookupStatus.textContent =
        query === ''
          ? `${rows.length} named entities available.`
          : `${rows.length} ${rows.length === 1 ? 'match' : 'matches'} for ${query}.`

      if (rows.length === 0) {
        lookupHost.replaceChildren(
          note(`Nothing matches “${query}”. Try a name (copy), the character itself (©), or a code point (U+00A9 or 169).`),
        )
        return
      }

      const shown = rows.slice(0, LOOKUP_LIMIT)
      lookupHost.replaceChildren(
        table(
          [
            { key: 'char', label: 'Char' },
            { key: 'name', label: 'Name' },
            { key: 'entity', label: 'Entity', mono: true },
            { key: 'code', label: 'Code point', mono: true },
          ],
          shown.map((row) => ({ char: row.char, name: row.name, entity: row.entity, code: row.code })),
        ),
        ...(rows.length > shown.length
          ? [note(`${(rows.length - shown.length).toLocaleString('en-US')} more — narrow the search to see them.`)]
          : []),
      )
    }

    function paintProblems(list: ReferenceProblem[]) {
      if (list.length === 0) {
        problems.hidden = true
        problemHost.replaceChildren()
        return
      }
      const shown = list.slice(0, PROBLEM_LIMIT)
      const rest = list.length - shown.length
      const rows = shown.map((problem) =>
        findingRow({
          status: PROBLEM_STATUS[problem.kind].status,
          tone: PROBLEM_STATUS[problem.kind].tone,
          name: problem.raw,
          message: problem.message,
        }),
      )
      problemHost.replaceChildren(
        findings(...rows),
        ...(rest > 0 ? [note(`${rest} more not shown.`, 'warn')] : []),
      )
      const meta = problems.querySelector('.ts-k-panel__meta')
      if (meta) meta.textContent = `${list.length}`
      problems.hidden = false
    }

    function run() {
      try {
        const source = input.value
        const report = direction === 'decode' ? decodeReport(source) : null
        result = direction === 'encode' ? encode(source, { quotes, all, hex }) : report!.text
        outputArea.value = strip && direction === 'decode' ? stripTags(source) : result
        output.setLabel(direction === 'encode' ? 'Entities' : 'Plain text')
        output.setMeta(source === '' ? '' : `${codePointCount(result).toLocaleString('en-US')} characters`)
        error.hidden = true

        if (source === '') {
          inspectorHost.replaceChildren(note('Paste some text above to see its characters.'))
          namedHost.replaceChildren(note('Characters with a named entity will be listed here.'))
          paintProblems([])
          characters.querySelector('.ts-k-panel__meta')!.textContent = ''
          srStatus.textContent = 'Enter some text to escape or unescape.'
          return
        }

        const total = codePointCount(result)
        const rows = codePoints(result, INSPECT_LIMIT)
        const meta = characters.querySelector('.ts-k-panel__meta')
        if (meta) {
          meta.textContent =
            total > rows.length
              ? `first ${rows.length.toLocaleString('en-US')} of ${total.toLocaleString('en-US')}`
              : `${total.toLocaleString('en-US')} ${total === 1 ? 'character' : 'characters'}`
        }
        inspectorHost.replaceChildren(
          table(
            [
              { key: 'char', label: 'Char' },
              { key: 'code', label: 'Code point', mono: true },
              { key: 'entity', label: 'Entity', mono: true },
            ],
            rows.map((row) => ({
              char: row.char === ' ' ? '␠' : row.char,
              code: `U+${row.codePoint.toString(16).toUpperCase().padStart(4, '0')}`,
              entity: row.entity,
            })),
          ),
        )

        const found = namedEntities(result)
        namedHost.replaceChildren(
          found.length === 0
            ? note('No named entities in the result.')
            : table(
                [
                  { key: 'char', label: 'Char' },
                  { key: 'name', label: 'Name' },
                  { key: 'entity', label: 'Entity', mono: true },
                ],
                found.map((row) => ({ char: row.char, name: row.name ?? '', entity: row.entity })),
              ),
        )

        paintProblems(report?.problems ?? [])

        const unreadable = report?.problems.length ?? 0
        srStatus.textContent =
          direction === 'encode'
            ? `Escaped ${codePointCount(result).toLocaleString('en-US')} characters.`
            : `Unescaped to ${codePointCount(result).toLocaleString('en-US')} characters.` +
              (unreadable > 0 ? ` ${unreadable} ${unreadable === 1 ? 'reference' : 'references'} could not be read.` : '')
      } catch (err) {
        result = ''
        outputArea.value = ''
        output.setMeta('')
        inspectorHost.replaceChildren()
        namedHost.replaceChildren()
        paintProblems([])
        error.textContent = err instanceof Error ? err.message : 'Could not process that input.'
        error.hidden = false
        srStatus.textContent = 'Could not process that input.'
      }
    }

    /** Move the result back into the input and flip the direction. */
    function swapSides() {
      direction = direction === 'encode' ? 'decode' : 'encode'
      directionControl.setValue(direction)
      paintOptions()
      // `result` is the decoded/escaped text, not the stripped preview, so the
      // round trip does not lose markup the user may still want.
      input.value = result || outputArea.value || input.value
      run()
      input.focus()
    }

    const exampleRow = chips(
      EXAMPLES.map((example) => ({
        label: example.label,
        title: `Use ${example.value}`,
        onClick: (value) => {
          direction = example.mode
          directionControl.setValue(direction)
          paintOptions()
          input.value = value
          run()
          input.focus()
        },
      })),
    )

    root.append(
      toolLayout(
        { wide: true },
        optionsPanel,
        panel(
          { title: 'Input', icon: 'code' },
          field(input, { label: 'Text', forId: input.id }),
          inputHint,
          exampleRow,
          error,
        ),
        output,
        problems,
        characters,
        names,
        lookup,
        note(
          'Only the characters that break HTML are escaped by default, so accented text stays readable. Decoding reads &copy; style names and &#169; / &#xA9; numbers; anything it cannot read is reported above and left untouched.',
        ),
        srStatus,
      ),
    )

    lookup.body.append(
      field(lookupInput, {
        label: 'Search the named entities',
        forId: lookupInput.id,
        hint: 'By name, by the character itself, or by code point. Only the names listed here are decoded; anything else is reported above.',
      }),
      lookupStatus,
      lookupHost,
    )

    paintOptions()
    run()
    paintLookup()
  },
}

export default tool
