import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import Room from '../models/Room.js'
import roomRoutes, { ROOMS_PER_WINDOW } from '../routes/rooms.js'
import { verifyPassword, verifyOwnerKey } from '../utils/password.js'

const created = []
let collisions = 0 // how many upcoming creates should fail as duplicate ids
Room.create = async (doc) => {
  if (collisions > 0) {
    collisions--
    throw Object.assign(new Error('E11000 duplicate key'), { code: 11000 })
  }
  created.push(doc)
  return doc
}
Room.findOne = async ({ roomId }) => created.find((r) => r.roomId === roomId) ?? null

let server, base
before(async () => {
  const app = express()
  app.use(express.json())
  app.use('/api/rooms', roomRoutes)
  await new Promise((resolve) => { server = app.listen(0, resolve) })
  base = `http://localhost:${server.address().port}/api/rooms`
})
after(() => server.close())

const post = (body) => fetch(base, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

test('rooms can be created with each expiry option', async () => {
  for (const [expiresIn, hours] of [['1h', 1], ['24h', 24], [null, null]]) {
    const res = await post({ expiresIn })
    assert.equal(res.status, 200)
    const room = await res.json()
    if (hours === null) assert.equal(room.expiresAt, null)
    else assert.ok(Math.abs(new Date(room.expiresAt) - Date.now() - hours * 3600e3) < 5000)
    assert.equal(room.isPrivate, false)
  }
})

test('invalid expiry or password is rejected', async () => {
  for (const body of [{ expiresIn: '2h' }, { expiresIn: 5 }, { expiresIn: 'toString' }, { password: 'abc' }, { password: 42 }, { password: 'x'.repeat(101) }]) {
    assert.equal((await post(body)).status, 400, JSON.stringify(body))
  }
})

test('private rooms store a hash and never return it', async () => {
  const res = await post({ expiresIn: '1h', password: 'hunter22' })
  const { ownerKey, ...room } = await res.json()
  assert.deepEqual(Object.keys(room).sort(), ['expiresAt', 'isPrivate', 'roomId'])
  assert.equal(room.isPrivate, true)

  const stored = created.find((r) => r.roomId === room.roomId)
  assert.notEqual(stored.settings.password, 'hunter22')
  assert.ok(await verifyPassword('hunter22', stored.settings.password))
  assert.ok(!(await verifyPassword('hunter23', stored.settings.password)))

  // The owner key is handed out once, and only its hash is kept
  assert.ok(ownerKey.length >= 30)
  assert.ok(!JSON.stringify(stored).includes(ownerKey))
  assert.ok(verifyOwnerKey(ownerKey, stored.ownerKeyHash))

  const lookup = await (await fetch(`${base}/${room.roomId}`)).json()
  assert.deepEqual(lookup, room)
})

test('unknown rooms are 404', async () => {
  assert.equal((await fetch(`${base}/nope`)).status, 404)
})

test('a room-code collision is retried with a new code', async () => {
  collisions = 2
  const res = await post({})
  assert.equal(res.status, 200)
  assert.equal(collisions, 0)
})

// Keep last: it uses up the creation allowance for localhost
test('room creation is rate-limited per client', async () => {
  let status = 200
  for (let i = 0; i <= ROOMS_PER_WINDOW && status === 200; i++) status = (await post({})).status
  assert.equal(status, 429)
})
