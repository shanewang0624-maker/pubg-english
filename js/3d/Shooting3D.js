/* ================================================================
 * Shooting3D —— 3D 战术靶场（只读对接现有 Shooting / Gunfight 判定）
 * v137：多层景深掩体 + 空气尘埃 + 三维巡航靶机 + 武器惯性摆动 + 开镜推拉
 *   · 近景沙袋 / 中景集装箱 / 远景楼体，三层视差把「2D 贴图」感打掉
 *   · 靶机在世界空间里做 X/Y/Z 三轴巡航，深度变化靠缩放补偿，点击判定不错位
 *   · 开火：枪口火光 + 瞬态点光 + 后坐上跳 + 曳光弹道（Raycaster 命中点）
 * 数据全部来自 window.__getShooting()（scopeStage 或 gunfight 实例），只读不改。
 * ================================================================ */
import { THREE_, bus } from './SceneManager.js';
import { Board } from './Board.js';
import { makeWeapon } from './WeaponFactory3D.js';
import { loadManifest, loadModel, modelPath } from './ModelLoader.js';

const THEMES = {
  metro:   { fog: 0x0b1218, wall: 0x141c24, accent: 0x6fe3ff, warm: 0xffcf8a },
  camp:    { fog: 0x0e1410, wall: 0x1a241a, accent: 0x9be28a, warm: 0xffe0a6 },
  highway: { fog: 0x1c120a, wall: 0x241a12, accent: 0xf5b942, warm: 0xffb35e }
};

const DUST_N = 170;
/* 靶机：视距 8.0~9.8 m（拉近才有压迫感），模型再放大到 2.8 倍；
   屏幕尺寸仍按 depth/12.6 补偿，点击热区与视觉大小不会脱钩 */
const DRONE_SCALE = 2.8;
const DRONE_D0 = 8.2;         // 最近一架
const DRONE_STEP = 0.7;       // 三档前后错落
const DRONE_WOBBLE = 0.25;    // 巡航时的前后推拉
const DRONE_REF_DEPTH = 12.6; // 缩放补偿的基准景深
/* 场地地面压低 3.2 m：2D 靶标在屏幕下半屏时，固定景深换算出来会低于 y=0，
   地板抬高就会把靶机吃掉（实测一架无人机掉到 y=-0.8 看不见） */
const GROUND_Y = -3.2;
const CHUNK_N = 14;

export default class Shooting3D {
  constructor(sm) {
    this.sm = sm;
    this.group = new THREE_.Group();
    this.coverGroup = new THREE_.Group();   // 只对掩体做射线，避免打中尘埃/灯
    this.theme = THEMES.metro;
    this.drones = [];
    this.seen = {};
    this.tracers = [];
    this.chunks = [];
    this.st = null;
    this.sway = 0;
    this.aimK = 0;
    this.aimTarget = 0;
    this.recoil = 0;
    this.flashT = 0;
    this.shotLatch = false;
    this._lastSync = 0;
    this._tmp = new THREE_.Object3D();
    this._build();
  }

