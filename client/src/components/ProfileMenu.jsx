import { useEffect, useRef, useState } from 'react'
import socket from '../socket'
import useRoomStore from '../store/useRoomStore'
import { USER_COLORS, MAX_NAME_LENGTH, saveUser } from '../utils/username'
import Avatar from './Avatar'
import Icon from './Icon'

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
        aria-expanded={open}
        title={`${me.username} (edit)`}
        className="group relative w-9 h-9 rounded-full flex items-center justify-center transition-transform hover:scale-105 active:scale-95"
      >
        <span className="absolute -inset-[3px] rounded-full bg-brand opacity-0 group-hover:opacity-100 transition-opacity" aria-hidden="true" />
        <Avatar name={me.username} color={me.color} size="md" />
      </button>

      {open && (
        <form
          onSubmit={save}
          className="absolute right-0 top-12 z-50 w-72 p-4 rounded-2xl glass bg-ink-850/95! space-y-4 origin-top-right animate-pop-in"
        >
          <div className="flex items-center gap-3">
            <Avatar name={name || me.username} color={color} size="md" />
            <div className="min-w-0">
              <p className="font-display font-bold text-white leading-tight truncate">{name.trim() || me.username}</p>
              <p className="text-[11px] text-zinc-400">How others see you</p>
            </div>
          </div>

          <label className="block">
            <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-zinc-400">Your name</span>
            <input
              autoFocus
              value={name}
              onChange={e => setName(e.target.value)}
              maxLength={MAX_NAME_LENGTH}
              className="mt-1.5 w-full bg-ink-950/70 border border-white/10 rounded-xl px-3 py-2.5 text-sm text-white outline-none focus:border-sun/60 focus:shadow-[0_0_0_3px_rgba(255,208,52,0.12)] transition"
            />
          </label>

          <div>
            <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-zinc-400">Colour</span>
            <div className="mt-2 grid grid-cols-8 gap-2">
              {USER_COLORS.map(c => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setColor(c)}
                  aria-label={`Colour ${c}`}
                  aria-pressed={color === c}
                  className="w-6 h-6 rounded-full flex items-center justify-center text-ink-950 transition-transform hover:scale-115"
                  style={{ backgroundColor: c, boxShadow: color === c ? `0 0 0 2px #13111d, 0 0 0 4px ${c}` : 'none' }}
                >
                  {color === c && <Icon name="check" className="w-3.5 h-3.5" strokeWidth={3} />}
                </button>
              ))}
            </div>
          </div>

          <button
            type="submit"
            className="w-full py-2.5 rounded-xl bg-sun hover:bg-sun-soft text-sm font-extrabold text-ink-950 shadow-[0_8px_24px_-10px_rgba(255,208,52,0.8)] transition-colors"
          >
            Save
          </button>
          <p className="text-[11px] text-zinc-500 text-center">Messages you’ve already sent keep your old name.</p>
        </form>
      )}
    </div>
  )
}
