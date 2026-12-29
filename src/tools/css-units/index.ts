import {
  actions,
  button,
  copyRow,
  field,
  grid,
  kvList,
  note,
  outputBlock,
  panel,
  select,
  slider,
  textField,
  toolLayout,
} from '../../core/components'
import { el } from '../../core/dom'
import type { Tool } from '../../core/types'
import { buildClamp, clampAt, convertAll, UNITS, type LengthUnit } from './units'

/** Empty inputs become NaN so the logic module can report them, not 0. */
const num = (input: HTMLInputElement): number => (input.value.trim() === '' ? Number.NaN : Number(input.value))

const tool: Tool = {
  slug: 'css-units',
  name: 'CSS Unit Converter & clamp()',
  description: 'Convert between px, rem, em, pt and more, and build fluid clamp() values.',
  category: 'Design',
  keywords: ['css', 'units', 'px', 'rem', 'em', 'pt', 'convert', 'clamp', 'fluid', 'responsive'],
  render(root) {
    /* ---- Convert a length ------------------------------------------------ */

    const valueInput = textField({ type: 'number', value: '16', mono: true, onInput: () => convert() })
    valueInput.id = 'ts-cu-value'
    const unitInput = select({
      options: UNITS.map((item) => ({ value: item, label: item })),
      value: 'px',
      onChange: () => convert(),
    })
    unitInput.id = 'ts-cu-unit'
    const rootInput = textField({
      type: 'number',
      value: '16',
      mono: true,
      onInput: () => {
        convert()
        makeClamp()
      },
    })
    rootInput.id = 'ts-cu-root'

    const error = note('', 'danger')
    error.hidden = true
    error.setAttribute('role', 'alert')
    const rows = kvList()
    rows.setAttribute('aria-live', 'polite')
    rows.setAttribute('aria-atomic', 'true')

    let lastRows: string[] = []
    const copyAll = button('Copy all', { icon: 'copy', size: 'sm', variant: 'ghost' })
    copyAll.classList.add('ts-cu-copyall')
    copyAll.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(lastRows.join('\n'))
      } catch {
        /* clipboard blocked; the rows stay selectable */
      }
    })

    function convert() {
      rows.replaceChildren()
      lastRows = []
      try {
        const result = convertAll(num(valueInput), unitInput.value as LengthUnit, num(rootInput))
        error.hidden = true
        const text = result.map((row) => `${row.value}${row.unit}`)
        lastRows = text
        rows.replaceChildren(...result.map((row, index) => copyRow(row.unit, text[index])))
        copyAll.hidden = false
      } catch (err) {
        lastRows = []
        copyAll.hidden = true
        error.textContent = err instanceof Error ? err.message : 'Could not convert that value.'
        error.hidden = false
      }
    }

    /* ---- Fluid clamp() -------------------------------------------------- */

    const clampFields = {
      minSize: textField({ type: 'number', value: '16', mono: true, onInput: () => makeClamp() }),
      maxSize: textField({ type: 'number', value: '24', mono: true, onInput: () => makeClamp() }),
      minViewport: textField({ type: 'number', value: '320', mono: true, onInput: () => makeClamp() }),
      maxViewport: textField({ type: 'number', value: '1200', mono: true, onInput: () => makeClamp() }),
    }
    for (const key of Object.keys(clampFields) as (keyof typeof clampFields)[]) {
      clampFields[key].id = `ts-cu-${key.toLowerCase()}`
    }

    let clampCss = ''
    let clampPx = ''
    const clampOut = outputBlock('', { label: 'clamp()', copy: () => clampCss })
    const pxOut = outputBlock('', { label: 'px fallback', copy: () => clampPx })
    const clampError = note('', 'danger')
    clampError.hidden = true
    clampError.setAttribute('role', 'alert')

    const clampInput = () => ({
      minSize: num(clampFields.minSize),
      maxSize: num(clampFields.maxSize),
      minViewport: num(clampFields.minViewport),
      maxViewport: num(clampFields.maxViewport),
      root: num(rootInput),
    })

    const previewText = el('p', { class: 'ts-cu-preview__text' }, 'The quick brown fox jumps over the lazy dog')
    const previewInfo = el('p', { class: 'ts-cu-preview__info' })
    previewInfo.setAttribute('aria-live', 'polite')
    const preview = el('div', { class: 'ts-cu-preview' }, previewText, previewInfo)
    const viewportSlider = slider({
      label: 'Preview at viewport width',
      min: 320,
      max: 1600,
      step: 4,
      value: 768,
      format: (width) => `${width}px`,
      onInput: () => updatePreview(),
    })

    function updatePreview() {
      try {
        const input = clampInput()
        const width = Number((viewportSlider.querySelector('input[type="range"]') as HTMLInputElement).value)
        const size = clampAt(width, input)
        const shown = Math.min(size, 72)
        previewText.style.fontSize = `${shown}px`
        previewInfo.textContent =
          shown < size
            ? `${size}px at a ${width}px viewport; the sample is drawn at ${shown}px so it stays on the page.`
            : `${size}px at a ${width}px viewport.`
      } catch {
        previewText.style.fontSize = ''
        previewInfo.textContent = ''
      }
    }

    function makeClamp() {
      try {
        const result = buildClamp(clampInput())
        clampCss = `${result.css};`
        clampPx = result.pxFallback
        clampOut.body.replaceChildren(`font-size: ${clampCss}`)
        clampOut.setMeta(result.descending ? `${result.slope}vw, shrinks` : `${result.slope}vw, grows`)
        pxOut.body.replaceChildren(clampPx)
        clampError.hidden = true
        updatePreview()
      } catch (err) {
        clampCss = ''
        clampPx = ''
        clampOut.body.replaceChildren('')
        clampOut.setMeta('')
        pxOut.body.replaceChildren('')
        clampError.textContent = err instanceof Error ? err.message : 'Could not build a clamp value.'
        clampError.hidden = false
        updatePreview()
      }
    }

    root.append(
      toolLayout(
        { wide: true },
        panel(
          { title: 'Convert a length', icon: 'ruler' },
          actions(
            field(valueInput, { label: 'Length', grow: true, forId: 'ts-cu-value' }),
            field(unitInput, { label: 'Unit', grow: true, forId: 'ts-cu-unit' }),
            field(rootInput, {
              label: 'Root font size (px)',
              grow: true,
              forId: 'ts-cu-root',
              hint: 'Sets what rem and em mean here. Browsers default to 16px.',
            }),
          ),
          error,
        ),
        panel(
          { title: 'Equivalent lengths', icon: 'layers', meta: 'one line per unit' },
          actions(copyAll),
          rows,
        ),
        panel(
          { title: 'Fluid clamp()', icon: 'sliders' },
          grid(
            140,
            field(clampFields.minSize, { label: 'Smallest size (px)', forId: 'ts-cu-minsize' }),
            field(clampFields.maxSize, { label: 'Largest size (px)', forId: 'ts-cu-maxsize' }),
            field(clampFields.minViewport, { label: 'Narrowest viewport (px)', forId: 'ts-cu-minviewport' }),
            field(clampFields.maxViewport, { label: 'Widest viewport (px)', forId: 'ts-cu-maxviewport' }),
          ),
          clampError,
          clampOut,
          pxOut,
          viewportSlider,
          preview,
        ),
        note(
          'Conversions use the CSS reference pixel at 96dpi. em is relative to the parent font size in CSS, so this page treats it like rem.',
        ),
      ),
    )

    convert()
    makeClamp()
  },
}

export default tool
