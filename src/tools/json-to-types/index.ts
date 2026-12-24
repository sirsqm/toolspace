import {
  actions,
  button,
  checkbox,
  chips,
  field,
  note,
  outputBlock,
  panel,
  segmented,
  textarea,
  textField,
  toolLayout,
} from '../../core/components'
import { el } from '../../core/dom'
import type { Tool } from '../../core/types'
import { download } from '../../core/ui'
import { inferTypes, JsonTypeError, type RenderStyle } from './infer'

const SAMPLES: { label: string; hint: string; json: string }[] = [
  {
    label: 'Record',
    hint: 'An object with nested fields and an array of strings',
    json: `{
  "id": 1,
  "name": "Ada Lovelace",
  "verified": true,
  "roles": ["admin", "author"],
  "profile": { "bio": null, "followers": 128 }
}`,
  },
  {
    label: 'List of records',
    hint: 'Two items with different fields become one optional shape',
    json: `[
  { "id": 1, "title": "First", "tags": ["a"], "author": { "name": "Ada" } },
  { "id": 2, "title": "Second", "author": { "name": "Grace" }, "pinned": true }
]`,
  },
  {
    label: 'API response',
    hint: 'Mixed arrays, nulls and a wrapped payload',
    json: `{
  "data": {
    "items": [
      { "id": "usr_1", "email": "ada@example.com", "score": 9.5 },
      { "id": "usr_2", "email": null, "score": 7 }
    ],
    "next": null
  },
  "errors": [],
  "took_ms": 42
}`,
  },
]

const tool: Tool = {
  slug: 'json-to-types',
  name: 'JSON to TypeScript',
  description: 'Paste JSON and get TypeScript interfaces inferred from the shape.',
  category: 'Data',
  keywords: ['json', 'typescript', 'types', 'interface', 'schema', 'infer', 'convert'],
  render(root) {
    let style: RenderStyle = 'interface'
    let exported = true
    let lastCode = ''
    let lastRoot = 'Root'
    let timer: number | undefined

    const input = textarea({
      rows: 12,
      placeholder: 'Paste JSON here…',
      onInput: () => schedule(),
    })
    input.id = 'ts-json2ts-input'
    input.setAttribute('autocomplete', 'off')

    const rootName = textField({ value: 'Root', mono: true, onInput: () => schedule() })
    rootName.id = 'ts-json2ts-root'
    rootName.setAttribute('autocomplete', 'off')
    rootName.setAttribute('spellcheck', 'false')

    const error = note('', 'danger')
    error.id = 'ts-json2ts-error'
    error.hidden = true
    error.setAttribute('aria-live', 'polite')

    const status = el('p', { class: 'ts-json2ts-status', 'aria-live': 'polite', 'aria-atomic': 'true' })

    const hint = el(
      'p',
      { class: 'ts-k-hint', id: 'ts-json2ts-hint' },
      'Types update as you type. Ctrl + Enter (⌘ + Enter on a Mac) runs immediately. Nothing leaves this page.',
    )
    input.setAttribute('aria-describedby', 'ts-json2ts-hint ts-json2ts-error')

    const output = outputBlock('', { label: 'TypeScript', copy: () => lastCode })
    output.body.append(emptyState())
    output.body.classList.add('ts-json2ts-body')

    const downloadButton = button('Download .ts', {
      icon: 'download',
      onClick: () => {
        if (lastCode) download(`${lastRoot}.ts`, lastCode, 'text/plain')
      },
    })
    downloadButton.disabled = true

    function emptyState(): HTMLElement {
      return el(
        'p',
        { class: 'ts-json2ts-empty' },
        'Paste JSON on the left, or pick an example, and the TypeScript types appear here.',
      )
    }

    function setCode(code: string, meta: string) {
      lastCode = code
      output.body.replaceChildren(el('pre', { class: 'ts-json2ts-code' }, code))
      output.setMeta(meta)
      downloadButton.disabled = false
    }

    function clearCode() {
      lastCode = ''
      output.body.replaceChildren(emptyState())
      output.setMeta('')
      downloadButton.disabled = true
    }

    function run() {
      if (timer !== undefined) {
        clearTimeout(timer)
        timer = undefined
      }
      const source = input.value.trim()
      if (!source) {
        clearCode()
        error.hidden = true
        status.textContent = 'Waiting for JSON.'
        return
      }
      try {
        const result = inferTypes(input.value, {
          rootName: rootName.value.trim() || 'Root',
          style,
          exported,
        })
        lastRoot = result.rootType
        const types = `${result.typeCount} ${result.typeCount === 1 ? 'type' : 'types'}`
        const fields = `${result.fieldCount} ${result.fieldCount === 1 ? 'field' : 'fields'}`
        setCode(result.code, `${types} · ${fields}`)
        error.hidden = true
        status.textContent = `Generated ${types} from ${fields}.`
      } catch (err) {
        clearCode()
        error.textContent = err instanceof JsonTypeError ? err.message : 'Could not read this JSON. Check that it is one complete value.'
        error.hidden = false
        status.textContent = 'Could not generate types.'
        if (err instanceof JsonTypeError && err.line != null) {
          status.textContent = `Could not generate types: invalid JSON on line ${err.line}.`
        }
      }
    }

    function schedule() {
      if (timer !== undefined) clearTimeout(timer)
      timer = window.setTimeout(run, 140)
    }

    input.addEventListener('keydown', (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
        event.preventDefault()
        run()
      }
    })

    const examples = chips(
      SAMPLES.map((sample) => ({
        label: sample.label,
        title: sample.hint,
        onClick: () => {
          input.value = sample.json
          run()
          input.focus()
        },
      })),
    )
    examples.setAttribute('role', 'group')
    examples.setAttribute('aria-label', 'Load an example')

    const clearButton = button('Clear', {
      variant: 'ghost',
      size: 'sm',
      icon: 'eraser',
      onClick: () => {
        input.value = ''
        run()
        input.focus()
      },
    })
    clearButton.classList.add('ts-json2ts-clear')

    const inputPanel = panel(
      { title: 'JSON', icon: 'code' },
      field(input, { label: 'JSON', forId: input.id }),
      hint,
      el(
        'div',
        { class: 'ts-json2ts-examples' },
        el('span', { class: 'ts-k-label' }, 'Examples'),
        examples,
        clearButton,
      ),
      actions(
        field(rootName, { label: 'Root type name', forId: rootName.id, grow: true }),
        field(
          segmented({
            items: [
              { value: 'interface', label: 'Interfaces' },
              { value: 'type', label: 'Type aliases' },
            ],
            value: style,
            label: 'Declaration style',
            onChange: (value) => {
              style = value as RenderStyle
              run()
            },
          }),
          { label: 'Declaration style' },
        ),
        checkbox({
          label: 'Add export',
          checked: exported,
          onChange: (checked) => {
            exported = checked
            run()
          },
        }),
      ),
      error,
    )

    const outputColumn = el(
      'div',
      { class: 'ts-json2ts-output' },
      output,
      actions(downloadButton),
      status,
    )

    root.append(toolLayout({ wide: true }, el('div', { class: 'ts-json2ts-grid' }, inputPanel, outputColumn)))

    run()
  },
}

export default tool
