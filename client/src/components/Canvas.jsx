import { useEffect, useRef, useState, useCallback } from 'react'
import { fabric } from 'fabric'
import socket from '../socket'
import useRoomStore from '../store/useRoomStore'
import { randomId } from '../utils/username'
import Icon from './Icon'
import {
  BOARD_WIDTH, BOARD_HEIGHT, DEFAULT_VIEW,
  clampView, zoomAt, panBy, viewScale, toViewportTransform,
} from '../utils/canvasView'

const COLORS = ['#f5c842', '#f06292', '#5ecfa0', '#5ba4f5', '#b57cf6', '#f5845a', '#f0ede8']
const BRUSH_SIZES = [2, 5, 10, 20]
const BOARD_BG = '#1c1c1f'
const OUTSIDE_BG = '#0b0a11'
const ZOOM_STEP = 1.25
const MAX_BATCH = 500   // objects per restore/remove message (server limit)
const MAX_UNDO = 100

const NOTE_STYLE = {
  width: 220,
  fontSize: 22,
  fontFamily: 'sans-serif',
  fill: '#1c1c1f',
  lineHeight: 1.2,
  textAlign: 'left',
}

// What the select tool can change, per object type; sent to others when an edit ends
const UPDATE_KEYS = {
  path: ['left', 'top', 'angle', 'scaleX', 'scaleY', 'skewX', 'skewY', 'flipX', 'flipY'],
  textbox: ['left', 'top', 'angle', 'scaleX', 'scaleY', 'skewX', 'skewY', 'flipX', 'flipY', 'text', 'width'],
}

// The editable state of an object, for undo/redo of moves and text edits
function snapshotOf(obj) {
  const keys = UPDATE_KEYS[obj.type] ?? []
  return Object.fromEntries(keys.map((key) => [key, obj[key]]))
}

const toJson = (obj) => obj.toObject(['id'])

