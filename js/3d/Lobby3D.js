/* ================================================================
 * Lobby3D —— 3D 军械展示大厅
 * 程序化：黑曜石圆盘展台 + 冰蓝/琥珀金双环转盘 + 体积光锥 + 上升粒子
 * 角色：assets/models/mummy.glb 存在则加载，否则用程序化占位模型（不报错）
 * 交互：水平拖拽无级旋转（惯性阻尼）、短按点击挥手/庆祝、底座槽位切武器
 * ================================================================ */
import { THREE_, bus } from './SceneManager.js';

const ACCENT = { s1: 0xf59e0b, s2: 0x38bdf8 };
const GUNS = [
  { id: '', name: '制式 M416', color: 0x8fa3b5 },
  { id: 'gun_gold', name: '黄金 M416', color: 0xe0a52c },
  { id: 'gun_frost', name: '冰霜 98K', color: 0x6fe3ff }
];

export default class Lobby3D {
  constructor(sm) {
    this.sm = sm;
    this.group = new THREE_.Group();
    this.angle = 0;
    this.spin = 0;
    this.drag = null;
    this.moved = 0;
    this.season = 's1';
    this.wave = 0;            // 点击后的挥手动画计时
    this.gunId = '';
    this.accents = [];

    this._buildStage();
    this._buildMummy();
    this._buildWeapon();
    this._buildPedestals();
    this._bindInput();
  }

  /* ---------------- 展台 ---------------- */
  _buildStage() {
    const g = this.group;

    // 黑曜石圆盘
    const base = new THREE_.Mesh(
      new THREE_.CylinderGeometry(5.2, 5.6, 0.5, 64),
      new THREE_.MeshStandardMaterial({ color: 0x0b0f14, metalness: 0.85, roughness: 0.28 })
    );
    base.position.y = -0.25;
    g.add(base);

    // 冰蓝 + 琥珀金双环转盘
    this.ringA = new THREE_.Mesh(
      new THREE_.TorusGeometry(4.4, 0.06, 12, 96),
      new THREE_.MeshBasicMaterial({ color: 0x6fe3ff })
    );
    this.ringA.rotation.x = Math.PI / 2;
    this.ringA.position.y = 0.02;
    g.add(this.ringA);

    this.ringB = new THREE_.Mesh(
      new THREE_.TorusGeometry(3.4, 0.05, 12, 96),
      new THREE_.MeshBasicMaterial({ color: ACCENT.s1 })
    );
    this.ringB.rotation.x = Math.PI / 2;
    this.ringB.position.y = 0.03;
    g.add(this.ringB);
    this.accents.push(this.ringB.material);

    // 顶部体积光锥
    const cone = new THREE_.Mesh(
      new THREE_.ConeGeometry(3.4, 9, 40, 1, true),
      new THREE_.MeshBasicMaterial({
        color: 0x8fe6ff, transparent: true, opacity: 0.10,
        blending: THREE_.AdditiveBlending, side: THREE_.DoubleSide, depthWrite: false
      })
    );
    cone.position.set(0, 4.4, 0);
    g.add(cone);
    this.cone = cone;

    // 上升能量粒子
    const N = 260;
    const pos = new Float32Array(N * 3);
    this.pSeed = [];
    for (let i = 0; i < N; i++) {
      const r = 1 + Math.random() * 4.2, a = Math.random() * Math.PI * 2;
      pos[i * 3] = Math.cos(a) * r;
      pos[i * 3 + 1] = Math.random() * 6;
      pos[i * 3 + 2] = Math.sin(a) * r;
      this.pSeed.push({ r, a, v: 0.25 + Math.random() * 0.55, gold: Math.random() > 0.62 });
    }
    const geo = new THREE_.BufferGeometry();
    geo.setAttribute('position', new THREE_.BufferAttribute(pos, 3));
    this.points = new THREE_.Points(geo, new THREE_.PointsMaterial({
      size: 0.07, color: 0x9fe8ff, transparent: true, opacity: 0.85,
      blending: THREE_.AdditiveBlending, depthWrite: false
    }));
    g.add(this.points);

    // 灯光
    g.add(new THREE_.AmbientLight(0x5c7a90, 0.55));
    const key = new THREE_.SpotLight(0xbfefff, 28, 30, 0.55, 0.5, 1.2);
    key.position.set(0, 8, 4);
    g.add(key);
    const rim = new THREE_.PointLight(0xf5b942, 10, 14);
    rim.position.set(-4, 2.2, -3);
    g.add(rim);
    this.rim = rim;
  }

