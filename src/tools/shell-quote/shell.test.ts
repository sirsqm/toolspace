import { describe, expect, it } from 'vitest'
import {
  analyse,
  doubleQuote,
  escape,
  findShellSyntax,
  isSafe,
  MAX_INPUT,
  QUOTE_STYLES,
  quote,
  quoteAll,
  quoteWord,
  ShellError,
  splitWords,
  summariseSyntax,
  verifyRoundTrip,
} from './shell'

/** Words that break naive quoting: quotes, spaces, punctuation and unicode. */
const TRICKY = ["don't", 'a b', 'a"b', 'line\nbreak', '$HOME', 'back\\slash', '*', '', 'héllo', '😀', 'a;b', '#start', '~x']

describe('isSafe', () => {
  it('accepts ordinary words', () => {
    expect(isSafe('hello')).toBe(true)
    expect(isSafe('a-b_c.txt')).toBe(true)
    expect(isSafe('key=value')).toBe(true)
    expect(isSafe('/usr/local/bin')).toBe(true)
    expect(isSafe('v1.2.3')).toBe(true)
  })

  it('rejects anything needing quotes', () => {
    expect(isSafe('')).toBe(false)
    expect(isSafe('two words')).toBe(false)
    expect(isSafe('it$var')).toBe(false)
    expect(isSafe('a|b')).toBe(false)
    expect(isSafe("don't")).toBe(false)
  })

  it('rejects the shell metacharacters that change meaning', () => {
    for (const word of ['*', '?', '~', '#', 'a&b', 'a>b', 'a<b', '(x)', '[]', 'a`b`', 'a\tb', 'a\nb', 'é']) {
      expect(isSafe(word), word).toBe(false)
    }
  })
})

describe('quote', () => {
  it('leaves safe words alone', () => {
    expect(quote('hello')).toBe('hello')
    expect(quote('--flag=1')).toBe('--flag=1')
  })

  it('quotes an empty string', () => {
    expect(quote('')).toBe("''")
  })

  it('wraps unsafe words in single quotes', () => {
    expect(quote('two words')).toBe("'two words'")
    expect(quote('a$b')).toBe("'a$b'")
  })

  it('handles an embedded single quote', () => {
    expect(quote("don't")).toBe("'don'\\''t'")
  })

  it('keeps a newline inside the quotes rather than continuing the line', () => {
    expect(quote('a\nb')).toBe("'a\nb'")
  })

  it('produces something a shell would read back as one word', () => {
    for (const word of TRICKY) {
      expect(splitWords(quote(word), { strict: true }), word).toEqual([word])
    }
  })
})

describe('quoteAll', () => {
  it('joins quoted words with spaces', () => {
    expect(quoteAll(['rm', '-rf', 'my dir'])).toBe("rm -rf 'my dir'")
  })

  it('round-trips through splitWords', () => {
    const words = ['git', 'commit', '-m', "fix: don't break", '--author=A B <a@b.c>']
    expect(splitWords(quoteAll(words), { strict: true })).toEqual(words)
  })

  it('uses the requested style', () => {
    expect(quoteAll(['a b'], 'double')).toBe('"a b"')
    expect(quoteAll(['a b'], 'escape')).toBe('a\\ b')
    expect(quoteAll([], 'single')).toBe('')
  })
})

describe('doubleQuote', () => {
  it('escapes what stays special in double quotes', () => {
    expect(doubleQuote('a$b')).toBe('"a\\$b"')
    expect(doubleQuote('a"b')).toBe('"a\\"b"')
    expect(doubleQuote('a\\b')).toBe('"a\\\\b"')
    expect(doubleQuote('a`b`')).toBe('"a\\`b\\`"')
  })

  it('leaves a safe word bare and quotes an empty one', () => {
    expect(doubleQuote('plain')).toBe('plain')
    expect(doubleQuote('')).toBe('""')
  })

  it('round-trips through splitWords', () => {
    for (const word of TRICKY) {
      expect(splitWords(doubleQuote(word), { strict: true }), word).toEqual([word])
    }
  })
})

describe('escape', () => {
  it('escapes only the special characters', () => {
    expect(escape('hello')).toBe('hello')
    expect(escape('a b')).toBe('a\\ b')
    expect(escape('a$b')).toBe('a\\$b')
  })

  it('keeps an empty word safe to read back', () => {
    expect(escape('')).toBe("''")
  })

  it('falls back to quotes for a newline, which a backslash would delete', () => {
    expect(escape('a\nb')).toBe("'a\nb'")
    expect(splitWords(escape('a\nb'))).toEqual(['a\nb'])
  })

  it('keeps a trailing backslash', () => {
    expect(escape('a\\')).toBe('a\\\\')
    expect(splitWords(escape('a\\'))).toEqual(['a\\'])
  })

  it('round-trips through splitWords', () => {
    for (const word of TRICKY) {
      expect(splitWords(escape(word), { strict: true }), word).toEqual([word])
    }
  })
})

