'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../shared/engine.js');

function stepFor(state, seconds, dt = 0.05) {
  const n = Math.ceil(seconds / dt - 1e-9);
  for (let i = 0; i < n && !state.over; i++) E.step(state, dt);
  return state;
}
function addTestZombie(state, type, row, x) {
  const def = E.ZOMBIE_DEF[type] || E.ZOMBIE_DEF.normal;
  const z = {
    id: state.nextId++, type, row, x, hp: def.hp, maxHp: def.hp, speed: def.speed || 10,
    eat: def.eat || 12, eatCd: 0, scale: 1, isBoss: false, walk: 0, slowUntil: 0, moving: true,
    underground: type === 'miner', pole: type === 'pole', ladder: type === 'ladder',
    flying: type === 'balloon', joker: type === 'joker', exploded: false, castCd: 0
  };
  state.zombies.push(z);
  return z;
}

test('联机开局：回合月相、地图轮换、双方各两份祝福', () => {
  const s1 = E.createState({ mode: 'online', round: 1, baseMap: 0, seed: 11 });
  assert.equal(s1.ruleId, 'newmoon');
  assert.equal(s1.mapIndex, 0);
  assert.equal(s1.buffs.plant.length, 2);
  assert.equal(s1.buffs.zombie.length, 2);
  assert.equal(new Set(s1.buffs.plant.map(b => b.id)).size, 2);
  assert.equal(s1.spawnQueue, 0);
  assert.equal(s1.sun, 100 + (s1.buffs.plant.some(b => b.id === 'sunny') ? 25 : 0));
  assert.equal(s1.zSun, 100);

  const s2 = E.createState({ mode: 'online', round: 2, baseMap: 0, seed: 12 });
  assert.equal(s2.ruleId, 'fullmoon');
  assert.equal(s2.mapIndex, 1);
  assert.equal(E.MAPS[s2.mapIndex].id, 'dunes');
  assert.equal(s2.sun, 125 + (s2.buffs.plant.some(b => b.id === 'sunny') ? 25 : 0));
  assert.equal(s2.zSun, 125);
  assert.equal(s2.mod.sunFallMul, 0.75);
  assert.equal(s2.mod.zSunIntervalMul, 0.75);

  const s3 = E.createState({ mode: 'online', round: 3, baseMap: 0, seed: 13 });
  assert.equal(s3.ruleId, 'bloodmoon');
  assert.equal(s3.mapIndex, 2);
  assert.equal(E.MAPS[s3.mapIndex].id, 'moon');
  assert.ok(Math.abs(s3.mod.dmgMul - 1.12 * (s3.buffs.plant.some(b => b.id === 'power') ? 1.2 : 1)) < 1e-9);
  assert.ok(Math.abs(s3.mod.speedMul - 1.10 * (s3.buffs.zombie.some(b => b.id === 'swift') ? 1.15 : 1)) < 1e-9);

  const solo = E.createState({ mode: 'solo', mapIndex: 2, seed: 1 });
  assert.equal(solo.ruleId, 'newmoon');
  assert.equal(solo.mapIndex, 2);
  assert.equal(solo.buffs.plant.length, 0);
  assert.equal(solo.spawnQueue, 5);
  assert.equal(solo.aiEnabled, false);
});

test('种植校验：扣费、占位、左列禁区、冷却与恢复', () => {
  const s = E.createState({ mode: 'online', seed: 21 });
  const startSun = s.sun;
  assert.equal(E.plantAt(s, 'sunflower', 2, 1).ok, true);
  assert.equal(s.sun, startSun - 50);
  assert.equal(s.plants.length, 1);
  assert.equal(s.stats.plantsPlaced, 1);
  assert.ok(s.plantCds.sunflower >= 1);

  // 冷却优先于其他校验，同一张卡在冷却中不能再次种植
  assert.equal(E.plantAt(s, 'sunflower', 2, 2).code, 'COOLDOWN');
  delete s.plantCds.sunflower;
  assert.equal(E.plantAt(s, 'sunflower', 2, 1).code, 'OCCUPIED');
  assert.equal(E.plantAt(s, 'sunflower', 2, 0).code, 'COL_ZERO');
  assert.equal(E.plantAt(s, 'sunflower', 9, 1).code, 'OUT_OF_BOUNDS');
  assert.equal(E.plantAt(s, 'tallnut', 2, 2).code, 'INVALID_TYPE');
  assert.equal(E.plantAt(s, 'not-a-plant', 2, 2).code, 'INVALID_TYPE');
  s.sun = 10;
  assert.equal(E.plantAt(s, 'peashooter', 3, 2).code, 'NO_SUN');

  s.sun = 500;
  const cd = E.getPlantCooldown(s);
  const before = s.plantCds.sunflower;
  stepFor(s, before + 0.05);
  assert.equal(s.plantCds.sunflower, undefined);
  assert.equal(E.plantAt(s, 'sunflower', 2, 2).ok, true);
  assert.ok(s.plantCds.sunflower >= 1);
  assert.ok(cd >= 1 && cd <= 5);
});

