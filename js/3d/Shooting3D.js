/* ================================================================
 * Shooting3D —— 3D 开镜打无人机靶场（只读对接现有 Shooting / Gunfight 判定）
 *  · 场景：随关卡主题切换的纵深掩体 + 探照灯 + 警戒线
 *  · 靶标：四旋翼无人机（旋翼高速旋转 + 指示灯），下方挂高清单词牌
 *  · 枪械：屏幕中下方第一人称枪管，随准星微摆；命中发曳光 + 火花 + 坠落残骸 + 金币
 * 数据全部来自 window.__getShooting()（scopeStage 或 gunfight 实例），只读不改。
 * ================================================================ */
import { THREE_, bus } from './SceneManager.js';
import { Board } from './Board.js';
import { makeWeapon } from './WeaponFactory3D.js';
import { loadManifest, loadModel, modelPath } from './ModelLoader.js';

const THEMES = {
  metro:   { fog: 0x0b1218, wall: 0x141c24, accent: 0x6fe3ff },
  camp:    { fog: 0x0e1410, wall: 0x1a241a, accent: 0x9be28a },
  highway: { fog: 0x1c120a, wall: 0x241a12, accent: 0xf5b942 }
};

export default class Shooting3D {
  constructor(sm) {
    this.sm = sm;
    this.group = new THREE_.Group();
    this.theme = THEMES.metro;
    this.drones = [];
    this.seen = {};
    this.tracers = [];
    this.debris = [];
    this._build();
  }

