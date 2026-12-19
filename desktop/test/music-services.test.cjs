'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { allowed, destination } = require('../music-services.cjs')

test('track text stays a single query on the chosen music site', () => {
  const query = 'Тест & remix #1 / +?&q=other'
  for (const id of ['vk', 'tidal']) {
    const u = new URL(destination(id,query))
    assert.deepEqual(u.searchParams.getAll('q'),[query])
    assert.equal(u.hash,'')
    assert(allowed(id,u.href))
    assert(allowed(id,destination(id,'')))
    assert(!allowed(id === 'vk' ? 'tidal' : 'vk',u.href))
  }
  assert.equal(new URL(destination('vk',query)).searchParams.get('section'),'search')
  assert.throws(() => destination('other',''))
  assert.throws(() => destination('vk','a'.repeat(257)))
  assert.throws(() => destination('tidal','a\nb'))
})

test('the web player can navigate only to its own HTTPS hosts', () => {
  assert(allowed('vk','https://id.vk.com/'))
  assert(allowed('tidal','https://login.tidal.com/'))
  for (const url of ['https://vk.ru.invalid/','https://uservk.ru/', 'https://u@vk.ru/',
    'http://vk.ru/', 'file:///tmp/test', 'https://vk.ru:5555/', 'http://127.0.0.1:17835/']) {
    assert.equal(allowed('vk',url),false)
  }
})
