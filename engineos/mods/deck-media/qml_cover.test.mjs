import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const all=readFileSync(new URL('./DeckMediaPublisher.qml.inc',import.meta.url),'utf8')
for(const token of ['grabToImage','saveToFile','createObject','PlanckGUI','Window.window','image://','scDeckArtUrl','forceActive','triggeredOnStart: true'])
  assert.equal(all.includes(token),false,'forbidden UI/render path: '+token)
assert.match(all,/running: artistSong\.visible/)
assert.equal((all.match(/xhr\.open\(/g)??[]).length,1)
const code=all.slice(all.indexOf('        function cancelRequest()'),all.indexOf('        Component.onDestruction'))
assert(code.includes('function publish()'))

const native={SongLoaded:{state:true},SongLoading:{state:false},SongName:{string:'Verified song'},ArtistName:{string:'Artist'},
  TrackUri:{string:'file:///media/usb/current.mp3'}, TrackNetworkPath:{string:'https://other.invalid/not-used'},
  CurrentKey:{string:'8A'},TrackLength:{unnormalized:441000},SampleRate:{value:44100}}
const calls=[]
const flags={visible:true,deckIndex:1,scHideTitleArtist:false,view:{songName:'Native song',artistName:'Native act'}}
let reads=0
const colorPaths = []
const colors = new Map()
function fixtureProperty(k) {
  reads++
  if (k.endsWith('/Color') || k.includes('/PlayerColor')) {
    colorPaths.push(k)
    const value = colors.get(k)
    if (value instanceof Error) throw value
    return value === undefined ? null : { translator: { color: value } }
  }
  return { translator: native[k.split('/').at(-1)] }
}
class FakeXHR {
 static DONE=4
 open(method,url,async){calls.push({method,url,async})}
 setRequestHeader(){}
 send(data){calls.at(-1).data=JSON.parse(data)}
 abort(){this.aborted=true}
}
const timer={restart(){},stop(){}}
const c=vm.createContext({artistSong:flags,Date,JSON,Number,XMLHttpRequest:FakeXHR,request:null,previousState:'',requestLimit:timer,
 Planck:{getProperty:fixtureProperty}})
vm.runInContext(code,c)
c.ozlDeckMedia=c

flags.visible=false;assert.equal(c.frame(),null);c.publish()
assert.equal(calls.length,0);assert.equal(reads,0,'do not traverse hidden UI')
flags.visible=true;flags.deckIndex=3;assert.equal(c.frame(),null)
flags.deckIndex=1
let f=c.frame()
assert.equal(f.title,'Verified song');assert.equal(f.artist,'Artist');assert.equal(f.key,'8A');assert.equal(f.durationMs,10000)
assert.equal(f.mediaRef,f.localTrackUri)
c.publish()
assert.equal(calls.length,1);assert.equal(calls[0].method,'POST');assert.equal(calls[0].async,true)
assert.equal(calls[0].url,'http://127.0.0.1:17847/snapshot')
c.publish();assert.equal(calls.length,1,'keep only one request in-flight')
c.request.readyState=FakeXHR.DONE;c.request.status=200;c.request.onreadystatechange()
assert.equal(c.request,null)
flags.scHideTitleArtist=true;f=c.frame()
assert.equal(f.state,'empty');assert.equal('title' in f,false);assert.equal('localTrackUri' in f,false)
flags.scHideTitleArtist=false;native.SongLoading.state=true;f=c.frame()
assert.equal(f.state,'loading');assert.equal('localTrackUri' in f,false)
native.SongLoading.state=false
for (const uri of ['/media/usb/current.mp3', '/mnt/usb/current.mp3', 'file:///mnt/usb/current.mp3']) {
  native.TrackUri.string=uri
  f=c.frame()
  assert.equal(f.mediaRef,uri)
  assert.equal(f.localTrackUri,uri)
}
for (const uri of ['streaming://owner/audio', 'file://remote/media/current.mp3', '/media-card/current.mp3', '/mnt', '/home/owner/current.mp3']) {
  native.TrackUri.string=uri
  f=c.frame()
  assert.equal(f.mediaRef,uri)
  assert.equal('localTrackUri' in f,false)
}
native.TrackUri.string='/media/usb/invalid\u0001name.mp3'
f=c.frame()
assert.equal(f.mediaRef,native.TrackNetworkPath.string)
assert.equal('localTrackUri' in f,false)
const effective = d => '/Engine/Deck' + d + '/Color'
const preference = d => '/Client/Preferences/Profile/Application/PlayerColor' + d
colors.set(effective(1), {r:1, g:15/255, b:0, a:1})
colors.set(effective(2), '#153eb5')
colors.set(preference(1), '#9C30FA')
const readOne = (deck, want, paths = [effective(deck)]) => {
  flags.deckIndex = deck
  colorPaths.length = 0
  const snapshot = c.frame()
  assert.equal(snapshot.title, 'Verified song')
  assert.equal(snapshot.deckColor, want)
  assert.deepEqual(colorPaths, paths, 'only the loaded deck may be queried')
}
readOne(1,'#FF0F00')
readOne(2,'#153EB5')
colors.set(effective(1), '#d00088')
readOne(1,'#D00088')
readOne(2,'#153EB5')
for (const blank of [undefined, '#000000', '#ffffff', {r:1,g:0,b:0,a:0}]) {
  colors.set(effective(1),blank)
  readOne(1,'#9C30FA',[effective(1),preference(1)])
}
colors.clear()
for (const unsupported of [null, 0, '#123', 'named', ' #BBAACC', '#BBAACC\n', '#CCBBAA00', 'url(x)',
  {r:1,g:2,b:0,a:1}, {r:NaN,g:0,b:0,a:1}, {r:1,g:0,b:0}, new Error('property absent')]) {
  colors.set(effective(1), unsupported)
  readOne(1, undefined, [effective(1),preference(1)])
}
flags.scHideTitleArtist=true
assert.equal('deckColor' in c.frame(),false)
flags.scHideTitleArtist=false
native.SongLoading.state=true
colorPaths.length=0
assert.equal('deckColor' in c.frame(),false)
assert.deepEqual(colorPaths,[])
native.SongLoading.state=false
flags.visible=false
assert.equal(c.frame(),null)
assert.deepEqual(colorPaths,[])
assert.equal((all.match(/property Timer /g) ?? []).length, 2)
assert.equal(/(?:\.color|\.state)\s*=(?!=)/.test(code), false, 'no native property writes')
console.log('Passive QML: actual metadata; independent deck colors; absence, privacy and stale/transition gates verified offline.')
