/* ================================================================
 * Evac3D —— 3D 救援直升机撤离过场（只读）
 *  · 停机坪 + 战术直升机（主旋翼 / 尾桨旋转、探照灯扫射、地面环形尘浪）
 *  · 玩家在 2D 电台组句栏拼完口令后（页面出现「撤离成功」），木乃伊冲刺敬礼，直升机拉升
 *  · v138：直升机与空投箱接真模型（manifest 里登记了才发请求），
 *          旋翼走 rotor_1 节点、空投箱开箱有光柱 + 冲击环 + 点光
 * ================================================================ */
import { THREE_ } from './SceneManager.js';
import { makeMummy, poseMummy } from './MummyRig.js';
import { loadManifest, modelPath, loadModel } from './ModelLoader.js';

export default class Evac3D {
  constructor(sm) {
    this.sm = sm;
    this.group = new THREE_.Group();
    this.t = 0;
    this.done = false;
    this.lift = 0;
    this.crateT = -1;
    this._build();
  }

  _build() {
    const floor = new THREE_.Mesh(new THREE_.CircleGeometry(14, 48),
      new THREE_.MeshStandardMaterial({ color: 0x18222c, roughness: 0.85 }));
    floor.rotation.x = -Math.PI / 2;
    this.group.add(floor);

    // 停机坪 H 标记
    const ring = new THREE_.Mesh(new THREE_.RingGeometry(3.4, 3.7, 48),
      new THREE_.MeshBasicMaterial({ color: 0xb08a3a, side: THREE_.DoubleSide }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.02;
    this.group.add(ring);

    /* 撤离页的 3D 只给 0.46 不透明度，灯不够就整块糊成黑 —— 比原来提两档 */
    this.group.add(new THREE_.AmbientLight(0x6d8798, 1.8));
    const key = new THREE_.DirectionalLight(0xffe2b0, 3.2);
    key.position.set(4, 10, 6);
    this.group.add(key);
    /* 背光：勾出机身轮廓，不然深绿直升机贴在夜空里看不出形 */
    const rim = new THREE_.PointLight(0x8fd0ff, 60, 34, 2);
    rim.position.set(-6, 9, -14);
    this.group.add(rim);

    /* 直升机：程序化机体先顶上，真模型到了整体替换 */
    const h = new THREE_.Group();
    this.procHeli = new THREE_.Group();
    const body = new THREE_.Mesh(new THREE_.CapsuleGeometry(1.0, 2.6, 8, 18),
      new THREE_.MeshStandardMaterial({ color: 0x2c3a33, metalness: 0.5, roughness: 0.5 }));
    body.rotation.z = Math.PI / 2;
    const tail = new THREE_.Mesh(new THREE_.CylinderGeometry(0.16, 0.32, 4.2, 12),
      new THREE_.MeshStandardMaterial({ color: 0x263229, metalness: 0.5, roughness: 0.5 }));
    tail.rotation.z = Math.PI / 2; tail.position.set(-3.6, 0.2, 0);
    const fin = new THREE_.Mesh(new THREE_.BoxGeometry(0.5, 1.2, 0.1),
      new THREE_.MeshStandardMaterial({ color: 0x263229 }));
    fin.position.set(-5.6, 0.8, 0);
    const skidL = new THREE_.Mesh(new THREE_.BoxGeometry(3.2, 0.1, 0.1),
      new THREE_.MeshStandardMaterial({ color: 0x151b1f }));
    skidL.position.set(0, -1.25, 0.8);
    const skidR = skidL.clone(); skidR.position.z = -0.8;
    this.procHeli.add(body, tail, fin, skidL, skidR);

    this.mainRotor = new THREE_.Group();
    for (let i = 0; i < 2; i++) {
      const b = new THREE_.Mesh(new THREE_.BoxGeometry(9.2, 0.06, 0.34),
        new THREE_.MeshBasicMaterial({ color: 0x9fb3c4, transparent: true, opacity: 0.75 }));
      b.rotation.y = (i * Math.PI) / 2;
      this.mainRotor.add(b);
    }
    this.mainRotor.position.y = 1.25;
    this.tailRotor = new THREE_.Mesh(new THREE_.BoxGeometry(0.08, 1.4, 0.14),
      new THREE_.MeshBasicMaterial({ color: 0x9fb3c4, transparent: true, opacity: 0.8 }));
    this.tailRotor.position.set(-5.75, 0.9, 0.2);
    this.procHeli.add(this.mainRotor, this.tailRotor);
    h.add(this.procHeli);

    // 探照灯
    this.light = new THREE_.SpotLight(0xdff6ff, 60, 40, 0.4, 0.5, 1.2);
    this.light.position.set(0, -0.9, 0);
    this.light.target.position.set(0, -8, 4);
    h.add(this.light, this.light.target);

    h.position.set(0, 5.4, -4.2);
    this.heli = h;
    this.group.add(h);

    // 木乃伊
    this.hero = makeMummy();
    this.hero.position.set(0, 0, 6);
    this.group.add(this.hero);

    // 环形尘浪
    const N = 140, geo = new THREE_.BufferGeometry();
    geo.setAttribute('position', new THREE_.BufferAttribute(new Float32Array(N * 3), 3));
    this.dust = new THREE_.Points(geo, new THREE_.PointsMaterial({
      size: 0.22, color: 0xcbb89a, transparent: true, opacity: 0.55, depthWrite: false }));
    this.dustSeed = [];
    for (let i = 0; i < N; i++) this.dustSeed.push({ a: Math.random() * 6.28, r: 1 + Math.random() * 5, v: 1 + Math.random() * 2 });
    this.group.add(this.dust);

    this._buildCrate();
  }

  /* ---------------- 空投箱：占位体 + 开箱光效 ---------------- */
  _buildCrate() {
    const g = new THREE_.Group();
    g.position.set(3.4, 0, -0.6);
    g.rotation.y = -0.5;

    const box = new THREE_.Mesh(new THREE_.BoxGeometry(0.86, 0.5, 0.86),
      new THREE_.MeshStandardMaterial({ color: 0x2a3a44, metalness: 0.35, roughness: 0.62 }));
    box.position.y = 0.25;
    this.cratePlaceholder = box;
    g.add(box);

    /* 光柱：竖直渐变圆柱，开箱瞬间从箱体里升起 */
    const c = document.createElement('canvas');
    c.width = 8; c.height = 128;
    const cx = c.getContext('2d');
    const grd = cx.createLinearGradient(0, 128, 0, 0);
    grd.addColorStop(0, 'rgba(255,236,190,0.95)');
    grd.addColorStop(0.45, 'rgba(255,200,110,0.45)');
    grd.addColorStop(1, 'rgba(255,180,80,0)');
    cx.fillStyle = grd; cx.fillRect(0, 0, 8, 128);
    const tex = new THREE_.CanvasTexture(c);

    this.beam = new THREE_.Mesh(
      new THREE_.CylinderGeometry(0.42, 0.16, 1, 14, 1, true),
      new THREE_.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0,
        blending: THREE_.AdditiveBlending, depthWrite: false, side: THREE_.DoubleSide })
    );
    this.beam.position.y = 0.5;
    this.beam.visible = false;
    g.add(this.beam);

    /* 冲击环 */
    this.shock = new THREE_.Mesh(new THREE_.RingGeometry(0.3, 0.42, 36),
      new THREE_.MeshBasicMaterial({ color: 0xffd98a, transparent: true, opacity: 0,
        side: THREE_.DoubleSide, blending: THREE_.AdditiveBlending, depthWrite: false }));
    this.shock.rotation.x = -Math.PI / 2;
    this.shock.position.y = 0.04;
    g.add(this.shock);

    this.crateLight = new THREE_.PointLight(0xffd08a, 0, 9, 2);
    this.crateLight.position.set(0, 0.9, 0);
    g.add(this.crateLight);

    this.crate = g;
    this.group.add(g);
  }

