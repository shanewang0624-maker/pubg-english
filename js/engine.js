/* ==========================================================================
 * js/engine.js —— 2.5D 地铁跑酷 / 开镜 / 密码箱 / 拼读装枪 引擎
 * ========================================================================== */

(function () {
  'use strict';

  var LEVELS = window.METRO_LEVELS;
  var ASSET_LIST = window.METRO_ASSET_LIST;
  var S = window.Sound;

  /* ================================================================ 工具 */

  function $(id) { return document.getElementById(id); }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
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
  var VOWELS = 'aeiou';

  /* 自然拼读分色：元音珊瑚红，辅音深蓝 */
  function phonics(en) {
    return String(en).split('').map(function (c) {
      var v = VOWELS.indexOf(c.toLowerCase()) >= 0;
      return '<span class="' + (v ? 'ch-v' : 'ch-c') + '">' + c + '</span>';
    }).join('');
  }

  /* ================================================================ 存档 */

  var SAVE_KEY = 'metro_escape_en_v2';

  var state = {
    coins: 0,
    unlocked: 1,
    equip: 1,
    weak: [],
    levelIndex: 0,
    level: null,
    stage: 0,
    runCoins: 0,
    learned: []
  };

  function loadSave() {
    try {
      var raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return;
      var d = JSON.parse(raw);
      state.coins = d.coins || 0;
      state.unlocked = clamp(d.unlocked || 1, 1, LEVELS.length);
      state.equip = d.equip || 1;
      state.weak = Array.isArray(d.weak) ? d.weak : [];
    } catch (e) {}
  }

  function persist() {
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify({
        coins: state.coins,
        unlocked: state.unlocked,
        equip: state.equip,
        weak: state.weak
      }));
    } catch (e) {}
  }

  /* ================================================================ 资源 */

  var IMG = {};
  var assetsReady = false;
  var ASSET_VER = '8';   // 素材版本号，改图后 +1 让微信不吃旧缓存

  function loadAssets(done) {
    var total = ASSET_LIST.length, settled = 0, called = false;
    function finish() {
      if (called) return;
      if (settled >= total) { called = true; assetsReady = true; done(); }
    }
    function tryExt(name, i) {
      var ext = i === 0 ? 'webp' : 'png';
      var img = new Image();
      img.onload = function () { IMG[name] = img; settled++; finish(); };
      img.onerror = function () {
        if (i === 0) tryExt(name, 1);
        else { IMG[name] = null; settled++; finish(); }
      };
      img.src = 'assets/' + name + '.' + ext + '?v=' + ASSET_VER;
    }
    ASSET_LIST.forEach(function (n) { tryExt(n, 0); });

    // 兜底：3.5 秒还没加载完也先让游戏跑起来
    setTimeout(function () {
      if (!called) { called = true; assetsReady = true; done(); }
    }, 3500);
  }

  function img(name) { return IMG[name] || null; }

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

  function showScreen(id) {
    var list = document.querySelectorAll('.screen');
    for (var i = 0; i < list.length; i++) list[i].classList.remove('active');
    var el = $(id);
    if (el) el.classList.add('active');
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

  function renderLobby() {
    state.runCoins = 0;
    showScreen('screen-lobby');
    setHud('地铁逃生');
    S.setEnergy(false);

    $('lobby-coins').textContent = state.coins;
    $('lobby-equip').textContent = 'Lv.' + state.equip;

    var box = $('level-cards');
    box.innerHTML = '';
    LEVELS.forEach(function (lv, i) {
      var locked = lv.id > state.unlocked;
      var card = document.createElement('button');
      card.className = 'level-card' + (locked ? ' locked' : '');
      card.innerHTML =
        '<div class="lc-badge">第 ' + lv.id + ' 关</div>' +
        '<div class="lc-name">' + lv.name + '</div>' +
        '<div class="lc-tag">' + lv.tagline + '</div>' +
        '<div class="lc-words">' + lv.words.slice(0, 4).map(function (w) {
          return '<span class="lc-word">' + phonics(w.en) + '</span>';
        }).join('') + '</div>' +
        '<div class="lc-go">' + (locked ? '🔒 未解锁' : '出发 →') + '</div>';
      card.addEventListener('click', function () {
        if (locked) { S.sfx.error(); toast('先通关第 ' + (lv.id - 1) + ' 关才能解锁'); return; }
        S.sfx.click();
        startLevel(i);
      });
      box.appendChild(card);
    });
  }

  /* ================================================================ 战前装弹 / 学词 */

  function startLoadout() {
    var lv = state.level;
    showScreen('screen-loadout');
    setHud('战前装弹');
    $('loadout-title').textContent = '第 ' + lv.id + ' 关 · ' + lv.name;
    $('loadout-sub').textContent = '点开每张卡听真人发音，四个都听完才能出发';
    $('btn-loadout-go').disabled = true;

    var read = {};
    var grid = $('loadout-cards');
    grid.innerHTML = '';

    lv.words.forEach(function (w) {
      var card = document.createElement('button');
      card.className = 'load-card';
      card.innerHTML =
        '<img class="load-img" alt="' + w.en + '">' +
        '<div class="load-en">' + phonics(w.en) + '</div>' +
        '<div class="load-zh">' + w.zh + '</div>' +
        '<div class="load-check">点击装弹</div>';
      card.querySelector('img').src = wordTile(w).src;
      card.addEventListener('click', function () {
        S.unlock();
        S.sfx.click();
        S.speak(w.en, 0.96);
        bubble(w, 1500);
        read[w.id] = true;
        card.classList.add('read');
        card.querySelector('.load-check').textContent = '✅ ' + w.en;
        if (Object.keys(read).length >= lv.words.length) {
          $('btn-loadout-go').disabled = false;
          S.sfx.gold();
        }
      });
      grid.appendChild(card);
    });

    $('btn-loadout-go').onclick = function () {
      S.sfx.bolt();
      nextStage();
    };
  }

  /* ================================================================ 2.5D 跑酷 */

  // 实拍背景的灭点约在画面 55% 处，本引擎的地平线与之对齐
  var HORIZON_RATIO = 0.54;
  var BASE_RATIO = 0.955;   // 人物下沉，给中间道留出可见窗口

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
    this.particles = [];
    this.flyers = [];
    this.shake = 0;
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
  }

  Parkour.prototype.buildPlan = function () {
    var cfg = this.cfg;
    var n = cfg.waves;
    var words = shuffle(this.level.words);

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
    this.horizonY = this.H * HORIZON_RATIO;
    this.baseY = this.H * BASE_RATIO;
    this.laneW = this.W * 0.30;
    this.cx = this.W / 2;
    this.backdrop = null;
  };

  Parkour.prototype.start = function () {
    var self = this;
    this.resize();
    this.nextWaveIn = 0.5;
    S.preload(this.level.words);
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
    this.spawnWave();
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
    if (this.raf) cancelAnimationFrame(this.raf);
  };

  /* ------------------------------------------------ 生成与判定 */

  Parkour.prototype.spawnWave = function () {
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
    setTimeout(function () { if (!self.dead) S.speak(ask.en, 0.96); }, 140);
  };

  Parkour.prototype.pass = function (obj) {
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
    obj.resolved = true;
    obj.z = -0.4;
    this.combo++;
    this.comboMax = Math.max(this.comboMax, this.combo);
    this.coins += obj.value;
    state.runCoins = this.coins;

    var p = this.project(0, obj.lane);
    this.burst(p.x, p.y - 30, obj.kind === 'gold' ? 26 : 18, obj.kind === 'gold' ? '#fbbf24' : '#d9a066', obj.kind === 'gold' ? 'gold' : 'wood');
    this.flyers.push({ x: p.x, y: p.y - 30, t: 0 });

    if (obj.kind === 'gold') { S.sfx.gold(); } else { S.sfx.metal(); }
    this.shake = Math.max(this.shake, 5);
    S.speak(obj.word.en, 1.0);
    bubble(obj.word, 1600);

    if (this.cfg.gold && this.backpack.length < 6) {
      this.backpack.push(obj.word);
      this.renderBackpack();
    }

    this.showCombo();
    if (this.combo > 0 && this.combo % 3 === 0) {
      if (this.combo % 6 === 0) { S.sfx.cheer2(); toast('Unstoppable! 连对 ' + this.combo + ' 个'); }
      else { S.sfx.cheer(); toast('Awesome! 连对 ' + this.combo + ' 个'); }
    }
    setHud('跑酷');
  };

  Parkour.prototype.showCombo = function () {
    if (this.combo < 2) return;
    var el = $('pk-combo');
    el.textContent = 'x' + this.combo;
    el.classList.add('show');
    // 只在 x3 / x5 的整数倍闪一下金光，其余时候安静地显示数字
    if (this.combo % 3 === 0 || this.combo % 5 === 0) {
      el.classList.remove('flash');
      void el.offsetWidth;
      el.classList.add('flash');
    }
    clearTimeout(this._comboTimer);
    this._comboTimer = setTimeout(function () { el.classList.remove('show'); }, 1600);
  };

  Parkour.prototype.shieldBounce = function (obj) {
    obj.fails = (obj.fails || 0) + 1;
    this.combo = 0;
    this.shake = 7;
    S.sfx.shield();
    var p = this.project(0.05, obj.lane);
    this.burst(p.x, p.y - 40, 20, '#60a5fa', 'shield');

    if (this.currentAsk) {
      bubble(this.currentAsk, 2200);
      S.speak(this.currentAsk.en, 0.7);
    }

    if (obj.fails >= 4) {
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
    if (this.finished) {
      this.finishT += dt;
      this.updateParticles(dt);
      if (this.finishT > 1.6 && !this._done) {
        this._done = true;
        this.destroy();
        this.onDone({ coins: this.coins, comboMax: this.comboMax, backpack: this.backpack });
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
        S.speak(this.currentAsk.en, 0.78);
      }
    } else {
      this.slow = lerp(this.slow, 1, Math.min(1, dt * 5));
      $('pk-bullet').classList.remove('show');
    }

    var dz = this.cfg.baseSpeed * dt * this.slow + this.cfg.baseSpeed * 0.28 * dt;
    this.bgScroll += dz;      // 背景与障碍物共用这个推进量，速度天然一致
    for (var k = 0; k < this.objects.length; k++) {
      if (!this.objects[k].resolved) this.objects[k].z -= dz;
    }

    // 终点信号烟
    if (this.waveIndex >= this.plan.length && this.objects.filter(function (o) { return !o.resolved; }).length === 0) {
      if (!this.finished) {
        this.finished = true;
        this.finishT = 0;
        $('pk-bullet').classList.remove('show');
        $('pk-arrow').classList.remove('show');
        S.sfx.upgrade();
        toast('撤离信号烟已点燃！');
      }
      return;
    }

    this.resolveAt();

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

    $('pk-progress').textContent = Math.min(this.waveIndex, this.cfg.waves) + ' / ' + this.cfg.waves;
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
    // 跑动尘土
    if (!this.finished && Math.random() < 0.28) {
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
   * 全部必须走这里 —— 之前枕木用 2.4、箱子用 2.0、流光用 k²，
   * 同一个 z 算出三个位置和三种速度，箱子就像浮在静止地面上自己下滑。
   * z=1.0 是地平线消失点，z=0 是玩家脚下的判定线。 */
  var PROJ_K = 2.0;

  function projP(z) {
    return 1 / (1 + Math.max(0, z) * PROJ_K);
  }

  Parkour.prototype.project = function (z, lane) {
    var p = projP(z);
    return {
      x: this.cx + (lane || 0) * this.laneW * p,
      y: this.horizonY + (this.baseY - this.horizonY) * p,
      s: p
    };
  };

  /* ------------------------------------------------ 渲染 */

  Parkour.prototype.render = function () {
    var c = this.ctx, W = this.W, H = this.H, self = this;
    c.save();
    if (this.shake > 0) {
      c.translate(rnd(-this.shake, this.shake) * 0.5, rnd(-this.shake, this.shake) * 0.5);
    }

    this.drawBackdrop(c, W, H);
    this.drawTrack(c, W, H);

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

    if (this.finished) this.drawEvac(c, W, H);

    c.restore();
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
      var vy = this.horizonY - bg.height * scale * 0.07;   // 灭点画布位置（实测图内 0.48 高）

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
      var SPAN = 3.0, COUNT = 26, GAP = SPAN / COUNT;
      var scroll = this.bgScroll % GAP;
      c.save();
      c.fillStyle = th.rail;
      for (var q = 0; q < COUNT; q++) {
        var qz = SPAN - q * GAP - scroll;
        if (qz < 0.02 || qz > SPAN) continue;
        var pp = projP(qz);
        var yy = hy + (by - hy) * pp;
        var hw = this.laneW * 1.45 * pp;
        // 越近越清楚：远处淡、近处实，才有纵深
        c.globalAlpha = 0.05 + 0.30 * pp;
        c.fillRect(this.cx - hw, yy, hw * 2, Math.max(1, 7 * pp));
      }
      c.restore();

      /* 两侧墙壁流光：也放进 z 空间，走同一个 projP，与木箱同速。
         这是「身临其境」最直接的来源——枕木给节奏，流光给速度。 */
      var SP2 = 2.4, CT2 = 18, GAP2 = SP2 / CT2;
      var sc2 = this.bgScroll % GAP2;
      c.save();
      c.lineCap = 'round';
      for (var w = 0; w < CT2; w++) {
        var wz = SP2 - w * GAP2 - sc2;
        if (wz < 0.05 || wz > SP2) continue;
        var wp = projP(wz);
        var wy = hy + (by - hy) * wp;
        for (var sd = -1; sd <= 1; sd += 2) {
          var px = this.cx + sd * this.laneW * 1.75 * wp;
          var len = 6 + 40 * wp;
          c.globalAlpha = 0.05 + 0.40 * wp;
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
      var p = 1 / (1 + (1 - f) * 5.4);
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
    // 实拍背景自带铁轨与枕木，再画一遍会变成双重轨道
    if (img(this.level.bg)) return;

    var th = this.level.theme;
    var hy = this.horizonY, by = H;

    // 地面
    var g = c.createLinearGradient(0, hy, 0, by);
    g.addColorStop(0, th.floor[1]);
    g.addColorStop(1, th.floor[0]);
    c.fillStyle = g;
    c.beginPath();
    c.moveTo(this.cx - this.laneW * 1.62, hy);
    c.lineTo(this.cx + this.laneW * 1.62, hy);
    c.lineTo(this.cx + this.laneW * 1.95, by);
    c.lineTo(this.cx - this.laneW * 1.95, by);
    c.closePath();
    c.fill();

    // 枕木：由远及近
    var phase = (performance.now() / 1000 * 1.25) % 1;
    var sleepers = [];
    for (var i = 0; i < 20; i++) {
      var z = ((i + 1 - phase) % 20) / 20;
      if (z < 0.02) continue;
      sleepers.push(z);
    }
    sleepers.sort(function (a, b) { return b - a; });
    sleepers.forEach(function (z) {
      var p = 1 / (1 + z * 2.4);
      var y = hy + (by - hy) * p;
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
  };

  Parkour.prototype.drawObject = function (c, o) {
    if (o.z < -0.05) return;
    var p = this.project(o.z, o.lane);
    var s = p.s;
    var th = (this.level && this.level.theme) || {};
    var baseSize = this.W * 0.225;   // 箱子收一点，给人物让出比例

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
    // 保底可视尺寸：严格透视下远处箱子只有 30px 出头，铭牌上的单词根本看不清。
    // 角色占了画面下方 28%，箱子靠近时必然从它身上掠过——所以关键是「提前可见」：
    // 让远箱够大，玩家在箱子还远时就完成判断，靠近被挡也不影响。
    var size = Math.max(baseSize * s, this.W * 0.16);

    // 落地接触阴影：随纵深缩放 + 柔边渐变，箱子才像压在地上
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

    var artKey = o.kind === 'gold' ? 'prop_gold' : 'prop_crate';
    var art = trim(img(artKey), artKey);
    var artW, artH;

    if (art) {
      var k = Math.min(size / art.w, size / art.h);
      artW = art.w * k;
      artH = art.h * k;
      // 环境色描边：让贴图边缘吃进隧道的光，不再像一张贴纸浮在画面上
      c.save();
      if (th.rim) { c.shadowColor = th.rim; c.shadowBlur = Math.max(3, artW * 0.085); }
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
      var tile = wordTile(o.word);
      var hintBorder = o.isAsk && o.fails >= 1;

      // 贴图是 3/4 视角，正面偏右，铭牌中心跟着右移。
      // 远处箱子像素少，铭牌占比随距离放大，保证单词在远处也能认出来。
      var pw = artW * Math.min(0.92, 0.46 + (1 - s) * 0.34);
      var ph = pw * 0.76;
      var pcx = p.x + artW * 0.13;
      var pcy = p.y - artH * 0.45;

      // 铭牌底板
      c.save();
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
      ao.addColorStop(1, 'rgba(0,0,0,0.58)');
      c.fillStyle = ao;
      c.fillRect(pcx - pw / 2, pcy - ph / 2, pw, ph);
      c.restore();

      // 金边：答错一次后加粗发光
      c.strokeStyle = hintBorder ? 'rgba(245,185,66,1)' : 'rgba(245,185,66,0.42)';
      c.lineWidth = (hintBorder ? 3.2 : 1.3) * s + 0.7;
      if (hintBorder) { c.shadowColor = 'rgba(245,185,66,0.85)'; c.shadowBlur = 14; }
      roundRect(c, pcx - pw / 2, pcy - ph / 2, pw, ph, 3 * s + 1);
      c.stroke();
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
   * 由 hero_run1/run2 两帧关键帧插值生成：16 列 x 8 行，单格 80x128，
   * 每格已按 alpha 包围盒裁到贴边（底对齐），所以能直接以脚底为基线绘制。
   * 一个循环 = 6 个完整步态 = 12 步 -> 每步 128/12 帧。 */
  var RUN_SHEET = { cols: 16, rows: 8, cw: 65, ch: 128, frames: 128, cycles: 6 };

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
    var heroH = this.H * 0.252;   // 受限于「地平线到脚下只有 37% 画面高」，28% 会挡死中间道

    // 影子：跳得越高越淡越小。用径向渐变做柔边，纯色椭圆会像一块贴上去的黑斑
    var shR = this.W * 0.105 * (1 - jumpOff / (this.H * 0.62));
    var shRy = Math.max(2, 8 * (1 - jumpOff / (this.H * 0.62)));
    var shA = Math.max(0.08, 0.42 - (jumpOff / (this.H * 0.5)) * 0.28);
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

  function bindParkourInput() {
    var canvas = $('pk-canvas');
    var sx = 0, sy = 0, down = false;
    var THRESH = 28;          // 滑动 28px 即触发，不等抬手指

    canvas.addEventListener('pointerdown', function (e) {
      sx = e.clientX; sy = e.clientY; down = true;
    }, { passive: true });

    /* 跟手：pointermove 里就判方向并立刻执行，不用等手指抬起。
       触发后把起点重置到当前位置，所以一次按住可以连续滑（左右左右）。 */
    canvas.addEventListener('pointermove', function (e) {
      if (!down || !pk) return;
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

    $('pk-replay').addEventListener('click', function () {
      S.sfx.click();
      if (pk && pk.currentAsk) S.speak(pk.currentAsk.en, 0.85);
    });

    window.addEventListener('keydown', function (e) {
      if (!pk || !$('screen-parkour').classList.contains('active')) return;
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') pkMove(-1);
      else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') pkMove(1);
      else if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') pkJump();
      else if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') pkSlide();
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
    var next = clamp(pk.heroLane + dir, 0, 2);
    if (next === pk.heroLane) return;
    pk.heroLane = next;
    pk.sideKick = dir;      // 触发侧倾冲击，让左右换道有动作而不是滑过去
    pk.sideT = 1;
    S.sfx.whoosh();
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
    setHud('跑酷');
    pk = new Parkour(lv, function (res) {
      state.runCoins = res.coins;
      state.learned = lv.words.slice();
      pk = null;
      nextStage();
    });
    pk.start();
    showSwipeGuide();
  }

  /* ================================================================ 开镜点射 */

  function startScope() {
    var lv = state.level;
    var cfg = lv.scope;
    showScreen('screen-scope');
    setHud('开镜');

    var idx = 0, locked = false, wrong = 0;
    var order = shuffle(lv.words);
    var roundWords = [];
    for (var i = 0; i < cfg.rounds; i++) roundWords.push(order[i % order.length]);

    $('scope-tip').textContent = '4x 倍镜已开启 · 听发音点机器人';

    function render() {
      var ask = roundWords[idx];
      var isGold = cfg.goldRound && idx === cfg.goldRound;
      var nOpt = cfg.options;
      var others = shuffle(lv.words.filter(function (w) { return w.id !== ask.id; })).slice(0, nOpt - 1);
      var pool = shuffle([ask].concat(others));

      $('scope-progress').textContent = (idx + 1) + ' / ' + cfg.rounds;
      $('scope-title').textContent = isGold ? '💰 大金机器人' : '🤖 巡逻机器人';

      var grid = $('scope-grid');
      grid.innerHTML = '';
      grid.style.gridTemplateColumns = nOpt >= 3 ? 'repeat(3,1fr)' : 'repeat(2,1fr)';
      locked = false;
      wrong = 0;

      pool.forEach(function (w, i) {
        var card = document.createElement('button');
        card.className = 'bot-card' + (isGold ? ' gold' : '');
        var face = trimmedSrc('prop_bot');
        card.innerHTML =
          '<div class="bot-tag">' +
            (face ? '<img class="bot-face" src="' + face + '" alt="">' : (isGold ? '💰' : '🤖')) +
            ' <span>#' + (i + 1) + '</span>' +
          '</div>' +
          '<img class="bot-main" alt="' + w.en + '">' +
          '<div class="bot-name">TARGET</div>';
        card.querySelector('.bot-main').src = wordTile(w).src;
        card.addEventListener('click', function () {
          if (locked) return;
          S.sfx.laser();
          if (w.id === ask.id) {
            locked = true;
            card.classList.add('hit');
            S.sfx.gold();
            S.speak(ask.en, 1.0);
            bubble(ask, 1800);
            var gain = isGold ? lv.reward.goldHit : lv.reward.hit;
            state.runCoins += gain;
            setHud('开镜');
            $('scope-tip').textContent = '命中！+' + gain;
            setTimeout(function () {
              idx++;
              if (idx >= cfg.rounds) { nextStage(); }
              else { render(); }
            }, 760);
          } else {
            wrong++;
            card.classList.add('miss');
            S.sfx.error();
            bubble(ask, 1800);
            S.speak(ask.en, 0.72);
            $('scope-tip').textContent = wrong >= 2 ? '看金色边：正确的是它' : '再听一遍，别急';
            if (wrong >= 2) {
              var around = grid.querySelectorAll('.bot-card');
              for (var k = 0; k < around.length; k++) {
                if (around[k].querySelector('.bot-main').src === wordTile(ask).src) around[k].classList.add('hint');
              }
            }
          }
        });
        grid.appendChild(card);
      });

      setTimeout(function () { S.speak(ask.en, 0.96); }, 220);
    }

    render();
  }

  /* ================================================================ 密码箱（第 2 关） */

  function startCipher() {
    var lv = state.level;
    var cfg = lv.cipher;
    showScreen('screen-cipher');
    setHud('密码箱');

    var idx = 0;
    var gained = 0;

    // 密码箱用实拍图，缺图时退回 emoji
    var safeSrc = trimmedSrc('prop_safe');
    $('cipher-safe').innerHTML = safeSrc ? '<img src="' + safeSrc + '" alt="safe">' : '🔒';

    function render() {
      var clue = cfg.clues[idx];
      $('cipher-clue').innerHTML = '<div class="clue-emoji">' + clue.hint + '</div><div class="clue-text">' + clue.text + '</div>';
      $('cipher-status').textContent = '线索 ' + (idx + 1) + ' / ' + cfg.clues.length + ' · 每对一条开一节锁';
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
        btn.innerHTML = '<img alt=""><div class="co-en">' + phonics(w.en) + '</div><div class="co-zh">' + w.zh + '</div>';
        btn.querySelector('img').src = wordTile(w).src;
        btn.addEventListener('click', function () {
          if (done) return;
          if (w.id === clue.answer) {
            done = true;
            btn.classList.add('right');
            S.sfx.metal();
            S.speak(w.en, 1.0);
            bubble(w, 1600);
            gained += 1000;
            state.runCoins += 1000;
            setHud('密码箱');
            $('cipher-status').textContent = '咔哒！一节锁开了 +1000';
            setTimeout(function () {
              idx++;
              if (idx >= cfg.clues.length) {
                $('cipher-safe').classList.add('open');
                S.sfx.gold();
                $('cipher-status').textContent = '金库箱全开！+' + gained + ' 金币';
                setTimeout(nextStage, 1200);
              } else {
                render();
              }
            }, 800);
          } else {
            btn.classList.add('wrong');
            S.sfx.error();
            bubble(answer, 1800);
            S.speak(answer.en, 0.7);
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
    chips.forEach(function (c) {
      var b = document.createElement('button');
      b.className = 'part-chip';
      b.textContent = c.ch.toUpperCase();
      b.addEventListener('click', function () {
        if (done || c.used) return;
        S.letter(c.ch);
        var need = letters[filled.length];
        if (c.ch === need) {
          c.used = true;
          filled.push(c.ch);
          b.classList.add('used');
          var slot = slotBox.children[filled.length - 1];
          slot.innerHTML = '<span class="gs-ch ' + (VOWELS.indexOf(c.ch) >= 0 ? 'ch-v' : 'ch-c') + '">' + c.ch + '</span>';
          slot.classList.add('filled');
          S.sfx.bolt();
          $('armory-status').textContent = '咔！装好第 ' + filled.length + ' 个配件';
          if (filled.length === letters.length) {
            done = true;
            S.sfx.upgrade();
            S.speak(target, 0.95);
            bubble(lv.words.filter(function (w) { return w.id === target; })[0], 2200);
            state.runCoins += cfg.rewardCoins;
            setHud('军械库');
            $('armory-word').classList.add('glow');
            $('armory-status').textContent = '枪械完成！+' + cfg.rewardCoins + '，火力升级';
            setTimeout(nextStage, 1800);
          }
        } else {
          S.sfx.error();
          $('armory-status').textContent = '顺序不对，从第一个字母重来';
          b.classList.add('shake');
          setTimeout(function () { b.classList.remove('shake'); }, 400);
          filled = [];
          var slots = slotBox.children;
          for (var i = 0; i < slots.length; i++) {
            slots[i].innerHTML = '<span class="gs-empty">' + (i + 1) + '</span>';
            slots[i].classList.remove('filled');
          }
          chips.forEach(function (x) { x.used = false; });
          var all = chipBox.querySelectorAll('.part-chip');
          for (var j = 0; j < all.length; j++) all[j].classList.remove('used');
        }
      });
      chipBox.appendChild(b);
    });
  }

  /* ================================================================ 撤离结算 */

  function startEvac() {
    var lv = state.level;
    showScreen('screen-evac');
    S.setEnergy(false);

    var total = state.runCoins + (lv.reward ? lv.reward.clear : 0);
    state.coins += total;
    state.runCoins = 0;

    if (state.unlocked < lv.id + 1) state.unlocked = Math.min(LEVELS.length, lv.id + 1);
    state.equip = Math.max(state.equip, lv.id + 1);
    persist();
    setHud('撤离成功');

    $('evac-title').textContent = '撤离成功 · ' + lv.name;
    $('evac-coins').textContent = total;
    $('evac-total').textContent = state.coins;
    $('evac-equip').textContent = 'Lv.' + state.equip;

    var grid = $('evac-words');
    grid.innerHTML = '';
    lv.words.forEach(function (w) {
      var item = document.createElement('button');
      item.className = 'evac-word';
      item.innerHTML =
        '<img alt="">' +
        '<div class="ew-en">' + phonics(w.en) + '</div>' +
        '<div class="ew-zh">' + w.zh + '</div>';
      item.querySelector('img').src = wordTile(w).src;
      item.addEventListener('click', function () {
        S.sfx.click();
        S.speak(w.en, 0.96);
        bubble(w, 1400);
        item.classList.add('read');
      });
      grid.appendChild(item);
    });
  }

  /* ================================================================ 流程 */

  function startLevel(index) {
    state.levelIndex = index;
    state.level = LEVELS[index];
    state.stage = 0;
    state.runCoins = 0;
    state.learned = [];
    S.preload(state.level.words);
    // 预生成单词贴图，避免跑酷第一波箱子图案还没解码出来
    state.level.words.forEach(function (w) { wordTile(w); });
    S.setEnergy(false);
    runStage(state.level.flow[0]);
  }

  function runStage(name) {
    switch (name) {
      case 'loadout': return startLoadout();
      case 'parkour': return startParkour();
      case 'scope': return startScope();
      case 'cipher': return startCipher();
      case 'armory': return startArmory();
      case 'evac': return startEvac();
    }
  }

  function nextStage() {
    if (!state.level) return;
    state.stage++;
    var flow = state.level.flow;
    if (state.stage >= flow.length) return;
    runStage(flow[state.stage]);
  }

  /* ================================================================ 初始化 */

  function init() {
    loadSave();
    bindParkourInput();

    $('btn-music').addEventListener('click', function () {
      var on = S.toggleMusic();
      this.classList.toggle('off', !on);
      this.textContent = on ? '🎵' : '🔇';
      toast(on ? '音乐开' : '音乐关');
    });

    $('btn-replay').addEventListener('click', function () {
      S.sfx.click();
      var w = pk && pk.currentAsk ? pk.currentAsk : null;
      if (w) S.speak(w.en, 1.0);
      else S.replayLast(1.0);
    });

    $('btn-slow').addEventListener('click', function () {
      S.sfx.click();
      var w = pk && pk.currentAsk ? pk.currentAsk : null;
      if (w) { S.speak(w.en, 0.72); bubble(w, 1800); }
      else S.replayLast(0.72);
    });

    $('btn-evac-home').addEventListener('click', function () { S.sfx.click(); renderLobby(); });
    $('btn-evac-again').addEventListener('click', function () {
      S.sfx.click();
      startLevel(state.levelIndex);
    });

    window.addEventListener('resize', function () {
      if (pk) pk.resize();
    });

    loadAssets(function () {
      $('boot').classList.add('hide');
      renderLobby();
    });
  }

  window.GameApp = {
    init: init,
    startLevel: startLevel,
    nextStage: nextStage,
    debugStage: function (name) { runStage(name); },
    getState: function () { return state; },
    getParkour: function () { return pk; },
    wordTile: wordTile,
    phonics: phonics
  };
})();
