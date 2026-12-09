/* ================================================================
 * Lobby3D —— 3D 军械展示大厅（v116：GLB 热插拔 + 精细占位体 + 参数化武器）
 * ================================================================ */
import { THREE_, bus } from './SceneManager.js';
import { loadManifest, modelPath, loadModel, proceduralMotion, crossFade, playOnce } from './ModelLoader.js';
import { makeMummy, poseMummy, makeWeapon, GUN_SPEC } from './Factory.js';
import { RoomEnvironment } from './RoomEnvironment.js';

const ACCENT = { s1: 0xf59e0b, s2: 0x38bdf8 };
const HERO_H = 2.2;

/* 动作库分类：按中英双名关键词归到四个抽屉标签 */
const ACTION_CATS = [
  { id: 'dance', name: '热舞', re: /舞蹈|dance/ },
  { id: 'fight', name: '格斗·施法', re: /拳击|box|踢|kick|劈|chop|施法|cast|开火|fire|射击|shoot|受击|hit|落败|defeat/ },
  { id: 'sport', name: '运动', re: /跑步|run|跳跃|jump|运球|dribble|投篮|basketball|空翻|flip|热身|warm|逃跑|flee/ },
  { id: 'fun', name: '搞怪', re: /大笑|laugh|搞怪|freaky|比心|heart|摆酷|swagger|点头|agree|生气|angry|沮丧|depress|害怕|scared|张望|look|胜利|victory/ }
];

/* 分部位点击：各带一池动作 + 一句英文互动 */
const PART_POOL = {
  head: { pool: ['大笑 laugh_01', '搞怪 freaky', '比心 heart_pose', '点头 agree'], say: "Look at my moves!" },
  body: { pool: ['拳击_01 box_01', '施法 cast_a_spell', '劈砍 chop', '前踢 front_kick'], say: 'Ready for action!' },
  legs: { pool: ['空翻 flip', '跳跃 jump', '投篮 basketball_shot', '变向运球 crossover_dribble'], say: 'Jump high!' }
};

export default class Lobby3D {
  constructor(sm) {
    this.sm = sm;
    this.group = new THREE_.Group();
    this.angle = 0; this.spin = 0; this.drag = null; this.moved = 0;
    this.season = 's1'; this.wave = 0; this.onceUntil = 0; this.funTimer = 0;
    /* ?gun=xxx 可临时预览任意枪型，不写存档、不影响正常流程 */
    try { this.gunId = new URLSearchParams(location.search).get('gun') || ''; }
    catch (e) { this.gunId = ''; }
    this.zoomK = 0; this.zoomTarget = 0; this.zoomKind = null; this.spinBoost = 0; this.ripples = [];
    this.accents = [];
    this.model = null;
    this.state = 'idle';
    this.playing = null; this._playToken = 0; this._bubbleUntil = 0;

    this._buildStage();
    this._buildMummy();
    this._buildShadow();
    this._buildWeapon();
    /* 切枪圆环已移除：换枪走右上角胶囊/军火库 */
    this._bindInput();
  }

  /* ---------- 背景：v131 起交给固定背景图 ----------
   * 用户明确要求「用固定的背景图」：不再用 26 半径的环景圆柱 + 平面地板。
   * 圆筒墙和地板在屏幕上会形成一条水平硬边（墙脚亮、地面暗），
   * 而且竖屏 31° 的视场只截到照片的一小块，看着像一堵巨大的假柱子。
   * 现在背景走 CSS 的 lobby_sandstone_*.webp，3D 层只留角色、圆盘和光影。 */
  _buildHall() {
    this.wall = null;
    this.bgTex = null;
  }

  /* ---------- PBR 环境反射 ---------- */
  _buildEnv() {
    try {
      const pmrem = new THREE_.PMREMGenerator(this.sm.renderer);
      const room = new RoomEnvironment();
      this.envRT = pmrem.fromScene(room, 0.04);
      room.dispose && room.dispose();
      pmrem.dispose();
      this.envReady = true;
    } catch (e) {
      this.envReady = false;
    }
  }

