// The browser test itself: three desktop users and a phone in one room, run by run.js.
// Steps share state (the room, the open pages) and run in order.
import { devices } from 'playwright-core'
import { MongoClient, ObjectId } from 'mongodb'

const PASSWORD = 'pass1234'
const YELLOW = [245, 200, 66]  // default pen colour (#f5c842)
const PINK = [240, 98, 146]    // note colour we pick (#f06292)
const OWNER_MENU = 'Room settings (you own this room)'
const YOUTUBE = 'https://www.youtube.com/watch?v=aqz-KE-bpKQ'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
function expect(cond, msg) { if (!cond) throw new Error(msg) }

async function countColor(page, [r, g, b]) {
  return page.evaluate(([r, g, b]) => {
    const c = document.querySelector('canvas.lower-canvas')
    if (!c) return -1
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
    let n = 0
    for (let i = 0; i < d.length; i += 4) {
      if (Math.abs(d[i] - r) < 14 && Math.abs(d[i + 1] - g) < 14 && Math.abs(d[i + 2] - b) < 14) n++
    }
    return n
  }, [r, g, b])
}

async function waitForCount(page, color, pred, label, ms = 5000) {
  const start = Date.now()
  let n
  while (Date.now() - start < ms) {
    n = await countColor(page, color)
    if (pred(n)) return n
    await sleep(150)
  }
  throw new Error(`${label}: pixel count stayed ${n}`)
}

const boardBox = (page) => page.locator('canvas.upper-canvas').boundingBox()

async function drawStroke(page, dy = 0) {
  const b = await boardBox(page)
  const x = b.x + b.width * 0.3, y = b.y + b.height * 0.5 + dy
  await page.mouse.move(x, y)
  await page.mouse.down()
  for (let i = 1; i <= 15; i++) await page.mouse.move(x + i * 12, y + (i % 2) * 6)
  await page.mouse.up()
}

async function canReach(url) {
  try {
    await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(5000) })
    return true
  } catch {
    return false
  }
}