  /* ---------------- 场景搭建 ---------------- */
  _build() {
    const th = this.theme;
    this.fog = new THREE_.FogExp2(th.fog, 0.016);

    /* 地面：带网格贴图，透视收缩给纵深一个硬参照 */
    this.floorTex = this._gridTex();
    const floor = new THREE_.Mesh(new THREE_.PlaneGeometry(70, 150),
      new THREE_.MeshStandardMaterial({ color: 0x33404e, roughness: 0.9, metalness: 0.06,
        map: this.floorTex }));
    floor.rotation.x = -Math.PI / 2; floor.position.set(0, GROUND_Y, -46);
    this.group.add(floor);

    this.wallMat = new THREE_.MeshStandardMaterial({ color: th.wall, roughness: 0.82, metalness: 0.22 });
    this.accentMat = new THREE_.MeshBasicMaterial({ color: th.accent, transparent: true, opacity: 0.75 });

    const sky = new THREE_.Mesh(new THREE_.PlaneGeometry(260, 120),
      new THREE_.MeshBasicMaterial({ map: this._skyTex(), fog: false, depthWrite: false }));
    sky.position.set(0, GROUND_Y + 34, -120);
    sky.renderOrder = -1;
    this.group.add(sky);

    this.group.add(this.coverGroup);
    this._buildCover();
    this._buildDust();

    /* 警戒线：贴地光带 */
    this.lineMat = new THREE_.MeshBasicMaterial({ color: th.accent, transparent: true, opacity: 0.6 });
    const line = new THREE_.Mesh(new THREE_.PlaneGeometry(44, 0.1), this.lineMat);
    line.rotation.x = -Math.PI / 2; line.position.set(0, 0.03, -5.5);
    this.group.add(line);

    /* 灯光：主探照灯 + 环境光 + 两盏冷暖轮廓光 */
    this.spot = new THREE_.SpotLight(0xcfefff, 210, 90, 0.66, 0.55, 1.1);
    this.spot.position.set(0, 14, 8);
    this.spot.target.position.set(0, 0, -8);
    this.group.add(this.spot, this.spot.target);
    this.group.add(new THREE_.AmbientLight(0x6a8ba5, 1.7));
    /* 半球光：给地面一点来自「夜空反射」的亮度，纯环境光会把体积感压平 */
    this.group.add(new THREE_.HemisphereLight(0x5b7f96, 0x101822, 1.5));
    const rimA = new THREE_.PointLight(0xffb070, 70, 42, 2);
    rimA.position.set(-10, 4.5, -16);
    const rimB = new THREE_.PointLight(0x6fd2ff, 80, 48, 2);
    rimB.position.set(11, 5.5, -28);
    this.group.add(rimA, rimB);

    /* 第一人称枪（先用程序化占位体，真模型异步顶替） */
    this.gun = makeWeapon(window.__gunSkin ? window.__gunSkin() : '');
    this.gun.scale.setScalar(0.58);
    this.gun.visible = false;
    this.group.add(this.gun);

    this.gunLight = new THREE_.PointLight(0xffd7a8, 30, 3.6, 2);
    this.group.add(this.gunLight);

    /* 枪口火光：一张径向渐变片，开火时亮 60ms */
    this.muzzle = new THREE_.Mesh(new THREE_.PlaneGeometry(0.5, 0.5),
      new THREE_.MeshBasicMaterial({ map: this._glowTex(), transparent: true, depthWrite: false,
        blending: THREE_.AdditiveBlending, opacity: 0, color: 0xfff0c0 }));
    this.muzzle.visible = false;
    this.group.add(this.muzzle);
    this.flashLight = new THREE_.PointLight(0xffdf9a, 0, 9, 2);
    this.group.add(this.flashLight);

    loadManifest().then((man) => {
      const id = (window.__gunSkin && window.__gunSkin()) || '';
      const path = modelPath(man, 'weapon', id || 'gun_default');
      if (!path) return;
      loadModel(path, 1, null, { keepScale: true, raw: true }).then((m) => {
        if (!m || !m.object) return;
        if (this.gun.parent) this.group.remove(this.gun);
        /* ModelLoader 有缓存：大厅和开镜拿的是同一个 object，直接 add 会把大厅那把
           从手骨骼上抢走，所以这里克隆一份 */
        const g2 = m.object.clone(true);
        g2.scale.setScalar(1);      // 模型已归一化到 0.95 m，不再缩放
        g2.visible = false;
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

    /* 靶机池 */
    for (let i = 0; i < 6; i++) this.drones.push(this._makeDrone());

    loadManifest().then((man) => {
      const path = modelPath(man, 'prop', 'drone');
      if (!path) return;
      loadModel(path, 1, null, { keepScale: true, raw: true }).then((m) => {
        if (!m || !m.object) return;
        this.droneProto = m.object;
        this.drones.forEach((d) => this._applyRealDrone(d));
      });
    });

    /* 曳光弹池 */
    for (let i = 0; i < 6; i++) {
      const t = new THREE_.Mesh(new THREE_.CylinderGeometry(0.009, 0.018, 1, 6),
        new THREE_.MeshBasicMaterial({ color: 0xffe08a, transparent: true, opacity: 0.9,
          blending: THREE_.AdditiveBlending, depthWrite: false }));
      t.visible = false;
      this.group.add(t);
      this.tracers.push({ mesh: t, life: 0, total: 0.14 });
    }

    /* 火花 */
    const N = 60, geo = new THREE_.BufferGeometry();
    geo.setAttribute('position', new THREE_.BufferAttribute(new Float32Array(N * 3), 3));
    this.sparks = new THREE_.Points(geo, new THREE_.PointsMaterial({
      size: 0.09, color: 0xffc94a, transparent: true, opacity: 0.95,
      blending: THREE_.AdditiveBlending, depthWrite: false }));
    this.sparkVel = [];
    for (let i = 0; i < N; i++) this.sparkVel.push(new THREE_.Vector3());
    this.sparkLife = 0;
    this.group.add(this.sparks);

    /* 坠落残骸碎块 */
    this.chunkMesh = new THREE_.InstancedMesh(
      new THREE_.BoxGeometry(0.16, 0.1, 0.2),
      new THREE_.MeshStandardMaterial({ color: 0x39434c, roughness: 0.7, metalness: 0.45 }),
      CHUNK_N
    );
    this.chunkMesh.instanceMatrix.setUsage(THREE_.DynamicDrawUsage);
    this.chunkMesh.frustumCulled = false;
    this.chunkMesh.visible = false;
    this.group.add(this.chunkMesh);
    for (let i = 0; i < CHUNK_N; i++) {
      this.chunks.push({ p: new THREE_.Vector3(), v: new THREE_.Vector3(),
        q: new THREE_.Quaternion(), w: new THREE_.Vector3(), life: 0 });
    }
  }

  _gridTex() {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    g.fillStyle = '#182029'; g.fillRect(0, 0, 128, 128);
    g.strokeStyle = 'rgba(120,200,235,0.16)'; g.lineWidth = 2;
    g.strokeRect(0, 0, 128, 128);
    g.strokeStyle = 'rgba(120,200,235,0.07)'; g.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      g.beginPath(); g.moveTo(0, i * 32); g.lineTo(128, i * 32); g.stroke();
      g.beginPath(); g.moveTo(i * 32, 0); g.lineTo(i * 32, 128); g.stroke();
    }
    const t = new THREE_.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE_.RepeatWrapping;
    t.repeat.set(18, 40);
    t.colorSpace = THREE_.SRGBColorSpace;
    return t;
  }

  _glowTex() {
    if (this._glow) return this._glow;
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, 'rgba(255,255,235,1)');
    grd.addColorStop(0.32, 'rgba(255,214,120,0.72)');
    grd.addColorStop(1, 'rgba(255,150,40,0)');
    g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
    this._glow = new THREE_.CanvasTexture(c);
    return this._glow;
  }

  /* 夜空幕布：纯黑画布会让「远景」看起来像空洞，加一层地平线泛光 */
  _skyTex() {
    if (this._sky) return this._sky;
    const c = document.createElement('canvas');
    c.width = 8; c.height = 256;
    const g = c.getContext('2d');
    const grd = g.createLinearGradient(0, 0, 0, 256);
    grd.addColorStop(0, '#060a11');
    grd.addColorStop(0.5, '#0d1b28');
    grd.addColorStop(0.78, '#1b3247');
    grd.addColorStop(1, '#34526d');
    g.fillStyle = grd; g.fillRect(0, 0, 8, 256);
    this._sky = new THREE_.CanvasTexture(c);
    this._sky.colorSpace = THREE_.SRGBColorSpace;
    return this._sky;
  }

  /* 旋翼残影贴图：中心透、外圈一圈柔和亮环，叠成「转起来的虚影」 */
  _rotorGlowTex() {
    if (this._rotorTex) return this._rotorTex;
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    const grd = g.createRadialGradient(64, 64, 6, 64, 64, 62);
    grd.addColorStop(0, 'rgba(190,235,255,0.05)');
    grd.addColorStop(0.55, 'rgba(170,225,255,0.16)');
    grd.addColorStop(0.86, 'rgba(200,240,255,0.42)');
    grd.addColorStop(1, 'rgba(160,220,255,0)');
    g.fillStyle = grd;
    g.beginPath(); g.arc(64, 64, 62, 0, Math.PI * 2); g.fill();
    this._rotorTex = new THREE_.CanvasTexture(c);
    return this._rotorTex;
  }

  _facadeTex() {
    if (this._facade) return this._facade;
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    g.fillStyle = '#080e14'; g.fillRect(0, 0, 128, 128);
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        if (Math.random() < 0.42) continue;
        g.fillStyle = Math.random() < 0.55 ? 'rgba(126,206,236,0.5)' : 'rgba(255,188,120,0.42)';
        g.fillRect(x * 16 + 3, y * 16 + 4, 9, 7);
      }
    }
    const t = new THREE_.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE_.RepeatWrapping;
    t.repeat.set(4, 3);
    t.colorSpace = THREE_.SRGBColorSpace;
    this._facade = t;
    return t;
  }

