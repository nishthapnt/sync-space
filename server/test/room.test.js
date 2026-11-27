import { test } from 'node:test'
import assert from 'node:assert/strict'
import Message from '../models/Message.js'
import { MAX_MESSAGE_LENGTH, MAX_CANVAS_OBJECTS, PASSWORD_ATTEMPTS_PER_WINDOW } from '../socket/handlers.js'
import { setupServer, newRoom, connectClient, join, waitFor, expectNo, mark, PRIVATE_PASSWORD } from './helpers.js'

setupServer()

const path = (n = 0) => ({ type: 'path', id: `p${n}`, path: [['M', n, n], ['L', n + 1, n + 1]] })

test('joining a room that does not exist or has expired is refused', async () => {
  for (const roomId of [newRoom('missing'), newRoom('expired'), 'x'.repeat(100), 42]) {
    const socket = await connectClient()
    socket.emit('room:join', { roomId, username: 'alice' })
    assert.equal((await waitFor(socket, 'room:error')).error, 'not_found')
    await expectNo(socket, 'room:users', 0, 50)
  }
})

test('users get a stable id from the client and a per-connection id', async () => {
  const room = newRoom()
  const alice = await join(room, 'alice', { userId: 'u-alice' })
  const users = await waitFor(alice, 'room:users')
  assert.deepEqual(users, [{ id: alice.id, userId: 'u-alice', username: 'alice', color: '#fff', isOwner: false }])
})

test('bad chat messages are ignored and a failed save does not crash the server', async () => {
  const room = newRoom()
  const alice = await join(room, 'alice')
  const bob = await join(room, 'bob')

  let at = mark(bob)
  for (const content of ['', '   ', 42, null, undefined, 'a'.repeat(MAX_MESSAGE_LENGTH + 1)]) {
    alice.emit('message:send', { content })
  }
  alice.emit('message:send')
  await expectNo(bob, 'message:receive', at)

  const realCreate = Message.create
  Message.create = async () => { throw new Error('db down') }
  try {
    alice.emit('message:send', { content: 'hello' })
    assert.equal((await waitFor(alice, 'message:error')).error, 'Message could not be sent')
  } finally {
    Message.create = realCreate
  }

  // Server still up and working
  at = mark(bob)
  alice.emit('message:send', { content: 'hello again' })
  const msg = await waitFor(bob, 'message:receive', () => true, at)
  assert.equal(msg.content, 'hello again')
  assert.equal(msg.sender.username, 'alice')
})

test('canvas events only reach the room the sender joined', async () => {
  const roomA = newRoom()
  const roomB = newRoom()
  const alice = await join(roomA, 'alice')
  const bob = await join(roomB, 'bob')
  const outsider = await connectClient() // never joined

  const at = mark(bob)
  alice.emit('canvas:draw', { roomId: roomB, object: path() })
  alice.emit('canvas:clear', { roomId: roomB })
  outsider.emit('canvas:draw', { roomId: roomB, object: path() })
  outsider.emit('canvas:clear', { roomId: roomB })
  outsider.emit('cursor:move', { roomId: roomB, x: 1, y: 1, username: 'fake' })
  await expectNo(bob, 'canvas:draw', at)
  await expectNo(bob, 'canvas:clear', at, 0)
  await expectNo(bob, 'cursor:move', at, 0)
})

test('late joiners receive the drawing so far; non-path objects are rejected', async () => {
  const room = newRoom()
  const alice = await join(room, 'alice')
  alice.emit('canvas:draw', { object: path(1) })
  alice.emit('canvas:draw', { object: path(2) })
  alice.emit('canvas:draw', { object: { type: 'image', id: 'img', src: 'https://evil.example/x.png' } })
  await waitFor(alice, 'canvas:state', (d) => d.history.length === 2, 1) // resync after the rejected one

  const bob = await join(room, 'bob')
  const { history } = await waitFor(bob, 'canvas:state')
  assert.deepEqual(history, [path(1), path(2)])
})

test('the canvas stops accepting strokes when full and resyncs the sender', async () => {
  const room = newRoom()
  const alice = await join(room, 'alice')
  const bob = await join(room, 'bob')
  // Fill the board in batches (single strokes this fast would hit the rate limit)
  for (let start = 0; start < MAX_CANVAS_OBJECTS; start += 500) {
    alice.emit('canvas:restore', { objects: Array.from({ length: 500 }, (_, i) => path(start + i)) })
  }
  await waitFor(bob, 'canvas:add', (d) => d.objects.at(-1).id === `p${MAX_CANVAS_OBJECTS - 1}`, 0, 5000)

  const at = mark(bob)
  alice.emit('canvas:draw', { object: path(-1) })
  const state = await waitFor(alice, 'canvas:state', (d) => d.full)
  assert.equal(state.history.length, MAX_CANVAS_OBJECTS)
  await expectNo(bob, 'canvas:draw', at)
})

