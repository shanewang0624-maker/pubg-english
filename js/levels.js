/* ==========================================================================
 * 和平精英 · 地铁逃生英语版 V2
 * js/levels.js —— 关卡与词库配置
 *
 * 扩到第 20 关只需要在 METRO_LEVELS 里继续 push 新对象，
 * 引擎不认关卡号，只认 flow / words / 各阶段配置。
 * ========================================================================== */

(function () {
  'use strict';

  /* 固定 26 个贴图资源名（与 assets/ 清单一一对应）
     assets/<name>.webp 优先，缺失自动退 assets/<name>.png，
     再缺失则渲染 Canvas 兜底图，绝不白屏。 */
  /* 预载分两批：
     CORE  = 跑酷立即可用的（主角、道具），首屏只等这一批；
     EXTRA = 6 张背景 + 24 个单词图，开屏之后在后台慢慢灌。
     这样首屏请求从 48 个 / 2.6MB 降到 10 个 / 约 0.5MB。 */
  window.METRO_ASSET_CORE = [
    // 跑步精灵图排最前：体积最大（183K），预热里最先抢到连接
    'hero_run_sheet', 'hero_run1', 'hero_run2', 'hero_jump', 'hero_slide',
    // 道具与敌人 7
    'prop_crate', 'prop_barricade', 'prop_bot', 'prop_safe', 'prop_gold', 'prop_rifle', 'prop_boss_mech'
  ];

  window.METRO_ASSET_EXTRA = [
    // 场景背景 6
    'bg_level1', 'bg_level2', 'bg_level3', 'bg_level4', 'bg_level5', 'bg_level6',
    // 单词卡片图 24
    'word_map', 'word_bag', 'word_box', 'word_sun',
    'word_dog', 'word_cat', 'word_jump', 'word_run',
    'word_red', 'word_gold', 'word_hat', 'word_bat',
    'word_bike', 'word_cake', 'word_kite', 'word_rope',
    'word_ship', 'word_star', 'word_fish', 'word_frog',
    'word_vest', 'word_mask', 'word_chip', 'word_win'
  ];

  window.METRO_ASSET_LIST = window.METRO_ASSET_CORE.concat(window.METRO_ASSET_EXTRA);
  

  /* 一个词 = 英文 + 中文 + 贴图名 + 兜底 emoji */
  function word(en, zh, emoji, img) {
    return { id: en, en: en, zh: zh, emoji: emoji, img: img || ('word_' + en) };
  }

  /* 三套配色，按关卡换氛围 */
  var THEMES = {
    station: {
      sky: ['#0b1a24', '#12303c', '#1d4a52'],
      fog: 'rgba(120, 220, 210, 0.055)',
      floor: ['#182a30', '#0b1418'],
      rail: '#8fd6cf',
      light: '#66e6d2',
      accent: '#f5b942',
      sleeper: 'rgba(150, 205, 200, 0.16)',
      pillar: '#0e2229',
      rim: 'rgba(102,230,210,0.32)'   // 贴图边缘环境光：荒岛冷蓝
    },
    train: {
      sky: ['#1a1208', '#2e2011', '#4a3418'],
      fog: 'rgba(255, 190, 110, 0.06)',
      floor: ['#2a2015', '#120d07'],
      rail: '#d9b070',
      light: '#ffb95e',
      accent: '#ffcf6b',
      sleeper: 'rgba(230, 190, 120, 0.16)',
      pillar: '#1a1309',
      rim: 'rgba(255,185,94,0.32)'    // 车厢暖锈
    },
    vault: {
      sky: ['#1d0a0e', '#38131a', '#5a1b1d'],
      fog: 'rgba(255, 90, 95, 0.07)',
      floor: ['#2a1418', '#120709'],
      rail: '#e08a7a',
      light: '#ff6b5e',
      accent: '#ffd166',
      sleeper: 'rgba(240, 150, 130, 0.15)',
      pillar: '#1d0a0d',
      rim: 'rgba(255,107,94,0.32)'    // 金库琥珀红
    },
    market: {
      sky: ['#12081a', '#241033', '#3d1a4a'],
      fog: 'rgba(220, 130, 255, 0.06)',
      floor: ['#1a0f22', '#0a0508'],
      rail: '#d08ab8',
      light: '#c86bff',
      accent: '#ffcf6b',
      sleeper: 'rgba(210, 140, 200, 0.16)',
      pillar: '#140a1c',
      rim: 'rgba(200,107,255,0.30)'    // 黑市霓虹紫
    },
    ice: {
      sky: ['#061018', '#0c2436', '#12475e'],
      fog: 'rgba(130, 220, 255, 0.07)',
      floor: ['#122430', '#060d13'],
      rail: '#8fdcff',
      light: '#66c8ff',
      accent: '#a8ecff',
      sleeper: 'rgba(150, 220, 240, 0.16)',
      pillar: '#08161f',
      rim: 'rgba(102,200,255,0.32)'    // 冰蓝
    },
    mech: {
      sky: ['#160a0a', '#2a0f0f', '#481818'],
      fog: 'rgba(255, 120, 90, 0.07)',
      floor: ['#241314', '#0e0607'],
      rail: '#e88a72',
      light: '#ff6a5a',
      accent: '#ffd166',
      sleeper: 'rgba(240, 150, 130, 0.15)',
      pillar: '#180a0b',
      rim: 'rgba(255,106,90,0.34)'     // 机甲警报红
    },
    /* S2 第 9 关：补给仓库 —— 铁皮厂房暖黄，混凝土地面 */
    warehouse: {
      sky: ['#1b1408', '#2a2113', '#3d3320'],
      fog: 'rgba(255, 205, 140, 0.06)',
      floor: ['#2f2a22', '#15120d'],
      rail: '#d8b884',
      light: '#ffc879',
      accent: '#ffd166',
      sleeper: 'rgba(230, 200, 160, 0.15)',
      pillar: '#191307',
      rim: 'rgba(216,184,132,0.30)'    // 厂房暖光
    },
    /* S2 第 8 关：极速公路 —— 沙漠黄昏，橙沙配远山 */
    highway: {
      sky: ['#241206', '#3a1d0c', '#5c3013'],
      fog: 'rgba(255, 190, 120, 0.07)',
      floor: ['#3a3026', '#1d1712'],
      rail: '#e0b070',
      light: '#ffb25e',
      accent: '#ffd166',
      sleeper: 'rgba(240, 200, 150, 0.16)',
      pillar: '#1c120a',
      rim: 'rgba(255,178,94,0.32)'    // 沙漠落日
    },
    /* S2 第 7 关：迷雾营地 —— 灰绿雾 + 探照灯暖黄，和 S1 六关都拉开 */
    camp: {
      sky: ['#0d1512', '#16241d', '#24382c'],
      fog: 'rgba(180, 220, 190, 0.075)',
      floor: ['#1b2620', '#080e0b'],
      rail: '#9fc4a8',
      light: '#cfe8b8',
      accent: '#ffcf6b',
      sleeper: 'rgba(170, 210, 180, 0.16)',
      pillar: '#101a15',
      rim: 'rgba(207,232,184,0.30)'    // 营地雾绿
    }
  };

  window.METRO_LEVELS = [
    /* ------------------------------------------------------------------ 第 1 关 */
    {
      id: 1,
      name: '荒岛地铁站',
      tagline: '听音切道 · 破箱推进',
      bg: 'bg_level1',
      theme: THEMES.station,
      words: [
        word('map', '地图', '🗺️'),
        word('bag', '背包', '🎒'),
        word('box', '箱子', '📦'),
        word('sun', '太阳', '☀️')
      ],
      flow: ['loadout', 'parkour', 'scope', 'evac'],
      parkour: {
        waves: 6,          // 总波数
        twoCrateWaves: 2,  // 其中两箱（留一条空道）的波数
        barricades: 0,     // 路障波（第 2 关起用）
        gold: false,       // 是否刷大金箱
        baseSpeed: 0.332,  // 1.02/(0.332*1.28)≈2.4s 纯推进，含子弹时间约 2.75s
        bulletTimeAt: 0.30
      },
      scope: { rounds: 4, options: 2 },
      reward: { crate: 100, hit: 120, clear: 600 }
    },

    /* ------------------------------------------------------------------ 第 2 关 */
    {
      id: 2,
      name: '废弃车厢区',
      tagline: '听指令跳跃 · 密码箱推理',
      bg: 'bg_level2',
      theme: THEMES.train,
      words: [
        word('dog', '小狗', '🐶'),
        word('cat', '小猫', '🐱'),
        word('jump', '跳', '🦘'),
        word('run', '跑', '🏃')
      ],
      flow: ['loadout', 'parkour', 'cipher', 'evac'],
      parkour: {
        waves: 7,
        twoCrateWaves: 2,
        barricades: 2,     // 刷 2 次跨轨路障，必须跳
        gold: false,
        baseSpeed: 0.341,
        bulletTimeAt: 0.30
      },
      cipher: {
        // 线索图 → 正确答案。emoji 充当线索图，后期可换成 assets 里的写实图
        clues: [
          { hint: '🦴', text: '地上有根骨头，箱子该给谁开？', answer: 'dog' },
          { hint: '🐟', text: '还有一条小鱼，这次是谁的？', answer: 'cat' }
        ],
        wrong: ['jump', 'run']
      },
      reward: { crate: 100, hit: 120, cipher: 1000, clear: 700 }
    },

    /* ------------------------------------------------------------------ 第 3 关 */
    {
      id: 3,
      name: '辐射区金库',
      tagline: '六格背包 · 拼读装枪',
      bg: 'bg_level3',
      theme: THEMES.vault,
      words: [
        word('red', '红色', '🟥'),
        word('gold', '金色', '🪙'),
        word('hat', '帽子', '🎩'),
        word('bat', '球拍', '🏏')
      ],
      flow: ['loadout', 'parkour', 'scope', 'armory', 'evac'],
      parkour: {
        waves: 7,
        twoCrateWaves: 1,
        barricades: 1,
        gold: true,        // 刷大金箱
        baseSpeed: 0.346,
        bulletTimeAt: 0.30
      },
      scope: { rounds: 4, options: 3, goldRound: 2 },
      armory: {
        // 拼读目标词：从本关词里选，字母顺序装到枪槽
        targets: ['hat', 'bat'],
        rewardCoins: 800
      },
      reward: { crate: 100, gold: 500, hit: 150, goldHit: 500, clear: 900 }
    },

    /* ------------------------------------------------------------------ 第 4 关 */
    {
      id: 4,
      name: '迷雾地下黑市',
      tagline: '热成像索敌 · 黑市暗流',
      bg: 'bg_level4',
      theme: THEMES.market,
      words: [
        word('bike', '自行车', '🚲'),
        word('cake', '蛋糕', '🎂'),
        word('kite', '风筝', '🪁'),
        word('rope', '绳索', '🪢')
      ],
      flow: ['loadout', 'parkour', 'scope', 'evac'],
      parkour: {
        waves: 6, twoCrateWaves: 2, barricades: 1, gold: false,
        baseSpeed: 0.334, bulletTimeAt: 0.30
      },
      // night: 倍镜切夜视/热成像（绿底 + 热源橙红 + 扫描线）
      scope: { rounds: 4, options: 3, night: true },
      reward: { crate: 100, hit: 150, clear: 700 }
    },

    /* ------------------------------------------------------------------ 第 5 关 */
    {
      id: 5,
      name: '冰封核电站隧道',
      tagline: '冰面加速 · 激光破冰',
      bg: 'bg_level5',
      theme: THEMES.ice,
      words: [
        word('ship', '轮船', '🚢'),
        word('star', '星星', '⭐'),
        word('fish', '鱼', '🐟'),
        word('frog', '青蛙', '🐸')
      ],
      flow: ['loadout', 'parkour', 'cipher', 'scope', 'evac'],
      // ice: 跑道上刷冰面加速带
      parkour: {
        waves: 6, twoCrateWaves: 2, barricades: 2, gold: false,
        baseSpeed: 0.339, bulletTimeAt: 0.30, ice: true
      },
      scope: { rounds: 4, options: 3 },
      cipher: {
        laser: true,          // 激光破冰门：答对一格充能，满格融冰
        clues: [
          { hint: '🐟', text: '冰层下有鱼群游过，箱子里是它？', answer: 'fish' },
          { hint: '⭐', text: '冰晶折射出五道光，最亮那个是什么？', answer: 'star' },
          { hint: '🚢', text: '冰面远处漂来一艘大船，它是什么？', answer: 'ship' },
          { hint: '🐸', text: '冰棱里冻着一只会跳的小家伙，是它？', answer: 'frog' }
        ]
      },
      reward: { crate: 110, hit: 160, clear: 800 }
    },

    /* ------------------------------------------------------------------ 第 6 关 */
    {
      id: 6,
      name: '重装机甲指挥中心',
      tagline: '三处弱点 · 终局决战',
      bg: 'bg_level6',
      theme: THEMES.mech,
      words: [
        word('vest', '防弹衣', '🦺'),
        word('mask', '面罩', '😷'),
        word('chip', '芯片', '💾'),
        word('win', '胜利', '🏆')
      ],
      flow: ['loadout', 'parkour', 'scope', 'armory', 'evac'],
      parkour: {
        waves: 7, twoCrateWaves: 2, barricades: 2, gold: true,
        baseSpeed: 0.348, bulletTimeAt: 0.30
      },
      // boss: 3 处弱点各一轮，击破全部才算通关
      scope: { rounds: 3, options: 3, boss: true },
      armory: {
        targets: ['vest', 'mask', 'chip'],
        rewardCoins: 900
      },
      reward: { crate: 120, gold: 600, hit: 180, goldHit: 600, clear: 1000 }
    },

    /* ------------------------------------------------------------------ 第 7 关（S2 第一关） */
    {
      id: 7,
      season: 's2',
      name: '迷雾营地',
      tagline: '电台短句 · 完形射击',
      bg: 'bg/zone7_camp',   // 16:9 营地全景：跑酷/开镜当背景
      thumb: 'bg/zone7_thumb', // 大厅窄条封面（480x270）
      ver: 's2_1',             // 新素材统一版本号
      bgDim: 0.34,             // 夕阳全景偏亮：跑酷时整体压暗一档，保住跑道对比
      theme: THEMES.camp,
      words: [
        word('open', '打开', '🔓'),
        word('find', '找到', '🔍'),
        word('look', '看', '👀'),
        word('hide', '躲藏', '🫣')
      ],
      flow: ['loadout', 'parkour', 'scope', 'evac'],
      parkour: {
        waves: 6, twoCrateWaves: 2, barricades: 1, gold: false,
        baseSpeed: 0.337, bulletTimeAt: 0.30
      },
      /* mix：前 2 波听单词打靶，后 2 波电台完形（挖空句子 + 动词靶标） */
      scope: { rounds: 4, options: 3, mix: ['word', 'word', 'cloze', 'cloze'] },
      /* 电台短句：复现 S1 旧词 box / map，动词取本关新词 */
      phrases: [
        { id: 'p_open_box', en: 'Open the box.', zh: '打开箱子。', verb: 'open', blankAt: 0,
          words: ['Open', 'the', 'box.'] },
        { id: 'p_find_map', en: 'Find the map.', zh: '找到地图。', verb: 'find', blankAt: 0,
          words: ['Find', 'the', 'map.'] }
      ],
      reward: { crate: 110, hit: 160, clear: 820 }
    },

    /* ------------------------------------------------------------------ 第 8 关（S2 第二关） */
    {
      id: 8,
      season: 's2',
      name: '极速公路',
      tagline: '电台口令 · 高速追击',
      bg: 'bg/zone8_highway',
      thumb: 'bg/zone8_thumb',
      ver: 's2_2',
      bgDim: 0.18,            // 有了路面叠加，背景只轻压，别把黄昏压死
      trackOverlay: true,     // 横图公路走向与引擎车道不一致，竖屏也叠半透明路面
      theme: THEMES.highway,
      words: [
        word('go', '出发', '➡️'),
        word('stop', '停下', '✋'),
        word('fast', '快', '⚡'),
        word('safe', '安全', '🛡️')
      ],
      flow: ['loadout', 'parkour', 'scope', 'evac'],
      parkour: {
        waves: 6, twoCrateWaves: 2, barricades: 1, gold: false,
        baseSpeed: 0.345, bulletTimeAt: 0.30
      },
      /* 前 2 波单词打靶，后 2 波电台完形：Run ____! / ____ and hide. */
      scope: { rounds: 4, options: 3, mix: ['word', 'word', 'cloze', 'cloze'] },
      phrases: [
        { id: 'p_run_fast', en: 'Run fast!', zh: '快跑！', verb: 'fast', blankAt: 1,
          words: ['Run', 'fast!'] },
        { id: 'p_stop_hide', en: 'Stop and hide.', zh: '停下躲好。', verb: 'stop', blankAt: 0,
          words: ['Stop', 'and', 'hide.'] }
      ],
      reward: { crate: 115, hit: 165, clear: 840 }
    },

    /* ------------------------------------------------------------------ 第 9 关（S2 第三关） */
    {
      id: 9,
      season: 's2',
      name: '补给仓库',
      tagline: '电台短句 · 仓储突围',
      bg: 'bg/zone9_warehouse',
      thumb: 'bg/zone9_thumb',
      ver: 's2_3',
      bgDim: 0.22,            // 厂房本来就暖，只轻压
      trackOverlay: true,     // 横图的中庭透视和引擎车道对不上，竖屏也叠路面
      theme: THEMES.warehouse,
      words: [
        word('big', '大的', '🎒'),
        word('hot', '热的', '🔥'),
        word('cold', '冷的', '🧊'),
        word('good', '好的', '👍')
      ],
      flow: ['loadout', 'parkour', 'scope', 'evac'],
      parkour: {
        waves: 6, twoCrateWaves: 2, barricades: 1, gold: false,
        baseSpeed: 0.341, bulletTimeAt: 0.30
      },
      /* 挖空位置：It is a ____ bag.（big）/ A gold ____!（star） */
      scope: { rounds: 4, options: 3, mix: ['word', 'word', 'cloze', 'cloze'] },
      phrases: [
        { id: 'p_big_bag', en: 'It is a big bag.', zh: '这是一个大背包。', verb: 'big', blankAt: 3,
          words: ['It', 'is', 'a', 'big', 'bag.'] },
        { id: 'p_gold_star', en: 'A gold star!', zh: '一颗金星！', verb: 'star', blankAt: 2,
          words: ['A', 'gold', 'star!'] }
      ],
      reward: { crate: 120, hit: 170, clear: 860 }
    }
  ];

  /* ---------------- 赛季分区：大厅按它切「S1 / S2」两套战区列表 ---------------- */
  window.METRO_SEASONS = [
    { id: 's1', name: 'S1 基础战区', range: '1-6关' },
    { id: 's2', name: 'S2 进阶战区', range: '7-12关' }
  ];

  /* S2 未开放关卡：只在大厅占位显示「敬请期待」，不进 LEVELS，
     所以不会参与解锁、词库、奖励、资源预载任何逻辑。 */
  window.METRO_SOON = [
    { id: 10, season: 's2', name: '秘密地堡' },
    { id: 11, season: 's2', name: '战地营房' },
    { id: 12, season: 's2', name: '空军基地' }
  ];

  /* 供引擎快速按 id 取关 */
  window.METRO_LEVEL_BY_ID = {};
  window.METRO_LEVELS.forEach(function (lv) { window.METRO_LEVEL_BY_ID[lv.id] = lv; });
})();