  _build() {
    const th = this.theme;
    this.fog = new THREE_.Fog(th.fog, 20, 90);

    const floor = new THREE_.Mesh(new THREE_.PlaneGeometry(60, 90),
      new THREE_.MeshStandardMaterial({ color: 0x101820, roughness: 0.9 }));
    floor.rotation.x = -Math.PI / 2; floor.position.z = -30;
    this.group.add(floor);

    // 纵深掩体
    this.wallMat = new THREE_.MeshStandardMaterial({ color: th.wall, roughness: 0.8, metalness: 0.2 });
    for (let i = 0; i < 6; i++) {
      for (const sx of [-1, 1]) {
        const b = new THREE_.Mesh(new THREE_.BoxGeometry(3.2, 2.2 + (i % 2), 1.2), this.wallMat);
        b.position.set(sx * (6 + (i % 3) * 1.4), 1.1, -8 - i * 9);
        this.group.add(b);
      }
    }
    // 警戒线
    this.lineMat = new THREE_.MeshBasicMaterial({ color: th.accent });
    const line = new THREE_.Mesh(new THREE_.PlaneGeometry(40, 0.12), this.lineMat);
    line.rotation.x = -Math.PI / 2; line.position.set(0, 0.02, -6);
    this.group.add(line);

    // 探照灯
    this.spot = new THREE_.SpotLight(0xcfefff, 40, 60, 0.5, 0.6, 1.1);
    this.spot.position.set(0, 12, 6);
    this.group.add(this.spot);
    this.group.add(new THREE_.AmbientLight(0x55707f, 1.1));

    // 第一人称枪管
    this.gun = makeWeapon(window.__gunSkin ? window.__gunSkin() : '');
    this.gun.scale.setScalar(0.58);
    this.gun.position.set(0.35, -0.55, 0);
    /* 枪口补光：夜景里枪身是深色金属，不给一束暖光就完全读不出来 */
    this.gunLight = new THREE_.PointLight(0xffd7a8, 26, 4.6, 2);
    this.group.add(this.gunLight);
    this.gun.traverse((o) => {
      if (o.material && o.material.emissive && o.material.emissive.getHex() === 0) {
        o.material.emissive.setHex(0x3d2a12);
      }
    });
    this.group.add(this.gun);

    /* 真枪模型热插拔：manifest 里登记了就用 glb 换掉程序化枪，
       没登记就继续用拼装体（不发请求，保证 0 404） */
    loadManifest().then((man) => {
      const id = (window.__gunSkin && window.__gunSkin()) || '';
      const path = modelPath(man, 'weapon', id || 'gun_default');
      if (!path) return;
      loadModel(path, 1, null, { keepScale: true, raw: true }).then((m) => {
        if (!m || !m.object) return;
        this.group.remove(this.gun);
        /* ModelLoader 有缓存：大厅和开镜拿的是同一个 object，直接 add 会把大厅那把
           从手骨骼上抢走，所以这里克隆一份 */
        const g2 = m.object.clone(true);
        g2.scale.setScalar(1);      // 模型已归一化到 0.95 m，不再缩放
        this.sm.scene.add(this.sm.camera);   // 相机进场景，子物体才会被渲染
        this.sm.camera.add(g2);              // 挂相机 = 天然的第一人称空间
        this.gun = g2;
        this._realGun = true;
        this.gun.traverse((o) => {
          if (o.material && o.material.emissive && o.material.emissive.getHex() === 0) {
            o.material.emissive.setHex(0x120c06);
          }
        });
      });
    });

    // 无人机池
    for (let i = 0; i < 6; i++) this.drones.push(this._makeDrone());

    /* 无人机真模型：manifest 登记了就用 glb 顶掉圆柱占位体，
       旋翼节点（rotor_1~4 / prop_1 / propeller_1）交给 update() 驱动自转 */
    loadManifest().then((man) => {
      const path = modelPath(man, 'prop', 'drone');
      if (!path) return;
      loadModel(path, 1, null, { keepScale: true, raw: true }).then((m) => {
        if (!m || !m.object) return;
        this.droneProto = m.object;
        this.drones.forEach((d) => this._applyRealDrone(d));
      });
    });

    // 曳光与残骸池
    for (let i = 0; i < 4; i++) {
      const t = new THREE_.Mesh(new THREE_.CylinderGeometry(0.03, 0.03, 1, 6),
        new THREE_.MeshBasicMaterial({ color: 0xffe08a, transparent: true, opacity: 0.9 }));
      t.visible = false;
      this.group.add(t);
      this.tracers.push({ mesh: t, life: 0 });
    }
    const N = 60, geo = new THREE_.BufferGeometry();
    geo.setAttribute('position', new THREE_.BufferAttribute(new Float32Array(N * 3), 3));
    this.sparks = new THREE_.Points(geo, new THREE_.PointsMaterial({
      size: 0.2, color: 0xffc94a, transparent: true, opacity: 0.95 }));
    this.sparkVel = [];
    for (let i = 0; i < N; i++) this.sparkVel.push(new THREE_.Vector3());
    this.sparkLife = 0;
    this.group.add(this.sparks);
  }

  _makeDrone() {
    const g = new THREE_.Group();
    const body = new THREE_.Mesh(new THREE_.BoxGeometry(0.9, 0.28, 0.9),
      new THREE_.MeshStandardMaterial({ color: 0x26323c, metalness: 0.6, roughness: 0.4 }));
    const lamp = new THREE_.Mesh(new THREE_.SphereGeometry(0.12, 10, 10),
      new THREE_.MeshBasicMaterial({ color: 0xff5a4a }));
    lamp.position.y = -0.2;
    g.add(body, lamp);
    const rotors = [];
    for (let i = 0; i < 4; i++) {
      const arm = new THREE_.Mesh(new THREE_.BoxGeometry(1.5, 0.06, 0.08),
        new THREE_.MeshStandardMaterial({ color: 0x1b252c }));
      arm.rotation.y = (i * Math.PI) / 4 + Math.PI / 8;
      g.add(arm);
      const r = new THREE_.Mesh(new THREE_.BoxGeometry(0.9, 0.02, 0.09),
        new THREE_.MeshBasicMaterial({ color: 0x9fe8ff, transparent: true, opacity: 0.7 }));
      const sx = i < 2 ? 0.55 : -0.55, sz = i % 2 ? 0.55 : -0.55;
      r.position.set(sx, 0.12, sz);
      g.add(r);
      rotors.push(r);
    }
    const board = new Board(2.6);
    board.mesh.position.y = -1.35;
    g.add(board.mesh);
    g.userData = { rotors, board, lamp, seed: Math.random() * 6 };
    g.visible = false;
    this.group.add(g);
    return g;
  }

