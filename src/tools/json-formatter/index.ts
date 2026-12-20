import {
  actions,
  button,
  checkbox,
  field,
  findingRow,
  findings,
  note,
  outputBlock,
  panel,
  select,
  stat,
  stats,
  textarea,
  toolLayout,
} from '../../core/components'
import { el } from '../../core/dom'
import { download, readFileAsText } from '../../core/ui'
import type { Tool } from '../../core/types'
import {
  errorSnippet,
  formatBytes,
  formatJson,
  jsonStats,
  parseJsonText,
  sortJsonValue,
  type JsonParseResult,
} from './json'

const EXAMPLE = `{
  "team": "toolspace",
  "tools": 120,
  "offline": true,
  "keywords": ["json", "format", "privacy"],
  "limits": { "maxDepth": 12, "requestId": 9007199254740993 }
}`

const WARNING_STATUS = { 'duplicate-key': 'Duplicate', 'unsafe-number': 'Rounded' } as const

const tool: Tool = {
  slug: 'json-formatter',
  name: 'JSON Formatter & Validator',
  description: 'Prettify, minify, validate and sort JSON, with the exact line of any syntax error.',
  category: 'Data',
  keywords: ['json', 'format', 'pretty', 'beautify', 'minify', 'validate', 'lint', 'sort'],
  render(root) {
    let indent: number | '\t' = 2
    let sortKeys = false
    let result: JsonParseResult = { ok: false, value: null, issue: null, warnings: [] }

    const input = textarea({
      rows: 12,
      placeholder: 'Paste JSON here, or open a .json file…',
    })
    input.id = 'ts-json-input'

    const indentSelect = select({
      value: '2',
      options: [
        { value: '2', label: '2 spaces' },
        { value: '4', label: '4 spaces' },
        { value: 'tab', label: 'Tab' },
        { value: '0', label: 'Minify (no spaces)' },
      ],
      onChange: (next) => {
        indent = next === 'tab' ? '\t' : Number(next)
        if (result.ok) paint()
      },
    })
    indentSelect.id = 'ts-json-indent'

    const sortToggle = checkbox({
      label: 'Sort keys',
      onChange: (checked) => {
        sortKeys = checked
        if (result.ok) paint()
      },
    })

    const emptyPanel = panel(
      { title: 'Start here', icon: 'sparkle' },
      el(
        'p',
        { class: 'ts-k-hint' },
        'Paste a document above or open a .json file. You get the formatted result, its shape and size, and the exact line of the first syntax problem.',
      ),
      actions(button('Load an example', { icon: 'play', onClick: () => load(EXAMPLE) })),
    )

    const errorNote = note('', 'danger')
    const errorHint = el('p', { class: 'ts-k-hint' })
    const errorSnippetBlock = el('pre', { class: 'ts-json-snippet ts-k-mono' })
    const errorBox = el('div', { class: 'ts-json-error' }, errorNote, errorHint, errorSnippetBlock)
    errorBox.hidden = true

    const warningList = findings()
    const warningPanel = panel(
      { title: 'Worth a look', icon: 'info' },
      el(
        'p',
        { class: 'ts-k-hint' },
        'This document is valid JSON, but the parts below will not survive a round trip unchanged.',
      ),
      warningList,
    )
    warningPanel.hidden = true

    const statsStrip = stats()
    statsStrip.hidden = true

    const output = outputBlock('', { label: 'Formatted', copy: () => formatted() })
    output.hidden = true
    const copyButtonEl = output.querySelector('button')
    if (copyButtonEl) copyButtonEl.disabled = true

    const downloadButton = button('Download', {
      icon: 'download',
      onClick: () => download(indent === 0 ? 'minified.json' : 'formatted.json', formatted(), 'application/json'),
    })
    downloadButton.disabled = true

    const srStatus = el('p', { class: 'ts-json-sr', role: 'status', 'aria-live': 'polite' })

    const fileInput = document.createElement('input')
    fileInput.type = 'file'
    fileInput.accept = '.json,application/json,text/plain'
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files?.[0]
      if (!file) return
      try {
        load(await readFileAsText(file))
      } catch {
        errorNote.textContent = `${file.name} could not be read.`
        errorHint.textContent = 'Pick the file again, or paste its contents into the box above.'
        errorSnippetBlock.hidden = true
        errorBox.hidden = false
        srStatus.textContent = `${file.name} could not be read.`
      }
    })

    const inputField = field(input, {
      label: 'JSON input',
      forId: 'ts-json-input',
      hint: 'Checked as you type. Press Ctrl or ⌘ + Enter to jump to the result.',
    })
    const inputHint = inputField.querySelector('.ts-k-hint')
    if (inputHint) {
      inputHint.id = 'ts-json-hint'
      input.setAttribute('aria-describedby', 'ts-json-hint')
    }

    function load(text: string) {
      input.value = text
      run()
      input.focus()
    }

    function formatted(): string {
      if (!result.ok) return ''
      return formatJson(sortKeys ? sortJsonValue(result.value) : result.value, indent)
    }

    function paint() {
      const text = formatted()
      output.setValue(text)
      output.setLabel(indent === 0 ? 'Minified' : 'Formatted')
      if (copyButtonEl) copyButtonEl.disabled = text === ''
      downloadButton.disabled = text === ''
    }

    function run() {
      const text = input.value
      const next = parseJsonText(text)
      result = next

      const blank = !text.trim()
      emptyPanel.hidden = !blank
      errorBox.hidden = next.ok || blank
      output.hidden = !next.ok
      statsStrip.hidden = !next.ok
      downloadButton.disabled = !next.ok

      if (!next.ok) {
        if (copyButtonEl) copyButtonEl.disabled = true
        if (!blank && next.issue) {
          const { line, column, message, hint } = next.issue
          errorNote.textContent = line > 0 ? `Line ${line}, column ${column} — ${message}` : message
          errorHint.textContent = hint
          if (line > 0) {
            const snippet = errorSnippet(text, next.issue)
            errorSnippetBlock.replaceChildren(el('span', {}, snippet.line), el('span', { class: 'ts-json-caret' }, snippet.caret))
            errorSnippetBlock.hidden = false
          } else {
            errorSnippetBlock.hidden = true
          }
          srStatus.textContent = `Invalid JSON. ${errorNote.textContent}`
        } else {
          srStatus.textContent = 'Waiting for JSON.'
        }
        warningPanel.hidden = true
        return
      }

      paint()
      const info = jsonStats(next.value, text)
      const saved = info.bytes > 0 ? Math.round((1 - info.compactBytes / info.bytes) * 100) : 0
      statsStrip.replaceChildren(
        stat({ label: 'Values', value: String(info.nodes) }),
        stat({ label: 'Depth', value: String(info.depth) }),
        stat({ label: 'Keys', value: String(info.keys) }),
        stat({ label: 'Size', value: formatBytes(info.bytes) }),
        stat({ label: 'Minified', value: formatBytes(info.compactBytes), hint: saved > 0 ? `${saved}% smaller` : 'same size' }),
      )

      warningList.replaceChildren(
        ...next.warnings.slice(0, 6).map((warning) =>
          findingRow({
            status: WARNING_STATUS[warning.kind],
            tone: 'warn',
            name: warning.path,
            message: warning.message,
          }),
        ),
      )
      if (next.warnings.length > 6) {
        warningList.append(note(`…and ${next.warnings.length - 6} more of the same.`, 'warn'))
      }
      warningPanel.hidden = next.warnings.length === 0

      const warningNote = next.warnings.length > 0 ? ` ${next.warnings.length} warning${next.warnings.length === 1 ? '' : 's'}.` : ''
      srStatus.textContent = `Valid JSON — ${info.nodes} values, depth ${info.depth}, ${formatBytes(info.bytes)}.${warningNote}`
    }

    let timer: number | undefined
    input.addEventListener('input', () => {
      if (timer) clearTimeout(timer)
      // A pasted megabyte should not be re-read on every keystroke.
      if (input.value.length > 1_000_000) {
        timer = window.setTimeout(run, 200)
        return
      }
      run()
    })

    input.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return
      event.preventDefault()
      if (timer) clearTimeout(timer)
      run()
      // Land on the Copy action rather than the output box: focusing the box
      // would make a screen reader read a whole megabyte of JSON aloud.
      if (result.ok && copyButtonEl && !copyButtonEl.disabled) copyButtonEl.focus()
    })

    root.append(
      toolLayout(
        { wide: true },
        panel(
          { title: 'JSON', icon: 'braces' },
          inputField,
          actions(
            field(indentSelect, { label: 'Indent', forId: 'ts-json-indent', grow: false }),
            sortToggle,
            button('Open a file', { icon: 'upload', onClick: () => fileInput.click() }),
            downloadButton,
          ),
        ),
        emptyPanel,
        errorBox,
        warningPanel,
        statsStrip,
        output,
        srStatus,
      ),
    )

    run()
  },
}

export default tool
