import { randomUUID } from "crypto";
import Message from "../models/Message.js";
import Room from "../models/Room.js";
import { verifyPassword, verifyOwnerKey } from "../utils/password.js";
import { fetchVideoTitle } from "../utils/videoTitle.js";
import { isObjectId, sanitizeCanvasObject, sanitizeCanvasUpdate } from "../utils/canvasObject.js";
import { createRateLimiter, clientIp } from "../utils/rateLimit.js";
import * as boardStore from "../utils/boardStore.js";
import { deleteRoomData } from "../utils/roomData.js";

// In-memory global presence and state stores
// (Shared across ALL socket connections)
const roomUsers = {};
const canvasStates = {}; // roomId -> [object], loaded from the database on first join
const boardLoads = {}; // roomId -> promise while a board is being loaded
const videoStates = {};
const roomHosts = {}; // roomId -> socket.id of the user who controls playback
const videoQueues = {}; // roomId -> [{ id, url }]
const roomSettings = {}; // roomId -> { boardLocked, banned: Set<userId> }
const lastTouched = {}; // roomId -> ms when lastActiveAt was last written

const MAX_URL_LENGTH = 2048;
const MAX_QUEUE_LENGTH = 50;
const MAX_ROOM_ID_LENGTH = 64;
const MAX_NAME_LENGTH = 40;
const MAX_USER_ID_LENGTH = 64;
export const MAX_MESSAGE_LENGTH = 2000;
export const MAX_CANVAS_OBJECTS = 2000;
const MAX_OBJECT_BYTES = 200_000;
const MAX_BATCH = 500; // objects per remove/restore event
const MAX_FAILED_JOINS = 5;
const WRONG_PASSWORD_DELAY_MS = 500;
export const HISTORY_PAGE = 50;
const TOUCH_INTERVAL_MS = 60_000;
// After anyone plays, pauses or seeks, ignore the host's heartbeat for this long, so a
// heartbeat sent just before the host heard about the change can't undo it
const SYNC_GRACE_MS = 2000;
const DEFAULT_COLOR = "#888888";
export const REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🎉"];

// Wrong room passwords per client IP, across all connections and rooms
export const PASSWORD_ATTEMPTS_PER_WINDOW = 10;
const passwordLimiter = createRateLimiter({ limit: PASSWORD_ATTEMPTS_PER_WINDOW, windowMs: 10 * 60 * 1000 });

