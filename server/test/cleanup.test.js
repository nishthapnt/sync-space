import { test } from 'node:test'
import assert from 'node:assert/strict'
import Room from '../models/Room.js'
import Message from '../models/Message.js'
import CanvasObject from '../models/CanvasObject.js'
import { cleanupIdleRooms } from '../utils/roomData.js'

const DAY = 24 * 60 * 60 * 1000

test('idle rooms without an expiry are deleted with their messages and board, unless someone is in them', async () => {
  let query
  Room.find = (q) => { query = q; return { lean: async () => [{ roomId: 'idle1' }, { roomId: 'busy' }, { roomId: 'idle2' }] } }
  const deleted = {}
  Room.deleteMany = async (q) => { deleted.rooms = q.roomId.$in }
  Message.deleteMany = async (q) => { deleted.messages = q.roomId.$in }
  CanvasObject.deleteMany = async (q) => { deleted.boards = q.roomId.$in }

  const now = Date.UTC(2026, 0, 31)
  const ids = await cleanupIdleRooms({ maxIdleMs: 30 * DAY, isActive: (id) => id === 'busy', now })

  assert.deepEqual(ids, ['idle1', 'idle2'])
  assert.deepEqual(deleted, { rooms: ['idle1', 'idle2'], messages: ['idle1', 'idle2'], boards: ['idle1', 'idle2'] })

  // Only rooms with no expiry, idle since the cutoff (or created before it, for old rooms)
  const cutoff = new Date(now - 30 * DAY)
  assert.equal(query.expiresAt, null)
  assert.deepEqual(query.$or, [
    { lastActiveAt: { $lt: cutoff } },
    { lastActiveAt: { $exists: false }, createdAt: { $lt: cutoff } },
  ])
})

test('nothing to delete means no delete calls', async () => {
  Room.find = () => ({ lean: async () => [] })
  let called = false
  Room.deleteMany = Message.deleteMany = CanvasObject.deleteMany = async () => { called = true }
  assert.deepEqual(await cleanupIdleRooms({ maxIdleMs: DAY }), [])
  assert.equal(called, false)
})
