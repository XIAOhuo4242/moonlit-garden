/*
 * 月夜花园：星火对决 — Canvas 渲染器
 * 直接在 792×460 的逻辑画布上绘制；CSS 负责等比缩放。
 * 原作的植物 / 僵尸造型全部保留并重新绘制，同时增加三种地图氛围、
 * 萤火兰、星蚀术士、暗影弹、星火连锁闪电、新表情气泡与更清晰的血条。
 */
(function () {
  'use strict';
  const E = window.GardenEngine;
  const COLS = E.COLS, ROWS = E.ROWS, CELL_W = E.CELL_W, CELL_H = E.CELL_H, CW = E.CW, CH = E.CH;
  let ctx = null, state = null, ui = {};

  function draw(c, s, u) {
    if (!c || !s) return;
    ctx = c; state = s; ui = u || {};
    ctx.save();
    ctx.globalAlpha = 1;
    drawBackdrop();
    drawDecor();
    drawHover();
    drawPlants();
    drawSuns();
    drawFloaters();
    drawPeas();
    drawMelons();
    drawShadowOrbs();
    drawBossBalls();
    drawZombies();
    drawBooms();
    drawHits();
    drawBolts();
    drawCarts();
    drawEmotes();
    drawDialogue();
    ctx.restore();
  }

  /* ============================ 地图与氛围 ============================ */
  function drawBackdrop() {
    const map = E.MAPS[state.mapIndex] || E.MAPS[0];
    const g = ctx.createLinearGradient(0, 0, 0, CH);
    g.addColorStop(0, map.top);
    g.addColorStop(0.55, map.bottom);
    g.addColorStop(1, map.bot2 || map.bottom);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, CW, CH);

    // 棋盘格：每一格加一点轻微的顶部亮边
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const x = c * CELL_W, y = r * CELL_H;
        ctx.fillStyle = (r + c) % 2 === 0 ? map.a : map.b;
        ctx.fillRect(x, y, CELL_W, CELL_H);
        ctx.fillStyle = (r + c) % 2 === 0 ? 'rgba(255,255,255,.028)' : 'rgba(0,0,0,.025)';
        ctx.fillRect(x, y, CELL_W, 3);
      }
    }
    // 网状分隔线
    ctx.strokeStyle = 'rgba(8,20,16,.10)';
    ctx.lineWidth = 1;
    for (let c = 1; c < COLS; c++) {
      ctx.beginPath(); ctx.moveTo(c * CELL_W + 0.5, 0); ctx.lineTo(c * CELL_W + 0.5, CH); ctx.stroke();
    }
    for (let r = 1; r < ROWS; r++) {
      ctx.beginPath(); ctx.moveTo(0, r * CELL_H + 0.5); ctx.lineTo(CW, r * CELL_H + 0.5); ctx.stroke();
    }

    // 氛围光
    const overlay = ctx.createRadialGradient(CW * 0.72, -40, 20, CW * 0.72, -40, 520);
    if (map.id === 'moon') {
      overlay.addColorStop(0, 'rgba(190,238,255,.24)');
      overlay.addColorStop(0.5, 'rgba(66,130,160,.07)');
      overlay.addColorStop(1, 'rgba(0,0,0,0)');
    } else if (map.id === 'dunes') {
      overlay.addColorStop(0, 'rgba(255,235,170,.28)');
      overlay.addColorStop(0.55, 'rgba(255,200,100,.06)');
      overlay.addColorStop(1, 'rgba(0,0,0,0)');
    } else {
      overlay.addColorStop(0, 'rgba(255,248,190,.20)');
      overlay.addColorStop(0.55, 'rgba(180,230,120,.05)');
      overlay.addColorStop(1, 'rgba(0,0,0,0)');
    }
    ctx.fillStyle = overlay; ctx.fillRect(0, 0, CW, CH);

    // 月夜：星星与月亮的一角
    if (map.id === 'moon') {
      const t = (state.time || 0);
      for (let i = 0; i < 26; i++) {
        const sx = 94 + ((i * 113 + 37) % 690), sy = 10 + ((i * 61 + 11) % 160);
        const tw = 0.35 + 0.35 * Math.sin(t * 1.4 + i * 1.7);
        ctx.fillStyle = 'rgba(215,245,255,' + Math.max(0.12, tw) + ')';
        ctx.beginPath(); ctx.arc(sx, sy, i % 5 === 0 ? 1.8 : 1.1, 0, Math.PI * 2); ctx.fill();
      }
      const mg = ctx.createRadialGradient(CW - 86, 52, 4, CW - 86, 52, 70);
      mg.addColorStop(0, 'rgba(215,245,255,.28)'); mg.addColorStop(1, 'rgba(215,245,255,0)');
      ctx.fillStyle = mg; ctx.beginPath(); ctx.arc(CW - 86, 52, 70, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(230,248,255,.52)';
      ctx.beginPath(); ctx.arc(CW - 86, 52, 20, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(190,225,240,.35)';
      ctx.beginPath(); ctx.arc(CW - 79, 46, 15, 0, Math.PI * 2); ctx.fill();
      // 萤火虫
      for (let i = 0; i < 12; i++) {
        const fx = 90 + ((i * 151 + 40) % 650) + Math.sin(t * 0.55 + i * 2.1) * 22;
        const fy = 132 + ((i * 79 + 36) % 280) + Math.cos(t * 0.7 + i * 1.3) * 18;
        const pulse = 0.35 + 0.45 * (0.5 + 0.5 * Math.sin(t * 2.1 + i * 2.3));
        const gg = ctx.createRadialGradient(fx, fy, 0, fx, fy, 14);
        gg.addColorStop(0, 'rgba(214,255,160,' + pulse + ')');
        gg.addColorStop(0.35, 'rgba(170,255,140,' + pulse * 0.35 + ')');
        gg.addColorStop(1, 'rgba(170,255,140,0)');
        ctx.fillStyle = gg; ctx.beginPath(); ctx.arc(fx, fy, 14, 0, Math.PI * 2); ctx.fill();
      }
    } else if (map.id === 'dunes') {
      // 沙丘波纹
      ctx.strokeStyle = 'rgba(255,244,208,.16)'; ctx.lineWidth = 2;
      for (let i = 0; i < 8; i++) {
        const y = 38 + i * 56, off = (i * 83) % 210;
        ctx.beginPath();
        for (let x = -20 + off; x < CW + 20; x += 140) {
          ctx.moveTo(x, y); ctx.quadraticCurveTo(x + 32, y - 9, x + 64, y); ctx.quadraticCurveTo(x + 92, y + 7, x + 118, y);
        }
        ctx.stroke();
      }
    }

    // 左侧小推车通道：颜色略深，与可种植区区分
    const lane = ctx.createLinearGradient(0, 0, CELL_W, 0);
    lane.addColorStop(0, 'rgba(12,22,18,.30)'); lane.addColorStop(1, 'rgba(12,22,18,.06)');
    ctx.fillStyle = lane; ctx.fillRect(0, 0, CELL_W, CH);
    ctx.fillStyle = 'rgba(255,255,255,.075)'; ctx.fillRect(CELL_W - 2, 0, 2, CH);
    ctx.fillStyle = 'rgba(255,255,255,.05)'; ctx.fillRect(0, 0, 3, CH);
    for (let r = 0; r < ROWS; r++) {
      ctx.fillStyle = 'rgba(15,25,20,.13)';
      ctx.beginPath(); ctx.ellipse(24, r * CELL_H + CELL_H - 15, 28, 7, 0, 0, Math.PI * 2); ctx.fill();
    }

    // 四周柔光暗角
    const v = ctx.createLinearGradient(0, 0, 0, CH);
    v.addColorStop(0, 'rgba(0,0,0,.10)'); v.addColorStop(0.14, 'rgba(0,0,0,0)');
    v.addColorStop(0.86, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,0,0,.16)');
    ctx.fillStyle = v; ctx.fillRect(0, 0, CW, CH);
  }

  function drawDecor() {
    const map = E.MAPS[state.mapIndex] || E.MAPS[0];
    const desert = map.id === 'dunes';
    for (let r = 0; r < ROWS; r++) {
      for (let c = 1; c < COLS; c++) {
        const h = (r * 31 + c * 17) % 13;
        const x = c * CELL_W + 16 + ((h * 7) % 56), y = r * CELL_H + CELL_H - 12;
        if (desert) {
          if (h === 3) {
            ctx.fillStyle = 'rgba(120,86,44,.35)';
            ctx.beginPath(); ctx.ellipse(x, y, 5, 2.5, 0, 0, Math.PI * 2); ctx.fill();
          } else if (h === 9) {
            ctx.strokeStyle = 'rgba(255,244,210,.23)'; ctx.lineWidth = 1.5;
            ctx.beginPath(); ctx.moveTo(x - 8, y); ctx.quadraticCurveTo(x, y - 4, x + 9, y); ctx.stroke();
          }
        } else if (map.id === 'moon') {
          if (h === 2) {
            ctx.strokeStyle = 'rgba(190,235,245,.22)'; ctx.lineWidth = 1.6;
            ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - 3, y - 8); ctx.moveTo(x, y); ctx.lineTo(x + 1, y - 10); ctx.moveTo(x, y); ctx.lineTo(x + 4, y - 7); ctx.stroke();
          } else if (h === 7) {
            ctx.fillStyle = 'rgba(196,235,255,.45)'; ctx.beginPath(); ctx.arc(x, y - 5, 2.2, 0, Math.PI * 2); ctx.fill();
          }
        } else {
          if (h === 2) {
            ctx.strokeStyle = 'rgba(26,82,32,.40)'; ctx.lineWidth = 2;
            ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - 3, y - 8); ctx.moveTo(x, y); ctx.lineTo(x, y - 10); ctx.moveTo(x, y); ctx.lineTo(x + 3, y - 7); ctx.stroke();
          } else if (h === 7) {
            ctx.fillStyle = '#fff1a8'; ctx.beginPath(); ctx.arc(x, y - 5, 3, 0, Math.PI * 2); ctx.fill();
            ctx.fillStyle = '#ffae32'; ctx.beginPath(); ctx.arc(x, y - 5, 1.5, 0, Math.PI * 2); ctx.fill();
          }
        }
      }
    }
  }

  function drawHover() {
    if (!ui.selected) return;
    const hover = ui.hover || { row: -1, col: -1 };
    if (hover.row < 0 || hover.row >= ROWS) return;
    const side = ui.side || 'plant';
    const pulse = 0.80 + 0.20 * Math.sin((state.time || 0) * 5);
    ctx.save();
    if (side === 'zombie') {
      const def = E.ZOMBIE_DEF[ui.selected];
      const ok = !!def && state.zSun >= def.cost && E.canDeployRow(state, hover.row);
      ctx.fillStyle = ok ? 'rgba(172,154,255,' + (0.15 * pulse) + ')' : 'rgba(255,90,110,.16)';
      ctx.fillRect(CELL_W, hover.row * CELL_H + 2, CW - CELL_W - 4, CELL_H - 4);
      ctx.strokeStyle = ok ? 'rgba(202,188,255,.9)' : 'rgba(255,122,138,.9)';
      ctx.lineWidth = 2; ctx.strokeRect(CELL_W + 1, hover.row * CELL_H + 3, CW - CELL_W - 6, CELL_H - 6);
      // 落点箭头
      ctx.fillStyle = ok ? 'rgba(224,214,255,.9)' : 'rgba(255,162,172,.9)';
      const ax = CW - 28, ay = hover.row * CELL_H + CELL_H / 2;
      ctx.beginPath(); ctx.moveTo(ax - 10, ay - 7); ctx.lineTo(ax, ay); ctx.lineTo(ax - 10, ay + 7); ctx.closePath(); ctx.fill();
    } else {
      const col = hover.col, row = hover.row;
      if (col < 0 || col >= COLS) return;
      let ok;
      if (ui.selected === 'shovel') {
        ok = state.plants.some(p => p.row === row && p.col === col);
      } else {
        const def = E.PLANT_DEF[ui.selected];
        ok = !!def && E.canPlacePlant(state, row, col) && state.sun >= def.cost && !((state.plantCds || {})[ui.selected] > 0);
      }
      ctx.fillStyle = ok ? 'rgba(154,255,172,' + (0.25 * pulse) + ')' : 'rgba(255,78,96,.22)';
      ctx.fillRect(col * CELL_W + 2, row * CELL_H + 2, CELL_W - 4, CELL_H - 4);
      ctx.strokeStyle = ok ? 'rgba(186,255,196,.92)' : 'rgba(255,126,140,.92)';
      ctx.lineWidth = 2; ctx.strokeRect(col * CELL_W + 3, row * CELL_H + 3, CELL_W - 6, CELL_H - 6);
      if (ui.selected !== 'shovel' && ok && E.PLANT_DEF[ui.selected]) {
        // 中心十字提示，不遮挡卡牌信息
        ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.lineWidth = 1.5;
        const cx = col * CELL_W + CELL_W / 2, cy = row * CELL_H + CELL_H / 2;
        ctx.beginPath(); ctx.moveTo(cx - 8, cy); ctx.lineTo(cx + 8, cy); ctx.moveTo(cx, cy - 8); ctx.lineTo(cx, cy + 8); ctx.stroke();
      }
    }
    ctx.restore();
  }

  /* ============================ 阳光 / 浮动文字 / 表情 ============================ */
  function drawSuns() {
    const t = (state.time || 0);
    for (const s of state.suns || []) {
      const lifeAlpha = s.life < 1.2 ? Math.max(0.25, s.life / 1.2) : 1;
      const pulse = 1 + 0.08 * Math.sin(t * 4 + (s.x + s.y) * 0.03);
      ctx.save();
      ctx.globalAlpha = lifeAlpha;
      ctx.translate(s.x, s.y);
      const glow = ctx.createRadialGradient(0, 0, 2, 0, 0, 32);
      glow.addColorStop(0, 'rgba(255,232,120,.65)'); glow.addColorStop(0.45, 'rgba(255,205,70,.20)'); glow.addColorStop(1, 'rgba(255,205,70,0)');
      ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(0, 0, 32, 0, Math.PI * 2); ctx.fill();
      ctx.rotate(t * 0.5 + (s.x % 7));
      ctx.fillStyle = '#ffe36c';
      for (let i = 0; i < 8; i++) {
        ctx.save(); ctx.rotate(i * Math.PI / 4);
        ctx.beginPath(); ctx.ellipse(0, -20 * pulse, 4.2, 8.2 * pulse, 0, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }
      ctx.rotate(-(t * 0.5 + (s.x % 7)));
      ctx.fillStyle = '#ffd13f'; ctx.beginPath(); ctx.arc(0, 0, 15 * pulse, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fff4ad'; ctx.beginPath(); ctx.arc(-3, -3, 9, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(112,72,8,.82)'; ctx.font = 'bold 11px "Microsoft YaHei",sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(s.value), 0, 1);
      ctx.restore();
    }
  }

  function drawFloaters() {
    ctx.save();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const f of state.floaters || []) {
      const a = Math.max(0, Math.min(1, f.life / 0.7));
      ctx.globalAlpha = a;
      ctx.font = 'bold 16px "Microsoft YaHei","PingFang SC",sans-serif';
      ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(12,20,16,.65)'; ctx.lineJoin = 'round';
      ctx.strokeText(f.text, f.x, f.y);
      ctx.fillStyle = f.color || '#fff';
      ctx.fillText(f.text, f.x, f.y);
    }
    ctx.restore();
  }

  function drawEmotes() {
    for (const e of state.emotes || []) {
      const alpha = Math.min(1, e.life / 0.7);
      const pop = 1 + 0.16 * Math.max(0, 1 - e.t * 6);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(e.x, e.y);
      ctx.scale(pop, pop);
      const left = e.side === 'plant';
      ctx.fillStyle = left ? 'rgba(24,58,38,.92)' : 'rgba(58,32,56,.92)';
      ctx.strokeStyle = left ? 'rgba(190,255,196,.55)' : 'rgba(255,188,226,.50)';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.roundRect(-28, -27, 56, 48, 16); ctx.fill(); ctx.stroke();
      ctx.beginPath();
      if (left) { ctx.moveTo(-18, 19); ctx.lineTo(-24, 30); ctx.lineTo(-6, 21); }
      else { ctx.moveTo(18, 19); ctx.lineTo(24, 30); ctx.lineTo(6, 21); }
      ctx.fill();
      ctx.font = '29px "Segoe UI Emoji","Apple Color Emoji",sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(e.emoji, 0, -3);
      ctx.restore();
    }
  }

  /* ============================ 植物绘制 ============================ */
  function drawPlants() {
    ctx.save();
    for (const p of state.plants || []) {
      const cx = p.col * CELL_W + CELL_W / 2, cy = p.row * CELL_H + CELL_H / 2;
      const frozen = p.frozenUntil > state.time;
      const def = E.PLANT_DEF[p.type] || {};
      if (p.hp < p.maxHp || p.type === 'wallnut' || p.type === 'tallnut') {
        drawHpBar(cx - 24, p.row * CELL_H + 5, 48, p.hp / p.maxHp);
      }
      // 地面投影
      ctx.fillStyle = 'rgba(8,28,18,.24)';
      ctx.beginPath(); ctx.ellipse(cx, p.row * CELL_H + CELL_H - 10, 24, 6, 0, 0, Math.PI * 2); ctx.fill();

      const shakeX = p.shake > 0 ? Math.sin(p.shake * 70) * 2.2 : 0;
      ctx.save(); ctx.translate(cx + shakeX, cy);
      if (frozen) ctx.globalAlpha = 0.78;
      const amp = frozen ? 0.3 : 1, bob = Math.sin((p.anim || 0) * 2.5);
      const isShoot = ['peashooter', 'doublepea', 'twopea', 'icepea', 'firepea', 'gatlingpea', 'cactus', 'firefly'].includes(p.type);
      const isSun = ['sunflower', 'sunshroom', 'twinflower', 'goldsun'].includes(p.type);
      const isWall = ['wallnut', 'tallnut'].includes(p.type);
      if (isShoot) ctx.translate(0, bob * 2 * amp);
      else if (isSun) { const s = 1 + bob * 0.04 * amp; ctx.scale(s, s); }
      else if (isWall) { const s = 1 + bob * 0.03 * amp; ctx.scale(s, s); }
      else ctx.translate(0, bob * 1.2 * amp);

      switch (p.type) {
        case 'sunflower': plantSunflower(0, 0, 1); break;
        case 'sunshroom': plantShroom(0, 0); break;
        case 'twinflower': plantSunflower(-10, 0, 0.8); plantSunflower(10, 0, 0.8); break;
        case 'peashooter': plantPea(0, 0, '#4cb23b'); break;
        case 'doublepea': plantPea(-8, 0, '#4cb23b'); plantPea(8, 0, '#3a9a30'); break;
        case 'twopea': plantPea(-10, 0, '#4cb23b'); plantPea(10, 0, '#48a836'); break;
        case 'icepea': plantPea(0, 0, '#69c8ec'); break;
        case 'firepea': plantFirePea(0, 0, p.anim || 0); break;
        case 'torchwood': plantTorch(0, 0, p.anim || 0); break;
        case 'wallnut': plantWallnut(0, 0, p.hp / p.maxHp); break;
        case 'tallnut': plantTallnut(0, 0); break;
        case 'chomper': plantChomper(p); break;
        case 'potatomine': plantMine(p); break;
        case 'squash': plantSquash(p); break;
        case 'spikeweed': plantSpike(0, 0); break;
        case 'melonpult': plantMelon(0, 0, '#3b9a3b'); break;
        case 'gatlingpea': plantGatling(0, 0); break;
        case 'cactus': plantCactus(0, 0, p); break;
        case 'kernelpult': plantMelon(0, 0, '#e8a33d'); break;
        case 'wintermelon': plantMelon(0, 0, '#6ec6e8'); break;
        case 'pepper': plantPepper(0, 0); break;
        case 'goldsun': plantGoldsun(0, 0, p.anim || 0); break;
        case 'firefly': plantFirefly(0, 0, p.anim || 0); break;
      }
      ctx.restore();
      if (frozen) {
        ctx.fillStyle = 'rgba(160,220,255,.30)';
        ctx.beginPath(); ctx.roundRect(cx - 24, p.row * CELL_H + 13, 48, CELL_H - 25, 8); ctx.fill();
        ctx.fillStyle = 'rgba(226,249,255,.85)'; ctx.font = '14px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('❄', cx, p.row * CELL_H + 28);
      }
      if ((p.type === 'potatomine' || p.type === 'pepper') && p.armTimer > 0) {
        ctx.fillStyle = 'rgba(10,20,14,.55)'; ctx.beginPath(); ctx.roundRect(cx - 17, p.row * CELL_H + 13, 34, 15, 7); ctx.fill();
        ctx.fillStyle = '#ffe08a'; ctx.font = 'bold 10px "Microsoft YaHei",sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('准备 ' + Math.ceil(p.armTimer) + 's', cx, p.row * CELL_H + 21);
      }
    }
    ctx.restore();
  }

  function plantSunflower(x, y, s) {
    ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
    ctx.fillStyle = '#3d8a30'; ctx.fillRect(-3, 8, 6, 22);
    ctx.fillStyle = '#4d9f3b'; ctx.beginPath(); ctx.ellipse(-8, 22, 8, 4, -0.5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ffd447';
    for (let i = 0; i < 10; i++) {
      const a = i * Math.PI / 5;
      ctx.beginPath(); ctx.ellipse(Math.cos(a) * 14, -3 + Math.sin(a) * 14, 7.5, 5.2, a, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = '#8a551e'; ctx.beginPath(); ctx.arc(0, -3, 9.5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#5a3512'; ctx.beginPath(); ctx.arc(0, -3, 7, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(-3, -5, 2, 0, Math.PI * 2); ctx.arc(3, -5, 2, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#2f1b09'; ctx.beginPath(); ctx.arc(-2.5, -4.5, 1.1, 0, Math.PI * 2); ctx.arc(3.5, -4.5, 1.1, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#3a200b'; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.arc(0, -1, 3.5, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
    ctx.restore();
  }
  function plantGoldsun(x, y, anim) {
    ctx.save();
    const g = ctx.createRadialGradient(x, y - 4, 2, x, y - 4, 30);
    g.addColorStop(0, 'rgba(255,226,110,.34)'); g.addColorStop(1, 'rgba(255,226,110,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y - 4, 30 + Math.sin(anim * 2.2) * 2, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    plantSunflower(x, y, 1.06);
    ctx.fillStyle = 'rgba(255,246,190,.85)';
    for (let i = 0; i < 4; i++) {
      const a = anim * 1.5 + i * Math.PI / 2;
      ctx.beginPath(); ctx.arc(x + Math.cos(a) * 23, y - 4 + Math.sin(a) * 23, 2.2, 0, Math.PI * 2); ctx.fill();
    }
  }
  function plantShroom(x, y) {
    ctx.fillStyle = '#b78fd6'; ctx.beginPath(); ctx.arc(x, y - 6, 14, Math.PI, 0); ctx.fill();
    ctx.fillStyle = '#d9bde8'; ctx.beginPath(); ctx.arc(x - 5, y - 11, 3, 0, Math.PI * 2); ctx.arc(x + 5, y - 8, 2.2, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#eee3f4'; ctx.fillRect(x - 8, y - 6, 16, 14);
    ctx.fillStyle = '#3a2410'; ctx.beginPath(); ctx.arc(x - 3, y + 1, 1.6, 0, Math.PI * 2); ctx.arc(x + 3, y + 1, 1.6, 0, Math.PI * 2); ctx.fill();
  }
  function plantPea(x, y, color) {
    ctx.fillStyle = '#3b8a2c'; ctx.fillRect(x - 4, y + 10, 8, 20);
    ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x, y - 4, 16, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.28)'; ctx.beginPath(); ctx.arc(x - 5, y - 9, 5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,.22)'; ctx.beginPath(); ctx.ellipse(x + 14, y - 4, 8, 7, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x + 3, y - 8, 3.2, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#22321b'; ctx.beginPath(); ctx.arc(x + 4, y - 8, 1.5, 0, Math.PI * 2); ctx.fill();
  }
  function plantFirePea(x, y, anim) {
    const f = Math.sin(anim * 6) * 2;
    ctx.fillStyle = '#3b8a2c'; ctx.fillRect(x - 4, y + 10, 8, 20);
    ctx.fillStyle = '#ff7a2a'; ctx.beginPath(); ctx.arc(x, y - 4, 16, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ffd94a'; ctx.beginPath(); ctx.arc(x, y - 4, 8, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(255,140,40,.95)'; ctx.beginPath(); ctx.arc(x + 16, y - 6 + f, 5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(255,230,140,.95)'; ctx.beginPath(); ctx.arc(x + 16, y - 6 + f, 2.5, 0, Math.PI * 2); ctx.fill();
  }
  function plantTorch(x, y, anim) {
    ctx.fillStyle = '#6f431f'; ctx.beginPath(); ctx.roundRect(x - 10, y - 16, 20, 36, 5); ctx.fill();
    ctx.fillStyle = '#8e5a2c'; ctx.beginPath(); ctx.roundRect(x - 7, y - 14, 8, 30, 3); ctx.fill();
    const f = Math.sin(anim * 7) * 2;
    ctx.fillStyle = 'rgba(255,150,50,.28)'; ctx.beginPath(); ctx.arc(x, y - 23, 19 + f, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ff8a2a'; ctx.beginPath(); ctx.arc(x, y - 22 + f * 0.4, 10, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ffe066'; ctx.beginPath(); ctx.arc(x, y - 23 + f * 0.4, 5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#3a2410'; ctx.beginPath(); ctx.arc(x - 3, y - 2, 1.6, 0, Math.PI * 2); ctx.arc(x + 3, y - 2, 1.6, 0, Math.PI * 2); ctx.fill();
  }
  function plantWallnut(x, y, ratio) {
    ctx.fillStyle = '#aa763c'; ctx.beginPath(); ctx.arc(x, y, 24, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.18)'; ctx.beginPath(); ctx.arc(x - 7, y - 8, 7, 0, Math.PI * 2); ctx.fill();
    if (ratio != null && ratio < 0.55) {
      ctx.strokeStyle = '#6a4218'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(x + 11, y - 15); ctx.lineTo(x + 7, y - 9); ctx.lineTo(x + 13, y - 3); ctx.stroke();
    }
    ctx.fillStyle = '#8a5a26'; ctx.beginPath(); ctx.arc(x - 8, y - 6, 3, 0, Math.PI * 2); ctx.arc(x + 8, y - 6, 3, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#6a4218'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y + 6, 10, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
  }
  function plantTallnut(x, y) {
    ctx.fillStyle = '#8a5a26'; ctx.beginPath(); ctx.roundRect(x - 20, y - 28, 40, 56, 8); ctx.fill();
    ctx.fillStyle = '#a9743a'; ctx.beginPath(); ctx.roundRect(x - 20, y - 28, 40, 20, 8); ctx.fill();
    ctx.strokeStyle = '#5a3a14'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(x - 14, y - 8); ctx.lineTo(x + 14, y - 8); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x - 14, y + 8); ctx.lineTo(x + 14, y + 8); ctx.stroke();
    ctx.fillStyle = '#3a2410'; ctx.beginPath(); ctx.arc(x - 7, y - 16, 3, 0, Math.PI * 2); ctx.arc(x + 7, y - 16, 3, 0, Math.PI * 2); ctx.fill();
  }
  function plantChomper(p) {
    const chew = p.chewTimer > (E.PLANT_DEF.chomper.chewCd - 1) ? 1 : 0;
    ctx.fillStyle = '#3f8a2f'; ctx.fillRect(-4, 8, 8, 20);
    ctx.fillStyle = '#2f7a26'; ctx.beginPath(); ctx.arc(0, -4, 17, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#c23a3a'; ctx.beginPath(); ctx.ellipse(8, -4, 10, 8 * (chew ? 0.4 : 1), 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff';
    for (let i = 0; i < 4; i++) ctx.fillRect(4 + i * 3, -10 - (chew ? 0 : 0), 2, chew ? 3 : 5);
    if (chew) { ctx.fillStyle = '#ffd94a'; ctx.beginPath(); ctx.arc(-9, -11, 2.5, 0, Math.PI * 2); ctx.fill(); }
  }
  function plantMine(p) {
    if (p.armTimer > 0) {
      ctx.fillStyle = '#7a5a30'; ctx.beginPath(); ctx.ellipse(0, 16, 16, 6, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#c8a25a'; ctx.beginPath(); ctx.arc(0, 10, 4, 0, Math.PI * 2); ctx.fill();
    } else if (p.type === 'pepper') {
      plantPepper(0, 4);
      ctx.fillStyle = '#ffe36c'; ctx.beginPath(); ctx.arc(0, -24, 3 + Math.sin((p.anim || 0) * 12) * 1.5, 0, Math.PI * 2); ctx.fill();
    } else {
      ctx.fillStyle = '#8a5a26'; ctx.beginPath(); ctx.arc(0, 8, 12, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#ff5344'; ctx.beginPath(); ctx.arc(0, 0, 4, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.5)'; ctx.beginPath(); ctx.arc(-1.2, -1.4, 1.4, 0, Math.PI * 2); ctx.fill();
    }
  }
  function plantSquash(p) {
    const squish = p.used ? 0.6 : 1;
    ctx.fillStyle = '#6fae3a'; ctx.beginPath(); ctx.ellipse(0, 8, 18 * squish, 12, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#4d8f28'; ctx.beginPath(); ctx.ellipse(-5, 7, 4, 8, 0.2, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#3a6b1f'; ctx.beginPath(); ctx.arc(-6, 4, 3, 0, Math.PI * 2); ctx.arc(6, 4, 3, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(-6, 3, 1.2, 0, Math.PI * 2); ctx.arc(6, 3, 1.2, 0, Math.PI * 2); ctx.fill();
  }
  function plantSpike() {
    ctx.fillStyle = '#44782c';
    for (let i = -2; i <= 2; i++) {
      ctx.beginPath(); ctx.moveTo(i * 8 - 4, 16); ctx.lineTo(i * 8, 1 + Math.abs(i) * 2); ctx.lineTo(i * 8 + 5, 16); ctx.closePath(); ctx.fill();
    }
    ctx.fillStyle = '#72b54a';
    for (let i = -2; i <= 2; i++) {
      ctx.beginPath(); ctx.moveTo(i * 8 - 1, 16); ctx.lineTo(i * 8, 4 + Math.abs(i) * 2); ctx.lineTo(i * 8 + 2, 16); ctx.closePath(); ctx.fill();
    }
  }
  function plantMelon(x, y, color) {
    ctx.fillStyle = '#3f8a2f'; ctx.fillRect(x - 3, y - 2, 6, 24);
    ctx.fillStyle = '#3d6b29'; ctx.beginPath(); ctx.ellipse(x + 12, y + 4, 9, 5, 0.4, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = color || '#3a9a3a'; ctx.beginPath(); ctx.arc(x, y - 10, 13, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,.18)'; ctx.beginPath(); ctx.arc(x + 8, y - 4, 8, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.20)'; ctx.beginPath(); ctx.ellipse(x - 4, y - 14, 5, 3, -0.5, 0, Math.PI * 2); ctx.fill();
  }
  function plantCactus(x, y, p) {
    if (p && p.melee) { plantSpike(x, y); return; }
    ctx.fillStyle = '#3f9a3a'; ctx.beginPath(); ctx.roundRect(x - 6, y - 14, 12, 30, 5); ctx.fill();
    ctx.fillStyle = '#2f7a28'; ctx.beginPath(); ctx.roundRect(x - 13, y - 5, 6, 11, 3); ctx.fill(); ctx.beginPath(); ctx.roundRect(x + 7, y - 9, 6, 14, 3); ctx.fill();
    ctx.fillStyle = '#ffe08a'; for (let i = 0; i < 5; i++) { ctx.beginPath(); ctx.arc(x - 4 + (i % 2) * 8, y - 10 + i * 5, 1, 0, Math.PI * 2); ctx.fill(); }
    ctx.fillStyle = '#3a2410'; ctx.beginPath(); ctx.arc(x - 3, y - 6, 1.6, 0, Math.PI * 2); ctx.arc(x + 3, y - 6, 1.6, 0, Math.PI * 2); ctx.fill();
  }
  function plantGatling(x, y) {
    ctx.fillStyle = '#343a3d'; ctx.beginPath(); ctx.roundRect(x + 4, y - 8, 23, 5, 2); ctx.fill();
    ctx.fillStyle = '#4f585e'; ctx.beginPath(); ctx.roundRect(x + 5, y - 15, 20, 4, 2); ctx.fill();
    plantPea(x - 4, y, '#378c2f');
    ctx.fillStyle = '#5a3b1b'; ctx.beginPath(); ctx.ellipse(x - 4, y - 18, 12, 4, 0, 0, Math.PI * 2); ctx.fill();
  }
  function plantPepper(x, y) {
    ctx.fillStyle = '#3f8a2f'; ctx.fillRect(x - 2, y - 17, 5, 7);
    ctx.fillStyle = '#e2482f';
    ctx.beginPath(); ctx.moveTo(x, y + 14); ctx.quadraticCurveTo(x - 13, y + 4, x - 4, y - 8); ctx.quadraticCurveTo(x + 4, y - 14, x + 7, y - 2); ctx.quadraticCurveTo(x + 9, y + 8, x, y + 14); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.25)'; ctx.beginPath(); ctx.ellipse(x - 2, y - 4, 2, 5, -0.3, 0, Math.PI * 2); ctx.fill();
  }
  function plantFirefly(x, y, anim) {
    const glow = 0.5 + 0.5 * Math.sin(anim * 3);
    ctx.fillStyle = '#3c8f45'; ctx.fillRect(x - 3, y + 8, 6, 23);
    ctx.fillStyle = '#4ca654'; ctx.beginPath(); ctx.ellipse(x - 10, y + 19, 11, 5, -0.45, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#3c8f45'; ctx.beginPath(); ctx.ellipse(x + 10, y + 15, 11, 5, 0.45, 0, Math.PI * 2); ctx.fill();
    const g = ctx.createRadialGradient(x, y - 5, 2, x, y - 5, 31);
    g.addColorStop(0, 'rgba(255,239,150,.48)'); g.addColorStop(0.5, 'rgba(170,255,205,.16)'); g.addColorStop(1, 'rgba(170,255,205,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y - 5, 31, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#6fd7a2';
    ctx.beginPath(); ctx.ellipse(x, y - 4, 15, 17, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#f7f1a4'; ctx.beginPath(); ctx.arc(x, y - 6, 8.5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff9d6'; ctx.beginPath(); ctx.arc(x - 2, y - 8, 4, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#264336'; ctx.beginPath(); ctx.arc(x - 4, y - 5, 1.6, 0, Math.PI * 2); ctx.arc(x + 4, y - 5, 1.6, 0, Math.PI * 2); ctx.fill();
    for (let i = 0; i < 3; i++) {
      const a = anim * 1.8 + i * 2.1;
      const fx = x + Math.cos(a) * (19 + i * 2), fy = y - 12 + Math.sin(a * 1.2) * 12;
      ctx.fillStyle = 'rgba(239,255,172,' + (0.45 + glow * 0.5) + ')';
      ctx.beginPath(); ctx.arc(fx, fy, 2 + (i === 0 ? glow : 0), 0, Math.PI * 2); ctx.fill();
    }
  }
  function drawHpBar(x, y, w, ratio) {
    ratio = Math.max(0, Math.min(1, ratio));
    ctx.fillStyle = 'rgba(8,18,14,.58)'; ctx.beginPath(); ctx.roundRect(x, y, w, 5, 2.5); ctx.fill();
    ctx.fillStyle = ratio > 0.5 ? '#78d759' : ratio > 0.25 ? '#ffbc3d' : '#ff5e57';
    if (ratio > 0.01) { ctx.beginPath(); ctx.roundRect(x, y, w * ratio, 5, 2.5); ctx.fill(); }
  }

  /* ============================ 投射物 ============================ */
  function drawPeas() {
    for (const p of state.peas || []) {
      const col = p.pea === 'fire' ? '#ff8a2a' : p.pea === 'ice' ? '#93dcf6' : p.pea === 'star' ? '#ffe681' : '#86dd62';
      if (p.pea === 'star') {
        ctx.save();
        const trail = ctx.createLinearGradient(p.x - (p.dir || 1) * 26, p.y, p.x, p.y);
        trail.addColorStop(0, 'rgba(255,230,130,0)'); trail.addColorStop(1, 'rgba(255,230,130,.55)');
        ctx.strokeStyle = trail; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(p.x - (p.dir || 1) * 28, p.y); ctx.lineTo(p.x, p.y); ctx.stroke();
        const g = ctx.createRadialGradient(p.x, p.y, 1, p.x, p.y, 17);
        g.addColorStop(0, 'rgba(255,247,190,.9)'); g.addColorStop(0.4, 'rgba(255,214,90,.35)'); g.addColorStop(1, 'rgba(255,214,90,0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.x, p.y, 17, 0, Math.PI * 2); ctx.fill();
        ctx.translate(p.x, p.y); ctx.rotate((state.time || 0) * 5);
        ctx.fillStyle = '#fff3a8'; ctx.beginPath();
        for (let i = 0; i < 8; i++) {
          const a = i * Math.PI / 4, r = i % 2 === 0 ? 9 : 3.6;
          ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
        }
        ctx.closePath(); ctx.fill();
        ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(0, 0, 2.6, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
        continue;
      }
      // 冰豆 / 火豆的微光尾迹
      if (p.pea === 'fire' || p.pea === 'ice') {
        ctx.save();
        ctx.fillStyle = p.pea === 'fire' ? 'rgba(255,140,50,.22)' : 'rgba(150,225,255,.24)';
        ctx.beginPath(); ctx.ellipse(p.x - (p.dir || 1) * 13, p.y, 19, 5, 0, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }
      ctx.fillStyle = col; ctx.beginPath(); ctx.arc(p.x, p.y, 7, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.45)'; ctx.beginPath(); ctx.arc(p.x - 2, p.y - 2, 3, 0, Math.PI * 2); ctx.fill();
    }
  }
  function drawMelons() {
    for (const m of state.melons || []) {
      let c1 = '#3e9b3e', c2 = '#246725';
      if (m.kind === 'kernelpult') { c1 = '#efb548'; c2 = '#9f6421'; }
      else if (m.kind === 'wintermelon') { c1 = '#86d4f2'; c2 = '#4c9fca'; }
      ctx.save();
      ctx.fillStyle = 'rgba(0,0,0,.16)'; ctx.beginPath(); ctx.ellipse(m.x, m.y + 20, 12, 4, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = c1; ctx.beginPath(); ctx.arc(m.x, m.y, 10, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = c2; ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.moveTo(m.x - 7, m.y); ctx.quadraticCurveTo(m.x, m.y - 4, m.x + 7, m.y); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(m.x, m.y - 8); ctx.quadraticCurveTo(m.x + 3, m.y, m.x, m.y + 8); ctx.stroke();
      if (m.kind === 'wintermelon') { ctx.fillStyle = 'rgba(230,250,255,.6)'; ctx.beginPath(); ctx.arc(m.x - 3, m.y - 4, 3, 0, Math.PI * 2); ctx.fill(); }
      ctx.restore();
    }
  }
  function drawShadowOrbs() {
    for (const s of state.shadows || []) {
      const y = s.row * CELL_H + CELL_H / 2 - 10;
      ctx.save();
      const trail = ctx.createLinearGradient(s.x + 26, y, s.x, y);
      trail.addColorStop(0, 'rgba(157,104,230,0)'); trail.addColorStop(1, 'rgba(157,104,230,.45)');
      ctx.strokeStyle = trail; ctx.lineWidth = 7; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(s.x + 28, y); ctx.lineTo(s.x, y); ctx.stroke();
      const g = ctx.createRadialGradient(s.x, y, 1, s.x, y, 16);
      g.addColorStop(0, 'rgba(244,222,255,.95)'); g.addColorStop(0.35, 'rgba(182,125,245,.65)'); g.addColorStop(1, 'rgba(120,70,200,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(s.x, y, 16, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#c99bfa'; ctx.beginPath(); ctx.arc(s.x, y, 5.5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(s.x - 1.5, y - 1.5, 2, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
  }
  function drawBossBalls() {
    for (const b of state.bossBalls || []) {
      const y = b.row * CELL_H + CELL_H / 2;
      ctx.save();
      const g = ctx.createRadialGradient(b.x, y, 2, b.x, y, 28);
      if (b.kind === 'fire') { g.addColorStop(0, 'rgba(255,225,120,.85)'); g.addColorStop(0.45, 'rgba(255,100,35,.40)'); g.addColorStop(1, 'rgba(255,100,35,0)'); }
      else { g.addColorStop(0, 'rgba(240,252,255,.9)'); g.addColorStop(0.45, 'rgba(130,205,255,.38)'); g.addColorStop(1, 'rgba(130,205,255,0)'); }
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(b.x, y, 28, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = b.kind === 'fire' ? '#ff5b1a' : '#9fd8f2'; ctx.beginPath(); ctx.arc(b.x, y, 15, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = b.kind === 'fire' ? '#ffe36c' : '#fff'; ctx.beginPath(); ctx.arc(b.x, y, 8, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
  }
  function drawHits() {
    for (const h of state.hits || []) {
      const t = Math.max(0, h.life / h.max), r = 5 * t + 2;
      ctx.save(); ctx.globalAlpha = t; ctx.fillStyle = h.color;
      ctx.beginPath(); ctx.arc(h.x, h.y, r, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = h.color; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(h.x - r - 3, h.y); ctx.lineTo(h.x + r + 3, h.y); ctx.moveTo(h.x, h.y - r - 3); ctx.lineTo(h.x, h.y + r + 3); ctx.stroke();
      ctx.restore();
    }
  }
  function drawBolts() {
    for (const b of state.bolts || []) {
      const t = Math.max(0, b.life / b.max), y = b.y;
      ctx.save(); ctx.globalAlpha = Math.min(1, t * 1.6);
      ctx.strokeStyle = 'rgba(255,235,140,.28)'; ctx.lineWidth = 9; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(b.fromX, y); ctx.lineTo(b.toX, y); ctx.stroke();
      ctx.strokeStyle = '#ffe88a'; ctx.lineWidth = 2.6; ctx.beginPath();
      const segs = 4, dx = (b.toX - b.fromX) / segs;
      ctx.moveTo(b.fromX, y);
      for (let i = 1; i < segs; i++) ctx.lineTo(b.fromX + dx * i + ((i % 2) ? 3 : -3), y + ((i % 2) ? -4 : 4));
      ctx.lineTo(b.toX, y); ctx.stroke();
      ctx.restore();
    }
  }
  function drawBooms() {
    for (const b of state.booms || []) {
      const t = 1 - Math.max(0, b.life / b.max), r = b.small ? 12 + t * 22 : 14 + t * 46;
      const fade = Math.max(0, b.life / b.max);
      const color = b.color || '#ff9b45';
      ctx.save(); ctx.globalAlpha = fade * 0.24; ctx.fillStyle = color;
      ctx.beginPath(); ctx.arc(b.x, b.y, r, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = fade; ctx.strokeStyle = color; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(b.x, b.y, r, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = '#fff0ae'; ctx.beginPath(); ctx.arc(b.x, b.y, 8 * (1 - t), 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
  }

  /* ============================ 僵尸绘制 ============================ */
  function drawZombies() {
    for (const z of state.zombies || []) {
      const baseY = z.row * CELL_H + CELL_H;
      const cy = baseY - (z.flying ? 22 : 0);
      // 地面阴影
      ctx.save();
      ctx.fillStyle = 'rgba(5,16,14,.24)';
      ctx.beginPath(); ctx.ellipse(z.x, baseY - 3, 19 * z.scale, 5.5 * z.scale, 0, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
      const sway = Math.sin(z.walk || 0) * 4;
      ctx.save(); ctx.translate(z.x, cy); ctx.scale(z.scale, z.scale);
      if (z.isBoss) drawBossBody(z);
      else if (z.underground) drawMinerUnder(z);
      else drawNormalZombie(z, sway);
      ctx.restore();
      if (z.isBoss) {
        ctx.fillStyle = 'rgba(6,12,12,.62)'; ctx.beginPath(); ctx.roundRect(z.x - 55, z.row * CELL_H + 4, 110, 9, 4); ctx.fill();
        ctx.fillStyle = '#ff6d6b'; ctx.beginPath(); ctx.roundRect(z.x - 55, z.row * CELL_H + 4, 110 * Math.max(0, z.hp / z.maxHp), 9, 4); ctx.fill();
        ctx.fillStyle = '#fff'; ctx.font = 'bold 11px "Microsoft YaHei",sans-serif'; ctx.textAlign = 'center';
        ctx.fillText('僵王博士', z.x, z.row * CELL_H + 25);
      } else {
        drawHpBar(z.x - 18, z.row * CELL_H + 5, 36, z.hp / z.maxHp);
      }
      if (z.slowUntil > state.time) {
        // 冰冻的小冰晶标记
        ctx.fillStyle = 'rgba(181,233,255,.85)'; ctx.font = '12px sans-serif'; ctx.textAlign = 'center';
        ctx.fillText('❄', z.x + 20, z.row * CELL_H + 19);
      }
    }
  }
  function drawNormalZombie(z, sway) {
    if (z.type === 'cone') {
      ctx.fillStyle = '#e88a2a';
      ctx.beginPath(); ctx.moveTo(0, -84); ctx.lineTo(-11, -64); ctx.lineTo(11, -64); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.fillRect(-7, -72, 14, 4);
    } else if (z.type === 'bucket') {
      ctx.fillStyle = '#7d8a8f'; ctx.beginPath(); ctx.roundRect(-13, -78, 26, 20, 3); ctx.fill();
      ctx.fillStyle = '#5d6a6f'; ctx.fillRect(-13, -60, 26, 4);
      ctx.fillStyle = 'rgba(255,255,255,.22)'; ctx.fillRect(-9, -75, 4, 13);
    } else if (z.type === 'football') {
      ctx.fillStyle = '#4a5a8a'; ctx.beginPath(); ctx.arc(0, -70, 14, Math.PI, 0); ctx.fill();
      ctx.fillStyle = '#333'; ctx.fillRect(-13, -68, 26, 5);
    } else if (z.type === 'miner') {
      ctx.fillStyle = '#e8c82a'; ctx.beginPath(); ctx.arc(0, -68, 13, Math.PI, 0); ctx.fill();
      ctx.fillRect(-13, -68, 26, 4);
      ctx.fillStyle = '#fff'; ctx.fillRect(-3, -78, 6, 5);
      ctx.strokeStyle = '#8a6a3a'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(16, -50); ctx.lineTo(28, -66); ctx.stroke();
    } else if (z.type === 'pole' && z.pole !== false) {
      ctx.strokeStyle = '#b8863a'; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.moveTo(18, -20); ctx.lineTo(30, -76); ctx.stroke();
    } else if (z.type === 'ladder' && z.ladder !== false) {
      ctx.strokeStyle = '#c8a25a'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(16, -18); ctx.lineTo(28, -74); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(24, -16); ctx.lineTo(36, -72); ctx.stroke();
      ctx.lineWidth = 2;
      for (let i = 0; i < 4; i++) { const t = i / 3, yy = -18 + t * (-54), x1 = 16 + t * 12, x2 = 24 + t * 12; ctx.beginPath(); ctx.moveTo(x1, yy); ctx.lineTo(x2, yy); ctx.stroke(); }
    } else if (z.type === 'imp') {
      ctx.fillStyle = '#7a8a5a';
      ctx.beginPath(); ctx.moveTo(-10, -70); ctx.lineTo(-17, -81); ctx.lineTo(-5, -72); ctx.fill();
      ctx.beginPath(); ctx.moveTo(10, -70); ctx.lineTo(17, -81); ctx.lineTo(5, -72); ctx.fill();
    } else if (z.type === 'runner') {
      ctx.fillStyle = '#c83a2a'; ctx.fillRect(-11, -76, 22, 6);
    } else if (z.type === 'shield') {
      ctx.fillStyle = '#8a96a0'; ctx.beginPath(); ctx.roundRect(-20, -50, 11, 32, 3); ctx.fill();
      ctx.fillStyle = '#6a7680'; ctx.fillRect(-20, -50, 11, 6);
      ctx.fillStyle = '#c0ccd2'; ctx.beginPath(); ctx.arc(-14.5, -35, 3, 0, Math.PI * 2); ctx.fill();
    } else if (z.type === 'pharaoh') {
      ctx.fillStyle = '#e8c84a'; ctx.beginPath(); ctx.arc(0, -70, 13, Math.PI, 0); ctx.fill();
      ctx.fillStyle = '#2a6a9a'; ctx.fillRect(-13, -70, 26, 5);
    } else if (z.type === 'balloon') {
      ctx.strokeStyle = '#ddd'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(0, -70); ctx.lineTo(0, -92); ctx.stroke();
      ctx.fillStyle = '#e85a6a'; ctx.beginPath(); ctx.ellipse(0, -103, 12, 15, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.6)'; ctx.beginPath(); ctx.ellipse(-4, -107, 4, 5, 0, 0, Math.PI * 2); ctx.fill();
    } else if (z.type === 'joker') {
      ctx.fillStyle = '#e2482f'; ctx.beginPath(); ctx.moveTo(-9, -72); ctx.lineTo(0, -96); ctx.lineTo(9, -72); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#ffd94a'; ctx.fillRect(-3, -86, 6, 4);
      ctx.fillStyle = '#ffd94a'; ctx.beginPath(); ctx.arc(-6, -46, 2.5, 0, Math.PI * 2); ctx.arc(6, -40, 2.5, 0, Math.PI * 2); ctx.fill();
    } else if (z.type === 'mage') {
      // 星蚀术士：深紫尖帽与悬浮法球
      ctx.fillStyle = '#42305f'; ctx.beginPath(); ctx.moveTo(-12, -70); ctx.lineTo(0, -98); ctx.lineTo(13, -70); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#b591ff'; ctx.beginPath(); ctx.arc(0, -76, 3.2, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#5d4287'; ctx.fillRect(-12, -69, 26, 5);
      ctx.strokeStyle = '#cdb0ff'; ctx.lineWidth = 2;
      const orb = Math.sin((z.walk || 0) * 0.7) * 2;
      ctx.beginPath(); ctx.arc(-22, -42 + orb, 6.5, 0, Math.PI * 2); ctx.fillStyle = 'rgba(196,155,255,.35)'; ctx.fill();
      ctx.fillStyle = '#d9bcff'; ctx.beginPath(); ctx.arc(-22, -42 + orb, 3.2, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = '#4a5a3a';
    ctx.fillRect(-10, -28, 8, 28 + sway * 0.3); ctx.fillRect(2, -28, 8, 28 - sway * 0.3);
    ctx.fillStyle = '#5b6b8a'; ctx.fillRect(-12, -52, 24, 26);
    ctx.strokeStyle = '#9aa87a'; ctx.lineWidth = 5;
    ctx.beginPath(); ctx.moveTo(-8, -48); ctx.lineTo(-24, -44 + sway * 0.3); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(8, -48); ctx.lineTo(22, -46 - sway * 0.3); ctx.stroke();
    ctx.fillStyle = '#9aa87a'; ctx.beginPath(); ctx.arc(0, -62, 13, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(-4, -64, 3, 0, Math.PI * 2); ctx.arc(4, -64, 3, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#222'; ctx.beginPath(); ctx.arc(-4, -64, 1.4, 0, Math.PI * 2); ctx.arc(4, -64, 1.4, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#3a4a2a'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(-5, -55); ctx.lineTo(5, -55); ctx.stroke();
    if (z.slowUntil > state.time) {
      ctx.fillStyle = 'rgba(160,220,255,.36)'; ctx.beginPath(); ctx.arc(0, -62, 14, 0, Math.PI * 2); ctx.fill();
    }
  }
  function drawMinerUnder() {
    ctx.fillStyle = '#7a5230'; ctx.beginPath(); ctx.ellipse(0, 0, 26, 10, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#8a5f38'; ctx.beginPath(); ctx.ellipse(-6, -3, 14, 7, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#9aa87a'; ctx.beginPath(); ctx.arc(0, -8, 10, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#e8c82a'; ctx.beginPath(); ctx.arc(0, -13, 10, Math.PI, 0); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.fillRect(-2, -18, 4, 4);
  }
  function drawBossBody(z) {
    // 暗紫色能量光晕
    const g = ctx.createRadialGradient(0, -48, 6, 0, -48, 54);
    g.addColorStop(0, 'rgba(198,120,255,.25)'); g.addColorStop(1, 'rgba(198,120,255,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, -48, 54, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#6b4a8a'; ctx.beginPath(); ctx.roundRect(-34, -70, 68, 44, 8); ctx.fill();
    ctx.fillStyle = '#543a6e'; ctx.fillRect(-34, -30, 14, 30); ctx.fillRect(20, -30, 14, 30);
    ctx.fillStyle = '#ff5b3a'; ctx.beginPath(); ctx.arc(0, -48, 8, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ffe3a0'; ctx.beginPath(); ctx.arc(-2, -50, 3.2, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#9aa87a'; ctx.beginPath(); ctx.arc(0, -86, 14, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.fillRect(-13, -96, 26, 8);
    ctx.strokeStyle = '#222'; ctx.lineWidth = 1.5;
    ctx.strokeRect(-10, -89, 8, 6); ctx.strokeRect(2, -89, 8, 6);
    ctx.fillStyle = '#e2b637'; ctx.beginPath(); ctx.moveTo(-11, -96); ctx.lineTo(-16, -108); ctx.lineTo(-5, -100); ctx.lineTo(0, -112); ctx.lineTo(5, -100); ctx.lineTo(16, -108); ctx.lineTo(11, -96); ctx.closePath(); ctx.fill();
    const swing = Math.sin((z.walk || 0) * 0.5) * 0.2;
    ctx.save(); ctx.translate(30, -60); ctx.rotate(-0.5 + swing);
    ctx.fillStyle = '#7d8a8f'; ctx.fillRect(0, -4, 34, 8);
    ctx.beginPath(); ctx.moveTo(34, -12); ctx.lineTo(50, 0); ctx.lineTo(34, 12); ctx.closePath(); ctx.fill();
    ctx.restore();
  }

  /* ============================ 小推车 / 对话 ============================ */
  function drawCarts() {
    for (const c of state.carts || []) {
      if (c.used) continue;
      const y = c.row * CELL_H + CELL_H - 18;
      ctx.save(); ctx.translate(c.x, y);
      if (c.active) {
        ctx.strokeStyle = 'rgba(255,246,200,.6)'; ctx.lineWidth = 2;
        for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.moveTo(-28 - i * 9, -12 + i * 7); ctx.lineTo(-14, -12 + i * 7); ctx.stroke(); }
      }
      ctx.fillStyle = '#d94a3a'; ctx.beginPath(); ctx.roundRect(-16, -14, 32, 16, 4); ctx.fill();
      ctx.fillStyle = '#f2b13a'; ctx.fillRect(-16, -18, 32, 6);
      ctx.fillStyle = '#333'; ctx.beginPath(); ctx.arc(-9, 4, 6, 0, Math.PI * 2); ctx.arc(9, 4, 6, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#b7c0c5'; ctx.beginPath(); ctx.arc(-9, 4, 2.5, 0, Math.PI * 2); ctx.arc(9, 4, 2.5, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
  }

  function wrapText(text, maxW) {
    const lines = []; let cur = '';
    for (const ch of text) {
      if (cur && ctx.measureText(cur + ch).width > maxW) { lines.push(cur); cur = ch; }
      else cur += ch;
    }
    if (cur) lines.push(cur);
    return lines;
  }
  function drawDialogue() {
    const d = state.dialogue;
    if (!d || !d.active || !d.queue || !d.queue.length) return;
    const cur = d.queue[d.idx]; if (!cur) return;
    const isBoss = cur.sp === 'boss';
    const name = isBoss ? '僵王博士' : '园丁';
    const pad = 14, lineH = 19, nameH = 17, maxW = 266;
    ctx.save();
    ctx.font = '15px "Microsoft YaHei","PingFang SC",sans-serif';
    const lines = wrapText(cur.text, maxW);
    ctx.font = 'bold 13px "Microsoft YaHei",sans-serif';
    const nameW = ctx.measureText(name).width;
    ctx.font = '15px "Microsoft YaHei",sans-serif';
    let textW = 0; for (const ln of lines) textW = Math.max(textW, ctx.measureText(ln).width);
    const boxW = Math.min(336, Math.max(188, Math.max(nameW, textW) + pad * 2));
    const boxH = pad * 2 + nameH + lines.length * lineH - 4;
    const x = isBoss ? CW - boxW - 16 : 96;
    const y = 58;
    ctx.beginPath(); ctx.roundRect(x, y, boxW, boxH, 13);
    ctx.fillStyle = isBoss ? 'rgba(44,34,62,.95)' : 'rgba(25,66,42,.95)'; ctx.fill();
    ctx.strokeStyle = isBoss ? 'rgba(255,170,236,.35)' : 'rgba(198,255,180,.32)'; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.fillStyle = isBoss ? '#f0b6e8' : '#ffe9a8';
    ctx.font = 'bold 13px "Microsoft YaHei",sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(name, x + pad, y + pad + nameH);
    ctx.fillStyle = '#fff'; ctx.font = '15px "Microsoft YaHei",sans-serif';
    lines.forEach((ln, i) => ctx.fillText(ln, x + pad, y + pad + nameH + 8 + i * lineH));
    ctx.restore();
  }

  window.GardenRenderer = {
    draw,
    // 供切换角色/选卡时做瞄准预览或未来扩展使用
    version: 2
  };
})();