test('铲子返还、相邻坚果合成高坚果', () => {
  const s = E.createState({ mode: 'online', seed: 22 });
  s.sun = 500;
  assert.equal(E.plantAt(s, 'wallnut', 1, 3).ok, true);
  delete s.plantCds.wallnut;
  assert.equal(E.plantAt(s, 'wallnut', 1, 4).ok, true);
  const tall = s.plants.find(p => p.type === 'tallnut');
  assert.ok(tall, '相邻两个普通坚果应合成高坚果');
  assert.equal(s.plants.filter(p => p.type === 'tallnut').length, 1);
  assert.ok(tall.maxHp >= 1200);
  assert.equal(s.plants.filter(p => p.type === 'wallnut').length, 0);

  const before = s.sun;
  const res = E.shovelAt(s, 1, tall.col);
  assert.equal(res.ok, true);
  assert.ok(res.refund >= 0);
  assert.equal(s.plants.length, 0);
  assert.equal(s.sun, before + res.refund);
  assert.equal(E.shovelAt(s, 1, tall.col).code, 'NO_PLANT');
});

test('收集阳光：按 ID 只结算一次，并受 500 上限约束', () => {
  const s = E.createState({ mode: 'online', seed: 23 });
  s.sun = 100;
  s.suns.push({ id: 9001, x: 200, y: 200, vy: 0, value: 25, life: 10 });
  const r1 = E.collectSun(s, 9001);
  assert.deepEqual(r1, { ok: true, value: 25 });
  assert.equal(s.sun, 125);
  assert.equal(s.stats.sunCollected, 25);
  assert.equal(E.collectSun(s, 9001).code, 'SUN_GONE');

  s.sun = 490;
  s.suns.push({ id: 9002, x: 210, y: 210, vy: 0, value: 25, life: 10 });
  const r2 = E.collectSun(s, 9002);
  assert.equal(r2.value, 10);
  assert.equal(s.sun, 500);
  assert.equal(E.collectSun(s, 123456).code, 'SUN_GONE');
});

test('部署僵尸：扣除脑力、行上限 5、非法阵营与范围校验', () => {
  const s = E.createState({ mode: 'online', seed: 24 });
  s.zSun = 500;
  assert.equal(E.deployZombie(s, 'normal', 0).ok, true);
  assert.equal(s.zSun, 450);
  assert.equal(s.stats.brainsSpent, 50);
  assert.equal(s.stats.zombiesDeployed, 1);
  assert.equal(E.deployZombie(s, 'unknown', 0).code, 'INVALID_TYPE');
  assert.equal(E.deployZombie(s, 'normal', -1).code, 'OUT_OF_BOUNDS');
  assert.equal(E.deployZombie(s, 'normal', 5).code, 'OUT_OF_BOUNDS');

  // 同一行容量为 5（Boss 不占普通名额，这里不涉及）
  s.zSun = 500;
  for (let i = 0; i < 4; i++) assert.equal(E.deployZombie(s, 'normal', 0).ok, true);
  assert.equal(E.rowZombieCount(s, 0), 5);
  assert.equal(E.deployZombie(s, 'normal', 0).code, 'ROW_FULL');
  assert.equal(s.zSun, 300, '失败的操作不应扣脑力');

  s.zSun = 49;
  assert.equal(E.deployZombie(s, 'normal', 1).code, 'NO_BRAINS');
});

test('脑力恢复：按 8 秒 × 月相倍率，并获得祝福加成', () => {
  const s = E.createState({ mode: 'online', round: 2, seed: 25 });
  s.zSun = 100; s.zSunTimer = 0;
  s.plantCds = {};
  // 清空可能干扰的祝福，仅保留测试需要的月相系数
  s.mod.zSunBonus = 5;
  const interval = 8 * s.mod.zSunIntervalMul;
  assert.equal(interval, 6);
  let guard = 0;
  while (s.zSun === 100 && guard++ < 400) E.step(s, 0.05);
  assert.equal(s.zSun, 120);
  assert.ok(s.time >= interval - 1e-9 && s.time < interval + 0.06);
});

