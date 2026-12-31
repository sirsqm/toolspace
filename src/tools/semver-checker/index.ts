import {
  actions,
  badge,
  button,
  chips,
  copyRow,
  field,
  grid,
  kvList,
  note,
  panel,
  stat,
  stats,
  textField,
  toolLayout,
} from '../../core/components'
import { el } from '../../core/dom'
import type { Tool } from '../../core/types'
import {
  bounds,
  changeKind,
  compare,
  describeParts,
  describeRange,
  isStable,
  nextVersions,
  parse,
  rangeAlternatives,
  satisfies,
  SemverError,
  type SemVer,
} from './semver'

const EXAMPLES: { label: string; a: string; b: string; range: string }[] = [
  { label: 'npm caret', a: '1.2.3', b: '1.5.0', range: '^1.2.0' },
  { label: 'prerelease', a: '2.0.0-beta.1', b: '2.0.0', range: '>=1.0.0 <2.0.0' },
  { label: 'zero major', a: '0.2.5', b: '0.3.0', range: '^0.2.3' },
  { label: 'wildcard', a: '1.9.4', b: '2.0.0', range: '1.x' },
  { label: 'union', a: '3.1.0', b: '2.5.0', range: '^1.0.0 || ^3.0.0' },
]

const RANGE_HELP =
  'Ranges look like ^1.2.0, ~1.2.3, 1.x, 1.2.3 - 2.0.0, >=1.0.0 <2.0.0 or ^1.0.0 || ^3.0.0.'

const VERSION_HELP = 'Versions look like 1.2.3, v2.0.1 or 1.0.0-beta.1+build.5.'

function hintRow(text: string): HTMLElement {
  return el('p', { class: 'ts-k-hint' }, text)
}

/** Read one field, naming it, so a typo in Version B never blames Version A. */
function parseField(text: string, name: string): SemVer {
  try {
    return parse(text)
  } catch (err) {
    throw new SemverError(`${name}: ${err instanceof SemverError ? err.message : 'not a version.'}`)
  }
}

/** One line describing what a range accepts, from its concrete bounds. */
function spanText(group: ReturnType<typeof bounds>): string {
  if (group.any) return 'any version'
  if (group.min && group.max) {
    if (group.min === group.max && !group.minStrict && !group.maxStrict) return `exactly ${group.min}`
    const lower = `${group.minStrict ? 'above' : 'from'} ${group.min}`
    const upper = `${group.maxStrict ? 'below' : 'up to'} ${group.max}`
    return `${lower}, ${upper}`
  }
  if (group.min) return `${group.minStrict ? 'above' : "from"} ${group.min}, no upper limit`
  if (group.max) return `${group.maxStrict ? 'below' : 'up to'} ${group.max}, no lower limit`
  return 'no limits'
}

