import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { coverId, createCovers } from '../covers.js'
import { openDB } from '../db.js'

test('a cover is kept once per track, its key may come later, pictures are asked for only when missing', t => {
  const db = openDB(mkdtempSync(join(tmpdir(), 'ozl-covers-')))
  t.after(() => db.close())
  const covers = createCovers(db, () => 5), src = 'data:image/jpeg;base64,' + Buffer.from([255, 216, 1, 2]).toString('base64')
  const id = coverId('Levels', 'Avicii')
  assert.equal(id, coverId(' levels.MP3', 'AVICII '))
  assert.notEqual(id, coverId('Levels', ''))
  assert.deepEqual(covers.put({ title: 'Levels', artist: 'Avicii', key: 'x' }), { need: true })
  assert.deepEqual(covers.list([id]).covers[id], { key: '', art: false })
  assert.throws(() => covers.image(id), { status: 404 })
  assert.deepEqual(covers.put({ title: 'Levels', artist: 'Avicii', key: '12A', src }), { need: false })
  assert.deepEqual(covers.put({ title: 'Levels.mp3', artist: 'Avicii', key: '' }), { need: false })
  assert.deepEqual(covers.list([id, 'f'.repeat(24)]).covers, { [id]: { key: '12A', art: true } })
  assert.equal(covers.image(id).length, 4)
  assert.throws(() => covers.put({ title: 'A', key: '', src: 'data:image/png;base64,AAAA' }), { status: 400 })
  assert.throws(() => covers.list(['../x']), { status: 400 })
})
