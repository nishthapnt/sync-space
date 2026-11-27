import mongoose from 'mongoose'

const roomSchema = new mongoose.Schema({
  roomId: { type: String, required: true, unique: true }, // e.g. "8dj2ks"
  createdAt: { type: Date, default: Date.now },
  expiresAt: { type: Date },
  lastActiveAt: { type: Date, default: Date.now }, // for cleaning up rooms nobody uses
  ownerKeyHash: { type: String, default: null },   // sha256 of the secret the creator holds
  bannedUserIds: { type: [String], default: [] },
  settings: {
    isPrivate: { type: Boolean, default: false },
    password: { type: String, default: null },
    boardLocked: { type: Boolean, default: false }, // only the owner can change the canvas
  }
})

// Auto-delete expired rooms using MongoDB TTL index
roomSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 })
roomSchema.index({ lastActiveAt: 1 })

export default mongoose.model('Room', roomSchema)
