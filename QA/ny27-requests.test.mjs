import { test } from 'node:test'
import assert from 'node:assert/strict'
import { localFile, taggedFlac, taggedMp3, taggedWave } from './ny27-requests-fixtures.mjs'
import { readLocalAudio } from '../web/src/components/ny27requests/localAudioTags.ts'
import {
  NY27_PLAYLIST_FILE, canReadTrack, indexLocalTracks, makeNy27Playlist, searchLocalTracks,
} from '../web/src/components/ny27requests/ny27LocalLibrary.ts'
import { makeEngineDropFlow, usableEngineTarget } from '../web/src/components/ny27requests/ny27EngineDrop.ts'
import { exactR4DropJob, parseR4DropReply } from '../web/src/components/ny27requests/ny27R4Contract.ts'

const list = async (...files) => (await indexLocalTracks(files)).tracks
const samples = () => list(
  localFile('Private library/Set A/funky A.wav', taggedWave('The Horizon (Extended Mix)', 'Zoë Nova')),
  localFile('Private library/Set A/edit.wav', taggedWave('The Horizon (Radio Edit)', 'Zoe Nova')),
  localFile('Private library/Set B/guess.mp3', taggedMp3('The Horizon', 'Another Artist', 'Radio Edit')),
  localFile('Private library/Set B/Clara - Horizon Train (Club Mix).wav', taggedWave()),
)

test('reads ID3, WAV INFO and FLAC Vorbis tags without decoding audio', async () => {
  assert.deepEqual(await readLocalAudio(new Blob([taggedMp3('Новый свет', 'Zoe', 'Extended Mix')]), 'mp3'),
    { title:'Новый свет', artist:'Zoe', version:'Extended Mix' })
  assert.deepEqual(await readLocalAudio(new Blob([taggedWave('Horizon', 'Zoe')]), 'wav'), { title:'Horizon', artist:'Zoe' })
  assert.deepEqual(await readLocalAudio(new Blob([taggedFlac('Новый свет', 'Zoe', 'Club Mix')]), 'flac'),
    { title:'Новый свет', artist:'Zoe', version:'Club Mix' })
  assert.equal(await readLocalAudio(new Blob(['not music but named mp3']), 'mp3'), null)
})

test('restricts folders, traversals, same-root, untrusted prefixes, duplicate files and unplayable extension', async () => {
  const wave = taggedWave()
  const valid = localFile('Music/subdir/Artist - Song.wav', wave)
  const index = await indexLocalTracks([
    valid, valid, localFile('Music/../No.wav', wave), localFile('Other/wrong.wav', wave),
    localFile('Music/.hidden/unsafe.wav', wave), localFile('Music/https:cloud.wav', wave),
    localFile('Music/radio\nce.wav', wave), localFile('Music/Nope.mp3', Buffer.from('not audio')), localFile('Music/license.txt', wave),
  ])
  assert.equal(index.tracks.length, 1)
  assert.equal(index.folder, 'Music')
  assert.equal(index.rejected, 5)
  assert.equal(index.unreadable, 1)
  assert.equal(index.tracks[0].artist, 'Artist')
  assert.equal(index.tracks[0].title, 'Song')
})

test('ranks exact title/artist/version above remixes and near spellings; returns no unrelated matches', async () => {
  const tracks = await samples()
  const exact = searchLocalTracks(tracks, { title:'The Horizon (Extended Mix)', artist:'zoe nova', version:'' })
  assert.equal(exact[0].track.filename, 'funky A.wav')
  assert.equal(exact[0].exact, true)
  assert.equal(exact[1].track.filename, 'edit.wav')
  assert(exact.slice(1).every(row => !row.exact))
  const near = searchLocalTracks(tracks, { title:'the horizno', artist:'zoe nova', version:'' })
  assert(near.some(row => row.track.filename === 'funky A.wav'))
  assert(!near[0].exact)
  assert.deepEqual(searchLocalTracks(tracks, { title:'No such tune', artist:'Lazarus', version:'' }), [])
  const filename = searchLocalTracks(tracks, { title:'', artist:'Clara', version:'' })
  assert.equal(filename[0].track.titleSource, 'filename')
  assert.equal(filename[0].track.version, 'Club Mix')
})

