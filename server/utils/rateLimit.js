// Small in-memory sliding-window limiter, keyed by e.g. client IP.
// Fine for a single server process; a multi-instance deploy would need a shared store.
export function createRateLimiter({ limit, windowMs }) {
  const hits = new Map() // key -> timestamps within the window

  const recent = (key) => {
    const cutoff = Date.now() - windowMs
    const kept = (hits.get(key) ?? []).filter((t) => t > cutoff)
    if (kept.length) hits.set(key, kept)
    else hits.delete(key)
    return kept
  }

  // Forget idle keys so memory doesn't grow forever
  const sweep = setInterval(() => { for (const key of hits.keys()) recent(key) }, windowMs)
  sweep.unref?.()

  return {
    isLimited: (key) => recent(key).length >= limit,
    hit: (key) => hits.set(key, [...recent(key), Date.now()]),
  }
}

// Number of reverse proxies in front of the server (Render has one). Only then is
// X-Forwarded-For trusted; otherwise clients could fake their IP to dodge limits.
export function trustedProxyHops() {
  const configured = Number.parseInt(process.env.TRUST_PROXY ?? '', 10)
  if (Number.isInteger(configured) && configured >= 0) return configured
  return process.env.RENDER ? 1 : 0
}

// Same rule as Express's `trust proxy` with a hop count: the address the
// outermost trusted proxy saw, falling back to the socket's own address
export function clientIp(remoteAddress, forwardedFor, hops) {
  if (hops > 0 && typeof forwardedFor === 'string') {
    const chain = forwardedFor.split(',').map((s) => s.trim()).filter(Boolean)
    const ip = chain[chain.length - hops]
    if (ip) return ip
  }
  return remoteAddress ?? 'unknown'
}