function chunks(list, size) {
  const out = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

function throttle(fn, ms) {
  let last = 0
  return (...args) => {
    const now = Date.now()
    if (now - last >= ms) {
      last = now
      fn(...args)
    }
  }
}

// Objects are only grabbable with the select tool, and only hit-testable with select or erase.
// `tool` is 'locked' while the owner has locked the board.
function prepareObject(obj, tool) {
  obj.set({ selectable: tool === 'select', evented: tool === 'select' || tool === 'erase' })
}

function isTyping(target) {
  return !!target?.closest?.('input, textarea, select, [contenteditable="true"]')
}

export default function Canvas({ roomId }) {
  const wrapperRef = useRef(null)
  const canvasRef = useRef(null)
  const fabricRef = useRef(null)
  const viewRef = useRef(DEFAULT_VIEW)

  const [tool, setTool] = useState('draw')
  const [color, setColor] = useState('#f5c842')
  const [brushSize, setBrushSize] = useState(5)
  const [cursors, setCursors] = useState({}) // socket id -> { x, y, username, color } in board units
  const [view, setView] = useState({ ...DEFAULT_VIEW, scale: 1 }) // for the cursor overlay + buttons
  const [notice, setNotice] = useState('')
  const [hasSelection, setHasSelection] = useState(false)
  const [undoState, setUndoState] = useState({ canUndo: false, canRedo: false })

  // The owner can lock the board; then everyone else just watches
  const boardLocked = useRoomStore(s => s.boardLocked)
  const isOwner = useRoomStore(s => !!s.users.find(u => u.id === socket.id)?.isOwner)
  const readOnly = boardLocked && !isOwner

  // ─────────────────────────────
  // Tool Sync
  // ─────────────────────────────
  const brushRef = useRef({ tool, color, brushSize, readOnly })
  const effectiveTool = () => (brushRef.current.readOnly ? 'locked' : brushRef.current.tool)

  const applyTool = useCallback(() => {
    const canvas = fabricRef.current
    if (!canvas) return
    const { color, brushSize } = brushRef.current
    const tool = effectiveTool()

    if (!canvas.freeDrawingBrush) {
      canvas.freeDrawingBrush = new fabric.PencilBrush(canvas)
    }
    canvas.isDrawingMode = tool === 'draw'
    canvas.freeDrawingBrush.color = color
    canvas.freeDrawingBrush.width = brushSize

    canvas.defaultCursor = tool === 'erase' || tool === 'note' ? 'crosshair' : 'default'
    canvas.hoverCursor = tool === 'erase' ? 'crosshair' : 'move'
    if (tool !== 'select') canvas.discardActiveObject()
    canvas.getObjects().forEach((obj) => prepareObject(obj, tool))
    canvas.requestRenderAll()
  }, [])

  useEffect(() => {
    brushRef.current = { tool, color, brushSize, readOnly }
    applyTool()
  }, [tool, color, brushSize, readOnly, applyTool])

  // ─────────────────────────────
  // Undo / Redo (your own actions only)
  // ─────────────────────────────
  // Entries: { type: 'add' | 'remove' | 'clear', objects: [json] } or
  //          { type: 'update', id, before, after }
  const undoRef = useRef([])
  const redoRef = useRef([])
  const snapshotsRef = useRef(new Map()) // id -> last known editable state
  const eraseBatchRef = useRef(null)     // one undo entry per eraser drag

  const syncUndoState = useCallback(() => {
    setUndoState({ canUndo: undoRef.current.length > 0, canRedo: redoRef.current.length > 0 })
  }, [])

  const record = useCallback((entry) => {
    undoRef.current.push(entry)
    if (undoRef.current.length > MAX_UNDO) undoRef.current.shift()
    redoRef.current = []
    syncUndoState()
  }, [syncUndoState])

  const findById = useCallback((ids) => {
    const wanted = new Set(ids)
    return fabricRef.current?.getObjects().filter((obj) => wanted.has(obj.id)) ?? []
  }, [])

  // Adds objects from JSON locally (skipping any already there), optionally telling others
  const addFromJson = useCallback((list, { broadcast }) => {
    const canvas = fabricRef.current
    if (!canvas || !list.length) return
    const present = new Set(canvas.getObjects().map((o) => o.id))
    const fresh = list.filter((json) => !present.has(json.id))
    if (!fresh.length) return

    fabric.util.enlivenObjects(fresh, (objects) => {
      if (!objects || fabricRef.current !== canvas) return
      objects.forEach((obj) => {
        prepareObject(obj, effectiveTool())
        snapshotsRef.current.set(obj.id, snapshotOf(obj))
        canvas.add(obj)
      })
      canvas.requestRenderAll()
    })
    if (broadcast) chunks(fresh, MAX_BATCH).forEach((objects) => socket.emit('canvas:restore', { objects }))
  }, [])

  const removeByIds = useCallback((ids) => {
    const canvas = fabricRef.current
    const objects = findById(ids)
    if (!canvas || !objects.length) return
    if (objects.includes(canvas.getActiveObject())) canvas.discardActiveObject()
    objects.forEach((obj) => canvas.remove(obj))
    canvas.requestRenderAll()
    chunks(objects.map((o) => o.id), MAX_BATCH).forEach((batch) => socket.emit('canvas:remove', { ids: batch }))
  }, [findById])

  const setProps = useCallback((id, props) => {
    const canvas = fabricRef.current
    const [obj] = findById([id])
    if (!canvas || !obj) return // someone else removed it meanwhile
    obj.set(props)
    obj.setCoords()
    snapshotsRef.current.set(id, snapshotOf(obj))
    canvas.requestRenderAll()
    socket.emit('canvas:update', { id, props })
  }, [findById])

  const clearAll = useCallback(() => {
    const canvas = fabricRef.current
    if (!canvas) return
    canvas.clear()
    canvas.requestRenderAll()
    setNotice('')
    socket.emit('canvas:clear')
  }, [])

  const applyEntry = useCallback((entry, direction) => {
    const undoing = direction === 'undo'
    switch (entry.type) {
      case 'add':
        if (undoing) removeByIds(entry.objects.map((o) => o.id))
        else addFromJson(entry.objects, { broadcast: true })
        break
      case 'remove':
        if (undoing) addFromJson(entry.objects, { broadcast: true })
        else removeByIds(entry.objects.map((o) => o.id))
        break
      case 'clear':
        if (undoing) addFromJson(entry.objects, { broadcast: true })
        else clearAll()
        break
      case 'update':
        setProps(entry.id, undoing ? entry.before : entry.after)
        break
    }
  }, [addFromJson, removeByIds, setProps, clearAll])

  const undo = useCallback(() => {
    if (brushRef.current.readOnly) return
    const entry = undoRef.current.pop()
    if (!entry) return
    fabricRef.current?.discardActiveObject()
    applyEntry(entry, 'undo')
    redoRef.current.push(entry)
    syncUndoState()
  }, [applyEntry, syncUndoState])

  const redo = useCallback(() => {
    if (brushRef.current.readOnly) return
    const entry = redoRef.current.pop()
    if (!entry) return
    fabricRef.current?.discardActiveObject()
    applyEntry(entry, 'redo')
    undoRef.current.push(entry)
    syncUndoState()
  }, [applyEntry, syncUndoState])

  // Removes objects locally, tells everyone else, and records it for undo
  const removeObjects = useCallback((objects) => {
    const canvas = fabricRef.current
    const withIds = objects.filter((obj) => obj?.id)
    if (!canvas || !withIds.length) return
    const json = withIds.map(toJson)
    if (eraseBatchRef.current) {
      // Part of an eraser drag: extend the drag's single undo entry
      if (!eraseBatchRef.current.objects.length) record(eraseBatchRef.current)
      eraseBatchRef.current.objects.push(...json)
    } else {
      record({ type: 'remove', objects: json })
    }
    canvas.discardActiveObject()
    withIds.forEach((obj) => canvas.remove(obj))
    canvas.requestRenderAll()
    socket.emit('canvas:remove', { ids: withIds.map((obj) => obj.id) })
  }, [record])

  // ─────────────────────────────
  // Zoom & Pan
  // ─────────────────────────────
  const applyView = useCallback((next) => {
    const canvas = fabricRef.current
    if (!canvas) return
    const width = canvas.getWidth()
    const height = canvas.getHeight()
    const clamped = clampView(next, width, height)
    viewRef.current = clamped
    canvas.setViewportTransform(toViewportTransform(clamped, width, height))
    setView({ ...clamped, scale: viewScale(clamped, width, height) })
  }, [])

  const zoomBy = useCallback((factor) => {
    const canvas = fabricRef.current
    if (!canvas) return
    applyView(zoomAt(viewRef.current, factor, canvas.getWidth() / 2, canvas.getHeight() / 2, canvas.getWidth(), canvas.getHeight()))
  }, [applyView])

  // ─────────────────────────────
  // Initialize Fabric Canvas
  // ─────────────────────────────
  useEffect(() => {
    const wrapper = wrapperRef.current
    if (!canvasRef.current || !wrapper) return

    const canvas = new fabric.Canvas(canvasRef.current, {
      isDrawingMode: true,
      selection: false,          // one object at a time keeps transforms simple to sync
      perPixelTargetFind: true,  // hit the stroke itself, not its bounding box
      targetFindTolerance: 6,
      allowTouchScrolling: false // Prevents screen dragging/scrolling while drawing
    })

    fabricRef.current = canvas

    // Fix system pointer-events handling over canvas objects
    canvas.upperCanvasEl.style.pointerEvents = 'auto'
    canvas.upperCanvasEl.style.touchAction = 'none'

    // Paint the area around the board, then the board itself (follows zoom/pan and exports)
    canvas.on('before:render', (opt) => {
      const ctx = opt?.ctx ?? canvas.contextContainer
      const v = canvas.viewportTransform
      ctx.save()
      ctx.fillStyle = OUTSIDE_BG
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.transform(v[0], v[1], v[2], v[3], v[4], v[5])
      ctx.fillStyle = BOARD_BG
      ctx.fillRect(0, 0, BOARD_WIDTH, BOARD_HEIGHT)
      ctx.restore()
    })

    function resizeCanvas() {
      const { clientWidth: w, clientHeight: h } = wrapper
      if (!w || !h) return // tab hidden: keep the last size
      canvas.setDimensions({ width: w, height: h })
      canvas.calcOffset()
      applyView(viewRef.current)
    }

    resizeCanvas()

    // Monitors real-time container layout shifts (also fires when the tab is shown again)
    const resizeObserver = new ResizeObserver(() => resizeCanvas())
    resizeObserver.observe(wrapper)

    window.addEventListener('resize', resizeCanvas)
    applyTool()

    // New stroke: give it an id so it can later be erased or moved, then send it
    canvas.on('path:created', ({ path }) => {
      path.id = randomId()
      prepareObject(path, effectiveTool())
      snapshotsRef.current.set(path.id, snapshotOf(path))
      const json = toJson(path)
      record({ type: 'add', objects: [json] })
      socket.emit('canvas:draw', { object: json })
    })

    // Select tool: share the final state once a move/resize/rotate or text edit ends
    canvas.on('object:modified', ({ target }) => {
      if (!target?.id || !UPDATE_KEYS[target.type]) return
      const after = snapshotOf(target)
      const before = snapshotsRef.current.get(target.id)
      snapshotsRef.current.set(target.id, after)
      if (before) record({ type: 'update', id: target.id, before, after })
      socket.emit('canvas:update', { id: target.id, props: after })
    })

    // A note left empty after editing is removed
    canvas.on('text:editing:exited', ({ target }) => {
      if (target && !target.text.trim()) removeObjects([target])
    })

    canvas.on('selection:created', () => setHasSelection(true))
    canvas.on('selection:updated', () => setHasSelection(true))
    canvas.on('selection:cleared', () => setHasSelection(false))

    // Eraser: press and drag across objects to delete them
    let erasing = false
    const eraseAt = (target) => {
      if (erasing && target?.id) removeObjects([target])
    }

    // Note tool: click the board to drop a note, then start typing in it
    let pendingNote = null
    function addNoteAt(e) {
      const p = canvas.getPointer(e)
      const note = new fabric.Textbox('Note', {
        ...NOTE_STYLE,
        left: p.x,
        top: p.y,
        backgroundColor: brushRef.current.color,
      })
      note.id = randomId()
      prepareObject(note, 'select')
      canvas.add(note)
      snapshotsRef.current.set(note.id, snapshotOf(note))
      const json = toJson(note)
      record({ type: 'add', objects: [json] })
      socket.emit('canvas:draw', { object: json })
      pendingNote = note
    }

    canvas.on('mouse:down', ({ e, target }) => {
      const tool = effectiveTool()
      if (tool === 'note' && !target) addNoteAt(e)
      erasing = tool === 'erase'
      if (erasing) eraseBatchRef.current = { type: 'remove', objects: [] }
      eraseAt(target)
    })

    canvas.on('mouse:up', () => {
      erasing = false
      eraseBatchRef.current = null
      if (pendingNote) {
        // Wait until the click is over, so fabric doesn't treat it as a click on the new note
        const note = pendingNote
        pendingNote = null
        setTool('select')
        canvas.setActiveObject(note)
        note.enterEditing()
        note.selectAll()
        canvas.requestRenderAll()
      }
    })

    // Broadcast position in board coordinates; the server attaches our name and colour
    const broadcastCursor = throttle((e) => {
      const eventSource = e.touches ? e.touches[0] : e
      if (!eventSource) return

      const pointer = canvas.getPointer(eventSource)
      socket.emit('cursor:move', { x: pointer.x, y: pointer.y })
    }, 30)

    canvas.on('mouse:move', ({ e, target }) => {
      eraseAt(target)
      broadcastCursor(e)
    })

    // ── Two-finger pinch/pan. Listening in the capture phase on the wrapper lets us keep
    //    these touches away from fabric, so a pinch never draws, erases or drops a note.
    let gesture = null
    const touchPoint = (e) => {
      const rect = wrapper.getBoundingClientRect()
      const [a, b] = e.touches
      return {
        dist: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1,
        x: (a.clientX + b.clientX) / 2 - rect.left,
        y: (a.clientY + b.clientY) / 2 - rect.top,
      }
    }
    // The first finger already reached fabric; throw away whatever it started
    const cancelFirstTouch = () => {
      erasing = false
      eraseBatchRef.current = null
      pendingNote = null
      if (canvas._isCurrentlyDrawing) {
        canvas._isCurrentlyDrawing = false
        canvas.freeDrawingBrush?._reset?.()
        canvas.clearContext(canvas.contextTop)
      }
    }
    function onTouchStart(e) {
      if (e.touches.length < 2) return
      e.preventDefault()
      e.stopPropagation()
      if (!gesture) cancelFirstTouch()
      gesture = touchPoint(e)
    }
    function onTouchMove(e) {
      if (!gesture) return
      e.preventDefault()
      e.stopPropagation() // also while lifting fingers one by one
      if (e.touches.length < 2) return
      const now = touchPoint(e)
      const w = canvas.getWidth()
      const h = canvas.getHeight()
      const zoomed = zoomAt(viewRef.current, now.dist / gesture.dist, now.x, now.y, w, h)
      applyView(panBy(zoomed, now.x - gesture.x, now.y - gesture.y, w, h))
      gesture = now
    }
    function onTouchEnd(e) {
      if (gesture && e.touches.length === 0) gesture = null
    }

    // Trackpad pinch / ctrl+wheel zooms; plain scrolling pans
    function onWheel(e) {
      e.preventDefault()
      const rect = wrapper.getBoundingClientRect()
      const w = canvas.getWidth()
      const h = canvas.getHeight()
      if (e.ctrlKey || e.metaKey) {
        applyView(zoomAt(viewRef.current, Math.exp(-e.deltaY * 0.01), e.clientX - rect.left, e.clientY - rect.top, w, h))
      } else {
        applyView(panBy(viewRef.current, -e.deltaX, -e.deltaY, w, h))
      }
    }

    const captureOpts = { capture: true, passive: false }
    wrapper.addEventListener('touchstart', onTouchStart, captureOpts)
    wrapper.addEventListener('touchmove', onTouchMove, captureOpts)
    wrapper.addEventListener('touchend', onTouchEnd, true)
    wrapper.addEventListener('touchcancel', onTouchEnd, true)
    wrapper.addEventListener('wheel', onWheel, { passive: false })

    return () => {
      window.removeEventListener('resize', resizeCanvas)
      wrapper.removeEventListener('touchstart', onTouchStart, captureOpts)
      wrapper.removeEventListener('touchmove', onTouchMove, captureOpts)
      wrapper.removeEventListener('touchend', onTouchEnd, true)
      wrapper.removeEventListener('touchcancel', onTouchEnd, true)
      wrapper.removeEventListener('wheel', onWheel)
      resizeObserver.disconnect()
      canvas.off()
      canvas.dispose()
      fabricRef.current = null
    }
  }, [applyTool, applyView, removeObjects, record])

  // Delete / Backspace removes the selected object (not while typing, or on another tab)
  useEffect(() => {
    function onKeyDown(e) {
      if (isTyping(e.target) || !wrapperRef.current?.offsetParent) return

      // Ctrl/Cmd+Z undo; Ctrl/Cmd+Shift+Z or Ctrl+Y redo
      const mod = e.ctrlKey || e.metaKey
      const key = e.key.toLowerCase()
      if (mod && (key === 'z' || key === 'y')) {
        e.preventDefault()
        if (key === 'y' || e.shiftKey) redo()
        else undo()
        return
      }

      if (e.key !== 'Delete' && e.key !== 'Backspace') return
      const active = fabricRef.current?.getActiveObject()
      if (brushRef.current.tool !== 'select' || !active || active.isEditing) return
      e.preventDefault()
      removeObjects([active])
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [removeObjects, undo, redo])

  // ─────────────────────────────
  // Socket Synchronization Handlers
  // ─────────────────────────────
  useEffect(() => {
    function addRemoteObjects(list) {
      addFromJson(list, { broadcast: false })
    }

    function resetBoard() {
      const canvas = fabricRef.current
      if (!canvas) return
      canvas.clear()
      canvas.requestRenderAll()
    }

    function handleRemoteDraw({ object }) {
      if (object) addRemoteObjects([object])
    }

    function handleRemoteAdd({ objects }) {
      if (Array.isArray(objects)) addRemoteObjects(objects)
    }

    // Full drawing from the server: on join, on request, or after a rejected change
    function handleState({ history, full, throttled, locked } = {}) {
      resetBoard()
      snapshotsRef.current.clear()
      addRemoteObjects(Array.isArray(history) ? history : [])
      setNotice(
        locked ? 'The owner has locked the board.'
          : throttled ? 'Slow down a little, you’re drawing faster than the board allows.'
          : full ? 'The board is full. Clear it or erase something to keep drawing.'
          : ''
      )
    }

    function handleRemoteClear() {
      resetBoard()
      setNotice('')
    }

    function handleRemoteRemove({ ids } = {}) {
      const canvas = fabricRef.current
      if (!canvas || !Array.isArray(ids)) return
      const objects = findById(ids)
      if (objects.includes(canvas.getActiveObject())) canvas.discardActiveObject()
      objects.forEach((obj) => canvas.remove(obj))
      canvas.requestRenderAll()
      setNotice('')
    }

    function handleRemoteUpdate({ id, props } = {}) {
      const canvas = fabricRef.current
      const [obj] = findById([id])
      if (!canvas || !obj || !props || obj.isEditing) return // don't yank text from under the typist
      obj.set(props)
      obj.setCoords()
      snapshotsRef.current.set(id, snapshotOf(obj))
      canvas.requestRenderAll()
    }

    function handleRemoteCursor({ id, username, x, y, color }) {
      if (!id) return
      setCursors((prev) => ({ ...prev, [id]: { x, y, username, color } }))
    }

    function handleCursorLeave({ id }) {
      setCursors((prev) => {
        if (!(id in prev)) return prev
        const next = { ...prev }
        delete next[id]
        return next
      })
    }

    socket.on('canvas:state', handleState)
    socket.on('canvas:draw', handleRemoteDraw)
    socket.on('canvas:add', handleRemoteAdd)
    socket.on('canvas:clear', handleRemoteClear)
    socket.on('canvas:remove', handleRemoteRemove)
    socket.on('canvas:update', handleRemoteUpdate)
    socket.on('cursor:move', handleRemoteCursor)
    socket.on('cursor:leave', handleCursorLeave)

    // The server also sends the drawing on join; this covers mounting after joining
    socket.emit('canvas:requestState')

    return () => {
      socket.off('canvas:state', handleState)
      socket.off('canvas:draw', handleRemoteDraw)
      socket.off('canvas:add', handleRemoteAdd)
      socket.off('canvas:clear', handleRemoteClear)
      socket.off('canvas:remove', handleRemoteRemove)
      socket.off('canvas:update', handleRemoteUpdate)
      socket.off('cursor:move', handleRemoteCursor)
      socket.off('cursor:leave', handleCursorLeave)
    }
  }, [roomId, addFromJson, findById])

  // A different room starts with fresh undo history
  useEffect(() => {
    undoRef.current = []
    redoRef.current = []
    syncUndoState()
  }, [roomId, syncUndoState])

  // ─────────────────────────────
  // Interactive UI Commands
  // ─────────────────────────────
  function clearCanvas() {
    const canvas = fabricRef.current
    if (!canvas || !canvas.getObjects().length) return
    if (!window.confirm('Clear the board for everyone in the room? You can undo this.')) return
    record({ type: 'clear', objects: canvas.getObjects().map(toJson) })
    clearAll()
  }

  function deleteSelected() {
    removeObjects([fabricRef.current?.getActiveObject()])
  }

  function pickColor(c) {
    setColor(c)
    if (tool !== 'note') setTool('draw')
  }

  function downloadCanvas() {
    const canvas = fabricRef.current
    if (!canvas) return
    // Export the whole board at full resolution, whatever the current zoom/pan
    const saved = canvas.viewportTransform
    canvas.discardActiveObject()
    canvas.viewportTransform = [1, 0, 0, 1, 0, 0]
    const dataUrl = canvas.toDataURL({ format: 'png', left: 0, top: 0, width: BOARD_WIDTH, height: BOARD_HEIGHT })
    canvas.viewportTransform = saved
    canvas.requestRenderAll()

    const link = document.createElement('a')
    link.download = `syncspace-${roomId}.png`
    link.href = dataUrl
    link.click()
  }

  const btnBase = 'w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0 transition-all disabled:opacity-35 disabled:cursor-not-allowed'
  const btnIdle = 'text-zinc-300 hover:text-white hover:bg-white/[0.08] enabled:active:scale-90'

  function toolBtn(t, icon, label) {
    const active = tool === t && !readOnly
    return (
      <button
        onClick={() => setTool(t)}
        disabled={readOnly}
        title={label}
        aria-label={label}
        aria-pressed={active}
        className={`${btnBase} ${active
          ? 'bg-sun text-ink-950 shadow-[0_6px_20px_-6px_rgba(255,208,52,0.85)] scale-105'
          : btnIdle}`}
      >
        <Icon name={icon} className="w-[18px] h-[18px]" />
      </button>
    )
  }

  const divider = <div className="w-px h-6 bg-white/10 flex-shrink-0 mx-0.5" aria-hidden="true" />

  return (
    <div className="relative w-full h-full overflow-hidden" style={{ background: OUTSIDE_BG }}>

      {/* Toolbar */}
      <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 max-w-[calc(100%-1.5rem)] flex items-center gap-1 p-1.5 rounded-2xl glass ring-brand overflow-x-auto animate-fade-up [-webkit-overflow-scrolling:touch]">
        {toolBtn('draw', 'pencil', 'Draw')}
        {toolBtn('note', 'note', 'Sticky note: click the board to add one')}
        {toolBtn('erase', 'eraser', 'Eraser: drag over strokes and notes to remove them')}
        {toolBtn('select', 'cursor', 'Select: move, resize or rotate; double-click a note to edit')}
        {readOnly && (
          <span role="status" className="inline-flex items-center gap-1.5 whitespace-nowrap px-2.5 py-1 mx-1 rounded-lg bg-sun/10 text-sun text-[11px] font-bold flex-shrink-0">
            <Icon name="lock" className="w-3.5 h-3.5" /> Locked by the owner
          </span>
        )}
        {tool === 'select' && hasSelection && !readOnly && (
          <button onClick={deleteSelected} title="Delete selected" aria-label="Delete selected" className={`${btnBase} text-coral bg-coral/10 hover:bg-coral/20 animate-pop-in`}>
            <Icon name="trash" className="w-[18px] h-[18px]" />
          </button>
        )}

        {divider}

        <div className="flex items-center gap-1.5 px-1">
          {COLORS.map((c) => (
            <button
              key={c}
              onClick={() => pickColor(c)}
              aria-label={`Colour ${c}`}
              aria-pressed={color === c}
              className="w-[22px] h-[22px] rounded-full flex-shrink-0 transition-transform hover:scale-115"
              style={{
                background: `radial-gradient(circle at 30% 30%, rgba(255,255,255,0.45), transparent 60%), ${c}`,
                boxShadow: color === c ? `0 0 0 2px #13111d, 0 0 0 4px ${c}, 0 0 14px ${c}` : 'inset 0 0 0 1px rgba(0,0,0,0.25)',
                transform: color === c ? 'scale(1.1)' : undefined,
              }}
            />
          ))}
        </div>

        {divider}

        {BRUSH_SIZES.map((size) => (
          <button
            key={size}
            onClick={() => setBrushSize(size)}
            aria-label={`Brush size ${size}`}
            aria-pressed={brushSize === size}
            className={`w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0 transition-colors ${brushSize === size ? 'bg-white/[0.12]' : 'hover:bg-white/[0.06]'}`}
          >
            <span className="rounded-full" style={{ width: `${Math.min(size, 18)}px`, height: `${Math.min(size, 18)}px`, background: color }} />
          </button>
        ))}

        {divider}

        <button onClick={undo} disabled={readOnly || !undoState.canUndo} title="Undo (Ctrl+Z)" aria-label="Undo" className={`${btnBase} ${btnIdle}`}>
          <Icon name="undo" className="w-[18px] h-[18px]" />
        </button>
        <button onClick={redo} disabled={readOnly || !undoState.canRedo} title="Redo (Ctrl+Shift+Z)" aria-label="Redo" className={`${btnBase} ${btnIdle}`}>
          <Icon name="redo" className="w-[18px] h-[18px]" />
        </button>

        {divider}

        <button onClick={() => zoomBy(1 / ZOOM_STEP)} title="Zoom out" aria-label="Zoom out" className={`${btnBase} ${btnIdle}`}>
          <Icon name="zoomOut" className="w-[18px] h-[18px]" />
        </button>
        <button onClick={() => zoomBy(ZOOM_STEP)} title="Zoom in (or pinch / ctrl+scroll)" aria-label="Zoom in" className={`${btnBase} ${btnIdle}`}>
          <Icon name="zoomIn" className="w-[18px] h-[18px]" />
        </button>
        {view.zoom > 1 && (
          <button onClick={() => applyView(DEFAULT_VIEW)} title="Fit the whole board" aria-label="Fit the whole board" className={`${btnBase} ${btnIdle} animate-pop-in`}>
            <Icon name="fit" className="w-[18px] h-[18px]" />
          </button>
        )}

        {divider}

        <button
          onClick={clearCanvas}
          disabled={readOnly}
          className="h-9 px-3 rounded-xl flex items-center gap-1.5 flex-shrink-0 text-xs font-bold text-coral bg-coral/10 border border-coral/25 hover:bg-coral/20 disabled:opacity-35 disabled:cursor-not-allowed transition-colors"
        >
          <Icon name="trash" className="w-3.5 h-3.5" />
          Clear
        </button>

        <button
          onClick={downloadCanvas}
          className="h-9 px-3 rounded-xl flex items-center gap-1.5 flex-shrink-0 text-xs font-bold text-zinc-200 border border-white/10 hover:bg-white/[0.08] hover:text-white transition-colors"
        >
          <Icon name="download" className="w-3.5 h-3.5" />
          Export
        </button>
      </div>

      {notice && (
        <div role="status" className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 px-4 py-2 rounded-xl glass text-coral text-xs font-semibold whitespace-nowrap animate-pop-in">
          {notice}
        </div>
      )}

      {/* Board: the canvas fills this area; zoom/pan happen inside it */}
      <div ref={wrapperRef} style={{ position: 'absolute', inset: 0 }}>
        {/* Fabric re-parents the <canvas>, so it gets a host element of its own */}
        <div>
          <canvas ref={canvasRef} />
        </div>

        {/* Other people's cursors */}
        <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'hidden', zIndex: 15 }}>
          {Object.entries(cursors).map(([id, cursor]) => (
            <div
              key={id}
              className="absolute left-0 top-0 transition-transform duration-75 ease-linear"
              style={{
                transform: `translate3d(${cursor.x * view.scale + view.x}px, ${cursor.y * view.scale + view.y}px, 0)`,
                willChange: 'transform'
              }}
            >
              {/* The arrow's tip sits exactly on the cursor position */}
              <svg width="18" height="18" viewBox="0 0 18 18" className="drop-shadow-[0_2px_4px_rgba(0,0,0,0.6)]" aria-hidden="true">
                <path d="M1 1l6.2 15.2 2.3-6.6 6.6-2.3z" fill={cursor.color || '#fff'} stroke="#fff" strokeWidth="1.4" strokeLinejoin="round" />
              </svg>
              <div
                className="ml-3 -mt-0.5 px-2 py-0.5 rounded-full rounded-tl-sm text-[10px] font-extrabold text-ink-950 whitespace-nowrap shadow-lg"
                style={{ background: cursor.color || '#fff' }}
              >
                {cursor.username}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
