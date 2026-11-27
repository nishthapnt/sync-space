import { describe, expect, test } from 'vitest'
import {
  BOARD_WIDTH, BOARD_HEIGHT, MAX_ZOOM, DEFAULT_VIEW,
  fitScale, clampView, zoomAt, panBy, viewScale, toViewportTransform,
} from '../src/utils/canvasView'

// A phone-ish portrait screen and a wide desktop screen
const PHONE = [390, 700]
const DESKTOP = [1920, 900]

describe('fitting the board', () => {
  test('the whole board fits and is centred at zoom 1', () => {
    for (const [w, h] of [PHONE, DESKTOP]) {
      const view = clampView(DEFAULT_VIEW, w, h)
      const s = viewScale(view, w, h)
      expect(BOARD_WIDTH * s).toBeLessThanOrEqual(w + 1e-9)
      expect(BOARD_HEIGHT * s).toBeLessThanOrEqual(h + 1e-9)
      expect(view.x).toBeCloseTo((w - BOARD_WIDTH * s) / 2)
      expect(view.y).toBeCloseTo((h - BOARD_HEIGHT * s) / 2)
    }
  })

  test('fit scale uses the tighter dimension', () => {
    expect(fitScale(800, 900)).toBeCloseTo(800 / BOARD_WIDTH)
    expect(fitScale(3200, 450)).toBeCloseTo(450 / BOARD_HEIGHT)
  })
})

describe('zooming', () => {
  test('keeps the point under the fingers/cursor in place', () => {
    const [w, h] = DESKTOP
    const start = clampView(DEFAULT_VIEW, w, h)
    const px = 900, py = 400
    const boardPoint = (v) => [(px - v.x) / viewScale(v, w, h), (py - v.y) / viewScale(v, w, h)]

    const zoomed = zoomAt(start, 2, px, py, w, h)
    expect(zoomed.zoom).toBe(2)
    const [bx0, by0] = boardPoint(start)
    const [bx1, by1] = boardPoint(zoomed)
    expect(bx1).toBeCloseTo(bx0)
    expect(by1).toBeCloseTo(by0)
  })

  test('is limited to between fit and the maximum', () => {
    const [w, h] = PHONE
    expect(zoomAt(DEFAULT_VIEW, 0.1, 100, 100, w, h).zoom).toBe(1)
    expect(zoomAt(DEFAULT_VIEW, 100, 100, 100, w, h).zoom).toBe(MAX_ZOOM)
  })
})

describe('panning', () => {
  test('cannot drag the board edge past the screen edge', () => {
    const [w, h] = DESKTOP
    const zoomed = zoomAt(DEFAULT_VIEW, 3, w / 2, h / 2, w, h)
    const s = viewScale(zoomed, w, h)

    const farRight = panBy(zoomed, 1e6, 0, w, h)
    expect(farRight.x).toBe(0)
    const farLeft = panBy(zoomed, -1e6, 0, w, h)
    expect(farLeft.x).toBeCloseTo(w - BOARD_WIDTH * s)
    const farDown = panBy(zoomed, 0, 1e6, w, h)
    expect(farDown.y).toBe(0)
  })

  test('does nothing at zoom 1, where the board is centred', () => {
    const [w, h] = PHONE
    const start = clampView(DEFAULT_VIEW, w, h)
    expect(panBy(start, 50, 50, w, h)).toEqual(start)
  })
})

test('viewport transform is scale plus offset', () => {
  const [w, h] = DESKTOP
  const view = { zoom: 2, x: -100, y: -50 }
  const s = viewScale(view, w, h)
  expect(toViewportTransform(view, w, h)).toEqual([s, 0, 0, s, -100, -50])
})