  _buildStage() {
    this.fog = new THREE_.FogExp2(0x1f1913, 0.016);   // 暖砂岩尘雾
    this._buildHall();
    this._buildEnv();
    const g = this.group;
    /* 圆盘整体缩到角色的 2.1 倍身高：原尺寸直径 11 单位，
       竖屏横屏都会顶出画框、前沿被 Dock 压住，缩到 0.62 才装得进安全区 */
    const plat = new THREE_.Group();
    plat.scale.setScalar(0.46);
    g.add(plat);
    this.plat = plat;

    const base = new THREE_.Mesh(
      new THREE_.CylinderGeometry(5.2, 5.6, 0.5, 64),
      new THREE_.MeshStandardMaterial({ color: 0x6a4a2a, metalness: 0.82, roughness: 0.38 })
    );
    base.position.y = -0.25; plat.add(base);

    /* 做旧古铜浮雕外圈：宽环 + 竖向刻槽，模仿参考图的盘沿 */
    this.bronzeRim = new THREE_.Mesh(
      new THREE_.TorusGeometry(5.05, 0.34, 12, 96),
      new THREE_.MeshStandardMaterial({ color: 0x7a5730, metalness: 0.85, roughness: 0.42 })
    );
    this.bronzeRim.rotation.x = Math.PI / 2;
    this.bronzeRim.position.y = 0.04;
    plat.add(this.bronzeRim);
    /* 刻槽：沿盘沿一圈的小铜块 */
    for (let k = 0; k < 24; k++) {
      const ang = (k / 24) * Math.PI * 2;
      const tooth = new THREE_.Mesh(new THREE_.BoxGeometry(0.09, 0.16, 0.26),
        new THREE_.MeshStandardMaterial({ color: 0x4e3618, metalness: 0.8, roughness: 0.5 }));
      tooth.position.set(Math.cos(ang) * 5.05, 0.12, Math.sin(ang) * 5.05);
      tooth.rotation.y = -ang;
      plat.add(tooth);
    }

    /* 角色脚下的承托环：半径贴着鞋底范围，一眼看出「站在台面上」 */
    this.footRing = new THREE_.Mesh(
      new THREE_.TorusGeometry(0.92, 0.04, 10, 72),
      new THREE_.MeshBasicMaterial({ color: 0x7fd2ee, transparent: true, opacity: 0.5,
        blending: THREE_.AdditiveBlending, depthWrite: false })
    );
    this.footRing.rotation.x = Math.PI / 2;
    this.footRing.position.y = 0.05;
    g.add(this.footRing);

    this.ringA = new THREE_.Mesh(new THREE_.TorusGeometry(4.4, 0.05, 12, 96),
      new THREE_.MeshBasicMaterial({ color: 0x8fe6ff, transparent: true, opacity: 0.55 }));
    this.ringA.rotation.x = Math.PI / 2; this.ringA.position.y = 0.02; plat.add(this.ringA);

    this.ringB = new THREE_.Mesh(new THREE_.TorusGeometry(3.4, 0.05, 12, 96),
      new THREE_.MeshBasicMaterial({ color: ACCENT.s1, transparent: true, opacity: 0.55 }));
    this.ringB.rotation.x = Math.PI / 2; this.ringB.position.y = 0.03; plat.add(this.ringB);
    this.accents.push(this.ringB.material);

    /* 尘埃只放在角色身后（z 为负）：任何飘到镜头与角色之间的加法点，
       都会在砂岩墙上糊出一大片乳白雾气，把半张脸洗掉 */
    const N = 44, pos = new Float32Array(N * 3);
    this.pSeed = [];
    for (let i = 0; i < N; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 6.4;
      pos[i * 3 + 1] = Math.random() * 4.2;
      pos[i * 3 + 2] = -1.6 - Math.random() * 2.4;
      this.pSeed.push({ v: 0.18 + Math.random() * 0.35 });
    }
    const geo = new THREE_.BufferGeometry();
    geo.setAttribute('position', new THREE_.BufferAttribute(pos, 3));
    /* 圆点贴图：默认的方形点在后处理下会变成白方块，必须换成径向渐变圆 */
    const cv = document.createElement('canvas');
    cv.width = cv.height = 64;
    const cg = cv.getContext('2d');
    const grad = cg.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.35, 'rgba(210,245,255,0.65)');
    grad.addColorStop(1, 'rgba(160,230,255,0)');
    cg.fillStyle = grad;
    cg.fillRect(0, 0, 64, 64);
    const dot = new THREE_.CanvasTexture(cv);
    dot.colorSpace = THREE_.SRGBColorSpace;
    this.points = new THREE_.Points(geo, new THREE_.PointsMaterial({
      /* sizeAttenuation 必须关：开着的话，飘到镜头跟前的尘点会被透视放大成
         一整片白雾，把半个画面洗掉；固定像素尺寸才是真正的「空气尘埃」 */
      size: 4, sizeAttenuation: false, map: dot, color: 0xffd9a8, alphaMap: dot,
      transparent: true, opacity: 0.7, blending: THREE_.AdditiveBlending,
      depthWrite: false, alphaTest: 0.01
    }));
    g.add(this.points);