// Events allowed per connection per 10 seconds. Generous for real use (the client sends
// cursors every 30 ms, strokes when the pen lifts), but stops floods.
export const EVENT_LIMITS = {
  message: 20,
  draw: 60,
  edit: 120,
  react: 30,
  queue: 20,
  playback: 30,
  profile: 10,
  typing: 60,
  cursor: 400,
  history: 20,
  owner: 20,
};
const limiters = Object.fromEntries(
  Object.entries(EVENT_LIMITS).map(([kind, limit]) => [kind, createRateLimiter({ limit, windowMs: 10_000 })])
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function isValidTime(t) {
  return typeof t === "number" && Number.isFinite(t) && t >= 0;
}

function isFiniteNumber(n) {
  return typeof n === "number" && Number.isFinite(n);
}

function isValidUrl(u) {
  if (typeof u !== "string" || u.length > MAX_URL_LENGTH) return false;
  try {
    const { protocol } = new URL(u);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

function cleanString(s, max) {
  return typeof s === "string" ? s.trim().slice(0, max) : "";
}

function isValidColor(c) {
  return typeof c === "string" && /^#[0-9a-fA-F]{3,8}$/.test(c);
}

// Clean copy of a stroke or sticky note within the size limit, or null
function cleanCanvasObject(obj) {
  const clean = sanitizeCanvasObject(obj);
  return clean && JSON.stringify(clean).length <= MAX_OBJECT_BYTES ? clean : null;
}

// Plain JSON shape for clients (Mongoose Maps don't serialize as objects everywhere)
function serializeMessage(m) {
  const reactions = m.reactions instanceof Map ? Object.fromEntries(m.reactions) : (m.reactions ?? {});
  const { userId, username, color } = m.sender ?? {};
  return {
    _id: String(m._id),
    roomId: m.roomId,
    sender: { userId, username, color },
    content: m.content,
    timestamp: m.timestamp,
    reactions: Object.fromEntries(
      Object.entries(reactions).map(([emoji, users]) => [emoji, [...(users ?? [])]]).filter(([, users]) => users.length)
    ),
  };
}

// The newest `HISTORY_PAGE` messages (before `beforeId`, if given), oldest first
async function messagePage(roomId, beforeId) {
  const query = beforeId ? { roomId, _id: { $lt: beforeId } } : { roomId };
  const docs = await Message.find(query).sort({ _id: -1 }).limit(HISTORY_PAGE + 1);
  const hasMore = docs.length > HISTORY_PAGE;
  return { messages: docs.slice(0, HISTORY_PAGE).reverse().map(serializeMessage), hasMore };
}

function isRoomOpen(room) {
  return !!room && (!room.expiresAt || room.expiresAt > new Date());
}

// Records that a room is in use (at most once a minute), so idle cleanup leaves it alone
function touchRoom(roomId) {
  const now = Date.now();
  if (now - (lastTouched[roomId] ?? 0) < TOUCH_INTERVAL_MS) return;
  lastTouched[roomId] = now;
  Room.updateOne({ roomId }, { $set: { lastActiveAt: new Date(now) } })
    .catch((err) => console.error("Failed to record room activity:", err.message));
}

// Loads a room's saved board into memory once, however many people join at the same time
async function ensureBoard(roomId) {
  while (!canvasStates[roomId]) {
    boardLoads[roomId] ??= boardStore.loadBoard(roomId)
      .then((list) => { canvasStates[roomId] ??= list; })
      .finally(() => { delete boardLoads[roomId]; });
    await boardLoads[roomId];
  }
}

// Current state with the real time elapsed since the host last reported it added in
function currentVideoState(roomId) {
  const base = videoStates[roomId];
  if (!base) return null;
  const { resumeIndex, controlAt, ...state } = base;
  if (state.playing) state.timestamp += (Date.now() - state.lastUpdated) / 1000;
  return state;
}

// Makes a queue item the current video for everyone in the room
function loadItem(io, roomId, item, autoplay) {
  videoStates[roomId] = {
    url: item.url,
    itemId: item.id,
    playing: autoplay,
    timestamp: 0,
    lastUpdated: Date.now(),
    controlAt: Date.now(),
  };
  io.to(roomId).emit("video:setUrl", { url: item.url, itemId: item.id, autoplay });
}

function publicUsers(roomId) {
  return [...(roomUsers[roomId]?.values() ?? [])];
}

function forgetRoom(roomId) {
  delete roomUsers[roomId];
  delete canvasStates[roomId];
  delete videoStates[roomId];
  delete roomHosts[roomId];
  delete videoQueues[roomId];
  delete roomSettings[roomId];
  delete lastTouched[roomId];
}

// Whether anyone is connected to a room right now (idle cleanup skips these)
export function isRoomActive(roomId) {
  return (roomUsers[roomId]?.size ?? 0) > 0;
}

// `trustProxy`: number of reverse proxies in front of the server, used to find client IPs
export function registerSocketHandlers(io, { trustProxy = 0 } = {}) {
  io.on("connection", (socket) => {
    console.log("Client connected:", socket.id);
    const ip = clientIp(socket.handshake.address, socket.handshake.headers["x-forwarded-for"], trustProxy);

    // Per-connection flood protection
    const allow = (kind) => {
      const limiter = limiters[kind];
      if (limiter.isLimited(socket.id)) return false;
      limiter.hit(socket.id);
      return true;
    };

    // ── JOIN ROOM ──────────────────────────────────────
    socket.on("room:join", async ({ roomId, userId, username, color, password, ownerKey } = {}) => {
      if (socket.data?.roomId) return; // one room per connection

      if (typeof roomId !== "string" || !roomId || roomId.length > MAX_ROOM_ID_LENGTH) {
        socket.emit("room:error", { error: "not_found" });
        return;
      }

      let room;
      try {
        room = await Room.findOne({ roomId });
      } catch (err) {
        console.error("Room lookup failed:", err);
        socket.emit("room:error", { error: "unavailable" });
        return;
      }
      if (!isRoomOpen(room)) {
        socket.emit("room:error", { error: "not_found" });
        return;
      }

      const cleanUserId = cleanString(userId, MAX_USER_ID_LENGTH) || socket.id;
      const settings = (roomSettings[roomId] ??= {
        boardLocked: !!room.settings?.boardLocked,
        banned: new Set(room.bannedUserIds ?? []),
      });
      if (settings.banned.has(cleanUserId)) {
        socket.emit("room:error", { error: "removed" });
        return;
      }

      const isOwner = verifyOwnerKey(ownerKey, room.ownerKeyHash);

      if (room.settings?.isPrivate && !isOwner) {
        if (passwordLimiter.isLimited(ip)) {
          socket.emit("room:error", { error: "too_many_attempts" });
          return;
        }
        let ok = false;
        try {
          ok = await verifyPassword(password, room.settings.password);
        } catch (err) {
          console.error("Password check failed:", err);
        }
        if (!ok) {
          // Slow down guessing, and drop connections that keep guessing
          socket.data.failedJoins = (socket.data.failedJoins ?? 0) + 1;
          if (password) passwordLimiter.hit(ip); // arriving without one is the normal first step
          if (password) await sleep(WRONG_PASSWORD_DELAY_MS);
          socket.emit("room:error", { error: password ? "wrong_password" : "password_required" });
          if (socket.data.failedJoins >= MAX_FAILED_JOINS) socket.disconnect(true);
          return;
        }
      }

      await ensureBoard(roomId);

      // The client may have left (or joined twice) while we were waiting on the database
      if (!socket.connected || socket.data?.roomId) return;

      const user = {
        id: socket.id,
        userId: cleanUserId,
        username: cleanString(username, MAX_NAME_LENGTH) || "Guest",
        color: isValidColor(color) ? color : DEFAULT_COLOR,
        isOwner,
      };

      socket.join(roomId); // Socket.io "room" — a named group
      socket.data = { ...user, roomId, expiresAt: room.expiresAt ?? null };
      roomSettings[roomId] ??= settings; // in case the room emptied while we were loading
      touchRoom(roomId);

      // Track presence
      if (!roomUsers[roomId]) roomUsers[roomId] = new Map();
      roomUsers[roomId].set(socket.id, user);

      // Tell everyone else this user joined
      socket.to(roomId).emit("user:joined", { username: user.username, color: user.color });

      // Send updated user list to everyone in the room
      io.to(roomId).emit("room:users", publicUsers(roomId));

      // First user in the room (or any user, if the host is gone) becomes the host
      if (!roomHosts[roomId] || !roomUsers[roomId].has(roomHosts[roomId])) {
        roomHosts[roomId] = socket.id;
        io.to(roomId).emit("video:host", { hostId: socket.id });
      } else {
        socket.emit("video:host", { hostId: roomHosts[roomId] });
      }

      // Bring the joiner up to date with settings, what's playing and what's been drawn
      socket.emit("room:settings", { boardLocked: roomSettings[roomId].boardLocked });
      const videoState = currentVideoState(roomId);
      if (videoState) socket.emit("video:state", videoState);
      socket.emit("queue:update", { queue: videoQueues[roomId] ?? [] });
      socket.emit("canvas:state", { history: canvasStates[roomId] ?? [] });

      // Send the latest messages to the joining user only
      try {
        socket.emit("room:history", await messagePage(roomId));
      } catch (err) {
        console.error("Failed to load message history:", err);
        socket.emit("room:history", { messages: [], hasMore: false });
      }
    });

    // ── OLDER MESSAGES ─────────────────────────────────
    socket.on("messages:older", async ({ before } = {}) => {
      const roomId = socket.data?.roomId;
      if (!roomId || !isObjectId(before) || !allow("history")) return;
      try {
        socket.emit("messages:older", await messagePage(roomId, before));
      } catch (err) {
        console.error("Failed to load older messages:", err.message); // e.g. a malformed id
        socket.emit("messages:older", { messages: [], hasMore: false });
      }
    });

    // ── SEND MESSAGE ───────────────────────────────────
    socket.on("message:send", async ({ content } = {}) => {
      const { roomId, userId, username, color, expiresAt } = socket.data ?? {};
      if (!roomId || typeof content !== "string") return;
      if (!content.trim() || content.length > MAX_MESSAGE_LENGTH) return;
      if (!allow("message")) {
        socket.emit("message:error", { error: "You’re sending messages too fast. Wait a few seconds." });
        return;
      }

      try {
        const msg = await Message.create({
          roomId,
          sender: { userId, username, color },
          content,
          timestamp: new Date(),
          expiresAt,
        });
        touchRoom(roomId);

        // Broadcast to ALL users in the room (including sender)
        io.to(roomId).emit("message:receive", serializeMessage(msg));
      } catch (err) {
        console.error("Failed to save message:", err);
        socket.emit("message:error", { error: "Message could not be sent" });
      }
    });

    // ── REACTIONS ──────────────────────────────────────
    // Toggles the sender's reaction on a message in their own room
    socket.on("message:react", async ({ messageId, emoji } = {}) => {
      const { roomId, userId } = socket.data ?? {};
      if (!roomId || !isObjectId(messageId) || !REACTIONS.includes(emoji) || !allow("react")) return;

      try {
        const msg = await Message.findOne({ _id: messageId, roomId });
        if (!msg) return;

        const users = [...(msg.reactions.get(emoji) ?? [])];
        const index = users.indexOf(userId);
        if (index === -1) users.push(userId);
        else users.splice(index, 1);
        msg.reactions.set(emoji, users);
        await msg.save();

        io.to(roomId).emit("message:reactions", {
          messageId,
          reactions: serializeMessage(msg).reactions,
        });
      } catch (err) {
        // Most likely a malformed id; nothing to tell other users
        console.error("Failed to update reaction:", err.message);
      }
    });

    // ── PROFILE ────────────────────────────────────────
    socket.on("user:update", ({ username, color } = {}) => {
      const roomId = socket.data?.roomId;
      const user = roomId && roomUsers[roomId]?.get(socket.id);
      if (!user || !allow("profile")) return;

      const name = cleanString(username, MAX_NAME_LENGTH);
      if (name && name !== user.username) {
        // Typing indicators are keyed by name, so clear the old one
        socket.to(roomId).emit("typing:stop", { username: user.username });
        user.username = name;
      }
      if (isValidColor(color)) user.color = color;
      Object.assign(socket.data, { username: user.username, color: user.color });

      io.to(roomId).emit("room:users", publicUsers(roomId));
    });

    // ── TYPING INDICATORS ──────────────────────────────
    socket.on("typing:start", () => {
      if (!socket.data?.roomId || !allow("typing")) return;
      socket
        .to(socket.data.roomId)
        .emit("typing:start", { username: socket.data.username });
    });

    socket.on("typing:stop", () => {
      if (!socket.data?.roomId || !allow("typing")) return;
      socket
        .to(socket.data.roomId)
        .emit("typing:stop", { username: socket.data.username });
    });

    // ── OWNER CONTROLS ─────────────────────────────────
    // Only the room's creator (who holds the owner key) may use these
    function ownerRoom() {
      const roomId = socket.data?.roomId;
      return roomId && socket.data.isOwner && allow("owner") ? roomId : null;
    }

    socket.on("room:setBoardLocked", ({ locked } = {}) => {
      const roomId = ownerRoom();
      if (!roomId || typeof locked !== "boolean") return;
      roomSettings[roomId].boardLocked = locked;
      Room.updateOne({ roomId }, { $set: { "settings.boardLocked": locked } })
        .catch((err) => console.error("Failed to save board lock:", err.message));
      io.to(roomId).emit("room:settings", { boardLocked: locked });
    });

    // Removes someone and keeps them out (by their browser identity)
    socket.on("room:kick", ({ id } = {}) => {
      const roomId = ownerRoom();
      const target = roomId && id !== socket.id && io.sockets.sockets.get(id);
      if (!target || target.data?.roomId !== roomId) return;

      roomSettings[roomId].banned.add(target.data.userId);
      Room.updateOne({ roomId }, { $addToSet: { bannedUserIds: target.data.userId } })
        .catch((err) => console.error("Failed to save ban:", err.message));
      target.emit("room:error", { error: "removed" });
      target.disconnect(true);
    });

    socket.on("room:delete", async () => {
      const roomId = ownerRoom();
      if (!roomId) return;
      try {
        await boardStore.clearBoard(roomId); // waits for any pending board writes first
        await deleteRoomData(roomId);
      } catch (err) {
        console.error("Failed to delete room:", err);
        socket.emit("room:actionError", { error: "The room couldn’t be deleted. Try again." });
        return;
      }
      io.to(roomId).emit("room:error", { error: "deleted" });
      io.in(roomId).disconnectSockets(true);
      forgetRoom(roomId);
    });

    // ── DISCONNECT ─────────────────────────────────────
    socket.on("disconnect", () => {
      const { roomId, username } = socket.data || {};
      if (!roomId) return;

      roomUsers[roomId]?.delete(socket.id);

      // Hand host over to the longest-present user if the host left
      if (roomHosts[roomId] === socket.id) {
        const nextHost = roomUsers[roomId]?.keys().next().value;
        if (nextHost) {
          roomHosts[roomId] = nextHost;
          io.to(roomId).emit("video:host", { hostId: nextHost });
        } else {
          delete roomHosts[roomId];
        }
      }
      // Clear anything this user left behind on other screens
      socket.to(roomId).emit("typing:stop", { username });
      socket.to(roomId).emit("cursor:leave", { id: socket.id });
      socket.to(roomId).emit("user:left", { username });
      io.to(roomId).emit("room:users", publicUsers(roomId));

      // Clean up empty rooms from memory (the board is saved and reloads on the next join)
      if (roomUsers[roomId]?.size === 0) forgetRoom(roomId);
    });

    // ── CANVAS EVENTS ──────────────────────────────────
    // Like video events, the room always comes from socket.data, never the payload.
    function boardRoom() {
      const roomId = socket.data?.roomId;
      if (!roomId) return null;
      if (roomSettings[roomId]?.boardLocked && !socket.data.isOwner) {
        // Undo whatever they did locally
        socket.emit("canvas:state", { history: canvasStates[roomId] ?? [], locked: true });
        return null;
      }
      return roomId;
    }

    // Adds sanitised objects to the board; returns those accepted
    function addObjects(roomId, objects) {
      const history = (canvasStates[roomId] ??= []);
      const ids = new Set(history.map((o) => o.id));
      const added = [];
      for (const obj of objects) {
        const clean = cleanCanvasObject(obj);
        if (!clean || ids.has(clean.id) || history.length >= MAX_CANVAS_OBJECTS) continue;
        ids.add(clean.id);
        history.push(clean);
        added.push(clean);
      }
      boardStore.saveObjects(roomId, added, socket.data.expiresAt);
      return added;
    }

    // A new freehand stroke or sticky note
    socket.on("canvas:draw", ({ object } = {}) => {
      const roomId = boardRoom();
      if (!roomId) return;

      const history = canvasStates[roomId] ?? [];
      const throttled = !allow("draw");
      const added = throttled ? [] : addObjects(roomId, [object]);
      if (!added.length) {
        // Rejected: resync the sender so what they drew locally disappears
        socket.emit("canvas:state", { history, full: history.length >= MAX_CANVAS_OBJECTS, throttled });
        return;
      }

      // Broadcast to everyone EXCEPT the sender
      socket.to(roomId).emit("canvas:draw", { object: added[0] });
    });

    // Several objects at once (undoing an erase or a clear)
    socket.on("canvas:restore", ({ objects } = {}) => {
      const roomId = boardRoom();
      if (!roomId || !Array.isArray(objects) || !objects.length || objects.length > MAX_BATCH) return;

      const throttled = !allow("draw");
      const added = throttled ? [] : addObjects(roomId, objects);
      if (added.length) socket.to(roomId).emit("canvas:add", { objects: added });
      if (added.length < objects.length) {
        const history = canvasStates[roomId] ?? [];
        socket.emit("canvas:state", { history, full: history.length >= MAX_CANVAS_OBJECTS, throttled });
      }
    });

    // Eraser / delete key: removes whole objects by id
    socket.on("canvas:remove", ({ ids } = {}) => {
      const roomId = boardRoom();
      const history = roomId && canvasStates[roomId];
      if (!history || !Array.isArray(ids) || !ids.length || ids.length > MAX_BATCH || !allow("edit")) return;

      const remove = new Set(ids.filter(isObjectId));
      const kept = history.filter((p) => !remove.has(p.id));
      if (kept.length === history.length) return;

      canvasStates[roomId] = kept;
      boardStore.removeObjects(roomId, [...remove]);
      socket.to(roomId).emit("canvas:remove", { ids: [...remove] });
    });

    // Select tool: an object was moved, scaled, rotated or flipped, or a note's text edited
    socket.on("canvas:update", ({ id, props } = {}) => {
      const roomId = boardRoom();
      const target = roomId && isObjectId(id) && canvasStates[roomId]?.find((o) => o.id === id);
      const changes = target && sanitizeCanvasUpdate(props, target.type);
      if (!changes || !allow("edit")) return;

      Object.assign(target, changes);
      boardStore.updateObject(roomId, target);
      socket.to(roomId).emit("canvas:update", { id, props: changes });
    });

    socket.on("canvas:requestState", () => {
      const roomId = socket.data?.roomId;
      if (!roomId) return;
      socket.emit("canvas:state", { history: canvasStates[roomId] ?? [] });
    });

    socket.on("canvas:clear", () => {
      const roomId = boardRoom();
      if (!roomId || !allow("edit")) return;
      canvasStates[roomId] = [];
      boardStore.clearBoard(roomId);
      io.to(roomId).emit("canvas:clear");
    });

    socket.on("cursor:move", ({ x, y } = {}) => {
      const { roomId, username, color } = socket.data ?? {};
      if (!roomId || !isFiniteNumber(x) || !isFiniteNumber(y) || !allow("cursor")) return;
      socket.to(roomId).emit("cursor:move", { id: socket.id, x, y, username, color });
    });

    // ── VIDEO EVENTS ───────────────────────────────────
    // The server is the source of truth: the room comes from socket.data (never the
    // payload). Anyone in the room can add videos and play, pause or seek; only the
    // host picks or removes queue items, advances the queue and sends the heartbeat.
    function hostRoom() {
      const roomId = socket.data?.roomId;
      return roomId && roomHosts[roomId] === socket.id ? roomId : null;
    }

    function memberRoom() {
      const roomId = socket.data?.roomId;
      return roomId && roomUsers[roomId]?.has(socket.id) ? roomId : null;
    }

    // A play, pause or seek from anyone in the room, relayed to everyone else
    function controlPlayback(event, timestamp, changes) {
      const roomId = memberRoom();
      if (!roomId || !videoStates[roomId] || !isValidTime(timestamp) || !allow("playback")) return;

      const now = Date.now();
      Object.assign(videoStates[roomId], { ...changes, timestamp, lastUpdated: now, controlAt: now });
      socket.to(roomId).emit(event, { timestamp });
    }

    // ── QUEUE ──────────────────────────────────────────
    socket.on("queue:add", ({ url } = {}) => {
      const roomId = memberRoom();
      if (!roomId || !isValidUrl(url) || !allow("queue")) return;

      const queue = (videoQueues[roomId] ??= []);
      if (queue.length >= MAX_QUEUE_LENGTH) return;

      const item = { id: randomUUID(), url, title: null };
      queue.push(item);
      io.to(roomId).emit("queue:update", { queue });

      // Fill in a readable title once the provider answers (if the item is still queued)
      fetchVideoTitle(url).then((title) => {
        if (!title || !videoQueues[roomId]?.includes(item)) return;
        item.title = title;
        io.to(roomId).emit("queue:update", { queue: videoQueues[roomId] });
      });

      // Nothing playing yet: start this one straight away
      if (!videoStates[roomId]) loadItem(io, roomId, item, false);
    });

    // The host hands playback control to another user in the room
    socket.on("video:setHost", ({ id } = {}) => {
      const roomId = hostRoom();
      if (!roomId || id === socket.id || !roomUsers[roomId]?.has(id)) return;
      roomHosts[roomId] = id;
      io.to(roomId).emit("video:host", { hostId: id });
    });

    socket.on("queue:remove", ({ id } = {}) => {
      const roomId = hostRoom();
      const queue = roomId && videoQueues[roomId];
      if (!queue) return;

      const index = queue.findIndex((item) => item.id === id);
      if (index === -1) return;
      queue.splice(index, 1);

      // Remember where the playing item was, so "next" continues from there
      // instead of starting over at the top of the queue
      const state = videoStates[roomId];
      if (state?.itemId === id) state.resumeIndex = index;
      else if (state?.resumeIndex !== undefined && index < state.resumeIndex) state.resumeIndex--;

      io.to(roomId).emit("queue:update", { queue });
    });

    socket.on("queue:play", ({ id } = {}) => {
      const roomId = hostRoom();
      const item = roomId && videoQueues[roomId]?.find((q) => q.id === id);
      if (!item) return;
      loadItem(io, roomId, item, true);
    });

    // Sent by the host when the current video ends
    socket.on("queue:next", () => {
      const roomId = hostRoom();
      const queue = roomId && videoQueues[roomId];
      if (!queue) return;

      const state = videoStates[roomId];
      const index = queue.findIndex((item) => item.id === state?.itemId);
      const next = index === -1 ? queue[state?.resumeIndex ?? queue.length] : queue[index + 1];
      if (next) loadItem(io, roomId, next, true);
    });

    socket.on("video:play", ({ timestamp } = {}) => {
      controlPlayback("video:play", timestamp, { playing: true });
    });

    socket.on("video:pause", ({ timestamp } = {}) => {
      controlPlayback("video:pause", timestamp, { playing: false });
    });

    socket.on("video:seek", ({ timestamp } = {}) => {
      controlPlayback("video:seek", timestamp, {});
    });

    // Host heartbeat: refreshes the server's copy and lets viewers correct drift
    socket.on("video:sync", ({ timestamp, playing } = {}) => {
      const roomId = hostRoom();
      const state = roomId && videoStates[roomId];
      if (!state || !isValidTime(timestamp)) return;
      if (Date.now() - state.controlAt < SYNC_GRACE_MS) return;

      Object.assign(state, {
        timestamp,
        playing: !!playing,
        lastUpdated: Date.now(),
      });

      socket.to(roomId).emit("video:sync", { timestamp, playing: !!playing });
    });

    socket.on("video:requestState", () => {
      const roomId = socket.data?.roomId;
      if (!roomId) return;

      socket.emit("video:host", { hostId: roomHosts[roomId] });
      socket.emit("queue:update", { queue: videoQueues[roomId] ?? [] });
      const state = currentVideoState(roomId);
      if (state) socket.emit("video:state", state);
    });
  });
}
