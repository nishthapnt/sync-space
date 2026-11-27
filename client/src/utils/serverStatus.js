export const SERVER_URL = import.meta.env.VITE_WS_SERVER_URL || 'http://localhost:3001'

// The server can be asleep (Render's free plan stops it when idle) and take up to a
// minute to start. Polls /health until it answers, calling onSlow once if that takes
// longer than slowAfterMs. Resolves true when the server is up, false if it gives up
// or is aborted.
export async function waitForServer({
  url = `${SERVER_URL}/health`,
  fetchImpl = (...args) => fetch(...args),
  onSlow = () => {},
  slowAfterMs = 2500,
  retryMs = 3000,
  giveUpMs = 120000,
  signal,
  now = () => Date.now(),
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
} = {}) {
  const start = now()
  const slowTimer = setTimeout(onSlow, slowAfterMs)
  try {
    while (!signal?.aborted) {
      try {
        const res = await fetchImpl(url, { signal, cache: 'no-store' })
        if (res.ok) return true
      } catch { /* not up yet, or offline */ }
      if (signal?.aborted || now() - start >= giveUpMs) return false
      onSlow() // a failed attempt means it's not a quick answer either
      await sleep(retryMs)
    }
    return false
  } finally {
    clearTimeout(slowTimer)
  }
}