export async function runScenario({ browser, APP, API, mongoUri, outputDir }) {
  const results = []
  const problems = [] // uncaught errors and Content-Security-Policy violations in any page
  let n = 0

  function watch(page, who) {
    page.on('pageerror', (e) => problems.push(`${who}: ${e.message}`))
    page.on('console', (msg) => {
      if (msg.type() === 'error' && /Content Security Policy/i.test(msg.text())) problems.push(`${who} (CSP): ${msg.text()}`)
    })
    page.on('dialog', (d) => d.accept()) // confirm() prompts for Clear, Remove, Delete
  }
  async function step(name, fn, pages = []) {
    n++
    try {
      const skipped = await fn()
      results.push(skipped ? ['SKIP', name, skipped] : ['PASS', name])
    } catch (err) {
      results.push(['FAIL', name, err.message.split('\n')[0]])
      for (const [who, page] of pages) {
        await page.screenshot({ path: `${outputDir}/step${n}-${who}.png` }).catch(() => {})
      }
    }
  }
  async function joinWithPassword(page, url) {
    await page.goto(url)
    await page.getByPlaceholder('Password').fill(PASSWORD)
    await page.getByRole('button', { name: 'Join room' }).click()
    await page.getByRole('tab', { name: 'Chat' }).waitFor()
    await page.getByText('Private room').waitFor({ state: 'detached' })
  }

  const desktop = { viewport: { width: 1400, height: 900 } }
  const ctxA = await browser.newContext({ ...desktop, permissions: ['clipboard-read', 'clipboard-write'] })
  const ctxB = await browser.newContext(desktop)
  const A = await ctxA.newPage(); watch(A, 'A') // the room's creator (owner)
  const B = await ctxB.newPage(); watch(B, 'B') // a guest
  let C                                         // a later visitor
  let roomUrl, roomId

  await step('homepage: says the server is waking up when /health is slow', async () => {
    const ctx = await browser.newContext(desktop)
    const page = await ctx.newPage(); watch(page, 'wake')
    await page.route('**/health', async (route) => { await sleep(4500); await route.continue() })
    await page.goto(APP)
    await page.getByText('Waking up the server').waitFor({ timeout: 5000 })
    await page.getByText('Waking up the server').waitFor({ state: 'detached', timeout: 10000 })
    await ctx.close()
  })

  await step('homepage: bad join code shows an error', async () => {
    await A.goto(APP)
    await A.getByLabel('Room code or invite link').fill('nope-not-a-room')
    await A.getByRole('button', { name: 'Join', exact: true }).click()
    await A.getByText('No room with that code').waitFor({ timeout: 5000 })
  }, [['A', A]])

  await step('homepage: create a private room as owner', async () => {
    await A.getByLabel('Room password (optional)').fill(PASSWORD)
    await A.getByRole('radio', { name: '1 hour' }).click()
    await A.getByRole('button', { name: /Create Room/ }).first().click()
    await A.waitForURL(/\/room\//)
    roomUrl = A.url()
    roomId = roomUrl.split('/room/')[1]
    await A.getByTitle(OWNER_MENU).waitFor({ timeout: 5000 })
  }, [['A', A]])

  await step('private room: wrong password refused, right one accepted', async () => {
    await B.goto(roomUrl)
    await B.getByPlaceholder('Password').fill('wrong-one')
    await B.getByRole('button', { name: 'Join room' }).click()
    await B.getByText('That password isn’t right').waitFor({ timeout: 5000 })
    await B.getByPlaceholder('Password').fill(PASSWORD)
    await B.getByRole('button', { name: 'Join room' }).click()
    await B.getByText('Private room').waitFor({ state: 'detached', timeout: 5000 })
    expect(!(await B.getByTitle(OWNER_MENU).count()), 'guest sees owner menu')
  }, [['B', B]])

  await step('chat: message arrives and reactions sync', async () => {
    await A.getByLabel('Message', { exact: true }).fill('hello from A')
    await A.keyboard.press('Enter')
    const msgOnB = B.getByText('hello from A')
    await msgOnB.waitFor({ timeout: 5000 })
    await msgOnB.hover()
    await B.getByRole('button', { name: 'Add reaction' }).first().click()
    await B.getByRole('button', { name: '👍' }).click()
    await A.getByRole('button', { name: '👍 1' }).waitFor({ timeout: 5000 })
  }, [['A', A], ['B', B]])

  await step('watch together: a YouTube video loads for everyone under the security policy', async () => {
    if (!(await canReach('https://www.youtube.com'))) return 'no internet access to youtube.com'
    await A.getByRole('tab', { name: 'Watch' }).click()
    await B.getByRole('tab', { name: 'Watch' }).click()
    await A.getByLabel('Video link to add to the queue').fill(YOUTUBE)
    await A.keyboard.press('Enter')
    for (const page of [A, B]) {
      await page.locator('iframe[src*="youtube"]').first().waitFor({ state: 'attached', timeout: 20000 })
    }
    await sleep(3000) // let the YouTube player script load, so a blocked script would show up
  }, [['A', A], ['B', B]])

  await step('canvas: a stroke drawn by A appears for B', async () => {
    await A.getByRole('tab', { name: 'Canvas' }).click()
    await B.getByRole('tab', { name: 'Canvas' }).click()
    await sleep(500)
    expect((await countColor(B, YELLOW)) === 0, 'board not empty at start')
    await drawStroke(A)
    await waitForCount(B, YELLOW, (n) => n > 50, 'stroke on B')
  }, [['A', A], ['B', B]])

  await step('canvas: sticky note, then undo and redo sync to others', async () => {
    await A.getByRole('button', { name: 'Colour #f06292' }).click()
    await A.getByRole('button', { name: /Sticky note/ }).click()
    const b = await boardBox(A)
    await A.mouse.click(b.x + b.width * 0.6, b.y + b.height * 0.3)
    await sleep(200)
    await A.keyboard.type('Hello note')
    await A.keyboard.press('Escape')
    await waitForCount(B, PINK, (n) => n > 500, 'note on B')

    // Undo the text edit, then the note itself
    await A.mouse.click(b.x + 5, b.y + b.height - 5) // focus the board, not a text field
    await A.keyboard.press('Control+z')
    await A.keyboard.press('Control+z')
    await waitForCount(B, PINK, (n) => n < 50, 'note removed on B by undo')
    await A.keyboard.press('Control+Shift+z')
    await waitForCount(B, PINK, (n) => n > 500, 'note back on B by redo')
  }, [['A', A], ['B', B]])

  await step('owner lock: guest becomes read-only and cannot draw', async () => {
    await A.getByTitle(OWNER_MENU).click()
    await A.getByRole('switch').check()
    await A.keyboard.press('Escape')
    await B.getByText('Locked by the owner').waitFor({ timeout: 5000 })
    const before = await countColor(A, YELLOW)
    await drawStroke(B, 120)
    await sleep(800)
    const after = await countColor(A, YELLOW)
    expect(Math.abs(after - before) < 30, `guest stroke reached A (${before} -> ${after})`)
    await A.getByTitle(OWNER_MENU).click()
    await A.getByRole('switch').uncheck()
    await A.keyboard.press('Escape')
    await B.getByText('Locked by the owner').waitFor({ state: 'detached', timeout: 5000 })
  }, [['A', A], ['B', B]])

  await step('mobile: pinch zooms without drawing, page does not scroll sideways', async () => {
    const ctxM = await browser.newContext({ ...devices['iPhone 13'] })
    const M = await ctxM.newPage(); watch(M, 'phone')
    try {
      await joinWithPassword(M, roomUrl)
      await M.getByRole('tab', { name: 'Canvas' }).click()
      await sleep(500)
      const overflow = await M.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
      expect(overflow <= 0, `horizontal overflow ${overflow}px`)
      const yellowOnA = await countColor(A, YELLOW)

      await M.evaluate(() => {
        const el = document.querySelector('canvas.upper-canvas')
        const r = el.getBoundingClientRect()
        const cx = r.left + r.width / 2, cy = r.top + r.height / 2
        const mk = (id, x, y) => new Touch({ identifier: id, target: el, clientX: x, clientY: y })
        const fire = (type, touches, changed) => el.dispatchEvent(new TouchEvent(type, {
          touches, targetTouches: touches, changedTouches: changed, bubbles: true, cancelable: true,
        }))
        const a0 = mk(1, cx - 20, cy), b0 = mk(2, cx + 20, cy)
        fire('touchstart', [a0], [a0])
        fire('touchmove', [mk(1, cx - 25, cy)], [mk(1, cx - 25, cy)])
        fire('touchstart', [a0, b0], [b0])
        for (let i = 1; i <= 10; i++) {
          const a = mk(1, cx - 20 - i * 8, cy), b = mk(2, cx + 20 + i * 8, cy)
          fire('touchmove', [a, b], [a, b])
        }
        const a = mk(1, cx - 100, cy), b = mk(2, cx + 100, cy)
        fire('touchend', [a], [b])
        fire('touchend', [], [a])
      })
      await M.getByRole('button', { name: 'Fit the whole board' }).waitFor({ timeout: 3000 })
      await sleep(600)
      const after = await countColor(A, YELLOW)
      expect(Math.abs(after - yellowOnA) < 30, `pinch drew something (${yellowOnA} -> ${after})`)
    } finally {
      await ctxM.close()
    }
  }, [['A', A]])

  await step('clear asks first, then empties the board for everyone', async () => {
    await A.getByRole('button', { name: 'Clear' }).click() // confirm() is accepted by watch()
    await waitForCount(B, YELLOW, (n) => n < 30, 'board cleared on B')
    await waitForCount(B, PINK, (n) => n < 30, 'notes cleared on B')
  }, [['A', A], ['B', B]])

  await step('owner removes a guest, who sees the removed screen', async () => {
    await A.getByTitle(OWNER_MENU).click()
    await A.getByRole('button', { name: 'Remove' }).first().click()
    await B.getByText('You were removed').waitFor({ timeout: 5000 })
    await A.keyboard.press('Escape')
  }, [['A', A], ['B', B]])

  await step('board is saved: empty room, then a new visitor still sees it', async () => {
    await A.getByRole('button', { name: 'Draw' }).click()
    await A.getByRole('button', { name: 'Colour #f5c842' }).click()
    await drawStroke(A)
    await sleep(800)
    await A.goto('about:blank') // owner leaves; B was removed, so the room is empty
    await sleep(800)

    // Seed older chat history straight into the database for the next step
    const mongo = await MongoClient.connect(mongoUri)
    try {
      const base = Date.now() - 3600e3
      await mongo.db().collection('messages').insertMany(Array.from({ length: 70 }, (_, i) => ({
        _id: ObjectId.createFromTime(Math.floor((base + i * 1000) / 1000)),
        roomId, sender: { username: 'Seed', color: '#888888' }, content: `seed ${i}`,
        timestamp: new Date(base + i * 1000), reactions: {}, expiresAt: null,
      })))
    } finally {
      await mongo.close()
    }

    const ctxC = await browser.newContext({ viewport: { width: 1200, height: 800 } })
    C = await ctxC.newPage(); watch(C, 'C')
    await joinWithPassword(C, roomUrl)
    await C.getByRole('tab', { name: 'Canvas' }).click()
    await waitForCount(C, YELLOW, (n) => n > 50, 'saved stroke for new visitor')
  }, [['A', A]])

  await step('chat: older messages load on request', async () => {
    await C.getByRole('tab', { name: 'Chat' }).click()
    const before = await C.getByText(/^seed \d+$/).count()
    expect(before > 0 && before <= 50, `first page had ${before} seed messages`)
    await C.getByRole('button', { name: 'Load earlier messages' }).click()
    await C.getByText('seed 0', { exact: true }).waitFor({ timeout: 5000 })
    const after = await C.getByText(/^seed \d+$/).count()
    expect(after === 70, `after loading: ${after}`)
  }, [['C', C]])

  await step('owner link: opening it in another browser makes that browser an owner', async () => {
    await A.goto(roomUrl) // owner key and password are still in A's browser storage
    await A.getByTitle(OWNER_MENU).click()
    await A.getByRole('button', { name: /Copy owner link/ }).click()
    await A.getByRole('button', { name: /Owner link copied/ }).waitFor({ timeout: 3000 })
    const link = await A.evaluate(() => navigator.clipboard.readText())
    expect(link.startsWith(`${roomUrl}#owner=`), `unexpected link ${link}`)
    await A.keyboard.press('Escape')

    // A fresh browser: no password needed (owners skip it), and the key leaves the address bar
    const ctxD = await browser.newContext(desktop)
    const D = await ctxD.newPage(); watch(D, 'D')
    try {
      await D.goto(link)
      await D.getByTitle(OWNER_MENU).waitFor({ timeout: 5000 })
      expect(!D.url().includes('#'), `key left in the address bar: ${D.url()}`)
      // and it's kept: a reload is still the owner
      await D.reload()
      await D.getByTitle(OWNER_MENU).waitFor({ timeout: 5000 })
    } finally {
      await ctxD.close()
    }

    // A made-up key doesn't make you an owner
    const ctxE = await browser.newContext(desktop)
    const E = await ctxE.newPage(); watch(E, 'E')
    try {
      await E.goto(`${roomUrl}#owner=not-the-key`)
      await E.getByPlaceholder('Password').waitFor({ timeout: 5000 })
    } finally {
      await ctxE.close()
    }
  }, [['A', A]])

  await step('owner deletes the room; everyone is told', async () => {
    await A.getByTitle(OWNER_MENU).click()
    await A.getByRole('button', { name: 'Delete room' }).click()
    await C.getByText('Room deleted').waitFor({ timeout: 5000 })
    const res = await fetch(`${API}/api/rooms/${roomId}`)
    expect(res.status === 404, `room lookup after delete: ${res.status}`)
  }, [['A', A], ['C', C]])

  return { results, problems }
}
