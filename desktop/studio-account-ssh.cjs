'use strict'

// Carries the one SSH key the console accepts. A synced key gets its own file
// in the Studio profile; ~/.ssh is only read, never written.
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { execFile } = require('node:child_process')

const keyName = 'numark_ssh_key', hostsName = 'numark_known_hosts', lockedName = keyName + '.locked'
const maxKey = 16384

function run(file, args, timeout = 12_000) {
  return new Promise(resolve => {
    const child = execFile(file, args, { windowsHide: true, timeout, maxBuffer: 2 ** 20 }, (error, stdout, stderr) =>
      resolve({ ok: !error, stdout: String(stdout), stderr: String(stderr) }))
    child.stdin?.end()
  })
}

// openssh-key-v1: magic, cipher, kdf, kdf options, key count, public key...
function inspect(key) {
  const match = /^-----BEGIN ([A-Z ]*)PRIVATE KEY-----\s+([\s\S]+?)-----END /.exec(key)
  if (!match) return null
  if (match[1] !== 'OPENSSH ') return { locked: /ENCRYPTED/.test(key), id: null }
  const data = Buffer.from(match[2], 'base64'), magic = 'openssh-key-v1\0'
  if (data.subarray(0, magic.length).toString('latin1') !== magic) return null
  let at = magic.length
  const next = () => { const size = data.readUInt32BE(at); at += 4 + size; return data.subarray(at - size, at) }
  try {
    const cipher = next().toString('latin1')
    next(); next(); at += 4
    return { locked: cipher !== 'none', id: next().toString('base64') }
  } catch { return null }
}

const same = (a, b) => a.trim() === b.trim() || (!!inspect(a)?.id && inspect(a).id === inspect(b)?.id)

function createAccountSsh(profile, { exec = run, home = os.homedir() } = {}) {
  const own = path.join(profile, keyName), locked = path.join(profile, lockedName), hosts = path.join(profile, hostsName)

  async function readKey(file) {
    try {
      const info = await fs.stat(file)
      if (!info.isFile() || info.size > maxKey) return null
      const key = await fs.readFile(file, 'utf8')
      return inspect(key) ? key : null
    } catch { return null }
  }
  async function write(file, content) {
    const temp = file + '.tmp'
    await fs.rm(temp, { force: true })
    await fs.writeFile(temp, content.trimEnd() + '\n', { mode: 0o600, flag: 'wx' })
    await fs.rename(temp, file)
  }
  const target = connection => [['-p', String(connection.sshPort ?? 22)], (connection.user ?? 'root') + '@' + connection.host]

  async function candidates(connection) {
    const [port, destination] = target(connection)
    const { stdout } = await exec('ssh', ['-G', ...port, destination])
    const found = []
    for (const line of stdout.split(/\r?\n/)) {
      const name = /^identityfile (.+)$/i.exec(line)?.[1]
      if (!name) continue
      const file = name.startsWith('~') ? path.join(home, name.slice(1)) : name
      const key = await readKey(file)
      if (key) found.push({ file, key })
    }
    return found
  }
  // This computer's own key already opens the console: another one, and the
  // question for its passphrase, are not needed.
  async function admitted(connection) {
    if (!connection?.host || String(connection.host).startsWith('-')) return false
    const [port, destination] = target(connection)
    return (await exec('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=5', ...port, destination, 'true'])).ok
  }
  async function collect(connection) {
    if (!connection?.host || String(connection.host).startsWith('-')) return null
    let key = await readKey(own) ?? await readKey(locked)
    if (!key) {
      const found = await candidates(connection)
      let chosen = found.length === 1 ? found[0] : undefined
      if (found.length > 1) {
        // Several keys: ask the console which one it lets in.
        const [port, destination] = target(connection)
        const { stderr } = await exec('ssh', ['-v', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=5', ...port, destination, 'true'])
        chosen = found.find(item => stderr.split(/\r?\n/).some(line =>
          /Server accepts key: /.test(line) && line.includes(path.basename(item.file) + ' ')))
      }
      key = chosen?.key
    }
    if (!key) return null
    const name = Number(connection.sshPort ?? 22) === 22 ? connection.host : `[${connection.host}]:${connection.sshPort}`
    const known = []
    for (const file of [undefined, hosts]) {
      const { stdout } = await exec('ssh-keygen', ['-F', name, ...(file ? ['-f', file] : [])])
      known.push(...stdout.split(/\r?\n/).filter(line => line.trim() && !line.startsWith('#')))
    }
    return { key, hosts: [...new Set(known)].join('\n') }
  }
  // Returns 'same' | 'saved' | 'locked'.
  async function install(value, connection) {
    if (typeof value?.key !== 'string' || value.key.length > maxKey) return 'none'
    const info = inspect(value.key)
    if (!info) return 'none'
    if (typeof value.hosts === 'string' && value.hosts && value.hosts.length < 65536) await write(hosts, value.hosts)
    const present = [await readKey(own), ...(await candidates(connection).catch(() => [])).map(item => item.key)]
    if (present.some(key => key && same(key, value.key))) return 'same'
    if (info.locked && await admitted(connection).catch(() => false)) {
      await fs.rm(locked, { force: true })
      return 'same'
    }
    await write(info.locked ? locked : own, value.key)
    if (!info.locked) await fs.rm(locked, { force: true })
    return info.locked ? 'locked' : 'saved'
  }
  async function unlock(passphrase) {
    const key = await readKey(locked)
    if (!key) return false
    const temp = own + '.new'
    await write(temp, key)
    try {
      const { ok } = await exec('ssh-keygen', ['-p', '-P', passphrase, '-N', '', '-f', temp])
      if (!ok || inspect(await fs.readFile(temp, 'utf8'))?.locked !== false) return false
      await fs.rename(temp, own)
      await fs.rm(locked, { force: true })
      return true
    } finally { await fs.rm(temp, { force: true }) }
  }
  return { collect, install, unlock, waiting: async () => !!(await readKey(locked)) }
}

module.exports = { createAccountSsh, inspect, keyName, hostsName }