test('exports only chosen portable references, with fixed English title and no private root/absolute paths', async () => {
  const [extended, edit] = await samples()
  assert.equal(NY27_PLAYLIST_FILE, 'NY27 Requests.m3u8')
  const output = makeNy27Playlist([edit, extended])
  assert.equal(output, '#EXTM3U\r\n#PLAYLIST:NY27 Requests\r\n' +
    '#EXTINF:-1,Zoe Nova - The Horizon (Radio Edit)\r\n./Set A/edit.wav\r\n' +
    '#EXTINF:-1,Zoë Nova - The Horizon (Extended Mix)\r\n./Set A/funky A.wav\r\n')
  assert(!output.includes('Private library'))
  assert(!output.includes('Another Artist'))
  assert.throws(() => makeNy27Playlist([]))
  assert.throws(() => makeNy27Playlist([extended, extended]))
  assert.throws(() => makeNy27Playlist([{...extended, relativePath:'../../music.wav'}]))
  assert.equal(await canReadTrack(extended), true)
  assert.equal(await canReadTrack({...extended, file: {...extended.file, slice() { return {arrayBuffer: () => Promise.reject(Error('gone')) } } } }), false)
})

test('cancellation never returns half-indexed data', async () => {
  const controller = new AbortController()
  await assert.rejects(indexLocalTracks([localFile('Music/ready.wav', taggedWave())], {
    signal: controller.signal, onProgress() { controller.abort() },
  }), { name:'AbortError' })
})

const now = () => 10_000
const grant = () => ({
  status:'ready', operatorConsole:true, analyzerTarget:true, playlist:'NY27 Requests',
  driveId:'selected-drive', driveLabel:'USB', checkedAt:now(),
})
const record = input => ({
  attemptId: input.attemptId, driveId: input.driveId, playlist: input.playlist, saved:true, queued:true,
})

test('no transfer provider-by-default, no unauthorized or unverified analyzer destination, no stale grant', async () => {
  const [track] = await samples()
  const unconnected = makeEngineDropFlow(null, { now })
  assert.deepEqual(await unconnected.inspect(), { status:'blocked', reason:'bridge' })
  assert.equal(await unconnected.send(track, grant()), null)
  let attempts = 0
  const provider = makeEngineDropFlow({ inspect: async () => ({ status:'blocked',reason:'sign-in' }),
    send: async input => { attempts++; return record(input) }, inspectAttempt: async () => null,
  }, { now })
  assert.deepEqual(await provider.inspect(), { status:'blocked', reason:'sign-in' })
  assert.equal(await provider.send(track, {...grant(), operatorConsole:false}), null)
  assert.equal(await provider.send(track, {...grant(), analyzerTarget:false}), null)
  assert.equal(await provider.send(track, {...grant(), playlist:'not NY27 Requests'}), null)
  assert.equal(usableEngineTarget({...grant(), checkedAt: now() - 46_000}, now()), false)
  assert.equal(attempts, 0)
})

test('queued acknowledgement, analysis, import and authoritative done stay distinct; file data has no path', async () => {
  const [track] = await samples()
  let job, attempts = 0
  const flow = makeEngineDropFlow({
    inspect: async () => grant(),
    send: async input => {
      attempts++
      assert.equal(input.filename, track.filename)
      assert.equal(input.audio.size, track.file.size)
      assert(input.audio instanceof Blob)
      assert(!('webkitRelativePath' in input.audio))
      assert(!('file' in input) && !('relativePath' in input))
      return record(input)
    },
    inspectAttempt: async input => ({...record(input), job}),
  }, { now, nonce: () => 'attempt-1' })
  const verified = await flow.inspect()
  assert.equal((await flow.send(track, verified)).phase, 'queued')
  assert.equal(await flow.send(track, verified), null)
  assert.equal(attempts, 1)
  job = { id:'job-a', state:'analyzing' }
  assert.equal((await flow.refresh(track)).phase, 'analyzing')
  job = { id:'job-a', state:'done' }
  assert.equal((await flow.refresh(track)).phase, 'analyzing')
  job = { id:'job-unrelated', state:'done', trackId:98 }
  assert.equal((await flow.refresh(track)).phase, 'analyzing')
  job = { id:'job-a', state:'importing' }
  assert.equal((await flow.refresh(track)).phase, 'importing')
  job = { id:'job-a', state:'done', trackId:98 }
  assert.equal((await flow.refresh(track)).phase, 'confirmed')
})

