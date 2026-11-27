import { before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { Server } from 'socket.io'
import { io as connect } from 'socket.io-client'
import Message from '../models/Message.js'
import Room from '../models/Room.js'
import { registerSocketHandlers } from '../socket/handlers.js'

import CanvasObject from '../models/CanvasObject.js'
import { hashPassword, hashOwnerKey } from '../utils/password.js'

// These tests exercise the socket logic without MongoDB or the network: those are stubbed.
// Rooms whose id starts with "missing" don't exist, "expired" ones have expired,
// "private" ones need the password "secret", and "owned" ones have the owner key OWNER_KEY.
export const PRIVATE_PASSWORD = 'secret'
export const OWNER_KEY = 'owner-key-for-tests'
const privateHash = await hashPassword(PRIVATE_PASSWORD)

export const deletedRooms = []
Room.findOne = async ({ roomId }) => {
  if (deletedRooms.includes(roomId) || roomId.startsWith('missing')) return null
  if (roomId.startsWith('expired')) return { roomId, expiresAt: new Date(Date.now() - 1000) }
  const room = { roomId, expiresAt: null, ownerKeyHash: null, bannedUserIds: [], settings: { isPrivate: false, password: null } }
  if (roomId.startsWith('private')) room.settings = { isPrivate: true, password: privateHash }
  if (roomId.includes('owned')) room.ownerKeyHash = hashOwnerKey(OWNER_KEY)
  return room
}
Room.updateOne = async () => ({})
Room.deleteMany = async ({ roomId }) => { deletedRooms.push(...roomId.$in) }

// In-memory messages that behave enough like Mongoose documents for the handlers.
// Ids are zero-padded so string order matches creation order, like ObjectIds.
const messages = new Map()
let messageCounter = 0
Message.create = async (doc) => {
  const msg = { _id: `m${String(++messageCounter).padStart(8, '0')}`, reactions: new Map(), ...doc, save: async () => msg }
  messages.set(msg._id, msg)
  return msg
}
Message.findOne = async ({ _id, roomId }) => {
  const msg = messages.get(_id)
  return msg && msg.roomId === roomId ? msg : null
}
// Supports find({ roomId, _id: { $lt } }).sort({ _id: -1 }).limit(n)
Message.find = (query) => ({
  sort: () => ({
    limit: async (n) => [...messages.values()]
      .filter((m) => m.roomId === query.roomId && (!query._id || m._id < query._id.$lt))
      .sort((a, b) => (a._id < b._id ? 1 : -1))
      .slice(0, n),
  }),
})
Message.deleteMany = async ({ roomId }) => {
  for (const [id, m] of messages) if (roomId.$in.includes(m.roomId)) messages.delete(id)
}

// In-memory saved boards: roomId -> Map(objectId -> { seq, data })
export const savedBoards = new Map()
const board = (roomId) => savedBoards.get(roomId) ?? savedBoards.set(roomId, new Map()).get(roomId)
CanvasObject.find = ({ roomId }) => ({
  sort: () => ({ lean: async () => [...board(roomId).values()].sort((a, b) => a.seq - b.seq) }),
})
CanvasObject.insertMany = async (docs) => {
  for (const d of docs) if (!board(d.roomId).has(d.objectId)) board(d.roomId).set(d.objectId, { seq: d.seq, data: structuredClone(d.data) })
}
CanvasObject.updateOne = async ({ roomId, objectId }, { $set }) => {
  const doc = board(roomId).get(objectId)
  if (doc) doc.data = structuredClone($set.data)
}
CanvasObject.deleteMany = async ({ roomId, objectId }) => {
  if (typeof roomId === 'string' && objectId) for (const id of objectId.$in) board(roomId).delete(id)
  else for (const id of (typeof roomId === 'string' ? [roomId] : roomId.$in)) savedBoards.delete(id)
}

// oEmbed lookups: YouTube links get a title, everything else fails
globalThis.fetch = async (url) => {
  if (String(url).startsWith('https://www.youtube.com/oembed')) {
    return { ok: true, json: async () => ({ title: 'A YouTube Video' }) }
  }
  return { ok: false, json: async () => ({}) }
}

let httpServer, io, port
const clients = []

export function setupServer() {
  before(async () => {
    httpServer = createServer()
    io = new Server(httpServer)
    registerSocketHandlers(io)
    await new Promise((resolve) => httpServer.listen(0, resolve))
    port = httpServer.address().port
  })

  after(async () => {
    clients.forEach((c) => c.disconnect())
    await io.close()
  })

  beforeEach(() => {
    clients.splice(0).forEach((c) => c.disconnect())
  })
}

let roomCounter = 0
export const newRoom = (prefix = 'room') => `${prefix}-${++roomCounter}`

// Connects a client that records every event it receives, so tests can wait for
// events that already arrived as well as ones still to come.
export async function connectClient() {
  const socket = connect(`http://localhost:${port}`, { forceNew: true })
  socket.log = []
  socket.onAny((event, data) => socket.log.push({ event, data }))
  clients.push(socket)
  await new Promise((resolve) => socket.on('connect', resolve))
  return socket
}

export async function join(roomId, username, extra = {}) {
  const socket = await connectClient()
  socket.emit('room:join', { roomId, username, color: '#fff', ...extra })
  await waitFor(socket, 'video:host')
  return socket
}

export function find(socket, event, predicate = () => true, from = 0) {
  return socket.log.slice(from).find((e) => e.event === event && predicate(e.data))
}

export async function waitFor(socket, event, predicate = () => true, from = 0, ms = 1000) {
  const start = Date.now()
  while (Date.now() - start < ms) {
    const hit = find(socket, event, predicate, from)
    if (hit) return hit.data
    await new Promise((r) => setTimeout(r, 10))
  }
  throw new Error(`timed out waiting for "${event}"`)
}

// Asserts nothing matching arrives within a short window after `from`
export async function expectNo(socket, event, from, ms = 150) {
  await new Promise((r) => setTimeout(r, ms))
  assert.equal(find(socket, event, () => true, from), undefined, `unexpected "${event}"`)
}

// Marks "now" in a client's log so later waits only look at newer events
export const mark = (socket) => socket.log.length
