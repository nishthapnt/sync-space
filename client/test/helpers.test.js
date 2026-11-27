import { describe, expect, test } from 'vitest'
import { parseRoomCode } from '../src/utils/roomCode'
import { displayName } from '../src/utils/videoName'

describe('parseRoomCode', () => {
  test.each([
    ['8dj2ks', '8dj2ks'],
    ['  #8dj2ks  ', '8dj2ks'],
    ['https://sync-space-iota.vercel.app/room/8dj2ks', '8dj2ks'],
    ['https://sync-space-iota.vercel.app/room/8dj2ks?tab=watch#x', '8dj2ks'],
    ['localhost:5173/room/a_b-C', 'a_b-C'],
  ])('%s -> %s', (input, code) => {
    expect(parseRoomCode(input)).toBe(code)
  })

  test.each(['', '   ', 'two words', '../etc/passwd', 'a'.repeat(65), 'https://example.com/', null])('rejects %s', (input) => {
    expect(parseRoomCode(input)).toBeNull()
  })
})

describe('displayName', () => {
  test('shows the site and decoded file name', () => {
    expect(displayName('https://www.example.com/videos/My%20Trip.mp4')).toBe('example.com · My Trip.mp4')
  })
  test('falls back to the host, or the raw text', () => {
    expect(displayName('https://cdn.example.com/')).toBe('cdn.example.com')
    expect(displayName('not a url')).toBe('not a url')
    expect(displayName('https://x.com/%E0%A4%A')).toBe('x.com · %E0%A4%A') // malformed escape
  })
})