  /* 三层景深：近景沙袋 / 中景集装箱 / 远景楼体 */
  _buildCover() {
    const sandMat = new THREE_.MeshStandardMaterial({ color: 0x66614c, roughness: 0.95, metalness: 0.04 });
    const sandGeo = new THREE_.BoxGeometry(1.15, 0.46, 0.66);

    /* 近景：射手掩体（胸墙 + 沙袋），贴住画面下缘，制造「我在掩体后」的代入感 */
    const parapet = new THREE_.Mesh(new THREE_.BoxGeometry(19, 3.4, 1.2), this.wallMat);
    parapet.position.set(0, GROUND_Y + 0.9, -3.6);
    this.coverGroup.add(parapet);
    const parapetCap = new THREE_.Mesh(new THREE_.BoxGeometry(19.1, 0.1, 1.3), this.accentMat);
    parapetCap.position.set(0, GROUND_Y + 2.63, -3.6);
    this.coverGroup.add(parapetCap);

    for (let i = 0; i < 14; i++) {
      const k = i - 7;
      for (let row = 0; row < 2; row++) {
        const b = new THREE_.Mesh(sandGeo, sandMat);
        b.position.set(k * 1.2 + (row % 2) * 0.3,
                       GROUND_Y + 2.86 + row * 0.32,
                       -3.4 + (row % 2) * 0.1);
        b.rotation.set(0, (Math.random() - 0.5) * 0.18, 0);
        this.coverGroup.add(b);
      }
    }
    /* 中景矮墙：左右各一段，压住画面下缘 */
    for (const sx of [-1, 1]) {
      const w = new THREE_.Mesh(new THREE_.BoxGeometry(7.2, 1.7, 0.9), this.wallMat);
      w.position.set(sx * 7.0, GROUND_Y + 0.85, -9.5);
      this.coverGroup.add(w);
      const cap = new THREE_.Mesh(new THREE_.BoxGeometry(7.3, 0.1, 1.0), this.accentMat);
      cap.position.set(sx * 7.0, GROUND_Y + 1.73, -9.5);
      this.coverGroup.add(cap);
    }

    /* 中景集装箱：错位摆放，制造左右不对称的视差 */
    const boxGeo = new THREE_.BoxGeometry(6.4, 3.1, 2.8);
    const cMatA = new THREE_.MeshStandardMaterial({ color: 0x2b5060, roughness: 0.78, metalness: 0.35 });
    const cMatB = new THREE_.MeshStandardMaterial({ color: 0x5c3624, roughness: 0.82, metalness: 0.28 });
    const boxes = [
      [-9.2, GROUND_Y + 1.55, -15.5, 0.18], [8.6, GROUND_Y + 1.55, -20.5, -0.14],
      [-7.4, GROUND_Y + 1.55, -26.5, -0.08], [11.2, GROUND_Y + 1.55, -31.5, 0.2]
    ];
    boxes.forEach((b, i) => {
      const m = new THREE_.Mesh(boxGeo, i % 2 ? cMatB : cMatA);
      m.position.set(b[0], b[1], b[2]);
      m.rotation.y = b[3];
      this.coverGroup.add(m);
      /* 集装箱顶部的徽标光条，远看有层次 */
      const tag = new THREE_.Mesh(new THREE_.BoxGeometry(5.0, 0.07, 0.06), this.accentMat);
      tag.position.set(b[0], b[1] + 1.6, b[2] + 1.42);
      tag.rotation.y = b[3];
      this.coverGroup.add(tag);
    });

    /* 远景楼体：带窗格的立面，雾里透出光点 */
    const facMat = new THREE_.MeshStandardMaterial({ color: 0x18232e, roughness: 0.9, metalness: 0.1,
      map: this._facadeTex(), emissive: 0x142430, emissiveIntensity: 1.0 });
    const facades = [
      [-21, GROUND_Y + 9, -54, 15, 20, 0.06], [22, GROUND_Y + 8, -60, 13, 18, -0.05],
      [-7, GROUND_Y + 6, -86, 12, 14, 0.03], [7.5, GROUND_Y + 7.5, -92, 11, 17, -0.03],
      [0, GROUND_Y + 4, -104, 16, 10, 0]
    ];
    facades.forEach((f) => {
      const m = new THREE_.Mesh(new THREE_.BoxGeometry(f[3], f[4], 3), facMat);
      m.position.set(f[0], f[1], f[2]);
      m.rotation.y = f[5];
      this.coverGroup.add(m);
    });

    /* 射手平台上的杂物：填掉画面最下面那块空地 */
    const crateMat = new THREE_.MeshStandardMaterial({ color: 0x4a4536, roughness: 0.9, metalness: 0.12 });
    [[-3.6, 0.55, 1.1, 0.3], [-2.5, 0.75, -0.2, -0.4], [3.8, 0.6, 0.9, -0.2]].forEach((b) => {
      const c1 = new THREE_.Mesh(new THREE_.BoxGeometry(1.15, 0.85, 0.95), crateMat);
      c1.position.set(b[0], GROUND_Y + 1.0, b[2]);
      c1.rotation.y = b[3];
      this.coverGroup.add(c1);
      const band = new THREE_.Mesh(new THREE_.BoxGeometry(1.2, 0.07, 1.0), this.accentMat);
      band.position.set(b[0], GROUND_Y + 1.36, b[2]);
      band.rotation.y = b[3];
      this.coverGroup.add(band);
    });
    const deckLine = new THREE_.Mesh(new THREE_.PlaneGeometry(20, 0.08), this.accentMat);
    deckLine.rotation.x = -Math.PI / 2;
    deckLine.position.set(0, GROUND_Y + 0.02, 1.4);
    this.coverGroup.add(deckLine);

    /* 两侧长墙：把靶场封成一个走廊，视线有尽头 */
    const sideMat = new THREE_.MeshStandardMaterial({ color: 0x18222c, roughness: 0.95, metalness: 0.1 });
    for (const sx of [-1, 1]) {
      const w = new THREE_.Mesh(new THREE_.BoxGeometry(2, 18, 90), sideMat);
      w.position.set(sx * 17, GROUND_Y + 9, -34);
      this.coverGroup.add(w);
    }
  }

