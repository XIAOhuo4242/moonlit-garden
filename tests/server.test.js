'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const WebSocket = require('ws');
const { createGameServer } = require('../server.js');

let srv, port, wsUrl, httpBase;
const sleep = ms => new Promise(r => setTimeout(r, ms));

class Client {
  constructor(name, ws) {
    this.name = name; this.ws = ws; this.messages = []; this.waiters = []; this.reqId = 0;
    ws.on('message', data => {
      let msg; try { msg = JSON.parse(data.toString()); } catch (_) { return; }
      this.messages.push(msg);
      for (const w of [...this.waiters]) {
        if (w.pred(msg)) { this.waiters = this.waiters.filter(x => x !== w); clearTimeout(w.timer); w.resolve(msg); }
      }
    });
    ws.on('error', () => {});
  }
  static connect(name = 'tester') {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      const c = new Client(name, ws);
      ws.once('open', () => resolve(c));
      ws.once('error', reject);
    });
  }
  send(msg) { this.ws.send(JSON.stringify(msg)); }
  mark() { return this.messages.length; }
  find(type, pred, from = 0) {
    for (let i = from; i < this.messages.length; i++) {
      const m = this.messages[i];
      if (m.type === type && (!pred || pred(m))) return m;
    }
    return null;
  }
  waitFor(type, pred, opts = {}) {
    const from = opts.from || 0, timeout = opts.timeout || 3500;
    const hit = this.find(type, pred, from);
    if (hit) return Promise.resolve(hit);
    return new Promise((resolve, reject) => {
      const w = {
        pred: m => m.type === type && (!pred || pred(m)),
        resolve, timer: null
      };
      w.timer = setTimeout(() => {
        this.waiters = this.waiters.filter(x => x !== w);
        reject(new Error(`[${this.name}] timeout waiting ${type}; last=${JSON.stringify(this.messages.slice(-4)).slice(0, 900)}`));
      }, timeout);
      this.waiters.push(w);
    });
  }
  waitRoom(pred, opts = {}) { return this.waitFor('room_state', m => !pred || pred(m.room), opts); }
  async sendAndWait(msg, type, pred, opts = {}) {
    const from = this.mark();
    this.send(msg);
    return this.waitFor(type, pred, { ...opts, from });
  }
  async act(action, fields = {}, opts = {}) {
    const reqId = ++this.reqId;
    const from = this.mark();
    this.send({ type: 'action', action, reqId, ...fields });
    return this.waitFor('action_result', m => m.reqId === reqId, { ...opts, from });
  }
  close() { try { this.ws.close(); } catch (_) {} }
}

