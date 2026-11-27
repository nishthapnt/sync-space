// Canvas objects are relayed to every client and turned back into Fabric objects there, so they
// are rebuilt here from a whitelist of plain values. Anything else (image sources, patterns,
// clip paths, shadows, unknown types) is dropped, so one user can't make others load URLs.

const MAX_ID_LENGTH = 64
const MAX_COORD = 100_000
const MAX_SCALE = 1000
const MAX_TEXT_LENGTH = 500
const MAX_PATH_SEGMENTS = 20_000
const PATH_COMMANDS = new Set('MLHVCSQTAZmlhvcsqtaz'.split(''))

const COLOR_RE = /^(#[0-9a-f]{3,8}|rgba?\(\s*[\d.]+%?\s*,\s*[\d.]+%?\s*,\s*[\d.]+%?\s*(,\s*[\d.]+\s*)?\)|transparent)$/i
const FONT_RE = /^[\w\s,'"-]{1,64}$/

const num = (min = -MAX_COORD, max = MAX_COORD) => (v) =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max
const oneOf = (...values) => (v) => values.includes(v)
const bool = (v) => typeof v === 'boolean'
const color = (v) => v === null || v === '' || (typeof v === 'string' && COLOR_RE.test(v))
const text = (v) => typeof v === 'string' && v.length <= MAX_TEXT_LENGTH

export function isObjectId(id) {
  return typeof id === 'string' && id.length > 0 && id.length <= MAX_ID_LENGTH
}

// Position/size changes the select tool may make to any object
const TRANSFORM_RULES = {
  left: num(), top: num(), angle: num(-3600, 3600),
  scaleX: num(-MAX_SCALE, MAX_SCALE), scaleY: num(-MAX_SCALE, MAX_SCALE),
  skewX: num(-360, 360), skewY: num(-360, 360),
  flipX: bool, flipY: bool,
}

const COMMON_RULES = {
  ...TRANSFORM_RULES,
  width: num(0), height: num(0),
  originX: oneOf('left', 'center', 'right'), originY: oneOf('top', 'center', 'bottom'),
  opacity: num(0, 1),
  stroke: color, fill: color,
  strokeWidth: num(0, 500),
  strokeLineCap: oneOf('butt', 'round', 'square'),
  strokeLineJoin: oneOf('miter', 'round', 'bevel'),
  strokeMiterLimit: num(0, 100),
}

const TYPE_RULES = {
  // Freehand strokes
  path: {},
  // Sticky notes
  textbox: {
    text,
    fontSize: num(4, 400),
    fontFamily: (v) => typeof v === 'string' && FONT_RE.test(v),
    fontWeight: (v) => oneOf('normal', 'bold')(v) || num(100, 900)(v),
    fontStyle: oneOf('normal', 'italic'),
    textAlign: oneOf('left', 'center', 'right', 'justify'),
    lineHeight: num(0.5, 5),
    backgroundColor: color,
    splitByGrapheme: bool,
  },
}

// Extra properties that may change after creation, per type
const UPDATE_RULES = {
  path: TRANSFORM_RULES,
  textbox: { ...TRANSFORM_RULES, text, width: num(0) },
}

function isValidPathData(path) {
  return Array.isArray(path) && path.length > 0 && path.length <= MAX_PATH_SEGMENTS &&
    path.every((seg) =>
      Array.isArray(seg) && seg.length >= 1 && seg.length <= 8 &&
      PATH_COMMANDS.has(seg[0]) &&
      seg.slice(1).every(num()))
}

function pick(source, rules) {
  const out = {}
  for (const [key, isValid] of Object.entries(rules)) {
    if (Object.hasOwn(source, key) && isValid(source[key])) out[key] = source[key]
  }
  return out
}

// Returns a clean copy of a path or sticky note, or null if it isn't acceptable
export function sanitizeCanvasObject(obj) {
  if (!obj || typeof obj !== 'object' || !isObjectId(obj.id)) return null
  const typeRules = Object.hasOwn(TYPE_RULES, obj.type) ? TYPE_RULES[obj.type] : null
  if (!typeRules) return null

  if (obj.type === 'path' && !isValidPathData(obj.path)) return null
  if (obj.type === 'textbox' && !text(obj.text)) return null

  const clean = { type: obj.type, id: obj.id, ...pick(obj, { ...COMMON_RULES, ...typeRules }) }
  if (obj.type === 'path') clean.path = obj.path.map((seg) => [...seg])
  return clean
}

// Returns the acceptable subset of an update for an object of the given type, or null
export function sanitizeCanvasUpdate(props, type) {
  if (!props || typeof props !== 'object' || !Object.hasOwn(UPDATE_RULES, type)) return null
  const clean = pick(props, UPDATE_RULES[type])
  return Object.keys(clean).length ? clean : null
}
