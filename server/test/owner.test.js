import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setupServer, newRoom, connectClient, join, waitFor, expectNo, mark, OWNER_KEY, savedBoards } from './helpers.js'

setupServer()

const path = (n) => ({ type: 'path', id: `p${n}`, path: [['M', n, n], ['L', n + 1, n + 1]] })

test('only the holder of the owner key is marked as owner', async () => {
  const room = newRoom('owned')
  const owner = await join(room, 'olive', { ownerKey: OWNER_KEY })
  const guest = await join(room, 'gus', { ownerKey: 'wrong-key' })
  const users = await waitFor(guest, 'room:users', (list) => list.length === 2)
  assert.deepEqual(users.map((u) => [u.username, u.isOwner]), [['olive', true], ['gus', false]])
  assert.ok(owner.connected)
})

test('a locked board only accepts changes from the owner', async () => {
  const room = newRoom('owned')
  const owner = await join(room, 'olive', { ownerKey: OWNER_KEY })
  const guest = await join(room, 'gus')

  let at = mark(owner)
  guest.emit('room:setBoardLocked', { locked: true }) // not the owner
  await expectNo(owner, 'room:settings', at)

  owner.emit('room:setBoardLocked', { locked: true })
  assert.equal((await waitFor(guest, 'room:settings', (d) => d.boardLocked)).boardLocked, true)

  at = mark(owner)
  guest.emit('canvas:draw', { object: path(1) })
  assert.equal((await waitFor(guest, 'canvas:state', (d) => d.locked)).locked, true)
  guest.emit('canvas:clear')
  await expectNo(owner, 'canvas:draw', at)
  await expectNo(owner, 'canvas:clear', at, 0)

  owner.emit('canvas:draw', { object: path(2) })
  assert.equal((await waitFor(guest, 'canvas:draw')).object.id, 'p2')

  // Late joiners learn the board is locked
  const late = await join(room, 'lee')
  assert.equal((await waitFor(late, 'room:settings')).boardLocked, true)
})

test('the owner can remove someone, who then cannot rejoin with the same identity', async () => {
  const room = newRoom('owned')
  const owner = await join(room, 'olive', { ownerKey: OWNER_KEY, userId: 'u-olive' })
  const guest = await join(room, 'gus', { userId: 'u-gus' })
  const other = await join(room, 'ann', { userId: 'u-ann' })

  // Guests can't remove anyone
  let at = mark(owner)
  other.emit('room:kick', { id: guest.id })
  await expectNo(guest, 'room:error', at)

  const gone = new Promise((resolve) => guest.on('disconnect', resolve))
  owner.emit('room:kick', { id: guest.id })
  assert.equal((await waitFor(guest, 'room:error')).error, 'removed')
  await gone
  await waitFor(owner, 'room:users', (list) => list.length === 2)

  const again = await connectClient()
  again.emit('room:join', { roomId: room, username: 'gus', userId: 'u-gus' })
  assert.equal((await waitFor(again, 'room:error')).error, 'removed')
})

test('the owner can delete the room for everyone', async () => {
  const room = newRoom('owned')
  const owner = await join(room, 'olive', { ownerKey: OWNER_KEY })
  const guest = await join(room, 'gus')
  owner.emit('canvas:draw', { object: path(1) })
  await waitFor(guest, 'canvas:draw')

  guest.emit('room:delete') // ignored
  await expectNo(owner, 'room:error', 0)

  owner.emit('room:delete')
  assert.equal((await waitFor(guest, 'room:error')).error, 'deleted')
  assert.equal((await waitFor(owner, 'room:error')).error, 'deleted')
  assert.equal(savedBoards.has(room), false)

  const late = await connectClient()
  late.emit('room:join', { roomId: room, username: 'lee' })
  assert.equal((await waitFor(late, 'room:error')).error, 'not_found')
})

test('the owner gets into their own private room without the password', async () => {
  const room = newRoom('private-owned')
  const stranger = await connectClient()
  stranger.emit('room:join', { roomId: room, username: 'eve', ownerKey: 'nope' })
  assert.equal((await waitFor(stranger, 'room:error')).error, 'password_required')

  const owner = await join(room, 'olive', { ownerKey: OWNER_KEY }) // no password given
  assert.equal((await waitFor(owner, 'room:users'))[0].isOwner, true)
})
