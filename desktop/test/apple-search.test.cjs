'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { createAppleSearch } = require('../apple-search.cjs')
const { rank } = require('../music-catalog.cjs')
const { allowed, destination } = require('../music-services.cjs')

const song = (trackId, trackName) => ({ kind: 'song', trackId, trackName, artistName: 'Avicii', trackTimeMillis: 203999 })
const make = answers => {
  const asked = []
  const apple = createAppleSearch({ rank, country: () => 'KZ', fetchImpl: async (url, options) => {
    const { searchParams: q, origin } = new URL(url)
    assert.equal(origin, 'https://itunes.apple.com')
    assert.equal(options.headers, undefined)
    asked.push(q.get('country'))
    const answer = answers[q.get('country')]
    return typeof answer === 'number' ? new Response('', { status: answer }) : Response.json({ results: answer })
  } })
  return { apple, asked }
}

test('Apple search needs no token: rows carry the shop and the song id, nothing to send', async () => {
  const { apple, asked } = make({ kz: [song(12, 'Levels'), { kind: 'music-video', trackId: 5 }] })
  const { rows } = await apple.search('Avicii Levels')
  assert.deepEqual(asked, ['kz'])
  assert.equal(rows.length, 1)
  assert.equal(rows[0].link, 'kz/12')
  assert.equal(rows[0].time, '3:23')
  assert.equal(rows[0].ticket, undefined)
  assert.equal(destination('apple', rows[0].link), 'https://music.apple.com/kz/song/12')
})

test('an empty or missing national shop falls back to the US one, a rate limit does not', async () => {
  for (const kz of [[], 400]) {
    const { apple, asked } = make({ kz, us: [song(7, 'Levels')] })
    assert.equal((await apple.search('Levels')).rows[0].link, 'us/7')
    assert.deepEqual(asked, ['kz', 'us'])
  }
  const { apple, asked } = make({ kz: 403 })
  assert.deepEqual(await apple.search('Levels'), { error: 'rate' })
  assert.deepEqual(asked, ['kz'])
})

test('the Apple window stays on Apple pages', () => {
  assert(allowed('apple', destination('apple', '')))
  assert(allowed('apple', 'https://idmsa.apple.com/appleauth'))
  assert(!allowed('apple', 'https://apple.com.evil.test/'))
  assert(!allowed('vk', 'https://music.apple.com/'))
  assert.equal(new URL(destination('apple', 'a b')).searchParams.get('term'), 'a b')
})
