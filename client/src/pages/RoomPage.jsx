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
import { Wallpaper, LogoMark } from '../components/Brand'

// The canvas (fabric) and player (react-player) are the heaviest parts; load them separately
const Canvas = lazy(() => import('../components/Canvas'))
const WatchTogether = lazy(() => import('../components/WatchTogether'))

const tabFallback = (
  <div className="h-full flex items-center justify-center gap-2 text-xs text-stone-400">
    <span className="w-4 h-4 rounded-full border-2 border-sand/15 border-t-ember animate-spin" aria-hidden="true" />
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
    <div className="fixed inset-0 z-[100] bg-ink-950 text-sand-soft flex items-center justify-center p-6 overflow-hidden">
      <Wallpaper dim={0.2} />
      <form onSubmit={submitPassword} className="relative w-full max-w-sm p-7 sm:p-8 rounded-3xl glass space-y-4 text-center animate-fade-up">
        <div className="mx-auto w-14 h-14 rounded-2xl bg-ember flex items-center justify-center">
          <Icon name="lock" className="w-6 h-6 text-ink-950" strokeWidth={2.4} />
        </div>
        <h1 className="text-3xl font-extrabold tracking-tight">Private room</h1>
        <p className="text-sm text-stone-300">Enter the password for <span className="font-mono text-stone-200">#{roomId}</span>.</p>
        <input
          type="password"
          autoFocus
          value={password}
          onChange={e => setPassword(e.target.value)}
          placeholder="Password"
          className="w-full bg-ink-950/70 border border-sand/10 rounded-xl px-4 py-3 text-sm text-sand-soft outline-none focus:border-ember/60 transition"
        />
        {currentError === 'wrong_password' && !checking && (
          <p role="alert" className="text-xs text-red-300">That password isn’t right.</p>
        )}
        <button
          type="submit"
          disabled={!password || checking}
          className="w-full py-3 rounded-xl bg-ember text-ink-950 text-sm font-extrabold hover:bg-ember-soft disabled:opacity-50 transition-colors"
        >
          {checking ? 'Checking…' : 'Join room'}
        </button>
        <Link to="/" className="inline-flex items-center gap-1.5 text-xs text-stone-400 hover:text-sand-soft transition-colors">
          <Icon name="arrowLeft" className="w-3.5 h-3.5" /> Back to home
        </Link>
      </form>
    </div>
  )

  const error = currentError ? ROOM_ERRORS[currentError] : null
  if (error) {
    return (
      <div className="relative h-screen w-screen bg-ink-950 text-sand-soft flex items-center justify-center p-6 overflow-hidden">
        <Wallpaper dim={0.25} />
        <div className="relative text-center max-w-sm p-8 rounded-3xl glass animate-fade-up">
          <LogoMark className="mx-auto w-12 h-12 mb-5" />
          <h1 className="text-3xl font-extrabold tracking-tight">{error.title}</h1>
          <p className="mt-2 text-sm text-stone-300">{error.body}</p>
          <Link
            to="/"
            className="inline-flex items-center gap-2 mt-6 px-5 py-2.5 rounded-xl bg-ember text-ink-950 text-sm font-extrabold hover:bg-ember-soft transition-colors"
          >
            <Icon name="arrowLeft" className="w-4 h-4" /> Back to home
          </Link>
        </div>
      </div>
    )
  }

  return (
    <MotionConfig reducedMotion="user">
    <div className="h-screen w-screen bg-ink-950 text-sand-soft flex flex-col overflow-hidden box-border">

      {/* Header: a cream status bar, like a tiling window manager's
          (z-30 so its dropdown menus sit above the room content) */}
      <header className="relative z-30 flex items-center justify-between gap-2 sm:gap-3 px-2 py-1.5 sm:px-3 bg-sand text-ink-950 flex-shrink-0">

        <div className="min-w-0 flex items-center gap-2 sm:gap-3">
          <Link to="/" aria-label="SyncSpace home" className="flex-shrink-0 rounded-lg transition-transform hover:-rotate-3">
            <LogoMark className="w-7 h-7 sm:w-8 sm:h-8" />
          </Link>
          <div className="min-w-0">
            <span className="font-mono text-[10px] font-bold text-ink-700 hidden sm:block uppercase tracking-[0.16em] leading-none mb-1">room</span>
            <h1 className="font-mono text-sm sm:text-base font-bold truncate max-w-[90px] sm:max-w-[220px] text-ink-950 leading-none">
              <span className="text-rust">#</span>{roomId}
            </h1>
          </div>
          <button
            onClick={copyInvite}
            className={`flex-shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-bold rounded-lg border transition-all ${
              copied
                ? 'border-emerald-700/40 bg-emerald-700/10 text-emerald-800'
                : 'border-ink-950/20 text-ink-800 hover:border-ink-950/40 hover:bg-ink-950/[0.06]'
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
                <Avatar key={u.id ?? u.username} name={u.username} color={u.color} size="xs" ring="ring-sand" className="-ml-1.5 first:ml-0" />
              ))}
              {users.length > 4 && (
                <span className="-ml-1.5 w-6 h-6 rounded-full bg-ink-700 ring-2 ring-sand text-[10px] font-bold text-sand flex items-center justify-center">
                  +{users.length - 4}
                </span>
              )}
              <span className="ml-2 font-mono text-xs text-ink-700">{users.length} here</span>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 sm:gap-3">
          <div role="tablist" aria-label="Room sections" className="flex gap-0.5 p-0.5 rounded-lg bg-ink-950/[0.07]">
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
                  className={`relative px-2.5 sm:px-3 py-1.5 font-mono text-xs sm:text-[13px] font-bold rounded-md flex items-center gap-1.5 transition-colors ${
                    active ? 'text-sand' : 'text-ink-700 hover:text-ink-950 hover:bg-ink-950/[0.06]'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="room-tab-pill"
                      transition={{ type: 'spring', stiffness: 500, damping: 38 }}
                      className="absolute inset-0 rounded-md bg-ink-950"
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
        <div role="status" className="relative z-20 flex-shrink-0 flex items-center justify-center gap-2 px-4 py-1.5 bg-ember text-ink-950 font-mono text-xs font-semibold text-center">
          <span className="w-3 h-3 rounded-full border-2 border-ink-950/30 border-t-ink-950 animate-spin motion-reduce:animate-none flex-shrink-0" aria-hidden="true" />
          {hasJoined
            ? 'Connection lost. Reconnecting…'
            : 'Connecting to the server… If it was asleep, this can take up to a minute.'}
        </div>
      )}

      {/* All tabs stay mounted (inactive ones are just hidden) so the video keeps playing
          and the canvas keeps its drawing while you switch between them */}
      {/* Each section is a frosted window floating over the wallpaper, with a gap around it */}
      <div className="flex-1 min-h-0 relative">
        <Wallpaper dim={0.35} />
        <div className={`absolute inset-1.5 sm:inset-2.5 rounded-xl glass overflow-y-auto ${activeTab === 'chat' ? '' : 'hidden'}`} role="tabpanel" id="panel-chat" aria-labelledby="tab-chat">
          <Chat roomId={roomId} />
        </div>

        <div className={`absolute inset-1.5 sm:inset-2.5 rounded-xl glass overflow-hidden ${activeTab === 'canvas' ? '' : 'hidden'}`} role="tabpanel" id="panel-canvas" aria-labelledby="tab-canvas">
          <Suspense fallback={tabFallback}>
            <Canvas roomId={roomId} />
          </Suspense>
        </div>

        <div className={`absolute inset-1.5 sm:inset-2.5 rounded-xl glass overflow-y-auto ${activeTab === 'watch' ? '' : 'hidden'}`} role="tabpanel" id="panel-watch" aria-labelledby="tab-watch">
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
