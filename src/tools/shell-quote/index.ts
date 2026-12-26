import {
  actions,
  button,
  copyButton,
  chips,
  field,
  note,
  outputBlock,
  panel,
  segmented,
  stat,
  stats,
  textarea,
  toolLayout,
} from '../../core/components'
import { el } from '../../core/dom'
import type { Tool } from '../../core/types'
import { analyse, MAX_INPUT, quoteWord, QUOTE_STYLES, type QuoteStyle, type ShellAnalysis } from './shell'

/** One-click examples, each showing a shape the splitter has to get right. */
const EXAMPLES: { label: string; value: string; title: string }[] = [
  { label: 'git commit -m …', value: `git commit -m "fix: don't break"`, title: 'A double-quoted argument holding an apostrophe' },
  { label: 'file with spaces', value: 'cp ~/Downloads/my file.pdf .', title: 'A path with spaces, plus a tilde a shell would expand' },
  { label: 'grep pattern', value: "grep -rn 'TODO: fix' src", title: 'A single-quoted pattern' },
  { label: 'literal $HOME', value: `echo '$HOME' "$PATH"`, title: 'Quoted variables, which a shell leaves alone' },
  { label: 'empty argument', value: 'rm -f "" done.txt', title: 'An empty argument, which unquoted would vanish' },
  { label: 'glob', value: 'ls src/**/*.ts', title: 'A pattern a shell would expand and quoting will not' },
]

/** Rendering every row of a huge paste is what makes a tool feel stuck. */
const ROW_LIMIT = 200

const STYLE_LABELS: Record<QuoteStyle, string> = {
  single: 'Single-quoted',
  double: 'Double-quoted',
  escape: 'Backslash-escaped',
}