describe('quoteWord', () => {
  it('routes to the matching style', () => {
    expect(quoteWord("a b", 'single')).toBe("'a b'")
    expect(quoteWord('a b', 'double')).toBe('"a b"')
    expect(quoteWord('a b', 'escape')).toBe('a\\ b')
    expect(quoteWord('a b')).toBe("'a b'")
  })

  it('exposes every style the UI offers', () => {
    expect(QUOTE_STYLES.map((item) => item.value)).toEqual(['single', 'double', 'escape'])
    expect(QUOTE_STYLES.every((item) => item.label && item.hint)).toBe(true)
  })
})

describe('splitWords', () => {
  it('splits on whitespace', () => {
    expect(splitWords('git status')).toEqual(['git', 'status'])
    expect(splitWords('  a   b\tc  ')).toEqual(['a', 'b', 'c'])
  })

  it('treats CRLF and other line breaks as plain whitespace', () => {
    expect(splitWords('a\r\nb\vc\fd')).toEqual(['a', 'b', 'c', 'd'])
  })

  it('honours single quotes', () => {
    expect(splitWords("echo 'hello world'")).toEqual(['echo', 'hello world'])
    expect(splitWords("echo '$HOME'")).toEqual(['echo', '$HOME'])
    expect(splitWords("echo 'a\\nb'")).toEqual(['echo', 'a\\nb'])
  })

  it('honours double quotes and keeps expansions literal', () => {
    expect(splitWords('echo "hello world"')).toEqual(['echo', 'hello world'])
    expect(splitWords('echo "$HOME"')).toEqual(['echo', '$HOME'])
    expect(splitWords('echo "a\\$b"')).toEqual(['echo', 'a$b'])
    // A backslash before an ordinary character stays: only $ ` " \\ and newline are escapes.
    expect(splitWords('echo "a\\qb"')).toEqual(['echo', 'a\\qb'])
  })

  it('handles backslash escapes', () => {
    expect(splitWords('echo hello\\ world')).toEqual(['echo', 'hello world'])
    expect(splitWords('echo a\\$b')).toEqual(['echo', 'a$b'])
  })

  it('keeps a trailing backslash instead of dropping it', () => {
    expect(splitWords('echo a\\')).toEqual(['echo', 'a\\'])
  })

  it('keeps empty quoted words', () => {
    expect(splitWords("echo '' x")).toEqual(['echo', '', 'x'])
    expect(splitWords('echo ""')).toEqual(['echo', ''])
  })

  it('joins adjacent quoted and bare parts', () => {
    expect(splitWords("a'b'c")).toEqual(['abc'])
    expect(splitWords('a"b"c')).toEqual(['abc'])
    expect(splitWords("'a'\"b\"c")).toEqual(['abc'])
  })

  it('keeps unicode intact', () => {
    expect(splitWords("echo 'héllo wörld' 😀")).toEqual(['echo', 'héllo wörld', '😀'])
  })

  it('returns nothing for blank input', () => {
    expect(splitWords('')).toEqual([])
    expect(splitWords('   ')).toEqual([])
    expect(splitWords('\n\t ')).toEqual([])
  })

  it('keeps an unterminated quote as raw text when not strict', () => {
    expect(splitWords("echo 'unclosed")).toEqual(['echo', "'unclosed"])
    // Raw slice, so the escapes the scanner consumed are still there.
    expect(splitWords('echo "a\\$b')).toEqual(['echo', '"a\\$b'])
  })

  it('names the quote and the position when strict', () => {
    expect(() => splitWords("echo 'unclosed", { strict: true })).toThrow(ShellError)
    try {
      splitWords('echo "abc', { strict: true })
    } catch (err) {
      const error = err as ShellError
      expect(error.message).toContain('Unterminated double quote')
      expect(error.message).toContain('character 6')
      expect(error.message).toContain('closing "')
      expect(error.index).toBe(5)
    }
  })

  it('stays fast on a very large command line', () => {
    const big = Array.from({ length: 20_000 }, (_, index) => `arg${index} 'x y'`).join(' ')
    const words = splitWords(big, { strict: true })
    expect(words.length).toBe(40_000)
    expect(words[1]).toBe('x y')
  })
})