    /* ---------- 三点立体布光 ----------
       主光：右前方暖金（压出绷带褶皱与背心的立体面）
       轮廓：左后方冰蓝（勾肩线/头顶，呼应蓝眼与全息圆盘）
       补光：半球天光，压住暗部死黑又不洗平 */
    g.add(new THREE_.HemisphereLight(0xffe9c9, 0x2a1d12, 0.40));

    const key = new THREE_.DirectionalLight(0xffd7a0, 1.25);
    key.position.set(3.0, 3.6, 3.4);
    g.add(key);

    const cool = new THREE_.DirectionalLight(0x7cc8ff, 2.25);
    cool.position.set(-4.0, 2.5, -2.0);
    g.add(cool);
    this.coolRim = cool;

    /* 顶部暖金天光：大厅整体基调，别让背景和后脑勺掉进黑里 */
    const sun = new THREE_.DirectionalLight(0xffe2b4, 0.45);
    sun.position.set(0, 16, 6);
    g.add(sun);

    /* 背后的一点暖橙回光：只提亮后脑与肩背，不落在镜面圆盘上打高光斑 */
    const rim = new THREE_.PointLight(0xffb265, 2.2, 18);
    rim.position.set(0, 5.6, -2.4);
    g.add(rim);
    this.rim = rim;
  }

  /* 点击彩蛋：从动作池随机抽一段 LoopOnce 播完，再回待机 */
  playFun() {
    const m = this.model;
    if (!m || !m.mixer || !m.fun || !m.fun.length) return;
    this._playClip(m.fun[Math.floor(Math.random() * m.fun.length)]);
  }

  /* ---------- 动作库：直接读模型里全部动画轨道 ---------- */
  actionList() {
    const m = this.model;
    if (!m || !m.clips || !m.clips.length) return [];
    const out = [];
    m.clips.forEach((c) => {
      const n = (c.name || '').toLowerCase();
      if (/待机|^idle/.test(n)) return;                 // 待机是默认态，不进列表
      const cat = (ACTION_CATS.find((k) => k.re.test(n)) || { id: 'fun' }).id;
      const parts = (c.name || '').split(' ');
      out.push({
        id: c.name,
        cn: parts[0] || c.name,
        en: (parts[1] || '').replace(/_/g, ' '),
        cat: cat,
        dur: Math.round((c.duration || 0) * 10) / 10
      });
    });
    return out;
  }

  playAction(id) {
    const m = this.model;
    if (!m || !m.mixer || !m.clips) return false;
    const want = String(id || '').toLowerCase();
    const clip = m.clips.find((c) => {
      const n = (c.name || '').toLowerCase();
      if (!n) return false;
      return n === want || n.split(' ')[1] === want || n.indexOf(want) >= 0;
    });
    if (!clip) return false;
    return this._playClip(clip, this._sayFor(clip.name));
  }

  _sayFor(name) {
    const n = (name || '').toLowerCase();
    if (/舞蹈|dance/.test(n)) return "Let's dance!";
    if (/拳击|box|踢|kick|劈|chop|施法|cast|开火|fire|射击|shoot|受击|hit/.test(n)) return 'Ready for action!';
    if (/跑步|run|跳跃|jump|运球|dribble|投篮|basketball|空翻|flip|热身|warm|逃跑|flee/.test(n)) return 'Jump high!';
    return 'Look at my moves!';
  }

  /* 统一播放入口：LoopOnce 播完（含时长兜底）淡回待机，期间收枪防穿模 */
  _playClip(clip, say) {
    const m = this.model;
    if (!m || !m.mixer || !clip) return false;
    const dur = Math.max(0.8, clip.duration || 2);
    const token = ++this._playToken;
    this.onceUntil = performance.now() + dur * 1000 + 500;
    this.playing = clip.name;
    this._setGunVisible(false);
    const back = () => {
      if (token !== this._playToken) return;
      m.onceMode = false;
      m.current = null;
      this.onceUntil = 0;
      this.playing = null;
      crossFade(m, 'idle', 0.28);
      this._setGunVisible(true);
    };
    playOnce(m, clip, back, 0.22);
    /* LoopOnce 的 finished 事件在部分浏览器里不稳定，按时长再兜一刀 */
    clearTimeout(this.funTimer);
    this.funTimer = setTimeout(back, dur * 1000 + 120);
    if (say) this._bubble(say, 2000);
    return true;
  }

  _setGunVisible(v) {
    if (this.handGun) this.handGun.visible = !!v;
  }

  /* 头顶英文气泡：2 秒后淡出，跟随角色头顶投影 */
  _bubble(text, ms) {
    const el = this.bubbleEl || (this.bubbleEl = document.getElementById('lb-bubble'));
    if (!el) return;
    this.bubbleEl = el;
    el.textContent = text;
    el.classList.add('show');
    this._bubbleUntil = performance.now() + (ms || 2000);
    this._placeBubble();
  }

  _placeBubble() {
    const el = this.bubbleEl;
    if (!el || !this.mummy) return;
    const p = new THREE_.Vector3(0, 2.30, 0).applyMatrix4(this.mummy.matrixWorld).project(this.sm.camera);
    const x = (p.x * 0.5 + 0.5) * window.innerWidth;
    const y = (-p.y * 0.5 + 0.5) * window.innerHeight;
    el.style.left = x.toFixed(1) + 'px';
    el.style.top = y.toFixed(1) + 'px';
  }

  _buildMummy() {
    const holder = new THREE_.Group();
    this.mummy = holder;
    this.placeholder = makeMummy();
    holder.add(this.placeholder);
    this.group.add(holder);

    /* GLB 热插拔：manifest 里登记了才请求，否则完全不碰网络 */
    loadManifest().then((man) => {
      const path = modelPath(man, 'mummy');
      if (!path) return;
      loadModel(path, HERO_H).then((m) => {
        if (!m) return;
        holder.remove(this.placeholder);
        holder.add(m.object);
        this.model = m;
        this.model.current = null;
        if (m.actions.idle) crossFade(m, 'idle', 0.2);
        /* 骨骼到手了，把枪从「悬浮展示位」挪进右手（首次加载不弹脉冲） */
        this._suppressPulse = true;
        this._handGun();
        this._suppressPulse = false;
      });
    });
  }

  /* 脚底接触阴影：离屏 canvas 径向渐变，一片软黑压在圆盘上，去掉悬浮感 */
  _buildShadow() {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 128;
    const cg = cv.getContext('2d');
    const gr = cg.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(0,0,0,0.92)');
    gr.addColorStop(0.42, 'rgba(0,0,0,0.55)');
    gr.addColorStop(0.75, 'rgba(0,0,0,0.20)');
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    cg.fillStyle = gr;
    cg.fillRect(0, 0, 128, 128);
    const tex = new THREE_.CanvasTexture(cv);
    tex.colorSpace = THREE_.SRGBColorSpace;

    const shadow = new THREE_.Mesh(
      new THREE_.PlaneGeometry(2.35, 1.6),
      new THREE_.MeshBasicMaterial({
        map: tex, transparent: true, opacity: 1, depthWrite: false,
        color: 0x000000, toneMapped: false
      })
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.set(0, 0.02, 0);
    shadow.renderOrder = 2;
    this.shadow = shadow;
    this.group.add(shadow);
  }

  _buildWeapon() {    const w = new THREE_.Group();
    w.position.set(0, 1.95, -0.45);
    w.rotation.y = 0.5;
    w.scale.setScalar(1.0);
    /* 枪只挂在右手；模型未到位前不露「悬浮大枪」与投影底座，避免穿帮 */
    w.visible = false;
    this.weapon = w;
    this.group.add(w);
    this._setWeaponMesh(this.gunId);
  }

  _setWeaponMesh(id) {
    /* 有右手挂点就直接握在手里；没有（模型还没到）才退回悬浮位 */
    if (this.model && this.model.socket) { this._handGun(); return; }
    while (this.weapon.children.length) this.weapon.remove(this.weapon.children[0]);
    this.weaponMesh = makeWeapon(id);
    this.weapon.add(this.weaponMesh);
    loadManifest().then((man) => {
      const path = modelPath(man, 'weapon', id || 'gun_default');
      if (!path) return;
      /* 武器按真实尺寸建模，原样使用 + 保留金属材质 */
      loadModel(path, 1, null, { keepScale: true, raw: true }).then((m) => {
        if (!m || this.gunId !== id) return;
        this.weapon.remove(this.weaponMesh);
        this.weapon.add(m.object);
      });
    });
  }

  /* 把当前枪挂到右手骨骼：缩放/转角在这里统一校准 */
  _handGun() {
    if (!this.model || !this.model.socket) return;
    const sk = this.model.socket;
    while (sk.children.length) {
      const old = sk.children[0];
      sk.remove(old);
      old.traverse && old.traverse((o) => {
        if (o.isMesh && o.geometry) o.geometry.dispose();
      });
    }
    const gun = makeWeapon(this.gunId || '');
    /* 骨骼轴：X 沿手臂、Y 沿骨骼、Z 朝前。
       绕骨骼 Y 转 0.55 把枪口摆到身体外侧，避免横穿大腿；
       -0.95 的俯角让枪管落在「右前下方」，这是垂手挂枪最自然的持握角 */
    gun.scale.setScalar(0.42);
    gun.rotation.set(-0.95, 0.55, Math.PI / 2);
    gun.position.set(0.10, -0.03, 0.05);
    sk.add(gun);
    this.handGun = gun;
    /* 正在播动作时换枪，新枪也要保持收起，别从手心里突然冒出来 */
    gun.visible = !this.playing;
    if (this.weapon) this.weapon.visible = false;
    this._handPulse();

    /* 真枪模型：manifest 登记了就用 glb 顶掉拼装体。
       模型原点在枪身中段底部（Tripo 惯例），握把在手心需要沿枪身方向往回拉一段 */
    const wantedId = this.gunId || '';
    loadManifest().then((man) => {
      const path = modelPath(man, 'weapon', wantedId || 'gun_default');
      if (!path) return;
      loadModel(path, 1, null, { keepScale: true, raw: true }).then((m) => {
        if (!m || !m.object) return;
        if (this.gunId !== wantedId || !this.model || !this.model.socket) return;
        /* 程序化枪的约定是「枪口 +X、上方 +Y、握把在 -X」，
           真模型的枪身沿 Z 铺开（-0.5~0.5）、贴地原点。先把它转成 +X 朝前，
           再把握把位移到 wrap 原点，最后套用原来那套校准好的姿态 */
        /* 模型已是真实尺寸（0.95 m）、原点在握把、枪口朝 -Z；
           程序化枪的约定是「枪口 +X」，所以内层绕 Y 转 -90° 把 -Z 送到 +X，
           外层沿用原来校准好的挂枪姿态，原点在握把就不用再补位移 */
        const wrap = new THREE_.Group();
        wrap.scale.setScalar(1.15);
        wrap.rotation.set(-1.12, 0.5, Math.PI / 2);
        wrap.position.set(0.10, -0.03, 0.05);

        const raw = m.object;
        raw.rotation.y = -Math.PI / 2;
        raw.position.set(0, 0, 0);
        wrap.add(raw);
        sk.add(wrap);
        const real = wrap;
        if (this.handGun && this.handGun !== real) {
          sk.remove(this.handGun);
          this.handGun.traverse && this.handGun.traverse((o) => {
            if (o.isMesh && o.geometry) o.geometry.dispose();
          });
        }
        this.handGun = real;
        real.visible = !this.playing;
      });
    });
  }

  /* 换枪瞬间在脚下爆一圈青金脉冲（原来是手部球体，球一旦没被回收就永远糊在枪上） */
  _handPulse() {
    if (this._suppressPulse) return;
    if (!this.model || !this.model.socket) return;
    this._ripple(0, this.season === 's2' ? 0x8fe6ff : 0xffd27a);
  }

  _buildPedestals() {
    /* v129：地面三个切枪底座已彻底移除，换枪统一走底部 Dock 的「换枪」位，
       地面上只保留正中一个古铜 + 冰蓝全息圆盘。此方法留空兼容旧调用。 */
  }

  /* ============================================================ 3D 空间交互
   * 射线拾取 + 悬停高亮 + 点击分流（角色 / 武器 / 底座）+ 双击特写。
   * 画布本身 pointer-events:none，所以监听 document，并让开所有 2D 控件。 */
  _sfx(k) {
    try { const S = window.Sound; if (S && S.sfx && S.sfx[k]) S.sfx[k](); } catch (e) {}
  }

  /* 命中最靠前的可交互物：agent / weapon / base */
  _hit(cx, cy) {
    if (!this.group.visible) return null;
    const rc = this.sm.ray(cx, cy);
    if (!rc) return null;
    const list = [];
    if (this.mummy) list.push({ role: 'agent', obj: this.mummy });
    if (this.weapon && this.weapon.visible) list.push({ role: 'weapon', obj: this.weapon });
    let best = null;
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      const hits = rc.intersectObject(t.obj, true);
      for (let j = 0; j < hits.length; j++) {
        const h = hits[j];
        if (h.object && h.object.userData && h.object.userData.__noPick) continue;
        if (!best || h.distance < best.distance) {
          best = { role: t.role, gunId: t.gunId, pd: t.pd, object: h.object,
                   distance: h.distance, point: h.point ? h.point.clone() : null };
        }
      }
    }
    return best;
  }

  /* 触碰高亮：只动 emissive，不改基础色，松开即还原 */
  _hl(obj, on, color) {
    if (!obj) return;
    obj.traverse((o) => {
      if (!o.isMesh || !o.material) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (let i = 0; i < mats.length; i++) {
        const m = mats[i];
        if (!m || m.emissive === undefined) continue;
        if (on) {
          if (m.__e0 === undefined) {
            m.__e0 = m.emissive.getHex();
            m.__ei0 = m.emissiveIntensity;
          }
          m.emissive.setHex(color || 0x2f6f8a);
          m.emissiveIntensity = 0.6;
        } else if (m.__e0 !== undefined) {
          m.emissive.setHex(m.__e0);
          m.emissiveIntensity = m.__ei0;
          m.__e0 = undefined;
        }
      }
    });
  }

  _hlTarget(hit, on) {
    if (!hit) return;
    const c = this.season === 's2' ? 0x2f6f8a : 0x6a4a12;
    if (hit.role === 'agent') this._hl(this.mummy, on, c);
    else if (hit.role === 'weapon') this._hl(this.weapon, on, c);
    else if (hit.pd) this._hl(hit.pd, on, c);
  }

  /* 脚下能量波纹 */
  _ripple(x, color) {
    const mat = new THREE_.MeshBasicMaterial({
      color: color || 0xa8f0ff, transparent: true, opacity: 1,
      side: THREE_.DoubleSide, depthWrite: false, blending: THREE_.AdditiveBlending
    });
    const ring = new THREE_.Mesh(new THREE_.RingGeometry(0.5, 0.72, 56), mat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(x || 0, 0.09, 0);
    ring.renderOrder = 5;
    this.group.add(ring);
    (this.ripples = this.ripples || []).push({ mesh: ring, t: 0 });
  }

  /* 双击特写：agent 半身 / weapon 枪身 */
  _zoomTo(kind) {
    const p = this.sm.portrait;
    if (kind === 'agent') {
      const x = p ? 0.55 : 0.85;
      /* 头顶到腰带：视口高约 1.45 单位，相机贴到 1.2 */
      this._zPos = new THREE_.Vector3(x, 1.62, 1.20);
      this._zLook = new THREE_.Vector3(x, 1.56, 0);
    } else {
      const w = this.weapon.position;
      this._zPos = new THREE_.Vector3(w.x, w.y + 0.06, w.z + 1.35);
      this._zLook = new THREE_.Vector3(w.x, w.y, w.z);
    }
    this.zoomKind = kind;
    this.zoomTarget = 1;
  }

  _zoomReset() { this.zoomTarget = 0; this.zoomKind = null; }

  /* 点在哪一截：头 / 躯干 / 腿（局部坐标 y） */
  _partOf(hit) {
    if (!hit || !hit.point || !this.mummy) return 'body';
    const local = this.mummy.worldToLocal(hit.point.clone());
    if (local.y > 1.55) return 'head';
    if (local.y > 0.86) return 'body';
    return 'legs';
  }

  /* 软命中：射线打空时用角色包围盒在屏幕上的投影兜底。
   * 模型是分腿站姿，两腿之间有一条空隙，点在空隙里会完全没反应，
   * 手感上像「点了人却不动」。这里把包围盒内、但没打中网格的点也收下，
   * 并按屏幕高度比例分头/躯干/腿。 */
  _hitSoft(cx, cy) {
    const m = this.mummy;
    if (!m || !m.visible) return null;
    const cam = this.sm.camera;
    if (!cam) return null;
    if (!this._softBox) this._softBox = new THREE_.Box3();
    const box = this._softBox;
    m.updateMatrixWorld();
    box.setFromObject(m);
    if (box.isEmpty()) return null;

    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    const W = window.innerWidth, H = window.innerHeight;
    const v = new THREE_.Vector3();
    for (let i = 0; i < 8; i++) {
      v.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z);
      v.project(cam);
      const px = (v.x * 0.5 + 0.5) * W;
      const py = (-v.y * 0.5 + 0.5) * H;
      if (px < x0) x0 = px;
      if (px > x1) x1 = px;
      if (py < y0) y0 = py;
      if (py > y1) y1 = py;
    }
    const pad = 6;
    if (cx < x0 - pad || cx > x1 + pad || cy < y0 - pad || cy > y1 + pad) return null;

    const t = (y1 - cy) / Math.max(1, y1 - y0); // 0=脚底 1=头顶
    const part = t > 0.70 ? 'head' : t > 0.34 ? 'body' : 'legs';
    return { role: 'agent', soft: true, part, point: null };
  }

  _tap(hit) {
    if (!hit) { this._zoomReset(); return; }
    if (hit.role === 'weapon') {
      this.spinBoost = 3.4;
      this._sfx('bolt');             // 机械上膛
      setTimeout(() => this._sfx('metal'), 150);
      return;
    }
    /* 角色：按部位分流动作池 + 英文短气泡 + 脚下能量波纹 */
    const part = hit.part || this._partOf(hit);
    const spec = PART_POOL[part] || PART_POOL.body;
    const m = this.model;
    let played = false;
    if (m && m.mixer && m.clips) {
      const pick = spec.pool[Math.floor(Math.random() * spec.pool.length)];
      played = this.playAction(pick);
    }
    if (!played) this.playFun();
    this._bubble(spec.say, 2000);
    if (!m || !m.mixer) this.wave = 1.8;
    this._ripple(this.sm.portrait ? 0.55 : 0.85);
    /* 躯干才联动 2D 的鼓励语音，头/腿交给气泡，避免连点时语音打架 */
    if (part === 'body') bus.emit('lobby:agentTap', {});
  }

  _bindInput() {
    const UI = 'button, .lbt-run, .lbt-card, .lbt-top, .lbt-tools, .lbt-dock, .lbt-dockrow, ' +
               '.lbt-pass, .lbt-sentence, .lb3-map, .lb3-hit, .lobby-pick, #lobby-pick, #lp-go, ' +
               '.lb-act-btn, .lb-act-panel, .lb-bubble';
    const onUI = (e) => !!(e.target && e.target.closest && e.target.closest(UI));
    const doc = document;

    let hoverTimer = 0, hoverObj = null;

    doc.addEventListener('pointerdown', (e) => {
      if (!this.group.visible) return;
      if (onUI(e)) return;
      this.drag = { x: e.clientX, id: e.pointerId };
      this.moved = 0;
      this.spin = 0;
      /* 按下即高亮：手感上「摸到了」 */
      const hit = this._hit(e.clientX, e.clientY);
      this._downHit = hit;
      if (hit) this._hlTarget(hit, true);
    });

    doc.addEventListener('pointermove', (e) => {
      if (this.drag && e.pointerId === this.drag.id) {
        const dx = e.clientX - this.drag.x;
        this.drag.x = e.clientX;
        this.moved += Math.abs(dx);
        this.angle += dx * 0.45;
        this.spin = dx * 0.45 * 60;
        return;
      }
      /* 鼠标悬停高亮：节流 90ms，避免每帧射线 */
      if (e.pointerType !== 'mouse' || onUI(e)) return;
      const now = performance.now();
      if (now - hoverTimer < 90) return;
      hoverTimer = now;
      const hit = this._hit(e.clientX, e.clientY);
      const same = hoverObj && hit && hoverObj.object === hit.object;
      if (!same) {
        if (hoverObj) this._hlTarget(hoverObj, false);
        if (hit) this._hlTarget(hit, true);
        hoverObj = hit;
        doc.body.style.cursor = hit ? 'pointer' : '';
      }
    });

    const up = (e) => {
      if (!this.drag || (e && e.pointerId !== this.drag.id)) return;
      const tap = this.moved < 8;
      const downHit = this._downHit;
      this.drag = null;
      this._downHit = null;
      if (downHit) this._hlTarget(downHit, false);
      if (!tap) return;

      const hit = this._hit(e.clientX, e.clientY) || downHit || this._hitSoft(e.clientX, e.clientY);
      const role = hit ? hit.role : null;
      /* 双击：320ms 内同一目标 -> 特写 / 收回 */
      const now = performance.now();
      const last = this._lastTap;
      this._lastTap = { t: now, role: role };
      if (last && last.role === role && role && now - last.t < 320) {
        this._lastTap = null;
        if (this.zoomTarget === 1 && this.zoomKind === role) this._zoomReset();
        else this._zoomTo(role);
        this._sfx('click');
        return;
      }
      this._tap(hit);
    };
    doc.addEventListener('pointerup', up);
    doc.addEventListener('pointercancel', up);
  }

  setSeason(s) {
    this.season = s === 's2' ? 's2' : 's1';
    const c = ACCENT[this.season];
    this.accents.forEach((m) => m.color.setHex(c));
    this.rim.color.setHex(c);
  }

  setWeapon(id) {
    if (this.gunId === id) return;
    this.gunId = id || '';
    this._setWeaponMesh(this.gunId);
    /* 名称直接在 3D 侧写：2D 的 lb3SyncStage 只认 armory 存档，预览枪不在里面 */
    const nm = document.getElementById('lb-wname');
    const spec = GUN_SPEC[this.gunId];
    if (nm && spec) nm.textContent = spec.name;
    bus.emit('lobby:weaponChanged', { id: this.gunId });
  }

  onEnter() {
    const p = this.sm.portrait, cam = this.sm.camera;
    /* 竖屏：顶栏底 96 → 句子条 740，视线中心抬到 1.34 让双脚停在 575 上下；
       横屏：底部 Dock 占 322~378，机位压低 + 后退，保证双脚落在句子条上方 */
    const bp = p ? [0, 2.30, 5.05] : [0, 1.88, 4.85];
    const bl = p ? [0, 1.34, 0] : [0, 0.80, 0];
    cam.position.set(bp[0], bp[1], bp[2]);
    cam.lookAt(bl[0], bl[1], bl[2]);
    /* 双击特写用：基准机位随时可回退 */
    this._basePos = new THREE_.Vector3(bp[0], bp[1], bp[2]);
    this._baseLook = new THREE_.Vector3(bl[0], bl[1], bl[2]);
    this._lookTmp = new THREE_.Vector3().copy(this._baseLook);
    this.zoomK = this.zoomK || 0;
    if (this.envReady) this.sm.scene.environment = this.envRT.texture;
    this.sm.scene.fog = null;
    this.layout();
  }

  /* 竖屏 / 横屏都只保留一个正中 C 位：木乃伊站在唯一一枚全息圆盘上 */
  layout() {
    const p = this.sm.portrait;
    if (this.mummy) {
      this.mummy.position.set(0, 0, 0);   // C 位：竖屏横屏都在正中
      this.mummy.scale.setScalar(p ? 0.95 : 1);
    }
    if (this.footRing) this.footRing.position.x = 0;
    /* 特写机位依赖当前布局，转屏后要跟着重算 */
    if (this.zoomTarget === 1 && this.zoomKind) this._zoomTo(this.zoomKind);
  }

  onResize() { this.layout(); }

  update(dt, t) {
    if (!this.drag && Math.abs(this.spin) > 0.5) {
      this.angle += this.spin * dt;
      this.spin *= Math.pow(0.93, dt * 60);
    }
    this.mummy.rotation.y = (this.angle * Math.PI) / 180;

    if (this.wave > 0) this.wave -= dt;
    this.state = this.wave > 0 ? 'wave' : 'idle';

    if (this.model) {
      if (this.model.mixer) {
        this.model.mixer.update(dt);
        if (this.model.onceMode || this.onceUntil > performance.now()) {
          /* 正在播点击彩蛋：不抢它的权重 */
        } else if (this.state === 'wave' && this.model.actions.victory) {
          crossFade(this.model, 'victory', 0.2);
        } else {
          crossFade(this.model, 'idle', 0.2);
        }
      } else {
        proceduralMotion(this.model.object, this.state === 'wave' ? 'jump' : 'idle', t);
      }
    } else {
      poseMummy(this.placeholder, this.state, t, dt);
    }

    this.ringA.rotation.z = t * 0.25;
    this.ringB.rotation.z = -t * 0.18;
    /* 悬浮展示枪已下线，只有换枪瞬间的旋转量还需要衰减 */
    this.spinBoost = (this.spinBoost || 0) * Math.pow(0.94, dt * 60);
    if (this.spinBoost < 0.02) this.spinBoost = 0;
    /* 脚下波纹：向外扩散一圈后自毁 */
    if (this.ripples && this.ripples.length) {
      for (let i = this.ripples.length - 1; i >= 0; i--) {
        const r = this.ripples[i];
        r.t += dt * (r.r ? 3.6 : 1.7);
        const k = 1 + r.t * (r.r || 4.6);
        r.mesh.scale.set(k, k, r.r ? k : 1);
        r.mesh.material.opacity = Math.max(0, 1 - r.t * r.t);
        if (r.t >= 1) {
          this.group.remove(r.mesh);
          r.mesh.geometry.dispose();
          r.mesh.material.dispose();
          this.ripples.splice(i, 1);
        }
      }
    }

    /* 双击特写：相机在基准位与特写位之间 lerp */
    const zt = this.zoomTarget ? 1 : 0;
    this.zoomK = (this.zoomK || 0) + (zt - (this.zoomK || 0)) * Math.min(1, dt * 5.5);
    if (this.zoomK > 0.002 && this._zPos && this._basePos) {
      const cam = this.sm.camera;
      cam.position.lerpVectors(this._basePos, this._zPos, this.zoomK);
      this._lookTmp.lerpVectors(this._baseLook, this._zLook, this.zoomK);
      cam.lookAt(this._lookTmp);
    }

    /* 头顶气泡：跟着角色投影走，到点自己收 */
    if (this._bubbleUntil) {
      if (performance.now() > this._bubbleUntil) {
        this._bubbleUntil = 0;
        if (this.bubbleEl) this.bubbleEl.classList.remove('show');
      } else {
        this._placeBubble();
      }
    }

    const arr = this.points.geometry.attributes.position.array;
    for (let i = 0; i < this.pSeed.length; i++) {
      arr[i * 3 + 1] += this.pSeed[i].v * dt;
      if (arr[i * 3 + 1] > 6) arr[i * 3 + 1] = 0;
    }
    this.points.geometry.attributes.position.needsUpdate = true;
  }
}
