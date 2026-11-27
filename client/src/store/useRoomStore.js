import { create } from 'zustand'

const emptyRoom = { messages: [], hasMoreHistory: false, users: [], typingUsers: [], boardLocked: false }

const useRoomStore = create((set) => ({
  // State
  roomId: null,
  me: null, // { userId, username, color }
  ...emptyRoom,

  // Actions
  enterRoom: (roomId, me) => set({ roomId, me, ...emptyRoom }),

  setMe: (me) => set({ me }),

  addMessage: (msg) =>
    set((state) => ({ messages: [...state.messages, msg] })),

  setHistory: (messages, hasMore = false) => set({ messages, hasMoreHistory: hasMore }),

  // Older messages go in front; skip any already shown
  prependHistory: (older, hasMore) =>
    set((state) => {
      const seen = new Set(state.messages.map(m => m._id))
      return {
        messages: [...older.filter(m => !seen.has(m._id)), ...state.messages],
        hasMoreHistory: hasMore,
      }
    }),

  setUsers: (users) => set({ users }),

  setSettings: ({ boardLocked }) => set({ boardLocked: !!boardLocked }),

  updateReactions: ({ messageId, reactions }) =>
    set((state) => ({
      messages: state.messages.map(m => m._id === messageId ? { ...m, reactions } : m)
    })),

  addTyping: (username) =>
    set((state) => ({
      typingUsers: state.typingUsers.includes(username)
        ? state.typingUsers
        : [...state.typingUsers, username]
    })),

  removeTyping: (username) =>
    set((state) => ({
      typingUsers: state.typingUsers.filter(u => u !== username)
    })),
}))

export default useRoomStore
