/* ================================================================
 * Lobby3D —— 3D 军械展示大厅（v116：GLB 热插拔 + 精细占位体 + 参数化武器）
 * ================================================================ */
import { THREE_, bus } from './SceneManager.js';
import { loadManifest, modelPath, loadModel, proceduralMotion, crossFade, playOnce } from './ModelLoader.js';
import { makeMummy, poseMummy, makeWeapon, GUN_SPEC } from './Factory.js';
import { RoomEnvironment } from './RoomEnvironment.js';

const ACCENT = { s1: 0xf59e0b, s2: 0x38bdf8 };
const GUNS = ['', 'gun_gold', 'gun_frost', 'gun_energy'];
const HERO_H = 2.2;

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

    this._buildStage();
    this._buildMummy();
    this._buildWeapon();
    this._buildPedestals();
    this._bindInput();
  }

  /* ---------- 法老殿堂：环景圆柱 + 穹顶 + 6 根黑曜石立柱 + 壁灯 ---------- */
  _buildHall() {
    const g = this.group;
    const loader = new THREE_.TextureLoader();
    const makeTex = (url) => {
      const t = loader.load(url);
      t.colorSpace = THREE_.SRGBColorSpace;
      t.wrapS = THREE_.RepeatWrapping;
      t.repeat.set(2, 1);
      return t;
    };
    /* 竖屏 / 横屏各一张暖砂岩殿堂；转屏时只换贴图不重建几何 */
    this.bgPortrait = makeTex('assets/bg/lobby_sandstone_portrait.webp?v=sand1');
    this.bgLandscape = makeTex('assets/bg/lobby_sandstone_landscape.webp?v=sand1');
    this.bgTex = this.sm.portrait ? this.bgPortrait : this.bgLandscape;

    // 内向圆柱：四周永远是殿堂，不露黑虚空
    const wall = new THREE_.Mesh(
      new THREE_.CylinderGeometry(26, 26, 18, 64, 1, true),
      new THREE_.MeshStandardMaterial({
        map: this.bgTex, side: THREE_.BackSide, roughness: 0.92, metalness: 0.04,
        emissive: 0xffffff, emissiveMap: this.bgTex, emissiveIntensity: 0.42,
        fog: false
      })
    );
    wall.position.y = 8;
    this.wall = wall;
    g.add(wall);

    // 暗金穹顶盖
    const dome = new THREE_.Mesh(
      new THREE_.CircleGeometry(26, 64),
      new THREE_.MeshStandardMaterial({ color: 0x3a2a18, roughness: 0.72, metalness: 0.5,
        emissive: 0x241a0e, emissiveIntensity: 0.6, side: THREE_.BackSide })
    );
    dome.rotation.x = Math.PI / 2;
    dome.position.y = 17;
    g.add(dome);

    // 地面（承接立柱与圆盘）
    const floor = new THREE_.Mesh(
      new THREE_.CircleGeometry(26, 64),
      new THREE_.MeshStandardMaterial({ color: 0x2a2018, roughness: 0.62, metalness: 0.45 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.5;
    g.add(floor);

    // 6 根黑曜石立柱
    /* 暖砂岩柱身 + 古铜箍；符文只留冰蓝，做冷暖对比 */
    const stone = new THREE_.MeshStandardMaterial({ color: 0x8a6a45, roughness: 0.86, metalness: 0.08 });
    const bronze = new THREE_.MeshStandardMaterial({ color: 0x6b4a26, roughness: 0.42, metalness: 0.78 });
    const runeA = new THREE_.MeshBasicMaterial({ color: 0x8fe6ff });
    const runeB = new THREE_.MeshBasicMaterial({ color: 0x8fe6ff, transparent: true, opacity: 0.55 });
    this.pillars = [];
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.26;   // 避开镜头正后方的中轴
      const p = new THREE_.Group();
      const shaft = new THREE_.Mesh(new THREE_.CylinderGeometry(0.9, 1.05, 11, 20), stone);
      shaft.position.y = 5.5;
      const base1 = new THREE_.Mesh(new THREE_.BoxGeometry(2.8, 0.5, 2.8), bronze); base1.position.y = 0.25;
      const base2 = new THREE_.Mesh(new THREE_.BoxGeometry(2.3, 0.4, 2.3), stone); base2.position.y = 0.7;
      const cap = new THREE_.Mesh(new THREE_.BoxGeometry(2.6, 0.6, 2.6), bronze); cap.position.y = 11.3;
      const cap2 = new THREE_.Mesh(new THREE_.CylinderGeometry(1.3, 1.0, 0.5, 20), bronze); cap2.position.y = 10.8;
      p.add(shaft, base1, base2, cap, cap2);
      /* 符文凹槽：3 圈发光环 + 竖向光条 */
      for (let k = 0; k < 3; k++) {
        const ring = new THREE_.Mesh(new THREE_.TorusGeometry(1.0, 0.045, 8, 28), i % 2 ? runeB : runeA);
        ring.rotation.x = Math.PI / 2;
        ring.position.y = 2.4 + k * 2.8;
        p.add(ring);
      }
      const strip = new THREE_.Mesh(new THREE_.BoxGeometry(0.07, 8.4, 0.05), runeB);
      strip.position.set(0, 5.2, -1.02);
      p.add(strip);
      /* 暖金壁灯 */
      const lamp = new THREE_.Mesh(new THREE_.SphereGeometry(0.22, 12, 12),
        new THREE_.MeshBasicMaterial({ color: 0xffd28a }));
      lamp.position.set(0, 3.2, -1.15);
      const pl = new THREE_.PointLight(0xffb968, 7, 15);
      pl.position.copy(lamp.position);
      p.add(lamp, pl);

      p.position.set(Math.cos(a) * 14, -0.5, Math.sin(a) * 14);
      p.lookAt(0, -0.5, 0);
      g.add(p);
      this.pillars.push(p);
    }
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
    const base = new THREE_.Mesh(
      new THREE_.CylinderGeometry(5.2, 5.6, 0.5, 64),
      new THREE_.MeshStandardMaterial({ color: 0x6a4a2a, metalness: 0.82, roughness: 0.38 })
    );
    base.position.y = -0.25; g.add(base);

    /* 角色脚下的承托环：半径贴着鞋底范围，一眼看出「站在台面上」 */
    this.footRing = new THREE_.Mesh(
      new THREE_.TorusGeometry(0.92, 0.04, 10, 72),
      new THREE_.MeshBasicMaterial({ color: 0x7fd2ee, transparent: true, opacity: 0.5,
        blending: THREE_.AdditiveBlending, depthWrite: false })
    );
    this.footRing.rotation.x = Math.PI / 2;
    this.footRing.position.y = 0.05;
    g.add(this.footRing);

    /* 做旧古铜浮雕外圈：宽环 + 竖向刻槽，模仿参考图的盘沿 */
    this.bronzeRim = new THREE_.Mesh(
      new THREE_.TorusGeometry(5.05, 0.34, 12, 96),
      new THREE_.MeshStandardMaterial({ color: 0x7a5730, metalness: 0.85, roughness: 0.42 })
    );
    this.bronzeRim.rotation.x = Math.PI / 2;
    this.bronzeRim.position.y = 0.04;
    g.add(this.bronzeRim);
    /* 刻槽：沿盘沿一圈的小铜块 */
    for (let k = 0; k < 24; k++) {
      const ang = (k / 24) * Math.PI * 2;
      const tooth = new THREE_.Mesh(new THREE_.BoxGeometry(0.09, 0.16, 0.26),
        new THREE_.MeshStandardMaterial({ color: 0x4e3618, metalness: 0.8, roughness: 0.5 }));
      tooth.position.set(Math.cos(ang) * 5.05, 0.12, Math.sin(ang) * 5.05);
      tooth.rotation.y = -ang;
      g.add(tooth);
    }

    this.ringA = new THREE_.Mesh(new THREE_.TorusGeometry(4.4, 0.05, 12, 96),
      new THREE_.MeshBasicMaterial({ color: 0x8fe6ff, transparent: true, opacity: 0.55 }));
    this.ringA.rotation.x = Math.PI / 2; this.ringA.position.y = 0.02; g.add(this.ringA);

    this.ringB = new THREE_.Mesh(new THREE_.TorusGeometry(3.4, 0.05, 12, 96),
      new THREE_.MeshBasicMaterial({ color: ACCENT.s1, transparent: true, opacity: 0.55 }));
    this.ringB.rotation.x = Math.PI / 2; this.ringB.position.y = 0.03; g.add(this.ringB);
    this.accents.push(this.ringB.material);

    const cone = new THREE_.Mesh(new THREE_.ConeGeometry(3.4, 9, 40, 1, true),
      new THREE_.MeshBasicMaterial({ color: 0x8fe6ff, transparent: true, opacity: 0.055,
        blending: THREE_.AdditiveBlending, side: THREE_.DoubleSide, depthWrite: false }));
    cone.position.set(0, 4.4, 0); g.add(cone); this.cone = cone;

    const N = 130, pos = new Float32Array(N * 3);
    this.pSeed = [];
    for (let i = 0; i < N; i++) {
      const r = 1 + Math.random() * 4.2, a = Math.random() * Math.PI * 2;
      pos[i * 3] = Math.cos(a) * r; pos[i * 3 + 1] = Math.random() * 6; pos[i * 3 + 2] = Math.sin(a) * r;
      this.pSeed.push({ v: 0.25 + Math.random() * 0.55 });
    }
    const geo = new THREE_.BufferGeometry();
    geo.setAttribute('position', new THREE_.BufferAttribute(pos, 3));
    this.points = new THREE_.Points(geo, new THREE_.PointsMaterial({ size: 0.07, color: 0x9fe8ff,
      transparent: true, opacity: 0.85, blending: THREE_.AdditiveBlending, depthWrite: false }));
    g.add(this.points);

    g.add(new THREE_.AmbientLight(0x6d5438, 0.62));
    /* 顶部暖金天光：模仿参考图穹顶透下来的那束日晒光 */
    const sun = new THREE_.DirectionalLight(0xffe2b4, 1.15);
    sun.position.set(0, 16, 6);
    g.add(sun);
    const fill = new THREE_.DirectionalLight(0xffc98a, 0.55);
    fill.position.set(-8, 6, -10);
    g.add(fill);
    const key = new THREE_.SpotLight(0xffd9a8, 9.5, 30, 0.58, 0.5, 1.2);
    key.position.set(0, 8, 4); g.add(key);
    const rim = new THREE_.PointLight(0xffb265, 5.5, 14);
    rim.position.set(-4, 2.2, -3); g.add(rim);
    this.rim = rim;
  }

  /* 点击彩蛋：从动作池随机抽一段 LoopOnce 播完，再回待机 */
  playFun() {
    const m = this.model;
    if (!m || !m.mixer || !m.fun || !m.fun.length) return;
    const clip = m.fun[Math.floor(Math.random() * m.fun.length)];
    const dur = Math.max(1.2, clip.duration || 2);
    this.onceUntil = performance.now() + dur * 1000 + 400;   // 兜底，防 idle 抢权重
    const back = () => {
      if (!m.onceMode && this.onceUntil === 0) return;
      m.onceMode = false;
      m.current = null;
      this.onceUntil = 0;
      this.wave = 0;
      crossFade(m, 'idle', 0.25);
    };
    playOnce(m, clip, back, 0.2);
    /* LoopOnce 的 finished 事件在部分浏览器里不稳定，按时长再兜一刀 */
    clearTimeout(this.funTimer);
    this.funTimer = setTimeout(back, dur * 1000 + 80);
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
        /* 骨骼到手了，把枪从「悬浮展示位」挪进右手 */
        this._handGun();
      });
    });
  }

  _buildWeapon() {
    const w = new THREE_.Group();
    w.position.set(-2.05, 1.95, -0.45);
    w.rotation.y = 0.5;
    w.scale.setScalar(1.0);
    this.weapon = w;
    this.group.add(w);
    this._setWeaponMesh(this.gunId);

    // 底部全息投影底座光环
    const pad = new THREE_.Mesh(new THREE_.TorusGeometry(0.95, 0.045, 10, 48),
      new THREE_.MeshBasicMaterial({ color: 0x6fe3ff, transparent: true, opacity: 0.38 }));
    pad.rotation.x = Math.PI / 2;
    pad.position.set(-2.05, 0.12, -0.45);
    this.pad = pad;
    this.group.add(pad);
    const pad2 = new THREE_.Mesh(new THREE_.TorusGeometry(0.6, 0.03, 10, 40),
      new THREE_.MeshBasicMaterial({ color: 0xf5b942, transparent: true, opacity: 0.34 }));
    pad2.rotation.x = Math.PI / 2;
    pad2.position.set(-2.05, 0.1, -0.45);
    this.pad2 = pad2;
    this.group.add(pad2);

    const beam = new THREE_.Mesh(new THREE_.CylinderGeometry(0.9, 1.1, 6, 24, 1, true),
      new THREE_.MeshBasicMaterial({ color: 0x6fe3ff, transparent: true, opacity: 0.07,
        blending: THREE_.AdditiveBlending, side: THREE_.DoubleSide, depthWrite: false }));
    beam.position.set(-2.05, 3, -0.45);
    this.group.add(beam);
    this.beam = beam;
  }

  _setWeaponMesh(id) {
    /* 有右手挂点就直接握在手里；没有（模型还没到）才退回悬浮位 */
    if (this.model && this.model.socket) { this._handGun(); return; }
    while (this.weapon.children.length) this.weapon.remove(this.weapon.children[0]);
    this.weaponMesh = makeWeapon(id);
    this.weapon.add(this.weaponMesh);
    loadManifest().then((man) => {
      const path = modelPath(man, 'weapon', id || 'default');
      if (!path) return;
      loadModel(path, 1.6).then((m) => {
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
    /* 骨骼轴：X 沿手臂、Y 沿骨骼、Z 朝前。实测这组角度枪口正好前下方 30° */
    /* 0.6：手枪比步枪短，这个比例握在手里不显笨；位置沿手骨外移 0.12，
       让枪身贴在身体右侧而不是横穿胸口 */
    gun.scale.setScalar(0.58);
    gun.rotation.set(-0.95, 0, Math.PI / 2);
    gun.position.set(0.12, -0.03, 0.05);
    sk.add(gun);
    this.handGun = gun;
    if (this.weapon) this.weapon.visible = false;
    if (this.pad) this.pad.visible = false;
    if (this.pad2) this.pad2.visible = false;
    if (this.beam) this.beam.visible = false;
    this._handPulse();
  }

  /* 换枪瞬间在手上爆一圈青金脉冲 */
  _handPulse() {
    if (!this.model || !this.model.socket) return;
    const wp = new THREE_.Vector3();
    const ws = new THREE_.Vector3();
    this.model.socket.getWorldPosition(wp);
    this.model.socket.getWorldScale(ws);
    const local = this.group.worldToLocal(wp.clone());
    const mat = new THREE_.MeshBasicMaterial({
      color: this.season === 's2' ? 0x8fe6ff : 0xffd27a, transparent: true, opacity: 0.95,
      blending: THREE_.AdditiveBlending, depthWrite: false
    });
    const ball = new THREE_.Mesh(new THREE_.SphereGeometry(0.18, 14, 10), mat);
    ball.position.copy(local);
    ball.renderOrder = 6;
    this.group.add(ball);
    (this.ripples = this.ripples || []).push({ mesh: ball, t: 0, r: 3.0, base: 1 });
  }

  _buildPedestals() {
    this.pickables = [];
    GUNS.forEach((id, i) => {
      const p = new THREE_.Group();
      const disc = new THREE_.Mesh(new THREE_.CylinderGeometry(0.30, 0.34, 0.08, 24),
        new THREE_.MeshStandardMaterial({ color: 0x0d141b, metalness: 0.9, roughness: 0.25 }));
      const halo = new THREE_.Mesh(new THREE_.TorusGeometry(0.35, 0.026, 8, 32),
        new THREE_.MeshBasicMaterial({ color: i === 1 ? 0xf5b942 : 0x6fe3ff }));
      halo.rotation.x = Math.PI / 2; halo.position.y = 0.08;
      const mini = makeWeapon(id);
      /* 只做「这一格是哪把枪」的图钉，不要喧宾夺主 */
      mini.scale.setScalar(0.15);
      mini.position.y = 0.16;
      mini.rotation.y = Math.PI / 2;
      p.add(disc, halo, mini);
      p.userData.halo = halo;
      p.position.set(-2.9 + i * 1.1, 0.05, 2.6);
      p.userData.gunId = id;
      this.group.add(p);
      (this.pedestals = this.pedestals || []).push(p);
      this.pickables.push(disc, mini);
    });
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
    (this.pedestals || []).forEach((pd) => {
      list.push({ role: 'base', obj: pd, gunId: pd.userData.gunId, pd: pd });
    });
    let best = null;
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      const hits = rc.intersectObject(t.obj, true);
      for (let j = 0; j < hits.length; j++) {
        const h = hits[j];
        if (h.object && h.object.userData && h.object.userData.__noPick) continue;
        if (!best || h.distance < best.distance) {
          best = { role: t.role, gunId: t.gunId, pd: t.pd, object: h.object, distance: h.distance };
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

  _tap(hit) {
    if (!hit) { this._zoomReset(); return; }
    if (hit.role === 'base') {
      bus.emit('lobby:weapon', { id: hit.gunId });
      this._sfx('metal');
      if (hit.pd) hit.pd.userData.flash = 1;
      this.spinBoost = 2.2;          // 上方主武器快速转一圈
      return;
    }
    if (hit.role === 'weapon') {
      this.spinBoost = 3.4;
      this._sfx('bolt');             // 机械上膛
      setTimeout(() => this._sfx('metal'), 150);
      return;
    }
    // 角色
    this.wave = 1.8;
    this.playFun();
    this._ripple(this.sm.portrait ? 0.55 : 0.85);
    bus.emit('lobby:agentTap', {});
  }

  _bindInput() {
    const UI = 'button, .lb3-map, .lb4-console, .lb4-top, .lb4-dock4, .lb4-pass, .lb4-poster, .lb4-wpill, .lb3-hit, .lb4-tabs';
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

      const hit = this._hit(e.clientX, e.clientY) || downHit;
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
    /* 竖屏安全区 = 顶栏底 96px ~ 底部电台条 641px；
       视线中心抬到 1.45，双脚才不会掉进控制区 */
    const bp = p ? [0, 2.30, 5.05] : [0, 1.95, 5.35];
    const bl = p ? [0, 1.34, 0] : [0, 1.05, 0];
    cam.position.set(bp[0], bp[1], bp[2]);
    cam.lookAt(bl[0], bl[1], bl[2]);
    /* 双击特写用：基准机位随时可回退 */
    this._basePos = new THREE_.Vector3(bp[0], bp[1], bp[2]);
    this._baseLook = new THREE_.Vector3(bl[0], bl[1], bl[2]);
    this._lookTmp = new THREE_.Vector3().copy(this._baseLook);
    this.zoomK = this.zoomK || 0;
    if (this.envReady) this.sm.scene.environment = this.envRT.texture;
    this.sm.scene.fog = this.fog;
    this.layout();
  }

  /* 竖屏：武器与角色彻底拉开（否则枪身会穿过躯干）
     横屏：左枪右人，构成双 C 位 */
  layout() {
    const p = this.sm.portrait;
    /* 转屏换背景：竖屏/横屏各一张殿堂图 */
    if (this.wall && this.wall.material) {
      const want = p ? this.bgPortrait : this.bgLandscape;
      if (want && this.bgTex !== want) {
        this.bgTex = want;
        this.wall.material.map = want;
        this.wall.material.emissiveMap = want;
        this.wall.material.needsUpdate = true;
      }
    }
    if (this.mummy) {
      this.mummy.position.set(p ? 0.55 : 0.85, 0, 0);
      this.mummy.scale.setScalar(p ? 0.95 : 1);
    }
    if (this.footRing) this.footRing.position.x = p ? 0.55 : 0.85;
    if (this.weapon) {
      const wx = p ? -1.05 : -1.4;
      const wy = p ? 1.95 : 3.0;
      const wz = p ? -0.55 : -1.2;
      this.weaponBaseY = wy;
      this.weapon.position.set(wx, wy, wz);
      this.weapon.scale.setScalar(p ? 0.85 : 0.9);
      if (this.pad) this.pad.position.set(wx, wy - 0.42, wz);
      if (this.pad2) this.pad2.position.set(wx, wy - 0.44, wz);
      if (this.beam) this.beam.position.set(wx, wy + 1.1, wz);
    }
    /* 地面三个切枪底座：竖屏横向错开，横屏靠右一字排开 */
    if (this.pedestals) {
      this.pedestals.forEach((pd, i) => {
        /* 竖屏：往角色脚前收（z 0.25），别贴在底部电台条下沿，否则点不到 */
        if (p) {
          /* 竖屏放不下 4 个一字排（会顶到屏边并压住双脚），改 2×2 紧凑网格 */
          const col = i % 2, row = Math.floor(i / 2);
          pd.position.set(-0.95 + col * 0.50, 0.06, 0.28 - row * 0.42);
        }
        else pd.position.set(-2.16 + i * 0.86, 0.06, 1.10);   // 横屏 4 个一字排开
      });
    }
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
    const wb = this.weaponBaseY == null ? 1.95 : this.weaponBaseY;
    this.weapon.position.y = wb + Math.sin(t * 1.1) * 0.09;
    /* 点击会注入 spinBoost：快速转一圈再回到常速慢转 */
    this.spinBoost = (this.spinBoost || 0) * Math.pow(0.94, dt * 60);
    if (this.spinBoost < 0.02) this.spinBoost = 0;
    this.weapon.rotation.y += dt * (0.5 + this.spinBoost);
    if (this.pad) { this.pad.rotation.z = t * 0.8; this.pad2.rotation.z = -t * 1.2; }
    this.pedestals && this.pedestals.forEach((p, i) => {
      if (!p.userData.halo) return;
      const fl = p.userData.flash || 0;
      if (fl > 0) p.userData.flash = Math.max(0, fl - dt * 1.6);
      p.userData.halo.scale.setScalar(1 + Math.sin(t * 3 + i) * 0.06 + fl * 0.5);
      if (p.userData.halo.material) {
        p.userData.halo.material.opacity = fl > 0 ? 1 : 1;
        p.userData.halo.material.color.setHex(fl > 0 ? 0xffffff : (i === 1 ? 0xf5b942 : 0x6fe3ff));
      }
    });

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
    this.cone.material.opacity = 0.05 + Math.sin(t * 0.9) * 0.02;

    const arr = this.points.geometry.attributes.position.array;
    for (let i = 0; i < this.pSeed.length; i++) {
      arr[i * 3 + 1] += this.pSeed[i].v * dt;
      if (arr[i * 3 + 1] > 6) arr[i * 3 + 1] = 0;
    }
    this.points.geometry.attributes.position.needsUpdate = true;
  }
}
