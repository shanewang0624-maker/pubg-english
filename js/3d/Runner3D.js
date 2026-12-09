/* ================================================================
 * Runner3D —— 3D 三车道跑酷（v137：无限纵深隧道 + 追尾运镜 + 物理碎块）
 * 模拟仍由 engine.js 的 Parkour 负责，本文件只读状态做表现：
 *   · 每帧从 window.__getParkour() 读 z/lane/pose/bgScroll，与判定同一帧取数
 *   · 隧道区块按 bgScroll 循环复用，和木箱用同一套推进量，绝不会前后错位
 *   · 追尾相机：横向阻尼 + 侧倾、跳跃垂直追踪、加速 FOV 推拉、失误震屏
 *   · 命中：60ms 顿帧 + 木块 3D 飞散 + 金币沿抛物线吸进胸口
 * ================================================================ */
import { THREE_, bus } from './SceneManager.js';
import { loadManifest, modelPath, loadModel, proceduralMotion, crossFade } from './ModelLoader.js';
import { makeMummy, poseMummy } from './MummyRig.js';
import { Board } from './Board.js';

const THEMES = {
  metro:   { fog: 0x0b1218, ground: 0x1a222a, line: 0x6fe3ff, light: 0xbfe6ff, amb: 0x4a6170,
             density: 0.028, warm: 0xffcf8a, cool: 0x8fe8ff, tie: 0x3a3026, pillar: 0x131c24 },
  camp:    { fog: 0x0e1410, ground: 0x1d261d, line: 0x9be28a, light: 0xd8ffd0, amb: 0x4d5f4a,
             density: 0.030, warm: 0xffe0a6, cool: 0xa8e58a, tie: 0x33301f, pillar: 0x18211a },
  highway: { fog: 0x1c120a, ground: 0x2a1e14, line: 0xf5b942, light: 0xffd9a0, amb: 0x6b5338,
             density: 0.026, warm: 0xffb35e, cool: 0xff8a52, tie: 0x402c1c, pillar: 0x241a12 },
  /* 太空跑道：星野 + 行星 + 悬浮陨石带；隧道留着当「轨道管廊」，
     柱子在两侧、灯带在上方，星野从柱缝里透出来，纵深反而更明显 */
  space:   { fog: 0x04060e, ground: 0x0b1020, line: 0x4ad6ff, light: 0xa8d8ff, amb: 0x2b3550,
             density: 0.013, warm: 0xcfe6ff, cool: 0x4ad6ff, tie: 0x2b3346, pillar: 0x0d1424,
             space: true, fogNear: 26, fogFar: 132 }
};
const LANE_X = [-2.2, 0, 2.2];
const TRACK_LEN = 60;          // 与模拟层 z(1.02→0.02) 的纵深比例对应
const HERO_H = 1.6;

/* 隧道区块参数：14 段 × 8 单位 = 112 单位循环长，雾在 40~60 处就吃掉远景 */
const SEG = 14, GAP = 8, TIES = 7;

export default class Runner3D {
  constructor(sm) {
    this.sm = sm;
    this.group = new THREE_.Group();
    this.theme = THEMES.metro;
    this.heroX = 0; this.heroY = 0;
    this.crates = []; this.pickups = []; this.texCache = {};
    this.seen = {};            // 记录已处理过的箱子，避免重复爆裂
    this.lastCoins = 0;
    this.lastCombo = 0;
    this._lastAskPos = null;
    this.fovBase = 58;
    this.hitStop = 0;
    this.flying = [];          // 吸附中的金币
    this.highlight = null;
    this.isSpace = false;
    this.speed = 30;           // 世界单位/秒，由 bgScroll 推算
    this.chunks = [];          // 物理碎块
    this.shake = 0;            // 失误震屏剩余量
    this.wrongs = 0;
    this.camX = 0;
    this.camRoll = 0;
    this.lastHit = new THREE_.Vector3(0, 1.0, -6);

    this._buildTrack();
    this._buildTunnel();
    this._buildStreaks();
    this._buildHero();
    this._buildPools();
    this._buildShadows();
  }

