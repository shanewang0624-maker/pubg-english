/* ================================================================
 * Lobby3D —— 3D 军械展示大厅（v116：GLB 热插拔 + 精细占位体 + 参数化武器）
 * ================================================================ */
import { THREE_, bus } from './SceneManager.js';
import { loadManifest, modelPath, loadModel, proceduralMotion, crossFade } from './ModelLoader.js';
import { makeMummy, poseMummy, makeWeapon } from './Factory.js';

const ACCENT = { s1: 0xf59e0b, s2: 0x38bdf8 };
const GUNS = ['', 'gun_gold', 'gun_frost'];
const HERO_H = 2.2;

export default class Lobby3D {
  constructor(sm) {
    this.sm = sm;
    this.group = new THREE_.Group();
    this.angle = 0; this.spin = 0; this.drag = null; this.moved = 0;
    this.season = 's1'; this.wave = 0; this.gunId = '';
    this.accents = [];
    this.model = null;
    this.state = 'idle';

    this._buildStage();
    this._buildMummy();
    this._buildWeapon();
    this._buildPedestals();
    this._bindInput();
  }

  _buildStage() {
    const g = this.group;
    const base = new THREE_.Mesh(
      new THREE_.CylinderGeometry(5.2, 5.6, 0.5, 64),
      new THREE_.MeshStandardMaterial({ color: 0x0b0f14, metalness: 0.85, roughness: 0.28 })
    );
    base.position.y = -0.25; g.add(base);

    this.ringA = new THREE_.Mesh(new THREE_.TorusGeometry(4.4, 0.06, 12, 96),
      new THREE_.MeshBasicMaterial({ color: 0x6fe3ff }));
    this.ringA.rotation.x = Math.PI / 2; this.ringA.position.y = 0.02; g.add(this.ringA);

    this.ringB = new THREE_.Mesh(new THREE_.TorusGeometry(3.4, 0.05, 12, 96),
      new THREE_.MeshBasicMaterial({ color: ACCENT.s1 }));
    this.ringB.rotation.x = Math.PI / 2; this.ringB.position.y = 0.03; g.add(this.ringB);
    this.accents.push(this.ringB.material);

    const cone = new THREE_.Mesh(new THREE_.ConeGeometry(3.4, 9, 40, 1, true),
      new THREE_.MeshBasicMaterial({ color: 0x8fe6ff, transparent: true, opacity: 0.10,
        blending: THREE_.AdditiveBlending, side: THREE_.DoubleSide, depthWrite: false }));
    cone.position.set(0, 4.4, 0); g.add(cone); this.cone = cone;

    const N = 260, pos = new Float32Array(N * 3);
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

    g.add(new THREE_.AmbientLight(0x5c7a90, 0.7));
    const key = new THREE_.SpotLight(0xbfefff, 30, 30, 0.55, 0.5, 1.2);
    key.position.set(0, 8, 4); g.add(key);
    const rim = new THREE_.PointLight(0xf5b942, 10, 14);
    rim.position.set(-4, 2.2, -3); g.add(rim);
    this.rim = rim;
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
    w.position.set(-1.6, 1.5, 0.6);
    w.rotation.y = 0.5;
    this.weapon = w;
    this.group.add(w);
    this._setWeaponMesh(this.gunId);

    const beam = new THREE_.Mesh(new THREE_.CylinderGeometry(0.9, 1.1, 6, 24, 1, true),
      new THREE_.MeshBasicMaterial({ color: 0x6fe3ff, transparent: true, opacity: 0.12,
        blending: THREE_.AdditiveBlending, side: THREE_.DoubleSide, depthWrite: false }));
    beam.position.set(-1.6, 3, 0.6);
    this.group.add(beam);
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
        new THREE_.MeshStandardMaterial({ color: 0x0d141b, metalness: 0.8, roughness: 0.3 }));
      const mini = makeWeapon(id);
      mini.scale.setScalar(0.36);
      mini.position.y = 0.3;
      p.add(disc, mini);
      p.position.set(-2.9 + i * 1.1, 0.05, 2.6);
      p.userData.gunId = id;
      this.group.add(p);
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
    const cam = this.sm.camera, p = this.sm.portrait;
    cam.position.set(0, p ? 3.4 : 2.6, p ? 11.5 : 8.2);
    cam.lookAt(0, 1.5, 0);
    this.mummy.position.x = p ? 0.4 : 1.9;
    this.weapon.position.x = p ? -0.2 : -1.6;
  }
  onResize() { this.onEnter(); }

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
        const next = this.state === 'wave'
          ? (this.model.actions.victory ? 'victory' : 'idle') : 'idle';
        crossFade(this.model, next, 0.2);
      } else {
        proceduralMotion(this.model.object, this.state === 'wave' ? 'jump' : 'idle', t);
      }
    } else {
      poseMummy(this.placeholder, this.state, t, dt);
    }

    this.ringA.rotation.z = t * 0.25;
    this.ringB.rotation.z = -t * 0.18;
    this.weapon.position.y = 1.5 + Math.sin(t * 1.1) * 0.09;
    this.weapon.rotation.y = 0.5 + Math.sin(t * 0.4) * 0.5;
    this.cone.material.opacity = 0.08 + Math.sin(t * 0.9) * 0.03;

    const arr = this.points.geometry.attributes.position.array;
    for (let i = 0; i < this.pSeed.length; i++) {
      arr[i * 3 + 1] += this.pSeed[i].v * dt;
      if (arr[i * 3 + 1] > 6) arr[i * 3 + 1] = 0;
    }
    this.points.geometry.attributes.position.needsUpdate = true;
  }
}
