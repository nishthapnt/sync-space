import Room from '../models/Room.js'
import Message from '../models/Message.js'
import CanvasObject from '../models/CanvasObject.js'

// Removes a room and everything stored for it
export async function deleteRoomData(roomIds) {
  const ids = [].concat(roomIds)
  if (!ids.length) return
  await Promise.all([
    Room.deleteMany({ roomId: { $in: ids } }),
    Message.deleteMany({ roomId: { $in: ids } }),
    CanvasObject.deleteMany({ roomId: { $in: ids } }),
  ])
}

export const DEFAULT_IDLE_DAYS = 30

// Deletes rooms without an expiry that nobody has used for `maxIdleMs`, skipping any
// room someone is in right now. Returns the ids it deleted.
export async function cleanupIdleRooms({ maxIdleMs, isActive = () => false, now = Date.now() }) {
  const cutoff = new Date(now - maxIdleMs)
  const stale = await Room.find({
    expiresAt: null,
    $or: [
      { lastActiveAt: { $lt: cutoff } },
      { lastActiveAt: { $exists: false }, createdAt: { $lt: cutoff } }, // rooms from before tracking
    ],
  }, { roomId: 1 }).lean()

  const ids = stale.map((r) => r.roomId).filter((id) => !isActive(id))
  await deleteRoomData(ids)
  return ids
}

// Runs the cleanup now and then periodically; returns a function that stops it
export function startIdleRoomCleanup({ idleDays = DEFAULT_IDLE_DAYS, intervalMs = 6 * 60 * 60 * 1000, isActive }) {
  const run = () => cleanupIdleRooms({ maxIdleMs: idleDays * 24 * 60 * 60 * 1000, isActive })
    .then((ids) => { if (ids.length) console.log(`Deleted ${ids.length} idle room(s)`) })
    .catch((err) => console.error('Idle room cleanup failed:', err.message))
  run()
  const timer = setInterval(run, intervalMs)
  timer.unref?.()
  return () => clearInterval(timer)
}
