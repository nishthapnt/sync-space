import { beforeEach, describe, expect, test, vi } from 'vitest'

// Minimal Web Storage for the node test environment
function memoryStorage() {
  const data = new Map()
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: (k) => data.delete(k),
    clear: () => data.clear(),
  }
}

let identity
beforeEach(async () => {
  vi.stubGlobal('localStorage', memoryStorage())
  vi.stubGlobal('sessionStorage', memoryStorage())
  vi.resetModules()
  identity = await import('../src/utils/username')
})

describe('user identity', () => {
  test('is created once and then reused, so a reload keeps the same name', () => {
    const first = identity.getUser()
    expect(first.userId).toBeTruthy()
    expect(first.username).toMatch(/^[A-Z][a-z]+[A-Z][a-z]+$/)
    expect(identity.USER_COLORS).toContain(first.color)
    expect(identity.getUser()).toEqual(first)
  })

  test('saved edits are what the next visit gets', () => {
    const me = identity.getUser()
    identity.saveUser({ ...me, username: 'Renamed', color: '#4ECDC4' })
    expect(identity.getUser()).toEqual({ ...me, username: 'Renamed', color: '#4ECDC4' })
  })

  test('corrupt or blocked storage falls back to a fresh identity', () => {
    localStorage.setItem('syncspace:user', '{not json')
    expect(identity.getUser().userId).toBeTruthy()

    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') } })
    expect(identity.getUser().userId).toBeTruthy()
  })
})

describe('room passwords', () => {
  test('are remembered per room for this tab', () => {
    expect(identity.getRoomPassword('abc')).toBeUndefined()
    identity.saveRoomPassword('abc', 'secret')
    expect(identity.getRoomPassword('abc')).toBe('secret')
    expect(identity.getRoomPassword('other')).toBeUndefined()
  })
})

describe('owner keys', () => {
  test('are remembered per room across visits', () => {
    expect(identity.getOwnerKey('abc')).toBeUndefined()
    identity.saveOwnerKey('abc', 'k1')
    expect(identity.getOwnerKey('abc')).toBe('k1')
    expect(localStorage.getItem('syncspace:owner:abc')).toBe('k1')
  })
})
