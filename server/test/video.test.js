import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setupServer, newRoom, join, waitFor, expectNo, mark } from './helpers.js'

const URL_A = 'https://example.com/a.mp4'
const URL_B = 'https://example.com/b.mp4'
const URL_C = 'https://example.com/c.mp4'

setupServer()

test('first user to join becomes host and later joiners see the same host', async () => {
  const room = newRoom()
  const host = await join(room, 'alice')
  const viewer = await join(room, 'bob')

  const { hostId } = await waitFor(host, 'video:host')
  assert.equal(hostId, host.id)
  assert.equal((await waitFor(viewer, 'video:host')).hostId, host.id)
})

test('host leaving hands host to the longest-present user', async () => {
  const room = newRoom()
  const host = await join(room, 'alice')
  const second = await join(room, 'bob')
  const third = await join(room, 'carol')

  const at = mark(third)
  host.disconnect()

  assert.equal((await waitFor(second, 'video:host', (d) => d.hostId === second.id)).hostId, second.id)
  assert.equal((await waitFor(third, 'video:host', (d) => d.hostId === second.id, at)).hostId, second.id)
})

test('anyone in the room can add to the queue; the first item starts loading', async () => {
  const room = newRoom()
  const host = await join(room, 'alice')
  const viewer = await join(room, 'bob')

  viewer.emit('queue:add', { url: URL_A })
  const { queue } = await waitFor(host, 'queue:update', (d) => d.queue.length === 1)
  assert.equal(queue[0].url, URL_A)

  const setUrl = await waitFor(host, 'video:setUrl')
  assert.equal(setUrl.url, URL_A)
  assert.equal(setUrl.itemId, queue[0].id)
  assert.equal(setUrl.autoplay, false)
})

test('invalid URLs are rejected', async () => {
  const room = newRoom()
  const host = await join(room, 'alice')

  const at = mark(host)
  for (const url of ['not a url', 'javascript:alert(1)', 'ftp://example.com/x', 42, null, 'https://x.com/' + 'a'.repeat(2100)]) {
    host.emit('queue:add', { url })
  }
  host.emit('queue:add') // no payload at all
  await expectNo(host, 'queue:update', at)
})

test('queue:next advances through the queue, autoplays, and stops at the end', async () => {
  const room = newRoom()
  const host = await join(room, 'alice')
  const viewer = await join(room, 'bob')

  host.emit('queue:add', { url: URL_A })
  host.emit('queue:add', { url: URL_B })
  const { queue } = await waitFor(viewer, 'queue:update', (d) => d.queue.length === 2)

  // A viewer cannot advance the queue
  let at = mark(host)
  viewer.emit('queue:next')
  await expectNo(host, 'video:setUrl', at)

  at = mark(viewer)
  host.emit('queue:next')
  const next = await waitFor(viewer, 'video:setUrl', () => true, at)
  assert.deepEqual([next.url, next.itemId, next.autoplay], [URL_B, queue[1].id, true])

  // Already on the last item: nothing more to play
  at = mark(viewer)
  host.emit('queue:next')
  await expectNo(viewer, 'video:setUrl', at)
})

test('queue:play jumps to an item and queue:remove drops it', async () => {
  const room = newRoom()
  const host = await join(room, 'alice')
  const viewer = await join(room, 'bob')

  for (const url of [URL_A, URL_B, URL_C]) host.emit('queue:add', { url })
  const { queue } = await waitFor(viewer, 'queue:update', (d) => d.queue.length === 3)

  let at = mark(viewer)
  host.emit('queue:play', { id: queue[2].id })
  assert.equal((await waitFor(viewer, 'video:setUrl', () => true, at)).url, URL_C)

  at = mark(viewer)
  host.emit('queue:remove', { id: queue[1].id })
  const updated = await waitFor(viewer, 'queue:update', () => true, at)
  assert.deepEqual(updated.queue.map((q) => q.url), [URL_A, URL_C])

  // Unknown ids are ignored
  at = mark(viewer)
  host.emit('queue:play', { id: 'nope' })
  await expectNo(viewer, 'video:setUrl', at)
})

