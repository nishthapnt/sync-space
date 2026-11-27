import { Router } from 'express'
import { nanoid } from 'nanoid'
import Room from '../models/Room.js'
import { hashPassword, MIN_PASSWORD_LENGTH, MAX_PASSWORD_LENGTH } from '../utils/password.js'
import { createRateLimiter } from '../utils/rateLimit.js'
import { createOwnerKey, hashOwnerKey } from '../utils/password.js'

const router = Router()

// Room creations per client IP
export const ROOMS_PER_WINDOW = 30
const createLimiter = createRateLimiter({ limit: ROOMS_PER_WINDOW, windowMs: 10 * 60 * 1000 })
const MAX_ID_ATTEMPTS = 5

const DURATIONS = {
  '1h': 60 * 60 * 1000,
  '24h': 24 * 60 * 60 * 1000,
}

// The TTL index only sweeps about once a minute, so check expiry ourselves too
function isOpen(room) {
  return !!room && (!room.expiresAt || room.expiresAt > new Date())
}

// Never send the password hash (or anything else internal) to clients
function publicRoom(room) {
  return {
    roomId: room.roomId,
    expiresAt: room.expiresAt ?? null,
    isPrivate: !!room.settings?.isPrivate,
  }
}

// POST /api/rooms — create a new room
// Body: { expiresIn: '1h' | '24h' | null, password?: string }
router.post('/', async (req, res) => {
  if (createLimiter.isLimited(req.ip)) {
    return res.status(429).json({ error: 'Too many rooms created. Try again in a few minutes.' })
  }

  const { expiresIn = null, password = null } = req.body ?? {}

  if (expiresIn !== null && !Object.hasOwn(DURATIONS, expiresIn)) {
    return res.status(400).json({ error: `expiresIn must be one of: ${Object.keys(DURATIONS).join(', ')}, or null` })
  }

  const hasPassword = password !== null && password !== ''
  if (hasPassword && (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH || password.length > MAX_PASSWORD_LENGTH)) {
    return res.status(400).json({ error: `Password must be ${MIN_PASSWORD_LENGTH}–${MAX_PASSWORD_LENGTH} characters` })
  }

  createLimiter.hit(req.ip)
  // Secret proving "I made this room"; only its hash is stored, and it's shown once
  const ownerKey = createOwnerKey()
  const fields = {
    ownerKeyHash: hashOwnerKey(ownerKey),
    lastActiveAt: new Date(),
    expiresAt: expiresIn ? new Date(Date.now() + DURATIONS[expiresIn]) : null,
    settings: {
      isPrivate: hasPassword,
      password: hasPassword ? await hashPassword(password) : null,
    },
  }

  // Short ids can collide; the unique index rejects duplicates, so just pick another
  for (let attempt = 1; ; attempt++) {
    try {
      const room = await Room.create({ roomId: nanoid(6), ...fields }) // → "8dj2ks"
      return res.json({ ...publicRoom(room), ownerKey })
    } catch (err) {
      if (err?.code !== 11000 || attempt >= MAX_ID_ATTEMPTS) throw err
    }
  }
})

// GET /api/rooms/:roomId — check if a room exists (and whether it needs a password)
router.get('/:roomId', async (req, res) => {
  const room = await Room.findOne({ roomId: req.params.roomId })
  if (!isOpen(room)) return res.status(404).json({ error: 'Room not found' })
  res.json(publicRoom(room))
})

export default router