  /* 把占位无人机换成真模型：保留词牌，机身整体替换，旋翼节点接管自转 */
  _applyRealDrone(d) {
    const proto = this.droneProto;
    if (!proto || !d || d.userData.real) return;
    const rotors = [];
    const copy = proto.clone(true);
    copy.traverse((n) => {
      if (/^(rotor|prop|propeller)[_-]?\d/i.test(n.name || '')) rotors.push(n);
    });
    if (!rotors.length) return;          // 没有旋翼节点就不换，避免丢掉动画
    const board = d.userData.board;
    [...d.children].forEach((c) => {
      if (!board || c !== board.mesh) d.remove(c);
    });
    copy.scale.setScalar(2.0);   // 真机 0.9 m 在十几米外太小，放大到能看清桨叶
    copy.traverse((o) => {
      if (o.material && o.material.emissive) o.material.emissive.setHex(0x0e1216);
    });
    d.add(copy);
    d.userData.rotors = rotors;
    d.userData.real = true;
    d.userData.lamp = null;
  }

  setTheme(name) {
    const th = THEMES[name] || THEMES.metro;
    this.theme = th;
    this.fog.color.setHex(th.fog);
    this.wallMat.color.setHex(th.wall);
    this.lineMat.color.setHex(th.accent);
  }

  onEnter() {
    const cam = this.sm.camera, p = this.sm.portrait;
    cam.position.set(0, p ? 3.0 : 2.4, p ? 6.4 : 5.6);
    cam.lookAt(0, 2.6, -16);
    this.sm.scene.fog = this.fog;
    this.seen = {};
  }
  onResize() { this.onEnter(); }

  /* 把 2D 画布坐标映射到 3D 空间 */
  _project(st, o) {
    const W = st.W || window.innerWidth, H = st.H || window.innerHeight;
    const nx = (o.x / W - 0.5) * 16;
    const ny = (1 - o.y / H) * 7.5 + 1.0;
    return { x: nx, y: ny };
  }

  sync(st) {
    if (!st) return;
    const list = st.targets || st.bots || [];
    const ask = st.askWord || st.currentAsk || st.ask || null;
    for (let i = 0; i < this.drones.length; i++) {
      const d = this.drones[i], o = list[i];
      if (!o) { d.visible = false; continue; }
      const dead = o.alive === false || o.dead || o.gone || o.resolved;
      const key = i + ':' + (o.word ? o.word.id : '');
      if (dead) {
        if (!this.seen[key]) {
          this.seen[key] = 1;
          this._explode(d.position);
          this._tracer(d.position);
          bus.emit('shooting:hit', { word: o.word });
        }
        d.visible = false; continue;
      }
      d.visible = true;
      const p = this._project(st, o);
      const bob = Math.sin(performance.now() / 420 + d.userData.seed) * 0.35;
      d.position.set(p.x, p.y + bob, -12.5 - (i % 3) * 2.0);
      d.userData.board.setWord(o.word, !!(ask && o.word && ask.id === o.word.id));
    }
    // 枪口随准星摆动（改成挂在相机坐标系里，否则会掉到镜头下方看不见）
    const cam = this.sm.camera;
    cam.updateMatrixWorld();
    const gx = (st.gunX == null ? 0.5 : st.gunX) - 0.5;
    const bob = Math.sin(performance.now() / 260) * 0.015;
    /* 按视锥实际半宽/半高摆枪：竖屏 aspect 只有 0.46，写死 x 会跑到画外 */
    const d = 1.95, hh = Math.tan((cam.fov * Math.PI / 180) / 2) * d, hw = hh * cam.aspect;
    if (this._realGun) {
      /* 挂在相机下的局部坐标：握把在原点、枪口朝 -Z，直接给相机空间里的位移 */
      this.gun.visible = this.group.visible;
      this.gun.position.set(hw * (0.5 + gx * 0.4), -hh * 0.58 + bob, -1.9);
      this.gun.quaternion.set(0, 0, 0, 1);
      /* 枪口略朝画面中心收，避免枪身看起来直上直下 */
      this.gun.rotation.set(-0.06, -0.34 + gx * 0.3, 0.04);
    } else {
      this.gun.position
        .set(hw * (0.52 + gx * 0.5), -hh * 0.56 + bob, -d)
        .applyMatrix4(cam.matrixWorld);
      this.gun.quaternion.copy(cam.quaternion);
      this.gun.rotateY(gx * 0.35);
    }
    this._gunMuzzle = new THREE_.Vector3(0, 0, 0);
    if (this._realGun) {
      cam.updateMatrixWorld();
      this._gunMuzzle.copy(new THREE_.Vector3(hw * (0.46 + gx * 0.45), -hh * 0.50 + bob, -2.35)
        .applyMatrix4(cam.matrixWorld));
    } else {
      this._gunMuzzle.copy(new THREE_.Vector3(hw * (0.52 + gx * 0.5), -hh * 0.40 + bob, -(d + 0.8))
        .applyMatrix4(cam.matrixWorld));
    }
    if (this.gunLight) {
      this.gunLight.position.copy(cam.position).add(
        new THREE_.Vector3(0, -0.15, -0.9).applyQuaternion(cam.quaternion)
      );
    }
  }