test('确定性：相同种子与相同操作得到逐字节相同的状态', () => {
  const a = E.createState({ mode: 'solo', seed: 0x12345678 });
  const b = E.createState({ mode: 'solo', seed: 0x12345678 });
  a.aiEnabled = true; b.aiEnabled = true;
  for (let i = 0; i < 600; i++) { E.step(a, 0.05); E.step(b, 0.05); }
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  assert.ok(a.zombies.length + a.stats.zombiesDefeated > 0);
  assert.ok(a.plants.length > 0);
});

test('单机波次：自动出怪、清场后推进、无尽第 10 波与第 20 波召唤僵王', () => {
  const s = E.createState({ mode: 'solo', seed: 31 });
  stepFor(s, 3.4);
  assert.ok(s.zombies.length >= 1, '开局 1.5 秒后应开始出怪');
  assert.ok(s.wave === 1);

  // 直接模拟清场来验证推进规则
  s.plants = [];
  s.spawnQueue = 0; s.zombies = [];
  E.step(s, 0.05);
  assert.equal(s.wave, 2);
  assert.ok(s.spawnQueue >= 8);

  const e = E.createState({ mode: 'endless', seed: 32 });
  e.plants = []; e.zombies = []; e.spawnQueue = 0; e.wave = 9;
  E.step(e, 0.05);
  assert.equal(e.wave, 10);
  assert.equal(e.bossSpawned, true);
  assert.ok(e.zombies.some(z => z.isBoss));
  assert.equal(e.spawnQueue, 0);

  // 无尽模式击倒僵王后继续游戏，不会结束
  e.zombies.find(z => z.isBoss).hp = 0;
  E.step(e, 0.05);
  assert.equal(e.over, false);
  assert.equal(e.bossSpawned, false);
  E.step(e, 0.05);
  assert.equal(e.wave, 11);
});

test('联机僵王：未解锁不能召唤，吃掉 10 株后解锁，登场清场且只能一次', () => {
  const locked = E.createState({ mode: 'online', seed: 41 });
  locked.zSun = 500;
  assert.equal(E.spawnBoss(locked).code, 'BOSS_LOCKED');

  const s = E.createState({ mode: 'online', seed: 42 });
  s.zSun = 500; s.sun = 500;
  assert.equal(E.plantAt(s, 'sunflower', 2, 1).ok, true);
  delete s.plantCds.sunflower;
  assert.equal(E.plantAt(s, 'sunflower', 4, 1).ok, true);
  delete s.plantCds.wallnut;
  assert.equal(E.plantAt(s, 'wallnut', 3, 3).ok, true);
  const target = s.plants.find(p => p.row === 2);
  target.hp = 1;
  s.plantsEaten = 9;
  s.zombieScore = 0;
  s.bossUnlocked = false;
  const z = addTestZombie(s, 'normal', 2, 136);
  z.hp = 1000; z.maxHp = 1000;
  E.step(s, 0.05);
  assert.equal(s.plantsEaten, 10);
  assert.ok(s.zombieScore >= 100);
  assert.equal(s.bossUnlocked, true);
  assert.equal(s.bossSpawned, false);

  const res = E.spawnBoss(s);
  assert.equal(res.ok, true);
  assert.equal(s.bossSpawned, true);
  assert.equal(s.plants.length, 0, '僵王出场应清空植物');
  assert.equal(s.peas.length, 0);
  const boss = s.zombies.find(z => z.isBoss);
  assert.ok(boss);
  assert.equal(boss.hp, 850);
  assert.equal(boss.row, 2);
  assert.equal(E.spawnBoss(s).code, 'BOSS_ALREADY');
});

test('僵王换道：20 秒冷却与边界校验', () => {
  const s = E.createState({ mode: 'online', seed: 43 });
  s.bossUnlocked = true;
  E.spawnBoss(s);
  const boss = s.zombies.find(z => z.isBoss);
  assert.equal(boss.row, 2);
  assert.equal(E.bossMove(s, -1).ok, true);
  assert.equal(boss.row, 1);
  assert.equal(s.bossMoveCd, 20);
  assert.equal(E.bossMove(s, -1).code, 'BOSS_CD');
  s.bossMoveCd = 0;
  assert.equal(E.bossMove(s, -1).ok, true);
  assert.equal(boss.row, 0);
  s.bossMoveCd = 0;
  assert.equal(E.bossMove(s, -1).code, 'BOSS_EDGE');
  s.bossMoveCd = 0;
  assert.equal(E.bossMove(s, 1).ok, true);
  assert.equal(boss.row, 1);
  boss.hp = 0; s.zombies = s.zombies.filter(z => z.hp > 0);
  assert.equal(E.bossMove(s, 1).code, 'BOSS_DEAD');
});

