import { test } from 'node:test'
import assert from 'node:assert/strict'
import Message from '../models/Message.js'
import { HISTORY_PAGE, EVENT_LIMITS } from '../socket/handlers.js'
import { setupServer, newRoom, join, waitFor, mark } from './helpers.js'

setupServer()

const path = (n) => ({ type: 'path', id: `p${n}`, path: [['M', n, n], ['L', n + 1, n + 1]] })
const note = { type: 'textbox', id: 'n1', text: 'hello', left: 0, top: 0, width: 100 }

async function emptyRoom(socket) {
  socket.disconnect()
  await new Promise((r) => setTimeout(r, 50)) // let the server forget the room
}

test('the board survives everyone leaving (as it would a restart)', async () => {
  const room = newRoom()
  const alice = await join(room, 'alice')
  for (const obj of [path(1), path(2), path(3), note]) alice.emit('canvas:draw', { object: obj })
  alice.emit('canvas:update', { id: 'n1', props: { text: 'edited', left: 40 } })
  alice.emit('canvas:remove', { ids: ['p2'] })
  await new Promise((r) => setTimeout(r, 100))
  await emptyRoom(alice)

  const bob = await join(room, 'bob')
  const { history } = await waitFor(bob, 'canvas:state')
  assert.deepEqual(history.map((o) => o.id), ['p1', 'p3', 'n1'])
  assert.deepEqual([history[2].text, history[2].left], ['edited', 40])

  bob.emit('canvas:clear')
  await new Promise((r) => setTimeout(r, 50))
  await emptyRoom(bob)
  const carol = await join(room, 'carol')
  assert.deepEqual((await waitFor(carol, 'canvas:state')).history, [])
})

test('chat history arrives newest page first, and older pages on request', async () => {
  const room = newRoom()
  const total = HISTORY_PAGE * 2 + 20
  for (let i = 0; i < total; i++) await Message.create({ roomId: room, sender: { username: 'x' }, content: `msg ${i}`, timestamp: new Date() })

  const alice = await join(room, 'alice')
  const first = await waitFor(alice, 'room:history')
  assert.equal(first.hasMore, true)
  assert.equal(first.messages.length, HISTORY_PAGE)
  assert.equal(first.messages.at(-1).content, `msg ${total - 1}`) // the newest, not the oldest

  let at = mark(alice)
  alice.emit('messages:older', { before: first.messages[0]._id })
  const second = await waitFor(alice, 'messages:older', () => true, at)
  assert.equal(second.hasMore, true)
  assert.equal(second.messages.at(-1).content, `msg ${total - HISTORY_PAGE - 1}`)

  at = mark(alice)
  alice.emit('messages:older', { before: second.messages[0]._id })
  const third = await waitFor(alice, 'messages:older', () => true, at)
  assert.equal(third.hasMore, false)
  assert.deepEqual(third.messages.map((m) => m.content), Array.from({ length: 20 }, (_, i) => `msg ${i}`))
})

test('message floods are cut off per connection', async () => {
  const room = newRoom()
  const alice = await join(room, 'alice')
  const bob = await join(room, 'bob')

  for (let i = 0; i < EVENT_LIMITS.message + 5; i++) alice.emit('message:send', { content: `spam ${i}` })
  const { error } = await waitFor(alice, 'message:error')
  assert.match(error, /too fast/)
  await new Promise((r) => setTimeout(r, 100))
  assert.equal(bob.log.filter((e) => e.event === 'message:receive').length, EVENT_LIMITS.message)
})

test('stroke floods are cut off and the sender is resynced', async () => {
  const room = newRoom()
  const alice = await join(room, 'alice')
  for (let i = 0; i < EVENT_LIMITS.draw + 1; i++) alice.emit('canvas:draw', { object: path(i) })
  const state = await waitFor(alice, 'canvas:state', (d) => d.throttled)
  assert.equal(state.history.length, EVENT_LIMITS.draw)
})
