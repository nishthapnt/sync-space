import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sanitizeCanvasObject, sanitizeCanvasUpdate } from '../utils/canvasObject.js'
import { clientIp } from '../utils/rateLimit.js'

test('only paths and textboxes with ids are accepted', () => {
  assert.equal(sanitizeCanvasObject(null), null)
  assert.equal(sanitizeCanvasObject({ type: 'path', path: [['M', 0, 0]] }), null) // no id
  assert.equal(sanitizeCanvasObject({ type: 'image', id: 'x', src: 'https://e.x/a.png' }), null)
  assert.equal(sanitizeCanvasObject({ type: 'group', id: 'x', objects: [] }), null)
  assert.equal(sanitizeCanvasObject({ type: 'textbox', id: 'x' }), null) // no text
  assert.equal(sanitizeCanvasObject({ type: 'textbox', id: 'x', text: 'a'.repeat(501) }), null)
  assert.equal(sanitizeCanvasObject({ type: 'toString', id: 'x' }), null)
})

test('colours, enums and numbers are checked; unknown keys dropped', () => {
  const clean = sanitizeCanvasObject({
    type: 'textbox', id: 'n', text: 'hi',
    left: 5, top: Infinity, angle: '9',
    fill: 'url(https://evil)', backgroundColor: 'rgba(1, 2, 3, 0.5)', stroke: '#abc',
    fontFamily: 'Inter, sans-serif', textAlign: 'middle', fontWeight: 'bold',
    styles: { 0: { 0: { fill: 'red' } } },
  })
  assert.deepEqual(clean, {
    type: 'textbox', id: 'n', text: 'hi', left: 5,
    backgroundColor: 'rgba(1, 2, 3, 0.5)', stroke: '#abc',
    fontFamily: 'Inter, sans-serif', fontWeight: 'bold',
  })
})

test('path data must be commands followed by numbers', () => {
  const ok = { type: 'path', id: 'p', path: [['M', 1, 2], ['Q', 1, 2, 3, 4], ['L', 5, 6]] }
  assert.deepEqual(sanitizeCanvasObject(ok).path, ok.path)
  for (const path of [[], 'M 0 0', [['X', 1]], [['M', '1', 2]], [['M', 1, NaN]], [[]]]) {
    assert.equal(sanitizeCanvasObject({ type: 'path', id: 'p', path }), null, JSON.stringify(path))
  }
})

test('updates are limited to what each type allows', () => {
  assert.deepEqual(sanitizeCanvasUpdate({ left: 1, text: 'x', width: 9 }, 'path'), { left: 1 })
  assert.deepEqual(sanitizeCanvasUpdate({ left: 1, text: 'x', width: 9 }, 'textbox'), { left: 1, text: 'x', width: 9 })
  assert.equal(sanitizeCanvasUpdate({ evil: 1 }, 'path'), null)
  assert.equal(sanitizeCanvasUpdate({ left: 1 }, 'image'), null)
})

test('client IP only trusts X-Forwarded-For behind a known number of proxies', () => {
  assert.equal(clientIp('10.0.0.1', '1.2.3.4', 0), '10.0.0.1') // header ignored
  assert.equal(clientIp('10.0.0.1', '1.2.3.4', 1), '1.2.3.4')
  assert.equal(clientIp('10.0.0.1', 'spoofed, 1.2.3.4', 1), '1.2.3.4') // proxy appends the real one
  assert.equal(clientIp('10.0.0.1', undefined, 1), '10.0.0.1')
})