test('房屋突破与小推车：推车救场一次，第二次破防则僵尸获胜', () => {
  const s = E.createState({ mode: 'online', seed: 51 });
  s.zSun = 500;
  assert.equal(E.deployZombie(s, 'normal', 0).ok, true);
  const z = s.zombies[0];
  z.x = 28;
  E.step(s, 0.05);
  assert.equal(s.carts[0].active, true);
  assert.equal(s.over, false);
  stepFor(s, 0.6);
  assert.equal(s.over, false);
  assert.equal(s.carts[0].active, true);
  stepFor(s, 2.8);
  assert.equal(s.over, false);
  assert.equal(s.carts[0].used, true);
  assert.ok(s.stats.zombiesDefeated >= 1);

  s.zSun = 500;
  assert.equal(E.deployZombie(s, 'runner', 0).ok, true);
  const z2 = s.zombies.find(x => x.row === 0 && x.hp > 0);
  z2.x = 28;
  E.step(s, 0.05);
  assert.ok(s.over || z2.x >= 25, '推车已用，应触发破防或继续逼近');
  stepFor(s, 0.3);
  assert.equal(s.over, true);
  assert.equal(s.winner, 'zombie');
  assert.equal(s.endReason, 'house');
});

test('梯子与撑杆越过植物：落在植物左侧、不啃目标，梯子只对坚果生效', () => {
  for (const [type, plantType, flag] of [
    ['ladder', 'wallnut', 'ladder'],
    ['ladder', 'tallnut', 'ladder'],
    ['pole', 'peashooter', 'pole']
  ]) {
    const s = E.createState({ mode: 'online', round: 1, seed: 71 });
    s.sun = 500; s.plants = []; s.zombies = [];
    assert.equal(E.plantAt(s, plantType === 'tallnut' ? 'wallnut' : plantType, 2, 4).ok, true);
    const plant = s.plants.find(p => p.row === 2 && p.col === 4);
    if (plantType === 'tallnut') { plant.type = 'tallnut'; plant.maxHp = 1200; plant.hp = 1200; }
    const hp = plant.hp;
    const z = addTestZombie(s, type, 2, 4 * E.CELL_W + 2);
    E.step(s, 0.05);
    assert.equal(z[flag], false, `${type} 应消耗一次翻越能力`);
    assert.equal(plant.hp, hp, `${type} 越过时不应啃食目标植物`);
    assert.ok(z.x < 4 * E.CELL_W, `${type} 应落在植物左侧`);
    assert.ok(z.x > 3 * E.CELL_W, `${type} 应只越过当前植物`);
    stepFor(s, 0.4);
    assert.equal(plant.hp, hp, `${type} 越过之后不应回头啃同一株植物`);
  }

  // 设计约定：梯子只对坚果/高坚果生效，遇到普通植物仍按普通僵尸处理
  const s = E.createState({ mode: 'online', round: 1, seed: 72 });
  s.sun = 500; s.plants = []; s.zombies = [];
  assert.equal(E.plantAt(s, 'sunflower', 2, 4).ok, true);
  const sun = s.plants.find(p => p.row === 2 && p.col === 4);
  const hp = sun.hp;
  const z = addTestZombie(s, 'ladder', 2, 4 * E.CELL_W + 2);
  E.step(s, 0.05);
  assert.equal(z.ladder, true, '梯子不应被普通植物消耗');
  assert.ok(sun.hp < hp, '梯子僵尸遇到普通植物应正常啃食');
});