test('cursors carry the sender identity from the server and are cleared on leave', async () => {
  const room = newRoom()
  const alice = await join(room, 'alice')
  const bob = await join(room, 'bob')

  alice.emit('cursor:move', { x: 5, y: 6, username: 'spoofed', color: 'red' })
  const cursor = await waitFor(bob, 'cursor:move')
  assert.deepEqual(cursor, { id: alice.id, x: 5, y: 6, username: 'alice', color: '#fff' })

  const aliceId = alice.id
  alice.emit('typing:start')
  await waitFor(bob, 'typing:start')
  alice.disconnect()
  assert.equal((await waitFor(bob, 'cursor:leave')).id, aliceId)
  assert.equal((await waitFor(bob, 'typing:stop')).username, 'alice')
})

test('strokes need a unique id; strokes can be removed and transformed by id', async () => {
  const room = newRoom()
  const alice = await join(room, 'alice')
  const bob = await join(room, 'bob')

  let at = mark(bob)
  alice.emit('canvas:draw', { object: { ...path(1), id: undefined } }) // no id
  alice.emit('canvas:draw', { object: path(1) })
  alice.emit('canvas:draw', { object: path(1) }) // duplicate id
  alice.emit('canvas:draw', { object: path(2) })
  await waitFor(bob, 'canvas:draw', (d) => d.object.id === 'p2', at)
  assert.equal(bob.log.slice(at).filter((e) => e.event === 'canvas:draw').length, 2)

  at = mark(alice)
  bob.emit('canvas:update', { id: 'p1', props: { left: 50, top: 60, angle: 'x', scaleX: Infinity, evil: 1 } })
  const update = await waitFor(alice, 'canvas:update', () => true, at)
  assert.deepEqual(update, { id: 'p1', props: { left: 50, top: 60 } })

  bob.emit('canvas:remove', { ids: ['p2', 'nope'] })
  assert.deepEqual((await waitFor(alice, 'canvas:remove', () => true, at)).ids.sort(), ['nope', 'p2'])

  const carol = await join(room, 'carol')
  const { history } = await waitFor(carol, 'canvas:state')
  assert.deepEqual(history.map((p) => [p.id, p.left, p.top]), [['p1', 50, 60]])
})

test('private rooms need the right password', async () => {
  const room = newRoom('private')

  const noPassword = await connectClient()
  noPassword.emit('room:join', { roomId: room, username: 'eve' })
  assert.equal((await waitFor(noPassword, 'room:error')).error, 'password_required')

  noPassword.emit('room:join', { roomId: room, username: 'eve', password: 'guess' })
  assert.equal((await waitFor(noPassword, 'room:error', (d) => d.error === 'wrong_password')).error, 'wrong_password')
  await expectNo(noPassword, 'room:users', 0, 50)

  // Same connection can retry with the right password
  noPassword.emit('room:join', { roomId: room, username: 'eve', password: PRIVATE_PASSWORD })
  await waitFor(noPassword, 'room:users')
})

test('repeated wrong passwords get the connection dropped', async () => {
  const room = newRoom('private')
  const socket = await connectClient()
  const dropped = new Promise((resolve) => socket.on('disconnect', resolve))
  for (let i = 0; i < 5; i++) socket.emit('room:join', { roomId: room, password: `wrong${i}` })
  await dropped
})

test('reactions toggle per user and only for allowed emoji', async () => {
  const room = newRoom()
  const alice = await join(room, 'alice', { userId: 'u-alice' })
  const bob = await join(room, 'bob', { userId: 'u-bob' })

  alice.emit('message:send', { content: 'hi' })
  const { _id: messageId, reactions } = await waitFor(bob, 'message:receive')
  assert.deepEqual(reactions, {})

  let at = mark(alice)
  bob.emit('message:react', { messageId, emoji: '💩' }) // not allowed
  bob.emit('message:react', { messageId: 'm-unknown', emoji: '👍' })
  await expectNo(alice, 'message:reactions', at)

  bob.emit('message:react', { messageId, emoji: '👍' })
  alice.emit('message:react', { messageId, emoji: '👍' })
  const both = await waitFor(alice, 'message:reactions', (d) => d.reactions['👍']?.length === 2, at)
  assert.deepEqual(both.reactions['👍'].sort(), ['u-alice', 'u-bob'])

  at = mark(alice)
  bob.emit('message:react', { messageId, emoji: '👍' }) // toggle off
  assert.deepEqual((await waitFor(alice, 'message:reactions', () => true, at)).reactions, { '👍': ['u-alice'] })

  // Reacting from another room does nothing
  const outsider = await join(newRoom(), 'mallory')
  at = mark(alice)
  outsider.emit('message:react', { messageId, emoji: '🎉' })
  await expectNo(alice, 'message:reactions', at)
})