  /* ---------------- 地面 / 铁轨 / 灯光 ---------------- */
  _buildTrack() {
    const th = this.theme;
    this.fog = new THREE_.FogExp2(th.fog, th.density);
    const ground = new THREE_.Mesh(
      new THREE_.PlaneGeometry(9, TRACK_LEN + 40),
      new THREE_.MeshStandardMaterial({ color: th.ground, roughness: 0.86, metalness: 0.12 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.z = -TRACK_LEN / 2 + 6;
    this.ground = ground; this.group.add(ground);

    /* 两根轨道：静态长条，不参与滚动（枕木在动，铁轨看起来才是连续的） */
    const railMat = new THREE_.MeshStandardMaterial({ color: 0x8a8f99, roughness: 0.34, metalness: 0.9 });
    for (const sx of [-1.1, 1.1]) {
      const r = new THREE_.Mesh(new THREE_.BoxGeometry(0.1, 0.09, TRACK_LEN + 36), railMat);
      r.position.set(sx, 0.14, -TRACK_LEN / 2 + 6);
      this.group.add(r);
    }

    /* 车道分隔线：贴地细光带，给横向位移一个参照 */
    this.lineMat = new THREE_.MeshBasicMaterial({ color: th.line, transparent: true, opacity: 0.32 });
    for (let i = 0; i < 2; i++) {
      const l = new THREE_.Mesh(new THREE_.PlaneGeometry(0.05, TRACK_LEN + 20), this.lineMat);
      l.rotation.x = -Math.PI / 2;
      l.position.set(i === 0 ? -2.2 : 2.2, 0.012, -TRACK_LEN / 2 + 6);
      this.group.add(l);
    }

    this.group.add(new THREE_.AmbientLight(th.amb, 1.45));
    this.key = new THREE_.DirectionalLight(th.light, 2.3);
    this.key.position.set(2, 8, 6);
    this.group.add(this.key);

    this._buildSpace();
  }

  /* ---------------- 无限隧道（InstancedMesh：5 个 draw call 撑起整条隧道） ---------------- */
  _buildTunnel() {
    const th = this.theme;
    this._dummy = new THREE_.Object3D();

    /* 枕木 */
    this.tieMesh = new THREE_.InstancedMesh(
      new THREE_.BoxGeometry(7.2, 0.16, 0.36),
      new THREE_.MeshStandardMaterial({ color: th.tie, roughness: 0.96, metalness: 0.04 }),
      SEG * TIES
    );
    /* 两侧支撑柱 */
    this.pillarMesh = new THREE_.InstancedMesh(
      new THREE_.BoxGeometry(0.42, 4.7, 0.42),
      new THREE_.MeshStandardMaterial({ color: th.pillar, roughness: 0.72, metalness: 0.45 }),
      SEG * 2
    );
    /* 顶部横梁 */
    this.beamMesh = new THREE_.InstancedMesh(
      new THREE_.BoxGeometry(9.7, 0.2, 0.44),
      new THREE_.MeshStandardMaterial({ color: th.pillar, roughness: 0.7, metalness: 0.5 }),
      SEG
    );
    /* 顶部灯带：两条细光管（不是一整条盖住画面的白杠），暖金 / 冰青交替 */
    this.ceilStrip = new THREE_.InstancedMesh(
      new THREE_.BoxGeometry(2.3, 0.075, 0.15),
      new THREE_.MeshBasicMaterial({ color: 0xffffff }),
      SEG * 2
    );
    /* 立柱竖灯带：把柱子的高度读出来，纵深靠它 */
    this.wallStrip = new THREE_.InstancedMesh(
      new THREE_.BoxGeometry(0.09, 3.4, 0.1),
      new THREE_.MeshBasicMaterial({ color: 0xffffff }),
      SEG * 2
    );

    [this.tieMesh, this.pillarMesh, this.beamMesh, this.ceilStrip, this.wallStrip].forEach((m) => {
      m.instanceMatrix.setUsage(THREE_.DynamicDrawUsage);
      m.frustumCulled = false;
      this.group.add(m);
    });
    /* 兼容旧字段（setTheme 里曾经引用过 pillars） */
    this.pillars = this.pillarMesh;

    this._paintTunnel();
    this._scrollTunnel(0);
  }

  /* 按主题刷灯带颜色：每两段换一次暖/冷，节奏比全冷色更耐看 */
  _paintTunnel() {
    const th = this.theme;
    /* 压到 0.75：灯管是「亮」不是「白斑」，纯白会被 ACES 削顶成一坨白块 */
    const warm = new THREE_.Color(th.warm).multiplyScalar(0.75);
    const cool = new THREE_.Color(th.cool).multiplyScalar(0.75);
    for (let i = 0; i < SEG; i++) {
      const c = (i % 2 === 0) ? warm : cool;
      this.ceilStrip.setColorAt(i * 2, c);
      this.ceilStrip.setColorAt(i * 2 + 1, c);
      this.wallStrip.setColorAt(i * 2, c);
      this.wallStrip.setColorAt(i * 2 + 1, c);
    }
    if (this.ceilStrip.instanceColor) this.ceilStrip.instanceColor.needsUpdate = true;
    if (this.wallStrip.instanceColor) this.wallStrip.instanceColor.needsUpdate = true;
    if (this.tieMesh.material) this.tieMesh.material.color.setHex(th.tie);
    if (this.pillarMesh.material) this.pillarMesh.material.color.setHex(th.pillar);
    if (this.beamMesh.material) this.beamMesh.material.color.setHex(th.pillar);
  }

  /* 滚动：scroll 直接用 Parkour 的 bgScroll，和木箱推进量同源 */
  _scrollTunnel(scroll) {
    const d = this._dummy, total = SEG * GAP;
    const base = ((scroll % total) + total) % total;
    for (let i = 0; i < SEG; i++) {
      const z = 6 - total + ((i * GAP + base) % total);
      /* 枕木：段内铺 7 根 */
      for (let k = 0; k < TIES; k++) {
        d.position.set(0, 0.085, z - (k - (TIES - 1) / 2) * (GAP / TIES));
        d.rotation.set(0, 0, 0);
        d.scale.set(1, 1, 1);
        d.updateMatrix();
        this.tieMesh.setMatrixAt(i * TIES + k, d.matrix);
      }
      /* 立柱 + 柱上竖灯带 */
      for (let s = 0; s < 2; s++) {
        const sx = s === 0 ? -4.55 : 4.55;
        d.position.set(sx, 2.35, z);
        d.rotation.set(0, 0, 0);
        d.scale.set(1, 1, 1);
        d.updateMatrix();
        this.pillarMesh.setMatrixAt(i * 2 + s, d.matrix);

        d.position.set(sx < 0 ? -4.32 : 4.32, 2.5, z);
        d.updateMatrix();
        this.wallStrip.setMatrixAt(i * 2 + s, d.matrix);
      }
      /* 顶梁 + 顶灯带 */
      d.position.set(0, 4.62, z);
      d.scale.set(1, 1, 1);
      d.updateMatrix();
      this.beamMesh.setMatrixAt(i, d.matrix);

      for (let s2 = 0; s2 < 2; s2++) {
        d.position.set(s2 === 0 ? -2.6 : 2.6, 4.42, z);
        d.updateMatrix();
        this.ceilStrip.setMatrixAt(i * 2 + s2, d.matrix);
      }
    }
    this.tieMesh.instanceMatrix.needsUpdate = true;
    this.pillarMesh.instanceMatrix.needsUpdate = true;
    this.beamMesh.instanceMatrix.needsUpdate = true;
    this.ceilStrip.instanceMatrix.needsUpdate = true;
    this.wallStrip.instanceMatrix.needsUpdate = true;
  }

  /* 太空背景：星野 + 行星 + 悬浮陨石带。默认隐藏，theme==='space' 时点亮 */
  _buildSpace() {
    const layer = new THREE_.Group();
    layer.visible = false;

    /* 星野：球壳内随机撒点，远的更暗更小 */
    const N = 720, pos = new Float32Array(N * 3), col = new Float32Array(N * 3);
    const c1 = new THREE_.Color(0xffffff), c2 = new THREE_.Color(0x9fd0ff);
    for (let i = 0; i < N; i++) {
      const r = 70 + Math.random() * 110;
      const th2 = Math.random() * Math.PI * 2;
      const ph = Math.acos(2 * Math.random() - 1);
      pos[i * 3] = Math.sin(ph) * Math.cos(th2) * r;
      pos[i * 3 + 1] = Math.cos(ph) * r * 0.6 + 12;
      pos[i * 3 + 2] = Math.sin(ph) * Math.sin(th2) * r - 40;
      const k = 0.45 + Math.random() * 0.55;
      const mix = c1.clone().lerp(c2, Math.random() * 0.7);
      col[i * 3] = mix.r * k; col[i * 3 + 1] = mix.g * k; col[i * 3 + 2] = mix.b * k;
    }
    const g = new THREE_.BufferGeometry();
    g.setAttribute('position', new THREE_.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE_.BufferAttribute(col, 3));
    const stars = new THREE_.Points(g, new THREE_.PointsMaterial({
      size: 0.55, vertexColors: true, transparent: true, opacity: 0.95,
      sizeAttenuation: true, fog: false, depthWrite: false
    }));
    layer.add(stars);

    /* 带环行星：放在左前上方，压住画面一角 */
    const planet = new THREE_.Mesh(
      new THREE_.SphereGeometry(13, 40, 28),
      new THREE_.MeshStandardMaterial({ color: 0x2b4a7a, roughness: 0.92, metalness: 0.05, fog: false })
    );
    planet.position.set(-22, 16, -78);
    layer.add(planet);
    const ring = new THREE_.Mesh(
      new THREE_.TorusGeometry(19, 1.1, 8, 72),
      new THREE_.MeshBasicMaterial({ color: 0x8fb6de, transparent: true, opacity: 0.32, fog: false })
    );
    ring.position.copy(planet.position);
    ring.rotation.set(Math.PI / 2 - 0.34, 0.22, 0.5);
    layer.add(ring);

    /* 悬浮陨石带：替掉路侧立柱，左右各一排，随机大小与自转 */
    const rockMat = new THREE_.MeshStandardMaterial({ color: 0x3b3f4d, roughness: 0.95, metalness: 0.08, flatShading: true });
    const rocks = [];
    for (let i = 0; i < 34; i++) {
      const s = 0.7 + Math.random() * 1.5;
      const rock = new THREE_.Mesh(new THREE_.IcosahedronGeometry(s, 0), rockMat);
      const side = i % 2 ? 1 : -1;
      rock.position.set(side * (6.4 + Math.random() * 3.4),
                        1.0 + Math.random() * 3.6,
                        8 - Math.floor(i / 2) * 4.4 - Math.random() * 2);
      rock.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
      rock.userData.spin = (Math.random() - 0.5) * 0.5;
      layer.add(rock); rocks.push(rock);
    }
    this.rocks = rocks;

    this.spaceLayer = layer;
    this.group.add(layer);
  }

  /* 太空主题的载具：几何体拼装的小飞船，替掉奔跑的木乃伊。 */
  _makeShip() {
    const g = new THREE_.Group();
    const hull = new THREE_.MeshStandardMaterial({ color: 0xdfe6f0, roughness: 0.42, metalness: 0.55 });
    const trim = new THREE_.MeshStandardMaterial({ color: 0xe8734a, roughness: 0.5, metalness: 0.32 });

    const body = new THREE_.Mesh(new THREE_.BoxGeometry(0.6, 0.32, 1.2), hull);
    g.add(body);

    const nose = new THREE_.Mesh(new THREE_.ConeGeometry(0.32, 0.6, 4), hull);
    nose.rotation.set(-Math.PI / 2, 0, Math.PI / 4);
    nose.position.set(0, 0, -0.86);
    g.add(nose);

    for (const sx of [-1, 1]) {
      const wing = new THREE_.Mesh(new THREE_.BoxGeometry(0.7, 0.055, 0.4), trim);
      wing.position.set(sx * 0.6, -0.02, 0.1);
      wing.rotation.z = sx * -0.14;
      g.add(wing);
      const fin = new THREE_.Mesh(new THREE_.BoxGeometry(0.05, 0.26, 0.32), trim);
      fin.position.set(sx * 0.21, 0.17, 0.48);
      g.add(fin);
    }

    const glass = new THREE_.Mesh(new THREE_.SphereGeometry(0.21, 14, 10),
      new THREE_.MeshStandardMaterial({ color: 0x4ad6ff, emissive: 0x1a6a8a, emissiveIntensity: 1.4,
                                        roughness: 0.12, metalness: 0.9 }));
    glass.position.set(0, 0.17, -0.3);
    glass.scale.set(1, 0.72, 1.5);
    g.add(glass);

    const flame = new THREE_.Mesh(new THREE_.ConeGeometry(0.15, 0.72, 8),
      new THREE_.MeshBasicMaterial({ color: 0x4ad6ff, transparent: true, opacity: 0.85 }));
    flame.rotation.x = Math.PI / 2;
    flame.position.set(0, 0, 0.86);
    g.add(flame);

    /* 引擎辉光：尾焰外面再叠一片径向渐变，速度越快越亮 */
    const gc = document.createElement('canvas');
    gc.width = gc.height = 64;
    const g2 = gc.getContext('2d');
    const grd = g2.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, 'rgba(190,244,255,0.95)');
    grd.addColorStop(0.42, 'rgba(74,214,255,0.38)');
    grd.addColorStop(1, 'rgba(74,214,255,0)');
    g2.fillStyle = grd; g2.fillRect(0, 0, 64, 64);
    const gtex = new THREE_.CanvasTexture(gc);
    const glow = new THREE_.Mesh(new THREE_.PlaneGeometry(0.78, 0.78),
      new THREE_.MeshBasicMaterial({ map: gtex, transparent: true, depthWrite: false,
        blending: THREE_.AdditiveBlending, opacity: 0.72 }));
    glow.position.set(0, 0, 0.52);   // 贴住尾焰根部，别在船底下投影成一颗「灯」
    g.add(glow);

    g.userData.flame = flame;
    g.userData.glow = glow;
    return g;
  }

  /* 太空速度线：细长光条从远处扫向镜头，给冲刺一个可读的速度参照 */
  _buildStreaks() {
    this.streaks = [];
    for (let i = 0; i < 24; i++) {
      const near = i < 8;
      /* 每条独立材质：要按前近距离单独淡出，共用材质做不到 */
      const mat = new THREE_.MeshBasicMaterial({ color: 0xa8d8ff, transparent: true,
        opacity: 0.4, blending: THREE_.AdditiveBlending, depthWrite: false });
      const s = new THREE_.Mesh(new THREE_.BoxGeometry(near ? 0.045 : 0.03, near ? 0.045 : 0.03,
        (near ? 3.4 : 2.4) + Math.random() * 2.6), mat);
      s.position.set((Math.random() < 0.5 ? -1 : 1) * ((near ? 2.8 : 3.4) + Math.random() * 2.6),
                     0.6 + Math.random() * 3.2, -42 + Math.random() * 34);
      this.group.add(s);
      this.streaks.push(s);
    }
  }

  _buildHero() {
    const holder = new THREE_.Group();
    this.hero = holder;
    this.placeholder = makeMummy();
    this.placeholder.scale.setScalar(HERO_H / 2.1);
    holder.add(this.placeholder);

    this.ship = this._makeShip();
    this.ship.visible = false;
    holder.add(this.ship);

    this.group.add(holder);
    this._syncHeroMode();

    loadManifest().then((man) => {
      const path = modelPath(man, 'mummy');
      if (!path) return;
      loadModel(path, HERO_H, Math.PI / 2).then((m) => {
        if (!m) return;
        holder.remove(this.placeholder);
        holder.add(m.object);
        this.model = m; this.model.current = null;
        if (m.actions.run) crossFade(m, 'run', 0.2);
        this._syncHeroMode();
      });
    });
  }

  /* 太空主题跑飞船，其余主题跑角色，三者的可见性在此统一 */
  _syncHeroMode() {
    const space = !!this.isSpace;
    if (this.ship) this.ship.visible = space;
    if (this.placeholder && this.placeholder.parent) this.placeholder.visible = !space;
    if (this.model && this.model.object) this.model.object.visible = !space;
  }

  /* ---------------- 接触阴影：贴地黑斑，压掉悬浮感 ---------------- */
  _shadowTex() {
    if (this._shTex) return this._shTex;
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    const grd = g.createRadialGradient(32, 32, 2, 32, 32, 31);
    grd.addColorStop(0, 'rgba(0,0,0,0.66)');
    grd.addColorStop(0.5, 'rgba(0,0,0,0.3)');
    grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
    this._shTex = new THREE_.CanvasTexture(c);
    return this._shTex;
  }

  _buildShadows() {
    const tex = this._shadowTex();
    const mat = new THREE_.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0.9 });

    this.heroShadow = new THREE_.Mesh(new THREE_.PlaneGeometry(1, 1), mat.clone());
    this.heroShadow.rotation.x = -Math.PI / 2;
    this.heroShadow.position.set(0, 0.03, 0);
    this.group.add(this.heroShadow);

    this.crateShadow = new THREE_.InstancedMesh(new THREE_.PlaneGeometry(1, 1), mat.clone(), 8);
    this.crateShadow.instanceMatrix.setUsage(THREE_.DynamicDrawUsage);
    this.crateShadow.frustumCulled = false;
    const d = this._dummy || new THREE_.Object3D();
    d.position.set(0, 0.028, 0);
    d.rotation.set(-Math.PI / 2, 0, 0);
    d.scale.set(1.9, 1.9, 1);
    d.updateMatrix();
    for (let i = 0; i < 8; i++) this.crateShadow.setMatrixAt(i, d.matrix);
    this.group.add(this.crateShadow);
  }

