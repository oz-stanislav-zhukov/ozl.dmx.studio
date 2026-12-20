'use strict'

const { randomUUID } = require('node:crypto')
const { NY27_ORIGIN } = require('./ny27.cjs')

const base = '/api/studio/v1'
const maxReply = 2 ** 20
const pieceSize = 8000 // The site in front of the service refuses larger requests.

class RemoteError extends Error {
  constructor(code, details = {}) { super(code); this.code = code; this.details = details }
}

// The origin is fixed in the app; only tests pass another one.
function createAccountRemote({ origin = NY27_ORIGIN, request = fetch } = {}) {
  async function send(method, path, body, token) {
    let response, text
    try {
      response = await request(origin + base + path, {
        method, redirect: 'error', cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(['/live', '/panel', '/light'].includes(path) ? 8000 : 45_000),
        headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}),
          ...(token ? { Authorization: 'Bearer ' + token } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      })
      text = await response.text()
    } catch { throw new RemoteError('offline') }
    let value
    try { value = text.length <= maxReply ? JSON.parse(text) : undefined } catch { value = undefined }
    if (!value || typeof value !== 'object') throw new RemoteError(response.status === 413 ? 'too-large' : 'server')
    if (!response.ok) throw new RemoteError(typeof value.error === 'string' ? value.error : 'server', value)
    return value
  }
  return async function call(method, path, body, token) {
    if (!token || !body || JSON.stringify(body).length <= pieceSize) return send(method, path, body, token)
    const text = Buffer.from(JSON.stringify(body)).toString('base64url'), id = randomUUID()
    const total = Math.ceil(text.length / pieceSize)
    let next = 0
    const worker = async () => {
      while (next < total) {
        const index = next++
        await send('POST', '/parts', { id, index, total, piece: text.slice(index * pieceSize, (index + 1) * pieceSize) }, token)
      }
    }
    await Promise.all(Array.from({ length: 6 }, worker))
    return send(method, path, { parts: id }, token)
  }
}

module.exports = { createAccountRemote, RemoteError }