/** HTTP 长轮询测试客户端：模拟“WebSocket 被公共隧道拦截”时的兼容通道。 */
class HttpTestClient {
  constructor(name) {
    this.name = name; this.messages = []; this.waiters = []; this.reqId = 0;
    this.sid = null; this.closed = false; this.nextSeq = 1; this.reorder = new Map();
  }
  async connect() {
    const r = await fetch(httpBase + '/api/rt/connect', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(r.status, 200);
    const j = await r.json(); this.sid = j.sid;
    for (let i = 0; i < 2; i++) this._pollLoop();
    return this;
  }
  _emit(data) {
    let msg; try { msg = JSON.parse(data); } catch (_) { return; }
    this.messages.push(msg);
    for (const w of [...this.waiters]) {
      if (w.pred(msg)) { this.waiters = this.waiters.filter(x => x !== w); clearTimeout(w.timer); w.resolve(msg); }
    }
  }
  _drain() {
    while (this.reorder.has(this.nextSeq)) {
      const data = this.reorder.get(this.nextSeq); this.reorder.delete(this.nextSeq); this.nextSeq++;
      this._emit(data);
    }
  }
  _ingest(msgs) {
    for (const item of msgs || []) {
      if (!item || typeof item.data !== 'string') continue;
      if (item.seq == null) { this._emit(item.data); continue; }
      if (item.seq < this.nextSeq) continue;
      this.reorder.set(item.seq, item.data);
    }
    this._drain();
  }
  async _pollLoop() {
    while (!this.closed) {
      try {
        const r = await fetch(httpBase + '/api/rt/poll?sid=' + encodeURIComponent(this.sid));
        if (this.closed) return;
        if (r.status === 410 || r.status === 404) return;
        const j = await r.json(); this._ingest(j.msgs || []);
      } catch (_) { if (this.closed) return; await sleep(40); }
    }
  }
  send(msg) {
    fetch(httpBase + '/api/rt/send?sid=' + encodeURIComponent(this.sid), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(msg)
    }).catch(() => {});
  }
  mark() { return this.messages.length; }
  find(type, pred, from = 0) {
    for (let i = from; i < this.messages.length; i++) {
      const m = this.messages[i]; if (m.type === type && (!pred || pred(m))) return m;
    }
    return null;
  }
  waitFor(type, pred, opts = {}) {
    const from = opts.from || 0, timeout = opts.timeout || 3500;
    const hit = this.find(type, pred, from); if (hit) return Promise.resolve(hit);
    return new Promise((resolve, reject) => {
      const w = { pred: m => m.type === type && (!pred || pred(m)), resolve, timer: null };
      w.timer = setTimeout(() => { this.waiters = this.waiters.filter(x => x !== w); reject(new Error(`[${this.name}] HTTP timeout waiting ${type}`)); }, timeout);
      this.waiters.push(w);
    });
  }
  waitRoom(pred, opts = {}) { return this.waitFor('room_state', m => !pred || pred(m.room), opts); }
  async act(action, fields = {}) {
    const reqId = ++this.reqId, from = this.mark();
    this.send({ type: 'action', action, reqId, ...fields });
    return this.waitFor('action_result', m => m.reqId === reqId, { from });
  }
  async disconnect() {
    this.closed = true;
    try { await fetch(httpBase + '/api/rt/disconnect?sid=' + encodeURIComponent(this.sid), { method: 'POST' }); } catch (_) {}
  }
}

async function createPair(side = 'plant') {
  const host = await Client.connect('Host');
  const guest = await Client.connect('Guest');
  const joinedH = await host.sendAndWait({ type: 'create_room', name: '园丁甲', side, mapIndex: 0 }, 'joined');
  const code = joinedH.code;
  const joinedG = await guest.sendAndWait({ type: 'join_room', code, name: '园丁乙' }, 'joined');
  const roomMsg = await host.waitRoom(r => r.seats[1].occupied && r.seats[0].side && r.seats[1].side);
  return { host, guest, code, tokenH: joinedH.token, tokenG: joinedG.token, hostSeat: joinedH.seat, guestSeat: joinedG.seat, room: roomMsg.room };
}

async function readyBoth(pair) {
  let from = pair.host.mark();
  pair.host.send({ type: 'set_ready', ready: true });
  await pair.host.waitRoom(r => r.seats[0].ready, { from });
  from = pair.guest.mark();
  pair.guest.send({ type: 'set_ready', ready: true });
  await pair.guest.waitRoom(r => r.seats[1].ready, { from });
  await pair.host.waitRoom(r => r.seats[0].ready && r.seats[1].ready && r.seats[1].connected);
  await pair.guest.waitRoom(r => r.seats[0].ready && r.seats[1].ready && r.seats[0].connected);
}

async function startRound(pair, expectRound, predExtra) {
  const fromH = pair.host.mark(), fromG = pair.guest.mark();
  pair.host.send({ type: 'start_series' });
  const playingH = await pair.host.waitRoom(r => r.phase === 'playing' && r.round === expectRound, { from: fromH, timeout: 5000 });
  const playingG = await pair.guest.waitRoom(r => r.phase === 'playing' && r.round === expectRound, { from: fromG, timeout: 5000 });
  const game = await pair.guest.waitFor('game_state', m => m.state.time >= 0 && (!predExtra || predExtra(m.state)), { from: fromG });
  const hostGame = await pair.host.waitFor('game_state', m => m.state.time >= 0, { from: fromH });
  return { playingH, playingG, game, hostGame };
}

