# SyncSpace

Real-time rooms for hanging out online: chat, a shared whiteboard, and videos watched in sync. No sign-up. Make a room and share the link.

- **Chat:** messages with history (scroll back with "Load earlier messages"), typing indicators, emoji reactions, and a live list of who's online.
- **Canvas:** a shared 16:9 board with freehand drawing, sticky notes, an eraser, a select tool (move, resize, rotate, delete), undo/redo of your own changes, live cursors, zoom/pan (pinch, ctrl + scroll, or buttons) and PNG export. The board is saved, so it survives server restarts.
- **Watch together:** a queue of YouTube, Vimeo or direct video links that plays in sync. Anyone in the room can add videos and play, pause or seek for everyone. One person (the host) picks or removes queue items and can hand that role to someone else.
- **Rooms:** set to last 1 hour, 24 hours or forever, with an optional password. Join by link or by code. Pick your own name and colour.
- **Room owner:** whoever creates a room (👑) can lock the board so only they can edit it, remove people, and delete the room. Ownership is a secret key kept in the creator's browser; the 👑 menu's **owner link** carries it to another device.

## Project layout

```
client/   React 19 + Vite + Tailwind front end (deployed to Vercel)
  src/pages/        HomePage (create/join), RoomPage (tabs, password prompt)
  src/components/   Chat, Canvas (fabric.js), WatchTogether (react-player), ProfileMenu
  src/utils/        identity storage, canvas zoom maths, small helpers
  test/             Vitest unit tests
server/   Express + Socket.IO + MongoDB (deployed to Render)
  routes/rooms.js   REST: create a room, look one up
  socket/handlers.js  all real-time events (rooms, chat, canvas, video)
  models/           Room, Message, CanvasObject (Mongoose)
  utils/            passwords/owner keys, canvas sanitising, board saving, rate limits,
                    idle-room cleanup, video titles
  test/             node:test suites (no database needed; it's stubbed)
e2e/      Browser test of the whole app in Chrome (run.js starts everything; scenario.js is the test)
```

## Running locally

You need Node.js 20 or newer and a MongoDB database (a local `mongod` or a free MongoDB Atlas cluster).

```bash
# 1. Server
cd server
npm install
echo "MONGO_URI=mongodb://localhost:27017/syncspace" > .env
npm run dev            # http://localhost:3001

# 2. Client (in another terminal)
cd client
npm install
npm run dev            # http://localhost:5173
```

The client talks to `http://localhost:3001` unless `VITE_WS_SERVER_URL` says otherwise.

## Configuration

### Server (`server/.env`)

| Variable | Required | Default | What it does |
| --- | --- | --- | --- |
| `MONGO_URI` | yes | (none) | MongoDB connection string. The server exits at startup if it's missing or can't connect. |
| `PORT` | no | `3001` | Port to listen on (Render sets this for you). |
| `CLIENT_ORIGINS` | no | `http://localhost:5173,https://sync-space-iota.vercel.app` | Comma-separated front-end origins allowed by CORS and Socket.IO. Setting it **replaces** the defaults. |
| `ROOM_IDLE_DAYS` | no | `30` | Rooms with no time limit are deleted, with their messages and board, after this many days with nobody using them. |
| `TRUST_PROXY` | no | `1` on Render, otherwise `0` | How many reverse proxies sit in front of the server. Used to find each visitor's real IP for rate limiting. Leave it at `0` when nothing is in front, or visitors could fake their IP. |

### Client (`client/.env`)

| Variable | Required | Default | What it does |
| --- | --- | --- | --- |
| `VITE_WS_SERVER_URL` | in production | `http://localhost:3001` | Base URL of the server, used for both the REST API and Socket.IO. It's baked in at build time. |

## Scripts

| Where | Command | What it does |
| --- | --- | --- |
| server | `npm run dev` | Start with auto-reload (nodemon) |
| server | `npm start` | Start for production |
| server | `npm test` | Socket, route and helper tests (MongoDB and network are stubbed) |
| client | `npm run dev` | Vite dev server |
| client | `npm run build` | Production build into `client/dist` |
| client | `npm test` | Vitest unit tests |
| client | `npm run lint` | ESLint |
| e2e | `npm test` | Browser test: builds the client, starts the server and a throwaway in-memory MongoDB, and drives Chrome through every feature (about 2 minutes) |