describe('findShellSyntax', () => {
  const kinds = (input: string) => findShellSyntax(input).map((hit) => `${hit.kind}:${hit.text}`)

  it('finds expansions a shell would substitute', () => {
    expect(kinds('echo $HOME')).toEqual(['expansion:$HOME'])
    expect(kinds('echo ${HOME}/x')).toEqual(['expansion:${HOME}'])
    expect(kinds('echo "$HOME"')).toEqual(['expansion:$HOME'])
  })

  it('finds command substitution', () => {
    expect(kinds('echo $(date +%s)')).toEqual(['command:$(date +%s)'])
    expect(kinds('echo `date`')).toEqual(['command:`date`'])
    expect(kinds('echo "$(date)"')).toEqual(['command:$(date)'])
  })

  it('finds globs', () => {
    expect(kinds('ls *.ts')).toEqual(['glob:*'])
    expect(kinds('ls file?.ts')).toEqual(['glob:?'])
    expect(kinds('ls [a-z].ts')).toEqual(['glob:[a-z]'])
  })

  it('finds operators, comments and tildes', () => {
    expect(kinds('a && b | c')).toEqual(['operator:&&', 'operator:|'])
    expect(kinds('a 2>> log')).toEqual(['operator:>>'])
    expect(kinds('# a note')).toEqual(['comment:# a note'])
    expect(kinds('cd ~/code')).toEqual(['tilde:~'])
  })

  it('ignores what quoting already makes literal', () => {
    expect(kinds("echo '$HOME'")).toEqual([])
    expect(kinds("echo '*.ts'")).toEqual([])
    expect(kinds('echo \\$HOME')).toEqual([])
    expect(kinds('echo a;b')).toEqual(['operator:;'])
  })

  it('records the offset of each hit', () => {
    const [hit] = findShellSyntax('ls *.ts')
    expect(hit.index).toBe(3)
  })
})

describe('summariseSyntax', () => {
  it('groups repeats and keeps first-seen order', () => {
    const findings = summariseSyntax(findShellSyntax('ls *.ts && echo $HOME $HOME'))
    expect(findings.map((finding) => [finding.kind, finding.text, finding.count])).toEqual([
      ['glob', '*', 1],
      ['operator', '&&', 1],
      ['expansion', '$HOME', 2],
    ])
  })

  it('gives every finding a plain sentence', () => {
    for (const finding of summariseSyntax(findShellSyntax('ls *.ts; cd ~'))) {
      expect(finding.note.length).toBeGreaterThan(20)
      expect(finding.note).not.toContain('undefined')
    }
  })
})

describe('verifyRoundTrip', () => {
  it('confirms every word survives quoting in each style', () => {
    for (const style of ['single', 'double', 'escape'] as const) {
      const result = verifyRoundTrip(TRICKY, style)
      expect(result.ok, style).toBe(true)
      expect(result.failures).toEqual([])
      expect(result.checked).toBe(TRICKY.length)
    }
  })

  it('checks nothing for an empty list', () => {
    expect(verifyRoundTrip([])).toEqual({ ok: true, checked: 0, failures: [] })
  })
})

describe('analyse', () => {
  it('returns the words, every style and a round-trip check', () => {
    const result = analyse(`cp "my file.pdf" ~/backup`, 'double')
    expect(result.words).toEqual(['cp', 'my file.pdf', '~/backup'])
    expect(result.style).toBe('double')
    expect(result.output).toBe('cp "my file.pdf" "~/backup"')
    expect(result.quoted).toBe("cp 'my file.pdf' '~/backup'")
    expect(result.unsafe).toEqual(['my file.pdf', '~/backup'])
    expect(result.longest).toBe(11)
    expect(result.roundTrip.ok).toBe(true)
    expect(result.syntax.map((finding) => finding.text)).toEqual(['~'])
  })

  it('reports nothing for an empty command line', () => {
    const result = analyse('')
    expect(result.words).toEqual([])
    expect(result.output).toBe('')
    expect(result.roundTrip).toEqual({ ok: true, checked: 0, failures: [] })
    expect(result.syntax).toEqual([])
  })

  it('throws a specific error for an unterminated quote in strict mode', () => {
    expect(() => analyse("echo 'x", 'single', { strict: true })).toThrow(/Unterminated single quote/)
  })

  it('refuses a paste over the limit and says the limit', () => {
    expect(() => analyse('a'.repeat(MAX_INPUT + 1))).toThrow(ShellError)
    expect(() => analyse('a'.repeat(MAX_INPUT + 1))).toThrow(/200,000/)
    expect(analyse('a'.repeat(MAX_INPUT)).words.length).toBe(1)
  })
})
