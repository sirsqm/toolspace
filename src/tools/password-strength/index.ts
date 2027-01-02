import {
  actions,
  badge,
  button,
  chips,
  field,
  kvList,
  meter,
  note,
  panel,
  segmented,
  stat,
  stats,
  textField,
  toolLayout,
} from '../../core/components'
import { el } from '../../core/dom'
import type { Tool } from '../../core/types'
import {
  analyzePassword,
  ATTACK_SCENARIOS,
  DEFAULT_SCENARIO,
  rateForScenario,
  type StrengthResult,
} from './strength'

const EXAMPLES = [
  { label: 'hunter2', value: 'hunter2', title: 'A password from an old meme and a breach list' },
  { label: 'P@ssw0rd2024', value: 'P@ssw0rd2024', title: 'A dictionary word with substitutions and a year' },
  { label: 'long passphrase', value: 'correct-horse-battery-staple-42', title: 'Four unrelated words' },
  { label: 'random 16', value: 'gT7#pLq2$Xw9mVz4', title: 'Sixteen random characters' },
]

/** What each attack model means, in plain words. */
const SCENARIO_NOTES: Record<string, string> = {
  throttled: 'A login form that locks or slows down after a few wrong tries, at 100 guesses per second.',
  unthrottled: 'A login form with no rate limit at all, at 10,000 guesses per second.',
  'slow-hash': 'A stolen database of slow hashes such as bcrypt, at 10,000 guesses per second per GPU.',
  'fast-hash': 'A stolen database of fast hashes such as MD5 or SHA-1, at 10 billion guesses per second.',
}

