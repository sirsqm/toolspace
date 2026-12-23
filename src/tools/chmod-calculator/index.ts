import {
  actions,
  badge,
  checkbox,
  chips,
  copyButton,
  copyRow,
  field,
  grid,
  kvList,
  note,
  outputBlock,
  panel,
  textField,
  toolLayout,
} from '../../core/components'
import { el } from '../../core/dom'
import type { Tool } from '../../core/types'
import {
  ChmodError, displayOctal, explain, fromOctal, fromSymbolic, PRESETS, toSymbolic,
  type Permissions, type Who,
} from './chmod'

const WHO_LABEL: Record<Who, string> = { owner: 'Owner', group: 'Group', other: 'Other' }
const VERBS = ['read', 'write', 'execute'] as const
const SPECIALS = [
  { key: 'setuid', label: 'Setuid', hint: 'run as the file owner' },
  { key: 'setgid', label: 'Setgid', hint: 'run as the group, or share the directory group' },
  { key: 'sticky', label: 'Sticky', hint: 'only owners can delete entries' },
] as const

const tool: Tool = {
  slug: 'chmod-calculator',
  name: 'Chmod Calculator',
  description: 'Build Unix file permissions and read them as octal, symbolic and chmod commands.',
  category: 'Code',
  keywords: ['chmod', 'permissions', 'unix', 'linux', 'octal', 'rwx', 'setuid', 'sticky'],
  render(root) {
    const permissions: Permissions = fromOctal('644')
    const boxes = new Map<string, HTMLInputElement>()

    const octal = textField({
      value: displayOctal(permissions),
      mono: true,
      spellcheck: false,
      onInput: () => applyOctal(false),
      onChange: () => applyOctal(true),
    })
    octal.id = 'ts-chmod-octal'
    octal.setAttribute('autocomplete', 'off')
    octal.setAttribute('inputmode', 'text')

    const symbolic = textField({
      value: toSymbolic(permissions),
      mono: true,
      spellcheck: false,
      onInput: () => applySymbolic(false),
      onChange: () => applySymbolic(true),
    })
    symbolic.id = 'ts-chmod-symbolic'
    symbolic.setAttribute('autocomplete', 'off')

    const hint = el(
      'p',
      { class: 'ts-k-hint', id: 'ts-chmod-hint' },
      'Type an octal or symbolic mode, pick the bits, or start from a preset. An ls -l mode such as -rw-r--r-- works too.',
    )

    const error = note('', 'danger')
    error.id = 'ts-chmod-error'
    error.hidden = true
    error.setAttribute('aria-live', 'polite')
    octal.setAttribute('aria-describedby', 'ts-chmod-hint ts-chmod-error')
    symbolic.setAttribute('aria-describedby', 'ts-chmod-hint ts-chmod-error')

    // One concise live region: screen readers hear the mode, not the whole
    // explanation being rebuilt on every keystroke.
    const status = el('div', { class: 'ts-chmod-status', 'aria-live': 'polite', 'aria-atomic': 'true' })
    const octalBadge = badge(displayOctal(permissions), 'accent')
    const symbolicBadge = badge(toSymbolic(permissions), 'accent')
    const riskBadge = badge('', 'danger')
    riskBadge.hidden = true
    status.append(octalBadge, symbolicBadge, riskBadge)

    const copyActions = actions(
      copyButton(() => displayOctal(permissions), { label: 'Copy octal', size: 'sm' }),
      copyButton(() => toSymbolic(permissions), { label: 'Copy symbolic', size: 'sm' }),
    )

    const explained = kvList()
    const warnings = el('div', { class: 'ts-chmod-warnings' })
    let commands = ''
    const commandBlock = outputBlock('', { label: 'Commands', copy: () => commands })

    const rows = (['owner', 'group', 'other'] as Who[]).map((who) => {
      const row = el('div', { class: 'ts-chmod-row', role: 'group', 'aria-label': `${WHO_LABEL[who]} permissions` })
      row.append(el('span', { class: 'ts-chmod-who' }, WHO_LABEL[who]))
      for (const verb of VERBS) {
        const node = checkbox({
          label: verb,
          checked: permissions[who][verb],
          onChange: (checked) => {
            permissions[who][verb] = checked
            redrawInputs()
            renderResult()
          },
        })
        const input = node.querySelector('input') as HTMLInputElement
        // The visible label is just "read"; the accessible name says whose.
        input.setAttribute('aria-label', `${WHO_LABEL[who]} ${verb}`)
        boxes.set(`${who}.${verb}`, input)
        row.append(node)
      }
      return row
    })

    const specialBoxes = SPECIALS.map((item) => {
      const node = checkbox({
        label: item.label,
        hint: item.hint,
        checked: permissions.special[item.key],
        onChange: (checked) => {
          permissions.special[item.key] = checked
          redrawInputs()
          renderResult()
        },
      })
      boxes.set(`special.${item.key}`, node.querySelector('input') as HTMLInputElement)
      return node
    })

    const presetRow = chips(
      PRESETS.map((item) => ({
        label: item.label,
        value: item.octal,
        onClick: (value) => {
          Object.assign(permissions, fromOctal(value))
          redrawInputs()
          renderResult()
        },
      })),
    )

    function syncBoxes() {
      for (const who of ['owner', 'group', 'other'] as Who[]) {
        for (const verb of VERBS) boxes.get(`${who}.${verb}`)!.checked = permissions[who][verb]
      }
      for (const item of SPECIALS) boxes.get(`special.${item.key}`)!.checked = permissions.special[item.key]
    }

    function redrawInputs() {
      octal.value = displayOctal(permissions)
      symbolic.value = toSymbolic(permissions)
      syncBoxes()
    }

    function renderResult() {
      const detail = explain(permissions)
      octalBadge.textContent = displayOctal(permissions)
      symbolicBadge.textContent = toSymbolic(permissions)
      riskBadge.hidden = detail.warnings.length === 0
      riskBadge.textContent = detail.warnings.length === 1 ? '1 risk' : `${detail.warnings.length} risks`
      explained.replaceChildren(
        copyRow('Owner', detail.owner, { copy: false }),
        copyRow('Group', detail.group, { copy: false }),
        copyRow('Other', detail.other, { copy: false }),
        ...detail.special.map((line) => el('p', { class: 'ts-k-note' }, line)),
      )
      warnings.replaceChildren(...detail.warnings.map((item) => note(item.text, item.tone)))
      commands = detail.commands
      commandBlock.setValue(commands)
    }

    function clearError() {
      error.hidden = true
      error.textContent = ''
      octal.removeAttribute('aria-invalid')
      symbolic.removeAttribute('aria-invalid')
    }

    function setError(message: string, input: HTMLInputElement) {
      error.textContent = message
      error.hidden = false
      octal.removeAttribute('aria-invalid')
      symbolic.removeAttribute('aria-invalid')
      input.setAttribute('aria-invalid', 'true')
    }

    function applyOctal(normalise: boolean) {
      try {
        Object.assign(permissions, fromOctal(octal.value))
        clearError()
        if (normalise) octal.value = displayOctal(permissions)
        symbolic.value = toSymbolic(permissions)
        syncBoxes()
        renderResult()
      } catch (err) {
        if (octal.value.trim() === '') {
          clearError()
          return
        }
        setError(err instanceof ChmodError ? err.message : 'Enter 3 or 4 octal digits, each 0–7.', octal)
      }
    }

    function applySymbolic(normalise: boolean) {
      try {
        Object.assign(permissions, fromSymbolic(symbolic.value))
        clearError()
        if (normalise) symbolic.value = toSymbolic(permissions)
        octal.value = displayOctal(permissions)
        syncBoxes()
        renderResult()
      } catch (err) {
        if (symbolic.value.trim() === '') {
          clearError()
          return
        }
        setError(err instanceof ChmodError ? err.message : 'Enter 9 symbols like rwxr-xr-x.', symbolic)
      }
    }

    root.append(
      toolLayout(
        { wide: true },
        panel(
          { title: 'Permissions', icon: 'lock' },
          grid(
            200,
            field(octal, { label: 'Octal', forId: 'ts-chmod-octal' }),
            field(symbolic, { label: 'Symbolic', forId: 'ts-chmod-symbolic' }),
          ),
          hint,
          el('p', { class: 'ts-k-label' }, 'Common modes'),
          presetRow,
          el('div', { class: 'ts-chmod-grid' }, ...rows),
          el('div', { class: 'ts-chmod-special', role: 'group', 'aria-label': 'Special bits' }, ...specialBoxes),
          error,
        ),
        panel({ title: 'Result', icon: 'check' }, status, copyActions),
        panel({ title: 'What it means', icon: 'info' }, explained, warnings),
        commandBlock,
      ),
    )

    redrawInputs()
    renderResult()
  },
}

export default tool
