'use strict'

const nowPlayingChannel = 'ozl.ny27.now-playing/v1 '
const historyChannel = 'ozl.ny27.history/v1 '
const states = new Set(['not-configured', 'disabled', 'waiting', 'active', 'unavailable', 'rejected', 'settings-error'])

function parseReply(line, id, channel) {
  if (typeof line !== 'string' || line.length > 320 || !line.startsWith(channel)) return
  try {
    const r = JSON.parse(line.slice(channel.length))
    const s = r.report
    if (Object.keys(r).length !== 3 || r.id !== id || typeof r.accepted !== 'boolean' ||
        !s || Object.keys(s).length !== 3 || typeof s.configured !== 'boolean' ||
        typeof s.enabled !== 'boolean' || !states.has(s.state)) return
    return { accepted: r.accepted, report: { configured: s.configured, enabled: s.enabled, state: s.state } }
  } catch {}
}

// Only the already-owned local child process can respond to this pipe. A get
// coalesces with any current request; there is at most one outstanding set.
function createControlRPC(input, lines, channel) {
  let pending, serial = 0, ended = false
  const finish = (reply, error) => {
    if (!pending) return
    const job = pending
    pending = undefined
    clearTimeout(job.timer)
    if (error) job.reject(error)
    else job.resolve(reply)
  }
  const onLine = line => {
    if (!pending) return
    const value = parseReply(line, pending.id, channel)
    if (value) finish(value)
  }
  lines.on('line', onLine)
  function request(op, enabled) {
    if (ended) return Promise.reject(Error('Local publisher control is unavailable.'))
    if (pending) {
      if (op === 'get') return pending.promise
      // A get in flight must not swallow an explicit user change. Await it
      // and then ensure no second set is already in progress.
      return pending.promise.catch(() => {}).then(() => {
        if (pending) throw Error('Local publisher control is busy.')
        return request(op, enabled)
      })
    }
    serial = serial % 2147483647 + 1
    const id = serial
    let resolve, reject
    const promise = new Promise((yes, no) => { resolve = yes; reject = no })
    const timer = setTimeout(() => finish(undefined, Error('Local publisher control timed out.')), 3000)
    pending = { id, resolve, reject, promise, timer }
    const wire = { id, op, ...(op === 'set' ? { enabled } : {}) }
    try {
      input.write(channel + JSON.stringify(wire) + '\n', err => {
        if (err && pending?.id === id) finish(undefined, Error('Local publisher control is unavailable.'))
      })
    } catch {
      finish(undefined, Error('Local publisher control is unavailable.'))
    }
    return promise
  }
  return {
    get: () => request('get'),
    set: enabled => typeof enabled === 'boolean'
      ? request('set', enabled) : Promise.reject(Error('Invalid local publisher setting.')),
    close() {
      ended = true
      lines.removeListener('line', onLine)
      finish(undefined, Error('Local publisher control is unavailable.'))
    },
  }
}

function isLocalPublisherFrame(event, contents, origin) {
  return !!event && typeof origin === 'string' && event.sender === contents && !!event.senderFrame &&
    event.senderFrame === contents.mainFrame && event.senderFrame.url === origin + '/'
}

function createNowPlayingRPC(input, lines) {
  return createControlRPC(input, lines, nowPlayingChannel)
}

function createHistoryRPC(input, lines) {
  return createControlRPC(input, lines, historyChannel)
}

module.exports = { createNowPlayingRPC, createHistoryRPC, isLocalPublisherFrame }

