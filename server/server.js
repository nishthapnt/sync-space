import express from 'express'
import { createServer } from 'http'
import { Server } from 'socket.io'
import mongoose from 'mongoose'
import cors from 'cors'
import dotenv from 'dotenv'
import roomRoutes from './routes/rooms.js'
import { registerSocketHandlers, isRoomActive } from './socket/handlers.js'
import { trustedProxyHops } from './utils/rateLimit.js'
import { startIdleRoomCleanup, DEFAULT_IDLE_DAYS } from './utils/roomData.js'

dotenv.config()

const PORT = process.env.PORT || 3001

// Comma-separated list in CLIENT_ORIGINS, e.g. "https://a.app,https://b.app"
const DEFAULT_ORIGINS = [
  'http://localhost:5173',              // Local development
  'https://sync-space-iota.vercel.app', // Live production frontend on Vercel
]
const envOrigins = (process.env.CLIENT_ORIGINS ?? '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean)
const allowedOrigins = envOrigins.length ? envOrigins : DEFAULT_ORIGINS

// Proxies in front of us (Render: 1), so rate limits see real client IPs
const trustProxy = trustedProxyHops()

const app = express()
app.set('trust proxy', trustProxy)
const httpServer = createServer(app) // Express and Socket.io share one HTTP server

const io = new Server(httpServer, {
  cors: {
    origin: allowedOrigins,
    methods: ['GET', 'POST'],
    credentials: true,
  },
})

// Requests without an Origin header (curl, health checks) pass; browsers on other
// origins get no CORS headers and are blocked by the browser.
app.use(cors({ origin: allowedOrigins, credentials: true }))
app.use(express.json())
app.use('/api/rooms', roomRoutes)

registerSocketHandlers(io, { trustProxy })

if (!process.env.MONGO_URI) {
  console.error('MONGO_URI is not set')
  process.exit(1)
}

mongoose.connect(process.env.MONGO_URI)
  .then(() => {
    console.log('MongoDB connected')
    httpServer.listen(PORT, () => console.log(`Server on :${PORT}`))

    // Rooms with no time limit are deleted after this many days without anyone using them
    const idleDays = Number(process.env.ROOM_IDLE_DAYS) > 0 ? Number(process.env.ROOM_IDLE_DAYS) : DEFAULT_IDLE_DAYS
    startIdleRoomCleanup({ idleDays, isActive: isRoomActive })
  })
  .catch((err) => {
    console.error('MongoDB connection failed:', err.message)
    process.exit(1)
  })
