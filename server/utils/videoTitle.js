// Looks up a human-readable title for a video link via the provider's public oEmbed endpoint.
// Only known providers are queried, so the server never fetches arbitrary user-supplied URLs.
const PROVIDERS = [
  { hosts: /^(www\.|m\.|music\.)?(youtube\.com|youtu\.be)$/, endpoint: 'https://www.youtube.com/oembed?format=json&url=' },
  { hosts: /^(www\.|player\.)?vimeo\.com$/, endpoint: 'https://vimeo.com/api/oembed.json?url=' },
]

const TIMEOUT_MS = 4000
const MAX_TITLE_LENGTH = 200

export async function fetchVideoTitle(url) {
  let hostname
  try {
    hostname = new URL(url).hostname
  } catch {
    return null
  }

  const provider = PROVIDERS.find((p) => p.hosts.test(hostname))
  if (!provider) return null

  try {
    const res = await fetch(provider.endpoint + encodeURIComponent(url), {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!res.ok) return null
    const { title } = await res.json()
    return typeof title === 'string' && title.trim() ? title.trim().slice(0, MAX_TITLE_LENGTH) : null
  } catch {
    return null
  }
}