const tool: Tool = {
  slug: 'semver-checker',
  name: 'Semver Checker',
  description: 'Compare versions, test ranges and see the next major, minor and patch bumps.',
  category: 'Code',
  keywords: ['semver', 'semantic', 'version', 'range', 'caret', 'tilde', 'compare', 'npm'],
  render(root) {
    const versionA = textField({ value: '1.2.3', mono: true, onInput: () => run() })
    const versionB = textField({ value: '1.5.0', mono: true, onInput: () => run() })
    const rangeInput = textField({ value: '^1.2.0', mono: true, onInput: () => run() })
    for (const [node, id] of [
      [versionA, 'ts-semver-a'],
      [versionB, 'ts-semver-b'],
      [rangeInput, 'ts-semver-range'],
    ] as const) {
      node.id = id
      node.setAttribute('autocomplete', 'off')
      node.setAttribute('spellcheck', 'false')
      node.setAttribute('autocapitalize', 'off')
      node.setAttribute('inputmode', 'text')
    }
    rangeInput.setAttribute('aria-describedby', 'ts-semver-range-hint')

    // Not a live region itself: the single `status` line below carries every
    // outcome, so a screen reader hears each change once rather than twice.
    const error = note('', 'danger')
    error.hidden = true

    // The visible verdict chips are decorative; this one sentence is what a
    // screen reader hears, so a keystroke is not announced five times over.
    const status = el('p', { class: 'ts-semver-sr', role: 'status', 'aria-live': 'polite' })

    const verdict = el('div', { class: 'ts-k-chips ts-semver-verdict' })
    const rangeWords = el('p', { class: 'ts-k-hint' })
    const boundsRows = kvList()
    const detailRows = kvList()
    const bumpRows = kvList()
    const partsRow = stats()
    // A pasted range can be one long token; let the row labels break rather
    // than push the panel wider than a 360px screen.
    for (const list of [boundsRows, detailRows, bumpRows]) list.classList.add('ts-semver-list')
    partsRow.classList.add('ts-semver-parts')

    const clear = button('Clear', {
      icon: 'eraser',
      variant: 'ghost',
      onClick: () => {
        versionA.value = ''
        versionB.value = ''
        rangeInput.value = ''
        run()
        versionA.focus()
      },
    })

    function clearOutputs() {
      verdict.replaceChildren()
      rangeWords.textContent = ''
      boundsRows.replaceChildren()
      detailRows.replaceChildren()
      bumpRows.replaceChildren()
      partsRow.replaceChildren()
    }

    function run() {
      const aText = versionA.value.trim()
      const bText = versionB.value.trim()
      const rangeText = rangeInput.value.trim()
      clearOutputs()

      if (!aText && !bText && !rangeText) {
        error.hidden = true
        status.textContent = ''
        verdict.replaceChildren(badge('Enter a version to begin', 'neutral'))
        rangeWords.textContent = `${VERSION_HELP} ${RANGE_HELP}`
        partsRow.replaceChildren(hintRow('The major, minor and patch numbers of Version A appear here.'))
        detailRows.replaceChildren(hintRow('Enter Version B to see which version is newer and what the change is called.'))
        boundsRows.replaceChildren(hintRow('Add a range to see the lowest and highest versions it accepts.'))
        bumpRows.replaceChildren(hintRow('The patch, minor and major versions to release next appear here.'))
        return
      }

      // Version A is the subject of every other panel, so its absence is worth
      // naming rather than failing on an empty parse.
      if (!aText) {
        error.textContent = 'Enter Version A — the version the other fields are checked against.'
        error.hidden = false
        status.textContent = 'Enter a version in the Version A field.'
        verdict.replaceChildren(badge('Version A needed', 'neutral'))
        rangeWords.textContent = `${VERSION_HELP} ${RANGE_HELP}`
        detailRows.replaceChildren(hintRow('Comparison waits for Version A.'))
        boundsRows.replaceChildren(hintRow('Range limits wait for Version A.'))
        bumpRows.replaceChildren(hintRow('Next versions wait for Version A.'))
        return
      }

      let a: SemVer
      let b: SemVer | null = null
      try {
        a = parseField(aText, 'Version A')
        b = bText ? parseField(bText, 'Version B') : null
      } catch (err) {
        const message = err instanceof SemverError ? err.message : 'Enter versions like 1.2.3.'
        error.textContent = message
        error.hidden = false
        status.textContent = message
        verdict.replaceChildren(badge('version not understood', 'danger'))
        rangeWords.textContent = `${VERSION_HELP} ${RANGE_HELP}`
        return
      }
      error.hidden = true

      partsRow.replaceChildren(...describeParts(a).map((part) => stat({ label: part.label, value: part.value })))
      bumpRows.replaceChildren(
        ...nextVersions(a).map((row) => copyRow(`${row.label} — ${row.hint}`, row.version)),
      )

      let matches = false
      let rangeFailed = false
      if (b) {
        const diff = compare(a, b)
        const relation = diff === 0 ? 'equal to' : diff < 0 ? 'older than' : 'newer than'
        const kind = changeKind(a, b)
        verdict.replaceChildren(
          badge(`${aText} ${relation} ${bText}`),
          badge(isStable(a) ? 'stable' : 'prerelease', isStable(a) ? 'ok' : 'warn'),
          badge(kind.label, kind.tone),
        )
        detailRows.replaceChildren(
          copyRow('Major difference', String(b.major - a.major), { copy: false }),
          copyRow('Minor difference', String(b.minor - a.minor), { copy: false }),
          copyRow('Patch difference', String(b.patch - a.patch), { copy: false }),
        )
      } else {
        verdict.replaceChildren(badge(isStable(a) ? 'stable' : 'prerelease', isStable(a) ? 'ok' : 'warn'))
        detailRows.replaceChildren(hintRow('Enter Version B to compare the two versions.'))
      }

      if (rangeText) {
        const rows: HTMLElement[] = []
        try {
          matches = satisfies(aText, rangeText)
          rangeWords.textContent = describeRange(rangeText)
          const alternatives = rangeAlternatives(rangeText)
          if (alternatives.length > 1) {
            for (const alternative of alternatives) {
              const inside = satisfies(aText, alternative)
              rows.push(
                copyRow(alternative, `${inside ? 'matches' : 'does not match'} · ${spanText(bounds(alternative))}`, {
                  copy: false,
                }),
              )
            }
          } else {
            const group = bounds(rangeText)
            if (group.any) {
              rows.push(copyRow('Bounds', 'any version', { copy: false }))
            } else {
              if (group.min) {
                rows.push(copyRow(group.minStrict ? 'Above, not included' : 'Lowest accepted', group.min, { copy: !group.minStrict }))
              }
              if (group.max) {
                rows.push(copyRow(group.maxStrict ? 'Below, not included' : 'Highest accepted', group.max, { copy: !group.maxStrict }))
              }
              if (!group.min && !group.max) rows.push(copyRow('Bounds', 'any version', { copy: false }))
            }
            rows.push(copyRow('This version', matches ? 'inside the range' : 'outside the range', { copy: false }))
          }
          boundsRows.replaceChildren(...rows)
          verdict.append(badge(matches ? 'satisfies range' : 'outside range', matches ? 'ok' : 'danger'))
        } catch (err) {
          rangeFailed = true
          const message = err instanceof SemverError ? err.message : 'That range could not be read.'
          error.textContent = `Range to test: ${message}`
          error.hidden = false
          rangeWords.textContent = RANGE_HELP
          boundsRows.replaceChildren(hintRow('No limits to show until the range can be read.'))
          verdict.append(badge('range not understood', 'danger'))
        }
      } else {
        rangeWords.textContent = 'Add a range to test it, for example ^1.2.0 or >=1.0.0 <2.0.0.'
        boundsRows.replaceChildren(hintRow('Add a range to see the lowest and highest versions it accepts.'))
      }

      // One concise sentence for the whole outcome.
      const bits: string[] = []
      if (b) {
        const diff = compare(a, b)
        bits.push(diff === 0 ? `${aText} equals ${bText}` : `${aText} is ${diff < 0 ? 'older' : 'newer'} than ${bText}`)
        bits.push(changeKind(a, b).label)
      } else {
        bits.push(isStable(a) ? `${aText} is a stable release` : `${aText} is a prerelease`)
      }
      if (rangeText) {
        if (rangeFailed) {
          bits.push(rangeText.length <= 40 ? `the range ${rangeText} could not be read` : 'the range could not be read')
        } else bits.push(matches ? `it satisfies ${rangeText}` : `it does not satisfy ${rangeText}`)
      }
      status.textContent = `${bits.join('; ')}.`
    }

    const exampleRow = chips(
      EXAMPLES.map((example) => ({
        label: example.label,
        title: `${example.a} / ${example.b} / ${example.range}`,
        onClick: () => {
          versionA.value = example.a
          versionB.value = example.b
          rangeInput.value = example.range
          run()
        },
      })),
    )

    root.append(
      toolLayout(
        { wide: true },
        panel(
          { title: 'Versions', icon: 'hash' },
          actions(
            field(versionA, { label: 'Version A', forId: versionA.id, grow: true }),
            field(versionB, { label: 'Version B', forId: versionB.id, grow: true }),
            field(rangeInput, { label: 'Range to test', forId: rangeInput.id, grow: true }),
          ),
          el(
            'p',
            { class: 'ts-k-hint', id: 'ts-semver-range-hint' },
            'Supports exact versions, comparators, ^, ~, x/* wildcards, hyphen ranges and || unions.',
          ),
          exampleRow,
          actions(clear),
          error,
        ),
        panel({ title: 'Verdict', icon: 'check' }, verdict, rangeWords),
        grid(
          320,
          panel({ title: 'Version A parts', icon: 'layers' }, partsRow),
          panel({ title: 'Against version B', icon: 'swap' }, detailRows),
        ),
        grid(
          320,
          panel({ title: 'Range limits', icon: 'ruler' }, boundsRows),
          panel({ title: 'Next versions from A', icon: 'arrowUp' }, bumpRows),
        ),
        status,
      ),
    )

    run()
  },
}

export default tool
