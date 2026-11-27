import mongoose from 'mongoose'

// One stroke or sticky note on a room's board, so the board survives server restarts
const canvasObjectSchema = new mongoose.Schema({
  roomId: { type: String, required: true },
  objectId: { type: String, required: true },
  seq: { type: Number, required: true },               // drawing order
  data: { type: mongoose.Schema.Types.Mixed, required: true }, // already sanitised object
  expiresAt: { type: Date, default: null },            // copied from the room
}, { minimize: false })

canvasObjectSchema.index({ roomId: 1, objectId: 1 }, { unique: true })
canvasObjectSchema.index({ roomId: 1, seq: 1 })
canvasObjectSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 })

export default mongoose.model('CanvasObject', canvasObjectSchema)