/** 白盒：直接把当前对局推入指定胜者的终局条件，用于快速验证赛制。 */
function forceFinish(code, side) {
  const room = srv.rooms.get(code);
  const g = room.game;
  if (side === 'zombie') {
    g.carts[0].used = true;
    g.carts[0].active = false;
    g.zombies = [{
      id: g.nextId++, type: 'normal', row: 0, x: 18, hp: 100, maxHp: 100, speed: 14, eat: 12, eatCd: 0,
      scale: 1, isBoss: false, walk: 0, slowUntil: 0, moving: true, underground: false, pole: false,
      ladder: false, flying: false, joker: false, exploded: false, castCd: 0
    }];
  } else {
    g.bossSpawned = true;
    g.zombies = [];
    g.spawnQueue = 0;
  }
}

before(async () => {
  srv = createGameServer({ port: 0, host: '127.0.0.1', tickMs: 20, graceMs: 350, countdownSeconds: 0.12, quiet: true });
  const addr = await srv.listen();
  port = addr.port;
  wsUrl = `ws://127.0.0.1:${port}/ws`;
  httpBase = `http://127.0.0.1:${port}`;
});
after(async () => { await srv.close(); });

test('静态资源、/api/status 与基础安全响应头', async () => {
  const r = await fetch(httpBase + '/');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/html/);
  assert.match(await r.text(), /月夜花园/);
  assert.match(r.headers.get('content-security-policy') || '', /default-src 'self'/);
  const js = await fetch(httpBase + '/engine.js');
  assert.equal(js.status, 200);
  assert.match(js.headers.get('content-type'), /javascript/);
  const status = await (await fetch(httpBase + '/api/status')).json();
  assert.equal(status.ok, true);
  assert.equal(status.tickHz, 50);
  assert.equal(typeof status.rooms, 'number');
  assert.equal((await fetch(httpBase + '/server.js')).status, 404);
  assert.equal((await fetch(httpBase + '/does-not-exist')).status, 404);
});

