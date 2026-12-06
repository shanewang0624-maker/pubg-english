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

  var ctx = null;
  var master = null, musicGain = null, sfxGain = null, voiceGain = null;

  var musicOn = true;
  var musicTimer = null;
  var step = 0;
  var nextNoteTime = 0;
  var bpm = 126;   // 大厅/跑酷行军节奏；决赛圈升到 138
  var MUSIC_VOL = 0.42, MUSIC_DUCK = 0.10;   // BGM 提到 42%：25% 在手机外放上太轻，实测峰值仅满幅 14%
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
    if (musicOn && !running && !filePlaying) {
      if (!bgmTried) {
        useFileBgm(function (ok) { if (musicOn && !filePlaying && !running) { if (ok) startFileBgm(); else startMusic(); } });
      } else if (bgmReady) {
        startFileBgm();
      } else {
        startMusic();
      }
    }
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

  /* ---------------------------------------------------------- 文件 BGM（可选）
   * 放 assets/audio/bgm.mp3（或 .m4a / .ogg）就自动用它，并沿用同一套闪避与静音开关；
   * 没放就继续用上面的合成器。这样换曲子只是替换文件，不用改代码。 */
  var bgmEl = null, bgmReady = false, bgmTried = false, filePlaying = false;

  function useFileBgm(cb) {
    if (bgmTried) { cb(bgmReady); return; }
    bgmTried = true;
    var exts = ['mp3', 'm4a', 'ogg'], i = 0;

    (function next() {
      if (i >= exts.length) { bgmReady = false; cb(false); return; }
      var a = new Audio();
      a.loop = true;
      a.preload = 'auto';
      a.setAttribute('playsinline', '');
      a.src = 'assets/audio/bgm.' + exts[i++];

      a.addEventListener('canplaythrough', function () {
        bgmEl = a; bgmReady = true; cb(true);
      }, { once: true });
      a.addEventListener('error', function () { next(); }, { once: true });
    })();
  }

  function startFileBgm() {
    if (!bgmEl) return false;
    stopMusic();                       // 合成器让位，避免两路同时响
    try {
      bgmEl.volume = MUSIC_VOL;
      var p = bgmEl.play();
      if (p && p.catch) p.catch(function () { filePlaying = false; startMusic(); });
      filePlaying = true;
      return true;
    } catch (e) { return false; }
  }

  function stopFileBgm() {
    if (bgmEl) { try { bgmEl.pause(); } catch (e) {} }
    filePlaying = false;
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
    if (musicOn) {
      if (bgmTried && bgmReady) {
        startFileBgm();
      } else if (!bgmTried) {
        useFileBgm(function (ok) { if (!musicOn) return; if (ok) startFileBgm(); else startMusic(); });
      } else {
        startMusic();
      }
      if (musicGain) musicGain.gain.value = MUSIC_VOL;
    } else {
      stopMusic();
      stopFileBgm();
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

  var SFX = {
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
    var order = ['en-us', 'en-gb', 'en-au', 'en'];

    for (var o = 0; o < order.length; o++) {
      for (var i = 0; i < vs.length; i++) {
        var lang = norm(vs[i].lang);
        if (lang === order[o] || (order[o] === 'en' && lang.indexOf('en') === 0)) {
          // 同语言里优先带 "natural / google / samantha" 这类高质量音色
          if (/natural|google|samantha|aria|jenny|guy|zira/i.test(vs[i].name || '')) {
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

  /* 说单词：1.0 常速 / 0.72 慢速 */
  /* 音量闪避：报单词的瞬间把 BGM 压到 10%，读完平滑回到 30%。
     BGM 是 HTMLAudio 之外的独立链路，所以按词长估时长手动恢复。 */
  var duckTimer = null;

  function duckMusic(ms) {
    if (!musicOn) return;

    if (bgmEl && filePlaying) {
      bgmEl.volume = MUSIC_DUCK;
      if (duckTimer) clearTimeout(duckTimer);
      duckTimer = setTimeout(function () { if (bgmEl) bgmEl.volume = MUSIC_VOL; }, Math.max(700, ms || 1000));
      return;
    }

    if (!ctx || !musicGain) return;
    var t = ctx.currentTime;
    musicGain.gain.cancelScheduledValues(t);
    musicGain.gain.setValueAtTime(musicGain.gain.value, t);
    musicGain.gain.linearRampToValueAtTime(MUSIC_DUCK, t + 0.10);
    if (duckTimer) clearTimeout(duckTimer);
    duckTimer = setTimeout(function () {
      if (!ctx || !musicGain) return;
      var t2 = ctx.currentTime;
      musicGain.gain.cancelScheduledValues(t2);
      musicGain.gain.setValueAtTime(musicGain.gain.value, t2);
      musicGain.gain.linearRampToValueAtTime(MUSIC_VOL, t2 + 0.50);
    }, Math.max(700, ms || 1000));
  }

  /* 本地发音包：assets/audio/<word>.mp3 -> .wav -> .ogg。
     有就用，没有再走在线/合成音。结果缓存在 localCache，避免反复 404。 */
  var localCache = {};

  function playLocal(word, rate, onFail) {
    var cached = localCache[word];
    if (cached === false) { onFail(); return; }

    if (cached && cached.play) {
      try {
        cached.currentTime = 0;
        cached.playbackRate = rate;
        var pr = cached.play();
        if (pr && pr.catch) pr.catch(onFail);
      } catch (e) { onFail(); }
      return;
    }

    var exts = ['mp3', 'wav', 'ogg'], i = 0;

    (function next() {
      if (i >= exts.length) { localCache[word] = false; onFail(); return; }
      var a = new Audio();
      a.preload = 'auto';
      a.src = 'assets/audio/' + word + '.' + exts[i++];

      var ok = function () {
        a.removeEventListener('error', bad);
        localCache[word] = a;
        try {
          a.playbackRate = rate;
          var p = a.play();
          if (p && p.catch) p.catch(onFail);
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
    duckMusic(520 + key.length * 115);

    // 防重叠：先掐掉上一条
    stopVoices();
    try { if ('speechSynthesis' in window) window.speechSynthesis.cancel(); } catch (e) {}

    playLocal(key, audioRate, function () {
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
      } catch (e) {
        ttsSpeak(key, ttsRate);
      }
    });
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
    try {
      if ('speechSynthesis' in window) {
        window.speechSynthesis.cancel();
        var u = new SpeechSynthesisUtterance(c);
        u.lang = 'en-US';
        u.rate = 0.85;
        u.pitch = 1;
        window.speechSynthesis.speak(u);
        tone(700, 0.06, 'sine', 0.08, 900);
        return;
      }
    } catch (e) {}
    tone(700, 0.08, 'sine', 0.12, 940);
  }

  /* ------------------------------------------------------------------ 微信解锁挂载 */

  document.addEventListener('WeixinJSBridgeReady', function () { unlock(); }, false);
  ['touchstart', 'touchend', 'pointerdown', 'click'].forEach(function (ev) {
    document.addEventListener(ev, function () { unlock(); }, { once: true, passive: true });
  });

  return {
    unlock: unlock,
    preload: preload,
    speak: speak,
    speakWord: speakWord,
    replayLast: replayLast,
    stopVoices: stopVoices,
    letter: letter,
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
      if (bgmEl && filePlaying) return +bgmEl.volume.toFixed(3);
      return musicGain ? musicGain.gain.value : null;
    },
    bgmMode: function () { return bgmTried ? (bgmReady ? 'file' : 'synth') : 'pending'; },
    bpmNow: function () { return bpm; }
  };
})();