  /* ---------------- 真模型热插拔（manifest 未登记就不发请求） ---------------- */
  _loadRealModels() {
    /* 懒加载：撤离页是最后一屏，没通关的玩家不该为这 2.3 MB 买单 */
    if (this._loading) return;
    this._loading = true;
    loadManifest().then((man) => {
      const heliPath = modelPath(man, 'prop', 'helicopter');
      if (heliPath) {
        loadModel(heliPath, 1, null, { keepScale: true, raw: true }).then((m) => {
          if (!m || !m.object || this._heliDone) return;
          this._heliDone = true;
          const model = m.object.clone(true);
          /* 模型原点在机身底部中心，抬到原程序化机体的高度 */
          model.position.set(0, -1.2, 0);
          /* 机头朝 -Z，绕 Y 转到侧前方，镜头里是 3/4 侧脸 */
          model.rotation.y = 2.5;
          this.heli.remove(this.procHeli);
          this.heli.add(model);
          this.heliModel = model;
          model.traverse((n) => {
            if (!this.rotorNode && /^rotor_/i.test(n.name || '')) this.rotorNode = n;
          });
        });
      }

      const cratePath = modelPath(man, 'prop', 'airdrop');
      if (cratePath) {
        loadModel(cratePath, 1, null, { keepScale: true, raw: true }).then((m) => {
          if (!m || !m.object || this._crateDone) return;
          this._crateDone = true;
          const model = m.object.clone(true);
          /* 原点在箱体底部中心：直接贴地 */
          model.position.set(0, 0, 0);
          if (this.cratePlaceholder) {
            this.crate.remove(this.cratePlaceholder);
            this.cratePlaceholder = null;
          }
          this.crate.add(model);
        });
      }
    });
  }

