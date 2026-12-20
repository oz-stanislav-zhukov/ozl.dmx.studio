import assert from 'node:assert/strict'
import test from 'node:test'
import { coverPalette } from '../web/src/services/engineCover.ts'

test('photo-reference Camelot keys share badge ink with the cover; other keys keep the wheel',()=>{
  const a=coverPalette('5A','Animal'),b=coverPalette('  5b ','Animal')
  assert.equal(a.camelot,'5A');assert.equal(b.camelot,'5B')
  assert.equal(a.light,'#ffbb92');assert.equal(b.light,'#ff9a55')
  const hue=color=>color.slice(4,color.indexOf(' '))
  assert.notEqual(hue(a.color),hue(b.color))
  assert.equal(hue(coverPalette('6A').color),hue(coverPalette('6B').color))
  assert.notEqual(a.light,b.light);assert.equal(a.pattern,'minor');assert.equal(b.pattern,'major')
  assert.notEqual(a.color,coverPalette('6A').color)
  assert.equal(new Set(Array.from({length:12},(_,i)=>coverPalette((i+1)+'A').color)).size,12)
})
test('unknown keys show neutral, never infer or accept CSS/URL input',()=>{
  for(const raw of [undefined,null,'','C minor','00B','13A','5Z','05A','url(https://bad.invalid)'])
    assert.deepEqual(coverPalette(raw),coverPalette(null))
  assert.equal(coverPalette(null).pattern,'neutral');assert.equal(coverPalette(null).camelot,null)
})
test('local decoration is deterministic while a title only rotates the pattern',()=>{
  assert.deepEqual(coverPalette('11A','A song'),coverPalette('11A','A song'))
  assert.equal(coverPalette('11A','A song').color,coverPalette('11A','B song').color)
})
