'use strict'

const fs = require('node:fs')
const path = require('node:path')
const readline = require('node:readline')
const { spawn } = require('node:child_process')
const { createNowPlayingRPC, createHistoryRPC } = require('./ny27-now-playing.cjs')
const { createPlaysRPC } = require('./studio-account-plays.cjs')

const localDefaults = Object.freeze({
  webAddress: '127.0.0.1:17836',
  localPort: 27836,
  localConsolePort: 27881,
})
const mediaPort = 27847
const deviceKeys = [
  'host', 'user', 'sshPort', 'remotePort', 'consoleEnabled', 'remoteConsolePort',
  'connectTimeoutSec', 'keepAliveSec', 'keepAliveCount',
]

function readSettings(file) {
  if (fs.statSync(file).size > 65536) throw Error('Connection file exceeds 64 KiB')
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
}

function projectSource(root) {
  if (!root) return undefined
  const file = path.join(root, 'connection.json')
  return fs.existsSync(file) && fs.statSync(file).isFile() ? file : undefined
}

function prepareConfig(dataDir, candidates) {
  fs.mkdirSync(dataDir, { recursive: true })
  const target = path.join(dataDir, 'connection.json')
  if (fs.existsSync(target)) return target
  const source = candidates.find(Boolean)
  const existing = source ? readSettings(source) : {}
  const config = { ...localDefaults }
  for (const key of deviceKeys) {
    if (Object.hasOwn(existing, key)) config[key] = existing[key]
  }
  // This is an independent desktop profile, not a mutation of the browser bridge.
  // Credentials and arbitrary fields are never imported or written into a package.
  fs.writeFileSync(target, JSON.stringify(config, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
  return target
}

function isLoopbackOrigin(raw) {
  try {
    const u = new URL(raw)
    return u.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(u.hostname) &&
      !u.username && !u.password && u.pathname === '/' && !u.search && !u.hash
  } catch { return false }
}

function matchReady(line) {
  const m = /^ozl\.dmx\.studio v(\d+\.\d+\.\d+(?:[-+][\w.-]+)?): (http:\/\/\S+)$/.exec(line)
  return m && isLoopbackOrigin(m[2]) ? { version: m[1], origin: new URL(m[2]).origin } : undefined
}

const publisherEnvNames = ['NY27_NOW_PLAYING_ENABLED', 'NY27_NOW_PLAYING_TOKEN']

function consumeNowPlayingEnv(env = process.env, platform = process.platform) {
  const local = {}
  for (const key of Object.keys(env)) {
    const name = key.toUpperCase()
    if (!publisherEnvNames.includes(name)) continue
    local[name] = env[key]
    delete env[key]
  }
  return platform === 'win32' && typeof local.NY27_NOW_PLAYING_TOKEN === 'string' && local.NY27_NOW_PLAYING_TOKEN
    ? { NY27_NOW_PLAYING_TOKEN: local.NY27_NOW_PLAYING_TOKEN } : undefined
}

function bridgeChildEnv(approved, base = process.env, platform = process.platform) {
  const env = { ...base }
  consumeNowPlayingEnv(env, platform)
  if (platform === 'win32' && typeof approved?.NY27_NOW_PLAYING_TOKEN === 'string') {
    env.NY27_NOW_PLAYING_TOKEN = approved.NY27_NOW_PLAYING_TOKEN
  }
  return env
}

function startBridge(exe, config, profiles, nowPlaying) {
  const child = spawn(exe, [
    '-no-browser', '-desktop-lifetime', '-config', config,
    '-profiles', profiles, '-media-port', String(mediaPort),
  ], { shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: bridgeChildEnv(nowPlaying) })
  child.stdin.on('error', () => {})
  let lastError = ''
  child.stderr.setEncoding('utf8').on('data', s => { lastError = (lastError + s).slice(-1800) })
  const lines = readline.createInterface({ input: child.stdout, crlfDelay: Infinity })
  const nowPlayingControl = createNowPlayingRPC(child.stdin, lines)
  const historyControl = createHistoryRPC(child.stdin, lines)
  const plays = createPlaysRPC(child.stdin, lines)
  let exited = false
  const done = new Promise(resolve => {
    child.once('close', (code, signal) => {
      nowPlayingControl.close()
      historyControl.close()
      plays.close()
      exited = true
      resolve({ code, signal })
    })
  })
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('The local bridge did not start within 12 s.')), 12000)
    const finish = (fn, value) => { clearTimeout(timer); fn(value) }
    lines.on('line', line => {
      // The child prints this record only AFTER net.Listen succeeded; never attach
      // to an unknown process already listening on a configured port.
      const record = matchReady(line)
      if (record) finish(resolve, record)
    })
    child.once('error', e => finish(reject, e))
    done.then(() => finish(reject, Error(lastError.trim() || 'The local bridge closed before startup.')))
  })
  let stopping
  return {
    ready, done, nowPlaying: nowPlayingControl, history: historyControl, plays,
    close() {
      if (!stopping) {
        // EOF also occurs when Electron crashes. The Go service shuts down HTTP,
        // then reaps only the tunnel processes that it created.
        nowPlayingControl.close()
        historyControl.close()
        plays.close()
        if (!exited) child.stdin.end()
        stopping = done
      }
      return stopping
    },
  }
}

module.exports = { deviceKeys, prepareConfig, projectSource, readSettings, isLoopbackOrigin, matchReady, startBridge, localDefaults, mediaPort,
  consumeNowPlayingEnv, bridgeChildEnv }
