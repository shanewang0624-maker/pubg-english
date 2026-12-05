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
  var bpm = 96;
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
      master.gain.value = 0.9;
      master.connect(ctx.destination);

      musicGain = ctx.createGain();
      musicGain.gain.value = 0.22;          // 层 1 默认 22%
      musicGain.connect(master);

      sfxGain = ctx.createGain();
      sfxGain.gain.value = 0.5;
      sfxGain.connect(master);

      voiceGain = ctx.createGain();
      voiceGain.gain.value = 1;
      voiceGain.connect(master);
    } catch (e) {
      ctx = null;
    }
    return ctx;
  }

  /* 解锁：必须在用户手势里调用一次 */
  function unlock() {
    ensureCtx();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(function () {});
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
    if (musicOn && !running) startMusic();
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

  // A 小调走位，step 为 16 分音符
  var BASS_LINE = [110, 0, 110, 0, 131, 0, 165, 0, 110, 0, 110, 0, 98, 0, 131, 0];

  function scheduleStep(i, t) {
    var s = i % 16;
    if (s % 4 === 0) kick(t);
    if (s % 4 === 2) hat(t, 0.09);
    if (s % 2 === 1) hat(t, 0.045);
    var b = BASS_LINE[s];
    if (b) bass(t, b, 0.16);
    if (s === 0) pad(t, [220, 261.6, 329.6], (60 / bpm) * 2);
    if (s === 8) pad(t, [196, 246.9, 293.7], (60 / bpm) * 2);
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
      startMusic();
      if (musicGain) musicGain.gain.value = 0.22;
    } else {
      stopMusic();
    }
    return musicOn;
  }

  function toggleMusic() { return setMusicOn(!musicOn); }

  /* 冲刺 / 决赛圈加速 */
  function setEnergy(high) {
    bpm = high ? 122 : 96;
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

  function tts(text, rate) {
    try {
      if (!('speechSynthesis' in window)) return;
      window.speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(text);
      u.lang = 'en-US';
      u.rate = rate || 1;
      u.pitch = 1.05;
      window.speechSynthesis.speak(u);
    } catch (e) {}
  }

  function stopVoices() {
    Object.keys(pool).forEach(function (k) {
      var a = pool[k];
      try { a.pause(); a.currentTime = 0; } catch (e) {}
    });
  }

  /* 说单词：1.0 常速 / 0.72 慢速 */
  function speak(word, rate) {
    var key = String(word || '').toLowerCase();
    if (!key) return;
    lastWord = key;
    stopVoices();
    var a = pool[key];
    if (!a) {
      var n = new Audio();
      n.preload = 'auto';
      n.src = voiceUrl(key);
      pool[key] = n;
      a = n;
    }
    try {
      a.muted = false;
      a.currentTime = 0;
      a.playbackRate = Math.max(0.65, Math.min(1.2, rate || 1));
      var p = a.play();
      if (p && p.catch) p.catch(function () { tts(key, rate || 1); });
    } catch (e) {
      tts(key, rate || 1);
    }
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
    replayLast: replayLast,
    stopVoices: stopVoices,
    letter: letter,
    setMusicOn: setMusicOn,
    toggleMusic: toggleMusic,
    isMusicOn: function () { return musicOn; },
    setEnergy: setEnergy,
    sfx: SFX
  };
})();
