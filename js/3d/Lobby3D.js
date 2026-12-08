/* ================================================================
 * Lobby3D —— 3D 军械展示大厅（v116：GLB 热插拔 + 精细占位体 + 参数化武器）
 * ================================================================ */
import { THREE_, bus } from './SceneManager.js';
import { loadManifest, modelPath, loadModel, proceduralMotion, crossFade, playOnce } from './ModelLoader.js';
import { makeMummy, poseMummy, makeWeapon } from './Factory.js';
import { RoomEnvironment } from './RoomEnvironment.js';

const ACCENT = { s1: 0xf59e0b, s2: 0x38bdf8 };
const GUNS = ['', 'gun_gold', 'gun_frost'];
const HERO_H = 2.2;

export default class Lobby3D {
  constructor(sm) {
    this.sm = sm;
    this.group = new THREE_.Group();
    this.angle = 0; this.spin = 0; this.drag = null; this.moved = 0;
    this.season = 's1'; this.wave = 0; this.gunId = ''; this.onceUntil = 0; this.funTimer = 0;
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
    const tex = loader.load('assets/bg/lobby_360_bg.webp?v=mummy3');
    tex.colorSpace = THREE_.SRGBColorSpace;
    tex.wrapS = THREE_.RepeatWrapping;
    tex.repeat.set(2, 1);

    // 内向圆柱：四周永远是殿堂，不露黑虚空
    const wall = new THREE_.Mesh(
      new THREE_.CylinderGeometry(26, 26, 18, 64, 1, true),
      new THREE_.MeshStandardMaterial({
        map: tex, side: THREE_.BackSide, roughness: 0.9, metalness: 0.05,
        emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.55
      })
    );
    wall.position.y = 8;
    g.add(wall);

    // 暗金穹顶盖
    const dome = new THREE_.Mesh(
      new THREE_.CircleGeometry(26, 64),
      new THREE_.MeshStandardMaterial({ color: 0x2a1d0c, roughness: 0.6, metalness: 0.7,
        emissive: 0x1a1206, side: THREE_.BackSide })
    );
    dome.rotation.x = Math.PI / 2;
    dome.position.y = 17;
    g.add(dome);

    // 地面（承接立柱与圆盘）
    const floor = new THREE_.Mesh(
      new THREE_.CircleGeometry(26, 64),
      new THREE_.MeshStandardMaterial({ color: 0x0c1218, roughness: 0.35, metalness: 0.75 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.5;
    g.add(floor);

    // 6 根黑曜石立柱
    const stone = new THREE_.MeshStandardMaterial({ color: 0x10161c, roughness: 0.3, metalness: 0.85 });
    const runeA = new THREE_.MeshBasicMaterial({ color: 0x6fe3ff });
    const runeB = new THREE_.MeshBasicMaterial({ color: 0xf5b942 });
    this.pillars = [];
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.26;   // 避开镜头正后方的中轴
      const p = new THREE_.Group();
      const shaft = new THREE_.Mesh(new THREE_.CylinderGeometry(0.9, 1.05, 11, 20), stone);
      shaft.position.y = 5.5;
      const base1 = new THREE_.Mesh(new THREE_.BoxGeometry(2.8, 0.5, 2.8), stone); base1.position.y = 0.25;
      const base2 = new THREE_.Mesh(new THREE_.BoxGeometry(2.3, 0.4, 2.3), stone); base2.position.y = 0.7;
      const cap = new THREE_.Mesh(new THREE_.BoxGeometry(2.6, 0.6, 2.6), stone); cap.position.y = 11.3;
      const cap2 = new THREE_.Mesh(new THREE_.CylinderGeometry(1.3, 1.0, 0.5, 20), stone); cap2.position.y = 10.8;
      p.add(shaft, base1, base2, cap, cap2);
      /* 符文凹槽：3 圈发光环 + 竖向光条 */
      for (let k = 0; k < 3; k++) {
        const ring = new THREE_.Mesh(new THREE_.TorusGeometry(1.0, 0.045, 8, 28), i % 2 ? runeB : runeA);
        ring.rotation.x = Math.PI / 2;
        ring.position.y = 2.4 + k * 2.8;
        p.add(ring);
      }
      const strip = new THREE_.Mesh(new THREE_.BoxGeometry(0.08, 8.4, 0.06), i % 2 ? runeA : runeB);
      strip.position.set(0, 5.2, -1.02);
      p.add(strip);
      /* 暖金壁灯 */
      const lamp = new THREE_.Mesh(new THREE_.SphereGeometry(0.22, 12, 12),
        new THREE_.MeshBasicMaterial({ color: 0xffd28a }));
      lamp.position.set(0, 3.2, -1.15);
      const pl = new THREE_.PointLight(0xffc978, 9, 16);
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
    this.fog = new THREE_.FogExp2(0x09111e, 0.022);
    this._buildHall();
    this._buildEnv();
    const g = this.group;
    const base = new THREE_.Mesh(
      new THREE_.CylinderGeometry(5.2, 5.6, 0.5, 64),
      new THREE_.MeshStandardMaterial({ color: 0x121a22, metalness: 0.95, roughness: 0.18 })
    );
    base.position.y = -0.25; g.add(base);

    /* 角色脚下的承托环：半径贴着鞋底范围，一眼看出「站在台面上」 */
    this.footRing = new THREE_.Mesh(
      new THREE_.TorusGeometry(0.92, 0.04, 10, 72),
      new THREE_.MeshBasicMaterial({ color: 0x8fe6ff, transparent: true, opacity: 0.85,
        blending: THREE_.AdditiveBlending, depthWrite: false })
    );
    this.footRing.rotation.x = Math.PI / 2;
    this.footRing.position.y = 0.05;
    g.add(this.footRing);

    this.ringA = new THREE_.Mesh(new THREE_.TorusGeometry(4.4, 0.05, 12, 96),
      new THREE_.MeshBasicMaterial({ color: 0x6fe3ff, transparent: true, opacity: 0.32 }));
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

    g.add(new THREE_.AmbientLight(0x5c7a90, 0.45));
    const key = new THREE_.SpotLight(0xbfefff, 11, 30, 0.55, 0.5, 1.2);
    key.position.set(0, 8, 4); g.add(key);
    const rim = new THREE_.PointLight(0xf5b942, 6, 14);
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

  _buildPedestals() {
    this.pickables = [];
    GUNS.forEach((id, i) => {
      const p = new THREE_.Group();
      const disc = new THREE_.Mesh(new THREE_.CylinderGeometry(0.42, 0.46, 0.1, 24),
        new THREE_.MeshStandardMaterial({ color: 0x0d141b, metalness: 0.9, roughness: 0.25 }));
      const halo = new THREE_.Mesh(new THREE_.TorusGeometry(0.52, 0.035, 8, 32),
        new THREE_.MeshBasicMaterial({ color: i === 1 ? 0xf5b942 : 0x6fe3ff }));
      halo.rotation.x = Math.PI / 2; halo.position.y = 0.08;
      const mini = makeWeapon(id);
      mini.scale.setScalar(0.36);
      mini.position.y = 0.3;
      p.add(disc, halo, mini);
      p.userData.halo = halo;
      p.position.set(-2.9 + i * 1.1, 0.05, 2.6);
      p.userData.gunId = id;
      this.group.add(p);
      (this.pedestals = this.pedestals || []).push(p);
      this.pickables.push(disc, mini);
    });
  }

  _bindInput() {
    const UI = 'button, .lb3-map, .lb4-console, .lb4-top, .lb4-dock4, .lb4-pass, .lb4-poster, .lb4-wpill, .lb3-hit, .lb4-tabs';
    document.addEventListener('pointerdown', (e) => {
      if (!this.group.visible) return;
      if (e.target && e.target.closest && e.target.closest(UI)) return;
      this.drag = { x: e.clientX, id: e.pointerId };
      this.moved = 0; this.spin = 0;
    });
    document.addEventListener('pointermove', (e) => {
      if (!this.drag || e.pointerId !== this.drag.id) return;
      const dx = e.clientX - this.drag.x;
      this.drag.x = e.clientX;
      this.moved += Math.abs(dx);
      this.angle += dx * 0.45;
      this.spin = dx * 0.45 * 60;
    });
    const up = (e) => {
      if (!this.drag || (e && e.pointerId !== this.drag.id)) return;
      const tap = this.moved < 8;
      this.drag = null;
      if (!tap) return;
      const hit = this.sm.pick(e.clientX, e.clientY, this.pickables);
      if (hit) {
        let o = hit;
        while (o && o.userData.gunId === undefined) o = o.parent;
        if (o) { bus.emit('lobby:weapon', { id: o.userData.gunId }); return; }
      }
      this.wave = 1.8;
      this.playFun();
      bus.emit('lobby:agentTap', {});
    };
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', up);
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
    bus.emit('lobby:weaponChanged', { id: this.gunId });
  }

  onEnter() {
    const p = this.sm.portrait, cam = this.sm.camera;
    if (p) { cam.position.set(0, 2.25, 5.0); cam.lookAt(0, 1.2, 0); }
    else { cam.position.set(0, 2.0, 5.9); cam.lookAt(0, 1.05, 0); }
    if (this.envReady) this.sm.scene.environment = this.envRT.texture;
    this.sm.scene.fog = this.fog;
    this.layout();
  }

  /* 竖屏：武器与角色彻底拉开（否则枪身会穿过躯干）
     横屏：左枪右人，构成双 C 位 */
  layout() {
    const p = this.sm.portrait;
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
        if (p) pd.position.set(-1.05 + i * 0.7, 0.05, 1.35);
        else pd.position.set(-2.6 + i * 1.05, 0.05, 2.2);
      });
    }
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
    this.weapon.rotation.y += dt * 0.5;                 // 慢速自转
    if (this.pad) { this.pad.rotation.z = t * 0.8; this.pad2.rotation.z = -t * 1.2; }
    this.pedestals && this.pedestals.forEach((p, i) => {
      if (p.userData.halo) p.userData.halo.scale.setScalar(1 + Math.sin(t * 3 + i) * 0.06);
    });
    this.cone.material.opacity = 0.05 + Math.sin(t * 0.9) * 0.02;

    const arr = this.points.geometry.attributes.position.array;
    for (let i = 0; i < this.pSeed.length; i++) {
      arr[i * 3 + 1] += this.pSeed[i].v * dt;
      if (arr[i * 3 + 1] > 6) arr[i * 3 + 1] = 0;
    }
    this.points.geometry.attributes.position.needsUpdate = true;
  }
}