  /* 空气尘埃：缓慢漂浮的亮点，近大远小 */
  _buildDust() {
    const pos = new Float32Array(DUST_N * 3);
    this.dustVel = [];
    for (let i = 0; i < DUST_N; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 20;
      pos[i * 3 + 1] = GROUND_Y + Math.random() * 8;
      pos[i * 3 + 2] = -Math.random() * 32 + 3;
      this.dustVel.push(new THREE_.Vector3((Math.random() - 0.5) * 0.24,
        0.05 + Math.random() * 0.16, (Math.random() - 0.5) * 0.2));
    }
    const geo = new THREE_.BufferGeometry();
    geo.setAttribute('position', new THREE_.BufferAttribute(pos, 3));
    this.dust = new THREE_.Points(geo, new THREE_.PointsMaterial({
      size: 0.055, color: 0xbfe0ff, transparent: true, opacity: 0.5,
      depthWrite: false, blending: THREE_.AdditiveBlending, sizeAttenuation: true }));
    this.group.add(this.dust);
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
    g.userData = { rotors, board, lamp, seed: Math.random() * 6, fly: Math.random() * 6 };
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
    copy.scale.setScalar(DRONE_SCALE);
    copy.traverse((o) => {
      if (o.material && o.material.emissive) o.material.emissive.setHex(0x0e1216);
      /* 桨叶金属度提一档，转动时才有反光条 */
      if (/^rotor_/i.test(o.name || '')) {
        o.traverse((m2) => {
          if (m2.isMesh && m2.material) {
            if ('metalness' in m2.material) m2.material.metalness = 0.85;
            if ('roughness' in m2.material) m2.material.roughness = 0.32;
          }
        });
      }
    });

    /* 旋翼残影：每片桨叶罩一个半透明光盘（跟随 rotor 节点一起转，
       盘是圆的所以看不出转动，但整体的模糊感就是「在高速转」） */
    const glowTex = this._rotorGlowTex();
    rotors.forEach((r) => {
      const disc = new THREE_.Mesh(new THREE_.CircleGeometry(0.44, 26),
        new THREE_.MeshBasicMaterial({
          map: glowTex, transparent: true, opacity: 0.26,
          blending: THREE_.AdditiveBlending, depthWrite: false, side: THREE_.DoubleSide
        }));
      disc.rotation.x = -Math.PI / 2;
      disc.position.y = 0.02;
      r.add(disc);
    });

    d.add(copy);
    /* 单词牌挪到桨叶上方：先量缩放后的机身包围盒，再留 0.55 的余量 */
    if (board) {
      const bb = new THREE_.Box3().setFromObject(copy);
      board.mesh.position.y = bb.max.y + 0.55;
    }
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
    this.accentMat.color.setHex(th.accent);
  }

