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
    CREATE TABLE Playlist (id INTEGER PRIMARY KEY, title TEXT, parentListId INTEGER);
    CREATE TABLE PlaylistEntity (id INTEGER PRIMARY KEY, listId INT, trackId INT);
    INSERT INTO Track VALUES (1, 'MC ПОХ', 'Банька парилка', 'a.mp3', 166, 1, '../a.mp3');
    INSERT INTO Track VALUES (2, 'Avicii', 'Levels', 'b.mp3', 200, 0, '../b.mp3');
    INSERT INTO Track VALUES (3, 'Avicii', 'Levels', '', 200, 0, 'streaming://TIDAL/Track/1');
    INSERT INTO Playlist VALUES (6, 'Events', 0), (7, 'Requests', 6), (8, 'Requests', 0); INSERT INTO PlaylistEntity VALUES (1, 7, 1), (2, 8, 2);`)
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

test('pre-upload backups stay separate by library and reject broken copies', async t => {
  const { backupLibrary } = require('../numark-library.cjs')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ozl-drop-'))
  const file = path.join(dir, 'm.db')
  const db = new DatabaseSync(file)
  t.after(() => { db.close(); fs.rmSync(dir, { recursive: true }) })
  db.exec(`CREATE TABLE Information(uuid TEXT);
    INSERT INTO Information VALUES ('11111111-1111-1111-1111-111111111111');
    CREATE TABLE Track(id INTEGER PRIMARY KEY);
    CREATE TABLE Playlist(id INTEGER PRIMARY KEY)`)
  const save = () => backupLibrary(dir, async (known, drive) => {
    assert.equal(known, '')
    assert.equal(drive, 'USB')
    return { data: gzipSync(fs.readFileSync(file)) }
  }, 'USB')
  const copies = () => fs.readdirSync(path.join(dir, 'Engine Backups'))
  await save()
  await save()
  assert.equal(copies().length, 1)
  for (let i = 1; i <= 4; i++) { db.exec('INSERT INTO Track DEFAULT VALUES'); await save() }
  assert.equal(copies().length, 3)
  db.exec("UPDATE Information SET uuid='22222222-2222-2222-2222-222222222222'")
  await save()
  const before = copies()
  assert.equal(before.length, 4)
  await assert.rejects(backupLibrary(dir, async () => ({ data: gzipSync('invalid') }), 'USB'))
  assert.deepEqual(copies(), before)
})
