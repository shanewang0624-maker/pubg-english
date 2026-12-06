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
  var WORD_VER = 'uk1';
  function wordUrl(name, ext) {
    return 'assets/audio/' + name + '.' + ext + '?v=' + WORD_VER;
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
      // 静音播一下全部语音资源，让移动端放行后续播放
      Object.keys(pool).forEach(function (k) {
        var a = pool[k];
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
    lobby:   { file: 'lobby',   vol: 0.28, loop: true },
    run:     { file: 'run',     vol: 0.25, loop: true },
    boss:    { file: 'boss',    vol: 0.28, loop: true },
    victory: { file: 'victory', vol: 0.35, loop: false }
  };

  var missingFile = {};        // 'bgm:lobby' / 'sfx:coin' -> true
  var curEl = null, curName = null, bgmPending = false;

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

  function makeTrackEl(track, cb) {
    var exts = ['mp3', 'ogg'], i = 0;
    (function next() {
      if (i >= exts.length) { cb(null); return; }
      var a = new Audio();
      a.preload = 'auto';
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

    if (curName === name && curEl) {
      if (curEl.paused && musicOn) { try { curEl.play(); } catch (e) {} }
      return name;
    }
    if (missingFile['bgm:' + name]) { synthFor(name); return name; }

    bgmPending = true;
    makeTrackEl(tr, function (el) {
      bgmPending = false;
      if (!el) {
        missingFile['bgm:' + name] = true;
        synthFor(name);
        return;
      }
      var old = curEl;
      curEl = el; curName = name;
      el.volume = 0;
      if (musicOn) { try { el.play(); } catch (e) {} }
      fadeTo(el, tr.vol, 300);
      if (old && old !== el) {
        fadeTo(old, 0, 300, function () { try { old.pause(); } catch (e) {} });
      }
      stopMusic();                 // 文件接管后合成器让位，避免两路齐响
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
        try { curEl.volume = learnHold ? LEARN_BGM : bgmVolume(); curEl.play(); } catch (e) {}
      } else {
        startMusic();
      }
      if (musicGain) musicGain.gain.value = learnHold ? LEARN_BGM : MUSIC_VOL;
    } else {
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
    cheer: function () { SFX.gold(); shout('Awesome!'); },
    cheer2: function () { SFX.gold(); shout('Unstoppable!'); }
  };

  /* ------------------------------------------------------------------ 层 3 欢呼 */

  function shout(text) {
    try {
      if (!('speechSynthesis' in window)) return;
      var u = new SpeechSynthesisUtterance(text);
      u.lang = 'en-US';
      u.rate = 1.05;
      u.pitch = 1.15;
      u.volume = 0.85;
      window.speechSynthesis.speak(u);
    } catch (e) {}
  }

  /* ------------------------------------------------------------------ 层 4 真人发音 */

  function voiceUrl(word) {
    return 'https://dict.youdao.com/dictvoice?audio=' + encodeURIComponent(word) + '&type=2';
  }

  function preload(words) {
    (words || []).forEach(function (w) {
      var key = (w.en || w).toLowerCase();
      if (pool[key]) return;
      try {
        var a = new Audio();
        a.preload = 'auto';
        a.setAttribute('playsinline', '');
        a.setAttribute('webkit-playsinline', '');
        a.src = voiceUrl(key);
        pool[key] = a;
      } catch (e) {}
    });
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
    Object.keys(pool).forEach(function (k) {
      var a = pool[k];
      try { a.pause(); a.currentTime = 0; } catch (e) {}
    });
  }

  /* ---------------------------------------------------------- 学习场景（单词卡）
   * 单词卡里是「看词 + 听音 + 逐字母拼读」，字母音是 100% 满幅，
   * 节拍再挂 28% 就变成三层叠着响，听感很吵。
   * 所以进入卡片时把 BGM 退到 8%，退出再回到该场景的默认音量。
   * 这是一段持续的压低，跟 duckMusic 的单次闪避区分开：learnHold 为真时，
   * 闪避结束也只会回到 LEARN_BGM，不会爬回满音量。 */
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
    if (duckTimer) { clearTimeout(duckTimer); duckTimer = null; }
    setBgmLevel(LEARN_BGM, 180);
  }

  function exitLearn() {
    if (!learnHold) return;
    learnHold = false;
    if (!musicOn) return;
    setBgmLevel(bgmVolume(), 420);
  }

  /* 说单词：1.0 常速 / 0.72 慢速 */
  /* 音量闪避：报单词的瞬间把 BGM 压到 10%，读完平滑回到 30%。
     BGM 是 HTMLAudio 之外的独立链路，所以按词长估时长手动恢复。 */
  var duckTimer = null;

  function duckMusic(ms) {
    if (!musicOn) return;
    var hold = Math.max(600, ms || 1000);

    // 文件 BGM：120ms 压到 0.07，读完 280ms 回到该场景默认音量
    if (curEl) {
      fadeTo(curEl, MUSIC_DUCK, 120);
      if (duckTimer) clearTimeout(duckTimer);
      duckTimer = setTimeout(function () {
        if (musicOn && curEl) fadeTo(curEl, learnHold ? LEARN_BGM : bgmVolume(), 420);
      }, hold);
      return;
    }

    if (!ctx || !musicGain) return;
    var t = ctx.currentTime;
    musicGain.gain.cancelScheduledValues(t);
    musicGain.gain.setValueAtTime(musicGain.gain.value, t);
    musicGain.gain.linearRampToValueAtTime(MUSIC_DUCK, t + 0.12);
    if (duckTimer) clearTimeout(duckTimer);
    duckTimer = setTimeout(function () {
      if (!ctx || !musicGain) return;
      var t2 = ctx.currentTime;
      musicGain.gain.cancelScheduledValues(t2);
      musicGain.gain.setValueAtTime(musicGain.gain.value, t2);
      musicGain.gain.linearRampToValueAtTime(learnHold ? LEARN_BGM : MUSIC_VOL, t2 + 0.42);
    }, hold);
  }


  /* 本地发音包：assets/audio/<word>.mp3 -> .wav -> .ogg。
     有就用，没有再走在线/合成音。结果缓存在 localCache，避免反复 404。 */
  var localCache = {};

  function playLocal(word, rate, onFail, onPlay, suffix) {
    var key2 = word + (suffix || '');
    var cached = localCache[key2];
    if (cached === false) { onFail(); return; }

    if (cached && cached.play) {
      try {
        cached.currentTime = 0;
        cached.playbackRate = rate;
        var pr = cached.play();
        if (pr && pr.catch) pr.catch(onFail);
        if (onPlay) onPlay(cached);
      } catch (e) { onFail(); }
      return;
    }

    var exts = ['mp3', 'wav', 'ogg'], i = 0;

    (function next() {
      if (i >= exts.length) { localCache[key2] = false; onFail(); return; }
      var a = new Audio();
      a.preload = 'auto';
      a.src = wordUrl(key2, exts[i++]);

      var ok = function () {
        a.removeEventListener('error', bad);
        localCache[key2] = a;
        try {
          a.playbackRate = rate;
          var p = a.play();
          if (p && p.catch) p.catch(onFail);
          if (onPlay) onPlay(a);
        } catch (e) { onFail(); }
      };

      var bad = function () {
        a.removeEventListener('canplaythrough', ok);
        next();
      };

      a.addEventListener('canplaythrough', ok, { once: true });
      a.addEventListener('error', bad, { once: true });
    })();
  }

  /* 统一发音入口
     opts.mode: 'normal' | 'slow'
     链路：本地音频 -> 在线发音 -> 浏览器合成音（带美式音色筛选） */
  function speakWord(word, opts) {
    opts = opts || {};
    var key = String(word || '').toLowerCase();
    if (!key) return;

    var mode = opts.mode === 'slow' ? 'slow' : 'normal';
    var ttsRate = mode === 'slow' ? 0.68 : 0.88;
    var audioRate = mode === 'slow' ? 0.72 : 1.0;

    lastWord = key;

    /* 压多久不能按字母数估：本地发音包是 1.5~1.8 秒（末尾带自然收音），
       估短了 BGM 会在单词念到一半时爬回来 —— 那正是「听不清」的主因。
       这里等拿到元素后用它的真实时长来定时，拿不到再退回保守值。 */
    function holdDuckFor(el, rate) {
      var d = 0;
      if (el && isFinite(el.duration) && el.duration > 0) d = el.duration / (rate || 1);
      duckMusic(d > 0 ? d * 1000 + 300 : 1700);
    }
    duckMusic((580 + key.length * 120) * (mode === 'slow' ? 1.6 : 1));

    // 防重叠：先掐掉上一条
    stopVoices();
    try { if ('speechSynthesis' in window) window.speechSynthesis.cancel(); } catch (e) {}

    var onLocal = function (el) {
      holdDuckFor(el, el && el.playbackRate ? el.playbackRate : audioRate);
    };

    var fallbackVoice = function () {
      var a = pool[key];
      if (!a) {
        var n = new Audio();
        n.preload = 'auto';
        n.setAttribute('playsinline', '');
        n.src = voiceUrl(key);
        pool[key] = n;
        a = n;
      }
      try {
        a.muted = false;
        a.currentTime = 0;
        a.playbackRate = audioRate;
        var p = a.play();
        if (p && p.catch) p.catch(function () { ttsSpeak(key, ttsRate); });
        holdDuckFor(a, audioRate);
      } catch (e) {
        ttsSpeak(key, ttsRate);
      }
    };

    if (mode === 'slow') {
      // 慢速包是原生 -25% 语速录的，直接 1.0 倍速播放，避免浏览器变速失真
      playLocal(key, 1.0, function () {
        // 没有 _slow 文件就退回标准版，用 0.72 倍速播放
        playLocal(key, 0.72, fallbackVoice, onLocal);
      }, onLocal, '_slow');
    } else {
      playLocal(key, 1.0, fallbackVoice, onLocal);
    }
  }

  /* 旧签名兼容：把 rate 映射成档位，避免逐个改调用点 */
  function speak(word, rate) {
    var mode = (rate && rate <= 0.75) ? 'slow' : 'normal';
    speakWord(word, { mode: mode });
  }

  function replayLast(rate) {
    if (lastWord) speak(lastWord, rate);
  }

  /* 单个字母的清晰提示音：优先后天语音，失败回退音调 */
  function letter(ch) {
    var c = String(ch || '').toLowerCase();
    if (!c) return;
    // 逐字母拼读时 BGM 也要退下去：一个长词要念四五个字母，
    // 不压的话节拍会全程贴着字母音跑。
    duckMusic(520);
    try {
      if ('speechSynthesis' in window) {
        window.speechSynthesis.cancel();
        var u = new SpeechSynthesisUtterance(c);
        u.lang = 'en-US';
        u.rate = 0.85;
        u.pitch = 1;
        window.speechSynthesis.speak(u);
        tone(700, 0.05, 'sine', 0.035, 900);
        return;
      }
    } catch (e) {}
    tone(700, 0.07, 'sine', 0.06, 940);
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
    replayLast: replayLast,
    stopVoices: stopVoices,
    letter: letter,
    enterLearn: enterLearn,
    exitLearn: exitLearn,
    isLearning: function () { return learnHold; },
    playBgm: playBgm,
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