test('anyone can play, pause and seek for everyone, and bad timestamps are ignored', async () => {
  const room = newRoom()
  const host = await join(room, 'alice')
  const viewer = await join(room, 'bob')
  const outsider = await join(newRoom(), 'mallory')
  host.emit('queue:add', { url: URL_A })
  await waitFor(viewer, 'video:setUrl')

  // A viewer's play, pause and seek reach the host
  let at = mark(host)
  viewer.emit('video:play', { timestamp: 10 })
  assert.equal((await waitFor(host, 'video:play', () => true, at)).timestamp, 10)
  viewer.emit('video:pause', { timestamp: 11 })
  assert.equal((await waitFor(host, 'video:pause', () => true, at)).timestamp, 11)
  viewer.emit('video:seek', { timestamp: 20 })
  assert.equal((await waitFor(host, 'video:seek', () => true, at)).timestamp, 20)

  // ...and the host's reach the viewer
  at = mark(viewer)
  host.emit('video:play', { timestamp: 20 })
  assert.equal((await waitFor(viewer, 'video:play', () => true, at)).timestamp, 20)

  // Someone outside the room can't control it
  at = mark(host)
  outsider.emit('video:pause', { timestamp: 5 })
  await expectNo(host, 'video:pause', at)

  at = mark(viewer)
  for (const timestamp of [-1, NaN, Infinity, '5', undefined]) host.emit('video:pause', { timestamp })
  await expectNo(viewer, 'video:pause', at)
})

test("a host heartbeat sent just after someone pauses doesn't undo the pause", async () => {
  const room = newRoom()
  const host = await join(room, 'alice')
  const viewer = await join(room, 'bob')
  host.emit('queue:add', { url: URL_A })
  await waitFor(viewer, 'video:setUrl')

  viewer.emit('video:pause', { timestamp: 40 })
  await waitFor(host, 'video:pause')

  // The host's heartbeat crossed the pause in flight and still says "playing"
  const at = mark(viewer)
  host.emit('video:sync', { timestamp: 41, playing: true })
  await expectNo(viewer, 'video:sync', at)

  const late = await join(room, 'carol')
  const state = await waitFor(late, 'video:state')
  assert.deepEqual([state.playing, state.timestamp], [false, 40])
})

test('a late joiner receives host, queue and the current state with elapsed time added', async () => {
  const room = newRoom()
  const host = await join(room, 'alice')
  host.emit('queue:add', { url: URL_A })
  await waitFor(host, 'video:setUrl')
  host.emit('video:play', { timestamp: 30 })
  await new Promise((r) => setTimeout(r, 1100))

  const late = await join(room, 'bob')
  const state = await waitFor(late, 'video:state')
  assert.equal(state.url, URL_A)
  assert.equal(state.playing, true)
  assert.ok(state.timestamp >= 31 && state.timestamp < 33, `timestamp was ${state.timestamp}`)
  assert.equal((await waitFor(late, 'queue:update')).queue.length, 1)
  assert.equal((await waitFor(late, 'video:host')).hostId, host.id)
})

test('removing the playing item makes "next" continue from where it was', async () => {
  const room = newRoom()
  const host = await join(room, 'alice')
  const viewer = await join(room, 'bob')

  for (const url of [URL_A, URL_B, URL_C]) host.emit('queue:add', { url })
  const { queue } = await waitFor(viewer, 'queue:update', (d) => d.queue.length === 3)

  let at = mark(viewer)
  host.emit('queue:play', { id: queue[1].id }) // B playing
  await waitFor(viewer, 'video:setUrl', () => true, at)

  at = mark(viewer)
  host.emit('queue:remove', { id: queue[1].id }) // remove B while it plays
  host.emit('queue:remove', { id: queue[0].id }) // and A, which was before it
  await waitFor(viewer, 'queue:update', (d) => d.queue.length === 1, at)

  at = mark(viewer)
  host.emit('queue:next')
  assert.equal((await waitFor(viewer, 'video:setUrl', () => true, at)).url, URL_C)
})

test('the host can hand control to another user in the room', async () => {
  const room = newRoom()
  const host = await join(room, 'alice')
  const viewer = await join(room, 'bob')
  const outsider = await join(newRoom(), 'mallory')

  let at = mark(host)
  viewer.emit('video:setHost', { id: viewer.id }) // not the host
  host.emit('video:setHost', { id: outsider.id }) // not in the room
  await expectNo(host, 'video:host', at)

  host.emit('video:setHost', { id: viewer.id })
  assert.equal((await waitFor(host, 'video:host', () => true, at)).hostId, viewer.id)

  // The old host can no longer manage the queue
  viewer.emit('queue:add', { url: URL_A })
  const { queue } = await waitFor(viewer, 'queue:update', (d) => d.queue.length === 1)
  at = mark(viewer)
  host.emit('queue:remove', { id: queue[0].id })
  await expectNo(viewer, 'queue:update', at)
})

test('queue items get a title from the provider when one is available', async () => {
  const room = newRoom()
  const host = await join(room, 'alice')
  host.emit('queue:add', { url: 'https://www.youtube.com/watch?v=abc123' })
  host.emit('queue:add', { url: URL_B })

  const { queue } = await waitFor(host, 'queue:update', (d) => d.queue[0]?.title === 'A YouTube Video')
  assert.equal(queue[1].title ?? null, null)
})
