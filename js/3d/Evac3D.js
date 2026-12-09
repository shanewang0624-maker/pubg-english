/* ================================================================
 * Evac3D —— 3D 救援直升机撤离过场（只读）
 *  v140：晴空暖砂岩停机坪（H 战术标线 + 警戒烟雾柱）
 *        · 直升机从远空伴旋翼下洗气流缓缓降落悬停，再拉升离场
 *        · 口令完成后木乃伊冲刺登机，镜头切低角度广角跟随拉升
 *        · 战术空投箱：真模型优先，兜底体带古铜护角与冰蓝灯条，开箱有金色光柱
 * ================================================================ */
import { THREE_ } from './SceneManager.js';
import { makeMummy, poseMummy } from './MummyRig.js';
import { loadManifest, modelPath, loadModel } from './ModelLoader.js';

const HELI_HOVER = 5.4;      // 悬停高度（机身底面离地）
const HELI_FAR = 20;         // 进场高度
const HELI_Z = 0.4;         // 悬停站位
const APPROACH = 4.6;        // 进场时长（秒）

export default class Evac3D {
  constructor(sm) {
    this.sm = sm;
    this.group = new THREE_.Group();
    this.t = 0;
    this.done = false;
    this.lift = 0;
    this.crateT = -1;
    this.heroOut = 0;
    this.camMix = 0;
    this._camPos = new THREE_.Vector3(0, 3.4, 10);
    this._camLook = new THREE_.Vector3(0, 3.2, -3);
    this._build();
  }

