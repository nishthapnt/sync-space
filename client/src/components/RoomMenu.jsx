import { useEffect, useRef, useState } from 'react'
import socket from '../socket'
import useRoomStore from '../store/useRoomStore'
import { getOwnerKey, ownerLink } from '../utils/username'
import Avatar from './Avatar'
import Icon from './Icon'

// Room controls for the room's owner: lock the board, remove people, delete the room.
// Renders nothing for everyone else.
export default function RoomMenu() {
  const users = useRoomStore(s => s.users)
  const roomId = useRoomStore(s => s.roomId)
  const boardLocked = useRoomStore(s => s.boardLocked)
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')
  const [linkCopied, setLinkCopied] = useState(false)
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

  async function copyOwnerLink() {
    const key = getOwnerKey(roomId)
    if (!key) {
      setError('This browser doesn’t have the owner key saved, so there’s no link to copy.')
      return
    }
    const link = ownerLink(window.location.origin, roomId, key)
    try {
      await navigator.clipboard.writeText(link)
      setLinkCopied(true)
    } catch {
      window.prompt('Copy your owner link (keep it private):', link)
    }
  }

  function deleteRoom() {
    if (!window.confirm('Delete this room for everyone? Messages and the board are deleted too. This can’t be undone.')) return
    socket.emit('room:delete')
  }

  return (
    <div ref={rootRef} className="relative flex-shrink-0">
      <button
        onClick={() => { setOpen(!open); setError(''); setLinkCopied(false) }}
        aria-expanded={open}
        aria-haspopup="true"
        title="Room settings (you own this room)"
        className={`w-9 h-9 rounded-xl flex items-center justify-center border transition-all ${
          open
            ? 'bg-sun/15 border-sun/40 text-sun'
            : 'border-white/10 text-sun/90 hover:text-sun hover:border-sun/40 hover:bg-sun/10'
        }`}
      >
        <Icon name="crown" className="w-4 h-4" />
        <span className="sr-only">Room settings</span>
      </button>

      {open && (
        <div className="absolute right-0 top-12 z-50 w-[min(19rem,calc(100vw-1.5rem))] p-4 rounded-2xl glass bg-ink-850/95! space-y-4 text-sm origin-top-right animate-pop-in">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-lg bg-gradient-to-br from-sun to-coral text-ink-950 flex items-center justify-center flex-shrink-0">
              <Icon name="crown" className="w-4 h-4" strokeWidth={2.4} />
            </span>
            <div>
              <p className="font-display font-bold text-white leading-tight">Your room</p>
              <p className="text-[11px] text-zinc-400">You created it, so you can manage it.</p>
            </div>
          </div>

          <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-white/[0.03] border border-white/[0.06] cursor-pointer">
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
              className="appearance-none relative flex-shrink-0 w-10 h-6 rounded-full bg-white/15 checked:bg-sun transition-colors cursor-pointer before:absolute before:top-1 before:left-1 before:w-4 before:h-4 before:rounded-full before:bg-white before:shadow before:transition-transform checked:before:translate-x-4 checked:before:bg-ink-950"
            />
          </label>

          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-zinc-400 mb-2">People</p>
            {others.length === 0 ? (
              <p className="text-xs text-zinc-500">Nobody else is here yet.</p>
            ) : (
              <ul className="space-y-1 max-h-48 overflow-y-auto -mx-1">
                {others.map(u => (
                  <li key={u.id} className="flex items-center gap-2.5 px-1 py-1 rounded-lg hover:bg-white/[0.04]">
                    <Avatar name={u.username} color={u.color} size="xs" />
                    <span className="flex-1 min-w-0 truncate text-zinc-200">{u.username}</span>
                    <button
                      onClick={() => remove(u)}
                      className="px-2 py-1 rounded-md text-[11px] font-bold text-red-300 hover:bg-red-500/15 transition-colors"
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-zinc-400 mb-1.5">Owner link</p>
            <p className="text-[11px] text-zinc-400 mb-2.5 leading-relaxed">
              Open it on another device or browser to manage this room there. Anyone with it can manage the room, so keep it private.
            </p>
            <button
              onClick={copyOwnerLink}
              className={`w-full py-2 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors ${
                linkCopied
                  ? 'border-emerald-400/40 bg-emerald-400/10 text-emerald-300'
                  : 'border-white/10 text-zinc-200 hover:border-white/25 hover:bg-white/[0.05] hover:text-white'
              }`}
            >
              <Icon name={linkCopied ? 'check' : 'link'} className="w-3.5 h-3.5" />
              {linkCopied ? 'Owner link copied' : 'Copy owner link'}
            </button>
            <span className="sr-only" aria-live="polite">{linkCopied ? 'Owner link copied' : ''}</span>
          </div>

          <button
            onClick={deleteRoom}
            className="w-full py-2.5 rounded-xl border border-red-500/30 bg-red-500/10 text-red-200 text-sm font-bold inline-flex items-center justify-center gap-2 hover:bg-red-500/20 transition-colors"
          >
            <Icon name="trash" className="w-4 h-4" />
            Delete room
          </button>
          {error && <p role="alert" className="text-xs text-red-300">{error}</p>}
        </div>
      )}
    </div>
  )
}