test('创建/加入/准备/开局与权威操作校验', async () => {
  const pair = await createPair('plant');
  assert.equal(pair.hostSeat, 0);
  assert.equal(pair.guestSeat, 1);
  assert.deepEqual(pair.room.sides, ['plant', 'zombie']);
  assert.equal(pair.room.phase, 'waiting');
  assert.equal(pair.room.seats[0].side, 'plant');
  assert.equal(pair.room.seats[1].side, 'zombie');

  // 加入者不能直接开始
  let err = await pair.guest.sendAndWait({ type: 'start_series' }, 'error');
  assert.equal(err.code, 'NOT_HOST');
  // 未准备不能开始
  err = await pair.host.sendAndWait({ type: 'start_series' }, 'error');
  assert.equal(err.code, 'NOT_READY'); // 两位玩家都已入座，但还没有全部准备
  await readyBoth(pair);
  const countFromH = pair.host.mark(), countFromG = pair.guest.mark();
  pair.host.send({ type: 'start_series' });
  const countH = await pair.host.waitRoom(r => r.phase === 'countdown', { from: countFromH });
  assert.ok(countH.room.countdown > 0 && countH.room.countdown <= 0.2);
  await pair.guest.waitRoom(r => r.phase === 'playing' && r.round === 1, { from: countFromG, timeout: 4000 });
  const gsMsg = await pair.guest.waitFor('game_state', m => m.state.time >= 0, { from: countFromG });
  const initial = gsMsg.state;
  assert.equal(initial.ruleId, 'newmoon');
  assert.equal(initial.mode, 'online');
  assert.equal(initial.buffs.plant.length, 2);
  assert.equal(initial.buffs.zombie.length, 2);
  assert.equal(initial.zombies.length, 0);
  const initialSun = initial.sun;

  // 植物方种向日葵：服务端扣费并广播
  let res = await pair.host.act('plant', { unit: 'sunflower', row: 2, col: 1 });
  assert.equal(res.ok, true);
  const g1 = await pair.guest.waitFor('game_state', m => m.state.plants.length === 1, { from: countFromG + 2 });
  assert.equal(g1.state.plants[0].type, 'sunflower');
  assert.equal(g1.state.sun, initialSun - 50);
  assert.equal(g1.state.stats.plantsPlaced, 1);

  // 僵尸方不能种植物；植物方不能派怪
  res = await pair.guest.act('plant', { unit: 'sunflower', row: 3, col: 1 });
  assert.equal(res.ok, false);
  assert.equal(res.code, 'WRONG_SIDE');
  res = await pair.host.act('deploy', { unit: 'normal', row: 0 });
  assert.equal(res.code, 'WRONG_SIDE');

  // 僵尸方部署：扣脑力；第二只正常僵尸余额或行上限校验由引擎返回
  const zSunBefore = srv.rooms.get(pair.code).game.zSun;
  res = await pair.guest.act('deploy', { unit: 'normal', row: 3 });
  assert.equal(res.ok, true);
  const g2 = await pair.host.waitFor('game_state', m => m.state.zombies.length === 1, { from: countFromH + 2 });
  assert.equal(g2.state.zombies[0].row, 3);
  assert.equal(g2.state.zSun, zSunBefore - 50);

  // 未解锁不能召唤僵王
  res = await pair.guest.act('boss', {});
  assert.equal(res.ok, false);
  assert.equal(res.code, 'BOSS_LOCKED');

  // 阳光收集：服务端按 ID 只结算一次
  const room = srv.rooms.get(pair.code);
  const beforeSun = room.game.sun;
  room.game.suns.push({ id: 777001, x: 300, y: 300, vy: 0, value: 20, life: 10 });
  res = await pair.host.act('collect', { id: 777001 });
  assert.equal(res.ok, true);
  assert.equal(res.value, 20);
  assert.equal(room.game.sun, beforeSun + 20);
  res = await pair.host.act('collect', { id: 777001 });
  assert.equal(res.ok, false);
  assert.equal(res.code, 'SUN_GONE');

  // 非法操作返回明确原因
  room.game.plantCds = {};
  room.game.sun = 500;
  res = await pair.host.act('plant', { unit: 'peashooter', row: 2, col: 0 });
  assert.equal(res.code, 'COL_ZERO');
  res = await pair.host.act('plant', { unit: 'firefly', row: 99, col: 1 });
  assert.equal(res.code, 'OUT_OF_BOUNDS');
  res = await pair.host.act('plant', { unit: 'shovel', row: 2, col: 1 });
  assert.equal(res.code, 'INVALID_TYPE');
  res = await pair.guest.act('deploy', { unit: 'normal', row: 8 });
  assert.equal(res.code, 'OUT_OF_BOUNDS');
  res = await pair.guest.act('nonsense', {});
  assert.equal(res.code, 'BAD_ACTION');

  // 快捷喊话与表情
  let fromH = pair.host.mark(), fromG = pair.guest.mark();
  res = await pair.host.act('chat', { id: 'nice' });
  assert.equal(res.ok, true);
  const chatMsg = await pair.guest.waitFor('chat', m => m.presetId === 'nice' && m.code === pair.code, { from: fromG });
  assert.equal(chatMsg.text, '漂亮！');
  assert.equal(chatMsg.from.seat, 0);
  fromG = pair.guest.mark();
  res = await pair.guest.act('emote', { emoji: '😎' });
  assert.equal(res.ok, true);
  await pair.host.waitFor('game_state', m => m.state.emotes.length >= 1, { from: fromH });
  res = await pair.guest.act('emote', { emoji: '<bad>' });
  assert.equal(res.ok, false);
  assert.equal(res.code, 'INVALID_EMOJI');

  // Ping/Pong
  const t = 123456;
  const pong = await pair.host.sendAndWait({ type: 'ping', t }, 'pong');
  assert.equal(pong.t, t);
  assert.ok(pong.serverTime > 0);

  pair.host.close(); pair.guest.close();
});

