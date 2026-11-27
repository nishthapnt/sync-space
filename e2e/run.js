// Runs the browser test end to end:
//   1. a throwaway MongoDB in memory (never your real database)
//   2. the client built for production and served with the same headers as on Vercel
//      (client/vercel.json), so the Content-Security-Policy is tested too
//   3. the real server, waiting for /health
//   4. the scenario in scenario.js, in Chrome
// Usage: npm install && npm test   (needs server/ and client/ dependencies installed)
// Set CHROME_PATH to use a specific Chrome/Chromium; otherwise the installed Chrome is used.
import { spawn, spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { readFile, stat, mkdir, writeFile } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import net from 'node:net'
import { fileURLToPath } from 'node:url'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { chromium } from 'playwright-core'
import { runScenario } from './scenario.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const distDir = path.join(here, '.dist')
const outputDir = path.join(here, '.output') // screenshots and the server log, for failed runs

const freePort = () => new Promise((resolve, reject) => {
  const srv = net.createServer().listen(0, () => {
    const { port } = srv.address()
    srv.close(() => resolve(port))
  }).on('error', reject)
})
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const cleanups = []
async function cleanup() {
  for (const fn of cleanups.reverse()) {
    try { await fn() } catch { /* best effort */ }
  }
}

// Serves the built client like Vercel does: real files first, then index.html, with the
// headers from vercel.json. The page is on http://localhost here, so the policy also has
// to allow talking to the local (non-https) server.
function serveClient(port, apiPort) {
  const vercel = JSON.parse(readFileSync(path.join(root, 'client', 'vercel.json'), 'utf8'))
  const headers = Object.fromEntries((vercel.headers ?? []).flatMap((h) => h.headers.map(({ key, value }) => [key, value])))
  const csp = headers['Content-Security-Policy']
  if (!csp?.includes("connect-src 'self'")) throw new Error('vercel.json has no connect-src to extend')
  headers['Content-Security-Policy'] = csp.replace("connect-src 'self'", `connect-src 'self' http://localhost:${apiPort} ws://localhost:${apiPort}`)

  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.woff2': 'font/woff2' }
  const server = createServer(async (req, res) => {
    const urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname)
    let file = path.join(distDir, path.normalize(urlPath))
    if (!file.startsWith(distDir) || !(await stat(file).catch(() => null))?.isFile()) file = path.join(distDir, 'index.html')
    res.writeHead(200, { ...headers, 'Content-Type': types[path.extname(file)] ?? 'application/octet-stream' })
    res.end(await readFile(file))
  })
  return new Promise((resolve) => server.listen(port, () => resolve(server)))
}

async function waitForHealth(url, ms = 30000) {
  const start = Date.now()
  while (Date.now() - start < ms) {
    try {
      const res = await fetch(url)
      if (res.ok) return
    } catch { /* not up yet */ }
    await sleep(250)
  }
  throw new Error(`${url} never returned 200`)
}

async function main() {
  await mkdir(outputDir, { recursive: true })
  const [apiPort, appPort] = [await freePort(), await freePort()]
  const APP = `http://localhost:${appPort}`
  const API = `http://localhost:${apiPort}`

  console.log('Starting MongoDB (in memory)…')
  const mongo = await MongoMemoryServer.create()
  cleanups.push(() => mongo.stop())
  const mongoUri = mongo.getUri('syncspace-e2e')

  console.log('Building the client…')
  const build = spawnSync('npm', ['run', 'build', '--', '--outDir', distDir, '--emptyOutDir'], {
    cwd: path.join(root, 'client'),
    env: { ...process.env, VITE_WS_SERVER_URL: API },
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  if (build.status !== 0) { // its warnings are noisy, so only show them when it fails
    console.error(build.stdout, build.stderr)
    throw new Error('client build failed')
  }
  const web = await serveClient(appPort, apiPort)
  cleanups.push(() => new Promise((r) => web.close(r)))

  console.log('Starting the server…')
  let serverLog = ''
  const server = spawn(process.execPath, ['server.js'], {
    cwd: path.join(root, 'server'),
    // Variables set here win over anything in server/.env
    env: { ...process.env, PORT: String(apiPort), MONGO_URI: mongoUri, CLIENT_ORIGINS: APP, TRUST_PROXY: '0', ROOM_IDLE_DAYS: '30' },
  })
  server.stdout.on('data', (d) => { serverLog += d })
  server.stderr.on('data', (d) => { serverLog += d })
  cleanups.push(() => server.kill())
  cleanups.push(() => writeFile(path.join(outputDir, 'server.log'), serverLog))
  await waitForHealth(`${API}/health`)

  const executablePath = process.env.CHROME_PATH || undefined
  const browser = await chromium.launch(executablePath ? { executablePath } : { channel: 'chrome' })
  cleanups.push(() => browser.close())

  console.log(`Running the scenario against ${APP}\n`)
  const { results, problems } = await runScenario({ browser, APP, API, mongoUri, outputDir })

  for (const [status, name, detail] of results) console.log(`${status.padEnd(4)}  ${name}${detail ? `\n      ${detail}` : ''}`)
  if (problems.length) console.log(`\nErrors in the pages:\n  ${problems.join('\n  ')}`)
  const failed = results.filter((r) => r[0] === 'FAIL').length
  console.log(`\n${results.length - failed}/${results.length} steps passed${problems.length ? `, ${problems.length} page errors` : ''}`)
  return failed === 0 && problems.length === 0
}

main()
  .then(async (ok) => { await cleanup(); process.exit(ok ? 0 : 1) })
  .catch(async (err) => {
    console.error(err)
    await cleanup()
    if (existsSync(path.join(outputDir, 'server.log'))) console.error(`Server log: ${path.join(outputDir, 'server.log')}`)
    process.exit(2)
  })
