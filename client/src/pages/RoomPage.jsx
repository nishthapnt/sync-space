import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'

import socket from '../socket'
import useRoomStore from '../store/useRoomStore'
import { getUser, getRoomPassword, saveRoomPassword, getOwnerKey } from '../utils/username'

import Chat from '../components/Chat'
import ProfileMenu from '../components/ProfileMenu'
import RoomMenu from '../components/RoomMenu'

// The canvas (fabric) and player (react-player) are the heaviest parts; load them separately
const Canvas = lazy(() => import('../components/Canvas'))
const WatchTogether = lazy(() => import('../components/WatchTogether'))

const tabFallback = <div className="h-full flex items-center justify-center text-xs text-zinc-400">Loading…</div>

const TABS = [
  { id: 'chat',   icon: '💬', label: 'Chat' },
  { id: 'canvas', icon: '🎨', label: 'Canvas' },
  { id: 'watch',  icon: '📺', label: 'Watch' },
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
  const [password, setPassword] = useState('')
  const [checking, setChecking] = useState(false)
  const joinRef = useRef(null)
  const [copied, setCopied] = useState(false)
  const copiedTimer = useRef(null)

  useEffect(() => {
    const { enterRoom, setHistory, addMessage, setUsers, setSettings, addTyping, removeTyping, updateReactions } = useRoomStore.getState()
    const me = getUser()
    enterRoom(roomId, me)

    // Join on every (re)connect: after a dropped connection the server sees a brand new
    // socket, so it has to be put back in the room to get host status, the queue and video state.
    const joinRoom = () => socket.emit('room:join', {
      roomId, ...me, password: getRoomPassword(roomId), ownerKey: getOwnerKey(roomId),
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
    const onJoined = () => {
      setChecking(false)
      setJoinError(null)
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
      socket.disconnect()
    }
  }, [roomId])

  useEffect(() => () => clearTimeout(copiedTimer.current), [])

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
    <div className="fixed inset-0 z-[100] bg-zinc-950 text-white flex items-center justify-center p-6">
      <form onSubmit={submitPassword} className="w-full max-w-sm space-y-4 text-center">
        <div className="text-3xl">🔒</div>
        <h1 className="text-2xl font-black">Private room</h1>
        <p className="text-sm text-zinc-400">Enter the password for <span className="font-mono text-zinc-300">#{roomId}</span>.</p>
        <input
          type="password"
          autoFocus
          value={password}
          onChange={e => setPassword(e.target.value)}
          placeholder="Password"
          className="w-full bg-zinc-900 border border-zinc-800 rounded-xl px-4 py-3 text-sm text-white outline-none focus:border-zinc-600"
        />
        {currentError === 'wrong_password' && !checking && (
          <p className="text-xs text-red-400">That password isn’t right.</p>
        )}
        <button
          type="submit"
          disabled={!password || checking}
          className="w-full py-3 rounded-xl bg-[#FFD034] text-neutral-950 text-sm font-black hover:bg-[#ffe071] disabled:opacity-50 transition-colors"
        >
          {checking ? 'Checking…' : 'Join room'}
        </button>
        <Link to="/" className="block text-xs text-zinc-400 hover:text-zinc-300">Back to home</Link>
      </form>
    </div>
  )

  const error = currentError ? ROOM_ERRORS[currentError] : null
  if (error) {
    return (
      <div className="h-screen w-screen bg-zinc-950 text-white flex items-center justify-center p-6">
        <div className="text-center space-y-3 max-w-sm">
          <h1 className="text-2xl font-black">{error.title}</h1>
          <p className="text-sm text-zinc-400">{error.body}</p>
          <Link
            to="/"
            className="inline-block mt-2 px-5 py-2.5 rounded-xl bg-[#FFD034] text-neutral-950 text-sm font-black hover:bg-[#ffe071] transition-colors"
          >
            Back to home
          </Link>
        </div>
      </div>
    )
  }

  return (
    // FIXED: Removed absolute padding wrapper parameters completely to eliminate dead edges
    <div className="h-screen w-screen bg-zinc-950 text-white flex flex-col overflow-hidden box-border">

      {/* COMPACT FLOATING CONTROL HEADERBAR (z-30 so its dropdown menus sit above the room content) */}
      <div className="relative z-30 flex items-center justify-between gap-3 px-3 py-2 sm:px-4 sm:py-3 border-b border-zinc-900 bg-zinc-950/80 backdrop-blur-md flex-shrink-0">

        {/* Simple Room Identifier */}
        <div className="min-w-0 flex items-center gap-2 sm:gap-3">
          <div className="min-w-0">
            <span className="text-xs font-mono text-zinc-400 hidden sm:block uppercase tracking-wider">Active Workspace</span>
            <h1 className="text-sm sm:text-lg font-black truncate max-w-[110px] sm:max-w-none text-zinc-200">
              #{roomId}
            </h1>
          </div>
          <button
            onClick={copyInvite}
            className="flex-shrink-0 px-2.5 py-1.5 text-xs font-bold rounded-lg border border-zinc-800 text-zinc-400 hover:text-white hover:border-zinc-600 transition-colors"
          >
            {copied ? '✓ Copied' : '🔗 Invite'}
            <span className="sr-only" aria-live="polite">{copied ? 'Invite link copied' : ''}</span>
          </button>
        </div>

        {/* Dense Toggle Controls */}
        <div className="flex items-center gap-2 sm:gap-3">
          <div role="tablist" aria-label="Room sections" className="flex gap-1 bg-zinc-900/60 p-1 rounded-xl border border-zinc-800/40">
            {TABS.map(tab => (
              <button
                key={tab.id}
                role="tab"
                id={`tab-${tab.id}`}
                aria-selected={activeTab === tab.id}
                aria-controls={`panel-${tab.id}`}
                aria-label={tab.label}
                onClick={() => setActiveTab(tab.id)}
                className={`px-3 py-1.5 text-xs sm:text-sm font-bold rounded-lg transition-all duration-200 flex items-center gap-1.5 ${
                  activeTab === tab.id ? 'bg-blue-600 text-white shadow-md' : 'text-zinc-400 hover:text-white'
                }`}
              >
                <span aria-hidden="true">{tab.icon}</span>
                <span className="hidden sm:inline">{tab.label}</span>
              </button>
            ))}
          </div>
          <RoomMenu />
          <ProfileMenu />
        </div>

      </div>

      {/* All tabs stay mounted (inactive ones are just hidden) so the video keeps playing
          and the canvas keeps its drawing while you switch between them */}
      <div className="flex-1 min-h-0 relative bg-zinc-950">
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
  )
}