  onEnter() {
    const cam = this.sm.camera, p = this.sm.portrait;
    /* 相机抬高、往下压 7°：这样沙袋/矮墙/集装箱/楼体四层正好铺满画面，
       否则视线贴着地平线，下半屏全是空的 */
    this.camBase = new THREE_.Vector3(0, p ? 2.72 : 2.42, p ? 6.4 : 5.8);
    cam.position.copy(this.camBase);
    cam.lookAt(0, p ? 1.6 : 1.35, -20);
    this.sm.scene.fog = this.fog;
    this.seen = {};
    this.sway = 0; this.recoil = 0; this.flashT = 0;
    if (this.gun) this.gun.visible = false;
  }
  onResize() { this.onEnter(); }

  /* 离开场景必须收尾：枪挂在相机上，不隐藏会飘到大厅里去 */
  onExit() {
    if (this.gun) this.gun.visible = false;
    if (this.muzzle) this.muzzle.visible = false;
    if (this.flashLight) this.flashLight.intensity = 0;
    const cam = this.sm.camera;
    cam.fov = this.sm.baseFov || (this.sm.portrait ? 62 : 44);
    cam.updateProjectionMatrix();
  }

  /* 屏幕坐标 -> 世界坐标（严格校验 NDC，FOV 变了也不会让靶机与点击点错位） */
  _worldAt(st, sx, sy, depth) {
    const cam = this.sm.camera;
    const W = st.W || window.innerWidth, H = st.H || window.innerHeight;
    const nx = (sx / W) * 2 - 1;
    const ny = 1 - (sy / H) * 2;
    const hh = Math.tan((cam.fov * Math.PI) / 360) * depth;
    const hw = hh * cam.aspect;
    return new THREE_.Vector3(nx * hw, ny * hh, -depth).applyMatrix4(cam.matrixWorld);
  }

  /* 曳光落点：优先靶机本身，其次射线打到掩体，最后打向远处雾里 */
  _shotEnd(st, sx, sy) {
    for (let i = 0; i < this.drones.length; i++) {
      const d = this.drones[i];
      if (!d.visible) continue;
      const p = d.getWorldPosition(new THREE_.Vector3());
      const ndc = p.clone().project(this.sm.camera);
      const px = (ndc.x * 0.5 + 0.5) * (st.W || window.innerWidth);
      const py = (1 - (ndc.y * 0.5 + 0.5)) * (st.H || window.innerHeight);
      if (Math.hypot(px - sx, py - sy) < 46) return p;
    }
    const cam = this.sm.camera;
    const W = st.W || window.innerWidth, H = st.H || window.innerHeight;
    const rc = new THREE_.Raycaster();
    rc.setFromCamera(new THREE_.Vector2((sx / W) * 2 - 1, 1 - (sy / H) * 2), cam);
    const hits = rc.intersectObjects(this.coverGroup.children, true);
    if (hits.length) return hits[0].point.clone();
    return rc.ray.origin.clone().addScaledVector(rc.ray.direction, 42);
  }

