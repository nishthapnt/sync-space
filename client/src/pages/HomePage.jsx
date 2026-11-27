import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AnimatePresence, motion, MotionConfig } from 'framer-motion'
import axios from 'axios'
import { saveRoomPassword, saveOwnerKey, ownerKeyFromHash } from '../utils/username'
import { parseRoomCode } from '../utils/roomCode'
import { SERVER_URL as API_URL, waitForServer } from '../utils/serverStatus'
import Icon from '../components/Icon'
import Avatar from '../components/Avatar'
import { Wallpaper, Logo } from '../components/Brand'

const EXPIRY_OPTIONS = [
  { value: '1h',  label: '1 hour' },
  { value: '24h', label: '24 hours' },
  { value: null,  label: 'No limit' },
]
const MIN_PASSWORD_LENGTH = 4 // matches the server

export default function HomePage() {
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [expiresIn, setExpiresIn] = useState('24h')
  const [password, setPassword] = useState('')
  const [joinCode, setJoinCode] = useState('')
  const [joining, setJoining] = useState(false)
  const [server, setServer] = useState('checking') // checking | waking | ready | down
  const [wordIndex, setWordIndex] = useState(0)
  const navigate = useNavigate()

  // Cycle the headline's verb (left still for people who prefer reduced motion)
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    const timer = setInterval(() => setWordIndex(i => (i + 1) % WORDS.length), 2400)
    return () => clearInterval(timer)
  }, [])

  // Wake the server as soon as the page opens (it sleeps when idle), and say so if it's slow
  useEffect(() => {
    const controller = new AbortController()
    waitForServer({
      signal: controller.signal,
      onSlow: () => setServer(s => (s === 'checking' ? 'waking' : s)),
    }).then(ok => {
      if (!controller.signal.aborted) setServer(ok ? 'ready' : 'down')
    })
    return () => controller.abort()
  }, [])

  // `tab` opens the new room on that tab (e.g. 'watch' or 'canvas')
  async function createRoom(tab) {
    if (loading) return
    if (password && password.length < MIN_PASSWORD_LENGTH) {
      setError(`Passwords need at least ${MIN_PASSWORD_LENGTH} characters.`)
      return
    }
    setLoading(true)
    setError('')

    try {
      const { data } = await axios.post(`${API_URL}/api/rooms`, {
        expiresIn,
        password: password || null,
      })

      // The creator shouldn't have to type the password they just chose,
      // and keeps the key that makes them the room's owner
      if (password) saveRoomPassword(data.roomId, password)
      if (data.ownerKey) saveOwnerKey(data.roomId, data.ownerKey)
      navigate(`/room/${data.roomId}${tab ? `?tab=${tab}` : ''}`)
    } catch (err) {
      console.error('Failed to create room', err)
      setError('Couldn’t create a room. Check your connection and try again.')
    } finally {
      setLoading(false)
    }
  }

  async function joinRoom(e) {
    e.preventDefault()
    if (joining) return
    const code = parseRoomCode(joinCode)
    if (!code) {
      setError('That doesn’t look like a room code or invite link.')
      return
    }
    setJoining(true)
    setError('')

    try {
      await axios.get(`${API_URL}/api/rooms/${encodeURIComponent(code)}`)
      // Keep the key from a pasted owner link; the room page picks it up
      const key = ownerKeyFromHash(joinCode.slice(joinCode.indexOf('#')))
      navigate(`/room/${code}${key ? `#owner=${encodeURIComponent(key)}` : ''}`) // private rooms ask for the password there
    } catch (err) {
      setError(err.response?.status === 404
        ? 'No room with that code. It may have expired.'
        : 'Couldn’t reach the server. Check your connection and try again.')
    } finally {
      setJoining(false)
    }
  }

  return (
    // Respects the visitor's "reduce motion" setting for every animation below
    <MotionConfig reducedMotion="user">
    <div className="min-h-screen bg-ink-950 text-sand-soft overflow-x-hidden relative w-full">

      {(server === 'waking' || server === 'down') && (
        <div role="status" className="fixed top-16 left-1/2 -translate-x-1/2 z-[200] w-[calc(100%-2rem)] max-w-md flex items-center justify-center gap-2.5 px-4 py-2.5 rounded-2xl glass border-ember/40! text-sand-soft text-xs sm:text-sm text-center animate-pop-in">
          {server === 'waking' ? (
            <>
              <span className="w-3.5 h-3.5 rounded-full border-2 border-ember/30 border-t-ember animate-spin motion-reduce:animate-none flex-shrink-0" aria-hidden="true" />
              <span>Waking up the server… The first visit after a quiet spell can take up to a minute.</span>
            </>
          ) : (
            <span>The server isn’t responding. Try again in a few minutes.</span>
          )}
        </div>
      )}

      {error && (
        <div role="alert" className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[200] w-[calc(100%-2rem)] max-w-md px-4 py-3 rounded-2xl glass border-red-400/30! text-red-100 text-sm text-center animate-pop-in">
          {error}
        </div>
      )}

      {/* BACKDROP: a flat sunset wallpaper that the glass panels sit on */}
      <Wallpaper className="fixed!" dim={0.4} />

      {/* NAVBAR: a cream status bar, like a tiling window manager's */}
      <nav className="sticky top-0 z-50 w-full bg-sand text-ink-950 border-b border-ink-950/10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-12 flex items-center justify-between">
          <Logo tone="dark" />
          <div className="flex items-center gap-3">
            <span className="hidden md:inline-flex items-center gap-2 font-mono text-[11px] text-ink-700">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" aria-hidden="true" />
              free · no sign-up
            </span>
            <button
              onClick={() => createRoom()}
              disabled={loading}
              className="px-3.5 py-1.5 rounded-lg font-mono text-xs font-bold text-sand bg-ink-950 hover:bg-ink-800 disabled:opacity-50 transition-colors"
            >
              New room
            </button>
          </div>
        </div>
      </nav>

      {/* HERO */}
      <header className="relative max-w-7xl mx-auto px-4 sm:px-6 pt-12 md:pt-20 lg:pt-24 pb-16 lg:pb-24 grid grid-cols-1 lg:grid-cols-12 gap-14 lg:gap-12 items-center">
        {/* LEFT */}
        <motion.div
          initial={{ opacity: 0, y: 25 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6 }}
          className="lg:col-span-6 xl:col-span-6 space-y-7 sm:space-y-8 text-center lg:text-left"
        >
          <div className="inline-flex items-center gap-2 pl-1.5 pr-4 py-1.5 rounded-full glass text-xs font-semibold text-stone-200">
            <span className="px-2 py-0.5 rounded-full bg-ember text-ink-950 text-[10px] font-extrabold uppercase tracking-wider">Live</span>
            Chat, draw and watch together, in real time
          </div>

          <h1
            aria-label="Your space to chat, sketch, watch and hang out together."
            className="text-[2.9rem] leading-[0.95] sm:text-7xl lg:text-[5.4rem] xl:text-[6rem] font-extrabold tracking-[-0.04em] text-sand-soft"
          >
            <span aria-hidden="true">
              Your space to
              <span className="block h-[1.1em] -mb-[0.12em] overflow-hidden relative">
                <AnimatePresence mode="wait" initial={false}>
                  <motion.span
                    key={WORDS[wordIndex]}
                    initial={{ y: '100%', opacity: 0 }}
                    animate={{ y: '0%', opacity: 1 }}
                    exit={{ y: '-100%', opacity: 0 }}
                    transition={{ duration: 0.45, ease: [0.2, 0.8, 0.2, 1] }}
                    className="block text-ember pb-[0.08em]"
                  >
                    {WORDS[wordIndex]}
                  </motion.span>
                </AnimatePresence>
              </span>
              together.
            </span>
          </h1>

          <p className="text-sand-soft font-medium text-base sm:text-lg md:text-xl max-w-xl mx-auto lg:mx-0 leading-relaxed">
            One link, one room: chat with reactions, sketch on a shared whiteboard and watch videos in perfect sync. No accounts, no installs.
          </p>

          {/* LAUNCH PANEL: create options apply to every create button on the page */}
          <div className="relative max-w-xl mx-auto lg:mx-0 p-3 sm:p-4 rounded-3xl glass text-left space-y-3">
            <div className="flex flex-col sm:flex-row gap-2.5">
              <button
                onClick={() => createRoom()}
                disabled={loading}
                className="group relative overflow-hidden flex-1 bg-ember text-ink-950 rounded-2xl p-1.5 pl-5 flex justify-between items-center hover:bg-ember-soft hover:-translate-y-0.5 active:translate-y-0 disabled:opacity-70 transition-all duration-300"
              >
                <span className="font-extrabold text-base tracking-tight">
                  {loading ? 'Creating Room...' : 'Create Room'}
                </span>
                <span className="w-11 h-11 bg-ink-950 rounded-xl flex items-center justify-center group-hover:translate-x-0.5 transition-transform duration-300">
                  {loading
                    ? <span className="w-4 h-4 rounded-full border-2 border-sand/25 border-t-ember animate-spin" aria-hidden="true" />
                    : <Icon name="arrowRight" className="w-5 h-5 text-ember" strokeWidth={2.5} />}
                </span>
              </button>

              <div className="flex gap-2.5">
                <button
                  onClick={() => createRoom('watch')}
                  disabled={loading}
                  className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-4 py-3 text-sm font-bold rounded-2xl bg-sand/[0.05] border border-sand/10 hover:bg-sand/[0.09] hover:border-sand/20 hover:-translate-y-0.5 transition-all duration-300"
                >
                  <Icon name="tv" className="w-4 h-4 text-peach" /> Start Watching
                </button>
                <button
                  onClick={() => createRoom('canvas')}
                  disabled={loading}
                  className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-4 py-3 text-sm font-bold rounded-2xl bg-sand/[0.05] border border-sand/10 hover:bg-sand/[0.09] hover:border-sand/20 hover:-translate-y-0.5 transition-all duration-300"
                >
                  <Icon name="brush" className="w-4 h-4 text-tide" /> Open Canvas
                </button>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5 text-xs">
              <div role="radiogroup" aria-label="Room lasts" className="flex items-center gap-0.5 p-1 rounded-xl bg-ink-950/60 border border-sand/[0.07]">
                <span className="pl-2 pr-1 text-stone-500 inline-flex items-center gap-1.5">
                  <Icon name="clock" className="w-3.5 h-3.5" />
                  <span>Lasts</span>
                </span>
                {EXPIRY_OPTIONS.map(opt => (
                  <button
                    key={opt.label}
                    role="radio"
                    aria-checked={expiresIn === opt.value}
                    onClick={() => setExpiresIn(opt.value)}
                    className={`flex-1 sm:flex-none px-2.5 py-1.5 rounded-lg font-bold whitespace-nowrap transition-all ${
                      expiresIn === opt.value ? 'bg-sand text-ink-950' : 'text-stone-300 hover:text-sand-soft'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <label className="flex-1 flex items-center gap-2 px-3 rounded-xl bg-ink-950/60 border border-sand/[0.07] focus-within:border-ember/50 transition-colors">
                <Icon name="lock" className="w-3.5 h-3.5 text-stone-500 flex-shrink-0" />
                <input
                  type="password"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  placeholder="Password (optional)"
                  aria-label="Room password (optional)"
                  maxLength={100}
                  autoComplete="new-password"
                  className="bg-transparent py-2.5 outline-none text-sand-soft placeholder-stone-500 w-full min-w-0"
                />
              </label>
            </div>

            <div className="flex items-center gap-3 py-0.5 text-[10px] font-bold uppercase tracking-[0.16em] text-stone-500" aria-hidden="true">
              <span className="h-px flex-1 bg-sand/[0.07]" /> or hop into a friend’s room <span className="h-px flex-1 bg-sand/[0.07]" />
            </div>

            <form onSubmit={joinRoom} className="flex items-center gap-2">
              <div className="flex-1 min-w-0 flex items-center gap-2 px-3 rounded-xl bg-ink-950/60 border border-sand/[0.07] focus-within:border-ember/50 transition-colors">
                <Icon name="hash" className="w-3.5 h-3.5 text-stone-500 flex-shrink-0" />
                <input
                  value={joinCode}
                  onChange={e => setJoinCode(e.target.value)}
                  placeholder="Room code or invite link"
                  aria-label="Room code or invite link"
                  className="flex-1 min-w-0 py-2.5 bg-transparent text-sm text-sand-soft placeholder-stone-500 outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={!joinCode.trim() || joining}
                className="px-5 py-2.5 rounded-xl text-sm font-extrabold bg-sand text-ink-950 hover:bg-sand-soft disabled:bg-sand/10 disabled:text-stone-500 transition-colors"
              >
                {joining ? 'Joining…' : 'Join'}
              </button>
            </form>
          </div>
        </motion.div>

        {/* RIGHT: animated preview of a room */}
        <motion.div
          initial={{ opacity: 0, scale: 0.95, rotate: 1 }}
          animate={{ opacity: 1, scale: 1, rotate: 0 }}
          transition={{ duration: 0.8, delay: 0.1 }}
          className="lg:col-span-6 relative w-full max-w-xl mx-auto lg:max-w-none"
        >
          <LivePreview />
        </motion.div>
      </header>

      {/* FEATURES */}
      <section className="relative max-w-7xl mx-auto px-4 sm:px-6 py-16 lg:py-24">
        <div className="text-center max-w-3xl mx-auto mb-12 sm:mb-16 space-y-4">
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-rust">Everything in one room</p>
          <h2 className="text-3xl sm:text-5xl md:text-6xl font-extrabold tracking-[-0.03em] text-sand-soft">
            Three ways to hang out. <span className="text-ember whitespace-nowrap">One link.</span>
          </h2>
          <p className="text-sand-soft font-medium text-sm sm:text-base md:text-lg max-w-xl mx-auto">
            Stop juggling a chat app, a whiteboard and a screen share. Everyone you invite lands in the same place.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
          {FEATURES.map((card, i) => (
            <motion.div
              key={card.title}
              initial={{ opacity: 0, y: 24 }}
              whileInView={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.07, duration: 0.5 }}
              viewport={{ once: true, margin: '-60px' }}
              className={`group relative overflow-hidden rounded-3xl glass p-6 sm:p-8 hover:-translate-y-1 hover:border-sand/15 transition-all duration-300 ${card.span}`}
            >
              <div className={`relative w-12 h-12 rounded-2xl flex items-center justify-center mb-6 text-ink-950 ${card.tile}`}>
                <Icon name={card.icon} className="w-5 h-5" strokeWidth={2.4} />
              </div>

              <h3 className="relative text-xl sm:text-2xl font-extrabold text-sand-soft mb-2 tracking-tight">{card.title}</h3>
              <p className="relative text-stone-300 text-sm leading-relaxed max-w-md">{card.desc}</p>

              <ul className="relative mt-6 flex flex-wrap gap-2">
                {card.chips.map(chip => (
                  <li key={chip} className="px-2.5 py-1 rounded-full bg-sand/[0.05] border border-sand/[0.08] text-[11px] font-semibold text-stone-300">
                    {chip}
                  </li>
                ))}
              </ul>
            </motion.div>
          ))}
        </div>
      </section>

      {/* HOW IT WORKS */}
      <section className="relative max-w-7xl mx-auto px-4 sm:px-6 py-12 lg:py-16">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-5">
          {STEPS.map((step, i) => (
            <motion.div
              key={step.title}
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.1, duration: 0.5 }}
              viewport={{ once: true, margin: '-60px' }}
              className="relative p-6 sm:p-7 rounded-3xl glass"
            >
              <span className="font-display text-6xl font-extrabold text-ember leading-none" aria-hidden="true">{i + 1}</span>
              <h3 className="mt-4 text-lg font-extrabold text-sand-soft">{step.title}</h3>
              <p className="mt-1.5 text-sm text-stone-300 leading-relaxed">{step.desc}</p>
            </motion.div>
          ))}
        </div>
      </section>

      {/* CLOSING CTA */}
      <footer className="relative max-w-7xl mx-auto px-4 sm:px-6 pt-8 pb-12">
        <div className="relative overflow-hidden rounded-[2rem] sm:rounded-[3rem] p-8 sm:p-16 md:p-20 bg-ember text-center text-ink-950">
          <div className="absolute inset-0 opacity-[0.12] bg-[radial-gradient(#000_1px,transparent_1px)] bg-[size:18px_18px]" aria-hidden="true" />

          <div className="relative space-y-6 sm:space-y-8">
            <h2 className="text-4xl sm:text-6xl md:text-7xl font-extrabold tracking-[-0.04em]">Your room is waiting.</h2>
            <p className="text-ink-950/75 text-base sm:text-lg max-w-xl mx-auto leading-relaxed font-medium">
              Start one in a second, send the link, and you’re hanging out. Nobody needs an account.
            </p>
            <button
              onClick={() => createRoom()}
              disabled={loading}
              className="group inline-flex items-center gap-3 w-full sm:w-auto justify-center px-8 sm:px-10 py-4 sm:py-5 bg-ink-950 text-sand-soft rounded-2xl font-extrabold text-base sm:text-lg  hover:scale-[1.03] active:scale-100 disabled:opacity-70 transition-transform duration-300"
            >
              {loading ? 'Setting up your room…' : 'Start a room, it’s free'}
              <Icon name="arrowRight" className="w-5 h-5 text-ember group-hover:translate-x-1 transition-transform" strokeWidth={2.5} />
            </button>
          </div>
        </div>

        <div className="mt-10 flex flex-col sm:flex-row items-center justify-between gap-3 px-4 py-3 rounded-2xl glass text-xs text-stone-300">
          <Logo />
          <p>© 2026 SyncSpace. Made for hanging out online.</p>
        </div>
      </footer>
    </div>
    </MotionConfig>
  )
}

const WORDS = ['chat', 'sketch', 'watch', 'hang out']

const FEATURES = [
  {
    title: 'Chat that feels alive',
    desc: 'Messages with history, typing indicators, emoji reactions and a live list of who’s in the room.',
    icon: 'chat',
    chips: ['👍 Reactions', 'Typing dots', 'Who’s online'],
    tile: 'bg-ember',
    span: 'lg:col-span-2',
  },
  {
    title: 'Watch in sync',
    desc: 'Anyone can queue YouTube, Vimeo or video links. When someone pauses or plays, it happens for everyone.',
    icon: 'tv',
    chips: ['Shared queue', 'Anyone can pause'],
    tile: 'bg-peach',
    span: '',
  },
  {
    title: 'Think visually',
    desc: 'A shared whiteboard with pens, sticky notes, live cursors, zoom and PNG export.',
    icon: 'brush',
    chips: ['Live cursors', 'Sticky notes', 'Undo'],
    tile: 'bg-tide',
    span: '',
  },
  {
    title: 'Private when you want',
    desc: 'Lock a room with a password and pick how long it lasts. The creator can lock the board, remove people or delete the room.',
    icon: 'lock',
    chips: ['1 hour · 24 hours · forever', 'Password', '👑 Owner controls'],
    tile: 'bg-sand',
    span: 'lg:col-span-2',
  },
]

const STEPS = [
  { title: 'Create a room', desc: 'One click. Choose how long it lasts and add a password if you like.' },
  { title: 'Share the link', desc: 'Send the invite link or the room code. Friends join straight from it.' },
  { title: 'Hang out', desc: 'Chat, draw and watch together. Everything updates for everyone, live.' },
]

const PREVIEW_CHAT = [
  { name: 'Alex', color: '#4ECDC4', text: 'ok this trailer is unreal 🍿' },
  { name: 'Sarah', color: '#FF6B6B', text: 'drawing the plan for saturday →' },
  { name: 'You', color: '#FFD034', text: 'pizza at 8?', mine: true },
]

// A decorative, self-playing mock of a room: video in sync, a sketch being drawn, chat arriving
function LivePreview() {
  return (
    <div className="relative" aria-hidden="true">
      {/* floating reaction */}
      <div className="absolute -top-5 -left-3 sm:-left-8 z-20 animate-float">
        <div className="px-3 py-1.5 rounded-full glass text-sm font-bold flex items-center gap-1.5 ">
          🎉 <span className="text-stone-200">3</span>
        </div>
      </div>

      {/* floating join toast */}
      <motion.div
        initial={{ opacity: 0, x: 20 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ delay: 2.2, duration: 0.5 }}
        className="absolute -bottom-5 -right-2 sm:-right-6 z-20"
      >
        <div className="animate-float [animation-delay:-3s] flex items-center gap-2 pl-1.5 pr-3.5 py-1.5 rounded-full glass  text-xs">
          <Avatar name="Maya" color="#DDA0DD" size="xs" />
          <span><b className="text-sand-soft">Maya</b> <span className="text-stone-400">joined the room</span></span>
        </div>
      </motion.div>

      <div className="relative rounded-[1.75rem] sm:rounded-[2.25rem] glass overflow-hidden">
        {/* window bar */}
        <div className="flex items-center justify-between px-4 sm:px-5 py-3 border-b border-sand/[0.07]">
          <div className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-rust/70" />
            <span className="w-2.5 h-2.5 rounded-full bg-ember/70" />
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-400/70" />
            <span className="ml-3 font-mono text-[11px] text-stone-400"><span className="text-ember">#</span>movie-night</span>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex">
              {['#4ECDC4', '#FF6B6B', '#FFD034'].map((c, i) => (
                <span key={c} className="w-5 h-5 rounded-full ring-2 ring-ink-850 -ml-1.5 first:ml-0" style={{ backgroundColor: c, zIndex: 3 - i }} />
              ))}
            </div>
            <span className="text-[10px] font-bold text-emerald-300 uppercase tracking-wider">3 live</span>
          </div>
        </div>

        <div className="p-3 sm:p-4 space-y-3">
          {/* video */}
          <div className="relative h-36 sm:h-44 rounded-2xl overflow-hidden bg-gradient-to-b from-[#5f8792] via-[#e9c9a3] to-[#ee9f5a]">
            <div className="absolute left-1/2 top-[58%] -translate-x-1/2 -translate-y-1/2 w-24 h-24 sm:w-28 sm:h-28 rounded-full bg-[#f8e2bf]" />
            <div className="absolute inset-x-0 bottom-0 h-1/2 bg-[#394556] [clip-path:polygon(0_60%,18%_25%,32%_55%,50%_10%,66%_50%,82%_20%,100%_55%,100%_100%,0_100%)]" />
            <div className="absolute inset-x-0 bottom-0 h-1/3 bg-[#141a23] [clip-path:polygon(0_50%,25%_20%,45%_60%,70%_15%,100%_45%,100%_100%,0_100%)]" />

            <div className="absolute top-2.5 left-2.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-ink-950/70 text-[10px] font-bold text-emerald-300">
              <Icon name="check" className="w-3 h-3" strokeWidth={3} /> In sync
            </div>
            <div className="absolute top-2.5 right-2.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-ember/90 text-[10px] font-extrabold text-ink-950 uppercase tracking-wider">
              <Icon name="zap" className="w-3 h-3" strokeWidth={2.5} /> Host
            </div>

            <div className="absolute inset-x-3 bottom-2.5 flex items-center gap-2.5">
              <Icon name="play" className="w-3.5 h-3.5 text-sand-soft fill-sand-soft" />
              <div className="flex-1 h-1 rounded-full bg-sand/25 overflow-hidden">
                <motion.div
                  className="h-full bg-sand rounded-full"
                  initial={{ width: '18%' }}
                  animate={{ width: '92%' }}
                  transition={{ duration: 24, ease: 'linear', repeat: Infinity }}
                />
              </div>
              <span className="font-mono text-[10px] text-sand/80">12:04</span>
            </div>
          </div>

          <div className="grid grid-cols-5 gap-3">
            {/* canvas */}
            <div className="col-span-3 relative h-40 sm:h-48 rounded-2xl bg-ink-900 bg-dots overflow-hidden border border-sand/[0.05]">
              <svg viewBox="0 0 200 150" className="absolute inset-0 w-full h-full">
                <motion.path
                  d="M20 110 C 40 60, 60 60, 75 95 S 115 130, 130 80 S 165 30, 182 60"
                  fill="none"
                  stroke="#f06292"
                  strokeWidth="4"
                  strokeLinecap="round"
                  initial={{ pathLength: 0 }}
                  animate={{ pathLength: [0, 1, 1] }}
                  transition={{ duration: 6, times: [0, 0.5, 1], repeat: Infinity, ease: 'easeInOut' }}
                />
                <motion.circle
                  cx="40" cy="40" r="16" fill="none" stroke="#5ecfa0" strokeWidth="3.5"
                  initial={{ pathLength: 0 }}
                  animate={{ pathLength: 1 }}
                  transition={{ duration: 1.4, delay: 0.8 }}
                />
              </svg>
              <div className="absolute top-3 right-3 w-[4.5rem] sm:w-20 p-2 rounded-sm bg-[#f5c842] text-ink-950 text-[10px] sm:text-[11px] font-bold leading-tight rotate-[4deg] ">
                saturday: park → pizza 🍕
              </div>
              {/* moving cursor */}
              <motion.div
                className="absolute left-0 top-0"
                animate={{ x: [30, 120, 90, 30], y: [100, 60, 110, 100] }}
                transition={{ duration: 9, repeat: Infinity, ease: 'easeInOut' }}
              >
                <svg width="14" height="14" viewBox="0 0 18 18"><path d="M1 1l6.2 15.2 2.3-6.6 6.6-2.3z" fill="#FF6B6B" stroke="#fff" strokeWidth="1.4" strokeLinejoin="round" /></svg>
                <span className="ml-2.5 -mt-0.5 inline-block px-1.5 py-px rounded-full rounded-tl-sm bg-[#FF6B6B] text-[9px] font-extrabold text-ink-950">Sarah</span>
              </motion.div>
            </div>

            {/* chat */}
            <div className="col-span-2 flex flex-col justify-end gap-1.5 h-40 sm:h-48">
              {PREVIEW_CHAT.map((m, i) => (
                <motion.div
                  key={m.text}
                  initial={{ opacity: 0, y: 10, scale: 0.95 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  transition={{ delay: 0.6 + i * 0.7, duration: 0.35 }}
                  className={`max-w-full px-2.5 py-1.5 rounded-xl text-[10px] sm:text-[11px] leading-snug ${
                    m.mine
                      ? 'self-end bg-ember text-ink-950 font-semibold rounded-tr-sm'
                      : 'self-start bg-ink-800 text-stone-200 border border-sand/[0.06] rounded-tl-sm'
                  }`}
                >
                  {!m.mine && <span className="block font-bold text-[9px]" style={{ color: m.color }}>{m.name}</span>}
                  {m.text}
                </motion.div>
              ))}
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: 2.8 }}
                className="self-start flex gap-1 px-2.5 py-2 rounded-xl rounded-tl-sm bg-ink-800 border border-sand/[0.06]"
              >
                <span className="w-1 h-1 rounded-full bg-stone-300 animate-blink" />
                <span className="w-1 h-1 rounded-full bg-stone-300 animate-blink [animation-delay:0.2s]" />
                <span className="w-1 h-1 rounded-full bg-stone-300 animate-blink [animation-delay:0.4s]" />
              </motion.div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
