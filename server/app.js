import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import mongoose from 'mongoose'
import roomRoutes from './routes/rooms.js'

// The Express app on its own (no database connection or listening), so tests can use it.
export function createApp({
  allowedOrigins,
  trustProxy = 0,
  isDbReady = () => mongoose.connection.readyState === 1,
} = {}) {
  const app = express()
  app.set('trust proxy', trustProxy)

  // Security headers. The server only returns JSON, so the defaults (including a
  // strict Content-Security-Policy) cost nothing.
  app.use(helmet())

  // Requests without an Origin header (curl, health checks) pass; browsers on other
  // origins get no CORS headers and are blocked by the browser.
  app.use(cors({ origin: allowedOrigins, credentials: true }))

  // For Render's health check and uptime monitors, and the client's "waking up" check:
  // 200 only when the database is reachable
  app.get('/health', (req, res) => {
    const db = isDbReady()
    res.status(db ? 200 : 503).json({ status: db ? 'ok' : 'unavailable', db: db ? 'connected' : 'disconnected' })
  })

  app.use(express.json())
  app.use('/api/rooms', roomRoutes)

  return app
}