test('萤火兰星火弹：命中后连锁弹射，至多 3 个目标且后段衰减', () => {
  const s = E.createState({ mode: 'online', round: 1, seed: 61 });
  s.plants = [];
  const zs = [addTestZombie(s, 'normal', 2, 110), addTestZombie(s, 'normal', 2, 170), addTestZombie(s, 'normal', 2, 230), addTestZombie(s, 'normal', 2, 260)];
  for (const z of zs) { z.speed = 0; z.eat = 0; }
  s.peas.push({ id: 77, row: 2, x: 100, y: 2 * E.CELL_H + E.CELL_H / 2 - 10, dmg: 26, pea: 'star', dir: 1, chain: 3 });
  E.step(s, 0.05);
  assert.equal(zs[0].hp, 74);
  assert.ok(Math.abs(zs[1].hp - (100 - 26 * 0.65)) < 1e-6);
  assert.ok(Math.abs(zs[2].hp - (100 - 26 * 0.65 * 0.65)) < 1e-6);
  assert.equal(zs[3].hp, 100, '第 4 个目标不应被弹射');
  assert.equal(s.peas.length, 0);
  assert.equal(s.bolts.length, 2);
});

test('星蚀术士：暗影弹越过距离命中同行植物，击杀计入积分', () => {
  const s = E.createState({ mode: 'online', round: 1, seed: 62 });
  s.sun = 500; s.zSun = 500;
  assert.equal(E.plantAt(s, 'sunflower', 2, 3).ok, true);
  assert.equal(E.deployZombie(s, 'mage', 2).ok, true);
  const plant = s.plants[0];
  const mage = s.zombies[0];
  mage.x = 700; mage.castCd = 0.01; mage.speed = 0;
  const baseHp = plant.maxHp;
  E.step(s, 0.05);
  assert.equal(s.shadows.length, 1);
  stepFor(s, 3.0);
  assert.equal(s.plants.length, 1);
  assert.ok(plant.hp < baseHp, '暗影弹应削减植物生命');
  assert.equal(s.stats.plantsLost, 0);

  plant.hp = 5;
  mage.castCd = 0.01;
  stepFor(s, 4.0);
  assert.equal(s.plants.length, 0);
  assert.equal(s.stats.plantsLost, 1);
  assert.equal(s.plantsEaten, 1);
  assert.ok(s.zombieScore >= 10);
});

test('新单位与全部植物/僵尸数据完整，图鉴信息齐全', () => {
  assert.ok(E.PLANT_DEF.firefly && E.PLANT_DEF.firefly.chain === 3);
  assert.ok(E.ZOMBIE_DEF.mage && E.ZOMBIE_DEF.mage.castDmg === 32);
  for (const [type] of E.CARD_ORDER) {
    assert.equal(typeof E.PLANT_LABELS[type], 'string', type);
    assert.equal(typeof E.PLANT_INFO[type], 'string', type);
    if (type !== 'shovel') {
      assert.ok(E.PLANT_DEF[type], type);
      assert.ok(E.PLANT_DEF[type].cost > 0, type);
    }
  }
  for (const [type] of E.ZCARD_ORDER) {
    assert.ok(E.ZOMBIE_DEF[type], type);
    assert.equal(typeof E.ZOMBIE_LABELS[type], 'string', type);
    assert.equal(typeof E.ZOMBIE_INFO[type], 'string', type);
  }
  assert.equal(E.CARD_ORDER.length, 23);
  assert.equal(E.ZCARD_ORDER.length, 14);
  assert.ok(E.CHAT_PRESETS.length >= 4);
  assert.ok(E.EMOJIS.includes('😎'));
});

test('联机 75 秒：双方获得第三份月相祝福', () => {
  const s = E.createState({ mode: 'online', round: 1, seed: 71 });
  assert.equal(s.buffs.plant.length, 2);
  stepFor(s, 74.5);
  assert.equal(s.buffRefilled, false);
  assert.equal(s.buffs.plant.length, 2);
  stepFor(s, 1.0);
  assert.equal(s.buffRefilled, true);
  assert.equal(s.buffs.plant.length, 3);
  assert.equal(s.buffs.zombie.length, 3);
  assert.equal(new Set(s.buffs.plant.map(b => b.id)).size, 3);
});

test('表情与喊话数据校验；无效操作不会污染状态', () => {
  const s = E.createState({ mode: 'online', seed: 81 });
  assert.equal(E.addEmote(s, 'plant', '😎').ok, true);
  assert.equal(E.addEmote(s, 'zombie', '🔥').ok, true);
  assert.equal(E.addEmote(s, 'plant', '<script>').code, 'INVALID_EMOJI');
  assert.equal(s.emotes.length, 2);
  assert.equal(s.emotes[0].side, 'plant');
  assert.ok(s.emotes[0].x < s.emotes[1].x);
  stepFor(s, 3.0);
  assert.equal(s.emotes.length, 0);
});