test('三局两胜、地图与月相轮换、交换阵营与再来一场', async () => {
  const pair = await createPair('plant');
  await readyBoth(pair);
  await startRound(pair, 1);

  // 第 1 回合：僵尸方破防
  let fromH = pair.host.mark(), fromG = pair.guest.mark();
  forceFinish(pair.code, 'zombie');
  let roomH = await pair.host.waitRoom(r => r.phase === 'round_over' && r.lastRound, { from: fromH });
  assert.deepEqual(roomH.room.wins, [0, 1]);
  assert.equal(roomH.room.lastRound.winnerSide, 'zombie');
  assert.equal(roomH.room.lastRound.reason, 'house');
  await pair.guest.waitRoom(r => r.phase === 'round_over', { from: fromG });

  // 未准备不能开下一回合
  let err = await pair.host.sendAndWait({ type: 'start_series' }, 'error');
  assert.equal(err.code, 'NOT_READY');

  await readyBoth(pair);
  fromH = pair.host.mark(); fromG = pair.guest.mark();
  pair.host.send({ type: 'start_series' });
  await pair.host.waitRoom(r => r.phase === 'playing' && r.round === 2, { from: fromH, timeout: 5000 });
  await pair.guest.waitRoom(r => r.phase === 'playing' && r.round === 2, { from: fromG, timeout: 5000 });
  const g2 = await pair.guest.waitFor('game_state', m => m.state.ruleId === 'fullmoon', { from: fromG });
  assert.equal(g2.state.ruleId, 'fullmoon');
  assert.equal(g2.state.mapIndex, 1);
  assert.ok(g2.state.zSun >= 125);
  assert.equal(g2.state.zSun, 125);

  // 第 2 回合：植物方击倒僵王
  fromH = pair.host.mark(); fromG = pair.guest.mark();
  forceFinish(pair.code, 'plant');
  roomH = await pair.host.waitRoom(r => r.phase === 'round_over' && r.lastRound && r.lastRound.round === 2, { from: fromH });
  assert.deepEqual(roomH.room.wins, [1, 1]);
  assert.equal(roomH.room.lastRound.reason, 'boss');

  // 第 3 回合：血月 + 月夜花庭，植物方夺冠
  await readyBoth(pair);
  fromH = pair.host.mark(); fromG = pair.guest.mark();
  pair.host.send({ type: 'start_series' });
  await pair.host.waitRoom(r => r.phase === 'playing' && r.round === 3, { from: fromH, timeout: 5000 });
  await pair.guest.waitRoom(r => r.phase === 'playing' && r.round === 3, { from: fromG, timeout: 5000 });
  const g3 = await pair.guest.waitFor('game_state', m => m.state.ruleId === 'bloodmoon', { from: fromG });
  assert.equal(g3.state.ruleId, 'bloodmoon');
  assert.equal(g3.state.mapIndex, 2);
  assert.equal(g3.state.sun, 100 + (g3.state.buffs.plant.some(b => b.id === 'sunny') ? 25 : 0));
  fromH = pair.host.mark(); fromG = pair.guest.mark();
  forceFinish(pair.code, 'plant');
  const overH = await pair.host.waitRoom(r => r.phase === 'series_over' && r.lastRound, { from: fromH });
  assert.deepEqual(overH.room.wins, [2, 1]);
  assert.equal(overH.room.hostSeat, 0);
  assert.equal(overH.room.lastRound.round, 3);
  assert.equal(overH.room.lastRound.winnerSide, 'plant');
  await pair.guest.waitRoom(r => r.phase === 'series_over', { from: fromG });

  // 系列赛结束后交换阵营 → 回到等待大厅并互换双方阵营
  fromH = pair.host.mark(); fromG = pair.guest.mark();
  pair.host.send({ type: 'swap_sides' });
  let roomG = await pair.guest.waitRoom(r => r.phase === 'waiting' && r.sides[0] === 'zombie', { from: fromG });
  assert.equal(roomG.room.sides[0], 'zombie');
  assert.equal(roomG.room.sides[1], 'plant');
  assert.deepEqual(roomG.room.wins, [0, 0]);
  assert.equal(roomG.room.round, 0);

  // 房主切换地图，重新准备后新系列从新月规则开始，原植物方（seat 1）现在成为僵尸方
  fromH = pair.host.mark();
  pair.host.send({ type: 'cycle_map' });
  await pair.host.waitRoom(r => r.mapIndex === 1, { from: fromH });
  await pair.guest.waitRoom(r => r.mapIndex === 1 && r.phase === 'waiting');
  await readyBoth(pair);
  await startRound(pair, 1);
  const room = srv.rooms.get(pair.code);
  assert.equal(room.game.ruleId, 'newmoon');
  assert.equal(room.game.mapIndex, 1);
  const rA = await pair.host.act('deploy', { unit: 'normal', row: 1 });
  assert.equal(rA.ok, true, '交换阵营后房主应能部署僵尸');
  const rB = await pair.guest.act('deploy', { unit: 'normal', row: 1 });
  assert.equal(rB.code, 'WRONG_SIDE', '交换阵营后原植物方不能再部署僵尸');
  assert.equal(srv.rooms.get(pair.code).game.zombies.length, 1);
  assert.equal(srv.rooms.get(pair.code).game.zombies[0].row, 1);

  pair.host.close(); pair.guest.close();
});

