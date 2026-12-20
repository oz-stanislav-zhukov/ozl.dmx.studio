import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  canSetNy27Status, getNy27OrdersControl, mustClearNy27Rows,
  nextNy27OrderId, ny27DuplicateRequests, ny27OrderGroup,
} from '../web/src/components/ny27/ny27OrdersApi.ts'

const make = (id, status, title = 'Across the Horizon', artist = 'Northern Station') =>
  ({ id, status, title, artist, name: 'Synthetic guest', revision: 1, createdAt: 1798866000000 })

test('identifies native per-purpose desktop bridge, not an older prefill bridge or partial stub', () => {
  assert.equal(getNy27OrdersControl({ ozlNy27Requests: { onPrefill() {} } }), null)
  assert.equal(getNy27OrdersControl({ ozlNy27Orders: { list() {} } }), null)
  const bridge = { list() {}, status() {}, setStatus() {} }
  assert.equal(getNy27OrdersControl({ ozlNy27Orders: bridge }), bridge)
})

test('queue is FIFO, history stable, next focus never keys off an optimistic list', () => {
  const rows = [make('d', 'played'), make('c', 'queued'), make('b', 'canceled'), make('a', 'queued')]
  const group = ny27OrderGroup(rows, 'queued')
  assert.deepEqual(group.map(row => row.id), ['a', 'c'])
  assert.deepEqual(ny27OrderGroup(rows, 'played').map(row => row.id), ['d'])
  assert.deepEqual(ny27OrderGroup(rows, 'canceled').map(row => row.id), ['b'])
  assert.equal(nextNy27OrderId(group, 'a'), 'c')
  assert.equal(nextNy27OrderId(group, 'c'), 'a')
  assert.equal(nextNy27OrderId(group, 'd'), undefined)
  assert.equal(nextNy27OrderId([rows[0]], 'd'), undefined)
})

test('duplicates use normalized title and artist without hiding different tracks', () => {
  const rows = [
    make('a', 'queued', 'Cafe\u0301   Edit'),
    make('b', 'queued', 'CAFÉ Edit '),
    make('c', 'queued', 'CAFÉ Edit (Radio Mix)'),
    make('d', 'queued', 'CAFÉ Edit', 'Other artist'),
  ]
  assert.deepEqual([...ny27DuplicateRequests(rows)], ['b'])
})

test('only server-supported reversible status changes; denied/expired sessions wipe admin data', () => {
  for (const status of ['queued', 'played', 'canceled']) {
    assert.equal(canSetNy27Status(status, status), false)
  }
  assert.equal(canSetNy27Status('queued', 'played'), true)
  assert.equal(canSetNy27Status('queued', 'canceled'), true)
  assert.equal(canSetNy27Status('canceled', 'queued'), true)
  assert.equal(canSetNy27Status('played', 'queued'), true)
  assert.equal(canSetNy27Status('canceled', 'played'), false)
  assert.equal(canSetNy27Status('played', 'canceled'), false)
  for (const code of ['rejected', 'not-configured', 'signed-out', 'storage-error', 'service-disabled']) {
    assert.equal(mustClearNy27Rows(code), true)
  }
  for (const code of ['unavailable', 'rate-limited', 'unknown-outcome']) {
    assert.equal(mustClearNy27Rows(code), false)
  }
})
