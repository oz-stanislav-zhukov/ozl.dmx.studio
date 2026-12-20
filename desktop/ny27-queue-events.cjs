'use strict'

// Listens to NY27's public queue feed (GET /api/requests/events, SSE) and
// calls `changed` when the site says the queue snapshot is stale. The feed
// carries no names, titles or ids; the Studio rereads the admin list itself.
const https = require('node:https')
const { NY27_ORIGIN } = require('./ny27.cjs')

const eventsPath = '/api/requests/events'
const idleMs = 45_000 // the server sends a heartbeat every 15 s
const maxLineBytes = 4096

function createNy27QueueEvents(changed, { origin = NY27_ORIGIN, request = https.request, tracks = () => {} } = {}) {
  let wanted = false, req, retry, idle, delay = 2000, debounce, trackTimer

  function notify() {
    clearTimeout(debounce)
    debounce = setTimeout(() => { if (wanted) changed() }, 250)
  }

  function drop() {
    clearTimeout(idle)
    const current = req
    req = undefined
    current?.destroy()
  }

  function again() {
    drop()
    clearTimeout(retry)
    if (!wanted) return
    retry = setTimeout(connect, delay)
    delay = Math.min(delay * 2, 60_000)
  }

  function arm() {
    clearTimeout(idle)
    idle = setTimeout(again, idleMs)
  }

  function connect() {
    if (!wanted || req) return
    const current = request(origin + eventsPath, {
      method: 'GET', agent: false, rejectUnauthorized: true, maxHeaderSize: 16 << 10,
      headers: { Accept: 'text/event-stream', 'Cache-Control': 'no-cache' },
    }, response => {
      if (req !== current) { response.destroy(); return }
      const type = String(response.headers['content-type'] || '').split(';')[0].trim().toLowerCase()
      if (response.statusCode !== 200 || type !== 'text/event-stream') {
        response.resume()
        again()
        return
      }
      delay = 2000
      arm()
      notify() // a new or restored subscription means "read the full snapshot"
      let buffer = '', event = ''
      response.setEncoding('utf8')
      response.on('data', chunk => {
        arm()
        buffer += chunk
        let end
        while ((end = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, end).replace(/\r$/, '')
          buffer = buffer.slice(end + 1)
          if (line === '') {
            if (event === 'queue') notify()
            else if (event === 'track' && !trackTimer) {
              trackTimer = setTimeout(() => { trackTimer = undefined; if (wanted) tracks() }, 200)
            }
            event = ''
          } else if (line.startsWith('event:')) {
            event = line.slice(6).trim()
          }
        }
        if (buffer.length > maxLineBytes) again()
      })
      response.on('end', () => { if (req === current) again() })
      response.on('error', () => { if (req === current) again() })
    })
    req = current
    current.on('error', () => { if (req === current) again() })
    current.end()
  }

  return {
    watch(on) {
      wanted = on === true
      if (wanted) connect()
      else { clearTimeout(retry); clearTimeout(debounce); drop() }
    },
    close() { wanted = false; clearTimeout(retry); clearTimeout(debounce); drop() },
  }
}

module.exports = { createNy27QueueEvents }
