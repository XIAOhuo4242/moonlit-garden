/*
 * 月夜花园：星火对决 — 前端交互与联机客户端
 * 单机在本地运行同一份共享引擎；联机只发送操作意图，完全以服务端快照为准。
 */
(function () {
  'use strict';
  const E = window.GardenEngine;
  const R = window.GardenRenderer;
  const $ = id => document.getElementById(id);
  const LS_NAME = 'mg_name_v2';
  const LS_SFX = 'mg_sfx_v2';
  const LS_MAP = 'mg_map_v2';
  const SESSION_KEY = 'mg_session_v2';
  const ROOM_RE = /^[A-HJ-NP-Z2-9]{6}$/;
  const CELL_W = E.CELL_W, CELL_H = E.CELL_H;
  const PLANT_ICON = Object.fromEntries(E.CARD_ORDER);
  const ZOMBIE_ICON = Object.fromEntries(E.ZCARD_ORDER);
  // 卡牌使用简短名字，保证小尺寸下也能一眼读清；完整名称与说明在「单位档案 / 图鉴」中。
  const PLANT_CARD_NAME = {
    sunflower: '向日葵', sunshroom: '阳光菇', twinflower: '双子葵', peashooter: '豌豆', doublepea: '双发',
    twopea: '双向', icepea: '寒冰', firepea: '火焰', torchwood: '火炬', wallnut: '坚果', chomper: '大嘴花',
    potatomine: '土豆雷', squash: '窝瓜', spikeweed: '地刺', melonpult: '西瓜', gatlingpea: '机枪',
    cactus: '仙人掌', kernelpult: '玉米', wintermelon: '冰西瓜', pepper: '辣椒', goldsun: '金葵', firefly: '萤火兰', shovel: '铲子'
  };
  const ZOMBIE_CARD_NAME = {
    normal: '普通', cone: '路障', bucket: '铁桶', football: '橄榄球', miner: '矿工', pole: '撑杆',
    ladder: '梯子', imp: '小鬼', runner: '疾跑', shield: '盾牌', pharaoh: '法老', balloon: '气球', joker: '小丑', mage: '星蚀术士'
  };
  const SIDE_META = {
    plant: { icon: '🌻', name: '植物方', title: '植物方 · 园丁', eyebrow: 'SIDE A · 你的身份' },
    zombie: { icon: '🧟', name: '僵尸方', title: '僵尸方 · 夜行者', eyebrow: 'SIDE B · 你的身份' }
  };
  const MOON_ICON = { newmoon: '🌒', fullmoon: '🌕', bloodmoon: '🔴' };
  const PHASE_META = {
    waiting: ['准备大厅', ''], countdown: ['即将开战', 'violet'], playing: ['对战中', 'violet'],
    round_over: ['回合结束', 'warn'], series_over: ['对决结束', 'warn']
  };

  let heroCtx = null, gameCtx = null;

  const app = {
    screen: 'home', tab: 'create', createSide: 'plant', createMap: 0, soloMap: 0, soloMode: 'solo',
    sfx: true, guideOpen: false, guideTab: 'rules',
    ws: null, wsState: 'offline', connectingPromise: null, heartbeatTimer: null,
    preferHttp: false,
    reconnectTimer: null, reconnectAttempt: 0, lastMsgAt: 0, rtt: null, serverOk: false,
    room: null, roomCode: null, mySeat: -1, token: null, remoteState: null, blankState: null, blankKey: null,
    local: null, localOverAnnounced: false,
    ui: { selected: null, hover: { row: -1, col: -1 }, side: 'plant' },
    cardEls: [], cardsBuiltFor: null,
    overlaySig: '', lastRoomPhase: null, lastCountdownN: null,
    pending: {}, reqSeq: 0,
    authBusy: false, authBusyTimer: null,
    chatTimer: null, exitArmed: false, exitArmTimer: null,
    pauseActive: false, pauseDeadlineAt: 0,
    heroState: null, rulesSig: '', unitSig: '', oppSig: '', connSig: '',
    lastCardSync: 0, nameSaved: true, autoJoinCode: null, statusTimer: null,
    audioCtx: null, onlineInfo: null
  };

  /* ============================ 小型工具 ============================ */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function setText(el, text) { if (el && el.textContent !== String(text)) el.textContent = String(text); }
  function formatTime(sec) {
    const n = Math.max(0, Math.round(Number(sec) || 0));
    if (n < 60) return n + ' 秒';
    return Math.floor(n / 60) + ' 分 ' + String(n % 60).padStart(2, '0') + ' 秒';
  }
  function nowMs() { return (window.performance && performance.now) ? performance.now() : Date.now(); }
  function lsGet(k) { try { return localStorage.getItem(k); } catch (_) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (_) {} }
  function readSession() {
    try { const s = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null'); if (s && typeof s.code === 'string' && typeof s.token === 'string') return s; } catch (_) {}
    return null;
  }
  function saveSession() {
    if (!app.roomCode || !app.token) return;
    try { sessionStorage.setItem(SESSION_KEY, JSON.stringify({ code: app.roomCode, token: app.token })); } catch (_) {}
  }
  function clearSession() { try { sessionStorage.removeItem(SESSION_KEY); } catch (_) {} }

  function toast(text, kind) {
    const root = $('toastRoot'); if (!root || !text) return;
    const el = document.createElement('div');
    el.className = 'toast ' + (kind || 'info');
    el.textContent = text;
    root.appendChild(el);
    while (root.children.length > 3) root.removeChild(root.firstChild);
    setTimeout(() => { if (el.parentNode) el.parentNode.removeChild(el); }, kind === 'error' ? 3400 : 2700);
  }

  /* ============================ 合成音效 ============================ */
  function ensureAudio() {
    if (!app.sfx) return null;
    try {
      if (!app.audioCtx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        app.audioCtx = new AC();
      }
      if (app.audioCtx.state === 'suspended') app.audioCtx.resume().catch(() => {});
      return app.audioCtx;
    } catch (_) { return null; }
  }
  function tone(ac, freq, dur, type, vol, delay, slideTo) {
    try {
      const t0 = ac.currentTime + (delay || 0);
      const osc = ac.createOscillator(), gain = ac.createGain();
      osc.type = type || 'sine';
      osc.frequency.setValueAtTime(freq, t0);
      if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol || 0.03), t0 + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(gain); gain.connect(ac.destination);
      osc.start(t0); osc.stop(t0 + dur + 0.03);
    } catch (_) {}
  }
  const SFX = {
    click: [[520, .035, 'triangle', .012]],
    plant: [[330, .07, 'sine', .04, 0], [494, .09, 'sine', .035, .06]],
    sun: [[880, .06, 'sine', .03, 0], [1320, .1, 'sine', .028, .055]],
    deploy: [[150, .09, 'triangle', .055, 0, 85], [82, .13, 'sine', .05, .055]],
    shovel: [[380, .08, 'triangle', .035, 0, 170]],
    error: [[190, .08, 'square', .022, 0, 150], [150, .09, 'square', .02, .07]],
    boss: [[98, .32, 'sawtooth', .04, 0, 55], [60, .42, 'sine', .06, .2]],
    countdown: [[660, .075, 'sine', .04]],
    start: [[392, .1, 'sine', .045, 0], [523, .1, 'sine', .045, .085], [659, .16, 'sine', .05, .17]],
    win: [[523, .12, 'sine', .05, 0], [659, .12, 'sine', .05, .1], [784, .12, 'sine', .05, .2], [1047, .24, 'sine', .055, .3]],
    lose: [[392, .16, 'triangle', .043, 0], [330, .16, 'triangle', .043, .14], [262, .28, 'sine', .05, .28]],
    chat: [[620, .05, 'sine', .022, 0], [780, .065, 'sine', .022, .05]],
    emote: [[700, .05, 'sine', .025, 0], [920, .075, 'sine', .025, .05]],
    ready: [[523, .075, 'sine', .032]]
  };
  function playSfx(name) {
    if (!app.sfx || !name) return;
    const ac = ensureAudio(); if (!ac) return;
    const seq = SFX[name]; if (!seq) return;
    for (const n of seq) tone(ac, n[0], n[1], n[2], n[3], n[4], n[5]);
  }
  function updateSfxButton() {
    const btn = $('sfxBtn'); if (!btn) return;
    btn.innerHTML = '♪ <span>音效 ' + (app.sfx ? '开' : '关') + '</span>';
    btn.classList.toggle('off', !app.sfx);
  }
  function toggleSfx() {
    app.sfx = !app.sfx; lsSet(LS_SFX, app.sfx ? '1' : '0');
    if (app.sfx) { ensureAudio(); playSfx('click'); }
    updateSfxButton();
  }

  /* ============================ 偏好 / 启动 ============================ */
  function loadPrefs() {
    app.sfx = lsGet(LS_SFX) !== '0';
    const m = Number(lsGet(LS_MAP)); app.soloMap = Number.isInteger(m) && m >= 0 && m < E.MAPS.length ? m : 0;
    let name = lsGet(LS_NAME);
    if (!name) { name = '园丁' + String(Math.floor(1000 + Math.random() * 9000)); lsSet(LS_NAME, name); }
    $('nameInput').value = name;
  }
  function saveName() {
    const v = $('nameInput').value.trim();
    if (v) lsSet(LS_NAME, v);
  }
  function ensureName() {
    let v = $('nameInput').value.replace(/[<>=`]/g, '').trim();
    if (!v) { v = '园丁' + String(Math.floor(1000 + Math.random() * 9000)); $('nameInput').value = v; }
    lsSet(LS_NAME, v); return v;
  }
  function applySoloPickers() {
    document.querySelectorAll('#soloMapPicker button').forEach(b => b.classList.toggle('active', Number(b.dataset.map) === app.soloMap));
    document.querySelectorAll('#createMapPicker button').forEach(b => b.classList.toggle('active', Number(b.dataset.map) === app.createMap));
    document.querySelectorAll('#sideOptions button').forEach(b => {
      const on = b.dataset.side === app.createSide; b.classList.toggle('active', on); b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  function applyQueryRoom() {
    const code = cleanRoomCode(new URLSearchParams(location.search).get('room') || '');
    if (code) {
      app.autoJoinCode = code;
      clearSession();
      setTab('join');
      $('roomInput').value = code;
      setTimeout(() => { const b = $('joinRoomBtn'); if (b) b.focus(); }, 60);
    }
  }
  function cleanRoomCode(raw) { return String(raw || '').toUpperCase().replace(/[^A-Z2-9]/g, '').replace(/[OI]/g, '').slice(0, 6); }

  /* ============================ 联机状态与 WebSocket ============================ */
  function wsUrl() { return (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws'; }
  function updateNetPill() {
    const pill = $('netPill'), text = $('netPillText'); if (!pill) return;
    let label = '离线单机', cls = '';
    if (app.wsState === 'online') { label = app.roomCode ? '联机中' : '联机就绪'; cls = 'online'; }
    else if (app.wsState === 'connecting') { label = '连接中…'; cls = 'warn'; }
    else if (app.wsState === 'reconnecting') { label = '重连中…'; cls = 'warn'; }
    else if (app.serverOk) { label = '联机可用'; cls = ''; }
    pill.className = 'net-pill ' + cls;
    setText(text, label);
  }
  function setNetState(s) { app.wsState = s; updateNetPill(); if (app.screen === 'game') updateConnChip(); }
  /*
   * HTTP 兼容通道：部分公共隧道 / 手机浏览器 / 公司网络会拦截 WebSocket 升级，
   * 但普通 HTTPS 请求仍然可用。这里用「2 条并发长轮询 + 顺序号重排」模拟
   * WebSocket 的 onopen / onmessage / onclose 接口，上层房间逻辑完全不变。
   */
  const HTTP_POLL_STREAMS = 2;
  function createHttpTransport() {
    const T = {
      transportKind: 'http', readyState: 0, onopen: null, onmessage: null, onclose: null, onerror: null,
      sid: null, closed: false, outbox: [], sending: false, pollAbort: [], nextSeq: 1, reorder: new Map(), gapTimer: null
    };
    const abortPolls = () => {
      for (const c of T.pollAbort.splice(0)) { try { c.abort(); } catch (_) {} }
      if (T.gapTimer) { clearTimeout(T.gapTimer); T.gapTimer = null; }
    };
    const fireClose = () => {
      if (T.closed) return;
      T.closed = true; T.readyState = 3; abortPolls();
      if (T.onclose) T.onclose({ code: 1006, reason: 'http transport closed', wasClean: false });
    };
    T.forceClose = fireClose;
    const emit = data => { if (!T.closed && T.onmessage) T.onmessage({ data }); };
    const drain = () => {
      while (T.reorder.has(T.nextSeq)) {
        const data = T.reorder.get(T.nextSeq);
        T.reorder.delete(T.nextSeq); T.nextSeq++;
        emit(data);
        if (T.closed) return;
      }
      if (T.reorder.size) {
        if (!T.gapTimer) T.gapTimer = setTimeout(() => {
          T.gapTimer = null; if (T.reorder.size && !T.closed) fireClose();
        }, 6000);
      } else if (T.gapTimer) { clearTimeout(T.gapTimer); T.gapTimer = null; }
    };
    const ingest = msgs => {
      if (!Array.isArray(msgs)) return;
      for (const item of msgs) {
        if (!item || typeof item.data !== 'string') continue;
        if (item.seq == null) { emit(item.data); continue; }
        if (item.seq < T.nextSeq) continue;
        T.reorder.set(item.seq, item.data);
      }
      drain();
    };
    const pollOnce = async () => {
      const ctrl = new AbortController(); T.pollAbort.push(ctrl);
      try {
        const r = await fetch('/api/rt/poll?sid=' + encodeURIComponent(T.sid), { cache: 'no-store', signal: ctrl.signal, headers: { 'ngrok-skip-browser-warning': 'true' } });
        const idx = T.pollAbort.indexOf(ctrl); if (idx >= 0) T.pollAbort.splice(idx, 1);
        if (T.closed) return;
        if (r.status === 410 || r.status === 404) { fireClose(); return; }
        if (r.status === 429) { await new Promise(res => setTimeout(res, 450)); return; }
        if (!r.ok) throw new Error('poll ' + r.status);
        const j = await r.json();
        if (T.closed) return;
        ingest(j && j.msgs);
      } catch (err) {
        const idx = T.pollAbort.indexOf(ctrl); if (idx >= 0) T.pollAbort.splice(idx, 1);
        if (!T.closed && err && err.name !== 'AbortError') fireClose();
      }
    };
    const pollLoop = async () => { while (!T.closed && T.readyState === 1) await pollOnce(); };
    const pump = () => {
      if (T.sending || T.closed || T.readyState !== 1 || !T.sid) return;
      const next = T.outbox.shift(); if (next == null) return;
      T.sending = true;
      fetch('/api/rt/send?sid=' + encodeURIComponent(T.sid), {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'ngrok-skip-browser-warning': 'true' }, body: next, cache: 'no-store'
      }).then(r => {
        if (T.closed) return;
        if (r.status === 410 || r.status === 404) { fireClose(); return; }
        if (!r.ok && r.status !== 429) throw new Error('send ' + r.status);
      }).catch(() => { if (!T.closed) fireClose(); })
        .finally(() => { T.sending = false; if (!T.closed) pump(); });
    };
    T.send = str => {
      if (T.closed || T.readyState !== 1) return;
      T.outbox.push(typeof str === 'string' ? str : JSON.stringify(str));
      if (T.outbox.length > 200) T.outbox.splice(0, T.outbox.length - 200);
      pump();
    };
    T.close = () => {
      if (T.closed) return;
      T.closed = true; T.readyState = 3; abortPolls();
      const sid = T.sid; if (!sid) return;
      try {
        if (navigator.sendBeacon) navigator.sendBeacon('/api/rt/disconnect?sid=' + encodeURIComponent(sid), '');
        else fetch('/api/rt/disconnect?sid=' + encodeURIComponent(sid), { method: 'POST', keepalive: true, headers: { 'ngrok-skip-browser-warning': 'true' } }).catch(() => {});
      } catch (_) {}
    };
    T.connect = async () => {
      try {
        const r = await fetch('/api/rt/connect', { method: 'POST', headers: { 'Content-Type': 'application/json', 'ngrok-skip-browser-warning': 'true' }, body: '{}', cache: 'no-store' });
        if (!r.ok) throw new Error('connect ' + r.status);
        const j = await r.json(); if (!j || !j.sid) throw new Error('no sid');
        if (T.closed) {
          try { if (navigator.sendBeacon) navigator.sendBeacon('/api/rt/disconnect?sid=' + encodeURIComponent(j.sid), ''); } catch (_) {}
          return;
        }
        T.sid = j.sid; T.readyState = 1;
        if (T.onopen) T.onopen({});
        for (let i = 0; i < HTTP_POLL_STREAMS; i++) pollLoop();
      } catch (err) {
        if (!T.closed) { T.closed = true; T.readyState = 3; if (T.onclose) T.onclose({ code: 1006, reason: 'http connect failed' }); }
      }
    };
    return T;
  }
  function handleTransportClosed() {
    app.ws = null; app.connectingPromise = null; stopHeartbeat(); setAuthBusy(false);
    setNetState('offline');
    if (app.roomCode && app.token) {
      app.reconnectAttempt++; setNetState('reconnecting'); scheduleReconnect();
      if (app.screen === 'game') toast('连接中断，正在尝试恢复对局…', 'info');
      else refreshRoomViewForConnection();
    } else {
      updateNetPill(); refreshRoomViewForConnection();
    }
  }
  function setupTransport(tr, kind, state, onOpen) {
    tr.transportKind = kind;
    tr.onopen = () => {
      if (app.ws !== tr) return;
      state.opened = true;
      app.connectingPromise = null; app.reconnectAttempt = 0; app.lastMsgAt = Date.now();
      setNetState('online'); startHeartbeat(); refreshStatus();
      onOpen(tr);
    };
    tr.onmessage = ev => {
      if (app.ws !== tr) return;
      app.lastMsgAt = Date.now();
      let msg; try { msg = JSON.parse(ev.data); } catch (_) { return; }
      handleMessage(msg);
    };
    tr.onclose = () => {
      if (app.ws !== tr) return;
      if (!state.opened) {
        app.ws = null;
        if (state.fallback) state.fallback(); else state.fail();
        return;
      }
      handleTransportClosed(tr);
    };
    tr.onerror = () => {};
  }
  function openSocket() {
    if (app.ws && app.ws.readyState === WebSocket.OPEN) return Promise.resolve(app.ws);
    if (app.connectingPromise) return app.connectingPromise;
    setNetState('connecting');
    app.connectingPromise = new Promise((resolve, reject) => {
      let finished = false;
      const fail = err => {
        if (finished) return; finished = true; app.connectingPromise = null; setNetState('offline');
        reject(err || new Error('无法连接联机服务器'));
      };
      const succeed = () => { finished = true; app.connectingPromise = null; resolve(app.ws); };
      const startHttp = fromFallback => {
        if (finished) return;
        if (fromFallback) app.preferHttp = true;
        const ht = createHttpTransport();
        setupTransport(ht, 'http', { opened: false, fail: () => fail() }, () => succeed());
        app.ws = ht;
        ht.connect();
      };
      if (app.preferHttp) { startHttp(false); return; }
      let ws;
      try { ws = new WebSocket(wsUrl()); } catch (_) { startHttp(true); return; }
      app.ws = ws;
      let wsTimer = null;
      const wsState = { opened: false };
      wsState.fallback = () => {
        if (finished) return;
        if (wsTimer) { clearTimeout(wsTimer); wsTimer = null; }
        try { ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null; } catch (_) {}
        if (app.ws === ws) app.ws = null;
        try { ws.close(); } catch (_) {}
        startHttp(true);
      };
      wsState.fail = () => wsState.fallback();
      setupTransport(ws, 'ws', wsState, () => { if (wsTimer) { clearTimeout(wsTimer); wsTimer = null; } succeed(); });
      wsTimer = setTimeout(() => {
        if (finished || wsState.opened || app.ws !== ws) return;
        wsState.fallback();
      }, 4500);
    });
    return app.connectingPromise;
  }
  function closeSocketQuietly() {
    const ws = app.ws; app.ws = null; app.connectingPromise = null;
    stopHeartbeat(); clearTimeout(app.reconnectTimer); app.reconnectTimer = null;
    if (ws) { try { if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) ws.close(); } catch (_) {} }
    app.wsState = 'offline'; updateNetPill(); updateConnChip();
  }
  function sendRaw(obj) {
    if (!app.ws || app.ws.readyState !== WebSocket.OPEN) return false;
    try { app.ws.send(JSON.stringify(obj)); return true; } catch (_) { return false; }
  }
  function sendRoom(type, extra) {
    ensureAudio();
    if (!sendRaw(Object.assign({ type }, extra || {}))) { toast('连接已断开，正在重连，请稍候…', 'error'); playSfx('error'); return false; }
    return true;
  }
  function startHeartbeat() {
    stopHeartbeat();
    app.heartbeatTimer = setInterval(() => {
      const ws = app.ws; if (!ws || ws.readyState !== WebSocket.OPEN) return;
      sendRaw({ type: 'ping', t: Date.now() });
      if (Date.now() - app.lastMsgAt > 9500 && ws.bufferedAmount < 200000) {
        if (ws.forceClose) ws.forceClose();
        else { try { ws.close(); } catch (_) {} }
      }
    }, 3000);
  }
  function stopHeartbeat() { if (app.heartbeatTimer) { clearInterval(app.heartbeatTimer); app.heartbeatTimer = null; } }
  function scheduleReconnect() {
    if (app.reconnectTimer) return;
    const delay = Math.min(6000, 600 * Math.pow(2, Math.max(0, app.reconnectAttempt - 1)));
    app.reconnectTimer = setTimeout(async () => {
      app.reconnectTimer = null;
      if (!app.roomCode || !app.token) return;
      try {
        const ws = await openSocket();
        if (app.roomCode && app.token && ws.readyState === WebSocket.OPEN) sendRaw({ type: 'resume', code: app.roomCode, token: app.token });
      } catch (_) {
        if (app.roomCode && app.token && !app.ws && !app.reconnectTimer) scheduleReconnect();
      }
    }, delay);
  }
  function updateConnChip() {
    const el = $('connChip'); if (!el) return;
    let text = '单机模式', warn = false;
    if (!app.local) {
      if (app.wsState === 'online') text = '联机 · ' + (app.ws && app.ws.transportKind === 'http' && !app.local ? '兼容 ' : '') + (app.rtt != null ? app.rtt + 'ms' : '同步中');
      else if (app.wsState === 'reconnecting' || app.wsState === 'connecting') { text = app.wsState === 'connecting' ? '连接中…' : '重连中…'; warn = true; }
      else { text = '连接中断'; warn = true; }
    }
    const sig = text + '|' + warn;
    if (app.connSig !== sig) { app.connSig = sig; el.classList.toggle('warn', warn); el.innerHTML = '<i></i> ' + esc(text); }
  }

  function handleMessage(msg) {
    switch (msg.type) {
      case 'pong':
        if (typeof msg.t === 'number') { app.rtt = Math.max(0, Math.min(999, Date.now() - msg.t)); updateConnChip(); }
        break;
      case 'joined': onJoined(msg); break;
      case 'room_state': if (msg.room && app.roomCode === msg.room.code) onRoomState(msg.room); break;
      case 'game_state': if (app.roomCode === msg.code) { app.remoteState = msg.state; } break;
      case 'action_result': onActionResult(msg); break;
      case 'chat': showChat(msg); break;
      case 'room_left': onRoomLeft(); break;
      case 'error': onServerError(msg); break;
    }
  }
  function onJoined(msg) {
    setAuthBusy(false);
    app.roomCode = msg.code; app.mySeat = msg.seat; app.token = msg.token; app.reconnectAttempt = 0;
    app.serverOk = true; saveSession();
    if (location.search) { try { history.replaceState(null, '', location.pathname); } catch (_) {} }
    app.autoJoinCode = null;
    if (msg.resumed) toast('已恢复房间连接，对局继续', 'success');
  }
  function onServerError(msg) {
    setAuthBusy(false);
    if (msg.code === 'RESUME_FAILED') {
      toast('房间已关闭或席位已过期，已返回大厅', 'info');
      clearRoomLocal(true); setScreenHome(); refreshStatus(); return;
    }
    if (msg.code === 'NOT_READY' || msg.code === 'NOT_HOST' || msg.code === 'BAD_PHASE' || msg.code === 'NEED_TWO_PLAYERS') {
      if (app.room && app.screen === 'home') updateRoomView(app.room);
    }
    toast(msg.message || '操作失败', 'error'); playSfx('error');
  }

  /* ============================ 创建 / 加入 / 离开 ============================ */
  function setAuthBusy(busy) {
    app.authBusy = busy;
    clearTimeout(app.authBusyTimer);
    const c = $('createRoomBtn'), j = $('joinRoomBtn'); if (!c || !j) return;
    c.disabled = busy; j.disabled = busy;
    c.innerHTML = '<span>' + (busy ? '正在连接服务器…' : '创建私人房间') + '</span><span>→</span>';
    j.textContent = busy ? '连接中…' : '加入';
    if (busy) app.authBusyTimer = setTimeout(() => { if (app.authBusy) setAuthBusy(false); }, 8000);
  }
  async function createOrJoin(kind) {
    ensureAudio(); if (app.authBusy) return;
    if (app.roomCode) { toast('你已经在房间里了', 'info'); return; }
    const name = ensureName();
    let code = '';
    if (kind === 'join') {
      code = cleanRoomCode($('roomInput').value); $('roomInput').value = code;
      if (!ROOM_RE.test(code)) { toast('请输入 6 位房间号（字母和数字，不含 0/O/1/I）', 'error'); playSfx('error'); $('roomInput').focus(); return; }
    }
    setAuthBusy(true); playSfx('click');
    try { await openSocket(); }
    catch (_) { setAuthBusy(false); toast('无法连接联机服务器，请确认服务器已启动', 'error'); playSfx('error'); return; }
    let sent;
    if (kind === 'join') sent = sendRaw({ type: 'join_room', code, name });
    else sent = sendRaw({ type: 'create_room', name, side: app.createSide, mapIndex: app.createMap });
    if (!sent) { setAuthBusy(false); toast('发送请求失败，请重试', 'error'); }
  }
  function onRoomLeft() {
    clearRoomLocal(true); setScreenHome(); refreshStatus();
  }
  function clearRoomLocal(closeSocket) {
    clearTimeout(app.reconnectTimer); app.reconnectTimer = null; app.reconnectAttempt = 0;
    clearTimeout(app.authBusyTimer);
    app.room = null; app.roomCode = null; app.token = null; app.mySeat = -1;
    app.remoteState = null; app.blankState = null; app.blankKey = null;
    app.local = null; app.cardsBuiltFor = null; app.cardEls = [];
    app.overlaySig = ''; app.lastRoomPhase = null; app.lastCountdownN = null;
    app.pending = {}; app.ui.selected = null; app.ui.hover = { row: -1, col: -1 };
    app.exitArmed = false; clearTimeout(app.exitArmTimer); app.exitArmTimer = null;
    app.pauseActive = false; app.pauseDeadlineAt = 0; app.rulesSig = ''; app.unitSig = ''; app.oppSig = ''; app.connSig = '';
    clearSession(); app.autoJoinCode = null;
    clearTimeout(app.chatTimer); const bubble = $('chatBubble'); if (bubble) bubble.classList.add('hidden');
    if (closeSocket) closeSocketQuietly();
    setAuthBusy(false);
    if (location.search) { try { history.replaceState(null, '', location.pathname); } catch (_) {} }
    const rail = $('cardRail'); if (rail) rail.innerHTML = '';
    const overlay = $('boardOverlay'); if (overlay) { overlay.classList.add('hidden'); overlay.innerHTML = ''; overlay.classList.remove('countdown'); }
    const pb = $('pauseBanner'); if (pb) pb.classList.add('hidden');
  }
  function leaveRoom() {
    clearTimeout(app.exitArmTimer); app.exitArmed = false;
    ensureAudio();
    if (app.token && app.roomCode && app.ws && app.ws.readyState === WebSocket.OPEN) {
      sendRaw({ type: 'leave_room' });
      // 等待服务端 room_left；如果网络在途中断开，onclose 会触发重连，稍后服务端也会处理掉线保护。
      if (app.wsState !== 'online') { clearRoomLocal(true); setScreenHome(); }
    } else {
      clearRoomLocal(true); setScreenHome(); updateRoomViewForConnection(); refreshStatus();
    }
  }
  function handleBrandClick() {
    ensureAudio();
    if (app.screen === 'game') { handleExitClick(); return; }
    if (app.roomCode) { leaveRoom(); return; }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /* ============================ 房间状态与大厅渲染 ============================ */
  function onRoomState(room) {
    const prevPhase = app.lastRoomPhase;
    app.room = room; app.roomCode = room.code;
    if (!app.token) return;
    const me = room.seats[app.mySeat];
    if (!me || !me.occupied) return;
    if (location.search) { try { history.replaceState(null, '', location.pathname); } catch (_) {} }
    const other = room.seats[1 - app.mySeat];
    const active = room.phase === 'countdown' || room.phase === 'playing' || room.phase === 'round_over' || room.phase === 'series_over';
    const aloneOver = room.phase === 'series_over' && (!other || !other.occupied);
    // 暂停截止计时
    if (room.paused) {
      if (!app.pauseActive) { app.pauseActive = true; app.pauseDeadlineAt = Date.now() + Math.max(1, room.pausedRemaining || room.graceSeconds || 45) * 1000; }
    } else { app.pauseActive = false; app.pauseDeadlineAt = 0; }

    if (active && !aloneOver) {
      const wasHome = app.screen !== 'game';
      if (wasHome) { app.local = null; enterGameScreen(); }
      const key = room.round + ':' + room.mapIndex;
      if (room.phase === 'countdown') {
        if (wasHome || app.blankKey !== key) {
          app.remoteState = null; app.blankKey = key; app.blankState = E.createState({ mode: 'online', round: room.round, baseMap: room.mapIndex, seed: 7 });
          app.ui.selected = null; app.overlaySig = ''; clearChatBubble();
        }
      } else if (!app.blankState || app.blankKey !== key) {
        app.blankKey = key; app.blankState = E.createState({ mode: 'online', round: room.round, baseMap: room.mapIndex, seed: 7 });
      }
      syncGameUI();
    } else {
      if (app.screen === 'game') leaveGameToRoomView(aloneOver);
      updateRoomView(room);
    }

    if (active && !aloneOver) {
      if (prevPhase && prevPhase !== room.phase) {
        if (room.phase === 'playing') playSfx('start');
        else if ((room.phase === 'round_over' || room.phase === 'series_over') && room.lastRound) {
          playSfx(room.lastRound.winnerSeat === app.mySeat ? 'win' : 'lose');
        } else if (room.phase === 'countdown') app.lastCountdownN = null;
      }
      if (room.phase === 'countdown' && !room.paused) {
        const n = Math.max(1, Math.ceil(room.countdown || 1));
        if (n !== app.lastCountdownN) { app.lastCountdownN = n; playSfx('countdown'); }
      }
      app.lastRoomPhase = room.phase;
    } else {
      app.lastRoomPhase = null;
    }
  }
  function refreshRoomViewForConnection() {
    if (app.screen === 'home' && app.room && !$('roomView').classList.contains('hidden')) updateRoomView(app.room);
  }
  function seatCardHtml(seat, idx, room) {
    const you = idx === app.mySeat;
    if (!seat || !seat.occupied) {
      return '<div class="seat-card empty"><div class="seat-top"><span class="seat-avatar">＋</span><span class="seat-name">等待对手加入…</span></div><div class="seat-side"><span>🪑</span>空席位</div><div class="seat-status"><i class="status-dot off"></i>把房间号或邀请链接发给朋友</div></div>';
    }
    const meta = SIDE_META[seat.side] || { icon: '❔', name: '阵营待定' };
    const hostBadge = idx === room.hostSeat ? '<span class="seat-badge">房主</span>' : '';
    const name = (seat.name || '旅人') + (you ? '（你）' : '');
    let status;
    if (you && app.wsState !== 'online') status = '<i class="status-dot off"></i>连接中断，正在重连…';
    else if (!seat.connected) status = '<i class="status-dot off"></i>掉线 · 重连保护 ' + (seat.reconnectIn || 0) + 's';
    else if (seat.ready) status = '<i class="status-dot ready"></i>已准备';
    else status = '<i class="status-dot"></i>在线 · 未准备';
    return '<div class="seat-card ' + (you ? 'you' : '') + '"><div class="seat-top"><span class="seat-avatar">' + (you ? '🌙' : meta.icon) + '</span><span class="seat-name">' + esc(name) + '</span>' + hostBadge + '</div><div class="seat-side"><span>' + meta.icon + '</span>' + meta.name + '</div><div class="seat-status">' + status + '</div></div>';
  }
  function updateRoomView(room) {
    if (!room) { updateRoomViewForConnection(); return; }
    $('lobbyForms').classList.add('hidden'); $('roomView').classList.remove('hidden');
    setText($('roomCodeText'), room.code);
    const connected = app.wsState === 'online';
    const two = !!(room.seats[0] && room.seats[0].occupied && room.seats[1] && room.seats[1].occupied);
    const pill = $('roomPhasePill');
    let pillText, pillCls = '';
    if (!connected) { pillText = '重连中…'; pillCls = 'warn'; }
    else if (room.phase === 'waiting' && !two) pillText = '等待加入';
    else { const pm = PHASE_META[room.phase] || ['准备大厅', '']; pillText = pm[0]; pillCls = pm[1]; }
    setText(pill, pillText); pill.className = 'phase-pill ' + pillCls;
    $('seatCards').innerHTML = seatCardHtml(room.seats[0], 0, room) + seatCardHtml(room.seats[1], 1, room);
    const mapNames = [0, 1, 2].map(i => E.MAPS[(room.mapIndex + i) % E.MAPS.length].name);
    $('roomSettings').innerHTML =
      '<span class="setting-pill">🎯 三局两胜</span>' +
      '<span class="setting-pill">🗺 回合战场：' + mapNames.join(' → ') + '</span>' +
      '<span class="setting-pill">🌗 月相：新月 → 满月 → 血月</span>';

    const me = room.seats[app.mySeat];
    const other = room.seats[1 - app.mySeat];
    const isHost = app.mySeat === room.hostSeat;
    const iReady = !!(me && me.ready);
    const bothReady = two && room.seats.every(s => s && s.occupied && s.connected && s.ready);
    let hint = '';
    if (!connected) hint = '与服务器的连接中断，正在尝试重连…你的席位会保留 45 秒。';
    else if (!two) hint = isHost ? '把房间号和邀请链接发给朋友，等第二位玩家加入。你可以先交换阵营或切换战场。' : '等待房主回到房间…';
    else if (other && !other.connected) hint = '对手暂时掉线，正在等待重连（保护期 45 秒）…';
    else if (room.phase === 'waiting' || room.phase === 'series_over') {
      if (isHost) hint = bothReady ? '双方都已准备，点击「开始对决」。' : iReady ? '你已准备，等待对手准备就绪。' : '选择「准备就绪」；双方都准备后由你开始。';
      else hint = iReady ? '你已准备，等待房主开始对决…' : '点击「准备对决」，准备好后由房主开始。';
    } else if (room.phase === 'round_over') hint = '本回合结束，回到战场准备下一回合。';
    else hint = '对局进行中…';
    $('roomHint').textContent = hint;

    let actions = '';
    const inLobbyPhase = room.phase === 'waiting' || room.phase === 'series_over';
    if (connected && inLobbyPhase) {
      if (two) {
        if (isHost) {
          if (bothReady) actions += '<button class="primary-btn" data-room-action="start" type="button">开始对决 →</button>';
          else actions += '<button class="primary-btn" data-room-action="ready" type="button">' + (iReady ? '取消准备' : '准备就绪') + '</button>';
        } else {
          actions += '<button class="primary-btn" data-room-action="ready" type="button">' + (iReady ? '取消准备' : '准备对决') + '</button>';
        }
      }
      if (isHost) {
        actions += '<button class="ghost-btn" data-room-action="swap" type="button">⇄ 交换阵营</button>';
        actions += '<button class="ghost-btn" data-room-action="cycle-map" type="button">🗺 切换战场</button>';
      }
    }
    $('roomActions').innerHTML = actions;
  }
  function onRoomAction(action) {
    ensureAudio(); if (!app.room) return;
    if (action === 'ready') { const me = app.room.seats[app.mySeat]; if (me) { playSfx('ready'); sendRoom('set_ready', { ready: !me.ready }); } }
    else if (action === 'start') { sendRoom('start_series'); }
    else if (action === 'swap') { sendRoom('swap_sides'); }
    else if (action === 'cycle-map') { playSfx('click'); sendRoom('cycle_map'); }
  }
  function inviteLink() { return location.origin + '/?room=' + (app.roomCode || ''); }
  async function copyText(text, okMsg) {
    ensureAudio();
    try {
      if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); toast(okMsg || '已复制', 'success'); playSfx('ready'); return; }
    } catch (_) {}
    try {
      const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select(); document.execCommand('copy'); document.body.removeChild(ta);
      toast(okMsg || '已复制', 'success'); playSfx('ready');
    } catch (_) { toast('复制失败，请手动复制：' + text, 'error'); }
  }

  /* ============================ 页面切换 ============================ */
  function setScreenHome() {
    app.screen = 'home'; $('gameScreen').classList.add('hidden'); $('homeScreen').classList.remove('hidden');
    document.body.classList.remove('in-game'); closeSideDrawer();
    app.local = null; app.cardsBuiltFor = null; app.cardEls = [];
    const rail = $('cardRail'); if (rail) rail.innerHTML = '';
    app.ui.selected = null; app.ui.hover = { row: -1, col: -1 };
    app.overlaySig = ''; app.lastRoomPhase = null; app.lastCountdownN = null; app.rulesSig = ''; app.unitSig = ''; app.oppSig = '';
    app.exitArmed = false; clearTimeout(app.exitArmTimer); app.exitArmTimer = null;
    const overlay = $('boardOverlay'); if (overlay) { overlay.classList.add('hidden'); overlay.innerHTML = ''; overlay.classList.remove('countdown'); }
    const pb = $('pauseBanner'); if (pb) pb.classList.add('hidden');
    const bubble = $('chatBubble'); if (bubble) bubble.classList.add('hidden');
    if (!app.room) { $('roomView').classList.add('hidden'); $('lobbyForms').classList.remove('hidden'); }
  }
  function enterGameScreen() {
    app.screen = 'game'; $('homeScreen').classList.add('hidden'); $('gameScreen').classList.remove('hidden');
    document.body.classList.add('in-game'); closeSideDrawer();
    app.local = null; app.remoteState = null; app.blankState = null; app.blankKey = null;
    app.cardsBuiltFor = null; app.cardEls = []; $('cardRail').innerHTML = '';
    app.ui.selected = null; app.ui.hover = { row: -1, col: -1 }; app.ui.side = 'plant';
    app.overlaySig = ''; app.lastRoomPhase = null; app.lastCountdownN = null;
    app.rulesSig = ''; app.unitSig = ''; app.oppSig = ''; app.exitArmed = false; clearTimeout(app.exitArmTimer); app.exitArmTimer = null;
    app.pauseActive = false; app.pauseDeadlineAt = 0; app.lastCardSync = 0;
    const overlay = $('boardOverlay'); overlay.classList.add('hidden'); overlay.innerHTML = ''; overlay.classList.remove('countdown');
    $('pauseBanner').classList.add('hidden'); clearChatBubble();
    window.scrollTo(0, 0);
  }
  function leaveGameToRoomView(showNote) {
    app.screen = 'home'; $('gameScreen').classList.add('hidden'); $('homeScreen').classList.remove('hidden');
    document.body.classList.remove('in-game'); closeSideDrawer();
    app.local = null; app.remoteState = null; app.blankState = null; app.blankKey = null; app.cardsBuiltFor = null; app.cardEls = [];
    $('cardRail').innerHTML = ''; app.ui.selected = null; app.ui.hover = { row: -1, col: -1 };
    app.overlaySig = ''; app.lastRoomPhase = null; app.lastCountdownN = null; app.rulesSig = ''; app.unitSig = ''; app.oppSig = '';
    app.exitArmed = false; clearTimeout(app.exitArmTimer); app.exitArmTimer = null;
    app.pauseActive = false; app.pauseDeadlineAt = 0;
    $('boardOverlay').classList.add('hidden'); $('boardOverlay').innerHTML = ''; $('pauseBanner').classList.add('hidden'); clearChatBubble();
    if (showNote) toast('对手已离场，你回到房间；邀请一位新朋友加入后即可继续。', 'info');
    window.scrollTo(0, 0);
  }
  function clearChatBubble() { clearTimeout(app.chatTimer); const b = $('chatBubble'); if (b) b.classList.add('hidden'); }

  /* ============================ 单人模式 ============================ */
  function startSolo(mode) {
    ensureAudio();
    if (app.roomCode) { toast('你还在房间里，请先离开房间再开始单机模式', 'info'); return; }
    app.local = null; enterGameScreen();
    const state = E.createState({ mode, mapIndex: app.soloMap, seed: (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0, aiEnabled: false });
    app.local = { mode, state }; app.localOverAnnounced = false; app.soloMode = mode;
    playSfx('start'); syncGameUI();
  }
  function restartSolo() {
    if (!app.local) return;
    ensureAudio();
    const mode = app.local.mode, ai = !!app.local.state.aiEnabled;
    app.local = { mode, state: E.createState({ mode, mapIndex: app.soloMap, seed: (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0, aiEnabled: ai }) };
    app.localOverAnnounced = false; app.overlaySig = '__reset__'; app.ui.selected = null; app.cardsBuiltFor = null; app.cardEls = []; $('cardRail').innerHTML = '';
    app.rulesSig = ''; app.unitSig = ''; app.lastCardSync = 0;
    playSfx('start'); syncGameUI();
  }
  function returnHomeFromSolo() { ensureAudio(); app.local = null; app.localOverAnnounced = false; setScreenHome(); updateHomeView(); }
  function updateHomeView() {
    $('lobbyForms').classList.remove('hidden'); $('roomView').classList.add('hidden');
  }
  function toggleAi() {
    ensureAudio(); if (!app.local) return;
    app.local.state.aiEnabled = !app.local.state.aiEnabled; playSfx('click'); syncGameUI();
  }

  /* ============================ 卡牌栏 ============================ */
  function ensureCards(side, online) {
    const key = (online ? 'online' : 'local') + ':' + side;
    if (app.cardsBuiltFor === key) return;
    app.cardsBuiltFor = key; app.cardEls = [];
    const rail = $('cardRail'); rail.innerHTML = ''; rail.classList.toggle('zombie', side === 'zombie');
    const list = side === 'zombie' ? E.ZCARD_ORDER : E.CARD_ORDER;
    for (const [unit, icon] of list) {
      const isShovel = unit === 'shovel';
      const def = side === 'zombie' ? E.ZOMBIE_DEF[unit] : E.PLANT_DEF[unit];
      const el = document.createElement('button');
      el.type = 'button'; el.className = 'card'; el.dataset.unit = unit;
      el.setAttribute('aria-label', (side === 'zombie' ? E.ZOMBIE_LABELS[unit] : E.PLANT_LABELS[unit]) + (isShovel ? '' : '，费用 ' + def.cost));
      el.title = side === 'zombie' ? E.ZOMBIE_INFO[unit] : E.PLANT_INFO[unit];
      const cardName = side === 'zombie' ? (ZOMBIE_CARD_NAME[unit] || E.ZOMBIE_LABELS[unit]) : (PLANT_CARD_NAME[unit] || E.PLANT_LABELS[unit]);
      el.innerHTML = '<div class="ico">' + icon + '</div><div class="name">' + esc(cardName) + '</div>' +
        (isShovel ? '' : '<div class="cost">' + def.cost + '</div>');
      let coolMask = null, coolText = null;
      if (side === 'plant' && !isShovel) {
        coolMask = document.createElement('span'); coolMask.className = 'cool-mask';
        coolText = document.createElement('span'); coolText.className = 'cool-text';
        el.appendChild(coolMask); el.appendChild(coolText);
      }
      el.addEventListener('click', () => onCardClick(unit));
      rail.appendChild(el);
      app.cardEls.push({ el, unit, def, icon, coolMask, coolText, isShovel });
    }
    // 新卡 / 新僵尸的小标记（不占用标题空间）
    const newUnits = new Set(['firefly', 'mage']);
    for (const c of app.cardEls) if (newUnits.has(c.unit)) c.el.title = '重制版新增 · ' + c.el.title;
    updateCardSelection();
  }
  function updateCards(state) {
    if (!state) return;
    const side = app.ui.side;
    for (const c of app.cardEls) {
      let disabled = false, cd = 0;
      if (side === 'zombie') {
        disabled = state.zSun < (c.def ? c.def.cost : 0);
      } else if (!c.isShovel) {
        cd = (state.plantCds && state.plantCds[c.unit]) || 0;
        disabled = state.sun < c.def.cost || cd > 0;
        if (c.coolMask) {
          const pct = cd > 0 ? Math.min(100, cd / E.getPlantCooldown(state) * 100) : 0;
          c.coolMask.style.height = pct + '%';
          if (c.coolText) c.coolText.textContent = cd > 0 ? (cd >= 1 ? String(Math.ceil(cd)) : cd.toFixed(1)) : '';
        }
      }
      c.el.classList.toggle('disabled', disabled);
      c.el.classList.toggle('cooling', cd > 0);
      const sel = app.ui.selected === c.unit;
      if (c.el.classList.contains('selected') !== sel) { c.el.classList.toggle('selected', sel); c.el.setAttribute('aria-pressed', sel ? 'true' : 'false'); }
    }
  }
  function updateCardSelection() { for (const c of app.cardEls) c.el.classList.toggle('selected', app.ui.selected === c.unit); }
  function clearSelection() { if (!app.ui.selected) return; app.ui.selected = null; app.unitSig = ''; updateCardSelection(); }
  function onCardClick(unit) {
    ensureAudio();
    const st = currentActiveState(); if (!st) return;
    if (app.local) { if (st.over) return; }
    else if (!app.room || app.room.phase !== 'playing' || app.room.paused) {
      if (app.room && app.room.paused) toast('对局暂停中，等待对手重连…', 'info');
      return;
    }
    const side = app.ui.side;
    if (side === 'zombie') {
      const def = E.ZOMBIE_DEF[unit]; if (!def) return;
      if (st.zSun < def.cost) { toast('脑力不足', 'error'); playSfx('error'); return; }
    } else if (unit !== 'shovel') {
      if (!E.PLANT_DEF[unit]) return;
      if ((st.plantCds[unit] || 0) > 0) { toast('这张卡还在冷却中', 'error'); playSfx('error'); return; }
      if (st.sun < E.PLANT_DEF[unit].cost) { toast('阳光不足', 'error'); playSfx('error'); return; }
    }
    if (app.ui.selected === unit) { clearSelection(); playSfx('click'); return; }
    app.ui.selected = unit; updateCardSelection(); app.unitSig = ''; playSfx('click'); syncUnitInfo(st, side, !app.local);
  }

  /* ============================ 战场交互 ============================ */
  function currentActiveState() { return app.local ? app.local.state : app.remoteState; }
  function canvasPoint(ev) {
    const cv = $('game'), rect = cv.getBoundingClientRect();
    const x = (ev.clientX - rect.left) * (E.CW / rect.width), y = (ev.clientY - rect.top) * (E.CH / rect.height);
    return { x: Math.max(0, Math.min(E.CW - 0.01, x)), y: Math.max(0, Math.min(E.CH - 0.01, y)) };
  }
  function sunAt(state, x, y, radius) {
    let best = null, bd = radius * radius;
    for (const s of state.suns || []) {
      const dx = s.x - x, dy = s.y - y, d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = s; }
    }
    return best;
  }
  function updateHoverCursor(p) {
    const cv = $('game'), side = app.ui.side, st = currentActiveState();
    let cursor = 'default';
    if (st && !st.over && (app.local || (app.room && app.room.phase === 'playing' && !app.room.paused && app.wsState === 'online'))) {
      if (side === 'plant' && sunAt(st, p.x, p.y, 24)) cursor = 'pointer';
      else if (app.ui.selected) cursor = 'crosshair';
    }
    if (cv.style.cursor !== cursor) cv.style.cursor = cursor;
  }
  function handleBoardPointerMove(ev) {
    if (app.screen !== 'game') return;
    const p = canvasPoint(ev);
    app.ui.hover = { row: Math.floor(p.y / CELL_H), col: Math.floor(p.x / CELL_W) };
    updateHoverCursor(p);
  }
  function handleBoardPointerDown(ev) {
    if (app.screen !== 'game') return;
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    ensureAudio();
    const p = canvasPoint(ev);
    app.ui.hover = { row: Math.floor(p.y / CELL_H), col: Math.floor(p.x / CELL_W) };
    handleBoardClick(p.x, p.y);
  }
  function onlineCanAct() {
    if (app.local) return true;
    if (!app.room) return false;
    if (app.room.phase !== 'playing') return false;
    if (app.room.paused) { toast('对局暂停中，等待对手重连…', 'info'); return false; }
    if (app.wsState !== 'online') { toast('连接中断，正在重连…', 'error'); return false; }
    return true;
  }
  function handleBoardClick(x, y) {
    const st = currentActiveState(); if (!st || st.over) return;
    if (!onlineCanAct()) return;
    const side = app.ui.side;
    const row = Math.floor(y / CELL_H), col = Math.floor(x / CELL_W);
    if (side === 'plant') {
      const sun = sunAt(st, x, y, 24);
      if (sun) {
        if (app.local) applyLocal(E.collectSun(st, sun.id), 'collect');
        else sendAction('collect', { id: sun.id, action: 'collect' });
        return;
      }
      const sel = app.ui.selected; if (!sel) return;
      if (sel === 'shovel') {
        if (app.local) applyLocal(E.shovelAt(st, row, col), 'shovel');
        else sendAction('shovel', { row, col });
      } else {
        if (app.local) applyLocal(E.plantAt(st, sel, row, col), 'plant');
        else sendAction('plant', { unit: sel, row, col });
      }
    } else {
      const sel = app.ui.selected; if (!sel) return;
      sendAction('deploy', { unit: sel, row });
    }
  }
  function applyLocal(result, action) {
    if (!result || !result.ok) { toast((result && result.msg) || '操作失败', 'error'); playSfx('error'); return false; }
    if (action === 'plant' || action === 'shovel') clearSelection();
    playSfx(action === 'collect' ? 'sun' : action);
    return true;
  }
  function sendAction(action, fields) {
    if (!app.ws || app.ws.readyState !== WebSocket.OPEN) { toast('连接已断开，正在重连…', 'error'); playSfx('error'); return; }
    const reqId = ++app.reqSeq;
    app.pending[reqId] = action;
    try { app.ws.send(JSON.stringify(Object.assign({ type: 'action', action, reqId }, fields || {}))); }
    catch (_) { delete app.pending[reqId]; toast('发送失败，请重试', 'error'); playSfx('error'); }
  }
  function onActionResult(msg) {
    const action = app.pending[msg.reqId]; delete app.pending[msg.reqId];
    if (msg.ok) {
      if (action === 'plant') { clearSelection(); playSfx('plant'); }
      else if (action === 'shovel') { clearSelection(); playSfx('shovel'); }
      else if (action === 'deploy') { clearSelection(); playSfx('deploy'); }
      else if (action === 'collect') playSfx('sun');
      else if (action === 'boss') playSfx('boss');
      else if (action === 'bossMove') playSfx('click');
      else if (action === 'emote') playSfx('emote');
    } else {
      const silent = msg.code === 'RATE_LIMIT' && (action === 'chat' || action === 'emote');
      if (!silent) { toast(msg.msg || '操作失败', 'error'); playSfx('error'); }
    }
  }
  function sendChat(id) {
    ensureAudio();
    if (!app.room || app.room.phase !== 'playing') { toast('对局进行中才能使用快捷喊话哦', 'info'); return; }
    if (app.room.paused || app.wsState !== 'online') return;
    sendAction('chat', { id, action: 'chat' });
  }
  function sendEmote(emoji) {
    ensureAudio();
    if (!app.room || app.room.phase !== 'playing') { toast('对局进行中才能发送表情哦', 'info'); return; }
    if (app.room.paused || app.wsState !== 'online') return;
    sendAction('emote', { emoji, action: 'emote' });
  }
  function showChat(msg) {
    const b = $('chatBubble'); if (!b) return;
    b.classList.toggle('zombie', msg.from.side === 'zombie');
    b.innerHTML = '<b>' + esc(msg.from.name) + ' · ' + (msg.from.side === 'plant' ? '植物方' : '僵尸方') + '</b>：' + esc(msg.text);
    b.classList.remove('hidden');
    clearTimeout(app.chatTimer); app.chatTimer = setTimeout(() => b.classList.add('hidden'), 3600);
    playSfx('chat');
  }
  function onBossClick(action) {
    ensureAudio();
    if (!app.room || app.room.phase !== 'playing' || app.room.paused || app.wsState !== 'online') {
      if (app.room && app.room.paused) toast('对局暂停中，等待对手重连…', 'info'); return;
    }
    if (action === 'boss') sendAction('boss', {});
    else if (action === 'bossUp') sendAction('bossMove', { dir: -1 });
    else if (action === 'bossDown') sendAction('bossMove', { dir: 1 });
  }
  function handleExitClick() {
    ensureAudio();
    if (app.local) { returnHomeFromSolo(); return; }
    if (!app.room) { clearRoomLocal(true); setScreenHome(); return; }
    const active = app.room.phase === 'countdown' || app.room.phase === 'playing' || app.room.phase === 'round_over';
    if (active) {
      if (!app.exitArmed) {
        app.exitArmed = true; updateExitButton();
        toast('再点一次确认认输并离开；本场对决将判给对手。', 'info');
        clearTimeout(app.exitArmTimer);
        app.exitArmTimer = setTimeout(() => { app.exitArmed = false; updateExitButton(); }, 3600);
        return;
      }
    }
    clearTimeout(app.exitArmTimer); app.exitArmed = false;
    leaveRoom();
  }
  function updateExitButton() {
    const btn = $('exitGameBtn'); if (!btn) return;
    let text = '离开房间', armed = false;
    if (app.local) text = '返回大厅';
    else if (app.room) {
      const phase = app.room.phase;
      const active = phase === 'countdown' || phase === 'playing' || phase === 'round_over';
      if (active) { text = app.exitArmed ? '再点一次 · 确认认输并离开' : '认输并离开'; armed = app.exitArmed; }
      else text = '离开房间';
    }
    if (btn.textContent !== text) btn.textContent = text;
    btn.classList.toggle('armed', armed);
  }

  /* ============================ 游戏界面文字与面板 ============================ */
  function syncGameUI() {
    if (app.screen !== 'game') return;
    const online = !app.local, room = app.room;
    const activeState = app.local ? app.local.state : app.remoteState;
    const state = activeState || app.blankState;
    const side = app.local ? 'plant' : ((room && room.seats[app.mySeat] && room.seats[app.mySeat].side) || app.ui.side || 'plant');
    app.ui.side = side;
    const isZombie = side === 'zombie';
    ensureCards(side, online);
    const tray = $('cardRail').closest('.card-tray');
    if (tray) tray.classList.toggle('locked', online ? (!room || room.phase !== 'playing') : !!(app.local && app.local.state && app.local.state.over));
    updateExitButton();
    updatePauseBanner();
    if (!state) return;
    const res = isZombie ? state.zSun : state.sun;
    const resEl = $('resCount'); if (resEl.textContent !== String(res)) setText(resEl, res);
    setText($('resLabel'), isZombie ? '脑力' : '阳光');
    setText($('resIcon'), isZombie ? '🧠' : '☀️');
    $('resourceBadge').classList.toggle('brain', isZombie);
    updateCards(state);

    const meta = SIDE_META[side];
    $('identityRow').classList.toggle('zombie', isZombie);
    setText($('sideIcon'), meta.icon); setText($('sideEyebrow'), meta.eyebrow); setText($('sideTitle'), meta.title);
    let objective;
    if (!online) objective = app.local.mode === 'endless' ? '无尽试炼：无限清场，每 10 波迎战一次僵王。' : '守住 6 波攻势，击倒僵王博士。';
    else objective = isZombie ? '消耗脑力派兵突破防线；吃掉 10 株植物解锁并召唤僵王。' : '收集阳光、布置植物，守住 5 条车道；击倒僵王即可获胜。';
    setText($('objectiveText'), objective);
    const roleEl = $('roleChip'); roleEl.classList.toggle('zombie', isZombie); setText(roleEl, meta.icon + ' ' + meta.name);
    const myWins = online && room ? (room.wins[app.mySeat] || 0) : 0;
    if (!online) {
      setText($('sideScore'), String(state.wave));
      setText($('roundChip'), app.local.mode === 'endless' ? '无尽 · 第 ' + state.wave + ' 波' : '波次 ' + state.wave + ' / ' + state.maxWave);
      setText($('scoreChip'), '击败僵尸 ' + state.stats.zombiesDefeated);
      const mapLine = '<span class="op-dot"></span><span>单机模式 · ' + esc(E.MAPS[state.mapIndex].name) + '</span>';
      if (app.oppSig !== mapLine) { app.oppSig = mapLine; $('opponentLine').innerHTML = mapLine; }
    } else if (room) {
      const opp = room.seats[1 - app.mySeat];
      let oppHtml;
      if (opp && opp.occupied) {
        const om = SIDE_META[opp.side] || { icon: '❔', name: '待定' };
        const op = !opp.connected ? '<span class="op-dot off"></span>掉线重连中' : opp.ready ? '<span class="op-dot"></span>已准备' : '<span class="op-dot"></span>在线';
        oppHtml = '<b>对手</b><span>' + esc(opp.name) + '</span><span>· ' + om.icon + ' ' + om.name + '</span><span style="margin-left:auto">' + op + '</span>';
      } else oppHtml = '<span class="op-dot off"></span>对手已离场，等待新对手加入';
      if (app.oppSig !== oppHtml) { app.oppSig = oppHtml; $('opponentLine').innerHTML = oppHtml; }
      const ruleId = activeState ? activeState.ruleId : (room.ruleId || E.ruleForRound(Math.max(1, room.round || 1)));
      const rule = E.ROUND_RULES[ruleId] || E.ROUND_RULES.newmoon;
      setText($('sideScore'), String(myWins));
      setText($('roundChip'), (room.phase === 'series_over' ? '对决结束 · ' : '第 ' + room.round + ' 回合 · ') + rule.short);
      setText($('scoreChip'), '你 ' + myWins + ' : ' + (room.wins[1 - app.mySeat] || 0) + ' 对手');
    }
    updateConnChip();
    updateTrayMeta(side, online, state);
    syncRules(state, side, online, room, activeState);
    syncUnitInfo(state, side, online);
    syncBossControls(activeState, side, online, room);
    renderBoardOverlay();
  }
  function updateTrayMeta(side, online, state) {
    const isZombie = side === 'zombie';
    setText($('trayTitle'), isZombie ? '亡灵召唤' : '种子库');
    setText($('trayHint'), isZombie ? '选僵尸 → 点车道 · 同排上限 5 · 卡栏可左右滑' : '选卡 → 点地块 · 点阳光收集 · 卡栏可左右滑');
    const mapObj = E.MAPS[state.mapIndex] || E.MAPS[0];
    setText($('trayMap'), mapObj.name + ' · ' + (state.ruleId ? E.ROUND_RULES[state.ruleId].short : ''));
    $('aiBtn').classList.toggle('hidden', online);
    if (!online) {
      const on = !!state.aiEnabled; const label = 'AI 帮手：' + (on ? '开' : '关');
      setText($('aiBtn'), label); $('aiBtn').classList.toggle('on', on);
    }
    $('commsCard').classList.toggle('hidden', !online);
  }
  function syncRules(state, side, online, room, activeState) {
    let ruleId, displayRound, buffP = [], buffZ = [];
    const hasState = !!activeState;
    if (online && room) {
      ruleId = activeState ? activeState.ruleId : (room.ruleId || E.ruleForRound(Math.max(1, room.round || 1)));
      displayRound = ['countdown', 'playing', 'round_over', 'series_over'].includes(room.phase) ? Math.max(1, room.round || 1) : 1;
      buffP = activeState && activeState.buffs ? activeState.buffs.plant || [] : [];
      buffZ = activeState && activeState.buffs ? activeState.buffs.zombie || [] : [];
    } else { ruleId = 'newmoon'; displayRound = 1; }
    const rule = E.ROUND_RULES[ruleId] || E.ROUND_RULES.newmoon;
    const sig = [online ? 'on' : 'local', ruleId, displayRound, room ? room.phase : '', buffP.map(b => b.id).join(','), buffZ.map(b => b.id).join(','), room ? room.mapIndex : ''].join('|');
    if (app.rulesSig === sig) return; app.rulesSig = sig;
    setText($('ruleTag'), online ? '第 ' + displayRound + ' 回合' : '固定规则');
    $('ruleInfo').innerHTML = '<span class="rule-moon">' + (MOON_ICON[rule.id] || '🌙') + '</span><div><b>' + esc(rule.name) + '</b><p>' + esc(rule.desc) + '</p></div>';
    $('roundTrack').innerHTML = [1, 2, 3].map(r => {
      const rr = E.ROUND_RULES[E.ruleForRound(r)];
      const cur = online ? r === displayRound : r === 1;
      const done = online ? r < displayRound : false;
      return '<div class="round-step ' + (cur ? 'current ' : '') + (done ? 'done' : '') + '"><b>' + rr.short + '</b>第 ' + r + ' 回合</div>';
    }).join('');
    const chipHtml = (list, cls) => {
      if (!list.length) return '<span class="buff-empty">' + (online ? (hasState ? '本局暂无祝福' : '开局后发放') : '单机不启用随机祝福') + '</span>';
      return list.map(b => '<span class="buff-chip ' + (cls || '') + '" title="' + esc(b.desc) + '">' + esc(b.name) + '</span>').join('');
    };
    $('buffPlant').innerHTML = chipHtml(buffP, '');
    $('buffZombie').innerHTML = chipHtml(buffZ, 'z');
  }
  function syncUnitInfo(state, side, online) {
    const selected = app.ui.selected;
    const mod = state.mod || E.defaultMod();
    const sig = [side, selected || '', online ? 'on' : 'local', Math.round((mod.plantHpMul || 1) * 100), Math.round((mod.zHpMul || 1) * 100), E.getPlantCooldown(state)].join('|');
    if (app.unitSig === sig) return; app.unitSig = sig;
    const info = $('unitInfo'), tag = $('unitCostTag');
    if (!selected) {
      setText(tag, '');
      info.innerHTML = side === 'zombie'
        ? '<div class="unit-empty"><b>先选一张僵尸卡</b>，这里会显示费用、数值与定位。<br>小提示：用廉价僵尸试探防线，攒脑力再出术士与重装。</div>'
        : '<div class="unit-empty"><b>先选一张卡牌</b>，这里会显示费用、数值与定位。<br>小提示：先铺 2–3 株经济植物，再补各行火力。</div>';
      return;
    }
    if (side === 'zombie' || (E.ZOMBIE_DEF[selected] && !E.PLANT_DEF[selected])) {
      const def = E.ZOMBIE_DEF[selected]; if (!def) return;
      const parts = ['生命 ' + Math.round(def.hp * (mod.zHpMul || 1)), '移速 ' + def.speed];
      if (def.castDmg) parts.push('暗影弹 ' + def.castDmg);
      if (def.eat) parts.push('啃食 ' + def.eat);
      setText(tag, '脑力 ' + def.cost);
      info.innerHTML = '<div class="ui-top"><span class="ui-ico">' + (ZOMBIE_ICON[selected] || '🧟') + '</span><div><div class="ui-name">' + esc(E.ZOMBIE_LABELS[selected] || selected) + '</div><div class="ui-meta">' + parts.join(' · ') + '</div></div></div><p>' + esc(E.ZOMBIE_INFO[selected] || '') + '</p>';
      return;
    }
    if (selected === 'shovel') {
      setText(tag, '工具');
      info.innerHTML = '<div class="ui-top"><span class="ui-ico">🪏</span><div><div class="ui-name">铲子</div><div class="ui-meta">返还 20%–50% 阳光</div></div></div><p>' + esc(E.PLANT_INFO.shovel) + '</p>';
      return;
    }
    const def = E.PLANT_DEF[selected]; if (!def) return;
    let hp = Math.round(def.hp * (mod.plantHpMul || 1));
    if (selected === 'wallnut' || selected === 'tallnut') hp += mod.wallBonusHp || 0;
    const parts = ['生命 ' + hp, '冷却 ' + E.getPlantCooldown(state) + ' 秒'];
    if (def.kind === 'sun') parts.push('每 ' + def.sunTimer + ' 秒 +' + Math.round(def.sunValue * (mod.sunProduceMul || 1)) + ' 阳光');
    if (def.kind === 'shoot') {
      if (def.chain) parts.push('伤害 ' + Math.round(def.dmg * (mod.dmgMul || 1)) + ' · 连锁 ' + def.chain);
      else {
        let s = '伤害 ' + Math.round(def.dmg * (mod.dmgMul || 1));
        if (def.shots > 1) s += ' ×' + def.shots;
        if (def.double) s += ' · 双向';
        if (def.pea === 'ice') s += ' · 减速';
        parts.push(s);
      }
    }
    if (def.kind === 'lob') parts.push('伤害 ' + Math.round(def.dmg * (mod.dmgMul || 1)) + (def.slow ? ' · 减速' : ''));
    if (def.kind === 'mine') parts.push('爆炸 ' + Math.round(def.boomDmg * (mod.dmgMul || 1)));
    if (def.kind === 'spike') parts.push('每 ' + def.tickCd + ' 秒 ' + Math.round(def.tickDmg * (mod.dmgMul || 1)));
    if (selected === 'torchwood') parts.push('强化右侧相邻射手');
    setText(tag, '阳光 ' + def.cost);
    info.innerHTML = '<div class="ui-top"><span class="ui-ico">' + (PLANT_ICON[selected] || '🌱') + '</span><div><div class="ui-name">' + esc(E.PLANT_LABELS[selected] || selected) + '</div><div class="ui-meta">' + parts.join(' · ') + '</div></div></div><p>' + esc(E.PLANT_INFO[selected] || '') + '</p>';
  }
  function syncBossControls(activeState, side, online, room) {
    const box = $('bossControls');
    const show = !!(online && side === 'zombie' && activeState && room);
    box.classList.toggle('hidden', !show);
    if (!show) return;
    const state = activeState;
    const canAct = room.phase === 'playing' && !room.paused && app.wsState === 'online';
    const boss = (state.zombies || []).find(z => z.isBoss);
    const score = Math.min(100, state.zombieScore || 0);
    $('bossProgress').style.width = (boss || state.bossSpawned ? 100 : score) + '%';
    let hint;
    if (boss) hint = '已降临 · 换道冷却 ' + Math.ceil(state.bossMoveCd || 0) + 's';
    else if (state.bossSpawned) hint = '僵王已登场';
    else if (state.bossUnlocked) hint = '已解锁 · 召唤后清场（仅一次）';
    else hint = '积分 ' + (state.zombieScore || 0) + '/100 · 吃掉植物解锁';
    setText($('bossUnlockHint'), hint);
    const bb = $('bossBtn');
    bb.disabled = !(canAct && state.bossUnlocked && !state.bossSpawned);
    setText(bb, state.bossSpawned ? '👑 僵王已登场' : (state.bossUnlocked ? '👑 召唤僵王' : '👑 尚未解锁'));
    $('bossUpBtn').classList.toggle('hidden', !boss); $('bossDownBtn').classList.toggle('hidden', !boss);
    const cd = Math.ceil(state.bossMoveCd || 0);
    const mv = canAct && !!boss && cd <= 0;
    $('bossUpBtn').disabled = !mv; $('bossDownBtn').disabled = !mv;
    setText($('bossUpBtn'), cd > 0 ? '⬆ ' + cd + 's' : '⬆ 上路');
    setText($('bossDownBtn'), cd > 0 ? '⬇ ' + cd + 's' : '⬇ 下路');
  }
  function updatePauseBanner() {
    const el = $('pauseBanner'); if (!el) return;
    if (app.screen !== 'game' || app.local) { el.classList.add('hidden'); return; }
    const room = app.room; let text = '';
    if (app.wsState !== 'online') {
      text = app.wsState === 'reconnecting' || app.wsState === 'connecting' ? '📡 连接中断，正在重连并恢复对局…' : '📡 连接已断开';
    } else if (room && room.paused) {
      const remain = Math.max(0, Math.ceil((app.pauseDeadlineAt - Date.now()) / 1000));
      const mm = Math.floor(remain / 60), ss = String(remain % 60).padStart(2, '0');
      text = '⏸ 对手暂时掉线，对局已冻结 · 等待重连 ' + mm + ':' + ss;
    }
    if (!text) { if (!el.classList.contains('hidden')) el.classList.add('hidden'); return; }
    if (el.textContent !== text) el.textContent = text;
    if (el.classList.contains('hidden')) el.classList.remove('hidden');
  }

  /* ============================ 遮罩：倒计时 / 结算 ============================ */
  function currentOverlayModel() {
    if (app.local && app.local.state) return soloOverlayModel(app.local.state, app.local.mode);
    const room = app.room; if (!room) return { sig: '', html: '' };
    if (room.phase === 'countdown') return countdownOverlayModel(room);
    if ((room.phase === 'round_over' || room.phase === 'series_over') && room.lastRound) return resultOverlayModel(room);
    return { sig: '', html: '' };
  }
  function soloOverlayModel(state, mode) {
    if (!state.over) return { sig: '', html: '' };
    const won = state.winner === 'plant';
    const sig = 'solo|' + mode + '|' + state.winner + '|' + state.wave + '|' + state.stats.plantsPlaced + '|' + state.stats.zombiesDefeated + '|' + state.stats.duration + '|' + state.stats.sunCollected;
    const endless = mode === 'endless';
    const title = endless ? '🌙 守夜结束' : (won ? '🌻 花园守住了！' : '🧟 僵尸冲进了屋子……');
    const titleCls = endless ? '' : (won ? 'win' : 'lose');
    const sub = endless ? '你在无尽试炼中坚持到了第 ' + state.wave + ' 波。月夜还会再来，下次试试更深的波次。' : (won ? '你击倒了僵王博士，六波守夜圆满完成。花园的灯还亮着。' : '防线被攻破，调整阵容与节奏，再来一局。');
    const pills = [['本局用时', formatTime(state.stats.duration)], ['坚持波次', state.wave], ['种下植物', state.stats.plantsPlaced], ['击退僵尸', state.stats.zombiesDefeated], ['收集阳光', state.stats.sunCollected]];
    const stats = pills.map(p => '<div class="stat-pill"><span>' + esc(p[0]) + '</span><b>' + esc(p[1]) + '</b></div>').join('');
    const html = '<div class="overlay-inner"><div class="overlay-eyebrow">' + (endless ? 'ENDLESS TRIAL' : 'SOLO EXPEDITION') + '</div><div class="overlay-title ' + titleCls + '">' + title + '</div><div class="overlay-sub">' + sub + '</div><div class="overlay-stats">' + stats + '</div><div class="overlay-actions"><button class="primary-btn" data-overlay-action="restartSolo" type="button">再来一局</button><button class="ghost-btn" data-overlay-action="soloHome" type="button">返回大厅</button></div><div class="overlay-note">' + (endless ? '无尽模式没有终点，只有下一次守夜。' : '单机模式使用同一套共享引擎，规则与联机完全一致。') + '</div></div>';
    return { sig, html, kind: 'result' };
  }
  function sideName(room, side) { const i = room.sides.indexOf(side); return i >= 0 && room.seats[i] && room.seats[i].occupied ? room.seats[i].name : '待定'; }
  function countdownOverlayModel(room) {
    const n = Math.max(1, Math.ceil(room.countdown || 1));
    const key = [room.round, room.mapIndex, n, room.paused ? 1 : 0, room.ruleId, room.seats.map(s => s && s.occupied ? s.name + ':' + s.side + ':' + (s.connected ? 1 : 0) : '-').join('|')].join('~');
    const mapIndex = E.mapForRound(room.mapIndex, room.round);
    const map = E.MAPS[mapIndex] || E.MAPS[0];
    const rule = E.ROUND_RULES[room.ruleId] || E.ROUND_RULES[E.ruleForRound(room.round)];
    const pn = sideName(room, 'plant'), zn = sideName(room, 'zombie');
    const html = '<div class="overlay-inner countdown-wrap"><div class="overlay-eyebrow">ROUND ' + room.round + ' / ' + room.totalRounds + ' · ' + esc(map.name) + '</div>' +
      '<div class="round-vs"><span class="vs-side">🌻 ' + esc(pn) + '</span><b>VS</b><span class="vs-side">' + esc(zn) + ' 🧟</span></div>' +
      '<div class="countdown-ring"><span class="countdown-num">' + n + '</span></div>' +
      '<div class="countdown-rule"><b>' + esc(rule.name) + '</b><span>' + esc(rule.desc) + '</span></div>' +
      '<div class="overlay-note">' + (room.paused ? '⏸ 有玩家掉线，倒计时已暂停' : '听铃开战 · 双方即将进入战场') + '</div></div>';
    return { sig: 'cd~' + key, html, kind: 'countdown' };
  }
  function resultOverlayModel(room) {
    const lr = room.lastRound || {};
    const final = room.phase === 'series_over';
    const iWon = lr.winnerSeat === app.mySeat;
    const other = room.seats[1 - app.mySeat];
    const isHost = room.hostSeat === app.mySeat;
    const meSeat = room.seats[app.mySeat] || {};
    const myReady = !!meSeat.ready;
    const two = !!(room.seats[0] && room.seats[0].occupied && room.seats[1] && room.seats[1].occupied);
    const bothHere = two && room.seats.every(s => s && s.occupied && s.connected);
    const bothReady = bothHere && room.seats.every(s => s && s.ready);
    const plantSeat = room.sides.indexOf('plant'), zombieSeat = room.sides.indexOf('zombie');
    const pScore = room.wins[plantSeat] || 0, zScore = room.wins[zombieSeat] || 0;
    const st = lr.stats || {};
    const sig = 'res~' + JSON.stringify([room.phase, room.round, room.wins, room.mapIndex, room.hostSeat, app.mySeat, room.paused,
      room.seats.map(s => s && s.occupied ? [s.name, s.side, s.ready, s.connected] : null),
      lr.winnerSeat, lr.reason, lr.round, lr.duration, st.plantsPlaced, st.zombiesDefeated, st.plantsEaten, st.sunCollected, st.duration]);
    let title, sub, titleCls;
    if (final) {
      title = iWon ? '🏆 你赢得了这场对决' : '银月暂隐 · 惜败一局'; titleCls = iWon ? 'win' : 'lose';
      if (lr.reason === 'forfeit') sub = iWon ? '对手主动认输，你收下了这场系列赛。' : '这场对决已判给对手。调整心情，再来一场。';
      else if (lr.reason === 'disconnect') sub = iWon ? '对手掉线超过保护时间，本场系列赛判给你。' : '连接中断时间过长，本场判给对手。';
      else sub = iWon ? '三局两胜，月夜见证了你的胜利。准备再战，或由房主交换阵营重新来过。' : '三局两胜，对手拿下了这场对决。调整阵容，再来一场。';
    } else {
      title = iWon ? '✨ 本回合拿下' : '🌫 本回合失利'; titleCls = iWon ? 'win' : 'lose';
      const reasonText = lr.reason === 'boss' ? '僵王被击倒，花园守住了！' : lr.reason === 'house' ? '僵尸突破房屋，防线失守。' : lr.reason === 'forfeit' ? '有玩家认输，本回合结束。' : lr.reason === 'disconnect' ? '对手掉线，本回合已结束。' : '本回合已结束。';
      sub = reasonText + ' 大比分 ' + pScore + ' : ' + zScore + '，继续准备下一回合。';
    }
    const stats = [
      ['本局用时', formatTime(lr.duration != null ? lr.duration : st.duration)],
      ['种下植物', st.plantsPlaced != null ? st.plantsPlaced : 0],
      ['击退僵尸', st.zombiesDefeated != null ? st.zombiesDefeated : 0],
      ['吃掉植物', st.plantsEaten != null ? st.plantsEaten : 0]
    ].map(p => '<div class="stat-pill"><span>' + esc(p[0]) + '</span><b>' + esc(p[1]) + '</b></div>').join('');
    let actions = '';
    if (!final) {
      if (myReady) actions += '<button class="ghost-btn" data-overlay-action="ready" type="button">已准备 · 取消准备</button>';
      else actions += '<button class="primary-btn" data-overlay-action="ready" type="button">准备下一回合</button>';
      if (isHost && bothReady) actions += '<button class="primary-btn" data-overlay-action="start" type="button">开始第 ' + (room.round + 1) + ' 回合 →</button>';
    } else {
      if (myReady) actions += '<button class="ghost-btn" data-overlay-action="ready" type="button">已准备 · 取消准备</button>';
      else actions += '<button class="primary-btn" data-overlay-action="ready" type="button">' + (isHost ? '准备再战' : '再来一场') + '</button>';
      if (isHost && bothReady) actions += '<button class="primary-btn" data-overlay-action="start" type="button">开始新对决 →</button>';
      if (isHost) actions += '<button class="ghost-btn" data-overlay-action="swap" type="button">⇄ 交换阵营</button><button class="ghost-btn" data-overlay-action="map" type="button">🗺 切换战场</button>';
    }
    let note;
    if (room.paused) note = '⏸ 对手暂时掉线，对局已冻结；保护时间结束后将自动判负。';
    else if (!other || !other.occupied) note = '对手已离场，将返回房间等待新对手。';
    else if (final) {
      if (isHost) note = bothReady ? '双方已准备，点击「开始新对决」。' : !myReady ? '准备再战；你也可以先交换阵营或切换战场。' : '等待对手准备再战。';
      else note = myReady ? '已准备，等待房主开始新对决。' : '点击「再来一场」，房主还可以交换阵营或切换战场。';
    } else {
      if (isHost) note = bothReady ? '双方已准备，点击开始下一回合。' : !myReady ? '双方准备好后，由你开始下一回合。' : '等待对手准备下一回合。';
      else note = myReady ? '已准备，等待房主开始下一回合。' : '点击「准备下一回合」继续对决。';
    }
    const html = '<div class="overlay-inner"><div class="overlay-eyebrow">' + (final ? 'SERIES COMPLETE' : 'ROUND ' + lr.round + ' COMPLETE') + '</div>' +
      '<div class="overlay-title ' + titleCls + '">' + title + '</div><div class="overlay-sub">' + esc(sub) + '</div>' +
      '<div class="overlay-score"><div><small>🌻 植物方 · ' + esc(sideName(room, 'plant')) + '</small><span>' + pScore + '</span></div><span class="colon">:</span><div><small>🧟 僵尸方 · ' + esc(sideName(room, 'zombie')) + '</small><span>' + zScore + '</span></div></div>' +
      '<div class="overlay-stats">' + stats + '</div><div class="overlay-actions">' + actions + '</div><div class="overlay-note">' + note + '</div></div>';
    return { sig, html, kind: 'result' };
  }
  function renderBoardOverlay() {
    const el = $('boardOverlay'); if (!el) return;
    const model = currentOverlayModel();
    if (model.sig === app.overlaySig) return;
    app.overlaySig = model.sig;
    if (!model.sig) { el.classList.add('hidden'); el.innerHTML = ''; el.classList.remove('countdown'); return; }
    el.innerHTML = model.html;
    el.classList.toggle('countdown', model.kind === 'countdown');
    el.classList.remove('hidden');
  }
  function handleOverlayAction(action) {
    ensureAudio();
    if (action === 'restartSolo') { restartSolo(); return; }
    if (action === 'soloHome') { returnHomeFromSolo(); return; }
    if (!app.room) return;
    if (action === 'ready') { const me = app.room.seats[app.mySeat]; if (me) { playSfx('ready'); sendRoom('set_ready', { ready: !me.ready }); } }
    else if (action === 'start') { sendRoom('start_series'); }
    else if (action === 'swap') { sendRoom('swap_sides'); }
    else if (action === 'map') { playSfx('click'); sendRoom('cycle_map'); }
  }

  /* ============================ 图鉴 / 玩法弹窗 ============================ */
  function openGuide(tab) {
    ensureAudio(); app.guideOpen = true; app.guideTab = tab || 'rules';
    syncGuideTabs(); renderGuideContent(); $('guideModal').classList.remove('hidden'); playSfx('click');
  }
  function closeGuide() { app.guideOpen = false; $('guideModal').classList.add('hidden'); }
  function setGuideTab(tab) { app.guideTab = tab; syncGuideTabs(); renderGuideContent(); ensureAudio(); playSfx('click'); }
  function syncGuideTabs() { document.querySelectorAll('.modal-tab').forEach(b => b.classList.toggle('active', b.dataset.guideTab === app.guideTab)); }
  function guideRulesHtml() {
    return '<div class="rules-grid">' +
      '<div class="rule-box"><h4>🌻 植物方 · 园丁</h4><ul><li><b>收集阳光</b>：点击场上的阳光；单机可开 AI 帮手自动拾取。</li><li><b>种植</b>：点卡牌，再点第 1–8 列的空地；最左列是小推车通道。</li><li><b>目标</b>：联机时击倒僵王即赢下本回合；每行小推车只能救场一次。</li><li><b>经济</b>：先铺 2–3 株向日葵 / 阳光菇，别把阳光一次花光。</li></ul></div>' +
      '<div class="rule-box"><h4>🧟 僵尸方 · 夜行者</h4><ul><li><b>部署</b>：选僵尸卡，再点击任意车道；同一行最多 5 只普通僵尸。</li><li><b>脑力</b>：初始 100，每 8 秒自动 +15（受满月与祝福影响）。</li><li><b>目标</b>：让僵尸突破小推车冲进房屋。</li><li><b>僵王</b>：吃掉 10 株植物、积分 ≥100 后解锁召唤；出场清空植物且只能召唤一次。</li></ul></div>' +
      '<div class="rule-box"><h4>🔗 联机流程</h4><ul><li>房主创建 6 位房间并选择阵营与首轮战场；访客输入房间号或打开邀请链接加入。</li><li>双方点击准备，房主点击「开始对决」。</li><li>三局两胜；第 1 回合新月、第 2 回合满月、第 3 回合血月。</li><li>掉线会冻结对局并保留席位 45 秒；超时则对手获胜。刷新页面也能自动原位恢复。</li></ul></div>' +
      '<div class="rule-box"><h4>🌗 月相与战场</h4><ul><li><b>新月</b>：标准规则，双方 100 初始资源。</li><li><b>满月</b>：初始资源 +25，天降阳光与脑力恢复间隔缩短 25%。</li><li><b>血月</b>：植物伤害 +12%，僵尸移速 +10%。</li></ul><div class="moon-rules"><span>🌿 晨露草坪</span><span>🏜 落日沙丘</span><span>🌙 月夜花庭</span></div></div>' +
      '<div class="rule-box wide"><h4>💡 祝福、新单位与重制说明</h4><ul><li><b>祝福</b>：联机开局双方各随机获得 2 份专属祝福，第 75 秒再从未拥有的祝福中各补 1 份（最多 3 份）。鼠标悬停祝福标签可看具体效果。</li><li><b>新增植物</b>：萤火兰（150 阳光）——星火弹命中后最多连锁 3 个目标，后段伤害递减。</li><li><b>新增僵尸</b>：星蚀术士（175 脑力）——在后方每 6 秒施放暗影弹，远程削减同行植物。</li><li><b>联机修复</b>：原版缺少开局入口、僵尸方资源不与房主同步、4 位房间码易撞房、掉线后无法继续。本版所有资源、冷却、出怪与胜负都由服务器统一计算，客户端只能发送操作意图。</li></ul></div>' +
      '</div>';
  }
  function guidePlantsHtml() {
    let html = '<div class="codex-grid">';
    for (const [unit, icon] of E.CARD_ORDER) {
      if (unit === 'shovel') {
        html += '<div class="codex-item"><span class="codex-ico">' + icon + '</span><div class="codex-main"><div class="codex-title">铲子<span class="codex-cost">工具</span></div><div class="codex-meta">移除植物 · 返还 20%–50% 阳光</div><div class="codex-desc">' + esc(E.PLANT_INFO.shovel) + '</div></div></div>';
        continue;
      }
      const d = E.PLANT_DEF[unit];
      const badge = unit === 'firefly' ? '<span class="codex-plus">新</span>' : '';
      html += '<div class="codex-item"><span class="codex-ico">' + icon + '</span><div class="codex-main"><div class="codex-title">' + esc(E.PLANT_LABELS[unit]) + '<span class="codex-cost">阳光 ' + d.cost + '</span>' + badge + '</div><div class="codex-meta">生命 ' + d.hp + ' · 冷却 ' + E.PLANT_BASE_CD + ' 秒</div><div class="codex-desc">' + esc(E.PLANT_INFO[unit]) + '</div></div></div>';
    }
    const tall = E.PLANT_DEF.tallnut;
    html += '<div class="codex-item"><span class="codex-ico">🥜</span><div class="codex-main"><div class="codex-title">高坚果<span class="codex-cost">合成</span></div><div class="codex-meta">生命 ' + tall.hp + ' · 不可直接购买</div><div class="codex-desc">两株相邻的坚果墙自动合成，成为更厚实的防线。</div></div></div>';
    return html + '</div>';
  }
  function guideZombiesHtml() {
    let html = '<div class="codex-grid">';
    for (const [unit, icon] of E.ZCARD_ORDER) {
      const d = E.ZOMBIE_DEF[unit];
      const badge = unit === 'mage' ? '<span class="codex-plus">新</span>' : '';
      html += '<div class="codex-item"><span class="codex-ico">' + icon + '</span><div class="codex-main"><div class="codex-title">' + esc(E.ZOMBIE_LABELS[unit]) + '<span class="codex-cost">脑力 ' + d.cost + '</span>' + badge + '</div><div class="codex-meta">生命 ' + d.hp + ' · 移速 ' + d.speed + (d.castDmg ? ' · 暗影弹 ' + d.castDmg : '') + '</div><div class="codex-desc">' + esc(E.ZOMBIE_INFO[unit]) + '</div></div></div>';
    }
    return html + '</div>';
  }
  function renderGuideContent() {
    $('guideContent').innerHTML = app.guideTab === 'plants' ? guidePlantsHtml() : app.guideTab === 'zombies' ? guideZombiesHtml() : guideRulesHtml();
    $('guideContent').scrollTop = 0;
  }

  /* ============================ 联机状态轮询 / 全屏 ============================ */
  async function refreshStatus() {
    try {
      const res = await fetch('/api/status', { cache: 'no-store', headers: { 'ngrok-skip-browser-warning': 'true' } });
      if (!res.ok) throw new Error('bad status');
      const data = await res.json();
      app.serverOk = true; app.onlineInfo = data;
      setText($('onlineCount'), data.online + ' 人在线 · ' + data.rooms + ' 个房间');
    } catch (_) {
      app.serverOk = false; setText($('onlineCount'), '联机服务离线');
    }
    updateNetPill();
  }
  function nativeFullscreenElement() {
    return document.fullscreenElement || document.webkitFullscreenElement || document.webkitCurrentFullScreenElement || null;
  }
  function fsIsActive() {
    return !!(nativeFullscreenElement() || document.documentElement.classList.contains('fs-fallback'));
  }
  function closeSideDrawer() {
    document.documentElement.classList.remove('side-open');
    const btn = $('fsCmdBtn'); if (btn) btn.setAttribute('aria-expanded', 'false');
  }
  function toggleSideDrawer(force) {
    if (!fsIsActive() || app.screen !== 'game') { closeSideDrawer(); return; }
    const open = force == null ? !document.documentElement.classList.contains('side-open') : !!force;
    document.documentElement.classList.toggle('side-open', open);
    const btn = $('fsCmdBtn'); if (btn) btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  }
  function syncFullscreenState() {
    const active = fsIsActive();
    document.documentElement.classList.toggle('fs-active', active);
    if (!active) closeSideDrawer();
  }
  function toggleFullscreen() {
    ensureAudio();
    const docEl = document.documentElement;
    if (docEl.classList.contains('fs-fallback')) {
      docEl.classList.remove('fs-fallback'); syncFullscreenState(); return;
    }
    if (nativeFullscreenElement()) {
      const exitFs = document.exitFullscreen || document.webkitExitFullscreen;
      try { const p = exitFs && exitFs.call(document); if (p && p.catch) p.catch(() => {}); } catch (_) {}
      return;
    }
    const enterFallback = () => {
      if (nativeFullscreenElement()) return;
      docEl.classList.add('fs-fallback'); syncFullscreenState();
    };
    const request = docEl.requestFullscreen || docEl.webkitRequestFullscreen;
    if (request) {
      try {
        const p = request.call(docEl);
        if (p && p.catch) p.catch(enterFallback);
      } catch (_) { enterFallback(); }
    } else enterFallback();
  }

  /* ============================ 英雄区动态预览 ============================ */
  function heroPlant(id, type, row, col, extra) {
    const d = E.PLANT_DEF[type];
    return Object.assign({ id, type, row, col, hp: d.hp, maxHp: d.hp, anim: (id * 0.63) % 6, shake: 0, frozenUntil: 0, sunTimer: 5, shootTimer: 2, armTimer: 0, chewTimer: 0, tickTimer: 0, lobTimer: 2, used: false, melee: false }, extra || {});
  }
  function heroZombie(id, type, row, x, extra) {
    const d = E.ZOMBIE_DEF[type];
    return Object.assign({ id, type, row, x, hp: d.hp, maxHp: d.hp, scale: type === 'imp' ? 0.7 : 1, isBoss: false, big: false, walk: id * 0.78, speed: d.speed, eat: d.eat || 12, eatCd: 0, slowUntil: 0, moving: false, underground: type === 'miner', pole: type === 'pole', ladder: type === 'ladder', flying: type === 'balloon', joker: type === 'joker', exploded: false, castCd: 2 },
      extra || {});
  }
  function buildHeroState() {
    const s = E.createState({ mode: 'online', round: 3, baseMap: 0, seed: 90210 });
    s.time = 3.2; s.over = false; s.winner = null; s.dialogue.active = false;
    s.peas = []; s.melons = []; s.bossBalls = []; s.shadows = []; s.bolts = []; s.hits = []; s.booms = []; s.floaters = []; s.emotes = []; s.suns = [];
    s.plants = [
      heroPlant(1, 'sunflower', 0, 1), heroPlant(2, 'icepea', 0, 3),
      heroPlant(3, 'sunflower', 1, 1), heroPlant(4, 'peashooter', 1, 3),
      heroPlant(5, 'firefly', 2, 2, { anim: 0.8 }), heroPlant(6, 'wallnut', 2, 5, { hp: 470, maxHp: 850 }),
      heroPlant(7, 'melonpult', 3, 2), heroPlant(8, 'torchwood', 3, 4), heroPlant(9, 'peashooter', 3, 5),
      heroPlant(10, 'goldsun', 4, 1), heroPlant(11, 'twinflower', 4, 2), heroPlant(12, 'spikeweed', 4, 4)
    ];
    s.zombies = [
      heroZombie(21, 'balloon', 0, 624, { slowUntil: 0 }),
      heroZombie(22, 'cone', 1, 668, { hp: 152 }),
      heroZombie(23, 'bucket', 2, 720, { hp: 248 }),
      heroZombie(24, 'mage', 3, 705, { hp: 154 }),
      heroZombie(25, 'normal', 4, 642, { hp: 82 })
    ];
    for (const z of s.zombies) { z._baseX = z.x; z._phase = z.id * 0.73; }
    s.peas = [
      { id: 31, row: 0, x: 438, _startX: 438, y: 0 * CELL_H + CELL_H / 2 - 10, pea: 'ice', dir: 1, dmg: 22 },
      { id: 32, row: 1, x: 552, _startX: 552, y: 1 * CELL_H + CELL_H / 2 - 10, pea: 'normal', dir: 1, dmg: 22 },
      { id: 33, row: 2, x: 452, _startX: 452, y: 2 * CELL_H + CELL_H / 2 - 10, pea: 'star', dir: 1, dmg: 26, chain: 3 },
      { id: 34, row: 3, x: 582, _startX: 582, y: 3 * CELL_H + CELL_H / 2 - 10, pea: 'fire', dir: 1, dmg: 52 }
    ];
    s.melons = [{ id: 41, row: 3, col: 2, kind: 'wintermelon', x: 380, _startX: 380, y: 3 * CELL_H + 42, dmg: 40, slow: true }];
    s.suns = [
      { id: 51, x: 176, y: 152, _baseY: 152, _phase: 0.4, vy: 0, value: 25, life: 9 },
      { id: 52, x: 478, y: 322, _baseY: 322, _phase: 1.7, vy: 0, value: 10, life: 9 }
    ];
    s.emotes = [{ id: 61, side: 'zombie', emoji: '😎', x: E.CW - E.CELL_W * 0.56, y: E.CH / 2 - 24, life: 5, t: 1.2 }];
    s.carts = s.carts.map(c => ({ row: c.row, x: 24, active: false, used: false }));
    app.heroState = s;
  }
  function drawHero(dt) {
    if (!heroCtx) { const hc = $('heroCanvas'); if (!hc) return; heroCtx = hc.getContext('2d'); }
    if (!app.heroState) buildHeroState();
    const s = app.heroState;
    if (!document.hidden) {
      s.time += dt;
      for (const p of s.plants) p.anim += dt;
      for (const z of s.zombies) { z.walk += dt * 2.2; z.x = z._baseX + Math.sin(s.time * 0.36 + z._phase) * 8; }
      for (const p of s.peas) { p.x += dt * 46; if (p.x > p._startX + 144) p.x = p._startX; }
      for (const m of s.melons) { m.x += dt * 24; if (m.x > m._startX + 86) m.x = m._startX; }
      for (const sun of s.suns) sun.y = sun._baseY + Math.sin(s.time * 1.15 + sun._phase) * 3.5;
      for (const e of s.emotes) { e.t += dt * 0.25; e.life = 5; }
    }
    R.draw(heroCtx, s, { side: 'plant', selected: null, hover: { row: -1, col: -1 } });
  }

  /* ============================ 主循环 ============================ */
  let lastFrame = 0;
  function frame(now) {
    if (!lastFrame) lastFrame = now;
    const dt = Math.max(0, Math.min(0.05, (now - lastFrame) / 1000)); lastFrame = now;
    if (app.screen === 'home') {
      if (!document.hidden) drawHero(dt);
    } else if (app.screen === 'game') {
      if (app.local) {
        const st = app.local.state;
        if (!st.over && !document.hidden && !app.guideOpen) E.step(st, dt);
        if (st.over && !app.localOverAnnounced) { app.localOverAnnounced = true; playSfx(st.winner === 'plant' ? 'win' : 'lose'); }
      }
      const state = (app.local && app.local.state) || app.remoteState || app.blankState;
      if (state && gameCtx) R.draw(gameCtx, state, { side: app.ui.side, selected: app.ui.selected, hover: app.ui.hover });
      syncGameUI();
    }
    requestAnimationFrame(frame);
  }

  /* ============================ 构建聊天与表情按钮 ============================ */
  function buildChatButtons() {
    const box = $('chatButtons'); box.innerHTML = '';
    for (const p of E.CHAT_PRESETS) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'chat-btn'; b.dataset.chatId = p.id; b.textContent = p.text;
      b.title = '发送快捷喊话：' + p.text; box.appendChild(b);
    }
  }
  function buildEmojiRow() {
    const box = $('emojiRow'); box.innerHTML = '';
    for (const emoji of E.EMOJIS) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'emoji-btn'; b.dataset.emoji = emoji; b.textContent = emoji;
      b.setAttribute('aria-label', '发送表情 ' + emoji); box.appendChild(b);
    }
  }

  /* ============================ 绑定事件 ============================ */
  function bindEvents() {
    const gameCanvas = $('game'), heroCanvas = $('heroCanvas');
    gameCtx = gameCanvas.getContext('2d'); heroCtx = heroCanvas.getContext('2d');
    $('brandBtn').addEventListener('click', handleBrandClick);
    $('guideBtn').addEventListener('click', () => openGuide('rules'));
    $('sfxBtn').addEventListener('click', toggleSfx);
    $('fullBtn').addEventListener('click', toggleFullscreen);
    $('fsCmdBtn').addEventListener('click', () => { ensureAudio(); toggleSideDrawer(); });
    $('fsSideClose').addEventListener('click', closeSideDrawer);
    $('fsSideBackdrop').addEventListener('click', closeSideDrawer);
    document.addEventListener('fullscreenchange', syncFullscreenState);
    document.addEventListener('webkitfullscreenchange', syncFullscreenState);
    $('guideCloseBtn').addEventListener('click', closeGuide);
    $('guideDoneBtn').addEventListener('click', closeGuide);
    $('guideModal').addEventListener('click', e => { if (e.target === $('guideModal')) closeGuide(); });
    document.querySelectorAll('.modal-tab').forEach(b => b.addEventListener('click', () => setGuideTab(b.dataset.guideTab)));
    window.addEventListener('keydown', e => { if (e.key === 'Escape' && app.guideOpen) closeGuide(); });

    $('tabCreate').addEventListener('click', () => { ensureAudio(); playSfx('click'); setTab('create'); });
    $('tabJoin').addEventListener('click', () => { ensureAudio(); playSfx('click'); setTab('join'); });
    $('sideOptions').addEventListener('click', e => { const b = e.target.closest('[data-side]'); if (!b) return; ensureAudio(); playSfx('click'); app.createSide = b.dataset.side; applySoloPickers(); });
    $('createMapPicker').addEventListener('click', e => { const b = e.target.closest('[data-map]'); if (!b) return; ensureAudio(); playSfx('click'); app.createMap = Number(b.dataset.map); applySoloPickers(); });
    $('soloMapPicker').addEventListener('click', e => { const b = e.target.closest('[data-map]'); if (!b) return; ensureAudio(); playSfx('click'); app.soloMap = Number(b.dataset.map); lsSet(LS_MAP, String(app.soloMap)); applySoloPickers(); });
    $('nameInput').addEventListener('input', saveName);
    $('roomInput').addEventListener('input', () => { const el = $('roomInput'); el.value = cleanRoomCode(el.value); });
    $('roomInput').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); createOrJoin('join'); } });
    $('createRoomBtn').addEventListener('click', () => createOrJoin('create'));
    $('joinRoomBtn').addEventListener('click', () => createOrJoin('join'));
    $('copyCodeBtn').addEventListener('click', () => copyText(app.room ? app.room.code : '', '房间号已复制'));
    $('copyLinkBtn').addEventListener('click', () => copyText(inviteLink(), '邀请链接已复制，发给朋友即可加入'));
    $('leaveRoomBtn').addEventListener('click', leaveRoom);
    $('roomActions').addEventListener('click', e => { const b = e.target.closest('[data-room-action]'); if (b) onRoomAction(b.dataset.roomAction); });
    $('soloBtn').addEventListener('click', () => startSolo('solo'));
    $('endlessBtn').addEventListener('click', () => startSolo('endless'));
    $('aiBtn').addEventListener('click', toggleAi);
    $('exitGameBtn').addEventListener('click', handleExitClick);
    $('bossBtn').addEventListener('click', () => onBossClick('boss'));
    $('bossUpBtn').addEventListener('click', () => onBossClick('bossUp'));
    $('bossDownBtn').addEventListener('click', () => onBossClick('bossDown'));
    $('chatButtons').addEventListener('click', e => { const b = e.target.closest('[data-chat-id]'); if (b) sendChat(b.dataset.chatId); });
    $('emojiRow').addEventListener('click', e => { const b = e.target.closest('[data-emoji]'); if (b) sendEmote(b.dataset.emoji); });
    $('boardOverlay').addEventListener('click', e => { const b = e.target.closest('[data-overlay-action]'); if (b) handleOverlayAction(b.dataset.overlayAction); });
    gameCanvas.addEventListener('pointermove', handleBoardPointerMove);
    gameCanvas.addEventListener('pointerleave', () => { app.ui.hover = { row: -1, col: -1 }; if (gameCanvas.style.cursor !== 'default') gameCanvas.style.cursor = 'default'; });
    gameCanvas.addEventListener('pointerdown', handleBoardPointerDown);
    gameCanvas.addEventListener('contextmenu', e => e.preventDefault());
    document.addEventListener('pointerdown', () => ensureAudio(), { once: true });
    window.addEventListener('pagehide', () => {
      const t = app.ws;
      if (t && t.transportKind === 'http' && t.sid && t.readyState === WebSocket.OPEN) {
        try { if (navigator.sendBeacon) navigator.sendBeacon('/api/rt/disconnect?sid=' + encodeURIComponent(t.sid), ''); } catch (_) {}
      }
    });
  }
  function setTab(tab) {
    app.tab = tab === 'join' ? 'join' : 'create';
    $('tabCreate').classList.toggle('active', app.tab === 'create'); $('tabJoin').classList.toggle('active', app.tab === 'join');
    $('tabCreate').setAttribute('aria-selected', app.tab === 'create' ? 'true' : 'false'); $('tabJoin').setAttribute('aria-selected', app.tab === 'join' ? 'true' : 'false');
    $('createPanel').classList.toggle('hidden', app.tab !== 'create'); $('joinPanel').classList.toggle('hidden', app.tab !== 'join');
  }

  function boot() {
    loadPrefs(); applySoloPickers(); setTab('create'); applyQueryRoom(); updateSfxButton();
    bindEvents(); buildChatButtons(); buildEmojiRow(); buildHeroState();
    $('roomView').classList.add('hidden'); $('lobbyForms').classList.remove('hidden');
    updateNetPill();
    refreshStatus(); app.statusTimer = setInterval(refreshStatus, 12000);
    // 仅在没有邀请链接参数时尝试恢复上一次会话
    if (!app.autoJoinCode) {
      const sess = readSession();
      if (sess) {
        app.roomCode = sess.code; app.token = sess.token;
        openSocket().then(ws => { if (app.roomCode === sess.code && app.token === sess.token && ws.readyState === WebSocket.OPEN) sendRaw({ type: 'resume', code: sess.code, token: sess.token }); })
          .catch(() => { clearRoomLocal(true); updateHomeView(); toast('联机服务器暂时不可用，可以先体验单机模式', 'info'); refreshStatus(); });
      }
    }
    requestAnimationFrame(frame);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
