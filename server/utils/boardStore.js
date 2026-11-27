import CanvasObject from '../models/CanvasObject.js'

// Write-through persistence for boards. Live state stays in memory for speed; every change
// is also written here. Writes for a room run one after another, so an update can never
// overtake the insert it depends on, and a reload sees every earlier write.
const queues = new Map() // roomId -> promise of the last queued operation
let seqCounter = 0

function enqueue(roomId, op) {
  const next = (queues.get(roomId) ?? Promise.resolve())
    .then(op)
    .catch((err) => {
      console.error(`Board write failed for room ${roomId}:`, err.message)
      return null
    })
  queues.set(roomId, next)
  next.then(() => { if (queues.get(roomId) === next) queues.delete(roomId) })
  return next
}

// Monotonic across restarts (time-based) and within a millisecond (counter)
const nextSeq = () => Date.now() * 1000 + (seqCounter = (seqCounter + 1) % 1000)

export function loadBoard(roomId) {
  return enqueue(roomId, async () => {
    const docs = await CanvasObject.find({ roomId }).sort({ seq: 1 }).lean()
    return docs.map((d) => d.data)
  }).then((list) => list ?? [])
}

export function saveObjects(roomId, objects, expiresAt = null) {
  if (!objects.length) return Promise.resolve()
  return enqueue(roomId, () => CanvasObject.insertMany(
    objects.map((data) => ({ roomId, objectId: data.id, seq: nextSeq(), data, expiresAt })),
    { ordered: false },
  ))
}

export function updateObject(roomId, data) {
  return enqueue(roomId, () => CanvasObject.updateOne({ roomId, objectId: data.id }, { $set: { data } }))
}

export function removeObjects(roomId, ids) {
  return enqueue(roomId, () => CanvasObject.deleteMany({ roomId, objectId: { $in: ids } }))
}

export function clearBoard(roomId) {
  return enqueue(roomId, () => CanvasObject.deleteMany({ roomId }))
}
