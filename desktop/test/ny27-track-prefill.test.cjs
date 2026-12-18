'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { NY27_ADMIN_URL, NY27_ORIGIN, NY27_TRACK_WINDOW, lockNy27Window, ny27TrackIntent } = require('../ny27.cjs')

const exact = (title, artist) => NY27_ADMIN_URL + '#ny27-studio-track-v1?' + new URLSearchParams({ title, artist })
const trackURL = exact('Свет & Night + Extended Mix', 'Zoë Nova')

test('fixed Admin URL and canonical fragment accept only bounded title and artist', () => {
  assert.deepEqual(ny27TrackIntent(trackURL), { title:'Свет & Night + Extended Mix', artist:'Zoë Nova' })
  for (const bad of [
    trackURL.replace('https:', 'http:'), trackURL.replace('.com/admin', '.com.example/admin'),
    trackURL.replace('/admin', '/admin/'), trackURL.replace('/admin#', '/admin?x=1#'),
    trackURL.replace('/admin#', '/stream#'), trackURL.replace('https://', 'https://user@'),
    trackURL + '&id=8', trackURL + '&name=somebody', trackURL + '&path=C%3A%5Cmusic',
    trackURL + '&artist=other', trackURL + '&intent=load', trackURL + '&csrf=no',
    exact('x', ''), exact('a'.repeat(121), 'b'), exact('a\nb', 'c'),
    exact('a\u202eb', 'c'), 'file:///F:/music', NY27_TRACK_WINDOW,
  ]) assert.equal(ny27TrackIntent(bad), null, bad)
})

function mockLock(onTrackIntent) {
  const contents = Object.assign(new EventEmitter(), {
    getURL: () => NY27_TRACK_WINDOW,
    setWindowOpenHandler(handler) { this.popup = handler },
    setWebRTCIPHandlingPolicy() {},
  })
  const win = Object.assign(new EventEmitter(), { webContents: contents, isFocused: () => true })
  lockNy27Window(win, NY27_ORIGIN, onTrackIntent)
  return { contents, win }
}
test('only a single recent foreground action in the actual Admin frame relays plain data; all popups stay denied', () => {
  const seen = []
  const { contents, win } = mockLock(track => seen.push(track))
  const details = { url:trackURL, referrer:{url:''}, disposition:'foreground-tab' }
  assert.deepEqual(contents.popup(details), { action:'deny' }) // synthetic/no recent input
  assert.equal(seen.length, 0)
  contents.emit('before-mouse-event',{}, { type:'mouseUp', button:'right' })
  contents.popup(details)
  assert.equal(seen.length, 0)
  contents.emit('before-mouse-event',{}, { type:'mouseUp', button:'left' })
  contents.popup({...details, disposition:'background-tab'})
  contents.popup({...details, postBody:{data:[]}})
  contents.popup({...details, referrer:{url:'https://example.invalid/admin'}})
  assert.equal(seen.length, 0)
  assert.deepEqual(contents.popup(details), { action:'deny' })
  contents.popup(details) // gesture already consumed
  assert.equal(seen.length, 1)
  assert.deepEqual(Object.keys(seen[0]).sort(), ['artist','title'])
  contents.emit('before-input-event',{}, {type:'keyDown',key:'Enter'})
  win.emit('blur')
  contents.popup(details)
  assert.equal(seen.length, 1)
  contents.emit('before-input-event',{}, {type:'keyDown',key:'Enter'})
  contents.emit('did-start-navigation',{})
  contents.popup(details)
  assert.equal(seen.length, 1)
  contents.emit('before-input-event',{}, {type:'keyDown',key:'Enter'})
  contents.getURL = () => NY27_ADMIN_URL
  contents.popup(details)
  assert.equal(seen.length, 1)
})

test('no accept path exists without the local callback (including Mac/light-only)', () => {
  const { contents } = mockLock(undefined)
  const disposition = 'foreground-tab'
  contents.emit('before-mouse-event',{}, {type:'mouseUp',button:'left'})
  assert.deepEqual(contents.popup({url:trackURL,disposition}), {action:'deny'})
  assert.equal(contents.listenerCount('before-mouse-event'), 0)
})