  _buildPools() {
    /* 陨石本体：二十面体 + 平直着色，代替原来的木箱。 */
    for (let i = 0; i < 8; i++) {
      const s = 0.92 + (i % 4) * 0.05;
      const rockMat = new THREE_.MeshStandardMaterial({
        color: 0x6c6256, roughness: 0.95, metalness: 0.05, flatShading: true
      });
      const m = new THREE_.Mesh(new THREE_.IcosahedronGeometry(1.04 * s, 1), rockMat);
      /* 单词贴片：贴在陨石正面的全息屏。半径 1.04，贴片压在 1.08 处才不被球体吃掉 */
      const label = new THREE_.Mesh(new THREE_.PlaneGeometry(1.32, 1.32),
        new THREE_.MeshBasicMaterial({ transparent: true, depthWrite: false }));
      label.position.z = 1.08;
      m.add(label);
      /* 独立大词牌：宽 2.6，悬浮在陨石上方 2.6 单位 */
      const board = new Board(2.6);
      board.mesh.position.set(0, 2.6, 0);
      m.add(board.mesh);
      m.visible = false;
      m.userData.label = label;
      m.userData.board = board;
      m.userData.rock = m;
      this.group.add(m);
      this.crates.push(m);
    }
    for (let i = 0; i < 12; i++) {
      const c = new THREE_.Mesh(new THREE_.CylinderGeometry(0.32, 0.32, 0.06, 20),
        new THREE_.MeshBasicMaterial({ color: 0xffd24a }));
      c.rotation.x = Math.PI / 2; c.visible = false;
      this.group.add(c); this.pickups.push(c);
    }

    /* 物理碎块：命中时 18 块带旋转飞散，用 InstancedMesh 只占 1 个 draw call */
    this.chunkMesh = new THREE_.InstancedMesh(
      new THREE_.BoxGeometry(0.26, 0.22, 0.3),
      new THREE_.MeshStandardMaterial({ color: 0x8a6a42, roughness: 0.9, metalness: 0.05 }),
      18
    );
    this.chunkMesh.instanceMatrix.setUsage(THREE_.DynamicDrawUsage);
    this.chunkMesh.frustumCulled = false;
    this.chunkMesh.visible = false;
    this.group.add(this.chunkMesh);
    for (let i = 0; i < 18; i++) {
      this.chunks.push({
        p: new THREE_.Vector3(), v: new THREE_.Vector3(),
        q: new THREE_.Quaternion(), w: new THREE_.Vector3(), life: 0
      });
    }

    /* 目标箱高亮光圈 */
    this.halo = new THREE_.Mesh(new THREE_.TorusGeometry(1.15, 0.05, 10, 40),
      new THREE_.MeshBasicMaterial({ color: 0x7fe9ff, transparent: true, opacity: 0.9 }));
    this.halo.visible = false;
    this.group.add(this.halo);
  }

