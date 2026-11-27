// Readable fallback when the server has no title: "example.com · my-video.mp4"
export function displayName(url) {
  try {
    const { hostname, pathname } = new URL(url)
    const last = pathname.split('/').filter(Boolean).pop() ?? ''
    let file = last
    try { file = decodeURIComponent(last) } catch { /* keep it encoded */ }
    return file ? `${hostname.replace(/^www\./, '')} · ${file}` : hostname
  } catch {
    return url
  }
}
