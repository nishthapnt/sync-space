// Accepts a bare code ("8dj2ks", "#8dj2ks") or a pasted invite link (".../room/8dj2ks")
export function parseRoomCode(input) {
  const text = String(input ?? '').trim()
  const fromLink = text.match(/\/room\/([^/?#\s]+)/)
  const code = (fromLink ? fromLink[1] : text).replace(/^#/, '')
  return /^[A-Za-z0-9_-]{1,64}$/.test(code) ? code : null
}