  _labelTex(word) {
    const key = word && (word.id || word.en);
    if (!key) return null;
    if (this.texCache[key]) return this.texCache[key];
    const c = document.createElement('canvas');
    c.width = 256; c.height = 256;
    const g = c.getContext('2d');
    g.fillStyle = '#16222c'; g.fillRect(0, 0, 256, 256);
    g.strokeStyle = '#ffd24a'; g.lineWidth = 10; g.strokeRect(6, 6, 244, 244);
    g.fillStyle = '#ffffff';
    g.font = '900 ' + (String(word.en).length > 4 ? 70 : 96) + 'px "Trebuchet MS", sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(String(word.en).toUpperCase(), 128, 112);
    g.fillStyle = '#ffd97a';
    g.font = '700 40px "PingFang SC", "Microsoft YaHei", sans-serif';
    g.fillText(String(word.zh || ''), 128, 196);
    const tex = new THREE_.CanvasTexture(c);
    tex.colorSpace = THREE_.SRGBColorSpace;
    this.texCache[key] = tex;
    return tex;
  }

  setTheme(name) {
    const th = THEMES[name] || THEMES.metro;
    this.theme = th;
    this.fog.color.setHex(th.fog);
    this.fog.density = th.density;
    this.ground.material.color.setHex(th.ground);
    this.lineMat.color.setHex(th.line);
    this.key.color.setHex(th.light);
    if (this.spaceLayer) this.spaceLayer.visible = !!th.space;
    /* 太空里跑道不要金属反光，免得整条发灰 */
    if (this.ground.material) {
      this.ground.material.roughness = th.space ? 1.0 : 0.86;
      this.ground.material.metalness = th.space ? 0.0 : 0.12;
    }
    this._paintTunnel();
    this.isSpace = !!th.space;
    this._syncHeroMode();
  }