The browser test needs `npm install` in `server`, `client` and `e2e`, and Google Chrome installed (or `CHROME_PATH` pointing at Chrome/Chromium). It never touches the database in your `.env`. It fails on any page error or Content-Security-Policy violation, and saves screenshots of failed steps plus the server log to `e2e/.output/`. The YouTube step is skipped when there's no internet.

## Deploying

- **Server → Render** (Web Service): root directory `server`, build `npm install`, start `npm start`, **health check path `/health`**. Set `MONGO_URI` and, if your front end isn't at the default address, `CLIENT_ORIGINS`. `/health` returns 200 only while the database is connected, so Render restarts the server if it loses MongoDB.
- **Client → Vercel**: root directory `client`, framework Vite. Set `VITE_WS_SERVER_URL` to the Render URL. `client/vercel.json` rewrites every path to `index.html` so `/room/<code>` links work, and sets the security headers (see below).
- **Render's free plan** stops the server after about 15 idle minutes, and the next visit waits up to a minute while it starts. The home page starts waking it as soon as it opens and says so if it's slow; a room shows "Connecting to the server…". A paid plan, or an uptime monitor hitting `/health` every few minutes, avoids the wait.

**CI:** `.github/workflows/ci.yml` runs the server tests, the client lint, tests and build, and the browser test, on every push to `main` and on every pull request.

**Always deploy the server and client together.** They share the real-time protocol (for example, canvas objects must carry an `id`), so mixing versions breaks parts of a room.

## How it works

- **The server is the source of truth.** Every socket event takes the room from the connection itself, never from the message, and the server checks permissions (e.g. only the host picks or removes queue items) and validates every input.
- **What's saved and what isn't.** Rooms, chat messages and boards are stored in MongoDB and deleted automatically when a room expires, or after `ROOM_IDLE_DAYS` of no use for rooms with no time limit. Who's online, the video queue and playback position live only in the server's memory, so they reset if the server restarts. The board is also kept in memory for speed, and every change is written to MongoDB as it happens.
- **Owners** hold a random key handed out once, when the room is created; the server stores only its hash. The owner link (`/room/<code>#owner=<key>`) keeps the key after `#`, which browsers never send to a server; the room page removes it from the address bar and only saves it once the server accepts it, and never replaces a key the browser already has. Removing someone bans their browser identity from that room. A determined person can get back in by clearing their browser storage, so for real privacy use a password.
- **The server rebuilds canvas objects from a whitelist.** Only freehand paths and sticky notes are allowed, made from plain numbers, colours and text, because each object is recreated on every viewer's screen.
- **Security headers.** The server sets the standard [helmet](https://helmetjs.github.io/) headers. The front end's Content-Security-Policy (in `client/vercel.json`) only lets scripts load from the site itself and the YouTube and Vimeo players, only allows YouTube and Vimeo frames, and stops other sites from framing SyncSpace. If you add another video provider (react-player supports Twitch, Wistia and others), add its script and frame hosts to `script-src` and `frame-src`, or its videos won't load.
- **Room passwords are hashed with scrypt.** Wrong guesses are slowed down and rate-limited per IP.
- **Identity is per browser.** A random name, colour and ID are kept in `localStorage`, so a reload keeps your name. A room's password is kept in `sessionStorage` for that tab only.

### Limits

| What | Limit |
| --- | --- |
| Chat message | 2,000 characters |
| Display name | 40 characters |
| Sticky note text | 500 characters |
| Objects on one board | 2,000 |
| Video queue | 50 items |
| Room password | 4–100 characters |
| Wrong room passwords | 10 per IP per 10 minutes (and 5 per connection) |
| Room creation | 30 per IP per 10 minutes |
| Per connection, per 10 s | 20 messages, 60 new strokes/notes, 120 edits, 30 reactions, 400 cursor updates |
| Undo history | Your last 100 changes, in this tab |

Rate limits and live room state are kept in memory, so SyncSpace runs as **a single server instance**. Running several would need that state moved to a shared store such as Redis.
