import assert from 'node:assert/strict'
import test from 'node:test'
import { engineMedia, mediaAssetPath, normalizeWaveform, validArtwork } from '../web/src/services/engineMedia.ts'
import { shape } from '../web/src/services/engineWave.ts'

const deck = { id: 1, live: true, sourceId: 'local:1', clockOnly: false }
const entry = { deck: 1, sourceId: 'local:1', generation: 'test_rev-31', ageMs: 100,
  title: '  One\u0000 Track  ', artist: 'Example', key: '5A', durationMs:1000, artwork:true, waveform:true }
const media = (changes={}, d=deck, elapsed=20) => engineMedia({decks:[{...entry,...changes}]},[d],elapsed)
test('fresh media binds to a real live source and is inert on old or disconnected helpers', ()=>{
  assert.deepEqual(Object.keys(media()),['1'])
  assert.equal(media()[1].title,'One Track')
  assert.equal(media()[1].artist,'Example')
  assert.equal(media()[1].key,'5A')
  assert.deepEqual(engineMedia(undefined,[deck],0),{})
  assert.deepEqual(media({},{id:1,live:false,sourceId:'local:1'}),{})
  assert.deepEqual(media({},{...deck,clockOnly:true}),{})
  assert.deepEqual(media({sourceId:'peer:1'}),{})
  assert.deepEqual(media({ageMs:4990}),{})
  assert.deepEqual(media({},deck,4990),{})
  assert.deepEqual(media({generation:'../1/foo'}),{})
  assert.deepEqual(media({generation:'a%2fb'}),{})
  assert.deepEqual(engineMedia({decks:[entry,{...entry,generation:'other'}]},[deck],0),{})
})
test('deck color is optional, strictly RGB, and belongs to one fresh current media reference', () => {
  assert.equal(media()[1].deckColor, null)
  assert.equal(media({ deckColor: '#CB6F31' })[1].deckColor, '#cb6f31')
  for (const invalid of ['#abc', 'fefefe', '#12345678', '#a0a0a0\n', ' #a0a0a0', 'rgb(0,255,0)', 'var(--color-accent)', '#00ff00;', 127, null, { r: 1 }]) {
    assert.equal(media({ deckColor: invalid })[1].deckColor, null)
  }
  const signed = { ...entry, deckColor: '#d83c57' }
  const bEntry = { ...entry, deck: 2, generation: 'b', sourceId: 'local:2', deckColor: '#36a5ff' }
  const decks = [deck, { ...deck, id: 2, sourceId: 'local:2' }]
  const both = engineMedia({ decks: [signed, bEntry] }, decks, 15)
  assert.deepEqual([both[1].deckColor, both[2].deckColor], ['#d83c57', '#36a5ff'])
  assert.deepEqual(media({ deckColor: '#ffffff', sourceId: 'wrong' }), {})
  assert.deepEqual(media({ deckColor: '#ffffff' }, { ...deck, clockOnly: true }), {})
  assert.deepEqual(media({ deckColor: '#ffffff', ageMs: 4999 }), {})
  assert.deepEqual(engineMedia({ decks: [signed, { ...signed, generation: 'other' }] }, [deck], 0), {})
  assert.equal(engineMedia({ decks: [{ ...entry, generation: 'next' }] }, [deck], 0)[1].deckColor, null)
})

test('generation-specific GET path is same-origin and cannot be replaced by a remote URL', ()=>{
  const a=media({artworkUrl:'http://other.invalid/a',waveformUrl:'//other.invalid/b'})[1]
  assert.equal(mediaAssetPath(a,'artwork'),'/api/engine-media/1/test_rev-31/artwork')
  assert.equal(mediaAssetPath(a,'waveform'),'/api/engine-media/1/test_rev-31/waveform')
  assert.equal(mediaAssetPath({...a,generation:'two/..'},'artwork'),null)
  assert.equal(mediaAssetPath({...a,deck:0},'artwork'),null)
  assert.equal(mediaAssetPath(a,'https://other.invalid'),null)
})
const wave = { version:1, deck:1, sourceId:'local:1', generation:'test_rev-31',
  durationMs:1000, binsPerSecond:4, encoding:'uint8', peaks:[0,64,128,255] }
test('waveform must match version, current deck generation, source, duration and bounded bytes', ()=>{
  const a=media()[1]
  const actual=normalizeWaveform(wave,a)
  assert(actual); assert.equal(actual.binsPerSecond,4);assert.equal(actual.peaks[3],1)
  assert.equal(actual.rms,undefined)
  const path=shape(actual,0,1,4)
  assert(path.outer.includes('5.0'));assert.equal(path.inner,'')
  for(const changes of [{version:2},{deck:2},{sourceId:'local:2'},{generation:'wrong'},{durationMs:2500},
    {binsPerSecond:10000},{peaks:[0,1000,128,255]},{peaks:[0,4]},{rms:[0,1,2]},{bands:'!!!'}]){
    assert.equal(normalizeWaveform({...wave,...changes},a),null)
  }
})
test('native low/mid/high analysis alone provides true display layers, never fake RMS', ()=>{
  const bands=Buffer.from([0,0,0,255,0,0,0,128,80,4,40,50]).toString('base64')
  const actual=normalizeWaveform({...wave,peaks:undefined,bands},media()[1])
  assert(actual);assert.equal(actual.rms,undefined);assert.equal(actual.peaks[1],1);assert.equal(actual.bands[1][0],0)
  const display=shape(actual,0,1,4)
  assert.equal(display.colors.length,3);assert.notEqual(display.colors[0],display.colors[1]);assert.equal(display.inner,'')
})
test('only bounded PNG and JPEG cover headers, not SVG or spoofed types', ()=>{
  const png = new Uint8Array(24)
  png.set([137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82])
  const size=new DataView(png.buffer);size.setUint32(16,48);size.setUint32(20,48)
  assert.equal(validArtwork(png,'image/png'),true);assert.equal(validArtwork(png,'image/svg+xml'),false)
  assert.equal(validArtwork(png,'image/jpeg'),false)
  size.setUint32(16,2049);assert.equal(validArtwork(png,'image/png'),false)
  const jpg = new Uint8Array(24);jpg.set([255,216,255,192,0,11,8,0,10,0,20,1,1,17,0,255,217])
  assert.equal(validArtwork(jpg,'image/jpeg'),true)
  jpg[3]=218;assert.equal(validArtwork(jpg,'image/jpeg'),false)
})
