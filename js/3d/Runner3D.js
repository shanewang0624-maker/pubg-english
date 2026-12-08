/* ================================================================
 * Runner3D —— 3D 三车道跑酷原型（表现层）
 * 模拟仍由现有 Parkour（engine.js）负责，这里只负责把它画成 3D：
 *   - 真实透视纵深的三车道赛道，环境光/主色随关卡主题切换
 *   - 第三人称追尾相机 + 平滑变道 / 跳跃 / 滑铲
 *   - 单词箱用 Canvas 贴图显示词面，命中时爆碎片粒子并抛事件
 * 数据入口：sync(snapshot)，每帧由 main3d 从 window.__getParkour() 取。
 * ================================================================ */
import { THREE_, bus } from './SceneManager.js';

/* 关卡主题：S1 地铁 / S2 迷雾营地 / 极速公路 */
const THEMES = {
  metro:   { fog: 0x0b1218, ground: 0x1a222a, line: 0x6fe3ff, light: 0xbfe6ff, amb: 0x4a6170 },
  camp:    { fog: 0x0e1410, ground: 0x1d261d, line: 0x9be28a, light: 0xd8ffd0, amb: 0x4d5f4a },
  highway: { fog: 0x1c120a, ground: 0x2a1e14, line: 0xf5b942, light: 0xffd9a0, amb: 0x6b5338 }
};
const LANE_X = [-2.2, 0, 2.2];
const TRACK_LEN = 60;

export default class Runner3D {
  constructor(sm) {
    this.sm = sm;
    this.group = new THREE_.Group();
    this.theme = THEMES.metro;
    this.heroX = 0;
    this.heroY = 0;
    this.crates = [];
    this.pickups = [];
    this.parts = [];
    this.texCache = {};

    this._buildTrack();
    this._buildHero();
    this._buildPools();
  }