test('users can rename themselves and change colour', async () => {
  const room = newRoom()
  const alice = await join(room, 'alice')
  const bob = await join(room, 'bob')

  const at = mark(bob)
  alice.emit('user:update', { username: '  Alicia  ', color: 'not-a-colour' })
  const users = await waitFor(bob, 'room:users', (list) => list.some((u) => u.username === 'Alicia'), at)
  assert.equal(users.find((u) => u.id === alice.id).color, '#fff')

  alice.emit('user:update', { username: '', color: '#123456' })
  const after = await waitFor(bob, 'room:users', (list) => list.some((u) => u.color === '#123456'), at)
  assert.equal(after.find((u) => u.id === alice.id).username, 'Alicia')

  alice.emit('cursor:move', { x: 1, y: 2 })
  assert.equal((await waitFor(bob, 'cursor:move', () => true, at)).username, 'Alicia')
})

test('sticky notes are accepted and their text can be edited; paths cannot take text', async () => {
  const room = newRoom()
  const alice = await join(room, 'alice')
  const bob = await join(room, 'bob')
  const note = { type: 'textbox', id: 'n1', text: 'Buy milk', left: 10, top: 20, width: 200, fontSize: 20, backgroundColor: '#f5c842', fill: '#1c1c1f' }

  let at = mark(bob)
  alice.emit('canvas:draw', { object: note })
  assert.deepEqual((await waitFor(bob, 'canvas:draw', () => true, at)).object, note)

  alice.emit('canvas:draw', { object: path(1) })
  await waitFor(bob, 'canvas:draw', (d) => d.object.id === 'p1', at)

  at = mark(bob)
  alice.emit('canvas:update', { id: 'p1', props: { text: 'nope' } }) // text isn't a path property
  alice.emit('canvas:update', { id: 'n1', props: { text: 'Buy oat milk', width: 260 } })
  assert.deepEqual((await waitFor(bob, 'canvas:update', () => true, at)), { id: 'n1', props: { text: 'Buy oat milk', width: 260 } })
  await new Promise((r) => setTimeout(r, 100))
  assert.equal(bob.log.slice(at).filter((e) => e.event === 'canvas:update').length, 1)
})

test('unsafe parts of canvas objects are stripped before anyone else sees them', async () => {
  const room = newRoom()
  const alice = await join(room, 'alice')
  const bob = await join(room, 'bob')

  const at = mark(bob)
  alice.emit('canvas:draw', {
    object: {
      ...path(7),
      stroke: '#ff0000',
      fill: { type: 'pattern', source: 'https://evil.example/track.png' },
      clipPath: { type: 'image', src: 'https://evil.example/x.png' },
      shadow: { color: 'red', blur: 5 },
      onload: 'alert(1)',
    },
  })
  const { object } = await waitFor(bob, 'canvas:draw', () => true, at)
  assert.deepEqual(object, { ...path(7), stroke: '#ff0000' })

  // Bad path data is rejected outright
  const before = mark(bob)
  alice.emit('canvas:draw', { object: { type: 'path', id: 'bad', path: [['M', 'javascript:'], ['L', 1, 1]] } })
  await expectNo(bob, 'canvas:draw', before)
})

// Keep last: it uses up this test process's password attempts for localhost
test('too many wrong passwords from one IP are refused across connections', async () => {
  const room = newRoom('private')
  for (let i = 0; i < PASSWORD_ATTEMPTS_PER_WINDOW; i++) {
    const socket = await connectClient()
    socket.emit('room:join', { roomId: room, password: `wrong${i}` })
    await waitFor(socket, 'room:error', () => true, 0, 3000)
    socket.disconnect()
  }

  const socket = await connectClient()
  socket.emit('room:join', { roomId: room, password: PRIVATE_PASSWORD }) // even the right one
  assert.equal((await waitFor(socket, 'room:error')).error, 'too_many_attempts')
})