  _onShot() {
    this.recoil = 1;
    this.flashT = 0.075;
    if (this.flashLight) {
      this.flashLight.position.copy(this._gunMuzzle || this.sm.camera.position);
      this.flashLight.intensity = 34;
    }
    if (this.muzzle) {
      this.muzzle.visible = true;
      this.muzzle.position.copy(this._gunMuzzle || this.sm.camera.position);
      this.muzzle.quaternion.copy(this.sm.camera.quaternion);
      const s = 0.8 + Math.random() * 0.5;
      this.muzzle.scale.set(s, s, 1);
      this.muzzle.material.opacity = 1;
    }
    this.camKick = 1;
  }

  sync(st) {
    if (!st) return;
    this.st = st;
    const now = performance.now() / 1000;
    const cam = this.sm.camera;

    /* 相机呼吸 + 开镜推拉：先定相机，再按同一套投影摆靶机，点击判定不会错位 */
    const isScope = st.radius != null;
    const base = this.sm.baseFov || (this.sm.portrait ? 62 : 44);
    this.camKick = Math.max(0, (this.camKick || 0) - 0.08);
    const wantFov = base * (isScope ? 0.87 : 1) - this.camKick * 1.6 - this.recoil * 1.2;
    if (Math.abs(cam.fov - wantFov) > 0.04) {
      cam.fov += (wantFov - cam.fov) * 0.18;
      cam.updateProjectionMatrix();
    }
    const cbase = this.camBase || new THREE_.Vector3(0, 2.5, 5.8);
    cam.position.set(
      cbase.x + Math.sin(now * 0.7) * 0.022,
      cbase.y + Math.sin(now * 0.9 + 1.3) * 0.018,
      cbase.z
    );
    cam.updateMatrixWorld(true);

    const list = st.targets || st.bots || [];
    const ask = st.askWord || st.currentAsk || st.ask || null;
    const tanK = Math.tan((cam.fov * Math.PI) / 360) / Math.tan((base * Math.PI) / 360);
    /* 开镜 = 端枪：枪往中间抬；枪战（腰射）保持右下角 */
    this.aimTarget = isScope ? 1 : 0;

    for (let i = 0; i < this.drones.length; i++) {
      const d = this.drones[i], o = list[i];
      if (!o) { d.visible = false; continue; }
      /* 先按这一帧的屏幕坐标落位，命中帧的爆点才不会停在上一步的位置 */
      const fly0 = d.userData.fly || 0;
      const depth0 = DRONE_D0 + (i % 3) * DRONE_STEP + Math.sin(now * 0.55 + fly0) * DRONE_WOBBLE;
      const p0 = this._worldAt(st, o.x, o.y, depth0);
      d.position.set(p0.x, p0.y + Math.sin(now * 1.15 + fly0) * 0.2, p0.z);
      const dead = o.alive === false || o.dead || o.gone || o.resolved;
      const key = i + ':' + (o.word ? o.word.id : '');
      if (dead) {
        if (!this.seen[key]) {
          this.seen[key] = 1;
          this._explode(d.position.clone());
          this._tracer(d.position.clone());
          bus.emit('shooting:hit', { word: o.word });
        }
        d.visible = false; continue;
      }
      d.visible = true;
      /* 三维巡航：屏幕 X/Y 来自判定数据，Z 由每架自己的相位差慢速前后推拉 */
      const fly = d.userData.fly || 0;
      const depth = depth0;
      /* 深度/焦距变化用缩放补偿，屏幕尺寸恒定 -> 视觉大小与点击热区始终一致 */
      const k = (depth / DRONE_REF_DEPTH) * tanK;
      d.scale.setScalar(k);
      d.rotation.z = Math.sin(now * 0.9 + fly) * 0.1;
      d.userData.board.setWord(o.word, !!(ask && o.word && ask.id === o.word.id));
      d.userData.depth = depth;
    }

    /* 开火检测：flash 由 0 抬到 1 的那一帧就是开枪 */
    const flash = st.flash || 0;
    if (flash > 0.55 && !this.shotLatch) {
      this.shotLatch = true;
      this._onShot();
      let end = null;
      const tr = st.tracer || (st.tracers && st.tracers.length ? st.tracers[st.tracers.length - 1] : null);
      if (tr && tr.x2 != null) {
        end = this._shotEnd(st, tr.x2, tr.y2);
        /* 空枪的曳光只飞到掩体/雾里，命中靶机的那一发才打爆 */
        this._tracer(end);
      } else if (this._gunMuzzle) {
        end = this._gunMuzzle.clone().add(
          new THREE_.Vector3(0, 0, -6).applyQuaternion(cam.quaternion));
        this._tracer(end);
      }
    }
    if (flash < 0.18) this.shotLatch = false;

    this._placeGun(tanK, base);
  }

