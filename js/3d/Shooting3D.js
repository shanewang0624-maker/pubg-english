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

export default class Shooting3D {
  constructor(sm) {
    this.sm = sm;
    this.group = new THREE_.Group();
    this.coverGroup = new THREE_.Group();   // 只对掩体做射线，避免打中尘埃/灯
    this.theme = THEMES.metro;
    this.drones = [];
    this.seen = {};
    this.tracers = [];
    this.st = null;
    this.sway = 0;
    /* 枪口追踪：aimWorld 是枪口指向的世界坐标，aimHold > 0 表示刚点过某张卡 */
    this.aimWorld = new THREE_.Vector3(0, 2, -8);
    this.aimHold = 0;
    this._gunT = 0;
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
    /* 日间暖沙雾：远景发白发暖，和晴空天幕衔接 */
    this.fog = new THREE_.FogExp2(0xe8cca0, 0.011);

    /* 地面：沥青 / 砂石颗粒 + 战术标线，带 bump 与 roughness */
    const gnd = this._groundTex();
    const floor = new THREE_.Mesh(new THREE_.PlaneGeometry(70, 150),
      new THREE_.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0.1,
        map: gnd.map, bumpMap: gnd.bump, bumpScale: 0.05, roughnessMap: gnd.rough }));
    floor.rotation.x = -Math.PI / 2; floor.position.set(0, GROUND_Y, -46);
    this.group.add(floor);

    const st = this._stoneTex();
    /* 砖块按 0.5 m 一级排：19 m 的胸墙铺 8 遍，砖缝才不会大得像城墙 */
    const wm = st.map.clone(); wm.needsUpdate = true; wm.repeat.set(8, 1.6);
    const wb = st.bump.clone(); wb.needsUpdate = true; wb.repeat.set(8, 1.6);
    const wr = st.rough.clone(); wr.needsUpdate = true; wr.repeat.set(8, 1.6);
    this.wallMat = new THREE_.MeshStandardMaterial({ color: 0xe4d8c0, roughness: 1, metalness: 0.04,
      map: wm, bumpMap: wb, bumpScale: 0.09, roughnessMap: wr });
    this.accentMat = new THREE_.MeshBasicMaterial({ color: th.accent, transparent: true, opacity: 0.75 });

    this.skyTex = this._daySkyTex();

    this.group.add(this.coverGroup);
    this._buildCover();
    this._buildDust();

    /* 警戒线：贴地光带 */
    this.lineMat = new THREE_.MeshBasicMaterial({ color: th.accent, transparent: true, opacity: 0.6 });
    const line = new THREE_.Mesh(new THREE_.PlaneGeometry(44, 0.1), this.lineMat);
    line.rotation.x = -Math.PI / 2; line.position.set(0, 0.03, -5.5);
    this.group.add(line);

    /* 日间布光：暖白天光 + 冷蓝天空反射 + 一盏弱补光提暗部 */
    this.sun = new THREE_.DirectionalLight(0xfff4dc, 1.85);
    this.sun.position.set(9, 16, 7);
    this.sun.target.position.set(0, 0, -12);
    this.group.add(this.sun, this.sun.target);
    this.group.add(new THREE_.HemisphereLight(0x9ad1f5, 0xc89d66, 1.15));
    const fill = new THREE_.DirectionalLight(0xbcd8ef, 0.42);
    fill.position.set(-10, 6, -14);
    this.group.add(fill);
    /* 面向靶区的一点点暖反射，让军绿箱子不至于发闷 */
    const bounce = new THREE_.PointLight(0xffd7a0, 26, 30, 2);
    bounce.position.set(0, 2.4, -10);
    this.group.add(bounce);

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

        /* 枪口基准容器：pivot 的本地 +Z 就是枪管方向，
           lookAt 直接把 +Z 对准目标，枪口和弹道自然指哪打哪 */
        const pivot = new THREE_.Group();
        pivot.position.set(0.30, -0.24, -0.65);
        /* 默认隐藏：只在 _placeGun 里按 group.visible 打开，
           否则没进过靶场时，挂在相机上的枪和双手会飘进大厅 / 撤离页 */
        pivot.visible = false;
        /* 模型静止朝向 -Z（枪口），绕 Y 转 π 后枪口对齐 pivot 的 +Z */
        g2.rotation.set(0, Math.PI, 0);
        g2.position.set(0, 0, 0);
        /* 先在没有父级的情况下量包围盒：此时 matrixWorld 就是它自己的局部矩阵，
           量出来正好是「pivot 空间、scale=1」的尺寸，双手与瞄具才能按比例落位 */
        g2.updateMatrixWorld(true);
        let gbb = null;
        try { gbb = new THREE_.Box3().setFromObject(g2); } catch (e) { gbb = null; }
        pivot.add(g2);

        /* 枪口尖端：火光与曳光的唯一发射点 */
        const tip = new THREE_.Object3D();
        tip.name = 'muzzleTip';
        tip.position.set(0, 0.05, 0.62);
        pivot.add(tip);

        this.sm.scene.add(this.sm.camera);   // 相机进场景，子物体才会被渲染
        this.sm.camera.add(pivot);
        this.gunPivot = pivot;
        this.gunHolder = g2;
        this.gun = g2;
        this.muzzleTip = tip;
        this._realGun = true;
        /* 双手 / 瞄具挂在 pivot 下、与枪身同级：整把武器是一个刚体 */
        if (gbb && isFinite(gbb.min.z)) {
          try { this._buildGunRig(pivot, g2, gbb); } catch (e) { console.warn('[3D] 手部构建失败', e); }
        }
        this.gun.traverse((o) => {
          if (o.material && o.material.emissive && o.material.emissive.getHex() === 0) {
            o.material.emissive.setHex(0x120c06);
          }
        });
      });
    });

    /* 靶机地面接触阴影：6 个实例一次 draw call */
    this.droneShadow = new THREE_.InstancedMesh(new THREE_.PlaneGeometry(1, 1),
      new THREE_.MeshBasicMaterial({ map: this._softTex(), color: 0x000000,
        transparent: true, opacity: 0.38, depthWrite: false }), 6);
    this.droneShadow.instanceMatrix.setUsage(THREE_.DynamicDrawUsage);
    this.droneShadow.frustumCulled = false;
    this.group.add(this.droneShadow);
    for (let i = 0; i < 6; i++) {
      const dm = new THREE_.Object3D(); dm.scale.set(0.001, 0.001, 1); dm.updateMatrix();
      this.droneShadow.setMatrixAt(i, dm.matrix);
    }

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

    /* 命中特效池：细长火花射线 + 闪光环 + 烟尘（全部弃用方块） */
    const soft = this._softTex();
    this.rays = [];
    for (let i = 0; i < 16; i++) {
      const m = new THREE_.Mesh(new THREE_.PlaneGeometry(0.07, 0.6),
        new THREE_.MeshBasicMaterial({ map: soft, color: 0xffd88a, transparent: true, opacity: 0.95,
          blending: THREE_.AdditiveBlending, depthWrite: false }));
      m.visible = false;
      this.group.add(m);
      this.rays.push({ m, life: 0, v: new THREE_.Vector3() });
    }

    this.rings = [];
    for (let i = 0; i < 3; i++) {
      const m = new THREE_.Mesh(new THREE_.RingGeometry(0.4, 0.47, 28),
        new THREE_.MeshBasicMaterial({ color: 0xffc46a, transparent: true, opacity: 0,
          blending: THREE_.AdditiveBlending, depthWrite: false, side: THREE_.DoubleSide }));
      m.visible = false;
      this.group.add(m);
      this.rings.push({ m, life: 0 });
    }

    this.smoke = [];
    for (let i = 0; i < 4; i++) {
      const m = new THREE_.Mesh(new THREE_.PlaneGeometry(1, 1),
        new THREE_.MeshBasicMaterial({ map: soft, color: 0x9a978e, transparent: true, opacity: 0,
          depthWrite: false }));
      m.visible = false;
      this.group.add(m);
      this.smoke.push({ m, life: 0, drift: new THREE_.Vector3() });
    }
  }

  _cv(S) {
    const c = document.createElement('canvas');
    c.width = c.height = S;
    return c;
  }

  _aniso() {
    if (this._anisoMax) return this._anisoMax;
    let m = 1;
    try { m = Math.min(8, this.sm.renderer.capabilities.getMaxAnisotropy() || 1); } catch (e) { m = 1; }
    this._anisoMax = m;
    return m;
  }

  _tex(c, rep, srgb) {
    const t = new THREE_.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE_.RepeatWrapping;
    if (rep) t.repeat.set(rep[0], rep[1]);
    if (srgb) t.colorSpace = THREE_.SRGBColorSpace;
    t.anisotropy = this._aniso();
    return t;
  }

  /* 前景掩体：风化砖缝 + 混凝土颗粒 + 水渍，三张图共用同一套坐标 */
  _stoneTex() {
    if (this._stone) return this._stone;
    const S = 512;
    const cM = this._cv(S), cB = this._cv(S), cR = this._cv(S);
    const g = cM.getContext('2d'), b = cB.getContext('2d'), r = cR.getContext('2d');
    g.fillStyle = '#c9ba9c'; g.fillRect(0, 0, S, S);
    b.fillStyle = '#6c6c6c'; b.fillRect(0, 0, S, S);
    r.fillStyle = '#cccccc'; r.fillRect(0, 0, S, S);

    const BH = 52, BW = 116;
    for (let row = 0; row * BH < S + BH; row++) {
      const off = (row % 2) ? BW / 2 : 0;
      for (let x = -BW; x < S + BW; x += BW) {
        const bx = x + off + 3, by = row * BH + 3, bw = BW - 6, bh = BH - 6;
        const k = 0.84 + Math.random() * 0.28;
        g.fillStyle = 'rgb(' + Math.round(224 * k) + ',' + Math.round(207 * k) + ',' + Math.round(176 * k) + ')';
        g.fillRect(bx, by, bw, bh);
        g.fillStyle = 'rgba(255,255,255,0.05)'; g.fillRect(bx, by, bw, 5);
        g.fillStyle = 'rgba(0,0,0,0.07)'; g.fillRect(bx, by + bh - 5, bw, 5);
        const kb = Math.round(150 + Math.random() * 45);
        b.fillStyle = 'rgb(' + kb + ',' + kb + ',' + kb + ')';
        b.fillRect(bx, by, bw, bh);
        const kr = Math.round(118 + Math.random() * 46);
        r.fillStyle = 'rgb(' + kr + ',' + kr + ',' + kr + ')';
        r.fillRect(bx, by, bw, bh);
      }
    }
    /* 颗粒噪点：三张图同步撒，凹凸才有对应关系 */
    for (let i = 0; i < 15000; i++) {
      const x = Math.random() * S, y = Math.random() * S;
      g.fillStyle = Math.random() > 0.5 ? 'rgba(255,255,255,0.045)' : 'rgba(0,0,0,0.07)';
      g.fillRect(x, y, 2, 2);
      const v = Math.round(90 + Math.random() * 110);
      b.fillStyle = 'rgba(' + v + ',' + v + ',' + v + ',0.35)';
      b.fillRect(x, y, 2, 2);
      const rv = Math.round(150 + Math.random() * 80);
      r.fillStyle = 'rgba(' + rv + ',' + rv + ',' + rv + ',0.3)';
      r.fillRect(x, y, 2, 2);
    }
    /* 水渍风化 */
    for (let i = 0; i < 24; i++) {
      const x = Math.random() * S, y = Math.random() * S, rad = 22 + Math.random() * 60;
      const grd = g.createRadialGradient(x, y, 0, x, y, rad);
      grd.addColorStop(0, 'rgba(38,34,26,0.17)');
      grd.addColorStop(1, 'rgba(38,34,26,0)');
      g.fillStyle = grd; g.beginPath(); g.arc(x, y, rad, 0, 6.2832); g.fill();
      const rb = b.createRadialGradient(x, y, 0, x, y, rad);
      rb.addColorStop(0, 'rgba(50,50,50,0.3)');
      rb.addColorStop(1, 'rgba(50,50,50,0)');
      b.fillStyle = rb; b.beginPath(); b.arc(x, y, rad, 0, 6.2832); b.fill();
    }
    this._stone = {
      map: this._tex(cM, [2, 1], true),
      bump: this._tex(cB, [2, 1], false),
      rough: this._tex(cR, [2, 1], false)
    };
    return this._stone;
  }

  /* 集装箱：垂直波纹钢板 + 锈迹 + 战术编号 */
  _containerTex(hex) {
    if (!this._containers) this._containers = {};
    if (this._containers[hex]) return this._containers[hex];
    const S = 512;
    const cM = this._cv(S), cB = this._cv(S), cR = this._cv(S);
    const g = cM.getContext('2d'), b = cB.getContext('2d'), r = cR.getContext('2d');
    g.fillStyle = hex; g.fillRect(0, 0, S, S);
    b.fillStyle = '#7e7e7e'; b.fillRect(0, 0, S, S);
    r.fillStyle = '#5a5a5a'; r.fillRect(0, 0, S, S);

    for (let x = 0; x < S; x += 16) {
      const grd = g.createLinearGradient(x, 0, x + 16, 0);
      grd.addColorStop(0, 'rgba(0,0,0,0.3)');
      grd.addColorStop(0.45, 'rgba(255,255,255,0.14)');
      grd.addColorStop(0.55, 'rgba(255,255,255,0.08)');
      grd.addColorStop(1, 'rgba(0,0,0,0.32)');
      g.fillStyle = grd; g.fillRect(x, 0, 16, S);

      const bg = b.createLinearGradient(x, 0, x + 16, 0);
      bg.addColorStop(0, '#464646'); bg.addColorStop(0.5, '#dcdcdc'); bg.addColorStop(1, '#464646');
      b.fillStyle = bg; b.fillRect(x, 0, 16, S);

      const rg = r.createLinearGradient(x, 0, x + 16, 0);
      rg.addColorStop(0, '#787878'); rg.addColorStop(0.5, '#363636'); rg.addColorStop(1, '#787878');
      r.fillStyle = rg; r.fillRect(x, 0, 16, S);
    }
    /* 锈迹：往锈斑处同时抬 bump、抬粗糙度 */
    for (let i = 0; i < 90; i++) {
      const x = Math.random() * S, y = Math.random() * S, rad = 6 + Math.random() * 26;
      const grd = g.createRadialGradient(x, y, 0, x, y, rad);
      grd.addColorStop(0, 'rgba(126,64,26,0.55)');
      grd.addColorStop(1, 'rgba(126,64,26,0)');
      g.fillStyle = grd; g.beginPath(); g.arc(x, y, rad, 0, 6.2832); g.fill();
      const rb = b.createRadialGradient(x, y, 0, x, y, rad);
      rb.addColorStop(0, 'rgba(210,210,210,0.5)');
      rb.addColorStop(1, 'rgba(210,210,210,0)');
      b.fillStyle = rb; b.beginPath(); b.arc(x, y, rad, 0, 6.2832); b.fill();
      const rr = r.createRadialGradient(x, y, 0, x, y, rad);
      rr.addColorStop(0, 'rgba(215,215,215,0.6)');
      rr.addColorStop(1, 'rgba(215,215,215,0)');
      r.fillStyle = rr; r.beginPath(); r.arc(x, y, rad, 0, 6.2832); r.fill();
    }
    /* 战术编号 / 标贴 */
    g.save();
    g.globalAlpha = 0.55;
    g.fillStyle = '#e6e2d4';
    g.font = 'bold 104px "Arial Black", Arial, sans-serif';
    g.fillText('7.62', 46, 300);
    g.font = 'bold 30px Consolas, monospace';
    g.fillText('CARGO 142', 48, 356);
    g.globalAlpha = 0.32;
    g.strokeStyle = '#e6e2d4'; g.lineWidth = 4;
    g.strokeRect(40, 200, 210, 176);
    g.restore();
    /* 边缘做旧 */
    const edge = g.createLinearGradient(0, S - 90, 0, S);
    edge.addColorStop(0, 'rgba(0,0,0,0)');
    edge.addColorStop(1, 'rgba(0,0,0,0.45)');
    g.fillStyle = edge; g.fillRect(0, S - 90, S, 90);

    const out = {
      map: this._tex(cM, [2, 1], true),
      bump: this._tex(cB, [2, 1], false),
      rough: this._tex(cR, [2, 1], false)
    };
    this._containers[hex] = out;
    return out;
  }

  /* 地面：沥青 / 砂石颗粒 + 战术标线 */
  _groundTex() {
    if (this._ground) return this._ground;
    const S = 512;
    const cM = this._cv(S), cB = this._cv(S), cR = this._cv(S);
    const g = cM.getContext('2d'), b = cB.getContext('2d'), r = cR.getContext('2d');
    g.fillStyle = '#b6ac9a'; g.fillRect(0, 0, S, S);
    b.fillStyle = '#707070'; b.fillRect(0, 0, S, S);
    r.fillStyle = '#d2d2d2'; r.fillRect(0, 0, S, S);

    for (let i = 0; i < 30000; i++) {
      const x = Math.random() * S, y = Math.random() * S;
      const a = 0.03 + Math.random() * 0.1;
      g.fillStyle = Math.random() > 0.45 ? 'rgba(255,250,238,' + a + ')' : 'rgba(96,84,66,' + a + ')';
      const sz = Math.random() > 0.9 ? 3 : 1.6;
      g.fillRect(x, y, sz, sz);
      const v = Math.round(70 + Math.random() * 120);
      b.fillStyle = 'rgba(' + v + ',' + v + ',' + v + ',0.3)';
      b.fillRect(x, y, sz, sz);
      const rv = Math.round(160 + Math.random() * 70);
      r.fillStyle = 'rgba(' + rv + ',' + rv + ',' + rv + ',0.25)';
      r.fillRect(x, y, sz, sz);
    }
    /* 油渍 */
    for (let i = 0; i < 12; i++) {
      const x = Math.random() * S, y = Math.random() * S, rad = 30 + Math.random() * 70;
      const grd = g.createRadialGradient(x, y, 0, x, y, rad);
      grd.addColorStop(0, 'rgba(8,10,12,0.4)');
      grd.addColorStop(1, 'rgba(8,10,12,0)');
      g.fillStyle = grd; g.beginPath(); g.arc(x, y, rad, 0, 6.2832); g.fill();
    }
    /* 褪色的黄色警戒线，沿一块砖的边铺 */
    g.save();
    g.globalAlpha = 0.55;
    g.fillStyle = '#e8c14a';
    g.fillRect(0, S * 0.5 - 8, S, 16);
    g.globalAlpha = 0.2;
    g.fillRect(0, S * 0.5 + 12, S, 6);
    g.restore();

    this._ground = {
      map: this._tex(cM, [16, 34], true),
      bump: this._tex(cB, [16, 34], false),
      rough: this._tex(cR, [16, 34], false)
    };
    return this._ground;
  }

  /* 黑黄战术警示斜纹（压在胸墙顶部的一条） */
  _hazardTex() {
    if (this._hazard) return this._hazard;
    const W = 256, H = 64;
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const g = c.getContext('2d');
    g.fillStyle = '#e8c33c'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#16181c';
    for (let x = -H; x < W + H; x += 44) {
      g.beginPath();
      g.moveTo(x, 0); g.lineTo(x + 22, 0); g.lineTo(x + 22 + H, H); g.lineTo(x + H, H);
      g.closePath(); g.fill();
    }
    const t = this._tex(c, [8, 1], true);
    this._hazard = t;
    return t;
  }

  /* 柔光圆点：尘埃 / 烟尘共用，彻底替掉方块粒子 */
  _softTex() {
    if (this._soft) return this._soft;
    const c = this._cv(64);
    const g = c.getContext('2d');
    const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(0.35, 'rgba(255,255,255,0.55)');
    grd.addColorStop(0.72, 'rgba(255,255,255,0.14)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
    this._soft = new THREE_.CanvasTexture(c);
    return this._soft;
  }

  /* 木乃伊绷带：一圈圈缠上去的米白布条，缝口压暗、布纹起凹凸 */
  _bandageTex() {
    if (this._bnd) return this._bnd;
    const S = 256;
    const cM = this._cv(S), cB = this._cv(S);
    const g = cM.getContext('2d'), b = cB.getContext('2d');
    g.fillStyle = '#cfc4a8'; g.fillRect(0, 0, S, S);
    b.fillStyle = '#8a8a8a'; b.fillRect(0, 0, S, S);
    const step = 22;
    for (let y = -step; y < S + step; y += step) {
      const wob = Math.sin(y * 0.13) * 3;
      g.save(); g.translate(0, y + wob);
      const grd = g.createLinearGradient(0, 0, 0, step);
      grd.addColorStop(0, '#f2e9cd');
      grd.addColorStop(0.55, '#d9cdae');
      grd.addColorStop(0.92, '#b8ab8b');
      grd.addColorStop(1, '#9b8f76');
      g.fillStyle = grd; g.fillRect(-8, 0, S + 16, step - 1.5);
      for (let i = 0; i < 26; i++) {
        g.fillStyle = 'rgba(255,255,255,' + (0.03 + Math.random() * 0.06) + ')';
        g.fillRect(Math.random() * S, Math.random() * step, 6 + Math.random() * 10, 1);
      }
      g.fillStyle = 'rgba(74,62,40,0.4)';
      g.fillRect(-8, step - 2.6, S + 16, 2.6);
      g.restore();

      b.save(); b.translate(0, y + wob);
      const bg = b.createLinearGradient(0, 0, 0, step);
      bg.addColorStop(0, '#e8e8e8');
      bg.addColorStop(0.6, '#9a9a9a');
      bg.addColorStop(1, '#3c3c3c');
      b.fillStyle = bg; b.fillRect(-8, 0, S + 16, step - 1.5);
      b.fillStyle = '#242424'; b.fillRect(-8, step - 3, S + 16, 3);
      b.restore();
    }
    /* 土渍 / 血渍，做旧 */
    for (let i = 0; i < 16; i++) {
      const x = Math.random() * S, y2 = Math.random() * S, r = 8 + Math.random() * 26;
      const gr = g.createRadialGradient(x, y2, 0, x, y2, r);
      gr.addColorStop(0, 'rgba(96,74,44,0.16)');
      gr.addColorStop(1, 'rgba(96,74,44,0)');
      g.fillStyle = gr; g.beginPath(); g.arc(x, y2, r, 0, 6.2832); g.fill();
    }
    this._bnd = { map: this._tex(cM, [2, 2], true), bump: this._tex(cB, [2, 2], false) };
    return this._bnd;
  }

  /* 战术手套的织物底纹（乘在橄榄绿上，只提供颗粒） */
  _clothTex() {
    if (this._cloth) return this._cloth;
    const S = 128;
    const c = this._cv(S);
    const g = c.getContext('2d');
    g.fillStyle = '#e9e9e9'; g.fillRect(0, 0, S, S);
    for (let i = 0; i < 9000; i++) {
      const v = Math.random() > 0.5 ? 255 : 0;
      g.fillStyle = 'rgba(' + v + ',' + v + ',' + v + ',' + (0.03 + Math.random() * 0.07) + ')';
      g.fillRect(Math.random() * S, Math.random() * S, 2, 1);
    }
    this._cloth = this._tex(c, [2, 2], false);
    return this._cloth;
  }

  /* 红点准星：中心高亮红点 + 外圈细红环 + 四向刻线，叠加混合用 */
  _reticleTex() {
    if (this._ret) return this._ret;
    const S = 128;
    const c = document.createElement('canvas');
    c.width = c.height = S;
    const g = c.getContext('2d');
    const cx = S / 2, cy = S / 2;
    g.strokeStyle = 'rgba(255,64,52,0.8)';
    g.lineWidth = 2.2;
    g.beginPath(); g.arc(cx, cy, S * 0.335, 0, 6.2832); g.stroke();
    g.strokeStyle = 'rgba(255,86,68,0.55)';
    g.lineWidth = 1.7;
    for (let k = 0; k < 4; k++) {
      const a = k * Math.PI / 2;
      g.beginPath();
      g.moveTo(cx + Math.cos(a) * S * 0.335, cy + Math.sin(a) * S * 0.335);
      g.lineTo(cx + Math.cos(a) * S * 0.185, cy + Math.sin(a) * S * 0.185);
      g.stroke();
    }
    const grd = g.createRadialGradient(cx, cy, 0, cx, cy, S * 0.17);
    grd.addColorStop(0, 'rgba(255,150,120,1)');
    grd.addColorStop(0.28, 'rgba(255,48,34,0.92)');
    grd.addColorStop(0.62, 'rgba(255,26,14,0.34)');
    grd.addColorStop(1, 'rgba(255,16,8,0)');
    g.fillStyle = grd; g.beginPath(); g.arc(cx, cy, S * 0.17, 0, 6.2832); g.fill();
    const t = new THREE_.CanvasTexture(c);
    t.colorSpace = THREE_.SRGBColorSpace;
    this._ret = t;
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

  /* 晴空天幕：天顶蓝 → 浅天蓝 → 地平线暖沙金 */
  _daySkyTex() {
    if (this._daySky) return this._daySky;
    const c = document.createElement('canvas');
    c.width = 16; c.height = 512;
    const g = c.getContext('2d');
    const grd = g.createLinearGradient(0, 0, 0, 512);
    grd.addColorStop(0, '#3b8eea');
    grd.addColorStop(0.42, '#6db4ec');
    grd.addColorStop(0.68, '#8ecae6');
    grd.addColorStop(0.88, '#e7d7b6');
    grd.addColorStop(1, '#f5deb3');
    g.fillStyle = grd;
    g.fillRect(0, 0, 16, 512);
    const t = new THREE_.CanvasTexture(c);
    t.colorSpace = THREE_.SRGBColorSpace;
    this._daySky = t;
    return t;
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

  /* 远景楼体：512 窗格 + 暖光点缀，同一张图兼作 emissiveMap（窗户自发光） */
  _facadeTex() {
    if (this._facade) return this._facade;
    const S = 512;
    const cM = this._cv(S), cE = this._cv(S);
    const g = cM.getContext('2d'), e = cE.getContext('2d');
    g.fillStyle = '#1a232c'; g.fillRect(0, 0, S, S);
    e.fillStyle = '#000000'; e.fillRect(0, 0, S, S);

    /* 楼层分隔线 */
    for (let y = 0; y < S; y += 64) {
      g.fillStyle = 'rgba(0,0,0,0.45)'; g.fillRect(0, y, S, 5);
      g.fillStyle = 'rgba(255,255,255,0.04)'; g.fillRect(0, y + 5, S, 2);
    }
    /* 窗格：一部分亮（暖光 / 冷光），一部分黑 */
    for (let y = 0; y < S; y += 64) {
      for (let x = 0; x < S; x += 52) {
        const wx = x + 12, wy = y + 16, ww = 26, wh = 30;
        g.fillStyle = '#0b1118';
        g.fillRect(wx, wy, ww, wh);
        const r = Math.random();
        if (r < 0.42) {
          const warm = Math.random() < 0.62;
          const a = 0.55 + Math.random() * 0.35;
          g.fillStyle = warm ? 'rgba(255,196,124,' + a + ')' : 'rgba(150,214,240,' + a + ')';
          g.fillRect(wx + 2, wy + 2, ww - 4, wh - 4);
          const ea = 0.5 + Math.random() * 0.5;
          e.fillStyle = warm ? 'rgba(255,180,96,' + ea + ')' : 'rgba(120,200,236,' + ea + ')';
          e.fillRect(wx + 2, wy + 2, ww - 4, wh - 4);
        } else if (r < 0.55) {
          g.fillStyle = 'rgba(120,150,170,0.14)';
          g.fillRect(wx + 2, wy + 2, ww - 4, wh - 4);
        }
      }
    }
    /* 楼顶泛光带 */
    const top = g.createLinearGradient(0, 0, 0, 40);
    top.addColorStop(0, 'rgba(150,190,220,0.16)');
    top.addColorStop(1, 'rgba(150,190,220,0)');
    g.fillStyle = top; g.fillRect(0, 0, S, 40);

    this._facade = {
      map: this._tex(cM, [3, 2], true),
      emissive: this._tex(cE, [3, 2], true)
    };
    return this._facade;
  }

  /* 要塞砂岩：大块石砖 + 浅灰缝，白天受光要有分明的高光面 */
  _fortressTex() {
    if (this._fort) return this._fort;
    const S = 512;
    const cM = this._cv(S), cB = this._cv(S);
    const g = cM.getContext('2d'), b = cB.getContext('2d');
    g.fillStyle = '#d8c9ab'; g.fillRect(0, 0, S, S);
    b.fillStyle = '#6e6e6e'; b.fillRect(0, 0, S, S);
    const BH = 74, BW = 148;
    for (let row = 0; row * BH < S + BH; row++) {
      const off = (row % 2) ? BW / 2 : 0;
      for (let x = -BW; x < S + BW; x += BW) {
        const bx = x + off + 4, by = row * BH + 4, bw = BW - 8, bh = BH - 8;
        const k = 0.92 + Math.random() * 0.13;
        g.fillStyle = 'rgb(' + Math.round(224 * k) + ',' + Math.round(208 * k) + ',' + Math.round(178 * k) + ')';
        g.fillRect(bx, by, bw, bh);
        g.fillStyle = 'rgba(255,255,255,0.16)'; g.fillRect(bx, by, bw, 5);
        g.fillStyle = 'rgba(120,100,74,0.16)'; g.fillRect(bx, by + bh - 5, bw, 5);
        const kb = Math.round(180 + Math.random() * 45);
        b.fillStyle = 'rgb(' + kb + ',' + kb + ',' + kb + ')';
        b.fillRect(bx, by, bw, bh);
      }
    }
    /* 石面颗粒 */
    for (let i = 0; i < 9000; i++) {
      const x = Math.random() * S, y = Math.random() * S;
      g.fillStyle = Math.random() > 0.5 ? 'rgba(255,255,255,0.07)' : 'rgba(120,100,72,0.06)';
      g.fillRect(x, y, 2, 2);
      const v = Math.round(120 + Math.random() * 90);
      b.fillStyle = 'rgba(' + v + ',' + v + ',' + v + ',0.3)';
      b.fillRect(x, y, 2, 2);
    }
    this._fort = {
      map: this._tex(cM, [1, 1], true),
      bump: this._tex(cB, [1, 1], false)
    };
    return this._fort;
  }

  /* 三层景深：近景沙袋 / 中景集装箱 / 远景楼体 */
  _buildCover() {
    const st = this._stoneTex();
    /* 沙袋是织物，铺砖纹会穿帮：只借凹凸，不铺漫反射 */
    const sb = st.bump.clone(); sb.needsUpdate = true; sb.repeat.set(1.5, 1);
    const sandMat = new THREE_.MeshStandardMaterial({ color: 0xd8c8a6, roughness: 1, metalness: 0.03,
      bumpMap: sb, bumpScale: 0.05 });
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
    const cvA = this._containerTex('#3f4a3c');   // 军绿
    const cvB = this._containerTex('#474d55');   // 枪灰
    const cMatA = new THREE_.MeshStandardMaterial({ map: cvA.map, bumpMap: cvA.bump, bumpScale: 0.12,
      roughnessMap: cvA.rough, roughness: 1, metalness: 0.5 });
    const cMatB = new THREE_.MeshStandardMaterial({ map: cvB.map, bumpMap: cvB.bump, bumpScale: 0.12,
      roughnessMap: cvB.rough, roughness: 1, metalness: 0.55 });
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

    /* 集装箱落地阴影：贴在箱体正下方，压掉「浮在地上」的塑料感 */
    const blobMat = new THREE_.MeshBasicMaterial({ map: this._softTex(), color: 0x000000,
      transparent: true, opacity: 0.5, depthWrite: false });
    boxes.forEach((b) => {
      const blob = new THREE_.Mesh(new THREE_.PlaneGeometry(8.2, 4.4), blobMat);
      blob.rotation.x = -Math.PI / 2;
      blob.position.set(b[0], GROUND_Y + 0.03, b[2]);
      this.coverGroup.add(blob);
    });

    /* 远景：暖砂岩要塞——城墙 + 塔楼 + 古铜装饰带，白天受光分明 */
    const ft = this._fortressTex();
    const fMap = ft.map.clone(); fMap.needsUpdate = true; fMap.repeat.set(4, 5);
    const fBump = ft.bump.clone(); fBump.needsUpdate = true; fBump.repeat.set(4, 5);
    const fortMat = new THREE_.MeshStandardMaterial({ color: 0xf0e2c6, roughness: 0.95, metalness: 0.05,
      map: fMap, bumpMap: fBump, bumpScale: 0.2 });
    const bronzeMat = new THREE_.MeshStandardMaterial({ color: 0xb08b52, roughness: 0.42, metalness: 0.75 });

    /* 两侧长城墙 */
    for (const sx of [-1, 1]) {
      const w = new THREE_.Mesh(new THREE_.BoxGeometry(16, 13, 4), fortMat);
      w.position.set(sx * 20, GROUND_Y + 6.5, -64);
      this.coverGroup.add(w);
      /* 城垛 */
      for (let i = 0; i < 5; i++) {
        const m = new THREE_.Mesh(new THREE_.BoxGeometry(1.6, 1.4, 4.2), fortMat);
        m.position.set(sx * 20 - 6 + i * 3, GROUND_Y + 13.6, -64);
        this.coverGroup.add(m);
      }
      const band = new THREE_.Mesh(new THREE_.BoxGeometry(16.2, 0.5, 4.2), bronzeMat);
      band.position.set(sx * 20, GROUND_Y + 3.4, -64);
      this.coverGroup.add(band);
    }

    /* 三座塔楼：远近错开，撑住纵深 */
    const towers = [[-13, GROUND_Y + 8, -96, 9, 16], [14, GROUND_Y + 9.5, -104, 10, 19],
                    [0, GROUND_Y + 6.5, -118, 14, 13]];
    towers.forEach((t) => {
      const m = new THREE_.Mesh(new THREE_.BoxGeometry(t[3], t[4], t[3]), fortMat);
      m.position.set(t[0], t[1], t[2]);
      this.coverGroup.add(m);
      /* 塔顶垛口 */
      for (let i = 0; i < 3; i++) {
        const bt = new THREE_.Mesh(new THREE_.BoxGeometry(t[3] * 0.26, 1.6, t[3] * 0.26), fortMat);
        bt.position.set(t[0] - t[3] * 0.32 + i * t[3] * 0.32, t[1] + t[4] / 2 + 0.8, t[2] + t[3] * 0.3);
        this.coverGroup.add(bt);
      }
      /* 古铜装饰带 */
      const bd = new THREE_.Mesh(new THREE_.BoxGeometry(t[3] + 0.3, 0.55, t[3] + 0.3), bronzeMat);
      bd.position.set(t[0], t[1] + t[4] * 0.18, t[2]);
      this.coverGroup.add(bd);
      /* 拱门（深色内凹） */
      const arch = new THREE_.Mesh(new THREE_.BoxGeometry(t[3] * 0.34, t[4] * 0.34, 0.6),
        new THREE_.MeshStandardMaterial({ color: 0x8b7554, roughness: 1 }));
      arch.position.set(t[0], t[1] - t[4] * 0.22, t[2] + t[3] / 2 - 0.2);
      this.coverGroup.add(arch);
    });

    /* 射手平台上的杂物：填掉画面最下面那块空地 */
    const cvC = this._containerTex('#5a4a34');   // 古铜弹药箱
    const cm2 = cvC.map.clone(); cm2.needsUpdate = true; cm2.repeat.set(0.55, 0.4);
    const cb2 = cvC.bump.clone(); cb2.needsUpdate = true; cb2.repeat.set(0.55, 0.4);
    const cr2 = cvC.rough.clone(); cr2.needsUpdate = true; cr2.repeat.set(0.55, 0.4);
    const crateMat = new THREE_.MeshStandardMaterial({ map: cm2, bumpMap: cb2, bumpScale: 0.08,
      roughnessMap: cr2, roughness: 1, metalness: 0.45 });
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
    const wMap = st.map.clone(); wMap.needsUpdate = true; wMap.repeat.set(38, 8);
    const wBump = st.bump.clone(); wBump.needsUpdate = true; wBump.repeat.set(38, 8);
    const wRough = st.rough.clone(); wRough.needsUpdate = true; wRough.repeat.set(38, 8);
    const sideMat = new THREE_.MeshStandardMaterial({ color: 0xdccfb6, roughness: 1, metalness: 0.06,
      map: wMap, bumpMap: wBump, bumpScale: 0.1, roughnessMap: wRough });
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
    /* 方形白点的根源就是没有贴图的 PointsMaterial：换成 64×64 径向柔光 */
    this.dust = new THREE_.Points(geo, new THREE_.PointsMaterial({
      map: this._softTex(), size: 0.17, color: 0xcfe4ff, transparent: true, opacity: 0.5,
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
    /* 机背补一点自发光，暗侧也有轮廓；机头加一颗冰蓝光学镜头 */
    const lens = new THREE_.Mesh(new THREE_.SphereGeometry(0.06, 12, 10),
      new THREE_.MeshBasicMaterial({ color: 0x8fe6ff }));
    lens.position.set(0, 0.02, -0.42);
    copy.add(lens);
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
    /* 词牌全息光锥：机顶 → 词牌底，半透明冰蓝 */
    const beamH = Math.max(0.6, (board ? board.mesh.position.y : 1.2) - 0.15);
    const beam = new THREE_.Mesh(
      new THREE_.CylinderGeometry(0.5, 0.34, beamH, 14, 1, true),
      new THREE_.MeshBasicMaterial({ color: 0x9fe8ff, transparent: true, opacity: 0.16,
        blending: THREE_.AdditiveBlending, depthWrite: false, side: THREE_.DoubleSide })
    );
    beam.position.y = 0.15 + beamH / 2;
    d.add(beam);
    d.userData.holoBeam = beam;

    d.userData.rotors = rotors;
    d.userData.real = true;
    d.userData.lamp = null;
  }

  setTheme(name) {
    const th = THEMES[name] || THEMES.metro;
    this.theme = th;
    this.fog.color.setHex(th.fog);
    /* 墙体颜色交给贴图，这里只留一点点主题色倾向，避免把砂岩压成黑块 */
    this.wallMat.color.setHex(0xffffff);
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
    /* 晴空天幕：直接铺到 scene.background，比一块远景平面干净 */
    this.sm.scene.background = this.skyTex;
    this.seen = {};
    this._bindPointerAim();
    this.sway = 0; this.recoil = 0; this.flashT = 0;
    this.aimHold = 0; this._aimInit = false;
    if (this.gun) this.gun.visible = false;
    this._hideAgent(true);
  }
  onResize() { this.onEnter(); }

  /* 横屏靶场最左侧那张迷你木乃伊立绘是 HUD 的 #agent（纯 DOM，不在 3D 场景里），
     进靶场时收掉，出靶场再交还给上层自己的显隐逻辑 */
  _hideAgent(v) {
    const el = document.getElementById('agent');
    if (!el) return;
    el.style.visibility = v ? 'hidden' : '';
  }

  /* 离开场景必须收尾：枪挂在相机上，不隐藏会飘到大厅里去 */
  onExit() {
    this.sm.scene.background = null;
    if (this.gun) this.gun.visible = false;
    if (this.gunPivot) this.gunPivot.visible = false;
    if (this.muzzle) this.muzzle.visible = false;
    if (this.flashLight) this.flashLight.intensity = 0;
    this._hideAgent(false);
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
      if (d.userData.crash) continue;      // 坠毁中的机体交给物理，不再跟判定坐标
      if (!o) { d.visible = false; continue; }
      /* 先按这一帧的屏幕坐标落位，命中帧的爆点才不会停在上一步的位置 */
      const fly0 = d.userData.fly || 0;
      const depth0 = DRONE_D0 + (i % 3) * DRONE_STEP + Math.sin(now * 0.55 + fly0) * DRONE_WOBBLE;
      /* 竖屏开镜：三架靶机错成上/中/下，词牌才不互相压住（判定仍按引擎给的坐标，
         偏移量 0.11 屏高远小于瞄准吸附范围） */
      const nBots = list.length;
      const stagger = (isScope && st.H && st.H > st.W)
        ? ((i - (nBots - 1) / 2) * 0.09 - 0.02) * st.H : 0;
      /* 右下角是枪身/瞄具的遮挡盲区：落在那里就把靶机往上抬 */
      let sx = o.x, sy = o.y + stagger;
      const WW = st.W || window.innerWidth, HH = st.H || window.innerHeight;
      if (sx > WW * 0.46 && sy > HH * 0.56) sy = HH * 0.56;
      const p0 = this._worldAt(st, sx, sy, depth0);
      d.position.set(p0.x, p0.y + Math.sin(now * 1.15 + fly0) * 0.2, p0.z);
      const dead = o.alive === false || o.dead || o.gone || o.resolved;
      const key = i + ':' + (o.word ? o.word.id : '');
      if (dead) {
        if (!this.seen[key]) {
          this.seen[key] = 1;
          this._explode(d.position.clone());
          this._tracer(d.position.clone());
          this._startCrash(d);
          bus.emit('shooting:hit', { word: o.word });
        }
        continue;
      }
      d.visible = true;
      /* 三维巡航：屏幕 X/Y 来自判定数据，Z 由每架自己的相位差慢速前后推拉 */
      const fly = d.userData.fly || 0;
      const depth = depth0;
      /* 深度/焦距变化用缩放补偿，屏幕尺寸恒定 -> 视觉大小与点击热区始终一致 */
      const k = (depth / DRONE_REF_DEPTH) * tanK;
      d.scale.setScalar(k);

      /* 立体姿态：固定 22° 机头下压 + 按横移速度压弯 */
      const prevX = d.userData.px == null ? d.position.x : d.userData.px;
      const vx = (p0.x - prevX) / Math.max(1 / 120, now - (d.userData.pt || now));
      d.userData.px = p0.x;
      d.userData.pt = now;
      const roll = Math.max(-0.32, Math.min(0.32, -vx * 0.10)) + Math.sin(now * 0.9 + fly) * 0.04;
      d.rotation.set(0.38, Math.sin(now * 0.6 + fly) * 0.05, roll);

      d.userData.board.setWord(o.word, !!(ask && o.word && ask.id === o.word.id));
      d.userData.depth = depth;
    }

    /* 开火检测：flash 由 0 抬到 1 的那一帧就是开枪 */
    const flash = st.flash || 0;
    if (flash > 0.55 && !this.shotLatch) {
      this.shotLatch = true;
      this._onShot();
      let end = null;
      if (this.aimHold > 0) {
        /* 刚点过某张卡：弹道直接插到它身上 */
        end = this.aimWorld.clone();
      } else {
        const tr = st.tracer || (st.tracers && st.tracers.length ? st.tracers[st.tracers.length - 1] : null);
        if (tr && tr.x2 != null) end = this._shotEnd(st, tr.x2, tr.y2);
        else if (this._gunMuzzle) end = this._gunMuzzle.clone().add(
          new THREE_.Vector3(0, 0, -6).applyQuaternion(cam.quaternion));
      }
      if (end) this._tracer(end);
    }
    if (flash < 0.18) this.shotLatch = false;

    this._placeGun(tanK, base);
  }

  /* ---------------- 木乃伊战术双手 + 全息红点 ---------------- */
  _handMats() {
    if (this.gloveMat) return;
    const b = this._bandageTex();
    this.bandageMat = new THREE_.MeshStandardMaterial({
      map: b.map, bumpMap: b.bump, bumpScale: 0.014,
      color: 0xc9bda1, roughness: 0.88, metalness: 0.02
    });
    this.gloveMat = new THREE_.MeshStandardMaterial({
      color: 0x39402e, map: this._clothTex(), roughness: 0.82, metalness: 0.08
    });
    this.armorMat = new THREE_.MeshStandardMaterial({ color: 0x1d211b, roughness: 0.55, metalness: 0.28 });
    this.sightMat = new THREE_.MeshStandardMaterial({ color: 0x15191b, roughness: 0.4, metalness: 0.7 });
  }

  /* 两点之间一根胶囊：手指 / 拇指全部用它拼，弯曲半径天然是圆的 */
  _cap(a, b, r, mat) {
    const d = b.clone().sub(a);
    const len = d.length();
    const m = new THREE_.Mesh(
      new THREE_.CapsuleGeometry(r, Math.max(0.0015, len - r * 2), 3, 8), mat);
    m.position.copy(a).addScaledVector(d, 0.5);
    m.quaternion.setFromUnitVectors(new THREE_.Vector3(0, 1, 0), d.normalize());
    return m;
  }

  /* 一只握持的手：局部 +X 指向掌心外侧、+Y 是握把轴向、+Z 是指缝绕行方向 */
  _hand(parent, o) {
    this._handMats();
    const g = new THREE_.Group();
    g.position.copy(o.at);
    const yA = o.axis.clone().normalize();
    const xA = o.palmDir.clone().addScaledVector(yA, -o.palmDir.dot(yA)).normalize();
    const zA = new THREE_.Vector3().crossVectors(xA, yA).normalize();
    g.quaternion.setFromRotationMatrix(new THREE_.Matrix4().makeBasis(xA, yA, zA));
    parent.add(g);

    const S = o.s || 1;
    const R = o.R || 0.017;
    const Rc = R + 0.005;

    /* 手掌：压扁的球，橡皮手套的肉感 */
    const palm = new THREE_.Mesh(new THREE_.SphereGeometry(1, 18, 14), this.gloveMat);
    palm.scale.set(0.0115 * S, 0.033 * S, 0.038 * S);   // 薄 / 宽 / 长
    palm.position.set(R + 0.011 * S, 0.001 * S, 0.002 * S);
    palm.name = (o.tag || 'hand') + '_palm';
    g.add(palm);

    /* 手背护甲块：四片，压住掌背 */
    for (let i = 0; i < 4; i++) {
      const k = new THREE_.Mesh(
        new THREE_.BoxGeometry(0.0085 * S, 0.013 * S, 0.016 * S), this.armorMat);
      k.position.set(R + 0.0215 * S, (-0.026 + i * 0.017) * S, 0.004 * S);
      k.rotation.z = -0.12;
      g.add(k);
    }

    /* 四指：从掌侧绕到对侧，露指手套 -> 指节露绷带 */
    const W = o.wrap || 1;          // -1：指节朝枪口方向绕，背面朝向射手
    const ys = [-0.030, -0.011, 0.008, 0.027];
    const fingers = [];
    for (let i = 0; i < 4; i++) {
      const fg = new THREE_.Group();
      const y0 = ys[i] * S;
      const aa = [0.55 * W, 1.35 * W, 1.98 * W];
      let prev = new THREE_.Vector3(Rc * Math.cos(aa[0]), y0, Rc * Math.sin(aa[0]));
      for (let j = 1; j < aa.length; j++) {
        const p = new THREE_.Vector3(
          Rc * Math.cos(aa[j]), y0 + (j === 3 ? 0.0025 * S : 0), Rc * Math.sin(aa[j]));
        fg.add(this._cap(prev, p, (j === 2 ? 0.0074 : 0.0086) * S, this.bandageMat));
        prev = p;
      }
      g.add(fg);
      fingers.push(fg);
    }
    /* 食指：开火时向后一扣 */
    if (o.trigger) this.trigFinger = fingers[3];

    /* 拇指：压在近侧、顺着握把往上 */
    const t0 = new THREE_.Vector3(Rc * Math.cos(-0.55 * W), -0.005 * S, Rc * Math.sin(-0.55 * W));
    const t1 = new THREE_.Vector3(t0.x * 1.03, 0.028 * S, t0.z * 0.86);
    g.add(this._cap(t0, t1, 0.0096 * S, this.bandageMat));

    /* 袖口 + 缠绷带的前臂：从掌心外侧甩出去，收进画面外 */
    const wrist = new THREE_.Vector3(R + 0.032 * S, -0.004 * S, -0.004 * S)
      .applyQuaternion(g.quaternion).add(g.position);
    const dir = o.armDir.clone().normalize();
    const cuff = new THREE_.Mesh(
      new THREE_.CylinderGeometry(0.029 * S, 0.032 * S, 0.052 * S, 12, 1), this.gloveMat);
    cuff.position.copy(wrist).addScaledVector(dir, 0.018 * S);
    cuff.quaternion.setFromUnitVectors(new THREE_.Vector3(0, 1, 0), dir);
    parent.add(cuff);

    const len = (o.armLen || 0.30) * S;
    const arm = new THREE_.Mesh(
      new THREE_.CylinderGeometry(0.0355 * S, 0.026 * S, len, 14, 1, true), this.bandageMat);
    arm.position.copy(wrist).addScaledVector(dir, 0.046 * S + len * 0.5);
    arm.quaternion.setFromUnitVectors(new THREE_.Vector3(0, 1, 0), dir);
    parent.add(arm);

    /* 三道绷带缠绕凸环：让圆柱读成"一圈圈裹上去" */
    for (let i = 1; i <= 3; i++) {
      const s = len * (i / 4);
      const rr = 0.026 + 0.0095 * (s / len);
      const ring = new THREE_.Mesh(
        new THREE_.TorusGeometry(rr * S, 0.0042 * S, 6, 16), this.bandageMat);
      ring.position.copy(wrist).addScaledVector(dir, 0.046 * S + s);
      ring.quaternion.copy(arm.quaternion).multiply(
        new THREE_.Quaternion().setFromAxisAngle(new THREE_.Vector3(1, 0, 0), -Math.PI / 2));
      parent.add(ring);
    }
  }

  /* 顶部全息红点：机匣上架一节瞄具，镜片朝射手开口 */
  _buildSight(rig, yb, zc) {
    this._handMats();
    const g = new THREE_.Group();
    g.position.set(0, yb - 0.002, zc);
    rig.add(g);

    /* 底座只留镜框正下方那一段：伸出镜框外的空板会像一块悬空的黑片 */
    const base = new THREE_.Mesh(new THREE_.BoxGeometry(0.034, 0.010, 0.046), this.sightMat);
    base.position.set(0, 0.005, -0.004);
    g.add(base);

    for (let s = -1; s <= 1; s += 2) {
      const w = new THREE_.Mesh(new THREE_.BoxGeometry(0.005, 0.038, 0.028), this.sightMat);
      w.position.set(s * 0.0195, 0.023, -0.004);
      g.add(w);
      /* 前立柱：正面留空，从枪口方向也能看穿镜片 */
      const post = new THREE_.Mesh(new THREE_.BoxGeometry(0.005, 0.038, 0.006), this.sightMat);
      post.position.set(s * 0.0195, 0.023, 0.010);
      g.add(post);
    }
    const hood = new THREE_.Mesh(new THREE_.BoxGeometry(0.044, 0.006, 0.028), this.sightMat);
    hood.position.set(0, 0.044, -0.004);
    g.add(hood);

    /* 镀膜镜片：淡冰蓝透光，不写深度，后面靶机不会被切掉 */
    const lens = new THREE_.Mesh(new THREE_.PlaneGeometry(0.034, 0.033),
      new THREE_.MeshBasicMaterial({ color: 0x66d9ff, transparent: true, opacity: 0.26,
        depthWrite: false, side: THREE_.DoubleSide }));
    lens.position.set(0, 0.022, -0.011);
    lens.rotation.y = Math.PI;
    g.add(lens);
    this.sightLens = lens;

    /* 红点准星：自发光 + 叠加混合 */
    const dot = new THREE_.Mesh(new THREE_.PlaneGeometry(0.034, 0.033),
      new THREE_.MeshBasicMaterial({ map: this._reticleTex(), transparent: true, opacity: 0.95,
        depthWrite: false, blending: THREE_.AdditiveBlending, side: THREE_.DoubleSide }));
    dot.position.set(0, 0.022, -0.0116);
    dot.rotation.y = Math.PI;
    g.add(dot);
    this.sightDot = dot;
  }

  /* 枪身顶面扫描：模型没有分件，只能从顶点里量「这一段 z 最高点在哪」，
     瞄具才不会浮在机匣上方几厘米（全局包围盒的 maxY 是护木/准星的最高点） */
  _surfaceY(mesh, zc, zr) {
    let top = -1e9, bot = 1e9;
    const v = new THREE_.Vector3();
    mesh.updateMatrix();
    mesh.traverse((o) => {
      if (!o.isMesh || !o.geometry || !o.geometry.attributes.position) return;
      o.updateMatrix();
      const pos = o.geometry.attributes.position;
      for (let i = 0; i < pos.count; i += 2) {
        v.fromBufferAttribute(pos, i).applyMatrix4(o.matrix).applyMatrix4(mesh.matrix);
        if (Math.abs(v.z - zc) < zr && Math.abs(v.x) < 0.05) {
          if (v.y > top) top = v.y;
          if (v.y < bot) bot = v.y;
        }
      }
    });
    return { top: top === -1e9 ? 0 : top, bot: bot === 1e9 ? 0 : bot };
  }

  /* 整体挂到 gunPivot：抬枪 / 甩枪 / 开镜 / 后坐一律同步，绝不脱手 */
  _buildGunRig(pivot, mesh, bb) {
    const R = 0.46;                     // 基准 gun.scale（模型归一化 0.95 m）
    const minY = bb.min.y * R, maxY = bb.max.y * R;
    const minZ = bb.min.z * R, maxZ = bb.max.z * R;
    const len = maxZ - minZ;

    const rig = new THREE_.Group();
    pivot.add(rig);
    this.gunRig = rig;
    this._rigRef = R;

    /* 注意：模型绕 Y 转了 π，pivot 的 +X 在屏幕上指向左边。
       所以「射手右侧」= pivot -X，右手掌心必须朝 -X 才落在握把右面。
       剖面实测：握把在 z≈0.07，把手最低点 -0.042；护木筒在 z≈0.18，上下沿 0.038~0.074 */
    const zg = minZ + len * 0.47;
    const sg = this._surfaceY(mesh, zg / R, 0.048);   // mesh 此刻 scale=1，采样点要换算回模型原始坐标
    const zgMid = sg.bot * R + 0.027;

    /* 后握把：掌心贴住握把右侧 */
    this._hand(rig, {
      at: new THREE_.Vector3(-0.004, zgMid, zg),
      axis: new THREE_.Vector3(0, 0.94, 0.34),
      palmDir: new THREE_.Vector3(-1, 0, -0.12),
      armDir: new THREE_.Vector3(-0.74, -0.56, -0.38),
      R: 0.017, armLen: 0.30, s: 1, wrap: -1, trigger: true, tag: 'RH'
    });

    /* 前护木（纵向 62%）：掌心自下托住枪身 */
    const zh = minZ + len * 0.72;
    const sh = this._surfaceY(mesh, zh / R, 0.052);
    this._hand(rig, {
      at: new THREE_.Vector3(0, (sh.bot + sh.top) * 0.5 * R, zh),
      axis: new THREE_.Vector3(0, 0, 1),
      palmDir: new THREE_.Vector3(0, -1, 0),
      armDir: new THREE_.Vector3(0.60, -0.74, -0.30),
      R: 0.019, armLen: 0.36, s: 1.04, wrap: -1, tag: 'LH'
    });

    /* 红点瞄具：架在准星后方两指宽的导轨上 */
    const zs = minZ + len * 0.48;
    const ys = this._surfaceY(mesh, zs / R, 0.044).top * R;
    this._buildSight(rig, ys, zs);
  }

  /* 第一人称武器：pivot 追踪瞄准点 + 呼吸 + 后坐回弹 */
  _placeGun(tanK, base) {
    const cam = this.sm.camera;
    if (!this.gun) return;
    this.gun.visible = this.group.visible;
    if (this.gunPivot) this.gunPivot.visible = this.group.visible;

    const now = performance.now() / 1000;
    const dt = Math.min(0.05, Math.max(0.001, now - (this._gunT || now)));
    this._gunT = now;

    const rec = this.recoil;
    const breathX = Math.sin(now * 0.9) * 0.006;
    const breathY = Math.cos(now * 1.35) * 0.005;
    const d = 1.9;
    const hh = Math.tan((cam.fov * Math.PI) / 360) * d;
    const hw = hh * cam.aspect;

    /* 待机瞄准点：没刚点过卡时抬向靶机群中心，绝不让枪口朝地面 */
    this.aimHold = Math.max(0, this.aimHold - dt);
    if (this.aimHold <= 0) {
      const c = new THREE_.Vector3();
      let n = 0;
      for (let i = 0; i < this.drones.length; i++) {
        const dr = this.drones[i];
        if (dr.visible) { c.add(dr.position); n++; }
      }
      if (n) this.aimWorld.copy(c.multiplyScalar(1 / n)).add(new THREE_.Vector3(0, 0.35, 0));
      else this.aimWorld.set(0, 2.4, -9);
    }

    if (this._realGun && this.gunPivot) {
      const p = this.sm.portrait;
      const gs = p ? 0.46 : 0.46;
      if (Math.abs(this.gun.scale.x - gs) > 0.005) this.gun.scale.setScalar(gs);
      /* 双手与瞄具按同一比例跟随枪身缩放，切枪 / 转屏都不会错位 */
      if (this.gunRig && this._rigRef) this.gunRig.scale.setScalar(gs / this._rigRef);

      /* 挂点必须按「该景深的视锥半宽/半高」换算：竖屏半宽只有 0.15，
         直接给 0.22 会把整把枪甩到画面外 */
      /* 抵肩：沿相机 +Z 回拉 0.15 m（pd 由 0.70 收到 0.55），枪托底板被顶出右下角；
         同时把人往画面下沿再压一点，屏幕焦点落在手套 / 机匣 / 红点 / 护木上 */
      const pd = (p ? 0.82 : 0.70) - 0.15;
      const gh = Math.tan((cam.fov * Math.PI) / 360) * pd;
      const gw = gh * cam.aspect;
      this.gunPivot.position.set(
        gw * (p ? 0.55 : 0.655) + breathX,
        -gh * (p ? 0.82 : 0.812) + breathY,
        -pd
      );
      /* 后坐：沿枪管反方向顶回去 + 枪口上跳 */
      if (this.gunHolder) {
        this.gunHolder.position.set(0, 0, -rec * 0.07);
        this.gunHolder.rotation.set(rec * 0.10, Math.PI, rec * 0.05);
      }
      /* 扣扳机：食指沿掌心方向内收 12 mm，火光那 75 ms 内完成 */
      if (this.trigFinger) {
        const pull = this.flashT > 0 ? Math.min(1, this.flashT / 0.075) : 0;
        this.trigFinger.position.x = -0.014 * pull;
      }
      /* 红点随呼吸极轻微游走，静止时才不像一张贴纸 */
      if (this.sightDot) {
        this.sightDot.position.x = Math.sin(now * 0.85) * 0.0007;
        this.sightDot.position.y = 0.022 + Math.cos(now * 1.1) * 0.0006;
      }

      /* 模型绕 Y 转了 π，枪口对齐 pivot 的 +Z：把 +Z 指向目标 */
      cam.updateMatrixWorld();
      const origin = this.gunPivot.getWorldPosition(new THREE_.Vector3());
      const up = new THREE_.Vector3(0, 1, 0).applyQuaternion(cam.quaternion);
      const m = new THREE_.Matrix4().lookAt(this.aimWorld, origin, up);
      const qWorld = new THREE_.Quaternion().setFromRotationMatrix(m);
      const qLocal = cam.quaternion.clone().invert().multiply(qWorld);
      if (!this._aimInit) { this.gunPivot.quaternion.copy(qLocal); this._aimInit = true; }
      else this.gunPivot.quaternion.slerp(qLocal, Math.min(1, dt * 18));

      this.gunPivot.updateMatrixWorld(true);
      this._gunMuzzle = this.muzzleTip.getWorldPosition(new THREE_.Vector3());
    } else {
      this.gun.position
        .set(hw * (0.50 + this.sway * 0.45), -hh * 0.92 - rec * 0.03, -0.68 + rec * 0.09)
        .applyMatrix4(cam.matrixWorld);
      this.gun.quaternion.copy(cam.quaternion);
      this.gun.rotateY(Math.PI - 0.95 + this.sway * 0.25);
      this.gun.rotateZ(-0.06);
      this._gunMuzzle = new THREE_.Vector3(0, 0, -0.65 * 0.62)
        .applyQuaternion(this.gun.quaternion).add(this.gun.position).applyMatrix4(cam.matrixWorld);
    }

    if (this.gunLight) {
      if (this.muzzleTip && this._gunMuzzle) {
        this.gunLight.position.copy(this._gunMuzzle).add(new THREE_.Vector3(0, 0.35, 0));
      } else {
        this.gunLight.position.copy(this.gun.position).applyMatrix4(cam.matrixWorld);
      }
      this.gunLight.intensity = 30;
      this.gunLight.distance = 3.6;
    }
    if (this.muzzle && this.muzzle.visible && this._gunMuzzle) {
      this.muzzle.position.copy(this._gunMuzzle);
      this.muzzle.quaternion.copy(cam.quaternion);
      this.muzzle.translateZ(0.12);
    }
  }

  /* 点哪打哪：只读监听指针，把被点的卡片/无人机换算成世界坐标当瞄准点 */
  _bindPointerAim() {
    if (this._aimBound) return;
    this._aimBound = true;
    const pick = (e) => {
      const st = this.st;
      if (!st) return;
      const list = st.targets || st.bots || [];
      if (!list.length) return;
      const W = st.W || window.innerWidth, H = st.H || window.innerHeight;
      let cv = document.getElementById('scope-canvas');
      let rect = cv ? cv.getBoundingClientRect() : null;
      if (!rect || rect.width < 4) {
        cv = document.getElementById('gf-canvas');
        rect = cv ? cv.getBoundingClientRect() : null;
      }
      const r = (rect && rect.width > 4) ? rect
        : { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
      const px = ((e.clientX - r.left) / (r.width || 1)) * W;
      const py = ((e.clientY - r.top) / (r.height || 1)) * H;
      let best = -1, bd = Infinity;
      for (let i = 0; i < list.length; i++) {
        const o = list[i];
        if (!o || o.alive === false || o.dead || o.gone) continue;
        const d = Math.hypot((o.x || 0) - px, (o.y || 0) - py);
        if (d < bd) { bd = d; best = i; }
      }
      if (best < 0 || bd > W * 0.30) return;   // 点得太偏就当没点中卡片
      const d0 = this.drones[best];
      const p = (d0 && d0.visible)
        ? d0.getWorldPosition(new THREE_.Vector3())
        : this._worldAt(st, list[best].x, list[best].y, DRONE_D0);
      this.aimWorld.copy(p);
      this.aimHold = 1.6;
    };
    /* capture 阶段先于引擎的点击处理跑，枪口先转过去再出弹道 */
    window.addEventListener('pointerdown', pick, { capture: true, passive: true });
    window.addEventListener('touchstart', pick, { capture: true, passive: true });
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

  /* 命中后失控：先给一点上抛，再绕三轴翻滚下坠，落地二次爆 */
  _startCrash(d) {
    d.userData.crash = {
      t: 0,
      vx: (Math.random() - 0.5) * 1.8,
      vy: 1.1 + Math.random() * 0.9,
      vz: (Math.random() - 0.5) * 1.4,
      spin: new THREE_.Vector3((Math.random() - 0.5) * 7,
        (Math.random() - 0.5) * 7, (Math.random() - 0.5) * 7),
      smokeT: 0
    };
  }

  /* 坠机冒烟：复用烟尘池 */
  _puff(pos) {
    const sk = this.smoke.find((x) => x.life <= 0);
    if (!sk) return;
    sk.m.position.copy(pos).add(new THREE_.Vector3(
      (Math.random() - 0.5) * 0.5, (Math.random() - 0.5) * 0.4, (Math.random() - 0.5) * 0.5));
    sk.m.scale.setScalar(0.35);
    sk.m.material.color.setHex(0x6f6b64);
    sk.m.material.opacity = 0.5;
    sk.drift.set((Math.random() - 0.5) * 0.5, 0.7 + Math.random() * 0.5, (Math.random() - 0.5) * 0.5);
    sk.m.visible = true;
    sk.life = 0.75;
  }

  _explode(pos) {
    /* 火花射线：从撞点向四周甩出，速度越快拉得越长 */
    const up = new THREE_.Vector3(0, 1, 0);
    for (let i = 0; i < this.rays.length; i++) {
      const r = this.rays[i];
      r.v.set(Math.random() - 0.5, Math.random() * 0.9 - 0.15, Math.random() - 0.5)
        .normalize().multiplyScalar(6 + Math.random() * 10);
      r.m.position.copy(pos);
      r.m.quaternion.setFromUnitVectors(up, r.v.clone().normalize());
      r.life = 0.32 + Math.random() * 0.38;
      r.m.material.opacity = 1;
      r.m.visible = true;
    }

    /* 瞬态暖金闪光环 */
    const ring = this.rings.find((x) => x.life <= 0) || this.rings[0];
    ring.m.position.copy(pos);
    ring.m.quaternion.copy(this.sm.camera.quaternion);
    ring.m.scale.setScalar(0.35);
    ring.m.material.opacity = 0.9;
    ring.m.visible = true;
    ring.life = 0.34;

    /* 柔和烟尘 */
    for (let i = 0; i < 2; i++) {
      const sk = this.smoke[i];
      if (!sk) break;
      sk.m.position.copy(pos).add(new THREE_.Vector3(
        (Math.random() - 0.5) * 0.5, (Math.random() - 0.5) * 0.4, (Math.random() - 0.5) * 0.5));
      sk.drift.set((Math.random() - 0.5) * 0.7, 0.45 + Math.random() * 0.5, (Math.random() - 0.5) * 0.7);
      sk.m.scale.setScalar(0.5);
      sk.m.material.opacity = 0.42;
      sk.m.visible = true;
      sk.life = 0.9;
    }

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

      /* 坠毁物理：冒烟 + 三轴翻滚 + 落地二次爆 */
      const c = d.userData.crash;
      if (c) {
        c.t += dt;
        c.vy -= 9.8 * 0.75 * dt;
        d.position.x += c.vx * dt;
        d.position.y += c.vy * dt;
        d.position.z += c.vz * dt;
        d.rotation.x += c.spin.x * dt;
        d.rotation.y += c.spin.y * dt;
        d.rotation.z += c.spin.z * dt;
        c.smokeT -= dt;
        if (c.smokeT <= 0) { c.smokeT = 0.085; this._puff(d.position); }
        if (d.position.y <= GROUND_Y + 0.3 || c.t > 4) {
          d.visible = false;
          d.userData.crash = null;
          d.rotation.set(0, 0, 0);
          this._explode(new THREE_.Vector3(d.position.x, GROUND_Y + 0.4, d.position.z));
        }
      }
    });

    /* 地面接触阴影：高度越高越大越淡（透明度靠整体不透明度近似） */
    if (this.droneShadow) {
      const sd = this._tmp;
      for (let i = 0; i < this.drones.length; i++) {
        const d = this.drones[i];
        sd.rotation.set(-Math.PI / 2, 0, 0);
        if (!d.visible) {
          sd.position.set(0, -99, 0);
          sd.scale.set(0.001, 0.001, 1);
        } else {
          const h = Math.max(0.4, d.position.y - GROUND_Y);
          const sc = 1.0 + h * 0.16;
          sd.position.set(d.position.x, GROUND_Y + 0.04, d.position.z);
          sd.scale.set(sc, sc, 1);
        }
        sd.updateMatrix();
        this.droneShadow.setMatrixAt(i, sd.matrix);
      }
      this.droneShadow.instanceMatrix.needsUpdate = true;
    }

    this.tracers.forEach((tr) => {
      if (tr.life > 0) {
        tr.life -= dt;
        tr.mesh.material.opacity = Math.max(0, tr.life / 0.14);
        if (tr.life <= 0) tr.mesh.visible = false;
      }
    });

    /* 火花射线：沿速度方向拉伸，越飞越暗 */
    const up = new THREE_.Vector3(0, 1, 0);
    for (let i = 0; i < this.rays.length; i++) {
      const r = this.rays[i];
      if (r.life <= 0) continue;
      r.life -= dt;
      r.v.y -= 11 * dt;
      r.m.position.addScaledVector(r.v, dt);
      const sp = r.v.length();
      r.m.quaternion.setFromUnitVectors(up, r.v.clone().normalize());
      r.m.scale.set(1, 0.4 + sp * 0.075, 1);
      r.m.material.opacity = Math.max(0, Math.min(1, r.life / 0.32));
      if (r.life <= 0) r.m.visible = false;
    }

    /* 闪光环：面向相机向外扩散 */
    for (let i = 0; i < this.rings.length; i++) {
      const g2 = this.rings[i];
      if (g2.life <= 0) continue;
      g2.life -= dt;
      const k = 1 - Math.max(0, g2.life) / 0.34;
      g2.m.quaternion.copy(cam.quaternion);
      g2.m.scale.setScalar(0.25 + k * 1.5);
      g2.m.material.opacity = Math.max(0, 0.85 * Math.pow(1 - k, 1.4));
      if (g2.life <= 0) g2.m.visible = false;
    }

    /* 烟尘：面向相机、慢慢涨大 */
    for (let i = 0; i < this.smoke.length; i++) {
      const sk = this.smoke[i];
      if (sk.life <= 0) continue;
      sk.life -= dt;
      const k = 1 - Math.max(0, sk.life) / 0.9;
      sk.m.position.addScaledVector(sk.drift, dt);
      sk.m.quaternion.copy(cam.quaternion);
      sk.m.scale.setScalar(0.5 + k * 2.4);
      sk.m.material.opacity = Math.max(0, 0.42 * (1 - k));
      if (sk.life <= 0) sk.m.visible = false;
    }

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
