'use strict'
const test = require('node:test'), assert = require('node:assert/strict')
const { createPanelShare, panelFrame } = require('../studio-panel-share.cjs')

const status = {
  decksAgeMs: 20, deckError: '', sshHost: '10.0.0.1', output: { running: true },
  decks: [{ deck: 1, source: 'local', sourceId: 'local:1', playing: true, bpm: 125, currentBpm: 126, positionMs: 1000, beat: 2, address: 'secret' },
    { deck: 2, source: 'peer', sourceId: 'peer:192.168.0.5', playing: true }],
  deckPresentationV1: { epoch: 'x', decks: [{ deck: 1, sourceId: 'local:1', generation: 'aa', ageMs: 5, title: 'C:\\Music\\Artist - Track.mp3', artist: 'One/Two', waveform: true, artwork: true }] },
  engine: { deckMixer: { source: 'nh10-planck', ageMs: 1, ch1: .5, ch2: 1, crossfader: .5, crossfaderEnabled: true, lights: { slip1: true } } },
}

test('a frame carries only what the panel draws', () => {
  const frame = panelFrame(status, 30), text = JSON.stringify(frame)
  for (const word of ['secret', '192.168', '10.0.0', 'Music', 'output']) assert.ok(!text.includes(word), word)
  assert.equal(frame.deckPresentationV1.decks[0].title, 'Artist - Track.mp3')
  assert.equal(frame.deckPresentationV1.decks[0].artist, 'One/Two')
  assert.equal(frame.decks.length, 1)
  assert.equal(frame.engine.deckMixer.lights.slip1, true)
  assert.deepEqual(panelFrame(null).decks, [])
})

test('hot cues, loops and stems keep positions, numbers and colours only', () => {
  const marks = [{ kind: 'cue', slot: 1, ms: 38.4, color: '#F4D338', path: 'x' }, { kind: 'saved', slot: 3, ms: 100, endMs: 900, color: 'red' },
    { kind: 'bad', slot: 1, ms: 1 }, { kind: 'cue', slot: 9, ms: 1 }, { kind: 'active', slot: 0, ms: -5 }]
  const deck = { ...status.deckPresentationV1.decks[0], marks, stems: { available: true, channels: [{ on: true, color: '#54E5ED', x: 1 }, { on: 'yes' }] } }
  const [row] = panelFrame({ ...status, deckPresentationV1: { decks: [deck] } }).deckPresentationV1.decks
  assert.deepEqual(row.marks, [{ kind: 'cue', slot: 1, ms: 38, color: '#F4D338' }, { kind: 'saved', slot: 3, ms: 100, endMs: 900 }])
  assert.deepEqual(row.stems, { available: true, channels: [{ on: true, color: '#54E5ED' }, { on: null }] })
})

test('analysis and pictures go out only while somebody watches', async () => {
  const asked = [], sent = []
  let watching = 0
  const share = createPanelShare({ origin: 'http://pc', shrink: () => Buffer.from('jpg'),
    request: async url => { const path = url.slice(9); asked.push(path)
      if (path.endsWith('/console')) return new Response('', { status: 404 })
      return Response.json(path.startsWith('/api/status') ? status : path.endsWith('/progress') ? { phase: 'download', percent: 41.6 } : { version: 1 }) },
    account: { recording: async () => 'me', sendPanel: async (_, body, asset) => { sent.push({ body, asset }); return asset ? {} : { watching, need: watching ? ['1/aa/waveform'] : [] } } } })
  await share.run()
  assert.deepEqual(asked, ['/api/status/recent'])
  watching = 1
  await share.run(); await share.run()
  await new Promise(done => setTimeout(done, 20))
  assert.deepEqual(sent.findLast(row => !row.asset).body.frame.progress, { 1: { phase: 'download', percent: 42 } })
  assert.deepEqual(sent.find(row => row.asset).body, { deck: 1, generation: 'aa', kind: 'waveform', data: { version: 1 } })
})

test('a played track leaves its key and cover for the histories once', async () => {
  const sent = [], asked = []
  const share = createPanelShare({ origin: 'http://pc', shrink: () => Buffer.from('jpg'),
    request: async url => { asked.push(url.slice(9)); return Response.json(status) },
    account: { recording: async () => 'me', sendPanel: async () => ({ watching: 0, need: [] }),
      sendCover: async (_, body) => { sent.push(body); return { need: !body.src } } } })
  for (let i = 0; i < 3; i++) { await share.run(); await new Promise(done => setTimeout(done, 10)) }
  assert.equal(sent.length, 2)
  assert.deepEqual(sent[0], { title: 'Artist - Track.mp3', artist: 'One/Two', key: '' })
  assert.match(sent[1].src, /^data:image\/jpeg;base64,/)
  assert.deepEqual(asked.filter(path => path.endsWith('/artwork')).length, 1)
})

test('a wave computed on the console reaches the viewers without a track download', async () => {
  const asked = [], frames = [], assets = []
  let calls = 0
  const share = createPanelShare({ origin: 'http://pc', shrink: () => null,
    request: async url => { const path = url.slice(9); asked.push(path)
      if (path.startsWith('/api/status')) return Response.json(status)
      return ++calls === 1 ? Response.json({ percent: 37 }, { status: 202 }) : Response.json({ version: 1, kind: 'native-overview' }) },
    account: { recording: async () => 'me', sendPanel: async (_, body, asset) => { (asset ? assets : frames).push(body); return asset ? {} : { watching: 1, need: calls > 1 ? ['1/aa/detail'] : [] } } } })
  for (let i = 0; i < 3; i++) await share.run()
  await new Promise(done => setTimeout(done, 20))
  assert.deepEqual(frames[1].frame.progress, { 1: { phase: 'analyze', percent: 37 } })
  assert.deepEqual(frames[2].frame.progress, { 1: { phase: 'ready', percent: 100 } })
  assert.equal(assets[0].kind, 'detail')
  assert.ok(!asked.some(path => /\/(?:progress|detail|audio)$/.test(path)))
})
