import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { motion, MotionConfig } from 'framer-motion'

import socket from '../socket'
import useRoomStore from '../store/useRoomStore'
import { getUser, getRoomPassword, saveRoomPassword, getOwnerKey, saveOwnerKey, ownerKeyFromHash } from '../utils/username'

import Chat from '../components/Chat'
import ProfileMenu from '../components/ProfileMenu'
import RoomMenu from '../components/RoomMenu'
import Avatar from '../components/Avatar'
import Icon from '../components/Icon'
import { Aurora, LogoMark } from '../components/Brand'

// The canvas (fabric) and player (react-player) are the heaviest parts; load them separately
const Canvas = lazy(() => import('../components/Canvas'))
const WatchTogether = lazy(() => import('../components/WatchTogether'))

const tabFallback = (
  <div className="h-full flex items-center justify-center gap-2 text-xs text-zinc-400">
    <span className="w-4 h-4 rounded-full border-2 border-white/15 border-t-sun animate-spin" aria-hidden="true" />
    Loading…
  </div>
)

const TABS = [
  { id: 'chat',   icon: 'chat',  label: 'Chat' },
  { id: 'canvas', icon: 'brush', label: 'Canvas' },
  { id: 'watch',  icon: 'tv',    label: 'Watch' },
]

const ROOM_ERRORS = {
  not_found:   { title: 'Room not found', body: 'This room doesn’t exist or has expired.' },
  unavailable: { title: 'Couldn’t join the room', body: 'The server is having trouble right now. Try again in a moment.' },
  too_many_attempts: { title: 'Too many attempts', body: 'Too many wrong passwords from your network. Wait about ten minutes and try again.' },
  removed: { title: 'You were removed', body: 'The room’s owner removed you from this room.' },
  deleted: { title: 'Room deleted', body: 'The room’s owner deleted this room.' },
}
const PASSWORD_ERRORS = ['password_required', 'wrong_password']

