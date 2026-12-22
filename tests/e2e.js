'use strict';
/*
 * 可选的浏览器端到端测试（Playwright-core 驱动本机 Chrome/Edge）。
 * 需要允许启动本机浏览器进程的环境；运行：npm run test:e2e
 * 脚本会自己启动临时服务器（带仅测试用的 /__test/end-round 钩子，用于快速推进三回合）。
 */
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');
const WebSocket = require('ws');
const { createGameServer } = require('../server.js');

const ROOT = path.resolve(__dirname, '..');
const sleep = ms => new Promise(r => setTimeout(r, ms));

function assert(cond, message) {
  if (!cond) throw new Error('断言失败：' + message);
}

function findBrowser() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'
  ].filter(Boolean);
  const found = candidates.find(p => fs.existsSync(p));
  if (!found) throw new Error('未找到 Chrome/Edge，请设置环境变量 CHROME_PATH');
  return found;
}

async function waitUntil(fn, timeout, label) {
  const start = Date.now();
  let lastErr;
  while (Date.now() - start < timeout) {
    try { if (await fn()) return; } catch (err) { lastErr = err; }
    await sleep(100);
  }
  throw new Error(`等待超时：${label}${lastErr ? '（' + lastErr.message + '）' : ''}`);
}

(async () => {
  const srv = createGameServer({ port: 0, host: '127.0.0.1', quiet: true, testHooks: true, countdownSeconds: 1.1, graceMs: 15000 });
  const addr = await srv.listen();
  const base = `http://127.0.0.1:${addr.port}`;
  let browser;
  try {
    browser = await chromium.launch({ executablePath: findBrowser(), headless: true, args: ['--no-sandbox'] });
    const ctxA = await browser.newContext({ viewport: { width: 1264, height: 805 } });
    const ctxB = await browser.newContext({ viewport: { width: 1264, height: 805 } });
    const pageA = await ctxA.newPage(), pageB = await ctxB.newPage();
    const errors = [];
    for (const [name, page] of [['A', pageA], ['B', pageB]]) {
      page.on('pageerror', err => errors.push(`[${name}] ${err.message}`));
      page.on('console', msg => {
        if (msg.type() !== 'error') return;
        const text = msg.text();
        if (/WebSocket connection|ERR_INTERNET_DISCONNECTED|Failed to load resource/.test(text)) return;
        errors.push(`[${name} console] ${text}`);
      });
    }
    const roomReady = (page, pred) => waitUntil(() => page.evaluate(() => ({ phase: document.getElementById('roomPhasePill')?.textContent, code: document.getElementById('roomCodeText')?.textContent, hidden: document.getElementById('roomView')?.classList.contains('hidden') })).then(s => !s.hidden && pred(s)), 5000, '房间状态');
    const bot = { clickReady: p => p.locator('#boardOverlay [data-overlay-action="ready"]').click() };

    console.log('1/7 首页与单机种植');
    await pageA.goto(base, { waitUntil: 'domcontentloaded' });
    await pageA.waitForSelector('#homeScreen:not(.hidden)');
    await waitUntil(() => pageA.evaluate(() => document.getElementById('netPillText').textContent === '联机可用'), 5000, '首页状态接口');
    assert((await pageA.title()).includes('月夜花园'), '标题应包含游戏名');
    assert(await pageA.locator('#heroCanvas').isVisible(), '首页应有实机预览画布');
    await pageA.click('#soloBtn');
    await pageA.waitForSelector('#gameScreen:not(.hidden)');
    await pageA.click('#cardRail .card[data-unit="sunflower"]');
    const aBox = await pageA.locator('#game').boundingBox();
    await pageA.mouse.click(aBox.x + aBox.width * (1.5 / 9), aBox.y + aBox.height * (2.5 / 5));
    await waitUntil(async () => Number(await pageA.textContent('#resCount')) === 50, 2500, '单机种植向日葵后阳光为 50');
    await pageA.click('#exitGameBtn');
    await pageA.waitForSelector('#homeScreen:not(.hidden)');

    console.log('2/7 建房、邀请链接与准备');
    await pageA.fill('#nameInput', '星河园丁');
    await pageA.click('#sideOptions [data-side="plant"]');
    await pageA.click('#createMapPicker [data-map="0"]');
    await pageA.click('#tabCreate');
    await pageA.click('#createRoomBtn');
    await pageA.waitForSelector('#roomView:not(.hidden)');
    const code = (await pageA.textContent('#roomCodeText')).trim();
    assert(/^[A-HJ-NP-Z2-9]{6}$/.test(code), '房间号应为 6 位无歧义字符');
    await pageB.goto(base + '/?room=' + code.toLowerCase(), { waitUntil: 'domcontentloaded' });
    await pageB.waitForSelector('#joinPanel:not(.hidden)');
    assert((await pageB.inputValue('#roomInput')) === code, '邀请链接应自动填入房间号');
    await pageB.fill('#nameInput', '夜行领主');
    await pageB.click('#joinRoomBtn');
    await pageB.waitForSelector('#roomView:not(.hidden)');
    await waitUntil(() => pageA.evaluate(() => document.querySelectorAll('#seatCards .seat-card:not(.empty)').length === 2), 4000, '房主看到两位玩家');
    assert((await pageA.locator('#seatCards').innerText()).includes('植物方'), '房主应为植物方');
    assert((await pageB.locator('#seatCards').innerText()).includes('僵尸方'), '访客应为僵尸方');
    await pageB.click('#roomActions [data-room-action="ready"]');
    await pageA.waitForFunction(() => document.querySelector('#roomActions [data-room-action="ready"]') && document.querySelector('#seatCards').innerText.includes('已准备'));
    await pageA.click('#roomActions [data-room-action="ready"]');
    await pageA.waitForSelector('#roomActions [data-room-action="start"]');
    await pageA.click('#roomActions [data-room-action="start"]');
    await pageA.waitForFunction(() => !document.getElementById('boardOverlay').classList.contains('hidden') && document.getElementById('boardOverlay').innerText.includes('晨露草坪'), null, { polling: 100, timeout: 4000 });

    console.log('3/7 开局同步与阵营权限');
    await pageA.waitForFunction(() => document.getElementById('boardOverlay').classList.contains('hidden') && document.getElementById('roundChip').textContent.includes('第 1 回合 · 新月'), null, { polling: 100, timeout: 7000 });
    await pageB.waitForFunction(() => document.getElementById('boardOverlay').classList.contains('hidden') && document.getElementById('resLabel').textContent === '脑力', null, { polling: 100, timeout: 7000 });
    const sunBefore = Number(await pageA.textContent('#resCount'));
    await pageA.click('#cardRail .card[data-unit="sunflower"]');
    await pageA.mouse.click(aBox.x + aBox.width * (1.5 / 9), aBox.y + aBox.height * (2.5 / 5));
    await waitUntil(async () => Number(await pageA.textContent('#resCount')) === sunBefore - 50, 2500, '植物方种植扣费');
    const bBox = await pageB.locator('#game').boundingBox();
    const brainsBefore = Number(await pageB.textContent('#resCount'));
    await pageB.click('#cardRail .card[data-unit="normal"]');
    await pageB.mouse.click(bBox.x + bBox.width * (4.5 / 9), bBox.y + bBox.height * (3.5 / 5));
    await waitUntil(async () => Number(await pageB.textContent('#resCount')) === brainsBefore - 50, 2500, '僵尸方部署扣脑力');
    await waitUntil(() => srv.rooms.get(code).game.plants.length === 1 && srv.rooms.get(code).game.zombies.length === 1, 2500, '服务端权威状态包含双方单位');
    await pageA.click('#chatButtons [data-chat-id="nice"]');
    await pageB.waitForFunction(() => !document.getElementById('chatBubble').classList.contains('hidden') && document.getElementById('chatBubble').textContent.includes('漂亮'), null, { polling: 100, timeout: 2500 });
    await pageB.click('#emojiRow [data-emoji="😎"]');
    await waitUntil(() => srv.rooms.get(code).game.emotes.length >= 1, 2500, '表情进入服务端快照');

    console.log('4/7 真实断线、冻结与 token 原位恢复');
    const tokenB = await pageB.evaluate(() => JSON.parse(sessionStorage.getItem('mg_session_v2')).token);
    await ctxB.setOffline(true);
    const kicker = new WebSocket(`ws://127.0.0.1:${addr.port}/ws`);
    const kickMsgs = [];
    kicker.on('message', d => { try { kickMsgs.push(JSON.parse(d.toString())); } catch (_) {} });
    await new Promise((resolve, reject) => { kicker.once('open', resolve); kicker.once('error', reject); });
    kicker.send(JSON.stringify({ type: 'resume', code, token: tokenB }));
    await waitUntil(() => kickMsgs.some(m => m.type === 'joined'), 3000, '踢线连接接管席位');
    await sleep(250);
    kicker.close();
    await pageA.waitForFunction(() => !document.getElementById('pauseBanner').classList.contains('hidden') && document.getElementById('pauseBanner').textContent.includes('对手暂时掉线'), null, { polling: 100, timeout: 4000 });
    const frozenAt = srv.rooms.get(code).game.time;
    await sleep(350);
    assert(Math.abs(srv.rooms.get(code).game.time - frozenAt) < 1e-6, '暂停期间服务端模拟时间必须冻结');
    await pageA.click('#cardRail .card[data-unit="sunshroom"]');
    await sleep(180);
    assert((await pageA.locator('#cardRail .card.selected').count()) === 0, '暂停时选卡应被阻止');
    await ctxB.setOffline(false);
    await pageA.waitForFunction(() => document.getElementById('pauseBanner').classList.contains('hidden'), null, { polling: 120, timeout: 12000 });
    await pageB.waitForFunction(() => document.getElementById('netPillText').textContent === '联机中' && document.getElementById('connChip').textContent.includes('ms'), null, { polling: 120, timeout: 12000 });
    await waitUntil(() => { const r = srv.rooms.get(code); return r && r.seats[1] && r.seats[1].connected && !r.paused; }, 3000, '服务端确认访客恢复且解除暂停');
    assert((await pageB.locator('#roleChip').innerText()).includes('僵尸方'), '恢复后访客仍为僵尸方原席位');

    console.log('5/7 三回合月相、地图轮换与赛点结算');
    const hook = async winnerSide => {
      const res = await fetch(base + '/__test/end-round', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, winnerSide }) });
      assert(res.ok, '测试钩子应成功推进终局');
    };
    await hook('zombie');
    await pageA.waitForFunction(() => document.querySelector('#boardOverlay .overlay-title')?.textContent.includes('本回合失利'), null, { polling: 100, timeout: 2500 });
    await pageB.waitForFunction(() => document.querySelector('#boardOverlay .overlay-title')?.textContent.includes('本回合拿下'), null, { polling: 100, timeout: 2500 });
    assert((await pageA.locator('#boardOverlay .overlay-score').innerText()).replace(/\s+/g, '').includes('0:1'), '首局比分应为 0:1');
    await bot.clickReady(pageB);
    await pageA.waitForFunction(() => document.querySelector('#boardOverlay [data-overlay-action="ready"]')?.textContent.includes('准备下一回合'));
    await bot.clickReady(pageA);
    await pageA.waitForSelector('#boardOverlay [data-overlay-action="start"]');
    await pageA.click('#boardOverlay [data-overlay-action="start"]');
    await pageA.waitForFunction(() => document.getElementById('boardOverlay').innerText.includes('第 2 回合') && document.getElementById('boardOverlay').innerText.includes('满月'), null, { polling: 100, timeout: 4000 });
    await pageA.waitForFunction(() => document.getElementById('boardOverlay').classList.contains('hidden') && document.getElementById('roundChip').textContent.includes('第 2 回合 · 满月'), null, { polling: 100, timeout: 7000 });
    assert((await pageA.textContent('#trayMap')).includes('落日沙丘'), '第 2 回合应轮换到落日沙丘');
    await hook('plant');
    await pageA.waitForFunction(() => document.querySelector('#boardOverlay .overlay-title')?.textContent.includes('本回合拿下'), null, { polling: 100, timeout: 2500 });
    await pageB.waitForFunction(() => document.querySelector('#boardOverlay .overlay-title')?.textContent.includes('本回合失利'), null, { polling: 100, timeout: 2500 });
    await bot.clickReady(pageB);
    await pageA.waitForFunction(() => document.querySelector('#boardOverlay [data-overlay-action="ready"]')?.textContent.includes('准备下一回合'));
    await bot.clickReady(pageA);
    await pageA.waitForSelector('#boardOverlay [data-overlay-action="start"]');
    await pageA.click('#boardOverlay [data-overlay-action="start"]');
    await pageA.waitForFunction(() => document.getElementById('boardOverlay').innerText.includes('第 3 回合') && document.getElementById('boardOverlay').innerText.includes('血月'), null, { polling: 100, timeout: 4000 });
    await pageA.waitForFunction(() => document.getElementById('boardOverlay').classList.contains('hidden') && document.getElementById('roundChip').textContent.includes('第 3 回合 · 血月'), null, { polling: 100, timeout: 7000 });
    assert((await pageA.textContent('#trayMap')).includes('月夜花庭'), '第 3 回合应轮换到月夜花庭');
    await hook('plant');
    await pageA.waitForFunction(() => document.querySelector('#boardOverlay .overlay-title')?.textContent.includes('你赢得了这场对决'), null, { polling: 100, timeout: 2500 });
    await pageB.waitForFunction(() => document.querySelector('#boardOverlay .overlay-title')?.textContent.includes('惜败'), null, { polling: 100, timeout: 2500 });
    assert((await pageA.locator('#boardOverlay .overlay-score').innerText()).replace(/\s+/g, '').includes('2:1'), '系列赛比分应为 2:1');
    assert((await pageA.locator('#boardOverlay [data-overlay-action="swap"]').count()) === 1, '房主在系列赛结束后应可交换阵营');
    await pageA.screenshot({ path: path.join(ROOT, 'docs', 'e2e-series-over.png') });

    console.log('6/7 交换阵营、新系列与房主权限');
    await pageA.click('#boardOverlay [data-overlay-action="swap"]');
    await pageA.waitForSelector('#roomView:not(.hidden)');
    await pageB.waitForSelector('#roomView:not(.hidden)');
    await roomReady(pageA, s => s.code === code);
    const seatsA = await pageA.locator('#seatCards').innerText();
    assert(seatsA.includes('僵尸方') && seatsA.includes('植物方'), '交换后应仍为双方各一阵营');
    assert((await pageA.locator('#seatCards .seat-card.you').innerText()).includes('僵尸方'), '房主交换后应变为僵尸方');
    assert((await pageB.locator('#seatCards .seat-card.you').innerText()).includes('植物方'), '访客交换后应变为植物方');
    await bot.clickReady(pageB);
    await pageA.waitForFunction(() => document.querySelector('#roomActions [data-room-action="ready"]'));
    await pageA.click('#roomActions [data-room-action="ready"]');
    await pageA.waitForSelector('#roomActions [data-room-action="start"]');
    await pageA.click('#roomActions [data-room-action="start"]');
    await pageA.waitForFunction(() => !document.getElementById('gameScreen').classList.contains('hidden') && document.getElementById('roleChip').textContent.includes('僵尸方') && document.getElementById('boardOverlay').classList.contains('hidden'), null, { polling: 100, timeout: 7000 });
    await pageB.waitForFunction(() => !document.getElementById('gameScreen').classList.contains('hidden') && document.getElementById('roleChip').textContent.includes('植物方') && document.getElementById('boardOverlay').classList.contains('hidden'), null, { polling: 100, timeout: 7000 });
    assert((await pageA.textContent('#trayMap')).includes('晨露草坪'), '新系列应回到首轮战场晨露草坪');

    console.log('7/7 两步确认认输与空房恢复');
    await pageB.click('#exitGameBtn');
    assert((await pageB.textContent('#exitGameBtn')).includes('再点一次'), '第一次点击应进入确认态');
    await pageB.click('#exitGameBtn');
    await pageB.waitForSelector('#lobbyForms:not(.hidden)');
    await pageA.waitForSelector('#roomView:not(.hidden)');
    await pageA.waitForFunction(() => document.getElementById('seatCards').innerText.includes('等待对手加入') && [...document.querySelectorAll('.toast')].some(t => t.textContent.includes('对手已离场')), null, { polling: 100, timeout: 3500 });
    await pageA.click('#leaveRoomBtn');
    await pageA.waitForSelector('#lobbyForms:not(.hidden)');

    assert(errors.length === 0, '页面不应出现未捕获错误：' + errors.join(' | '));
    console.log('✅ E2E 全部通过：单机 / 建房 / 邀请链接 / 权威同步 / 暂停恢复 / 三回合 / 换边 / 认输');
  } finally {
    try { if (browser) await browser.close(); } catch (_) {}
    await srv.close().catch(() => {});
  }
})().catch(err => { console.error('❌ E2E 失败：', err && err.stack || err); process.exitCode = 1; });
