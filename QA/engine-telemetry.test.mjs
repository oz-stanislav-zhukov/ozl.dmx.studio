import test from 'node:test'
import assert from 'node:assert/strict'
import { engineDecks, positionText } from '../web/src/services/engineTelemetry.ts'

const local = { deck: 1, source: 'local', sourceId: 'local:1', master: true, lead: true, playing: true,
  cue: false, bpm: 120, currentBpm: 120, pitch: 0, beat: 0, positionMs: 62750, stale: false, observedAgeMs: 0 }
const src = (decks = [local]) => ({ decks, decksAgeMs: 0, deckError: '', capabilities: { deckTelemetry: 1 } })
test('fresh real zero beat, tempo, origin, position; no invented second deck', () => {
  const [a,b] = engineDecks(src(), true, 0)
  assert.equal(a.phase, 0); assert.equal(a.bpm, 120); assert.equal(a.master, true)
  assert.equal(positionText(a.positionMs), '1:02.7'); assert.equal(b.playing, null); assert.equal(b.live, false)
})
test('1-2-3-4 between polls only while playing a fresh deck; pause holds, CUE advances', () => {
  for(let n=0;n<4;n++) {
    const d = {...local, beat:n, playing:true}
    assert.equal(Math.floor(engineDecks(src([d]),true,50)[0].phase)+1,n+1)
  }
  assert.equal(engineDecks(src(),true,500)[0].phase,1)
  assert.equal(engineDecks(src([{...local,playing:false}]),true,600)[0].phase,0)
  assert.equal(engineDecks(src([{...local,playing:false,cue:true}]),true,600)[0].playing,true)
  assert.ok(Math.abs(engineDecks(src([{...local,playing:false,cue:true}]),true,600)[0].phase-1.2)<1e-6)
})
test('cache + observation + transport delay expire; no false paused state, stale/error/offline clears data', () => {
  for (const [s,link,elapsed] of [
    [src(),false,0],[src(),true,1500],[{...src([{...local,observedAgeMs:500}]),decksAgeMs:500},true,500],
    [src([{...local,stale:true}]),true,0],[{...src(),deckError:'upstream error'},true,0],
    [{...src(),decksAgeMs:-1},true,0],
  ]) {
    const d=engineDecks(s,link,elapsed)[0]
    assert.equal(d.live,false);assert.equal(d.phase,null);assert.equal(d.bpm,null);assert.equal(d.playing,null)
  }
})
test('fresh local deck wins over same number on the network; available deck 3 also renders', () => {
  const peer={...local,source:'peer',sourceId:'peer:1',currentBpm:145}
  for (const decks of [[peer,local],[local,peer]]) assert.equal(engineDecks(src(decks),true,0)[0].bpm,120)
  assert.equal(engineDecks(src([{...local,deck:3}]),true,0)[2].id,3)
})
test('played BPM falls back to pitch-corrected base; zero-default and ProLink positions are unknown', () => {
  assert.equal(engineDecks(src([{...local,currentBpm:0,pitch:5}]),true,0)[0].bpm,126)
  assert.equal(engineDecks(src([{...local,source:'prolink',positionMs:0}]),true,0)[0].positionMs,null)
  assert.equal(engineDecks(src([{...local,positionMs:0}]),true,0)[0].positionMs,null)
  assert.equal(positionText(null),'—')
})
test('legacy deck clock is marked partial, manual tempo and disconnected or stale clock never become deck data', () => {
  const s={clock:{source:'deck',sourceOrigin:'local',deck:2,bpm:140,beat:0,playing:false}}
  const d=engineDecks(s,true,20)[1]
  assert.equal(d.live,true);assert.equal(d.clockOnly,true);assert.equal(d.positionMs,null);assert.equal(d.master,false)
  assert.equal(engineDecks({...s,clock:{...s.clock,source:'manual'}},true,0)[1].live,false)
  assert.equal(engineDecks({...s,...src([])},true,0)[1].live,false)
  assert.equal(engineDecks(s,true,1600)[1].live,false)
})
