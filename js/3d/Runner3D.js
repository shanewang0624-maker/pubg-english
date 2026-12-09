/* ================================================================
 * Runner3D —— 3D 三车道跑酷（v116：帧级同步 + 打击感 + GLB 热插拔）
 * 模拟仍由 engine.js 的 Parkour 负责，本文件只读状态做表现：
 *   · 每帧从 window.__getParkour() 读 z/lane/pose，与判定同一帧取数
 *   · 命中：40ms 顿帧 + 木箱爆裂 + 金币抛物线吸附进背包
 *   · 子弹时间：FOV 收窄 6° + 相机推进 + 目标箱高亮光圈
 * ================================================================ */
import { THREE_, bus } from './SceneManager.js';
import { loadManifest, modelPath, loadModel, proceduralMotion, crossFade } from './ModelLoader.js';
import { makeMummy, poseMummy } from './MummyRig.js';
import { Board } from './Board.js';

const THEMES = {
  metro:   { fog: 0x0b1218, ground: 0x1a222a, line: 0x6fe3ff, light: 0xbfe6ff, amb: 0x4a6170 },
  camp:    { fog: 0x0e1410, ground: 0x1d261d, line: 0x9be28a, light: 0xd8ffd0, amb: 0x4d5f4a },
  highway: { fog: 0x1c120a, ground: 0x2a1e14, line: 0xf5b942, light: 0xffd9a0, amb: 0x6b5338 },
  /* 太空跑道：星野 + 行星 + 悬浮陨石带，雾拉得更远好让星点透出来 */
  space:   { fog: 0x04060e, ground: 0x0b1020, line: 0x4ad6ff, light: 0xa8d8ff, amb: 0x2b3550,
             fogNear: 26, fogFar: 132, space: true }
};
const LANE_X = [-2.2, 0, 2.2];
const TRACK_LEN = 60;          // 与模拟层 z(1.02→0.02) 的纵深比例对应
const HERO_H = 1.6;

export default class Runner3D {
  constructor(sm) {
    this.sm = sm;
    this.group = new THREE_.Group();
    this.theme = THEMES.metro;
    this.heroX = 0; this.heroY = 0;
    this.crates = []; this.pickups = []; this.texCache = {};
    this.seen = {};            // 记录已处理过的箱子，避免重复爆裂
    this.lastCoins = 0;
    this.fovBase = 0;
    this.hitStop = 0;
    this.flying = [];          // 吸附中的金币
    this.highlight = null;
    this.isSpace = false;

    this._buildTrack();
    this._buildStreaks();
    this._buildHero();
    this._buildPools();
  }

