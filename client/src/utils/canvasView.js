// Everyone draws on the same fixed-size board, scaled to fit each screen, so a stroke
// lands in the same place for everyone. On top of that fit, each viewer can zoom and pan.
export const BOARD_WIDTH = 1600
export const BOARD_HEIGHT = 900
export const MIN_ZOOM = 1 // relative to "whole board fits"
export const MAX_ZOOM = 6

export const DEFAULT_VIEW = { zoom: 1, x: 0, y: 0 } // x/y: board's top-left on screen, in px

const clampZoom = (z) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z))

// Board px -> screen px at zoom 1
export function fitScale(width, height) {
  return Math.min(width / BOARD_WIDTH, height / BOARD_HEIGHT)
}

export function viewScale(view, width, height) {
  return fitScale(width, height) * view.zoom
}

// Keeps the zoom in range and the board on screen: centred along any axis where it fits,
// otherwise never leaving empty space beyond its edges
export function clampView(view, width, height) {
  const zoom = clampZoom(view.zoom)
  const scale = fitScale(width, height) * zoom
  const boardW = BOARD_WIDTH * scale
  const boardH = BOARD_HEIGHT * scale
  const x = boardW <= width ? (width - boardW) / 2 : Math.min(0, Math.max(width - boardW, view.x))
  const y = boardH <= height ? (height - boardH) / 2 : Math.min(0, Math.max(height - boardH, view.y))
  return { zoom, x, y }
}

// Zooms by `factor` keeping the board point under screen point (px, py) in place
export function zoomAt(view, factor, px, py, width, height) {
  const scale = viewScale(view, width, height)
  const boardX = (px - view.x) / scale
  const boardY = (py - view.y) / scale
  const zoom = clampZoom(view.zoom * factor)
  const newScale = fitScale(width, height) * zoom
  return clampView({ zoom, x: px - boardX * newScale, y: py - boardY * newScale }, width, height)
}

export function panBy(view, dx, dy, width, height) {
  return clampView({ ...view, x: view.x + dx, y: view.y + dy }, width, height)
}

// Fabric viewport transform for a view
export function toViewportTransform(view, width, height) {
  const s = viewScale(view, width, height)
  return [s, 0, 0, s, view.x, view.y]
}
