# -*- coding: utf-8 -*-
"""
pubg-english 音频合成器
全部程序化生成（加法合成 + FFT 带通 + 包络），不含任何受版权保护的采样。
输出 4 首 BGM (mp3 96k stereo) + 8 个 SFX (mp3 96k)。
"""
import os, wave, subprocess, math
import numpy as np

SR = 44100
rng = np.random.default_rng(20261206)
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.normpath(os.path.join(HERE, "..", "assets", "audio"))
# 中间 WAV 优先落 F 盘，避免把 C 盘临时目录写满
_TMPBASE = "F:/tmp" if os.path.isdir("F:/tmp") else os.environ.get("TEMP", "/tmp")
TMPW = os.path.join(_TMPBASE, "pubg_wav")
os.makedirs(TMPW, exist_ok=True)

BGM_NAMES = ("lobby", "run", "boss", "victory")


def ns(d):
    return max(1, int(round(d * SR)))


# ---------------------------------------------------------------- 波形合成
def _harm(freq, dur, kind, nharm, p, detune=0.0):
    """加法合成，谐波幅度 1/k^p，最高谐波限制在 12kHz 以内，天然抗混叠。"""
    n = ns(dur)
    t = np.arange(n) / SR
    f = freq * (1.0 + detune)
    nh = int(min(nharm, max(1, 12000.0 / max(f, 20.0))))
    out = np.zeros(n)
    k = 1
    while k <= nh:
        if kind == "square":
            if k % 2 == 1:
                out += (1.0 / k ** p) * np.sin(2 * np.pi * f * k * t)
        elif kind == "tri":
            if k % 2 == 1:
                sgn = 1.0 if (k % 4 == 1) else -1.0
                out += sgn * (1.0 / (k ** p)) * np.sin(2 * np.pi * f * k * t)
        else:  # saw
            out += (1.0 / k ** p) * np.sin(2 * np.pi * f * k * t)
        k += 1
    return out


def bp(x, lo=0.0, hi=0.0, order=2):
    """FFT 域零相位带通，零相位会有轻微预回声，对短音效无影响。"""
    n = len(x)
    if n < 16:
        return x
    X = np.fft.rfft(x)
    f = np.maximum(np.fft.rfftfreq(n, 1.0 / SR), 1.0)
    r = np.ones_like(f)
    if lo > 0:
        r *= 1.0 / np.sqrt(1.0 + (lo / f) ** (2 * order))
    if hi > 0:
        r *= 1.0 / np.sqrt(1.0 + (f / hi) ** (2 * order))
    return np.fft.irfft(X * r, n=n)


def perc(dur, a=0.002, k=9.0):
    n = ns(dur)
    t = np.arange(n) / SR
    e = np.exp(-k * t)
    na = ns(a)
    if 1 < na < n:
        e[:na] *= np.linspace(0.0, 1.0, na)
    return e


def sust(dur, a=0.03, d=0.12, s=0.78, rel=0.15):
    n = ns(dur)
    e = np.full(n, s)
    na = min(n, ns(a))
    nd = min(n - na, ns(d))
    nr = min(n, ns(rel))
    if na > 1:
        e[:na] = np.linspace(0.0, 1.0, na)
    if nd > 1:
        e[na:na + nd] = 1.0 + (s - 1.0) * np.linspace(0.0, 1.0, nd)
    if nr > 1:
        e[n - nr:] *= np.linspace(1.0, 0.0, nr) ** 1.3
    return e


# ---------------------------------------------------------------- 立体声混音台
class Mix:
    def __init__(self, dur, stereo=True):
        self.n = ns(dur) + ns(0.5)
        self.st = stereo
        self.buf = np.zeros((2, self.n)) if stereo else np.zeros((1, self.n))

    def add(self, sig, at, pan=0.0, gain=1.0):
        i = int(at * SR)
        if i >= self.n or i < 0:
            return
        j = min(self.n, i + len(sig))
        s = sig[: j - i] * gain
        if not self.st:
            self.buf[0, i:j] += s
            return
        ang = (max(-1.0, min(1.0, pan)) + 1.0) * math.pi / 4.0
        self.buf[0, i:j] += s * math.cos(ang) * 1.4142
        self.buf[1, i:j] += s * math.sin(ang) * 1.4142

    def out(self, total, fade_out=0.03, fade_in=0.005):
        y = self.buf[:, : ns(total)]
        fi, fo = ns(fade_in), ns(fade_out)
        if fi > 1:
            y[:, :fi] *= np.linspace(0.0, 1.0, fi)
        if fo > 1:
            y[:, -fo:] *= np.linspace(1.0, 0.0, fo)
        return y


# ---------------------------------------------------------------- 鼓 / 音色
def kick(f0=155.0, f1=44.0, dur=0.25, kk=13.0):
    n = ns(dur)
    t = np.arange(n) / SR
    f = f0 * (f1 / f0) ** (t / dur)
    ph = 2 * np.pi * np.cumsum(f) / SR
    y = np.sin(ph) * np.exp(-t * kk)
    y += bp(rng.standard_normal(n), 1000.0, 9000.0) * np.exp(-t * 260.0) * 0.22
    return y


