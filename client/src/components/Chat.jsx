import { useState, useRef, useEffect, useLayoutEffect } from 'react'
import socket from '../socket'
import useRoomStore from '../store/useRoomStore'

const MAX_MESSAGE_LENGTH = 2000 // matches the server limit
const STICK_THRESHOLD = 80     // px from the bottom that still counts as "at the bottom"
const REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🎉'] // matches the server's allowed set

export default function Chat({ roomId }) {
  const [input, setInput] = useState('')
  const [sendError, setSendError] = useState('')
  const [pickerFor, setPickerFor] = useState(null) // message id whose emoji picker is open
  const typingTimer = useRef(null)
  const isTypingRef = useRef(false)
  const listRef = useRef(null)
  const atBottomRef = useRef(true)
  const bottomRef = useRef(null)
  const { messages, users, typingUsers, me, hasMoreHistory, prependHistory } = useRoomStore()
  const [loadingOlder, setLoadingOlder] = useState(false)
  const restoreScrollRef = useRef(null) // scrollHeight before older messages were added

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
    socket.emit('messages:older', { before: oldest._id })
  }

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

  return (
    /* FIXED: Adjusted from h-screen to h-full so it stays bounded inside RoomPage container */
    <div className="flex h-full w-full bg-[#0d0d12] text-neutral-200 font-sans overflow-hidden">
      
      {/* Sidebar — Toggles to hidden on mobile to maximize chat window area */}
      <div className="w-64 bg-[#13131a] border-r border-neutral-800/50 flex flex-col p-4 flex-shrink-0 hidden md:flex">
        {/* Logo area */}
        <div className="flex items-center gap-3 mb-6 px-2 mt-2">
          <div className="w-8 h-8 rounded-lg bg-blue-600 flex items-center justify-center">
            <span className="text-white font-bold">S</span>
          </div>
          <span className="font-semibold text-white text-base tracking-wide">SyncSpace</span>
        </div>

        <div className="flex-1 overflow-y-auto min-h-0">
          {/* Users List */}
          <div>
            <div className="text-xs font-semibold text-neutral-400 uppercase tracking-wider mb-2 px-2">
              Online ({users.length})
            </div>
            <div className="space-y-1">
              {users.map(u => (
                <div key={u.id ?? u.username} className="flex items-center gap-3 px-3 py-1.5 rounded-xl">
                  <div className="w-2 h-2 rounded-full" style={{ backgroundColor: u.color }}></div>
                  <span className="text-sm font-medium text-neutral-300 truncate">{u.username}</span>
                  {u.isOwner && <span title="Room owner" aria-label="room owner">👑</span>}
                  {isMine(u) && (
                    <span className="ml-auto text-[10px] bg-neutral-800 px-2 py-0.5 rounded-full text-neutral-400">You</span>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Current User Card */}
        <div className="mt-auto pt-4 border-t border-neutral-800/50">
          <div className="flex items-center gap-3 px-3 py-2 bg-neutral-800/30 rounded-xl">
             <div 
                className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold text-neutral-900 flex-shrink-0"
                style={{ backgroundColor: me?.color }}
             >
                {me?.username?.charAt(0).toUpperCase()}
             </div>
             <div className="flex flex-col min-w-0">
                <span className="text-sm font-medium text-white truncate">{me?.username}</span>
                <span className="text-xs text-neutral-400">Connected</span>
             </div>
          </div>
        </div>
      </div>

      {/* Main Chat Area */}
      <div className="flex-1 flex flex-col min-h-0 bg-[#0d0d12]">
        
        {/* Top Header */}
        <div className="h-14 border-b border-neutral-800/50 flex items-center px-6 justify-between flex-shrink-0">
           <span className="font-medium text-white text-sm">Room: {roomId.slice(0,8)}</span>
           <div className="flex items-center gap-3">
             {/* The sidebar's online list is hidden on small screens, so show who's here inline */}
             <div className="flex items-center md:hidden" title={users.map(u => u.username).join(', ')}>
               {users.slice(0, 4).map(u => (
                 <span
                   key={u.id ?? u.username}
                   className="w-6 h-6 -ml-1.5 first:ml-0 rounded-full border-2 border-[#0d0d12] flex items-center justify-center text-[10px] font-bold text-neutral-900"
                   style={{ backgroundColor: u.color }}
                 >
                   {u.username.charAt(0).toUpperCase()}
                 </span>
               ))}
               <span className="ml-2 text-xs text-neutral-400">{users.length} online</span>
             </div>
             <span className="px-3 py-0.5 bg-neutral-900 text-emerald-400 text-xs rounded-full border border-emerald-900/30">
               Live
             </span>
           </div>
        </div>

        {/* Messages Container */}
        {/* FIXED: added min-h-0 layout rule to block text compression issues */}
        <div ref={listRef} onScroll={handleScroll} role="log" aria-label="Chat messages" className="flex-1 min-h-0 overflow-y-auto p-4 md:p-6">
          <div className="max-w-4xl mx-auto space-y-4">
            {hasMoreHistory && (
              <div className="flex justify-center">
                <button
                  onClick={loadOlder}
                  disabled={loadingOlder}
                  className="px-3 py-1.5 rounded-full text-xs text-neutral-300 bg-neutral-900 border border-neutral-800 hover:border-neutral-600 disabled:opacity-50 transition-colors"
                >
                  {loadingOlder ? 'Loading…' : 'Load earlier messages'}
                </button>
              </div>
            )}
            {messages.map((msg, i) => {
              const isMe = isMine(msg.sender);
              return (
                <div key={msg._id ?? i} className={`group flex gap-3 ${isMe ? 'flex-row-reverse' : ''}`}>
                  <div 
                    className="w-8 h-8 rounded-full flex items-center justify-center text-neutral-900 font-bold shrink-0 mt-0.5 text-xs"
                    style={{ backgroundColor: msg.sender.color }}
                  >
                    {msg.sender.username.charAt(0).toUpperCase()}
                  </div>
                  <div className={`flex flex-col ${isMe ? 'items-end' : 'items-start'} max-w-[85%] md:max-w-[70%]`}>
                    <div className="flex items-baseline gap-2 mb-0.5">
                      <span className="font-semibold text-xs text-neutral-200">
                        {msg.sender.username}
                      </span>
                      <span className="text-[10px] text-neutral-400">
                        {new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </div>
                    <div className={`px-4 py-2 text-sm leading-relaxed shadow-sm ${
                      isMe 
                        ? 'bg-blue-600 text-white rounded-2xl rounded-tr-sm' 
                        : 'bg-[#1c1c24] text-neutral-200 border border-neutral-800/50 rounded-2xl rounded-tl-sm'
                    }`}>
                      {msg.content}
                    </div>

                    {/* Reactions: counts, highlighted when you've reacted; click to toggle */}
                    {msg._id && (
                      <div className={`mt-1 flex flex-wrap items-center gap-1 ${isMe ? 'justify-end' : ''}`}>
                        {Object.entries(msg.reactions ?? {}).filter(([, ids]) => ids.length).map(([emoji, ids]) => {
                          const mine = ids.includes(me?.userId)
                          return (
                            <button
                              key={emoji}
                              onClick={() => react(msg._id, emoji)}
                              aria-pressed={mine}
                              className={`px-1.5 py-0.5 rounded-full text-xs border transition-colors ${
                                mine
                                  ? 'bg-blue-600/20 border-blue-500/50 text-blue-100'
                                  : 'bg-neutral-900 border-neutral-800 text-neutral-300 hover:border-neutral-600'
                              }`}
                            >
                              {emoji} {ids.length}
                            </button>
                          )
                        })}
                        <div className="relative" data-reaction-picker>
                          <button
                            onClick={() => setPickerFor(pickerFor === msg._id ? null : msg._id)}
                            aria-label="Add reaction"
                            className={`px-1.5 py-0.5 rounded-full text-xs text-neutral-400 hover:text-neutral-200 transition-opacity ${
                              pickerFor === msg._id ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus:opacity-100 [@media(hover:none)]:opacity-60'
                            }`}
                          >
                            ☺+
                          </button>
                          {pickerFor === msg._id && (
                            <div className={`absolute z-20 bottom-full mb-1 ${isMe ? 'right-0' : 'left-0'} flex gap-0.5 p-1 rounded-full bg-[#1c1c24] border border-neutral-800 shadow-xl`}>
                              {REACTIONS.map(emoji => (
                                <button
                                  key={emoji}
                                  onClick={() => react(msg._id, emoji)}
                                  className="w-8 h-8 rounded-full hover:bg-neutral-800 text-base"
                                >
                                  {emoji}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )
            })}
            
            {/* Typing Indicator */}
            {typingUsers.length > 0 && (
              <div className="flex items-center gap-3 text-xs text-neutral-400 italic pl-11">
                <div className="flex gap-1">
                  <span className="w-1 h-1 bg-neutral-500 rounded-full animate-bounce"></span>
                  <span className="w-1 h-1 bg-neutral-500 rounded-full animate-bounce" style={{ animationDelay: '0.2s' }}></span>
                  <span className="w-1 h-1 bg-neutral-500 rounded-full animate-bounce" style={{ animationDelay: '0.4s' }}></span>
                </div>
                {typingUsers.join(', ')} {typingUsers.length === 1 ? 'is' : 'are'} typing...
              </div>
            )}
            <div ref={bottomRef} />
          </div>
        </div>

        {/* Input Bar Layout Container */}
        <div className="p-4 flex-shrink-0 w-full max-w-5xl mx-auto">
          {sendError && <p className="text-xs text-red-400 mb-2 px-2">{sendError}</p>}
          <div className="relative flex items-end gap-2 bg-[#1c1c24] border border-neutral-800 rounded-2xl p-1.5 shadow-sm focus-within:border-neutral-600 focus-within:ring-1 focus-within:ring-neutral-600 transition-all">
            <textarea
              value={input}
              onChange={handleInput}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                   e.preventDefault();
                   sendMessage();
                }
              }}
              placeholder="Type a message..."
              aria-label="Message"
              maxLength={MAX_MESSAGE_LENGTH}
              className="flex-1 max-h-24 min-h-[38px] bg-transparent resize-none py-2 px-3 text-white text-sm focus:outline-none placeholder-neutral-500"
              rows="1"
            />
            <button 
              onClick={sendMessage}
              aria-label="Send message"
              disabled={!input.trim()}
              className="p-2.5 mb-0.5 mr-0.5 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 disabled:hover:bg-blue-600 transition-colors text-white flex shrink-0"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8"></path></svg>
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}