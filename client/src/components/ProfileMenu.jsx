import { useEffect, useRef, useState } from 'react'
import socket from '../socket'
import useRoomStore from '../store/useRoomStore'
import { USER_COLORS, MAX_NAME_LENGTH, saveUser } from '../utils/username'

// Avatar button in the room header; opens a small editor for your name and colour
export default function ProfileMenu() {
  const me = useRoomStore(s => s.me)
  const setMe = useRoomStore(s => s.setMe)
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [color, setColor] = useState('')
  const rootRef = useRef(null)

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

  if (!me) return null

  function toggle() {
    if (!open) {
      setName(me.username)
      setColor(me.color)
    }
    setOpen(!open)
  }

  function save(e) {
    e.preventDefault()
    const username = name.trim() || me.username
    const updated = { ...me, username, color }
    setMe(updated)
    saveUser(updated)
    socket.emit('user:update', { username, color })
    setOpen(false)
  }

  return (
    <div ref={rootRef} className="relative flex-shrink-0">
      <button
        onClick={toggle}
        aria-label="Edit your name and colour"
        title={`${me.username} (edit)`}
        className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-black text-neutral-900 ring-2 ring-transparent hover:ring-white/30 transition"
        style={{ backgroundColor: me.color }}
      >
        {me.username.charAt(0).toUpperCase()}
      </button>

      {open && (
        <form
          onSubmit={save}
          className="absolute right-0 top-10 z-50 w-64 p-3 rounded-xl bg-zinc-900 border border-zinc-800 shadow-2xl space-y-3"
        >
          <label className="block">
            <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">Your name</span>
            <input
              autoFocus
              value={name}
              onChange={e => setName(e.target.value)}
              maxLength={MAX_NAME_LENGTH}
              className="mt-1 w-full bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-sm text-white outline-none focus:border-zinc-600"
            />
          </label>

          <div>
            <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">Colour</span>
            <div className="mt-1.5 flex flex-wrap gap-2">
              {USER_COLORS.map(c => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setColor(c)}
                  aria-label={`Colour ${c}`}
                  className="w-6 h-6 rounded-full transition"
                  style={{ backgroundColor: c, outline: color === c ? `2px solid ${c}` : 'none', outlineOffset: '2px' }}
                />
              ))}
            </div>
          </div>

          <button
            type="submit"
            className="w-full py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-sm font-bold text-white transition-colors"
          >
            Save
          </button>
          <p className="text-[10px] text-zinc-400">Messages you’ve already sent keep your old name.</p>
        </form>
      )}
    </div>
  )
}
