import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'

const go = fs.readFileSync('controller-helper/dmx-studio/show_tuning.go', 'utf8')
const copy = fs.readFileSync('web/src/i18n/lightLooks.ts', 'utf8')
const keys = [...go.matchAll(/^\t\{"([a-zA-Z.]+)", /gm)].map(m => m[1])

test('every helper light setting has a Russian and an English name in Studio', () => {
  assert(keys.length > 40)
  for (const half of copy.split('const en: typeof ru')) {
    for (const key of keys) {
      const [device, group, row] = key.split('.')
      assert(half.includes(`'${device}.${group}':`), 'group ' + key)
      assert(half.includes(`'${key}':`) || new RegExp(`\\b${row}: `).test(half), 'row ' + key)
    }
  }
})