  /* 第一人称武器：惯性滞后 + 呼吸 + 后坐回弹 */
  _placeGun(tanK, base) {
    const cam = this.sm.camera;
    const st = this.st;
    if (!this.gun) return;
    this.gun.visible = this.group.visible;

    const gx = (st && st.gunX != null ? st.gunX : 0.5) - 0.5;
    /* 阻尼跟随：枪比准星晚一拍到位，才有重量 */
    this.sway += (gx - this.sway) * 0.16;
    const rec = this.recoil;
    const now = performance.now() / 1000;
    const breathX = Math.sin(now * 0.9) * 0.006;
    const breathY = Math.cos(now * 1.35) * 0.005;

    const d = 1.9;
    const hh = Math.tan((cam.fov * Math.PI) / 360) * d;
    const hw = hh * cam.aspect;

    if (this._realGun) {
      /* 这把 glb 的长轴躺在 +Z 上，绕 X 转 -90° 才是「枪管朝画面深处」。
         腰射位：右下角、斜指画面中心偏左；开镜位：往中间抬、偏航收平。
         hw/hh 统一按 d=1.9 的基准算，两个机位共用同一套比例 */
      this.aimK += ((this.aimTarget || 0) - this.aimK) * 0.14;
      const a = this.aimK;
      const gs = (this.sm.portrait ? 0.78 : 0.72) * (1 + a * 0.06);
      if (Math.abs(this.gun.scale.x - gs) > 0.005) this.gun.scale.setScalar(gs);

      const hipX = hw * (0.30 + this.sway * 0.5);
      const hipY = -hh * 0.45 + breathY;
      const hipZ = -1.15;
      const hipRY = -0.66 + this.sway * 0.3;

      /* 开镜位不能「抬到正中」：这把枪腰射时枪管朝左上，抬到正中就会
         竖着杵在准星上、把靶子盖住。改成往中间收、同时压低一点，
         让枪管顶到 60% 高度就停，准星和靶子都露出来 */
      const adsX = hw * (0.20 + this.sway * 0.3);
      const adsY = -hh * 0.56 + breathY;
      const adsZ = -1.00;
      const adsRY = -0.56 + this.sway * 0.22;

      const x = hipX + (adsX - hipX) * a + rec * 0.05;
      const y = hipY + (adsY - hipY) * a - rec * 0.07;
      const z = hipZ + (adsZ - hipZ) * a + rec * 0.16;
      const ry = hipRY + (adsRY - hipRY) * a;

      this.gun.position.set(x, y, z);
      /* 后坐方向与枪管一致：枪口在左上，回弹就往右下方 */
      this.gun.rotation.set(-Math.PI / 2 - rec * 0.2, ry, -0.08 + a * 0.06);
      this._gunMuzzle = new THREE_.Vector3(x, y + 0.95 * gs, z).applyMatrix4(cam.matrixWorld);
    } else {
      this.gun.position
        .set(hw * (0.52 + this.sway * 0.6), -hh * 0.56 + breathY - rec * 0.05, -d + rec * 0.15)
        .applyMatrix4(cam.matrixWorld);
      this.gun.quaternion.copy(cam.quaternion);
      this.gun.rotateY(this.sway * 0.4);
      this._gunMuzzle = new THREE_.Vector3(hw * (0.52 + this.sway * 0.6), -hh * 0.46, -(d + 0.8))
        .applyMatrix4(cam.matrixWorld);
    }

    if (this.gunLight) {
      /* 补光跟着枪走：枪现在压到画面右下角，固定在相机前方的灯照不到它 */
      this.gunLight.position.copy(this.gun.position).applyMatrix4(cam.matrixWorld);
      this.gunLight.position.y += 0.32;
      this.gunLight.position.z += 0.45;
      this.gunLight.intensity = 30;
      this.gunLight.distance = 3.6;
    }
    if (this.muzzle && this.muzzle.visible && this._gunMuzzle) {
      this.muzzle.position.copy(this._gunMuzzle);
      this.muzzle.quaternion.copy(cam.quaternion);
      this.muzzle.translateZ(0.12);
    }
  }

  _tracer(to) {
    const t = this.tracers.find((x) => x.life <= 0);
    if (!t || !to) return;
    const from = this._gunMuzzle ? this._gunMuzzle.clone()
      : new THREE_.Vector3(this.gun.position.x, this.gun.position.y + 0.2, this.gun.position.z);
    const dir = to.clone().sub(from);
    const len = dir.length();
    if (len < 0.01) return;
    t.mesh.scale.set(1, len, 1);
    t.mesh.position.copy(from).addScaledVector(dir, 0.5);
    t.mesh.quaternion.setFromUnitVectors(new THREE_.Vector3(0, 1, 0), dir.normalize());
    t.mesh.visible = true;
    t.life = 0.12;
  }

