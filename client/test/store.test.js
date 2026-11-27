import { beforeEach, expect, test } from 'vitest'
import useRoomStore from '../src/store/useRoomStore'

const store = () => useRoomStore.getState()

beforeEach(() => store().enterRoom('room1', { userId: 'u1', username: 'Me', color: '#fff' }))

test('entering a room resets what was there before', () => {
  store().addMessage({ _id: 'm1', content: 'hi' })
  store().addTyping('Bob')
  store().setUsers([{ id: 's1', username: 'Bob' }])

  store().enterRoom('room2', { userId: 'u1' })
  expect(store()).toMatchObject({ roomId: 'room2', messages: [], users: [], typingUsers: [] })
})

test('typing indicators are listed once and can be removed', () => {
  store().addTyping('Bob')
  store().addTyping('Bob')
  store().addTyping('Ann')
  expect(store().typingUsers).toEqual(['Bob', 'Ann'])
  store().removeTyping('Bob')
  expect(store().typingUsers).toEqual(['Ann'])
})

test('reaction updates replace only the matching message', () => {
  store().setHistory([{ _id: 'm1', reactions: {} }, { _id: 'm2', reactions: {} }])
  store().updateReactions({ messageId: 'm2', reactions: { '👍': ['u1'] } })
  expect(store().messages).toEqual([
    { _id: 'm1', reactions: {} },
    { _id: 'm2', reactions: { '👍': ['u1'] } },
  ])
})

test('older history goes in front, without duplicates, and tracks whether more exists', () => {
  store().setHistory([{ _id: 'm3' }, { _id: 'm4' }], true)
  expect(store().hasMoreHistory).toBe(true)
  store().prependHistory([{ _id: 'm1' }, { _id: 'm2' }, { _id: 'm3' }], false)
  expect(store().messages.map(m => m._id)).toEqual(['m1', 'm2', 'm3', 'm4'])
  expect(store().hasMoreHistory).toBe(false)
})

test('room settings track the board lock and reset on entering a room', () => {
  store().setSettings({ boardLocked: true })
  expect(store().boardLocked).toBe(true)
  store().enterRoom('room3', null)
  expect(store().boardLocked).toBe(false)
})
