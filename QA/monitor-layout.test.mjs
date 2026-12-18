import { test } from 'node:test'
import assert from 'node:assert/strict'
import { gripOffset, leftPointerThreshold, nudgeStagePoint, stagePointForPointer } from '../web/src/components/monitor/stagePositionLogic.ts'
import { confirmsFixturePosition, fixtureLayoutRevision, stageFixtureInPatch } from '../web/src/services/fixturePositionWire.ts'
import { fixtureLayoutConfigure, latestLayoutPatch } from '../web/src/services/fixtureLayoutMerge.ts'

const target={universe:1,address:16,profile:'LED Bar'}
const rev='a'.repeat(32)
const guard=rev+'.1'
const before={x:.7,y:.82}
const after={x:1,y:0}
const baseline={intensity:28,patch:[{...target,...before,motionEnabled:false,extra:'preserved'}]}
const current={config:{intensity:28,patch:[{...target,...after,motionEnabled:false,extra:'preserved'}]},
  patchRevision:rev,fixturePositionRevision:guard,capabilities:{fixturePosition:1}}
test('pointer math retains where the marker was grabbed, clamps the grid and ignores tiny taps', () => {
  const plot={left:50,top:50,width:300,height:160}
  const pointer={x:62,y:121}
  const from={x:0,y:.5}
  const grip=gripOffset(plot,from,pointer)
  assert.deepEqual(stagePointForPointer(plot,grip,pointer),from)
  assert.deepEqual(stagePointForPointer(plot,grip,{x:1100,y:0}),after)
  assert.deepEqual(stagePointForPointer({...plot,left:55},grip,{x:67,y:121}),from)
  assert.equal(stagePointForPointer({...plot,width:0},grip,pointer),null)
  assert(!leftPointerThreshold(pointer,{x:64,y:122},false))
  assert(leftPointerThreshold(pointer,{x:65,y:125},false))
  assert(!leftPointerThreshold(pointer,{x:65,y:125},true))
})
test('arrow nudges use only one axis and are clamped', () => {
  assert.deepEqual(nudgeStagePoint({x:1,y:.3},'ArrowRight',false),{x:1,y:.3})
  assert.deepEqual(nudgeStagePoint({x:1,y:.3},'ArrowUp',false),{x:1,y:.28})
  assert.deepEqual(nudgeStagePoint({x:1,y:.3},'ArrowLeft',true),{x:.9,y:.3})
  assert.equal(nudgeStagePoint({x:.3,y:.5},'Enter',false),null)
})
test('position ACK and applied readback must refer to the exact fixture and revision', () => {
  const sent={fixture:target,patchRevision:rev,from:before,position:after}
  const ack={applied:true,fixture:target,patchRevision:rev,position:after}
  assert(confirmsFixturePosition(ack,sent))
  assert(!confirmsFixturePosition({...ack,fixture:{...target,address:1}},sent))
  assert(!confirmsFixturePosition({...ack,patchRevision:'different'},sent))
  assert(!confirmsFixturePosition({...ack,position:{...after,universe:2}},sent))
  assert(!confirmsFixturePosition({...ack,position:{x:'1',y:0}},sent))
  assert.equal(fixtureLayoutRevision({...current,capabilities:{}}),null)
  assert.deepEqual(stageFixtureInPatch(current,target),after)
  assert.equal(stageFixtureInPatch({config:{patch:[...current.config.patch,...current.config.patch]}},target),null)
})
test('unrelated Apply omits the patch entirely on new helpers and preserves the old protocol otherwise', () => {
  const draft={...baseline,intensity:32}
  const merged={...current.config,intensity:32,patch:latestLayoutPatch(current,draft,baseline)}
  const sent=fixtureLayoutConfigure(current,merged,draft,baseline)
  assert.deepEqual(sent,{action:'configure',config:{intensity:32}})
  assert.deepEqual(fixtureLayoutConfigure({...current,capabilities:{}},merged,draft,baseline),{action:'configure',config:merged})
})
test('an intentionally edited patch sends CAS but rebases only untouched geometry', () => {
  const edited={...baseline,patch:[{...baseline.patch[0],x:.61,name:'New label'}]}
  const patch=latestLayoutPatch(current,edited,baseline)
  assert.deepEqual(patch,[{...baseline.patch[0],x:.61,y:0,name:'New label'}])
  assert.deepEqual(fixtureLayoutConfigure(current,{...current.config,patch},edited,baseline),{
    action:'configure',fixturePositionRevision:guard,config:{...current.config,patch},
  })
  assert.throws(()=>fixtureLayoutConfigure({...current,fixturePositionRevision:'stale malformed'}, {...current.config,patch},edited,baseline))
  assert.throws(()=>latestLayoutPatch({...current,config:{...current.config,patch:[]}},edited,baseline))
})