  _tracer(to) {
    const t = this.tracers.find((x) => x.life <= 0);
    if (!t) return;
    const from = this._gunMuzzle
      ? this._gunMuzzle.clone()
      : new THREE_.Vector3(this.gun.position.x, this.gun.position.y + 0.2, this.gun.position.z);
    const dir = to.clone().sub(from);
    const len = dir.length();
    t.mesh.scale.set(1, len, 1);
    t.mesh.position.copy(from).addScaledVector(dir, 0.5);
    t.mesh.quaternion.setFromUnitVectors(new THREE_.Vector3(0, 1, 0), dir.normalize());
    t.mesh.visible = true;
    t.life = 0.12;
  }

  _explode(pos) {
    const arr = this.sparks.geometry.attributes.position.array;
    for (let i = 0; i < this.sparkVel.length; i++) {
      arr[i * 3] = pos.x; arr[i * 3 + 1] = pos.y; arr[i * 3 + 2] = pos.z;
      this.sparkVel[i].set((Math.random() - 0.5) * 8, Math.random() * 6, (Math.random() - 0.5) * 8);
    }
    this.sparkLife = 0.7;
    this.sparks.geometry.attributes.position.needsUpdate = true;
  }

  update(dt, t) {
    const cam = this.sm.camera;
    this.drones.forEach((d) => {
      if (!d.visible) return;
      d.userData.rotors.forEach((r, i) => { r.rotation.y = t * (i % 2 ? 26 : -26); });
      d.userData.board.update(cam, t, false, false);
      d.rotation.z = Math.sin(t * 1.3 + d.userData.seed) * 0.08;
    });

    this.tracers.forEach((tr) => {
      if (tr.life > 0) { tr.life -= dt; tr.mesh.material.opacity = Math.max(0, tr.life / 0.12); if (tr.life <= 0) tr.mesh.visible = false; }
    });

    if (this.sparkLife > 0) {
      this.sparkLife -= dt;
      const arr = this.sparks.geometry.attributes.position.array;
      for (let i = 0; i < this.sparkVel.length; i++) {
        const v = this.sparkVel[i];
        arr[i * 3] += v.x * dt; arr[i * 3 + 1] += v.y * dt; arr[i * 3 + 2] += v.z * dt;
        v.y -= 9.8 * dt;
      }
      this.sparks.geometry.attributes.position.needsUpdate = true;
      this.sparks.material.opacity = Math.max(0, this.sparkLife);
    }
  }
}