def snare(dur=0.2):
    n = ns(dur)
    t = np.arange(n) / SR
    noise = bp(rng.standard_normal(n), 1300.0, 7500.0) * np.exp(-t * 20.0)
    body = _harm(196.0, dur, "tri", 5, 1.8) * np.exp(-t * 26.0) * 0.5
    return noise * 0.85 + body


def hat(dur=0.09):
    n = ns(dur)
    t = np.arange(n) / SR
    return bp(rng.standard_normal(n), 6200.0, 0.0) * np.exp(-t * 75.0) * 0.5


def bass_note(f, dur, p=1.7, nh=9):
    return _harm(f, dur, "saw", nh, p) * perc(dur, 0.004, 3.0)


def brass_note(f, dur, dark=False):
    p = 1.9 if dark else 1.35
    nh = 10 if dark else 22
    a = _harm(f, dur, "saw", nh, p, +0.004)
    b = _harm(f, dur, "saw", nh, p, -0.004)
    return (a + b) * 0.5 * sust(dur, 0.035, 0.12, 0.78, min(0.2, dur * 0.3))


def pad_note(f, dur):
    return _harm(f, dur, "tri", 9, 2.2) * sust(dur, 0.4, 0.2, 0.9, 0.6)


def arp_note(f, dur):
    return _harm(f, dur, "square", 9, 1.5) * perc(dur, 0.002, 16.0)


def formant(x, pairs):
    """并联共振峰：每个 (中心, 带宽, 幅度) 一组，模拟人声的声道滤波。"""
    n = len(x)
    X = np.fft.rfft(x)
    f = np.maximum(np.fft.rfftfreq(n, 1.0 / SR), 1.0)
    g = np.zeros_like(f)
    for fc, bw, amp in pairs:
        g += amp / (1.0 + ((f - fc) / (bw * 0.5)) ** 2)
    return np.fft.irfft(X * g, n=n)


def vocal_hey(f0=146.83, dur=0.58, voices=5, seed=7):
    """喊麦式「HEY」：声门脉冲 + 双元音共振峰滑移 + 起始气声，
    一个主唱 + 几个跟喊的轻微失谐叠成一群人，不用任何真人采样。"""
    n = ns(dur)
    t = np.arange(n) / SR
    r = np.random.default_rng(seed)
    out = np.zeros(n)

    for v in range(voices):
        lead = (v == 0)
        det = 1.0 if lead else 1.0 + r.normal(0.0, 0.006)
        lag = 0 if lead else int(abs(r.normal(0.012, 0.006)) * SR)

        # 音高：起音冲高一点再落回，喊出来的味道都在这 50ms 里
        f = f0 * det * (1.0 + (0.13 if lead else 0.09) * np.exp(-t / 0.045))
        ph = 2 * np.pi * np.cumsum(f) / SR
        glottal = (2.0 * ((ph / (2 * np.pi)) % 1.0) - 1.0)   # 锯齿 = 声带脉冲
        src = glottal * 0.88 + r.normal(0.0, 1.0, n) * (0.05 if lead else 0.09)

        # 元音滑移：前段 /e/ 的共振峰，后段并向 /i/
        amp = 1.0 if lead else 0.55
        e = formant(src, [(530.0, 120.0, 1.0), (1820.0, 220.0, 0.62), (2580.0, 300.0, 0.24)])
        i2 = formant(src, [(400.0, 100.0, 1.0), (2150.0, 240.0, 0.58), (2900.0, 320.0, 0.22)])
        w = np.clip(t / 0.20, 0.0, 1.0)
        y = e * (1.0 - w) + i2 * w

        # 开头的 /h/ 气声，让「h」这个辅音听得出来
        y = y * 0.94 + bp(r.normal(0.0, 1.0, n), 900.0, 6500.0) * np.exp(-t * 55.0) * 0.30

        # 包络：10ms 起音、元音撑住到 0.26s 再收口（撑住才听得出元音）
        env = np.clip(t / 0.010, 0.0, 1.0) * np.exp(-np.maximum(t - 0.26, 0.0) * 5.2)
        seg = np.tanh(y * env * 1.25) * 0.55 * amp

        if lag:
            seg = np.concatenate([np.zeros(lag), seg[: n - lag]])
        out += seg

    return out * 2.4


# ---------------------------------------------------------------- 和声（D 大调，与前端合成器一致）
PROG = [
    (73.42, (293.66, 349.23, 440.00)),   # Dm
    (110.00, (220.00, 261.63, 329.63)),  # Am
    (123.47, (246.94, 293.66, 369.99)),  # Bm
    (98.00, (196.00, 233.08, 293.66)),   # Gm
    (73.42, (293.66, 369.99, 440.00)),   # D
    (110.00, (220.00, 277.18, 329.63)),  # A
    (98.00, (196.00, 246.94, 293.66)),   # G
    (110.00, (220.00, 277.18, 329.63)),  # A
]