export default function RoomPage() {
  const { roomId } = useParams()
  const [searchParams] = useSearchParams()
  const requestedTab = searchParams.get('tab')
  const [activeTab, setActiveTab] = useState(
    TABS.some(t => t.id === requestedTab) ? requestedTab : 'chat'
  )
  const [joinError, setJoinError] = useState(null) // { roomId, error }
  const users = useRoomStore(s => s.users)
  const [password, setPassword] = useState('')
  const [checking, setChecking] = useState(false)
  const joinRef = useRef(null)
  const [copied, setCopied] = useState(false)
  const copiedTimer = useRef(null)
  // Connection status, for the "connecting…" banner. `attempt` counts dropped connections
  // so each one gets its own delay before the banner shows.
  const [joinedRoom, setJoinedRoom] = useState(null)
  const [hasJoined, setHasJoined] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [slowAttempt, setSlowAttempt] = useState(null)
  const joined = joinedRoom === roomId

  useEffect(() => {
    const { enterRoom, setHistory, addMessage, setUsers, setSettings, addTyping, removeTyping, updateReactions } = useRoomStore.getState()
    const me = getUser()
    enterRoom(roomId, me)

    // Opened from an owner link (".../room/<id>#owner=<key>"): take the key out of the
    // address bar right away, and only keep it once the server confirms it's this room's.
    // A key already saved here wins, so a bad link can't replace a working one.
    let linkKey = ownerKeyFromHash(window.location.hash)
    if (linkKey) window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search)
    if (linkKey && getOwnerKey(roomId)) linkKey = null

    // Join on every (re)connect: after a dropped connection the server sees a brand new
    // socket, so it has to be put back in the room to get host status, the queue and video state.
    const joinRoom = () => socket.emit('room:join', {
      roomId, ...me, password: getRoomPassword(roomId), ownerKey: getOwnerKey(roomId) ?? linkKey ?? undefined,
    })
    const onHistory = ({ messages = [], hasMore = false } = {}) => setHistory(messages, hasMore)
    joinRef.current = joinRoom
    const onRoomError = ({ error } = {}) => {
      setChecking(false)
      if (PASSWORD_ERRORS.includes(error)) {
        // Stay connected so the password can be retried on this connection
        setJoinError({ roomId, error })
        return
      }
      setJoinError({ roomId, error: ROOM_ERRORS[error] ? error : 'not_found' })
      socket.disconnect()
    }
    const onJoined = (users = []) => {
      setChecking(false)
      setJoinError(null)
      setJoinedRoom(roomId)
      setHasJoined(true)
      if (linkKey && users.some(u => u.id === socket.id && u.isOwner)) {
        saveOwnerKey(roomId, linkKey)
        linkKey = null
      }
    }
    const onDisconnect = () => {
      setJoinedRoom(null)
      setAttempt(a => a + 1)
    }
    const onTypingStart = ({ username }) => addTyping(username)
    const onTypingStop = ({ username }) => removeTyping(username)

    socket.on('connect', joinRoom)
    socket.on('room:error', onRoomError)
    socket.on('room:history', onHistory)
    socket.on('room:settings', setSettings)
    socket.on('message:receive', addMessage)
    socket.on('room:users', setUsers)
    socket.on('room:users', onJoined)
    socket.on('message:reactions', updateReactions)
    socket.on('typing:start', onTypingStart)
    socket.on('typing:stop', onTypingStop)
    socket.on('disconnect', onDisconnect)
    socket.connect()

    return () => {
      socket.off('connect', joinRoom)
      socket.off('room:error', onRoomError)
      socket.off('room:history', onHistory)
      socket.off('room:settings', setSettings)
      socket.off('message:receive', addMessage)
      socket.off('room:users', setUsers)
      socket.off('room:users', onJoined)
      socket.off('message:reactions', updateReactions)
      socket.off('typing:start', onTypingStart)
      socket.off('typing:stop', onTypingStop)
      socket.off('disconnect', onDisconnect)
      socket.disconnect()
    }
  }, [roomId])

  useEffect(() => () => clearTimeout(copiedTimer.current), [])

  // Only mention the connection if it's taking a while (e.g. the server was asleep)
  useEffect(() => {
    if (joined) return
    const timer = setTimeout(() => setSlowAttempt(`${roomId}:${attempt}`), 2500)
    return () => clearTimeout(timer)
  }, [joined, attempt, roomId])
  const showConnecting = !joined && slowAttempt === `${roomId}:${attempt}`

  async function copyInvite() {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/room/${roomId}`)
      setCopied(true)
      clearTimeout(copiedTimer.current)
      copiedTimer.current = setTimeout(() => setCopied(false), 2000)
    } catch {
      window.prompt('Copy this invite link:', `${window.location.origin}/room/${roomId}`)
    }
  }

  function submitPassword(e) {
    e.preventDefault()
    if (!password) return
    saveRoomPassword(roomId, password)
    setChecking(true)
    if (socket.connected) joinRef.current?.()
    else socket.connect() // rejoins with the saved password on connect
  }

  const currentError = joinError?.roomId === roomId ? joinError.error : null

  // Shown over the room (rather than instead of it) so the tabs stay mounted and
  // receive the room's state the moment the password is accepted
  const passwordPrompt = PASSWORD_ERRORS.includes(currentError) && (
    <div className="fixed inset-0 z-[100] bg-ink-950 text-white flex items-center justify-center p-6 overflow-hidden">
      <Aurora />
      <form onSubmit={submitPassword} className="relative w-full max-w-sm p-7 sm:p-8 rounded-3xl glass ring-brand space-y-4 text-center animate-fade-up">
        <div className="mx-auto w-14 h-14 rounded-2xl bg-brand flex items-center justify-center shadow-[0_12px_40px_-10px_rgba(240,80,154,0.7)]">
          <Icon name="lock" className="w-6 h-6 text-ink-950" strokeWidth={2.4} />
        </div>
        <h1 className="text-3xl font-extrabold tracking-tight">Private room</h1>
        <p className="text-sm text-zinc-400">Enter the password for <span className="font-mono text-zinc-200">#{roomId}</span>.</p>
        <input
          type="password"
          autoFocus
          value={password}
          onChange={e => setPassword(e.target.value)}
          placeholder="Password"
          className="w-full bg-ink-950/70 border border-white/10 rounded-xl px-4 py-3 text-sm text-white outline-none focus:border-sun/60 focus:shadow-[0_0_0_3px_rgba(255,208,52,0.12)] transition"
        />
        {currentError === 'wrong_password' && !checking && (
          <p role="alert" className="text-xs text-red-300">That password isn’t right.</p>
        )}
        <button
          type="submit"
          disabled={!password || checking}
          className="w-full py-3 rounded-xl bg-sun text-ink-950 text-sm font-extrabold shadow-[0_10px_30px_-10px_rgba(255,208,52,0.8)] hover:bg-sun-soft disabled:opacity-50 disabled:shadow-none transition-colors"
        >
          {checking ? 'Checking…' : 'Join room'}
        </button>
        <Link to="/" className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-white transition-colors">
          <Icon name="arrowLeft" className="w-3.5 h-3.5" /> Back to home
        </Link>
      </form>
    </div>
  )

  const error = currentError ? ROOM_ERRORS[currentError] : null
  if (error) {
    return (
      <div className="relative h-screen w-screen bg-ink-950 text-white flex items-center justify-center p-6 overflow-hidden">
        <Aurora intensity={0.8} />
        <div className="relative text-center max-w-sm p-8 rounded-3xl glass animate-fade-up">
          <LogoMark className="mx-auto w-12 h-12 mb-5 opacity-90 grayscale-[0.4]" />
          <h1 className="text-3xl font-extrabold tracking-tight">{error.title}</h1>
          <p className="mt-2 text-sm text-zinc-400">{error.body}</p>
          <Link
            to="/"
            className="inline-flex items-center gap-2 mt-6 px-5 py-2.5 rounded-xl bg-sun text-ink-950 text-sm font-extrabold shadow-[0_10px_30px_-10px_rgba(255,208,52,0.8)] hover:bg-sun-soft transition-colors"
          >
            <Icon name="arrowLeft" className="w-4 h-4" /> Back to home
          </Link>
        </div>
      </div>
    )
  }

  return (
    <MotionConfig reducedMotion="user">
    <div className="h-screen w-screen bg-ink-950 text-white flex flex-col overflow-hidden box-border">

      {/* Header (z-30 so its dropdown menus sit above the room content) */}
      <header className="relative z-30 flex items-center justify-between gap-2 sm:gap-3 px-2.5 py-2 sm:px-4 border-b border-white/[0.06] bg-ink-950/80 backdrop-blur-xl flex-shrink-0">
        {/* A thin sunset line along the bottom edge */}
        <div className="absolute inset-x-0 -bottom-px h-px bg-gradient-to-r from-transparent via-coral/50 to-transparent" aria-hidden="true" />

        <div className="min-w-0 flex items-center gap-2 sm:gap-3">
          <Link to="/" aria-label="SyncSpace home" className="flex-shrink-0 rounded-xl transition-transform hover:scale-105 hover:-rotate-3">
            <LogoMark className="w-8 h-8 sm:w-9 sm:h-9" />
          </Link>
          <div className="min-w-0">
            <span className="text-[10px] font-bold text-zinc-500 hidden sm:block uppercase tracking-[0.16em] leading-none mb-1">Room</span>
            <h1 className="font-mono text-sm sm:text-base font-bold truncate max-w-[90px] sm:max-w-[220px] text-white leading-none">
              <span className="text-brand">#</span>{roomId}
            </h1>
          </div>
          <button
            onClick={copyInvite}
            className={`flex-shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-bold rounded-lg border transition-all ${
              copied
                ? 'border-emerald-400/40 bg-emerald-400/10 text-emerald-300'
                : 'border-white/10 text-zinc-300 hover:text-white hover:border-white/25 hover:bg-white/[0.05]'
            }`}
          >
            <Icon name={copied ? 'check' : 'link'} className="w-3.5 h-3.5" />
            <span>{copied ? 'Copied' : 'Invite'}</span>
            <span className="sr-only" aria-live="polite">{copied ? 'Invite link copied' : ''}</span>
          </button>

          {/* Who's here */}
          {users.length > 0 && (
            <div className="hidden lg:flex items-center pl-1" title={users.map(u => u.username).join(', ')}>
              {users.slice(0, 4).map(u => (
                <Avatar key={u.id ?? u.username} name={u.username} color={u.color} size="xs" className="-ml-1.5 first:ml-0" />
              ))}
              {users.length > 4 && (
                <span className="-ml-1.5 w-6 h-6 rounded-full bg-ink-700 ring-2 ring-ink-950 text-[10px] font-bold text-zinc-200 flex items-center justify-center">
                  +{users.length - 4}
                </span>
              )}
              <span className="ml-2 text-xs text-zinc-400">{users.length} here</span>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 sm:gap-3">
          <div role="tablist" aria-label="Room sections" className="flex gap-0.5 bg-white/[0.04] p-1 rounded-xl border border-white/[0.06]">
            {TABS.map(tab => {
              const active = activeTab === tab.id
              return (
                <button
                  key={tab.id}
                  role="tab"
                  id={`tab-${tab.id}`}
                  aria-selected={active}
                  aria-controls={`panel-${tab.id}`}
                  aria-label={tab.label}
                  onClick={() => setActiveTab(tab.id)}
                  className={`relative px-2.5 sm:px-3.5 py-1.5 text-xs sm:text-sm font-bold rounded-lg flex items-center gap-1.5 transition-colors ${
                    active ? 'text-ink-950' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="room-tab-pill"
                      transition={{ type: 'spring', stiffness: 500, damping: 38 }}
                      className="absolute inset-0 rounded-lg bg-gradient-to-r from-sun to-coral shadow-[0_6px_20px_-6px_rgba(255,107,107,0.8)]"
                      aria-hidden="true"
                    />
                  )}
                  <Icon name={tab.icon} className="relative w-4 h-4" strokeWidth={active ? 2.4 : 2} />
                  <span className="relative hidden sm:inline">{tab.label}</span>
                </button>
              )
            })}
          </div>
          <RoomMenu />
          <ProfileMenu />
        </div>
      </header>

      {showConnecting && (
        <div role="status" className="flex-shrink-0 flex items-center justify-center gap-2 px-4 py-2 bg-gradient-to-r from-amber-950/40 via-amber-900/50 to-amber-950/40 border-b border-amber-700/30 text-amber-100 text-xs text-center">
          <span className="w-3 h-3 rounded-full border-2 border-amber-300/40 border-t-amber-300 animate-spin motion-reduce:animate-none flex-shrink-0" aria-hidden="true" />
          {hasJoined
            ? 'Connection lost. Reconnecting…'
            : 'Connecting to the server… If it was asleep, this can take up to a minute.'}
        </div>
      )}

      {/* All tabs stay mounted (inactive ones are just hidden) so the video keeps playing
          and the canvas keeps its drawing while you switch between them */}
      <div className="flex-1 min-h-0 relative bg-ink-950">
        <div className={`absolute inset-0 p-0 overflow-y-auto ${activeTab === 'chat' ? '' : 'hidden'}`} role="tabpanel" id="panel-chat" aria-labelledby="tab-chat">
          <Chat roomId={roomId} />
        </div>

        <div className={`absolute inset-0 overflow-hidden w-full h-full ${activeTab === 'canvas' ? '' : 'hidden'}`} role="tabpanel" id="panel-canvas" aria-labelledby="tab-canvas">
          <Suspense fallback={tabFallback}>
            <Canvas roomId={roomId} />
          </Suspense>
        </div>

        <div className={`absolute inset-0 p-0 overflow-y-auto ${activeTab === 'watch' ? '' : 'hidden'}`} role="tabpanel" id="panel-watch" aria-labelledby="tab-watch">
          <Suspense fallback={tabFallback}>
            <WatchTogether roomId={roomId} />
          </Suspense>
        </div>
      </div>

      {passwordPrompt}

    </div>
    </MotionConfig>
  )
}
