import { createServer } from 'http'
import dns from 'node:dns'
import { Server } from 'socket.io'
import mongoose from 'mongoose'
import dotenv from 'dotenv'
import { createApp } from './app.js'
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

const app = createApp({ allowedOrigins, trustProxy })
const httpServer = createServer(app) // Express and Socket.io share one HTTP server

const io = new Server(httpServer, {
  cors: {
    origin: allowedOrigins,
    methods: ['GET', 'POST'],
    credentials: true,
  },
})

registerSocketHandlers(io, { trustProxy })

if (!process.env.MONGO_URI) {
  console.error('MONGO_URI is not set')
  process.exit(1)
}

// mongodb+srv:// URIs need an SRV DNS lookup, which some hosts' resolvers (e.g. Render)
// fail with "querySrv ENOTFOUND". Point Node's resolver at public DNS for those lookups.
// Override with DNS_SERVERS="a,b" or keep the system resolver with DNS_SERVERS=system.
const dnsServers = (process.env.DNS_SERVERS || '1.1.1.1,8.8.8.8').trim()
if (process.env.MONGO_URI.startsWith('mongodb+srv://') && dnsServers !== 'system') {
  dns.setServers(dnsServers.split(',').map((s) => s.trim()).filter(Boolean))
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
