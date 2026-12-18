export function ordersFixture() {
  const id = n => '12345678-1234-4123-8123-00000000000' + n
  const row = (suffix, status, title, artist, name, revision = 1) => ({
    id: id(suffix), status, title, artist, name, revision,
    createdAt: Date.UTC(2026, 11, 18, 3, 5, Number(suffix)),
  })
  const rows = [
    row(5, 'canceled', 'An Earlier Removed Request', 'Creator C', 'Listener Five'),
    row(4, 'played', 'An Earlier Played Request', 'Creator P', 'Listener Four', 2),
    row(3, 'queued', 'Night Drive', 'Northlight', 'Listener Three', 1),
    row(2, 'queued', 'Light Between Stars (Extended Mix)', 'Mira Rose', 'Listener Two', 1),
    row(1, 'queued', 'Night Drive', 'Northlight', '<img src="https://test.invalid/private">Listener One', 2),
  ]
  const calls = { reads: 0, writes: [], keyReads: 0, liveWrites: 0, status: 0, inFlight: 0, peakReads: 0 }
  const state = { code: 'not-configured', mutation: null, hold: null }
  const failure = code => ({ ok: false, code })
  const success = value => ({ ok: true, value })
  let hidden = false
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms))

  localStorage.setItem('ozldmx.appearance.migrated', '0.5.2-ny27')
  const theme = new URL(location.href).searchParams.get('theme') || 'ny27'
  const lang = new URL(location.href).searchParams.get('lang') || 'ru'
  localStorage.setItem('ozldmx.appearance', JSON.stringify({ lang, theme, reduceMotion: theme === 'light' }))
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => hidden ? 'hidden' : 'visible' })

  window.__ordersFixture = {
    id, state, calls, rows,
    visible(visible) {
      hidden = !visible
      document.dispatchEvent(new Event('visibilitychange'))
    },
    allowMutation() { state.hold?.(); state.hold = null },
  }
  if (new URL(location.href).searchParams.get('browser') === '1') return

  window.ozlNy27AdminKey = {
    async get() {
      calls.keyReads++
      return { available: true, saved: state.code !== 'not-configured', code: 'idle' }
    },
    async save() { throw Error('Never send a key from orders UI') },
    async clear() { throw Error('Unexpected key removal') },
  }
  window.ozlNy27NowPlaying = {
    async get() { return { accepted: true, report: { configured: false, enabled: false, state: 'not-configured' } } },
    async set() { calls.liveWrites++; throw Error('Unexpected now-playing change') },
  }
  window.ozlNy27Orders = {
    async status() {
      calls.status++
      return state.code ? failure(state.code) : success({ authenticated: true })
    },
    async list() {
      calls.reads++
      calls.inFlight++
      calls.peakReads = Math.max(calls.peakReads, calls.inFlight)
      await delay(130)
      calls.inFlight--
      return state.code ? failure(state.code) : success({ requests: structuredClone(rows) })
    },
    async setStatus(input) {
      calls.writes.push(structuredClone(input))
      if (state.code) return failure(state.code)
      if (state.mutation === 'held') await new Promise(resolve => { state.hold = resolve })
      const index = rows.findIndex(row => row.id === input.id)
      const current = rows[index]
      if (!current) return failure('not-found')
      if (state.mutation === 'conflict') {
        state.mutation = null
        rows[index] = { ...current, revision: current.revision + 1 }
        return failure('stale')
      }
      if (current.revision !== input.revision) return failure('stale')
      if (current.status === 'queued' ? !['played', 'canceled'].includes(input.status) : input.status !== 'queued') {
        return failure('transition')
      }
      const request = { ...current, status: input.status, revision: input.revision + 1 }
      rows[index] = request
      if (state.mutation === 'ambiguous') {
        state.mutation = null
        return failure('unknown-outcome')
      }
      state.mutation = null
      return success({ request: structuredClone(request) })
    },
  }
}
