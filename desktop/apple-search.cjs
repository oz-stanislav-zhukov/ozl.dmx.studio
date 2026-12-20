'use strict'

// Apple's open catalogue search: no developer token and no account. It only
// finds tracks. Adding one to a playlist is the DJ's own click on Apple's site.
const SEARCH = 'https://itunes.apple.com/search'

function createAppleSearch({ rank, country = () => '', fetchImpl = fetch }) {
  let current
  async function read(store, term, signal) {
    const url = SEARCH + '?' + new URLSearchParams({ term, media: 'music', entity: 'song', limit: '25', country: store })
    const response = await fetchImpl(url, { redirect: 'error', credentials: 'omit',
      signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]) })
    if (!response.ok) throw Error([403, 429].includes(response.status) ? 'rate' : 'failed')
    const { results } = await response.json()
    return (Array.isArray(results) ? results : []).flatMap(song => {
      if (song?.kind !== 'song' || !Number.isSafeInteger(song.trackId) || song.trackId < 1 ||
          typeof song.trackName !== 'string' || typeof song.artistName !== 'string') return []
      const secs = song.trackTimeMillis > 0 ? Math.floor(song.trackTimeMillis / 1000) : 0
      const link = store + '/' + song.trackId
      return [{ source: 'apple', title: song.trackName, artist: song.artistName, link, ref: link,
        time: secs ? Math.floor(secs / 60) + ':' + String(secs % 60).padStart(2, '0') : '' }]
    })
  }
  async function search(text) {
    current?.abort()
    if (typeof text !== 'string' || !text.trim() || text.length > 256) return { error: 'failed' }
    const own = current = new AbortController()
    try {
      const home = String(country()).toLowerCase()
      const stores = [...new Set([/^[a-z]{2}$/.test(home) ? home : 'us', 'us'])]
      for (const store of stores) {
        // A country without Apple Music answers with an error, the US shop is asked then.
        const rows = await read(store, text.trim(), own.signal).catch(error => {
          if (own.signal.aborted || error.message === 'rate' || store === stores.at(-1)) throw error
          return []
        })
        if (rows.length) return { rows: rank(rows, text) }
      }
      return { rows: [] }
    } catch (error) {
      return { error: error.message === 'rate' ? 'rate' : 'failed' }
    } finally {
      if (current === own) current = undefined
    }
  }
  return { search, cancel: () => current?.abort() }
}

module.exports = { createAppleSearch }
