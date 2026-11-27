const adjectives = ['Cosmic', 'Shadow', 'Nova', 'Pixel', 'Sleepy',
                    'Silent', 'Neon', 'Amber', 'Crystal', 'Ghost']
const nouns      = ['Fox', 'Bear', 'Wolf', 'Tiger', 'Leaf',
                    'Storm', 'Cat', 'Hawk', 'River', 'Star']
export const USER_COLORS = ['#FF6B6B','#4ECDC4','#45B7D1','#96CEB4',
                            '#FFEAA7','#DDA0DD','#98D8C8','#F7DC6F']
export const MAX_NAME_LENGTH = 40 // matches the server limit

const STORAGE_KEY = 'syncspace:user'

const pick = (list) => list[Math.floor(Math.random() * list.length)]

export function randomId() {
  return crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

export function generateUser() {
  return { userId: randomId(), username: `${pick(adjectives)}${pick(nouns)}`, color: pick(USER_COLORS) }
}

// The same browser keeps the same identity across reloads, so your own messages
// still show as yours. Falls back to a fresh identity if storage is unavailable.
export function getUser() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY))
    if (saved?.userId && saved?.username && saved?.color) return saved
  } catch { /* storage blocked or corrupt */ }

  const user = generateUser()
  saveUser(user)
  return user
}

export function saveUser(user) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(user))
  } catch { /* storage blocked */ }
}

// Room passwords are remembered for this tab only, so a reload doesn't ask again
const passwordKey = (roomId) => `syncspace:pw:${roomId}`

export function getRoomPassword(roomId) {
  try {
    return sessionStorage.getItem(passwordKey(roomId)) || undefined
  } catch {
    return undefined
  }
}

export function saveRoomPassword(roomId, password) {
  try {
    sessionStorage.setItem(passwordKey(roomId), password)
  } catch { /* storage blocked */ }
}

// The secret that makes you a room's owner; kept across visits on this browser
const ownerKeyKey = (roomId) => `syncspace:owner:${roomId}`

export function getOwnerKey(roomId) {
  try {
    return localStorage.getItem(ownerKeyKey(roomId)) || undefined
  } catch {
    return undefined
  }
}

export function saveOwnerKey(roomId, key) {
  try {
    localStorage.setItem(ownerKeyKey(roomId), key)
  } catch { /* storage blocked */ }
}

// A link that makes whoever opens it the room's owner, for managing the room from
// another device. The key goes after "#", so it's never sent to any server.
export function ownerLink(origin, roomId, key) {
  return `${origin}/room/${roomId}#owner=${encodeURIComponent(key)}`
}

// Reads the key from an owner link's "#owner=..." part; null if there isn't a usable one
export function ownerKeyFromHash(hash) {
  const match = /(?:^#|&)owner=([^&]+)/.exec(String(hash ?? ''))
  if (!match) return null
  try {
    const key = decodeURIComponent(match[1])
    return key.length > 0 && key.length <= 100 ? key : null
  } catch {
    return null
  }
}