const tool: Tool = {
  slug: 'shell-quote',
  name: 'Shell Quoting Helper',
  description: 'Quote arguments for a POSIX shell, or split a command line into words.',
  category: 'Text',
  icon: 'code',
  keywords: ['shell', 'bash', 'zsh', 'quote', 'escape', 'argv', 'command', 'argument'],
  render(root) {
    let style: QuoteStyle = 'single'
    let current: ShellAnalysis | null = null

    const input = textarea({
      rows: 4,
      mono: true,
      value: `git commit -m "fix: don't break"`,
      onInput: () => run(),
    })
    input.id = 'ts-shell-input'
    input.setAttribute('autocomplete', 'off')
    input.setAttribute('aria-describedby', 'ts-shell-hint')

    const hint = el(
      'p',
      { class: 'ts-k-hint', id: 'ts-shell-hint' },
      'Quotes and backslashes are read the way a shell reads them, then every word is quoted so it survives a round trip. Nothing is run and nothing leaves the browser.',
    )

    const error = note('', 'danger')
    error.hidden = true
    error.setAttribute('role', 'alert')

    const styleRow = segmented({
      label: 'Quoting style',
      value: style,
      items: QUOTE_STYLES.map((item) => ({ value: item.value, label: item.label, hint: item.hint })),
      onChange: (value) => {
        style = value as QuoteStyle
        run()
      },
    })

    const output = outputBlock('', { label: STYLE_LABELS[style], copy: () => current?.output ?? '' })
    output.classList.add('ts-shell-block')

    const figures = stats()
    figures.classList.add('ts-shell-block')

    const wordList = el('div', { class: 'ts-k-kvlist ts-shell-words' })
    const wordMeta = el('p', { class: 'ts-k-hint' })
    wordMeta.hidden = true
    const wordsPanel = panel({ title: 'Word by word', icon: 'layers' }, wordList, wordMeta)
    wordsPanel.classList.add('ts-shell-block')

    const syntaxList = el('ul', { class: 'ts-shell-syntax' })
    const syntaxEmpty = el('p', { class: 'ts-k-hint' }, 'No shell syntax here — every word is a plain argument.')
    syntaxEmpty.hidden = true
    const syntaxPanel = panel({ title: 'Shell syntax kept as text', icon: 'info' }, syntaxList, syntaxEmpty)
    syntaxPanel.classList.add('ts-shell-block')

    const clear = button('Clear', {
      icon: 'eraser',
      variant: 'ghost',
      onClick: () => {
        input.value = ''
        run()
        input.focus()
      },
    })

    const firstRun = note(
      'Paste a command line above, or pick an example. It is split into words the way a shell does, and each word is quoted so it survives.',
    )
    firstRun.classList.add('ts-shell-firstrun')

    // The panels carry the answer visually; this line is the only thing a
    // screen reader hears, so a keystroke is not announced twice over.
    const srStatus = el('p', { class: 'ts-shell-sr', role: 'status', 'aria-live': 'polite' })

    function hideResults() {
      output.hidden = true
      figures.hidden = true
      wordsPanel.hidden = true
      syntaxPanel.hidden = true
      firstRun.hidden = false
      wordList.replaceChildren()
      syntaxList.replaceChildren()
    }

    function wordRow(word: string, index: number) {
      const quoted = quoteWord(word, style)
      const copy = copyButton(quoted, { label: 'Copy', size: 'sm' })
      copy.setAttribute('aria-label', `Copy word ${index + 1} quoted`)
      return el(
        'div',
        { class: 'ts-k-kv ts-shell-word' },
        el('span', { class: 'ts-shell-word__index' }, `#${index + 1}`),
        el('span', { class: 'ts-shell-word__plain ts-k-mono' }, word === '' ? '(empty)' : word),
        el(
          'span',
          { class: 'ts-shell-word__quoted ts-k-mono' },
          el('span', { class: 'ts-shell-word__arrow', 'aria-hidden': 'true' }, '→ '),
          quoted,
        ),
        copy,
      )
    }

    function renderWords(words: string[]) {
      const shown = words.slice(0, ROW_LIMIT)
      wordList.replaceChildren(...shown.map((word, index) => wordRow(word, index)))
      if (words.length > shown.length) {
        wordMeta.textContent = `Showing the first ${shown.length} of ${words.length.toLocaleString('en-US')} words — the full command line is in the result above.`
        wordMeta.hidden = false
      } else {
        wordMeta.hidden = true
      }
    }

    function renderSyntax(result: ShellAnalysis) {
      syntaxList.replaceChildren(
        ...result.syntax.map((finding) =>
          el(
            'li',
            { class: 'ts-shell-syntax__row' },
            el('code', { class: 'ts-shell-syntax__text' }, finding.count > 1 ? `${finding.text} ×${finding.count}` : finding.text),
            el('span', { class: 'ts-shell-syntax__note' }, finding.note),
          ),
        ),
      )
      syntaxList.hidden = result.syntax.length === 0
      syntaxEmpty.hidden = result.syntax.length !== 0
    }

    function run() {
      try {
        current = analyse(input.value, style, { strict: true })
      } catch (err) {
        // Keep the last good result off the screen: it no longer matches the input.
        current = null
        hideResults()
        error.textContent = err instanceof Error ? err.message : 'Could not read that command line.'
        error.hidden = false
        srStatus.textContent = 'That command line could not be read.'
        return
      }

      const result = current
      error.hidden = true
      if (result.words.length === 0) {
        hideResults()
        firstRun.hidden = input.value.trim() !== ''
        srStatus.textContent = 'No words yet — the command line is empty.'
        return
      }

      firstRun.hidden = true
      output.setValue(result.output)
      output.setLabel(STYLE_LABELS[style])
      output.setMeta(`${result.words.length} word${result.words.length === 1 ? '' : 's'}`)
      output.hidden = false

      figures.replaceChildren(
        stat({ label: 'Words', value: String(result.words.length) }),
        stat({ label: 'Need quoting', value: String(result.unsafe.length), hint: 'Would split or expand if bare' }),
        stat({ label: 'Longest word', value: `${result.longest} chars` }),
        stat({
          label: 'Round trip',
          value: result.roundTrip.ok ? 'exact' : `${result.roundTrip.failures.length} off`,
          hint: result.roundTrip.ok ? 'Every word re-splits unchanged' : 'A word does not survive quoting',
        }),
      )
      figures.hidden = false

      renderWords(result.words)
      renderSyntax(result)
      wordsPanel.hidden = false
      syntaxPanel.hidden = false

      const syntaxLine = result.syntax.length
        ? ` ${result.syntax.length} piece${result.syntax.length === 1 ? '' : 's'} of shell syntax stays as text.`
        : ''
      srStatus.textContent = `${result.words.length} word${result.words.length === 1 ? '' : 's'}, ${result.unsafe.length} need quoting. Result: ${result.output}.${syntaxLine}`
    }

    root.append(
      toolLayout(
        { wide: true },
        panel(
          { title: 'Your command', icon: 'code' },
          actions(field(input, { label: 'Command line', forId: input.id, grow: true }), clear),
          hint,
          chips(
            EXAMPLES.map((example) => ({
              label: example.label,
              title: example.title,
              onClick: () => {
                input.value = example.value
                run()
                input.focus()
              },
            })),
          ),
          styleRow,
          error,
        ),
        firstRun,
        output,
        figures,
        wordsPanel,
        syntaxPanel,
        note(
          `Quoting changes how the words are spelled, not what they mean. A word made only of letters, digits and @%_-+=:,./ is left bare; anything else is quoted. Pastes over ${MAX_INPUT.toLocaleString('en-US')} characters are refused so the page stays responsive.`,
        ),
        srStatus,
      ),
    )

    run()
  },
}

export default tool