  _explode(pos) {
    /* 火花 */
    const arr = this.sparks.geometry.attributes.position.array;
    for (let i = 0; i < this.sparkVel.length; i++) {
      arr[i * 3] = pos.x; arr[i * 3 + 1] = pos.y; arr[i * 3 + 2] = pos.z;
      this.sparkVel[i].set((Math.random() - 0.5) * 9, Math.random() * 7, (Math.random() - 0.5) * 9);
    }
    this.sparkLife = 0.8;
    this.sparks.geometry.attributes.position.needsUpdate = true;

    /* 残骸碎块：带初速度与自转，落到底面弹一下 */
    for (let i = 0; i < this.chunks.length; i++) {
      const c = this.chunks[i];
      c.p.copy(pos).add(new THREE_.Vector3((Math.random() - 0.5) * 0.8,
        (Math.random() - 0.5) * 0.5, (Math.random() - 0.5) * 0.8));
      c.v.set((Math.random() - 0.5) * 5, Math.random() * 3.4, (Math.random() - 0.5) * 5);
      c.w.set((Math.random() - 0.5) * 10, (Math.random() - 0.5) * 10, (Math.random() - 0.5) * 10);
      c.q.identity();
      c.life = 1.5;
    }
    this.chunkMesh.visible = true;

    if (this.flashLight) {
      this.flashLight.position.copy(pos);
      this.flashLight.intensity = 26;
    }
  }

  update(dt, t) {
    const cam = this.sm.camera;
    this.recoil = Math.max(0, this.recoil - dt * 6.5);
    this.camKick = Math.max(0, (this.camKick || 0) - dt * 7);

    /* 枪口火光 / 瞬态光衰减 */
    if (this.flashT > 0) {
      this.flashT -= dt;
      const k = Math.max(0, this.flashT / 0.075);
      if (this.muzzle) this.muzzle.material.opacity = k;
      if (this.flashLight) this.flashLight.intensity = 34 * k;
      if (this.flashT <= 0 && this.muzzle) this.muzzle.visible = false;
    } else if (this.flashLight && this.flashLight.intensity > 0) {
      this.flashLight.intensity = Math.max(0, this.flashLight.intensity - dt * 90);
    }

    this.drones.forEach((d) => {
      if (!d.visible) return;
      d.userData.rotors.forEach((r, i) => { r.rotation.y = t * (i % 2 ? 30 : -30); });
      d.userData.board.update(cam, t, false, false);
    });

    this.tracers.forEach((tr) => {
      if (tr.life > 0) {
        tr.life -= dt;
        tr.mesh.material.opacity = Math.max(0, tr.life / 0.14);
        if (tr.life <= 0) tr.mesh.visible = false;
      }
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

    /* 残骸碎块 */
    let any = false;
    for (let i = 0; i < this.chunks.length; i++) {
      const c = this.chunks[i];
      if (c.life <= 0) continue;
      any = true;
      c.life -= dt;
      c.v.y -= 12 * dt;
      c.p.addScaledVector(c.v, dt);
      if (c.p.y < 0.12) { c.p.y = 0.12; c.v.y *= -0.3; c.v.x *= 0.7; c.v.z *= 0.7; }
      const wl = c.w.length() || 1;
      c.q.premultiply(new THREE_.Quaternion().setFromAxisAngle(
        new THREE_.Vector3(c.w.x / wl, c.w.y / wl, c.w.z / wl), wl * dt));
      const sc = Math.min(1, Math.max(0, c.life / 0.6));
      const d = this._tmp;
      d.position.copy(c.p);
      d.quaternion.copy(c.q);
      d.scale.set(sc, sc, sc);
      d.updateMatrix();
      this.chunkMesh.setMatrixAt(i, d.matrix);
    }
    if (any) this.chunkMesh.instanceMatrix.needsUpdate = true;
    else this.chunkMesh.visible = false;

    /* 尘埃：缓慢漂浮，出界后从远处重新进场 */
    if (this.dust) {
      const arr = this.dust.geometry.attributes.position.array;
      for (let i = 0; i < DUST_N; i++) {
        const v = this.dustVel[i];
        arr[i * 3] += v.x * dt; arr[i * 3 + 1] += v.y * dt; arr[i * 3 + 2] += v.z * dt;
        if (arr[i * 3 + 1] > GROUND_Y + 8.5) { arr[i * 3 + 1] = GROUND_Y + 0.2; arr[i * 3] = (Math.random() - 0.5) * 20; }
        if (arr[i * 3 + 2] > 4) arr[i * 3 + 2] = -32;
        if (arr[i * 3 + 2] < -33) arr[i * 3 + 2] = 3;
      }
      this.dust.geometry.attributes.position.needsUpdate = true;
      this.dust.material.opacity = 0.42 + Math.sin(t * 0.8) * 0.08;
    }
  }
}
