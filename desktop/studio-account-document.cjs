'use strict'

// One snapshot = { local, show, connection, keys }. Parts this device does not
// have are carried over from the latest snapshot instead of being lost.
const format = 1
const maxLocal = 2 * 2 ** 20
const plain = value => !!value && typeof value === 'object' && !Array.isArray(value)

function localPart(value) {
  if (!plain(value)) throw Error('Invalid settings.')
  const out = {}
  let size = 0
  for (const [key, item] of Object.entries(value)) {
    if (!/^ozldmx\.[\w.-]{1,80}$/.test(key) || typeof item !== 'string') throw Error('Invalid settings.')
    if ((size += item.length) > maxLocal) throw Error('Settings are too large.')
    out[key] = item
  }
  return out
}
const showPart = value => plain(value) && Array.isArray(value.patch) && Array.isArray(value.outputs) ? value : null

function createDocument({ version, readConnection, connectionKeys, keys, ssh, now = Date.now }) {
  const only = value => Object.fromEntries(connectionKeys.filter(key => Object.hasOwn(value ?? {}, key)).map(key => [key, value[key]]))
  const quiet = work => Promise.resolve().then(work).then(value => value ?? null, () => null)

  async function collect(input) {
    const connection = only(await quiet(readConnection))
    const own = { ssh: await quiet(() => ssh.collect(connection)) }
    for (const [name, vault] of Object.entries(keys)) own[name] = await quiet(vault.read)
    return { format, version, saved: now(), local: localPart(input?.local), show: showPart(input?.show), connection, keys: own }
  }
  const complete = document => !!document.show && ['ssh', 'admin', 'publisher'].every(name => document.keys[name])
  function carry(document, previous) {
    if (!plain(previous) || previous.format !== format) return document
    return { ...document, show: document.show ?? showPart(previous.show),
      keys: { ...previous.keys, ...Object.fromEntries(Object.entries(document.keys).filter(([, value]) => value)) } }
  }
  // Installs the secrets here; only the harmless rest goes back to the page.
  async function apply(document) {
    if (!plain(document) || document.format !== format) throw Object.assign(Error('format'), { code: 'format' })
    const local = localPart(document.local), connection = only(document.connection)
    const result = { ssh: 'none' }
    if (document.keys?.ssh) result.ssh = await ssh.install(document.keys.ssh, connection).catch(() => 'failed')
    for (const [name, vault] of Object.entries(keys)) {
      const key = document.keys?.[name]
      if (typeof key !== 'string') { result[name] = 'none'; continue }
      result[name] = await quiet(vault.read) === key ? 'same' : await vault.save(key).catch(() => 'failed')
    }
    return { local, show: showPart(document.show), connection, keys: result }
  }
  return { collect, complete, carry, apply }
}

module.exports = { createDocument }