  _buildTrack() {
    const th = this.theme;
    this.fog = new THREE_.Fog(th.fog, th.fogNear || 16, th.fogFar || 74);
    const ground = new THREE_.Mesh(
      new THREE_.PlaneGeometry(9, TRACK_LEN + 20),
      new THREE_.MeshStandardMaterial({ color: th.ground, roughness: 0.85, metalness: 0.1 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.z = -TRACK_LEN / 2 + 6;
    this.ground = ground; this.group.add(ground);

    this.lineMat = new THREE_.MeshBasicMaterial({ color: th.line });
    for (let i = 0; i < 2; i++) {
      const l = new THREE_.Mesh(new THREE_.PlaneGeometry(0.08, TRACK_LEN + 20), this.lineMat);
      l.rotation.x = -Math.PI / 2;
      l.position.set(i === 0 ? -1.1 : 1.1, 0.01, -TRACK_LEN / 2 + 6);
      this.group.add(l);
    }
    /* 路侧立柱：非太空主题用，太空主题下隐藏，换成陨石带 */
    this.pillars = new THREE_.Group();
    const pm = new THREE_.MeshStandardMaterial({ color: 0x101820, roughness: 0.7, metalness: 0.4 });
    for (let i = 0; i < 16; i++) {
      for (const sx of [-4.6, 4.6]) {
        const p = new THREE_.Mesh(new THREE_.BoxGeometry(0.4, 3.2, 0.4), pm);
        p.position.set(sx, 1.6, 6 - i * 4.2);
        this.pillars.add(p);
      }
    }
    this.group.add(this.pillars);

    this.group.add(new THREE_.AmbientLight(th.amb, 1.5));
    this.key = new THREE_.DirectionalLight(th.light, 2.4);
    this.key.position.set(2, 8, 6);
    this.group.add(this.key);

    this._buildSpace();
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
      rock.position.set(side * (4.6 + Math.random() * 3.4),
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

  /* 太空主题的载具：几何体拼装的小飞船，替掉奔跑的木乃伊。
     不做骨骼动画，靠上下浮动 + 尾焰脉动 + 随横移轻微侧倾出气动感。 */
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
    const glow = new THREE_.Mesh(new THREE_.PlaneGeometry(1.05, 1.05),
      new THREE_.MeshBasicMaterial({ map: gtex, transparent: true, depthWrite: false,
        blending: THREE_.AdditiveBlending, opacity: 0.9 }));
    glow.position.set(0, 0, 1.06);
    g.add(glow);

    g.userData.flame = flame;
    g.userData.glow = glow;
    return g;
  }

  /* 太空速度线：细长光条从远处扫向镜头，给冲刺一个可读的速度参照 */
  _buildStreaks() {
    this.streaks = [];
    const mat = new THREE_.MeshBasicMaterial({ color: 0xa8d8ff, transparent: true,
      opacity: 0.42, blending: THREE_.AdditiveBlending, depthWrite: false });
    for (let i = 0; i < 24; i++) {
      const near = i < 8;
      const s = new THREE_.Mesh(new THREE_.BoxGeometry(near ? 0.06 : 0.04, near ? 0.06 : 0.04, (near ? 4.6 : 3.0) + Math.random() * 3.2), mat);
      s.position.set((Math.random() < 0.5 ? -1 : 1) * ((near ? 1.5 : 2.6) + Math.random() * 3.4),
                     0.5 + Math.random() * 3.4, -34 + Math.random() * 38);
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

  _buildPools() {
    /* 陨石本体：二十面体 + 平直着色，代替原来的木箱。
       只换外观，词牌与判定仍走原来的 o.word / o.isAsk 数据。 */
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
    const N = 90, geo = new THREE_.BufferGeometry();
    geo.setAttribute('position', new THREE_.BufferAttribute(new Float32Array(N * 3), 3));
    this.debris = new THREE_.Points(geo, new THREE_.PointsMaterial({
      size: 0.16, color: 0xffd24a, transparent: true, opacity: 0.95 }));
    this.debrisVel = [];
    for (let i = 0; i < N; i++) this.debrisVel.push(new THREE_.Vector3());
    this.debrisLife = 0;
    this.group.add(this.debris);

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
    this.fog.near = th.fogNear || 16;
    this.fog.far = th.fogFar || 74;
    this.ground.material.color.setHex(th.ground);
    this.lineMat.color.setHex(th.line);
    this.key.color.setHex(th.light);
    /* 太空主题：亮星野与陨石带，撤掉路侧方柱 */
    if (this.spaceLayer) this.spaceLayer.visible = !!th.space;
    if (this.pillars) this.pillars.visible = !th.space;
    /* 太空里跑道不要金属反光，免得整条发灰 */
    if (this.ground.material) {
      this.ground.material.roughness = th.space ? 1.0 : 0.85;
      this.ground.material.metalness = th.space ? 0.0 : 0.1;
    }
    /* 太空主题换飞船，其余主题跑角色 */
    this.isSpace = !!th.space;
    this._syncHeroMode();
  }

  burst(x, y, z) {
    const arr = this.debris.geometry.attributes.position.array;
    for (let i = 0; i < this.debrisVel.length; i++) {
      arr[i * 3] = x; arr[i * 3 + 1] = y; arr[i * 3 + 2] = z;
      this.debrisVel[i].set((Math.random() - 0.5) * 6, Math.random() * 5, (Math.random() - 0.5) * 6);
    }
    this.debrisLife = 0.8;
    this.debris.geometry.attributes.position.needsUpdate = true;
  }

  /* 吸附金币：从拾取点抛物线飞向角色背部 */
  flyCoin(from) {
    const m = new THREE_.Mesh(new THREE_.CylinderGeometry(0.28, 0.28, 0.05, 16),
      new THREE_.MeshBasicMaterial({ color: 0xffd24a }));
    m.rotation.x = Math.PI / 2;
    m.position.copy(from);
    this.group.add(m);
    this.flying.push({ m, t: 0 });
  }

  onEnter() {
    const cam = this.sm.camera, p = this.sm.portrait;
    this.fovBase = this.sm.portrait ? 62 : 44;
    cam.position.set(0, p ? 2.7 : 2.62, p ? 5.4 : 5.7);
    cam.lookAt(0, p ? 1.3 : 1.18, -6);
    this.sm.scene.fog = this.fog;
    this.seen = {};
  }
  onResize() { this.onEnter(); }

  sync(pk) {
    if (!pk) return;
    const hx = Number.isFinite(pk.heroX) ? pk.heroX : 0;
    const target = Math.max(-1, Math.min(1, hx)) * 2.2;
    this.heroX += (target - this.heroX) * 0.3;
    this.heroY += ((pk.poseJump || 0) * 1.5 - this.heroY) * 0.4;
    this.hero.position.set(this.heroX, this.heroY, 0);
    this.poseState = (pk.poseJump > 0.15) ? 'jump' : ((pk.poseSlide > 0.15) ? 'slide' : 'run');

    const objs = pk.objects || [];
    let near = null;
    for (let i = 0; i < this.crates.length; i++) {
      const m = this.crates[i], o = objs[i];
      if (!o || o.z < 0) { m.visible = false; continue; }
      const key = i + ':' + (o.word ? o.word.id : '') + ':' + Math.round(o.z * 100);
      if (o.resolved) {
        if (!this.seen[key]) {                       // 刚被判定：爆裂 + 顿帧
          this.seen[key] = 1;
          this.burst(m.position.x, 0.9, m.position.z);
          this.hitStop = 0.04;
          bus.emit('runner:hit', { word: o.word, gold: o.kind === 'gold' });
        }
        m.visible = false; continue;
      }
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

    /* 子弹时间：目标箱光圈 + 相机推进 */
    this.bt = pk.btWave >= 0 && !!near;
    if (this.bt) {
      this.halo.visible = true;
      this.halo.position.set(near.m.position.x, 0.75, near.m.position.z + 0.8);
      this.halo.rotation.z += 0.12;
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

    /* 金币数增加 -> 抛物线吸附 */
    const coins = pk.coins | 0;
    if (coins > this.lastCoins) {
      this.flyCoin(new THREE_.Vector3(this.heroX, 1.2, -1.2));
    }
    this.lastCoins = coins;
  }

  update(dt, t) {
    /* 命中顿帧：冻结本层动画 40ms，模拟层本来也停了 */
    if (this.hitStop > 0) { this.hitStop -= dt; return; }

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
        const spd = 38 + (this.speedBoost || 0) * 22;
        for (let i = 0; i < this.streaks.length; i++) {
          const st2 = this.streaks[i];
          st2.position.z += spd * dt;
          if (st2.position.z > 9) {
            st2.position.z = -36 - Math.random() * 8;
            st2.position.x = (Math.random() < 0.5 ? -1 : 1) * (2.0 + Math.random() * 3.6);
            st2.position.y = 0.5 + Math.random() * 3.4;
          }
          st2.material.opacity = 0.42 + Math.min(0.3, spd / 200);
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

    /* 子弹时间：FOV 收窄 6°、相机推近 */
    const cam = this.sm.camera;
    const want = this.fovBase - (this.bt ? 6 : 0);
    if (Math.abs(cam.fov - want) > 0.05) {
      cam.fov += (want - cam.fov) * 0.15;
      cam.updateProjectionMatrix();
    }

    /* 吸附中的金币 */
    for (let i = this.flying.length - 1; i >= 0; i--) {
      const f = this.flying[i];
      f.t += dt * 2.6;
      const k = Math.min(1, f.t);
      f.m.position.set(
        this.heroX + (0 - 0) * k,
        1.2 + Math.sin(k * Math.PI) * 0.9,
        -1.2 + (0.2 + 1.2) * k
      );
      f.m.rotation.z += 0.3;
      if (k >= 1) { this.group.remove(f.m); this.flying.splice(i, 1); }
    }

    if (this.debrisLife > 0) {
      this.debrisLife -= dt;
      const arr = this.debris.geometry.attributes.position.array;
      for (let i = 0; i < this.debrisVel.length; i++) {
        const v = this.debrisVel[i];
        arr[i * 3] += v.x * dt; arr[i * 3 + 1] += v.y * dt; arr[i * 3 + 2] += v.z * dt;
        v.y -= 9.8 * dt;
      }
      this.debris.geometry.attributes.position.needsUpdate = true;
      this.debris.material.opacity = Math.max(0, this.debrisLife);
    }
  }
}
