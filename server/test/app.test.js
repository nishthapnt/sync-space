import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createApp } from '../app.js'

async function withApp(options, fn) {
  const app = createApp({ allowedOrigins: ['http://allowed.test'], ...options })
  const server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)) })
  try {
    await fn(`http://localhost:${server.address().port}`)
  } finally {
    server.close()
  }
}

test('/health is 200 when the database is connected', async () => {
  await withApp({ isDbReady: () => true }, async (base) => {
    const res = await fetch(`${base}/health`)
    assert.equal(res.status, 200)
    assert.deepEqual(await res.json(), { status: 'ok', db: 'connected' })
  })
})

test('/health is 503 when the database is not connected', async () => {
  await withApp({ isDbReady: () => false }, async (base) => {
    const res = await fetch(`${base}/health`)
    assert.equal(res.status, 503)
    assert.equal((await res.json()).db, 'disconnected')
  })
})

test('/health can be read by the front end (CORS) for its "waking up" check', async () => {
  await withApp({ isDbReady: () => true }, async (base) => {
    const res = await fetch(`${base}/health`, { headers: { origin: 'http://allowed.test' } })
    assert.equal(res.headers.get('access-control-allow-origin'), 'http://allowed.test')
  })
})

test('responses carry security headers', async () => {
  await withApp({ isDbReady: () => true }, async (base) => {
    const res = await fetch(`${base}/health`)
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
    assert.match(res.headers.get('content-security-policy'), /default-src 'self'/)
    assert.ok(res.headers.get('strict-transport-security'))
    assert.equal(res.headers.get('x-powered-by'), null)
  })
})
