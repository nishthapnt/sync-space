import { useEffect, useRef, useState } from 'react'
import socket from '../socket'
import useRoomStore from '../store/useRoomStore'

// Room controls for the room's owner: lock the board, remove people, delete the room.
// Renders nothing for everyone else.
export default function RoomMenu() {
  const users = useRoomStore(s => s.users)
  const boardLocked = useRoomStore(s => s.boardLocked)
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')
  const rootRef = useRef(null)

  const isOwner = !!users.find(u => u.id === socket.id)?.isOwner
  const others = users.filter(u => u.id !== socket.id)

  useEffect(() => {
    const onError = ({ error } = {}) => setError(error || 'Something went wrong')
    socket.on('room:actionError', onError)
    return () => socket.off('room:actionError', onError)
  }, [])

  useEffect(() => {
    if (!open) return
    const close = (e) => {
      if (e.type === 'keydown' ? e.key === 'Escape' : !rootRef.current?.contains(e.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', close)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', close)
    }
  }, [open])

  if (!isOwner) return null

  function remove(user) {
    if (!window.confirm(`Remove ${user.username} from the room? They won’t be able to rejoin from this browser.`)) return
    socket.emit('room:kick', { id: user.id })
  }

  function deleteRoom() {
    if (!window.confirm('Delete this room for everyone? Messages and the board are deleted too. This can’t be undone.')) return
    socket.emit('room:delete')
  }

  return (
    <div ref={rootRef} className="relative flex-shrink-0">
      <button
        onClick={() => { setOpen(!open); setError('') }}
        aria-expanded={open}
        aria-haspopup="true"
        title="Room settings (you own this room)"
        className="h-8 px-2 rounded-lg border border-zinc-800 text-xs font-bold text-zinc-300 hover:text-white hover:border-zinc-600 transition-colors"
      >
        <span aria-hidden="true">👑</span>
        <span className="sr-only">Room settings</span>
      </button>

      {open && (
        <div className="absolute right-0 top-10 z-50 w-72 p-3 rounded-xl bg-zinc-900 border border-zinc-800 shadow-2xl space-y-3 text-sm">
          <p className="text-[11px] text-zinc-400">You created this room, so you can manage it.</p>

          <label className="flex items-center justify-between gap-3 cursor-pointer">
            <span>
              <span className="block font-semibold text-white">Lock the board</span>
              <span className="block text-[11px] text-zinc-400">Only you can draw or edit</span>
            </span>
            <input
              type="checkbox"
              role="switch"
              checked={boardLocked}
              onChange={e => {
                // Flip right away; the server's room:settings broadcast confirms it
                useRoomStore.getState().setSettings({ boardLocked: e.target.checked })
                socket.emit('room:setBoardLocked', { locked: e.target.checked })
              }}
              className="w-5 h-5 accent-[#FFD034]"
            />
          </label>

          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-400 mb-1.5">People</p>
            {others.length === 0 ? (
              <p className="text-xs text-zinc-400">Nobody else is here.</p>
            ) : (
              <ul className="space-y-1 max-h-48 overflow-y-auto">
                {others.map(u => (
                  <li key={u.id} className="flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: u.color }} aria-hidden="true" />
                    <span className="flex-1 min-w-0 truncate text-zinc-200">{u.username}</span>
                    <button
                      onClick={() => remove(u)}
                      className="px-2 py-1 rounded-md text-[11px] font-semibold text-red-300 hover:bg-red-950/60 transition-colors"
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <button
            onClick={deleteRoom}
            className="w-full py-2 rounded-lg border border-red-900/60 bg-red-950/40 text-red-200 text-sm font-bold hover:bg-red-950/70 transition-colors"
          >
            Delete room
          </button>
          {error && <p role="alert" className="text-xs text-red-400">{error}</p>}
        </div>
      )}
    </div>
  )
}