test('write may have happened despite lost reply; refresh is read-only, while saved-only is not imported', async () => {
  const [track, other] = await samples()
  let attempts = 0
  const flow = makeEngineDropFlow({
    inspect: async () => grant(),
    send: async () => { attempts++; throw Error('lost response') },
    inspectAttempt: async input => ({...record(input), queued:false}),
  }, { now, nonce: () => 'attempt-b' })
  assert.equal((await flow.send(track, grant())).phase, 'unknown')
  assert.equal((await flow.refresh(track)).phase, 'saved')
  assert.equal(await flow.send(track, grant()), null)
  assert.equal(attempts, 1)
  const onDisk = makeEngineDropFlow({ inspect:async () => grant(),
    send:async input => ({...record(input), queued:false}), inspectAttempt:async () => null,
  }, { now })
  assert.equal((await onDisk.send(other, grant())).phase, 'saved')
})

test('exact r4 response with renamed file, new qualified job, mismatched paths and duplicate ambiguity', () => {
  const path = '/media/disk'
  const savedRelative = 'Wi-Fi Drop/NY27 Requests/Title (2).flac'
  assert.deepEqual(parseR4DropReply({ saved:[savedRelative], imported:1, error:'optional' }),
    { savedRelative, queued:true })
  assert.deepEqual(parseR4DropReply({ saved:[savedRelative], imported:0 }), { savedRelative, queued:false })
  assert.equal(parseR4DropReply({ saved:['Wi-Fi Drop/other/Title.flac'], imported:1 }), null)
  assert.equal(parseR4DropReply({ saved:['Wi-Fi Drop/NY27 Requests/../Title.flac'], imported:1 }), null)
  assert.equal(parseR4DropReply({ saved:[savedRelative,'second.wav'], imported:1 }), null)
  const match = { id:'job-3', sessionId:'wifi-drop', playlist:'NY27 Requests',
    track:{ id:'drop:' + path + '/' + savedRelative }, state:'done', trackId:77 }
  const old = { ...match, id:'job-1' }
  const target = { drivePath:path, savedRelative, preUploadIds:new Set(['job-1']) }
  assert.deepEqual(exactR4DropJob({jobs:[old, match]}, target), {id:'job-3',state:'done', trackId:77})
  assert.equal(exactR4DropJob({jobs:[old]}, target), undefined)
  assert.equal(exactR4DropJob({jobs:[match,{...match,id:'job-4'}]}, target), undefined)
  assert.equal(exactR4DropJob({jobs:[{...match, playlist:'Another'}]}, target), undefined)
  assert.equal(exactR4DropJob({jobs:[match]}, {...target, drivePath:'/media/elsewhere'}), undefined)
  assert.deepEqual(exactR4DropJob({jobs:[{...match, state:'error', trackId:0, error:'detail'}]}, target),
    {id:'job-3', state:'failed', trackId:undefined})
})

test('clipboard and native prefill accept only two plain bounded fields and preserve author spelling', async () => {
  const {parseNy27TrackClipboard,parseNy27TrackPrefill} =
    await import('../web/src/components/ny27requests/ny27TrackPrefill.ts')
  const clean = { title:'Свет + (Extended Mix)', artist:'Zoë Nova' }
  assert.deepEqual(parseNy27TrackClipboard(clean.title+'\r\n'+clean.artist+'\r\n'), clean)
  assert.deepEqual(parseNy27TrackPrefill({ title:' '+clean.title+' ', artist:clean.artist }), clean)
  assert.equal(parseNy27TrackClipboard('Title\nArtist\nperson or request id'), null)
  assert.equal(parseNy27TrackClipboard('no separator'), null)
  assert.equal(parseNy27TrackPrefill({...clean, path:'F:\\private'}), null)
  assert.equal(parseNy27TrackPrefill({...clean, title:'a'.repeat(121)}), null)
})