test('断线暂停、token 原位恢复、超时判负后 token 失效', async () => {
  const pair = await createPair('plant');
  await readyBoth(pair);
  await startRound(pair, 1);
  await sleep(120);

  // 掉线：对局暂停并冻结模拟
  let fromH = pair.host.mark();
  pair.guest.close();
  const pausedRoom = await pair.host.waitRoom(r => r.paused && !r.seats[1].connected, { from: fromH });
  assert.equal(pausedRoom.room.pauseReason, 'disconnected');
  assert.ok(pausedRoom.room.pausedRemaining >= 1);
  const tPaused = srv.rooms.get(pair.code).game.time;
  await sleep(100);
  assert.equal(srv.rooms.get(pair.code).game.time, tPaused, '暂停期间游戏时间不能推进');

  // 宽限期内部重连
  const guest2 = await Client.connect('Guest2');
  let fromG = guest2.mark();
  const resumed = await guest2.sendAndWait({ type: 'resume', code: pair.code, token: pair.tokenG }, 'joined');
  assert.equal(resumed.resumed, true);
  assert.equal(resumed.seat, 1);
  assert.equal(resumed.code, pair.code);
  const resumedRoom = await guest2.waitRoom(r => !r.paused && r.seats[1].connected, { from: fromG });
  assert.equal(resumedRoom.room.phase, 'playing');
  const snap = await guest2.waitFor('game_state', m => m.state.time >= tPaused, { from: fromG });
  assert.equal(snap.code, pair.code);
  await sleep(120);
  assert.ok(srv.rooms.get(pair.code).game.time > tPaused, '恢复后模拟应继续推进');

  // 超过宽限期未回来：对手直接赢得系列赛
  fromH = pair.host.mark();
  guest2.close();
  await pair.host.waitRoom(r => r.paused && !r.seats[1].connected, { from: fromH });
  const over = await pair.host.waitRoom(r => r.phase === 'series_over' && r.lastRound && r.lastRound.reason === 'disconnect', { from: fromH, timeout: 3000 });
  assert.equal(over.room.lastRound.winnerSeat, 0);
  assert.equal(over.room.lastRound.winnerSide, 'plant');
  assert.equal(over.room.seats[1].occupied, false);
  assert.ok(over.room.wins[0] >= 2);

  // 判负后原 token 不能再恢复
  const late = await Client.connect('Late');
  const err = await late.sendAndWait({ type: 'resume', code: pair.code, token: pair.tokenG }, 'error');
  assert.equal(err.code, 'RESUME_FAILED');
  late.close();
  pair.host.close();
});