def lead_note(f, dur):
    """主旋律音色：双锯齿微失谐 + 快速起音，比铜管亮，能顶在鼓上面。"""
    a = _harm(f, dur, "saw", 12, 1.35, +0.003)
    b = _harm(f, dur, "saw", 12, 1.35, -0.003)
    return (a + b) * 0.5 * sust(dur, 0.006, 0.05, 0.72, min(0.12, dur * 0.4))


def drive(x, k=2.8, post=0.9):
    """软失真：tanh 削波，谐波变密，贝斯/和弦就有了硬核的“毛边”。"""
    return np.tanh(x * k) / np.tanh(k) * post


def clap(dur=0.26):
    """拍手：三段极短噪声错开，比军鼓更“炸”，硬核鼓组常用。"""
    n = ns(dur)
    y = np.zeros(n)
    for i, off in enumerate((0.0, 0.010, 0.021)):
        k = int(off * SR)
        m = n - k
        seg = bp(rng.standard_normal(m), 1100.0, 7000.0) * np.exp(-np.arange(m) / SR * (34.0 - i * 6))
        y[k:] += seg * (0.9 - i * 0.18)
    return y * 0.55


def metal_hit(f=180.0, dur=0.3):
    """金属打击：非谐分音 + 噪声，工业味道的“铛”。"""
    n = ns(dur)
    t = np.arange(n) / SR
    y = np.zeros(n)
    for i, mul in enumerate((1.0, 2.41, 3.87, 5.63)):
        y += np.sin(2 * np.pi * f * mul * t) * np.exp(-t * (11.0 + i * 4)) / (i + 1.6)
    y += bp(rng.standard_normal(n), 2500.0, 9000.0) * np.exp(-t * 26.0) * 0.35
    return y * 0.5


def riff_note(f, dur):
    """失真强力和弦：根音 + 五度 + 八度，压成一条，硬核 riff 的骨架。"""
    n = ns(dur)
    y = np.zeros(n)
    for mul, g in ((1.0, 1.0), (1.5, 0.7), (2.0, 0.55)):
        y += _harm(f * mul, dur, "saw", 10, 1.25) * g
    y *= sust(dur, 0.004, 0.05, 0.8, min(0.06, dur * 0.3))
    return drive(y * 0.5, 3.2, 0.75)


def tom(f0=150.0, dur=0.34):
    """落地通鼓：音高下滑 + 皮膜噪声，用来做段尾滚奏。"""
    n = ns(dur)
    t = np.arange(n) / SR
    f = f0 * (0.55 ** (t / dur))
    ph = 2 * np.pi * np.cumsum(f) / SR
    y = np.sin(ph) * np.exp(-t * 9.0)
    y += bp(rng.standard_normal(n), 120.0, 1800.0) * np.exp(-t * 30.0) * 0.25
    return y


def fanfare(freqs, dur=1.1):
    """开场号角：多层铜管错开 12ms 同时吹，最后一层翻高八度。"""
    n = ns(dur)
    out = np.zeros(n)
    for i, f in enumerate(freqs):
        sig = brass_note(f, dur, False)
        k = int(i * 0.012 * SR)
        if k:
            sig = np.concatenate([np.zeros(k), sig[: max(0, n - k)]])
        out[: len(sig)] += sig[: n][: len(sig)]
    return out / max(1, len(freqs)) * 1.8


def sub_note(f, dur):
    """次低频：纯正弦，垫在贝斯下面，手机小喇叭也能感到胸口有东西。"""
    n = ns(dur)
    t = np.arange(n) / SR
    return np.sin(2 * np.pi * f * t) * perc(dur, 0.006, 2.0)


def crash(dur=2.6):
    """镲片：高频噪声长衰减 + 一点中频金属体，用来切段落。"""
    n = ns(dur)
    t = np.arange(n) / SR
    y = bp(rng.standard_normal(n), 4200.0, 0.0) * np.exp(-t * 2.4)
    y += bp(rng.standard_normal(n), 700.0, 5200.0) * np.exp(-t * 6.5) * 0.45
    return y * 0.55


