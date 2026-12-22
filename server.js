#!/usr/bin/env node
'use strict';

/*
 * 月夜花园：星火对决 — 房间与权威模拟服务器
 * ------------------------------------------------------------
 * 设计目标：
 *   1. 服务端权威：资源、冷却、出怪、回合结果全部在服务端计算，客户端只发操作意图。
 *   2. 房间可恢复：token 绑定席位，45 秒断线保护；重连后原位恢复。
 *   3. 单端口部署：静态文件 + /ws + /api/status 都在同一个 Node 进程内。
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer, WebSocket } = require('ws');
const E = require('./shared/engine.js');

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 6;
const TICK_MS = 50;
const GRACE_MS = 45000;
const COUNTDOWN_SECONDS = 3;
const MAX_ROOMS = 2000;
const HTTP_TRANSPORTS_MAX = 2000;
const HTTP_POLL_HOLD_MS = 20000;
const HTTP_TRANSPORT_IDLE_MS = 40000;
const NAME_FALLBACK = '夜行旅人';
const ROUND3 = n => Math.round(n * 1000) / 1000;

const ERROR_TEXT = {
  BAD_REQUEST: '请求格式有误',
  ROOM_NOT_FOUND: '房间不存在，请检查房间号',
  ROOM_FULL: '房间已经坐满了',
  ROOM_BUSY: '房间正在对局中，暂时无法加入',
  ROOM_GRACE: '该房间正在等待掉线玩家重连',
  ALREADY_IN_ROOM: '你已经在房间里了',
  NOT_IN_ROOM: '你还没有加入房间',
  NOT_HOST: '只有房主可以进行这个操作',
  NOT_READY: '双方都准备后才能开始',
  NEED_TWO_PLAYERS: '需要两位玩家才能开始对局',
  BAD_PHASE: '当前阶段无法执行这个操作',
  INVALID_CODE: '房间号格式不正确（6 位字母数字）',
  RESUME_FAILED: '房间已关闭或席位已过期',
  RATE_LIMIT: '操作太快了，请稍后再试',
  SERVER_FULL: '房间数量已达上限，请稍后再试',
  INTERNAL: '服务器开小差了，请稍后再试'
};

const STATIC_FILES = {
  '/': [path.join(PUBLIC_DIR, 'index.html'), 'text/html; charset=utf-8'],
  '/index.html': [path.join(PUBLIC_DIR, 'index.html'), 'text/html; charset=utf-8'],
  '/styles.css': [path.join(PUBLIC_DIR, 'styles.css'), 'text/css; charset=utf-8'],
  '/app.js': [path.join(PUBLIC_DIR, 'app.js'), 'application/javascript; charset=utf-8'],
  '/renderer.js': [path.join(PUBLIC_DIR, 'renderer.js'), 'application/javascript; charset=utf-8'],
  '/engine.js': [path.join(ROOT, 'shared', 'engine.js'), 'application/javascript; charset=utf-8'],
  '/favicon.svg': [path.join(PUBLIC_DIR, 'favicon.svg'), 'image/svg+xml']
};

function sanitizeName(raw) {
  if (typeof raw !== 'string') return NAME_FALLBACK;
  const cleaned = raw.replace(/[\u0000-\u001f\u007f<>`]/g, '').replace(/\s+/g, ' ').trim();
  const chars = Array.from(cleaned).slice(0, 12).join('');
  return chars || NAME_FALLBACK;
}
function normalizeCode(raw) {
  if (typeof raw !== 'string') return '';
  return raw.toUpperCase().replace(/[^A-Z2-9]/g, '').slice(0, CODE_LENGTH);
}
function validCode(code) {
  return typeof code === 'string' && new RegExp('^[' + ROOM_ALPHABET + ']{' + CODE_LENGTH + '}$').test(code);
}
function randomToken() { return crypto.randomBytes(24).toString('hex'); }
function randomSeed() { return crypto.randomBytes(4).readUInt32LE(0); }
function opposite(side) { return side === 'plant' ? 'zombie' : 'plant'; }
function safeSend(ws, payload) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return false;
  if (ws.bufferedAmount > 4 * 1024 * 1024) return false;
  try { ws.send(typeof payload === 'string' ? payload : JSON.stringify(payload)); return true; }
  catch (_) { return false; }
}
let QUIET = process.env.MG_QUIET === '1';
function log(...args) {
  if (QUIET) return;
  console.log(new Date().toISOString().slice(11, 19), ...args);
}

/**
 * 创建一个服务器实例。测试中可传入较短倒计时/宽限期。
 * @param {{port?:number, host?:string, tickMs?:number, graceMs?:number, countdownSeconds?:number, quiet?:boolean}} [options]
 */