test('随机阵营、房间满员/掉线保护期占位、主动离开与补位', async () => {
  const host = await Client.connect('HostR');
  const joinedH = await host.sendAndWait({ type: 'create_room', name: '随机甲', side: 'random', mapIndex: 2 }, 'joined');
  const code = joinedH.code;
  const room0 = await host.waitRoom(r => r.phase === 'waiting');
  assert.deepEqual(room0.room.sides, [null, null]);
  assert.equal(room0.room.mapIndex, 2);

  const guest = await Client.connect('GuestR');
  const joinedG = await guest.sendAndWait({ type: 'join_room', code, name: '随机乙' }, 'joined');
  const room1 = await host.waitRoom(r => r.seats[1].occupied && r.seats[0].side && r.seats[1].side);
  assert.deepEqual([...room1.room.sides].sort(), ['plant', 'zombie']);
  assert.equal(room1.room.seats[0].side, room1.room.sides[0]);
  assert.equal(room1.room.seats[1].side, room1.room.sides[1]);
  const hostSide = room1.room.seats[0].side;

  const third = await Client.connect('Third');
  let err = await third.sendAndWait({ type: 'join_room', code, name: '第三人' }, 'error');
  assert.equal(err.code, 'ROOM_FULL');

  // 访客主动离开，席位立即空出且不保留
  let fromH = host.mark();
  guest.send({ type: 'leave_room' });
  const roomAfterLeave = await host.waitRoom(r => !r.seats[1].occupied, { from: fromH });
  assert.equal(roomAfterLeave.room.phase, 'waiting');
  assert.equal(roomAfterLeave.room.seats[0].side, hostSide, '剩余房主保持原有阵营');

  const joiner1 = await Client.connect('Joiner1');
  const j1 = await joiner1.sendAndWait({ type: 'join_room', code, name: '补位一号' }, 'joined');
  assert.equal(j1.seat, 1);
  const room2 = await host.waitRoom(r => r.seats[1].occupied && r.seats[1].name === '补位一号', { from: fromH });
  assert.notEqual(room2.room.seats[1].side, hostSide);

  // 新访客异常断线：宽限期内第三人不能抢座
  fromH = host.mark();
  joiner1.close();
  await host.waitRoom(r => !r.seats[1].connected, { from: fromH });
  err = await third.sendAndWait({ type: 'join_room', code, name: '抢座者' }, 'error');
  assert.equal(err.code, 'ROOM_GRACE');
  // 宽限期结束后空出席位，可以补位
  const roomFree = await host.waitRoom(r => !r.seats[1].occupied, { from: fromH, timeout: 3000 });
  assert.equal(roomFree.room.phase, 'waiting');
  fromH = third.mark();
  const j3 = await third.sendAndWait({ type: 'join_room', code, name: '补位二号' }, 'joined');
  assert.equal(j3.seat, 1);
  await host.waitRoom(r => r.seats[1].occupied && r.seats[1].name === '补位二号', { from: fromH });

  // 房主离开，新房主自动接管
  const fromT = third.mark();
  host.send({ type: 'leave_room' });
  const promoted = await third.waitRoom(r => r.hostSeat === 1 && !r.seats[0].occupied, { from: fromT });
  assert.equal(promoted.room.seats[1].isHost, true);
  assert.equal(promoted.room.phase, 'waiting');

  third.close();
});

test('健壮性：非法格式、非法房间号、错误 token 与房主权限', async () => {
  const c = await Client.connect('Bad');
  c.ws.send('not json at all');
  c.ws.send(JSON.stringify({ type: 'join_room', code: '!!', name: 'x' }));
  const invalidCode = await c.waitFor('error', m => m.code === 'INVALID_CODE');
  assert.ok(invalidCode.message.length > 0);
  const err = await c.sendAndWait({ type: 'join_room', code: 'ZZZZZZ', name: 'x' }, 'error');
  assert.equal(err.code, 'ROOM_NOT_FOUND');
  c.ws.send(JSON.stringify({ type: 'totally_unknown' }));
  const bad = await c.waitFor('error', m => m.code === 'BAD_REQUEST');
  assert.match(bad.message, /请求/);

  const joined = await c.sendAndWait({ type: 'create_room', name: '房主', side: 'zombie', mapIndex: 0 }, 'joined');
  const ack = await c.waitFor('room_state', m => m.room.code === joined.code);
  assert.deepEqual(ack.room.sides, ['zombie', 'plant']);

  // 只有一个人，准备也没用
  let from = c.mark();
  c.send({ type: 'set_ready', ready: true });
  await c.waitRoom(r => r.seats[0].ready, { from });
  let e = await c.sendAndWait({ type: 'start_series' }, 'error');
  assert.equal(e.code, 'NEED_TWO_PLAYERS');

  // 另一个客户端不能用错误 token 恢复
  const d = await Client.connect('BadResume');
  e = await d.sendAndWait({ type: 'resume', code: joined.code, token: 'deadbeef' }, 'error');
  assert.equal(e.code, 'RESUME_FAILED');
  // 非房主不能操作房主设置；加入后访客测试
  const j = await d.sendAndWait({ type: 'join_room', code: joined.code, name: '访客' }, 'joined');
  const guestErr = await d.sendAndWait({ type: 'swap_sides' }, 'error');
  assert.equal(guestErr.code, 'NOT_HOST');
  const guestErr2 = await d.sendAndWait({ type: 'cycle_map' }, 'error');
  assert.equal(guestErr2.code, 'NOT_HOST');
  // 房主在等待阶段也可切地图
  from = c.mark();
  c.send({ type: 'cycle_map' });
  const m2 = await c.waitRoom(r => r.mapIndex === 1, { from });
  assert.equal(m2.room.mapIndex, 1);
  assert.equal(m2.room.seats[0].ready, false, '修改设置后准备状态应重置');
  assert.equal(j.seat, 1);

  c.close(); d.close();
});