const tool: Tool = {
  slug: 'password-strength',
  name: 'Password Strength Analyzer',
  description: 'Estimate how long a password would take to crack and what to improve.',
  category: 'Security',
  keywords: ['password', 'strength', 'entropy', 'crack', 'security', 'meter', 'check'],
  render(root) {
    let shown = false
    let scenario = DEFAULT_SCENARIO

    const input = textField({
      type: 'password',
      placeholder: 'Type or paste a password…',
      onInput: () => run(),
    })
    input.autocomplete = 'off'
    input.spellcheck = false
    input.id = 'ts-pw-input'
    input.setAttribute('aria-describedby', 'ts-pw-hint')

    const strength = meter()
    const label = badge('—')
    const figures = stats()
    figures.setAttribute('aria-live', 'polite')
    figures.setAttribute('aria-atomic', 'true')
    const spoken = el('p', { class: 'ts-pw-sr', role: 'status', 'aria-live': 'polite' })
    const mix = el('div', { class: 'ts-pw-mix' })
    const weaknesses = kvList()
    const suggestions = kvList()
    const rateNote = note(SCENARIO_NOTES[DEFAULT_SCENARIO])

    function claim(text: string, kind: 'good' | 'bad' | 'plain' = 'plain') {
      const dot = el('span', { class: 'ts-claim-dot' })
      return el('div', { class: `ts-claim ts-claim-${kind === 'good' ? 'ok' : kind === 'bad' ? 'warning' : 'plain'}` }, dot, text)
    }

    function mixRow(name: string, count: number) {
      return el(
        'div',
        { class: 'ts-pw-mix__row' },
        el('span', {}, name),
        el('span', { class: 'ts-k-mono' }, String(count)),
      )
    }

    function paintMix(result: StrengthResult) {
      const { breakdown } = result
      mix.replaceChildren(
        mixRow('lowercase', breakdown.lower),
        mixRow('uppercase', breakdown.upper),
        mixRow('digits', breakdown.digits),
        mixRow('symbols', breakdown.symbols),
        mixRow('other scripts', breakdown.other),
      )
    }

    function run() {
      const value = input.value
      const result = analyzePassword(value, rateForScenario(scenario))
      strength.set(result.score, value ? (result.score + 1) / 5 : 0)
      label.textContent = value ? result.label : '—'
      label.className = `ts-k-badge ts-k-badge--${result.score >= 3 ? 'ok' : result.score >= 2 ? 'warn' : 'danger'}`

      figures.replaceChildren(
        stat({
          label: 'Entropy ceiling',
          value: value ? String(Math.round(result.entropyBits)) : '0',
          hint: value ? `bits, ${result.poolSize}-character pool` : 'bits',
        }),
        stat({
          label: 'Guesses needed',
          value: value ? `10^${result.guessesLog10.toFixed(1)}` : '0',
        }),
        stat({
          label: 'Time to crack',
          value: result.crackTime,
          hint: value ? ATTACK_SCENARIOS.find((item) => item.value === scenario)?.hint : 'waiting for input',
        }),
        stat({
          label: 'Distinct characters',
          value: String(result.uniqueCharacters),
          hint: value ? `of ${value.length} typed` : undefined,
        }),
      )

      paintMix(result)

      if (!value) {
        weaknesses.replaceChildren(note('Nothing to flag yet. Type a password to see what weakens it.'))
        suggestions.replaceChildren(note('Advice appears here as you type.'))
      } else {
        weaknesses.replaceChildren(
          ...(result.weaknesses.length
            ? result.weaknesses.map((text) => claim(text, 'bad'))
            : [claim('No common word, sequence, keyboard walk, repeat or year found.', 'good')]),
        )
        suggestions.replaceChildren(
          ...(result.suggestions.length
            ? result.suggestions.map((text) => claim(text, 'good'))
            : [claim('Nothing obvious to change.', 'good')]),
        )
      }

      spoken.textContent = value
        ? `${result.label}. About ${result.crackTime} to crack at ${ATTACK_SCENARIOS.find((item) => item.value === scenario)?.hint}.`
        : ''
    }

    const reveal = button('Show', {
      variant: 'ghost',
      icon: 'eye',
      onClick: () => {
        shown = !shown
        input.type = shown ? 'text' : 'password'
        reveal.setAttribute('aria-pressed', String(shown))
        reveal.setAttribute('aria-label', shown ? 'Hide password' : 'Show password')
        if (revealText) revealText.textContent = shown ? 'Hide' : 'Show'
      },
    })
    // The icon sits in the first span, so target the label span explicitly.
    const revealText = reveal.lastElementChild as HTMLElement | null
    reveal.setAttribute('aria-pressed', 'false')
    reveal.setAttribute('aria-label', 'Show password')
    reveal.title = 'Show or hide the password on screen'

    const clear = button('Clear', {
      variant: 'ghost',
      icon: 'eraser',
      onClick: () => {
        input.value = ''
        input.focus()
        run()
      },
    })

    input.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && input.value) {
        event.preventDefault()
        input.value = ''
        run()
      }
    })

    const ratePicker = segmented({
      label: 'Attack model',
      value: DEFAULT_SCENARIO,
      items: ATTACK_SCENARIOS.map((item) => ({ value: item.value, label: item.label, hint: item.hint })),
      onChange: (value) => {
        scenario = value
        rateNote.textContent = SCENARIO_NOTES[value] ?? ''
        run()
      },
    })

    root.append(
      toolLayout(
        {},
        panel(
          { title: 'Password', icon: 'lock' },
          el(
            'div',
            { class: 'ts-k-actions' },
            el(
              'div',
              { class: 'ts-k-field--grow' },
              field(input, {
                label: 'Password',
                hint: 'Length and unrelated words beat short and complicated. Typing is all it takes — the meter follows you.',
              }),
            ),
            reveal,
            clear,
          ),
          el(
            'div',
            { class: 'ts-pw-examples' },
            el('span', { class: 'ts-k-hint' }, 'Try one:'),
            chips(
              EXAMPLES.map((example) => ({
                label: example.label,
                value: example.value,
                title: example.title,
                onClick: (value) => {
                  input.value = value
                  run()
                  input.focus()
                },
              })),
            ),
          ),
        ),
        actions(el('div', { class: 'ts-pw-meter' }, strength.root), label),
        el(
          'p',
          { class: 'ts-k-hint ts-pw-verdict-hint' },
          'Score and crack time are both measured against the attack model below — change it to see the other answer.',
        ),
        figures,
        spoken,
        panel({ title: 'Attack model', icon: 'bolt' }, ratePicker, rateNote),
        panel({ title: 'What it is made of', icon: 'columns' }, mix),
        panel({ title: 'Weaknesses', icon: 'shield' }, weaknesses),
        panel({ title: 'Suggestions', icon: 'sparkle' }, suggestions),
      ),
    )

    run()
  },
}

export default tool
