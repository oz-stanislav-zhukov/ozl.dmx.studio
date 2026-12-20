'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { gzipSync } = require('node:zlib')
const { DatabaseSync } = require('node:sqlite')
const { createNumarkLibrary } = require('../numark-library.cjs')
const { createConsoleAccess } = require('../console-access.cjs')

test('finds a track on the player, also typed with look-alike letters, and never guesses offline', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ozl-library-'))
  t.after(() => fs.rmSync(directory, { recursive: true }))
  const file = path.join(directory, 'm.db'), db = new DatabaseSync(file)
  db.exec(`CREATE TABLE Track (id INTEGER PRIMARY KEY, artist TEXT, title TEXT, filename TEXT, length REAL, isAnalyzed INT, path TEXT);
    CREATE TABLE Playlist (id INTEGER PRIMARY KEY, title TEXT);
    CREATE TABLE PlaylistEntity (id INTEGER PRIMARY KEY, listId INT, trackId INT);
    INSERT INTO Track VALUES (1, 'MC ПОХ', 'Банька парилка', 'a.mp3', 166, 1, '../a.mp3');
    INSERT INTO Track VALUES (2, 'Avicii', 'Levels', 'b.mp3', 200, 0, '../b.mp3');
    INSERT INTO Track VALUES (3, 'Avicii', 'Levels', '', 200, 0, 'streaming://TIDAL/Track/1');
    INSERT INTO Playlist VALUES (7, 'NY27 Requests'); INSERT INTO PlaylistEntity VALUES (1, 7, 1);`)
  db.close()
  const data = gzipSync(fs.readFileSync(file))
  let time = 0, offline = false
  const asked = []
  const library = createNumarkLibrary({ directory, now: () => time, load: async known => {
    asked.push(known)
    if (offline) throw Error('offline')
    return known === '1.1' ? { stamp: '1.1' } : { stamp: '1.1', data }
  } })
  const { ok, results } = await library.find(['МС ПОХ банька', 'avicii levels', 'nothing here'])
  assert.equal(ok, true)
  assert.deepEqual(results.map(rows => rows.map(row => [row.ref, row.time, row.analyzed, row.requested])),
    [[['1', '2:46', true, true]], [['2', '3:20', false, false]], []])
  await library.find(['x'])
  time = 60_000
  assert.equal((await library.find(['avicii'])).results[0].length, 1)
  assert.deepEqual(asked, ['', '1.1'])
  offline = true
  time = 120_000
  assert.deepEqual(await library.find(['avicii']), { ok: false, results: [] })
  assert.equal(fs.existsSync(path.join(directory, 'numark-library.db')), false)
})

test('the access code is sealed, stays with its console and a refused one is not repeated', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ozl-access-'))
  t.after(() => fs.rmSync(directory, { recursive: true }))
  const flip = bytes => Buffer.from(bytes.map(b => b ^ 85))
  const safeStorage = { isEncryptionAvailable: () => true,
    encryptString: text => flip(Buffer.from(text)), decryptString: bytes => flip(bytes).toString() }
  const access = createConsoleAccess({ directory, safeStorage })
  const base = new URL('http://127.0.0.1:27880'), sent = []
  let right = 'TEST-CODE'
  const session = { fetch: async (url, options) => {
    sent.push(url)
    return new Response('', { status: new URLSearchParams(options.body).get('token') === right ? 200 : 401 })
  } }
  assert.equal(await access.save(base, session, 'deck', 'bad-code'), 'wrong')
  assert.equal(await access.saved('deck'), false)
  assert.equal(await access.save(base, session, 'deck', ' test-code '), 'ok')
  assert.equal(fs.readFileSync(path.join(directory, 'enginex-access.enc')).includes('TEST'), false)
  assert.equal(await access.signIn(base, session, 'deck'), true)
  const count = sent.length
  assert.equal(await access.signIn(base, session, 'another'), false)
  assert.equal(sent.length, count)
  right = 'CHANGED-1'
  assert.equal(await access.signIn(base, session, 'deck'), false)
  assert.equal(await access.signIn(base, session, 'deck'), false)
  assert.equal(sent.length, count + 1)
})