def riser(dur):
    """上扬噪声：把噪声切成 16 段，逐段抬高下限，最后一段最亮。"""
    n = ns(dur)
    t = np.arange(n) / SR
    x = rng.standard_normal(n)
    out = np.zeros(n)
    seg = max(1, n // 16)
    for i in range(16):
        a, b = i * seg, min(n, (i + 1) * seg)
        if b - a < 8:
            continue
        lo = 280.0 * (2.4 ** (i / 15.0))
        out[a:b] = bp(x[a:b], lo, 13000.0)
    return out * (t / dur) ** 2.2 * 0.62


def pump_env(total, kick_times, depth=0.62, rec=0.16):
    """侧链泵感：每次底鼓把整体（主要作用在贝斯上）压下去，再抬回来。"""
    n = ns(total)
    e = np.ones(n)
    L = ns(rec)
    for kt in kick_times:
        i = int(kt * SR)
        if i >= n:
            continue
        j = min(n, i + L)
        if j - i < 4:
            continue
        curve = (1.0 - depth) + depth * np.linspace(0.0, 1.0, j - i) ** 0.55
        np.minimum(e[i:j], curve, out=e[i:j])
    return e


def music(kind):
    """v2「燃」编曲：提速 + 主旋律钩子 + 侧链泵感 + 段落镲/上扬音。"""
    bpm, reps = {"lobby": (138, 3), "run": (152, 3), "boss": (162, 3)}[kind]
    use_pad = kind == "lobby"
    use_arp = kind in ("run", "boss")
    dark = kind == "boss"
    heavy = 1.0 if kind == "lobby" else (1.12 if kind == "run" else 1.24)

    step = 60.0 / bpm / 4.0
    bar = step * 16.0
    total = bar * 8 * reps
    m = Mix(total, stereo=True)
    mb = Mix(total, stereo=True)      # 贝斯 + 次低频单独走总线，方便上侧链
    kick_times = []

    # 人声喊麦：预渲染好，别在 24 小节循环里反复做 FFT
    HEY = [vocal_hey(146.83, 0.58, 5, seed=s) for s in (7, 13)]
    HEY_HI = vocal_hey(220.0, 0.46, 4, seed=21)
    HEY_DARK = [vocal_hey(196.0, 0.36, 4, seed=30 + k) for k in range(4)]

    # 大厅（首屏）专用：开场号角、通鼓滚奏、史诗铺底
    epic = kind == "lobby"
    FANFARE = fanfare((293.66, 369.99, 440.00, 587.33), 1.2) if epic else None
    TOMS = [tom(150.0 * r, 0.36) for r in (1.0, 0.82, 0.68)]

    # 主旋律动机（D 大调五声：D E F# A B D），按 16 分格落点
    LEAD = [  # (step, 音级, 时值步数)
        (0, 4, 2), (2, 3, 1), (3, 2, 1), (4, 3, 2), (6, 4, 2),
        (8, 5, 3), (11, 4, 2), (13, 3, 3),
    ]
    SCALE = (293.66, 349.23, 392.00, 440.00, 523.25, 587.33)   # D 小调五声 D F G A C D

    for r in range(reps):
        for b in range(8):
            t0 = (r * 8 + b) * bar
            root, chord = PROG[b]
            section_start = (b == 0)

            # ---- 鼓组：四拍底鼓 + 反拍小底鼓，比原来更顶
            for s in (0, 4, 8, 12):
                m.add(kick(), t0 + s * step, 0.0, 1.02)
                kick_times.append(t0 + s * step)
            if not section_start:
                for s in (6, 14):
                    m.add(kick(dur=0.18, kk=18.0), t0 + s * step, 0.0, 0.55)
                    kick_times.append(t0 + s * step)
            for s in (4, 12):
                m.add(snare(), t0 + s * step, 0.06, 0.52 * heavy)
                m.add(clap(), t0 + s * step, -0.14, 0.34 * heavy)
            # 每 4 小节末尾加一段军鼓滚奏（16 分渐强），把下一段推起来
            if b % 4 == 3:
                for i, s in enumerate((12, 13, 14, 15)):
                    m.add(snare(0.14), t0 + s * step, 0.04,
                          0.20 + 0.09 * i)
            # 踩镲：16 分，反拍开镲更亮
            for s in range(16):
                g = (0.135 if s % 4 == 2 else (0.085 if s % 4 == 0 else 0.075))
                m.add(hat(0.16 if s % 4 == 2 else 0.09),
                      t0 + s * step, -0.22 if s % 2 else 0.24, g * heavy)

            # ---- 贝斯：根音推进 + 八度跳，垫一层次低频
            bpat = ((0, 1.0, 0.62), (3, 1.0, 0.55), (6, 2.0, 0.42),
                    (8, 1.0, 0.62), (10, 1.0, 0.46), (11, 1.0, 0.55),
                    (14, 2.0, 0.40))
            for s, mul, g in bpat:
                mb.add(drive(bass_note(root * mul, step * 1.8, 1.9 if dark else 1.7), 2.4, 0.85),
                       t0 + s * step, -0.08, g)
            for s, mul, g in ((0, 0.5, 0.40), (8, 0.5, 0.38)):
                mb.add(sub_note(root * mul, step * 3.4), t0 + s * step, 0.0, g)

            # ---- 铜管：长和弦 + 反拍短促重音（切分感就是这个给的）
            bl = step * 3.2
            chord_sig = np.zeros(ns(bl))
            for f in chord:
                chord_sig += brass_note(f, bl, dark)
            chord_sig /= len(chord)
            m.add(chord_sig, t0, 0.16, 0.26 if dark else (0.38 if epic else 0.30))
            for s in (3, 7, 11, 15):
                for f in (chord[1], chord[2]):
                    m.add(brass_note(f * 2, step * 0.55, dark),
                          t0 + s * step, 0.28, 0.16 if epic else 0.11)
            m.add(brass_note(chord[2] * 2, step * 1.4, dark), t0 + 6 * step, 0.30, 0.15)
            for k in range(3):
                m.add(brass_note(chord[k] * 2, step * 1.1, dark),
                      t0 + 10 * step + k * 0.055, 0.34, 0.10)

            # ---- 主旋律钩子：双八度叠加，第二遍高八度收尾
            hi = 2 if (r + b) % 2 else 1
            for s, deg, ln in LEAD:
                f = SCALE[deg]
                m.add(lead_note(f, step * ln * 0.95), t0 + s * step, 0.12,
                      0.245 if epic else 0.215)
                m.add(lead_note(f * 2, step * ln * 0.9), t0 + s * step, -0.30,
                      (0.09 if epic else 0.075) * hi)
                # 大厅加一层低八度铜管对位，合唱感/史诗感就来自这层
                if epic:
                    m.add(brass_note(f * 0.5, step * ln * 0.9), t0 + s * step, -0.12, 0.10)

            # ---- 长音 pad（大厅）：铺底别太厚，给鼓和旋律让路
            if use_pad:
                for f in chord:
                    m.add(pad_note(f * 0.5, bar * 0.99), t0, -0.28, 0.062)
                    m.add(pad_note(f * 2, bar * 0.99), t0, 0.36, 0.032)   # 高八度弦乐，撑宽度
                m.add(pad_note(root * 2, bar * 0.99), t0, 0.26, 0.04)

            # ---- 16 分琶音（跑酷 / BOSS）：比原来更密更亮
            if use_arp:
                seq = (chord[0] * 2, chord[1] * 2, chord[2] * 2,
                       chord[0] * 4, chord[2] * 2, chord[1] * 2)
                for s in range(16):
                    f = seq[s % len(seq)]
                    m.add(arp_note(f, step * 0.9), t0 + s * step,
                          0.22 if s % 2 else -0.22, 0.085)

            # ---- BOSS：三全音张力 + 加密军鼓
            if dark:
                m.add(_harm(311.13, bar * 0.55, "saw", 6, 2.2) *
                      sust(bar * 0.55, 0.3, 0.2, 0.7, 0.3), t0 + 8 * step, 0.0, 0.06)
                for s in (7, 15):
                    m.add(snare(0.16), t0 + s * step, -0.04, 0.24)

            # ---- 段落标记：镲片 + 最后一小节的上扬噪声
            if section_start or b == 4:
                m.add(crash(), t0, 0.0, 0.30)
            if epic and r == 0 and b == 0:
                m.add(FANFARE, t0, 0.0, 0.46)
                m.add(kick(150.0, 36.0, 0.7, 6.0), t0, 0.0, 1.0)
                m.add(sub_note(73.42, 2.2), t0, 0.0, 0.6)
            # 段尾通鼓滚奏（大厅）
            if epic and b in (3, 7):
                for i, st in enumerate((10, 12, 14)):
                    m.add(TOMS[i], t0 + st * step, -0.18 + i * 0.18, 0.42 - i * 0.05)
            if b % 4 == 3:
                m.add(riser(bar * 0.98), t0, 0.0, 0.20)

            # ---- 硬核层：工业金属点 + 大厅的失真 riff
            for s in (2, 6, 10, 14):
                m.add(metal_hit(150.0 if s % 4 == 2 else 210.0), t0 + s * step,
                      0.30 if s % 4 == 2 else -0.30, 0.26 * heavy)
            if epic:
                for s in range(0, 16, 2):
                    m.add(riff_note(root * 4, step * 1.1), t0 + s * step,
                          -0.05, 0.22 if s % 4 else 0.27)

            # ---- 人声喊麦：段落起手一嗓子、段尾 pickup、BOSS 加密
            if b == 0:
                m.add(HEY[(r + b) % 2], t0, 0.0, 0.58)
            elif b == 4:
                m.add(HEY_HI, t0, 0.0, 0.42)
            elif b in (3, 7):
                m.add(HEY[(r + b) % 2], t0 + 12 * step, -0.12, 0.40)
            if dark and b % 2 == 1:
                m.add(HEY_DARK[(r + b) % 4], t0 + 14 * step, 0.16, 0.30)

    # 母线轻失真：给整体加一层毛边，硬核感的最后一笔
    if kind != "victory":
        m.buf = drive(m.buf, 1.35, 1.0) * 0.72

    # 贝斯过侧链，再并回主总线
    env = pump_env(total, kick_times)
    if len(env) < m.n:
        env = np.concatenate([env, np.ones(m.n - len(env))])
    m.buf += mb.buf[:, :m.n] * env[:m.n][None, :]

    return m.out(total), total



# ---------------------------------------------------------------- 音效
def metal_click(f, dur, k, bright=1.8):
    n = ns(dur)
    t = np.arange(n) / SR
    y = _harm(f, dur, "square", 6, 1.15) * np.exp(-t * k) * 0.42
    y += bp(rng.standard_normal(n), f * bright, 11000.0) * np.exp(-t * k * 0.9) * 0.58
    return y


def sfx_click():
    n = ns(0.13)
    y = _harm(3200.0, 0.13, "square", 7, 1.1) * perc(0.13, 0.0008, 80.0)
    y += bp(rng.standard_normal(n), 2600.0, 12000.0) * perc(0.13, 0.0005, 150.0) * 0.25
    y += _harm(1900.0, 0.13, "sine", 3, 1.0) * perc(0.13, 0.0005, 110.0) * 0.3
    return y


def sfx_reload():
    m = Mix(0.75, stereo=False)
    m.add(metal_click(900.0, 0.13, 62.0), 0.000, 0.0, 0.62)   # 栓上抬
    m.add(metal_click(620.0, 0.13, 55.0), 0.085, 0.0, 0.55)   # 退壳
    m.add(metal_click(1500.0, 0.12, 48.0), 0.195, 0.0, 0.45)  # 弹匣卡入
    n = ns(0.2)
    t = np.arange(n) / SR
    m.add(bp(rng.standard_normal(n), 700.0, 3200.0) * np.exp(-t * 14.0) * 0.14, 0.30, 0.0, 1.0)
    m.add(metal_click(470.0, 0.16, 70.0), 0.425, 0.0, 0.72)   # 拉栓到位
    m.add(metal_click(1250.0, 0.10, 90.0), 0.470, 0.0, 0.28)  # 余振
    return m.out(0.75, 0.05)[0]


def sfx_swipe():
    dur = 0.34
    n = ns(dur)
    t = np.arange(n) / SR
    src = rng.standard_normal(n)
    hi = bp(src, 1200.0, 6000.0) * np.exp(-t * 10.0)
    lo = bp(src, 250.0, 1400.0) * np.exp(-t * 8.0)
    w = np.clip(t / 0.18, 0.0, 1.0)
    y = hi * (1.0 - w) * 0.85 + lo * w * 0.75
    y *= np.clip(t / 0.012, 0.0, 1.0)
    return y


def sfx_coin():
    m = Mix(0.5, stereo=False)
    for i, (f, at) in enumerate(((1790.0, 0.0), (2650.0, 0.058))):
        d = 0.30
        n = ns(d)
        t = np.arange(n) / SR
        s = (np.sin(2 * np.pi * f * t) + 0.35 * np.sin(2 * np.pi * f * 2 * t) +
             0.12 * np.sin(2 * np.pi * f * 3 * t)) * np.exp(-t * 15.0) * 0.5
        m.add(s, at, 0.0, 1.0)
    return m.out(0.5, 0.05)[0]


def sfx_hit():
    m = Mix(0.42, stereo=False)
    n = ns(0.42)
    t = np.arange(n) / SR
    m.add(bp(rng.standard_normal(n), 1900.0, 12000.0) * np.exp(-t * 28.0) * 0.62, 0.0, 0.0, 1.0)
    m.add(_harm(238.0, 0.18, "square", 7, 1.1) * perc(0.18, 0.001, 22.0), 0.0, 0.0, 0.45)
    m.add(np.sin(2 * np.pi * 4300.0 * t) * np.exp(-t * 42.0), 0.0, 0.0, 0.10)
    return m.out(0.42, 0.05)[0]


def sfx_shot():
    dur = 1.15
    n = ns(dur)
    t = np.arange(n) / SR
    crack = bp(rng.standard_normal(n), 300.0, 9500.0) * np.exp(-t * 55.0) * 0.95
    f = 120.0 * (38.0 / 120.0) ** (np.minimum(t, 0.4) / 0.4)
    ph = 2 * np.pi * np.cumsum(f) / SR
    thump = np.sin(ph) * np.exp(-t * 7.0) * 0.9
    tail = bp(rng.standard_normal(n), 200.0, 3200.0) * np.exp(-t * 4.0) * 0.30
    y = crack + thump + tail
    # 简易梳状混响（尾部空间感）
    for i, d in enumerate((0.037, 0.055, 0.073, 0.095)):
        k = ns(d)
        y[k:] += y[:-k] * (0.30 ** (i + 1)) * 0.9
    return y


def sfx_wrong():
    dur = 0.36
    n = ns(dur)
    t = np.arange(n) / SR
    f = 190.0 * (116.0 / 190.0) ** (t / dur)
    ph = 2 * np.pi * np.cumsum(f) / SR
    y = np.sin(ph) * 0.60 + np.sin(2 * ph) * 0.16 + np.sin(3 * ph) * 0.07
    y *= np.clip(t / 0.006, 0.0, 1.0) * np.exp(-t * 6.5)
    return y


def sfx_heli():
    dur = 2.9
    n = ns(dur)
    t = np.arange(n) / SR
    rumble = bp(rng.standard_normal(n), 0.0, 380.0, 3) * 0.55
    low = np.sin(2 * np.pi * 52.0 * t) * 0.32
    blade = np.zeros(n)
    per, tt = 0.165, 0.0
    k = 0
    while tt < dur:
        d = 0.10
        m = ns(d)
        s = np.arange(m) / SR
        amp = 0.50 * (0.72 + 0.28 * math.sin(2 * math.pi * 2.3 * tt))
        seg = np.sin(2 * np.pi * 68.0 * s) * np.exp(-s * 38.0) * amp
        i = ns(tt)
        j = min(n, i + m)
        blade[i:j] += seg[: j - i]
        tt += per
        k += 1
    y = (rumble + low + blade) * 0.78
    env = np.minimum(1.0, t / 0.35) * np.minimum(1.0, (dur - t) / 0.6)
    return y * np.maximum(env, 0.0)


def sfx_victory():
    total = 5.8
    m = Mix(total, stereo=True)
    # 起势：上扬噪声把情绪吊起来
    m.add(riser(0.95), 0.0, 0.0, 0.55)
    # 军号上行琶音
    notes = (587.33, 739.99, 880.00, 1174.66, 1479.98, 1760.00)
    for i, f in enumerate(notes):
        m.add(brass_note(f, 0.30), i * 0.088, 0.10, 0.26)
    # 落地重击 + 全和弦 + 次低频
    m.add(kick(160.0, 40.0, 0.55, 8.0), 0.92, 0.0, 1.0)
    m.add(crash(), 0.92, 0.0, 0.42)
    m.add(sub_note(73.42, 1.8), 0.92, 0.0, 0.55)
    chord = (293.66, 369.99, 440.00, 587.33)
    cs = np.zeros(ns(2.8))
    for f in chord:
        cs += brass_note(f, 2.8)
    m.add(cs / len(chord), 1.02, 0.0, 0.38)
    m.add(pad_note(146.83, 3.4), 1.02, -0.1, 0.16)
    # 军鼓滚奏
    for i in range(9):
        m.add(snare(0.14), 0.70 + i * 0.055, -0.15 + i * 0.03, 0.18 + i * 0.012)
    # 尾镲
    n2 = ns(1.6)
    m.add(bp(rng.standard_normal(n2), 5000.0, 0.0) * np.exp(-np.arange(n2) / SR * 3.6) * 0.12,
          1.05, 0.2, 1.0)
    return m.out(total, 0.35, 0.008)


# ---------------------------------------------------------------- 归一化 & 导出
def norm(x, rms_target, ceiling=0.94):
    r = np.sqrt(np.mean(x ** 2)) + 1e-12
    y = x * (rms_target / r)
    p = np.max(np.abs(y)) + 1e-12
    if p > ceiling:
        y *= ceiling / p
    return y


def softclip(x, knee=0.70, ceil=0.905):
    """软限幅：膝点以上用 tanh 压，峰值不炸，但中低电平的冲击力留住。"""
    a = np.abs(x)
    y = x.copy()
    m = a > knee
    if np.any(m):
        y[m] = np.sign(x[m]) * (knee + (ceil - knee) * np.tanh((a[m] - knee) / (ceil - knee)))
    return y


def write_mp3(name, x, bitrate="96k"):
    x = np.clip(np.nan_to_num(x), -1.0, 1.0)
    if x.ndim == 1:
        x = np.vstack([x, x])
    wav_path = os.path.join(TMPW, name + ".wav")
    inter = (x.T * 32767.0).astype("<i2")
    with wave.open(wav_path, "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(inter.tobytes())
    sub = "bgm" if name in BGM_NAMES else "sfx"
    out = os.path.join(ROOT, sub, name + ".mp3")
    os.makedirs(os.path.dirname(out), exist_ok=True)
    raw = os.path.join(TMPW, name + ".raw.mp3")
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", wav_path,
                    "-c:a", "mp3_mf", "-b:a", bitrate,
                    "-ac", "2", "-ar", "44100", raw], check=True)
    # mp3_mf 会把平均码率字段写错（实际 96k 却标成 332k），导致 ffprobe 与
    # 部分播放器把时长算错。无损重封装一次，重写 Xing/Info 头即可修正。
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", raw, "-c", "copy",
                    "-write_xing", "1", out], check=True)
    try:
        os.remove(raw)
    except OSError:
        pass
    return out, os.path.getsize(out)


