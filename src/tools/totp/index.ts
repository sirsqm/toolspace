import {
  actions,
  badge,
  button,
  copyButton,
  field,
  grid,
  note,
  outputBlock,
  panel,
  select,
  textField,
  toolLayout,
} from '../../core/components'
import { el } from '../../core/dom'
import type { Tool } from '../../core/types'
import {
  base32Decode,
  describeSecret,
  formatCode,
  generateTotp,
  hotp,
  normalizeBase32,
  otpauthUri,
  TotpError,
  type TotpAlgorithm,
} from './totp'

const DEMO_SECRET = 'JBSWY3DPEHPK3PXP'

const tool: Tool = {
  slug: 'totp',
  name: 'TOTP / HOTP Generator',
  description: 'Generate time-based and counter-based one-time codes from a Base32 secret.',
  category: 'Security',
  keywords: ['totp', 'hotp', 'otp', '2fa', 'mfa', 'authenticator', 'rfc6238', 'base32', 'one-time'],
  render(root) {
    const secret = textField({
      placeholder: DEMO_SECRET,
      mono: true,
      spellcheck: false,
      onInput: () => refresh(),
    })
    secret.id = 'ts-otp-secret'
    secret.autocomplete = 'off'
    secret.setAttribute('autocapitalize', 'off')
    secret.setAttribute('autocorrect', 'off')

    const digits = select({
      options: [6, 7, 8].map((value) => ({ value: String(value), label: `${value} digits` })),
      value: '6',
      onChange: () => refresh(),
    })
    digits.id = 'ts-otp-digits'

    const period = select({
      options: [30, 60].map((value) => ({ value: String(value), label: `${value} seconds` })),
      value: '30',
      onChange: () => refresh(),
    })
    period.id = 'ts-otp-period'

    const algorithm = select({
      options: ['SHA-1', 'SHA-256', 'SHA-512'].map((value) => ({ value, label: value })),
      value: 'SHA-1',
      onChange: () => refresh(),
    })
    algorithm.id = 'ts-otp-algorithm'

    const secretMeta = el('span', { class: 'ts-otp-secretmeta' })

    const code = el('code', { class: 'ts-otp-code' }, '--- ---')
    const progressFill = el('div', { class: 'ts-otp-progress-inner' })
    const progress = el(
      'div',
      {
        class: 'ts-otp-progress',
        role: 'progressbar',
        'aria-label': 'Time left in this code',
        'aria-valuemin': 0,
        'aria-valuemax': 100,
        'aria-valuenow': 100,
      },
      progressFill,
    )
    const remaining = badge('—')

    const error = note('', 'danger')
    const errorHint = el('p', { class: 'ts-k-hint' })
    const errorBox = el('div', { class: 'ts-otp-error' }, error, errorHint)
    errorBox.hidden = true

    const firstRun = panel(
      { title: 'Start here', icon: 'sparkle' },
      el(
        'p',
        { class: 'ts-k-hint' },
        'Paste the Base32 setup key your authenticator app shows — it is usually 16 to 32 letters. This page turns it into the code for the current moment.',
      ),
      actions(
        button('Use a demo secret', {
          icon: 'play',
          onClick: () => {
            secret.value = DEMO_SECRET
            secret.focus()
            refresh()
          },
        }),
      ),
    )

    const copyCode = copyButton(() => currentCode, { label: 'Copy code' })
    copyCode.disabled = true

    const srStatus = el('p', { class: 'ts-otp-sr', role: 'status', 'aria-live': 'polite' })

    const counter = textField({ value: '0', mono: true, onInput: () => void updateHotp() })
    counter.id = 'ts-otp-counter'
    counter.inputMode = 'numeric'
    counter.autocomplete = 'off'

    let hotpCode = ''
    const hotpOut = outputBlock('—', { label: 'HOTP code', copy: () => hotpCode })
    const hotpCopy = hotpOut.querySelector('button')
    if (hotpCopy) hotpCopy.disabled = true
    const hotpError = note('', 'danger')
    hotpError.hidden = true

    const account = textField({ placeholder: 'me@example.com', onInput: () => paintUri() })
    account.id = 'ts-otp-account'
    account.autocomplete = 'off'
    const issuer = textField({ placeholder: 'Example', onInput: () => paintUri() })
    issuer.id = 'ts-otp-issuer'
    issuer.autocomplete = 'off'

    let uri = ''
    const uriOut = outputBlock('', { label: 'otpauth:// URI', copy: () => uri })
    const uriCopy = uriOut.querySelector('button')
    if (uriCopy) uriCopy.disabled = true
    uriOut.hidden = true

    let timer: number | undefined
    let currentCode = ''
    let lastSignature = ''
    let lastCounter = -1
    let request = 0
    let announced = ''
    let uriSignature = ''

    function options() {
      return {
        digits: Number(digits.value),
        step: Number(period.value),
        algorithm: algorithm.value as TotpAlgorithm,
      }
    }

    function setCountdown(now: number, total: number) {
      const seconds = Math.floor(now / 1000)
      const left = total - (seconds % total)
      const percent = Math.round((left / total) * 100)
      progressFill.style.width = `${percent}%`
      progress.setAttribute('aria-valuenow', String(percent))
      progress.setAttribute('aria-valuetext', `${left} of ${total} seconds left`)
      remaining.textContent = `${left}s left`
      remaining.className = `ts-k-badge ts-k-badge--${left > 5 ? 'ok' : 'warn'}`
    }

    function clearCode() {
      currentCode = ''
      lastSignature = ''
      lastCounter = -1
      code.textContent = '--- ---'
      progressFill.style.width = '0%'
      progress.setAttribute('aria-valuenow', '0')
      progress.setAttribute('aria-valuetext', 'No code yet')
      remaining.textContent = '—'
      remaining.className = 'ts-k-badge ts-k-badge--neutral'
      copyCode.disabled = true
      uri = ''
      uriOut.setValue('')
      uriOut.hidden = true
      if (uriCopy) uriCopy.disabled = true
      uriSignature = ''
    }

    function showError(message: string, hint: string) {
      error.textContent = message
      errorHint.textContent = hint
      errorBox.hidden = false
      secretMeta.textContent = ''
      secretMeta.className = 'ts-otp-secretmeta'
    }

    function paintUri() {
      const next = `${normalizeBase32(secret.value)}|${account.value.trim()}|${issuer.value.trim()}|${digits.value}|${period.value}|${algorithm.value}`
      if (next === uriSignature) return
      uriSignature = next
      try {
        // The secret must actually decode before it is worth handing out a URI.
        base32Decode(secret.value)
        uri = otpauthUri(secret.value, account.value.trim(), issuer.value.trim(), options())
        uriOut.setValue(uri)
        uriOut.hidden = false
        uriOut.setMeta(issuer.value.trim())
        if (uriCopy) uriCopy.disabled = false
      } catch {
        uri = ''
        uriOut.setValue('')
        uriOut.hidden = true
        if (uriCopy) uriCopy.disabled = true
      }
    }

    async function tick(force = false) {
      const raw = secret.value.trim()
      if (!raw) {
        firstRun.hidden = false
        clearCode()
        errorBox.hidden = true
        secretMeta.textContent = ''
        announced = ''
        srStatus.textContent = 'Waiting for a secret.'
        return
      }

      const opts = options()
      let bytes: number
      let bits: number
      let weak: boolean
      try {
        const info = describeSecret(raw)
        bytes = info.bytes
        bits = info.bits
        weak = info.weak
      } catch (err) {
        firstRun.hidden = true
        clearCode()
        const message = err instanceof TotpError ? err.message : 'That secret could not be read.'
        showError(message, 'Check the key and paste it again — the setup key, not the six-digit code.')
        srStatus.textContent = message
        return
      }

      firstRun.hidden = true
      errorBox.hidden = true
      secretMeta.textContent = `${bytes} bytes · ${bits} bits`
      secretMeta.className = weak ? 'ts-otp-secretmeta is-warn' : 'ts-otp-secretmeta'
      secretMeta.title = weak ? 'Shorter than the 128 bits RFC 4226 recommends. Some services still issue short keys.' : ''
      paintUri()

      const now = Date.now()
      const signature = `${normalizeBase32(raw)}|${opts.digits}|${opts.step}|${opts.algorithm}`
      const counterValue = Math.floor(Math.floor(now / 1000) / opts.step)
      if (!force && signature === lastSignature && counterValue === lastCounter) {
        setCountdown(now, opts.step)
        return
      }

      const mine = ++request
      try {
        const result = await generateTotp(raw, { ...opts, timestamp: now })
        if (mine !== request) return
        lastSignature = signature
        lastCounter = result.counter
        currentCode = result.code
        code.textContent = formatCode(result.code)
        copyCode.disabled = false
        setCountdown(now, result.period)
        if (result.code !== announced) {
          announced = result.code
          srStatus.textContent = `New code ${formatCode(result.code)}, ${result.secondsRemaining} seconds left.`
        }
      } catch (err) {
        if (mine !== request) return
        clearCode()
        const message = err instanceof TotpError ? err.message : 'That code could not be generated.'
        showError(message, 'Check the secret, digits and period above.')
        srStatus.textContent = message
      }
    }

    async function updateHotp() {
      const raw = counter.value.trim()
      let key: Uint8Array
      try {
        key = base32Decode(secret.value)
      } catch {
        // The Secret panel already explains a bad secret; keep this panel quiet.
        hotpCode = ''
        hotpOut.setValue('—')
        hotpOut.setMeta('')
        if (hotpCopy) hotpCopy.disabled = true
        hotpError.hidden = true
        return
      }

      const fail = (message: string) => {
        hotpCode = ''
        hotpOut.setValue('—')
        hotpOut.setMeta('')
        if (hotpCopy) hotpCopy.disabled = true
        hotpError.textContent = message
        hotpError.hidden = false
      }

      if (!raw) return fail('Enter a counter: 0 for the first code, 1 for the next, and so on.')
      if (!/^\d+$/.test(raw)) return fail('Use a whole number of 0 or more — no minus sign, decimal point or exponent.')
      const value = Number(raw)
      if (!Number.isSafeInteger(value)) return fail('That counter is too large. The largest exact value is 9007199254740991.')

      try {
        const opts = options()
        const next = await hotp(key, value, opts.digits, opts.algorithm)
        hotpError.hidden = true
        hotpCode = next
        hotpOut.setValue(formatCode(next))
        hotpOut.setMeta(`${opts.digits} digits`)
        if (hotpCopy) hotpCopy.disabled = false
        srStatus.textContent = `HOTP code ${formatCode(next)} for counter ${value}.`
      } catch (err) {
        fail(err instanceof TotpError ? err.message : 'That code could not be generated.')
      }
    }

    function refresh() {
      void tick(true)
      void updateHotp()
    }

    function incrementCounter() {
      const value = Number(counter.value)
      if (!Number.isSafeInteger(value) || value < 0) {
        counter.focus()
        return
      }
      counter.value = String(value + 1)
      void updateHotp()
    }

    const secretField = field(secret, {
      label: 'Base32 secret',
      forId: 'ts-otp-secret',
      hint: 'A–Z and 2–7. Spaces, dashes and “=” padding are ignored.',
    })
    const secretHint = secretField.querySelector('.ts-k-hint')
    if (secretHint) {
      secretHint.id = 'ts-otp-secret-hint'
      secret.setAttribute('aria-describedby', 'ts-otp-secret-hint')
    }

    const counterField = field(counter, {
      label: 'Counter',
      forId: 'ts-otp-counter',
      hint: 'HOTP codes count up from 0 instead of following the clock.',
    })
    const counterHint = counterField.querySelector('.ts-k-hint')
    if (counterHint) {
      counterHint.id = 'ts-otp-counter-hint'
      counter.setAttribute('aria-describedby', 'ts-otp-counter-hint')
    }

    root.append(
      toolLayout(
        { wide: true },
        panel(
          { title: 'Secret', icon: 'key' },
          secretField,
          secretMeta,
          grid(
            150,
            field(digits, { label: 'Digits', forId: 'ts-otp-digits' }),
            field(period, { label: 'Period', forId: 'ts-otp-period' }),
            field(algorithm, { label: 'Algorithm', forId: 'ts-otp-algorithm' }),
          ),
          errorBox,
        ),
        firstRun,
        panel(
          { title: 'Time-based code', icon: 'clock' },
          el('div', { class: 'ts-otp-card' }, code, progress),
          actions(remaining, copyCode),
        ),
        panel(
          { title: 'Counter-based (HOTP)', icon: 'hash' },
          counterField,
          actions(button('Counter + 1', { icon: 'plus', size: 'sm', onClick: incrementCounter })),
          hotpOut,
          hotpError,
        ),
        panel(
          { title: 'Provisioning', icon: 'external' },
          el('p', { class: 'ts-k-hint' }, 'Add a name to get an otpauth:// URI you can import into another authenticator app.'),
          grid(220, field(account, { label: 'Account', forId: 'ts-otp-account' }), field(issuer, { label: 'Issuer', forId: 'ts-otp-issuer' })),
          uriOut,
        ),
        srStatus,
      ),
    )

    refresh()
    timer = window.setInterval(() => {
      // The shell swaps the tool section on navigation without a page unload,
      // so stop once this copy has been detached instead of ticking forever.
      if (!root.isConnected) {
        if (timer !== undefined) window.clearInterval(timer)
        timer = undefined
        return
      }
      void tick()
    }, 1000)
    window.addEventListener(
      'beforeunload',
      () => {
        if (timer !== undefined) window.clearInterval(timer)
      },
      { once: true },
    )
  },
}

export default tool
