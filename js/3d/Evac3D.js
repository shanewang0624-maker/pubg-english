/* ================================================================
 * Evac3D —— 3D 救援直升机撤离过场（只读）
 *  · 停机坪 + 战术直升机（主旋翼 / 尾桨旋转、探照灯扫射、地面环形尘浪）
 *  · 玩家在 2D 电台组句栏拼完口令后（页面出现「撤离成功」），木乃伊冲刺敬礼，直升机拉升
 * ================================================================ */
import { THREE_ } from './SceneManager.js';
import { makeMummy, poseMummy } from './MummyRig.js';

export default class Evac3D {
  constructor(sm) {
    this.sm = sm;
    this.group = new THREE_.Group();
    this.t = 0;
    this.done = false;
    this.lift = 0;
    this._build();
  }

  _build() {
    const floor = new THREE_.Mesh(new THREE_.CircleGeometry(14, 48),
      new THREE_.MeshStandardMaterial({ color: 0x101820, roughness: 0.85 }));
    floor.rotation.x = -Math.PI / 2;
    this.group.add(floor);

    // 停机坪 H 标记
    const ring = new THREE_.Mesh(new THREE_.RingGeometry(3.4, 3.7, 48),
      new THREE_.MeshBasicMaterial({ color: 0xf5b942, side: THREE_.DoubleSide }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.02;
    this.group.add(ring);

    this.group.add(new THREE_.AmbientLight(0x5a7080, 1.2));
    const key = new THREE_.DirectionalLight(0xffe2b0, 2.2);
    key.position.set(4, 10, 6);
    this.group.add(key);

    /* 直升机 */
    const h = new THREE_.Group();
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
    h.add(body, tail, fin, skidL, skidR);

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
    h.add(this.mainRotor, this.tailRotor);

    // 探照灯
    this.light = new THREE_.SpotLight(0xdff6ff, 60, 40, 0.4, 0.5, 1.2);
    this.light.position.set(0, -0.9, 0);
    this.light.target.position.set(0, -8, 4);
    h.add(this.light, this.light.target);

    h.position.set(0, 6.5, -6);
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
  }

  onEnter() {
    const cam = this.sm.camera, p = this.sm.portrait;
    cam.position.set(0, p ? 4.2 : 3.4, p ? 12 : 10);
    cam.lookAt(0, 3.2, -3);
    this.sm.scene.fog = null;
    this.t = 0; this.done = false; this.lift = 0;
    this.hero.position.set(0, 0, 6);
  }
  onResize() { this.onEnter(); }

  update(dt, t) {
    this.t += dt;
    /* 只读判定：页面里出现「撤离成功」即视为口令完成 */
    if (!this.done && /撤离成功/.test(document.body.innerText || '')) this.done = true;

    this.mainRotor.rotation.y = t * 24;
    this.tailRotor.rotation.x = t * 30;

    if (this.done) {
      this.lift += dt;
      // 冲刺到停机坪 + 敬礼，随后直升机拉升
      const run = Math.min(1, this.lift / 1.2);
      this.hero.position.z = 6 - run * 8;
      this.hero.rotation.y = Math.PI;
      poseMummy(this.hero, run < 1 ? 'run' : 'salute', t);
      this.heli.position.y = 6.5 + Math.max(0, this.lift - 1.4) * 2.4;
    } else {
      this.hero.rotation.y = Math.PI;
      poseMummy(this.hero, 'idle', t);
      this.heli.position.y = 6.5 + Math.sin(t * 1.2) * 0.18;
    }
    this.light.target.position.x = Math.sin(t * 1.4) * 5;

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