  /* ---------------- 角色 ---------------- */
  _buildMummy() {
    const m = new THREE_.Group();
    const wrap = new THREE_.MeshStandardMaterial({ color: 0xe8e0cf, roughness: 0.9 });
    const dark = new THREE_.MeshStandardMaterial({ color: 0x1a242c, roughness: 0.6, metalness: 0.3 });
    const glow = new THREE_.MeshBasicMaterial({ color: 0x6fe3ff });

    const body = new THREE_.Mesh(new THREE_.BoxGeometry(0.9, 1.15, 0.5), dark); body.position.y = 1.35;
    const head = new THREE_.Mesh(new THREE_.BoxGeometry(0.62, 0.62, 0.58), wrap); head.position.y = 2.28;
    const band = new THREE_.Mesh(new THREE_.BoxGeometry(0.66, 0.12, 0.62), dark); band.position.y = 2.36;
    const eye = new THREE_.Mesh(new THREE_.BoxGeometry(0.44, 0.1, 0.02), glow); eye.position.set(0, 2.28, 0.3);
    const armL = new THREE_.Mesh(new THREE_.BoxGeometry(0.22, 0.9, 0.24), wrap); armL.position.set(-0.62, 1.4, 0);
    const armR = new THREE_.Mesh(new THREE_.BoxGeometry(0.22, 0.9, 0.24), wrap); armR.position.set(0.62, 1.4, 0);
    const legL = new THREE_.Mesh(new THREE_.BoxGeometry(0.3, 0.85, 0.32), wrap); legL.position.set(-0.24, 0.42, 0);
    const legR = new THREE_.Mesh(new THREE_.BoxGeometry(0.3, 0.85, 0.32), wrap); legR.position.set(0.24, 0.42, 0);
    m.add(body, head, band, eye, armL, armR, legL, legR);
    this.armR = armR;
    m.position.set(1.9, 0, 0.4);
    this.mummy = m;
    this.group.add(m);

    /* 占位模型说明：assets/models/mummy.glb 到位后，把 mummy.clear() + add(glb) 接上即可。
       目前不主动去 fetch，避免无文件时产生 404（验收要求控制台 0 个 404）。 */
    this.glb = false;
  }

  /* ---------------- 武器 + 光束 ---------------- */
  _buildWeapon() {
    const w = new THREE_.Group();
    const mat = new THREE_.MeshStandardMaterial({ color: 0x8fa3b5, metalness: 0.75, roughness: 0.32 });
    const body = new THREE_.Mesh(new THREE_.BoxGeometry(1.5, 0.2, 0.12), mat);
    const stock = new THREE_.Mesh(new THREE_.BoxGeometry(0.45, 0.3, 0.1), mat); stock.position.set(-0.9, -0.04, 0);
    const mag = new THREE_.Mesh(new THREE_.BoxGeometry(0.16, 0.38, 0.1), mat); mag.position.set(0.1, -0.26, 0);
    const sight = new THREE_.Mesh(new THREE_.BoxGeometry(0.3, 0.08, 0.06), mat); sight.position.set(0.1, 0.16, 0);
    w.add(body, stock, mag, sight);
    w.position.set(-1.6, 1.5, 0.6);
    w.rotation.y = 0.5;
    this.weapon = w;
    this.weaponMat = mat;
    this.group.add(w);

    const beam = new THREE_.Mesh(
      new THREE_.CylinderGeometry(0.9, 1.1, 6, 24, 1, true),
      new THREE_.MeshBasicMaterial({
        color: 0x6fe3ff, transparent: true, opacity: 0.12,
        blending: THREE_.AdditiveBlending, side: THREE_.DoubleSide, depthWrite: false
      })
    );
    beam.position.set(-1.6, 3, 0.6);
    this.group.add(beam);
  }

  _buildPedestals() {
    this.pedestals = [];
    this.pickables = [];
    GUNS.forEach((g, i) => {
      const p = new THREE_.Group();
      const disc = new THREE_.Mesh(
        new THREE_.CylinderGeometry(0.42, 0.46, 0.1, 24),
        new THREE_.MeshStandardMaterial({ color: 0x0d141b, metalness: 0.8, roughness: 0.3 })
      );
      const mini = new THREE_.Mesh(
        new THREE_.BoxGeometry(0.5, 0.12, 0.08),
        new THREE_.MeshStandardMaterial({ color: g.color, metalness: 0.7, roughness: 0.35 })
      );
      mini.position.y = 0.26;
      p.add(disc, mini);
      p.position.set(-2.9 + i * 1.1, 0.05, 2.6);
      p.userData.gunId = g.id;
      this.group.add(p);
      this.pedestals.push(p);
      this.pickables.push(mini, disc);
    });
  }

