/* ==========================================================================
 * js/audio.js —— 4 层音频系统
 *
 * 层 1  BGM：Web Audio 合成战术电子节拍（默认 22% 音量，节拍随冲刺加快）
 * 层 2  动作/环境音效：切道、跳跃、落地、拉栓、开镜、激光、开箱、大金
 * 层 3  正反馈欢呼：连对 3 词触发，和弦 + 语音喊话
 * 层 4  英文真人发音：预加载 <audio>（有道美式），断网回退 speechSynthesis
 *
 * 微信特殊处理：WeixinJSBridgeReady + 首次触摸双通道解锁。
 * ========================================================================== */

window.Sound = (function () {
  'use strict';

  /* 资源版本号：跟随 <script src="js/audio.js?v=NN"> 的指纹走。
     换了音频文件只要升页面版本号，浏览器就会重新拉，不会被旧缓存顶住。 */
  var ASSET_V = (function () {
    var s = document.currentScript;
    if (!s) { var all = document.getElementsByTagName('script'); s = all[all.length - 1]; }
    var m = s && s.src && /[?&]v=(\d+)/.exec(s.src);
    return m ? m[1] : '';
  })();
  /* 单词发音包单独一套版本号：换了英式录音就升这个，不必动整页指纹 */
  var WORD_VER = 'uk2';
  /* S2 素材按批次挂版本号：第 7 关 s2_1、第 8 关 s2_2，S1 的 24 词仍走 uk2。
     电台短句文件名统一 p_ 前缀，也在这张表里。 */
  var S2_VER = {
    open: 's2_1', find: 's2_1', look: 's2_1', hide: 's2_1',
    'p_open_box': 's2_1', 'p_find_map': 's2_1',
    go: 's2_2', stop: 's2_2', fast: 's2_2', safe: 's2_2',
    'p_run_fast': 's2_2', 'p_stop_hide': 's2_2',
    big: 's2_3', hot: 's2_3', cold: 's2_3', good: 's2_3',
    'p_big_bag': 's2_3', 'p_gold_star': 's2_3'
  };
  function wordUrl(name, ext) {
    var base = String(name).replace(/_slow$/, '');
    var v = S2_VER[base] || WORD_VER;
    return 'assets/audio/' + name + '.' + ext + '?v=' + v;
  }

  function av(url) {
    if (!ASSET_V) return url;
    return url + (url.indexOf('?') < 0 ? '?' : '&') + 'v=' + ASSET_V;
  }

  var ctx = null;
  var master = null, musicGain = null, sfxGain = null, voiceGain = null;

  var musicOn = true;
  var sfxOn = true;
  var musicTimer = null;
  var step = 0;
  var nextNoteTime = 0;
  var bpm = 126;   // 大厅/跑酷行军节奏；决赛圈升到 138
  var MUSIC_VOL = 0.42, MUSIC_DUCK = 0.03;   // 报词时压到 3%：单词要绝对听得清，节拍只留一点底
  var running = false;

  var unlocked = false;
  var pool = {};             // word -> HTMLAudioElement
  var lastWord = '';

  /* ------------------------------------------------------------------ 基础 */

  function ensureCtx() {
    if (ctx) return ctx;
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try {
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 1.0;
      master.connect(ctx.destination);

      musicGain = ctx.createGain();
      musicGain.gain.value = MUSIC_VOL;     // 层 1 常态 30%
      musicGain.connect(master);

      sfxGain = ctx.createGain();
      sfxGain.gain.value = 0.65;      // 第二优先级：操作反馈音 65%
      sfxGain.connect(master);

      voiceGain = ctx.createGain();
      voiceGain.gain.value = 1;
      voiceGain.connect(master);

      // 被系统挂起后再恢复时，把音乐重新接上
      ctx.onstatechange = function () {
        if (ctx.state === 'running' && musicOn && !running) startMusic();
      };
    } catch (e) {
      ctx = null;
    }
    return ctx;
  }

  /* iOS / 微信里 BGM（Web Audio）会被系统静音键直接掐掉，
     而 <audio> 发音不受影响。audioSession = 'playback' 能让 Web Audio
     忽略静音键，这是 iOS 16.4+ 才有但很关键的一个开关。 */
  function claimAudioSession() {
    try {
      if (navigator.audioSession && navigator.audioSession.type !== 'playback') {
        navigator.audioSession.type = 'playback';
      }
    } catch (e) {}
  }

  /* 解锁：必须在用户手势里调用一次 */
  function unlock() {
    claimAudioSession();
    ensureCtx();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(function () {});
      // iOS 经典解锁：在手势里播一个 1 采样的静音 buffer，之后才真正出声
      try {
        var b = ctx.createBuffer(1, 1, 22050);
        var src = ctx.createBufferSource();
        src.buffer = b;
        src.connect(ctx.destination);
        src.start(0);
      } catch (e) {}
    }
    if (!unlocked) {
      unlocked = true;
      // 静音播一下已预热的语音资源，让移动端放行后续播放
      var warm = Object.keys(wordPool).map(function (k) { return wordPool[k]; })
        .concat(Object.keys(pool).map(function (k) { return pool[k]; }));
      warm.forEach(function (a) {
        try {
          a.muted = true;
          var p = a.play();
          if (p && p.then) {
            p.then(function () { a.pause(); a.currentTime = 0; a.muted = false; })
             .catch(function () { a.muted = false; });
          } else {
            a.pause(); a.currentTime = 0; a.muted = false;
          }
        } catch (e) { a.muted = false; }
      });
    }
    // 文件轨在加载中（bgmPending）就先等一下，别让合成器和它撞车
    if (musicOn && !running && !curEl && !bgmPending) startMusic();
  }

  /* ------------------------------------------------------------------ 层 1 BGM */

  function noiseBuffer(dur) {
    var n = Math.floor(ctx.sampleRate * dur);
    var buf = ctx.createBuffer(1, n, ctx.sampleRate);
    var d = buf.getChannelData(0);
    for (var i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  function kick(t) {
    var o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(130, t);
    o.frequency.exponentialRampToValueAtTime(46, t + 0.16);
    g.gain.setValueAtTime(0.5, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
    o.connect(g); g.connect(musicGain);
    o.start(t); o.stop(t + 0.22);
  }

  function hat(t, vol) {
    var src = ctx.createBufferSource();
    src.buffer = noiseBuffer(0.05);
    var hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 7000;
    var g = ctx.createGain();
    g.gain.setValueAtTime(vol || 0.12, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
    src.connect(hp); hp.connect(g); g.connect(musicGain);
    src.start(t); src.stop(t + 0.06);
  }

  function bass(t, freq, dur) {
    var o = ctx.createOscillator(), g = ctx.createGain(), lp = ctx.createBiquadFilter();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(freq, t);
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(420, t);
    lp.frequency.exponentialRampToValueAtTime(180, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.22, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(lp); lp.connect(g); g.connect(musicGain);
    o.start(t); o.stop(t + dur + 0.02);
  }

  function pad(t, freqs, dur) {
    freqs.forEach(function (f) {
      var o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'triangle';
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.045, t + 0.25);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      o.connect(g); g.connect(musicGain);
      o.start(t); o.stop(t + dur + 0.05);
    });
  }

  /* 战术小军鼓：噪声主体 + 一点体内共鸣，用在二、四拍 */
  function snare(t, vol) {
    var src = ctx.createBufferSource();
    src.buffer = noiseBuffer(0.14);
    var bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1900;
    bp.Q.value = 0.9;
    var g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.13);
    src.connect(bp); bp.connect(g); g.connect(musicGain);
    src.start(t); src.stop(t + 0.15);

    var o = ctx.createOscillator(), og = ctx.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(190, t);
    o.frequency.exponentialRampToValueAtTime(120, t + 0.08);
    og.gain.setValueAtTime(vol * 0.55, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
    o.connect(og); og.connect(musicGain);
    o.start(t); o.stop(t + 0.12);
  }

  /* 史诗铜管：锯齿波 + 快速"咬"起音 + 低通下扫，几个音叠一起才有厚度 */
  function brass(t, freqs, dur, vol) {
    for (var k = 0; k < freqs.length; k++) {
      var f = freqs[k];
      for (var d = -1; d <= 1; d += 2) {          // 两个轻微失谐的振荡器，更宽
        var o = ctx.createOscillator(), g = ctx.createGain(), lp = ctx.createBiquadFilter();
        o.type = 'sawtooth';
        o.frequency.value = f * (1 + d * 0.004);
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(2400, t);
        lp.frequency.exponentialRampToValueAtTime(900, t + dur);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(vol, t + 0.035);      // 铜管的咬合感
        g.gain.setValueAtTime(vol * 0.82, t + dur * 0.55);
        g.gain.exponentialRampToValueAtTime(0.001, t + dur);
        o.connect(lp); lp.connect(g); g.connect(musicGain);
        o.start(t); o.stop(t + dur + 0.05);
      }
    }
  }

  /* 8 小节和弦进行（D 大调）：D - A - Bm - G - D - A - G - A
     大调 + 铜管长音 + 正拍底鼓 = 和平精英大厅那种史诗战术感 */
  var PROG = [
    { root: 73.42, chord: [293.66, 369.99, 440.00] },   // D
    { root: 110.00, chord: [220.00, 277.18, 329.63] },  // A
    { root: 123.47, chord: [246.94, 293.66, 369.99] },  // Bm
    { root: 98.00, chord: [196.00, 246.94, 293.66] },   // G
    { root: 73.42, chord: [293.66, 369.99, 440.00] },   // D
    { root: 110.00, chord: [220.00, 277.18, 329.63] },  // A
    { root: 98.00, chord: [196.00, 246.94, 293.66] },   // G
    { root: 110.00, chord: [220.00, 277.18, 329.63] }   // A
  ];

  var BAR = 16;   // 每小节 16 个十六分音符

  function scheduleStep(i, t) {
    var bar = Math.floor(i / BAR) % 8;
    var s = i % BAR;
    var ch = PROG[bar];
    var beat = (60 / bpm);

    // 底鼓：四四拍正拍，重低音撑住
    if (s === 0 || s === 4 || s === 8 || s === 12) kick(t);

    // 军鼓：二、四拍；第 7 小节末尾加三连滚奏，推向下一轮
    if (s === 4 || s === 12) snare(t, 0.17);
    if (bar === 6 && s >= 13) snare(t, 0.07 + (s - 12) * 0.035);

    // 踩镲
    if (s % 2 === 0) hat(t, 0.07);
    if (s % 4 === 2) hat(t, 0.12);

    // 贝斯：根音律动 + 八度跳，锯齿+低通
    if (s === 0 || s === 3) bass(t, ch.root, 0.22);
    else if (s === 6) bass(t, ch.root * 2, 0.15);
    else if (s === 8 || s === 11) bass(t, ch.root, 0.22);
    else if (s === 14) bass(t, ch.root * 1.5, 0.13);

    // 铜管主题：每小节一个和弦长音、一个高音应答、一个上行琶音
    if (s === 0) brass(t, ch.chord, beat * 1.15, 0.050);
    if (s === 6) brass(t, [ch.chord[2]], beat * 0.45, 0.046);
    if (s === 10) {
      for (var k = 0; k < 3; k++) brass(t + k * 0.05, [ch.chord[k] * 2], beat * 0.34, 0.040);
    }
  }

  function tick() {
    if (!ctx || !running) return;
    var ahead = 0.12;
    while (nextNoteTime < ctx.currentTime + ahead) {
      scheduleStep(step, nextNoteTime);
      nextNoteTime += (60 / bpm) / 4;
      step++;
    }
  }

  /* ---------------------------------------------------------- 本地 BGM（多轨）
   * 约定：assets/audio/bgm/<lobby|run|boss|victory>.mp3（或 .ogg）
   * 有文件就走文件 + 300ms 交叉淡化；没有就回落到上面的合成器。
   * 缺失结果缓存在 missingFile，一个文件一个会话只探一次，不会反复 404。 */
  var BGM_TRACKS = {
    splash:  { file: 'splash',  vol: 0.30, loop: true },   // 开屏专用曲，单曲循环
    lobby:   { file: 'lobby',   vol: 0.28, loop: true },
    run:     { file: 'run',     vol: 0.25, loop: true },
    boss:    { file: 'boss',    vol: 0.28, loop: true },
    victory: { file: 'victory', vol: 0.35, loop: false }
  };

  var missingFile = {};        // 'bgm:lobby' / 'sfx:coin' -> true
  var curEl = null, curName = null, bgmPending = false;
  var bgmPendName = null;      // 正在载入的轨道名：同一轨重复调用别再建第二个元素
  var bgmWant = null;          // 最后一次请求的轨道：载入回来时已切走就丢弃
  var bgmSwitching = false;    // 正在做「先停旧、再起新」的交接

  function fadeTo(el, target, ms, done) {
    if (!el) { if (done) done(); return; }
    clearInterval(el.__fade);
    var from = el.volume, t0 = Date.now();
    if (ms <= 0) { el.volume = target; if (done) done(); return; }
    el.__fade = setInterval(function () {
      var k = Math.min(1, (Date.now() - t0) / ms);
      el.volume = Math.max(0, Math.min(1, from + (target - from) * k));
      if (k >= 1) { clearInterval(el.__fade); if (done) done(); }
    }, 16);
  }

  /* 预载：只建元素并下载，不播。playBgm 之后直接复用同一个元素，
     所以从开屏切大厅时不用再等 2MB 下完。 */
  var trackPool = {};          // file -> Audio

  function preloadBgm(name) {
    var tr = BGM_TRACKS[name];
    if (!tr) return;
    if (trackPool[tr.file] || missingFile['bgm:' + name]) return;
    var a = new Audio();
    a.preload = 'auto';
    a.__track = tr.file;
    a.loop = !!tr.loop;
    a.setAttribute('playsinline', '');
    a.addEventListener('error', function () {
      missingFile['bgm:' + name] = true;
      delete trackPool[tr.file];
    }, { once: true });
    a.src = av('assets/audio/bgm/' + tr.file + '.mp3');
    trackPool[tr.file] = a;
  }

  function makeTrackEl(track, cb) {
    /* 已经预热过：直接交出去，等它可播再回调 */
    var pre = trackPool[track.file];
    if (pre) {
      if (pre.readyState >= 3) { cb(pre); return; }
      pre.addEventListener('canplaythrough', function () { cb(pre); }, { once: true });
      return;
    }
    var exts = ['mp3', 'ogg'], i = 0;
    (function next() {
      if (i >= exts.length) { cb(null); return; }
      var a = new Audio();
      a.preload = 'auto';
      a.__track = track.file;
      a.loop = !!track.loop;
      a.setAttribute('playsinline', '');
      a.src = av('assets/audio/bgm/' + track.file + '.' + exts[i++]);
      a.addEventListener('canplaythrough', function () { cb(a); }, { once: true });
      a.addEventListener('error', function () { next(); }, { once: true });
    })();
  }

  /* 场景切换：同曲续播不重头；不同曲 300ms 淡出旧的、淡入新的 */
  function playBgm(name) {
    var tr = BGM_TRACKS[name];
    if (!tr) return null;
    /* 交接进行中（旧曲正在淡出）：此时重复调用不能再触发一次 play，
       否则新曲会在旧曲还没停时就开始播 */
    if (bgmSwitching) return name;

    if (curName === name && curEl) {
      if (curEl.paused && musicOn) {
        try { var pr = curEl.play(); if (pr && pr.catch) pr.catch(function () {}); } catch (e) {}
      }
      return name;
    }
    if (missingFile['bgm:' + name]) { synthFor(name); return name; }
    if (bgmPendName === name) return name;      // 同一轨正在载入，直接等它

    bgmWant = name;
    bgmPendName = name;
    bgmPending = true;
    makeTrackEl(tr, function (el) {
      if (bgmPendName === name) bgmPendName = null;
      bgmPending = false;
      if (bgmWant !== name) {                   // 载入期间已经切走：这个元素作废
        bgmSwitching = false;
        if (el) { try { el.pause(); el.removeAttribute('src'); el.load(); } catch (e0) {} }
        return;
      }
      if (!el) {
        missingFile['bgm:' + name] = true;
        /* 文件轨没有：先把上一首收掉，再让合成器接管，避免两路音乐叠在一起 */
        if (curEl) {
          var dead = curEl;
          curEl = null; curName = null;
          try { dead.pause(); } catch (e1) {}
        }
        synthFor(name);
        return;
      }
      var old = curEl;
      el.volume = 0;

      /* 先让上一首淡出停住，再起新曲：两首不重叠（哪怕只有 300ms） */
      var startNew = function () {
        bgmSwitching = false;
        curEl = el; curName = name;
        if (musicOn) {
          try { var pp = el.play(); if (pp && pp.catch) pp.catch(function () {}); } catch (e) {}
        }
        /* 切曲时如果正在报词/讲引导，淡入目标就是闪避电平，别盖住语音 */
        fadeTo(el, ducked ? DUCK_LEVEL : tr.vol, 260);
        stopMusic();               // 文件接管后合成器让位，避免两路齐响
      };

      bgmSwitching = true;
      if (old && old !== el) {
        fadeTo(old, 0, 180, function () {
          try { old.pause(); } catch (e) {}
          /* 开屏曲是预载过的大文件，切走就释放，别让它继续占内存/带宽 */
          if (old.__track === 'splash') {
            try { old.removeAttribute('src'); old.load(); } catch (e2) {}
          }
          startNew();
        });
      } else {
        startNew();
      }
    });
    return name;
  }

  /* 没有文件时的程序化兜底：只按场景调 BPM，其余照旧 */
  function synthFor(name) {
    bpm = (name === 'boss') ? 138 : 126;
    if (musicOn && !curEl) startMusic();
  }

  function bgmVolume() {
    if (curName && BGM_TRACKS[curName]) return BGM_TRACKS[curName].vol;
    return MUSIC_VOL;
  }

  function startMusic() {
    if (!ensureCtx() || running) return;
    running = true;
    nextNoteTime = ctx.currentTime + 0.1;
    step = 0;
    musicTimer = setInterval(tick, 25);
  }

  function stopMusic() {
    running = false;
    if (musicTimer) { clearInterval(musicTimer); musicTimer = null; }
  }

  function setMusicOn(on) {
    musicOn = !!on;
    sfxOn = musicOn;                 // 全局开关同时管 BGM 与 SFX
    if (musicOn) {
      if (curEl) {
        try {
          curEl.volume = ducked ? DUCK_LEVEL : (learnHold ? LEARN_BGM : bgmVolume());
          curEl.play();
        } catch (e) {}
      } else {
        startMusic();
      }
      if (musicGain) musicGain.gain.value = ducked ? DUCK_LEVEL : MUSIC_VOL;
    } else {
      // 静音必须立刻掐掉中英文语音与所有复读定时器
      stopVoices();
      if (curEl) { try { curEl.pause(); } catch (e) {} }
      stopMusic();
    }
    return musicOn;
  }


  function toggleMusic() { return setMusicOn(!musicOn); }

  /* 冲刺 / 决赛圈加速 */
  function setEnergy(high) {
    bpm = high ? 138 : 126;   // 决赛圈开镜提速，肾上腺素
  }

  /* ------------------------------------------------------------------ 层 2 音效 */

  function tone(freq, dur, type, vol, slideTo) {
    if (!ensureCtx()) return;
    var t = ctx.currentTime;
    var o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(vol == null ? 0.16 : vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(sfxGain);
    o.start(t); o.stop(t + dur + 0.02);
  }

  function noiseBurst(dur, f0, f1, vol, type) {
    if (!ensureCtx()) return;
    var t = ctx.currentTime;
    var src = ctx.createBufferSource();
    src.buffer = noiseBuffer(dur);
    var bp = ctx.createBiquadFilter();
    bp.type = type || 'bandpass';
    bp.frequency.setValueAtTime(f0, t);
    bp.frequency.exponentialRampToValueAtTime(Math.max(80, f1), t + dur);
    bp.Q.value = 1.2;
    var g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(bp); bp.connect(g); g.connect(sfxGain);
    src.start(t); src.stop(t + dur + 0.02);
  }

  var SFX_PROC = {
    click: function () { tone(640, 0.07, 'sine', 0.12, 820); },
    whoosh: function () { noiseBurst(0.2, 1400, 260, 0.26); },
    jump: function () { tone(320, 0.2, 'sine', 0.15, 760); noiseBurst(0.16, 900, 2200, 0.1); },
    land: function () { tone(130, 0.14, 'sine', 0.2, 62); noiseBurst(0.12, 500, 120, 0.14, 'lowpass'); },
    bolt: function () {
      tone(880, 0.035, 'square', 0.1);
      setTimeout(function () { tone(560, 0.05, 'square', 0.1); }, 70);
      noiseBurst(0.09, 2400, 900, 0.12);
    },
    scope: function () { tone(1500, 0.04, 'square', 0.1, 900); },
    laser: function () { tone(1600, 0.13, 'sawtooth', 0.13, 280); },
    metal: function () { noiseBurst(0.22, 3200, 700, 0.2); tone(240, 0.12, 'square', 0.08); },
    gold: function () {
      [784, 988, 1319].forEach(function (f, i) {
        setTimeout(function () { tone(f, 0.22, 'triangle', 0.16); }, i * 70);
      });
    },
    shield: function () {
      noiseBurst(0.32, 2600, 400, 0.22, 'lowpass');
      tone(420, 0.3, 'square', 0.1, 180);
    },
    /* 切道破风：80ms 带通白噪，轻到不抢语音 */
    whoosh: function () {
      if (!ensureCtx()) return;
      noiseBurst(0.08, 1900, 620, 0.12, 'bandpass');
    },
    /* 按钮 / 锁定咔哒：25ms 高频短促 */
    tick: function () {
      if (!ensureCtx()) return;
      tone(3200, 0.025, 'square', 0.10, 1900);
    },
    /* 冰面：短促高频碎裂声 */
    ice: function () {
      if (!ensureCtx()) return;
      noiseBurst(0.16, 3600, 1100, 0.09, 'highpass');
      tone(1480, 0.10, 'sine', 0.05, 2200);
    },
    /* 金币：两声短促金属，第二声高八度 */
    coin: function () {
      if (!ensureCtx()) return;
      var t = ctx.currentTime;
      [0, 0.055].forEach(function (d, i) {
        var o = ctx.createOscillator(), g = ctx.createGain();
        o.type = 'triangle';
        o.frequency.setValueAtTime(i ? 2650 : 1790, t + d);
        g.gain.setValueAtTime(0.0001, t + d);
        g.gain.exponentialRampToValueAtTime(0.115, t + d + 0.006);
        g.gain.exponentialRampToValueAtTime(0.001, t + d + 0.16);
        o.connect(g); g.connect(sfxGain);
        o.start(t + d); o.stop(t + d + 0.18);
      });
    },
    /* 开屏切入用的次低频重击：120Hz 快速下潜到 32Hz + 一层低频噪声冲击 */
    subDrop: function () {
      if (!ensureCtx()) return;
      var t = ctx.currentTime;
      var o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sine';
      o.frequency.setValueAtTime(120, t);
      o.frequency.exponentialRampToValueAtTime(31, t + 0.55);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.62, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.9);
      o.connect(g); g.connect(sfxGain);
      o.start(t); o.stop(t + 0.95);
      noiseBurst(0.26, 780, 55, 0.34, 'lowpass');
    },
    error: function () { tone(180, 0.2, 'sawtooth', 0.12, 120); },
    upgrade: function () {
      [523, 659, 784, 1046].forEach(function (f, i) {
        setTimeout(function () { tone(f, 0.3, 'triangle', 0.18); }, i * 110);
      });
      noiseBurst(0.5, 600, 4000, 0.1);
    },
    cheer: function () { SFX.gold(); if (!praise()) shout('Awesome!'); },
    cheer2: function () { SFX.gold(); shout('Unstoppable!'); }
  };

  /* ------------------------------------------------------------------ 层 4 语音通道
   * 中英文共用一条通道：同一时刻只有一个语音对象在响。
   * 优先级：英文目标词 3 > 关键流程中文 2 > 鼓励中文 1
   * 高优先级可随时顶掉低优先级；低优先级遇到正在报的词直接让路。
   *
   * BGM 闪避锁：任意语音开始 -> 100ms 压到 0.06；语音结束 -> 280ms 防抖，
   * 期间若已经开始下一遍复读就保持低位，确认没有语音了再用 300ms 回升。
   * 这样连续复读 3 遍时 BGM 是一条平稳的低线，不会忽大忽小地抽吸。 */

  var PRI_WORD = 3, PRI_GUIDE = 2, PRI_PRAISE = 1;

  var ZH_VER = 'zh1';
  function zhUrl(name) { return 'assets/audio/zh/' + name + '.mp3?v=' + ZH_VER; }

  var DUCK_LEVEL = 0.06, DUCK_IN_MS = 100, DUCK_HOLD_MS = 280, DUCK_OUT_MS = 300;

  var activeVoice = null;    // { el, pri, tag }
  var activeUtter = null;    // TTS 兜底
  var activePri = 0;
  var ducked = false, unduckTimer = null;

  var zhPool = {}, zhBad = {};       // 中文引导
  var wordPool = {}, wordBad = {};   // 本地英式发音包（uk2）
  var pool = {};                     // 在线发音兜底（有道）
  var lastWord = '';

  function voiceDefaultBgm() { return learnHold ? LEARN_BGM : bgmVolume(); }

  function duckBegin() {
    if (!musicOn) return;
    if (unduckTimer) { clearTimeout(unduckTimer); unduckTimer = null; }
    ducked = true;
    setBgmLevel(DUCK_LEVEL, DUCK_IN_MS);
  }

  function duckEnd() {
    if (!ducked) return;
    if (unduckTimer) clearTimeout(unduckTimer);
    unduckTimer = setTimeout(function () {
      unduckTimer = null;
      /* 复读还在排队（gap 期间）就继续压着，避免 BGM 在两句之间抬头再被压下 */
      if (repeat && repeat.timer) { duckEnd(); return; }
      ducked = false;
      if (musicOn) setBgmLevel(voiceDefaultBgm(), DUCK_OUT_MS);
    }, DUCK_HOLD_MS);
  }

  function voiceBusy() { return !!(activeVoice || activeUtter); }
  function canTake(pri) { return !voiceBusy() || pri >= activePri; }

  function stopCurrentVoice() {
    var v = activeVoice;
    activeVoice = null;
    activePri = 0;
    if (v) {
      try { v.el.onended = null; v.el.onerror = null; v.el.pause(); v.el.currentTime = 0; } catch (e) {}
    }
    if (activeUtter) {
      var u = activeUtter;
      activeUtter = null;
      u.onend = null; u.onerror = null;
      try { window.speechSynthesis.cancel(); } catch (e) {}
    }
    duckEnd();
  }

  /* 播一个已准备好的 <audio>：严格等 ended 才回调，绝不提前截断 */
  function startVoiceEl(el, opt) {
    opt = opt || {};
    var pri = opt.priority == null ? PRI_WORD : opt.priority;
    if (!canTake(pri)) return false;

    stopCurrentVoice();
    var rec = { el: el, pri: pri, tag: opt.tag || '' };
    activeVoice = rec;
    activePri = pri;
    duckBegin();

    var done = false;
    function finish(isErr) {
      if (done) return;
      done = true;
      if (activeVoice === rec) { activeVoice = null; activePri = 0; }
      try { el.onended = null; el.onerror = null; } catch (e) {}
      duckEnd();
      if (isErr) { if (opt.onError) opt.onError(); }
      else if (opt.onEnded) opt.onEnded();
    }

    el.onended = function () { finish(false); };
    el.onerror = function () { finish(true); };

    try {
      el.currentTime = 0;
      el.playbackRate = opt.rate || 1;
      el.volume = opt.volume == null ? 1 : opt.volume;
      var p = el.play();
      if (p && p.catch) p.catch(function () { finish(true); });
    } catch (e) {
      finish(true);
      return false;
    }
    return true;
  }

  /* 浏览器 TTS 兜底：同样进通道、同样闪避 BGM、同样按 onend 收尾 */
  function speakTTS(text, lang, rate, pitch, opt) {
    opt = opt || {};
    var pri = opt.priority == null ? PRI_GUIDE : opt.priority;
    if (!musicOn || !sfxOn) return false;
    if (!('speechSynthesis' in window)) return false;
    if (!canTake(pri)) return false;

    stopCurrentVoice();
    try {
      window.speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(text);
      var v = (lang && lang.indexOf('en') === 0) ? pickVoice() : null;
      if (v) u.voice = v;
      u.lang = lang || (v ? v.lang : 'en-US');
      u.rate = rate || 1;
      u.pitch = pitch == null ? 1 : pitch;
      u.volume = 1;
      activeUtter = u;
      activePri = pri;
      duckBegin();

      var done = false;
      function finish() {
        if (done) return;
        done = true;
        if (activeUtter === u) { activeUtter = null; activePri = 0; duckEnd(); }
        if (opt.onEnded) opt.onEnded();
      }
      u.onend = finish;
      u.onerror = finish;
      window.speechSynthesis.speak(u);
      return true;
    } catch (e) {
      activeUtter = null;
      duckEnd();
      return false;
    }
  }

  /* 中文引导：assets/audio/zh/<name>.mp3
     opt: { priority, thenDelay, onEnded }
     关键流程（关卡开场 / 撤离口令 / 胜利）用 PRI_GUIDE，
     局内鼓励用 PRI_PRAISE，报词时自动让路。 */
  function playGuide(name, opt) {
    opt = opt || {};
    var pri = opt.priority == null ? PRI_GUIDE : opt.priority;
    if (!musicOn || !sfxOn) return false;
    if (!canTake(pri)) return false;
    if (zhBad[name]) {
      if (opt.onEnded) setTimeout(opt.onEnded, opt.thenDelay || 0);
      return false;
    }

    var el = zhPool[name];
    if (!el) {
      el = new Audio();
      el.preload = 'auto';
      el.setAttribute('playsinline', '');
      el.setAttribute('webkit-playsinline', '');
      el.src = zhUrl(name);
      zhPool[name] = el;
    }

    var ok = startVoiceEl(el, {
      priority: pri,
      tag: 'zh:' + name,
      volume: 1,
      onError: function () {
        zhBad[name] = true;
        if (opt.onEnded) setTimeout(opt.onEnded, opt.thenDelay || 0);
      },
      onEnded: function () {
        if (opt.onEnded) setTimeout(opt.onEnded, opt.thenDelay || 0);
      }
    });
    return ok;
  }

  /* ------------------------------------------------------------------ 层 3 欢呼 */

  /* 欢呼优先级最低：正在报目标词时绝不插嘴 */
  function shout(text) {
    speakTTS(text, 'en-US', 1.05, 1.15, { priority: PRI_PRAISE });
  }

  function praise() {
    return playGuide('encourage', { priority: PRI_PRAISE });
  }

  /* ------------------------------------------------------------------ 层 4 真人发音 */

  function voiceUrl(word) {
    return 'https://dict.youdao.com/dictvoice?audio=' + encodeURIComponent(word) + '&type=2';
  }

  function preload(words) {
    (words || []).forEach(function (w) {
      var key = String(w.en || w).toLowerCase();
      if (wordPool[key]) return;
      try {
        var a = new Audio();
        a.preload = 'auto';
        a.setAttribute('playsinline', '');
        a.setAttribute('webkit-playsinline', '');
        a.src = wordUrl(key, 'mp3');
        wordPool[key] = a;
      } catch (e) {}
    });
  }

  /* 取（或建）本地发音元素；模式区分标准版 / 慢速版 */
  function getWordEl(key, mode) {
    var k = key + (mode === 'slow' ? '_slow' : '');
    var el = wordPool[k];
    if (!el) {
      el = new Audio();
      el.preload = 'auto';
      el.setAttribute('playsinline', '');
      el.setAttribute('webkit-playsinline', '');
      el.src = wordUrl(k, 'mp3');
      wordPool[k] = el;
    }
    return el;
  }

  /* 音色挑选：优先美式，其次英式，再次任意 en*。
     系统默认音色经常是中文音色读英文，又硬又怪，这是"听不清"的主因之一。 */
  var pickedVoice = null, voiceScanned = false;

  function pickVoice() {
    if (!('speechSynthesis' in window)) return null;
    if (pickedVoice) return pickedVoice;
    var vs = window.speechSynthesis.getVoices() || [];
    if (!vs.length) return null;
    voiceScanned = true;

    function norm(l) { return String(l || '').replace('_', '-').toLowerCase(); }
    // 英式优先：Sonia / Libby / Daniel / Serena / Google UK 都是 RP 教学常用音色
    var order = ['en-gb', 'en-au', 'en-us', 'en'];
    var pref = /sonia|libby|daniel|serena|google uk|kate|arthur|stephanie/i;

    for (var o = 0; o < order.length; o++) {
      for (var i = 0; i < vs.length; i++) {
        var lang = norm(vs[i].lang);
        if (lang === order[o] || (order[o] === 'en' && lang.indexOf('en') === 0)) {
          // 同语言里优先英式教学音色，其次退到 natural / google 这类高质量音色
          if (pref.test(vs[i].name || '') || /natural|google|samantha|aria|jenny|zira/i.test(vs[i].name || '')) {
            pickedVoice = vs[i];
            return pickedVoice;
          }
          if (!pickedVoice) pickedVoice = vs[i];
        }
      }
      if (pickedVoice) return pickedVoice;
    }
    return pickedVoice;
  }

  if ('speechSynthesis' in window) {
    try {
      window.speechSynthesis.onvoiceschanged = function () { pickedVoice = null; pickVoice(); };
      pickVoice();
    } catch (e) {}
  }

  function ttsSpeak(text, rate) {
    try {
      if (!('speechSynthesis' in window)) return;
      window.speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(text);
      var v = pickVoice();
      if (v) u.voice = v;
      u.lang = v ? v.lang : 'en-US';
      u.rate = rate;
      u.pitch = 1.0;
      u.volume = 1.0;
      window.speechSynthesis.speak(u);
    } catch (e) {}
  }

  /* 兼容旧名 */
  function tts(text, rate) { ttsSpeak(text, rate || 0.88); }

  function stopVoices() {
    stopWordRepeat();
    stopCurrentVoice();
    try { if ('speechSynthesis' in window) window.speechSynthesis.cancel(); } catch (e) {}
  }

  /* ---------------------------------------------------------- 学习场景（单词卡）
   * 单词卡/拼读面板里是「看词 + 听音 + 逐字母拼读」，
   * 进入时把 BGM 常驻退到 8%，退出再回到该场景默认音量。
   * 与语音闪避互不干扰：ducked 为真时保持 0.06，谁先结束都不会硬拉。 */
  var LEARN_BGM = 0.08;
  var learnHold = false;

  function setBgmLevel(target, ms) {
    if (curEl) { fadeTo(curEl, target, ms); return; }
    if (!ctx || !musicGain) return;
    var t = ctx.currentTime;
    musicGain.gain.cancelScheduledValues(t);
    musicGain.gain.setValueAtTime(musicGain.gain.value, t);
    musicGain.gain.linearRampToValueAtTime(target, t + (ms || 200) / 1000);
  }

  function enterLearn() {
    learnHold = true;
    if (!musicOn) return;
    if (!ducked) setBgmLevel(LEARN_BGM, 180);
  }

  function exitLearn() {
    if (!learnHold) return;
    learnHold = false;
    if (!musicOn) return;
    if (!ducked) setBgmLevel(bgmVolume(), 420);
  }

  /* ---------------------------------------------------------- 统一发音入口
     opts.mode: 'normal' | 'slow'
     链路：本地英式发音包(uk2) -> 在线发音 -> 浏览器合成音
     返回 false 表示当前被静音或让路给更重要的语音。 */
  function speakWord(word, opts) {
    opts = opts || {};
    var key = String(word || '').toLowerCase();
    if (!key) return false;
    lastWord = key;

    var mode = opts.mode === 'slow' ? 'slow' : 'normal';
    var pri = opts.priority == null ? PRI_WORD : opts.priority;
    if (!musicOn || !sfxOn) return false;
    if (!canTake(pri)) return false;

    var done = false;
    function finish() {
      if (done) return;
      done = true;
      if (opts.onEnded) opts.onEnded();
    }

    var onlineFallback = function (rate) {
      /* 电台短句没有「在线单词包」这一层，直接朗读整句文本 */
      if (opts.ttsText) {
        speakTTS(opts.ttsText, 'en-GB', mode === 'slow' ? 0.62 : 0.86, 1.12,
                 { priority: pri, onEnded: finish });
        return;
      }
      var a = pool[key];
      if (!a) {
        a = new Audio();
        a.preload = 'auto';
        a.setAttribute('playsinline', '');
        a.src = voiceUrl(key);
        pool[key] = a;
      }
      startVoiceEl(a, {
        priority: pri, rate: rate, tag: 'word:online',
        onEnded: finish,
        onError: function () {
          speakTTS(key, 'en-GB', mode === 'slow' ? 0.62 : 0.86, 1.12,
                   { priority: pri, onEnded: finish });
        }
      });
    };

    var k = key + (mode === 'slow' ? '_slow' : '');
    if (wordBad[k]) {
      if (mode === 'slow' && !wordBad[key]) {
        return speakWord(key, {
          mode: 'normal', rate: 0.72, priority: pri, onEnded: opts.onEnded,
          ttsText: opts.ttsText
        });
      }
      onlineFallback(mode === 'slow' ? 0.72 : 1);
      return true;
    }

    startVoiceEl(getWordEl(key, mode), {
      priority: pri,
      rate: opts.rate || 1,          // 慢速包是原生录的，1.0 播放避免变速失真
      tag: 'word',
      onEnded: finish,
      onError: function () {
        wordBad[k] = true;
        if (mode === 'slow' && !wordBad[key]) {
          speakWord(key, {
            mode: 'normal', rate: 0.72, priority: pri, onEnded: opts.onEnded,
            ttsText: opts.ttsText
          });
          return;
        }
        onlineFallback(mode === 'slow' ? 0.72 : 1);
      }
    });
    return true;
  }

  /* 电台短句：key 为音频文件名（p_ 前缀），其余链路与单词一致；
     文件缺失时用 ttsText 朗读整句，绝不会把文件名念出来。 */
  function speakPhrase(key, opts) {
    opts = opts || {};
    if (!key) return false;
    var o = {
      mode: opts.mode === 'slow' ? 'slow' : 'normal',
      priority: opts.priority == null ? PRI_WORD : opts.priority,
      onEnded: opts.onEnded
    };
    if (opts.text) o.ttsText = opts.text;
    return speakWord(String(key), o);
  }

  /* ---------------------------------------------------------- 未作答自动复读
   * startWordRepeat(word, { maxRepeats, gapMs, shouldContinue })
   * 严格等上一遍 ended 之后再倒计时 gapMs，绝不截断前一遍。
   * 任何作答/切页都要调 stopWordRepeat()，token 一升，旧的定时器全作废。 */
  var repeat = null, repeatToken = 0;

  function stopWordRepeat() {
    repeatToken++;
    if (repeat && repeat.timer) { clearTimeout(repeat.timer); repeat.timer = null; }
    repeat = null;
  }

  function startWordRepeat(word, opt) {
    opt = opt || {};
    var key = String(word && word.en ? word.en : word || '').toLowerCase();
    if (!key) return false;
    stopWordRepeat();

    var token = repeatToken;
    var st = repeat = {
      word: key, token: token, count: 0,
      max: opt.maxRepeats == null ? 3 : opt.maxRepeats,
      gap: opt.gapMs == null ? 750 : opt.gapMs,
      timer: null
    };

    function alive() {
      return repeat === st && st.token === token &&
             (!opt.shouldContinue || opt.shouldContinue());
    }

    function step() {
      if (!alive()) return;
      st.timer = null;
      if (st.count >= st.max) { stopWordRepeat(); return; }
      st.count++;
      var spoken = speakWord(key, {
        mode: 'normal',
        priority: PRI_WORD,
        onEnded: function () {
          if (!alive()) return;
          if (st.count >= st.max) { stopWordRepeat(); return; }
          if (st.timer) clearTimeout(st.timer);
          st.timer = setTimeout(step, st.gap);
        }
      });
      if (!spoken) stopWordRepeat();
    }

    step();
    return true;
  }

  /* 旧签名兼容：把 rate 映射成档位，避免逐个改调用点 */
  function speak(word, rate) {
    var mode = (rate && rate <= 0.75) ? 'slow' : 'normal';
    return speakWord(word, { mode: mode });
  }

  function replayLast(rate) {
    if (lastWord) speak(lastWord, rate);
  }

  /* 单个字母的清晰提示音：优先合成语音，失败回退音调。
     逐字母拼读时也要压住 BGM，一个长词要念四五声。 */
  function letter(ch) {
    var c = String(ch || '').toLowerCase();
    if (!c) return;
    tone(700, 0.05, 'sine', 0.035, 900);
    if (!speakTTS(c, 'en-GB', 0.85, 1.05, { priority: PRI_WORD })) {
      tone(700, 0.07, 'sine', 0.06, 940);
    }
  }

  /* ------------------------------------------------------------------ 微信解锁挂载 */

  document.addEventListener('WeixinJSBridgeReady', function () { unlock(); }, false);
  ['touchstart', 'touchend', 'pointerdown', 'click'].forEach(function (ev) {
    document.addEventListener(ev, function () { unlock(); }, { once: true, passive: true });
  });

  /* ---------------------------------------------------------- 本地 SFX（文件优先）
   * 约定：assets/audio/sfx/<name>.mp3（或 .ogg）
   * 首次使用时探一次；探测期间先用程序化声音顶上，成功后改走文件。
   * 每个音效保留 4 个实例轮转，连续吃金币/快速切道不会互相截断。 */
  var SFX_VOL = 0.62;
  var sfxPools = {};

  /* 程序化音效名 -> 文件名 */
  var SFX_FOR = {
    click: 'click', tick: 'click', scope: 'click',
    bolt: 'reload', upgrade: 'reload',
    whoosh: 'swipe', jump: 'swipe', land: 'swipe',
    metal: 'hit', gold: 'hit',
    laser: 'shot', shot: 'shot',
    error: 'wrong', shield: 'wrong',
    coin: 'coin', heli: 'heli'
  };

  function sfxPool(file) {
    var p = sfxPools[file];
    if (!p) p = sfxPools[file] = { els: [], idx: 0, ready: false, bad: false, probing: false };
    return p;
  }

  function probeSfx(file) {
    var p = sfxPool(file);
    if (p.probing || p.ready || p.bad) return;
    p.probing = true;

    var exts = ['mp3', 'ogg'], i = 0;
    (function next() {
      if (i >= exts.length) {
        p.bad = true;
        missingFile['sfx:' + file] = true;
        return;
      }
      var el = new Audio();
      el.preload = 'auto';
      el.setAttribute('playsinline', '');
      el.src = av('assets/audio/sfx/' + file + '.' + exts[i++]);

      el.addEventListener('canplaythrough', function () {
        p.ready = true;
        p.els.push(el);
        for (var k = 0; k < 3; k++) {
          var c = el.cloneNode();
          c.volume = SFX_VOL;
          p.els.push(c);
        }
      }, { once: true });

      el.addEventListener('error', next, { once: true });
    })();
  }

  function playFileSfx(key) {
    var file = SFX_FOR[key];
    if (!file || !sfxOn) return false;

    var p = sfxPool(file);
    if (p.bad) return false;
    if (!p.ready) { probeSfx(file); return false; }

    var el = p.els[p.idx % p.els.length];
    p.idx++;
    try {
      el.currentTime = 0;
      el.volume = SFX_VOL;
      var pr = el.play();
      if (pr && pr.catch) pr.catch(function () {});
      return true;
    } catch (e) { return false; }
  }

  /* 直升机：没有文件时的程序化兜底（低频轰鸣 + 桨叶扫击） */
  SFX_PROC.heli = function () {
    if (!ensureCtx()) return;
    noiseBurst(1.2, 520, 140, 0.16, 'lowpass');
    for (var i = 0; i < 7; i++) {
      setTimeout(function () { tone(74, 0.1, 'sine', 0.14, 55); }, i * 95);
    }
  };

  /* 统一出口：先试文件，失败回落程序化 */
  var SFX = {};
  Object.keys(SFX_PROC).forEach(function (k) {
    SFX[k] = function () {
      if (!sfxOn) return;
      if (playFileSfx(k)) return;
      return SFX_PROC[k].apply(null, arguments);
    };
  });

  function playSfx(name) { if (SFX[name]) SFX[name](); }

  return {
    unlock: unlock,
    preload: preload,
    speak: speak,
    speakWord: speakWord,
    speakPhrase: speakPhrase,
    replayLast: replayLast,
    stopVoices: stopVoices,
    letter: letter,
    enterLearn: enterLearn,
    exitLearn: exitLearn,
    isLearning: function () { return learnHold; },
    /* 中文引导 / 复读调度 / 语音通道状态 */
    playGuide: playGuide,
    startWordRepeat: startWordRepeat,
    stopWordRepeat: stopWordRepeat,
    isVoiceBusy: voiceBusy,
    isWordSpeaking: function () {
      return !!(activeVoice && /^word/.test(activeVoice.tag));
    },
    voiceInfo: function () {
      return {
        busy: voiceBusy(),
        tag: activeVoice ? activeVoice.tag : (activeUtter ? 'tts' : ''),
        pri: activePri,
        ducked: ducked,
        level: curEl ? +curEl.volume.toFixed(3)
          : (musicGain ? +musicGain.gain.value.toFixed(3) : null),
        repeat: repeat ? { word: repeat.word, count: repeat.count, max: repeat.max,
                           pending: !!repeat.timer } : null
      };
    },
    playBgm: playBgm,
    preloadBgm: preloadBgm,
    /* 回归用：当前 BGM 轨道状态 */
    bgmInfo: function () {
      return {
        track: curName,
        src: curEl ? String(curEl.currentSrc || curEl.src).split('/').pop() : null,
        paused: curEl ? curEl.paused : null,
        loop: curEl ? !!curEl.loop : null,
        vol: curEl ? +curEl.volume.toFixed(3) : null,
        time: curEl ? +curEl.currentTime.toFixed(1) : null
      };
    },
    playSfx: playSfx,
    bgmName: function () { return curName; },
    setMusicOn: setMusicOn,
    toggleMusic: toggleMusic,
    isMusicOn: function () { return musicOn; },
    /* 自检：接一个分析器，返回这段时间内的峰值，用来确认「真的有声音」而不是只是状态对 */
    meter: function (ms) {
      return new Promise(function (res) {
        if (!ctx || !master) { res(-1); return; }
        var an = ctx.createAnalyser();
        an.fftSize = 2048;
        master.connect(an);
        var buf = new Uint8Array(an.fftSize);
        var peak = 0;
        var t0 = Date.now();
        var iv = setInterval(function () {
          an.getByteTimeDomainData(buf);
          for (var i = 0; i < buf.length; i++) {
            var v = Math.abs(buf[i] - 128);
            if (v > peak) peak = v;
          }
          if (Date.now() - t0 > (ms || 800)) {
            clearInterval(iv);
            try { master.disconnect(an); } catch (e) {}
            res(peak);
          }
        }, 40);
      });
    },

    /* 给页面做音频自检用：state 是 suspended 就说明被系统压着没起来 */
    audioState: function () {
      return {
        bgm: curName,
        paused: curEl ? curEl.paused : null,
        ctx: ctx ? ctx.state : 'none',
        running: running,
        musicOn: musicOn,
        gain: musicGain ? +musicGain.gain.value.toFixed(3) : null,
        session: (navigator.audioSession && navigator.audioSession.type) || 'n/a'
      };
    },
    setEnergy: setEnergy,
    sfx: SFX,
    // 调试出口：读当前 BGM 增益（验证音量闪避是否生效）
    musicLevel: function () {
      if (curEl) return +curEl.volume.toFixed(3);
      return musicGain ? musicGain.gain.value : null;
    },
    bgmMode: function () {
      if (curEl) return 'file';
      if (bgmPending) return 'pending';
      return 'synth';
    },
    bpmNow: function () { return bpm; }
  };
})();
