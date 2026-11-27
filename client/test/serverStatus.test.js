import { describe, expect, test, vi } from 'vitest'
import { waitForServer } from '../src/utils/serverStatus'

// Fake clock: sleeping just moves time forward
function clock() {
  let t = 0
  return { now: () => t, sleep: async (ms) => { t += ms } }
}

describe('waitForServer', () => {
  test('resolves true straight away when the server answers, without calling it slow', async () => {
    const onSlow = vi.fn()
    const fetchImpl = vi.fn(async () => ({ ok: true }))
    expect(await waitForServer({ fetchImpl, onSlow, url: '/health', ...clock() })).toBe(true)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(onSlow).not.toHaveBeenCalled()
  })

  test('keeps retrying while the server is asleep, and reports it as slow', async () => {
    const onSlow = vi.fn()
    const answers = [new Error('down'), { ok: false, status: 503 }, { ok: true }]
    const fetchImpl = vi.fn(async () => {
      const a = answers.shift()
      if (a instanceof Error) throw a
      return a
    })
    expect(await waitForServer({ fetchImpl, onSlow, url: '/health', ...clock() })).toBe(true)
    expect(fetchImpl).toHaveBeenCalledTimes(3)
    expect(onSlow).toHaveBeenCalled()
  })

  test('gives up after giveUpMs', async () => {
    const fetchImpl = vi.fn(async () => { throw new Error('down') })
    const ok = await waitForServer({ fetchImpl, url: '/health', giveUpMs: 10000, retryMs: 3000, ...clock() })
    expect(ok).toBe(false)
    expect(fetchImpl).toHaveBeenCalledTimes(5) // at 0, 3, 6, 9 and 12 seconds
  })

  test('stops when aborted', async () => {
    const controller = new AbortController()
    const fetchImpl = vi.fn(async () => { controller.abort(); throw new Error('aborted') })
    expect(await waitForServer({ fetchImpl, url: '/health', signal: controller.signal, ...clock() })).toBe(false)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })
})
