import {
  actions,
  button,
  copyButton,
  field,
  note,
  panel,
  stat,
  stats,
  textarea,
  toolLayout,
} from '../../core/components'
import { el } from '../../core/dom'
import type { Tool } from '../../core/types'
import { analyzeText, gradeLabel, readingEaseLabel, type TextStats } from './stats'

const SAMPLE =
  'The quick brown fox jumps over the lazy dog. Pack my box with five dozen liquor jugs — ' +
  'a sample long enough to move every reading score.'

const EMPTY: TextStats = analyzeText('')

function formatDuration(seconds: number): string {
  if (seconds <= 0) return '0s'
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  return minutes ? `${minutes}m ${rest}s` : `${rest}s`
}

/** Colour the readability score so a glance is enough to judge the text. */
function easeTone(score: number): 'ok' | 'warn' | 'danger' {
  if (score >= 60) return 'ok'
  if (score >= 30) return 'warn'
  return 'danger'
}

function summaryText(result: TextStats): string {
  const lines = [
    `Words: ${result.words}`,
    `Characters: ${result.characters} (${result.charactersNoSpaces} without spaces)`,
    `Sentences: ${result.sentences}`,
    `Paragraphs: ${result.paragraphs}`,
    `Lines: ${result.lines}`,
    `Unique words: ${result.uniqueWords}`,
    `Average word length: ${result.averageWordLength.toFixed(1)}`,
    `Syllables: ${result.syllables}`,
    `Reading time: ${formatDuration(result.readingSeconds)}`,
    `Speaking time: ${formatDuration(result.speakingSeconds)}`,
  ]
  if (result.readabilityAvailable) {
    lines.push(
      `Flesch reading ease: ${result.fleschReadingEase.toFixed(1)} (${readingEaseLabel(result.fleschReadingEase)})`,
      `Flesch–Kincaid grade: ${result.fleschKincaidGrade.toFixed(1)} (${gradeLabel(result.fleschKincaidGrade)})`,
      `Gunning Fog index: ${result.gunningFog.toFixed(1)}`,
    )
  } else {
    lines.push('Readability: not scored (text is not mostly Latin-script prose)')
  }
  return lines.join('\n')
}

const tool: Tool = {
  slug: 'text-stats',
  name: 'Text Statistics & Readability',
  description: 'Count words, sentences and characters and score readability.',
  category: 'Text',
  keywords: ['word count', 'character count', 'readability', 'flesch', 'gunning fog', 'reading time'],
  render(root) {
    const inputId = 'ts-text-stats-input'
    let pending: ReturnType<typeof setTimeout> | undefined
    const input = textarea({
      rows: 9,
      placeholder: 'Paste or type text to measure…',
      mono: false,
      // Coalesce keystrokes so a very large paste never blocks typing.
      onInput: () => scheduleUpdate(),
    })
    input.id = inputId

    const emptyHint = note('Paste or type text above. Every count below updates as you type.', 'neutral')
    emptyHint.id = 'ts-text-stats-empty'

    const figures = stats()
    figures.classList.add('ts-stats-figures')
    figures.setAttribute('aria-live', 'polite')
    figures.setAttribute('aria-atomic', 'false')
    figures.hidden = true

    const copyRow = actions(copyButton(() => summaryText(latest), { label: 'Copy summary', size: 'sm' }))
    copyRow.classList.add('ts-stats-actions')
    copyRow.hidden = true

    const readability = el('div', {
      class: 'ts-read-grid',
      'aria-live': 'polite',
      'aria-atomic': 'true',
    })

    let latest: TextStats = EMPTY

    function score(label: string, value: string, hint: string, tone: 'ok' | 'warn' | 'danger' | 'neutral') {
      return el(
        'div',
        { class: `ts-read ts-read--${tone}` },
        el('span', { class: 'ts-read__label' }, label),
        el('span', { class: 'ts-read__value ts-k-mono' }, value),
        el('span', { class: 'ts-read__hint' }, hint),
      )
    }

    function scheduleUpdate() {
      if (pending !== undefined) return
      pending = setTimeout(() => {
        pending = undefined
        update()
      }, 120)
    }

    function updateNow() {
      if (pending !== undefined) {
        clearTimeout(pending)
        pending = undefined
      }
      update()
    }

    function update() {
      const result = analyzeText(input.value)
      latest = result
      const empty = result.characters === 0

      emptyHint.hidden = !empty
      figures.hidden = empty
      copyRow.hidden = empty

      if (empty) {
        figures.replaceChildren()
        readability.replaceChildren(
          note('Readability scores appear once there is text to read.', 'neutral'),
        )
        return
      }

      figures.replaceChildren(
        stat({ label: 'Words', value: String(result.words) }),
        stat({
          label: 'Characters',
          value: String(result.characters),
          hint:
            result.codePoints === result.characters
              ? `${result.charactersNoSpaces} without spaces`
              : `${result.charactersNoSpaces} without spaces · ${result.codePoints} total code points`,
        }),
        stat({
          label: 'Sentences',
          value: String(result.sentences),
          hint: `${(result.words / Math.max(1, result.sentences)).toFixed(1)} words each`,
        }),
        stat({ label: 'Paragraphs', value: String(result.paragraphs) }),
        stat({ label: 'Lines', value: String(result.lines) }),
        stat({
          label: 'Unique words',
          value: String(result.uniqueWords),
          hint: result.words ? `${Math.round((result.uniqueWords / result.words) * 100)}% of words` : undefined,
        }),
        stat({ label: 'Avg word length', value: result.averageWordLength.toFixed(1) }),
        stat({ label: 'Longest word', value: result.longestWord || '—' }),
        stat({ label: 'Syllables', value: String(result.syllables) }),
        stat({ label: 'Reading time', value: formatDuration(result.readingSeconds) }),
        stat({ label: 'Speaking time', value: formatDuration(result.speakingSeconds) }),
      )

      if (!result.readabilityAvailable) {
        readability.replaceChildren(
          note(
            'These scores count English syllables, so they only mean something for Latin-script text. This text is mostly another script or digits, so no score is shown rather than a misleading one.',
            'warn',
          ),
        )
        return
      }

      readability.replaceChildren(
        score(
          'Flesch reading ease',
          result.fleschReadingEase.toFixed(1),
          readingEaseLabel(result.fleschReadingEase),
          easeTone(result.fleschReadingEase),
        ),
        score(
          'Flesch–Kincaid grade',
          result.fleschKincaidGrade.toFixed(1),
          gradeLabel(result.fleschKincaidGrade),
          'neutral',
        ),
        score(
          'Gunning Fog index',
          result.gunningFog.toFixed(1),
          `${result.complexWords} of ${result.words} words have 3+ syllables`,
          'neutral',
        ),
      )
    }

    root.append(
      toolLayout(
        { wide: true },
        panel(
          { title: 'Text', icon: 'text' },
          field(input, {
            label: 'Text to analyse',
            forId: inputId,
            hint: 'Counts update as you type. Long pastes are fine.',
          }),
          actions(
            button('Load sample', {
              icon: 'refresh',
              onClick: () => {
                input.value = SAMPLE
                updateNow()
              },
            }),
            button('Clear', {
              icon: 'x',
              onClick: () => {
                input.value = ''
                updateNow()
                input.focus()
              },
            }),
          ),
        ),
        panel({ title: 'Counts', icon: 'hash' }, emptyHint, figures, copyRow),
        panel({ title: 'Readability', icon: 'eye' }, readability),
      ),
    )

    input.value = SAMPLE
    updateNow()
  },
}

export default tool
