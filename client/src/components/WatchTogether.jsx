import { useEffect, useRef, useState } from 'react'
import ReactPlayer from 'react-player'
import socket from '../socket'
import useRoomStore from '../store/useRoomStore'
import { displayName } from '../utils/videoName'
import Icon from './Icon'
import Chat from './Chat'

const DRIFT_THRESHOLD = 1.5   // seconds
const SYNC_INTERVAL   = 5000  // ms
const NUDGE_THRESHOLD = 0.25  // seconds; smaller drift is ignored, larger is corrected via playbackRate
const NUDGE_RATE      = 0.05  // speed up / slow down by 5% to catch up
const SUPPRESS_MS     = 600   // ignore native events caused by our own programmatic changes

export default function WatchTogether({ roomId }) {
  // react-player v3: the ref IS the underlying HTMLVideoElement
  const playerRef          = useRef(null)
  const rootRef            = useRef(null)
  const readyRef           = useRef(false)
  const pendingRef         = useRef(null)   // state received before the player was ready
  const suppressUntilRef   = useRef(0)

  const [url,       setUrl]       = useState('')
  const [inputUrl,  setInputUrl]  = useState('')
  const [muted,     setMuted]     = useState(true)
  const [queue,     setQueue]     = useState([])   // [{ id, url }] owned by the server
  const [currentId, setCurrentId] = useState(null)
  const [status,    setStatus]    = useState('idle') // idle | loading | ready | error
  const [urlError,  setUrlError]  = useState('')
  const [panel,     setPanel]     = useState('chat') // side panel: chat | queue

  // Messages that arrive while the queue is showing, for a badge on the Chat tab
  const messageCount = useRoomStore(s => s.messages.length)
  const [seenCount, setSeenCount] = useState(0) // message count when the chat was last left
  const unread = panel === 'chat' ? 0 : Math.max(0, messageCount - seenCount)

  function showPanel(id) {
    if (id !== 'chat' && panel === 'chat') setSeenCount(messageCount)
    setPanel(id)
  }

  // The server decides who the host is (see video:host); we just compare socket ids
  const [hostId, setHostId] = useState(null)
  const amController = !!hostId && hostId === socket.id
  const users = useRoomStore(s => s.users)
  const hostName = users.find(u => u.id === hostId)?.username
  const others = users.filter(u => u.id !== socket.id)

  // Latest values for the long-lived socket listeners (avoids stale closures / re-subscribing)
  const isHostRef = useRef(amController)
  const urlRef    = useRef(url)
  useEffect(() => {
    isHostRef.current = amController
    urlRef.current    = url
  }, [amController, url])

  const [isMobile, setIsMobile] = useState(window.innerWidth < 768)

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth < 768)
    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [])

  function suppress() {
    suppressUntilRef.current = Date.now() + SUPPRESS_MS
  }

  function isSuppressed() {
    return Date.now() < suppressUntilRef.current
  }

  function getCurrentTime() {
    const el = playerRef.current
    return el && readyRef.current ? el.currentTime || 0 : 0
  }

  function isPlayingNow() {
    const el = playerRef.current
    return !!el && !el.paused && !el.ended
  }

  // Apply a room state to the local player. Queues it if the player isn't ready yet.
  function applyState({ playing, timestamp }) {
    const el = playerRef.current
    if (!el || !readyRef.current) {
      pendingRef.current = { playing, timestamp }
      return
    }
    suppress()
    if (typeof timestamp === 'number' && Number.isFinite(timestamp)) {
      const diff = timestamp - el.currentTime   // > 0: we're behind the host
      if (Math.abs(diff) > DRIFT_THRESHOLD) {
        el.currentTime = timestamp
        el.playbackRate = 1
      } else if (playing && Math.abs(diff) > NUDGE_THRESHOLD) {
        // Small drift: gently speed up / slow down instead of a visible jump
        el.playbackRate = diff > 0 ? 1 + NUDGE_RATE : 1 - NUDGE_RATE
      } else {
        el.playbackRate = 1
      }
    }
    if (playing && el.paused) {
      el.play().catch(err => { if (err.name !== 'AbortError') console.warn('play() failed', err) })
    } else if (!playing && !el.paused) {
      el.pause()
      el.playbackRate = 1
    }
  }

  // Register socket listeners ONCE per room; they read live values through refs.
  useEffect(() => {
    function onState({ url: u, itemId, playing, timestamp }) {
      if (!u) return
      setCurrentId(itemId ?? null)
      if (u !== urlRef.current) {
        readyRef.current = false
        setStatus('loading')
        setUrl(u)
      }
      applyState({ playing, timestamp })
    }

    function onSetUrl({ url: u, itemId, autoplay }) {
      setCurrentId(itemId ?? null)
      if (u === urlRef.current && readyRef.current && playerRef.current) {
        // Same source again (e.g. a repeated queue item): the player won't reload, so restart it
        suppress()
        playerRef.current.currentTime = 0
        applyState({ playing: !!autoplay, timestamp: 0 })
        return
      }
      readyRef.current = false
      pendingRef.current = autoplay ? { playing: true, timestamp: 0 } : null
      setStatus('loading')
      setUrl(u)
    }

    function onQueue({ queue: q }) {
      setQueue(Array.isArray(q) ? q : [])
    }

    // Anyone can play, pause or seek; the server relays it to everyone except the sender
    function onPlay({ timestamp }) {
      applyState({ playing: true, timestamp })
    }

    function onPause({ timestamp }) {
      applyState({ playing: false, timestamp })
    }

    function onSeek({ timestamp }) {
      applyState({ playing: isPlayingNow(), timestamp })
    }

    function onSync({ timestamp, playing }) {
      if (isHostRef.current) return
      applyState({ playing, timestamp })
    }

    function onHost({ hostId: id }) {
      setHostId(id ?? null)
    }

    socket.on('video:host',   onHost)
    socket.on('queue:update', onQueue)
    socket.on('video:state',  onState)
    socket.on('video:setUrl', onSetUrl)
    socket.on('video:play',   onPlay)
    socket.on('video:pause',  onPause)
    socket.on('video:seek',   onSeek)
    socket.on('video:sync',   onSync)

    socket.emit('video:requestState', { roomId })

    // Host heartbeat so viewers can correct drift and the server keeps a fresh timestamp
    const syncInterval = setInterval(() => {
      if (!isHostRef.current || !readyRef.current || !urlRef.current) return
      socket.emit('video:sync', { roomId, timestamp: getCurrentTime(), playing: isPlayingNow() })
    }, SYNC_INTERVAL)

    return () => {
      socket.off('video:host',   onHost)
      socket.off('queue:update', onQueue)
      socket.off('video:state',  onState)
      socket.off('video:setUrl', onSetUrl)
      socket.off('video:play',   onPlay)
      socket.off('video:pause',  onPause)
      socket.off('video:seek',   onSeek)
      socket.off('video:sync',   onSync)
      clearInterval(syncInterval)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId])

  function handlePlayerReady() {
    readyRef.current = true
    setStatus('ready')
    if (pendingRef.current) {
      const pending = pendingRef.current
      pendingRef.current = null
      applyState(pending)
    }
  }

  // Native media events: everyone broadcasts their own play/pause/seek, but never the
  // changes we made ourselves to follow someone else
  function handlePlay() {
    if (!readyRef.current || isSuppressed()) return
    socket.emit('video:play', { roomId, timestamp: getCurrentTime() })
  }

  function handlePause() {
    if (!readyRef.current || isSuppressed()) return
    const el = playerRef.current
    if (el?.ended) return
    socket.emit('video:pause', { roomId, timestamp: getCurrentTime() })
  }

  function handleSeeked() {
    if (!readyRef.current || isSuppressed()) return
    socket.emit('video:seek', { roomId, timestamp: getCurrentTime() })
  }

  function handleError() {
    console.warn('Video failed to load:', urlRef.current)
    setStatus('error')
  }

  // The host tells the server the video ended; the server picks and broadcasts the next one
  function handleEnded() {
    if (!isHostRef.current) return
    socket.emit('queue:next', { roomId })
  }

  // Fullscreens the video together with the side panel, so the chat stays in view
  function toggleFullscreen() {
    const container = rootRef.current
    if (!container) return
    if (!document.fullscreenElement) {
      container.requestFullscreen().catch(err => console.error(err))
    } else {
      document.exitFullscreen()
    }
  }

  function submitUrl() {
    const trimmed = inputUrl.trim()
    if (!trimmed) return
    try {
      const { protocol } = new URL(trimmed)
      if (protocol !== 'http:' && protocol !== 'https:') throw new Error('protocol')
    } catch {
      setUrlError('Enter a valid http(s) link')
      return
    }
    setUrlError('')
    socket.emit('queue:add', { roomId, url: trimmed })
    setInputUrl('')
  }

  function playFromQueue(id) {
    if (!amController) return
    socket.emit('queue:play', { roomId, id })
  }

  function passControl(id) {
    if (!amController || !id) return
    socket.emit('video:setHost', { id })
  }

  function removeFromQueue(id) {
    if (!amController) return
    socket.emit('queue:remove', { roomId, id })
  }

  // Browsers block unmuted autoplay: one click unmutes and joins the room's current playback
  function handleUnmuteInteraction() {
    setMuted(false)
    if (!amController) socket.emit('video:requestState', { roomId })
  }

  return (
    <div ref={rootRef} className={`flex w-full h-full [&:fullscreen]:bg-ink-900 ${isMobile ? 'flex-col' : 'flex-row'}`}>
      <div
        className={`relative ${url ? 'bg-black' : ''}`}
        style={isMobile ? { width: '100%', height: '56.25vw', flex: 'none' } : { flex: 1, height: '100%' }}
      >
        {url ? (
          <ReactPlayer
            ref={playerRef}
            src={url}
            muted={muted}
            playsInline
            controls
            onReady={handlePlayerReady}
            onPlay={handlePlay}
            onPause={handlePause}
            onLoadedMetadata={handlePlayerReady}
            onSeeked={handleSeeked}
            onEnded={handleEnded}
            onError={handleError}
            width="100%"
            height="100%"
            style={{ position: 'absolute', top: 0, left: 0 }}
            config={{ youtube: { rel: 0 } }}
          />
        ) : (
          <div className="absolute inset-0 overflow-hidden flex flex-col items-center justify-center gap-3 text-center px-6">
            <div className="relative w-20 h-20 rounded-full glass flex items-center justify-center">
              <span className="absolute inset-2 rounded-full bg-ember" aria-hidden="true" />
              <Icon name="play" className="relative w-7 h-7 text-ink-950 fill-ink-950 translate-x-0.5" />
            </div>
            <p className="relative font-display text-xl font-extrabold text-sand-soft mt-2">Nothing playing yet</p>
            <p className="relative text-sm text-stone-300 max-w-xs">
              Paste a YouTube, Vimeo or video link in the queue and everyone watches in sync.
            </p>
            {panel !== 'queue' && (
              <button
                onClick={() => showPanel('queue')}
                className="relative mt-1 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-ember text-ink-950 text-xs font-extrabold hover:bg-ember-soft transition-colors"
              >
                <Icon name="queue" className="w-3.5 h-3.5" /> Add a video
              </button>
            )}
          </div>
        )}

        <div className={`absolute top-3 left-3 z-10 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-extrabold uppercase tracking-[0.12em] backdrop-blur-md border ${
          amController
            ? 'bg-ember/15 text-ember border-ember/30'
            : 'bg-sand/10 text-stone-200 border-sand/15'
        }`}>
          <Icon name={amController ? 'zap' : 'eye'} className="w-3 h-3" strokeWidth={2.5} />
          {amController ? 'Host' : 'Viewer'}
        </div>

        {url && (
          <button
            onClick={toggleFullscreen}
            aria-label="Toggle fullscreen"
            className="absolute top-3 right-3 z-10 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-black/60 border border-sand/15 text-sand-soft text-[11px] font-bold backdrop-blur-md hover:bg-black/80 transition-colors"
          >
            <Icon name="maximize" className="w-3.5 h-3.5" /> Fullscreen
          </button>
        )}

        {url && status === 'loading' && (
          <div className="absolute inset-0 z-[5] pointer-events-none flex items-center justify-center">
            <span className="flex items-center gap-2 px-3 py-1.5 rounded-full glass text-xs text-stone-300">
              <span className="w-3.5 h-3.5 rounded-full border-2 border-sand/20 border-t-ember animate-spin" aria-hidden="true" />
              Loading…
            </span>
          </div>
        )}

        {url && status === 'error' && (
          <div className="absolute inset-0 z-[15] bg-black/85 flex flex-col items-center justify-center gap-1.5 text-center px-6">
            <p className="font-display text-lg font-bold text-sand-soft">Couldn’t load this video</p>
            <p className="text-xs text-stone-400">
              {amController ? 'Pick another one from the queue' : 'Add another link, or wait for the host to pick one'}
            </p>
          </div>
        )}

        {url && muted && (
          <div className="absolute inset-0 z-20 bg-black/70 backdrop-blur-sm flex items-center justify-center">
            <button
              onClick={handleUnmuteInteraction}
              className="group relative overflow-hidden inline-flex items-center gap-2.5 pl-2 pr-6 py-2 rounded-full bg-ember text-ink-950 font-extrabold text-sm hover:bg-ember-soft hover:scale-105 active:scale-100 transition-all"
            >
              <span className="w-9 h-9 rounded-full bg-ink-950 text-ember flex items-center justify-center">
                <Icon name="volume" className="w-4 h-4" />
              </span>
              Click to start &amp; sync
            </button>
          </div>
        )}
      </div>

      <div
        className={`flex flex-col min-h-0 overflow-hidden bg-ink-950/35 ${isMobile ? 'flex-1 w-full border-t' : 'w-80 xl:w-96 flex-shrink-0 border-l'} border-sand/10`}
      >
        {/* Chat sits next to the video so nobody has to leave the player to talk */}
        <div role="tablist" aria-label="Side panel" className="flex gap-1 p-1.5 border-b border-sand/[0.06] flex-shrink-0">
          {[
            { id: 'chat',  icon: 'chat',  label: 'Chat',  badge: unread },
            { id: 'queue', icon: 'queue', label: 'Queue', badge: queue.length },
          ].map(tab => {
            const active = panel === tab.id
            return (
              <button
                key={tab.id}
                role="tab"
                id={`watch-tab-${tab.id}`}
                aria-selected={active}
                aria-controls={`watch-panel-${tab.id}`}
                onClick={() => showPanel(tab.id)}
                className={`flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                  active ? 'bg-sand/10 text-sand-soft' : 'text-stone-400 hover:text-sand-soft hover:bg-sand/[0.05]'
                }`}
              >
                <Icon name={tab.icon} className="w-3.5 h-3.5" />
                {tab.label}
                {tab.badge > 0 && (
                  <span className={`min-w-4 h-4 px-1 rounded-full text-[10px] font-extrabold flex items-center justify-center ${
                    tab.id === 'chat' ? 'bg-ember text-ink-950' : 'bg-sand/[0.08] text-stone-300'
                  }`}>
                    {tab.badge > 99 ? '99+' : tab.badge}
                    {tab.id === 'chat' && <span className="sr-only"> new messages</span>}
                  </span>
                )}
              </button>
            )
          })}
        </div>

        {/* Kept mounted while the queue shows, so a half-typed message isn't lost */}
        <div role="tabpanel" id="watch-panel-chat" aria-labelledby="watch-tab-chat" className={`flex-1 min-h-0 ${panel === 'chat' ? 'flex' : 'hidden'}`}>
          <Chat roomId={roomId} compact />
        </div>

        <div role="tabpanel" id="watch-panel-queue" aria-labelledby="watch-tab-queue" className={`flex-1 min-h-0 flex-col ${panel === 'queue' ? 'flex' : 'hidden'}`}>
        <div className="p-3.5 border-b border-sand/[0.06] flex-shrink-0">
          <div className="flex items-center justify-between mb-2.5">
            <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.14em] text-stone-400">
              <Icon name="queue" className="w-3.5 h-3.5" />
              Add to the queue
            </p>
          </div>
          <div className="flex gap-2">
            <input
              value={inputUrl}
              onChange={e => setInputUrl(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && submitUrl()}
              placeholder="Paste a YouTube or video link…"
              aria-label="Video link to add to the queue"
              className="flex-1 min-w-0 bg-ink-950/70 border border-sand/10 rounded-xl px-3 py-2 text-xs text-sand-soft placeholder-stone-500 outline-none focus:border-ember/60 disabled:opacity-40 transition"
            />
            <button
              onClick={submitUrl}
              disabled={!inputUrl.trim()}
              className="px-3.5 rounded-xl bg-ember text-ink-950 text-xs font-extrabold hover:bg-ember-soft disabled:bg-ember/15 disabled:text-ember/50 transition-colors"
            >
              Add
            </button>
          </div>
          {urlError && <p role="alert" className="text-[11px] text-red-300 mt-2">{urlError}</p>}
        </div>

        <div className="flex-1 overflow-y-auto p-2.5 space-y-1.5">
          {queue.length === 0 ? (
            <div className="mt-6 text-center px-4">
              <div className="mx-auto mb-2 w-10 h-10 rounded-xl bg-sand/[0.04] border border-dashed border-sand/15 flex items-center justify-center text-stone-500">
                <Icon name="tv" className="w-4 h-4" />
              </div>
              <p className="text-xs text-stone-500">The queue is empty</p>
            </div>
          ) : (
            queue.map((item, i) => {
              const isActive = item.id === currentId
              return (
                <div
                  key={item.id}
                  onClick={() => amController && playFromQueue(item.id)}
                  // The host can play an item from the keyboard too
                  role={amController ? 'button' : undefined}
                  tabIndex={amController ? 0 : undefined}
                  aria-current={isActive ? 'true' : undefined}
                  onKeyDown={e => {
                    if (amController && e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                      e.preventDefault()
                      playFromQueue(item.id)
                    }
                  }}
                  className={`group flex items-center gap-2.5 p-2 rounded-xl border transition-all animate-pop-in ${
                    isActive
                      ? 'bg-ember/[0.08] border-ember/30'
                      : `bg-sand/[0.03] border-transparent ${amController ? 'hover:bg-sand/[0.06] hover:border-sand/10' : ''}`
                  } ${amController ? 'cursor-pointer' : ''}`}
                >
                  <span className={`w-7 h-7 rounded-lg flex items-center justify-center flex-shrink-0 text-[11px] font-extrabold ${
                    isActive ? 'bg-ember text-ink-950' : 'bg-sand/[0.06] text-stone-400'
                  }`}>
                    {isActive ? (
                      <span className="flex items-end gap-[2px] h-3" aria-hidden="true">
                        <span className="w-[3px] h-full bg-ink-950 rounded-full origin-bottom animate-eq" />
                        <span className="w-[3px] h-full bg-ink-950 rounded-full origin-bottom animate-eq [animation-delay:-0.3s]" />
                        <span className="w-[3px] h-full bg-ink-950 rounded-full origin-bottom animate-eq [animation-delay:-0.6s]" />
                      </span>
                    ) : i + 1}
                    {isActive && <span className="sr-only">Now playing</span>}
                  </span>
                  <span title={item.url} className={`flex-1 min-w-0 truncate text-xs ${isActive ? 'text-sand-soft font-bold' : 'text-stone-300 font-medium'}`}>
                    {item.title || displayName(item.url)}
                  </span>
                  {amController && (
                    <button
                      onClick={e => { e.stopPropagation(); removeFromQueue(item.id) }}
                      aria-label="Remove from queue"
                      className="w-6 h-6 rounded-md flex items-center justify-center flex-shrink-0 text-stone-500 hover:text-sand-soft hover:bg-sand/10 opacity-60 group-hover:opacity-100 focus:opacity-100 transition"
                    >
                      <Icon name="x" className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )
            })
          )}
        </div>

        <div className="px-3.5 py-2.5 border-t border-sand/[0.06] flex items-center gap-2 bg-ink-950/30 flex-shrink-0">
          <span className="relative flex w-2 h-2 flex-shrink-0" aria-hidden="true">
            <span className="absolute inset-0 rounded-full bg-emerald-400 animate-ping opacity-60" />
            <span className="relative w-2 h-2 rounded-full bg-emerald-400" />
          </span>
          <span className="flex-1 min-w-0 truncate text-[11px] text-stone-400">
            {amController
              ? 'Everyone can play & pause · you manage the queue'
              : `Everyone can play & pause · ${hostName ?? 'the host'} manages the queue`}
          </span>
          {amController && others.length > 0 && (
            <select
              value=""
              onChange={e => passControl(e.target.value)}
              aria-label="Pass control to"
              className="max-w-[130px] bg-ink-800 text-stone-300 border border-sand/10 rounded-lg text-[11px] px-1.5 py-1 outline-none focus:border-ember/60"
            >
              <option value="" disabled>Pass control…</option>
              {others.map(u => <option key={u.id} value={u.id}>{u.username}</option>)}
            </select>
          )}
        </div>
        </div>
      </div>
    </div>
  )
}