  /* 命中爆裂：18 块带初速度与角速度的碎块，走真实重力 */
  burst(x, y, z) {
    for (let i = 0; i < this.chunks.length; i++) {
      const c = this.chunks[i];
      c.p.set(x + (Math.random() - 0.5) * 0.7, y + (Math.random() - 0.5) * 0.7, z + (Math.random() - 0.5) * 0.7);
      c.v.set((Math.random() - 0.5) * 7.5, 2.4 + Math.random() * 5.4, (Math.random() - 0.5) * 7.5 - 1.5);
      c.w.set((Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12);
      c.q.set(0, 0, 0, 1);
      c.life = 0.95;
    }
    this.chunkMesh.visible = true;
    this.lastHit.set(x, y, z);
  }

  /* 吸附金币：从击中点抛物线飞向角色胸口 */
  flyCoin(from) {
    const m = new THREE_.Mesh(new THREE_.CylinderGeometry(0.28, 0.28, 0.05, 16),
      new THREE_.MeshBasicMaterial({ color: 0xffd24a }));
    m.rotation.x = Math.PI / 2;
    m.position.copy(from);
    this.group.add(m);
    this.flying.push({
      m, t: 0,
      from: from.clone(),
      mid: new THREE_.Vector3(from.x * 0.35 + this.heroX * 0.35, from.y + 2.1, from.z * 0.45 - 1.4)
    });
  }

  /* ---------------- 追尾相机 ---------------- */
  _placeCamera(dt, t, snap) {
    const cam = this.sm.camera, p = this.sm.portrait;
    const back = p ? 5.35 : 5.7;
    const height = p ? 2.7 : 2.55;

    /* 横向阻尼跟随：比角色慢半拍，转向时才有「甩」的感觉 */
    const wantX = this.heroX * 0.52;
    const k = snap ? 1 : Math.min(1, dt * 4.2);
    this.camX += (wantX - this.camX) * k;

    /* 侧倾：跟着横向速度走，不是跟着位置走，回正才有弹性 */
    const vx = (this.heroX - (this._prevHeroX || 0)) * 6;
    this._prevHeroX = this.heroX;
    const wantRoll = -vx * 0.09 - this.heroX * 0.012;
    this.camRoll += (wantRoll - this.camRoll) * (snap ? 1 : Math.min(1, dt * 3.4));

    /* 震屏：失误 / 撞错时短促抖动，指数衰减 */
    let sx = 0, sy = 0;
    if (this.shake > 0) {
      this.shake = Math.max(0, this.shake - dt);
      const a = this.shake * this.shake;
      sx = Math.sin(t * 78) * a * 0.26;
      sy = Math.cos(t * 61) * a * 0.2;
    }

    cam.position.set(this.camX + sx, height + this.heroY * 0.42 + sy, back);
    cam.lookAt(this.camX * 0.75, 1.16 + this.heroY * 0.55, -7);
    cam.rotation.z += this.camRoll + sx * 0.12;
  }

  onEnter() {
    const p = this.sm.portrait;
    this.fovBase = p ? 62 : 58;
    this.sm.scene.fog = this.fog;
    this.seen = {};
    this.camX = this.heroX * 0.52;
    this.camRoll = 0;
    this.shake = 0;
    this._placeCamera(0, 0, true);
  }
  onResize() { this.onEnter(); }

  /* 离开跑酷必须把镜头复位：FOV 会被推到 70+、还带着侧倾，
     不复位的话回到大厅会继承一个「广角歪脖子」的机位 */
  onExit() {
    const cam = this.sm.camera;
    cam.fov = this.sm.baseFov || (this.sm.portrait ? 62 : 44);
    cam.updateProjectionMatrix();
    cam.rotation.z = 0;
  }

  sync(pk) {
    if (!pk) return;
    this.pk = pk;
    const hx = Number.isFinite(pk.heroX) ? pk.heroX : 0;
    const target = Math.max(-1, Math.min(1, hx)) * 2.2;
    this.heroX += (target - this.heroX) * 0.3;
    this.heroY += ((pk.poseJump || 0) * 1.5 - this.heroY) * 0.4;
    this.hero.position.set(this.heroX, this.heroY, 0);
    this.poseState = (pk.poseJump > 0.15) ? 'jump' : ((pk.poseSlide > 0.15) ? 'slide' : 'run');

    /* 失误：撞错箱子/路障 —— 短促 3D 震屏 */
    const wrongs = pk.wrongs | 0;
    if (wrongs > this.wrongs) {
      this.wrongs = wrongs;
      this.shake = 0.42;
    }

    const objs = pk.objects || [];
    let near = null;
    for (let i = 0; i < this.crates.length; i++) {
      const m = this.crates[i], o = objs[i];
      if (!o) { m.visible = false; continue; }
      /* 判定发生在 z≈0 那一瞬，引擎会同时把 z 打成 -0.4 并标记 resolved；
         所以必须先判 resolved 再判 z，否则永远看不到「刚命中」的那一帧 */
      const key = (pk.waveIndex | 0) + ':' + i;
      if (o.resolved) { m.visible = false; continue; }
      if (o.z < 0) { m.visible = false; continue; }
      m.visible = true;
      m.position.set(LANE_X[Math.max(0, Math.min(2, o.lane))], 1.0, -(o.z * TRACK_LEN));
      /* 陨石保持岩灰底色，只用色温区分玩法：金色小词 / 橙色待答 / 普通灰岩 */
      m.material.color.setHex(o.kind === 'gold' ? 0xd9b04a : (o.isAsk ? 0xb8724a : 0x6c6256));
      const tex = this._labelTex(o.word);
      if (tex && m.userData.label.material.map !== tex) {
        m.userData.label.material.map = tex;
        m.userData.label.material.needsUpdate = true;
      }
      m.userData.board.setWord(o.word, !!o.isAsk);
      m.userData.isAsk = !!o.isAsk;
      m.userData.board.mesh.material.color.set(o.isAsk ? 0xfff0c0 : 0xffffff);
      if (o.isAsk && (!near || o.z < near.z)) near = { o, m };
    }

    /* 命中判定在引擎那一帧内完成（resolved + z=-0.4 + 换下一波），
       3D 这边几乎抓不到「刚命中」的中间态；改用 combo 上升沿做触发，
       爆点取上一帧目标箱的真实位置，最后一眼看见它在哪就炸在哪 */
    const comboNow = pk.combo | 0;
    if (comboNow > this.lastCombo && this._lastAskPos) {
      this.burst(this._lastAskPos.x, 0.95, this._lastAskPos.z);
      this.hitStop = 0.06;
      bus.emit('runner:hit', { word: this._lastAskWord, gold: false });
    }
    this.lastCombo = comboNow;
    if (near) {
      this._lastAskPos = { x: near.m.position.x, z: near.m.position.z };
      this._lastAskWord = near.o.word;
    }

    /* 词牌朝向相机 + 目标词脉冲；按距离放大，远处也能一眼读清 */
    const cam = this.sm.camera;
    const now = performance.now() / 1000;
    for (let i = 0; i < this.crates.length; i++) {
      const m = this.crates[i];
      if (!m.visible || !m.userData.board) continue;
      const d = m.position.distanceTo(cam.position);
      const far = Math.max(1, Math.min(6, d / 6));   // 近似恒定屏幕尺寸
      m.userData.board.update(cam, now, m.userData.isAsk, pk.btWave >= 0);
      /* 陨石正面的单词屏跟着相机转，任何角度看都是正的 */
      if (m.userData.label) m.userData.label.quaternion.copy(cam.quaternion);
      /* 近处看陨石上的贴片就够了，大词牌只在远处补可读性；待答题始终挂牌 */
      m.userData.board.mesh.visible = m.userData.isAsk;
      m.userData.board.mesh.scale.multiplyScalar(far / (m.userData.far || 1));
      m.userData.board.mesh.position.y = 2.6 + (far - 1) * 0.45;
      m.userData.far = far;
    }

    /* 接触阴影：贴在箱子正下方的地面上（隐藏的挪到雾外） */
    const sd = this._dummy;
    for (let i = 0; i < this.crates.length; i++) {
      const m = this.crates[i];
      if (!m.visible) {
        sd.position.set(0, 0.028, 60);
        sd.rotation.set(-Math.PI / 2, 0, 0);
        sd.scale.set(0.001, 0.001, 1);
      } else {
        const d = m.position.distanceTo(cam.position);
        const s = 1.9 + (d - 8) * 0.012;
        sd.position.set(m.position.x, 0.028, m.position.z);
        sd.rotation.set(-Math.PI / 2, 0, 0);
        sd.scale.set(s, s, 1);
      }
      sd.updateMatrix();
      this.crateShadow.setMatrixAt(i, sd.matrix);
    }
    this.crateShadow.instanceMatrix.needsUpdate = true;

    /* 子弹时间：目标箱光圈 */
    this.bt = pk.btWave >= 0 && !!near;
    if (this.bt) {
      this.halo.visible = true;
      this.halo.position.set(near.m.position.x, 0.75, near.m.position.z + 0.8);
    } else {
      this.halo.visible = false;
    }

    const picks = pk.pickups || [];
    for (let i = 0; i < this.pickups.length; i++) {
      const c = this.pickups[i], p = picks[i];
      if (!p) { c.visible = false; continue; }
      c.visible = true;
      /* 金币压低到箱面下半区以下，避免遮住词面 */
      c.position.set(LANE_X[Math.max(0, Math.min(2, (p.lane | 0) + 1))], 0.34, -(p.z * TRACK_LEN));
      c.rotation.z += 0.1;
    }

    /* 金币数增加 -> 从刚才的命中点抛物线吸附进胸口 */
    const coins = pk.coins | 0;
    if (coins > this.lastCoins) {
      const from = this.lastHit.z < -1
        ? this.lastHit.clone().setY(1.15)
        : new THREE_.Vector3(this.heroX, 1.15, -5);
      this.flyCoin(from);
    }
    this.lastCoins = coins;
  }

  update(dt, t) {
    /* 命中顿帧：冻结本层动画 60ms，模拟层本来也停了 */
    if (this.hitStop > 0) { this.hitStop -= dt; return; }

    /* 速度：由引擎的 dz 反推，隧道与木箱严格同速（子弹时间一起慢） */
    const pk = this.pk;
    if (pk && pk.lastDz > 0) {
      const s = (pk.lastDz / Math.max(0.004, dt)) * TRACK_LEN;
      this.speed += (Math.max(6, Math.min(72, s)) - this.speed) * Math.min(1, dt * 6);
    }

    /* 隧道滚动：和木箱用同一套参数（bgScroll），不会前后错位 */
    this._scrollTunnel((pk && pk.bgScroll ? pk.bgScroll : 0) * TRACK_LEN);

    /* 太空层：陨石缓缓自转，星野不动（远到看不出视差） */
    if (this.spaceLayer && this.spaceLayer.visible && this.rocks) {
      for (let i = 0; i < this.rocks.length; i++) {
        const r = this.rocks[i], s = r.userData.spin || 0;
        r.rotation.y += s * dt;
        r.rotation.x += s * 0.45 * dt;
      }
    }

    if (this.isSpace && this.ship) {
      /* 飞船：匀速浮动、横移侧倾、尾焰脉动 */
      this.ship.position.y = (this.sm.portrait ? 0.12 : 0.27) + Math.sin(t * 2.1) * 0.055;
      this.ship.rotation.z = -this.heroX * 0.06;
      this.ship.rotation.x = Math.sin(t * 1.7) * 0.02;
      const fl = this.ship.userData.flame;
      if (fl) {
        const w = Math.sin(t * 22);
        fl.scale.set(0.86 + w * 0.12, 1, 1 + w * 0.18);
        fl.material.opacity = 0.72 + Math.sin(t * 18) * 0.18;
      }
      const gl = this.ship.userData.glow;
      if (gl) {
        const k = 0.85 + Math.sin(t * 16) * 0.12;
        gl.scale.setScalar(k);
        gl.material.opacity = 0.72 + Math.sin(t * 18) * 0.2;
      }
      /* 速度线：越跑越快，收尾更快 */
      if (this.streaks) {
        const spd = this.speed * 1.4;
        for (let i = 0; i < this.streaks.length; i++) {
          const st2 = this.streaks[i];
          st2.position.z += spd * dt;
          /* 只允许在镜头前 -8 以外出现：再近就变成一大条白杠横过画面 */
          if (st2.position.z > -8) {
            st2.position.z = -44 - Math.random() * 10;
            st2.position.x = (Math.random() < 0.5 ? -1 : 1) * (2.8 + Math.random() * 2.8);
            st2.position.y = 0.6 + Math.random() * 3.2;
          }
          const fade = Math.max(0, Math.min(1, (-st2.position.z - 10) / 12));
          st2.material.opacity = (0.34 + Math.min(0.26, spd / 110)) * fade;
        }
      }
      if (this.model && this.model.mixer) this.model.mixer.update(dt);
    } else if (this.model) {
      if (this.model.mixer) {
        this.model.mixer.update(dt);
        const st = this.poseState === 'jump' ? 'jump' : (this.poseState === 'slide' ? 'idle' : 'run');
        crossFade(this.model, st, 0.2);
      } else {
        proceduralMotion(this.model.object, this.poseState === 'jump' ? 'jump' : 'run', t);
      }
    } else {
      poseMummy(this.placeholder, this.poseState || 'run', t, dt);
    }

    /* 角色接触阴影：跳起来时缩小变淡 */
    if (this.heroShadow) {
      const lift = Math.max(0, this.heroY);
      const k = Math.max(0.45, 1 - lift * 0.42);
      this.heroShadow.position.set(this.heroX, 0.03, 0);
      this.heroShadow.scale.set(1.85 * k, 1.55 * k, 1);
      this.heroShadow.material.opacity = 0.55 * k;
    }

    /* FOV：加速 + 连击 -> 平滑拉宽；子弹时间反收窄 */
    const cam = this.sm.camera;
    const boost = Math.max(0, Math.min(1, (this.speed - 20) / 34));
    const combo = Math.max(0, Math.min(0.4, ((pk && pk.combo) | 0) * 0.07));
    let want = this.fovBase + boost * 12 + combo * 14 - (this.bt ? 6 : 0);
    if (Math.abs(cam.fov - want) > 0.05) {
      cam.fov += (want - cam.fov) * Math.min(1, dt * 4.5);
      cam.updateProjectionMatrix();
    }

    /* 金币吸附：二次贝塞尔，末段加速收进胸口 */
    for (let i = this.flying.length - 1; i >= 0; i--) {
      const f = this.flying[i];
      f.t += dt * 2.3;
      const k = Math.min(1, f.t);
      const e = k * k;
      const chest = new THREE_.Vector3(this.heroX, 1.05 + this.heroY * 0.8, 0.15);
      f.m.position.lerpVectors(f.from, f.mid, k);
      f.m.position.lerpVectors(f.m.position, chest, e);
      f.m.scale.setScalar(1 - e * 0.55);
      f.m.rotation.z += 0.32;
      if (k >= 1) { this.group.remove(f.m); this.flying.splice(i, 1); }
    }

    /* 物理碎块：重力 + 角速度 + 末尾缩没 */
    let anyChunk = false;
    for (let i = 0; i < this.chunks.length; i++) {
      const c = this.chunks[i];
      if (c.life <= 0) continue;
      anyChunk = true;
      c.life -= dt;
      c.v.y -= 11.5 * dt;
      c.p.addScaledVector(c.v, dt);
      if (c.p.y < 0.12) { c.p.y = 0.12; c.v.y *= -0.34; c.v.x *= 0.72; c.v.z *= 0.72; }
      const wl = c.w.length() || 1;
      const tmpQ = new THREE_.Quaternion().setFromAxisAngle(
        new THREE_.Vector3(c.w.x / wl, c.w.y / wl, c.w.z / wl), wl * dt);
      c.q.premultiply(tmpQ);
      const sc = Math.min(1, Math.max(0, c.life / 0.4));
      const d = this._dummy;
      d.position.copy(c.p);
      d.quaternion.copy(c.q);
      d.scale.set(sc, sc, sc);
      d.updateMatrix();
      this.chunkMesh.setMatrixAt(i, d.matrix);
    }
    if (anyChunk) this.chunkMesh.instanceMatrix.needsUpdate = true;
    else this.chunkMesh.visible = false;

    this._placeCamera(dt, t, false);
  }
}
