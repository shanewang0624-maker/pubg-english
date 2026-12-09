/* ==========================================================================
 * js/engine.js —— 2.5D 地铁跑酷 / 开镜 / 密码箱 / 拼读装枪 引擎
 * ========================================================================== */

(function () {
  'use strict';

  var LEVELS = window.METRO_LEVELS;
  var ASSET_LIST = window.METRO_ASSET_LIST;
  var ASSET_CORE = window.METRO_ASSET_CORE || ASSET_LIST;
  var ASSET_EXTRA = window.METRO_ASSET_EXTRA || [];
  var S = window.Sound;

  /* 中文引导的会话级「只播一次」标记：欢迎语与跑酷开场各一次，避免每局啰嗦 */
  var guideOnce = {};
  function guideOncePlay(name, opt) {
    if (guideOnce[name]) return false;
    if (S && S.playGuide && S.playGuide(name, opt)) { guideOnce[name] = true; return true; }
    return false;
  }
  /* 任何作答/切页都先掐掉复读，防止切页后后台还在念 */
  function stopRepeat() { if (S && S.stopWordRepeat) S.stopWordRepeat(); }

  /* ---------------------------------------------------------- 电台短句
     key = 音频文件名（p_ 前缀），text 给 TTS 兜底用，绝不会把文件名念出来。 */
  /* 电台短句的挖空位置：blankAt 指定第几个词被挖掉，
     答案 id 就是那个词去掉标点后的小写形式（Open the box. -> open）。 */
  function phraseBlank(ph) {
    var at = ph.blankAt | 0;
    if (at < 0 || at >= (ph.words || []).length) at = 0;
    var id = String(ph.words[at]).replace(/[^a-zA-Z']/g, '').toLowerCase();
    return { at: at, id: id };
  }

  function phraseBlankText(ph) {
    var at = phraseBlank(ph).at;
    return (ph.words || []).map(function (w, i) {
      if (i !== at) return w;
      /* 挖走单词但把标点留下：Run ____! 而不是 Run ____ */
      var tail = String(w).replace(/^[A-Za-z']+/, '');
      return '____' + tail;
    }).join(' ');
  }

  function speakPhrase(ph, mode) {
    if (!ph) return false;
    var key = typeof ph === 'string' ? ph : ph.id;
    var text = typeof ph === 'string' ? '' : ph.en;
    if (!key) return false;
    if (S.speakPhrase) return S.speakPhrase(key, { mode: mode || 'normal', text: text });
    if (S.speakWord) return S.speakWord(key, { mode: mode || 'normal' });
    return false;
  }

  /* 电台播报时让小特工「倾听呼吸」重新起一口气（同一 animation 重触发） */
  function agentListenPulse() {
    if (!agentRefs()) return;
    agentShow('listen');
    if (agentImg) {
      agentImg.style.animation = 'none';
      void agentImg.offsetWidth;
      agentImg.style.animation = '';
    }
  }

  /* ================================================================ 小特工立绘
   * 一个节点四态复用：listen 常驻、praise/retry 停留 1.6s 自动收起、victory 常驻。
   * webp 优先、png 兜底；再失败就只剩空白（不抛错、不挡任何操作）。 */
  var AGENT_SRC = {
    listen:  'assets/agent_listen',
    praise:  'assets/agent_praise',
    retry:   'assets/agent_cheer',
    cheer:   'assets/agent_cheer',
    victory: 'assets/agent_victory'
  };
  var AGENT_VER = 'mummy1';
  var agentEl = null, agentImg = null, agentPick = '', agentTimer = null;

  function agentRefs() {
    if (!agentEl) agentEl = $('agent');
    if (!agentImg) agentImg = $('agent-img');
    return !!(agentEl && agentImg);
  }

  function agentHide() {
    if (agentTimer) { clearTimeout(agentTimer); agentTimer = null; }
    if (agentRefs()) agentEl.className = 'agent';
    agentPick = '';
  }

  function agentShow(state, holdMs) {
    var base = AGENT_SRC[state];
    if (!base || !agentRefs()) return;
    if (agentPick !== state) {
      agentPick = state;
      agentImg.onerror = function () {
        this.onerror = null;
        this.src = base + '.png?v=' + AGENT_VER;
      };
      agentImg.src = base + '.webp?v=' + AGENT_VER;
    }
    agentEl.className = 'agent show ' + state;
    if (agentTimer) { clearTimeout(agentTimer); agentTimer = null; }
    if (holdMs) agentTimer = setTimeout(agentHide, holdMs);
  }

  /* ================================================================ 过场视频
   * 三段静音过场：每日空投 / 第 6 关 BOSS / 直升机撤离。
   * 自动播放被拦、1.2s 没起播、或时长 1.3 倍仍没 ended，都直接放行，
   * 绝不把流程卡在遮罩里；切屏/回大厅立刻 pause + 归零 + 收起。 */
  var CUT_VER = 'cut3';
  var CUT_SRC = {
    airdrop: 'assets/videos/cutscene_airdrop',
    boss: 'assets/videos/cutscene_boss',
    evac: 'assets/videos/cutscene_evac'
  };
  var cutOverlay = null, cutVideoEl = null, cutBgEl = null, cutSoundEl = null, cutActive = false;
  var cutDone = null, cutStartWatch = null, cutHardStop = null;

  function cutNode() {
    if (!cutOverlay) {
      cutOverlay = $('cutscene');
      cutVideoEl = $('cut-video');
      cutBgEl = $('cut-bg');
      cutSoundEl = $('cut-sound');
      if (cutSoundEl) cutSoundEl.addEventListener('click', function (e) { e.stopPropagation(); unmuteCut(true); });
      if (cutVideoEl) cutVideoEl.addEventListener('pointerdown', function () { unmuteCut(false); });
      var sk = $('cut-skip');
      if (sk) sk.addEventListener('click', function () { cutStop(true); });
      if (cutVideoEl) {
        cutVideoEl.addEventListener('ended', function () { cutStop(false); });
        cutVideoEl.addEventListener('error', function () { cutStop(true); });
        cutVideoEl.addEventListener('loadedmetadata', function () {
          clearTimeout(cutHardStop);
          var d = cutVideoEl.duration;
          if (!isFinite(d) || d <= 0) d = 12;
          cutHardStop = setTimeout(function () { cutStop(true); }, (d * 1.3 + 2) * 1000);
        });
      }
    }
    return !!(cutOverlay && cutVideoEl);
  }

  /* 过场默认必须静音起播（微信/iOS 才允许自动播放），能开声就开；
     被策略拦住时露出「点一下开声音」，用户一点就在手势里解除静音。 */
  function unmuteCut(forcePlay) {
    if (!cutVideoEl) return;
    try {
      cutVideoEl.muted = false;
      cutVideoEl.volume = 1;
      if (cutSoundEl) cutSoundEl.hidden = true;
      if (forcePlay) {
        var p = cutVideoEl.play();
        if (p && p.catch) p.catch(function () {});
      }
    } catch (e) {}
  }

  function cutClearTimers() {
    clearTimeout(cutStartWatch); cutStartWatch = null;
    clearTimeout(cutHardStop); cutHardStop = null;
  }

  function cutHide() {
    cutClearTimers();
    if (cutVideoEl) {
      try { cutVideoEl.pause(); } catch (e) {}
      try { cutVideoEl.removeAttribute('src'); cutVideoEl.load(); } catch (e) {}
      try { cutVideoEl.currentTime = 0; } catch (e) {}
      try { cutVideoEl.muted = true; cutVideoEl.volume = 1; } catch (e) {}
    }
    if (cutSoundEl) cutSoundEl.hidden = true;
    if (S && S.exitLearn) S.exitLearn();
    if (cutBgEl) {
      try { cutBgEl.pause(); } catch (e) {}
      try { cutBgEl.removeAttribute('src'); cutBgEl.load(); } catch (e) {}
    }
    if (cutOverlay) {
      cutOverlay.classList.remove('show');
      cutOverlay.setAttribute('aria-hidden', 'true');
    }
  }

  /* 切屏清理：只收摊，不回调、不推进流程 */
  function cutsceneClose() {
    cutDone = null;
    if (cutActive || (cutOverlay && cutOverlay.classList.contains('show'))) {
      cutActive = false;
      cutHide();
    }
  }

  /* 收场并继续：skipped=true 表示跳过/超时/出错 */
  function cutStop(skipped) {
    if (!cutActive) return;
    cutActive = false;
    var cb = cutDone;
    cutDone = null;
    cutHide();
    if (cb) cb(!!skipped);
  }

  function playCutscene(name, onDone) {
    var src = CUT_SRC[name];
    if (!src || !cutNode()) { if (onDone) onDone(true); return; }
    cutsceneClose();                       // 先把上一段收干净
    cutActive = true;
    cutDone = onDone || null;
    cutOverlay.setAttribute('data-cut', name);
    cutOverlay.classList.add('show');
    cutOverlay.setAttribute('aria-hidden', 'false');

    if (S && S.enterLearn) S.enterLearn();     // 过场期间 BGM 压到 8%
    if (cutSoundEl) cutSoundEl.hidden = true;
    cutVideoEl.src = src + '.mp4?v=' + CUT_VER;
    if (cutBgEl && !document.body.classList.contains('is-landscape')) {
      /* 只有竖屏上下有留白，才需要这层模糊底；横屏满屏时不加载，省一次解码 */
      cutBgEl.src = cutVideoEl.src;
      var bp = cutBgEl.play();
      if (bp && bp.catch) bp.catch(function () {});   // 背景层起不来也不影响主画面
    }
    try { cutVideoEl.currentTime = 0; cutVideoEl.muted = false; cutVideoEl.volume = 1; } catch (e) {}
    var p = cutVideoEl.play();
    if (p && p.catch) {
      p.catch(function () {
        /* 带声起播被拦：退回静音，保证画面一定起来，再引导点一下开声音 */
        try { cutVideoEl.muted = true; } catch (e) {}
        var p2 = cutVideoEl.play();
        if (p2 && p2.catch) p2.catch(function () { cutStop(true); });
        setTimeout(function () {
          if (cutActive && cutVideoEl.muted && cutSoundEl) cutSoundEl.hidden = false;
        }, 700);
      });
    }

    /* 微信里最常见的是策略拦了或网慢：1.2s 还没真正起播就直接放行 */
    cutStartWatch = setTimeout(function () {
      if (!cutActive) return;
      if (cutVideoEl.currentTime < 0.04 && cutVideoEl.readyState < 3) cutStop(true);
    }, 1200);
    /* 连 metadata 都没来的兜底 */
    cutHardStop = setTimeout(function () { cutStop(true); }, 16000);
  }

  /* 等当前语音讲完再插播中文（最多等 2.5s），避免开场引导被残句顶掉 */
  function whenVoiceIdle(fn, maxMs) {
    var t0 = Date.now();
    (function poll() {
      if (!S || !S.isVoiceBusy || !S.isVoiceBusy()) { fn(); return; }
      if (Date.now() - t0 > (maxMs || 2500)) { fn(); return; }
      setTimeout(poll, 150);
    })();
  }

  /* 开局中文引导：讲完再起第一波，避免第一遍报词把中文截断；
     静音或文件异常时立即开始，并用 3.8s 兜底，绝不卡住开局。 */
  function startWithGuide(guideName, begin) {
    var started = false;
    function go() { if (started) return; started = true; begin(); }
    whenVoiceIdle(function () {
      var ok = S && S.playGuide ? S.playGuide(guideName, { onEnded: go }) : false;
      if (!ok) go();
      setTimeout(go, 6000);
    });
  }

  /* ================================================================ 工具 */

  function $(id) { return document.getElementById(id); }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  /* 关卡是否上锁：
     S1 仍按通关进度（第 N 关要先过第 N-1 关）；
     S2 是「进阶战区」，已上线的关直接可玩，不再拿 S1 的进度卡人。 */
  function levelLocked(lv) {
    if (!lv) return true;
    if ((lv.season || 's1') === 's2') return false;
    return lv.id > state.unlocked;
  }
  function lerp(a, b, t) { return a + (b - a) * t; }
  /* 缓动：跳跃弧线用「蹬地快 → 顶点滞空 → 下落加速」，比 sin 抛物线更像真人 */
  function easeOutCubic(t) { return 1 - Math.pow(1 - t, 3); }
  function easeInCubic(t) { return t * t * t; }
  function easeInOutSine(t) { return -(Math.cos(Math.PI * t) - 1) / 2; }
  /* 帧率无关的指数逼近：dt 变化时过渡时长一致 */
  function approach(cur, target, dt, speed) {
    return cur + (target - cur) * (1 - Math.exp(-dt * speed));
  }
  function rnd(a, b) { return a + Math.random() * (b - a); }
  function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
  function shuffle(arr) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  /* 触觉反馈：iOS/微信不支持时静默忽略，绝不抛错 */
  function buzz(pattern) {
    try { if (navigator.vibrate) navigator.vibrate(pattern); } catch (e) {}
  }

  var VOWELS = 'aeiou';

  /* ================================================================ 军火库（金币消费）
   * 独立存档 pubg_armory_v1：只存装备/装扮/消耗品，金币仍走主存档，绝不清空老玩家的钱。 */

  var ARMORY_KEY = 'pubg_armory_v1';

  var SHOP_ITEMS = [
    { id: 'gear_vest', cat: 'gear', name: '三级防弹衣', price: 3000, icon: 'vest',
      desc: '跑酷开局 1 次撞错免伤；枪战护甲 3 → 4 格' },
    { id: 'gear_magnet', cat: 'gear', name: '磁铁战术背包', price: 5000, icon: 'magnet',
      desc: '左右相邻跑道的金币靠近自动吸过来' },
    { id: 'gear_headset', cat: 'gear', name: '降噪战术耳机', price: 6000, icon: 'headset',
      desc: '箱子推进慢 15%；枪战单波超时 +2 秒' },
    { id: 'gun_gold', cat: 'style', name: '黄金 M416', price: 8000, icon: 'rifle',
      desc: '暗金枪身 + 亮金曳光 + 金色枪口焰' },
    { id: 'gun_frost', cat: 'style', name: '冰霜 98K', price: 12000, icon: 'rifle',
      desc: '冰蓝枪身 + 冰蓝激光 + 命中冰晶碎裂' },
    { id: 'gun_energy', cat: 'style', name: '法老能量手枪', price: 9000, icon: 'rifle',
      desc: '沙鹰枪身 + 贯穿滑套的绿色能量瓶 + 金色符文饰条' },
    { id: 'trail_aurora', cat: 'style', name: '极光划屏光轨', price: 5000, icon: 'trail',
      desc: '青紫极光双层流光' },
    { id: 'trail_flame', cat: 'style', name: '烈焰划屏光轨', price: 9000, icon: 'trail',
      desc: '炽橙金焰拖尾，切道带火星' },
    { id: 'flare', cat: 'supply', name: '双倍空投信号枪', price: 400, icon: 'flare',
      desc: '本局撤离金币 ×2，开局消耗 1 支' },
    { id: 'thermal', cat: 'supply', name: '战术透视卡', price: 300, icon: 'thermal',
      desc: '局内高亮当前正确目标，用一次扣 1 张' }
  ];

  var armory = {
    owned: [],
    equipped: { gear: [], gunSkin: '', trailSkin: '' },
    consumables: { flare: 0, thermal: 0 }
  };

  function itemById(id) {
    for (var i = 0; i < SHOP_ITEMS.length; i++) if (SHOP_ITEMS[i].id === id) return SHOP_ITEMS[i];
    return null;
  }

  function loadArmory() {
    try {
      var raw = localStorage.getItem(ARMORY_KEY);
      if (!raw) return;
      var d = JSON.parse(raw) || {};
      armory.owned = Array.isArray(d.owned) ? d.owned.filter(function (x) { return !!itemById(x); }) : [];
      var eq = d.equipped || {};
      armory.equipped.gear = Array.isArray(eq.gear) ? eq.gear.filter(function (x) { return armory.owned.indexOf(x) >= 0; }) : [];
      armory.equipped.gunSkin = itemById(eq.gunSkin) ? eq.gunSkin : '';
      armory.equipped.trailSkin = itemById(eq.trailSkin) ? eq.trailSkin : '';
      var cs = d.consumables || {};
      armory.consumables.flare = Math.max(0, cs.flare | 0);
      armory.consumables.thermal = Math.max(0, cs.thermal | 0);
    } catch (e) {}
  }

  function saveArmory() {
    try {
      localStorage.setItem(ARMORY_KEY, JSON.stringify({
        owned: armory.owned,
        equipped: armory.equipped,
        consumables: armory.consumables
      }));
    } catch (e) {}
    updateShopDot();
  }

  function ownsItem(id) { return armory.owned.indexOf(id) >= 0; }
  function gearOn(id) { return armory.equipped.gear.indexOf(id) >= 0; }
  function trailSkin() { return armory.equipped.trailSkin || ''; }
  function gunSkin() { return armory.equipped.gunSkin || ''; }

  function equipItem(id) {
    var it = itemById(id);
    if (!it || !ownsItem(id)) return;
    if (it.cat === 'gear') {
      var k = armory.equipped.gear.indexOf(id);
      if (k >= 0) armory.equipped.gear.splice(k, 1);
      else armory.equipped.gear.push(id);
    } else if (id === 'gun_gold' || id === 'gun_frost' || id === 'gun_energy') {
      armory.equipped.gunSkin = armory.equipped.gunSkin === id ? '' : id;
    } else if (id === 'trail_aurora' || id === 'trail_flame') {
      armory.equipped.trailSkin = armory.equipped.trailSkin === id ? '' : id;
    }
    saveArmory();
  }

  /* 返回 'bought' | 'no-money' | 'owned' */
  function buyItem(id) {
    var it = itemById(id);
    if (!it) return 'owned';
    if (state.coins < it.price) return 'no-money';
    if (it.cat === 'supply') {
      state.coins -= it.price;
      armory.consumables[id] = (armory.consumables[id] || 0) + 1;
    } else {
      if (ownsItem(id)) return 'owned';
      state.coins -= it.price;
      armory.owned.push(id);
      // 买完直接穿上：枪/光轨替换同类，装备默认开启
      if (it.cat === 'gear') { if (armory.equipped.gear.indexOf(id) < 0) armory.equipped.gear.push(id); }
      else if (id === 'gun_gold' || id === 'gun_frost' || id === 'gun_energy') armory.equipped.gunSkin = id;
      else if (id === 'trail_aurora' || id === 'trail_flame') armory.equipped.trailSkin = id;
    }
    persist();
    saveArmory();
    return 'bought';
  }

  function affordableItem() {
    for (var i = 0; i < SHOP_ITEMS.length; i++) {
      var it = SHOP_ITEMS[i];
      if (it.cat === 'supply') {
        if (state.coins >= it.price) return it;
      } else if (!ownsItem(it.id) && state.coins >= it.price) {
        return it;
      }
    }
    return null;
  }

  function updateShopDot() {
    var dot = $('shop-dot');
    if (!dot) return;
    var has = !!affordableItem();
    dot.classList.toggle('on', has);
  }

  function consume(id) {
    if (!armory.consumables[id] || armory.consumables[id] <= 0) return false;
    armory.consumables[id]--;
    saveArmory();
    return true;
  }

  /* ================================================================ 横屏判定
   * 只用宽高比，不依赖 matchMedia 的方向查询：部分安卓 WebView 在
   * 旋转后 matchMedia 会滞后一拍，宽高是当场就能读到的真值。 */
  var _landscape = null;
  function isLandscape() {
    return window.innerWidth > window.innerHeight;
  }

  /* 自然拼读分色：元音珊瑚红，辅音深蓝 */
  function phonics(en) {
    return String(en).split('').map(function (c) {
      var v = VOWELS.indexOf(c.toLowerCase()) >= 0;
      return '<span class="' + (v ? 'ch-v' : 'ch-c') + '">' + c + '</span>';
    }).join('');
  }

  /* ================================================================ 存档 */

  var SAVE_KEY = 'metro_escape_en_v2';
  var MODE_KEY = 'metro_mode_v1';       // 玩法：parkour | gun（跟存档分开存，不上云）
  var GUN_FLOW = ['loadout', 'gunfight', 'evac'];

  var state = {
    coins: 0,
    unlocked: 1,
    equip: 1,
    weak: [],
    levelIndex: 0,
    level: null,
    stage: 0,
    runCoins: 0,
    learned: [],
    trophies: {},     // id -> { got, right, wrong }
    vaultNew: 0,      // 本次新缴获数量，用于大厅呼吸提醒
    mode: 'parkour',  // parkour | gun
    flow: null,       // 本次闯关的流程（枪战模式会替换掉跑酷链）
    flareOn: false,   // 装弹页勾选的双倍空投
    flareUsed: false, // 本局是否真的吃了空投
    bountyBonus: 0,   // 本局解除悬赏的赏金合计
    goldBonus: 0,     // 本局升传世大金的奖励合计
    cleanRun: false,  // 本局零失误 -> 1.5 倍加成
    spellDone: false, // 撤离口令是否已过（每局重置）
    daily: false,     // 当前是否在「每日空投」里
    season: 's1'      // 大厅当前赛季分区：s1（1-6）/ s2（7-12）
  };

  function loadSave() {
    try {
      var raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return;
      var d = JSON.parse(raw);
      state.coins = d.coins || 0;
      /* S1 时代上限是 6：老存档打到 6 就是「全通关」，
         现在扩到 7，等于自动把 S2 第 7 关的钥匙交给他们，不必重打一遍第 6 关 */
      var un = d.unlocked || 1;
      if (un >= 7) un = Math.max(un, 8);   // v88 全通的人补到第 8 关，别把更高的进度压回去
      else if (un >= 6) un = 7;            // S1 时代全通 = 第 7 关开
      state.unlocked = clamp(un, 1, LEVELS.length);
      state.equip = d.equip || 1;
      state.weak = Array.isArray(d.weak) ? d.weak : [];
      state.trophies = (d.trophies && typeof d.trophies === 'object') ? d.trophies : {};
      /* 赛季分区：老存档没有这个字段，默认落 S1，进度一点不动 */
      state.season = d.season === 's2' ? 's2' : 's1';
    } catch (e) {}

    try {
      state.mode = localStorage.getItem(MODE_KEY) === 'gun' ? 'gun' : 'parkour';
    } catch (e) { state.mode = 'parkour'; }
  }

  function persist() {
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify({
        coins: state.coins,
        unlocked: state.unlocked,
        equip: state.equip,
        weak: state.weak,
        trophies: state.trophies,
        season: state.season || 's1'
      }));
    } catch (e) {}

    // 已登录时把改动推到云端（内部 1.5s 防抖，答题途中不会每题都发请求）
    if (window.MetroCloud) window.MetroCloud.schedulePush();
  }

  /* ================================================================ 云同步桥
   * 只暴露「读快照 / 应用云端快照」，不把内部 state 交出去。
   * 合并规则：数值取大、战利品取并集，避免换设备后进度回退。 */
  window.MetroGame = {
    snapshot: function () {
      return {
        coins: state.coins,
        unlocked: state.unlocked,
        equip: state.equip,
        weak: state.weak || [],
        trophies: state.trophies || {}
      };
    },

    // 回归测试出口：仅 ?debug=1 时暴露当前舞台实例（读坐标，不改逻辑）
    _stage: function () {
      if (!/[?&]debug=1/.test(location.search)) return null;
      return scopeStage || pk || null;
    },

    applyCloud: function (row) {
      if (!row) return;
      state.coins = Math.max(state.coins, row.coins | 0);
      state.unlocked = Math.min(LEVELS.length, Math.max(state.unlocked, row.unlocked | 0));
      state.equip = Math.max(state.equip, row.equip | 0);

      var cloudT = (row.trophies && typeof row.trophies === 'object') ? row.trophies : {};
      Object.keys(cloudT).forEach(function (id) {
        var c = cloudT[id] || {};
        var l = state.trophies[id];
        if (!l) {
          state.trophies[id] = { got: !!c.got, right: c.right | 0, wrong: c.wrong | 0 };
          return;
        }
        l.got = !!(l.got || c.got);
        l.right = Math.max(l.right | 0, c.right | 0);
        l.wrong = Math.max(l.wrong | 0, c.wrong | 0);
      });

      persist();
      updateVaultPill();
      var lb = $('screen-lobby');
      if (lb && lb.classList.contains('active')) renderLobby();
    }
  };

  /* ------------------------------------------------ 局内补给道具 */

  function updateThermalButtons() {
    var n = armory.consumables.thermal || 0;
    var inRun = $('screen-parkour').classList.contains('active');
    var inGun = $('screen-gunfight').classList.contains('active');
    var pkBtn = $('pk-thermal');
    var gfBtn = $('gf-thermal');
    if (pkBtn) {
      pkBtn.classList.toggle('show', n > 0 && inRun);
      pkBtn.classList.toggle('used', !!(pk && pk.thermalOn));
    }
    if (gfBtn) {
      gfBtn.classList.toggle('show', n > 0 && inGun);
      gfBtn.classList.toggle('used', !!(gf && gf.thermalOn));
    }
  }

  function useThermal() {
    var stage = $('screen-gunfight').classList.contains('active') ? gf : pk;
    if (!stage) return;
    if (stage.thermalOn) { toast('透视已经开着，先打中这个目标'); return; }
    if (!consume('thermal')) { toast('透视卡用完了，去军火库补货'); updateThermalButtons(); return; }
    stage.thermalOn = true;
    S.sfx.upgrade();
    toast('透视开启：金色锁定框就是正确答案');
    updateThermalButtons();
  }

  function updateFlareChip() {
    var chip = $('flare-chip');
    if (!chip) return;
    var n = armory.consumables.flare || 0;
    chip.classList.toggle('show', n > 0);
    chip.classList.toggle('on', !!state.flareOn && n > 0);
    var txt = $('flare-chip-text');
    if (txt) txt.textContent = state.flareOn ? '已装填 · 本局撤离金币翻倍' : '双倍空投 · 本局撤离金币翻倍';
    var cnt = $('flare-count');
    if (cnt) cnt.textContent = '持有 ×' + n;
    if (state.flareOn && n <= 0) state.flareOn = false;
  }

  /* ------------------------------------------------ 军火库界面 */

  var shopCat = 'gear';

  var SHOP_SVG = {
    vest: '<path d="M12 3l7 3v6.2c0 4.3-3 7.6-7 8.8-4-1.2-7-4.5-7-8.8V6z"/><path d="M9.5 11.5l1.8 1.9 3.2-3.6"/>',
    magnet: '<path d="M6 4v9a6 6 0 0 0 12 0V4"/><path d="M6 8h4M14 8h4"/>',
    headset: '<path d="M4 14v-2a8 8 0 0 1 16 0v2"/><rect x="3" y="13" width="4" height="7" rx="2"/><rect x="17" y="13" width="4" height="7" rx="2"/>',
    rifle: '<path d="M2 15l13-4 4 1.4-2.5 2.2-7.5 2.6z"/><path d="M14 13l3 5"/><path d="M6 15l1.4 3"/>',
    trail: '<path d="M2 16c3-7 6 3 9-3s6 3 9-4"/><path d="M2 20c3-5 6 2 9-2s6 2 9-3" opacity=".55"/>',
    flare: '<path d="M12 2.5l3.2 6.4L12 21l-3.2-12.1z"/><path d="M6 8.9l3.4 1.6M18 8.9l-3.4 1.6"/>',
    thermal: '<circle cx="12" cy="12" r="7.4"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/><circle cx="12" cy="12" r="2.2"/>'
  };

  function shopIcon(kind) {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" ' +
      'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      (SHOP_SVG[kind] || SHOP_SVG.vest) + '</svg>';
  }

  function shopCardState(it) {
    var owned = ownsItem(it.id);
    var afford = state.coins >= it.price;
    if (it.cat === 'supply') {
      var n = armory.consumables[it.id] || 0;
      return { owned: false, equipped: false, label: n > 0 ? '持有 ×' + n + ' · 购买' : '购买', disabled: !afford, tone: afford ? 'buy' : 'poor' };
    }
    if (!owned) return { owned: false, equipped: false, label: afford ? '购买' : '金币不足', disabled: !afford, tone: afford ? 'buy' : 'poor' };
    var eq = it.cat === 'gear' ? gearOn(it.id)
      : (it.cat === 'style' && (armory.equipped.gunSkin === it.id || armory.equipped.trailSkin === it.id));
    return { owned: true, equipped: !!eq, label: eq ? (it.cat === 'gear' ? '已装备' : '使用中') : '点击穿戴', disabled: false, tone: eq ? 'on' : 'wear' };
  }

  function renderShop() {
    var grid = $('shop-grid');
    if (!grid) return;
    var coinsEl = $('shop-coins');
    if (coinsEl) coinsEl.textContent = fmtNum(state.coins);

    var list = SHOP_ITEMS.filter(function (it) {
      return shopCat === 'gear' ? it.cat === 'gear'
        : shopCat === 'style' ? it.cat === 'style'
        : it.cat === 'supply';
    });

    grid.innerHTML = '';
    list.forEach(function (it) {
      var st = shopCardState(it);
      var card = document.createElement('button');
      card.className = 'shop-card' + (st.equipped ? ' equipped' : '') + (st.disabled ? ' poor' : '') +
        (it.cat === 'supply' ? ' supply' : '');
      card.setAttribute('data-id', it.id);
      card.innerHTML =
        '<div class="sc-head"><span class="sc-ico ' + it.icon + '">' + shopIcon(it.icon) + '</span>' +
          '<span class="sc-name">' + it.name + '</span></div>' +
        '<p class="sc-desc">' + it.desc + '</p>' +
        '<div class="sc-foot">' +
          '<span class="sc-price">' + (it.cat === 'supply' ? '🪙 ' : '🪙 ') + fmtNum(it.price) + '</span>' +
          '<span class="sc-btn ' + st.tone + '">' + st.label + '</span>' +
        '</div>';
      card.addEventListener('click', function () { shopTap(it); });
      grid.appendChild(card);
    });

    var tabs = document.querySelectorAll('.shop-tab');
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].classList.toggle('on', tabs[i].getAttribute('data-cat') === shopCat);
    }
  }

  function shopTap(it) {
    var card = document.querySelector('.shop-card[data-id="' + it.id + '"]');

    if (it.cat === 'supply' || !ownsItem(it.id)) {
      var res = buyItem(it.id);
      if (res === 'no-money') {
        S.sfx.error();
        toast('金币不够，再去突围赚点');
        return;
      }
      S.sfx.upgrade();
      if (card) { card.classList.remove('flash'); void card.offsetWidth; card.classList.add('flash'); }
      toast(it.cat === 'supply' ? '已入库：' + it.name : '已购买并装备：' + it.name);
      setHud('军火库');
      renderShop();
      return;
    }

    equipItem(it.id);
    S.sfx.click();
    renderShop();
  }

  function renderArmoryScreen() {
    showScreen('screen-shop');
    setHud('军火库');
    renderShop();
  }

  /* ================================================================ 战利品词库 */

  function trophyOf(id) {
    if (!state.trophies) state.trophies = {};
    if (!state.trophies[id]) state.trophies[id] = { got: false, right: 0, wrong: 0 };
    return state.trophies[id];
  }

  /* 星级：答对 1 次 2 星，3 次 3 星；刚缴获还没答对过是 1 星 */
  function starOf(id) {
    var t = state.trophies && state.trophies[id];
    if (!t || !t.got) return 0;
    if (t.right >= 3) return 3;
    if (t.right >= 1) return 2;
    return 1;
  }

  /* 每次答题都记：答对涨星/涨品质，答错挂悬赏 */
  function markWord(word, ok, elapsedMs) {
    if (!word || !word.id) return;
    var t = trophyOf(word.id);
    if (ok) {
      t.right = (t.right || 0) + 1;
      t.got = true;
      recordHit(word, elapsedMs);
    } else {
      t.wrong = (t.wrong || 0) + 1;
      recordWrong(word);
    }
    persist();
  }

  /* 撤离成功：整关的词全部入库 */
  function collectLevelTrophies(lv) {
    var fresh = 0;
    (lv.words || []).forEach(function (w) {
      var t = trophyOf(w.id);
      if (!t.got) { t.got = true; fresh++; }
    });
    state.vaultNew = Math.max(state.vaultNew || 0, fresh);
    persist();
    return fresh;
  }

  /* ================================================================ 单词熟练度（Sprint 2）
   * 独立键 pubg_mastery_v1：只存每个词的四阶品质与悬赏状态，
   * 金币/军火库/战利品仍留在原存档里，老玩家升级时零损失。 */

  var MASTERY_KEY = 'pubg_mastery_v1';
  var DAILY_KEY = 'pubg_daily_airdrop_date';
  var GOLD_REVIEW_MS = 20 * 60 * 60 * 1000;   // 20 小时算「跨天复习」
  var BOUNTY_PAY = 500;                       // 解除悬赏赏金
  var GOLD_PAY = 800;                         // 首次升传世大金

  var mastery = {};

  var TIER_NAME = {
    0: '未缴获',
    1: '白装 · 初见',
    2: '绿装 · 认识',
    3: '蓝装 · 会拼',
    4: '传世大金'
  };

  function mrec(id) {
    if (!mastery[id]) {
      mastery[id] = { tier: 0, hits: 0, spells: 0, isBounty: false, bountyStreak: 0, lastReviewAt: 0, goldClaimed: false };
    }
    return mastery[id];
  }

  function tierOf(id) { return (mastery[id] && mastery[id].tier) | 0; }
  function isBounty(id) { var r = mastery[id]; return !!(r && r.isBounty); }

  function saveMastery() {
    try { localStorage.setItem(MASTERY_KEY, JSON.stringify(mastery)); } catch (e) {}
  }

  function loadMastery() {
    try {
      var raw = localStorage.getItem(MASTERY_KEY);
      mastery = raw ? (JSON.parse(raw) || {}) : {};
    } catch (e) { mastery = {}; }

    /* 老存档平滑迁移：已缴获的自动 ≥ 绿装，未缴获保持 0。
       migrated 打在记录上，云端补下来的战利品也能被补认一次。 */
    LEVELS.forEach(function (lv) {
      (lv.words || []).forEach(function (w) {
        var r = mrec(w.id);
        var t = state.trophies && state.trophies[w.id];
        if (!r.migrated) {
          if (t && t.got && (r.tier | 0) < 2) r.tier = 2;
          if (!r.hits && t && t.right) r.hits = t.right | 0;
          r.migrated = true;
        }
        r.tier = clamp(r.tier | 0, 0, 4);
        r.hits = r.hits | 0;
        r.spells = r.spells | 0;
        r.bountyStreak = r.bountyStreak | 0;
        r.isBounty = !!r.isBounty;
      });
    });
    saveMastery();
  }

  /* 品质晋升：只在往上走时触发提示，避免降级回跳 */
  function raiseTier(id, t) {
    var r = mrec(id);
    if (r.tier < t) { r.tier = t; return true; }
    return false;
  }

  function tierPop(word, tier, coins, reason, title) {
    var el = document.createElement('div');
    el.className = 'tier-pop t' + tier;
    el.innerHTML =
      '<div class="tp-ring"></div>' +
      '<div class="tp-title">' + (title || (tier >= 4 ? '传世大金' : (TIER_NAME[tier] || '奖励'))) + '</div>' +
      '<div class="tp-word">' + word.en + '</div>' +
      (coins ? '<div class="tp-coins">+' + coins + ' 金币</div>' : '') +
      (reason ? '<div class="tp-reason">' + reason + '</div>' : '');
    document.body.appendChild(el);
    setTimeout(function () { el.classList.add('out'); }, 1500);
    setTimeout(function () { el.remove(); }, 2100);
  }

  /* 晋升传世大金：金色流光典藏卡 + 庆祝立绘，2.4s 自动收，不抢点击 */
  var gcTimer = null;

  function closeGoldCard() {
    clearTimeout(gcTimer);
    var box = $('goldcard');
    if (box) { box.classList.remove('show'); box.setAttribute('aria-hidden', 'true'); }
  }

  function openGoldCard(word, coins) {
    var box = $('goldcard');
    if (!box) return;
    var im = $('gc-img');
    if (im && !paintCard(im, word)) im.src = wordTile(word).src;
    var en = $('gc-en'); if (en) en.textContent = word.en;
    var zh = $('gc-zh'); if (zh) zh.textContent = word.zh;
    var co = $('gc-coins'); if (co) co.textContent = coins ? '+' + coins + ' 金币' : '';
    box.classList.add('show');
    box.setAttribute('aria-hidden', 'false');
    clearTimeout(gcTimer);
    gcTimer = setTimeout(closeGoldCard, 2400);
    agentShow('victory', 2400);
  }

  function promoteGold(word, reason) {
    var r = mrec(word.id);
    if (r.tier < 3 || r.tier >= 4) return false;
    r.tier = 4;

    var paid = 0;
    if (!r.goldClaimed) {
      r.goldClaimed = true;
      paid = GOLD_PAY;
      state.coins += paid;
      state.goldBonus = (state.goldBonus || 0) + paid;
      persist();
    }
    saveMastery();
    openGoldCard(word, paid);
    tierPop(word, 4, paid, reason);
    toast('传世大金！' + word.en + (paid ? ' +800 金币' : ''));
    if (S.sfx.cheer2) S.sfx.cheer2();
    buzz(30);
    var hc = $('hud-coins');
    if (hc) hc.textContent = fmtNum(state.coins + state.runCoins);
    return true;
  }

  /* 听音命中：涨 hits、清悬赏、跨天复习升金 */
  function recordHit(word, elapsedMs) {
    if (!word || !word.id) return;
    var r = mrec(word.id);
    var was = r.tier | 0;
    var now = Date.now();

    r.hits++;
    if (r.tier < 1) r.tier = 1;
    if (r.hits >= 2 && r.tier < 2) { r.tier = 2; }

    // 悬赏：连对 2 次当场撤销并发赏金
    if (r.isBounty) {
      r.bountyStreak++;
      if (r.bountyStreak >= 2) {
        r.isBounty = false;
        r.bountyStreak = 0;
        state.coins += BOUNTY_PAY;
        state.bountyBonus = (state.bountyBonus || 0) + BOUNTY_PAY;
        state.bountyCleared = state.bountyCleared || [];
        state.bountyCleared.push(word.id);
        persist();
        toast('解除悬赏！' + word.en + ' +500 金币');
        tierPop(word, 5, BOUNTY_PAY, '解除悬赏', '悬赏解除');
        agentShow('praise', 1600);    // 解除悬赏：点赞态滑入 1.6s
        if (S.sfx.gold) S.sfx.gold();
        /* 悬赏播报：等当前英文词讲完再说，不抢报词；正在报词就跳过这一句 */
        setTimeout(function () {
          if (S.isWordSpeaking && S.isWordSpeaking()) return;
          if (S.playGuide) S.playGuide('bounty_clear');
        }, 900);
      }
    }

    // 已达蓝装 + 距上次复习 ≥ 20 小时 → 传世大金
    if (was >= 3 && r.tier >= 3 && r.lastReviewAt && now - r.lastReviewAt >= GOLD_REVIEW_MS) {
      promoteGold(word, '跨天复习');
    }

    r.lastReviewAt = now;

    // 犹豫（超过 3.5 秒才点中）也挂悬赏，下一局多来几遍
    if (elapsedMs && elapsedMs > 3500) {
      r.isBounty = true;
      r.bountyStreak = 0;
    }
    saveMastery();
  }

  function recordWrong(word) {
    if (!word || !word.id) return;
    var r = mrec(word.id);
    r.isBounty = true;
    r.bountyStreak = 0;
    saveMastery();
  }

  function recordListen(word) {
    if (!word || !word.id) return;
    if (raiseTier(word.id, 1)) saveMastery();
  }

  /* 拼对：蓝装；若本来已是蓝装又跨天，这次拼对也能升金 */
  function recordSpell(word) {
    if (!word || !word.id) return;
    var r = mrec(word.id);
    var was = r.tier | 0;
    var now = Date.now();

    r.spells++;
    if (r.tier < 3) r.tier = 3;
    if (was >= 3 && r.lastReviewAt && now - r.lastReviewAt >= GOLD_REVIEW_MS) {
      promoteGold(word, '跨天拼读');
    }
    r.lastReviewAt = now;
    saveMastery();
  }

  /* 每日空投零失误：本局没打错过的词直接升金 */
  function recordFlawless(word) {
    var r = mrec(word.id);
    if (r.tier >= 3) promoteGold(word, '每日空投零失误');
  }

  function trophyTotals() {
    var total = 0, got = 0;
    LEVELS.forEach(function (lv) {
      (lv.words || []).forEach(function (w) {
        total++;
        if (state.trophies && state.trophies[w.id] && state.trophies[w.id].got) got++;
      });
    });
    return { total: total, got: got };
  }

  /* ================================================================ 资源 */

  var IMG = {};
  /* 清单里的资源名（主角/道具/背景/24 词图）：不在清单里的一律不发请求，
     S2 新词还没有贴图，靠这层挡住 404 */
  var ASSET_SET = {};
  (window.METRO_ASSET_LIST || []).forEach(function (n) { ASSET_SET[n] = 1; });
  var assetsReady = false;
  var ASSET_VER = '8';   // 素材版本号，改图后 +1 让微信不吃旧缓存

  /* 单个资源：webp -> png，结果写进 IMG（失败记 null，不重复请求） */
  function loadOne(name, cb, ver) {
    if (IMG[name] !== undefined) { if (cb) cb(); return; }
    var exts = ['webp', 'png'], i = 0;
    var q = ver || ASSET_VER;
    (function go() {
      var im = new Image();
      im.onload = function () { IMG[name] = im; if (cb) cb(); };
      im.onerror = function () {
        if (i < exts.length - 1) { i++; go(); }
        else { IMG[name] = null; if (cb) cb(); }
      };
      im.src = 'assets/' + name + '.' + exts[i] + '?v=' + q;
    })();
  }

  /* 后台灌：串行（同一时刻只占 1 条连接），剩下 5 条留给用户真正在看的东西 */
  var warmQueue = [], warmBusy = 0;
  function warmPush(list) {
    for (var i = 0; i < list.length; i++) warmQueue.push(list[i]);
    pumpWarm();
  }
  function pumpWarm() {
    while (warmBusy < 1 && warmQueue.length) {
      warmBusy++;
      loadOne(warmQueue.shift(), function () {
        warmBusy--;
        setTimeout(pumpWarm, 40);
      });
    }
  }

  /* 进关前确保本关背景 + 4 个单词图就位（防止孩子手快跳过暖场） */
  function ensureLevelAssets(lv) {
    if (!lv) return;
    if (!lv.noBg && lv.bg) loadOne(lv.bg, null, lv.ver);
    (lv.words || []).forEach(function (w) {
      var n = 'word_' + w.en;
      if (ASSET_SET[n]) loadOne(n);   // 没贴图的词走 wordTile 现画，不刷 404
    });
  }

  function loadAssets(done) {
    var called = false;
    function finish() {
      if (called) return;
      called = true;
      assetsReady = true;
      done();
    }

    /* 首屏只等「封面图」——它才是用户第一眼看到的东西。
       主角/道具/背景/单词图全部丢进 3 并发队列在后面灌，
       不然慢网下要等 600KB 才能点进战场。 */
    var cover = $('splash-img');
    if (cover && !cover.complete) {
      cover.addEventListener('load', finish, { once: true });
      cover.addEventListener('error', finish, { once: true });
    } else {
      setTimeout(finish, 0);
    }
    setTimeout(finish, 2500);   // 封面再慢也不拖住入口

    /* 只先灌 CORE（主角+道具），而且等封面落地 0.8s 再开始，
       否则大厅那 6 张缩略图会被预载挤到后面，卡片一片空。
       背景/单词图走「进关现拉」，8 秒后再补一遍全量，保证词库页也不空。 */
    setTimeout(function () { warmPush(ASSET_CORE); }, 800);
    setTimeout(function () { warmPush(ASSET_EXTRA); }, 8000);
  }

  function img(name) { return IMG[name] || null; }

  /* ------------------------------------------------ 枪模 / 无人机透明图
   * 大图不进主预加载队列（会拖慢开屏）：webp 优先，失败退 png，再失败就用
   * 原来的 Canvas 矢量绘制兜底 —— 任何一步失败都不会黑屏或抛错。 */
  var ART = {};
  var ART_VER = '9';

  function loadArt(name) {
    if (ART[name]) return;
    var rec = ART[name] = { img: new Image(), ok: false, tried: 0 };
    rec.img.onload = function () { rec.ok = rec.img.width > 0; };
    rec.img.onerror = function () {
      rec.tried++;
      if (rec.tried === 1) rec.img.src = 'assets/' + name + '.png?v=' + ART_VER;
    };
    rec.img.src = 'assets/' + name + '.webp?v=' + ART_VER;
  }

  function art(name) {
    var r = ART[name];
    return (r && r.ok) ? r.img : null;
  }

  function loadAllArt() {
    ['gun_default', 'gun_gold', 'gun_frost', 'drone_normal', 'drone_elite']
      .forEach(loadArt);
  }

  /* ------------------------------------------------ 词牌（S2 无 word_ 贴图）
   * S1 每个词都有 assets/word_xxx.webp 的物件图，S2 只有 4:3 的典藏卡。
   * 这里把卡面 cover 裁进 256² 方牌，再压一条底部词条，
   * 跑酷箱子 / 开镜靶标就不会退化成 emoji+文字的「占位图」。
   * 返回 canvas：补一个 complete/naturalWidth 供调用方的就绪判断使用。 */
  var wordArtCache = {};

  function paintWordArt(rec, cardIm) {
    var g = rec.cv.getContext('2d'), S = 256;
    var bandH = 92;                 // 底部词条占 36%：跑动中也要一眼读得出
    var artH = S - bandH;

    g.clearRect(0, 0, S, S);
    g.fillStyle = '#0e141a';
    g.fillRect(0, 0, S, S);

    if (cardIm && cardIm.naturalWidth) {
      /* 卡面 cover 裁进上方画面区（256×164），再压一层底部渐隐接缝 */
      var iw = cardIm.naturalWidth, ih = cardIm.naturalHeight;
      var sc = Math.max(S / iw, artH / ih) * 1.06;
      var dw = iw * sc, dh = ih * sc;
      g.drawImage(cardIm, (S - dw) / 2, (artH - dh) / 2 - artH * 0.04, dw, dh);
      var fade = g.createLinearGradient(0, artH * 0.6, 0, artH);
      fade.addColorStop(0, 'rgba(8,12,16,0)');
      fade.addColorStop(1, 'rgba(8,12,16,0.92)');
      g.fillStyle = fade;
      g.fillRect(0, artH * 0.6, S, artH * 0.4);
    } else {
      g.fillStyle = '#f6e8cb';
      g.fillRect(0, 0, S, artH);
      g.font = '104px "Segoe UI Emoji", sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(rec.word.emoji || '⭐', S / 2, artH / 2);
    }

    /* 词条底板：纯色深底，配金色细线，字才是视觉主体 */
    g.fillStyle = '#0b1218';
    g.fillRect(0, artH, S, bandH);
    g.fillStyle = 'rgba(245,185,66,0.55)';
    g.fillRect(0, artH, S, 3);

    var label = String(rec.word.en || '').toUpperCase();
    g.font = '800 54px "Trebuchet MS", "Segoe UI", sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = '#fff6e2';
    g.fillText(label, S / 2, artH + bandH / 2 + 3);
  }

  function wordArt(word) {
    var real = img(word.img);
    if (real) return real;
    if (!hasCard(word)) return wordTile(word);
    var id = cardId(word);
    var rec = wordArtCache[id];
    if (rec) return rec.cv;

    var cv = document.createElement('canvas');
    cv.width = 256; cv.height = 256;
    cv.complete = true; cv.naturalWidth = 256; cv.naturalHeight = 256;
    rec = wordArtCache[id] = { cv: cv, word: word };
    paintWordArt(rec, null);
    var im = new Image();
    im.onload = function () { paintWordArt(rec, im); };
    im.onerror = function () {
      im.onerror = function () { paintWordArt(rec, null); };
      im.src = cardUrl(word, 'jpg');
    };
    im.src = cardUrl(word, 'webp');
    return cv;
  }

  /* ------------------------------------------------ 裁掉贴图透明留白
   * 素材是 512² 正方形，主体只占中间一块（步枪的透明区甚至 92%）。
   * 直接按原图绘制会「看着小、脚底悬空」，所以按 alpha 求包围盒再裁。 */

  var trimCache = {};

  function trim(imgEl, key) {
    if (trimCache[key]) return trimCache[key];
    if (!imgEl || !imgEl.naturalWidth) return null;

    var w = imgEl.naturalWidth, h = imgEl.naturalHeight;
    var cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    var cx = cv.getContext('2d');
    cx.drawImage(imgEl, 0, 0);

    var data;
    try { data = cx.getImageData(0, 0, w, h).data; } catch (e) { return null; }

    var minX = w, minY = h, maxX = 0, maxY = 0, found = false;
    for (var y = 0; y < h; y += 2) {
      for (var x = 0; x < w; x += 2) {
        if (data[(y * w + x) * 4 + 3] > 12) {
          found = true;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (!found) return null;

    minX = Math.max(0, minX - 2); minY = Math.max(0, minY - 2);
    maxX = Math.min(w - 1, maxX + 2); maxY = Math.min(h - 1, maxY + 2);
    var tw = maxX - minX, th = maxY - minY;

    var out = document.createElement('canvas');
    out.width = tw; out.height = th;
    out.getContext('2d').drawImage(imgEl, minX, minY, tw, th, 0, 0, tw, th);

    var res = { cv: out, w: tw, h: th, url: out.toDataURL('image/png') };
    trimCache[key] = res;
    return res;
  }

  /* 给 DOM 用的裁剪版地址（步枪这类超宽图必须裁，否则 contain 后小得看不见） */
  function trimmedSrc(name) {
    var t = trim(img(name), name);
    return t ? t.url : null;
  }

  /* ------------------------------------------------ 单词兜底贴图（SVG）
   * 不用 canvas fillText 画 emoji：iOS 上 canvas 的 font 串一旦被判定无效，
   * 整条字体回退成 10px，emoji 会变成一个看不见的小点（真机上就是这么翻车的）。
   * 改成 SVG 数据图，<text> 由系统字体渲染，DOM 的 <img> 和 canvas 的 drawImage 共用。 */

  var tileCache = {};

  function svgEscape(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function wordTile(word) {
    var real = img(word.img);
    if (real) return real;
    if (tileCache[word.id]) return tileCache[word.id];

    var emoji = svgEscape(word.emoji || '⭐');
    var label = svgEscape(String(word.en).toUpperCase());

    var svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">' +
        '<defs>' +
          '<linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">' +
            '<stop offset="0" stop-color="#fffdf6"/>' +
            '<stop offset="1" stop-color="#f2e2c2"/>' +
          '</linearGradient>' +
        '</defs>' +
        '<rect x="4" y="4" width="248" height="248" rx="42" fill="url(#bg)" stroke="#f5b942" stroke-width="9"/>' +
        '<rect x="20" y="20" width="216" height="216" rx="30" fill="none" stroke="rgba(120,80,20,0.14)" stroke-width="3"/>' +
        '<text x="128" y="156" font-size="126" text-anchor="middle">' + emoji + '</text>' +
        '<text x="128" y="226" font-size="26" font-weight="700" text-anchor="middle" ' +
          'fill="#1e3a8a" font-family="Trebuchet MS, Segoe UI, Helvetica, Arial, sans-serif">' + label + '</text>' +
      '</svg>';

    var im = new Image();
    im.decoding = 'sync';
    im.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    tileCache[word.id] = im;
    return im;
  }

  function roundRect(c, x, y, w, h, r) {
    c.beginPath();
    if (c.roundRect) { c.roundRect(x, y, w, h, r); return; }
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  }

  /* ================================================================ UI */

  var toastTimer = null;
  function toast(msg, ms) {
    var el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, ms || 1300);
  }

  var bubbleTimer = null;
  function bubble(word, hold) {
    if (!word) return;
    var el = $('word-bubble');
    el.querySelector('.wb-en').innerHTML = phonics(word.en);
    el.querySelector('.wb-zh').textContent = word.zh;
    el.classList.add('show');
    clearTimeout(bubbleTimer);
    bubbleTimer = setTimeout(function () { el.classList.remove('show'); }, hold || 1700);
  }

  /* 屏幕 -> BGM 轨道。开镜默认走 run，BOSS 战在 ScopeStage 里覆盖成 boss。 */
  var BGM_FOR_SCREEN = {
    'screen-lobby': 'lobby',
    'screen-trophies': 'lobby',
    'screen-loadout': 'lobby',
    'screen-parkour': 'run',
    'screen-cipher': 'run',
    'screen-armory': 'run',
    'screen-scope': 'run',
    'screen-gunfight': 'run',
    'screen-evac': 'victory'
  };

  function showScreen(id) {
    agentHide();                      // 换页先收起，具体页面再按需亮起
    cutsceneClose();                  // 切页立刻停掉过场，绝不留后台播放
    var list = document.querySelectorAll('.screen');
    for (var i = 0; i < list.length; i++) list[i].classList.remove('active');
    var el = $(id);
    if (el) el.classList.add('active');

    document.body.setAttribute('data-screen', id);

    var track = BGM_FOR_SCREEN[id];
    if (track && S && S.playBgm) S.playBgm(track);

    /* 3D 层：告诉它现在该显示哪个场景（没加载成功时这个对象不存在，2D 照常） */
    if (window.Game3D) window.Game3D.setScreen(id);

    /* 教学/关卡页把 BGM 常驻压到 9%，把声音让给单词与引导；
       回大厅/选关页恢复。语音播放时另有更深的闪避（4.5%）。 */
    if (S && S.enterLearn && S.exitLearn) {
      if (id === 'screen-lobby' || id === 'screen-zones') S.exitLearn();
      else if (id === 'screen-loadout' || id === 'screen-parkour' ||
               id === 'screen-scope' || id === 'screen-gunfight') S.enterLearn();
    }
  }

  // 金币过万就缩写，避免 HUD 被长数字撑爆
  function fmtNum(n) {
    n = Math.max(0, Math.round(n));
    if (n >= 10000) return (n / 1000).toFixed(n >= 100000 ? 0 : 1).replace(/\.0$/, '') + 'k';
    return String(n);
  }

  function setHud(title) {
    $('hud-coins').textContent = fmtNum(state.coins + state.runCoins);
    $('hud-title').textContent = title || '地铁逃生';
    $('hud-equip').textContent = 'Lv.' + state.equip;
  }

  /* ================================================================ 留白大厅 */

  /* ================================================================ 战利品词库 UI */

  var vaultFilter = 'all';
  var vaultSeason = 's1';   // 词库分区：S1（24 词）/ S2（第 7 关 4 词）

  function stars3(n) {
    var out = '';
    for (var i = 0; i < 3; i++) out += i < n ? '★' : '☆';
    return out;
  }

  function updateVaultPill() {
    var t = trophyTotals();
    var cnt = $('vault-count');
    if (cnt) cnt.textContent = t.got + '/' + t.total;
    var btn = $('btn-vault');
    if (btn) btn.classList.toggle('fresh', (state.vaultNew || 0) > 0);
  }

  /* ------------------------------------------------ 典藏卡（4:3 情景插画）
   * 只有真的入库的卡才发请求（CARD_HAVE），没入库的走原图标兜底，
   * 所以永远不会出现 404，也不会裂图。 */
  var CARD_VER = 'card6';        // S1 卡图指纹：没换图就不动，别让 24 张卡白重下
  var MANIFEST_VER = 'card9';    // 清单指纹：加卡/删卡就升这个
  /* S2 卡各自挂自己的批次版本：新图命中新号，S1 的 24 张和上一批 S2 卡都不重下 */
  var S2_CARDS = { open: 's2_1', find: 's2_1', look: 's2_1', hide: 's2_1',
                   go: 's2_2', stop: 's2_2', fast: 's2_2', safe: 's2_2',
                   big: 's2_3', hot: 's2_3', cold: 's2_3', good: 's2_3' };
  var CARD_HAVE = { map: 1, bag: 1, box: 1, sun: 1, dog: 1, cat: 1, jump: 1, run: 1, red: 1, gold: 1, hat: 1, bat: 1, bike: 1, cake: 1, kite: 1, rope: 1, ship: 1, star: 1, fish: 1, vest: 1, mask: 1, chip: 1, win: 1, frog: 1, open: 1, find: 1, look: 1, hide: 1, go: 1, stop: 1, fast: 1, safe: 1, big: 1, hot: 1, cold: 1, good: 1 };

  /* 卡面清单：只请求清单里的词，缺图不会 404。补新卡 = 丢文件 + 改 manifest */
  function loadCardManifest() {
    try {
      fetch('assets/cards/manifest.json?v=' + MANIFEST_VER, { cache: 'no-cache' })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (d) {
          if (!d || !d.ids) return;
          d.ids.forEach(function (id) { CARD_HAVE[String(id).toLowerCase()] = 1; });
        })
        .catch(function () {});
    } catch (e) {}
  }

  /* 按 id 在全部关卡里找词：电台句子的挖空可能落在别的关卡（A gold ____! 挖的是 star） */
  function findWord(id) {
    var key = String(id || '').toLowerCase(), hit = null;
    LEVELS.forEach(function (lv) {
      (lv.words || []).forEach(function (w) { if (!hit && w.id === key) hit = w; });
    });
    return hit;
  }

  function cardId(w) { return String(w && w.id ? w.id : w).toLowerCase(); }
  function hasCard(w) { return !!CARD_HAVE[cardId(w)]; }
  function cardUrl(w, ext) {
    var id = cardId(w);
    var v = S2_CARDS[id] || CARD_VER;
    return 'assets/cards/' + id + '.' + ext + '?v=' + v;
  }

  /* 把 <img> 挂上卡面：webp 优先 → jpg 兜底 → 隐藏（返回 false 让调用方换图标） */
  function paintCard(img, w) {
    if (!img || !hasCard(w)) return false;
    img.loading = 'lazy';
    img.decoding = 'async';
    img.onerror = function () {
      img.onerror = function () { img.style.display = 'none'; };
      img.src = cardUrl(w, 'jpg');
    };
    img.src = cardUrl(w, 'webp');
    return true;
  }

  function renderVault() {
    showScreen('screen-trophies');
    setHud('战利品');
    state.vaultNew = 0;
    updateVaultPill();

    /* 进度按当前分区统计：S1 24 词、S2 4 词，别混成一个分母 */
    var sTot = 0, sGot = 0;
    LEVELS.forEach(function (lv) {
      if ((lv.season || 's1') !== vaultSeason) return;
      (lv.words || []).forEach(function (w) {
        sTot++;
        if (state.trophies[w.id] && state.trophies[w.id].got) sGot++;
      });
    });
    $('vault-progress').textContent = sGot + ' / ' + sTot;

    var vs = $('vault-season');
    if (vs) {
      [].slice.call(vs.querySelectorAll('.vf-chip')).forEach(function (b) {
        b.classList.toggle('on', b.getAttribute('data-s') === vaultSeason);
      });
    }

    var list = $('vault-list');
    list.innerHTML = '';

    LEVELS.forEach(function (lv) {
      if ((lv.season || 's1') !== vaultSeason) return;
      var gotN = 0;
      lv.words.forEach(function (w) {
        if (state.trophies[w.id] && state.trophies[w.id].got) gotN++;
      });

      var words = lv.words.filter(function (w) {
        var tr = state.trophies[w.id];
        var got = !!(tr && tr.got);
        if (vaultFilter === 'got') return got;
        if (vaultFilter === 'bounty') return isBounty(w.id);
        if (vaultFilter === 'weak') {
          if (!got) return false;
          return isBounty(w.id) || (tr.wrong || 0) > 0 || tierOf(w.id) < 3;
        }
        return true;
      });
      if (!words.length) return;

      var grp = document.createElement('div');
      grp.className = 'vault-group';
      grp.innerHTML = '<div class="vg-title">第 ' + lv.id + ' 战区 · ' + lv.name +
                      ' <span>' + gotN + '/' + lv.words.length + '</span></div>';

      var grid = document.createElement('div');
      grid.className = 'vg-grid';

      words.forEach(function (w) {
        var tr = state.trophies[w.id];
        var got = !!(tr && tr.got);
        var tier = tierOf(w.id);
        var card = document.createElement('button');
        card.className = 'trophy-card q' + tier + (got ? '' : ' locked') + (isBounty(w.id) ? ' bounty' : '');

        if (got) {
          card.innerHTML =
            (isBounty(w.id) ? '<span class="tc-bounty">悬赏</span>' : '') +
            '<div class="tc-art"><img alt=""></div>' +
            '<div class="tc-en">' + phonics(w.en) + '</div>' +
            '<div class="tc-zh">' + w.zh + '</div>' +
            '<div class="tc-tier"><i></i>' + TIER_NAME[tier] + '</div>';
          var art = card.querySelector('.tc-art img');
          if (!paintCard(art, w)) {
            art.parentNode.outerHTML =
              '<div class="tc-art"><img alt="" src="' + wordTile(w).src + '"></div>';
          }
          card.addEventListener('click', function () { openTrophy(w, lv); });
        } else {
          /* 未解锁：有卡面就暗化剪影 + 锁；没卡面就只留锁，避免 404 */
          card.innerHTML =
            '<div class="tc-art"><img alt=""><span class="tc-lock">🔒</span></div>' +
            '<div class="tc-en">• • •</div>' +
            '<div class="tc-zh">第 ' + lv.id + ' 关解锁</div>';
          if (!paintCard(card.querySelector('.tc-art img'), w)) {
            card.querySelector('.tc-art').outerHTML =
              '<div class="tc-art-fallback">🔒</div>';
          }
        }
        grid.appendChild(card);
      });

      grp.appendChild(grid);
      list.appendChild(grp);
    });

    if (!list.children.length) {
      list.innerHTML = '<div class="vault-empty">这一类还没有战利品，去跑几趟地铁吧</div>';
    }

    // 顶部进度后面带上当前筛选结果数，翻长列表时心里有数
    var shown = document.querySelectorAll('.trophy-card').length;
    $('vault-progress').textContent = sGot + ' / ' + sTot +
      (vaultFilter === 'all' ? '' : ' · 本类 ' + shown);
  }

  var curTrophy = null;

  function openTrophy(w, lv) {
    curTrophy = { word: w, level: lv };
    var artImg = $('tm-img');
    if (!paintCard(artImg, w)) artImg.src = wordTile(w).src;
    var kick = $('tm-kicker');
    if (kick) kick.textContent = '第 ' + lv.id + ' 战区 · ' + TIER_NAME[tierOf(w.id)] + ' 典藏';
    $('tm-en').innerHTML = phonics(w.en);
    $('tm-zh').textContent = w.zh;
    var rec = mrec(w.id);
    $('tm-stars').innerHTML =
      '<span class="nw">' + TIER_NAME[tierOf(w.id)] + '</span> · ' +
      '<span class="nw">命中 ' + (rec.hits | 0) + '</span> · ' +
      '<span class="nw">拼对 ' + (rec.spells | 0) + '</span>';
    var tr = state.trophies[w.id] || {};
    $('tm-zone').textContent = '第 ' + lv.id + ' 战区 · ' + lv.name +
      (isBounty(w.id) ? ' · 悬赏通缉中' : ((tr.wrong || 0) > 0 ? ' · 需巩固' : ''));
    $('trophy-modal').classList.add('show');
    S.enterLearn();                       // 学习界面：BGM 退到背景，别压住发音
    S.speakWord(w.en, { mode: 'normal' });
  }

  function closeTrophy() {
    stopRepeat();
    $('trophy-modal').classList.remove('show');
    curTrophy = null;
    S.exitLearn();                        // 退出学习界面，BGM 回到场景音量
  }

  /* ================================================================ 大厅 3.0 动态层
   * 360° 环视 + 聚光粒子 + 木乃伊展台 + 悬浮武器。
   * 只在 screen-lobby 激活时跑 rAF，切走即停。 */
  var LB3 = {
    inited: false, running: false, raf: 0, last: 0,
    angle: 0, spin: 0, frame: 0, drag: null, moved: 0,
    parts: [], burst: 0, hintDone: false
  };
  var TURNS = [0, 45, 90, 135, 180, 225, 270, 315];

  function turnSrc(i) {
    return 'assets/agent/turn_' + TURNS[((i % 8) + 8) % 8] + '.webp?v=turn1';
  }

  function lb3AgentSrc(st) {
    return (AGENT_SRC[st] || AGENT_SRC.praise) + '.webp?v=' + AGENT_VER;
  }

  /* 军火库里的枪：默认 + 两把皮肤，三格全息投影槽 */
  function lb3Guns() {
    return [
      { id: '', img: 'gun_default', name: '制式 M416' },
      { id: 'gun_gold', img: 'gun_gold', name: '黄金 M416' },
      { id: 'gun_frost', img: 'gun_frost', name: '冰霜 98K' },
      /* 没有独立缩略图：借用默认枪 + CSS 染色，保证 0 个 404 */
      { id: 'gun_energy', img: 'gun_default', name: '法老能量手枪', tint: 'energy' }
    ];
  }

  function lb3GunSrc(name) { return 'assets/' + name + '.webp?v=' + ART_VER; }

  /* ---------------------------------------------------------- 大厅 4.0 同步 */
  var LB4_POSTERS = [
    { t: 'S2 电台短句挑战', s: '听句补词 · 通关拿传世大金' },
    { t: '收集 36 张传世大金', s: '全词库掌握 · 解锁金色徽记' }
  ];
  var lb4PosterTimer = 0;

  function lb4RadioData() {
    var lv = pickedLevel();
    if (!lv) return { text: '听清口令再出击', phrase: null, word: null };
    var ph = (lv.phrases && lv.phrases[0]) || null;
    if (ph) return { text: ph.en + '（' + ph.zh + '）', phrase: ph, word: null };
    var w = (lv.words && lv.words[0]) || null;
    return { text: w ? (w.en + ' ' + w.zh) : '听清口令再出击', phrase: null, word: w };
  }

  function lb4Sync() {
    var lv = pickedLevel();
    var t = trophyTotals();
    var pct = t.total ? Math.round(t.got / t.total * 100) : 0;

    var arc = $('lb-pass-arc');
    if (arc) arc.style.strokeDashoffset = String(113 - 113 * pct / 100);
    if ($('lb-pass-pct')) $('lb-pass-pct').textContent = pct + '%';
    var lvTxt = 'Lv.' + Math.max(1, state.unlocked - 1);
    if ($('lb-lv')) $('lb-lv').textContent = lvTxt;
    if ($('lb-plate-lv')) $('lb-plate-lv').textContent = lvTxt;
    if ($('lb-season-name')) {
      $('lb-season-name').textContent = (lv && lv.season === 's2') ? 'S2 电台进阶' : 'S1 基础突围';
    }
    /* 下一张待解锁的典藏卡做缩略 */
    var nextId = null;
    var ids = Object.keys(CARD_HAVE);
    for (var i = 0; i < ids.length; i++) {
      if (!(mastery[ids[i]] && (mastery[ids[i]].tier | 0) >= 1)) { nextId = ids[i]; break; }
    }
    var nc = $('lb-next-card');
    if (nc && nextId) nc.style.backgroundImage = 'url("' + cardUrl({ id: nextId }, 'webp') + '")';

    /* 电台条 */
    var rd = lb4RadioData();
    if ($('lb-radio-text')) $('lb-radio-text').textContent = rd.text;

    /* 状态行 + 武器胶囊 + 铭牌 */
    var gun = gunSkin() || '';
    var gname = gun === 'gun_gold' ? '黄金 M416' : (gun === 'gun_frost' ? '冰霜 98K' : '制式 M416');
    if ($('lb-status-1')) $('lb-status-1').textContent = '● 冥河特工 · 备战就绪';
    if ($('lb-status-2')) $('lb-status-2').textContent = '● 装备武器 · ' + gname;
    var pill = $('lb-wpill-img');
    if (pill) {
      pill.src = lb3GunSrc(gun ? gun : 'gun_default');
      pill.onerror = function () { this.onerror = null; this.src = lb3GunSrc('gun_default'); };
    }

    /* 海报轮播 */
    var p0 = LB4_POSTERS[0];
    if ($('lb-poster-t')) $('lb-poster-t').textContent = p0.t;
    if ($('lb-poster-s')) $('lb-poster-s').textContent = p0.s;
    if (lb4PosterTimer) clearInterval(lb4PosterTimer);
    var idx = 0;
    lb4PosterTimer = setInterval(function () {
      if (document.body.getAttribute('data-screen') !== 'screen-lobby') return;
      idx = (idx + 1) % LB4_POSTERS.length;
      var p = LB4_POSTERS[idx];
      if ($('lb-poster-t')) $('lb-poster-t').textContent = p.t;
      if ($('lb-poster-s')) $('lb-poster-s').textContent = p.s;
      var dots = document.querySelectorAll('#lb-dots span');
      for (var k = 0; k < dots.length; k++) dots[k].classList.toggle('on', k === idx);
    }, 5000);
  }

  function lb3SyncStage() {
    /* 立绘：默认 turn_0（正面），之后由拖拽换帧 */
    var ag = $('lb-agent');
    if (ag && !ag.__src) {
      ag.__src = turnSrc(LB3.frame);
      ag.onerror = function () { this.onerror = null; this.src = turnSrc(LB3.frame).replace('.webp', '.png'); };
      ag.src = ag.__src;
    }
    /* 悬浮主武器 */
    var wimg = $('lb-weapon');
    var cur = gunSkin() || '';
    var gun = lb3Guns().filter(function (g) { return g.id === cur; })[0] || lb3Guns()[0];
    var wn = $('lb-wname');
    if (wn) wn.textContent = gun.name;
    if (wimg) {
      wimg.onerror = function () { this.onerror = null; this.src = lb3GunSrc(gun.img).replace('.webp', '.png'); };
      if (wimg.__src !== gun.img) { wimg.__src = gun.img; wimg.src = lb3GunSrc(gun.img); }
    }
    /* 三个全息槽 */
    var box = $('lb-slots');
    if (box) {
      box.innerHTML = '';
      lb3Guns().forEach(function (g) {
        var owned = !g.id || ownsItem(g.id);
        var b = document.createElement('button');
        b.className = 'lb3-slot' + (g.id === cur ? ' on' : '') + (owned ? '' : ' locked');
        b.title = g.name;
        var im = document.createElement('img');
        im.alt = g.name;
        im.src = lb3GunSrc(g.img);
        im.onerror = function () { this.onerror = null; this.src = lb3GunSrc(g.img).replace('.webp', '.png'); };
        if (g.tint) im.className = 'tint-' + g.tint;
        b.appendChild(im);
        b.addEventListener('click', function (e) {
          e.stopPropagation();
          if (!owned) { S.sfx.error(); toast('军火库里还没有' + g.name); return; }
          S.sfx.click();
          armory.equipped.gunSkin = g.id;
          saveArmory();
          lb3SyncStage();
          toast(g.id ? '已装备 · ' + g.name : '已换回制式 M416');
        });
        box.appendChild(b);
      });
    }
    /* 简报 + 金币 */
    var t = trophyTotals();
    var pct = t.total ? Math.round(t.got / t.total * 100) : 0;
    var gold = 0;
    Object.keys(mastery || {}).forEach(function (k) { if ((mastery[k].tier | 0) >= 3) gold++; });
    var gEl = $('lb-gold'); if (gEl) gEl.textContent = gold;
    var cEl = $('lb-clear'); if (cEl) cEl.textContent = Math.max(0, state.unlocked - 1);
    var mEl = $('lb-mastery'); if (mEl) mEl.textContent = pct + '%';
    var coin = $('lb-coin'); if (coin) coin.textContent = state.coins;
    var mb = $('lb-music');
    if (mb && S.isMusicOn) mb.classList.toggle('off', !S.isMusicOn());
    lb4Sync();
  }

  function lb3PreloadTurns() {
    for (var i = 0; i < 8; i++) {
      var im = new Image();
      im.src = turnSrc(i);
    }
  }

  /* 角度 → 最近的 45° 帧；地面刻度盘跟着同角度转 */
  function lb3ApplyTurn() {
    var idx = ((Math.round(LB3.angle / 45) % 8) + 8) % 8;
    var el = $('lb-agent');
    if (el && !el.__pop && idx !== LB3.frame) el.src = turnSrc(idx);
    LB3.frame = idx;
    var dial = $('lb3-dial');
    if (dial) {
      dial.style.transform = 'translateX(-50%) rotate(' + LB3.angle.toFixed(1) + 'deg) scaleY(0.30)';
    }
  }

  function lb3AgentTap() {
    var el = $('lb-agent');
    if (!el) return;
    el.classList.remove('pop');
    void el.offsetWidth;
    el.classList.add('pop');
    S.sfx.gold();
    LB3.burst = 1;
    var st = Math.random() < 0.5 ? 'victory' : 'cheer';
    el.__pop = true;
    el.src = lb3AgentSrc(st);
    clearTimeout(el.__back);
    el.__back = setTimeout(function () {
      el.__pop = false;
      el.src = turnSrc(LB3.frame);
      el.classList.remove('pop');
    }, 1800);
    if (S.playGuide) S.playGuide('encourage', { priority: 1 });
  }

  function lb3BindDrag(el) {
    if (!el || el.__dragBound) return;
    el.__dragBound = true;
    el.addEventListener('pointerdown', function (e) {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      LB3.drag = { x: e.clientX, id: e.pointerId };
      LB3.moved = 0;
      LB3.spin = 0;
      try { el.setPointerCapture(e.pointerId); } catch (err) {}
    });
    el.addEventListener('pointermove', function (e) {
      if (!LB3.drag || e.pointerId !== LB3.drag.id) return;
      var dx = e.clientX - LB3.drag.x;
      LB3.drag.x = e.clientX;
      LB3.moved += Math.abs(dx);
      LB3.angle = (LB3.angle + dx * 0.8) % 360;
      LB3.spin = dx * 0.8 * 60;
      lb3ApplyTurn();
    });
    var up = function (e) {
      if (!LB3.drag || (e && e.pointerId !== LB3.drag.id)) return;
      var wasTap = LB3.moved < 8;
      LB3.drag = null;
      if (wasTap) { LB3.spin = 0; lb3AgentTap(); }
      if (!LB3.hintDone) {
        LB3.hintDone = true;
        var h = $('lb3-turnhint');
        if (h) h.classList.add('gone');
      }
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  }

  function lb3Init() {
    if (LB3.inited) return;
    var cv = $('lb3-fx');
    if (!cv) return;
    LB3.inited = true;
    LB3.cv = cv;
    LB3.g = cv.getContext('2d');

    /* 角色本体与脚下转盘都能拖：两个热区绑同一套逻辑 */
    lb3BindDrag($('lb3-hit'));
    lb3BindDrag($('lb3-awrap'));

    var mapBtn = $('lb3-map-btn');
    if (mapBtn) {
      var openZones = function (e) {
        e && e.stopPropagation();
        S.sfx.click();
        state.zoneSeason = state.season || 's1';
        showScreen('screen-zones');
        renderZones(state.zoneSeason);
      };
      mapBtn.addEventListener('click', openZones);
      mapBtn.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') openZones(e); });
    }
    var znBack = $('zn-back');
    if (znBack) znBack.addEventListener('click', function () { S.sfx.click(); showScreen('screen-lobby'); });
    var znSeg = $('zn-seasons');
    if (znSeg) {
      znSeg.addEventListener('click', function (e) {
        var b = e.target.closest('.zn-season');
        if (!b) return;
        S.sfx.click();
        renderZones(b.getAttribute('data-s'));
      });
    }

    /* 兜底：任何一次触摸若发现 BGM 还停着（被自动播放策略挂起），立刻恢复 */
    document.addEventListener('pointerdown', function () {
      try {
        if (document.body.getAttribute('data-screen') !== 'screen-lobby') return;
        var info = S.bgmInfo && S.bgmInfo();
        if (info && info.paused && S.isMusicOn && S.isMusicOn() && S.playBgm) {
          S.playBgm('lobby');
        }
      } catch (e) {}
    }, { capture: true, passive: true });

    var passCard = $('lb-pass-card');
    if (passCard) passCard.addEventListener('click', function () { var b = $('btn-vault'); if (b) b.click(); });
    var radio = $('lb-radio');
    if (radio) radio.addEventListener('click', function (e) {
      e.stopPropagation();
      var rd = lb4RadioData();
      if (rd.phrase && S.speakPhrase) S.speakPhrase(rd.phrase, true);
      else if (rd.word && S.speakWord) S.speakWord(rd.word, true);
    });
    var qMap = $('lb-q-map');
    if (qMap) qMap.addEventListener('click', function () {
      S.sfx.click();
      state.zoneSeason = state.season || 's1';
      showScreen('screen-zones');
      renderZones(state.zoneSeason);
    });
    var qVault = $('lb-q-vault');
    if (qVault) qVault.addEventListener('click', function () { var b = $('btn-vault'); if (b) b.click(); });
    var qVoice = $('lb-q-voice');
    if (qVoice) qVoice.addEventListener('click', function () { lb3AgentTap(); });
    var qSet = $('lb-q-set');
    if (qSet) qSet.addEventListener('click', function () { var b = $('lb-music'); if (b) b.click(); });
    var wpill = $('lb-wpill');
    if (wpill) wpill.addEventListener('click', function () {
      var list = lb3Guns();
      var cur = gunSkin() || '';
      var i = 0;
      for (var k = 0; k < list.length; k++) if (list[k].id === cur) i = k;
      for (var n = 1; n <= list.length; n++) {
        var g = list[(i + n) % list.length];
        if (!g.id || ownsItem(g.id)) {
          S.sfx.click();
          armory.equipped.gunSkin = g.id;
          saveArmory();
          lb3SyncStage();
          toast('已装备 · ' + g.name);
          return;
        }
      }
    });

    var full = $('lb-full');
    if (full) full.addEventListener('click', function () { var b = $('btn-full'); if (b) b.click(); });
    var mus = $('lb-music');
    if (mus) {
      mus.addEventListener('click', function () {
        S.toggleMusic();
        var on = S.isMusicOn();
        mus.classList.toggle('off', !on);
        mus.setAttribute('aria-label', on ? '关闭音效' : '开启音效');
        toast(on ? '音乐已开启' : '音乐已关闭');
      });
    }
  }

  function lb3Resize() {
    var cv = LB3.cv;
    if (!cv) return;
    var r = cv.getBoundingClientRect();
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    cv.width = Math.max(1, Math.round(r.width * dpr));
    cv.height = Math.max(1, Math.round(r.height * dpr));
    LB3.g.setTransform(dpr, 0, 0, dpr, 0, 0);
    LB3.w = r.width; LB3.h = r.height;
  }

  function lb3Spawn(n) {
    for (var i = 0; i < n; i++) {
      var gold = Math.random() > 0.62;
      LB3.parts.push({
        x: Math.random() * LB3.w,
        y: LB3.h * (0.55 + Math.random() * 0.5),
        vx: (Math.random() - 0.5) * 10,
        vy: -(9 + Math.random() * 20),
        r: gold ? 1.1 + Math.random() * 1.5 : 0.9 + Math.random() * 1.6,
        a: 0.25 + Math.random() * 0.5,
        gold: gold,
        life: 1
      });
    }
  }

  function lb3DrawParts(dt) {
    var g = LB3.g;
    if (!g) return;
    g.clearRect(0, 0, LB3.w, LB3.h);
    if (LB3.burst > 0) { lb3Spawn(26); LB3.burst = 0; }
    if (LB3.parts.length < 34) lb3Spawn(2);
    for (var i = LB3.parts.length - 1; i >= 0; i--) {
      var p = LB3.parts[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 3 * dt;
      p.life -= dt * 0.46;
      if (p.life <= 0 || p.y < -12) { LB3.parts.splice(i, 1); continue; }
      g.beginPath();
      g.fillStyle = p.gold
        ? 'rgba(255,196,96,' + (p.a * p.life) + ')'
        : 'rgba(130,232,255,' + (p.a * p.life) + ')';
      g.shadowColor = p.gold ? 'rgba(255,180,70,0.9)' : 'rgba(110,220,255,0.85)';
      g.shadowBlur = 8;
      g.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      g.fill();
    }
    g.shadowBlur = 0;
  }

  function lb3Start() {
    lb3Init();
    if (LB3.running) return;
    LB3.running = true;
    lb3Resize();
    LB3.parts.length = 0;
    lb3Spawn(22);
    lb3PreloadTurns();
    lb3ApplyTurn();
    LB3.last = performance.now();
    (function loop(ts) {
      if (!LB3.running) return;
      if (document.body.getAttribute('data-screen') !== 'screen-lobby') {
        LB3.running = false;
        return;
      }
      var dt = Math.min(0.05, (ts - LB3.last) / 1000);
      LB3.last = ts;

      /* 松手后的惯性：角度继续滑一点再停 */
      if (!LB3.drag && Math.abs(LB3.spin) > 0.5) {
        LB3.angle = (LB3.angle + LB3.spin * dt) % 360;
        LB3.spin *= Math.pow(0.92, dt * 60);
        lb3ApplyTurn();
      }

      lb3DrawParts(dt);
      LB3.raf = requestAnimationFrame(loop);
    })(LB3.last);
    if (!LB3.resizeBound) {
      LB3.resizeBound = true;
      window.addEventListener('resize', function () { if (LB3.running) lb3Resize(); });
    }
  }

  /* ---------------------------------------------------------- 战区作战中心（全屏） */
  function seasonProgress(season) {
    var total = 0, got = 0, ph = 0;
    LEVELS.forEach(function (lv) {
      if ((lv.season || 's1') !== season) return;
      (lv.words || []).forEach(function (w) {
        total++;
        var m = mastery[w.id];
        if (m && (m.tier | 0) >= 1) got++;
      });
      ph += (lv.phrases || []).length;
    });
    return { total: total, got: got, ph: ph };
  }

  function renderZones(season) {
    var grid = $('zn-grid');
    if (!grid) return;
    state.zoneSeason = season;
    document.body.setAttribute('data-season', season);
    var segs = document.querySelectorAll('#zn-seasons .zn-season');
    for (var i = 0; i < segs.length; i++) {
      segs[i].classList.toggle('on', segs[i].getAttribute('data-s') === season);
    }
    var p1 = seasonProgress('s1'), p2 = seasonProgress('s2');
    if ($('zn-p1')) $('zn-p1').textContent = '已掌握 ' + p1.got + '/' + p1.total + ' 词 · 已开放 6 关';
    if ($('zn-p2')) $('zn-p2').textContent = '已掌握 ' + p2.got + '/' + p2.total + ' 词 · ' + p2.ph + ' 句电台';
    if ($('zn-coin')) $('zn-coin').textContent = state.coins;

    grid.innerHTML = '';
    LEVELS.forEach(function (lv) {
      if ((lv.season || 's1') !== season) return;
      var locked = levelLocked(lv);
      var learned = 0;
      (lv.words || []).forEach(function (w) { var m = mastery[w.id]; if (m && (m.tier | 0) >= 1) learned++; });
      var card = document.createElement('article');
      card.className = 'zn-card' + (locked ? ' locked' : '') + (state.pick === lv.id ? ' picked' : '');
      var cover = lv.thumb
        ? ('assets/' + lv.thumb + '.webp?v=' + (lv.ver || '8'))
        : ('assets/thumb_level' + lv.id + '.webp');
      var extra = (lv.phrases && lv.phrases.length) ? ' + ' + lv.phrases.length + ' 句电台' : '';
      card.innerHTML =
        '<div class="zc-cover" style="background-image:url(\'' + cover + '\')"></div>' +
        '<div class="zc-veil"></div>' +
        '<button class="zc-go">⚡ 立即出击</button>' +
        '<div class="zc-body">' +
          '<div class="zc-no">' + (lv.id < 10 ? '0' : '') + lv.id + (lv.season === 's2' ? ' · S2' : ' · S1') + '</div>' +
          '<div class="zc-name">' + lv.name + '</div>' +
          '<div class="zc-meta">' + (lv.words || []).length + ' 词' + extra + ' · 已掌握 ' + learned + '/' + (lv.words || []).length + '</div>' +
        '</div>';
      card.addEventListener('click', function (e) {
        if (locked) { S.sfx.error(); toast('先通关第 ' + (lv.id - 1) + ' 关'); return; }
        var go = e.target.closest('.zc-go');
        S.sfx.click();
        state.pick = lv.id;
        state.season = lv.season || 's1';
        if (go) { showScreen('screen-lobby'); startLevel(lv.id - 1); return; }
        renderLobby();
        showScreen('screen-lobby');
      });
      grid.appendChild(card);
    });

    (window.METRO_SOON || []).forEach(function (sp) {
      if ((sp.season || 's2') !== season) return;
      var c = document.createElement('article');
      c.className = 'zn-card soon';
      c.innerHTML = '<div class="zc-cover"></div><div class="zc-veil"></div>' +
        '<div class="zc-body"><div class="zc-no">' + (sp.id < 10 ? '0' : '') + sp.id + ' · S2</div>' +
        '<div class="zc-name">' + sp.name + '</div><div class="zc-meta">即将开放</div></div>';
      grid.appendChild(c);
    });
  }

  function renderLobby() {
    /* 赛季主题色跟着状态走：金 = S1，青 = S2 */
    document.body.setAttribute('data-season', state.season === 's2' ? 's2' : 's1');
    stopRepeat();
    state.runCoins = 0;
    showScreen('screen-lobby');
    setHud('地铁逃生');
    S.setEnergy(false);

    // 顶栏已经显示金币/等级，大厅不再重复这两块（元素已删，判空防崩）
    var lcEl = $('lobby-coins');
    if (lcEl) lcEl.textContent = state.coins;
    var leEl = $('lobby-equip');
    if (leEl) leEl.textContent = 'Lv.' + state.equip;
    updateVaultPill();

    /* 赛季切换器状态：S1 = 1-6 关，S2 = 7-12 关（12 关里目前只有 7 可玩） */
    var season = state.season === 's2' ? 's2' : 's1';
    var seg = $('season-seg');
    if (seg) {
      seg.setAttribute('data-season', season);
      [].slice.call(seg.querySelectorAll('.ss-btn')).forEach(function (b) {
        b.classList.toggle('on', b.getAttribute('data-season') === season);
      });
    }

    var box = $('level-cards');
    box.innerHTML = '';
    LEVELS.forEach(function (lv, i) {
      if ((lv.season || 's1') !== season) return;   // 赛季分区：另一季的关卡不进本列表
      var locked = levelLocked(lv);
      var card = document.createElement('button');
      card.className = 'level-card' + (locked ? ' locked' : '');
      var num = ('0' + lv.id).slice(-2);
      card.innerHTML =
        '<img class="lc-bg" alt="">' +
        '<div class="lc-veil"></div>' +
        '<div class="lc-body">' +
          '<div class="lc-top">' +
            '<span class="lc-num">' + num + '</span>' +
            '<span class="lc-map-tag">MAP ' + num + '</span>' +
          '</div>' +
          '<div class="lc-name">' + lv.name + '</div>' +
          '<div class="lc-tag">' + lv.tagline + '</div>' +
          '<div class="lc-go">' + (locked ? '未解锁' : '→') + '</div>' +
        '</div>';

      /* 卡片背景降级链：缩略图(320x568, 约20KB) -> 原图 webp -> jpg -> png -> 主题渐变。
         卡片只有 94px 高，用 720x1280 原图意味着大厅一屏要下 1.1MB，换成缩略图降到 129KB。 */
      var cardBg = card.querySelector('.lc-bg');
      var th2 = lv.theme || {};
      var sky = th2.sky || ['#0b1a24', '#12303c'];
      card.style.background = 'linear-gradient(140deg,' + sky[1] + ' 0%,' + sky[0] + ' 100%)';
      var bgQ = '?v=' + (lv.ver || '8');
      var step = 0;
      cardBg.addEventListener('error', function () {
        step++;
        if (step === 1) { this.src = 'assets/' + lv.bg + '.webp' + bgQ; return; }
        if (step === 2) { this.src = 'assets/' + lv.bg + '.jpg' + bgQ; return; }
        if (step === 3) { this.src = 'assets/' + lv.bg + '.png' + bgQ; return; }
        if (this.parentNode) this.parentNode.removeChild(this);
      });
      if (lv.thumb) {
        cardBg.src = 'assets/' + lv.thumb + '.webp' + bgQ;     // S2：16:9 全景的窄条封面
      } else if (!lv.noBg) {
        cardBg.src = 'assets/thumb_level' + lv.id + '.webp';   // 注意 lv.bg 已是 bg_levelN，别再拼一次
      } else {
        cardBg.parentNode.removeChild(cardBg);                 // 没图就只留主题渐变，不发请求
      }

      card.addEventListener('click', function () {
        if (locked) { S.sfx.error(); toast('先通关第 ' + (lv.id - 1) + ' 关才能解锁'); return; }
        S.sfx.click();
        /* 统一成「先选中、再进场」：点卡只换舞台，出发按钮才开局 */
        state.pick = lv.id;
        renderPick();
        showScreen('screen-lobby');
      });
      box.appendChild(card);
    });

    /* S2 未开放关卡：纯占位卡，点了只提示，不参与解锁与资源预载 */
    if (season === 's2') {
      (window.METRO_SOON || []).forEach(function (sIv) {
        var sc = document.createElement('button');
        sc.className = 'level-card soon locked';
        var sn = ('0' + sIv.id).slice(-2);
        sc.innerHTML =
          '<div class="lc-body">' +
            '<div class="lc-top">' +
              '<span class="lc-num">' + sn + '</span>' +
              '<span class="lc-map-tag">SOON</span>' +
            '</div>' +
            '<div class="lc-name">第 ' + sIv.id + ' 关 · ' + (sIv.name || '敬请期待') + '</div>' +
            '<div class="lc-tag">即将开放</div>' +
            '<div class="lc-go">待解锁</div>' +
          '</div>';
        sc.addEventListener('click', function () {
          S.sfx.click();
          toast('第 ' + sIv.id + ' 关 · ' + (sIv.name || '') + ' 即将开放');
        });
        box.appendChild(sc);
      });
    }

    /* 选中的战区必须属于当前赛季：否则会出现「S1 高亮、舞台却是第 8 战区」 */
    var seasonLevels = LEVELS.filter(function (lv) { return (lv.season || 's1') === season; });
    var pickLv = state.pick ? LEVELS[state.pick - 1] : null;
    if (!pickLv || (pickLv.season || 's1') !== season) {
      var fallback = seasonLevels[0];
      for (var si = 0; si < seasonLevels.length; si++) {
        if (seasonLevels[si].id <= state.unlocked) fallback = seasonLevels[si];
      }
      state.pick = fallback ? fallback.id : state.unlocked;
    }
    renderPick();
    renderModeSeg();
    updateShopDot();
    lb3SyncStage();
    lb3Start();
    if (window.Game3D) {
      window.Game3D.setSeason(state.season);
      window.Game3D.setWeapon(gunSkin() || '');
    }
    updateDailyDot();
  }

  /* 横屏左栏：当前选中战区的详情。竖屏下这栏是 display:none，渲染也无副作用 */
  function pickedLevel() {
    var id = clamp(state.pick || state.unlocked, 1, LEVELS.length);
    return LEVELS[id - 1];
  }

  /* 地图卡：缩略图 + 名字跟着选中战区走（大厅背景是 360° 全景，不再按关卡换） */
  function paintMapThumb(lv) {
    var el = $('lm-thumb');
    var nm = $('lm-name');
    if (nm) nm.textContent = '第 ' + lv.id + ' 关 · ' + lv.name;
    var bg = $('lm-badge');
    if (bg) {
      var s2 = (lv.season || 's1') === 's2';
      bg.textContent = s2 ? 'S2 进阶赛季 · 词句电台' : 'S1 基础赛季 · 单词模式';
    }
    if (!el) return;
    var url = lv.thumb
      ? ('assets/' + lv.thumb + '.webp?v=' + (lv.ver || '8'))
      : ('assets/thumb_level' + lv.id + '.webp');
    if (el.__src === url) return;
    el.__src = url;
    var im = new Image();
    im.onload = function () { el.style.backgroundImage = 'url("' + url + '")'; };
    im.src = url;
  }

  function renderPick() {
    var pick = $('lobby-pick');
    if (!pick) return;

    var lv = pickedLevel();
    if (!lv) return;
    var locked = levelLocked(lv);

    $('lp-no').textContent = ('0' + lv.id).slice(-2);
    $('lp-title').textContent = lv.name;
    $('lp-tag').textContent = lv.tagline || '';
    var un = $('lp-unlocked');
    if (un) un.textContent = state.unlocked;

    var box = $('lp-words');
    box.innerHTML = '';
    lv.words.forEach(function (w) {
      var chip = document.createElement('span');
      chip.className = 'lp-word';
      chip.innerHTML = '<i></i>' + w.en + ' · ' + w.zh;
      chip.firstChild.textContent = w.emoji || '🔤';
      box.appendChild(chip);
    });

    var go = $('lp-go');
    go.disabled = locked;
    /* 按钮文案要短：长关卡名（如「重装机甲指挥中心」）会把按钮挤成两行 */
    go.textContent = locked ? '未解锁 · 先通关上一关' : '⚡ 开始行动 · 第 ' + lv.id + ' 关';

    // 缩略图高亮跟着走
    paintMapThumb(lv);
    var cards = $('level-cards').children;
    for (var i = 0; i < cards.length; i++) {
      cards[i].classList.toggle('picked', i === lv.id - 1);
    }

    /* 竖屏卡带是横滑的：选中的那张自动滑到中间，别让玩家去猜选了谁 */
    var rail = $('level-cards');
    if (rail && !isLandscape()) {
      var pc = rail.querySelector('.level-card.picked');
      if (pc) {
        var pr = pc.getBoundingClientRect(), rr = rail.getBoundingClientRect();
        if (pr.left < rr.left + 10 || pr.right > rr.right - 10) {
          var left = pc.offsetLeft - (rail.clientWidth - pc.offsetWidth) / 2;
          try { rail.scrollTo({ left: Math.max(0, left), behavior: 'smooth' }); }
          catch (e) { rail.scrollLeft = Math.max(0, left); }
        }
      }
    }
  }

  /* 模式切换器：滑块位置 + 选中态 */
  function renderModeSeg() {
    var seg = $('mode-seg');
    if (!seg) return;
    var gun = state.mode === 'gun';
    seg.dataset.mode = gun ? 'gun' : 'parkour';
    var btns = seg.querySelectorAll('.ms-btn');
    for (var i = 0; i < btns.length; i++) {
      var m = btns[i].getAttribute('data-mode');
      btns[i].classList.toggle('on', m === (gun ? 'gun' : 'parkour'));
    }
  }

  /* ================================================================ 战前装弹 / 学词 */

  function startLoadout() {
    var lv = state.level;
    showScreen('screen-loadout');
    setHud('战前装弹');
    $('loadout-title').textContent = '第 ' + lv.id + ' 关 · ' + lv.name;
    $('loadout-sub').textContent = '点开每张卡听真人发音，四个都听完才能出发';
    $('btn-loadout-go').disabled = true;
    $('btn-loadout-go').textContent = '请先听完单词 (0/' + lv.words.length + ')';
    $('btn-loadout-go').classList.remove('ready');
    updateFlareChip();

    /* 关卡中文开场：进装弹页就播，语音通道自动压住 BGM；不覆盖正在报的词 */
    stopRepeat();
    if (S.playGuide) S.playGuide('level' + lv.id);
    agentShow('listen');              // 倾听态常驻：不挡卡片，贴左下安全角

    var read = {};
    var readPh = {};                   // S2 电台短句：点过就算预习
    var grid = $('loadout-cards');
    grid.innerHTML = '';

    /* 出发条件：4 张词卡听完；S2 还要两句电台口令都点过（点即算，不等音频结束，避免卡死） */
    function updGo() {
      var go = $('btn-loadout-go');
      if (!go) return;
      var wDone = Object.keys(read).length, wNeed = lv.words.length;
      var phs = lv.phrases || [];
      var pDone = Object.keys(readPh).length, pNeed = phs.length;
      if (wDone >= wNeed && pDone >= pNeed) {
        if (go.disabled) S.sfx.gold();
        go.disabled = false;
        go.textContent = '⚡ 装弹完毕 · 出发突围';
        go.classList.add('ready');
      } else {
        go.disabled = true;
        go.classList.remove('ready');
        go.textContent = pNeed
          ? '单词 ' + wDone + '/' + wNeed + ' · 电台口令 ' + pDone + '/' + pNeed
          : '请先听完单词 (' + wDone + '/' + wNeed + ')';
      }
    }

    lv.words.forEach(function (w) {
      var card = document.createElement('button');
      card.className = 'load-card';
      card.innerHTML =
        '<div class="load-img-wrap"><img class="load-img" alt="' + w.en + '"></div>' +
        '<span class="load-tick">' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" ' +
          'stroke-linecap="round" stroke-linejoin="round"><path d="M20 6L9 17l-5-5"/></svg>' +
        '</span>' +
        '<div class="load-en">' + phonics(w.en) + '</div>' +
        '<div class="load-zh">' + w.zh + '</div>' +
        '<div class="load-hint">点击听音</div>';
      var thumb = card.querySelector('img');
      if (paintCard(thumb, w)) thumb.classList.add('is-card');
      else thumb.src = wordTile(w).src;
      card.addEventListener('click', function () {
        S.unlock();
        S.sfx.click();
        S.speakWord(w.en, { mode: 'normal' });
        read[w.id] = true;
        recordListen(w);          // 听过就算初见（白装）

        // 焦点改由卡片自身承担：发光脉冲 + 角落声波，不再用顶部浮层挡标题
        card.classList.remove('pulse');
        void card.offsetWidth;
        card.classList.add('read', 'pulse');

        card.querySelector('.load-hint').textContent = '';
        updGo();
        if (navigator.vibrate) { try { navigator.vibrate(10); } catch (e) {} }
      });
      grid.appendChild(card);
    });

    /* ---- S2：本局电台口令条（整句英式发音 + 小特工倾听呼吸） ---- */
    var rbar = $('radio-bar');
    if (rbar) {
      rbar.innerHTML = '';
      var phs2 = lv.phrases || [];
      if (phs2.length) {
        var head = document.createElement('div');
        head.className = 'rb-head';
        head.innerHTML = '📻 本局电台口令<b>' + phs2.length + ' 句 · 点开听整句</b>';
        rbar.appendChild(head);
        phs2.forEach(function (ph) {
          var it = document.createElement('button');
          it.className = 'rb-item';
          it.innerHTML = '<span class="rb-play">▶</span>' +
            '<span class="rb-text"><span class="rb-en">' + ph.en + '</span>' +
            '<span class="rb-zh">' + ph.zh + '</span></span>' +
            '<span class="rb-tick">✓</span>';
          it.addEventListener('click', function () {
            S.unlock();
            S.sfx.click();
            speakPhrase(ph, 'normal');
            it.classList.add('read', 'on');
            setTimeout(function () { if (it) it.classList.remove('on'); }, 900);
            readPh[ph.id] = true;
            updGo();
          });
          rbar.appendChild(it);
        });
        rbar.classList.add('show');
      } else {
        rbar.classList.remove('show');
      }
    }
    updGo();

    $('btn-loadout-go').onclick = function () {
      S.sfx.bolt();
      /* 双倍空投：这里才是真正开局，勾了就扣一支 */
      if (state.flareOn && (armory.consumables.flare || 0) > 0) {
        consume('flare');
        state.flareUsed = true;
        toast('空投信号弹已发射：本局金币 ×2');
      } else {
        state.flareUsed = false;
      }
      nextStage();
    };
  }

  /* ================================================================ 2.5D 跑酷 */

  // 实拍背景的灭点约在画面 55% 处，本引擎的地平线与之对齐
  // 地平线抬到 36.5%：z=1 的消失点，也是背景实拍图灭点要对齐的位置。
  // 脚底 0.84 = 距屏幕底部 16%，主角站得更靠上，近景通道因此变宽。
  var HORIZON_RATIO = 0.365;
  var BASE_RATIO = 0.84;

  function Parkour(level, onDone) {
    this.level = level;
    this.cfg = level.parkour;
    this.onDone = onDone;
    this.canvas = $('pk-canvas');
    this.ctx = this.canvas.getContext('2d');
    this.raf = null;
    this.lastTs = 0;

    this.heroLane = 1;
    this.heroX = 0;
    this.heroTilt = 0;
    this.sideKick = 0;    // 切道冲击方向：+1 向右 -1 向左
    this.sideT = 0;       // 冲击剩余量 0..1，约 0.4s 衰减完
    this.jumpT = -1;      // 判定用时间轴，不动
    this.airGrace = 0;
    this.slideT = -1;     // 判定用时间轴，不动
    this.runPhase = 0;
    /* 渲染用连续姿态：判定看上面的布尔，画面看这三个 0..1 的权重 */
    this.poseJump = 0;
    this.poseSlide = 0;
    this.landSquash = 0;
    this.takeoffSquash = 0;
    // 当前实际显示的姿态贴图。不叠画两张图，避免半透明鬼影
    this.artJump = false;
    this.artSlide = false;
    this.bufferAct = null;
    this.bufferT = 0;
    this.bufferLane = 0;    // 切道缓冲方向（-1/1）
    this.bufferLaneT = 0;

    this.objects = [];
    this.plan = [];
    this.waveIndex = 0;
    this.nextWaveIn = 0.6;

    this.shield = null;
    this.slow = 1;
    this.btWave = -1;

    this.combo = 0;
    this.comboMax = 0;
    this.coins = 0;
    this.backpack = [];

    /* 军火库装备：一局内生效，开局快照，中途改装备不影响本局 */
    this.vest = gearOn('gear_vest');
    this.vestUsed = false;
    this.magnet = gearOn('gear_magnet');
    this.headset = gearOn('gear_headset');
    this.thermalOn = false;
    this.trail = trailSkin();
    this.wrongs = 0;          // 本局失误次数（无伤加成用）
    this.askAt = 0;           // 本波报词时刻（犹豫 >3.5s 判悬赏）
    this.praiseUsed = false;  // 中文鼓励每局最多一次，不打断报词
    this.particles = [];
    this.flyers = [];
    this.pickups = [];   // 沿途金币：{lane(-1..1), z, h(高度档), spin}
    this.icePatches = [];  // 第5关冰面加速带
    this.iceBoostT = 0;    // 提速剩余时间
    this.textFx = [];    // "+10" 浮字
    this.shake = 0;

    /* ---- 镜头与手感 ---- */
    this.camTilt = 0;      // 侧倾弧度，切道瞬间给一个冲击，220ms 阻尼回正
    this.camZoom = 1.035;  // 常驻 1.035 Overscan，冲刺时推到 1.055
    this.freeze = 0;       // 命中顿帧剩余秒数
    this.wrongFlash = 0;   // 选错红晕剩余秒数
    this.fxT = 0;          // 特效时钟（速度线/粒子相位用）
    this.lineA = 0;        // 速度线整体透明度（渐入渐出，避免硬切）
    this.trailPts = [];    // 指尖光轨采样点
    this.fg = [];          // 前景漂浮粒子池（固定 22 个，复用不新建）
    this.finished = false;
    // 世界累计推进量：与物体用的是同一个 dz，背景/枕木/流光全部挂在它上面，
    // 这样子弹时间（slow<1）时整个画面一起慢下来，不会出现背景慢、箱子快的割裂
    this.bgScroll = 0;
    this.finishT = 0;
    this.dead = false;

    this.askQueue = [];
    this.currentAsk = null;

    this.buildPlan();
    this.resize();
    this.initForeground();
  }

  Parkour.prototype.buildPlan = function () {
    var cfg = this.cfg;
    var n = cfg.waves;

    /* 悬赏词 2 倍权重注入：先按权重铺池，再把 1~2 个悬赏词提到最前面，
       孩子这一局一定会再撞见上次错的词。 */
    var bounty = this.level.words.filter(function (w) { return isBounty(w.id); });
    var pool = [];
    bounty.forEach(function (w) { pool.push(w, w); });
    this.level.words.forEach(function (w) { if (!isBounty(w.id)) pool.push(w); });
    var words = shuffle(pool);
    var injected = 0;
    for (var bi = 0; bi < bounty.length && injected < 2; bi++) {
      var at = words.indexOf(bounty[bi]);
      if (at > injected) { words.splice(at, 1); words.splice(injected, 0, bounty[bi]); }
      injected++;
    }

    // 路障波均匀分布
    var barIdx = [];
    if (cfg.barricades > 0) {
      var gap = Math.max(2, Math.floor(n / (cfg.barricades + 1)));
      for (var b = 0; b < cfg.barricades; b++) barIdx.push(Math.min(n - 1, 2 + b * gap));
    }

    var wi = 0;
    for (var i = 0; i < n; i++) {
      if (barIdx.indexOf(i) >= 0) {
        this.plan.push({ type: 'barricade' });
      } else {
        var ask = words[wi % words.length];
        wi++;
        this.plan.push({
          type: 'crate',
          ask: ask,
          waveNo: wi,
          two: (i % 2 === 1 && cfg.twoCrateWaves > 0),
          gold: !!cfg.gold && (wi % 2 === 0)
        });
      }
    }
    this.askQueue = words;
  };

  Parkour.prototype.resize = function () {
    var rect = this.canvas.parentElement.getBoundingClientRect();
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.W = Math.max(280, Math.round(rect.width));
    this.H = Math.max(260, Math.round(rect.height));
    this.canvas.width = this.W * dpr;
    this.canvas.height = this.H * dpr;
    this.canvas.style.width = this.W + 'px';
    this.canvas.style.height = this.H + 'px';
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    /* 横屏：地平线抬到 34%、脚底 86%，把可视高度让给铁轨纵深；
       赛道底边总宽上限 = min(W*0.62, H*1.15)，两侧留出隧道墙面景深
       与双手拇指握持区，箱子也不会被拉到屏幕最边上。 */
    var land = isLandscape();
    this.landscape = land;
    this.horizonY = this.H * (land ? 0.34 : HORIZON_RATIO);
    this.baseY = this.H * (land ? 0.86 : BASE_RATIO);
    var trackW = this.W * 0.90;
    if (land) trackW = Math.min(this.W * 0.62, this.H * 1.15);
    this.trackW = trackW;
    this.laneW = trackW / 3;
    this.cx = this.W / 2;
    this.backdrop = null;
    this._gVig = null;   // 暗角渐变：缓存，避免每帧重建
    this._gTop = null;   // 第 6 关顶部警报红光
    this._gRed = null;   // 选错红晕
  };

  Parkour.prototype.start = function () {
    var self = this;
    this.resize();
    this.nextWaveIn = this.deferFirst ? 999 : 0.5;
    S.preload(this.words || this.level.words);
    S.setEnergy(false);
    $('pk-hint').innerHTML = '<strong>' + this.level.name + '</strong>：听发音，切到装着对的图的那条跑道';
    $('pk-progress').textContent = '0 / ' + this.cfg.waves;
    $('pk-backpack').style.display = this.cfg.gold ? 'flex' : 'none';
    $('pk-backpack').innerHTML = '';
    if (this.cfg.gold) {
      for (var i = 0; i < 6; i++) {
        var s = document.createElement('div');
        s.className = 'slot';
        $('pk-backpack').appendChild(s);
      }
    }
    if (!this.deferFirst) this.spawnWave();
    this.lastTs = performance.now();
    var loop = function (ts) {
      if (self.dead) return;
      var dt = Math.min((ts - self.lastTs) / 1000, 0.05);
      self.lastTs = ts;
      // 单帧异常不许打死整局：抓住、记一次、继续跑
      try {
        self.update(dt);
        self.render();
      } catch (err) {
        if (!self._err) { self._err = err; console.error('[parkour]', err); }
      }
      self.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  };

  Parkour.prototype.destroy = function () {
    this.dead = true;
    stopRepeat();
    if (this.raf) cancelAnimationFrame(this.raf);
  };

  /* ------------------------------------------------ 生成与判定 */

  Parkour.prototype.spawnWave = function () {
    this.thermalOn = false;
    stopRepeat();                     // 换波先把上一波的复读清干净
    if (this.waveIndex >= this.plan.length) return;
    var step = this.plan[this.waveIndex];
    this.waveIndex++;

    if (step.type === 'barricade') {
      this.objects.push({
        kind: 'barricade', lane: 0, z: 1.02, resolved: false, value: 0
      });
      this.currentAsk = { en: 'jump', zh: '跳', id: 'jump', emoji: '⬆️', img: 'word_jump' };
      $('pk-arrow').classList.add('show');
      setTimeout(function () { S.speak('jump', 0.95); }, 120);
      bubble({ en: 'jump', zh: '跳' }, 1400);
      return;
    }

    var ask = step.ask;
    this.currentAsk = ask;
    this.askAt = performance.now();
    var lanes = shuffle([-1, 0, 1]);
    var nObj = step.two ? 2 : 3;

    var others = this.level.words.filter(function (w) { return w.id !== ask.id; });
    others = shuffle(others);

    for (var i = 0; i < nObj; i++) {
      var w = i === 0 ? ask : others[(i - 1) % others.length];
      var isGold = step.gold && i === 0;
      this.objects.push({
        kind: isGold ? 'gold' : 'crate',
        lane: lanes[i],
        z: 1.02,
        word: w,
        isAsk: w.id === ask.id,
        resolved: false,
        fails: 0,
        value: isGold ? this.level.reward.gold : this.level.reward.crate
      });
    }
    this.btWave = -1;

    var self = this;
    setTimeout(function () {
      if (self.dead || !self.currentAsk || self.currentAsk.id !== ask.id) return;
      if (!S.startWordRepeat) { S.speak(ask.en, 1.0); return; }
      /* 未作答自动复读：最多 3 遍，每遍播完隔 750ms；箱子进判定线即停 */
      S.startWordRepeat(ask.en, {
        maxRepeats: 3,
        gapMs: 750,
        shouldContinue: function () {
          if (self.dead || !self.currentAsk || self.currentAsk.id !== ask.id) return false;
          var box = null;
          for (var i = 0; i < self.objects.length; i++) {
            if (self.objects[i].isAsk && !self.objects[i].resolved) { box = self.objects[i]; break; }
          }
          return !!box && box.z > 0.01;
        }
      });
    }, 140);

    this.spawnCoinRun();
    if (this.cfg.ice) this.spawnIcePatch();
    var rp = $('pk-replay');
    if (rp) rp.classList.add('show');
  };

  Parkour.prototype.pass = function (obj) {
    stopRepeat();
    obj.resolved = true;
    obj.z = -0.4;
    if (obj.kind === 'barricade') {
      $('pk-arrow').classList.remove('show');
      this.combo++;
      this.comboMax = Math.max(this.comboMax, this.combo);
      this.coins += 50;
      this.burst(this.W * 0.5, this.baseY - 40, 14, '#7dd3fc', 'spark');
      toast('跳过去了！');
      S.sfx.land();
      this.showCombo();
    }
  };

  Parkour.prototype.hit = function (obj) {
    if (!obj.word) { this.breakBarricade(obj); return; }
    this.thermalOn = false;          // 透视卡只管到本波命中为止
    stopRepeat();                    // 作答即停：复读一遍都不许再排
    obj.resolved = true;
    obj.z = -0.4;
    this.combo++;
    this.comboMax = Math.max(this.comboMax, this.combo);
    this.coins += obj.value;
    state.runCoins = this.coins;
    markWord(obj.word, true, obj.isAsk ? performance.now() - (this.askAt || performance.now()) : 0);

    var p = this.project(0, obj.lane);
    this.burst(p.x, p.y - 30, obj.kind === 'gold' ? 26 : 18, obj.kind === 'gold' ? '#fbbf24' : '#d9a066', obj.kind === 'gold' ? 'gold' : 'wood');
    this.flyers.push({ x: p.x, y: p.y - 30, t: 0 });

    if (obj.kind === 'gold') { S.sfx.gold(); } else { S.sfx.metal(); }
    buzz(28);
    this.shake = Math.max(this.shake, 5);
    this.freeze = Math.max(this.freeze, 0.04);   // 40ms 顿帧
    S.speak(obj.word.en, 1.0);
    bubble(obj.word, 1600);

    if (this.cfg.gold && this.backpack.length < 6) {
      this.backpack.push(obj.word);
      this.renderBackpack();
    }

    this.showCombo();
    if (this.combo > 0 && this.combo % 3 === 0) {
      /* 连击 3 的倍数：中文鼓励每局只播一次，且只在不报词的空档插进去 */
      var praised = false;
      if (!this.praiseUsed && S.playGuide) {
        praised = S.playGuide('encourage', { priority: 1 });
        if (praised) this.praiseUsed = true;
      }
      agentShow('praise', 1600);
      if (praised) {
        toast('连对 ' + this.combo + ' 个');
      } else if (this.combo % 6 === 0) {
        S.sfx.cheer2(); toast('Unstoppable! 连对 ' + this.combo + ' 个');
      } else {
        S.sfx.cheer(); toast('Awesome! 连对 ' + this.combo + ' 个');
      }
    }
    setHud('跑酷');
  };

  Parkour.prototype.showCombo = function () {
    if (this.combo < 2) return;
    var el = $('pk-combo');
    el.textContent = 'x' + this.combo;
    el.classList.add('on');
    el.classList.remove('pop');
    void el.offsetWidth;
    el.classList.add('pop');
    // 只在 x3 / x5 的整数倍闪一下金光，其余时候安静地显示数字
    if (this.combo % 3 === 0 || this.combo % 5 === 0) {
      el.classList.remove('flash');
      void el.offsetWidth;
      el.classList.add('flash');
    }
    clearTimeout(this._comboTimer);
    this._comboTimer = setTimeout(function () { el.classList.remove('on'); }, 1600);
  };

  /* 路障被教官撞开：只走特效，不计金币、不报词（路障没有 word，走 hit() 会崩） */
  Parkour.prototype.breakBarricade = function (obj) {
    stopRepeat();
    obj.resolved = true;
    obj.z = -0.4;
    var p = this.project(0, obj.lane);
    this.burst(p.x, p.y - 34, 24, '#94a3b8', 'wood');
    this.shake = Math.max(this.shake, 6);
    this.freeze = Math.max(this.freeze, 0.04);
    S.sfx.metal();
    toast('教官帮你撞开了！下次记得提前起跳');
  };

  Parkour.prototype.shieldBounce = function (obj) {
    /* 三级防弹衣：每局第一次撞错直接免伤——箱子被打碎，连击不清零、不扣分 */
    if (this.vest && !this.vestUsed && obj.kind !== 'barricade') {
      this.vestUsed = true;
      this.wrongs++;
      if (obj.word) markWord(obj.word, false);
      obj.resolved = true;
      obj.z = -0.4;
      var vp = this.project(0.05, obj.lane);
      this.burst(vp.x, vp.y - 40, 30, '#60a5fa', 'shield');
      this.burst(vp.x, vp.y - 40, 12, '#93c5fd', 'gold');
      this.shake = Math.max(this.shake, 6);
      this.freeze = Math.max(this.freeze, 0.03);
      S.sfx.shield();
      toast('三级防弹衣挡下了，连击保住');
      return;
    }

    this.wrongs++;
    if (obj.word) markWord(obj.word, false);
    stopRepeat();                    // 答错立即停复读，后面按需重听一次
    agentShow('retry', 1600);        // 撞错：加油态，配合慢速重听
    buzz([20, 30, 20]);
    obj.fails = (obj.fails || 0) + 1;
    this.combo = 0;
    this.shake = Math.max(this.shake, 4);
    this.wrongFlash = 0.18;      // 四周淡红警示暗角
    S.sfx.shield();
    var p = this.project(0.05, obj.lane);
    this.burst(p.x, p.y - 40, 20, '#60a5fa', 'shield');

    if (this.currentAsk) {
      bubble(this.currentAsk, 2200);
      S.speak(this.currentAsk.en, 0.7);
    }

    if (obj.fails >= 4) {
      if (obj.kind === 'barricade') { this.breakBarricade(obj); return; }
      toast('教练帮你破门！记住这个音~');
      this.hit(obj);
      return;
    }
    this.shield = { t: 2.4, obj: obj };
    toast(obj.fails >= 2 ? '看金色高亮！切到那条道' : '护盾挡住啦！快切到对的跑道');
  };

  Parkour.prototype.resolveAt = function () {
    var self = this;
    this.objects.forEach(function (o) {
      if (o.resolved) return;
      if (o.z > 0.02) return;

      if (o.kind === 'barricade') {
        if (self.jumpT >= 0 || self.airGrace > 0) self.pass(o);
        else self.shieldBounce(o);
        return;
      }
      if (o.lane !== self.heroLane - 1) { o.resolved = true; o.z = -0.4; return; }
      if (o.isAsk) self.hit(o);
      else self.shieldBounce(o);
    });
  };

  /* ------------------------------------------------ 更新 */

  Parkour.prototype.update = function (dt) {
    /* 顿帧：世界逻辑整个停住，但镜头、粒子和浮字照常渲染，
       观感是「砸中那一瞬间画面定住」，不是卡死。 */
    this.fxT += dt;
    this.updateCamera(dt);
    this.updateForeground(dt);
    this.decayTrail();

    if (this.freeze > 0) {
      this.freeze -= dt;
      this.updateParticles(dt);
      this.textFx.forEach(function (f) { f.t += dt; });
      return;
    }

    if (this.finished) {
      this.finishT += dt;
      this.updateParticles(dt);
      if (this.finishT > 1.6 && !this._done) {
        this._done = true;
        this.destroy();
        this.onDone({ coins: this.coins, comboMax: this.comboMax, backpack: this.backpack, wrongs: this.wrongs });
      }
      return;
    }

    /* --- 动作时间轴：判定逻辑保持原样 --- */
    if (this.jumpT >= 0) {
      this.jumpT += dt / 0.70;
      if (this.jumpT >= 1) {
        this.jumpT = -1;
        this.airGrace = 0.34;
        this.landSquash = 1;
        this.artJump = false;   // 落地瞬间切回跑姿，屈膝压缩掩盖切换
        S.sfx.land();
      }
    } else if (this.airGrace > 0) {
      this.airGrace -= dt;
    }
    if (this.slideT >= 0) {
      this.slideT += dt / 0.55;
      if (this.slideT >= 1) this.slideT = -1;
    }

    /* --- 渲染姿态：连续缓动，消灭所有硬切 --- */
    // 起跳/下铲快，落地/起身略慢，手感更自然
    var jumpTarget = this.jumpT >= 0 ? 1 : 0;
    var slideTarget = this.slideT >= 0 ? 1 : 0;
    this.poseJump = approach(this.poseJump, jumpTarget, dt, jumpTarget ? 24 : 13);
    this.poseSlide = approach(this.poseSlide, slideTarget, dt, slideTarget ? 22 : 15);
    if (this.landSquash > 0) this.landSquash = Math.max(0, this.landSquash - dt * 4.5);
    if (this.takeoffSquash > 0) this.takeoffSquash = Math.max(0, this.takeoffSquash - dt * 8);

    // 切道缓冲：空中/滑铲时划动不丢，落地瞬间补上，消除「划了没反应」
    if (this.bufferLaneT > 0) {
      this.bufferLaneT -= dt;
      if (this.jumpT < 0 && this.slideT < 0 && this.bufferLane) {
        var bd = this.bufferLane;
        this.bufferLane = 0;
        this.bufferLaneT = 0;
        var bx = clamp(this.heroLane + bd, 0, 2);
        if (bx !== this.heroLane) {
          this.heroLane = bx;
          this.sideKick = bd;
          this.sideT = 1;
          this.camTilt = -bd * 0.026;   // ±1.5°，220ms 回正
          S.sfx.whoosh();
          buzz(8);
        }
      } else if (this.bufferLaneT <= 0) {
        this.bufferLane = 0;
      }
    }

    // 输入缓冲：动作快结束时按键不会吞，落地/起身后立刻接上
    if (this.bufferT > 0) {
      this.bufferT -= dt;
      if (this.jumpT < 0 && this.slideT < 0 && this.bufferAct) {
        var act = this.bufferAct;
        this.bufferAct = null;
        this.bufferT = 0;
        if (act === 'jump') pkJump();
        else if (act === 'slide') pkSlide();
      } else if (this.bufferT <= 0) {
        this.bufferAct = null;
      }
    }

    // 步频 2.8Hz ≈ 真人跑速（180 步/分）。
    // 这个值同时决定 128 帧精灵图的播放速度：每步 128/12≈10.67 帧，
    // 2.8×10.67≈29.9 帧/秒，正好按生成时的 30fps 原速播放，不快不慢。
    this.runPhase += dt * 2.8;

    // 切道：指数逼近 + 身体先倾后跟，帧率无关
    var targetX = (this.heroLane - 1) * this.laneW;
    this.heroX = approach(this.heroX, targetX, dt, 13);
    var laneErr = (targetX - this.heroX) / this.laneW;
    // 倾斜要够大、且回落要慢，否则切道看着就是纯平移（0.32rad≈18°）
    var tiltTarget = clamp(-laneErr * 0.55, -0.32, 0.32);
    this.heroTilt = approach(this.heroTilt, tiltTarget, dt, 6.5);

    // 切道冲击：换道瞬间给一个明显的侧倾，0.4s 内回正。
    // 光靠上面的 laneErr 倾斜，角色一到位就归零，视觉上等于没有动作。
    this.sideT = Math.max(0, this.sideT - dt * 2.5);

    if (this.shake > 0) this.shake = Math.max(0, this.shake - dt * 26);
    this.updateParticles(dt);

    // 护盾期：世界冻结，允许改道
    if (this.shield) {
      this.shield.t -= dt;
      var obj = this.shield.obj;
      if (obj && this.heroLane - 1 === obj.lane && obj.isAsk) {
        this.shield = null;
        this.hit(obj);
      } else if (this.shield.t <= 0) {
        if (obj) obj.z = -0.4;
        this.shield = null;
        toast('继续跑！听清下一个~');
      }
      return;
    }

    // 子弹时间：最近的待判物体进入近场就减速
    var near = null;
    for (var i = 0; i < this.objects.length; i++) {
      var o = this.objects[i];
      if (o.resolved) continue;
      if (o.z < this.cfg.bulletTimeAt && o.z > 0.02) { near = o; break; }
    }
    if (near) {
      this.slow = lerp(this.slow, 0.34, Math.min(1, dt * 6));
      $('pk-bullet').classList.add('show');
      if (this.btWave !== this.waveIndex && this.currentAsk && this.currentAsk.id !== 'jump') {
        this.btWave = this.waveIndex;
        // 子弹时间不再额外补一遍：复读调度器已负责 3 遍，避免出现第 4 遍
      }
    } else {
      this.slow = lerp(this.slow, 1, Math.min(1, dt * 5));
      $('pk-bullet').classList.remove('show');
    }

    var iceK = 1 + Math.min(1, this.iceBoostT / 0.5) * 0.42;   // 冰面提速最高 +42%
    var speedMul = this.headset ? 0.85 : 1;
    var dz = (this.cfg.baseSpeed * dt * this.slow + this.cfg.baseSpeed * 0.28 * dt) * iceK * speedMul;
    this.bgScroll += dz;      // 背景与障碍物共用这个推进量，速度天然一致
    this.lastDz = dz;
    for (var k = 0; k < this.objects.length; k++) {
      if (!this.objects[k].resolved) this.objects[k].z -= dz;
    }
    // 冰面加速带同样吃 dz
    for (var ii = 0; ii < this.icePatches.length; ii++) {
      if (!this.icePatches[ii].used) this.icePatches[ii].z -= dz;
    }
    this.icePatches = this.icePatches.filter(function (q) { return q.z > -0.4; });

    // 金币吃同一个 dz —— 和枕木、流光、木箱严格同速，不会自己漂
    for (var ci = 0; ci < this.pickups.length; ci++) {
      if (!this.pickups[ci].got) this.pickups[ci].z -= dz;
      this.pickups[ci].spin += dt * 5.4;
    }

    // 终点信号烟
    if (this.waveIndex >= this.plan.length && this.objects.filter(function (o) { return !o.resolved; }).length === 0) {
      if (!this.finished) {
        this.finished = true;
        stopRepeat();
        this.finishT = 0;
        $('pk-bullet').classList.remove('show');
        $('pk-arrow').classList.remove('show');
        S.sfx.upgrade();
        toast('撤离信号烟已点燃！');
      }
      return;
    }

    this.resolveAt();
    this.collectPickups(dt);
    this.updateIce(dt);

    // 下一波
    if (this.objects.every(function (o) { return o.resolved; })) {
      this.objects = [];
      if (this.waveIndex < this.plan.length) {
        this.nextWaveIn -= dt;
        if (this.nextWaveIn <= 0) {
          this.nextWaveIn = 0.55;
          this.spawnWave();
        }
      }
    }

    if (this._hudCoins !== this.coins) {
      this._hudCoins = this.coins;
      var ce = $('pkh-coins');
      if (ce) ce.textContent = this.coins;
    }
    var pn = Math.min(this.waveIndex, this.cfg.waves);
    if (this._hudWave !== pn) {
      this._hudWave = pn;
      var pe = $('pk-progress');
      if (pe) pe.textContent = pn + '/' + this.cfg.waves;
    }
  };

  Parkour.prototype.burst = function (x, y, n, color, kind) {
    for (var i = 0; i < n; i++) {
      this.particles.push({
        x: x, y: y,
        vx: rnd(-160, 160), vy: rnd(-260, -40),
        life: rnd(0.4, 0.9), max: 0.9,
        size: rnd(2, 6), color: color, kind: kind,
        g: kind === 'shield' ? 240 : 620
      });
    }
  };

  Parkour.prototype.updateParticles = function (dt) {
    // 跑动尘土：频率跟着推进速度走，慢镜头时自动变稀，不再匀速冒烟
    var spdK = this.lastDz ? Math.min(2.4, Math.max(0.35, this.lastDz / 0.0045)) : 1;
    if (!this.finished && Math.random() < 0.26 * spdK) {
      var p = this.project(0.02, this.heroLane - 1);
      this.particles.push({
        x: p.x + rnd(-16, 16), y: this.baseY + rnd(-2, 6),
        vx: rnd(-34, 34), vy: rnd(-30, -8),
        life: 0.5, max: 0.5, size: rnd(1, 2.4),
        color: 'rgba(190,206,218,0.22)', kind: 'dust', g: 22
      });
    }

    for (var i = this.particles.length - 1; i >= 0; i--) {
      var q = this.particles[i];
      q.life -= dt;
      if (q.life <= 0) { this.particles.splice(i, 1); continue; }
      q.vy += q.g * dt;
      q.x += q.vx * dt;
      q.y += q.vy * dt;
    }

    for (var j = this.flyers.length - 1; j >= 0; j--) {
      var f = this.flyers[j];
      f.t += dt * 1.6;
      if (f.t >= 1) this.flyers.splice(j, 1);
    }
  };

  /* ------------------------------------------------ 投影
   * 全场景唯一的透视函数。铁轨枕木、隧道壁流光、木箱、路障、粒子
   * 全部必须走这里 —— 同一个 z 必须算出同一个位置、同一个速度。
   *
   * z = 1.0 是远方隧道消失点（地平线），z = 0.0 是玩家脚下判定线。
   * 非线性缓动而不是物理倒数：倒数 1/(1+kz) 在中段偏大，远处看着不够远、
   * 近处放大又不够猛。pow(1-z, 1.65) 让远端克制、临近判定线时饱满，
   * 更贴近跑酷游戏想要的「扑面而来」。 */
  var PROJ_MIN = 0.14;     // z=1 处的缩放（远端小巧）
  var PROJ_MAX = 1.00;     // z=0 处的缩放（脚下饱满）
  var PROJ_EASE = 1.65;

  /* 位置系数：纯缓动 0..1。z=1 时正好落在地平线、横向收拢到中线，
     不能拿带下限的缩放当位置用，否则物体永远到不了消失点、
     看起来像凭空出现在半空。 */
  function projE(z) {
    var t = 1 - z;
    if (t < 0) t = 0; else if (t > 1) t = 1;
    return Math.pow(t, PROJ_EASE);
  }

  /* 缩放：远端不会缩到 0，留一个下限，保证远处也看得见轮廓 */
  function projP(z) {
    return PROJ_MIN + (PROJ_MAX - PROJ_MIN) * projE(z);
  }

  Parkour.prototype.project = function (z, lane) {
    var e = projE(z);
    return {
      x: this.cx + (lane || 0) * this.laneW * e,
      y: this.horizonY + (this.baseY - this.horizonY) * e,
      s: projP(z)
    };
  };

  /* ------------------------------------------------ 渲染 */

  Parkour.prototype.render = function () {
    var c = this.ctx, W = this.W, H = this.H, self = this;

    c.save();
    /* 镜头统一变换：常驻 1.035 Overscan，保证侧倾/震屏时四角绝不露黑边。
       围绕画面中心旋转，切道侧倾 ±1.5°。
       注意：Parkour 只有 cx，没有 cy —— 以前用 this.cy 会让 translate 收到 NaN，
       浏览器对非有限参数是「静默忽略」而不是报错，结果缩放变成以画布左上角为轴心，
       画面整体偏移却完全不报错。这里必须显式用 W/2、H/2。 */
    var mcx = W / 2, mcy = H / 2;
    var sc = this.camZoom;
    var at = Math.abs(this.camTilt);
    if (at > 0.0002) {
      /* 旋转会把四角甩出去：竖屏 390x844 转 1.5° 时角点横向位移 11px，
         1.035 的常驻余量不够（差约 4px）。这里按几何需求算最小值补上，
         只在 200ms 的侧倾期间生效，肉眼看不出来，但四角绝不会露黑边。 */
      var needX = 1 + (H / 2) * Math.sin(at) / (W / 2);
      var needY = 1 + (W / 2) * Math.sin(at) / (H / 2);
      var need = Math.max(needX, needY) * 1.012;   // 留 1.2% 余量，避免浮点误差露 1px 缝
      if (sc < need) sc = need;
    }
    c.translate(mcx, mcy);
    if (at > 0.0002) c.rotate(this.camTilt);
    if (sc !== 1) c.scale(sc, sc);
    c.translate(-mcx, -mcy);
    if (this.shake > 0) {
      c.translate(rnd(-this.shake, this.shake) * 0.5, rnd(-this.shake, this.shake) * 0.5);
    }

    c.imageSmoothingEnabled = true;
    if ('imageSmoothingQuality' in c) c.imageSmoothingQuality = 'high';

    this.drawBackdrop(c, W, H);
    /* S2 的实拍图是横向公路，自带路面向侧面弯，和引擎的三车道投影对不上。
       这类关卡在竖屏也叠一层半透明路面，把车道结构压回画面中心。 */
    if (this.level.trackOverlay && !this.landscape) {
      c.save();
      c.globalAlpha = 0.96;
      this.drawTrack(c, W, H);
      c.restore();
    } else {
      this.drawTrack(c, W, H);
    }

    this.drawIcePatches(c);
    this.drawPickups(c);

    // 物体：远的先画
    var list = this.objects.slice().sort(function (a, b) { return b.z - a.z; });
    list.forEach(function (o) { self.drawObject(c, o); });

    this.drawHero(c);

    // 粒子
    this.particles.forEach(function (q) {
      var a = clamp(q.life / q.max, 0, 1);
      c.globalAlpha = q.kind === 'dust' ? a * 0.85 : a;
      c.fillStyle = q.color;
      if (q.kind === 'wood') {
        c.fillRect(q.x, q.y, q.size, q.size);
      } else {
        c.beginPath();
        c.arc(q.x, q.y, q.size, 0, Math.PI * 2);
        c.fill();
      }
      c.globalAlpha = 1;
    });

    // 金币飞向背包
    this.flyers.forEach(function (f) {
      var tx = 34, ty = 28, t = Math.min(1, f.t);
      var x = lerp(f.x, tx, t * t), y = lerp(f.y, ty, t * t) - Math.sin(Math.PI * t) * 60;
      c.globalAlpha = 1 - t * 0.4;
      c.fillStyle = '#fbbf24';
      c.beginPath(); c.arc(x, y, 8 - t * 5, 0, Math.PI * 2); c.fill();
      c.strokeStyle = '#fff7d6'; c.lineWidth = 1.5; c.stroke();
      c.globalAlpha = 1;
    });

    this.drawTextFx(c);
    if (this.finished) this.drawEvac(c, W, H);

    c.restore();

    /* 顶层特效：不跟着镜头转，避免速度线/光轨被旋转带歪 */
    this.drawSpeedLines(c, W, H);
    this.drawForeground(c, W, H);
    this.drawTrail(c);
    this.drawVignette(c, W, H);
    this.drawRedFlash(c, W, H);
  };

  /* ------------------------------------------------ 沿途金币串
   * 和木箱共用 project(z) 与同一个 dz：位置、大小、速度全部一致。
   * h 是高度档：0 贴地（谁都能收）、1 高空（要跳）、-1 低空（要滑铲）。 */

  Parkour.prototype.spawnCoinRun = function () {
    var startLane = this.heroLane - 1;            // 转成 -1/0/1
    var kind = Math.random();
    var n = 7 + Math.floor(Math.random() * 3);
    var target = startLane;
    if (kind >= 0.34 && kind < 0.66) {
      // 引导切道的斜串：从当前道滑向相邻道，自然把孩子往目标道上带
      if (startLane === -1) target = 1;
      else if (startLane === 0) target = Math.random() < 0.5 ? -1 : 1;
      else target = -1;
    }

    for (var i = 0; i < n; i++) {
      var t = n > 1 ? i / (n - 1) : 0;
      var lane = startLane, h = 0;
      if (kind < 0.34) {
        lane = startLane;                                   // 直线串
      } else if (kind < 0.66) {
        lane = Math.round(startLane + (target - startLane) * t);   // 斜串取整成轨道
        if (lane < -1) lane = -1; else if (lane > 1) lane = 1;
      } else if (kind < 0.83) {
        lane = startLane; h = Math.sin(t * Math.PI);        // 高空弧线，顶点起跳才够得着
      } else {
        lane = startLane; h = -1;                           // 低空直线，滑铲收
      }
      this.pickups.push({
        lane: lane, z: 1.06 - t * 0.66, h: h,
        spin: Math.random() * Math.PI, got: false, gotT: 0
      });
    }
  };

  Parkour.prototype.collectPickups = function (dt) {
    var airborne = this.jumpT >= 0 || this.airGrace > 0;
    var sliding = this.slideT >= 0;
    var picked = 0;

    for (var i = 0; i < this.pickups.length; i++) {
      var p = this.pickups[i];
      if (p.got) { p.gotT += dt; continue; }
      if (p.z > 0.28 || p.z < -0.25) continue;

      var hl = this.heroLane - 1;

      /* 磁铁背包：左右相邻道的金币，进到 z<0.28 就贴着主角飞过来 */
      if (this.magnet && !p.homing && Math.abs(p.lane - hl) <= 1 && p.z < 0.28 && p.z > 0.07) {
        p.homing = true;
      }

      if (p.homing) {
        p.lane += (hl - p.lane) * Math.min(1, dt * 9);
        p.h = 0;
        if (Math.random() < 0.5) {
          var mp0 = this.project(p.z, p.lane);
          this.particles.push({ x: mp0.x, y: mp0.y - mp0.s * 28, vx: 0, vy: -40, life: 0.22, max: 0.22, gold: true });
        }
        if (p.z > 0.04) continue;      // 还在飞，等贴脸再收
      } else {
        if (p.z > 0.07) continue;
        if (p.lane !== hl) continue;
        if (p.h > 0.35 && !airborne) continue;
        if (p.h < -0.5 && !sliding) continue;
      }

      p.got = true;
      p.gotT = 0;
      picked++;
      this.coins += 10;
      state.runCoins = this.coins;

      var pr = this.project(p.z, p.lane);
      var lift = p.h > 0 ? pr.s * 78 * p.h : (p.h < 0 ? pr.s * 12 : pr.s * 30);
      this.textFx.push({ x: pr.x, y: pr.y - lift - pr.s * 16, t: 0 });
    }

    if (picked > 0) { S.sfx.coin(); buzz(10); setHud('跑酷'); }

    this.pickups = this.pickups.filter(function (q) {
      return q.z > -0.55 && !(q.got && q.gotT > 0.45);
    });
  };

  /* ------------------------------------------------ 冰面加速带（第 5 关） */

  Parkour.prototype.spawnIcePatch = function () {
    this.icePatches.push({
      lane: Math.floor(Math.random() * 3) - 1,
      z: 1.0,
      len: 0.34,
      used: false
    });
  };

  Parkour.prototype.updateIce = function (dt) {
    if (this.iceBoostT > 0) this.iceBoostT = Math.max(0, this.iceBoostT - dt);

    for (var i = 0; i < this.icePatches.length; i++) {
      var p = this.icePatches[i];
      if (p.used) continue;
      if (p.z > 0.08 || p.z < -p.len) continue;
      if (p.lane !== this.heroLane - 1) continue;

      p.used = true;
      this.iceBoostT = 0.6;
      this.shake = Math.max(this.shake, 2);

      // 冰晶：脚下一小簇
      var pr = this.project(0, p.lane);
      for (var k = 0; k < 9; k++) {
        this.particles.push({
          x: pr.x + rnd(-18, 18), y: this.baseY + rnd(-4, 6),
          vx: rnd(-40, 40), vy: rnd(-70, -20),
          life: 0.55, max: 0.55, size: rnd(1.4, 3),
          color: 'rgba(180,236,255,0.55)', kind: 'ice', g: 130
        });
      }
      if (S && S.sfx && S.sfx.ice) S.sfx.ice();
    }
  };

  Parkour.prototype.drawIcePatches = function (c) {
    if (!this.icePatches.length) return;

    for (var i = 0; i < this.icePatches.length; i++) {
      var p = this.icePatches[i];
      if (p.z < -0.02) continue;

      var zFar = Math.min(1, p.z);
      var zNear = Math.max(0, p.z - p.len);
      var pf = this.project(zFar, p.lane);
      var pn = this.project(zNear, p.lane);

      var wf = this.laneW * 0.28 * pf.s;
      var wn = this.laneW * 0.28 * pn.s;

      c.save();
      if (p.used) c.globalAlpha = 0.35;
      c.beginPath();
      c.moveTo(pf.x - wf, pf.y);
      c.lineTo(pf.x + wf, pf.y);
      c.lineTo(pn.x + wn, pn.y);
      c.lineTo(pn.x - wn, pn.y);
      c.closePath();

      var g = c.createLinearGradient(pf.x, pf.y, pn.x, pn.y);
      g.addColorStop(0, 'rgba(140,220,255,0.10)');
      g.addColorStop(0.45, 'rgba(190,240,255,0.30)');
      g.addColorStop(1, 'rgba(230,250,255,0.44)');
      c.fillStyle = g;
      c.fill();

      c.strokeStyle = 'rgba(200,245,255,0.55)';
      c.lineWidth = 1;
      c.stroke();

      // 冰面划痕
      c.globalAlpha = (p.used ? 0.2 : 0.4);
      c.strokeStyle = 'rgba(255,255,255,0.7)';
      c.lineWidth = Math.max(0.6, pn.s * 1.4);
      for (var s2 = -1; s2 <= 1; s2++) {
        c.beginPath();
        c.moveTo(pf.x + wf * 0.4 * s2, pf.y);
        c.lineTo(pn.x + wn * 0.4 * s2, pn.y);
        c.stroke();
      }
      c.restore();
    }
  };

  /* ------------------------------------------------ 镜头语言
   * 常驻 1.035 Overscan（防旋转/震屏露黑边），切道给 ±1.5° 侧倾并在 220ms 内回正，
   * combo>=3 或踩到冰面加速带时平滑推近到 1.055（FOV 推进感）。 */

  Parkour.prototype.updateCamera = function (dt) {
    // 目标角永远是 0：切道时给一个脉冲，之后指数回正（speed 13 ≈ 220ms 收敛 95%）
    if (Math.abs(this.camTilt) > 0.00005) this.camTilt = approach(this.camTilt, 0, dt, 13);
    else this.camTilt = 0;

    var hot = this.combo >= 3 || this.iceBoostT > 0;
    var zTarget = hot ? 1.055 : 1.035;
    this.camZoom = approach(this.camZoom, zTarget, dt, hot ? 5.5 : 4);

    if (this.wrongFlash > 0) this.wrongFlash = Math.max(0, this.wrongFlash - dt);
    this.lineA = approach(this.lineA, hot ? 1 : 0, dt, 6);
  };

  /* ------------------------------------------------ 前景漂浮粒子
   * 固定 22 个对象循环复用，不新建不销毁，避免 GC 抖动。 */

  var FG_STYLE = {
    1: { colors: ['#cfe6f2'], size: [1.2, 2.2], vy: [-7, -2], vx: [-6, 6], a: 0.22 },
    2: { colors: ['#cfe6f2'], size: [1.2, 2.2], vy: [-7, -2], vx: [-6, 6], a: 0.22 },
    3: { colors: ['#ffcf6b', '#8ee6a8'], size: [1.4, 2.6], vy: [-9, -3], vx: [-7, 7], a: 0.26 },
    4: { colors: ['#ffb46b', '#c86bff'], size: [1.4, 3.0], vy: [-20, -7], vx: [-12, 12], a: 0.34 },
    5: { colors: ['#eaf8ff'], size: [1.6, 3.2], vy: [7, 16], vx: [-10, 10], a: 0.5 },
    6: { colors: ['#ff8a6a', '#ffd166'], size: [1.2, 2.4], vy: [-30, -10], vx: [-14, 14], a: 0.3 }
  };

  Parkour.prototype.initForeground = function () {
    var id = (this.level && this.level.id) || 1;
    this.fgStyle = FG_STYLE[id] || FG_STYLE[1];
    this.fg = [];
    for (var i = 0; i < 22; i++) {
      this.fg.push({
        x: Math.random() * this.W,
        y: Math.random() * this.H,
        vx: rnd(this.fgStyle.vx[0], this.fgStyle.vx[1]),
        vy: rnd(this.fgStyle.vy[0], this.fgStyle.vy[1]),
        s: rnd(this.fgStyle.size[0], this.fgStyle.size[1]),
        c: pick(this.fgStyle.colors),
        ph: Math.random() * Math.PI * 2
      });
    }
  };

  Parkour.prototype.updateForeground = function (dt) {
    var W = this.W, H = this.H;
    for (var i = 0; i < this.fg.length; i++) {
      var q = this.fg[i];
      q.ph += dt * 1.7;
      q.x += (q.vx + Math.sin(q.ph) * 7) * dt;
      q.y += q.vy * dt;
      // 出界就绕回另一侧，保证数量恒定
      if (q.y < -12) { q.y = H + 10; q.x = Math.random() * W; }
      else if (q.y > H + 12) { q.y = -10; q.x = Math.random() * W; }
      if (q.x < -12) q.x = W + 10;
      else if (q.x > W + 12) q.x = -10;
    }
  };

  Parkour.prototype.drawForeground = function (c, W, H) {
    var st = this.fgStyle;
    if (!st) return;

    // 第 6 关：顶部边缘极淡红色警报呼吸
    if (this.level && this.level.id === 6) {
      var pulse = 0.5 + 0.5 * Math.sin(this.fxT * 1.6);
      if (!this._gTop) {
        var g = c.createLinearGradient(0, 0, 0, H * 0.16);
        g.addColorStop(0, 'rgba(255,74,58,1)');
        g.addColorStop(1, 'rgba(255,74,58,0)');
        this._gTop = g;
      }
      c.save();
      c.globalAlpha = 0.07 + pulse * 0.06;
      c.fillStyle = this._gTop;
      c.fillRect(0, 0, W, H * 0.16);
      c.restore();
    }

    /* 按颜色合并成 1~2 条路径一次填充：22 次 fill 压到 2 次，
       这是第 6 关帧率从 18.1ms 拉回 16.7 的关键一步。 */
    c.save();
    c.globalAlpha = st.a * 0.85;
    for (var ci2 = 0; ci2 < st.colors.length; ci2++) {
      c.fillStyle = st.colors[ci2];
      c.beginPath();
      for (var i = 0; i < this.fg.length; i++) {
        var q = this.fg[i];
        if (q.c !== st.colors[ci2]) continue;
        c.moveTo(q.x + q.s, q.y);
        c.arc(q.x, q.y, q.s, 0, Math.PI * 2);
      }
      c.fill();
    }
    c.restore();
  };

  /* ------------------------------------------------ 冲刺速度线
   * 只在 combo>=3 或冰面提速时出现。中央 65% 视野留空，绝不压到箱面图案。 */

  Parkour.prototype.drawSpeedLines = function (c, W, H) {
    if (this.lineA < 0.02) return;

    var cx = W / 2, cy = H * 0.5;
    var bx = W * 0.325, by = H * 0.325;   // 中央 65% 取景框的半宽/半高
    var baseLen = Math.min(W, H) * 0.30;

    c.save();
    c.lineCap = 'round';

    for (var i = 0; i < 14; i++) {
      var a = (i / 14) * Math.PI * 2 + Math.sin(this.fxT * 0.5 + i) * 0.04;
      var ca = Math.cos(a), sa = Math.sin(a);

      /* 起点必须落在「矩形」边缘而不是内切椭圆上：
         椭圆除四个轴点外全部在框内，线会斜插进中央区。
         这里按方向求到矩形边界的距离，保证线条起点就在框外沿。 */
      var tx = Math.abs(ca) < 1e-4 ? 1e9 : bx / Math.abs(ca);
      var ty = Math.abs(sa) < 1e-4 ? 1e9 : by / Math.abs(sa);
      var tt = Math.min(tx, ty);
      var sx = cx + ca * tt;
      var sy = cy + sa * tt;

      var jit = 0.72 + 0.28 * Math.sin(this.fxT * 3.4 + i * 2.1);
      var len = baseLen * jit;
      if (sa > 0.5) len *= 0.45;   // 朝下的线短一半，别甩到脚下和背包栏

      // 柔光垫底：一条更宽更淡的描边，避免看起来像随机划痕
      c.globalAlpha = this.lineA * 0.16;
      c.lineWidth = 3.2;
      c.strokeStyle = 'rgba(190,230,255,1)';
      c.beginPath();
      c.moveTo(sx, sy);
      c.lineTo(sx + ca * len, sy + sa * len);
      c.stroke();

      // 分两段：内侧短促高亮、外侧长尾渐隐，出「向心淡出」的速度感
      c.globalAlpha = this.lineA * 0.68;
      c.lineWidth = 1.5 + (i % 3) * 0.6;
      c.strokeStyle = 'rgba(214,242,255,0.95)';
      c.beginPath();
      c.moveTo(sx, sy);
      c.lineTo(sx + ca * len, sy + sa * len);
      c.stroke();

      c.globalAlpha = this.lineA * 0.30;
      c.lineWidth = 1.1;
      c.beginPath();
      c.moveTo(sx + ca * len, sy + sa * len);
      c.lineTo(sx + ca * len * 1.9, sy + sa * len * 1.9);
      c.stroke();
    }
    c.restore();
  };

  /* ------------------------------------------------ 指尖光轨
   * 采样最近 9 个点（生命周期 150ms），画一条由粗到细、渐隐的金色划痕，
   * 让「划了有没有生效」一眼可见。 */

  Parkour.prototype.pushTrail = function (e) {
    var r = this.canvas.getBoundingClientRect();
    this.trailPts.push({
      x: e.clientX - r.left,
      y: e.clientY - r.top,
      t: performance.now()
    });
    while (this.trailPts.length > 9) this.trailPts.shift();
  };

  Parkour.prototype.decayTrail = function () {
    if (!this.trailPts.length) return;
    var now = performance.now();
    while (this.trailPts.length && now - this.trailPts[0].t > 150) this.trailPts.shift();
  };

  /* 光轨配色：默认金色，极光=青紫双层，烈焰=橙金 */
  var TRAIL_PALETTES = {
    trail_aurora: { a: 'rgba(56,189,248,1)', b: 'rgba(167,139,250,1)', c: 'rgba(236,254,255,1)', extra: true },
    trail_flame: { a: 'rgba(255,110,30,1)', b: 'rgba(255,190,80,1)', c: 'rgba(255,250,220,1)', extra: false },
    '': { a: 'rgba(255,196,90,1)', b: 'rgba(255,226,150,1)', c: 'rgba(255,252,235,1)', extra: false }
  };

  Parkour.prototype.drawTrail = function (c) {
    var n = this.trailPts.length;
    if (n < 2) return;

    var pal = TRAIL_PALETTES[this.trail] || TRAIL_PALETTES[''];
    var now = performance.now();
    c.save();
    c.lineCap = 'round';
    c.lineJoin = 'round';

    for (var i = 1; i < n; i++) {
      var a = this.trailPts[i - 1], b = this.trailPts[i];
      var k = i / n;                                  // 越靠近指尖越粗越亮
      var age = 1 - Math.min(1, (now - b.t) / 150);

      // 外层柔光：给划痕一点体积，不然只剩一根细线
      c.globalAlpha = age * 0.30 * k;
      c.lineWidth = 3 + k * 12;
      c.strokeStyle = pal.a;
      c.beginPath();
      c.moveTo(a.x, a.y);
      c.lineTo(b.x, b.y);
      c.stroke();

      // 主体
      c.globalAlpha = age * 0.85 * k;
      c.lineWidth = 1.6 + k * 6.5;
      c.strokeStyle = pal.b;
      c.beginPath();
      c.moveTo(a.x, a.y);
      c.lineTo(b.x, b.y);
      c.stroke();

      // 内芯：更细更白，出金属划痕感
      c.globalAlpha = age * 0.9 * k;
      c.lineWidth = 0.9 + k * 2.2;
      c.strokeStyle = pal.c;
      c.beginPath();
      c.moveTo(a.x, a.y);
      c.lineTo(b.x, b.y);
      c.stroke();
    }
    c.restore();
  };

  /* ------------------------------------------------ 选错红晕 */

  Parkour.prototype.drawRedFlash = function (c, W, H) {
    if (this.wrongFlash <= 0) return;
    var k = this.wrongFlash / 0.18;
    if (!this._gRed) {
      var g = c.createRadialGradient(W / 2, H * 0.52, Math.min(W, H) * 0.22,
                                     W / 2, H * 0.52, Math.max(W, H) * 0.70);
      g.addColorStop(0, 'rgba(255,50,40,0)');
      g.addColorStop(1, 'rgba(255,50,40,1)');
      this._gRed = g;
    }
    c.save();
    c.globalAlpha = 0.30 * k;
    c.fillStyle = this._gRed;
    c.fillRect(0, 0, W, H);
    c.restore();
  };

  /* 径向暗角：把视线往铁轨和箱子上收，四角压到 0.36 */
  Parkour.prototype.drawVignette = function (c, W, H) {
    if (!this._gVig) {
      var g = c.createRadialGradient(W / 2, H * 0.56, Math.min(W, H) * 0.30, W / 2, H * 0.56, Math.max(W, H) * 0.72);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(0.58, 'rgba(0,0,0,0.05)');
      g.addColorStop(1, 'rgba(0,0,0,0.36)');
      this._gVig = g;
    }
    c.fillStyle = this._gVig;
    c.fillRect(0, 0, W, H);
  };

  Parkour.prototype.drawPickups = function (c) {
    var arr = this.pickups.slice().sort(function (a, b) { return b.z - a.z; });
    for (var i = 0; i < arr.length; i++) {
      var p = arr[i];
      if (p.z < -0.06) continue;

      var pr = this.project(p.z, p.lane);
      var s = pr.s;
      var lift = p.h > 0 ? s * 78 * p.h : (p.h < 0 ? s * 12 : s * 30);
      var x = pr.x, baseY = pr.y;
      var y = baseY - lift;
      var r = Math.max(2.6, s * 15);
      var alpha = 1;

      if (p.got) {
        var k = Math.min(1, p.gotT / 0.42);
        y -= k * 44 * s;
        r *= 1 - k * 0.7;
        alpha = 1 - k;
      }

      // 接地阴影：和木箱同一套画法，随 z 缩放
      if (!p.got) {
        c.save();
        c.globalAlpha = Math.min(1, 0.36 * s + 0.04);
        c.fillStyle = '#000';
        c.beginPath();
        c.ellipse(baseY, baseY + s * 2, r * 0.78, Math.max(1, r * 0.22), 0, 0, Math.PI * 2);
        c.fill();
        c.restore();
      }

      // 金币本体：横向宽度随 spin 收缩，像在转
      var wr = 0.22 + Math.abs(Math.cos(p.spin)) * 0.78;
      c.save();
      c.globalAlpha = alpha;
      c.translate(x, y);
      var g = c.createLinearGradient(-r, -r, r, r);
      g.addColorStop(0, '#fff3c4');
      g.addColorStop(0.45, '#f5c445');
      g.addColorStop(1, '#b0781a');
      c.fillStyle = g;
      c.beginPath();
      c.ellipse(0, 0, r * wr, r, 0, 0, Math.PI * 2);
      c.fill();
      c.strokeStyle = 'rgba(255,243,196,0.85)';
      c.lineWidth = Math.max(0.5, r * 0.13);
      c.stroke();
      // 高光点
      if (r > 5) {
        c.globalAlpha = alpha * 0.7;
        c.fillStyle = 'rgba(255,255,240,0.9)';
        c.beginPath();
        c.ellipse(-r * wr * 0.32, -r * 0.34, r * 0.18, r * 0.26, 0, 0, Math.PI * 2);
        c.fill();
      }
      c.restore();
    }
  };

  Parkour.prototype.drawTextFx = function (c) {
    c.save();
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    for (var i = 0; i < this.textFx.length; i++) {
      var f = this.textFx[i];
      var k = Math.min(1, f.t / 0.75);
      c.globalAlpha = 1 - k * k;
      c.font = '900 ' + Math.round(13 + k * 3) + 'px "Trebuchet MS", sans-serif';
      c.fillStyle = '#ffe08a';
      c.strokeStyle = 'rgba(60,30,0,0.55)';
      c.lineWidth = 3;
      c.strokeText('+10', f.x, f.y - k * 34);
      c.fillText('+10', f.x, f.y - k * 34);
    }
    c.restore();
    for (i = 0; i < this.textFx.length; i++) this.textFx[i].t += 0.016;
    this.textFx = this.textFx.filter(function (f) { return f.t < 0.8; });
  };

  Parkour.prototype.drawBackdrop = function (c, W, H) {
    var bg = img(this.level.bg);
    var th = this.level.theme;

    if (bg) {
      // 实拍图铺满，让图里的灭点正好落在本引擎的地平线上
      var scale = Math.max(W / bg.width, H / bg.height);
      var R = 0.30;                        // 推进幅度 30%（1.00 → 1.43）
      var pad = 1 / (1 - R);               // 新层最小缩到 0.70，底图要预留这么多才能铺满
      var bw = bg.width * scale * pad, bh = bg.height * scale * pad;
      var vy = this.horizonY;   // 图内 0.48 处直接压在地平线上（z=1 消失点）

      /* 透视推进：以灭点为原点缓慢放大，远小近大的变化读起来就是「在往前走」。
         单层单向缩放会在循环处硬跳（1.10 突然回 1.00），所以画两层交叉：
           旧层 1.00→1.10 淡出，新层 0.90→1.00 淡入。
         p=1 时新层正好是不透明的 1.00，与 p=0 的旧层完全一致，接缝看不出。
         缩放中心必须是图内真实灭点，用 horizonY 会让灭点跟着漂，看着像抬头而不是前进。 */
      /* 推进量来自 bgScroll（与障碍物同一个 dz），不是写死的秒数：
         一个箱子从 z=1.02 滚到眼前约走 1.07 个 dz，就让它对应背景的一个完整循环，
         箱子滚过一屏 = 背景推进一屏。子弹时间减速时两者一起慢。 */
      var bgT = (this.bgScroll / 1.07) % 1;
      var ease = bgT * bgT * (3 - 2 * bgT); // smoothstep：中段快过渡，减少重影停留

      for (var L = 0; L < 2; L++) {
        /* 双曲而非线性：s = 1/(1-R·t)。线性缩放速度恒定，像「拉镜头」；
           双曲在循环末尾加速，接近真实透视里近处物体扑面而来的感觉。
           L=0: 1.00→1.43  L=1: 0.70→1.00 */
        var sc = (1 / (1 - R * bgT)) * (L === 0 ? 1 : (1 - R));
        var al = L === 0 ? 1 - ease : ease;
        if (al <= 0.004) continue;
        c.save();
        c.globalAlpha = al;
        c.translate(this.cx, vy);
        c.scale(sc, sc);
        c.translate(-this.cx, -vy);
        c.drawImage(bg, (W - bw) / 2, vy - bh * 0.48, bw, bh);
        c.restore();
      }

      /* 亮底图（S2 营地是夕阳全景）单独压一层，否则跑道与箱子在暖色背景里发飘 */
      if (this.level.bgDim) {
        c.fillStyle = 'rgba(6,13,11,' + this.level.bgDim + ')';
        c.fillRect(0, 0, W, H);
      }

      // 顶部压暗（HUD 与泡泡要读得清）
      var g1 = c.createLinearGradient(0, 0, 0, H * 0.30);
      g1.addColorStop(0, 'rgba(4,10,14,0.70)');
      g1.addColorStop(1, 'rgba(4,10,14,0)');
      c.fillStyle = g1;
      c.fillRect(0, 0, W, H * 0.30);

      // 底部渐暗（让主角和箱子有落脚感）
      var g2 = c.createLinearGradient(0, H * 0.58, 0, H);
      g2.addColorStop(0, 'rgba(5,12,17,0)');
      g2.addColorStop(1, 'rgba(5,12,17,0.72)');
      c.fillStyle = g2;
      c.fillRect(0, H * 0.58, W, H * 0.42);

      // 实拍图上叠加向前流动的枕木：物体间隔期间画面也一直在跑。
      // 关键：枕木放在真实的 z 空间里（不只一个循环相位），走同一个 projP，
      // 而且 dz/dt 就是 bgScroll 的增速 —— 与木箱完全同速，箱子才像「放在铁轨上」。
      var hy = this.horizonY, by = H;
      var SPAN = 1.0, COUNT = 26, GAP = SPAN / COUNT;   // z 只到 1.0（消失点），再远没有意义
      var scroll = this.bgScroll % GAP;
      c.save();
      c.fillStyle = th.rail;
      for (var q = 0; q < COUNT; q++) {
        var qz = SPAN - q * GAP - scroll;
        if (qz < 0.02 || qz > SPAN) continue;
        var pe = projE(qz), pp = projP(qz);
        var yy = hy + (by - hy) * pe;
        var hw = this.laneW * 1.45 * pp;
        // 越近越清楚：远处淡、近处实，才有纵深
        c.globalAlpha = 0.05 + 0.30 * pe;
        c.fillRect(this.cx - hw, yy, hw * 2, Math.max(1, 7 * pp));
      }
      c.restore();

      /* 两侧墙壁流光：也放进 z 空间，走同一个 projP，与木箱同速。
         这是「身临其境」最直接的来源——枕木给节奏，流光给速度。 */
      var SP2 = 1.0, CT2 = 16, GAP2 = SP2 / CT2;
      var sc2 = this.bgScroll % GAP2;
      c.save();
      c.lineCap = 'round';
      for (var w = 0; w < CT2; w++) {
        var wz = SP2 - w * GAP2 - sc2;
        if (wz < 0.05 || wz > SP2) continue;
        var we = projE(wz), wp = projP(wz);
        var wy = hy + (by - hy) * we;
        for (var sd = -1; sd <= 1; sd += 2) {
          var px = this.cx + sd * this.laneW * 1.75 * wp;
          var len = 6 + 40 * wp;
          c.globalAlpha = 0.05 + 0.40 * we;
          c.strokeStyle = th.light;
          c.lineWidth = 0.8 + 3.0 * wp;
          c.beginPath();
          c.moveTo(px, wy);
          c.lineTo(px - sd * len * 0.30, wy - len * 0.92);
          c.stroke();
        }
      }
      c.restore();
      return;
    }

    // ---- 没有实拍图时的程序化兜底 ----
    if (!this.backdrop) this.backdrop = this.paintBackdrop(W, H);
    c.drawImage(this.backdrop, 0, 0, W, H);

    // 隧道应急灯流光
    var t = performance.now() / 1000;
    for (var i = 0; i < 7; i++) {
      var f = ((i / 7) + (t * 0.18) % (1 / 7)) % 1;
      var p = projP((1 - f) * 2.2);
      var y = lerp(this.horizonY, this.horizonY - H * 0.30, p);
      var x1 = lerp(this.cx, W * 0.06, p);
      var x2 = lerp(this.cx, W * 0.94, p);
      c.globalAlpha = 0.5 * p + 0.12;
      c.fillStyle = th.light;
      c.beginPath(); c.arc(x1, y, 3 * p + 1, 0, Math.PI * 2); c.fill();
      c.beginPath(); c.arc(x2, y, 3 * p + 1, 0, Math.PI * 2); c.fill();
      c.globalAlpha = 1;
    }
  };

  Parkour.prototype.paintBackdrop = function (W, H) {
    var cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    var c = cv.getContext('2d');
    var th = this.level.theme;

    var g = c.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, th.sky[0]);
    g.addColorStop(0.45, th.sky[1]);
    g.addColorStop(1, th.sky[2]);
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);

    // 远处拱门 / 车厢 / 金库门
    c.save();
    var horizon = H * HORIZON_RATIO;
    if (this.level.id === 2) {
      // 车厢剪影
      for (var i = 0; i < 4; i++) {
        var w = W * (0.10 - i * 0.015), h = H * (0.16 - i * 0.02);
        var x = W * 0.5 + (i - 1.5) * W * 0.16, y = horizon - h * 0.55;
        c.fillStyle = 'rgba(12,8,4,' + (0.75 - i * 0.1) + ')';
        roundRect(c, x - w / 2, y - h / 2, w, h, 6);
        c.fill();
        c.fillStyle = 'rgba(255,180,90,' + (0.35 - i * 0.05) + ')';
        for (var k = 0; k < 3; k++) {
          c.fillRect(x - w * 0.32 + k * w * 0.28, y - h * 0.12, w * 0.16, h * 0.16);
        }
      }
    } else if (this.level.id === 3) {
      // 金库门
      c.strokeStyle = 'rgba(255,120,90,0.22)';
      c.lineWidth = 10;
      c.beginPath(); c.arc(W / 2, horizon + 4, W * 0.26, Math.PI, 0); c.stroke();
      c.lineWidth = 3;
      c.beginPath(); c.arc(W / 2, horizon + 4, W * 0.19, Math.PI, 0); c.stroke();
      for (var a = 0; a < 8; a++) {
        var ang = Math.PI + a * Math.PI / 7;
        c.beginPath();
        c.moveTo(W / 2 + Math.cos(ang) * W * 0.19, horizon + 4 + Math.sin(ang) * W * 0.19);
        c.lineTo(W / 2 + Math.cos(ang) * W * 0.26, horizon + 4 + Math.sin(ang) * W * 0.26);
        c.stroke();
      }
    } else {
      // 站台拱门
      for (var s = 0; s < 3; s++) {
        var rw = W * (0.30 - s * 0.06), rh = H * (0.22 - s * 0.04);
        c.fillStyle = 'rgba(8,22,26,' + (0.7 - s * 0.14) + ')';
        roundRect(c, W / 2 - rw / 2, horizon - rh, rw, rh, rw * 0.42);
        c.fill();
      }
      // 立柱
      c.fillStyle = this.level.theme.pillar;
      c.fillRect(W * 0.04, horizon - H * 0.34, W * 0.05, H * 0.34);
      c.fillRect(W * 0.91, horizon - H * 0.34, W * 0.05, H * 0.34);
    }
    c.restore();

    // 雾带
    var fg = c.createLinearGradient(0, horizon - H * 0.16, 0, horizon + H * 0.04);
    fg.addColorStop(0, 'rgba(0,0,0,0)');
    fg.addColorStop(0.6, th.fog);
    fg.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = fg;
    c.fillRect(0, horizon - H * 0.16, W, H * 0.22);

    return cv;
  };

  Parkour.prototype.drawTrack = function (c, W, H) {
    /* 实拍背景自带铁轨与枕木，竖屏再画一遍就是双重轨道，直接跳过。
       横屏不同：实拍图是竖图 cover 裁切，图里的地面比我们的投影平面低一大截，
       箱子到地平线附近就会“悬空”。横屏叠一层半透明地面把箱子钉在地面上，
       两侧隧道墙的景深仍然留着。 */
    var hasBg = !!img(this.level.bg);
    if (hasBg && !this.landscape && !this.level.trackOverlay) return;

    var th = this.level.theme;
    var hy = this.horizonY, by = H;
    var isRoad = !!this.level.trackOverlay;
    /* 横屏把路面画满（不透明）：实拍图里的地面和我们的投影对不上，
       宁可让照片只当隧道墙，路面由引擎重新铺，箱子和铁轨才对得齐。 */
    var wide = this.landscape ? 2.15 : 1.62;
    var wideB = this.landscape ? 2.9 : 1.95;

    // 地面：横屏从地平线处透明渐入，路面像从黑暗里浮出来，不会有生硬的梯形边缘
    var g = c.createLinearGradient(0, hy, 0, by);
    if (this.landscape) {
      g.addColorStop(0, 'rgba(6,13,19,0)');
      g.addColorStop(0.22, 'rgba(6,13,19,0.42)');
      g.addColorStop(0.55, 'rgba(6,13,19,0.86)');
      g.addColorStop(1, 'rgba(6,13,19,0.97)');
    } else if (isRoad) {
      /* 公路关：从地平线透明淡入，别在背景上切一刀 */
      g.addColorStop(0, 'rgba(24,19,13,0)');
      g.addColorStop(0.13, 'rgba(24,19,13,0.72)');
      g.addColorStop(1, th.floor[0]);
    } else {
      g.addColorStop(0, th.floor[1]);
      g.addColorStop(1, th.floor[0]);
    }
    c.fillStyle = g;
    c.beginPath();
    c.moveTo(this.cx - this.laneW * wide, hy);
    c.lineTo(this.cx + this.laneW * wide, hy);
    c.lineTo(this.cx + this.laneW * wideB, by);
    c.lineTo(this.cx - this.laneW * wideB, by);
    c.closePath();
    c.fill();

    /* 公路关（trackOverlay）不画枕木和铁轨：那会让高速公路看着像铁道 */
    if (isRoad) {
      /* 路面是实色铺的，地平线处会有一道硬边：压一条薄雾带把它化开 */
      var haze = c.createLinearGradient(0, hy - H * 0.05, 0, hy + H * 0.07);
      haze.addColorStop(0, 'rgba(18,14,10,0)');
      haze.addColorStop(0.5, 'rgba(18,14,10,0.55)');
      haze.addColorStop(1, 'rgba(18,14,10,0)');
      c.fillStyle = haze;
      c.fillRect(0, hy - H * 0.05, W, H * 0.12);

      c.save();
      /* 边线：实线；车道分隔：虚线。都朝灭点收敛，跟引擎的三车道同一套投影。
         画笔用竖向渐变：远端透明、近端实，线条自己淡进背景，不会在某个高度被裁断。 */
      var lineGrad = function (rgb) {
        var lg = c.createLinearGradient(0, hy, 0, by);
        lg.addColorStop(0, 'rgba(' + rgb + ',0)');
        lg.addColorStop(0.22, 'rgba(' + rgb + ',0.22)');
        lg.addColorStop(0.55, 'rgba(' + rgb + ',0.42)');
        lg.addColorStop(1, 'rgba(' + rgb + ',0.62)');
        return lg;
      };
      var gSolid = lineGrad('255,214,120');
      var gDash = lineGrad('238,240,236');
      var laneX = [-1.5, -0.5, 0.5, 1.5];
      laneX.forEach(function (lx, li) {
        var solid = (li === 0 || li === 3);
        c.beginPath();
        c.setLineDash(solid ? [] : [14, 16]);
        c.lineWidth = solid ? 3 : 2.5;
        c.strokeStyle = solid ? gSolid : gDash;
        c.moveTo(this.cx + lx * this.laneW, by);
        c.lineTo(this.cx + lx * this.laneW * 0.055, hy);
        c.stroke();
      }, this);
      c.setLineDash([]);
      c.restore();
      c.restore();
      return;
    }

    // 枕木：由远及近
    var phase = (performance.now() / 1000 * 1.25) % 1;
    var sleepers = [];
    for (var i = 0; i < 20; i++) {
      var z = ((i + 1 - phase) % 20) / 20;
      if (z < 0.02) continue;
      if (this.landscape && z > 0.68) return;   // 远处枕木落在渐变透明区，画了反而显脏
      sleepers.push(z);
    }
    sleepers.sort(function (a, b) { return b - a; });
    sleepers.forEach(function (z) {
      var e = projE(z), p = projP(z);
      var y = hy + (by - hy) * e;
      var halfW = this.laneW * 1.5 * p;
      c.fillStyle = th.sleeper;
      c.fillRect(this.cx - halfW, y, halfW * 2, Math.max(1.5, 7 * p));
    }, this);

    // 铁轨：4 根，向灭点收敛
    var rails = [-1.5, -0.5, 0.5, 1.5];
    rails.forEach(function (rb) {
      var grad = c.createLinearGradient(0, by, 0, hy);
      grad.addColorStop(0, th.rail);
      grad.addColorStop(1, 'rgba(255,255,255,0.12)');
      c.strokeStyle = grad;
      c.lineWidth = 3;
      c.beginPath();
      c.moveTo(this.cx + rb * this.laneW, by);
      c.lineTo(this.cx + rb * this.laneW * 0.055, hy);
      c.stroke();
    }, this);

    // 轨道反光
    var rg = c.createLinearGradient(0, hy, 0, by);
    rg.addColorStop(0, 'rgba(255,255,255,0)');
    rg.addColorStop(1, 'rgba(255,255,255,0.05)');
    c.fillStyle = rg;
    c.beginPath();
    c.moveTo(this.cx - this.laneW * 0.5, hy);
    c.lineTo(this.cx + this.laneW * 0.5, hy);
    c.lineTo(this.cx + this.laneW * 1.2, by);
    c.lineTo(this.cx - this.laneW * 1.2, by);
    c.closePath();
    c.fill();
    c.restore();
  };

  /* 物资箱：底边中点死死压在 project(lane, z) 的地面线上，全程零垂直偏移。
     远端 1.0~0.82 做透明度淡入，像从隧道暗处自然显形，而不是凭空闪出来。 */
  Parkour.prototype.drawObject = function (c, o) {
    if (o.z < -0.05) return;

    // z=1.0 完全透明 -> z=0.82 全不透明
    var fade = clamp((1 - o.z) / 0.18, 0, 1);
    if (fade <= 0.02) return;

    var pr = this.project(o.z, o.lane);
    c.save();
    c.globalAlpha = fade;
    this.drawObjectInner(c, o, pr, pr.s);
    if (this.thermalOn && o.isAsk) this.drawThermalMark(c, pr);
    if (o.word && !o.resolved && isBounty(o.word.id)) this.drawBountyTag(c, pr);
    c.restore();
  };

  /* 悬赏角标：箱子顶上挂一枚红色脉冲准星，提醒重点拿下 */
  Parkour.prototype.drawBountyTag = function (c, pr) {
    var r = this.laneW * 0.84 * pr.s * 0.5;
    var cx = pr.x;
    var cy = pr.y - r * 1.85;
    var t = performance.now() / 1000;
    var pulse = 0.68 + 0.32 * Math.abs(Math.sin(t * 5.6));
    var bw = Math.max(40, r * 1.05), bh = Math.max(17, r * 0.40);

    c.save();
    c.globalAlpha = pulse;
    c.shadowColor = 'rgba(248,80,80,0.95)';
    c.shadowBlur = 14;

    // 胶囊底
    var x0 = cx - bw / 2, y0 = cy - bh / 2, rr = bh / 2;
    c.fillStyle = 'rgba(185,28,28,0.92)';
    c.beginPath();
    c.moveTo(x0 + rr, y0);
    c.lineTo(x0 + bw - rr, y0);
    c.arc(x0 + bw - rr, y0 + rr, rr, -Math.PI / 2, Math.PI / 2);
    c.lineTo(x0 + rr, y0 + bh);
    c.arc(x0 + rr, y0 + rr, rr, Math.PI / 2, Math.PI * 1.5);
    c.closePath();
    c.fill();

    // 准星
    c.strokeStyle = 'rgba(255,225,225,0.95)';
    c.lineWidth = 1.8;
    c.beginPath(); c.arc(x0 + rr * 1.1, cy, rr * 0.42, 0, Math.PI * 2); c.stroke();
    c.beginPath();
    c.moveTo(x0 + rr * 0.35, cy); c.lineTo(x0 + rr * 1.85, cy);
    c.stroke();

    // 文字
    c.shadowBlur = 4;
    c.font = '900 ' + Math.round(bh * 0.66) + 'px "Trebuchet MS", sans-serif';
    c.textAlign = 'left';
    c.textBaseline = 'middle';
    c.fillStyle = 'rgba(255,240,240,0.98)';
    c.fillText('悬赏', x0 + rr * 2.5, cy + 0.5);
    c.restore();
  };

  /* 战术透视卡：正确箱外的金色雷达锁定圈 */
  Parkour.prototype.drawThermalMark = function (c, pr) {
    var r = this.laneW * 0.84 * pr.s * 0.82;
    var t = performance.now() / 1000;
    c.save();
    c.globalAlpha = 0.72 + 0.28 * Math.abs(Math.sin(t * 5.2));
    c.strokeStyle = 'rgba(255,214,120,0.95)';
    c.lineWidth = 3;
    c.shadowColor = 'rgba(255,196,90,0.95)';
    c.shadowBlur = 16;
    c.beginPath();
    c.arc(pr.x, pr.y - r * 0.62, r * 1.05, 0, Math.PI * 2);
    c.stroke();
    // 四角短线，读起来像瞄准框
    c.lineWidth = 4;
    for (var k = 0; k < 4; k++) {
      var a0 = k * Math.PI / 2 + Math.PI / 4;
      c.beginPath();
      c.arc(pr.x, pr.y - r * 0.62, r * 1.18, a0 - 0.18, a0 + 0.18);
      c.stroke();
    }
    c.restore();
  };

  Parkour.prototype.drawObjectInner = function (c, o, p, s) {
    var th = (this.level && this.level.theme) || {};
    // 以赛道宽为准（竖屏 laneW=0.30W，等价于原来的 0.252W；横屏跟着收窄，箱子不会溢出铁轨）
    var baseSize = this.laneW * 0.84;

    /* ---------------- 跨轨路障 ---------------- */
    if (o.kind === 'barricade') {
      var targetW = this.laneW * 2.9 * s;
      var bar = trim(img('prop_barricade'), 'prop_barricade');
      if (bar) {
        var bh = targetW * bar.h / bar.w;
        c.drawImage(bar.cv, this.cx - targetW / 2, p.y - bh, targetW, bh);
      } else {
        var fbw = targetW, fbh = baseSize * 0.62 * s;
        c.fillStyle = '#c2410c';
        roundRect(c, this.cx - fbw / 2, p.y - fbh, fbw, fbh, 4 * s + 2);
        c.fill();
        c.fillStyle = '#fde68a';
        var stripes = Math.max(3, Math.floor(fbw / 26));
        for (var i = 0; i < stripes; i++) {
          if (i % 2) continue;
          c.fillRect(this.cx - fbw / 2 + i * (fbw / stripes), p.y - fbh * 0.75, fbw / stripes, fbh * 0.2);
        }
      }
      return;
    }

    /* ---------------- 木箱 / 大金箱 ---------------- */
    /* 纯透视尺寸：z=1 时 0.14 倍（约 14px），z=0 时满尺寸。
       原来这里有个 0.135W（约 53px）的保底，等于把远端的箱子放大了近 4 倍，
       挂在消失点上就成了「悬在半空的大卡片」——那正是「从天而降」的观感来源。
       现在只留 0.045W 的下限，纯粹是防亚像素糊掉，不再扭曲透视。 */
    var size = Math.max(baseSize * s, this.trackW * 0.05);

    /* 接触阴影：中心就在 p.y 上（箱底中点），随箱体同步缩放。
       没有这一层，箱子看着就是悬空的。 */
    var shX = size * 0.44, shY = Math.max(2, size * 0.13);
    c.save();
    c.translate(p.x, p.y);
    c.scale(1, shY / Math.max(shX, 0.001));
    var cg = c.createRadialGradient(0, 0, 0, 0, 0, shX);
    cg.addColorStop(0, 'rgba(0,0,0,0.42)');
    cg.addColorStop(0.55, 'rgba(0,0,0,0.18)');
    cg.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = cg;
    c.beginPath();
    c.arc(0, 0, shX, 0, Math.PI * 2);
    c.fill();
    c.restore();

    // 大金箱光晕
    if (o.kind === 'gold') {
      var gr = c.createRadialGradient(p.x, p.y - size * 0.45, size * 0.1, p.x, p.y - size * 0.45, size * 0.95);
      gr.addColorStop(0, 'rgba(251,191,36,0.5)');
      gr.addColorStop(1, 'rgba(251,191,36,0)');
      c.fillStyle = gr;
      c.fillRect(p.x - size, p.y - size * 1.6, size * 2, size * 1.9);
    }

    // 切道对准目标箱：轻微高亮锁定，让孩子知道自己已经站对了道
    var lockOn = !o.resolved && o.lane === (this.heroLane - 1) && o.z > 0.02 && o.z < 0.55;

    var artKey = o.kind === 'gold' ? 'prop_gold' : 'prop_crate';
    var art = trim(img(artKey), artKey);
    var artW, artH;

    if (art) {
      var k = Math.min(size / art.w, size / art.h);
      artW = art.w * k;
      artH = art.h * k;
      // 环境色描边：让贴图边缘吃进隧道的光，不再像一张贴纸浮在画面上
      c.save();
      if (lockOn) {
        c.shadowColor = 'rgba(255,232,150,0.95)';
        c.shadowBlur = Math.max(10, artW * 0.16);
      } else if (th.rim) {
        c.shadowColor = th.rim;
        c.shadowBlur = Math.max(3, artW * 0.085);
      }
      // 底边中点对齐 p.y：drawX = trackX - w/2，drawY = trackY - h
      c.drawImage(art.cv, p.x - artW / 2, p.y - artH, artW, artH);
      c.restore();
    } else {
      // 木箱兜底
      artW = size * 0.9;
      artH = size * 0.9;
      var g2 = c.createLinearGradient(p.x - artW / 2, p.y - artH, p.x + artW / 2, p.y);
      g2.addColorStop(0, o.kind === 'gold' ? '#fcd34d' : '#c99a5b');
      g2.addColorStop(1, o.kind === 'gold' ? '#b45309' : '#7c5834');
      c.fillStyle = g2;
      roundRect(c, p.x - artW / 2, p.y - artH, artW, artH, 8 * s + 2);
      c.fill();
      c.strokeStyle = o.kind === 'gold' ? '#fff2c0' : '#5b3f24';
      c.lineWidth = 3 * s + 1;
      c.stroke();
    }

    /* ---------------- 单词铭牌：直接嵌进木箱正面装甲板 ----------------
       原来是浮在箱子上方的白色大卡片，像贴纸。改成深色铭牌嵌进箱面：
       内嵌 + AO 暗角 + 金色描边，箱子才像「长」在铁轨上。 */
    if (o.word) {
      var tile = wordArt(o.word);
      var hintBorder = o.isAsk && o.fails >= 1;

      // 贴图是 3/4 视角，正面偏右，铭牌中心跟着右移。
      // 远处箱子像素少，铭牌占比随距离放大，保证单词在远处也能认出来。
      var pw = artW * Math.min(0.92, 0.46 + (1 - s) * 0.34);
      var ph = pw * 0.76;
      var pcx = p.x + artW * 0.13;
      var pcy = p.y - artH * 0.45;

      // 底衬光晕：暗隧道里先让箱面「亮起来」，中远景也能一眼看到图案位置
      c.save();
      var halo = c.createRadialGradient(pcx, pcy, pw * 0.16, pcx, pcy, pw * 0.95);
      halo.addColorStop(0, o.kind === 'gold' ? 'rgba(255,214,120,0.42)' : 'rgba(255,238,200,0.24)');
      halo.addColorStop(0.6, o.kind === 'gold' ? 'rgba(255,200,90,0.14)' : 'rgba(255,236,190,0.07)');
      halo.addColorStop(1, 'rgba(255,236,190,0)');
      c.fillStyle = halo;
      c.fillRect(pcx - pw, pcy - pw, pw * 2, pw * 2);

      // 铭牌底板
      var pg = c.createLinearGradient(pcx - pw / 2, pcy - ph / 2, pcx + pw / 2, pcy + ph / 2);
      pg.addColorStop(0, '#1b2730');
      pg.addColorStop(1, '#090f14');
      c.fillStyle = pg;
      roundRect(c, pcx - pw / 2, pcy - ph / 2, pw, ph, 3 * s + 1);
      c.fill();

      // 单词图 + 内阴影
      c.save();
      roundRect(c, pcx - pw / 2, pcy - ph / 2, pw, ph, 3 * s + 1);
      c.clip();
      if (tile && tile.complete) c.drawImage(tile, pcx - pw / 2, pcy - ph / 2, pw, ph);
      var ao = c.createRadialGradient(pcx, pcy, pw * 0.14, pcx, pcy, pw * 0.60);
      ao.addColorStop(0, 'rgba(0,0,0,0)');
      ao.addColorStop(0.72, 'rgba(0,0,0,0.10)');
      ao.addColorStop(1, 'rgba(0,0,0,0.40)');
      c.fillStyle = ao;
      c.fillRect(pcx - pw / 2, pcy - ph / 2, pw, ph);
      c.restore();

      // 金边：远处也保底 1.5px，不再细到看不见；答错一次后加粗发光
      c.strokeStyle = hintBorder ? 'rgba(255,208,96,1)' : 'rgba(245,185,66,0.75)';
      c.lineWidth = Math.max(1.5, (hintBorder ? 3.6 : 2.2) * s);
      if (hintBorder) { c.shadowColor = 'rgba(245,185,66,0.85)'; c.shadowBlur = 14; }
      roundRect(c, pcx - pw / 2, pcy - ph / 2, pw, ph, 3 * s + 1);
      c.stroke();
      c.shadowBlur = 0;

      // 内发光：图案内侧一圈浅色，把图形从底板上「托」出来
      if (pw > 26) {
        c.strokeStyle = 'rgba(255,250,228,0.42)';
        c.lineWidth = 1;
        roundRect(c, pcx - pw / 2 + 2, pcy - ph / 2 + 2, pw - 4, ph - 4, Math.max(2, 3 * s));
        c.stroke();
      }
      c.restore();

      // 连错两次：箱子上方浮一个金箭头，照着点就懂
      if (hintBorder && o.fails >= 2) {
        var ay = Math.max(14, pcy - ph / 2 - 14 * s);
        var pulse = 0.6 + 0.4 * Math.abs(Math.sin(Date.now() / 260));
        c.save();
        c.globalAlpha = pulse;
        c.fillStyle = '#fbbf24';
        c.beginPath();
        c.moveTo(p.x, ay + 10);
        c.lineTo(p.x - 11, ay - 5);
        c.lineTo(p.x + 11, ay - 5);
        c.closePath();
        c.fill();
        c.restore();
      }
    }
  };

  /* ------------------------------------------------ 128 帧跑步精灵图
   * 由 hero_run1/run2 两帧关键帧插值生成，现为 16 列 x 4 行、共 64 帧，单格 65x128，
   * 每格已按 alpha 包围盒裁到贴边（底对齐），所以能直接以脚底为基线绘制。
   * 一个循环 = 6 个完整步态 = 12 步 -> 每步 128/12 帧。 */
  var RUN_SHEET = { cols: 16, rows: 4, cw: 65, ch: 128, frames: 64, cycles: 3 };

  function drawRunFrame(c, runPhase, heroH) {
    var sp = img('hero_run_sheet');
    if (!sp || !sp.naturalWidth) return false;

    var perStep = RUN_SHEET.frames / (RUN_SHEET.cycles * 2);
    var idx = Math.floor(runPhase * perStep) % RUN_SHEET.frames;
    if (idx < 0) idx += RUN_SHEET.frames;

    var sx = (idx % RUN_SHEET.cols) * RUN_SHEET.cw;
    var sy = Math.floor(idx / RUN_SHEET.cols) * RUN_SHEET.ch;
    var ww = heroH * RUN_SHEET.cw / RUN_SHEET.ch;

    c.drawImage(sp, sx, sy, RUN_SHEET.cw, RUN_SHEET.ch, -ww / 2, -heroH, ww, heroH);
    return true;
  }

  Parkour.prototype.drawHero = function (c) {
    var x = this.cx + this.heroX;
    var jp = this.jumpT;
    var pj = clamp(this.poseJump, 0, 1);
    var ps = clamp(this.poseSlide, 0, 1);

    /* 分段跳跃弧线：蹬地快 → 顶点滞空 → 下落加速（比 sin 抛物线更像真人） */
    var arc = 0;
    if (jp >= 0) {
      if (jp < 0.20) arc = easeOutCubic(jp / 0.20) * 0.28;
      else if (jp < 0.58) arc = 0.28 + easeInOutSine((jp - 0.20) / 0.38) * 0.72;
      else arc = 1 - easeInCubic((jp - 0.58) / 0.42);
    }
    var jumpOff = arc * this.H * 0.16;
    var y = this.baseY - jumpOff;
    var squashPulse = Math.max(this.takeoffSquash, this.landSquash);
    var squash = squashPulse * squashPulse * 0.20;
    var heroH = this.H * 0.315;   // 30%~35%，近景冲刺感

    // 影子：跳得越高越淡越小。用径向渐变做柔边，纯色椭圆会像一块贴上去的黑斑
    var shR = this.laneW * 0.35 * (1 - jumpOff / (this.H * 0.62));
    var shRy = Math.max(2, 8 * (1 - jumpOff / (this.H * 0.62)));
    var shA = Math.max(0.08, 0.42 - (jumpOff / (this.H * 0.5)) * 0.28) + this.landSquash * 0.16;
    c.save();
    c.translate(x, this.baseY + 5);
    c.scale(1, shRy / Math.max(shR, 0.001));
    var shg = c.createRadialGradient(0, 0, 0, 0, 0, shR);
    shg.addColorStop(0, 'rgba(0,0,0,' + shA + ')');
    shg.addColorStop(0.55, 'rgba(0,0,0,' + (shA * 0.45) + ')');
    shg.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = shg;
    c.beginPath();
    c.arc(0, 0, shR, 0, Math.PI * 2);
    c.fill();
    c.restore();

    /* 脚底地面反光：冷白微光从铁轨打在脚下，给角色一个"站在地上"的锚点，
       没有这层，人物看着就是浮在画面上的贴图。跳起来时同步收敛。 */
    var glowR = heroH * 0.52 * (1 - jumpOff / (this.H * 0.95));
    if (glowR > heroH * 0.12) {
      c.save();
      var gg = c.createRadialGradient(x, this.baseY, 0, x, this.baseY, glowR);
      gg.addColorStop(0, 'rgba(206,232,244,0.13)');
      gg.addColorStop(0.55, 'rgba(206,232,244,0.045)');
      gg.addColorStop(1, 'rgba(206,232,244,0)');
      c.fillStyle = gg;
      c.beginPath();
      c.ellipse(x, this.baseY, glowR, glowR * 0.34, 0, 0, Math.PI * 2);
      c.fill();
      c.restore();
    }

    /* 姿态滞回切换：一帧只画一张图，杜绝叠画鬼影 */
    if (jp >= 0) { if (pj > 0.38) this.artJump = true; }
    else this.artJump = false;               // 落地即切跑姿，和 landSquash 同帧
    if (ps > 0.38) this.artSlide = true;
    else if (ps < 0.16) this.artSlide = false;

    /* ---- 程序化形变：素材只有 4 张静态立绘，靠形变让每一帧都在动 ---- */
    var runW = Math.max(0, 1 - pj - ps);
    var pr = this.runPhase * Math.PI;
    var stride = Math.sin(pr);                 // 迈步相位
    var impact = Math.cos(pr * 2);             // 落脚冲击相位

    // 背对镜头往前跑：身体保持稳定朝向画面深处，只做垂直起伏，不做左右扭摆
    // 起伏主要由 128 帧精灵图自带（触地低、腾空高），这里只补一点呼吸感
    var bob = impact * heroH * 0.015 * runW;

    // 切道不是纯平移：身体侧倾 + 横向错位 + 重心下沉，才看得出是在横向发力。
    // effTilt = 跟随位移的倾斜 + 换道瞬间的冲击倾斜
    var kickTilt = this.sideKick * this.sideT * 0.26;
    var effTilt = this.heroTilt + kickTilt;
    var side = Math.max(clamp(Math.abs(this.heroTilt) / 0.30, 0, 1), this.sideT) * runW;
    var shear = -effTilt * 0.55;
    var sway = stride * 0.012 * runW;   // 极轻摇摆，仅作呼吸感
    var runSY = (1 + impact * 0.10 * runW) * (1 - side * 0.06);   // 侧移时重心压下去
    var runSX = (1 - impact * 0.05 * runW) * (1 + side * 0.05);   // 侧移时横向舒展

    // 跳跃四段：蹬地压缩 → 上升拉伸 → 顶点舒展 → 下落收身，一张图全程变形
    var jumpSY = 1, jumpSX = 1, jumpRot = 0;
    if (jp >= 0) {
      if (jp < 0.16) {
        var t = jp / 0.16;
        jumpSY = lerp(0.84, 1.16, easeOutCubic(t));
        jumpSX = lerp(1.12, 0.94, t);
        jumpRot = lerp(-0.12, 0.07, t);
      } else if (jp < 0.50) {
        var t = (jp - 0.16) / 0.34;
        jumpSY = lerp(1.16, 1.0, easeInOutSine(t));
        jumpSX = lerp(0.94, 1.03, t);
        jumpRot = lerp(0.07, 0.015, t);
      } else if (jp < 0.80) {
        var t = (jp - 0.50) / 0.30;
        jumpSY = lerp(1.0, 1.07, t);
        jumpSX = lerp(1.03, 0.98, t);
        jumpRot = lerp(0.015, -0.11, easeInCubic(t));
      } else {
        var t = (jp - 0.80) / 0.20;
        jumpSY = lerp(1.07, 0.86, easeInCubic(t));
        jumpSX = lerp(0.98, 1.10, t);
        jumpRot = lerp(-0.11, -0.03, t);
      }
    }

    // 滑铲：贴地滑行的轻微颠簸
    var slideBump = ps * Math.sin(this.runPhase * 4) * heroH * 0.012;

    var sx = runSX * jumpSX;
    var sy = runSY * jumpSY * (1 - squash) * (1 - ps * 0.28);
    var rot = effTilt - ps * 0.18 + sway + jumpRot;

    c.save();
    c.translate(x, y + bob + slideBump);
    c.rotate(rot);
    c.transform(1, 0, shear, 1, 0, 0);   // 剪切：头脚错开，产生迈步感
    c.scale(sx, sy);

    // 跑步走 128 帧精灵图；跳跃/滑铲仍是单张立绘 + 全程形变
    // 注意：两张素材的内容与文件名是错位的——
    //   hero_slide 实为「直立腾空屈腿」，是跳跃滞空帧；
    //   hero_jump  实为「身体水平前扑」，是俯冲滑铲姿。
    // 按语义用，不按文件名用。
    // 整段包一层环境色描边，让角色边缘吃进隧道光，不再像贴纸浮在画面上
    var hth = (this.level && this.level.theme) || {};
    c.save();
    if (hth.rim) { c.shadowColor = hth.rim; c.shadowBlur = heroH * 0.042; }

    var stillKey = this.artSlide ? 'hero_jump' : (this.artJump ? 'hero_slide' : null);
    var painted = !stillKey && drawRunFrame(c, this.runPhase, heroH);
    if (!painted) {
      var key = stillKey || 'hero_run1';
      var sp = img(key);
      var t = sp ? trim(sp, key) : null;
      if (t) {
        // 滑铲看似「身体水平前扑」，接近正方形的构图；按站立高度画会又高又僵，
        // 压到 60% 并贴地，才读得出是贴地滑行
        var hh = heroH * (1 - ps * 0.40);
        var ww = hh * t.w / t.h;
        c.drawImage(t.cv, -ww / 2, -hh, ww, hh);
      } else {
        this.drawHeroShape(c, heroH, this.artJump, this.artSlide);
      }
    }
    c.restore();   // 关闭环境光描边
    c.restore();
  };

  Parkour.prototype.drawHeroShape = function (c, h, jumping, sliding) {
    var s = h / 200;
    var bob = sliding ? 0 : Math.sin(this.runPhase * 2) * 3 * s;

    // 腿
    c.strokeStyle = '#1f2937';
    c.lineWidth = 12 * s;
    c.lineCap = 'round';
    var swing = sliding ? 0.2 : Math.sin(this.runPhase) * 0.7;
    c.beginPath();
    c.moveTo(-4 * s, -62 * s + bob);
    c.lineTo(-4 * s + Math.sin(swing) * 26 * s, -4 * s);
    c.moveTo(6 * s, -62 * s + bob);
    c.lineTo(6 * s - Math.sin(swing) * 26 * s, -4 * s);
    c.stroke();

    // 躯干
    c.fillStyle = '#1d4ed8';
    roundRect(c, -20 * s, -128 * s + bob, 40 * s, 70 * s, 12 * s);
    c.fill();

    // 战术背心
    c.fillStyle = '#0f766e';
    roundRect(c, -15 * s, -116 * s + bob, 30 * s, 44 * s, 8 * s);
    c.fill();

    // 背包
    c.fillStyle = '#c2410c';
    roundRect(c, 14 * s, -118 * s + bob, 18 * s, 40 * s, 6 * s);
    c.fill();

    // 头
    c.fillStyle = '#f2c9a0';
    c.beginPath(); c.arc(0, -146 * s + bob, 19 * s, 0, Math.PI * 2); c.fill();
    // 头盔
    c.fillStyle = '#374151';
    c.beginPath();
    c.arc(0, -150 * s + bob, 20 * s, Math.PI, 0);
    c.fill();
    c.fillRect(-20 * s, -152 * s + bob, 40 * s, 6 * s);

    // 手臂
    c.strokeStyle = '#f2c9a0';
    c.lineWidth = 9 * s;
    c.beginPath();
    if (jumping) {
      c.moveTo(-18 * s, -112 * s + bob); c.lineTo(-30 * s, -150 * s + bob);
      c.moveTo(18 * s, -112 * s + bob); c.lineTo(30 * s, -150 * s + bob);
    } else {
      c.moveTo(-18 * s, -112 * s + bob); c.lineTo(-26 * s - Math.sin(swing) * 14 * s, -74 * s);
      c.moveTo(18 * s, -112 * s + bob); c.lineTo(26 * s + Math.sin(swing) * 14 * s, -74 * s);
    }
    c.stroke();
  };

  Parkour.prototype.drawEvac = function (c, W, H) {
    var t = this.finishT;
    var a = clamp(t / 0.8, 0, 1);
    var cx = this.cx, cy = this.horizonY + 6;

    c.save();
    c.globalAlpha = a * 0.85;
    var g = c.createRadialGradient(cx, cy, 4, cx, cy, W * 0.42);
    g.addColorStop(0, 'rgba(74,222,128,0.85)');
    g.addColorStop(0.4, 'rgba(34,197,94,0.28)');
    g.addColorStop(1, 'rgba(34,197,94,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, W, H * 0.7);
    c.restore();

    // 烟柱
    for (var i = 0; i < 9; i++) {
      var p = ((t * 0.5 + i / 9) % 1);
      var y = cy - p * H * 0.30;
      var r = 8 + p * 26;
      c.globalAlpha = (1 - p) * 0.35 * a;
      c.fillStyle = '#86efac';
      c.beginPath(); c.arc(cx + Math.sin(p * 6 + i) * 14, y, r, 0, Math.PI * 2); c.fill();
    }
    c.globalAlpha = 1;

    c.fillStyle = 'rgba(240,253,244,' + (a * 0.95) + ')';
    c.font = 'bold 20px system-ui,sans-serif';
    c.textAlign = 'center';
    c.fillText('绿色信号烟已点燃 · 撤离成功', W / 2, H * 0.58);
    c.textAlign = 'left';
  };

  Parkour.prototype.renderBackpack = function () {
    var box = $('pk-backpack');
    if (!box) return;
    var slots = box.querySelectorAll('.slot');
    for (var i = 0; i < slots.length; i++) {
      var w = this.backpack[i];
      slots[i].innerHTML = w ? '<img src="' + wordTile(w).src + '" alt="">' : '';
      slots[i].classList.toggle('full', !!w);
    }
  };

  /* ------------------------------------------------ 输入 */

  var pk = null;
  var scopeStage = null;
  /* 3D 表现层每帧从这里取跑酷状态（只读，不改任何玩法数据） */
  window.__getParkour = function () { return pk; };
  window.__getLevel = function () { return state.level; };
  window.__getSeason = function () { return state.season; };
  window.__getShooting = function () { return scopeStage || window.__gf || null; };
  window.__gunSkin = function () { return (armory && armory.equipped && armory.equipped.gunSkin) || ''; };

  function bindParkourInput() {
    var canvas = $('pk-canvas');
    var sx = 0, sy = 0, down = false;
    var THRESH = 28;          // 滑动 28px 即触发，不等抬手指

    canvas.addEventListener('pointerdown', function (e) {
      sx = e.clientX; sy = e.clientY; down = true;
      if (pk) pk.pushTrail(e);
    }, { passive: true });

    /* 跟手：pointermove 里就判方向并立刻执行，不用等手指抬起。
       触发后把起点重置到当前位置，所以一次按住可以连续滑（左右左右）。 */
    canvas.addEventListener('pointermove', function (e) {
      if (!pk) return;
      pk.pushTrail(e);          // 光轨跟手，与是否触发动作无关
      if (!down) return;
      var dx = e.clientX - sx, dy = e.clientY - sy;
      if (Math.abs(dx) < THRESH && Math.abs(dy) < THRESH) return;
      if (Math.abs(dx) > Math.abs(dy)) pkMove(dx > 0 ? 1 : -1);
      else if (dy < 0) pkJump();
      else pkSlide();
      sx = e.clientX; sy = e.clientY;
      hideSwipeGuide();
    }, { passive: true });

    canvas.addEventListener('pointerup', function () { down = false; }, { passive: true });
    canvas.addEventListener('pointercancel', function () { down = false; }, { passive: true });

    $('pk-replay').addEventListener('click', replayCurrent);

    $('pk-back').addEventListener('click', function () {
      S.sfx.click();
      if (pk) { pk.destroy(); pk = null; }
      document.body.classList.remove('immersive');
      renderLobby();
    });

    $('pkh-audio').addEventListener('click', function () {
      var on = !Sound.isMusicOn();
      Sound.setMusicOn(on);
      this.textContent = on ? '🔊' : '🔇';
      S.sfx.click();
    });

    window.addEventListener('keydown', function (e) {
      if (!pk || !$('screen-parkour').classList.contains('active')) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      var k = e.key;
      if (k === 'ArrowLeft' || k === 'a' || k === 'A') { pkMove(-1); e.preventDefault(); }
      else if (k === 'ArrowRight' || k === 'd' || k === 'D') { pkMove(1); e.preventDefault(); }
      else if (k === 'ArrowUp' || k === 'w' || k === 'W' || k === ' ' || k === 'Spacebar') { pkJump(); e.preventDefault(); }
      else if (k === 'ArrowDown' || k === 's' || k === 'S') { pkSlide(); e.preventDefault(); }
      else if (k === 'r' || k === 'R') { replayCurrent(); e.preventDefault(); }
    });

    window.addEventListener('keydown', function (e) {
      if (!gf || !$('screen-gunfight').classList.contains('active')) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      var k = e.key;
      if (k === 'r' || k === 'R') { gf.replay(); e.preventDefault(); }
      else if (k === ' ') { gf.startReload(); e.preventDefault(); }
    });
  }

  /* 再听当前目标词：右下角原按钮与横屏拇指区共用这一份逻辑。
     手动点击 = 停掉排队中的复读，立刻播一遍并重置这一轮的剩余次数。 */
  function replayCurrent() {
    var btn = $('pk-replay');
    if (btn) { btn.classList.remove('ping'); void btn.offsetWidth; btn.classList.add('ping'); }
    S.sfx.click();
    var ask = pk && pk.currentAsk;
    if (ask) {
      if (!S.startWordRepeat) S.speakWord(ask.en, { mode: 'normal' });
      else S.startWordRepeat(ask.en, {
        maxRepeats: 3, gapMs: 750,
        shouldContinue: function () { return !!(pk && !pk.dead && pk.currentAsk === ask); }
      });
    }
    buzz(10);
  }

  /* 顶部 HUD 的「重听」按钮：按当前局面找目标词，跑酷/枪战/开镜各走各的节奏 */
  function replayAny() {
    if (pk && pk.currentAsk) { replayCurrent(); return; }
    if (gf && gf.ask) { S.sfx.click(); gf.replay(); return; }
    if (scopeStage && scopeStage.currentAsk) {
      S.sfx.click();
      var ask = scopeStage.currentAsk;
      stopRepeat();
      if (!S.startWordRepeat) { S.speakWord(ask.en, { mode: 'normal' }); return; }
      S.startWordRepeat(ask.en, {
        maxRepeats: 3, gapMs: 1100,
        shouldContinue: function () {
          return !!(scopeStage && !scopeStage.dead && scopeStage.currentAsk === ask);
        }
      });
      return;
    }
    S.sfx.click();
    S.replayLast(1.0);
  }

  function replayAnySlow() {
    var w = (pk && pk.currentAsk) || (gf && gf.ask) || (scopeStage && scopeStage.currentAsk) || null;
    S.sfx.click();
    stopRepeat();
    if (w) { S.speakWord(w.en, { mode: 'slow' }); bubble(w, 1800); }
    else S.replayLast(0.72);
  }

  /* 横屏双手拇指区：pointerdown 即触发，不滑不拖也不等 click */
  function bindThumbPads() {
    var acts = {
      left: function () { pkMove(-1); },
      right: function () { pkMove(1); },
      jump: function () { pkJump(); },
      slide: function () { pkSlide(); },
      replay: replayCurrent
    };
    var btns = document.querySelectorAll('.tp-btn');
    for (var i = 0; i < btns.length; i++) {
      (function (b) {
        var act = acts[b.getAttribute('data-act')];
        if (!act) return;
        b.addEventListener('pointerdown', function (e) {
          e.preventDefault();                 // 防止长按选中文本 / 触发滚动
          if (!$('screen-parkour').classList.contains('active')) return;
          if (!pk) return;
          S.unlock();                         // 顺手解锁音频，与画布手势一致
          act();
        });
        b.addEventListener('contextmenu', function (e) { e.preventDefault(); });
      })(btns[i]);
    }
  }

  /* 横竖屏切换：动 body 的类，并让两块画布按新尺寸重算投影 */
  var _orientTimer = null;
  var _lastLandscape = null;

  function applyOrientation() {
    var on = isLandscape();
    if (on === _lastLandscape) return;
    _lastLandscape = on;
    document.body.classList.toggle('is-landscape', on);

    if (pk && pk.resize) pk.resize();
    if (scopeStage && scopeStage.resize) scopeStage.resize();
    if (gf && gf.resize) gf.resize();

    if (on && $('screen-lobby').classList.contains('active')) renderPick();
  }

  function setupOrientation() {
    applyOrientation();
    var kick = function () {
      clearTimeout(_orientTimer);
      // 转屏时 iOS / 微信会连发多次 resize，120ms 后只按最终尺寸算一次
      _orientTimer = setTimeout(applyOrientation, 120);
    };
    window.addEventListener('resize', kick);
    window.addEventListener('orientationchange', kick);
    if (window.visualViewport) window.visualViewport.addEventListener('resize', kick);
  }

  /* 全屏 + 横屏锁定：不支持的端（iOS Safari / 微信内置）静默降级成提示 */
  /* 全屏 = 真正的整屏：顶栏整条隐藏，画布铺满 100vw x 100dvh，
     只留左上角一个返回键。iOS / 微信不支持 Fullscreen API 时，
     仍然进入这套「沉浸全屏」样式（视觉上就是全屏），只是不锁系统全屏。 */
  function resizeAll() {
    if (pk && pk.resize) pk.resize();
    if (scopeStage && scopeStage.resize) scopeStage.resize();
    if (gf && gf.resize) gf.resize();
  }

  function setFsUI(on) {
    if (document.body.classList.contains('fs') === on) return;
    document.body.classList.toggle('fs', on);
    resizeAll();
  }

  function exitToLobby() {
    stopRepeat();
    if (pk) { pk.destroy(); pk = null; }
    if (gf) { gf.destroy(); gf = null; window.__gf = null; }
    if (scopeStage) { scopeStage.destroy(); scopeStage = null; }
    document.body.classList.remove('immersive');
    renderLobby();
  }

  function setupFullscreen() {
    var btn = $('btn-full');
    if (btn) btn.addEventListener('click', function () {
      S.sfx.click();
      if (document.body.classList.contains('fs')) { exitToLobby(); return; }

      var doc = document.documentElement;
      var reqFn = doc.requestFullscreen || doc.webkitRequestFullscreen;
      var lockLandscape = function () {
        try {
          if (screen.orientation && screen.orientation.lock) {
            var pr = screen.orientation.lock('landscape');
            if (pr && pr.catch) pr.catch(function () {});
          }
        } catch (e) {}
      };

      setFsUI(true);                      // 先切界面，再试系统全屏，谁失败都不影响观感
      if (!reqFn) { toast('已进入全屏，横握手机可横屏'); return; }
      var ret;
      try { ret = reqFn.call(doc); } catch (e) { return; }
      if (ret && ret.then) {
        ret.then(lockLandscape, function () { toast('已进入全屏，横握手机可横屏'); });
      } else {
        lockLandscape();
      }
    });

    // 系统层面退出全屏（Esc / 手势）时同步清掉样式
    ['fullscreenchange', 'webkitfullscreenchange'].forEach(function (ev) {
      document.addEventListener(ev, function () {
        var el = document.fullscreenElement || document.webkitFullscreenElement;
        if (!el) setFsUI(false);
      });
    });

    var back = $('fs-back');
    if (back) back.addEventListener('click', function () {
      S.sfx.click();
      var cur = document.querySelector('.screen.active');
      var id = cur ? cur.id : '';
      if (id === 'screen-parkour' || id === 'screen-gunfight' ||
          id === 'screen-scope' || id === 'screen-cipher' || id === 'screen-armory') {
        exitToLobby();
        return;
      }
      if (id === 'screen-lobby' || id === 'screen-splash') {
        // 已经在大厅：返回键的作用就是退出全屏，把顶栏还回来
        setFsUI(false);
        var exitFn = document.exitFullscreen || document.webkitExitFullscreen;
        if (document.fullscreenElement || document.webkitFullscreenElement) {
          try { exitFn.call(document); } catch (e) {}
        }
        return;
      }
      renderLobby();
    });
  }

  /* 手势引导：本次游戏第一次进跑酷时出现，滑一下就消失 */
  var swipeGuideDone = false;

  function showSwipeGuide() {
    var g = $('pk-swipe-guide');
    if (!g || swipeGuideDone) return;
    g.classList.add('show');
    clearTimeout(g._t);
    g._t = setTimeout(hideSwipeGuide, 3600);
  }

  function hideSwipeGuide() {
    var g = $('pk-swipe-guide');
    if (!g) return;
    clearTimeout(g._t);
    g.classList.remove('show');
    swipeGuideDone = true;
  }

  function pkMove(dir) {
    if (!pk) return;

    // 空中或滑铲中：先存着，落地/起身瞬间补上。
    // 窗口必须盖住整个动作时长（跳跃 0.7s / 滑铲 0.6s），
    // 否则 0.2s 的缓冲根本等不到落地就过期了，等于没做。
    if (pk.jumpT >= 0 || pk.slideT >= 0) {
      pk.bufferLane = dir;
      pk.bufferLaneT = 0.85;
      return;
    }

    var next = clamp(pk.heroLane + dir, 0, 2);
    if (next === pk.heroLane) return;
    pk.heroLane = next;
    pk.sideKick = dir;      // 触发侧倾冲击，让左右换道有动作而不是滑过去
    pk.sideT = 1;
    pk.camTilt = -dir * 0.026;   // 镜头向反侧倾 1.5°，220ms 阻尼回正
    S.sfx.whoosh();
    buzz(8);

    // 烈焰光轨：切道瞬间在脚下炸出一撮火星
    if (pk.trail === 'trail_flame') {
      var hp = pk.project(0.06, pk.heroLane - 1);
      for (var k = 0; k < 9; k++) {
        pk.particles.push({
          x: hp.x + (Math.random() - 0.5) * 40,
          y: hp.y - 10,
          vx: (Math.random() - 0.5) * 180,
          vy: -90 - Math.random() * 150,
          life: 0.35 + Math.random() * 0.25,
          max: 0.6,
          gold: true
        });
      }
    }
  }

  function pkJump() {
    if (!pk) return;
    if (pk.jumpT >= 0 || pk.slideT >= 0) {
      // 动作快结束时按键不吞，落地/起身后立刻接上
      if (pk.jumpT >= 0.78 || pk.slideT >= 0.72) { pk.bufferAct = 'jump'; pk.bufferT = 0.30; }
      return;
    }
    pk.jumpT = 0;
    pk.airGrace = 0;
    pk.takeoffSquash = 1;
    S.sfx.jump();
  }

  function pkSlide() {
    if (!pk) return;
    if (pk.slideT >= 0 || pk.jumpT >= 0) {
      if (pk.slideT >= 0.72 || pk.jumpT >= 0.78) { pk.bufferAct = 'slide'; pk.bufferT = 0.30; }
      return;
    }
    pk.slideT = 0;
    S.sfx.whoosh();
  }

  function startParkour() {
    var lv = state.level;
    showScreen('screen-parkour');
    document.body.classList.add('immersive');
    setHud('跑酷');

    // 引导横幅只在开场露 2.2 秒，之后不再占屏
    var hint = $('pk-hint');
    if (hint) {
      hint.classList.remove('fade');
      clearTimeout(startParkour._ht);
      startParkour._ht = setTimeout(function () { hint.classList.add('fade'); }, 2200);
    }
    updateThermalButtons();
    pk = new Parkour(lv, function (res) {
      state.runCoins = res.coins;
      state.cleanRun = (res.wrongs || 0) === 0;
      state.learned = lv.words.slice();
      collectLevelTrophies(lv);
      pk = null;
      document.body.classList.remove('immersive');
      nextStage();
    });
    /* 跑酷开场中文引导：仅本会话第一次。播的时候先不开波，讲完再放第一波，
       否则第一遍英文报词会把中文截断。若还有残句在响，等它讲完再插播。 */
    if (!guideOnce.mode_run) {
      pk.deferFirst = true;
      pk.start();
      var go = function () {
        if (!pk || pk.dead || !pk.deferFirst) return;
        pk.deferFirst = false;
        pk.nextWaveIn = 0.25;
      };
      whenVoiceIdle(function () {
        if (!pk || pk.dead) return;
        if (!guideOncePlay('mode_run', { onEnded: go })) go();
        setTimeout(go, 5000);
      });
    } else {
      pk.start();
    }
    showSwipeGuide();
  }


  /* ================================================================ 枪战模式
   * 与跑酷并列的独立玩法：三处掩体后冒头三个目标，听发音点中正确那个。
   * 8 波，最后一波两格血的精英。全部画在 canvas 上，DOM 只留 HUD 与两个按钮。 */

  var gf = null;

  var GF_WAVES = 8;

  function startGunfight() {
    var lv = state.level;
    showScreen('screen-gunfight');
    document.body.classList.add('immersive');
    setHud('枪战');

    var hint = $('gf-hint');
    if (hint) {
      hint.textContent = '听发音，点中举着那个词的敌人';
      hint.classList.remove('fade');
      clearTimeout(startGunfight._ht);
      startGunfight._ht = setTimeout(function () { hint.classList.add('fade'); }, 3400);
    }

    updateThermalButtons();
    gf = new Gunfight(lv, function (res) {
      state.runCoins = res.coins;
      state.cleanRun = (res.wrongs || 0) === 0;
      state.learned = lv.words.slice();
      collectLevelTrophies(lv);
      gf = null;
      window.__gf = null;
      document.body.classList.remove('immersive');
      if (S.playBgm) S.playBgm('victory');
      nextStage();                       // -> 撤离口令 -> 撤离结算
    });
    gf.holdFirst = true;
    gf.start();                          // 画布先跑，第一波等引导讲完
    window.__gf = gf;                    // 3D 镜像层（__getShooting）读这个
    startWithGuide('mode_gun', function () { if (gf) gf.releaseFirst(); });
  }

  function Gunfight(level, onDone, opts) {
    opts = opts || {};
    this.level = level;
    this.onDone = onDone;
    this.canvas = $('gf-canvas');
    this.ctx = this.canvas.getContext('2d');

    this.raf = null;
    this.lastTs = 0;
    this.dead = false;

    this.daily = !!opts.daily;                       // 每日空投：5 波轻量
    this.words = opts.words || level.words;          // 抽词池（空投会跨关抽）
    this.totalWaves = opts.waves || GF_WAVES;
    this.noElite = !!opts.noElite;
    this.wave = 0;
    this.coins = 0;
    this.combo = 0;
    this.wrongs = 0;                                 // 本局失误次数
    this.askAt = 0;                                  // 本波报词时刻
    this.lastAsk = null;

    /* FPS 氛围：追踪准星、罗盘航向、闪光与受击强度 */
    this.aim = { x: 0, y: 0 };
    this.aimT = { x: 0, y: 0 };
    this.lockT = 0;
    this.heading = 0;
    this.screenFlash = 0;
    this.bloodFlash = 0;
    this.sparks = [];
    this.smoke = [];
    this.blasts = [];

    /* 军火库装备：护甲上限、超时宽限、枪械涂装、透视卡 */
    this.maxArmor = gearOn('gear_vest') ? 4 : 3;
    this.armor = this.maxArmor;
    this.timeBonus = gearOn('gear_headset') ? 2 : 0;
    this.skin = gunSkin();
    this.thermalOn = false;

    this.magSize = 6;
    this.ammo = 6;
    this.reloadT = -1;

    this.targets = [];
    this.tracers = [];
    this.shells = [];
    this.marks = [];
    this.floats = [];
    this.shards = [];
    this.hitWords = [];                              // 本局命中的词（每日空投升金用）

    this.shake = 0;
    this.freeze = 0;
    this.flash = 0;
    this.wrongFlash = 0;
    this.recoil = 0;
    this.gunX = 0.5;
    this.timeLeft = 7;
    this.waveActive = false;
    this.pending = false;
    this.elite = false;
    this.hp = 1;
    this.ask = null;
    this.doneT = -1;

    this.resize();
    this.bind();
  }

  Gunfight.prototype.resize = function () {
    var rect = this.canvas.parentElement.getBoundingClientRect();
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.W = Math.max(280, Math.round(rect.width));
    this.H = Math.max(240, Math.round(rect.height));
    this.canvas.width = this.W * dpr;
    this.canvas.height = this.H * dpr;
    this.canvas.style.width = this.W + 'px';
    this.canvas.style.height = this.H + 'px';
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    this.landscape = isLandscape();
    this.baseY = this.H * (this.landscape ? 0.86 : 0.84);
    this.coverH = this.H * (this.landscape ? 0.17 : 0.15);
    // 目标半径按「道间距的 44%」定：三道之间必定留缝，横竖屏都不会叠在一起
    this.tR = Math.min(this.W * 0.123, this.H * 0.115);
    this._bg = null;

    if (!this.aim.x) {
      this.aim.x = this.W / 2;
      this.aim.y = this.H * 0.46;
      this.aimT.x = this.aim.x;
      this.aimT.y = this.aim.y;
    }

    // 转屏时把已经冒头的目标重新摆位，不然它们会停在旧坐标上跑出画面
    if (this.targets && this.targets.length) this.layoutTargets();
  };

  Gunfight.prototype.layoutTargets = function () {
    var W = this.W, H = this.H;
    for (var i = 0; i < this.targets.length; i++) {
      var slot = GF_SLOTS[i % GF_SLOTS.length];
      this.targets[i].x = W * slot.x;
      this.targets[i].y = H * slot.y;
      this.targets[i].r = this.tR * slot.sc;
      this.targets[i].sc = slot.sc;
    }
  };

  Gunfight.prototype.bind = function () {
    var self = this;

    this.canvas.addEventListener('pointerdown', function (e) {
      var r = self.canvas.getBoundingClientRect();
      S.unlock();
      self.fire(e.clientX - r.left, e.clientY - r.top);
    });

    $('gf-replay').addEventListener('click', function () {
      S.sfx.click();
      self.replay();
    });

    $('gf-reload').addEventListener('click', function () {
      if (self.reloadT >= 0 || self.ammo === self.magSize) return;
      self.startReload();
    });
  };

  Gunfight.prototype.start = function () {
    var self = this;
    this.resize();
    S.preload(this.level.words);
    S.setEnergy(false);
    this.updateHud();
    /* holdFirst：画面先跑起来，第一波等中文引导讲完再放，避免黑屏空等 */
    if (this.holdFirst) this.pending = true;
    else this.nextWave(0.45);

    this.lastTs = performance.now();
    (function loop(ts) {
      if (self.dead) return;
      var dt = Math.min((ts - self.lastTs) / 1000, 0.05);
      self.lastTs = ts;
      self.update(dt);
      self.draw();
      self.raf = requestAnimationFrame(loop);
    })(this.lastTs);
  };

  Gunfight.prototype.destroy = function () {
    this.dead = true;
    stopRepeat();
    if (this.raf) cancelAnimationFrame(this.raf);
  };

  /* 中文开场讲完后放第一波 */
  Gunfight.prototype.releaseFirst = function () {
    if (this.dead) return;
    this.holdFirst = false;
    this.pending = false;
    this.nextWave(0.2);
  };

  /* ------------------------------------------------ 波次 */

  Gunfight.prototype.nextWave = function (delay) {
    var self = this;
    if (this.pending) return;
    stopRepeat();
    this.pending = true;
    this.waveActive = false;
    setTimeout(function () {
      if (self.dead) return;
      self.pending = false;
      self.wave++;
      if (self.wave > self.totalWaves) { self.finish(); return; }
      self.elite = !self.noElite && self.wave === self.totalWaves;
      self.hp = self.elite ? 2 : 1;
      self.spawnWave();
    }, Math.max(0, (delay == null ? 0.55 : delay) * 1000));
  };

  Gunfight.prototype.pickAsk = function () {
    var words = this.words;
    var self = this;
    var pick = null;

    // 前两波优先注入悬赏词：这一局必定再遇到上次打错的词
    if (!this.daily && this.wave <= 2) {
      var bs = words.filter(function (w) {
        return isBounty(w.id) && (!self.lastAsk || w.id !== self.lastAsk.id);
      });
      if (bs.length) pick = bs[(this.wave - 1) % bs.length];
    }

    if (!pick) {
      var pool = [];
      words.forEach(function (w) {
        pool.push(w);
        if (isBounty(w.id)) { pool.push(w); pool.push(w); }   // 悬赏 2 倍权重
      });
      for (var tries = 0; tries < 8; tries++) {
        var c = pool[Math.floor(Math.random() * pool.length)];
        if (!this.lastAsk || c.id !== this.lastAsk.id || words.length === 1) { pick = c; break; }
      }
      if (!pick) pick = pool[0];
    }

    // 精英第二格血换一个词
    if (this.elite && this.hp === 1) {
      pick = words[(words.indexOf(pick) + 1) % words.length];
    }
    this.lastAsk = pick;
    return pick;
  };

  Gunfight.prototype.pickDistractors = function (ask, n) {
    var pool = [];
    var lv = this.level;
    this.words.forEach(function (w) { if (w.id !== ask.id) pool.push(w); });
    lv.words.forEach(function (w) { if (w.id !== ask.id) pool.push(w); });
    var nb = LEVELS[lv.id];                 // 下一关（LEVELS 下标从 0 起，lv.id 正好是下一关）
    if (nb) nb.words.forEach(function (w) { if (w.id !== ask.id) pool.push(w); });
    pool = shuffle(pool);
    var out = [];
    for (var i = 0; i < pool.length && out.length < n; i++) {
      if (!out.some(function (o) { return o.id === pool[i].id; })) out.push(pool[i]);
    }
    return out;
  };

  Gunfight.prototype.spawnWave = function () {
    this.thermalOn = false;
    var self = this;
    var ask = this.pickAsk();
    this.ask = ask;
    this.askAt = performance.now();
    this.timeLeft = 7 + this.timeBonus;
    this.waveActive = true;

    var others = this.pickDistractors(ask, 2);
    var words = shuffle([ask].concat(others));

    this.targets = words.map(function (w, i) {
      var slot = GF_SLOTS[i % GF_SLOTS.length];
      return {
        word: w,
        x: self.W * slot.x,
        y: self.H * slot.y,
        r: self.tR * slot.sc,
        sc: slot.sc,
        phase: Math.random() * Math.PI * 2,
        spinDir: Math.random() < 0.5 ? -1 : 1,
        rise: 0,
        dead: 0,
        fall: 0,
        miss: 0,
        drone: self.elite ? 'elite' : 'normal'
      };
    });

    // 冒头 220ms 缓出，落位后再报词；未作答时自动复读 3 遍，间隔 1100ms
    setTimeout(function () {
      if (self.dead || !self.waveActive) return;
      if (self.ask !== ask) return;
      if (!S.startWordRepeat) { S.speak(ask.en, 1.0); return; }
      S.startWordRepeat(ask.en, {
        maxRepeats: 3,
        gapMs: 1100,
        shouldContinue: function () {
          return !self.dead && self.waveActive && self.ask === ask;
        }
      });
    }, 260);

    this.updateHud();
  };

  /* 同一波换词（精英第二格血 / 答错重听）：目标不重排，只换牌面 */
  Gunfight.prototype.relabel = function () {
    var ask = this.pickAsk();
    this.ask = ask;
    this.askAt = performance.now();
    var others = this.pickDistractors(ask, 2);
    var words = shuffle([ask].concat(others));
    for (var i = 0; i < this.targets.length; i++) {
      this.targets[i].word = words[i];
      this.targets[i].miss = 0;
      this.targets[i].dead = 0;
      this.targets[i].fall = 0;
    }
    var self = this;
    setTimeout(function () {
      if (self.dead || !self.waveActive) return;
      if (self.ask !== ask) return;
      if (!S.startWordRepeat) { S.speak(ask.en, 1.0); return; }
      S.startWordRepeat(ask.en, {
        maxRepeats: 3,
        gapMs: 1100,
        shouldContinue: function () {
          return !self.dead && self.waveActive && self.ask === ask;
        }
      });
    }, 220);
    this.updateHud();
  };

  /* ------------------------------------------------ 开火 */

  Gunfight.prototype.startReload = function () {
    if (this.reloadT >= 0) return;
    this.reloadT = 0.65;
    S.sfx.bolt();
    var btn = $('gf-reload');
    if (btn) btn.classList.add('reloading');
    this.updateHud();
  };

  Gunfight.prototype.replay = function () {
    if (!this.ask) return;
    var self = this, ask = this.ask;
    if (!S.startWordRepeat) { S.speak(ask.en, 1.0); return; }
    S.startWordRepeat(ask.en, {
      maxRepeats: 3, gapMs: 1100,
      shouldContinue: function () { return !self.dead && self.waveActive && self.ask === ask; }
    });
  };

  Gunfight.prototype.fire = function (x, y) {
    if (this.dead || !this.waveActive) return;
    if (this.reloadT >= 0) return;

    if (this.ammo <= 0) { this.startReload(); return; }
    this.ammo--;

    this.recoil = 1;
    this.flash = 1;
    this.screenFlash = 1;
    this.lockT = 0.34;
    this.gunX = clamp(x / this.W, 0.1, 0.95);
    this.shake = Math.max(this.shake, 4.2);
    S.sfx.laser();

    var best = null, bestD = Infinity;
    for (var i = 0; i < this.targets.length; i++) {
      var t = this.targets[i];
      if (t.dead || t.rise < 0.55) continue;
      var d = Math.hypot(t.x - x, t.y - y);
      if (d < t.r * 1.45 && d < bestD) { bestD = d; best = t; }
    }

    // 准星 70ms 滑到目标中心（没打中就跟到点击点）
    this.aimT.x = best ? best.x : x;
    this.aimT.y = best ? best.y : y;

    var mz = this.muzzlePos();
    this.tracers.push({
      x1: mz.x, y1: mz.y,
      x2: best ? best.x : x,
      y2: best ? best.y : y,
      t: 0,
      col: this.palette().tracer
    });

    // 抛壳：从真实抛壳窗向右上方飞出，受重力落出屏幕
    var ej = this.shellPos();
    this.shells.push({
      x: ej.x, y: ej.y,
      vx: 90 + Math.random() * 70,
      vy: -210 - Math.random() * 70,
      rot: Math.random() * 6, vt: 12 + Math.random() * 8, t: 0, life: 1.1
    });

    if (best && best.word.id === this.ask.id) {
      this.hitCorrect(best, x, y);
    } else if (best) {
      this.hitWrong(best);
    }

    if (this.ammo <= 0) this.startReload();
    this.updateHud();
  };

  Gunfight.prototype.hitCorrect = function (target, x, y) {
    stopRepeat();
    this.thermalOn = false;
    this.hitWords.push(this.ask);
    markWord(this.ask, true, performance.now() - (this.askAt || performance.now()));
    target.dead = 1;
    target.fall = 0;

    this.combo++;
    this.coins += 150;
    this.shake = Math.max(this.shake, 7.2);
    this.freeze = Math.max(this.freeze, 0.045);
    this.lockT = 0.34;
    S.sfx.metal();
    S.sfx.gold();
    S.speak(this.ask.en, 1.0);

    this.marks.push({ x: x, y: y, t: 0, good: true });
    this.floats.push({ x: x, y: y - 12, t: 0, text: '+150' });
    this.blasts.push({ x: x, y: y, t: 0, r: Math.max(26, (target.r || 40) * 1.1) });

    // 击毁：金属火花 + 黑烟（无人机解体坠落由 fall 动画负责）
    for (var sk2 = 0; sk2 < 20; sk2++) {
      var sa2 = Math.random() * Math.PI * 2, sv2 = 60 + Math.random() * 190;
      this.sparks.push({
        x: x, y: y,
        vx: Math.cos(sa2) * sv2, vy: Math.sin(sa2) * sv2 - 70,
        t: 0, life: 0.36 + Math.random() * 0.34
      });
    }
    for (var sm2 = 0; sm2 < 9; sm2++) {
      this.smoke.push({
        x: x + (Math.random() - 0.5) * 24,
        y: y + (Math.random() - 0.5) * 20,
        vx: (Math.random() - 0.5) * 26,
        vy: -30 - Math.random() * 26,
        r0: 5 + Math.random() * 6,
        t: 0, life: 0.9 + Math.random() * 0.5
      });
    }

    if (this.skin === 'gun_frost') {
      for (var si = 0; si < 14; si++) {
        var sa = Math.random() * Math.PI * 2, sp = 70 + Math.random() * 150;
        this.shards.push({
          x: x, y: y,
          vx: Math.cos(sa) * sp, vy: Math.sin(sa) * sp - 60,
          rot: Math.random() * 6, vt: (Math.random() - 0.5) * 12,
          t: 0
        });
      }
    }

    var self = this;
    if (this.elite && this.hp > 1) {
      // 精英：护盾碎一层，换词再来
      this.hp--;
      toast('护盾碎了！再来一个词');
      setTimeout(function () {
        if (self.dead || !self.waveActive) return;
        self.relabel();
      }, 520);
      return;
    }

    this.waveActive = false;
    this.doneT = 0.7;
    if (this.combo > 0 && this.combo % 3 === 0) {
      toast('连中 ' + this.combo + '！');
      agentShow('praise', 1600);
      S.sfx.cheer2();
    }
  };

  Gunfight.prototype.hitWrong = function (target) {
    stopRepeat();
    target.miss = 1;
    this.wrongs++;
    this.combo = 0;
    this.wrongFlash = 0.5;
    this.bloodFlash = 1;
    this.shake = Math.max(this.shake, 9);
    agentShow('retry', 1600);        // 打错：加油态
    S.sfx.error();
    this.loseArmor();
    this.timeLeft = 7 + this.timeBonus;
    var self = this;
    setTimeout(function () {
      if (self.dead || !self.waveActive) return;
      if (self.ask) S.speak(self.ask.en, 0.72);   // 慢速英式，鼓励式重听
    }, 380);
    this.updateHud();
  };

  Gunfight.prototype.loseArmor = function () {
    this.armor--;
    if (this.armor <= 0) {
      this.armor = this.maxArmor;
      toast('紧急补给护甲，接着打！');
      S.sfx.upgrade();
    }
    this.updateHud();
  };

  Gunfight.prototype.finish = function () {
    if (this.dead) return;
    this.dead = true;
    stopRepeat();
    if (this.raf) cancelAnimationFrame(this.raf);
    var btn = $('gf-reload');
    if (btn) btn.classList.remove('reloading');
    this.onDone({ coins: this.coins, wrongs: this.wrongs, daily: this.daily, hitWords: this.hitWords });
  };

  /* ------------------------------------------------ 更新 */

  Gunfight.prototype.update = function (dt) {
    var self = this;

    if (this.freeze > 0) { this.freeze -= dt; dt = 0; }

    for (var i = 0; i < this.targets.length; i++) {
      var t = this.targets[i];
      if (t.rise < 1) t.rise = Math.min(1, t.rise + dt / 0.26);   // 260ms 缓出
      if (t.dead) t.fall = Math.min(1, t.fall + dt / 0.78);        // 冒烟解体坠落
      if (t.miss > 0) t.miss = Math.max(0, t.miss - dt * 1.6);
    }

    // 准星：70ms 滑到目标，然后缓慢回中
    var ak = Math.min(1, dt / 0.07);
    this.aim.x += (this.aimT.x - this.aim.x) * ak;
    this.aim.y += (this.aimT.y - this.aim.y) * ak;
    if (this.lockT <= 0) {
      this.aimT.x += (this.W / 2 - this.aimT.x) * Math.min(1, dt * 1.4);
      this.aimT.y += (this.H * 0.46 - this.aimT.y) * Math.min(1, dt * 1.4);
    }

    // 罗盘航向：准星偏左/偏右，刻度条平滑跟移
    var want = ((this.aim.x / this.W) - 0.5) * 64;
    var diff = ((want - this.heading + 540) % 360) - 180;
    this.heading = (this.heading + diff * Math.min(1, dt * 5) + 360) % 360;

    this.shake = Math.max(0, this.shake - dt * 46);
    this.flash = Math.max(0, this.flash - dt / 0.065);
    this.wrongFlash = Math.max(0, this.wrongFlash - dt / 0.55);
    this.recoil = Math.max(0, this.recoil - dt / 0.16);
    this.lockT = Math.max(0, this.lockT - dt);
    this.screenFlash = Math.max(0, this.screenFlash - dt / 0.09);
    this.bloodFlash = Math.max(0, this.bloodFlash - dt / 0.26);

    if (this.reloadT >= 0) {
      this.reloadT -= dt;
      if (this.reloadT <= 0) {
        this.reloadT = -1;
        this.ammo = this.magSize;
        var btn = $('gf-reload');
        if (btn) btn.classList.remove('reloading');
        this.updateHud();
      }
    }

    // 波次超时：不卡死，扣一格护甲并重报
    if (this.waveActive && this.reloadT < 0) {
      this.timeLeft -= dt;
      if (this.timeLeft <= 0) {
        this.timeLeft = 7 + this.timeBonus;
        this.wrongFlash = 0.45;
        this.bloodFlash = 1;
        this.shake = Math.max(this.shake, 9);
        this.wrongs++;
        markWord(this.ask, false);
        this.loseArmor();
        toast('没打中，护甲 -1');
        this.relabel();
      }
    }

    if (this.doneT > 0) {
      this.doneT -= dt;
      if (this.doneT <= 0) {
        this.doneT = -1;
        this.nextWave(0.25);
      }
    }

    [this.tracers, this.shells, this.marks, this.floats, this.shards].forEach(function (arr) {
      for (var k = arr.length - 1; k >= 0; k--) {
        var o = arr[k];
        o.t += dt;
        if (o.vy != null) { o.vy += 900 * dt; o.x += o.vx * dt; o.y += o.vy * dt; o.rot += o.vt * dt; }
        if (o.t > (o.life || 1)) arr.splice(k, 1);
      }
    });

    // 火花：重力 + 空气阻力
    for (var sp = this.sparks.length - 1; sp >= 0; sp--) {
      var p2 = this.sparks[sp];
      p2.t += dt;
      p2.vy += 760 * dt;
      p2.vx *= 0.985;
      p2.x += p2.vx * dt;
      p2.y += p2.vy * dt;
      if (p2.t > (p2.life || 0.5)) this.sparks.splice(sp, 1);
    }

    // 爆闪环
    for (var bl = this.blasts.length - 1; bl >= 0; bl--) {
      var b3 = this.blasts[bl];
      b3.t += dt;
      if (b3.t > 0.28) this.blasts.splice(bl, 1);
    }

    // 黑烟：向上飘、缓慢扩散，不受重力
    for (var sm = this.smoke.length - 1; sm >= 0; sm--) {
      var q2 = this.smoke[sm];
      q2.t += dt;
      q2.x += q2.vx * dt;
      q2.y += q2.vy * dt;
      q2.vx *= 0.99;
      if (q2.t > (q2.life || 0.9)) this.smoke.splice(sm, 1);
    }
  };

  /* ------------------------------------------------ 绘制 */

  /* ------------------------------------------------ 绘制 */

  /* 三点错落站位：左中景 / 中远景 / 右中近景，打破一字排开 */
  var GF_SLOTS = [
    { x: 0.215, y: 0.500, sc: 0.94 },
    { x: 0.500, y: 0.400, sc: 0.86 },
    { x: 0.795, y: 0.545, sc: 1.00 }
  ];

  Gunfight.prototype.draw = function () {
    var c = this.ctx, W = this.W, H = this.H;
    var now = performance.now() / 1000;
    c.clearRect(0, 0, W, H);

    var shx = 0, shy = 0;
    if (this.shake > 0) {
      var sk = Math.min(1, this.shake / 7);
      shx = (Math.random() - 0.5) * 16 * sk;
      shy = (Math.random() - 0.5) * 10 * sk;
    }
    c.save();
    c.translate(shx, shy);

    this.drawBg(c, W, H);
    this.drawGround(c, W, H);
    this.drawTargets(c, now);
    this.drawFx(c);
    this.drawCompass(c, W, now);
    this.drawCrosshair(c, W, H, now);
    this.drawGun(c, W, H, now);

    c.restore();

    if (this.screenFlash > 0) {
      c.fillStyle = 'rgba(255,246,220,' + (this.screenFlash * 0.07) + ')';
      c.fillRect(0, 0, W, H);
    }
    this.drawVignette(c, W, H);
  };

  Gunfight.prototype.drawBg = function (c, W, H) {
    if (!this._bg) this._bg = img(this.level.bg) || img('bg_station');
    var bg = this._bg;
    if (bg) {
      var s = Math.max(W / bg.width, H / bg.height);
      var bw = bg.width * s, bh = bg.height * s;
      c.drawImage(bg, (W - bw) / 2, (H - bh) / 2, bw, bh);
    } else {
      c.fillStyle = '#0a1319';
      c.fillRect(0, 0, W, H);
    }
    // 只压上方与四角：中景要留给无人机，别整块糊灰
    var g = c.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, 'rgba(4,10,14,0.62)');
    g.addColorStop(0.34, 'rgba(4,10,14,0.16)');
    g.addColorStop(0.62, 'rgba(4,10,14,0.10)');
    g.addColorStop(1, 'rgba(4,10,14,0.56)');
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);

    var v = c.createRadialGradient(W / 2, H * 0.46, Math.min(W, H) * 0.22, W / 2, H * 0.46, Math.max(W, H) * 0.78);
    v.addColorStop(0, 'rgba(0,0,0,0)');
    v.addColorStop(1, 'rgba(2,6,10,0.62)');
    c.fillStyle = v;
    c.fillRect(0, 0, W, H);
  };

  /* 地面纵深：只用薄雾与铁轨反光，不再画任何梯形掩体 */
  Gunfight.prototype.drawGround = function (c, W, H) {
    var hy = H * 0.47;
    var g = c.createLinearGradient(0, hy, 0, H);
    g.addColorStop(0, 'rgba(10,18,26,0)');
    g.addColorStop(0.45, 'rgba(6,12,18,0.22)');
    g.addColorStop(1, 'rgba(3,7,11,0.62)');
    c.fillStyle = g;
    c.fillRect(0, hy, W, H - hy);

    // 湿地反光：两道很淡的纵向光带，暗示铁轨延伸
    var lanes = [0.30, 0.70];
    for (var i = 0; i < lanes.length; i++) {
      var lx = W * lanes[i];
      var lg = c.createLinearGradient(lx - W * 0.05, hy, lx + W * 0.05, H);
      lg.addColorStop(0, 'rgba(150,200,230,0.05)');
      lg.addColorStop(1, 'rgba(150,200,230,0)');
      c.fillStyle = lg;
      c.beginPath();
      c.moveTo(lx - W * 0.012, hy);
      c.lineTo(lx + W * 0.012, hy);
      c.lineTo(lx + W * 0.055, H);
      c.lineTo(lx - W * 0.055, H);
      c.closePath();
      c.fill();
    }

    // 地平线薄雾
    var hz = c.createLinearGradient(0, hy - H * 0.06, 0, hy + H * 0.05);
    hz.addColorStop(0, 'rgba(180,205,225,0)');
    hz.addColorStop(0.5, 'rgba(170,198,220,0.10)');
    hz.addColorStop(1, 'rgba(170,198,220,0)');
    c.fillStyle = hz;
    c.fillRect(0, hy - H * 0.06, W, H * 0.11);
  };

  Gunfight.prototype.drawTargets = function (c, now) {
    var arr = this.targets.slice().sort(function (a, b) { return a.rise - b.rise; });
    for (var i = 0; i < arr.length; i++) this.drawTarget(c, arr[i], now);
  };

  /* 一架武装战术无人机：双旋翼 + 金属机身 + 中央全息单词靶心 */
  Gunfight.prototype.drawTarget = function (c, t, now) {
    var rise = easeOutCubic(t.rise);
    var drop = (1 - rise) * t.r * 1.3;
    var bob = Math.sin(now * 2.0 + t.phase) * 6;
    var fall = t.fall || 0;
    var x = t.x;
    var y = t.y + drop + bob + fall * fall * t.r * 4.4;
    var r = t.r * (1 - fall * 0.18);
    var rot = fall * 1.9 * (t.spinDir || 1);
    var alpha = 1 - fall * 0.92;
    var fly = 1 + 0.06 * Math.sin(now * 2.0 + t.phase + 1.2);

    if (alpha <= 0.02) return;

    /* ---- 有透明无人机图：机身换成真实立绘，动效（浮沉/缩放/旋转/坠落）照旧 ---- */
    var dImg = art(t.drone === 'elite' ? 'drone_elite' : 'drone_normal');
    if (dImg) {
      var D = r * 3.70 * (t.drone === 'elite' ? 1.08 : 1);
      var half = D / 2;

      c.save();
      c.globalAlpha = alpha;
      c.translate(x, y);
      c.rotate(rot);

      // 机体底光：冷色雾，让无人机和背景分开
      var dg = c.createRadialGradient(0, 0, half * 0.25, 0, 0, half * 1.12);
      dg.addColorStop(0, 'rgba(130,195,235,0.18)');
      dg.addColorStop(0.6, 'rgba(80,140,180,0.07)');
      dg.addColorStop(1, 'rgba(60,120,160,0)');
      c.fillStyle = dg;
      c.beginPath();
      c.arc(0, 0, half * 1.12, 0, Math.PI * 2);
      c.fill();

      c.globalAlpha = alpha * (0.94 + 0.06 * Math.sin(now * 2.0 + t.phase + 1.2));
      c.drawImage(dImg, -half, -half, D, D);
      c.globalAlpha = alpha;

      /* 单词圆牌：直径贴合金属环内圈，居中不偏 */
      var wd = r * 1.86;
      var wr = wd / 2;
      c.save();
      c.beginPath();
      c.arc(0, 0, wr, 0, Math.PI * 2);
      c.clip();
      c.fillStyle = 'rgba(6,10,14,0.94)';
      c.fillRect(-wr, -wr, wd, wd);
      var tile2 = wordArt(t.word);
      if (tile2 && tile2.complete) c.drawImage(tile2, -wr, -wr, wd, wd);

      // 极淡内阴影：让圆牌像嵌进金属环里，而不是浮在上面
      var shade = c.createRadialGradient(0, 0, wr * 0.62, 0, 0, wr * 1.02);
      shade.addColorStop(0, 'rgba(0,0,0,0)');
      shade.addColorStop(0.82, 'rgba(0,0,0,0.10)');
      shade.addColorStop(1, 'rgba(0,0,0,0.38)');
      c.fillStyle = shade;
      c.beginPath(); c.arc(0, 0, wr, 0, Math.PI * 2); c.fill();
      c.restore();

      // 金圈：和悬赏/透视的暖金同一族，边缘不糊
      c.strokeStyle = 'rgba(255,214,120,0.92)';
      c.lineWidth = Math.max(1.8, r * 0.05);
      c.beginPath(); c.arc(0, 0, wr, 0, Math.PI * 2); c.stroke();
      c.strokeStyle = 'rgba(255,214,120,0.20)';
      c.lineWidth = Math.max(2.6, r * 0.11);
      c.beginPath(); c.arc(0, 0, wr * 1.10, 0, Math.PI * 2); c.stroke();

      c.restore();

      if (!t.dead) {
        var tagY = y - D * 0.52;   // 挂在机体上沿，避免被枪模/下排目标挡住
        this.drawTargetOverlays(c, t, x, y, r * 0.76, now, tagY);
      }
      return;
    }

    c.save();
    c.globalAlpha = alpha;
    c.translate(x, y);
    c.rotate(rot);

    // 尾喷口在身后晕开的一点底光
    var glow = c.createRadialGradient(0, r * 0.1, r * 0.2, 0, r * 0.1, r * 1.85);
    glow.addColorStop(0, 'rgba(120,190,230,0.16)');
    glow.addColorStop(0.55, 'rgba(80,140,180,0.06)');
    glow.addColorStop(1, 'rgba(60,120,160,0)');
    c.fillStyle = glow;
    c.beginPath();
    c.arc(0, r * 0.1, r * 1.85, 0, Math.PI * 2);
    c.fill();

    /* ---- 双旋翼支臂 ---- */
    var armX = r * 1.30;
    var armY = -r * 1.10;
    c.strokeStyle = 'rgba(126,146,162,0.55)';
    c.lineWidth = Math.max(2, r * 0.085);
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(-r * 0.72, -r * 0.55);
    c.lineTo(-armX, armY + r * 0.10);
    c.moveTo(r * 0.72, -r * 0.55);
    c.lineTo(armX, armY + r * 0.10);
    c.stroke();

    for (var s = -1; s <= 1; s += 2) {
      var px = s * armX;
      var py = armY;
      var tint = s < 0 ? [110, 225, 255] : [255, 170, 90];

      // 喷口光晕
      var pg = c.createRadialGradient(px, py + r * 0.10, 0, px, py + r * 0.10, r * 0.46);
      pg.addColorStop(0, 'rgba(' + tint.join(',') + ',0.42)');
      pg.addColorStop(1, 'rgba(' + tint.join(',') + ',0)');
      c.fillStyle = pg;
      c.beginPath();
      c.arc(px, py + r * 0.10, r * 0.46, 0, Math.PI * 2);
      c.fill();

      // 旋翼座
      c.fillStyle = 'rgba(26,34,42,0.98)';
      c.beginPath();
      c.ellipse(px, py, r * 0.24, r * 0.17, 0, 0, Math.PI * 2);
      c.fill();
      c.strokeStyle = 'rgba(170,196,214,0.35)';
      c.lineWidth = 1.2;
      c.stroke();

      // 旋翼：两条细叶，用纵向压扁模拟旋转
      var spin = now * 26 + t.phase + (s > 0 ? 1.1 : 0);
      c.save();
      c.translate(px, py - r * 0.06);
      c.rotate(spin);
      c.scale(1, 0.16);
      c.fillStyle = 'rgba(180,210,232,0.07)';
      c.beginPath();
      c.arc(0, 0, r * 0.52, 0, Math.PI * 2);
      c.fill();
      c.strokeStyle = 'rgba(214,234,248,0.62)';
      c.lineWidth = Math.max(1.6, r * 0.06);
      c.beginPath();
      c.arc(0, 0, r * 0.52, 0, Math.PI * 2);
      c.stroke();
      c.restore();
    }

    /* ---- 顶部横梁：把两只旋翼连成一架机，而不是四个孤立的圈 ---- */
    var beamY = -r * 1.12;
    var beam = c.createLinearGradient(0, beamY - r * 0.10, 0, beamY + r * 0.14);
    beam.addColorStop(0, 'rgba(96,112,126,0.98)');
    beam.addColorStop(0.5, 'rgba(40,50,60,0.98)');
    beam.addColorStop(1, 'rgba(16,22,28,0.99)');
    c.fillStyle = beam;
    c.beginPath();
    c.moveTo(-r * 1.26, beamY - r * 0.02);
    c.lineTo(-r * 0.92, beamY - r * 0.13);
    c.lineTo(r * 0.92, beamY - r * 0.13);
    c.lineTo(r * 1.26, beamY - r * 0.02);
    c.lineTo(r * 1.26, beamY + r * 0.12);
    c.lineTo(-r * 1.26, beamY + r * 0.12);
    c.closePath();
    c.fill();
    c.strokeStyle = 'rgba(190,214,232,0.28)';
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(-r * 1.26, beamY - r * 0.02);
    c.lineTo(r * 1.26, beamY - r * 0.02);
    c.stroke();

    /* ---- 金属机身 ---- */
    c.beginPath();
    c.moveTo(-r * 1.06, -r * 0.60);
    c.lineTo(-r * 0.70, -r * 0.86);
    c.lineTo(r * 0.70, -r * 0.86);
    c.lineTo(r * 1.06, -r * 0.60);
    c.lineTo(r * 1.22, r * 0.16);
    c.lineTo(r * 0.76, r * 0.86);
    c.lineTo(-r * 0.76, r * 0.86);
    c.lineTo(-r * 1.22, r * 0.16);
    c.closePath();

    var body = c.createLinearGradient(-r, -r * 0.9, r * 0.5, r);
    body.addColorStop(0, 'rgba(104,120,136,' + (0.97 * fly) + ')');
    body.addColorStop(0.36, 'rgba(44,55,66,0.98)');
    body.addColorStop(0.72, 'rgba(18,25,32,0.99)');
    body.addColorStop(1, 'rgba(9,13,18,0.99)');
    c.fillStyle = body;
    c.fill();

    // 机身高光与分缝
    c.strokeStyle = 'rgba(178,206,226,0.30)';
    c.lineWidth = Math.max(1.2, r * 0.035);
    c.beginPath();
    c.moveTo(-r * 0.72, -r * 0.80);
    c.lineTo(r * 0.72, -r * 0.80);
    c.stroke();
    c.strokeStyle = 'rgba(0,0,0,0.45)';
    c.lineWidth = Math.max(1, r * 0.03);
    c.beginPath();
    c.moveTo(-r * 0.94, r * 0.12);
    c.lineTo(r * 1.04, r * 0.12);
    c.stroke();

    // 侧板铆钉
    c.fillStyle = 'rgba(150,176,196,0.30)';
    for (var bi = -1; bi <= 1; bi += 2) {
      for (var bj = 0; bj < 2; bj++) {
        c.beginPath();
        c.arc(bi * r * 0.86, -r * 0.42 + bj * r * 0.34, Math.max(1, r * 0.045), 0, Math.PI * 2);
        c.fill();
      }
    }

    /* ---- 顶部红色传感灯 + 天线 ---- */
    var blink = 0.45 + 0.55 * Math.abs(Math.sin(now * 4.2 + t.phase));
    c.strokeStyle = 'rgba(150,170,186,0.55)';
    c.lineWidth = Math.max(1, r * 0.035);
    c.beginPath();
    c.moveTo(0, -r * 1.16);
    c.lineTo(0, -r * 1.34);
    c.stroke();

    c.save();
    c.shadowColor = 'rgba(255,70,60,0.95)';
    c.shadowBlur = 12 * blink;
    c.fillStyle = 'rgba(255,' + Math.round(90 + 60 * (1 - blink)) + ',80,' + (0.55 + 0.45 * blink) + ')';
    c.beginPath();
    c.arc(0, -r * 1.38, Math.max(2, r * 0.075), 0, Math.PI * 2);
    c.fill();
    c.restore();

    /* ---- 中央全息单词靶心 ---- */
    c.beginPath();
    c.arc(0, 0, r, 0, Math.PI * 2);
    c.fillStyle = 'rgba(5,11,16,0.86)';
    c.fill();

    c.save();
    c.beginPath();
    c.arc(0, 0, r * 0.92, 0, Math.PI * 2);
    c.clip();
    var tile = wordArt(t.word);
    if (tile && tile.complete) {
      c.drawImage(tile, -r * 0.92, -r * 0.92, r * 1.84, r * 1.84);
    }
    c.restore();

    // 内发光环 + 金色描边
    var ring = c.createRadialGradient(0, 0, r * 0.74, 0, 0, r * 1.02);
    ring.addColorStop(0, 'rgba(255,214,120,0)');
    ring.addColorStop(1, 'rgba(255,206,110,0.22)');
    c.fillStyle = ring;
    c.beginPath();
    c.arc(0, 0, r * 1.02, 0, Math.PI * 2);
    c.fill();

    c.strokeStyle = 'rgba(255,214,120,0.92)';
    c.lineWidth = Math.max(2, r * 0.065);
    c.beginPath();
    c.arc(0, 0, r, 0, Math.PI * 2);
    c.stroke();

    c.strokeStyle = 'rgba(255,214,120,0.22)';
    c.lineWidth = Math.max(3, r * 0.12);
    c.beginPath();
    c.arc(0, 0, r * 1.10, 0, Math.PI * 2);
    c.stroke();

    c.restore();

    /* ---- 世界坐标叠加：悬赏 / 透视 / 蓄力 / 护盾 ---- */
    if (!t.dead) this.drawTargetOverlays(c, t, x, y, r, now, y + r * 1.40);
  };

  Gunfight.prototype.drawTargetOverlays = function (c, t, x, y, r, now, tagY) {
    // 悬赏：红色脉冲准星
    if (t.word && isBounty(t.word.id)) {
      var bp = 0.66 + 0.34 * Math.abs(Math.sin(now * 5.8));
      var bx = x, by = (tagY == null ? y + r * 1.40 : tagY);
      c.save();
      c.globalAlpha = bp;
      c.shadowColor = 'rgba(248,80,80,0.95)';
      c.shadowBlur = 12;
      c.strokeStyle = 'rgba(255,110,110,0.95)';
      c.lineWidth = 2.2;
      c.beginPath(); c.arc(bx, by, r * 0.34, 0, Math.PI * 2); c.stroke();
      c.beginPath();
      c.moveTo(bx - r * 0.44, by); c.lineTo(bx - r * 0.22, by);
      c.moveTo(bx + r * 0.22, by); c.lineTo(bx + r * 0.44, by);
      c.moveTo(bx, by - r * 0.44); c.lineTo(bx, by - r * 0.22);
      c.moveTo(bx, by + r * 0.22); c.lineTo(bx, by + r * 0.44);
      c.stroke();
      c.shadowBlur = 4;
      c.font = '900 ' + Math.round(r * 0.34) + 'px "Trebuchet MS", sans-serif';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillStyle = 'rgba(255,228,228,0.98)';
      c.strokeStyle = 'rgba(90,10,10,0.8)';
      c.lineWidth = 3;
      c.strokeText('悬赏', bx, by + r * 0.56);
      c.fillText('悬赏', bx, by + r * 0.56);
      c.restore();
    }

    // 透视卡：旋转金色雷达锁定框
    if (this.thermalOn && this.ask && t.word.id === this.ask.id) {
      c.save();
      c.globalAlpha = 0.72 + 0.28 * Math.abs(Math.sin(now * 5.4));
      c.strokeStyle = 'rgba(255,214,120,0.95)';
      c.lineWidth = 2.6;
      c.shadowColor = 'rgba(255,196,90,0.95)';
      c.shadowBlur = 14;
      c.setLineDash([r * 0.46, r * 0.30]);
      c.lineDashOffset = -now * r * 2.4;
      c.beginPath(); c.arc(x, y, r * 1.46, 0, Math.PI * 2); c.stroke();
      c.setLineDash([]);
      c.lineWidth = 4;
      for (var q = 0; q < 4; q++) {
        var qa = q * Math.PI / 2 + Math.PI / 4 + now * 0.6;
        c.beginPath(); c.arc(x, y, r * 1.62, qa - 0.22, qa + 0.22); c.stroke();
      }
      c.restore();
    }

    // 后半段倒计时：红色蓄力弧收缩 + 红点闪烁
    var total = 7 + this.timeBonus;
    var frac = this.timeLeft / total;
    if (this.waveActive && frac < 0.45) {
      var charge = clamp(1 - frac / 0.45, 0, 1);
      var rad = r * (1.62 - 0.40 * charge);
      var pulse = 0.35 + 0.55 * Math.abs(Math.sin(now * (6 + 10 * charge)));

      c.save();
      c.globalAlpha = pulse;
      c.strokeStyle = 'rgba(255,68,58,0.92)';
      c.lineWidth = Math.max(1.6, r * 0.045);
      c.shadowColor = 'rgba(255,60,50,0.9)';
      c.shadowBlur = 10;
      c.beginPath();
      c.arc(x, y, rad, -Math.PI * 0.72, -Math.PI * 0.10);
      c.stroke();
      c.beginPath();
      c.arc(x, y, rad, Math.PI * 0.28, Math.PI * 0.90);
      c.stroke();

      c.fillStyle = 'rgba(255,90,80,0.95)';
      c.beginPath();
      c.arc(x + Math.cos(-Math.PI * 0.10) * rad, y + Math.sin(-Math.PI * 0.10) * rad, Math.max(1.6, r * 0.06), 0, Math.PI * 2);
      c.fill();
      c.beginPath();
      c.arc(x + Math.cos(Math.PI * 0.90) * rad, y + Math.sin(Math.PI * 0.90) * rad, Math.max(1.6, r * 0.06), 0, Math.PI * 2);
      c.fill();
      c.restore();
    }

    // 精英护盾：两段蓝弧
    if (this.elite && this.hp > 1) {
      c.save();
      c.strokeStyle = 'rgba(96,190,255,0.85)';
      c.lineWidth = Math.max(2, r * 0.055);
      c.beginPath(); c.arc(x, y, r * 1.26, -0.9, 0.9); c.stroke();
      c.beginPath(); c.arc(x, y, r * 1.26, Math.PI - 0.9, Math.PI + 0.9); c.stroke();
      c.restore();
    }
  };

  /* 吃鸡方向罗盘：极克制的刻度条，随准星左右偏移微移 */
  Gunfight.prototype.drawCompass = function (c, W, now) {
    var w = Math.min(W * 0.56, 430);
    var h = 18;
    var x0 = (W - w) / 2;
    var y0 = 40;

    c.save();
    var bg = c.createLinearGradient(x0, y0, x0 + w, y0);
    bg.addColorStop(0, 'rgba(6,12,18,0)');
    bg.addColorStop(0.18, 'rgba(6,12,18,0.34)');
    bg.addColorStop(0.82, 'rgba(6,12,18,0.34)');
    bg.addColorStop(1, 'rgba(6,12,18,0)');
    c.fillStyle = bg;
    c.fillRect(x0, y0, w, h);

    c.strokeStyle = 'rgba(255,255,255,0.10)';
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(x0 + w * 0.06, y0 + h);
    c.lineTo(x0 + w * 0.94, y0 + h);
    c.stroke();

    var heading = ((this.heading % 360) + 360) % 360;
    var pxPerDeg = w / 120;
    var cx = W / 2;
    var base = Math.round(heading / 15) * 15;      // 刻度取整，避免浮点数字糊成一串

    c.textAlign = 'center';
    c.textBaseline = 'middle';

    for (var d = -60; d <= 60; d += 15) {
      var deg = ((base + d) % 360 + 360) % 360;
      var tx = cx + ((base + d) - heading) * pxPerDeg;
      if (tx < x0 + w * 0.05 || tx > x0 + w * 0.95) continue;

      var major = (Math.abs(deg - 0) < 1 || Math.abs(deg - 90) < 1 || Math.abs(deg - 180) < 1 || Math.abs(deg - 270) < 1);
      c.strokeStyle = major ? 'rgba(255,214,120,0.55)' : 'rgba(220,235,245,0.28)';
      c.lineWidth = major ? 1.6 : 1;
      c.beginPath();
      c.moveTo(tx, y0 + h - (major ? 8 : 5));
      c.lineTo(tx, y0 + h - 1);
      c.stroke();

      var label = deg === 0 ? 'N' : (deg === 90 ? 'E' : (deg === 180 ? 'S' : (deg === 270 ? 'W' : String(deg))));
      c.font = (major ? '800 9.5px' : '700 8.5px') + ' "Trebuchet MS", sans-serif';
      c.fillStyle = major ? 'rgba(255,214,120,0.92)' : 'rgba(214,232,244,0.66)';
      c.fillText(label, tx, y0 + h - 12);
    }

    // 中央倒三角
    c.beginPath();
    c.moveTo(cx - 5, y0 + 1);
    c.lineTo(cx + 5, y0 + 1);
    c.lineTo(cx, y0 + 7);
    c.closePath();
    c.fillStyle = 'rgba(255,214,120,0.92)';
    c.fill();

    c.restore();
  };

  /* 动态追踪准星：点击瞬间滑到目标，收缩变红 */
  Gunfight.prototype.drawCrosshair = function (c, W, H, now) {
    var a = this.aim;
    var lock = this.lockT > 0;
    var gap = 6 + this.recoil * 7 - (lock ? 2 : 0);
    var len = 9;
    var col = lock ? 'rgba(255,86,72,0.95)' : 'rgba(228,244,252,0.52)';

    c.save();
    c.translate(a.x, a.y);
    c.strokeStyle = col;
    c.lineWidth = lock ? 1.8 : 1.2;
    c.shadowColor = lock ? 'rgba(255,70,60,0.8)' : 'rgba(0,0,0,0.6)';
    c.shadowBlur = lock ? 8 : 3;

    c.beginPath();
    c.moveTo(-gap - len, 0); c.lineTo(-gap, 0);
    c.moveTo(gap, 0); c.lineTo(gap + len, 0);
    c.moveTo(0, -gap - len); c.lineTo(0, -gap);
    c.moveTo(0, gap); c.lineTo(0, gap + len);
    c.stroke();

    c.fillStyle = col;
    c.beginPath();
    c.arc(0, 0, 1.2, 0, Math.PI * 2);
    c.fill();

    if (lock) {
      c.globalAlpha = 0.55;
      c.lineWidth = 1;
      c.beginPath();
      c.arc(0, 0, gap + len * 0.9, 0, Math.PI * 2);
      c.stroke();
    }
    c.restore();
    void now;
  };

  Gunfight.prototype.drawFx = function (c) {
    var i, o;

    // 曳光弹：起点淡、终点亮的渐变
    for (i = 0; i < this.tracers.length; i++) {
      o = this.tracers[i];
      var k = 1 - o.t / 0.09;
      if (k <= 0) continue;
      var tg = c.createLinearGradient(o.x1, o.y1, o.x2, o.y2);
      tg.addColorStop(0, 'rgba(255,255,255,0.10)');
      tg.addColorStop(0.45, o.col || 'rgba(255,206,120,0.55)');
      tg.addColorStop(1, 'rgba(255,255,255,0.95)');
      c.save();
      c.globalAlpha = Math.max(0, k);
      c.strokeStyle = tg;
      c.lineWidth = 2.4;
      c.shadowColor = o.col || 'rgba(255,180,80,0.9)';
      c.shadowBlur = 14;
      c.beginPath();
      c.moveTo(o.x1, o.y1);
      c.lineTo(o.x2, o.y2);
      c.stroke();
      c.restore();
    }

    // 击毁爆闪：一圈快速扩张的橙白光环
    for (i = 0; i < this.blasts.length; i++) {
      o = this.blasts[i];
      var bp = o.t / 0.28;
      var ba = 1 - bp;
      var br = o.r * (0.5 + bp * 1.6);
      c.save();
      c.globalAlpha = ba * 0.9;
      var bg2 = c.createRadialGradient(o.x, o.y, 0, o.x, o.y, br);
      bg2.addColorStop(0, 'rgba(255,240,190,0.85)');
      bg2.addColorStop(0.55, 'rgba(255,170,70,0.35)');
      bg2.addColorStop(1, 'rgba(255,120,30,0)');
      c.fillStyle = bg2;
      c.beginPath();
      c.arc(o.x, o.y, br, 0, Math.PI * 2);
      c.fill();
      c.strokeStyle = 'rgba(255,226,150,' + (ba * 0.8) + ')';
      c.lineWidth = 2;
      c.beginPath();
      c.arc(o.x, o.y, br * 0.92, 0, Math.PI * 2);
      c.stroke();
      c.restore();
    }

    // 抛壳：亮铜色弹壳，受重力抛物线
    for (i = 0; i < this.shells.length; i++) {
      o = this.shells[i];
      c.save();
      c.translate(o.x, o.y);
      c.rotate(o.rot);
      var sh = c.createLinearGradient(-4, -2, 4, 2);
      sh.addColorStop(0, 'rgba(255,226,150,0.95)');
      sh.addColorStop(0.5, 'rgba(206,150,66,0.95)');
      sh.addColorStop(1, 'rgba(120,80,30,0.95)');
      c.fillStyle = sh;
      c.fillRect(-4, -2, 8, 4);
      c.fillStyle = 'rgba(255,244,200,0.8)';
      c.fillRect(-4, -2, 8, 1);
      c.restore();
    }

    // 命中标记：暗底 + 金色外 ✕ + 红色内 ✕ + 外扩环
    for (i = 0; i < this.marks.length; i++) {
      o = this.marks[i];
      var p = o.t / 0.24;
      var al = Math.max(0, 1 - p);
      c.save();
      c.globalAlpha = al;
      c.translate(o.x, o.y);
      var s2 = 12 + p * 10;

      // 暗底：压住高亮贴图，✕ 才看得见
      var dg = c.createRadialGradient(0, 0, 0, 0, 0, s2 * 1.9);
      dg.addColorStop(0, 'rgba(0,0,0,0.55)');
      dg.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = dg;
      c.beginPath();
      c.arc(0, 0, s2 * 1.9, 0, Math.PI * 2);
      c.fill();

      if (o.good) {
        c.strokeStyle = 'rgba(255,214,120,0.98)';
        c.shadowColor = 'rgba(255,190,70,0.95)';
      } else {
        c.strokeStyle = 'rgba(255,90,70,0.98)';
        c.shadowColor = 'rgba(255,60,40,0.95)';
      }
      c.shadowBlur = 0;
      c.strokeStyle = 'rgba(0,0,0,0.72)';
      c.lineWidth = 8;
      c.lineCap = 'round';
      c.beginPath();
      c.moveTo(-s2, -s2); c.lineTo(s2, s2);
      c.moveTo(s2, -s2); c.lineTo(-s2, s2);
      c.stroke();

      if (o.good) {
        c.strokeStyle = 'rgba(255,214,120,0.98)';
        c.shadowColor = 'rgba(255,190,70,0.95)';
      }
      c.shadowBlur = 14;
      c.lineWidth = 4.6;
      c.beginPath();
      c.moveTo(-s2, -s2); c.lineTo(s2, s2);
      c.moveTo(s2, -s2); c.lineTo(-s2, s2);
      c.stroke();

      c.shadowBlur = 0;
      c.strokeStyle = o.good ? 'rgba(255,86,64,0.98)' : 'rgba(255,240,230,0.95)';
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(-s2 * 0.64, -s2 * 0.64); c.lineTo(s2 * 0.64, s2 * 0.64);
      c.moveTo(s2 * 0.64, -s2 * 0.64); c.lineTo(-s2 * 0.64, s2 * 0.64);
      c.stroke();

      if (o.good) {
        c.globalAlpha = al * 0.6;
        c.strokeStyle = 'rgba(255,220,140,0.9)';
        c.lineWidth = 1.8;
        c.beginPath();
        c.arc(0, 0, 14 + p * 26, 0, Math.PI * 2);
        c.stroke();
      }
      c.restore();
    }

    // 冰晶碎片
    for (i = 0; i < this.shards.length; i++) {
      o = this.shards[i];
      var sk = 1 - o.t / 0.7;
      if (sk <= 0) continue;
      c.save();
      c.globalAlpha = Math.max(0, sk);
      c.translate(o.x, o.y);
      c.rotate(o.rot);
      c.fillStyle = 'rgba(186,240,255,0.92)';
      c.shadowColor = 'rgba(120,220,255,0.9)';
      c.shadowBlur = 8;
      c.beginPath();
      c.moveTo(0, -6); c.lineTo(4, 2); c.lineTo(0, 7); c.lineTo(-4, 2);
      c.closePath();
      c.fill();
      c.restore();
    }

    // 金属火花
    for (i = 0; i < this.sparks.length; i++) {
      o = this.sparks[i];
      var kk = 1 - o.t / (o.life || 0.5);
      if (kk <= 0) continue;
      c.save();
      c.globalAlpha = Math.max(0, kk);
      c.fillStyle = 'rgba(255,' + Math.round(200 + 50 * kk) + ',120,0.95)';
      c.shadowColor = 'rgba(255,170,60,0.9)';
      c.shadowBlur = 8;
      c.beginPath();
      c.arc(o.x, o.y, Math.max(1, 2.4 * kk + 1), 0, Math.PI * 2);
      c.fill();
      c.restore();
    }

    // 黑烟
    for (i = 0; i < this.smoke.length; i++) {
      o = this.smoke[i];
      var sm = 1 - o.t / (o.life || 0.9);
      if (sm <= 0) continue;
      var rr = (o.r0 || 6) + (1 - sm) * 26;
      var sg = c.createRadialGradient(o.x, o.y, 0, o.x, o.y, rr);
      sg.addColorStop(0, 'rgba(78,86,94,' + (0.52 * sm) + ')');
      sg.addColorStop(1, 'rgba(40,46,52,0)');
      c.fillStyle = sg;
      c.beginPath();
      c.arc(o.x, o.y, rr, 0, Math.PI * 2);
      c.fill();
    }

    for (i = 0; i < this.floats.length; i++) {
      o = this.floats[i];
      var q = o.t / 0.9;
      c.save();
      c.globalAlpha = Math.max(0, 1 - q);
      c.font = '900 15px "Trebuchet MS", sans-serif';
      c.textAlign = 'center';
      c.fillStyle = '#ffd479';
      c.strokeStyle = 'rgba(0,0,0,0.65)';
      c.lineWidth = 3;
      c.strokeText(o.text, o.x, o.y - 26 - q * 34);
      c.fillText(o.text, o.x, o.y - 26 - q * 34);
      c.restore();
    }
  };

  /* 枪械涂装：影响枪身、枪口焰与曳光弹颜色 */
  var GUN_PALETTES = {
    gun_gold: {
      hi: 'rgba(214,172,92,0.98)', mid: 'rgba(112,78,30,0.98)', lo: 'rgba(42,28,10,0.99)',
      edge: 'rgba(255,226,158,0.55)', flash: [255, 198, 90], tracer: 'rgba(255,206,110,0.95)',
      accent: 'rgba(240,182,72,0.50)'
    },
    gun_frost: {
      hi: 'rgba(208,246,255,0.98)', mid: 'rgba(46,96,130,0.98)', lo: 'rgba(9,30,46,0.99)',
      edge: 'rgba(158,234,255,0.66)', flash: [140, 224, 255], tracer: 'rgba(120,220,255,0.95)',
      accent: 'rgba(120,220,255,0.55)'
    },
    '': {
      hi: 'rgba(74,86,98,0.98)', mid: 'rgba(28,36,44,0.98)', lo: 'rgba(9,13,18,0.99)',
      edge: 'rgba(186,214,234,0.34)', flash: [255, 180, 70], tracer: 'rgba(255,206,120,0.95)',
      accent: 'rgba(150,190,215,0.30)'
    }
  };

  Gunfight.prototype.palette = function () {
    return GUN_PALETTES[this.skin] || GUN_PALETTES[''];
  };

  /* 枪口与抛壳口的世界坐标：开火特效要从严丝合缝的枪口出发。
     新枪模以「枪口」为旋转锚点：图片左上端枪口正好压在 (mx,my)，
     后坐力/呼吸摆动只绕这个点轻转，枪口焰与曳光起点因此天然对齐。 */
  var GUN_ART = {
    '':       { name: 'gun_default', mzx: 21,  mzy: 26, ejx: 445,  ejy: 333, w: 995,  h: 736 },
    gun_gold: { name: 'gun_gold',    mzx: 26,  mzy: 53, ejx: 480,  ejy: 389, w: 1120, h: 757 },
    gun_frost:{ name: 'gun_frost',   mzx: 45,  mzy: 80, ejx: 1087, ejy: 342, w: 1607, h: 745 }
  };

  Gunfight.prototype.gunArt = function () {
    var g = GUN_ART[this.skin] || GUN_ART[''];
    var im = art(g.name);
    return im ? { meta: g, img: im } : null;
  };

  Gunfight.prototype.gunFrame = function (W, H, now) {
    var land = W > H;
    var swayX = Math.sin(now * 1.15) * 2.4;
    var swayY = Math.cos(now * 0.92) * 1.8;
    var rec = this.recoil;

    // 矢量兜底锚点（原逻辑，一点不动）
    var L = Math.min(W * (land ? 0.55 : 0.54), H * 0.62);
    var ax = W * (land ? 0.80 : 0.72) + swayX + rec * 8;
    var ay = H * 0.94 + swayY + rec * 12;
    var rot = 0.36 + (0.5 - this.gunX) * 0.10 + rec * 0.105;

    // 图片枪模：按屏幕高度定尺寸，枪口钉在左下偏中的第一人称位置
    var g = GUN_ART[this.skin] || GUN_ART[''];
    var im = art(g.name);
    var k = 0, mx = 0, my = 0;
    if (im) {
      var shortLand = land && H < 380;
      var th = H * (land ? (shortLand ? 0.72 : 0.78) : 0.62) *
               (this.skin === 'gun_frost' ? 0.80 : 1);
      k = th / g.h;
      mx = W * (land ? 0.29 : 0.13) + swayX + rec * 3;
      my = H * (land ? (shortLand ? 0.72 : 0.67) : 0.63) + swayY + rec * 9;
    }
    return {
      ax: ax, ay: ay, rot: rot, L: L, rec: rec,
      mx: mx, my: my, k: k,
      arot: (0.5 - this.gunX) * 0.055 + rec * 0.020,
      meta: im ? g : null, img: im
    };
  };

  Gunfight.prototype.muzzlePos = function () {
    var f = this.gunFrame(this.W, this.H, performance.now() / 1000);
    if (f.meta && f.k) return { x: f.mx, y: f.my, rot: f.arot, L: f.L };
    var lx = -f.L * 0.94, ly = -4;
    return {
      x: f.ax + Math.cos(f.rot) * lx - Math.sin(f.rot) * ly,
      y: f.ay + Math.sin(f.rot) * lx + Math.cos(f.rot) * ly,
      rot: f.rot, L: f.L
    };
  };

  /* 抛壳点：新枪模取真实抛壳窗位置，兜底仍用枪口右上一点 */
  Gunfight.prototype.shellPos = function () {
    var f = this.gunFrame(this.W, this.H, performance.now() / 1000);
    if (f.meta && f.k) {
      var g = f.meta;
      var ex = (g.ejx - g.mzx) * f.k;
      var ey = (g.ejy - g.mzy) * f.k;
      return {
        x: f.mx + Math.cos(f.arot) * ex - Math.sin(f.arot) * ey,
        y: f.my + Math.sin(f.arot) * ex + Math.cos(f.arot) * ey
      };
    }
    var m = this.muzzlePos();
    return { x: m.x + 6, y: m.y - 2 };
  };

  /* 枪口星芒：局部原点已经是枪口，两套绘制共用 */
  function muzzleStar(c, pal, fv) {
    c.save();
    c.globalAlpha = Math.max(0, fv);
    var gg = c.createRadialGradient(0, 0, 0, 0, 0, 76 * fv + 14);
    gg.addColorStop(0, 'rgba(255,255,255,0.98)');
    gg.addColorStop(0.28, 'rgba(' + pal.flash.join(',') + ',0.92)');
    gg.addColorStop(1, 'rgba(' + pal.flash.join(',') + ',0)');
    c.fillStyle = gg;
    c.beginPath(); c.arc(0, 0, 76 * fv + 14, 0, Math.PI * 2); c.fill();

    c.strokeStyle = 'rgba(255,244,206,' + (0.92 * fv) + ')';
    c.lineCap = 'round';
    for (var pk = 0; pk < 7; pk++) {
      var ang = pk * Math.PI * 2 / 7 + fv * 0.5;
      var len = (18 + 34 * (1 - fv)) * fv + 8;
      c.lineWidth = pk % 2 ? 1.6 : 3.2;
      c.beginPath();
      c.moveTo(0, 0);
      c.lineTo(Math.cos(ang) * len, Math.sin(ang) * len * 0.72);
      c.stroke();
    }
    c.restore();
  }

  Gunfight.prototype.drawGun = function (c, W, H, now) {
    var f = this.gunFrame(W, H, now);
    if (!f.meta) { this.drawGunVector(c, W, H, now); return; }

    var g = f.meta;
    var k = f.k;
    var pal = this.palette();

    c.save();
    c.translate(f.mx, f.my);
    c.rotate(f.arot);

    c.drawImage(f.img, -g.mzx * k, -g.mzy * k, g.w * k, g.h * k);

    if (this.flash > 0) muzzleStar(c, pal, this.flash);
    c.restore();
  };

  Gunfight.prototype.drawGunVector = function (c, W, H, now) {
    var pal = this.palette();
    var f = this.gunFrame(W, H, now);
    var L = f.L;

    c.save();
    c.translate(f.ax, f.ay);
    c.rotate(f.rot);

    // 枪身投影
    c.save();
    c.translate(6, 10);
    c.globalAlpha = 0.4;
    c.fillStyle = 'rgba(0,0,0,0.75)';
    c.fillRect(-L * 0.62, -10, L * 0.62, 26);
    c.restore();

    // 枪管
    var bar = c.createLinearGradient(0, -9, 0, 9);
    bar.addColorStop(0, pal.hi);
    bar.addColorStop(0.42, pal.mid);
    bar.addColorStop(1, pal.lo);
    c.fillStyle = bar;
    c.beginPath();
    c.moveTo(-L, -7);
    c.lineTo(-L * 0.50, -10);
    c.lineTo(-L * 0.50, 10);
    c.lineTo(-L, 7);
    c.closePath();
    c.fill();

    // 消焰器：三道泄气槽
    c.fillStyle = 'rgba(10,14,19,0.99)';
    c.beginPath();
    c.moveTo(-L * 1.06, -8);
    c.lineTo(-L * 0.99, -9);
    c.lineTo(-L * 0.99, 9);
    c.lineTo(-L * 1.06, 8);
    c.closePath();
    c.fill();
    c.strokeStyle = 'rgba(150,176,196,0.35)';
    c.lineWidth = 1;
    for (var mz = 0; mz < 3; mz++) {
      c.beginPath();
      c.moveTo(-L * 1.045, -6 + mz * 5);
      c.lineTo(-L * 0.995, -6 + mz * 5);
      c.stroke();
    }

    // 护木 + 皮卡汀尼导轨刻度
    c.fillStyle = 'rgba(16,22,29,0.99)';
    c.beginPath();
    c.moveTo(-L * 0.72, -13);
    c.lineTo(-L * 0.46, -13);
    c.lineTo(-L * 0.46, 15);
    c.lineTo(-L * 0.72, 15);
    c.closePath();
    c.fill();

    c.strokeStyle = pal.accent;
    c.lineWidth = 1.1;
    for (var ri = 0; ri < 7; ri++) {
      var rx = -L * 0.70 + ri * (L * 0.033);
      c.beginPath();
      c.moveTo(rx, -16);
      c.lineTo(rx, -13);
      c.stroke();
    }

    // 机匣：上沿略斜，做出受光面
    c.fillStyle = 'rgba(11,16,22,0.99)';
    c.beginPath();
    c.moveTo(-L * 0.50, -19);
    c.lineTo(-L * 0.10, -23);
    c.lineTo(-L * 0.04, 20);
    c.lineTo(-L * 0.47, 23);
    c.closePath();
    c.fill();

    // 顶部导轨
    c.fillStyle = 'rgba(38,48,58,0.98)';
    c.beginPath();
    c.moveTo(-L * 0.52, -24);
    c.lineTo(-L * 0.08, -28);
    c.lineTo(-L * 0.08, -23);
    c.lineTo(-L * 0.52, -19);
    c.closePath();
    c.fill();
    c.strokeStyle = pal.edge;
    c.lineWidth = 1;
    for (var tz = 0; tz < 8; tz++) {
      var tx2 = -L * 0.50 + tz * (L * 0.052);
      c.beginPath();
      c.moveTo(tx2, -23.4 + tz * 0.6);
      c.lineTo(tx2, -19.6 + tz * 0.6);
      c.stroke();
    }

    // 机匣高光与内阴影
    c.strokeStyle = pal.edge;
    c.lineWidth = 1.4;
    c.beginPath();
    c.moveTo(-L * 0.46, -17);
    c.lineTo(-L * 0.12, -20);
    c.stroke();
    c.strokeStyle = 'rgba(0,0,0,0.55)';
    c.beginPath();
    c.moveTo(-L * 0.44, 19);
    c.lineTo(-L * 0.06, 16);
    c.stroke();

    // 抛壳窗
    c.fillStyle = 'rgba(4,7,10,0.98)';
    c.beginPath();
    c.moveTo(-L * 0.36, -8);
    c.lineTo(-L * 0.22, -9);
    c.lineTo(-L * 0.20, 0);
    c.lineTo(-L * 0.34, 1);
    c.closePath();
    c.fill();
    c.strokeStyle = 'rgba(120,145,165,0.35)';
    c.lineWidth = 1;
    c.stroke();

    // 红点瞄具：外框 + 镜片
    c.fillStyle = 'rgba(14,20,27,0.99)';
    c.fillRect(-L * 0.42, -40, L * 0.22, 7);
    c.fillRect(-L * 0.42, -40, 6, 18);
    c.fillRect(-L * 0.26, -40, 6, 18);
    c.fillStyle = 'rgba(60,120,150,0.18)';
    c.fillRect(-L * 0.40, -34, L * 0.19, 12);
    c.fillStyle = 'rgba(255,80,70,0.9)';
    c.beginPath();
    c.arc(-L * 0.31, -28, 2.2, 0, Math.PI * 2);
    c.fill();

    // 弹匣
    c.beginPath();
    c.moveTo(-L * 0.30, 21);
    c.lineTo(-L * 0.16, 23);
    c.lineTo(-L * 0.12, 58);
    c.lineTo(-L * 0.29, 56);
    c.closePath();
    c.fillStyle = 'rgba(14,20,27,0.99)';
    c.fill();
    c.strokeStyle = pal.accent;
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(-L * 0.265, 24);
    c.lineTo(-L * 0.135, 26);
    c.stroke();

    // 握把
    c.beginPath();
    c.moveTo(-L * 0.09, 19);
    c.lineTo(0, 22);
    c.lineTo(-L * 0.04, 56);
    c.lineTo(-L * 0.15, 52);
    c.closePath();
    c.fillStyle = 'rgba(18,25,33,0.99)';
    c.fill();
    c.strokeStyle = 'rgba(120,145,165,0.22)';
    c.lineWidth = 1;
    for (var gi = 0; gi < 3; gi++) {
      c.beginPath();
      c.moveTo(-L * 0.115, 26 + gi * 5);
      c.lineTo(-L * 0.025, 28 + gi * 5);
      c.stroke();
    }

    // 枪托
    c.fillStyle = 'rgba(15,21,28,0.99)';
    c.beginPath();
    c.moveTo(0, -10);
    c.lineTo(L * 0.16, -6);
    c.lineTo(L * 0.16, 20);
    c.lineTo(0, 20);
    c.closePath();
    c.fill();
    c.strokeStyle = pal.edge;
    c.lineWidth = 1.2;
    c.beginPath();
    c.moveTo(0, -10);
    c.lineTo(L * 0.16, -6);
    c.stroke();

    // 寒霜：导轨与机匣上挂一层冷光；黄金：拉丝高光
    if (this.skin === 'gun_frost') {
      c.globalAlpha = 0.5;
      c.strokeStyle = 'rgba(150,232,255,0.55)';
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(-L * 0.70, -18);
      c.lineTo(-L * 0.12, -22);
      c.stroke();
      c.globalAlpha = 0.30;
      c.fillStyle = 'rgba(120,210,255,0.35)';
      c.beginPath();
      c.arc(-L * 0.30, 34, 18, 0, Math.PI * 2);
      c.fill();
      c.globalAlpha = 1;
    } else if (this.skin === 'gun_gold') {
      c.globalAlpha = 0.35;
      c.strokeStyle = 'rgba(255,236,180,0.75)';
      c.lineWidth = 1;
      for (var brush = 0; brush < 4; brush++) {
        c.beginPath();
        c.moveTo(-L * 0.44, -14 + brush * 8);
        c.lineTo(-L * 0.12, -16 + brush * 8);
        c.stroke();
      }
      c.globalAlpha = 1;
    }

    // 寒霜/黄金：枪管下沿补一条冷/暖光，暗背景下也读得出枪形
    c.globalAlpha = 0.55;
    c.strokeStyle = this.skin === 'gun_frost'
      ? 'rgba(150,232,255,0.75)'
      : (this.skin === 'gun_gold' ? 'rgba(255,206,120,0.6)' : 'rgba(170,200,220,0.22)');
    c.lineWidth = 1.4;
    c.beginPath();
    c.moveTo(-L * 0.96, 7);
    c.lineTo(-L * 0.52, 10);
    c.stroke();
    c.globalAlpha = 1;

    // 枪口火光：多瓣星芒（与图片枪模共用同一套）
    if (this.flash > 0) {
      c.save();
      c.translate(-L * 1.06, -4);
      muzzleStar(c, pal, this.flash);
      c.restore();
    }
    c.restore();
  };

  Gunfight.prototype.drawVignette = function (c, W, H) {
    // 常驻四角压暗，把注意力收在画面中央
    var base = c.createRadialGradient(W / 2, H * 0.48, Math.min(W, H) * 0.34, W / 2, H * 0.48, Math.max(W, H) * 0.80);
    base.addColorStop(0, 'rgba(0,0,0,0)');
    base.addColorStop(1, 'rgba(0,0,0,0.42)');
    c.fillStyle = base;
    c.fillRect(0, 0, W, H);

    // 打错/超时：暗红战术血雾
    if (this.bloodFlash > 0) {
      var b = this.bloodFlash;
      var g = c.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.24, W / 2, H / 2, Math.max(W, H) * 0.74);
      g.addColorStop(0, 'rgba(150,20,16,0)');
      g.addColorStop(0.62, 'rgba(150,20,16,' + (0.34 * b) + ')');
      g.addColorStop(1, 'rgba(210,32,24,' + (0.62 * b) + ')');
      c.fillStyle = g;
      c.fillRect(0, 0, W, H);
    }

    // 受击横纹，模拟镜头被打偏
    if (this.bloodFlash > 0.4) {
      c.save();
      c.globalAlpha = (this.bloodFlash - 0.4) * 0.5;
      c.fillStyle = 'rgba(255,60,50,0.35)';
      for (var y = 0; y < H; y += 6) c.fillRect(0, y, W, 1);
      c.restore();
    }
  };

  Gunfight.prototype.updateHud = function () {
    var w = $('gf-wave');
    if (!w) return;
    w.textContent = Math.min(this.wave === 0 ? 1 : this.wave, this.totalWaves) + '/' + this.totalWaves;
    var co = $('gf-coins');
    if (co) co.textContent = this.coins;
    var cb = $('gf-combo');
    if (cb) cb.textContent = Math.max(1, this.combo);
    var ar = $('gf-armor');
    if (ar) {
      if (ar.children.length !== this.maxArmor) {
        ar.innerHTML = '';
        for (var n = 0; n < this.maxArmor; n++) ar.appendChild(document.createElement('i'));
      }
      var dots = ar.getElementsByTagName('i');
      for (var i = 0; i < dots.length; i++) {
        dots[i].className = i < this.armor ? '' : 'off';
      }
    }
    var mag = $('gf-mag');
    var txt = $('gf-ammo-text');
    if (mag) {
      var s = '';
      for (var k = 0; k < this.magSize; k++) s += k < this.ammo ? '●' : '○';
      mag.textContent = s;
    }
    if (txt) txt.textContent = this.ammo + '/' + this.magSize;
  };

  /* ================================================================ 开镜点射 */

  /* ================================================================ 开镜：第一人称 4x 光学倍镜
   * 整块由 canvas 渲染：镜筒暗角、带刻度准星、掩体后探身的机器人、
   * 准星吸附锁定、开火曳光弹与命中顿帧。答题流程（轮次/金币/答错提示）与原版一致。 */

  function ScopeStage(level, onDone) {
    this.level = level;
    this.cfg = level.scope;
    this.onDone = onDone;
    this.canvas = $('scope-canvas');
    this.ctx = this.canvas.getContext('2d');
    this.raf = null;
    this.lastTs = 0;
    this.t = 0;

    this.idx = 0;
    this.wrong = 0;
    this.locked = false;
    this.bots = [];
    this.aim = { x: 0, y: 0 };
    this.tpos = { x: 0, y: 0 };
    this.snap = -1;
    this.flash = 0;
    this.shake = 0;
    this.hitstop = 0;
    this.tracer = null;
    this.parts = [];
    this.dead = false;
    this.zoomed = 0;

    var order = shuffle(level.words);
    this.roundWords = [];
    for (var i = 0; i < this.cfg.rounds; i++) this.roundWords.push(order[i % order.length]);

    /* 回合计划：默认每波一个单词；cfg.mix 里标了 cloze 的波次改成「电台完形」。
       S2 第 7 关 = 2 波单词 + 2 波完形。 */
    var mix = this.cfg.mix || [];
    var phrases = level.phrases || [];
    var clozeN = 0;
    this.plan = [];
    for (var ri = 0; ri < this.cfg.rounds; ri++) {
      if (mix[ri] === 'cloze' && phrases.length) {
        this.plan.push({ type: 'cloze', phrase: phrases[clozeN++ % phrases.length] });
      } else {
        this.plan.push({ type: 'word', word: this.roundWords[ri] });
      }
    }

    this.resize();
    var self = this;
    window.addEventListener('resize', function () { if (!self.dead) self.resize(); });
    this.bindInput();
  }

  ScopeStage.prototype.resize = function () {
    var rect = this.canvas.parentElement.getBoundingClientRect();
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.W = Math.max(280, Math.round(rect.width));
    this.H = Math.max(260, Math.round(rect.height));
    this.canvas.width = this.W * dpr;
    this.canvas.height = this.H * dpr;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.cx = this.W / 2;
    this.cy = this.H / 2;
    // 横屏按「短边 84%」定直径（镜片不会被上下裁掉），竖屏保持原来的比例
    this.landscape = isLandscape();
    this.radius = this.landscape
      ? Math.min(this.W, this.H) * 0.42
      : Math.min(this.W * 0.45, this.H * 0.40);
    if (!this.aim.x) {
      this.aim.x = this.cx; this.aim.y = this.cy;
      this.tpos.x = this.cx; this.tpos.y = this.cy;
    }
  };

  ScopeStage.prototype.bindInput = function () {
    var self = this;
    var downX = 0, downY = 0, isDown = false;

    this.canvas.addEventListener('pointerdown', function (e) {
      var r = self.canvas.getBoundingClientRect();
      downX = e.clientX; downY = e.clientY; isDown = true;
      self.tpos.x = e.clientX - r.left;
      self.tpos.y = e.clientY - r.top;
    });

    this.canvas.addEventListener('pointermove', function (e) {
      var r = self.canvas.getBoundingClientRect();
      self.tpos.x = e.clientX - r.left;
      self.tpos.y = e.clientY - r.top;
    });

    this.canvas.addEventListener('pointerup', function (e) {
      if (!isDown) return;
      isDown = false;
      // 抬起位置与按下位置几乎相同 = 点击开火；拖动了就只是瞄准
      if (Math.hypot(e.clientX - downX, e.clientY - downY) < 16) self.fire();
    });
  };

  ScopeStage.prototype.start = function () {
    this.setupRound();
    var self = this;
    this.lastTs = performance.now();
    (function loop(ts) {
      if (self.dead) return;
      var dt = Math.min((ts - self.lastTs) / 1000, 0.05);
      self.lastTs = ts;
      self.update(dt);
      self.draw();
      self.raf = requestAnimationFrame(loop);
    })(this.lastTs);
  };

  ScopeStage.prototype.destroy = function () {
    this.dead = true;
    stopRepeat();
    if (this.raf) cancelAnimationFrame(this.raf);
  };

  ScopeStage.prototype.setupRound = function () {
    stopRepeat();
    var plan = (this.plan && this.plan[this.idx]) || { type: 'word', word: this.roundWords[this.idx] };
    var isCloze = plan.type === 'cloze';
    var realWord = isCloze
      ? findWord(phraseBlank(plan.phrase).id)
      : plan.word;
    /* 完形波的靶标是「动词块」：用真的动词词条，缺就现造一个，保证贴图/发音/label 都有 */
    var ask = realWord || { id: plan.word ? plan.word.id : 'word', en: '', zh: '', emoji: '🔤' };
    var isGold = this.cfg.goldRound && this.idx === this.cfg.goldRound;
    var nOpt = Math.max(2, this.cfg.options);
    var others = shuffle(this.level.words.filter(function (w) { return w.id !== ask.id; })).slice(0, nOpt - 1);
    var pool = shuffle([ask].concat(others));

    this.wrong = 0;
    this.locked = false;
    this.tracer = null;
    this.parts = [];
    this.currentAsk = ask;
    this.askWord = ask;
    this.roundType = isCloze ? 'cloze' : 'word';
    this.roundPhrase = isCloze ? plan.phrase : null;

    /* 上一波命中的词气泡会残留 1.5 秒，正好压住新一波的挖空提示 —— 换波先收掉 */
    clearTimeout(this._bt);
    var wb = $('word-bubble');
    if (wb) wb.classList.remove('show');

    $('scope-progress').textContent = (this.idx + 1) + '/' + this.cfg.rounds;

    // BOSS 装甲护盾条：每击破一处扣一格
    var shBox = $('scope-shield');
    var shFill = $('sh-fill');
    if (shBox && shFill) {
      if (this.cfg.boss) {
        shBox.classList.add('show');
        var left = Math.max(0, this.cfg.rounds - this.idx) / this.cfg.rounds;
        shFill.style.transform = 'scaleX(' + left + ')';
        var sc = $('sh-count');
        if (sc) sc.textContent = '剩 ' + Math.max(0, this.cfg.rounds - this.idx) + ' 处';
      } else {
        shBox.classList.remove('show');
      }
    }
    var rp = $('scope-replay');
    if (rp) rp.classList.add('show');
    $('scope-title').textContent = this.cfg.boss
      ? '重装守卫机甲'
      : (isCloze ? '📻 电台完形'
        : (this.cfg.night ? '热成像索敌' : (isGold ? '大金机器人' : '巡逻机器人')));
    if (isCloze) {
      var ph = plan.phrase;
      $('scope-tip').innerHTML = '<b>' + phraseBlankText(ph) + '</b> · 听整句，击中正确词补全';
    } else {
      $('scope-tip').textContent = this.cfg.boss
        ? '听发音，点击对应弱点护盾开火 · 剩余 ' + (this.cfg.rounds - this.idx) + ' 处'
        : (this.cfg.night
          ? '夜视已开启 · 热源发亮的就是目标'
          : '拖动准星瞄准，点一下开火');
    }

    // 机器人只占镜片中间一段，别贴到圆边上被镜筒裁掉
    var W = this.W;
    /* 竖屏镜片几乎占满屏宽，靶标按屏宽排没问题；横屏镜片只有短边的 84%，
       按屏宽排会把左右两块靶标甩到镜框外，只剩半个 —— 这里收进镜片内。 */
    var span = this.landscape ? Math.min(W * 0.40, this.radius * 1.18) : W * 0.40;
    var startX = this.cx - span / 2;
    this.bots = pool.map(function (w, i) {
      var n = pool.length;
      var fx = n === 1 ? 0.5 : i / (n - 1);
      return {
        word: w,
        x: startX + span * fx + (Math.random() - 0.5) * W * 0.02,
        y: this.cy + this.H * (this.landscape ? 0.03 : 0.055) + (Math.random() - 0.5) * this.H * 0.04,
        r: Math.min(this.W, this.H) * (this.landscape ? 0.072 : 0.098),
        alive: true,
        gold: isGold && w.id === this.askWord.id,
        hit: 0, miss: 0, born: 0
      };
    }, this);

    if (this.cfg.boss) {
      // 极坐标布局：距镜心不超过半径的 52%，保证整块靶标都落在镜片内不被边缘切掉
      var angs = [-2.15, 0.42, 1.62];
      // 横屏镜片小、但靶标要留出下方单词牌的空间，所以半径和靶标尺寸都收一档
      var landBoss = this.landscape;
      var dist = this.radius * (landBoss ? 0.42 : 0.52);
      for (var bi = 0; bi < this.bots.length; bi++) {
        var a2 = angs[bi % angs.length];
        this.bots[bi].x = this.cx + Math.cos(a2) * dist;
        this.bots[bi].y = this.cy + Math.sin(a2) * dist;
        this.bots[bi].r = Math.min(this.W, this.H) * (landBoss ? 0.048 : 0.062);
        this.bots[bi].weak = bi % 3;
      }
    }

    var self = this;
    if (isCloze) {
      setTimeout(function () {
        if (self.dead || self.currentAsk !== ask) return;
        speakPhrase(plan.phrase, 'normal');
        agentListenPulse();
      }, 240);
      return;
    }
    setTimeout(function () {
      if (self.dead || self.currentAsk !== ask) return;
      if (!S.startWordRepeat) { S.speak(ask.en, 0.96); return; }
      S.startWordRepeat(ask.en, {
        maxRepeats: 3,
        gapMs: 1100,
        shouldContinue: function () {
          return !self.dead && !self.locked && self.currentAsk === ask;
        }
      });
    }, 220);
  };

  /* 第 6 关 BOSS 立绘 + 三处弱点护盾 */
  /* 机甲素材是不带透明通道的 RGB（512x512，自带暗色背板），直接贴上去
     会看到一块矩形边缘——横屏镜片小的时候尤其像“溢出画框”。
     这里在离屏画布上给四条边做透明羽化，边缘自然渐隐，人形本身不动。
     只在第一次用到时算一次，之后走缓存。 */
  var _bossSprite = null, _bossSpriteSrc = '';

  function bossSprite() {
    var im = img('prop_boss_mech');
    if (!im || !im.complete || !im.naturalWidth) return null;
    if (_bossSprite && _bossSpriteSrc === im.src) return _bossSprite;

    var w = im.naturalWidth, h = im.naturalHeight;
    var cv = document.createElement('canvas');
    cv.width = w;
    cv.height = h;
    var g = cv.getContext('2d');
    g.drawImage(im, 0, 0);

    function fade(x0, y0, x1, y1, from, to) {
      var grd = g.createLinearGradient(x0 * w, y0 * h, x1 * w, y1 * h);
      grd.addColorStop(0, 'rgba(0,0,0,' + from + ')');
      grd.addColorStop(1, 'rgba(0,0,0,' + to + ')');
      g.globalCompositeOperation = 'destination-in';
      g.fillStyle = grd;
      g.fillRect(0, 0, w, h);
    }
    fade(0, 0, 0.06, 0, 0, 1);      // 左边 6%
    fade(1, 0, 0.94, 0, 0, 1);      // 右边 6%
    fade(0, 0, 0, 0.08, 0, 1);      // 顶边 8%
    fade(0, 1, 0, 0.96, 0, 1);      // 底边 4%

    _bossSprite = cv;
    _bossSpriteSrc = im.src;
    return cv;
  }

  ScopeStage.prototype.drawBossMech = function (c) {
    var mech = img('prop_boss_mech');
    /* 横屏镜片是按短边算的，直接用 H*0.6 会让机甲比镜片还大、整块矩形透出镜框外。
       横屏改成按半径定尺寸（约 1.5 倍直径的 0.78），保证整个人形落在镜片内。 */
    var mh = this.landscape ? this.radius * 1.52 : this.H * 0.60;
    var mw = mech && mech.naturalWidth ? mh * (mech.naturalWidth / mech.naturalHeight) : mh * 0.92;

    var sprite = bossSprite();
    if (sprite) {
      c.save();
      c.globalAlpha = 0.95;
      c.drawImage(sprite, this.cx - mw / 2, this.cy - mh * 0.44, mw, mh);
      c.restore();
    } else if (mech && mech.complete) {
      c.save();
      c.globalAlpha = 0.95;
      c.drawImage(mech, this.cx - mw / 2, this.cy - mh * 0.44, mw, mh);
      c.restore();
    } else {
      c.save();
      c.fillStyle = 'rgba(52,44,40,0.85)';
      c.beginPath();
      c.ellipse(this.cx, this.cy - mh * 0.1, mw * 0.36, mh * 0.38, 0, 0, Math.PI * 2);
      c.fill();
      c.restore();
    }

    // 弱点护盾：激活的亮红，已破的留焦痕
    for (var i = 0; i < this.bots.length; i++) {
      var b = this.bots[i];
      if (!b.alive) {
        c.save();
        c.globalAlpha = 0.5;
        c.fillStyle = 'rgba(20,10,8,0.8)';
        c.beginPath(); c.arc(b.x, b.y, b.r * 0.9, 0, Math.PI * 2); c.fill();
        c.restore();
        continue;
      }
      var pulse = 0.5 + 0.5 * Math.abs(Math.sin(this.t * 3 + i));
      c.save();
      c.strokeStyle = 'rgba(255,86,64,' + (0.45 + pulse * 0.4) + ')';
      c.lineWidth = 2;
      c.shadowColor = 'rgba(255,90,60,0.8)';
      c.shadowBlur = 14;
      c.beginPath(); c.arc(b.x, b.y, b.r * 1.32, 0, Math.PI * 2); c.stroke();
      c.globalAlpha = 0.35 + pulse * 0.3;
      c.beginPath(); c.arc(b.x, b.y, b.r * 1.62, 0, Math.PI * 2); c.stroke();
      c.restore();
    }
  };

  ScopeStage.prototype.fire = function () {
    if (this.locked || this.hitstop > 0) return;

    // 找离准星最近、且在吸附范围内的机器人
    var best = -1, bestD = Infinity;
    for (var i = 0; i < this.bots.length; i++) {
      var b = this.bots[i];
      if (!b.alive) continue;
      var d = Math.hypot(this.aim.x - b.x, this.aim.y - b.y);
      if (d < bestD) { bestD = d; best = i; }
    }

    S.sfx.laser();
    this.flash = 1;
    this.shake = 1;
    this.hitstop = 0.05;      // 50ms 顿帧
    this.zoomed = 1;

    if (best < 0 || bestD > this.radius * 0.55) {
      // 空枪：有火光但不判定
      this.tracer = { x2: this.aim.x, y2: this.aim.y, t: 0, hit: false };
      return;
    }

    var bot = this.bots[best];
    this.tracer = { x2: bot.x, y2: bot.y, t: 0, hit: true };

    var ask = this.askWord || this.roundWords[this.idx];
    if (bot.word.id === ask.id) {
      stopRepeat();
      this.locked = true;
      bot.hit = 1;
      bot.alive = false;
      markWord(ask, true);
      S.sfx.gold();
      if (this.roundType === 'cloze' && this.roundPhrase) {
        speakPhrase(this.roundPhrase, 'normal');   // 补全后整句再念一遍，句子才算真的进耳朵
        agentShow('praise', 1400);
      } else {
        S.speak(ask.en, 1.0);
      }
      this.bubbleHint(ask);

      var gain = bot.gold ? this.level.reward.goldHit : this.level.reward.hit;
      if (this.cfg.boss) gain *= 2;   // 终局 BOSS：双倍大金
      state.runCoins += gain;
      setHud('开镜');
      $('scope-tip').textContent = (this.roundType === 'cloze' && this.roundPhrase)
        ? this.roundPhrase.en + ' ✓ 句子补全 +' + gain
        : '命中！+' + gain;

      // 金色补给盒爆开 + 金币飞散
      for (var k = 0; k < 14; k++) {
        var a = Math.random() * Math.PI * 2, sp = 60 + Math.random() * 160;
        this.parts.push({
          x: bot.x, y: bot.y,
          vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 60,
          life: 0.8 + Math.random() * 0.5, max: 1.3,
          gold: Math.random() > 0.45
        });
      }

      var self = this;
      if (this.cfg.boss) {
        $('scope-tip').textContent = '弱点击破！机甲失衡，继续';
        var f = $('sh-fill');
        if (f) { f.classList.remove('hit'); void f.offsetWidth; f.classList.add('hit'); }
      }
      setTimeout(function () {
        if (self.dead) return;
        self.idx++;
        if (self.idx >= self.cfg.rounds) {
          if (self.cfg.boss) {
            $('scope-title').textContent = '🚁 武装直升机悬停撤离中';
            if (S.sfx && S.sfx.heli) S.sfx.heli();
            $('scope-tip').textContent = '机甲已瘫痪 · 双倍大金结算';
            self.bossDownT = 0;
            setTimeout(function () { if (!self.dead) { self.destroy(); self.onDone(); } }, 1500);
          } else {
            self.destroy(); self.onDone();
          }
        }
        else self.setupRound();
      }, 1150);
    } else {
      stopRepeat();
      this.wrong++;
      bot.miss = 1;
      markWord(ask, false);
      S.sfx.error();
      S.speak(ask.en, 0.72);
      this.bubbleHint(ask);
      $('scope-tip').textContent = this.wrong >= 2 ? '看金框：正确的是它' : '再听一遍，别急';
      if (this.wrong >= 2) {
        for (var j = 0; j < this.bots.length; j++) {
          if (this.bots[j].word.id === ask.id) this.bots[j].reveal = 1;
        }
      }
    }
  };

  ScopeStage.prototype.bubbleHint = function (ask) {
    var b = $('word-bubble');
    if (!b) return;
    var ph = this.roundPhrase;
    if (ph) {
      b.querySelector('.wb-en').textContent = ph.en;
      b.querySelector('.wb-zh').textContent = ph.zh;
    } else {
      b.querySelector('.wb-en').innerHTML = phonics(ask.en);
      b.querySelector('.wb-zh').textContent = ask.zh;
    }
    b.classList.add('show');
    clearTimeout(this._bt);
    this._bt = setTimeout(function () { b.classList.remove('show'); }, 1500);
  };

  ScopeStage.prototype.update = function (dt) {
    // 命中顿帧：画面冻住，只推进特效计时
    if (this.hitstop > 0) {
      this.hitstop -= dt;
      dt *= 0.15;
    }

    this.t += dt;
    if (this.flash > 0) this.flash = Math.max(0, this.flash - dt * 6);
    if (this.shake > 0) this.shake = Math.max(0, this.shake - dt * 7);
    if (this.zoomed > 0) this.zoomed = Math.max(0, this.zoomed - dt * 3.2);

    // 吸附：准星靠近机器人时平滑咬住
    var snap = -1, snapD = Infinity;
    for (var i = 0; i < this.bots.length; i++) {
      var b = this.bots[i];
      if (!b.alive) continue;
      var d = Math.hypot(this.tpos.x - b.x, this.tpos.y - b.y);
      if (d < b.r * 1.7 && d < snapD) { snapD = d; snap = i; }
    }
    this.snap = snap;

    var tx = this.tpos.x, ty = this.tpos.y;
    if (snap >= 0) {
      var sb = this.bots[snap];
      tx = sb.x; ty = sb.y;
    }
    // 阻尼跟手，不是硬贴
    var k = snap >= 0 ? 0.34 : 0.24;
    this.aim.x += (tx - this.aim.x) * k;
    this.aim.y += (ty - this.aim.y) * k;

    // 呼吸晃动：没锁定时轻微漂移
    if (snap < 0) {
      this.aim.x += Math.sin(this.t * 1.7) * 0.22;
      this.aim.y += Math.cos(this.t * 1.31) * 0.18;
    }

    for (var p = 0; p < this.parts.length; p++) {
      var q = this.parts[p];
      q.vy += 420 * dt;
      q.x += q.vx * dt;
      q.y += q.vy * dt;
      q.life -= dt;
    }
    this.parts = this.parts.filter(function (q) { return q.life > 0; });

    if (this.tracer) {
      this.tracer.t += dt;
      if (this.tracer.t > 0.35) this.tracer = null;
    }
    for (var m = 0; m < this.bots.length; m++) {
      if (this.bots[m].miss > 0) this.bots[m].miss = Math.max(0, this.bots[m].miss - dt * 2.4);
      if (this.bots[m].born < 1) this.bots[m].born = Math.min(1, this.bots[m].born + dt * 3.4);
    }
  };

  ScopeStage.prototype.draw = function () {
    var c = this.ctx, W = this.W, H = this.H;
    c.clearRect(0, 0, W, H);

    var shx = 0, shy = 0;
    if (this.shake > 0) {
      shx = (Math.random() - 0.5) * 12 * this.shake;
      shy = (Math.random() - 0.5) * 12 * this.shake;
    }
    c.save();
    c.translate(shx, shy);

    this.drawScene(c, W, H);
    this.drawScopeMask(c, W, H);
    this.drawReticle(c, W, H);
    this.drawFX(c, W, H);

    c.restore();
  };

  ScopeStage.prototype.drawScene = function (c, W, H) {
    // 背景：实拍场景 + 4 倍放大（模拟倍镜视野）
    var bg = img(this.level.bg) || img('bg_station');
    if (bg) {
      // 开火瞬间微放大，营造后坐冲击
      var zoom = 1.16 + this.zoomed * 0.05;
      var bw = W * zoom, bh = bw * bg.height / bg.width;
      c.drawImage(bg, (W - bw) / 2, (H - bh) / 2, bw, bh);
    } else {
      c.fillStyle = '#0a1119';
      c.fillRect(0, 0, W, H);
    }

    // 场景压暗，突出镜筒内的目标
    c.fillStyle = 'rgba(4,10,14,0.34)';
    c.fillRect(0, 0, W, H);
    var vg = c.createRadialGradient(this.cx, this.cy, this.radius * 0.3, this.cx, this.cy, this.radius * 1.15);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,0.55)');
    c.fillStyle = vg;
    c.fillRect(0, 0, W, H);

    /* 目标层统一裁进镜片：横屏下镜片相对更小，不裁会有暗色矩形透到框外，
       看着就是“溢出框”。竖屏保持原样（镜片大，本来就基本包住）。 */
    var clipTargets = this.landscape;
    if (clipTargets) {
      c.save();
      c.beginPath();
      c.arc(this.cx, this.cy, this.radius * 0.985, 0, Math.PI * 2);
      c.clip();
    }

    if (this.cfg.boss) this.drawBossMech(c);

    // 机器人 + 举牌，按 y 排序（远的先画）
    var arr = this.bots.slice().sort(function (a, b) { return a.y - b.y; });
    for (var i = 0; i < arr.length; i++) this.drawBot(c, arr[i]);

    if (clipTargets) c.restore();

    if (this.cfg.night) this.drawNightVision(c, W, H);
  };

  /* 第 4 关：夜视 / 热成像。先压暗去彩，再叠绿，最后补扫描线与热源 */
  ScopeStage.prototype.drawNightVision = function (c, W, H) {
    c.save();
    // 压暗 + 去彩（低饱和深绿底）
    c.fillStyle = 'rgba(6,22,14,0.24)';
    c.fillRect(0, 0, W, H);
    c.fillStyle = 'rgba(46,205,120,0.17)';
    c.fillRect(0, 0, W, H);

    // 目标热源：橙红光斑，越近越亮
    for (var i = 0; i < this.bots.length; i++) {
      var b = this.bots[i];
      if (!b.alive || b.hit) continue;
      var r = b.r * 1.75;
      var g = c.createRadialGradient(b.x, b.y, 0, b.x, b.y, r);
      g.addColorStop(0, 'rgba(255,130,70,0.30)');
      g.addColorStop(0.5, 'rgba(255,90,45,0.13)');
      g.addColorStop(1, 'rgba(255,60,30,0)');
      c.fillStyle = g;
      c.beginPath();
      c.arc(b.x, b.y, r, 0, Math.PI * 2);
      c.fill();
    }

    // 扫描线：三条缓慢下移的细亮线
    for (var k = 0; k < 3; k++) {
      var sy = ((this.t * 46 + k * H / 3) % H);
      c.fillStyle = 'rgba(150,255,190,0.06)';
      c.fillRect(0, sy, W, 2);
    }
    // 细密横纹，出显像管质感
    c.fillStyle = 'rgba(120,255,170,0.028)';
    for (var ly = 0; ly < H; ly += 4) c.fillRect(0, ly, W, 1);

    // 四角压暗 + 中央提亮
    var vg = c.createRadialGradient(this.cx, this.cy, this.radius * 0.2, this.cx, this.cy, this.radius * 1.25);
    vg.addColorStop(0, 'rgba(110,255,170,0.10)');
    vg.addColorStop(1, 'rgba(0,0,0,0.46)');
    c.fillStyle = vg;
    c.fillRect(0, 0, W, H);
    c.restore();
  };

  ScopeStage.prototype.drawBot = function (c, b) {
    if (b.hit) return;
    if (this.cfg.boss) { this.drawWeakTarget(c, b); return; }

    var bob = Math.sin(this.t * 1.8 + b.x * 0.03) * 3;
    var pop = b.born < 1 ? (1 - b.born) * 24 : 0;   // 入场：从掩体后升起
    var x = b.x, y = b.y + bob + pop;
    var r = b.r;

    // 接地阴影
    c.save();
    c.fillStyle = 'rgba(0,0,0,0.34)';
    c.beginPath();
    c.ellipse(x, y + r * 1.28, r * 0.82, r * 0.22, 0, 0, Math.PI * 2);
    c.fill();
    c.restore();

    // 机器人本体
    var bot = trim(img('prop_bot'), 'prop_bot');
    if (bot) {
      var bh = r * 2.7, bw2 = bh * bot.w / bot.h;
      c.save();
      if (b.miss > 0) c.globalAlpha = 0.45 + 0.55 * (1 - b.miss);
      c.drawImage(bot.cv, x - bw2 / 2, y - bh * 0.86, bw2, bh);
      c.restore();
    } else {
      c.fillStyle = b.gold ? '#c79a3c' : '#39485a';
      c.beginPath(); c.arc(x, y - r * 0.3, r * 0.9, 0, Math.PI * 2); c.fill();
    }

    // 举着的目标牌：牌面就是单词贴图（BOSS 弱点位更大，得看清是什么词）
    var pw = r * (this.cfg.boss ? 2.0 : 1.22), ph = pw;
    var py = y - r * (this.cfg.boss ? 2.9 : 2.15);
    var px = x - pw / 2;

    c.save();
    c.shadowColor = 'rgba(0,0,0,0.5)';
    c.shadowBlur = 12;
    c.fillStyle = b.gold ? 'rgba(72,52,16,0.92)' : 'rgba(18,30,40,0.9)';
    roundRect(c, px - 3, py - 3, pw + 6, ph + 6, 5);
    c.fill();
    c.restore();

    var tile = wordArt(b.word);
    if (tile && tile.complete) {
      c.save();
      roundRect(c, px, py, pw, ph, 4);
      c.clip();
      c.drawImage(tile, px, py, pw, ph);
      c.restore();
    }

    // 边框：金色=大金目标，红色=刚打错，金闪=提示
    var bc = 'rgba(245,185,66,0.55)';
    var lw = 1.5;
    if (b.gold) bc = 'rgba(245,185,66,0.95)';
    if (b.miss > 0) bc = 'rgba(239,68,68,0.9)';
    if (b.reveal) { bc = 'rgba(245,185,66,1)'; lw = 3; }
    c.save();
    if (b.reveal) { c.shadowColor = 'rgba(245,185,66,0.9)'; c.shadowBlur = 16; }
    c.strokeStyle = bc;
    c.lineWidth = lw;
    roundRect(c, px, py, pw, ph, 4);
    c.stroke();
    c.restore();
  };

  /* BOSS 弱点：圆形全息锁定靶（圆底 + 圆形裁剪图标 + 外圈刻度弧） */
  ScopeStage.prototype.drawWeakTarget = function (c, b) {
    var r = Math.max(16, b.r * 1.55);
    var pulse = 0.5 + 0.5 * Math.abs(Math.sin(this.t * 2.6 + b.weak));

    c.save();

    // 圆底：半透明，能透出后面的机甲
    c.beginPath();
    c.arc(b.x, b.y, r, 0, Math.PI * 2);
    c.fillStyle = 'rgba(8,14,20,0.52)';
    c.fill();

    // 图标圆形裁剪
    c.save();
    c.beginPath();
    c.arc(b.x, b.y, r * 0.80, 0, Math.PI * 2);
    c.clip();
    var tile = wordArt(b.word);
    if (tile && tile.complete) {
      c.drawImage(tile, b.x - r * 0.80, b.y - r * 0.80, r * 1.60, r * 1.60);
    }
    c.restore();

    // 内发光
    var ig = c.createRadialGradient(b.x, b.y, r * 0.42, b.x, b.y, r);
    ig.addColorStop(0, 'rgba(255,255,255,0)');
    ig.addColorStop(1, 'rgba(255,120,80,' + (0.16 + pulse * 0.12) + ')');
    c.fillStyle = ig;
    c.beginPath();
    c.arc(b.x, b.y, r, 0, Math.PI * 2);
    c.fill();

    // 主环
    c.strokeStyle = 'rgba(255,96,72,' + (0.7 + pulse * 0.3) + ')';
    c.lineWidth = 2;
    c.shadowColor = 'rgba(255,96,72,0.85)';
    c.shadowBlur = 12;
    c.beginPath();
    c.arc(b.x, b.y, r, 0, Math.PI * 2);
    c.stroke();
    c.shadowBlur = 0;

    // 四段短弧刻度（像瞄准镜的分划）
    c.strokeStyle = 'rgba(255,214,120,0.85)';
    c.lineWidth = 2.4;
    for (var k = 0; k < 4; k++) {
      var st = k * Math.PI / 2 + Math.PI / 4 - 0.22;
      c.beginPath();
      c.arc(b.x, b.y, r * 1.16, st, st + 0.44);
      c.stroke();
    }

    c.restore();

    // 单词牌移到靶下方，小字，不遮挡靶心图标
    var tile2 = wordTile(b.word);
    var py = b.y + r * 1.22;
    c.save();
    c.font = '900 ' + Math.round(Math.max(9, r * 0.30)) + 'px "Trebuchet MS", sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = 'rgba(255,232,180,0.95)';
    c.strokeStyle = 'rgba(0,0,0,0.7)';
    c.lineWidth = 3;
    c.strokeText(b.word.en.toUpperCase(), b.x, py);
    c.fillText(b.word.en.toUpperCase(), b.x, py);
    c.restore();
  };

  ScopeStage.prototype.drawScopeMask = function (c, W, H) {
    var cx = this.cx, cy = this.cy, R = this.radius;

    // 圆外全黑（镜筒），圆内做边缘暗角
    c.save();
    c.beginPath();
    c.rect(0, 0, W, H);
    c.arc(cx, cy, R, 0, Math.PI * 2, true);
    // 镜外不做死黑：留 12% 的场景透出来，像真的贴在眼前
    c.fillStyle = 'rgba(5,9,13,0.88)';
    c.fill();
    c.restore();

    var g = c.createRadialGradient(cx, cy, R * 0.62, cx, cy, R);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(0.78, 'rgba(0,0,0,0.42)');
    g.addColorStop(1, 'rgba(0,0,0,0.95)');
    c.fillStyle = g;
    c.beginPath();
    c.arc(cx, cy, R, 0, Math.PI * 2);
    c.fill();

    // 镜圈亮边 + 边缘色差光环
    c.strokeStyle = 'rgba(150,190,210,0.14)';
    c.lineWidth = 1.2;
    c.beginPath(); c.arc(cx, cy, R, 0, Math.PI * 2); c.stroke();
    c.strokeStyle = 'rgba(255,90,95,0.07)';
    c.lineWidth = 6;
    c.beginPath(); c.arc(cx, cy, R - 4, 0, Math.PI * 2); c.stroke();
    c.strokeStyle = 'rgba(90,150,255,0.07)';
    c.beginPath(); c.arc(cx, cy, R - 9, 0, Math.PI * 2); c.stroke();
  };

  ScopeStage.prototype.drawReticle = function (c, W, H) {
    var x = this.aim.x, y = this.aim.y;
    var lock = this.snap >= 0;
    var col = lock ? 'rgba(255,72,72,0.95)' : 'rgba(226,244,252,0.72)';

    c.save();
    c.strokeStyle = col;
    c.lineWidth = lock ? 1.8 : 1.1;

    // 十字：中心留空
    var gap = 9, len = lock ? 22 : 16;
    c.beginPath();
    c.moveTo(x - gap - len, y); c.lineTo(x - gap, y);
    c.moveTo(x + gap, y); c.lineTo(x + gap + len, y);
    c.moveTo(x, y - gap - len); c.lineTo(x, y - gap);
    c.moveTo(x, y + gap); c.lineTo(x, y + gap + len);
    c.stroke();

    // 中心点
    c.fillStyle = lock ? 'rgba(255,72,72,0.95)' : 'rgba(226,244,252,0.55)';
    c.beginPath(); c.arc(x, y, lock ? 2.2 : 1.4, 0, Math.PI * 2); c.fill();

    // 刻度：沿十字外侧点几个小段（4x 镜的测距感）
    c.globalAlpha = 0.5;
    for (var i = 1; i <= 4; i++) {
      var d = gap + len + i * 7;
      c.beginPath();
      c.moveTo(x - 2, y - d); c.lineTo(x + 2, y - d);
      c.moveTo(x - 2, y + d); c.lineTo(x + 2, y + d);
      c.stroke();
    }
    c.globalAlpha = 1;

    // 锁定框：四角括号
    if (lock) {
      var b = this.bots[this.snap];
      var s = b.r * 1.25;
      c.strokeStyle = 'rgba(255,72,72,0.95)';
      c.lineWidth = 2;
      var L = s * 0.38;
      [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(function (d) {
        c.beginPath();
        c.moveTo(b.x + d[0] * s, b.y + d[1] * s - d[1] * L);
        c.lineTo(b.x + d[0] * s, b.y + d[1] * s);
        c.lineTo(b.x + d[0] * s - d[0] * L, b.y + d[1] * s);
        c.stroke();
      });
      // 角外轻微脉冲
      c.globalAlpha = 0.28 + 0.22 * Math.abs(Math.sin(this.t * 6));
      c.beginPath();
      c.arc(b.x, b.y, s * 1.18, 0, Math.PI * 2);
      c.stroke();
      c.globalAlpha = 1;
    }
    c.restore();
  };

  ScopeStage.prototype.drawFX = function (c, W, H) {
    // 曳光弹：从底部枪口指向目标，快速收缩
    if (this.tracer) {
      var tr = this.tracer;
      var p = Math.min(1, tr.t / 0.12);
      var x1 = W / 2, y1 = H * 0.99;
      var x2 = tr.x2, y2 = tr.y2;
      var ex = x1 + (x2 - x1) * p, ey = y1 + (y2 - y1) * p;

      c.save();
      c.globalAlpha = Math.max(0, 1 - tr.t / 0.35);
      c.strokeStyle = 'rgba(255,214,120,0.95)';
      c.lineWidth = 2.2;
      c.shadowColor = 'rgba(255,214,120,0.9)';
      c.shadowBlur = 12;
      c.beginPath(); c.moveTo(x1, y1); c.lineTo(ex, ey); c.stroke();
      c.strokeStyle = 'rgba(255,255,255,0.9)';
      c.lineWidth = 0.9;
      c.beginPath(); c.moveTo(x1, y1); c.lineTo(ex, ey); c.stroke();
      c.restore();
    }

    // 枪口焰：底部中心一团短暂白光
    if (this.flash > 0) {
      var f = this.flash;
      c.save();
      var g = c.createRadialGradient(W / 2, H * 0.98, 0, W / 2, H * 0.98, W * 0.34 * f);
      g.addColorStop(0, 'rgba(255,240,200,' + (0.85 * f) + ')');
      g.addColorStop(0.4, 'rgba(255,190,90,' + (0.4 * f) + ')');
      g.addColorStop(1, 'rgba(255,160,60,0)');
      c.fillStyle = g;
      c.fillRect(0, H * 0.55, W, H * 0.45);
      c.restore();
    }

    // 金币粒子
    for (var i = 0; i < this.parts.length; i++) {
      var q = this.parts[i];
      var a = Math.max(0, q.life / q.max);
      c.save();
      c.globalAlpha = a;
      c.fillStyle = q.gold ? '#ffd479' : '#fff3c9';
      c.beginPath();
      c.arc(q.x, q.y, q.gold ? 3.2 * a + 1 : 2 * a + 0.8, 0, Math.PI * 2);
      c.fill();
      c.restore();
    }

    // 命中瞬间：绿白闪一下
    if (this.locked && this.flash > 0.2) {
      c.save();
      c.globalAlpha = this.flash * 0.16;
      c.fillStyle = '#a7f3d0';
      c.fillRect(0, 0, W, H);
      c.restore();
    }
  };

  function startScope() {
    var lv = state.level;
    showScreen('screen-scope');
    if (lv && lv.scope && lv.scope.boss && S.playBgm) S.playBgm('boss');
    setHud('开镜');
    /* 第 6 关 BOSS 登场过场：播完/跳过才真正进弱点开镜；普通开镜关不插 */
    if (lv && lv.scope && lv.scope.boss) playCutscene('boss', function () { beginScope(); });
    else beginScope();
  }

  function beginScope() {
    scopeStage = new ScopeStage(state.level, function () {
      scopeStage = null;
      nextStage();
    });
    scopeStage.start();
  }

  /* ================================================================ 密码箱（第 2 关） */

  /* 开箱时金条从箱子里飞出、吸进顶部金币栏 */
  function flyGoldBars(n) {
    var safe = $('cipher-safe');
    if (!safe) return;
    var sr = safe.getBoundingClientRect();
    var coin = $('hud-coins');
    var cr = coin ? coin.getBoundingClientRect() : null;
    var tx = (cr ? cr.left + cr.width / 2 : sr.left) - (sr.left + sr.width / 2);
    var ty = (cr ? cr.top + cr.height / 2 : 24) - (sr.top + sr.height / 2);

    for (var i = 0; i < n; i++) {
      (function (k) {
        setTimeout(function () {
          var el = document.createElement('div');
          el.className = 'gold-bar';
          el.style.left = (sr.left + sr.width / 2 + (Math.random() - 0.5) * 46) + 'px';
          el.style.top = (sr.top + sr.height / 2 + (Math.random() - 0.5) * 42) + 'px';
          el.style.setProperty('--tx', (tx + (Math.random() - 0.5) * 34) + 'px');
          el.style.setProperty('--ty', (ty + (Math.random() - 0.5) * 26) + 'px');
          document.body.appendChild(el);
          setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 1100);
        }, k * 62);
      })(i);
    }
  }

  function startCipher() {
    var lv = state.level;
    var cfg = lv.cipher;
    if (!cfg) { nextStage(); return; }   // 本关没有密码箱环节，直接跳过
    showScreen('screen-cipher');
    setHud('密码箱');

    var idx = 0;
    var gained = 0;

    // 第 5 关：激光破冰门的充能槽与冰层
    var isLaser = !!cfg.laser;
    var iceDoor = $('ice-door');
    var chargeBox = $('laser-charge');

    if (isLaser) {
      iceDoor.classList.remove('shatter');
      iceDoor.classList.add('show');
      chargeBox.innerHTML = '';
      cfg.clues.forEach(function () {
        var slot = document.createElement('div');
        slot.className = 'lc-slot';
        slot.innerHTML = '<i></i>';
        chargeBox.appendChild(slot);
      });
      chargeBox.classList.add('show');
    } else {
      iceDoor.classList.remove('show', 'shatter');
      chargeBox.classList.remove('show');
      chargeBox.innerHTML = '';
    }

    // 密码箱用实拍图，缺图时退回 emoji
    var safeSrc = trimmedSrc('prop_safe');
    $('cipher-safe').innerHTML = safeSrc ? '<img src="' + safeSrc + '" alt="safe">' : '🔒';

    function render() {
      var clue = cfg.clues[idx];
      $('cipher-clue').innerHTML = '<div class="clue-emoji">' + clue.hint + '</div><div class="clue-text">' + clue.text + '</div>';
      $('cipher-status').textContent = isLaser
        ? '充能 ' + idx + ' / ' + cfg.clues.length + ' · 答对一格，激光融开一层冰'
        : '线索 ' + (idx + 1) + ' / ' + cfg.clues.length + ' · 每对一条开一节锁';
      $('cipher-safe').classList.remove('open');

      var answer = lv.words.filter(function (w) { return w.id === clue.answer; })[0];
      var others = shuffle(lv.words.filter(function (w) { return w.id !== clue.answer; })).slice(0, 2);
      var pool = shuffle([answer].concat(others));

      var box = $('cipher-options');
      box.innerHTML = '';
      var done = false;

      pool.forEach(function (w) {
        var btn = document.createElement('button');
        btn.className = 'cipher-opt';
        btn.setAttribute('data-right', w.id === clue.answer ? '1' : '0');
        btn.innerHTML = '<img alt=""><div class="co-en">' + phonics(w.en) + '</div><div class="co-zh">' + w.zh + '</div>';
        btn.querySelector('img').src = wordTile(w).src;
        btn.addEventListener('click', function () {
          if (done) return;
          if (w.id === clue.answer) {
            done = true;
            stopRepeat();
            btn.classList.add('right');
            markWord(w, true);
            recordSpell(w);        // 密码箱/破冰门算一次拼读核验

            if (isLaser) {
              // 充能一格
              var slots = chargeBox.children;
              if (slots[idx]) slots[idx].classList.add('on');

              // 射一发激光 + 冰屑火花
              var beam = $('laser-beam');
              beam.classList.remove('fire');
              void beam.offsetWidth;
              beam.classList.add('fire');
              for (var sp2 = 0; sp2 < 10; sp2++) {
                var shard = document.createElement('div');
                shard.className = 'ice-shard';
                shard.style.setProperty('--dx', (rnd(-70, 70)) + 'px');
                shard.style.setProperty('--dy', (rnd(-80, -20)) + 'px');
                iceDoor.appendChild(shard);
                setTimeout((function (el) { return function () { el.remove(); }; })(shard), 800);
              }
              S.sfx.laser();
            }

            S.sfx.metal();
            S.speak(w.en, 1.0);
            bubble(w, 1600);
            gained += 1000;
            state.runCoins += 1000;
            setHud('密码箱');

            // 密码盘转 120°，一节锁一格
            var dial = $('cipher-dial');
            if (dial) {
              dial.style.transform = 'rotate(' + ((idx + 1) * 120) + 'deg)';
              dial.classList.add('turn');
              setTimeout(function () { dial.classList.remove('turn'); }, 580);
            }

            $('cipher-status').textContent = isLaser
              ? '激光命中！冰层融开一格 · 充能 +1'
              : '咔哒！一节锁开了 +1000';
            setTimeout(function () {
              idx++;
              if (idx >= cfg.clues.length) {
                $('cipher-safe').classList.add('open');

                if (isLaser) {
                  iceDoor.classList.add('shatter');
                  for (var sh = 0; sh < 16; sh++) {
                    var big = document.createElement('div');
                    big.className = 'ice-shard';
                    big.style.width = rnd(10, 18) + 'px';
                    big.style.height = big.style.width;
                    big.style.setProperty('--dx', rnd(-120, 120) + 'px');
                    big.style.setProperty('--dy', rnd(-110, 90) + 'px');
                    iceDoor.appendChild(big);
                  }
                }

                S.sfx.gold();
                flyGoldBars(9);
                $('cipher-status').textContent = '金库箱全开！+' + gained + ' 金币';
                setTimeout(nextStage, 1400);
              } else {
                render();
              }
            }, 800);
          } else {
            btn.classList.add('wrong');
            markWord(answer, false);

            if (isLaser) {
              var wrap = $('cipher-lockwrap');
              wrap.classList.remove('freeze');
              void wrap.offsetWidth;
              wrap.classList.add('freeze');
              setTimeout(function () { wrap.classList.remove('freeze'); }, 460);
            }

            S.sfx.error();
            bubble(answer, 1800);
            /* 答错即报正确答案，未作答时最多复读 3 遍（密码箱/破冰门节奏 1400ms） */
            stopRepeat();
            if (!S.startWordRepeat) S.speak(answer.en, 0.7);
            else S.startWordRepeat(answer.en, {
              maxRepeats: 3,
              gapMs: 1400,
              shouldContinue: function () { return !done; }
            });
            $('cipher-status').textContent = '再想想线索～听一遍正确发音';
          }
        });
        box.appendChild(btn);
      });
    }

    render();
  }

  /* ================================================================ 拼读装枪（第 3 关） */

  function startArmory() {
    var lv = state.level;
    var cfg = lv.armory;
    if (!cfg) { nextStage(); return; }   // 本关没有军械库环节，直接跳过
    showScreen('screen-armory');
    setHud('军械库');

    var target = pick(cfg.targets);
    var letters = target.split('');
    var filled = [];
    var done = false;

    $('armory-title').textContent = '拼出这个单词：' + target.toUpperCase();
    $('armory-zh').textContent = '（' + (lv.words.filter(function (w) { return w.id === target; })[0] || {}).zh + '）';
    $('armory-word').innerHTML = phonics(target);
    $('armory-status').textContent = '按字母顺序，把配件装进枪槽';

    var rifle = $('armory-rifle');
    var rsrc = trimmedSrc('prop_rifle');
    rifle.innerHTML = rsrc
      ? '<img src="' + rsrc + '" alt="rifle">'
      : '<div class="rifle-fallback">🔫</div>';

    var slotBox = $('armory-slots');
    slotBox.innerHTML = '';
    letters.forEach(function (ch, i) {
      var s = document.createElement('div');
      s.className = 'gun-slot';
      s.dataset.i = i;
      s.innerHTML = '<span class="gs-empty">' + (i + 1) + '</span>';
      slotBox.appendChild(s);
    });

    var chips = shuffle(letters.map(function (ch, i) { return { ch: ch, i: i, used: false }; }));
    var chipBox = $('armory-chips');
    chipBox.innerHTML = '';

    /* 磁吸拖拽：把字母配件拖到槽位，靠近就吸过去，松手扣合 */
    function refreshNext() {
      for (var i = 0; i < slotBox.children.length; i++) {
        slotBox.children[i].classList.toggle('next', i === filled.length);
      }
    }

    function snapSlotAt(x, y) {
      var best = -1, bestD = 66;
      for (var i = 0; i < slotBox.children.length; i++) {
        var el = slotBox.children[i];
        if (el.classList.contains('filled')) continue;
        var r = el.getBoundingClientRect();
        var d = Math.hypot(x - (r.left + r.width / 2), y - (r.top + r.height / 2));
        if (d < bestD) { bestD = d; best = i; }
      }
      return best;
    }

    function highlightSlot(idx) {
      for (var i = 0; i < slotBox.children.length; i++) {
        slotBox.children[i].classList.toggle('snap', i === idx);
      }
    }

    function placeLetter(c, chipEl) {
      if (done || c.used) return;
      if (filled.length >= letters.length) return;
      var need = letters[filled.length];

      if (c.ch !== need) {
        // 装错只回弹，不清空已经装好的
        S.sfx.error();
        chipEl.classList.add('shake');
        setTimeout(function () { chipEl.classList.remove('shake'); }, 400);
        $('armory-status').textContent = '这块不对位，换一块试试';
        return;
      }

      c.used = true;
      chipEl.classList.add('used');
      var slot = slotBox.children[filled.length];
      var isV = VOWELS.indexOf(c.ch) >= 0;
      slot.innerHTML = '<span class="gs-ch ' + (isV ? 'ch-v' : 'ch-c') + '">' + c.ch.toUpperCase() + '</span>';
      slot.classList.add('filled');
      filled.push(c.ch);
      S.letter(c.ch);
      S.sfx.bolt();
      refreshNext();
      $('armory-status').textContent = '咔！装好第 ' + filled.length + ' 个配件';

      if (filled.length === letters.length) {
        done = true;
        S.sfx.upgrade();
        S.speak(target, 0.95);
        bubble(lv.words.filter(function (w) { return w.id === target; })[0], 2200);
        state.runCoins += cfg.rewardCoins;
        markWord(lv.words.filter(function (w) { return w.id === target; })[0], true);
        setHud('军械库');
        $('armory-word').classList.add('glow');
        rifle.classList.remove('complete');
        void rifle.offsetWidth;
        rifle.classList.add('complete');      // 金色能量光波流过整枪
        $('armory-status').textContent = '枪械完成！+' + cfg.rewardCoins + '，火力升级';
        setTimeout(nextStage, 1800);
      }
    }

    var ghost = null, dragC = null, dragEl = null, dragFrom = null;

    chips.forEach(function (c) {
      var b = document.createElement('button');
      b.className = 'part-chip';
      b.textContent = c.ch.toUpperCase();

      b.addEventListener('pointerdown', function (e) {
        if (done || c.used) return;
        dragC = c; dragEl = b;
        dragFrom = { x: e.clientX, y: e.clientY, moved: false };
        try { b.setPointerCapture(e.pointerId); } catch (err) { /* 老浏览器忽略 */ }
      });

      b.addEventListener('pointermove', function (e) {
        if (!dragC || dragEl !== b) return;
        var dx = e.clientX - dragFrom.x, dy = e.clientY - dragFrom.y;
        if (!dragFrom.moved && Math.hypot(dx, dy) < 7) return;
        if (!dragFrom.moved) {
          dragFrom.moved = true;
          ghost = document.createElement('div');
          ghost.className = 'part-chip dragging';
          ghost.textContent = c.ch.toUpperCase();
          document.body.appendChild(ghost);
        }
        var si = snapSlotAt(e.clientX, e.clientY);
        highlightSlot(si);
        // 吸附：靠近槽位时影子直接吸到槽心
        if (si >= 0) {
          var r = slotBox.children[si].getBoundingClientRect();
          ghost.style.left = (r.left + r.width / 2) + 'px';
          ghost.style.top = (r.top + r.height / 2) + 'px';
        } else {
          ghost.style.left = e.clientX + 'px';
          ghost.style.top = e.clientY + 'px';
        }
      });

      b.addEventListener('pointerup', function (e) {
        if (!dragC || dragEl !== b) return;
        var si = snapSlotAt(e.clientX, e.clientY);
        var dragged = dragFrom && dragFrom.moved;
        highlightSlot(-1);
        if (ghost) { ghost.remove(); ghost = null; }
        dragC = null; dragEl = null;

        if (!dragged) placeLetter(c, b);        // 轻点也能装
        else if (si >= 0) placeLetter(c, b);    // 拖进槽里松手
      });

      b.addEventListener('pointercancel', function () {
        highlightSlot(-1);
        if (ghost) { ghost.remove(); ghost = null; }
        dragC = null; dragEl = null;
      });

      chipBox.appendChild(b);
    });

    refreshNext();
  }

  /* ================================================================ 撤离口令核验（拼读） */

  var spellGate = null;

  function pickSpellWord() {
    var lv = state.level;
    if (!lv) return null;
    var pool = lv.words.slice();
    var bounty = pool.filter(function (w) { return isBounty(w.id); });
    if (bounty.length) return bounty[0];
    var blue = pool.filter(function (w) { return tierOf(w.id) < 3; });
    if (blue.length) return blue[0];
    return pool[Math.floor(Math.random() * pool.length)];
  }

  /* ================================================================ 电台组句（S2 撤离）
   * 把打乱的词块按顺序点成整句才放行。点错只抖一下 + 慢速重念整句，
   * 三次之后自动带过 —— 撤离口绝不卡死孩子。 */
  var phraseGate = null;

  function openPhraseGate(phrase, onDone) {
    if (!phrase) { onDone(); return; }
    var words = (phrase.words || []).slice();
    var chips = shuffle(words.map(function (w, i) { return { w: w, k: i, used: false }; }));

    phraseGate = {
      phrase: phrase, words: words, chips: chips, filled: [],
      fails: 0, locked: false, onDone: onDone
    };

    $('pw-zh').textContent = phrase.zh;
    $('pw-hint').textContent = '听整句，按顺序点词块，把口令拼完整';

    var slotBox = $('pw-slots');
    slotBox.innerHTML = '';
    words.forEach(function (w, i) {
      var sl = document.createElement('button');
      sl.className = 'pw-slot';
      sl.setAttribute('data-i', i);
      sl.addEventListener('click', function () { phraseRemoveAt(i); });
      slotBox.appendChild(sl);
    });

    var chipBox = $('pw-chips');
    chipBox.innerHTML = '';
    chips.forEach(function (c) {
      var b = document.createElement('button');
      b.className = 'pw-chip';
      b.textContent = c.w;
      b.setAttribute('data-k', c.k);
      b.addEventListener('click', function () { phraseTap(c.k); });
      c.el = b;
      chipBox.appendChild(b);
    });

    $('phrase-modal').setAttribute('data-phrase', phrase.en);
    $('phrase-modal').classList.add('show');
    S.enterLearn();
    stopRepeat();
    speakPhrase(phrase, 'normal');
    agentListenPulse();
  }

  function phraseSlots() { return [].slice.call($('pw-slots').children); }

  function phraseTap(k) {
    var g = phraseGate;
    if (!g || g.locked) return;
    var c = g.chips.filter(function (x) { return x.k === k; })[0];
    if (!c || c.used) return;
    if (g.filled.length >= g.words.length) return;

    c.used = true;
    c.el.classList.add('used');
    g.filled.push(c);
    var slots = phraseSlots();
    var pos = g.filled.length - 1;
    slots[pos].textContent = c.w;
    slots[pos].classList.add('fill');
    S.sfx.tick();
    phraseCheck();
  }

  function phraseRemoveAt(i) {
    var g = phraseGate;
    if (!g || g.locked) return;
    if (i >= g.filled.length) return;
    var c = g.filled[i];
    c.used = false;
    c.el.classList.remove('used');
    g.filled.splice(i, 1);
    var slots = phraseSlots();
    for (var j = 0; j < slots.length; j++) {
      var f = g.filled[j];
      slots[j].textContent = f ? f.w : '';
      slots[j].classList.toggle('fill', !!f);
    }
    S.sfx.click();
  }

  function phraseCheck() {
    var g = phraseGate;
    if (!g) return;
    if (g.filled.length < g.words.length) return;

    var got = g.filled.map(function (c) { return c.w; }).join(' ');
    if (got === g.phrase.en) {
      g.locked = true;
      S.sfx.gold();
      if (S.sfx.cheer) S.sfx.cheer();
      buzz([15, 40, 15]);
      var vw = findWord(g.phrase.verb);
      if (vw) recordSpell(vw);
      agentShow('praise', 1600);
      toast('口令正确！' + g.phrase.en + ' · 直升机已呼叫');
      setTimeout(closePhraseGate, 760);
      return;
    }

    /* 拼错：抖、慢速重念整句、清空重来；三次自动放行 */
    g.locked = true;
    g.fails++;
    S.sfx.error();
    agentShow('retry', 1600);
    var card = document.querySelector('#phrase-modal .pw-card');
    if (card) {
      card.classList.remove('shake');
      void card.offsetWidth;
      card.classList.add('shake');
    }
    speakPhrase(g.phrase, 'slow');
    var self = g;
    setTimeout(function () {
      if (phraseGate !== self) return;
      for (var i = 0; i < self.filled.length; i++) {
        self.filled[i].used = false;
        self.filled[i].el.classList.remove('used');
      }
      self.filled = [];
      var slots = phraseSlots();
      for (var j = 0; j < slots.length; j++) {
        slots[j].textContent = '';
        slots[j].classList.remove('fill');
      }
      self.locked = false;
      if (self.fails >= 3) {
        toast('口令已带过：' + self.phrase.en);
        setTimeout(closePhraseGate, 700);
      }
    }, 1100);
  }

  function closePhraseGate() {
    var g = phraseGate;
    phraseGate = null;
    stopRepeat();
    $('phrase-modal').classList.remove('show');
    S.exitLearn();
    if (g && g.onDone) g.onDone();
  }

  function openSpellGate(word, onDone) {
    if (!word) { onDone(); return; }
    var lv = state.level;
    var en = String(word.en).toLowerCase();
    var letters = en.split('');

    // 字母键：只打乱本词自己的字母，不塞干扰字母
    var keys = letters.map(function (ch, i) { return { ch: ch, k: i, used: false }; });
    keys = shuffle(keys);

    spellGate = { word: word, en: en, keys: keys, filled: [], fails: 0, onDone: onDone, locked: false };

    $('sp-img').src = wordTile(word).src;
    $('sp-zh').textContent = word.zh;
    $('sp-hint').textContent = '拼出这个单词，启动撤离';

    var slotBox = $('sp-slots');
    slotBox.innerHTML = '';
    for (var i = 0; i < letters.length; i++) {
      var slot = document.createElement('button');
      slot.className = 'sp-slot' + ('aeiou'.indexOf(letters[i]) >= 0 ? ' vowel' : '');
      slot.setAttribute('data-i', i);
      slot.addEventListener('click', function () {
        var idx = +this.getAttribute('data-i');
        removeLetterAt(idx);
      });
      slotBox.appendChild(slot);
    }

    var keyBox = $('sp-keys');
    keyBox.innerHTML = '';
    keys.forEach(function (k) {
      var b = document.createElement('button');
      b.className = 'sp-key';
      b.textContent = k.ch.toUpperCase();
      b.setAttribute('data-k', k.k);
      b.addEventListener('click', function () { tapLetter(k.k); });
      k.el = b;
      keyBox.appendChild(b);
    });

    $('spell-modal').setAttribute('data-word', en);   // 供自动化/回归读取
    $('spell-modal').classList.add('show');
    S.enterLearn();

    /* 撤离口令：先播中文引导，讲完 220ms 再接第一个英文词，绝不叠音。
       玩家提前点字母/按钮时调 stopRepeat，中文让位给英文。 */
    stopRepeat();
    var alive = function () { return !!(spellGate && spellGate.word === word && !spellGate.locked); };
    var startRep = function () {
      if (!alive()) return;
      if (!S.startWordRepeat) { S.speakWord(word.en, { mode: 'normal' }); return; }
      S.startWordRepeat(word.en, {
        maxRepeats: 3,
        gapMs: 1400,
        shouldContinue: alive
      });
    };
    agentShow('listen');
    var guided = S.playGuide
      ? S.playGuide('evac_spell', { thenDelay: 220, onEnded: startRep })
      : false;
    if (!guided) startRep();
  }

  function spellSlots() {
    return [].slice.call($('sp-slots').children);
  }

  function tapLetter(k) {
    if (!spellGate || spellGate.locked) return;
    stopRepeat();                    // 玩家开始作答，复读立即停
    var key = spellGate.keys.filter(function (x) { return x.k === k; })[0];
    if (!key || key.used) return;
    if (spellGate.filled.length >= spellGate.en.length) return;

    key.used = true;
    key.el.classList.add('used');
    spellGate.filled.push(key);

    var slots = spellSlots();
    var pos = spellGate.filled.length - 1;
    var sEl = slots[pos];
    sEl.textContent = key.ch.toUpperCase();
    sEl.classList.add('fill');
    S.sfx.tick();
    checkSpell();
  }

  function removeLetterAt(idx) {
    if (!spellGate || spellGate.locked) return;
    var seq = spellGate.filled.map(function (x) { return x.ch; }).join('');
    // 只允许撤掉「已填序列」里的位置，未到过的空格点不动
    if (idx >= spellGate.filled.length) return;

    var key = spellGate.filled[idx];
    key.used = false;
    key.el.classList.remove('used');
    spellGate.filled.splice(idx, 1);

    var slots = spellSlots();
    for (var i = 0; i < slots.length; i++) {
      var f = spellGate.filled[i];
      slots[i].textContent = f ? f.ch.toUpperCase() : '';
      slots[i].classList.toggle('fill', !!f);
    }
    spellGate.locked = false;
    S.sfx.click();
    void seq;
  }

  function checkSpell() {
    var g = spellGate;
    if (!g) return;
    if (g.filled.length < g.en.length) return;

    var got = g.filled.map(function (x) { return x.ch; }).join('');
    if (got === g.en) {
      g.locked = true;
      S.sfx.gold();
      if (S.sfx.cheer) S.sfx.cheer();
      buzz([15, 40, 15]);
      recordSpell(g.word);
      toast('口令正确！' + g.word.en + ' · 撤离通道开启');
      setTimeout(closeSpellGate, 620);
      return;
    }

    // 拼错：抖一下、慢速再念一遍、清空重拼；三次之后自动带过，绝不卡死
    stopRepeat();
    g.locked = true;
    g.fails++;
    agentShow('retry', 1600);        // 拼错：加油态 + 慢速重念
    var card = document.querySelector('#spell-modal .sp-card');
    if (card) {
      card.classList.remove('shake');
      void card.offsetWidth;
      card.classList.add('shake');
    }
    S.sfx.error();
    $('sp-hint').textContent = '再听一遍慢速，重新拼一次';
    S.speakWord(g.word.en, { mode: 'slow' });

    setTimeout(function () {
      if (!spellGate) return;
      if (spellGate.fails >= 3) {
        // 低龄兜底：直接给出正确拼写，平滑进结算
        var slots = spellSlots();
        for (var i = 0; i < slots.length; i++) {
          slots[i].textContent = spellGate.en.charAt(i).toUpperCase();
          slots[i].classList.add('fill', 'given');
        }
        recordSpell(spellGate.word);
        toast('跟着老师念一遍：' + spellGate.word.en);
        setTimeout(closeSpellGate, 1100);
        return;
      }
      clearSpell();
    }, 760);
  }

  function clearSpell() {
    if (!spellGate) return;
    spellGate.filled = [];
    spellGate.locked = false;
    var slots = spellSlots();
    for (var i = 0; i < slots.length; i++) {
      slots[i].textContent = '';
      slots[i].className = 'sp-slot' + ('aeiou'.indexOf(spellGate.en.charAt(i)) >= 0 ? ' vowel' : '');
    }
    spellGate.keys.forEach(function (k) { k.used = false; k.el.classList.remove('used'); });
  }

  function closeSpellGate() {
    if (!spellGate) return;
    stopRepeat();
    agentHide();
    var done = spellGate.onDone;
    spellGate = null;
    $('spell-modal').classList.remove('show');
    S.exitLearn();
    if (done) done();
  }

  /* ================================================================ 每日空投 */

  function todayStr() {
    var d = new Date();
    var m = ('0' + (d.getMonth() + 1)).slice(-2);
    var day = ('0' + d.getDate()).slice(-2);
    return d.getFullYear() + '-' + m + '-' + day;
  }

  function dailyDoneToday() {
    try { return localStorage.getItem(DAILY_KEY) === todayStr(); } catch (e) { return false; }
  }

  function updateDailyDot() {
    var dot = $('daily-dot');
    if (!dot) return;
    dot.classList.toggle('on', !dailyDoneToday());
  }

  function pickDailyWords(n) {
    var all = [];
    LEVELS.forEach(function (lv) { (lv.words || []).forEach(function (w) { all.push(w); }); });

    var pool = all.filter(function (w) {
      return state.trophies[w.id] && state.trophies[w.id].got;
    });
    if (pool.length < n) {
      all.forEach(function (w) { if (pool.indexOf(w) < 0) pool.push(w); });
    }

    var out = [];
    var push = function (w) { if (w && out.length < n && out.indexOf(w) < 0) out.push(w); };
    var now = Date.now();

    pool.filter(function (w) { return isBounty(w.id); }).forEach(push);      // 1 悬赏
    pool.slice().sort(function (a, b) {
      return (mrec(a.id).lastReviewAt || 0) - (mrec(b.id).lastReviewAt || 0);
    }).forEach(function (w) {
      if (now - (mrec(w.id).lastReviewAt || 0) >= GOLD_REVIEW_MS) push(w);   // 2 超 20h 未复习
    });
    pool.slice().sort(function (a, b) {
      return tierOf(a.id) - tierOf(b.id);
    }).forEach(push);                                                        // 3 品质最低
    shuffle(pool).forEach(push);                                             // 4 补齐

    return shuffle(out).slice(0, n);
  }

  function startDaily() {
    var words = pickDailyWords(5);
    if (!words.length) { toast('先去突围听几个单词'); return; }

    state.daily = true;
    state.tierBase = {};
    state.bountyCleared = [];
    words.forEach(function (w) { state.tierBase[w.id] = tierOf(w.id); });
    showScreen('screen-gunfight');
    document.body.classList.add('immersive');
    setHud('每日空投');

    var hint = $('gf-hint');
    if (hint) {
      hint.textContent = '每日空投 · 5 波快节奏，听发音点中正确目标';
      hint.classList.remove('fade');
      clearTimeout(startDaily._ht);
      startDaily._ht = setTimeout(function () { hint.classList.add('fade'); }, 3200);
    }

    updateThermalButtons();
    gf = new Gunfight(LEVELS[0], function (res) {
      gf = null;
      window.__gf = null;
      document.body.classList.remove('immersive');
      finishDaily(res);
    }, { daily: true, waves: 5, noElite: true, words: words });
    gf.holdFirst = true;
    gf.start();
    window.__gf = gf;
    /* 先放「空投降临」（带原声），播完/跳过后再播中文引导，最后开第 1 波 —— 声音不打架 */
    playCutscene('airdrop', function () {
      startWithGuide('daily_airdrop', function () { if (gf) gf.releaseFirst(); });
    });
  }

  function finishDaily(res) {
    var first = !dailyDoneToday();
    var coins = first ? 1000 : 200;

    if (first) {
      try { localStorage.setItem(DAILY_KEY, todayStr()); } catch (e) {}
      armory.consumables.thermal = (armory.consumables.thermal || 0) + 1;
      saveArmory();
    }

    // 零失误：这一局没打错的词直接升传世大金
    var flawless = 0;
    if ((res.wrongs || 0) === 0) {
      var seen = {};
      (res.hitWords || []).forEach(function (w) {
        if (seen[w.id]) return;
        seen[w.id] = 1;
        var before = tierOf(w.id);
        recordFlawless(w);
        if (before < 4 && tierOf(w.id) === 4) flawless++;
      });
    }

    var goldGain = state.goldBonus || 0;
    state.coins += coins;
    state.goldBonus = 0;
    persist();
    updateDailyDot();
    if (S.playBgm) S.playBgm('victory');

    showScreen('screen-evac');
    state.dailyEvac = true;
    setHud('空投补给');

    var words = [];
    var shownIds = {};
    (res.hitWords || []).forEach(function (w) {
      if (shownIds[w.id]) return;
      shownIds[w.id] = 1;
      words.push(w);
    });

    renderEvac({
      sub: '空投补给完成',
      total: coins + goldGain,
      chips: [
        { tone: 'gold', label: (first ? '首通 +' : '再练 +') + coins },
        first ? { tone: 'cyan', label: '透视卡 +1' } : null,
        flawless ? { tone: 'red', label: '零失误升大金 ' + flawless + ' 词' } : null
      ],
      words: words
    });
  }

  /* ================================================================ 撤离结算 */

  /* 本局成长角标：优先级 大金 > 悬赏解除 > 蓝 > 绿 > 新解锁 */
  function growthTag(id) {
    var base = (state.tierBase && state.tierBase[id]) || 0;
    var now = tierOf(id);
    if (now >= 4 && base < 4) return { cls: 'gold', label: '传世大金' };
    if ((state.bountyCleared || []).indexOf(id) >= 0) return { cls: 'red', label: '悬赏解除' };
    if (now >= 3 && base < 3) return { cls: 'blue', label: '↑ 蓝装' };
    if (now >= 2 && base < 2) return { cls: 'green', label: '↑ 绿装' };
    if (now >= 1 && base < 1) return { cls: 'new', label: '新解锁' };
    return null;
  }

  /* 大数字滚动递增 */
  function countUpGain(el, to) {
    if (!el) return;
    if (countUpGain._raf) cancelAnimationFrame(countUpGain._raf);
    el.classList.remove('pop');
    void el.offsetWidth;
    el.classList.add('pop');
    var t0 = performance.now(), dur = 720;
    (function step(ts) {
      var p = Math.min(1, (ts - t0) / dur);
      var e = 1 - Math.pow(1 - p, 3);
      el.textContent = '+' + Math.round(to * e);
      if (p < 1) countUpGain._raf = requestAnimationFrame(step);
      else el.textContent = '+' + Math.round(to);
    })(t0);
  }

  /* 三段式收获页：顶部战果、中部单词、底部操作 */
  function renderEvac(opt) {
    stopRepeat();
    agentShow('victory');             // 庆祝态常驻到离开结算页
    if (S.playGuide) setTimeout(function () { S.playGuide('victory'); }, 180);
    var sub = $('evac-sub');
    if (sub) sub.textContent = opt.sub || '';
    var bal = $('evac-balance');
    if (bal) bal.textContent = fmtNum(state.coins);

    var chips = $('evac-chips');
    if (chips) {
      chips.innerHTML = '';
      (opt.chips || []).forEach(function (c) {
        if (!c) return;
        var el = document.createElement('span');
        el.className = 'ec-chip ' + (c.tone || '');
        el.textContent = c.label;
        chips.appendChild(el);
      });
    }

    var grid = $('evac-words');
    grid.innerHTML = '';
    var list = opt.words || [];
    // 3 / 5 张时换列数，避免 2×2 或 4×1 里空一格
    grid.classList.toggle('n3', list.length === 3);
    grid.classList.toggle('n5', list.length === 5);
    list.forEach(function (w) {
      var tier = tierOf(w.id);
      var tag = growthTag(w.id);
      var card = document.createElement('button');
      card.className = 'evac-card q' + tier;
      card.innerHTML =
        (tag ? '<span class="ec-tag ' + tag.cls + '">' + tag.label + '</span>' : '') +
        '<span class="ec-crest"><i></i></span>' +
        '<span class="ec-en">' + phonics(w.en) + '</span>' +
        '<span class="ec-zh">' + w.zh + '</span>';
      card.addEventListener('click', function () {
        S.unlock();
        S.speakWord(w.en, { mode: 'normal' });
        card.classList.remove('read');
        void card.offsetWidth;
        card.classList.add('read');
      });
      grid.appendChild(card);
    });

    countUpGain($('evac-gain'), Math.max(0, opt.total || 0));
  }

  function startEvac() {
    stopRepeat();
    /* 直升机接应过场：播完/跳过才进撤离结算 */
    playCutscene('evac', function () { beginEvac(); });
  }

  function beginEvac() {
    var lv = state.level;
    var bub = $('word-bubble');
    if (bub) bub.classList.remove('show');
    var tt = $('toast');
    if (tt) tt.classList.remove('show');
    showScreen('screen-evac');
    S.setEnergy(false);

    /* 金币算法一律不动：基础 + 无伤 ×1.5，再乘空投 ×2；
       悬赏与大金在局内已经即时入账，这里只用于展示「本局总收获」。 */
    var base = state.runCoins + (lv.reward ? lv.reward.clear : 0);
    var cleanBonus = state.cleanRun ? Math.round(base * 0.5) : 0;
    var bounty = state.bountyBonus || 0;
    var goldPay = state.goldBonus || 0;
    var doubled = !!state.flareUsed;
    var total = (base + cleanBonus) * (doubled ? 2 : 1);
    var gained = total + bounty + goldPay;

    state.coins += total;
    state.runCoins = 0;
    state.bountyBonus = 0;
    state.goldBonus = 0;
    state.dailyEvac = false;

    if (state.unlocked < lv.id + 1) state.unlocked = Math.min(LEVELS.length, lv.id + 1);
    state.equip = Math.max(state.equip, lv.id + 1);
    persist();
    setHud('撤离成功');

    renderEvac({
      sub: '撤离成功 · ' + lv.name,
      total: gained,
      chips: [
        state.cleanRun ? { tone: 'gold', label: '无伤 ×1.5' } : null,
        doubled ? { tone: 'gold', label: '空投 ×2' } : null,
        bounty ? { tone: 'red', label: '悬赏 +' + bounty } : null,
        goldPay ? { tone: 'gold', label: '升大金 +' + goldPay } : null
      ],
      words: lv.words
    });
  }

  /* ================================================================ 流程 */

  function startLevel(index) {
    stopRepeat();
    state.levelIndex = index;
    state.level = LEVELS[index];
    ensureLevelAssets(state.level);   // 本关背景 + 4 个单词图，缺就现拉
    state.stage = 0;
    state.runCoins = 0;
    state.learned = [];
    state.flareUsed = false;   // 真正扣信号枪放到「出发突围」那一刻（装弹页才勾选）
    state.bountyBonus = 0;
    state.goldBonus = 0;
    state.cleanRun = false;
    state.spellDone = false;
    state.dailyEvac = false;
    state.daily = false;
    state.tierBase = {};
    state.bountyCleared = [];
    (state.level.words || []).forEach(function (w) { state.tierBase[w.id] = tierOf(w.id); });
    S.preload(state.level.words);
    // 预生成单词贴图，避免跑酷第一波箱子图案还没解码出来
    state.level.words.forEach(function (w) { wordTile(w); wordArt(w); });
    S.setEnergy(false);
    // 枪战模式不跑跑酷链：装弹 -> 枪战 8 波 -> 撤离
    state.flow = state.mode === 'gun' ? GUN_FLOW.slice() : state.level.flow.slice();
    runStage(state.flow[0]);
  }

  function runStage(name) {
    stopRepeat();
    switch (name) {
      case 'loadout': return startLoadout();
      case 'parkour': return startParkour();
      case 'gunfight': return startGunfight();
      case 'scope': return startScope();
      case 'cipher': return startCipher();
      case 'armory': return startArmory();
      case 'evac': return startEvac();
    }
  }

  function nextStage() {
    if (!state.level) return;
    state.stage++;
    var flow = state.flow || state.level.flow;
    if (state.stage >= flow.length) return;
    var nx = flow[state.stage];

    /* 撤离前的拼读口令：只拦一次，拼完直接进结算（不再 ++stage） */
    if (nx === 'evac' && !state.spellDone) {
      state.spellDone = true;
      /* S2：电台组句（整句拼装）；S1：单词拼读口令，老逻辑一字不动 */
      var phs = state.level.phrases || [];
      if (phs.length) {
        openPhraseGate(pick(phs), function () { runStage('evac'); });
        return;
      }
      var word = pickSpellWord();
      if (word) {
        openSpellGate(word, function () { runStage('evac'); });
        return;
      }
    }
    runStage(nx);
  }

  /* ================================================================ 初始化 */

  function init() {
    loadSave();
    loadArmory();
    loadMastery();
    updateShopDot();
    updateDailyDot();
    setupOrientation();
    bindParkourInput();
    bindThumbPads();
    setupFullscreen();
    loadAllArt();          // 枪模/无人机大图后台加载，没加载完自动走矢量
    loadCardManifest();    // 典藏卡清单（缺图不请求，杜绝 404）
    // 小特工四态预热（webp 优先，失败退 png）
    ['agent_listen', 'agent_praise', 'agent_retry', 'agent_victory'].forEach(function (n) {
      var im = new Image();
      im.onerror = function () { im.onerror = null; im.src = 'assets/' + n + '.png?v=anim1'; };
      im.src = 'assets/' + n + '.webp?v=anim1';
    });

    /* 切到后台/锁屏：立刻停掉复读与所有语音，回来不补播 */
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        stopRepeat();
        if (S.stopVoices) S.stopVoices();
        if (cutActive) cutStop(true);      // 切到后台：停视频并放行，回来不残留
      }
    });

    $('btn-music').addEventListener('click', function () {
      var on = S.toggleMusic();
      this.classList.toggle('off', !on);
      this.textContent = on ? '🎵' : '🔇';
      toast(on ? '音乐开' : '音乐关');
    });

    $('btn-replay').addEventListener('click', replayAny);

    $('btn-slow').addEventListener('click', replayAnySlow);

    /* ---- 横屏左栏主按钮：进入选中战区 ---- */
    var lpGo = $('lp-go');
    if (lpGo) lpGo.addEventListener('click', function () {
      var lv = pickedLevel();
      if (!lv || levelLocked(lv)) { S.sfx.error(); return; }
      S.sfx.click();
      startLevel(lv.id - 1);
    });

    /* ---- 玩法切换：跑酷突围 / 枪战模式 ---- */
    var seg = $('mode-seg');
    if (seg) {
      seg.addEventListener('click', function (e) {
        var b = e.target;
        while (b && b !== seg && !(b.className && String(b.className).indexOf('ms-btn') >= 0)) b = b.parentNode;
        if (!b || b === seg) return;
        var m = b.getAttribute('data-mode');
        if (!m || m === state.mode) return;
        state.mode = m;
        try { localStorage.setItem(MODE_KEY, m); } catch (err) {}
        S.sfx.tick();
        renderModeSeg();
        renderPick();
        toast(m === 'gun' ? '枪战模式：8 波掩体点射' : '跑酷突围：听音切道');
      });
    }

    /* ---- 赛季切换：S1 基础战区 / S2 进阶战区 ---- */
    var sseg = $('season-seg');
    if (sseg) {
      sseg.addEventListener('click', function (e) {
        var b = e.target;
        while (b && b !== sseg && !(b.className && String(b.className).indexOf('ss-btn') >= 0)) b = b.parentNode;
        if (!b || b === sseg) return;
        var sn = b.getAttribute('data-season');
        if (!sn || sn === state.season) return;
        state.season = sn === 's2' ? 's2' : 's1';
        /* 切赛季后落到「本季已解锁的最高一关」：回来就能接着打，而不是回到第一关 */
        var first = null, lastOpen = null;
        LEVELS.forEach(function (lv) {
          if ((lv.season || 's1') !== state.season) return;
          if (!first) first = lv;
          if (lv.id <= state.unlocked) lastOpen = lv;
        });
        var target = lastOpen || first;
        if (target) state.pick = target.id;
        persist();
        S.sfx.tick();
        renderLobby();
        var topS2 = 0;
        LEVELS.forEach(function (lv) { if ((lv.season || 's1') === 's2') topS2 = Math.max(topS2, lv.id); });
        toast(state.season === 's2'
          ? 'S2 进阶战区 · 已开放到第 ' + (topS2 || 0) + ' 关'
          : 'S1 基础战区：六个战区');
      });
    }

    /* ---- 局内补给：透视卡 / 双倍空投 ---- */
    var ptBtn = $('pk-thermal');
    if (ptBtn) ptBtn.addEventListener('click', function () { S.sfx.click(); useThermal(); });
    var gtBtn = $('gf-thermal');
    if (gtBtn) gtBtn.addEventListener('click', function () { S.sfx.click(); useThermal(); });
    var flareChip = $('flare-chip');
    if (flareChip) flareChip.addEventListener('click', function () {
      if ((armory.consumables.flare || 0) <= 0) return;
      state.flareOn = !state.flareOn;
      S.sfx.tick();
      updateFlareChip();
    });

    /* ---- 每日空投 ---- */
    var dailyBtn = $('btn-daily');
    if (dailyBtn) dailyBtn.addEventListener('click', function () {
      S.unlock();
      S.sfx.click();
      startDaily();
    });

    /* ---- 拼读口令的再听 / 慢速 ---- */
    var spSay = $('sp-say');
    if (spSay) spSay.addEventListener('click', function () {
      if (!spellGate) return;
      S.sfx.click();
      var g = spellGate, w = g.word;
      if (!S.startWordRepeat) { S.speakWord(w.en, { mode: 'normal' }); return; }
      S.startWordRepeat(w.en, {
        maxRepeats: 3, gapMs: 1400,
        shouldContinue: function () { return !!(spellGate && spellGate === g && !g.locked); }
      });
    });
    var spSlow = $('sp-slow');
    if (spSlow) spSlow.addEventListener('click', function () {
      if (!spellGate) return;
      S.sfx.click();
      stopRepeat();
      S.speakWord(spellGate.word.en, { mode: 'slow' });
    });

    /* ---- 军火库 ---- */
    $('btn-shop').addEventListener('click', function () {
      S.sfx.click();
      renderArmoryScreen();
    });
    $('shop-back').addEventListener('click', function () {
      S.sfx.click();
      renderLobby();
    });
    var shopTabs = $('shop-tabs');
    if (shopTabs) {
      shopTabs.addEventListener('click', function (e) {
        var b = e.target;
        while (b && b !== shopTabs && !(b.getAttribute && b.getAttribute('data-cat'))) b = b.parentNode;
        if (!b || b === shopTabs) return;
        shopCat = b.getAttribute('data-cat');
        S.sfx.tick();
        renderShop();
      });
    }

    /* ---- 战利品词库 ---- */
    $('btn-vault').addEventListener('click', function () {
      S.sfx.click();
      renderVault();
    });

    /* ---- 云同步 ---- */
    function paintCloud(st, session, err) {
      var pill = $('btn-cloud');
      if (!pill) return;
      var label = $('cloud-label');
      pill.dataset.state = st;
      var map = {
        boot: '云同步', offline: '云不可用', out: '登录同步',
        syncing: '同步中…', ready: '已同步', error: '同步失败'
      };
      label.textContent = map[st] || '云同步';
      pill.title = err || (session && session.user && session.user.name) || '';
    }

    if (window.MetroCloud) {
      window.MetroCloud.onChange(paintCloud);
      setTimeout(function () { window.MetroCloud.restore(); }, 1200);
    } else {
      paintCloud('offline');
    }

    $('btn-cloud').addEventListener('click', function () {
      S.sfx.click();
      var st = window.MetroCloud ? window.MetroCloud.status().state : 'offline';
      if (st === 'offline') { toast('云服务组件没加载出来，检查网络后刷新'); return; }
      if (st === 'out') { $('cloud-modal').classList.add('show'); return; }
      if (st === 'ready' || st === 'error') {
        window.MetroCloud.pull();
        toast('正在与云端同步…');
      }
    });

    $('cm-cancel').addEventListener('click', function () {
      S.sfx.click();
      $('cloud-modal').classList.remove('show');
    });

    $('cm-login').addEventListener('click', function () {
      S.sfx.click();
      $('cloud-modal').classList.remove('show');
      if (window.MetroCloud) window.MetroCloud.signIn();
    });

    $('cloud-modal').addEventListener('click', function (e) {
      if (e.target === this) this.classList.remove('show');
    });

    /* ---- 音频兜底 ----
       微信 / iOS 有时会把 AudioContext 一直挂在 suspended：手势也点了、按钮也点了，
       就是没声音。这里在 document 上兜一层（任意触摸都试着解锁），
       600ms 后仍挂起就明确告诉用户原因，而不是让他对着一片安静猜。 */
    (function audioWatchdog() {
      var nudged = 0;
      function kick() {
        S.unlock();
        if (nudged > 1) return;
        nudged++;
        setTimeout(function () {
          var st = S.audioState ? S.audioState() : null;
          if (!st || st.ctx === 'suspended') {
            toast('系统把声音压住了：检查手机侧边静音键，或再点一下屏幕');
          }
        }, 600);
      }
      ['touchend', 'click', 'pointerup'].forEach(function (ev) {
        document.addEventListener(ev, kick, { capture: true, passive: true });
      });
    })();

    $('vault-back').addEventListener('click', function () {
      S.sfx.click();
      renderLobby();
    });

    var chips = document.querySelectorAll('.vault-filters:not(.vault-season) .vf-chip');
    for (var ci = 0; ci < chips.length; ci++) {
      chips[ci].addEventListener('click', function () {
        S.sfx.click();
        vaultFilter = this.dataset.f;
        for (var j = 0; j < chips.length; j++) chips[j].classList.toggle('on', chips[j] === this);
        renderVault();
      });
    }

    var vsBox = $('vault-season');
    if (vsBox) {
      var vsChips = vsBox.querySelectorAll('.vf-chip');
      for (var vi = 0; vi < vsChips.length; vi++) {
        vsChips[vi].addEventListener('click', function () {
          S.sfx.click();
          vaultSeason = this.getAttribute('data-s') === 's2' ? 's2' : 's1';
          renderVault();
        });
      }
    }

    var pwSay = $('pw-say');
    if (pwSay) pwSay.addEventListener('click', function () {
      if (!phraseGate) return;
      S.sfx.click();
      speakPhrase(phraseGate.phrase, 'normal');
      agentListenPulse();
    });
    var pwSlow = $('pw-slow');
    if (pwSlow) pwSlow.addEventListener('click', function () {
      if (!phraseGate) return;
      S.sfx.click();
      speakPhrase(phraseGate.phrase, 'slow');
      agentListenPulse();
    });

    $('tm-say').addEventListener('click', function () {
      if (!curTrophy) return;
      S.sfx.click();
      S.speakWord(curTrophy.word.en, { mode: 'normal' });
    });

    /* 慢速拼读：逐字母读一遍，再整词收尾，像老师带读 */
    $('tm-slow').addEventListener('click', function () {
      if (!curTrophy) return;
      S.sfx.click();
      var w = String(curTrophy.word.en).toLowerCase();
      // 640ms 而不是 560ms：w 读作 double-u，比单字母长得多，
      // 间隔太挤会被下一次 cancel 掐断，听起来就是碎音。
      var gap = 640;
      S.stopVoices();                       // 先清掉正在播的整词，别叠着念
      for (var i = 0; i < w.length; i++) {
        (function (ch, k) {
          setTimeout(function () { S.letter(ch); }, k * gap);
        })(w.charAt(i), i);
      }
      // 收尾多留 520ms，等最后一个字母念完再进整词
      setTimeout(function () { S.speakWord(w, { mode: 'slow' }); }, w.length * gap + 520);
    });

    $('scope-replay').addEventListener('click', function () {
      S.sfx.click();
      var ask = scopeStage && scopeStage.currentAsk;
      if (ask) {
        stopRepeat();
        if (!S.startWordRepeat) S.speakWord(ask.en, { mode: 'normal' });
        else S.startWordRepeat(ask.en, {
          maxRepeats: 3, gapMs: 1100,
          shouldContinue: function () {
            return !!(scopeStage && !scopeStage.dead && scopeStage.currentAsk === ask);
          }
        });
      }
      if (navigator.vibrate) { try { navigator.vibrate(10); } catch (e) {} }
    });

    $('tm-close').addEventListener('click', closeTrophy);
    $('trophy-modal').addEventListener('click', function (e) {
      if (e.target === this) closeTrophy();
    });

        $('btn-evac-home').addEventListener('click', function () { S.sfx.click(); renderLobby(); });
    $('btn-evac-again').addEventListener('click', function () {
      S.sfx.click();
      if (state.dailyEvac) { state.dailyEvac = false; startDaily(); return; }
      startLevel(state.levelIndex);
    });

    window.addEventListener('resize', function () {
      if (pk) pk.resize();
    });

    /* ---- 开屏封面 ---- */
    (function setupSplash() {
      var img = $('splash-img');
      /* src 已在 HTML 里写好（配合 preload），覆盖图与 JS 并行下载；
         这里只负责 webp 失败时依次退到 png / jpg。 */
      /* 双版海报：出错时按当前朝向退到 jpg/png，再不行就交给 CSS 底色 */
      var suffix = isLandscape() ? 'landscape' : 'portrait';
      var tries = [
        'assets/splash_' + suffix + '.webp?v=pubg3',
        'assets/splash_' + suffix + '.jpg',
        'assets/splash_' + suffix + '.png',
        'assets/splash_portrait.webp?v=pubg3'
      ];
      var i = 0;
      img.onerror = function () {
        i++;
        if (i < tries.length) img.src = tries[i];
        else img.onerror = null;
      };

      var sp = $('screen-splash');

      /* 微信 / iOS 的要求：音频必须由用户手势触发。
         开屏页第一次触摸就把 AudioContext 解锁并起 BGM，
         这样「一碰就有音乐」，点进战场时直接叠拉栓 + 低音重击。 */
      /* 开屏 BGM：一进页面就试着起。被自动播放策略拦下时，
         下载完成/页面可见/任何一次手势都会再试，直到真的出声为止。
         同一个轨名重复调用是幂等的，不会叠出第二条音轨。 */
      var leavingSplash = false;
      function splashLive() {
        var el = $('screen-splash');
        return !!(el && el.classList.contains('active'));
      }
      function startSplashBgm() {
        if (leavingSplash) return;          // 已经点了进入，别再往回切歌
        if (!splashLive()) return;
        if (S.playBgm) S.playBgm('splash');
      }
      startSplashBgm();
      [0, 260, 700, 1400, 2600, 4200].forEach(function (ms) {
        setTimeout(startSplashBgm, ms);
      });

      /* 开屏别闲着：把大厅曲先拉到本地，进场时直接起播，不用干等 2MB。
         延迟 1.2s 再拉，先让开屏曲把自己的 1MB 抢下来。 */
      setTimeout(function () {
        if (S.preloadBgm) S.preloadBgm('lobby');
      }, 1200);

      var primed = false;
      function primeAudio() {
        if (leavingSplash) return;
        if (primed) return;
        if (!splashLive()) { S.unlock(); primed = true; return; }
        primed = true;
        S.unlock();
        if (S.playBgm) S.playBgm('splash'); else S.setMusicOn(true);
      }
      /* 任意手势都接管：点空白、滑动、按键都算，不要求点中某个按钮 */
      ['pointerdown', 'touchstart', 'touchend', 'click', 'keydown', 'wheel', 'touchmove', 'scroll']
        .forEach(function (ev) {
          document.addEventListener(ev, primeAudio, { passive: true, capture: true });
        });
      document.addEventListener('visibilitychange', function () {
        if (!document.hidden) startSplashBgm();
      });
      window.addEventListener('pageshow', startSplashBgm);
      window.addEventListener('focus', startSplashBgm);

      /* 微信内嵌浏览器：桥接就绪后允许放行音频，这是不点也能出声的唯一路子 */
      document.addEventListener('WeixinJSBridgeReady', function () {
        try { S.unlock(); } catch (e) {}
        startSplashBgm();
      }, false);

      var entering = false;
      var btn = $('btn-enter');
      btn.addEventListener('click', function () {
        if (entering) return;
        entering = true;
        leavingSplash = true;

        // 微信/iOS 必须在用户手势里解锁并起播，这一次点击是唯一可靠的机会。
        // 大厅曲已预载完毕，playBgm 会在手势内同步 play()，不能拖到 780ms 的动画回调里
        S.unlock();
        if (S.playBgm) S.playBgm('lobby');
        S.sfx.bolt();
        setTimeout(function () { S.sfx.subDrop(); }, 85);

        sp.classList.add('boom');
        $('splash-flash').classList.add('on');

        setTimeout(function () { sp.classList.add('out'); }, 250);
        setTimeout(function () {
          renderLobby();
          if (S.playBgm) S.playBgm('lobby');   // 大厅入场即起 BGM（同曲续播）
          sp.classList.remove('active');
          sp.style.display = 'none';
          // 进入大厅的中文欢迎语：每会话一次
          setTimeout(function () { guideOncePlay('welcome'); }, 260);
        }, 780);
      });
    })();

    loadAssets(function () {
      $('boot').classList.add('hide');
      // 封面图上已印着「正在加载... 100%」和进度条，等它读完了再淡入按钮
      setTimeout(function () {
        var b = $('btn-enter');
        if (b) b.classList.add('show');
      }, 520);
    });
  }

  window.GameApp = {
    init: init,
    startLevel: startLevel,
    nextStage: nextStage,
    debugStage: function (name) { runStage(name); },
    getState: function () { return state; },
    getParkour: function () { return pk; },
    getScope: function () { return scopeStage; },
    getGun: function () { return gf; },
    /* 回归专用：仅 ?debug=1 直接弹一次传世大金典藏卡 */
    _gold: function (id) {
      if (!/[?&]debug=1/.test(location.search)) return null;
      var w = null;
      LEVELS.forEach(function (lv) { (lv.words || []).forEach(function (x) { if (x.id === id) w = x; }); });
      if (!w) return null;
      openGoldCard(w, 800);
      return true;
    },
    /* 回归专用：仅 ?debug=1 可直接记一次答题，验证悬赏/升金闭环 */
    _mark: function (id, ok, ms) {
      if (!/[?&]debug=1/.test(location.search)) return null;
      var w = null;
      LEVELS.forEach(function (lv) {
        (lv.words || []).forEach(function (x) { if (x.id === id) w = x; });
      });
      if (!w) return null;
      markWord(w, !!ok, ms || 0);
      return JSON.parse(JSON.stringify(mrec(id)));
    },
    wordTile: wordTile,
    /* 回归专用：仅 ?debug=1 导出某词的方牌图（查看卡面合成效果） */
    _tile: function (id) {
      if (!/[?&]debug=1/.test(location.search)) return null;
      var w = null;
      LEVELS.forEach(function (lv) { (lv.words || []).forEach(function (x) { if (x.id === id) w = x; }); });
      if (!w) return null;
      return wordArt(w).toDataURL ? wordArt(w).toDataURL('image/png') : null;
    },
    phonics: phonics,
    artReady: function () {
      var out = {};
      ['gun_default', 'gun_gold', 'gun_frost', 'drone_normal', 'drone_elite']
        .forEach(function (n) { out[n] = !!art(n); });
      return out;
    }
  };
})();