  _buildTrack() {
    const th = this.theme;
    this.fog = new THREE_.Fog(th.fog, 14, 70);
    this.sm.scene.fog = this.fog;

    const ground = new THREE_.Mesh(
      new THREE_.PlaneGeometry(9, TRACK_LEN + 20),
      new THREE_.MeshStandardMaterial({ color: th.ground, roughness: 0.85, metalness: 0.1 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.z = -TRACK_LEN / 2 + 6;
    this.ground = ground;
    this.group.add(ground);

    // 车道分隔线（发光）
    this.lineMat = new THREE_.MeshBasicMaterial({ color: th.line });
    for (let i = 0; i < 2; i++) {
      const l = new THREE_.Mesh(new THREE_.PlaneGeometry(0.08, TRACK_LEN + 20), this.lineMat);
      l.rotation.x = -Math.PI / 2;
      l.position.set(i === 0 ? -1.1 : 1.1, 0.01, -TRACK_LEN / 2 + 6);
      this.group.add(l);
    }

    // 两侧墙体立柱，制造纵深节奏
    this.pillars = [];
    const pm = new THREE_.MeshStandardMaterial({ color: 0x101820, roughness: 0.7, metalness: 0.4 });
    for (let i = 0; i < 16; i++) {
      for (const sx of [-4.6, 4.6]) {
        const p = new THREE_.Mesh(new THREE_.BoxGeometry(0.4, 3.2, 0.4), pm);
        p.position.set(sx, 1.6, 6 - i * 4.2);
        this.group.add(p);
        this.pillars.push(p);
      }
    }

    this.group.add(new THREE_.AmbientLight(th.amb, 1.5));
    this.key = new THREE_.DirectionalLight(th.light, 2.4);
    this.key.position.set(2, 8, 6);
    this.group.add(this.key);
  }

  _buildHero() {
    const h = new THREE_.Group();
    const wrap = new THREE_.MeshStandardMaterial({ color: 0xf6f0e2, roughness: 0.85, emissive: 0x3a342a });
    const dark = new THREE_.MeshStandardMaterial({ color: 0x2b3a46, roughness: 0.55, metalness: 0.3 });
    const body = new THREE_.Mesh(new THREE_.BoxGeometry(0.8, 1.0, 0.45), dark); body.position.y = 1.1;
    const head = new THREE_.Mesh(new THREE_.BoxGeometry(0.55, 0.55, 0.5), wrap); head.position.y = 1.95;
    const legL = new THREE_.Mesh(new THREE_.BoxGeometry(0.26, 0.7, 0.28), wrap); legL.position.set(-0.2, 0.35, 0);
    const legR = new THREE_.Mesh(new THREE_.BoxGeometry(0.26, 0.7, 0.28), wrap); legR.position.set(0.2, 0.35, 0);
    h.add(body, head, legL, legR);
    // 角色贴身补一盏冷光，保证在暗场景里是画面里最亮的主体
    const glow = new THREE_.PointLight(0x9fe8ff, 6, 6);
    glow.position.set(0, 2.4, 1.2);
    h.add(glow);
    this.hero = h;
    this.legL = legL; this.legR = legR;
    this.group.add(h);
  }

  _buildPools() {
    // 箱子池：最多同时 6 个
    for (let i = 0; i < 8; i++) {
      const m = new THREE_.Mesh(
        new THREE_.BoxGeometry(1.5, 1.5, 1.5),
        new THREE_.MeshStandardMaterial({ color: 0xc99a5b, roughness: 0.8 })
      );
      const label = new THREE_.Mesh(
        new THREE_.PlaneGeometry(1.3, 1.3),
        new THREE_.MeshBasicMaterial({ transparent: true })
      );
      label.position.z = 0.76;
      m.add(label);
      m.visible = false;
      m.userData.label = label;
      this.group.add(m);
      this.crates.push(m);
    }
    // 金币池
    for (let i = 0; i < 12; i++) {
      const c = new THREE_.Mesh(
        new THREE_.CylinderGeometry(0.32, 0.32, 0.06, 20),
        new THREE_.MeshBasicMaterial({ color: 0xffd24a })
      );
      c.rotation.x = Math.PI / 2;
      c.visible = false;
      this.group.add(c);
      this.pickups.push(c);
    }
    // 碎片粒子池
    const N = 90;
    const geo = new THREE_.BufferGeometry();
    geo.setAttribute('position', new THREE_.BufferAttribute(new Float32Array(N * 3), 3));
    this.debris = new THREE_.Points(geo, new THREE_.PointsMaterial({
      size: 0.16, color: 0xffd24a, transparent: true, opacity: 0.95
    }));
    this.debrisVel = [];
    for (let i = 0; i < N; i++) this.debrisVel.push(new THREE_.Vector3());
    this.debrisLife = 0;
    this.group.add(this.debris);
  }

  /* 词面贴图：直接画字，缓存复用 */
  _labelTex(word) {
    const key = word && (word.id || word.en);
    if (!key) return null;
    if (this.texCache[key]) return this.texCache[key];
    const c = document.createElement('canvas');
    c.width = 256; c.height = 256;
    const g = c.getContext('2d');
    g.fillStyle = '#101820'; g.fillRect(0, 0, 256, 256);
    g.strokeStyle = '#f5b942'; g.lineWidth = 8; g.strokeRect(6, 6, 244, 244);
    g.fillStyle = '#fff6e2';
    g.font = '800 ' + (String(word.en).length > 4 ? 64 : 84) + 'px "Trebuchet MS", sans-serif';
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
    this.ground.material.color.setHex(th.ground);
    this.lineMat.color.setHex(th.line);
    this.key.color.setHex(th.light);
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

  onEnter() {
    const cam = this.sm.camera;
    const p = this.sm.portrait;
    cam.position.set(0, p ? 2.7 : 2.4, p ? 5.4 : 5.0);
    cam.lookAt(0, 1.3, -6);
  }

  onResize() { this.onEnter(); }

  /* 每帧同步：snapshot 来自 Parkour 实例 */
  sync(pk) {
    if (!pk) return;
    /* 角色横向位置直接用模拟层已经平滑好的 heroX（-1..1），不要自己按 heroLane 换算：
       模拟层碰撞用的是 heroLane-1，与画面坐标不是同一套，换算会把人甩到左车道。 */
    const hx = Number.isFinite(pk.heroX) ? pk.heroX : 0;
    const target = Math.max(-1, Math.min(1, hx)) * 2.2;
    this.heroX += (target - this.heroX) * 0.22;
    this.heroY += ((pk.poseJump || 0) * 1.5 - this.heroY) * 0.35;
    this.hero.position.set(this.heroX, this.heroY, 0);
    this.hero.scale.y = 1 - (pk.poseSlide || 0) * 0.45;

    // 箱子
    const objs = pk.objects || [];
    for (let i = 0; i < this.crates.length; i++) {
      const m = this.crates[i];
      const o = objs[i];
      if (!o || o.resolved || o.z < 0) { m.visible = false; continue; }
      m.visible = true;
      m.position.set(LANE_X[Math.max(0, Math.min(2, o.lane))], 0.75, -(o.z * TRACK_LEN));
      m.material.color.setHex(o.kind === 'gold' ? 0xfcd34d : (o.isAsk ? 0xd9a25c : 0xa07a4a));
      const tex = this._labelTex(o.word);
      if (tex && m.userData.label.material.map !== tex) {
        m.userData.label.material.map = tex;
        m.userData.label.material.needsUpdate = true;
      }
    }

    // 金币
    const picks = pk.pickups || [];
    for (let i = 0; i < this.pickups.length; i++) {
      const c = this.pickups[i];
      const p = picks[i];
      if (!p) { c.visible = false; continue; }
      c.visible = true;
      c.position.set(LANE_X[Math.max(0, Math.min(2, (p.lane | 0) + 1))], 0.7, -(p.z * TRACK_LEN));
      c.rotation.z += 0.1;
    }
  }

  update(dt, t) {
    // 角色跑动摆腿
    this.legL.rotation.x = Math.sin(t * 12) * 0.7;
    this.legR.rotation.x = -Math.sin(t * 12) * 0.7;

    // 碎片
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