function createGameServer(options = {}) {
  const publicPort = Number.isInteger(options.port) ? options.port : 3320;
  const host = options.host || '0.0.0.0';
  const TICK = Math.max(10, Number(options.tickMs) || TICK_MS);
  const GRACE = Math.max(50, Number(options.graceMs) || GRACE_MS);
  const COUNTDOWN = Math.max(0.05, Number(options.countdownSeconds) || COUNTDOWN_SECONDS);
  const quiet = options.quiet != null ? options.quiet : process.env.MG_QUIET === '1';
  const TEST_HOOKS = !!(options.testHooks || process.env.MG_TEST_HOOKS === '1');
  QUIET = quiet;

  /** @type {Map<string, any>} */
  const rooms = new Map();
  /** @type {WeakMap<object, any>} */
  const socketMeta = new WeakMap();
  const httpTransports = new Map();
  let tickTimer = null, cleanupTimer = null, heartbeatTimer = null, transportSweepTimer = null;
  let closing = false;
  let connections = 0;

  /* ------------------------- 静态 HTTP ------------------------- */
  const server = http.createServer((req, res) => {
    let url;
    try { url = new URL(req.url, 'http://localhost'); } catch (_) { res.writeHead(400); res.end('bad request'); return; }
    if (url.pathname.startsWith('/api/rt/')) { handleHttpRt(req, res, url); return; }
    if (TEST_HOOKS && url.pathname === '/__test/end-round' && req.method === 'POST') {
      let body = '';
      req.on('data', chunk => { body += chunk; if (body.length > 4096) req.destroy(); });
      req.on('end', () => {
        try {
          const data = JSON.parse(body || '{}');
          const room = rooms.get(normalizeCode(data.code || ''));
          if (!room || !room.game || room.phase !== 'playing') { res.writeHead(409, { 'Content-Type': 'application/json' }); res.end('{"ok":false}'); return; }
          if (data.winnerSide === 'zombie') {
            room.game.carts[0].used = true; room.game.carts[0].active = false;
            room.game.zombies = [{
              id: room.game.nextId++, type: 'normal', row: 0, x: 18, hp: 100, maxHp: 100, speed: 14, eat: 12, eatCd: 0,
              scale: 1, isBoss: false, walk: 0, slowUntil: 0, moving: true, underground: false, pole: false,
              ladder: false, flying: false, joker: false, exploded: false, castCd: 0
            }];
          } else {
            room.game.bossSpawned = true; room.game.zombies = []; room.game.spawnQueue = 0;
          }
          res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"ok":true}');
        } catch (_) { res.writeHead(400, { 'Content-Type': 'application/json' }); res.end('{"ok":false}'); }
      });
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' }); res.end('method not allowed'); return;
    }
    if (url.pathname === '/api/status') {
      const body = JSON.stringify({
        ok: true, name: '月夜花园：星火对决', version: E.VERSION,
        online: connections, rooms: rooms.size, uptime: Math.round(process.uptime()),
        tickHz: Math.round(1000 / TICK), graceMs: GRACE
      });
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*', 'X-Content-Type-Options': 'nosniff'
      });
      res.end(req.method === 'HEAD' ? undefined : body);
      return;
    }
    if (url.pathname === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(req.method === 'HEAD' ? undefined : 'ok');
      return;
    }
    const entry = STATIC_FILES[url.pathname];
    if (!entry) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404 Not Found');
      return;
    }
    fs.readFile(entry[0], (err, data) => {
      if (err) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('404 Not Found');
        return;
      }
      res.writeHead(200, {
        'Content-Type': entry[1],
        'Cache-Control': url.pathname === '/' || url.pathname === '/index.html' ? 'no-cache' : 'no-cache',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'same-origin',
        'Content-Security-Policy': "default-src 'self'; connect-src 'self' ws: wss:; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; base-uri 'none'; frame-ancestors 'self'"
      });
      res.end(req.method === 'HEAD' ? undefined : data);
    });
  });

  /* ------------------------- WebSocket ------------------------- */
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });
  server.on('upgrade', (req, socket, head) => {
    let url;
    try { url = new URL(req.url, 'http://localhost'); } catch (_) { socket.destroy(); return; }
    if (url.pathname !== '/ws') { socket.write('HTTP/1.1 404 Not Found\r\n\r\n'); socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
  });

  wss.on('connection', ws => {
    if (closing) { ws.close(1012, 'server restarting'); return; }
    connections++;
    ws.isAlive = true;
    socketMeta.set(ws, {
      roomCode: null, seat: -1, name: NAME_FALLBACK,
      tokens: 45, lastRefill: Date.now(), lastChatAt: 0, lastEmoteAt: 0,
      connectedAt: Date.now()
    });
    ws.on('pong', () => { ws.isAlive = true; });
    ws.on('message', raw => {
      if (closing) return;
      let msg;
      try { msg = JSON.parse(raw.toString()); } catch (_) { return sendError(ws, 'BAD_REQUEST'); }
      if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return sendError(ws, 'BAD_REQUEST');
      try { handleMessage(ws, msg); }
      catch (err) {
        if (!quiet) console.error('[ws] handler error:', err);
        if (msg.type === 'action') sendResult(ws, msg, { ok: false, code: 'INTERNAL', msg: ERROR_TEXT.INTERNAL });
        else sendError(ws, 'INTERNAL');
      }
    });
    ws.on('close', () => {
      connections = Math.max(0, connections - 1);
      onSocketClose(ws);
    });
    ws.on('error', () => { /* close 事件会统一清理 */ });
  });

  /* ------------------------- HTTP 实时备用通道（兼容模式） -------------------------
   * 某些公共隧道 / 手机浏览器 / 企业网络会拦截 WebSocket 升级。此时客户端改用：
   *   POST /api/rt/connect      建立虚拟连接
   *   GET  /api/rt/poll         长轮询接收服务端消息（支持 2 条并发流 + 序号重排）
   *   POST /api/rt/send         发送一条客户端消息
   *   POST /api/rt/disconnect   主动断开
   * 服务端复用同一套房间/引擎逻辑：HttpTransport 只模拟 WebSocket 的 send/readyState/close。
   */
  class HttpTransport {
    constructor(id) {
      this.id = id; this.kind = 'http';
      this.open = true; this.finalized = false;
      this.readyState = WebSocket.OPEN; this.bufferedAmount = 0;
      this.seq = 0; this.queue = []; this.pollers = [];
      this.lastSeen = Date.now();
    }
    send(payload) {
      if (!this.open) return;
      const data = typeof payload === 'string' ? payload : JSON.stringify(payload);
      this.queue.push({ seq: ++this.seq, data });
      if (this.queue.length > 500) this.queue.splice(0, this.queue.length - 500);
      this.flush();
    }
    flush() {
      while (this.open && this.pollers.length && this.queue.length) {
        const p = this.pollers.shift();
        if (!p || p.done) continue;
        p.done = true; clearTimeout(p.timer);
        writeHttpJson(p.res, 200, { msgs: this.queue.splice(0, this.queue.length) });
      }
    }
    close() {
      if (!this.open) return;
      this.open = false; this.readyState = WebSocket.CLOSED;
      for (const p of this.pollers.splice(0)) {
        if (!p || p.done) continue;
        p.done = true; clearTimeout(p.timer);
        writeHttpJson(p.res, 410, { closed: true });
      }
    }
  }

  function writeHttpJson(res, status, data) {
    if (!res || res.writableEnded || res.destroyed) return;
    try {
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff'
      });
      res.end(JSON.stringify(data));
    } catch (_) {}
  }

  function readHttpJson(req, maxBytes) {
    return new Promise((resolve, reject) => {
      let size = 0, tooLarge = false; const chunks = [];
      req.on('data', chunk => {
        size += chunk.length;
        if (size > maxBytes) { tooLarge = true; return; }
        chunks.push(chunk);
      });
      req.on('end', () => {
        if (tooLarge) return reject(new Error('too_large'));
        if (!chunks.length) return resolve({});
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch (err) { reject(err); }
      });
      req.on('error', reject);
    });
  }

  function finalizeHttpTransport(conn, reason) {
    if (!conn || conn.finalized) return;
    conn.finalized = true;
    conn.close();
    httpTransports.delete(conn.id);
    connections = Math.max(0, connections - 1);
    try { onSocketClose(conn); } catch (_) {}
  }

  async function handleHttpRt(req, res, url) {
    try {
      if (url.pathname === '/api/rt/connect' && req.method === 'POST') {
        if (httpTransports.size >= HTTP_TRANSPORTS_MAX) return writeHttpJson(res, 503, { ok: false, error: 'busy' });
        const sid = crypto.randomBytes(18).toString('base64url');
        const conn = new HttpTransport(sid);
        httpTransports.set(sid, conn);
        connections++;
        socketMeta.set(conn, {
          roomCode: null, seat: -1, name: NAME_FALLBACK,
          tokens: 45, lastRefill: Date.now(), lastChatAt: 0, lastEmoteAt: 0, connectedAt: Date.now()
        });
        return writeHttpJson(res, 200, { ok: true, sid });
      }
      const sid = url.searchParams.get('sid') || '';
      const conn = httpTransports.get(sid);
      if (!conn || !conn.open) return writeHttpJson(res, 410, { ok: false, error: 'expired' });
      conn.lastSeen = Date.now();
      if (url.pathname === '/api/rt/poll' && req.method === 'GET') {
        if (conn.queue.length) return writeHttpJson(res, 200, { msgs: conn.queue.splice(0, conn.queue.length) });
        if (conn.pollers.length >= 6) return writeHttpJson(res, 429, { ok: false, error: 'too_many_polls' });
        const poller = { res, done: false, timer: null };
        poller.timer = setTimeout(() => {
          if (poller.done) return;
          poller.done = true;
          const idx = conn.pollers.indexOf(poller);
          if (idx >= 0) conn.pollers.splice(idx, 1);
          writeHttpJson(res, 200, { msgs: [] });
        }, HTTP_POLL_HOLD_MS);
        conn.pollers.push(poller);
        res.on('close', () => {
          if (poller.done) return;
          poller.done = true; clearTimeout(poller.timer);
          const idx = conn.pollers.indexOf(poller);
          if (idx >= 0) conn.pollers.splice(idx, 1);
        });
        return;
      }
      if (url.pathname === '/api/rt/send' && req.method === 'POST') {
        let msg;
        try { msg = await readHttpJson(req, 16 * 1024); } catch (_) { return writeHttpJson(res, 400, { ok: false, error: 'bad_request' }); }
        if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return writeHttpJson(res, 400, { ok: false, error: 'bad_request' });
        try { handleMessage(conn, msg); }
        catch (err) {
          if (!quiet) console.error('[rt] handler error:', err);
          if (msg.type === 'action') sendResult(conn, msg, { ok: false, code: 'INTERNAL', msg: ERROR_TEXT.INTERNAL });
          else sendError(conn, 'INTERNAL');
        }
        return writeHttpJson(res, 200, { ok: true });
      }
      if (url.pathname === '/api/rt/disconnect' && req.method === 'POST') {
        finalizeHttpTransport(conn, 'client');
        return writeHttpJson(res, 200, { ok: true });
      }
      return writeHttpJson(res, 404, { ok: false, error: 'not_found' });
    } catch (err) {
      if (!quiet) console.error('[rt] error:', err);
      try { writeHttpJson(res, 500, { ok: false, error: 'internal' }); } catch (_) {}
    }
  }

  function sweepHttpTransports() {
    const now = Date.now();
    for (const conn of [...httpTransports.values()]) {
      if (!conn.open) { finalizeHttpTransport(conn, 'closed'); continue; }
      if (now - conn.lastSeen > HTTP_TRANSPORT_IDLE_MS) finalizeHttpTransport(conn, 'idle');
    }
  }

  function sendError(ws, code, extra) {
    safeSend(ws, Object.assign({ type: 'error', code, message: ERROR_TEXT[code] || code }, extra || {}));
  }
  function sendResult(ws, msg, result) {
    if (msg.reqId == null) return;
    safeSend(ws, {
      type: 'action_result', reqId: msg.reqId, action: msg.action,
      ok: !!result.ok, code: result.code || null, msg: result.msg || null,
      value: result.value != null ? result.value : undefined, refund: result.refund != null ? result.refund : undefined
    });
  }
  function consumeBucket(ws, cost) {
    const meta = socketMeta.get(ws); if (!meta) return false;
    const now = Date.now();
    meta.tokens = Math.min(45, meta.tokens + ((now - meta.lastRefill) / 1000) * 28);
    meta.lastRefill = now;
    if (meta.tokens < cost) return false;
    meta.tokens -= cost; return true;
  }

  /* ------------------------- 房间辅助 ------------------------- */
  function roomView(room) {
    const now = Date.now();
    const seatView = (seat, i) => {
      if (!seat) return { occupied: false };
      return {
        occupied: true, name: seat.name, connected: !!seat.connected, ready: !!seat.ready,
        side: room.sides[i] || null, isHost: room.hostSeat === i,
        reconnectIn: !seat.connected && seat.disconnectedAt ? Math.ceil(Math.max(0, seat.disconnectedAt + GRACE - now) / 1000) : 0
      };
    };
    const active = room.phase === 'countdown' || room.phase === 'playing' || room.phase === 'round_over';
    const displayRound = active ? room.round : 1;
    const ruleId = E.ruleForRound(displayRound);
    return {
      code: room.code, phase: room.phase, hostSeat: room.hostSeat,
      mapIndex: room.mapIndex, round: room.round, activeRound: active ? room.round : 0,
      wins: room.wins.slice(0, 2), winsNeeded: E.WINS_NEEDED, totalRounds: E.SERIES_ROUNDS,
      sides: [room.sides[0] || null, room.sides[1] || null],
      seats: [seatView(room.seats[0], 0), seatView(room.seats[1], 1)],
      countdown: ROUND3(Math.max(0, room.countdown || 0)),
      paused: !!room.paused, pauseReason: room.paused ? (room.pauseReason || 'disconnected') : '',
      pausedRemaining: room.paused && room.pauseDeadline ? Math.ceil(Math.max(0, room.pauseDeadline - now) / 1000) : 0,
      mapName: E.MAPS[room.mapIndex].name, ruleId, ruleName: E.ROUND_RULES[ruleId].name,
      lastRound: room.lastRound || null,
      graceSeconds: GRACE,
      updatedAt: room.updatedAt
    };
  }
  function broadcastRoom(room) {
    room.updatedAt = Date.now();
    const payload = JSON.stringify({ type: 'room_state', room: roomView(room) });
    for (const seat of room.seats) if (seat && seat.ws) safeSend(seat.ws, payload);
  }
  function broadcastGame(room) {
    if (!room.game) return;
    room.gameSeq = (room.gameSeq || 0) + 1;
    const payload = JSON.stringify({ type: 'game_state', code: room.code, seq: room.gameSeq, state: room.game });
    for (const seat of room.seats) if (seat && seat.ws) safeSend(seat.ws, payload);
  }
  function sendRoomSnapshotTo(ws, room) {
    safeSend(ws, { type: 'room_state', room: roomView(room) });
    if (room.game && ['countdown', 'playing', 'round_over', 'series_over'].includes(room.phase)) {
      safeSend(ws, { type: 'game_state', code: room.code, seq: room.gameSeq || 0, state: room.game });
    }
  }
  function attachSocket(ws, room, seatIdx) {
    const meta = socketMeta.get(ws);
    meta.roomCode = room.code; meta.seat = seatIdx;
    meta.name = room.seats[seatIdx].name;
  }
  function createRoom(ws, msg) {
    if (rooms.size >= MAX_ROOMS) return sendError(ws, 'SERVER_FULL');
    if (socketMeta.get(ws).roomCode) return sendError(ws, 'ALREADY_IN_ROOM');
    let code;
    do {
      code = Array.from({ length: CODE_LENGTH }, () => ROOM_ALPHABET[crypto.randomInt(0, ROOM_ALPHABET.length)]).join('');
    } while (rooms.has(code));
    const name = sanitizeName(msg.name);
    const wants = msg.side === 'plant' || msg.side === 'zombie' || msg.side === 'random' ? msg.side : 'plant';
    let mapIndex = Number.isInteger(msg.mapIndex) ? ((msg.mapIndex % E.MAPS.length) + E.MAPS.length) % E.MAPS.length : 0;
    const token = randomToken();
    const room = {
      code, createdAt: Date.now(), updatedAt: Date.now(), phase: 'waiting', hostSeat: 0, hostPref: wants,
      sides: wants === 'random' ? [null, null] : [wants, opposite(wants)],
      seats: [{ token, name, ws, connected: true, ready: false, disconnectedAt: null, graceTimer: null }, null],
      mapIndex, round: 0, wins: [0, 0], countdown: 0, paused: false, pauseReason: '', pauseDeadline: null,
      game: null, gameSeq: 0, lastTick: 0, lastRound: null
    };
    rooms.set(code, room);
    attachSocket(ws, room, 0);
    safeSend(ws, { type: 'joined', code, seat: 0, token, name, resumed: false });
    broadcastRoom(room);
    if (!quiet) log(`room ${code} created by ${name} (${wants})`);
  }

  function joinRoom(ws, msg) {
    const meta = socketMeta.get(ws);
    if (meta.roomCode) return sendError(ws, 'ALREADY_IN_ROOM');
    const code = normalizeCode(msg.code);
    if (!validCode(code)) return sendError(ws, 'INVALID_CODE');
    const room = rooms.get(code);
    if (!room) return sendError(ws, 'ROOM_NOT_FOUND');
    if (room.phase === 'countdown' || room.phase === 'playing' || room.phase === 'round_over') return sendError(ws, 'ROOM_BUSY');
    const emptySeats = [0, 1].filter(i => !room.seats[i]);
    if (!emptySeats.length) {
      const waitingSeat = room.seats.find(s => s && !s.connected);
      return sendError(ws, waitingSeat ? 'ROOM_GRACE' : 'ROOM_FULL');
    }
    const seatIdx = emptySeats[0];
    const name = sanitizeName(msg.name);
    const token = randomToken();
    // 席位上的掉线保护期不应存在（座位本来就是空的）
    if (room.phase === 'series_over') resetToWaiting(room, { keepMap: true });
    room.seats[seatIdx] = { token, name, ws, connected: true, ready: false, disconnectedAt: null, graceTimer: null };
    room.hostPref = room.sides[room.hostSeat] || room.hostPref;
    resolveLobbySides(room);
    attachSocket(ws, room, seatIdx);
    safeSend(ws, { type: 'joined', code, seat: seatIdx, token, name, resumed: false });
    broadcastRoom(room);
    if (!quiet) log(`room ${code} joined by ${name} (seat ${seatIdx})`);
  }

  function resumeSeat(ws, msg) {
    const meta = socketMeta.get(ws);
    if (meta.roomCode) return sendError(ws, 'ALREADY_IN_ROOM');
    const code = normalizeCode(msg.code);
    const room = rooms.get(code);
    const token = typeof msg.token === 'string' ? msg.token : '';
    if (!room || !token) return sendError(ws, 'RESUME_FAILED');
    const seatIdx = room.seats.findIndex(s => s && s.token === token);
    if (seatIdx < 0) return sendError(ws, 'RESUME_FAILED');
    const seat = room.seats[seatIdx];
    if (seat.graceTimer) { clearTimeout(seat.graceTimer); seat.graceTimer = null; }
    if (seat.ws && seat.ws !== ws) {
      const oldWs = seat.ws;
      socketMeta.set(oldWs, Object.assign({}, socketMeta.get(oldWs), { roomCode: null, seat: -1 }));
      if (oldWs instanceof HttpTransport) finalizeHttpTransport(oldWs, 'replaced');
      else { try { oldWs.close(4001, 'replaced by new connection'); } catch (_) {} }
    }
    seat.ws = ws; seat.connected = true; seat.disconnectedAt = null;
    attachSocket(ws, room, seatIdx);
    meta.name = seat.name;
    if (room.paused) {
      const bothHere = room.seats.every(s => s && s.connected && s.ws);
      if (bothHere) {
        room.paused = false; room.pauseReason = ''; room.pauseDeadline = null; room.lastTick = Date.now();
      }
    }
    safeSend(ws, { type: 'joined', code, seat: seatIdx, token, name: seat.name, resumed: true });
    sendRoomSnapshotTo(ws, room);
    broadcastRoom(room);
    if (!quiet) log(`room ${code} resumed by ${seat.name} (seat ${seatIdx})`);
  }

  function resolveLobbySides(room) {
    const has0 = !!room.seats[0], has1 = !!room.seats[1];
    if (has0 && has1) {
      if (!room.sides[0] || !room.sides[1]) {
        let hostSide;
        if (room.hostPref === 'plant' || room.hostPref === 'zombie') hostSide = room.hostPref;
        else hostSide = crypto.randomInt(0, 2) === 0 ? 'plant' : 'zombie';
        room.sides[room.hostSeat] = hostSide;
        room.sides[1 - room.hostSeat] = opposite(hostSide);
      }
      room.hostPref = room.sides[room.hostSeat];
    } else {
      const h = room.hostSeat;
      if (!room.seats[h]) { room.sides = [null, null]; return; }
      if (room.hostPref === 'random') {
        room.sides = [null, null];
        // 单人时如果之前是随机且已解析，让房主能重新随机
        room.sides[h] = null;
      } else {
        room.sides[h] = room.hostPref;
        room.sides[1 - h] = opposite(room.hostPref);
      }
    }
  }

  function resetToWaiting(room, opts = {}) {
    room.phase = 'waiting'; room.round = 0; room.wins = [0, 0]; room.countdown = 0;
    room.game = null; room.paused = false; room.pauseReason = ''; room.pauseDeadline = null;
    room.lastRound = null; room.lastTick = 0;
    for (const s of room.seats) if (s) s.ready = false;
    // 清掉已经离场/空席位的阵营映射，再重新解析
    if (room.seats[room.hostSeat]) {
      const hostSide = room.sides[room.hostSeat];
      room.hostPref = (hostSide === 'plant' || hostSide === 'zombie') ? hostSide : room.hostPref;
    }
    if (!room.seats[0] || !room.seats[1]) {
      const h = room.hostSeat;
      room.sides = [null, null];
      if (room.seats[h]) {
        if (room.hostPref === 'plant' || room.hostPref === 'zombie') {
          room.sides[h] = room.hostPref; room.sides[1 - h] = opposite(room.hostPref);
        }
      }
    } else {
      resolveLobbySides(room);
    }
  }

  function beginCountdown(room) {
    room.phase = 'countdown';
    room.countdown = COUNTDOWN;
    room.paused = false; room.pauseReason = ''; room.pauseDeadline = null;
    room.game = null; room.lastRound = null;
    room.lastTick = Date.now();
    for (const s of room.seats) if (s) s.ready = false;
    broadcastRoom(room);
  }

  function beginRound(room) {
    room.phase = 'playing';
    room.countdown = 0;
    room.paused = false; room.pauseDeadline = null; room.lastTick = Date.now();
    room.game = E.createState({
      mode: 'online', round: room.round, baseMap: room.mapIndex, seed: randomSeed()
    });
    room.gameSeq = 0;
    broadcastRoom(room);
    broadcastGame(room);
    if (!quiet) log(`room ${room.code} round ${room.round} started (${room.game.ruleId})`);
  }

  function finishRound(room) {
    const game = room.game; if (!game || !game.over) return;
    const winnerSide = game.winner;
    let winnerSeat = room.sides.findIndex(s => s === winnerSide);
    if (winnerSeat < 0) winnerSeat = 0;
    room.wins[winnerSeat] = (room.wins[winnerSeat] || 0) + 1;
    room.lastRound = {
      round: room.round, winnerSeat, winnerSide, reason: game.endReason,
      score: room.wins.slice(0, 2), stats: game.stats, duration: game.stats.duration
    };
    room.phase = room.wins[winnerSeat] >= E.WINS_NEEDED ? 'series_over' : 'round_over';
    room.paused = false; room.pauseReason = ''; room.pauseDeadline = null;
    for (const s of room.seats) if (s) s.ready = false;
    broadcastRoom(room);
    broadcastGame(room);
    if (!quiet) log(`room ${room.code} round ${room.round} over: ${winnerSide} (${game.endReason}) — ${room.wins.join(':')}`);
  }

  function awardForfeit(room, winnerSeat, reason) {
    if (!room.seats[winnerSeat] && !winnerSeat) { /* 保留空席位时仍可记录 */ }
    room.wins[winnerSeat] = Math.max(room.wins[winnerSeat] || 0, E.WINS_NEEDED);
    const winnerSide = room.sides[winnerSeat] || 'plant';
    const stats = room.game ? room.game.stats : { duration: 0 };
    room.lastRound = {
      round: Math.max(1, room.round), winnerSeat, winnerSide, reason: reason || 'forfeit',
      score: room.wins.slice(0, 2), stats, duration: stats.duration || 0
    };
    room.phase = 'series_over';
    room.paused = false; room.pauseReason = ''; room.pauseDeadline = null;
    for (const s of room.seats) if (s) s.ready = false;
    broadcastRoom(room);
    if (room.game) broadcastGame(room);
    if (!quiet) log(`room ${room.code} awarded to seat ${winnerSeat} (${reason || 'forfeit'})`);
  }

  function submitAction(ws, room, seatIdx, msg) {
    const meta = socketMeta.get(ws);
    const seat = room.seats[seatIdx];
    if (!seat || seat.ws !== ws) return;
    if (msg.action === 'chat') {
      const now = Date.now();
      if (now - meta.lastChatAt < 750) return;
      const preset = E.CHAT_PRESETS.find(p => p.id === msg.id);
      if (!preset) return sendResult(ws, msg, { ok: false, code: 'INVALID_CHAT', msg: E.ERRORS.INVALID_CHAT });
      meta.lastChatAt = now;
      const side = room.sides[seatIdx] || (seatIdx === 0 ? 'plant' : 'zombie');
      safeSend(ws, { type: 'action_result', reqId: msg.reqId, action: 'chat', ok: true });
      const payload = JSON.stringify({ type: 'chat', code: room.code, presetId: preset.id, text: preset.text, from: { seat: seatIdx, name: seat.name, side } });
      for (const s of room.seats) if (s && s.ws) safeSend(s.ws, payload);
      return;
    }
    if (room.phase !== 'playing' || !room.game || room.game.over) {
      return sendResult(ws, msg, { ok: false, code: 'NOT_PLAYING', msg: E.ERRORS.NOT_PLAYING });
    }
    if (room.paused) {
      return sendResult(ws, msg, { ok: false, code: 'PAUSED', msg: '对局暂停中，等待对手重连' });
    }
    const side = room.sides[seatIdx];
    const state = room.game;
    let result;
    switch (msg.action) {
      case 'plant':
        if (side !== 'plant') result = { ok: false, code: 'WRONG_SIDE', msg: E.ERRORS.WRONG_SIDE };
        else result = E.plantAt(state, msg.unit, msg.row, msg.col);
        break;
      case 'shovel':
        if (side !== 'plant') result = { ok: false, code: 'WRONG_SIDE', msg: E.ERRORS.WRONG_SIDE };
        else result = E.shovelAt(state, msg.row, msg.col);
        break;
      case 'collect':
        if (side !== 'plant') result = { ok: false, code: 'WRONG_SIDE', msg: E.ERRORS.WRONG_SIDE };
        else result = E.collectSun(state, msg.id);
        break;
      case 'deploy':
        if (side !== 'zombie') result = { ok: false, code: 'WRONG_SIDE', msg: E.ERRORS.WRONG_SIDE };
        else result = E.deployZombie(state, msg.unit, msg.row);
        break;
      case 'boss':
        if (side !== 'zombie') result = { ok: false, code: 'WRONG_SIDE', msg: E.ERRORS.WRONG_SIDE };
        else result = E.spawnBoss(state);
        break;
      case 'bossMove':
        if (side !== 'zombie') result = { ok: false, code: 'WRONG_SIDE', msg: E.ERRORS.WRONG_SIDE };
        else result = E.bossMove(state, msg.dir === -1 ? -1 : 1);
        break;
      case 'emote': {
        const now = Date.now();
        if (!E.EMOJIS.includes(msg.emoji)) {
          result = { ok: false, code: 'INVALID_EMOJI', msg: E.ERRORS.INVALID_EMOJI };
          break;
        }
        if (now - meta.lastEmoteAt < 650) return sendResult(ws, msg, { ok: false, code: 'RATE_LIMIT', msg: ERROR_TEXT.RATE_LIMIT });
        meta.lastEmoteAt = now;
        result = E.addEmote(state, side, msg.emoji);
        if (result.ok) broadcastGame(room);
        break;
      }
      default:
        result = { ok: false, code: 'BAD_ACTION', msg: E.ERRORS.BAD_ACTION };
    }
    sendResult(ws, msg, result);
  }

  function handleMessage(ws, msg) {
    const meta = socketMeta.get(ws);
    if (msg.type === 'ping') {
      safeSend(ws, { type: 'pong', t: msg.t, serverTime: Date.now() });
      return;
    }
    if (!consumeBucket(ws, 1)) {
      if (msg.type === 'action') sendResult(ws, msg, { ok: false, code: 'RATE_LIMIT', msg: ERROR_TEXT.RATE_LIMIT });
      else sendError(ws, 'RATE_LIMIT');
      return;
    }
    switch (msg.type) {
      case 'create_room': createRoom(ws, msg); break;
      case 'join_room': joinRoom(ws, msg); break;
      case 'resume': resumeSeat(ws, msg); break;
      case 'leave_room': {
        if (!meta.roomCode) return sendError(ws, 'NOT_IN_ROOM');
        leaveSeat(ws, true);
        safeSend(ws, { type: 'room_left' });
        break;
      }
      case 'set_ready': {
        const room = rooms.get(meta.roomCode); if (!room) return sendError(ws, 'NOT_IN_ROOM');
        if (!['waiting', 'round_over', 'series_over'].includes(room.phase)) return sendError(ws, 'BAD_PHASE');
        const seat = room.seats[meta.seat]; if (!seat || seat.ws !== ws) return sendError(ws, 'NOT_IN_ROOM');
        seat.ready = !!msg.ready;
        broadcastRoom(room);
        break;
      }
      case 'start_series': {
        const room = rooms.get(meta.roomCode); if (!room) return sendError(ws, 'NOT_IN_ROOM');
        if (meta.seat !== room.hostSeat) return sendError(ws, 'NOT_HOST');
        if (!['waiting', 'round_over', 'series_over'].includes(room.phase)) return sendError(ws, 'BAD_PHASE');
        if (!room.seats[0] || !room.seats[1] || !room.seats.every(s => s && s.connected)) return sendError(ws, 'NEED_TWO_PLAYERS');
        if (!room.seats.every(s => s.ready)) return sendError(ws, 'NOT_READY');
        resolveLobbySides(room);
        if (room.phase === 'waiting' || room.phase === 'series_over') {
          room.round = 1; room.wins = [0, 0]; room.lastRound = null;
        } else if (room.phase === 'round_over') {
          room.round = Math.min(E.SERIES_ROUNDS, room.round + 1);
        }
        beginCountdown(room);
        break;
      }
      case 'swap_sides': {
        const room = rooms.get(meta.roomCode); if (!room) return sendError(ws, 'NOT_IN_ROOM');
        if (meta.seat !== room.hostSeat) return sendError(ws, 'NOT_HOST');
        if (!['waiting', 'series_over'].includes(room.phase)) return sendError(ws, 'BAD_PHASE');
        const wasSeriesOver = room.phase === 'series_over';
        if (room.seats[0] && room.seats[1]) {
          room.sides = [room.sides[1] || 'zombie', room.sides[0] || 'plant'];
          room.hostPref = room.sides[room.hostSeat];
        } else {
          const h = room.hostSeat;
          const cur = room.sides[h] || (room.hostPref === 'zombie' ? 'zombie' : 'plant');
          room.sides[h] = opposite(cur);
          room.sides[1 - h] = cur;
          room.hostPref = room.sides[h];
        }
        if (wasSeriesOver) resetToWaiting(room, { keepMap: true });
        for (const s of room.seats) if (s) s.ready = false;
        broadcastRoom(room);
        break;
      }
      case 'cycle_map': {
        const room = rooms.get(meta.roomCode); if (!room) return sendError(ws, 'NOT_IN_ROOM');
        if (meta.seat !== room.hostSeat) return sendError(ws, 'NOT_HOST');
        if (!['waiting', 'series_over'].includes(room.phase)) return sendError(ws, 'BAD_PHASE');
        const wasSeriesOver = room.phase === 'series_over';
        room.mapIndex = (room.mapIndex + 1) % E.MAPS.length;
        if (wasSeriesOver) resetToWaiting(room, { keepMap: true });
        for (const s of room.seats) if (s) s.ready = false;
        broadcastRoom(room);
        break;
      }
      case 'action': {
        const room = rooms.get(meta.roomCode); if (!room) return sendError(ws, 'NOT_IN_ROOM');
        submitAction(ws, room, meta.seat, msg);
        break;
      }
      default: sendError(ws, 'BAD_REQUEST');
    }
  }

  function clearSeatTimer(seat) {
    if (seat && seat.graceTimer) { clearTimeout(seat.graceTimer); seat.graceTimer = null; }
  }

  function handleSeatGone(room, seatIdx, reason) {
    const seat = room.seats[seatIdx]; if (!seat) return;
    clearSeatTimer(seat);
    const remainingIdx = 1 - seatIdx;
    const remaining = room.seats[remainingIdx];
    const wasActive = ['countdown', 'playing', 'round_over'].includes(room.phase);
    room.seats[seatIdx] = null;
    if (wasActive) {
      if (remaining) {
        room.hostSeat = remainingIdx;
        room.hostPref = room.sides[remainingIdx] || 'random';
        room.lastTick = Date.now();
        awardForfeit(room, remainingIdx, reason === 'leave' ? 'forfeit' : 'disconnect');
      } else {
        resetToWaiting(room);
        broadcastRoom(room);
      }
    } else {
      if (remaining) {
        room.hostSeat = remainingIdx;
        room.hostPref = room.sides[remainingIdx] || 'random';
        resetToWaiting(room);
        broadcastRoom(room);
      } else {
        resetToWaiting(room);
      }
    }
    if (!quiet) log(`room ${room.code} seat ${seatIdx} gone (${reason})`);
  }

  function leaveSeat(ws, explicit) {
    const meta = socketMeta.get(ws);
    if (!meta || !meta.roomCode) return;
    const code = meta.roomCode, seatIdx = meta.seat;
    meta.roomCode = null; meta.seat = -1;
    const room = rooms.get(code); if (!room) return;
    const seat = room.seats[seatIdx];
    if (!seat || seat.ws !== ws) return; // 已被新连接接管，旧连接退出不影响
    clearSeatTimer(seat);
    if (explicit) {
      handleSeatGone(room, seatIdx, 'leave');
    } else {
      seat.ws = null; seat.connected = false; seat.ready = false; seat.disconnectedAt = Date.now();
      const stillDisconnected = seat.disconnectedAt;
      seat.graceTimer = setTimeout(() => {
        const r = rooms.get(code); if (!r) return;
        const s = r.seats[seatIdx];
        if (s && s.token === seat.token && !s.connected && s.disconnectedAt === stillDisconnected) {
          handleSeatGone(r, seatIdx, 'timeout');
        }
      }, GRACE);
      if (seat.graceTimer.unref) seat.graceTimer.unref();
      const wasActive = ['countdown', 'playing', 'round_over'].includes(room.phase);
      if (wasActive) {
        room.paused = true; room.pauseReason = 'disconnected'; room.pauseDeadline = Date.now() + GRACE;
      }
      broadcastRoom(room);
    }
  }

  function onSocketClose(ws) {
    const meta = socketMeta.get(ws);
    if (!meta || !meta.roomCode) return;
    leaveSeat(ws, false);
  }

  /* ------------------------- 定时循环 ------------------------- */
  function tick() {
    const now = Date.now();
    for (const room of rooms.values()) {
      if (!room.seats[0] || !room.seats[1]) { room.lastTick = now; continue; }
      const bothHere = room.seats.every(s => s && s.connected && s.ws);
      if (room.phase === 'countdown') {
        if (room.paused || !bothHere) { room.lastTick = now; continue; }
        if (!room.lastTick) room.lastTick = now;
        const dt = Math.max(0, Math.min(0.15, (now - room.lastTick) / 1000));
        room.lastTick = now;
        room.countdown = Math.max(0, room.countdown - dt);
        broadcastRoom(room); // 20Hz：客户端平滑显示倒计时
        if (room.countdown <= 0) beginRound(room);
      } else if (room.phase === 'playing') {
        if (room.paused || !bothHere || !room.game) { room.lastTick = now; continue; }
        if (!room.lastTick) room.lastTick = now;
        const dt = Math.max(0, Math.min(0.15, (now - room.lastTick) / 1000));
        room.lastTick = now;
        let remain = dt;
        while (remain > 0.00001 && !room.game.over) {
          const stepDt = Math.min(0.05, remain);
          E.step(room.game, stepDt);
          remain -= stepDt;
        }
        broadcastGame(room);
        if (room.game.over) finishRound(room);
      } else {
        room.lastTick = now;
      }
    }
  }

  function cleanupRooms() {
    const now = Date.now();
    for (const [code, room] of rooms) {
      if (!room.seats[0] && !room.seats[1]) {
        if (now - room.updatedAt > 30000) rooms.delete(code);
        continue;
      }
      const noConnected = room.seats.every(s => !s || !s.connected);
      if (noConnected && now - room.updatedAt > 2 * 60 * 60 * 1000) {
        for (const s of room.seats) clearSeatTimer(s);
        rooms.delete(code);
      }
    }
  }

  function startTimers() {
    tickTimer = setInterval(tick, TICK);
    cleanupTimer = setInterval(cleanupRooms, 30000);
    transportSweepTimer = setInterval(sweepHttpTransports, 5000);
    heartbeatTimer = setInterval(() => {
      for (const ws of wss.clients) {
        if (ws.isAlive === false) { try { ws.terminate(); } catch (_) {} continue; }
        ws.isAlive = false;
        try { ws.ping(); } catch (_) {}
      }
    }, 15000);
  }

  function close() {
    if (closing) return Promise.resolve();
    closing = true;
    if (tickTimer) clearInterval(tickTimer);
    if (cleanupTimer) clearInterval(cleanupTimer);
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    if (transportSweepTimer) clearInterval(transportSweepTimer);
    for (const room of rooms.values()) for (const s of room.seats) clearSeatTimer(s);
    for (const ws of wss.clients) { try { ws.terminate(); } catch (_) {} }
    for (const conn of [...httpTransports.values()]) {
      conn.close(); httpTransports.delete(conn.id); connections = Math.max(0, connections - 1);
    }
    return new Promise(resolve => {
      wss.close(() => {
        if (server.listening) server.close(() => resolve()); else resolve();
        if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
      });
    });
  }

  // 导出内部引用便于白盒测试与调试；不影响外网协议。
  const control = {
    rooms, server, wss, httpTransports, startTimers, close,
    get port() { const addr = server.address(); return addr && typeof addr === 'object' ? addr.port : publicPort; },
    tickOnce: tick, broadcastRoom, forceRoomGone: handleSeatGone,
    config: { tickMs: TICK, graceMs: GRACE, countdownSeconds: COUNTDOWN }
  };

  return {
    ...control,
    listen() {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(publicPort, host, () => {
          startTimers();
          const addr = server.address();
          resolve({ port: addr.port, host: host === '0.0.0.0' ? '0.0.0.0' : host });
        });
      });
    }
  };
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3320;
  const host = process.env.HOST || '0.0.0.0';
  const srv = createGameServer({
    port, host,
    graceMs: process.env.GRACE_MS ? Number(process.env.GRACE_MS) : undefined,
    countdownSeconds: process.env.COUNTDOWN_SECONDS ? Number(process.env.COUNTDOWN_SECONDS) : undefined,
    testHooks: process.env.MG_TEST_HOOKS === '1'
  });
  srv.listen().then(({ port: p }) => {
    console.log('');
    console.log('  🌙 月夜花园：星火对决');
    console.log(`  ➜ 本机访问   http://localhost:${p}`);
    console.log(`  ➜ 局域网访问 http://<本机局域网 IP>:${p}`);
    console.log('  ➜ 联机使用同一地址，创建/加入 6 位房间号即可。');
    console.log('  ➜ Ctrl+C 停止服务器。');
    console.log('');
  }).catch(err => {
    console.error('启动失败:', err.message || err);
    if (err && err.code === 'EADDRINUSE') console.error(`端口 ${port} 已被占用，请设置环境变量 PORT 使用其他端口。`);
    process.exit(1);
  });
  let stopping = false;
  const stop = async () => {
    if (stopping) return; stopping = true;
    console.log('\n正在关闭服务器…');
    await srv.close();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

module.exports = { createGameServer, sanitizeName, normalizeCode, validCode, ERROR_TEXT };