def techno():
    """硬派 techno（首屏）：150bpm，四踩底鼓 + 反拍开镲 + 滚动失真贝斯，
    没有长旋律，靠律动和音色推着走。工业鼓点 + 上扬噪声做段落。"""
    bpm, reps, bars = 150, 3, 8
    step = 60.0 / bpm / 4.0
    bar = step * 16.0
    total = bar * bars * reps
    m = Mix(total, stereo=True)
    mb = Mix(total, stereo=True)     # 贝斯 + rumble 单独总线，上侧链
    kick_times = []

    # 调性：D 小调，四小节动一次根音（D D F C / D D Bb C）
    ROOTS = (73.42, 73.42, 87.31, 65.41, 73.42, 73.42, 58.27, 65.41)

    HEY = [vocal_hey(146.83, 0.52, 5, seed=s) for s in (7, 13)]
    HEY_HI = vocal_hey(220.0, 0.42, 4, seed=21)

    for r in range(reps):
        for b in range(bars):
            t0 = (r * bars + b) * bar
            root = ROOTS[b]
            full = (b % 8) >= 4        # 后半段加满：stab、金属点、加倍镲

            # ---- 四踩底鼓（失真，techno 的心脏）
            for s in (0, 4, 8, 12):
                m.add(drive(kick(150.0, 42.0, 0.34, 8.5), 1.5, 0.88), t0 + s * step, 0.0, 1.0)
                kick_times.append(t0 + s * step)

            # ---- 反拍开镲：techno 最有辨识度的那一下
            for s in (2, 6, 10, 14):
                m.add(hat(0.30), t0 + s * step, 0.22, 0.32 if full else 0.27)
            # 16 分闭镲铺底
            for s in range(16):
                if s % 4 == 2:
                    continue
                m.add(hat(0.05), t0 + s * step, -0.24, 0.085)
            # 高频 ride：给 techno 一点“嘶”，避免整首变闷
            for s in (1, 5, 9, 13):
                m.add(hat(0.12), t0 + s * step, 0.26, 0.065)

            # ---- 拍手在 2、4 拍
            for s in (4, 12):
                m.add(clap(), t0 + s * step, -0.12, 0.40)
                m.add(snare(0.16), t0 + s * step, 0.10, 0.26)

            # ---- 滚动贝斯：16 分不断，重音落在反拍
            for s in range(16):
                if s % 4 == 0:
                    continue                      # 让底鼓独占正拍
                f = root * (2.0 if s % 4 == 3 else 1.0)
                g = 0.40 if s % 4 == 2 else 0.30
                mb.add(drive(bass_note(f, step * 0.92, 2.0), 3.0, 0.8),
                       t0 + s * step, -0.06, g)
            # rumble：低频噪声铺底，techno 的“地动感”
            mb.add(bp(rng.standard_normal(ns(bar)), 0.0, 105.0, 3) * 0.5,
                   t0, 0.0, 0.34)

            # ---- 和弦 stab：短促、带一点回声，只在后半段出现
            if full:
                for s in (3, 7, 11, 15):
                    st = np.zeros(ns(step * 1.5))
                    for f in (root * 4, root * 4 * 1.19, root * 4 * 1.5):
                        sig = _harm(f, step * 1.2, "saw", 8, 1.5) * perc(step * 1.2, 0.002, 14.0)
                        st[: len(sig)] += sig[: len(st)]
                    st = drive(st * 0.5, 2.6, 0.8)
                    m.add(st, t0 + s * step, 0.16, 0.20)
                    m.add(st * 2.0, t0 + s * step, -0.28, 0.07)   # 高八度亮层
                    m.add(st, t0 + s * step + step * 0.75, -0.24, 0.08)   # slap-back 回声

            # ---- 工业金属点 + 段落镲 / 上扬
            if full and b % 2 == 1:
                m.add(metal_hit(165.0), t0 + 14 * step, 0.30, 0.22)
            if b in (0, 4):
                m.add(crash(), t0, 0.0, 0.34)
                m.add(sub_note(73.42, 1.6), t0, 0.0, 0.5)
            if b in (3, 7):
                m.add(riser(bar * 0.98), t0, 0.0, 0.26)

            # ---- 喊麦：段起手 + pickup
            if b == 0:
                m.add(HEY[(r + b) % 2], t0, 0.0, 0.52)
            elif b == 4:
                m.add(HEY_HI, t0, 0.0, 0.40)
            elif b in (3, 7):
                m.add(HEY[(r + b) % 2], t0 + 12 * step, -0.1, 0.38)

    # 贝斯 + rumble 过侧链：底鼓一响就压下去，律动感全靠这个
    env = pump_env(total, kick_times, depth=0.72, rec=0.15)
    if len(env) < m.n:
        env = np.concatenate([env, np.ones(m.n - len(env))])
    m.buf += mb.buf[:, : m.n] * env[: m.n][None, :]

    # 母线轻失真 + 轻微压缩感
    m.buf = drive(m.buf, 1.3, 1.0) * 0.80
    return m.out(total), total


def main():
    jobs = []
    for kind, rms in (("lobby", 0.192), ("run", 0.190), ("boss", 0.198)):
        sig, total = techno() if kind == "lobby" else music(kind)
        jobs.append((kind, softclip(norm(sig, rms, ceiling=2.0))))
        print("  render %-9s %6.2fs" % (kind, total))

    vic = sfx_victory()
    jobs.append(("victory", softclip(norm(vic, 0.170, ceiling=2.0))))

    sfx_list = [("click", sfx_click, 0.130), ("reload", sfx_reload, 0.180),
                ("swipe", sfx_swipe, 0.150), ("coin", sfx_coin, 0.160),
                ("hit", sfx_hit, 0.190), ("shot", sfx_shot, 0.200),
                ("wrong", sfx_wrong, 0.170), ("heli", sfx_heli, 0.140)]
    for nm, fn, rms in sfx_list:
        jobs.append((nm, norm(fn(), rms)))

    print("\n%-10s %9s" % ("file", "size"))
    for name, sig in jobs:
        out, size = write_mp3(name, sig)
        print("%-10s %8.1f KB  %s" % (name, size / 1024.0, out))


if __name__ == "__main__":
    main()