  onEnter() {
    if (!this._loading) this._loadRealModels();
    const cam = this.sm.camera, p = this.sm.portrait;
    cam.position.set(0, p ? 4.2 : 3.4, p ? 12 : 10);
    cam.lookAt(0, 3.2, -3);
    this.sm.scene.fog = null;
    this.t = 0; this.done = false; this.lift = 0;
    this.crateT = -1;
    this.hero.position.set(0, 0, 6);
    if (this.beam) { this.beam.visible = false; this.beam.material.opacity = 0; }
    if (this.shock) this.shock.material.opacity = 0;
    if (this.crateLight) this.crateLight.intensity = 0;
  }
  onResize() { this.onEnter(); }

  update(dt, t) {
    this.t += dt;
    /* 只读判定：页面里出现「撤离成功」即视为口令完成 */
    if (!this.done && /撤离成功/.test(document.body.innerText || '')) {
      this.done = true;
      if (this.crateT < 0) this.crateT = 0;      // 结算同时开箱
    }

    /* 旋翼：真模型的 rotor_1 优先，没有就用程序化桨叶 */
    if (this.rotorNode) this.rotorNode.rotation.y = t * 26;
    else this.mainRotor.rotation.y = t * 24;
    this.tailRotor.rotation.x = t * 30;

    if (this.done) {
      this.lift += dt;
      // 冲刺到停机坪 + 敬礼，随后直升机拉升
      const run = Math.min(1, this.lift / 1.2);
      this.hero.position.z = 6 - run * 8;
      this.hero.rotation.y = Math.PI;
      poseMummy(this.hero, run < 1 ? 'run' : 'salute', t);
      this.heli.position.y = 5.4 + Math.max(0, this.lift - 1.4) * 2.4;
    } else {
      this.hero.rotation.y = Math.PI;
      poseMummy(this.hero, 'idle', t);
      this.heli.position.y = 5.4 + Math.sin(t * 1.2) * 0.18;
    }
    this.light.target.position.x = Math.sin(t * 1.4) * 5;

    /* 开箱光效：0~0.35s 爆闪 + 光柱升起，0.35~1.6s 光柱拉高淡出，冲击环向外扩散 */
    if (this.crateT >= 0) {
      this.crateT += dt;
      const k = this.crateT;
      const rise = Math.min(1, k / 0.35);
      if (this.beam) {
        this.beam.visible = k < 1.6;
        this.beam.scale.set(0.4 + rise * 0.6, 0.6 + Math.min(1, k / 1.1) * 3.4, 1);
        this.beam.material.opacity = k < 0.35 ? 0.9 : Math.max(0, 0.9 * (1 - (k - 0.35) / 1.25));
        this.beam.position.y = 0.5 + this.beam.scale.y * 0.5;
        this.beam.rotation.y += dt * 1.6;
      }
      if (this.shock) {
        const s = 1 + k * 5.5;
        this.shock.scale.set(s, s, 1);
        this.shock.material.opacity = Math.max(0, 0.8 - k * 0.55);
      }
      if (this.crateLight) {
        this.crateLight.intensity = Math.max(0, 26 * Math.max(0, 1 - k / 1.1));
      }
      /* 箱体被光柱顶得轻轻浮起一点 */
      if (this.crate) this.crate.position.y = Math.min(0.25, Math.sin(Math.min(1, k / 0.5) * Math.PI / 2) * 0.25);
    }

    // 尘浪：绕停机坪向外扩散
    const arr = this.dust.geometry.attributes.position.array;
    for (let i = 0; i < this.dustSeed.length; i++) {
      const s = this.dustSeed[i];
      const r = s.r + ((t * s.v) % 6);
      arr[i * 3] = Math.cos(s.a + t * 0.4) * r;
      arr[i * 3 + 1] = 0.1 + (r - s.r) * 0.12;
      arr[i * 3 + 2] = -6 + Math.sin(s.a + t * 0.4) * r;
    }
    this.dust.geometry.attributes.position.needsUpdate = true;
  }
}
