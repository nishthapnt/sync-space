import mongoose from 'mongoose'

const messageSchema = new mongoose.Schema({
  roomId: { type: String, required: true, index: true },
  sender: {
    userId: String,
    username: String,
    color: String,
  },
  content: { type: String, required: true, maxlength: 2000 },
  timestamp: { type: Date, default: Date.now },
  reactions: { type: Map, of: [String], default: {} }, // { "👍": ["user1", "user2"] }
  expiresAt: { type: Date, default: null }, // copied from the room, so messages go when it does
})

// Auto-delete messages of expired rooms using MongoDB TTL index
messageSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 })

export default mongoose.model('Message', messageSchema)