  /* ---------------- 材质与贴图 ---------------- */
  _cv(w, h) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h || w;
    return c;
  }

  /* 晴空：天顶蓝 → 浅蓝 → 地平线暖沙金 */
  _skyTex() {
    if (this._sky) return this._sky;
    const c = this._cv(16, 512);
    const g = c.getContext('2d');
    const grd = g.createLinearGradient(0, 0, 0, 512);
    grd.addColorStop(0, '#2f86e6');
    grd.addColorStop(0.40, '#6fb4ec');
    grd.addColorStop(0.66, '#9ed0e8');
    grd.addColorStop(0.86, '#ecd9b4');
    grd.addColorStop(1, '#f6e2ba');
    g.fillStyle = grd; g.fillRect(0, 0, 16, 512);
    const t = new THREE_.CanvasTexture(c);
    t.colorSpace = THREE_.SRGBColorSpace;
    this._sky = t;
    return t;
  }

  /* 停机坪：暖灰混凝土 + 大 H + 虚线环 + 警戒斜纹 + 编号，一张图搞定 */
  _padTex() {
    if (this._pad) return this._pad;
    const S = 1024, c = this._cv(S), g = c.getContext('2d');
    g.fillStyle = '#9c917d'; g.fillRect(0, 0, S, S);
    /* 混凝土颗粒 + 油渍 */
    for (let i = 0; i < 26000; i++) {
      const a = 0.03 + Math.random() * 0.09;
      g.fillStyle = Math.random() > 0.5 ? 'rgba(255,250,240,' + a + ')' : 'rgba(84,74,58,' + a + ')';
      g.fillRect(Math.random() * S, Math.random() * S, 2, 2);
    }
    for (let i = 0; i < 18; i++) {
      const x = Math.random() * S, y = Math.random() * S, r = 30 + Math.random() * 90;
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, 'rgba(40,36,30,0.16)');
      gr.addColorStop(1, 'rgba(40,36,30,0)');
      g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, 6.2832); g.fill();
    }
    const cx = S / 2, cy = S / 2;

    /* 虚线定位环 */
    g.save();
    g.translate(cx, cy);
    g.strokeStyle = 'rgba(246,240,222,0.9)';
    g.lineWidth = 14;
    g.setLineDash([46, 30]);
    g.beginPath(); g.arc(0, 0, S * 0.315, 0, 6.2832); g.stroke();
    g.setLineDash([]);
    g.restore();

    /* 大 H：两道竖 + 一道横，做成跑道白漆（带一点磨旧） */
    g.save();
    g.translate(cx, cy);
    g.fillStyle = 'rgba(255,252,244,0.97)';
    const bw = S * 0.068, bh = S * 0.275, gap = S * 0.105;
    g.fillRect(-gap - bw / 2, -bh / 2, bw, bh);
    g.fillRect(gap - bw / 2, -bh / 2, bw, bh);
    g.fillRect(-gap - bw / 2, -bw * 0.52, gap * 2 + bw, bw * 1.04);
    g.restore();

    /* 四角警戒斜纹 */
    g.save();
    g.globalAlpha = 0.85;
    for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      g.save();
      g.translate(cx + sx * S * 0.395, cy + sy * S * 0.395);
      g.beginPath();
      g.rect(-S * 0.075, -S * 0.045, S * 0.15, S * 0.09);
      g.clip();
      g.fillStyle = '#e8c33c';
      g.fillRect(-S * 0.075, -S * 0.045, S * 0.15, S * 0.09);
      g.fillStyle = '#2a2823';
      for (let x = -S * 0.09; x < S * 0.09; x += 26) g.fillRect(x, -S * 0.05, 13, S * 0.1);
      g.restore();
    }
    g.restore();

    /* 编号 */
    g.save();
    g.globalAlpha = 0.55;
    g.fillStyle = '#f4eedd';
    g.font = 'bold 54px "Arial Black", Arial, sans-serif';
    g.textAlign = 'center';
    g.fillText('LZ-04', cx, cy + S * 0.40);
    g.font = 'bold 26px Consolas, monospace';
    g.fillText('RESCUE PAD', cx, cy + S * 0.445);
    g.restore();

    const t = new THREE_.CanvasTexture(c);
    t.colorSpace = THREE_.SRGBColorSpace;
    t.anisotropy = 4;
    this._pad = t;
    return t;
  }

  /* 柔光烟雾 */
  _smokeTex() {
    if (this._smk) return this._smk;
    const c = this._cv(64), g = c.getContext('2d');
    const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(255,255,255,0.9)');
    gr.addColorStop(0.45, 'rgba(255,255,255,0.35)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    this._smk = new THREE_.CanvasTexture(c);
    return this._smk;
  }

  /* ---------------- 场景 ---------------- */
  _build() {
    this.skyTex = this._skyTex();

    /* 停机坪：圆形混凝土地坪 */
    const pad = new THREE_.Mesh(new THREE_.CircleGeometry(13, 56),
      new THREE_.MeshStandardMaterial({ map: this._padTex(), roughness: 0.94, metalness: 0.04 }));
    pad.rotation.x = -Math.PI / 2;
    this.group.add(pad);

    /* 外圈荒沙地：让坪外不发黑 */
    const sand = new THREE_.Mesh(new THREE_.CircleGeometry(60, 48),
      new THREE_.MeshStandardMaterial({ color: 0xb99f76, roughness: 1 }));
    sand.rotation.x = -Math.PI / 2; sand.position.y = -0.06;
    this.group.add(sand);

    /* 远景要塞剪影：几段矮墙，给地平线一点层次 */
    const wallMat = new THREE_.MeshStandardMaterial({ color: 0x9c8059, roughness: 1 });
    const berm = new THREE_.Mesh(new THREE_.BoxGeometry(220, 3.4, 6), wallMat);
    berm.position.set(0, 1.2, -58);
    this.group.add(berm);
    for (const [x, z, w, h] of [[-26, -62, 8, 7], [30, -66, 10, 9]]) {
      const t = new THREE_.Mesh(new THREE_.BoxGeometry(w, h, w), wallMat);
      t.position.set(x, h * 0.5, z);
      this.group.add(t);
    }

    /* 日间布光 */
    this.group.add(new THREE_.HemisphereLight(0xa6d6f7, 0xcaa273, 1.55));
    const sun = new THREE_.DirectionalLight(0xffeec8, 2.9);
    sun.position.set(8, 14, 6);
    sun.target.position.set(0, 0, -6);
    this.group.add(sun, sun.target);
    const rim = new THREE_.DirectionalLight(0x9ecdf0, 0.55);
    rim.position.set(-9, 7, -16);
    this.group.add(rim);
    /* 正面暖补：撤离页把 3D 压到 0.46，不补一层会整块发灰 */
    const fill = new THREE_.DirectionalLight(0xffd6a2, 0.75);
    fill.position.set(2, 5, 12);
    this.group.add(fill);

    this._buildHeli();
    this._buildHero();
    this._buildWash();
    this._buildSmoke();
    this._buildCrate();
  }

  _buildHeli() {
    const h = new THREE_.Group();

    /* 程序化兜底机体（真模型到了整体替换） */
    const proc = new THREE_.Group();
    const dark = new THREE_.MeshStandardMaterial({ color: 0x2c3a33, metalness: 0.5, roughness: 0.5 });
    const body = new THREE_.Mesh(new THREE_.CapsuleGeometry(1.0, 2.6, 8, 18), dark);
    body.rotation.z = Math.PI / 2;
    const nose = new THREE_.Mesh(new THREE_.SphereGeometry(1.0, 16, 12), dark);
    nose.scale.set(1.0, 0.9, 1.5); nose.position.set(2.6, 0.05, 0);
    const tail = new THREE_.Mesh(new THREE_.CylinderGeometry(0.16, 0.32, 4.2, 12), dark);
    tail.rotation.z = Math.PI / 2; tail.position.set(-3.6, 0.2, 0);
    const fin = new THREE_.Mesh(new THREE_.BoxGeometry(0.5, 1.2, 0.1), dark);
    fin.position.set(-5.6, 0.8, 0);
    const skidL = new THREE_.Mesh(new THREE_.BoxGeometry(3.2, 0.1, 0.1),
      new THREE_.MeshStandardMaterial({ color: 0x151b1f }));
    skidL.position.set(0, -1.25, 0.8);
    const skidR = skidL.clone(); skidR.position.z = -0.8;
    proc.add(body, nose, tail, fin, skidL, skidR);

    /* 座舱玻璃 */
    const glass = new THREE_.Mesh(new THREE_.SphereGeometry(0.92, 16, 12),
      new THREE_.MeshStandardMaterial({ color: 0x21343c, metalness: 0.9, roughness: 0.16,
        transparent: true, opacity: 0.72 }));
    glass.scale.set(1.0, 0.85, 1.3); glass.position.set(2.7, 0.16, 0);
    proc.add(glass);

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
    proc.add(this.mainRotor, this.tailRotor);

    /* 旋翼虚影盘：转起来时的一圈淡影，真模型也共用 */
    const discTex = new THREE_.CanvasTexture(this._rotorDisc());
    this.rotorDisc = new THREE_.Mesh(new THREE_.CircleGeometry(4.7, 40),
      new THREE_.MeshBasicMaterial({ map: discTex, transparent: true, opacity: 0.22,
        depthWrite: false, side: THREE_.DoubleSide }));
    this.rotorDisc.rotation.x = -Math.PI / 2;
    this.rotorDisc.position.y = 1.27;

    /* 探照灯 */
    this.light = new THREE_.SpotLight(0xdff6ff, 55, 42, 0.42, 0.55, 1.1);
    this.light.position.set(0, -0.9, 0);
    this.light.target.position.set(0, -7, 3);
    h.add(this.light, this.light.target);

    this.procHeli = proc;
    h.add(proc, this.rotorDisc);
    h.position.set(0, HELI_FAR, -52);
    h.rotation.y = 0.35;
    this.heli = h;
    this.group.add(h);
  }

  _rotorDisc() {
    const c = this._cv(256), g = c.getContext('2d');
    const gr = g.createRadialGradient(128, 128, 10, 128, 128, 126);
    gr.addColorStop(0, 'rgba(200,230,255,0.10)');
    gr.addColorStop(0.55, 'rgba(190,225,255,0.16)');
    gr.addColorStop(0.88, 'rgba(220,240,255,0.30)');
    gr.addColorStop(1, 'rgba(200,230,255,0)');
    g.fillStyle = gr; g.beginPath(); g.arc(128, 128, 126, 0, 6.2832); g.fill();
    return c;
  }

  _buildHero() {
    this.hero = makeMummy();
    this.hero.position.set(-3.0, 0, 5.6);
    this.group.add(this.hero);
  }

  /* 下洗气流：贴地往外扫的沙尘环 */
  _buildWash() {
    const N = 160, geo = new THREE_.BufferGeometry();
    geo.setAttribute('position', new THREE_.BufferAttribute(new Float32Array(N * 3), 3));
    const mat = new THREE_.PointsMaterial({
      size: 0.30, map: this._smokeTex(), color: 0xd8c39a,
      transparent: true, opacity: 0.6, depthWrite: false, sizeAttenuation: true });
    this.wash = new THREE_.Points(geo, mat);
    this.washSeed = [];
    for (let i = 0; i < N; i++) {
      this.washSeed.push({ a: Math.random() * 6.28, r: 0.6 + Math.random() * 7,
        v: 0.8 + Math.random() * 2.4, y: Math.random() * 0.4 });
    }
    this.group.add(this.wash);
  }

  /* 警戒烟雾柱：停机坪两角各一柱，缓慢升起 */
  _buildSmoke() {
    const per = 52;
    this.smokeCols = [];
    for (const [x, z] of [[-5.4, 0.8], [5.4, -0.2]]) {
      const N = per, geo = new THREE_.BufferGeometry();
      geo.setAttribute('position', new THREE_.BufferAttribute(new Float32Array(N * 3), 3));
      const pts = new THREE_.Points(geo, new THREE_.PointsMaterial({
        size: 1.15, map: this._smokeTex(), color: 0xd9b25e,
        transparent: true, opacity: 0.34, depthWrite: false }));
      const seed = [];
      for (let i = 0; i < N; i++) {
        seed.push({ t: i / N, a: Math.random() * 6.28, r: 0.2 + Math.random() * 0.5 });
      }
      this.group.add(pts);
      this.smokeCols.push({ pts, seed, x, z });
    }
    /* 柱底的橙色警示灯 */
    this.flareLights = [];
    for (const [x, z] of [[-5.4, 0.8], [5.4, -0.2]]) {
      const l = new THREE_.PointLight(0xff9a3c, 14, 7, 2);
      l.position.set(x, 0.5, z);
      this.group.add(l);
      this.flareLights.push(l);
      const stick = new THREE_.Mesh(new THREE_.CylinderGeometry(0.05, 0.06, 0.5, 8),
        new THREE_.MeshStandardMaterial({ color: 0x4a453c }));
      stick.position.set(x, 0.25, z);
      this.group.add(stick);
    }
  }

  /* ---------------- 空投箱 ---------------- */
  _crateTex() {
    if (this._ctex) return this._ctex;
    const S = 512, c = this._cv(S), g = c.getContext('2d');
    g.fillStyle = '#3d4a44'; g.fillRect(0, 0, S, S);
    /* 面板分割线 + 铆钉 */
    g.strokeStyle = 'rgba(20,24,22,0.55)'; g.lineWidth = 5;
    for (let i = 1; i < 4; i++) {
      g.beginPath(); g.moveTo((i * S) / 4, 0); g.lineTo((i * S) / 4, S); g.stroke();
    }
    for (let x = 0; x < S; x += S / 4) {
      for (let y = 16; y < S; y += 44) {
        g.fillStyle = 'rgba(196,204,198,0.35)';
        g.beginPath(); g.arc(x + 14, y, 3.2, 0, 6.2832); g.fill();
      }
    }
    /* 做旧 */
    for (let i = 0; i < 60; i++) {
      const x = Math.random() * S, y = Math.random() * S, r = 6 + Math.random() * 30;
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, 'rgba(126,86,44,0.28)');
      gr.addColorStop(1, 'rgba(126,86,44,0)');
      g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, 6.2832); g.fill();
    }
    /* 喷字 */
    g.save();
    g.globalAlpha = 0.8;
    g.fillStyle = '#e7e2d2';
    g.font = 'bold 58px "Arial Black", Arial, sans-serif';
    g.fillText('SUPPLY', 26, 120);
    g.font = 'bold 30px Consolas, monospace';
    g.fillText('AIR DROP · 7.62', 28, 162);
    g.globalAlpha = 0.45;
    g.strokeStyle = '#e7e2d2'; g.lineWidth = 3;
    g.strokeRect(22, 60, 250, 130);
    g.restore();
    const t = new THREE_.CanvasTexture(c);
    t.colorSpace = THREE_.SRGBColorSpace;
    this._ctex = t;
    return t;
  }

  _buildCrate() {
    const g = new THREE_.Group();
    g.position.set(4.3, 0, 2.2);
    g.rotation.y = -0.72;
    /* 程序化箱体单独成组：真模型到位时整组撤掉，光柱 / 灯 / 冲击环留着 */
    const proc = new THREE_.Group();
    g.add(proc);
    this.crateProc = proc;

    /* 箱体 */
    const bodyMat = new THREE_.MeshStandardMaterial({
      map: this._crateTex(), color: 0xc8cfc6, metalness: 0.42, roughness: 0.62 });
    const body = new THREE_.Mesh(new THREE_.BoxGeometry(0.86, 0.46, 0.86), bodyMat);
    body.position.y = 0.23;
    proc.add(body);

    /* 古铜护角：四根竖角条 + 上下压边 */
    const bronze = new THREE_.MeshStandardMaterial({ color: 0x8c6a3a, metalness: 0.85, roughness: 0.38 });
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const post = new THREE_.Mesh(new THREE_.BoxGeometry(0.05, 0.48, 0.05), bronze);
        post.position.set(sx * 0.415, 0.24, sz * 0.415);
        proc.add(post);
        const cap = new THREE_.Mesh(new THREE_.BoxGeometry(0.09, 0.035, 0.09), bronze);
        cap.position.set(sx * 0.405, 0.462, sz * 0.405);
        proc.add(cap);
      }
    }
    const bandT = new THREE_.Mesh(new THREE_.BoxGeometry(0.90, 0.022, 0.90), bronze);
    bandT.position.y = 0.452;
    proc.add(bandT);

    /* 冰蓝灯条：正面 + 两侧，开箱时整条亮起来 */
    this.stripMat = new THREE_.MeshStandardMaterial({
      color: 0x14303c, emissive: 0x5fd6ff, emissiveIntensity: 0.7, roughness: 0.4, metalness: 0.2 });
    for (const [x, y, z, w, d, ry] of [
      [0, 0.34, 0.435, 0.62, 0.02, 0],
      [0.435, 0.34, 0, 0.02, 0.62, 0],
      [-0.435, 0.34, 0, 0.02, 0.62, 0]]) {
      const s = new THREE_.Mesh(new THREE_.BoxGeometry(w, 0.03, d), this.stripMat);
      s.position.set(x, y, z);
      proc.add(s);
    }

    /* 箱盖：两片对开，开箱时绕后沿翻起 */
    this.lidL = new THREE_.Group();
    this.lidR = new THREE_.Group();
    const lidMat = new THREE_.MeshStandardMaterial({
      map: this._crateTex(), color: 0xd4dad2, metalness: 0.45, roughness: 0.58 });
    for (const [grp, sx] of [[this.lidL, -1], [this.lidR, 1]]) {
      grp.position.set(sx * 0.215, 0.462, 0);
      const half = new THREE_.Mesh(new THREE_.BoxGeometry(0.425, 0.035, 0.86), lidMat);
      half.position.set(-sx * 0.2125, 0, 0);
      grp.add(half);
      const hinge = new THREE_.Mesh(new THREE_.BoxGeometry(0.04, 0.05, 0.86), bronze);
      hinge.position.set(0, 0.005, 0);
      grp.add(hinge);
      proc.add(grp);
    }

    /* 光柱 + 冲击环 + 点光（沿用旧逻辑） */
    const c = this._cv(8, 128);
    const cx = c.getContext('2d');
    const grd = cx.createLinearGradient(0, 128, 0, 0);
    grd.addColorStop(0, 'rgba(255,236,190,0.95)');
    grd.addColorStop(0.45, 'rgba(255,200,110,0.45)');
    grd.addColorStop(1, 'rgba(255,180,80,0)');
    cx.fillStyle = grd; cx.fillRect(0, 0, 8, 128);
    const tex = new THREE_.CanvasTexture(c);

    this.beam = new THREE_.Mesh(
      new THREE_.CylinderGeometry(0.42, 0.16, 1, 16, 1, true),
      new THREE_.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0,
        blending: THREE_.AdditiveBlending, depthWrite: false, side: THREE_.DoubleSide })
    );
    this.beam.position.y = 0.5;
    this.beam.visible = false;
    g.add(this.beam);

    this.shock = new THREE_.Mesh(new THREE_.RingGeometry(0.3, 0.42, 40),
      new THREE_.MeshBasicMaterial({ color: 0xffd98a, transparent: true, opacity: 0,
        side: THREE_.DoubleSide, blending: THREE_.AdditiveBlending, depthWrite: false }));
    this.shock.rotation.x = -Math.PI / 2;
    this.shock.position.y = 0.04;
    g.add(this.shock);

    this.crateLight = new THREE_.PointLight(0xffd08a, 0, 9, 2);
    this.crateLight.position.set(0, 0.9, 0);
    g.add(this.crateLight);
    const key = new THREE_.PointLight(0xffe0b0, 9, 5, 2);
    key.position.set(0.8, 1.6, 1.2);
    g.add(key);

    this.crate = g;
    this.group.add(g);
  }

  /* ---------------- 真模型热插拔（manifest 未登记就不发请求） ---------------- */
  _loadRealModels() {
    if (this._loading) return;
    this._loading = true;
    loadManifest().then((man) => {
      const heliPath = modelPath(man, 'prop', 'helicopter');
      if (heliPath) {
        loadModel(heliPath, 1, null, { keepScale: true, raw: true }).then((m) => {
          if (!m || !m.object || this._heliDone) return;
          this._heliDone = true;
          const model = m.object.clone(true);
          model.position.set(0, -1.15, 0);   // 原点在机底中心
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
          model.position.set(0, 0, 0);
          /* 真模型整箱替换掉程序化箱体（光柱 / 灯 / 冲击环保留） */
          if (this.crateProc) this.crate.remove(this.crateProc);
          this.crate.add(model);
          this.crateBody = model;
        });
      }
    });
  }

  /* ---------------- 生命周期 ---------------- */
  onEnter() {
    if (!this._loading) this._loadRealModels();
    const p = this.sm.portrait;
    this.baseFov = this.sm.baseFov || (p ? 62 : 44);
    this.portrait = p;
    this.t = 0; this.done = false; this.lift = 0;
    this.crateT = -1; this.heroOut = 0; this.camMix = 0;

    this._camPos.set(0, p ? 6.6 : 5.6, p ? 17 : 15);
    this._camLook.set(0, 2.4, -1);
    this.sm.camera.position.copy(this._camPos);
    this.sm.camera.lookAt(this._camLook);

    this.sm.scene.fog = this._fog || (this._fog = new THREE_.FogExp2(0xdcc79e, 0.0075));
    this.sm.scene.background = this.skyTex;
    try {
      this._exp0 = this.sm.renderer.toneMappingExposure;
      this.sm.renderer.toneMappingExposure = 1.34;
    } catch (e) { /* 忽略 */ }

    /* 直升机从远空进场 */
    this.heli.position.set(0, HELI_FAR, -52);
    this.heli.rotation.set(0.10, 0.55, 0);
    this.approached = 0;

    this.hero.position.set(this.portrait ? -1.7 : -3.4, 0, 5.6);
    this.hero.visible = true;
    this.hero.scale.setScalar(1);
    this.hero.rotation.y = Math.PI;

    if (this.beam) { this.beam.visible = false; this.beam.material.opacity = 0; }
    if (this.shock) this.shock.material.opacity = 0;
    if (this.crateLight) this.crateLight.intensity = 0;
    if (this.lidL) this.lidL.rotation.z = 0;
    if (this.lidR) this.lidR.rotation.z = 0;
    if (this.crate) this.crate.position.y = 0;
  }
  onResize() { this.onEnter(); }

  onExit() {
    this.sm.scene.background = null;
    try {
      if (this._exp0 != null) this.sm.renderer.toneMappingExposure = this._exp0;
    } catch (e) { /* 忽略 */ }
    const cam = this.sm.camera;
    cam.fov = this.baseFov || this.sm.baseFov || (this.sm.portrait ? 62 : 44);
    cam.updateProjectionMatrix();
  }

  /* ---------------- 每帧 ---------------- */
  update(dt, t) {
    this.t += dt;
    const cam = this.sm.camera;
    const tt = this.t;

    /* 只读判定：页面里出现「撤离成功」即视为口令完成。
       但要等直升机落定（approach 走满）再放行，否则一进页面就直接起飞，
       玩家永远看不到降落悬停那一段 */
    if (!this._cue && /撤离成功/.test(document.body.innerText || '')) this._cue = true;
    if (this._cue && this.approached >= 1 && !this.done) {
      this.done = true;
      if (this.crateT < 0) this.crateT = 0;
    }

    /* --- 进场：远空 → 悬停（4.6s，缓出） --- */
    if (this.approached < 1) {
      this.approached = Math.min(1, this.approached + dt / APPROACH);
      const k = 1 - Math.pow(1 - this.approached, 3);      // easeOutCubic
      this.heli.position.y = HELI_FAR + (HELI_HOVER - HELI_FAR) * k;
      this.heli.position.z = -52 + (HELI_Z + 52) * k;
      this.heli.rotation.x = 0.10 * (1 - k);
      this.heli.rotation.y = 0.55 + (0.32 - 0.55) * k;
    } else if (!this.done) {
      this.heli.position.y = HELI_HOVER + Math.sin(tt * 1.15) * 0.16;
      this.heli.rotation.x = 0.03 + Math.sin(tt * 0.9) * 0.012;
    }

    /* 旋翼：真模型 rotor_1 优先，没有就用程序化桨叶 */
    if (this.rotorNode) this.rotorNode.rotation.y = t * 26;
    else this.mainRotor.rotation.y = t * 24;
    this.tailRotor.rotation.x = t * 30;
    if (this.rotorDisc) {
      this.rotorDisc.position.copy(this.heli.position).add(new THREE_.Vector3(0, 1.27, 0));
      this.rotorDisc.material.opacity = 0.16 + Math.min(0.16, this.approached * 0.16);
    }
    this.light.target.position.x = Math.sin(t * 1.4) * 5;

    /* --- 完成：木乃伊冲刺 → 登机，直升机拉升 --- */
    if (this.done) {
      this.lift += dt;
      const run = Math.min(1, this.lift / 1.3);
      this.hero.position.z = 5.6 - run * 4.2;
      this.hero.position.x = (this.portrait ? -1.7 : -3.4) + run * 1.6;
      this.hero.rotation.y = Math.PI;
      if (run < 1) poseMummy(this.hero, 'run', t);
      else poseMummy(this.hero, 'salute', t);
      /* 登机：跑到机舱下方后缩小隐去 */
      if (this.lift > 2.1) {
        this.heroOut = Math.min(1, (this.lift - 2.1) / 0.5);
        this.hero.scale.setScalar(1 - this.heroOut * 0.75);
        if (this.heroOut >= 1) this.hero.visible = false;
      }
      /* 拉升：先抬头再爬升 */
      const cl = Math.max(0, this.lift - 2.4);
      this.heli.position.y = HELI_HOVER + cl * 2.9;
      this.heli.position.z = HELI_Z - cl * 2.2;
      this.heli.rotation.x = 0.03 - Math.min(0.26, cl * 0.16);   // 机头抬起
    } else {
      this.hero.rotation.y = Math.PI;
      poseMummy(this.hero, 'idle', t);
    }

    /* --- 镜头：口令完成后切低角度广角 --- */
    const wantMix = this.done && this.lift > 1.5 ? 1 : 0;
    this.camMix += (wantMix - this.camMix) * Math.min(1, dt * 2.2);
    const p = this.portrait;
    const loPos = new THREE_.Vector3(0.8, p ? 1.8 : 1.3, p ? 10.4 : 8.4);
    const hiPos = new THREE_.Vector3(0, p ? 6.6 : 5.6, p ? 17 : 15);
    this._camPos.lerpVectors(hiPos, loPos, this.camMix);
    this._camPos.x += Math.sin(tt * 0.5) * 0.05 * (1 - this.camMix);
    cam.position.lerp(this._camPos, Math.min(1, dt * 3.4));

    const loLook = new THREE_.Vector3(0, 8.4, -10);
    const hiLook = new THREE_.Vector3(0, 2.4, -1);
    this._camLook.lerpVectors(hiLook, loLook, this.camMix);
    cam.lookAt(this._camLook);

    /* 广角：低机位时 FOV 推开 14%，把整机收进画幅 */
    const wantFov = this.baseFov * (1 + 0.14 * this.camMix);
    if (Math.abs(cam.fov - wantFov) > 0.05) {
      cam.fov += (wantFov - cam.fov) * Math.min(1, dt * 3);
      cam.updateProjectionMatrix();
    }

    /* --- 空投箱开箱 --- */
    if (this.crateT >= 0) {
      this.crateT += dt;
      const k = this.crateT;
      const rise = Math.min(1, k / 0.35);
      /* 箱盖翻开 */
      if (this.lidL) this.lidL.rotation.z = -Math.min(1, k / 0.45) * 1.9;
      if (this.lidR) this.lidR.rotation.z = Math.min(1, k / 0.45) * 1.9;
      if (this.stripMat) this.stripMat.emissiveIntensity = 0.7 + Math.max(0, 2.4 * (1 - k / 1.1));

      if (this.beam) {
        this.beam.visible = k < 1.8;
        this.beam.scale.set(0.4 + rise * 0.6, 0.6 + Math.min(1, k / 1.2) * 3.6, 1);
        this.beam.material.opacity = k < 0.35 ? 0.92 : Math.max(0, 0.92 * (1 - (k - 0.35) / 1.45));
        this.beam.position.y = 0.5 + this.beam.scale.y * 0.5;
        this.beam.rotation.y += dt * 1.6;
      }
      if (this.shock) {
        const s = 1 + k * 5.5;
        this.shock.scale.set(s, s, 1);
        this.shock.material.opacity = Math.max(0, 0.8 - k * 0.55);
      }
      if (this.crateLight) this.crateLight.intensity = Math.max(0, 30 * Math.max(0, 1 - k / 1.1));
    }

    /* --- 下洗气流：越接近地面越猛 --- */
    const hover = Math.max(0, 1 - Math.abs(this.heli.position.y - HELI_HOVER) / 12);
    const arr = this.wash.geometry.attributes.position.array;
    for (let i = 0; i < this.washSeed.length; i++) {
      const s = this.washSeed[i];
      const r = (s.r + ((t * s.v * (0.4 + hover)) % 8.5)) * (1 - this.camMix * 0.2);
      arr[i * 3] = Math.cos(s.a + t * 0.5) * r;
      arr[i * 3 + 1] = 0.08 + (r - s.r) * 0.10 + s.y;
      arr[i * 3 + 2] = this.heli.position.z + 2 + Math.sin(s.a + t * 0.5) * r * 0.8;
    }
    this.wash.geometry.attributes.position.needsUpdate = true;
    this.wash.material.opacity = 0.18 + hover * 0.5;

    /* --- 烟雾柱：匀速上升 + 侧向飘散 --- */
    for (const col of this.smokeCols) {
      const pa = col.pts.geometry.attributes.position.array;
      for (let i = 0; i < col.seed.length; i++) {
        const s = col.seed[i];
        const h = ((t * 0.16 + s.t) % 1);         // 0~1 循环
        pa[i * 3] = col.x + Math.sin(h * 5 + s.a) * (0.3 + h * 1.4);
        pa[i * 3 + 1] = 0.4 + h * 7.5;
        pa[i * 3 + 2] = col.z + Math.cos(h * 4 + s.a) * (0.3 + h * 1.2);
      }
      col.pts.geometry.attributes.position.needsUpdate = true;
    }
    const flick = 0.75 + Math.abs(Math.sin(t * 3.1)) * 0.35;
    for (const l of this.flareLights) l.intensity = 14 * flick;
  }
}