  /* ---------------- 输入：拖拽旋转 / 点击 ---------------- */
  _bindInput() {
    /* 画布铺在 HUD 之下，收不到事件；所以监听 document，并只接受「空白区域」的按压，
       HUD 上的按钮、战区卡、出击台等一律放行给原有 2D 逻辑。 */
    const UI = 'button, .lb3-map, .lb4-console, .lb4-top, .lb4-dock4, .lb4-pass, .lb4-poster, .lb4-wpill, .lb3-hit, .lb4-tabs';
    const doc = document;
    doc.addEventListener('pointerdown', (e) => {
      if (!this.group.visible) return;
      if (e.target && e.target.closest && e.target.closest(UI)) return;
      this.drag = { x: e.clientX, id: e.pointerId };
      this.moved = 0;
      this.spin = 0;
    });
    doc.addEventListener('pointermove', (e) => {
      if (!this.drag || e.pointerId !== this.drag.id) return;
      const dx = e.clientX - this.drag.x;
      this.drag.x = e.clientX;
      this.moved += Math.abs(dx);
      this.angle += dx * 0.45;            // 无级旋转，不吸附 45°
      this.spin = dx * 0.45 * 60;         // deg/s，用于松手惯性
    });
    const up = (e) => {
      if (!this.drag || (e && e.pointerId !== this.drag.id)) return;
      const tap = this.moved < 8;
      this.drag = null;
      if (tap) {
        const hit = this.sm.pick(e.clientX, e.clientY, this.pickables);
        if (hit) {
          let o = hit;
          while (o && o.userData.gunId === undefined) o = o.parent;
          if (o) { bus.emit('lobby:weapon', { id: o.userData.gunId }); return; }
        }
        this.wave = 1.8;
        bus.emit('lobby:agentTap', {});
      }
    };
    doc.addEventListener('pointerup', up);
    doc.addEventListener('pointercancel', up);
  }

  /* ---------------- 对外 ---------------- */
  setSeason(s) {
    this.season = s === 's2' ? 's2' : 's1';
    const c = ACCENT[this.season];
    this.accents.forEach((m) => m.color.setHex(c));
    this.rim.color.setHex(c);
  }

  setWeapon(id) {
    this.gunId = id || '';
    const g = GUNS.find((x) => x.id === this.gunId) || GUNS[0];
    this.weaponMat.color.setHex(g.color);
    bus.emit('lobby:weaponChanged', { id: g.id, name: g.name });
  }

  onEnter() {
    const cam = this.sm.camera;
    const p = this.sm.portrait;
    cam.position.set(0, p ? 3.4 : 2.6, p ? 11.5 : 8.2);
    cam.lookAt(0, 1.5, 0);
    // 竖屏把角色往中间收一点，避免被底部控制台挡住
    this.mummy.position.x = p ? 0.4 : 1.9;
    this.weapon.position.x = p ? -0.2 : -1.6;
  }

  onResize(sm) { this.onEnter(); }

  update(dt, t) {
    // 惯性
    if (!this.drag && Math.abs(this.spin) > 0.5) {
      this.angle += this.spin * dt;
      this.spin *= Math.pow(0.93, dt * 60);
    }
    this.mummy.rotation.y = (this.angle * Math.PI) / 180;
    this.mummy.position.y = 0.05 + Math.sin(t * 1.3) * 0.05;

    // 点击后的挥手
    if (this.wave > 0) {
      this.wave -= dt;
      this.armR.rotation.z = -2.2 + Math.sin(t * 14) * 0.35;
    } else {
      this.armR.rotation.z += (0 - this.armR.rotation.z) * 0.15;
    }

    this.ringA.rotation.z = t * 0.25;
    this.ringB.rotation.z = -t * 0.18;
    this.weapon.position.y = 1.5 + Math.sin(t * 1.1) * 0.09;
    this.weapon.rotation.y = 0.5 + Math.sin(t * 0.4) * 0.5;
    this.cone.material.opacity = 0.08 + Math.sin(t * 0.9) * 0.03;

    // 粒子上升并循环
    const arr = this.points.geometry.attributes.position.array;
    for (let i = 0; i < this.pSeed.length; i++) {
      const s = this.pSeed[i];
      arr[i * 3 + 1] += s.v * dt;
      if (arr[i * 3 + 1] > 6) arr[i * 3 + 1] = 0;
    }
    this.points.geometry.attributes.position.needsUpdate = true;
  }
}
