/*
 * 月夜花园：星火对决 — 共享游戏引擎
 * ------------------------------------------------------------
 * 浏览器与 Node 共用的确定性模拟核心：
 *   - 单机模式在浏览器内直接 step()
 *   - 联机模式只在服务端 step()，客户端仅渲染服务端快照
 * 所有随机数都来自 state.rng，因此相同初始种子 + 相同操作 = 相同结果。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GardenEngine = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const VERSION = 2;
  const COLS = 9, ROWS = 5, CELL_W = 88, CELL_H = 92;
  const CW = COLS * CELL_W, CH = ROWS * CELL_H;
  const MAX_PER_ROW = 5;
  const MAX_RESOURCE = 500;
  const MAX_WAVES = 6;
  const SERIES_ROUNDS = 3;
  const WINS_NEEDED = 2;
  const PLANT_BASE_CD = 5;
  const SHOVEL_REFUND_MIN = 0.2, SHOVEL_REFUND_MAX = 0.5;
  const BOSS_MELEE_DMG = 40;
  const BUFF_REFILL_AT = 75;

  /* ============================ 地图 ============================ */
  const MAPS = [
    {
      id: 'meadow', name: '晨露草坪', short: '草坪', desc: '青草与微风',
      top: '#84b95c', bottom: '#3e7b46', a: 'rgba(255,255,255,.075)', b: 'rgba(14,58,25,.075)',
      accent: '#f6d877', theme: 'meadow'
    },
    {
      id: 'dunes', name: '落日沙丘', short: '沙丘', desc: '暖金沙海',
      top: '#e7b86c', bottom: '#b17840', a: 'rgba(255,246,210,.10)', b: 'rgba(103,60,14,.11)',
      accent: '#ffe4a1', theme: 'dunes'
    },
    {
      id: 'moon', name: '月夜花庭', short: '月夜', desc: '月色与萤火',
      top: '#527f92', bottom: '#224353', a: 'rgba(190,238,255,.085)', b: 'rgba(4,20,42,.14)',
      accent: '#a9e8ff', theme: 'moon'
    }
  ];

  /* ============================ 回合月相规则 ============================ */
  const ROUND_RULES = {
    newmoon: {
      id: 'newmoon', name: '新月 · 静夜', short: '新月', accent: '#8bd8ff',
      desc: '标准对决：双方初始资源 100，稳定开局。',
      startBonus: 0, dmgMul: 1, speedMul: 1, sunFallMul: 1, zSunIntervalMul: 1
    },
    fullmoon: {
      id: 'fullmoon', name: '满月 · 丰饶', short: '满月', accent: '#ffe08a',
      desc: '初始资源 +25，天降阳光与脑力恢复间隔缩短 25%。',
      startBonus: 25, dmgMul: 1, speedMul: 1, sunFallMul: 0.75, zSunIntervalMul: 0.75
    },
    bloodmoon: {
      id: 'bloodmoon', name: '血月 · 狂潮', short: '血月', accent: '#ff9088',
      desc: '植物伤害 +12%，僵尸移速 +10%，速战速决！',
      startBonus: 0, dmgMul: 1.12, speedMul: 1.10, sunFallMul: 1, zSunIntervalMul: 1
    }
  };

  function ruleForRound(round) {
    if (round === 2) return 'fullmoon';
    if (round >= 3) return 'bloodmoon';
    return 'newmoon';
  }
  function mapForRound(baseMap, round) {
    return (((baseMap + round - 1) % MAPS.length) + MAPS.length) % MAPS.length;
  }

  /* ============================ 植物 / 僵尸定义 ============================ */
  const PLANT_DEF = {
    sunflower:  { cost: 50,  hp: 300, kind: 'sun',   sunTimer: 7,   sunValue: 17 },
    sunshroom:  { cost: 25,  hp: 120, kind: 'sun',   sunTimer: 9,   sunValue: 10 },
    twinflower: { cost: 150, hp: 300, kind: 'sun',   sunTimer: 7,   sunValue: 35 },
    peashooter: { cost: 100, hp: 160, kind: 'shoot', shootTimer: 1.35, dmg: 22, pea: 'normal' },
    doublepea:  { cost: 200, hp: 160, kind: 'shoot', shootTimer: 1.35, dmg: 22, pea: 'normal', shots: 2 },
    twopea:     { cost: 125, hp: 160, kind: 'shoot', shootTimer: 1.5,  dmg: 20, pea: 'normal', double: true },
    icepea:     { cost: 175, hp: 160, kind: 'shoot', shootTimer: 1.35, dmg: 22, pea: 'ice' },
    firepea:    { cost: 125, hp: 160, kind: 'shoot', shootTimer: 1.5,  dmg: 26, pea: 'fire' },
    torchwood:  { cost: 175, hp: 300, kind: 'buff' },
    wallnut:    { cost: 50,  hp: 600, kind: 'wall' },
    tallnut:    { cost: 0,   hp: 1200, kind: 'wall' }, // 仅由两株相邻坚果合成
    chomper:    { cost: 150, hp: 200, kind: 'chomp', chewCd: 12 },
    potatomine: { cost: 25,  hp: 120, kind: 'mine', armTimer: 8, boomDmg: 130 },
    squash:     { cost: 75,  hp: 120, kind: 'squash' },
    spikeweed:  { cost: 100, hp: 120, kind: 'spike', tickDmg: 10, tickCd: 0.5 },
    melonpult:  { cost: 175, hp: 160, kind: 'lob', lobTimer: 2.5, dmg: 40 },
    gatlingpea: { cost: 250, hp: 160, kind: 'shoot', shootTimer: 1.4, dmg: 20, pea: 'normal', shots: 3 },
    cactus:     { cost: 125, hp: 160, kind: 'shoot', shootTimer: 1.35, dmg: 24, pea: 'normal', tickDmg: 12, tickCd: 0.5 },
    kernelpult: { cost: 100, hp: 160, kind: 'lob', lobTimer: 2.5, dmg: 30 },
    wintermelon:{ cost: 200, hp: 160, kind: 'lob', lobTimer: 2.5, dmg: 40, slow: true },
    pepper:     { cost: 125, hp: 120, kind: 'mine', armTimer: 1, boomDmg: 300 },
    goldsun:    { cost: 100, hp: 300, kind: 'sun', sunTimer: 7, sunValue: 25 },
    // 重制版新增：连锁星火弹
    firefly:    { cost: 150, hp: 150, kind: 'shoot', shootTimer: 2.4, dmg: 26, pea: 'star', chain: 3 }
  };

  const PLANT_ORDER = [
    'sunflower', 'sunshroom', 'twinflower', 'peashooter', 'doublepea', 'twopea', 'icepea', 'firepea',
    'torchwood', 'wallnut', 'chomper', 'potatomine', 'squash', 'spikeweed', 'melonpult', 'gatlingpea',
    'cactus', 'kernelpult', 'wintermelon', 'pepper', 'goldsun', 'firefly'
  ];
  const CARD_ORDER = PLANT_ORDER.map(t => [t, {
    sunflower: '🌻', sunshroom: '🍄', twinflower: '🌼', peashooter: '🌱', doublepea: '🌿', twopea: '🌗',
    icepea: '❄️', firepea: '🔥', torchwood: '🪵', wallnut: '🥜', chomper: '🪴', potatomine: '🥔',
    squash: '🐸', spikeweed: '🌵', melonpult: '🍉', gatlingpea: '🔫', cactus: '🌵', kernelpult: '🌽',
    wintermelon: '🍧', pepper: '🌶️', goldsun: '🌞', firefly: '✨'
  }[t]]).concat([['shovel', '🪏']]);

  const PLANT_LABELS = {
    sunflower: '向日葵', sunshroom: '阳光菇', twinflower: '双子葵', peashooter: '豌豆射手', doublepea: '双发豌豆',
    twopea: '双向豌豆', icepea: '寒冰豌豆', firepea: '火焰豌豆', torchwood: '火炬树桩', wallnut: '坚果墙',
    tallnut: '高坚果', chomper: '大嘴花', potatomine: '土豆雷', squash: '窝瓜', spikeweed: '地刺',
    melonpult: '西瓜投手', gatlingpea: '机枪豌豆', cactus: '仙人掌', kernelpult: '玉米投手',
    wintermelon: '冰西瓜', pepper: '火爆辣椒', goldsun: '金向日葵', firefly: '萤火兰', shovel: '铲子'
  };
  const PLANT_INFO = {
    sunflower: '经济核心。每 7 秒结出 17 阳光，开局先铺两株。',
    sunshroom: '便宜好养。每 9 秒产出 10 阳光，适合前期过渡。',
    twinflower: '高产经济。每 7 秒产出 35 阳光，越早成型越赚。',
    peashooter: '稳定单发豌豆，22 伤害，性价比可靠。',
    doublepea: '一次连发 2 颗豌豆，中后期的主力火力。',
    twopea: '同时向左右两侧射击，每次 20 伤害，防偷袭。',
    icepea: '22 伤害并让目标减速 3 秒，控场必备。',
    firepea: '较慢但更痛的火焰连射，单发 26 伤害。',
    torchwood: '让右侧相邻射手的豌豆伤害翻倍并点燃。',
    wallnut: '600 生命的肉盾；左右相邻的两株坚果会合成高坚果。',
    chomper: '一口吞掉近身的普通僵尸，之后需要 12 秒咀嚼。',
    potatomine: '准备 8 秒后引爆，对一格范围内的僵尸造成 130 伤害。',
    squash: '一次性近防：压扁 1.8 格内的普通僵尸，对僵王无效。',
    spikeweed: '持续扎刺本格僵尸，每 0.5 秒 10 伤害；不可被啃食。',
    melonpult: '抛射西瓜造成 40 范围伤害并溅射周围敌人。',
    gatlingpea: '一次三连发，重火力压制，价格也更高。',
    cactus: '远程 24 伤害；僵尸贴近时自动变为近身地刺。',
    kernelpult: '便宜的抛射单位，30 范围伤害。',
    wintermelon: '40 范围伤害并附带减速，控场型投手。',
    pepper: '准备 1 秒后引爆，对范围内僵尸造成 300 伤害。',
    goldsun: '每 7 秒产出 25 阳光，经济与格位的平衡选择。',
    firefly: '星火弹命中后最多弹射 3 个目标，后段伤害递减。',
    shovel: '移除一株植物，返还其价格 20%–50% 的阳光。'
  };

  const ZOMBIE_DEF = {
    normal:   { hp: 100, speed: 14, eat: 12, cost: 50 },
    cone:     { hp: 180, speed: 13, eat: 12, cost: 75 },
    bucket:   { hp: 280, speed: 10, eat: 12, cost: 125 },
    football: { hp: 340, speed: 23, eat: 12, cost: 175 },
    miner:    { hp: 130, speed: 10, eat: 12, cost: 125 },
    pole:     { hp: 120, speed: 20, eat: 12, cost: 100 },
    ladder:   { hp: 220, speed: 12, eat: 12, cost: 125 },
    imp:      { hp: 40,  speed: 20, eat: 18, cost: 50 },
    runner:   { hp: 90,  speed: 28, eat: 12, cost: 100 },
    shield:   { hp: 260, speed: 11, eat: 12, cost: 125 },
    pharaoh:  { hp: 320, speed: 9,  eat: 12, cost: 150 },
    balloon:  { hp: 70,  speed: 16, eat: 0,  cost: 100 },
    joker:    { hp: 120, speed: 12, eat: 10, cost: 125 },
    // 重制版新增：远程施法单位
    mage:     { hp: 170, speed: 8,  eat: 10, cost: 175, castDmg: 32, castCd: 6.0, castRange: 450 }
  };
  const ZOMBIE_ORDER = [
    'normal', 'cone', 'bucket', 'football', 'miner', 'pole', 'ladder', 'imp',
    'runner', 'shield', 'pharaoh', 'balloon', 'joker', 'mage'
  ];
  const ZCARD_ORDER = ZOMBIE_ORDER.map(t => [t, {
    normal: '🧟', cone: '🚧', bucket: '🪣', football: '🏈', miner: '⛏️', pole: '🏃', ladder: '🪜',
    imp: '👶', runner: '🏇', shield: '🛡️', pharaoh: '🐍', balloon: '🎈', joker: '🤡', mage: '🔮'
  }[t]]);
  const ZOMBIE_LABELS = {
    normal: '普通僵尸', cone: '路障僵尸', bucket: '铁桶僵尸', football: '橄榄球僵尸', miner: '矿工僵尸',
    pole: '撑杆僵尸', ladder: '梯子僵尸', imp: '小鬼僵尸', runner: '疾跑僵尸', shield: '盾牌僵尸',
    pharaoh: '法老僵尸', balloon: '气球僵尸', joker: '小丑僵尸', mage: '星蚀术士'
  };
  const ZOMBIE_INFO = {
    normal: '基础步兵，便宜、量大、管饱。',
    cone: '路障提供额外生命，适合试探防线。',
    bucket: '厚重铁桶，耐打，适合顶在前排吸收火力。',
    football: '高速冲撞单位，快速贴近并撕开防线。',
    miner: '钻地越过前半场，从中场附近钻出偷袭后排。',
    pole: '跳过遇到的第一株植物，落地后继续推进。',
    ladder: '遇到坚果类植物时搭梯翻越，只生效一次。',
    imp: '体型小、跑得快、啃得狠，生命较低。',
    runner: '高移速突袭单位，适合在对方火力空档出手。',
    shield: '高生命前排，为后续僵尸挡下大量豌豆。',
    pharaoh: '迟缓但非常耐打的重装单位。',
    balloon: '浮空越过地面植物；只能被远程投射物击落。',
    joker: '贴近植物后自爆，波及同行附近植物 50% 最大生命。',
    mage: '在后方每 6 秒施放暗影弹，狙击同行前方的植物。'
  };

  const EMOJIS = ['😀', '😎', '🤯', '😱', '👻', '🧟', '🔥', '💀', '😂', '🤔'];
  const CHAT_PRESETS = [
    { id: 'nice', text: '漂亮！' },
    { id: 'hold', text: '稳住，我们能赢！' },
    { id: 'push', text: '压上去！' },
    { id: 'mercy', text: '手下留情啊 😭' },
    { id: 'gg', text: 'GG，精彩！' },
    { id: 'wait', text: '稍等，我喝口水' }
  ];

  /* ============================ Buff 体系 ============================ */
  const PLANT_BUFFS = [
    { id: 'sunny',   name: '暖阳', desc: '初始阳光 +25',            mod: { sunStartBonus: 25 } },
    { id: 'harvest', name: '丰收', desc: '每 25 秒额外获得 15 阳光', mod: { harvestInterval: 25, harvestAmount: 15 } },
    { id: 'quick',   name: '温室', desc: '种植冷却 -2 秒',          mod: { cdReduce: 2 } },
    { id: 'power',   name: '强射', desc: '所有植物伤害 +20%',        mod: { dmgMul: 1.2 } },
    { id: 'armor',   name: '厚甲', desc: '植物最大生命 +30%',        mod: { plantHpMul: 1.3 } },
    { id: 'rich',    name: '富饶', desc: '阳光生产者产量 +30%',      mod: { sunProduceMul: 1.3 } },
    { id: 'frost',   name: '霜华', desc: '冰冻减速延长 2 秒',        mod: { slowBonus: 2 } },
    { id: 'blast',   name: '速爆', desc: '土豆雷 / 辣椒准备时间 -3 秒', mod: { armReduce: 3 } },
    { id: 'vibe',    name: '沃土', desc: '天降阳光间隔 -2 秒',       mod: { bonusSunReduce: 2 } },
    { id: 'nut',     name: '铁果', desc: '坚果类最大生命 +200',      mod: { wallBonusHp: 200 } }
  ];
  const ZOMBIE_BUFFS = [
    { id: 'brawn',  name: '蛮力', desc: '啃食伤害 +30%',           mod: { eatMul: 1.3 } },
    { id: 'swift',  name: '疾行', desc: '僵尸移速 +15%',           mod: { speedMul: 1.15 } },
    { id: 'tough',  name: '硬皮', desc: '僵尸生命 +25%',           mod: { zHpMul: 1.25 } },
    { id: 'gnaw',   name: '利齿', desc: '啃食间隔 -0.2 秒',         mod: { eatCdReduce: 0.2 } },
    { id: 'glutton',name: '贪食', desc: '每吃一株植物积分 +5',      mod: { scoreBonus: 5 } },
    { id: 'mend',   name: '月髓', desc: '每次脑力恢复 +5',          mod: { zSunBonus: 5 } },
    { id: 'fury',   name: '狂奔', desc: '小鬼 / 撑杆 / 疾跑移速 +20%', mod: { swiftBonus: 0.2 } },
    { id: 'grit',   name: '韧骨', desc: '僵尸生命再 +15%',          mod: { zHpMul: 1.15 } },
    { id: 'might',  name: '巨力', desc: '僵王近战伤害 +20%',        mod: { bossDmgMul: 1.2 } },
    { id: 'plate',  name: '重甲', desc: '啃食间隔再 -0.1 秒',        mod: { eatCdReduce: 0.1 } }
  ];

  function defaultMod() {
    return {
      sunStartBonus: 0, cdReduce: 0, dmgMul: 1, plantHpMul: 1, sunProduceMul: 1, slowBonus: 0,
      armReduce: 0, bonusSunReduce: 0, wallBonusHp: 0, harvestInterval: 0, harvestAmount: 0,
      eatMul: 1, speedMul: 1, zHpMul: 1, eatCdReduce: 0, scoreBonus: 0, zSunBonus: 0,
      bossDmgMul: 1, swiftBonus: 0, sunFallMul: 1, zSunIntervalMul: 1
    };
  }
  function applyBuff(mod, buff) {
    for (const k in buff.mod) {
      if (/Mul$/.test(k)) mod[k] *= buff.mod[k];
      else mod[k] = (mod[k] || 0) + buff.mod[k];
    }
  }

  /* ============================ 错误文本 ============================ */
  const ERRORS = {
    BAD_ACTION: '无效操作',
    NOT_PLAYING: '对局尚未开始',
    GAME_OVER: '本局已经结束',
    WRONG_SIDE: '这不是你的阵营单位',
    INVALID_TYPE: '未知单位',
    OUT_OF_BOUNDS: '超出战场范围',
    COL_ZERO: '最左列是小推车通道，不能种植',
    OCCUPIED: '这里已经有一株植物',
    COOLDOWN: '卡牌还在冷却中',
    NO_SUN: '阳光不足',
    NO_BRAINS: '脑力不足',
    ROW_FULL: '这一行已经挤满 5 只僵尸',
    SUN_GONE: '阳光已经被收走了',
    BOSS_LOCKED: '吃掉 10 株植物、攒满 100 积分才能召唤僵王',
    BOSS_ALREADY: '僵王已经登场',
    BOSS_DEAD: '场上没有僵王',
    BOSS_CD: '僵王换道冷却中',
    BOSS_EDGE: '僵王已经在这条路了',
    NO_PLANT: '这里没有植物',
    INVALID_EMOJI: '无效表情',
    INVALID_CHAT: '无效喊话'
  };
  function fail(code) { return { ok: false, code, msg: ERRORS[code] || code }; }
  function okRes(extra) { return Object.assign({ ok: true }, extra || {}); }

  /* ============================ 确定性随机 ============================ */
  function rand(state) {
    let t = (state.rng = (state.rng + 0x6D2B79F5) | 0);
    let r = Math.imul(t ^ (t >>> 15), t | 1);
    r ^= r + Math.imul(r ^ (r >>> 7), r | 61);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  }
  function randInt(state, n) { return Math.floor(rand(state) * n); }
  function uid(state) { return state.nextId++; }
  function addFloater(state, x, y, text, color, life) {
    state.floaters.push({ x, y, text, color: color || '#fff', life: life || 1.1, max: life || 1.1 });
    if (state.floaters.length > 48) state.floaters.splice(0, state.floaters.length - 48);
  }

  /* ============================ 状态创建 ============================ */
  function createState(opts) {
    opts = opts || {};
    const mode = ['solo', 'endless', 'online'].indexOf(opts.mode) >= 0 ? opts.mode : 'online';
    const round = Math.max(1, Math.min(SERIES_ROUNDS, Number(opts.round) || 1));
    const ruleId = (opts.ruleId && ROUND_RULES[opts.ruleId]) ? opts.ruleId : (mode === 'online' ? ruleForRound(round) : 'newmoon');
    const rule = ROUND_RULES[ruleId];
    const baseMap = Number.isInteger(opts.baseMap) ? opts.baseMap : (Number.isInteger(opts.mapIndex) ? opts.mapIndex : 0);
    const mapIndex = mode === 'online'
      ? mapForRound(baseMap, round)
      : (((Number.isInteger(opts.mapIndex) ? opts.mapIndex : baseMap) % MAPS.length) + MAPS.length) % MAPS.length;
    const seed = Number.isFinite(opts.seed) ? (opts.seed >>> 0) : ((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0);

    const state = {
      v: VERSION, mode, ruleId, round, baseMap, mapIndex,
      rng: seed, nextId: 1, time: 0,
      over: false, winner: null, endReason: null,
      sun: 100, zSun: 100, zSunTimer: 0,
      wave: 1, maxWave: MAX_WAVES, spawnQueue: (mode === 'solo' || mode === 'endless') ? 5 : 0, waveTimer: 1.5,
      bossSpawned: false, bossUnlocked: false, bossBallCount: 0, bossBallMax: 4, ballTimer: 8, bossMoveCd: 0,
      plants: [], zombies: [], peas: [], melons: [], bossBalls: [], shadows: [], bolts: [],
      suns: [], floaters: [], emotes: [], booms: [], hits: [],
      carts: Array.from({ length: ROWS }, (_, r) => ({ row: r, x: 24, active: false, used: false })),
      buffs: { plant: [], zombie: [] },
      mod: defaultMod(),
      aiEnabled: false, aiTimer: 0,
      plantCds: {}, bonusSunTimer: 6, harvestTimer: 0,
      buffRefilled: false, buffRefillAt: BUFF_REFILL_AT,
      plantsEaten: 0, zombieScore: 0,
      dialogue: {
        active: false, idx: 0, timer: 0, queue: [
          { sp: 'boss', text: '又是你？这次别想守住花园！' },
          { sp: 'player', text: '少废话，尝尝星火豌豆的厉害！' },
          { sp: 'boss', text: '哼，那就让月夜见证谁才是主宰！' }
        ]
      },
      stats: {
        plantsPlaced: 0, plantsLost: 0, zombiesDeployed: 0, zombiesDefeated: 0,
        sunCollected: 0, brainsSpent: 0, plantsEaten: 0, duration: 0
      }
    };

    const mod = state.mod;
    mod.dmgMul *= rule.dmgMul;
    mod.speedMul *= rule.speedMul;
    mod.sunFallMul = rule.sunFallMul;
    mod.zSunIntervalMul = rule.zSunIntervalMul;

    if (mode === 'online') {
      rollBuffs(state, 'plant', 2);
      rollBuffs(state, 'zombie', 2);
    }
    state.sun = Math.min(MAX_RESOURCE, 100 + (rule.startBonus || 0) + (mod.sunStartBonus || 0));
    state.zSun = Math.min(MAX_RESOURCE, 100 + (rule.startBonus || 0));
    state.harvestTimer = mod.harvestInterval > 0 ? mod.harvestInterval : 0;
    return state;
  }

  function addBuff(state, side, def) {
    state.buffs[side].push({ id: def.id, name: def.name, desc: def.desc });
    applyBuff(state.mod, def);
    if (def.mod && def.mod.harvestInterval && side === 'plant' && state.harvestTimer <= 0) {
      state.harvestTimer = def.mod.harvestInterval;
    }
  }
  function rollBuffs(state, side, n) {
    const pool = side === 'plant' ? PLANT_BUFFS : ZOMBIE_BUFFS;
    const bag = pool.filter(b => !state.buffs[side].some(x => x.id === b.id));
    for (let i = 0; i < n && bag.length; i++) {
      const idx = randInt(state, bag.length);
      addBuff(state, side, bag.splice(idx, 1)[0]);
    }
  }

  /* ============================ 查询辅助 ============================ */
  function inBounds(row, col) {
    return Number.isInteger(row) && Number.isInteger(col) && row >= 0 && row < ROWS && col >= 0 && col < COLS;
  }
  function canPlacePlant(state, row, col) {
    if (!inBounds(row, col) || col === 0) return false;
    return !state.plants.some(p => p.row === row && p.col === col);
  }
  function getPlantCooldown(state) { return Math.max(1, PLANT_BASE_CD - state.mod.cdReduce); }
  function rowZombieCount(state, row) { return state.zombies.filter(z => z.row === row && !z.isBoss).length; }
  function canDeployRow(state, row) { return row >= 0 && row < ROWS && rowZombieCount(state, row) < MAX_PER_ROW; }

  /* ============================ 植物操作 ============================ */
  function plantAt(state, type, row, col) {
    if (!state || state.over) return fail('GAME_OVER');
    const def = PLANT_DEF[type];
    if (!def || !PLANT_ORDER.includes(type)) return fail('INVALID_TYPE');
    if (!inBounds(row, col)) return fail('OUT_OF_BOUNDS');
    if (col === 0) return fail('COL_ZERO');
    if ((state.plantCds[type] || 0) > 0) return fail('COOLDOWN');
    if (state.sun < def.cost) return fail('NO_SUN');
    if (state.plants.some(p => p.row === row && p.col === col)) return fail('OCCUPIED');
    state.sun -= def.cost;
    const m = state.mod;
    let hp = Math.round(def.hp * m.plantHpMul);
    if (type === 'wallnut' || type === 'tallnut') hp += m.wallBonusHp;
    state.plants.push({
      id: uid(state), row, col, type, hp, maxHp: hp, anim: rand(state) * 6, shake: 0,
      frozenUntil: 0, shootTimer: def.shootTimer || 1, sunTimer: def.sunTimer || 2,
      armTimer: Math.max(0, (def.armTimer || 0) - m.armReduce), chewTimer: 0, tickTimer: 0,
      lobTimer: def.lobTimer || 1, used: false, melee: false
    });
    state.plantCds[type] = getPlantCooldown(state);
    state.stats.plantsPlaced++;
    combineWallnuts(state);
    return okRes({ type, row, col });
  }

  function shovelAt(state, row, col) {
    if (!state || state.over) return fail('GAME_OVER');
    if (!inBounds(row, col)) return fail('OUT_OF_BOUNDS');
    const p = state.plants.find(x => x.row === row && x.col === col);
    if (!p) return fail('NO_PLANT');
    const def = PLANT_DEF[p.type];
    const ratio = SHOVEL_REFUND_MIN + rand(state) * (SHOVEL_REFUND_MAX - SHOVEL_REFUND_MIN);
    const back = Math.round((def.cost || 0) * ratio);
    state.plants = state.plants.filter(x => x !== p);
    if (back > 0) state.sun = Math.min(MAX_RESOURCE, state.sun + back);
    addFloater(state, p.col * CELL_W + CELL_W / 2, p.row * CELL_H + 20, '+' + back, '#ffd94a', 1.2);
    return okRes({ refund: back });
  }

  function collectSun(state, id) {
    if (!state || state.over) return fail('GAME_OVER');
    const idx = state.suns.findIndex(s => s.id === id);
    if (idx < 0) return fail('SUN_GONE');
    const s = state.suns[idx];
    const actual = Math.max(0, Math.min(s.value, MAX_RESOURCE - state.sun));
    state.sun += actual;
    state.suns.splice(idx, 1);
    state.stats.sunCollected += actual;
    addFloater(state, s.x, s.y, actual > 0 ? '+' + actual : '已满', actual > 0 ? '#ffe36c' : '#fff', 0.9);
    return okRes({ value: actual });
  }

  // 相邻两个普通坚果 -> 合成一个高坚果（血量为两者两倍）
  function combineWallnuts(state) {
    for (let r = 0; r < ROWS; r++) {
      const rowPlants = state.plants.filter(p => p.row === r).sort((a, b) => a.col - b.col);
      for (let i = 0; i < rowPlants.length - 1; i++) {
        const a = rowPlants[i], b = rowPlants[i + 1];
        if (a.type === 'wallnut' && b.type === 'wallnut' && b.col === a.col + 1) {
          state.plants = state.plants.filter(p => p !== a && p !== b);
          const hp = Math.max(PLANT_DEF.tallnut.hp, a.hp + b.hp) + state.mod.wallBonusHp;
          state.plants.push({
            id: uid(state), row: r, col: b.col, type: 'tallnut', hp, maxHp: hp,
            anim: 0, shake: 0, frozenUntil: 0, shootTimer: 1, sunTimer: 2, armTimer: 0,
            chewTimer: 0, tickTimer: 0, lobTimer: 1, used: false, melee: false
          });
          addFloater(state, b.col * CELL_W + CELL_W / 2, r * CELL_H + 16, '合成高坚果！', '#ffe08a', 1.4);
          return;
        }
      }
    }
  }

  /* ============================ 僵尸操作 ============================ */
  function initZombie(state, type, row, x) {
    const def = ZOMBIE_DEF[type] || ZOMBIE_DEF.normal;
    const m = state.mod;
    const hp = Math.max(1, Math.round(def.hp * m.zHpMul));
    const z = {
      id: uid(state), type, row, x, hp, maxHp: hp, speed: def.speed, eat: def.eat || 12,
      eatCd: 0, scale: type === 'imp' ? 0.7 : 1, isBoss: false, walk: rand(state) * 6,
      slowUntil: 0, moving: true, underground: type === 'miner', pole: type === 'pole',
      ladder: type === 'ladder', flying: type === 'balloon', joker: type === 'joker',
      exploded: false, castCd: type === 'mage' ? 4.6 : 0
    };
    return z;
  }

  function pickZombieType(state) {
    const w = { normal: 70, cone: 0, bucket: 0, football: 0, miner: 0, pole: 0, ladder: 0, imp: 0, runner: 0, shield: 0, pharaoh: 0, balloon: 0, joker: 0, mage: 0 };
    if (state.wave >= 2) { w.cone = 12; w.pole = 8; w.imp = 10; w.runner = 8; }
    if (state.wave >= 3) { w.bucket = 10; w.miner = 7; w.ladder = 8; w.shield = 7; w.balloon = 6; w.joker = 6; w.mage = 5; }
    if (state.wave >= 4) { w.football = 7; w.pharaoh = 6; }
    const types = ZOMBIE_ORDER;
    let total = 0;
    for (const t of types) total += w[t];
    let r = rand(state) * total;
    for (const t of types) {
      if (r < w[t]) return t;
      r -= w[t];
    }
    return 'normal';
  }

  // 自动出怪（单机 / 无尽），返回是否成功生成
  function spawnZombieAuto(state, forceType, forceRow) {
    const type = forceType || pickZombieType(state);
    if (forceRow != null) {
      if (!canDeployRow(state, forceRow)) return false;
      state.zombies.push(initZombie(state, type, forceRow, CW + 30));
      return true;
    }
    const candidates = [];
    for (let r = 0; r < ROWS; r++) {
      if (rowZombieCount(state, r) < MAX_PER_ROW) candidates.push(r);
    }
    if (!candidates.length) return false;
    const row = candidates[randInt(state, candidates.length)];
    state.zombies.push(initZombie(state, type, row, CW + 30));
    return true;
  }

  function deployZombie(state, type, row) {
    if (!state || state.over) return fail('GAME_OVER');
    const def = ZOMBIE_DEF[type];
    if (!def || !ZOMBIE_ORDER.includes(type)) return fail('INVALID_TYPE');
    if (!Number.isInteger(row) || row < 0 || row >= ROWS) return fail('OUT_OF_BOUNDS');
    if (state.zSun < def.cost) return fail('NO_BRAINS');
    if (rowZombieCount(state, row) >= MAX_PER_ROW) return fail('ROW_FULL');
    state.zSun -= def.cost;
    state.stats.brainsSpent += def.cost;
    state.stats.zombiesDeployed++;
    state.zombies.push(initZombie(state, type, row, CW + 30));
    addFloater(state, CW - 42, row * CELL_H + 28, '-' + def.cost, '#ffb3c0', 1.0);
    return okRes({ type, row });
  }

  function spawnBoss(state) {
    if (!state || state.over) return fail('GAME_OVER');
    if (state.bossSpawned) return fail('BOSS_ALREADY');
    if (state.mode === 'online' && !state.bossUnlocked) return fail('BOSS_LOCKED');
    state.bossSpawned = true;
    state.spawnQueue = 0;
    state.stats.plantsLost += state.plants.length;
    state.plants = []; state.peas = []; state.melons = []; state.shadows = [];
    const online = state.mode === 'online';
    const big = online ? true : rand(state) < 0.5;
    const hp = online ? 850 : (big ? 1100 : 600);
    const scale = online ? 1.9 : (big ? 2.2 : 1.6);
    const bossSpeed = online ? 9 : 14;
    state.zombies.push({
      id: uid(state), type: 'boss', row: 2, x: CW + 90, hp, maxHp: hp, speed: bossSpeed,
      eat: 0, eatCd: 0, scale, isBoss: true, big, walk: 0, slowUntil: 0, moving: true,
      underground: false, flying: false, pole: false, ladder: false, joker: false, exploded: false, castCd: 0
    });
    state.bossBallCount = 0; state.bossMoveCd = 0; state.ballTimer = 8;
    state.dialogue = {
      active: true, idx: 0, timer: 0, queue: [
        { sp: 'boss', text: '又是你？这次别想守住花园！' },
        { sp: 'player', text: '少废话，尝尝星火豌豆的厉害！' },
        { sp: 'boss', text: '哼，那就让月夜见证谁才是主宰！' }
      ]
    };
    addFloater(state, CW / 2, CH / 2 - 30, online ? '僵王降临 · 清场！' : '僵王降临！', '#ffc0fa', 2.0);
    return okRes();
  }

  function bossMove(state, dir) {
    if (!state || state.over) return fail('GAME_OVER');
    const boss = state.zombies.find(z => z.isBoss);
    if (!boss) return fail('BOSS_DEAD');
    if (state.bossMoveCd > 0) return fail('BOSS_CD');
    const delta = dir === -1 ? -1 : 1;
    const nr = Math.max(0, Math.min(ROWS - 1, boss.row + delta));
    if (nr === boss.row) return fail('BOSS_EDGE');
    boss.row = nr;
    state.bossMoveCd = 20;
    addFloater(state, Math.min(CW - 30, boss.x), nr * CELL_H + 24, delta < 0 ? '换道上路' : '换道下路', '#ffc0fa', 1.2);
    return okRes({ row: nr });
  }

  function addEmote(state, side, emoji) {
    if (!state) return fail('BAD_ACTION');
    if (!EMOJIS.includes(emoji)) return fail('INVALID_EMOJI');
    const left = side === 'plant';
    if (state.emotes.length >= 8) state.emotes.shift();
    state.emotes.push({
      id: uid(state), side, emoji, x: left ? CELL_W * 0.56 : CW - CELL_W * 0.56,
      y: CH / 2 - 20, life: 2.6, t: 0
    });
    return okRes();
  }

  function finishRound(state, winner, reason) {
    if (state.over) return state;
    state.over = true;
    state.winner = winner;
    state.endReason = reason || 'unknown';
    state.stats.duration = Math.round(state.time * 10) / 10;
    return state;
  }

  /* ============================ 伤害与碰撞辅助 ============================ */
  function losePlant(state, plant, cause) {
    state.plants = state.plants.filter(p => p !== plant);
    state.stats.plantsLost++;
    if (cause === 'eat' || cause === 'shadow' || cause === 'bossball' || cause === 'joker') {
      state.plantsEaten++;
      state.stats.plantsEaten++;
      state.zombieScore = state.plantsEaten * (10 + state.mod.scoreBonus);
      if (state.zombieScore >= 100) state.bossUnlocked = true;
    }
  }
  function zombieBox(z) {
    const w = 40 * z.scale, h = 70 * z.scale;
    return { x: z.x - w / 2, y: z.row * CELL_H + CELL_H - h, w, h };
  }
  function aabb(a, b) {
    return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  }
  function addHit(state, x, y, color) {
    state.hits.push({ x, y, life: 0.25, max: 0.25, color });
  }

  function collidePeas(state) {
    for (const p of state.peas) {
      if (p.dead) continue;
      const box = { x: p.x - 6, y: p.y - 6, w: 12, h: 12 };
      for (const z of state.zombies) {
        if (z.row !== p.row || z.hp <= 0 || z.underground) continue;
        if (!aabb(box, zombieBox(z))) continue;
        const col = p.pea === 'ice' ? '#a5dcf5' : p.pea === 'fire' ? '#ff9a3a' : p.pea === 'star' ? '#ffe38a' : '#8ddf6a';
        if (p.pea === 'star') {
          let prev = z, dmg = p.dmg, count = 1;
          z.hp -= dmg; addHit(state, z.x, p.y, col);
          const hitSet = new Set([z]);
          const maxHits = p.chain || 3;
          while (count < maxHits) {
            let next = null, best = Infinity;
            for (const z2 of state.zombies) {
              if (hitSet.has(z2) || z2.row !== p.row || z2.hp <= 0 || z2.underground) continue;
              const d = Math.abs(z2.x - prev.x);
              if (d <= 132 && d < best) { best = d; next = z2; }
            }
            if (!next) break;
            dmg *= 0.65; next.hp -= dmg; hitSet.add(next);
            state.bolts.push({ id: uid(state), row: p.row, fromX: prev.x, toX: next.x, y: p.y, life: 0.28, max: 0.28 });
            addHit(state, next.x, p.y, col);
            prev = next; count++;
          }
        } else {
          z.hp -= p.dmg;
          addHit(state, z.x, p.y, col);
          if (p.pea === 'ice') z.slowUntil = state.time + 3 + state.mod.slowBonus;
        }
        p.dead = true;
        break;
      }
    }
    state.peas = state.peas.filter(p => !p.dead && p.x < CW + 20 && p.x > -20);
  }

  function collideMelons(state) {
    for (const m of state.melons) {
      if (m.dead) continue;
      for (const z of state.zombies) {
        if (z.row !== m.row || z.hp <= 0 || z.underground) continue;
        if (Math.abs(z.x - m.x) >= 24) continue;
        z.hp -= m.dmg;
        addHit(state, z.x, m.y, m.slow ? '#a5dcf5' : '#ffd06a');
        if (m.slow) z.slowUntil = state.time + 3 + state.mod.slowBonus;
        for (const z2 of state.zombies) {
          if (z2 === z || z2.row !== m.row || z2.hp <= 0 || z2.underground) continue;
          if (Math.abs(z2.x - z.x) < 38) {
            z2.hp -= m.dmg * 0.5;
            if (m.slow) z2.slowUntil = state.time + 3 + state.mod.slowBonus;
          }
        }
        if (m.kind === 'kernelpult') {
          state.booms.push({ x: m.x, y: m.y + 4, row: m.row, life: 0.28, max: 0.28, small: true });
        }
        m.dead = true;
        break;
      }
    }
    state.melons = state.melons.filter(m => !m.dead && m.x < CW + 30 && (!m.targetX || m.x < m.targetX + 110));
  }

  function collideShadows(state) {
    for (const s of state.shadows) {
      if (s.dead) continue;
      let hit = null;
      for (const p of state.plants) {
        if (p.row !== s.row || p.hp <= 0) continue;
        const cx = p.col * CELL_W + CELL_W / 2;
        if (Math.abs(cx - s.x) < 15 && (!hit || p.col > hit.col)) hit = p;
      }
      if (hit) {
        hit.hp -= s.dmg; hit.shake = 0.1;
        addHit(state, s.x, s.row * CELL_H + CELL_H / 2, '#cba4ff');
        if (hit.hp <= 0) losePlant(state, hit, 'shadow');
        s.dead = true;
      } else if (s.x <= s.targetX - 14 || s.x < -20) {
        s.dead = true;
      }
    }
    state.shadows = state.shadows.filter(s => !s.dead);
  }

  function collideZombiePlant(state, dt) {
    for (const z of state.zombies) {
      if (z.hp <= 0) continue;
      if (z.underground) { z.moving = true; continue; }
      if (z.flying) { z.moving = true; continue; }
      const col = Math.floor(z.x / CELL_W);

      if (z.joker && !z.exploded) {
        const near = state.plants.find(p => p.row === z.row && Math.abs(p.col - col) <= 1);
        if (near) {
          z.exploded = true; z.hp = 0;
          state.booms.push({ x: z.x, y: z.row * CELL_H + CELL_H / 2, row: z.row, life: 0.5, max: 0.5 });
          const affected = state.plants.filter(p => p.row === z.row && Math.abs(p.col - col) <= 1);
          for (const p of affected) {
            p.hp -= p.maxHp * 0.5;
            if (p.hp <= 0) losePlant(state, p, 'joker');
          }
          continue;
        }
      }

      const plant = state.plants.find(p => p.row === z.row && p.col === col);
      if (!plant) { z.moving = true; continue; }

      if (z.pole) {
        // 僵尸从右向左进攻，越过植物后应落在植物左侧（更靠近房屋的一侧），
        // 否则会退回植物右侧并再次撞上同一株植物开始啃食。
        z.x = col * CELL_W - 14; z.pole = false; z.moving = true;
        continue;
      }
      if (z.ladder && (plant.type === 'wallnut' || plant.type === 'tallnut')) {
        z.x = col * CELL_W - 14; z.ladder = false; z.moving = true;
        continue;
      }
      z.moving = false;
      z.eatCd -= dt;
      if (z.eatCd <= 0) {
        const m = state.mod;
        plant.hp -= z.isBoss ? BOSS_MELEE_DMG * m.bossDmgMul : (z.eat || 12) * m.eatMul;
        plant.shake = 0.1;
        z.eatCd = z.isBoss ? 1.0 : Math.max(0.3, 0.8 - m.eatCdReduce);
        if (plant.hp <= 0) losePlant(state, plant, 'eat');
      }
    }
  }

  function collideBossBalls(state) {
    for (const b of state.bossBalls) {
      if (b.dead) continue;
      if (b.x <= b.targetX) {
        const col = Math.floor(b.targetX / CELL_W);
        const affected = state.plants.filter(p => p.row === b.row && Math.abs(p.col - col) <= 1);
        for (const p of affected) {
          if (b.kind === 'fire') {
            p.hp = 0;
            losePlant(state, p, 'bossball');
          } else {
            p.frozenUntil = state.time + 5;
          }
        }
        state.booms.push({ x: b.targetX, y: b.row * CELL_H + CELL_H / 2, row: b.row, life: 0.55, max: 0.55, color: b.kind === 'fire' ? '#ff7a3a' : '#9fdcff' });
        b.dead = true;
      }
    }
    state.bossBalls = state.bossBalls.filter(b => !b.dead);
  }

  /* ============================ AI 帮手（仅单机） ============================ */
  function aiThink(state, dt) {
    if (!state.aiEnabled) return;
    state.aiTimer -= dt;
    if (state.aiTimer > 0) return;
    state.aiTimer = 1.0;

    const sunTypes = ['sunflower', 'sunshroom', 'twinflower', 'goldsun'];
    const atkTypes = ['peashooter', 'doublepea', 'twopea', 'icepea', 'firepea', 'chomper', 'melonpult', 'spikeweed', 'potatomine', 'squash', 'gatlingpea', 'cactus', 'kernelpult', 'wintermelon', 'firefly', 'pepper'];
    const count = t => state.plants.filter(p => p.type === t).length;
    const atkCount = state.plants.filter(p => atkTypes.includes(p.type)).length;
    const sunCount = state.plants.filter(p => sunTypes.includes(p.type)).length;
    const hasBoss = state.zombies.some(z => z.isBoss);

    const tryAtk = (r, c) => {
      const picks = [];
      if (state.sun >= 200 && count('doublepea') < 4) picks.push('doublepea');
      if (state.sun >= 150 && count('firefly') < 3) picks.push('firefly');
      if (state.sun >= 125 && count('icepea') < 2) picks.push('icepea');
      if (state.sun >= 125 && count('twopea') < 2) picks.push('twopea');
      if (state.sun >= 175 && count('melonpult') < 2) picks.push('melonpult');
      if (state.sun >= 90) picks.push('peashooter');
      for (const t of picks) {
        if (state.sun >= PLANT_DEF[t].cost && !(state.plantCds[t] > 0) && plantAt(state, t, r, c).ok) return true;
      }
      return false;
    };

    if (sunCount < 1) {
      for (let r = 0; r < ROWS; r++) for (let c = 1; c <= 2; c++) {
        if (canPlacePlant(state, r, c) && plantAt(state, 'sunflower', r, c).ok) return;
      }
    }
    if (hasBoss) {
      for (const z of state.zombies) {
        if (z.isBoss) continue;
        const r = z.row;
        const nut = state.plants.some(p => p.row === r && (p.type === 'wallnut' || p.type === 'tallnut'));
        if (!nut && z.x < 340 && canPlacePlant(state, r, 2) && plantAt(state, 'wallnut', r, 2).ok) return;
      }
      // 给僵王压力：在安全列补一些火力
      if (atkCount < 10) {
        for (let r = 0; r < ROWS; r++) for (let c = 4; c < COLS; c++) {
          if (canPlacePlant(state, r, c) && tryAtk(r, c)) return;
        }
      }
      return;
    }

    const rowCount = {};
    for (const z of state.zombies) if (!z.isBoss) rowCount[z.row] = (rowCount[z.row] || 0) + 1;
    const rows = Object.keys(rowCount).map(Number).sort((a, b) => rowCount[b] - rowCount[a]);
    for (const r of rows) {
      const rowAtk = state.plants.filter(p => p.row === r && atkTypes.includes(p.type)).length;
      if (rowAtk < 2) {
        for (let c = 3; c < COLS; c++) if (canPlacePlant(state, r, c) && tryAtk(r, c)) return;
      }
    }
    if (atkCount < 8) {
      for (let r = 0; r < ROWS; r++) for (let c = 3; c < COLS; c++) {
        if (canPlacePlant(state, r, c) && tryAtk(r, c)) return;
      }
    }
    if (state.sun >= 75 && sunCount < 4) {
      for (let r = 0; r < ROWS; r++) for (let c = 1; c <= 2; c++) {
        if (canPlacePlant(state, r, c) && plantAt(state, 'sunflower', r, c).ok) return;
      }
    }
    for (const z of state.zombies) {
      if (z.isBoss) continue;
      const r = z.row;
      const defended = state.plants.some(p => p.row === r && atkTypes.includes(p.type));
      if (!defended && z.x < 360) {
        if (state.sun >= 75 && canPlacePlant(state, r, 2) && plantAt(state, 'squash', r, 2).ok) return;
        if (state.sun >= 25 && canPlacePlant(state, r, 2) && plantAt(state, 'potatomine', r, 2).ok) return;
      }
      const nut = state.plants.some(p => p.row === r && (p.type === 'wallnut' || p.type === 'tallnut'));
      if (!nut && z.x < 320 && state.sun >= 50 && canPlacePlant(state, r, 2) && plantAt(state, 'wallnut', r, 2).ok) return;
    }
  }

  /* ============================ 主模拟 ============================ */
  function step(state, dt) {
    if (!state || state.over) return state;
    dt = Math.max(0, Math.min(Number(dt) || 0, 0.05));
    if (dt === 0) return state;
    state.time += dt;
    const m = state.mod;
    const online = state.mode === 'online';

    // 联机：75 秒时的第三份月相祝福
    if (online && !state.buffRefilled && state.time >= state.buffRefillAt) {
      if (state.buffs.plant.length < 3) rollBuffs(state, 'plant', 1);
      if (state.buffs.zombie.length < 3) rollBuffs(state, 'zombie', 1);
      state.buffRefilled = true;
      addFloater(state, CW / 2, 34, '月相祝福降临 · 双方获得第三份祝福', '#ffe6a0', 2.0);
    }

    // 对话
    if (state.dialogue.active) {
      state.dialogue.timer += dt;
      const last = state.dialogue.idx === state.dialogue.queue.length - 1;
      if (state.dialogue.timer >= (last ? 2.6 : 2.3)) {
        state.dialogue.timer = 0; state.dialogue.idx++;
        if (state.dialogue.idx >= state.dialogue.queue.length) state.dialogue.active = false;
      }
    }

    for (const t in state.plantCds) {
      state.plantCds[t] -= dt;
      if (state.plantCds[t] <= 0) delete state.plantCds[t];
    }
    if (state.bossMoveCd > 0) state.bossMoveCd = Math.max(0, state.bossMoveCd - dt);

    // 僵尸方脑力自然恢复
    const zInterval = 8 * (m.zSunIntervalMul || 1);
    state.zSunTimer += dt;
    if (state.zSunTimer >= zInterval) {
      state.zSunTimer -= zInterval;
      state.zSun = Math.min(MAX_RESOURCE, state.zSun + 15 + m.zSunBonus);
    }
    // 植物方「丰收」祝福
    if (m.harvestInterval > 0) {
      state.harvestTimer -= dt;
      if (state.harvestTimer <= 0) {
        state.harvestTimer += m.harvestInterval;
        const gain = Math.min(m.harvestAmount, MAX_RESOURCE - state.sun);
        state.sun += gain;
        addFloater(state, 78, 36, '丰收 +' + gain, '#ffe37a', 1.3);
      }
    }

    // 单机 / 无尽：自动波次
    if (!online && !state.bossSpawned) {
      state.waveTimer -= dt;
      if (state.spawnQueue > 0 && state.waveTimer <= 0) {
        spawnZombieAuto(state);
        state.spawnQueue--;
        state.waveTimer = 2.2;
      }
      if (state.spawnQueue === 0 && state.zombies.length === 0) {
        if (state.mode === 'endless') {
          state.wave++;
          if (state.wave % 10 === 0) {
            spawnBoss(state);
          } else {
            state.spawnQueue = 4 + state.wave * 2;
            state.waveTimer = 2.5;
          }
        } else if (state.wave < state.maxWave - 1) {
          state.wave++;
          state.spawnQueue = 4 + state.wave * 2;
          state.waveTimer = 2.5;
        } else if (state.wave === state.maxWave - 1) {
          state.wave = state.maxWave;
          spawnBoss(state);
        }
      }
    }
    if (state.over) return state;

    // 植物行为
    const plantSnapshot = state.plants.slice();
    for (const p of plantSnapshot) {
      if (p.hp <= 0) continue;
      p.anim += dt;
      p.shake = Math.max(0, (p.shake || 0) - dt);
      const frozen = p.frozenUntil > state.time;
      const def = PLANT_DEF[p.type];
      if (!def) continue;

      if (def.kind === 'sun' && !frozen) {
        p.sunTimer -= dt;
        if (p.sunTimer <= 0) {
          p.sunTimer = def.sunTimer;
          state.suns.push({
            id: uid(state), x: p.col * CELL_W + CELL_W / 2, y: p.row * CELL_H + 30, vy: 20,
            value: Math.round(def.sunValue * m.sunProduceMul), life: 9
          });
        }
      }
      if (def.kind === 'shoot' && !frozen) {
        if (p.type === 'cactus') {
          const cx = p.col * CELL_W + CELL_W / 2;
          const near = state.zombies.some(z => z.row === p.row && !z.underground && !z.flying && Math.abs(z.x - cx) < CELL_W * 1.6);
          p.melee = near;
          if (near) {
            p.tickTimer = (p.tickTimer || 0) - dt;
            if (p.tickTimer <= 0) {
              p.tickTimer = def.tickCd;
              for (const z of state.zombies) {
                if (z.row === p.row && !z.underground && !z.flying && Math.abs(z.x - cx) < CELL_W * 1.6) {
                  z.hp -= def.tickDmg * m.dmgMul;
                }
              }
            }
          } else {
            p.shootTimer -= dt;
            const ahead = state.zombies.some(z => z.row === p.row && !z.underground && z.x > cx);
            if (p.shootTimer <= 0 && ahead) {
              p.shootTimer = def.shootTimer;
              state.peas.push({
                id: uid(state), row: p.row, x: cx + 18, y: p.row * CELL_H + CELL_H / 2 - 10,
                dmg: def.dmg * m.dmgMul, pea: def.pea, dir: 1
              });
            }
          }
        } else {
          p.shootTimer -= dt;
          const cx = p.col * CELL_W + CELL_W / 2;
          const ahead = state.zombies.some(z => z.row === p.row && !z.underground && z.x > cx);
          const behind = state.zombies.some(z => z.row === p.row && !z.underground && z.x < cx);
          if (p.shootTimer <= 0 && (ahead || (def.double && behind))) {
            p.shootTimer = def.shootTimer;
            const torch = state.plants.some(t => t.row === p.row && t.col === p.col + 1 && t.type === 'torchwood');
            const pea = torch ? 'fire' : def.pea;
            const dmg = (torch ? def.dmg * 2 : def.dmg) * m.dmgMul;
            const baseX = cx, y = p.row * CELL_H + CELL_H / 2 - 10;
            const fire = (dir, off) => state.peas.push({
              id: uid(state), row: p.row, x: baseX + off * dir, y, dmg, pea, dir,
              chain: def.chain || 0
            });
            if (ahead) {
              const shots = def.shots || 1;
              for (let s = 0; s < shots; s++) fire(1, 18 + s * 14);
            }
            if (def.double && behind) fire(-1, 18);
          }
        }
      }
      if (def.kind === 'lob' && !frozen) {
        p.lobTimer -= dt;
        let target = null;
        for (const z of state.zombies) {
          if (z.row !== p.row || z.underground || z.hp <= 0) continue;
          const cx = p.col * CELL_W + CELL_W / 2;
          if (z.x > cx && (!target || z.x < target.x)) target = z;
        }
        if (p.lobTimer <= 0 && target) {
          p.lobTimer = def.lobTimer;
          state.melons.push({
            id: uid(state), row: p.row, col: p.col, kind: p.type,
            x: p.col * CELL_W + 20, y: p.row * CELL_H + 20,
            dmg: def.dmg * m.dmgMul, targetX: target.x, slow: !!def.slow
          });
        }
      }
      if (def.kind === 'chomp' && !frozen) {
        p.chewTimer -= dt;
        if (p.chewTimer <= 0) {
          const cx = p.col * CELL_W + CELL_W / 2;
          const victim = state.zombies.find(z => z.row === p.row && !z.isBoss && !z.underground && Math.abs(z.x - cx) < CELL_W * 1.1 && !z.flying);
          const boss = state.zombies.find(z => z.isBoss && z.row === p.row && Math.abs(z.x - cx) < CELL_W * 1.4);
          if (victim) { victim.hp = 0; p.chewTimer = def.chewCd; }
          else if (boss) { boss.hp -= 120 * m.dmgMul; p.chewTimer = def.chewCd; }
        }
      }
      if (def.kind === 'mine') {
        if (p.armTimer > 0) p.armTimer -= dt;
        else {
          const trig = state.zombies.find(z => z.row === p.row && !z.underground && Math.floor(z.x / CELL_W) === p.col);
          if (trig) {
            p.hp = 0;
            const cx = p.col * CELL_W + CELL_W / 2;
            for (const z of state.zombies) {
              if (z.row === p.row && !z.underground && Math.abs(z.x - cx) < CELL_W * 1.2) z.hp -= def.boomDmg * m.dmgMul;
            }
            state.booms.push({ x: cx, y: p.row * CELL_H + CELL_H / 2, row: p.row, life: 0.5, max: 0.5, color: p.type === 'pepper' ? '#ff5c36' : '#ffb347' });
          }
        }
      }
      if (def.kind === 'squash' && !p.used) {
        const cx = p.col * CELL_W + CELL_W / 2;
        const victims = state.zombies.filter(z => z.row === p.row && !z.isBoss && !z.underground && Math.abs(z.x - cx) < CELL_W * 1.8);
        if (victims.length) {
          for (const v of victims) v.hp = 0;
          p.used = true; p.hp = 0;
          state.booms.push({ x: cx, y: p.row * CELL_H + CELL_H / 2, row: p.row, life: 0.4, max: 0.4, color: '#b5e36b' });
        }
      }
      if (def.kind === 'spike' && !frozen) {
        p.tickTimer -= dt;
        if (p.tickTimer <= 0) {
          p.tickTimer = def.tickCd;
          for (const z of state.zombies) {
            if (z.row === p.row && !z.underground && Math.floor(z.x / CELL_W) === p.col) z.hp -= def.tickDmg * m.dmgMul;
          }
        }
      }
    }
    state.plants = state.plants.filter(p => p.hp > 0);
    if (state.over) return state;

    aiThink(state, dt);

    // 关卡 / 祝福自动拾取（AI 帮手）：让帮手真正帮上忙
    if (state.aiEnabled && !online && state.suns.length) {
      for (const s of state.suns.slice()) collectSun(state, s.id);
    }

    // 僵尸移动与术士施法
    for (const z of state.zombies) {
      if (z.hp <= 0) continue;
      if (z.underground && z.x < CW * 0.55) z.underground = false;
      const slowed = z.slowUntil > state.time;
      const swift = (z.type === 'imp' || z.type === 'pole' || z.type === 'runner') ? (1 + m.swiftBonus) : 1;
      const sp = z.speed * (slowed ? 0.5 : 1) * (z.underground ? 0.85 : 1) * m.speedMul * swift;
      if (z.moving !== false) { z.x -= sp * dt; z.walk += dt * 6; }

      if (z.type === 'mage' && z.hp > 0) {
        z.castCd = (z.castCd == null ? 4.6 : z.castCd) - dt;
        if (z.castCd <= 0) {
          const def = ZOMBIE_DEF.mage;
          let target = null;
          for (const p of state.plants) {
            if (p.row !== z.row || p.hp <= 0) continue;
            const cx = p.col * CELL_W + CELL_W / 2;
            if (cx < z.x && z.x - cx <= def.castRange && (!target || p.col > target.col)) target = p;
          }
          if (target) {
            z.castCd = def.castCd;
            const tx = target.col * CELL_W + CELL_W / 2;
            state.shadows.push({ id: uid(state), row: z.row, x: z.x - 18, targetX: tx, dmg: def.castDmg });
            addFloater(state, z.x - 20, z.row * CELL_H + 22, '暗影弹', '#cba4ff', 0.9);
          } else {
            z.castCd = 0.8;
          }
        }
      }

      if (z.x < 30) {
        const cart = state.carts.find(c => c.row === z.row);
        if (!cart || cart.used) {
          finishRound(state, 'zombie', 'house');
          break;
        } else if (!cart.active) {
          cart.active = true;
        } else if (z.x < cart.x - 12) {
          finishRound(state, 'zombie', 'house');
          break;
        }
      }
    }
    if (state.over) return state;

    // 小推车
    for (const c of state.carts) {
      if (c.active && !c.used) {
        c.x += 320 * dt;
        for (const z of state.zombies) {
          if (z.row === c.row && !z.isBoss && !z.flying) z.hp = 0;
        }
        if (c.x > CW + 40) c.used = true;
      }
    }

    // 投射物移动
    for (const p of state.peas) p.x += 260 * dt * (p.dir || 1);
    for (const mel of state.melons) {
      mel.x += 180 * dt;
      const progress = Math.max(0, Math.min(1, (mel.x - mel.col * CELL_W) / 100));
      mel.y -= Math.sin(progress * Math.PI) * 30 * dt;
    }
    for (const b of state.bossBalls) b.x -= 160 * dt;
    for (const s of state.shadows) s.x -= 210 * dt;

    // 僵王喷球
    const boss = state.zombies.find(z => z.isBoss && z.hp > 0);
    if (boss) {
      state.ballTimer -= dt;
      if (state.ballTimer <= 0 && state.bossBallCount < state.bossBallMax) {
        state.ballTimer = 15;
        state.bossBallCount++;
        const kind = rand(state) < 0.5 ? 'fire' : 'ice';
        const occupied = [...new Set(state.plants.map(p => p.row))];
        const row = occupied.length ? occupied[randInt(state, occupied.length)] : randInt(state, ROWS);
        state.bossBalls.push({
          id: uid(state), row, x: boss.x - 40,
          targetX: Math.floor(COLS / 2) * CELL_W + CELL_W / 2, kind
        });
        addFloater(state, boss.x - 40, row * CELL_H + 24, kind === 'fire' ? '炽焰弹！' : '寒冰弹！', kind === 'fire' ? '#ffb17a' : '#b6e6ff', 1.1);
      }
    }

    // 保底阳光
    state.bonusSunTimer -= dt;
    if (state.bonusSunTimer <= 0) {
      state.bonusSunTimer = Math.max(3, 8 - m.bonusSunReduce) * (m.sunFallMul || 1);
      const row = randInt(state, ROWS), col = randInt(state, COLS);
      state.suns.push({ id: uid(state), x: col * CELL_W + CELL_W / 2, y: row * CELL_H + 30, vy: 20, value: 10, life: 10 });
    }
    for (const s of state.suns) {
      s.y += s.vy * dt; s.life -= dt;
      if (s.y > CH - 20) s.vy = 0;
    }
    state.suns = state.suns.filter(s => s.life > 0);
    for (const f of state.floaters) { f.y -= 22 * dt; f.life -= dt; }
    state.floaters = state.floaters.filter(f => f.life > 0);
    for (const b of state.booms) b.life -= dt;
    state.booms = state.booms.filter(b => b.life > 0);
    for (const h of state.hits) h.life -= dt;
    state.hits = state.hits.filter(h => h.life > 0);
    for (const b of state.bolts) b.life -= dt;
    state.bolts = state.bolts.filter(b => b.life > 0);
    for (const e of state.emotes) { e.t += dt; e.life -= dt; }
    state.emotes = state.emotes.filter(e => e.life > 0);
    state.sun = Math.min(MAX_RESOURCE, state.sun);

    // 碰撞
    collidePeas(state);
    collideMelons(state);
    collideShadows(state);
    collideZombiePlant(state, dt);
    collideBossBalls(state);

    const zombiesBefore = state.zombies.length;
    state.zombies = state.zombies.filter(z => z.hp > 0);
    state.stats.zombiesDefeated += zombiesBefore - state.zombies.length;

    if (state.bossSpawned && !state.zombies.some(z => z.isBoss)) {
      if (state.mode === 'endless') {
        state.bossSpawned = false;
      } else if (!state.over) {
        finishRound(state, 'plant', 'boss');
      }
    }
    return state;
  }

  return {
    VERSION, COLS, ROWS, CELL_W, CELL_H, CW, CH, MAX_PER_ROW, MAX_RESOURCE, MAX_WAVES, SERIES_ROUNDS, WINS_NEEDED,
    PLANT_BASE_CD, BOSS_MELEE_DMG, BUFF_REFILL_AT,
    MAPS, ROUND_RULES, PLANT_DEF, ZOMBIE_DEF, PLANT_ORDER, ZOMBIE_ORDER, CARD_ORDER, ZCARD_ORDER,
    PLANT_LABELS, ZOMBIE_LABELS, PLANT_INFO, ZOMBIE_INFO, PLANT_BUFFS, ZOMBIE_BUFFS, EMOJIS, CHAT_PRESETS, ERRORS,
    ruleForRound, mapForRound, createState, step, defaultMod, applyBuff,
    plantAt, shovelAt, collectSun, deployZombie, spawnBoss, bossMove, addEmote, finishRound,
    canPlacePlant, canDeployRow, rowZombieCount, getPlantCooldown, inBounds
  };
});
