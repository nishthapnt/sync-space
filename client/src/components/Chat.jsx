import { useState, useRef, useEffect, useLayoutEffect } from 'react'
import socket from '../socket'
import useRoomStore from '../store/useRoomStore'
import Avatar from './Avatar'
import Icon from './Icon'

const MAX_MESSAGE_LENGTH = 2000 // matches the server limit
const STICK_THRESHOLD = 80     // px from the bottom that still counts as "at the bottom"
const REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🎉'] // matches the server's allowed set
const GROUP_WINDOW_MS = 5 * 60 * 1000 // messages this close together from one person share a header
const PICKER_ROOM = 64 // px needed above a message to open its emoji picker upwards

// `compact`: a slim version for the side panel next to the video (no people list or header)
export default function Chat({ roomId, compact = false }) {
  const [input, setInput] = useState('')
  const [sendError, setSendError] = useState('')
  const [pickerFor, setPickerFor] = useState(null) // message id whose emoji picker is open
  const [pickerBelow, setPickerBelow] = useState(false) // no room above the message: open it underneath
  const typingTimer = useRef(null)
  const isTypingRef = useRef(false)
  const listRef = useRef(null)
  const atBottomRef = useRef(true)
  const bottomRef = useRef(null)
  const { messages, users, typingUsers, me, hasMoreHistory, prependHistory } = useRoomStore()
  const [loadingOlder, setLoadingOlder] = useState(false)
  const restoreScrollRef = useRef(null) // scrollHeight before older messages were added
  const requestedOlderRef = useRef(false) // this copy of the chat asked for the older page

  const isMine = (sender) =>
    sender?.userId ? sender.userId === me?.userId : sender?.username === me?.username

  // Only follow new messages if the reader is already at the bottom (or sent it themselves),
  // so scrolling up to read older messages isn't interrupted
  useLayoutEffect(() => {
    // Older messages were added above: keep the same messages in view
    if (restoreScrollRef.current !== null && listRef.current) {
      listRef.current.scrollTop += listRef.current.scrollHeight - restoreScrollRef.current
      restoreScrollRef.current = null
      return
    }
    const last = messages[messages.length - 1]
    if (atBottomRef.current || (last && isMine(last.sender))) {
      bottomRef.current?.scrollIntoView({ block: 'end' })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages, typingUsers])

  function handleScroll() {
    const el = listRef.current
    if (!el) return
    atBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < STICK_THRESHOLD
  }

  useEffect(() => {
    let timer
    function onError({ error } = {}) {
      setSendError(error || 'Message could not be sent')
      clearTimeout(timer)
      timer = setTimeout(() => setSendError(''), 4000)
    }
    function onOlder({ messages: older = [], hasMore = false } = {}) {
      // The chat can be open in two places at once; only the one that asked adds the page
      if (!requestedOlderRef.current) return
      requestedOlderRef.current = false
      setLoadingOlder(false)
      restoreScrollRef.current = older.length ? listRef.current?.scrollHeight ?? null : null
      prependHistory(older, hasMore)
    }
    socket.on('message:error', onError)
    socket.on('messages:older', onOlder)
    return () => {
      socket.off('message:error', onError)
      socket.off('messages:older', onOlder)
      clearTimeout(timer)
      clearTimeout(typingTimer.current)
    }
  }, [prependHistory])

  function loadOlder() {
    const oldest = messages.find(m => m._id)
    if (!oldest || loadingOlder) return
    setLoadingOlder(true)
    requestedOlderRef.current = true
    socket.emit('messages:older', { before: oldest._id })
  }

  // Messages that arrive while this chat is hidden (another tab is open) can't be scrolled
  // to, so catch up when it comes back into view
  useEffect(() => {
    const el = listRef.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting && atBottomRef.current) bottomRef.current?.scrollIntoView({ block: 'end' })
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  // Close the emoji picker on any click outside it
  useEffect(() => {
    if (!pickerFor) return
    const close = (e) => { if (!e.target.closest?.('[data-reaction-picker]')) setPickerFor(null) }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [pickerFor])

  function react(messageId, emoji) {
    socket.emit('message:react', { messageId, emoji })
    setPickerFor(null)
  }

  function sendMessage() {
    if (!input.trim()) return
    socket.emit('message:send', { content: input })
    setInput('')
    setSendError('')
    stopTyping()
  }

  function handleInput(e) {
    setInput(e.target.value)
    startTyping()
  }

  // One "typing:start" per burst of typing, not one per keystroke
  function startTyping() {
    if (!isTypingRef.current) {
      isTypingRef.current = true
      socket.emit('typing:start')
    }
    clearTimeout(typingTimer.current)
    typingTimer.current = setTimeout(stopTyping, 2000)
  }

  function stopTyping() {
    clearTimeout(typingTimer.current)
    if (!isTypingRef.current) return
    isTypingRef.current = false
    socket.emit('typing:stop')
  }

  // A run of messages from the same person within a few minutes shares one avatar and name
  const sameSender = (a, b) =>
    a?.userId && b?.userId ? a.userId === b.userId : a?.username === b?.username
  const continuesRun = (prev, msg) =>
    !!prev && sameSender(prev.sender, msg.sender) &&
    new Date(msg.timestamp) - new Date(prev.timestamp) < GROUP_WINDOW_MS

  return (
    <div className="flex h-full w-full text-stone-200 overflow-hidden">

      {/* People in the room (hidden on small screens; the header shows avatars instead) */}
      {!compact && <aside className="w-64 bg-ink-950/35 border-r border-sand/10 flex-col p-4 flex-shrink-0 hidden md:flex">
        <div className="flex items-center justify-between px-2 mt-1 mb-3">
          <h2 className="font-sans text-[11px] font-bold text-stone-400 uppercase tracking-[0.14em]">In the room</h2>
          <span className="min-w-6 h-6 px-2 rounded-full bg-sand/[0.06] text-[11px] font-bold text-stone-300 flex items-center justify-center">
            {users.length}
          </span>
        </div>

        <ul className="flex-1 overflow-y-auto min-h-0 space-y-0.5 -mx-1">
          {users.map(u => (
            <li key={u.id ?? u.username} className="flex items-center gap-3 px-3 py-2 rounded-xl hover:bg-sand/[0.04] transition-colors">
              <Avatar name={u.username} color={u.color} size="sm" online />
              <span className="text-sm font-semibold text-stone-200 truncate">{u.username}</span>
              {u.isOwner && (
                <span title="Room owner" className="text-ember flex-shrink-0">
                  <Icon name="crown" className="w-3.5 h-3.5" />
                  <span className="sr-only">room owner</span>
                </span>
              )}
              {isMine(u) && (
                <span className="ml-auto text-[10px] font-bold uppercase tracking-wider bg-sand/[0.07] px-2 py-0.5 rounded-full text-stone-300">You</span>
              )}
            </li>
          ))}
        </ul>

        {/* You */}
        <div className="mt-auto pt-4 border-t border-sand/[0.06]">
          <div className="flex items-center gap-3 px-3 py-2.5 rounded-2xl bg-sand/[0.04]">
            <Avatar name={me?.username} color={me?.color} size="md" />
            <div className="flex flex-col min-w-0">
              <span className="text-sm font-bold text-sand-soft truncate">{me?.username}</span>
              <span className="text-[11px] text-stone-400 flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
                Connected
              </span>
            </div>
          </div>
        </div>
      </aside>}

      {/* Main chat area */}
      <div className="flex-1 flex flex-col min-h-0 relative">

        {/* Header */}
        {!compact && <div className="h-14 border-b border-sand/[0.06] flex items-center px-4 md:px-6 justify-between flex-shrink-0 bg-ink-950/30">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-7 h-7 rounded-lg bg-sand/[0.05] text-stone-300 flex items-center justify-center flex-shrink-0">
              <Icon name="chat" className="w-3.5 h-3.5" />
            </span>
            <span className="font-display font-bold text-sand-soft text-base">Chat</span>
          </div>
          <div className="flex items-center gap-3">
            {/* The sidebar's online list is hidden on small screens, so show who's here inline */}
            <div className="flex items-center md:hidden" title={users.map(u => u.username).join(', ')}>
              {users.slice(0, 4).map(u => (
                <Avatar key={u.id ?? u.username} name={u.username} color={u.color} size="xs" className="-ml-1.5 first:ml-0" />
              ))}
              <span className="ml-2 text-xs text-stone-400">{users.length} online</span>
            </div>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-emerald-400/10 text-emerald-300 text-[11px] font-bold rounded-full border border-emerald-400/20">
              <span className="relative flex w-1.5 h-1.5" aria-hidden="true">
                <span className="absolute inset-0 rounded-full bg-emerald-400 animate-ping opacity-75" />
                <span className="relative w-1.5 h-1.5 rounded-full bg-emerald-400" />
              </span>
              Live
            </span>
          </div>
        </div>}

        {/* Messages */}
        <div ref={listRef} onScroll={handleScroll} role="log" aria-label="Chat messages" className={`flex-1 min-h-0 overflow-y-auto bg-dots ${compact ? 'px-3 py-3' : 'px-4 py-5 md:px-6'}`}>
          <div className="max-w-4xl mx-auto">
            {hasMoreHistory && (
              <div className="flex justify-center mb-4">
                <button
                  onClick={loadOlder}
                  disabled={loadingOlder}
                  className="px-3.5 py-1.5 rounded-full text-xs font-semibold text-stone-300 glass hover:text-sand-soft disabled:opacity-50 transition-colors"
                >
                  {loadingOlder ? 'Loading…' : 'Load earlier messages'}
                </button>
              </div>
            )}

            {messages.length === 0 && !hasMoreHistory && (
              <div className={`${compact ? 'min-h-[160px]' : 'min-h-[50vh]'} flex items-center justify-center`}>
                <div className="text-center max-w-xs animate-fade-up">
                  <div className="mx-auto mb-4 w-14 h-14 rounded-2xl bg-ember flex items-center justify-center">
                    <Icon name="chat" className="w-6 h-6 text-ink-950" strokeWidth={2.4} />
                  </div>
                  <h3 className="text-xl font-extrabold text-sand-soft">Welcome to <span className="text-ember">#{roomId}</span></h3>
                  <p className="mt-1.5 text-sm text-stone-400">
                    {compact ? 'Chat about what you’re watching. Everyone in the room sees it.' : 'It’s quiet in here. Say hi 👋 and everyone in the room sees it instantly.'}
                  </p>
                </div>
              </div>
            )}

            {messages.map((msg, i) => {
              const isMe = isMine(msg.sender)
              const grouped = continuesRun(messages[i - 1], msg)
              const time = new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
              return (
                <div
                  key={msg._id ?? i}
                  // Each row's entrance animation makes it its own layer, so lift the one with an open picker
                  className={`group flex gap-3 animate-pop-in ${isMe ? 'flex-row-reverse' : ''} ${grouped ? 'mt-1' : 'mt-4 first:mt-0'} ${pickerFor === msg._id ? 'relative z-30' : ''}`}
                >
                  {grouped
                    ? <span className="w-8 flex-shrink-0" aria-hidden="true" />
                    : <Avatar name={msg.sender.username} color={msg.sender.color} size="sm" className="mt-0.5" />}
                  <div className={`relative flex flex-col ${isMe ? 'items-end' : 'items-start'} ${compact ? 'max-w-[85%]' : 'max-w-[85%] md:max-w-[70%]'} min-w-0`}>
                    {!grouped && (
                      <div className={`flex items-baseline gap-2 mb-1 ${isMe ? 'flex-row-reverse' : ''}`}>
                        <span className="font-bold text-xs" style={{ color: isMe ? undefined : msg.sender.color }}>
                          {isMe ? 'You' : msg.sender.username}
                        </span>
                        <span className="text-[10px] text-stone-500">{time}</span>
                      </div>
                    )}
                    <div className={`relative flex items-center gap-1 max-w-full ${isMe ? 'flex-row-reverse' : ''}`}>
                      <div
                        title={grouped ? time : undefined}
                        className={`min-w-0 px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap break-words ${
                          isMe
                            ? `bg-ember text-ink-950 font-medium rounded-2xl ${grouped ? 'rounded-tr-lg' : 'rounded-tr-sm'}`
                            : `bg-ink-800/90 text-stone-100 border border-sand/10 rounded-2xl ${grouped ? 'rounded-tl-lg' : 'rounded-tl-sm'}`
                        }`}
                      >
                        {msg.content}
                      </div>

                      {/* Sits beside the bubble so it takes no extra height */}
                      {msg._id && (
                        <span data-reaction-picker className="flex-shrink-0">
                          <button
                            onClick={(e) => {
                              const listTop = listRef.current?.getBoundingClientRect().top ?? 0
                              setPickerBelow(e.currentTarget.getBoundingClientRect().top - listTop < PICKER_ROOM)
                              setPickerFor(pickerFor === msg._id ? null : msg._id)
                            }}
                            aria-label="Add reaction"
                            aria-expanded={pickerFor === msg._id}
                            className={`w-7 h-7 rounded-full flex items-center justify-center text-stone-400 hover:text-ember hover:bg-sand/[0.06] transition-all ${
                              pickerFor === msg._id ? 'opacity-100 text-ember' : 'opacity-0 group-hover:opacity-100 focus:opacity-100 [@media(hover:none)]:opacity-50'
                            }`}
                          >
                            <Icon name="smilePlus" className="w-3.5 h-3.5" />
                          </button>
                        </span>
                      )}

                      {/* Anchored to the bubble (not the button) so it stays on screen */}
                      {pickerFor === msg._id && (
                        <div data-reaction-picker className={`absolute z-20 ${pickerBelow ? 'top-full mt-1' : 'bottom-full mb-1'} ${isMe ? 'right-0' : 'left-0'} flex gap-0.5 p-1 rounded-full glass bg-ink-850/95! animate-pop-in`}>
                          {REACTIONS.map(emoji => (
                            <button
                              key={emoji}
                              onClick={() => react(msg._id, emoji)}
                              className="w-9 h-9 rounded-full hover:bg-sand/10 text-lg transition-transform hover:scale-125 hover:-translate-y-0.5"
                            >
                              {emoji}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Reactions: counts, highlighted when you've reacted; click to toggle */}
                    {Object.values(msg.reactions ?? {}).some(ids => ids.length > 0) && (
                      <div className={`mt-1 flex flex-wrap items-center gap-1 ${isMe ? 'justify-end' : ''}`}>
                        {Object.entries(msg.reactions ?? {}).filter(([, ids]) => ids.length).map(([emoji, ids]) => {
                          const mine = ids.includes(me?.userId)
                          return (
                            <button
                              key={emoji}
                              onClick={() => react(msg._id, emoji)}
                              aria-pressed={mine}
                              className={`px-2 py-0.5 rounded-full text-xs font-semibold border transition-all hover:scale-105 active:scale-95 animate-pop-in ${
                                mine
                                  ? 'bg-ember/15 border-ember/40 text-ember-soft'
                                  : 'bg-ink-800 border-sand/[0.08] text-stone-300 hover:border-sand/20'
                              }`}
                            >
                              {emoji} {ids.length}
                            </button>
                          )
                        })}
                      </div>
                    )}
                  </div>
                </div>
              )
            })}

            {/* Typing indicator */}
            {typingUsers.length > 0 && (
              <div className="mt-4 flex items-center gap-2.5 pl-11 text-xs text-stone-400 animate-pop-in">
                <span className="flex gap-1 px-3 py-2.5 rounded-2xl rounded-tl-sm bg-ink-800 border border-sand/[0.06]" aria-hidden="true">
                  <span className="w-1.5 h-1.5 bg-stone-300 rounded-full animate-blink" />
                  <span className="w-1.5 h-1.5 bg-stone-300 rounded-full animate-blink [animation-delay:0.2s]" />
                  <span className="w-1.5 h-1.5 bg-stone-300 rounded-full animate-blink [animation-delay:0.4s]" />
                </span>
                <span>{typingUsers.join(', ')} {typingUsers.length === 1 ? 'is' : 'are'} typing…</span>
              </div>
            )}
            <div ref={bottomRef} />
          </div>
        </div>

        {/* Composer */}
        <div className={`flex-shrink-0 w-full max-w-5xl mx-auto ${compact ? 'px-2.5 pb-2.5 pt-1.5' : 'px-3 pb-3 pt-2 md:px-4 md:pb-4'}`}>
          {sendError && <p role="alert" className="text-xs text-red-300 mb-2 px-2">{sendError}</p>}
          <div className="relative flex items-end gap-2 rounded-2xl p-1.5 glass focus-within:border-sand/20 transition-shadow">
            <textarea
              value={input}
              onChange={handleInput}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  sendMessage()
                }
              }}
              placeholder="Type a message…"
              aria-label="Message"
              maxLength={MAX_MESSAGE_LENGTH}
              className="flex-1 max-h-24 min-h-[40px] bg-transparent resize-none py-2.5 px-3 text-sand-soft text-sm focus:outline-none placeholder-stone-500"
              rows="1"
            />
            <button
              onClick={sendMessage}
              aria-label="Send message"
              disabled={!input.trim()}
              className="w-10 h-10 rounded-xl bg-ember text-ink-950 flex items-center justify-center shrink-0 hover:bg-ember-soft hover:-translate-y-0.5 active:translate-y-0 disabled:opacity-30 disabled:shadow-none disabled:hover:translate-y-0 disabled:hover:bg-ember transition-all"
            >
              <Icon name="send" className="w-4 h-4" strokeWidth={2.4} />
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
