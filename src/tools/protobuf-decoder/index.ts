import {
  actions,
  button,
  copyButton,
  dropzone,
  field,
  note,
  panel,
  segmented,
  spacer,
  textarea,
  toolLayout,
} from '../../core/components'
import { el } from '../../core/dom'
import type { Tool } from '../../core/types'
import {
  decodeProtobuf,
  formatFields,
  parsePayloadDetailed,
  ProtobufError,
  summarize,
  toJson,
  type PayloadFormat,
  type ProtoField,
} from './proto'

/** Decoding is synchronous, so a huge paste needs an honest ceiling. */
const MAX_INPUT = 200_000
/** Rendering every field of a big payload would cost more than decoding it. */
const MAX_ROWS = 2000

const EXAMPLES: { label: string; payload: string }[] = [
  { label: 'A number', payload: '08 96 01' },
  { label: 'Text', payload: '0a 05 68 65 6c 6c 6f' },
  { label: 'Nested', payload: '0a 04 08 96 01 12 02 68 69' },
  { label: 'Packed list', payload: '22 03 01 02 03' },
]

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join(' ')
}

function fieldRow(field: ProtoField, depth: number): HTMLElement {
  const meta = [field.detail, `byte ${field.offset}`].filter(Boolean).join(' · ')
  return el(
    'div',
    {
      class: `ts-proto-field ts-proto-field--${field.guess}`,
      role: 'listitem',
      'data-depth': Math.min(depth, 6),
      'data-wire': field.wireType,
    },
    el('span', { class: 'ts-proto-num', title: `field ${field.number}` }, `${field.number}`),
    el('span', { class: 'ts-proto-wire' }, field.wireName),
    el(
      'span',
      { class: 'ts-proto-body' },
      el('span', { class: 'ts-proto-value' }, field.value),
      el('span', { class: 'ts-proto-detail' }, meta),
    ),
  )
}

function fieldRows(fields: ProtoField[], depth = 0): HTMLElement[] {
  const rows: HTMLElement[] = []
  for (const field of fields) {
    rows.push(fieldRow(field, depth))
    if (field.children) rows.push(...fieldRows(field.children, depth + 1))
  }
  return rows
}

const tool: Tool = {
  slug: 'protobuf-decoder',
  name: 'Protobuf Decoder',
  description: 'Decode an unknown protobuf payload into readable fields without a .proto file.',
  category: 'Data',
  keywords: ['protobuf', 'proto', 'decode', 'grpc', 'wire', 'binary', 'varint'],
  render(root) {
    let format: PayloadFormat = 'auto'
    let plain = ''
    let json = ''

    const input = textarea({ rows: 8, placeholder: '08 96 01, or a base64 blob…', onInput: () => run() })
    input.id = 'proto-payload'

    const error = note('', 'danger')
    error.hidden = true
    error.setAttribute('aria-live', 'polite')

    const status = el('p', { class: 'ts-proto-status', role: 'status', 'aria-live': 'polite' })
    const output = el('div', { class: 'ts-proto-tree', role: 'list', 'aria-label': 'Decoded fields' })
    const empty = el(
      'p',
      { class: 'ts-proto-empty' },
      'Nothing to decode yet. Paste a payload on the left, or start from one of the examples.',
    )

    const copyText = copyButton(() => plain, { label: 'Copy as text', size: 'sm' })
    const copyJson = copyButton(() => json, { label: 'Copy as JSON', size: 'sm' })
    const copies = [copyText, copyJson]

    function setEmpty(isEmpty: boolean) {
      empty.hidden = !isEmpty
      for (const node of copies) node.disabled = isEmpty
    }

    function setPayload(payload: string) {
      input.value = payload
      run()
      input.focus()
      input.setSelectionRange(payload.length, payload.length)
    }

    function run() {
      error.hidden = true
      error.textContent = ''
      status.textContent = ''
      output.replaceChildren()
      plain = ''
      json = ''

      if (!input.value.trim()) {
        setEmpty(true)
        return
      }
      if (input.value.length > MAX_INPUT) {
        error.textContent = `That paste is ${input.value.length.toLocaleString('en-US')} characters; this decoder reads up to ${MAX_INPUT.toLocaleString('en-US')} at once. Paste the payload in smaller pieces.`
        error.hidden = false
        setEmpty(true)
        return
      }

      try {
        const parsed = parsePayloadDetailed(input.value, format)
        const bytes = parsed.bytes
        const fields = decodeProtobuf(bytes)
        const summary = summarize(bytes.length, fields)
        plain = formatFields(fields)
        json = toJson(fields)
        const rows = fieldRows(fields)
        output.append(...rows.slice(0, MAX_ROWS))
        setEmpty(false)
        const shown = rows.length > MAX_ROWS ? ` · showing the first ${MAX_ROWS.toLocaleString('en-US')} lines` : ''
        status.textContent = `${bytes.length} byte${bytes.length === 1 ? '' : 's'} · ${summary.fields} field${summary.fields === 1 ? '' : 's'} · ${summary.depth} level${summary.depth === 1 ? '' : 's'} deep · read as ${parsed.format}${shown}`
      } catch (err) {
        const message = err instanceof ProtobufError ? err.message : 'That payload could not be decoded.'
        error.textContent = `${message} Fix the payload, or change the input format above.`
        error.hidden = false
        setEmpty(true)
      }
    }

    const formats = segmented({
      label: 'Payload format',
      value: format,
      items: [
        { value: 'auto', label: 'Auto', hint: 'guess' },
        { value: 'hex', label: 'Hex' },
        { value: 'base64', label: 'Base64' },
      ],
      onChange: (value) => {
        format = value as PayloadFormat
        run()
      },
    })

    const picker = dropzone({
      label: 'Drop a .pb or .bin file',
      hint: 'or',
      accept: '.pb,.bin,application/octet-stream',
      readAs: 'buffer',
      onFiles: () => {},
      onBuffers: (buffers, files) => {
        const buffer = buffers[0]
        if (!buffer) return
        formats.setValue('hex')
        format = 'hex'
        setPayload(toHex(new Uint8Array(buffer)))
        status.textContent = `${files[0]?.name ?? 'File'} read as hex. ${status.textContent}`
      },
    })

    root.append(
      toolLayout(
        { wide: true },
        panel(
          { title: 'Payload', icon: 'code' },
          field(formats, { label: 'Payload format', hint: 'Auto reads hex when it can, otherwise base64.' }),
          field(input, {
            label: 'Payload (hex or base64)',
            forId: 'proto-payload',
            hint: 'Spaces, colons and 0x prefixes are ignored in hex. base64url works too.',
          }),
          error,
          actions(
            el('span', { class: 'ts-proto-try' }, 'Try:'),
            ...EXAMPLES.map((example) =>
              button(example.label, { size: 'sm', variant: 'ghost', onClick: () => setPayload(example.payload) }),
            ),
            spacer(),
            button('Clear', {
              size: 'sm',
              variant: 'ghost',
              onClick: () => {
                input.value = ''
                run()
                input.focus()
              },
            }),
          ),
          picker.root,
        ),
        panel(
          { title: 'Fields', icon: 'layers' },
          actions(status, spacer(), copyText, copyJson),
          empty,
          output,
        ),
        note(
          'Field names cannot be recovered without a schema, so each line shows the field number, the wire type and the best guess at the value. Nested messages are expanded; repeated numbers show as packed lists.',
        ),
      ),
    )
  },
}

export default tool