test('HTTP 长轮询兼容通道：无 WebSocket 也能建房、开局、操作同步、暂停与恢复', async () => {
  const host = await new HttpTestClient('HttpHost').connect();
  const guest = await new HttpTestClient('HttpGuest').connect();
  assert.ok(host.sid && guest.sid, '应返回不可猜测的会话 id');
  let from = host.mark();
  host.send({ type: 'create_room', name: '长轮询甲', side: 'plant', mapIndex: 0 });
  const joinedH = await host.waitFor('joined', null, { from });
  const code = joinedH.code;
  from = guest.mark();
  guest.send({ type: 'join_room', code, name: '长轮询乙' });
  const joinedG = await guest.waitFor('joined', null, { from });
  assert.equal(joinedG.seat, 1);
  await host.waitFor('room_state', m => m.room.seats[1].occupied && m.room.seats[1].side === 'zombie', { from });

  // 准备 → 倒计时 → 开局
  from = host.mark(); host.send({ type: 'set_ready', ready: true });
  await host.waitFor('room_state', m => m.room.seats[0].ready, { from });
  from = guest.mark(); guest.send({ type: 'set_ready', ready: true });
  await host.waitFor('room_state', m => m.room.seats[0].ready && m.room.seats[1].ready, { from });
  from = guest.mark(); host.send({ type: 'start_series' });
  await guest.waitFor('room_state', m => m.room.phase === 'playing' && m.room.code === code, { from, timeout: 4500 });
  const initial = await host.waitFor('game_state', m => m.state.time >= 0, { from });

  // 权威操作：植物方种植、僵尸方部署；结果通过长轮询返回
  let fromG = guest.mark();
  let res = await host.act('plant', { unit: 'sunflower', row: 2, col: 1 });
  assert.equal(res.ok, true);
  const seenByGuest = await guest.waitFor('game_state', m => m.state.plants.length === 1, { from: fromG });
  assert.equal(seenByGuest.state.sun, initial.state.sun - 50);
  from = host.mark();
  res = await guest.act('deploy', { unit: 'normal', row: 3 });
  assert.equal(res.ok, true);
  const seenByHost = await host.waitFor('game_state', m => m.state.zombies.length === 1, { from });
  assert.equal(seenByHost.state.zombies[0].row, 3);
  // 错误权限仍被权威拒绝
  res = await guest.act('plant', { unit: 'sunflower', row: 1, col: 1 });
  assert.equal(res.code, 'WRONG_SIDE');

  // 兼容通道同样支持掉线冻结与原位恢复
  await guest.disconnect();
  await host.waitFor('room_state', m => m.room.paused && !m.room.seats[1].connected, { timeout: 3000 });
  assert.equal(srv.rooms.get(code).paused, true);
  const guest2 = await new HttpTestClient('HttpGuest2').connect();
  from = guest2.mark();
  guest2.send({ type: 'resume', code, token: joinedG.token });
  const resumed = await guest2.waitFor('joined', null, { from });
  assert.equal(resumed.resumed, true);
  await guest2.waitFor('room_state', m => m.room.phase === 'playing' && !m.room.paused, { from });
  await host.waitFor('room_state', m => !m.room.paused && m.room.seats[1].connected, { timeout: 3000 });
  from = guest2.mark();
  res = await guest2.act('emote', { emoji: '😎' });
  assert.equal(res.ok, true);
  await host.waitFor('game_state', m => m.state.emotes.length >= 1, { from: host.mark() });
  await guest2.disconnect(); await host.disconnect();
});
