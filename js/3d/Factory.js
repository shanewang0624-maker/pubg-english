/* ================================================================
 * Factory —— 程序化资产（GLB 到位前的替代品）
 *  · makeMummy()：胶囊/多段人形 + Canvas 亚麻绷带贴图 + 发光双眸 + 战术背心 + 飘带
 *  · makeWeapon(id)：参数化枪械（区分步枪 / 狙击 / 冲锋，含黄金、冰霜自发光皮肤）
 *  · 军火库 9 件商品各有对应的 3D 轮廓
 * ================================================================ */
import { THREE_ } from './SceneManager.js';

/* ---------------- 绷带贴图（Canvas 生成） ---------------- */
let bandTex = null;
function bandageTexture() {
  if (bandTex) return bandTex;
  const c = document.createElement('canvas');
  c.width = 256; c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#e9dfc8'; g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 26; i++) {
    const y = (i / 26) * 256;
    g.fillStyle = i % 2 ? 'rgba(160,140,104,0.30)' : 'rgba(255,250,236,0.35)';
    g.fillRect(0, y, 256, 9);
    g.strokeStyle = 'rgba(110,92,62,0.35)';
    g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(0, y + 9.5); g.lineTo(256, y + 9.5); g.stroke();
  }
  for (let i = 0; i < 420; i++) {
    g.fillStyle = 'rgba(120,100,70,' + (Math.random() * 0.10) + ')';
    g.fillRect(Math.random() * 256, Math.random() * 256, 2 + Math.random() * 5, 1);
  }
  bandTex = new THREE_.CanvasTexture(c);
  bandTex.wrapS = bandTex.wrapT = THREE_.RepeatWrapping;
  bandTex.repeat.set(1, 2);
  bandTex.colorSpace = THREE_.SRGBColorSpace;
  return bandTex;
}

/* ---------------- 木乃伊特工 ---------------- */
export function makeMummy() {
  const g = new THREE_.Group();
  const wrap = new THREE_.MeshStandardMaterial({ map: bandageTexture(), roughness: 0.88 });
  const vest = new THREE_.MeshStandardMaterial({ color: 0x2c3b33, roughness: 0.62, metalness: 0.25 });
  const dark = new THREE_.MeshStandardMaterial({ color: 0x1b252c, roughness: 0.5, metalness: 0.35 });
  const eyeM = new THREE_.MeshBasicMaterial({ color: 0x7fe9ff });
  const ribM = new THREE_.MeshBasicMaterial({
    color: 0x6fe3ff, transparent: true, opacity: 0.75, side: THREE_.DoubleSide
  });

  const parts = {};
  const cap = (r, len, mat) => new THREE_.Mesh(new THREE_.CapsuleGeometry(r, len, 6, 14), mat);

  // 躯干 + 战术背心
  parts.torso = cap(0.30, 0.52, wrap); parts.torso.position.y = 1.18;
  const chest = new THREE_.Mesh(new THREE_.BoxGeometry(0.70, 0.50, 0.42), vest);
  chest.position.set(0, 1.24, 0.02);
  const pouch = new THREE_.Mesh(new THREE_.BoxGeometry(0.58, 0.16, 0.16), dark);
  pouch.position.set(0, 0.98, 0.22);
  g.add(parts.torso, chest, pouch);

  // 头 + 发光双眸
  parts.head = cap(0.21, 0.14, wrap); parts.head.position.y = 1.82;
  const eyeL = new THREE_.Mesh(new THREE_.SphereGeometry(0.045, 10, 10), eyeM);
  const eyeR = eyeL.clone();
  eyeL.position.set(-0.085, 1.84, 0.19);
  eyeR.position.set(0.085, 1.84, 0.19);
  g.add(parts.head, eyeL, eyeR);

  // 手臂（带关节枢轴）
  const arm = (sx) => {
    const pivot = new THREE_.Group();
    pivot.position.set(sx * 0.38, 1.48, 0);
    const m = cap(0.075, 0.46, wrap);
    m.position.y = -0.30;
    pivot.add(m);
    g.add(pivot);
    return pivot;
  };
  parts.armL = arm(-1);
  parts.armR = arm(1);

  // 腿
  const leg = (sx) => {
    const pivot = new THREE_.Group();
    pivot.position.set(sx * 0.15, 0.82, 0);
    const m = cap(0.095, 0.52, wrap);
    m.position.y = -0.40;
    const boot = new THREE_.Mesh(new THREE_.BoxGeometry(0.2, 0.12, 0.32), dark);
    boot.position.set(0, -0.76, 0.05);
    pivot.add(m, boot);
    g.add(pivot);
    return pivot;
  };
  parts.legL = leg(-1);
  parts.legR = leg(1);

  // 飘带丝带（青色能量）
  parts.ribbons = [];
  for (let i = 0; i < 3; i++) {
    const r = new THREE_.Mesh(new THREE_.PlaneGeometry(0.10, 1.05, 1, 8), ribM);
    r.position.set(-0.3 + i * 0.3, 1.2, -0.26);
    r.userData.seed = i * 1.7;
    g.add(r);
    parts.ribbons.push(r);
  }

  // 补一盏贴身冷光，保证暗场景里角色是画面最亮的主体
  const glow = new THREE_.PointLight(0x9fe8ff, 5, 5);
  glow.position.set(0, 2.0, 1.0);
  g.add(glow);

  g.userData.parts = parts;
  return g;
}

/* 姿态驱动：state = idle | run | jump | slide | wave */
export function poseMummy(g, state, t, dt) {
  const p = g.userData.parts;
  if (!p) return;
  const lerp = (o, k, v) => { o[k] += (v - o[k]) * 0.25; };

  if (state === 'run') {
    const s = Math.sin(t * 11);
    lerp(p.legL.rotation, 'x', s * 0.9);
    lerp(p.legR.rotation, 'x', -s * 0.9);
    lerp(p.armL.rotation, 'x', -s * 0.8);
    lerp(p.armR.rotation, 'x', s * 0.8);
    lerp(p.armR.rotation, 'z', 0);
    lerp(g.rotation, 'x', 0.16);
    g.position.y = Math.abs(Math.sin(t * 11)) * 0.07;
  } else if (state === 'jump') {
    lerp(p.legL.rotation, 'x', -0.5); lerp(p.legR.rotation, 'x', 0.4);
    lerp(p.armL.rotation, 'x', -1.6); lerp(p.armR.rotation, 'x', -1.6);
    lerp(g.rotation, 'x', -0.14);
  } else if (state === 'slide') {
    lerp(g.rotation, 'x', -0.9);
    lerp(p.legL.rotation, 'x', 1.1); lerp(p.legR.rotation, 'x', 0.9);
  } else if (state === 'wave') {
    lerp(p.armR.rotation, 'z', -2.3 + Math.sin(t * 13) * 0.35);
    lerp(p.armL.rotation, 'x', 0);
    lerp(g.rotation, 'x', 0);
  } else {
    const b = Math.sin(t * 1.6);
    lerp(p.legL.rotation, 'x', 0); lerp(p.legR.rotation, 'x', 0);
    lerp(p.armL.rotation, 'x', b * 0.05);
    lerp(p.armR.rotation, 'x', -b * 0.05);
    lerp(p.armR.rotation, 'z', 0.06);
    lerp(g.rotation, 'x', 0);
    g.position.y = b * 0.025;
  }

  // 飘带飘动
  for (let i = 0; i < p.ribbons.length; i++) {
    const r = p.ribbons[i];
    r.rotation.z = Math.sin(t * 2.2 + r.userData.seed) * 0.35;
    r.rotation.x = Math.sin(t * 1.7 + r.userData.seed) * 0.25 - 0.3;
  }
}

/* ---------------- 参数化枪械 ---------------- */
const GUN_SPEC = {
  '':          { name: '制式 M416', barrel: 1.5, body: 0.26, scope: false, stock: 0.5, mag: 0.34, color: 0x8fa3b5, glow: 0 },
  gun_gold:    { name: '黄金 M416', barrel: 1.5, body: 0.26, scope: false, stock: 0.5, mag: 0.34, color: 0xe0a52c, glow: 0x6b4a08 },
  gun_frost:   { name: '冰霜 98K',  barrel: 2.1, body: 0.22, scope: true,  stock: 0.62, mag: 0.18, color: 0x7fd8f5, glow: 0x0f4a5c },
  akm:        { name: 'AKM',      barrel: 1.6, body: 0.30, scope: false, stock: 0.55, mag: 0.46, color: 0x7a5a3c, glow: 0 },
  awm:        { name: 'AWM',      barrel: 2.3, body: 0.24, scope: true,  stock: 0.7,  mag: 0.2,  color: 0x4f6b4a, glow: 0 },
  smg:        { name: '冲锋枪',    barrel: 0.9, body: 0.30, scope: false, stock: 0.3,  mag: 0.42, color: 0x9aa7b3, glow: 0 }
};

export function makeWeapon(id) {
  const spec = GUN_SPEC[id] || GUN_SPEC[''];
  const g = new THREE_.Group();
  const mat = new THREE_.MeshStandardMaterial({
    color: spec.color, metalness: 0.78, roughness: 0.3,
    emissive: spec.glow || 0x000000, emissiveIntensity: spec.glow ? 0.9 : 0
  });
  const dark = new THREE_.MeshStandardMaterial({ color: 0x1a2128, metalness: 0.6, roughness: 0.45 });

  const barrel = new THREE_.Mesh(new THREE_.CylinderGeometry(0.028, 0.028, spec.barrel, 12), mat);
  barrel.rotation.z = Math.PI / 2; barrel.position.set(spec.barrel / 2 - 0.2, 0.02, 0);
  const body = new THREE_.Mesh(new THREE_.BoxGeometry(spec.barrel * 0.55, spec.body, 0.12), mat);
  body.position.set(-0.1, 0, 0);
  const stock = new THREE_.Mesh(new THREE_.BoxGeometry(spec.stock, spec.body * 1.1, 0.1), dark);
  stock.position.set(-0.2 - spec.barrel * 0.275 - spec.stock / 2 + 0.1, -0.02, 0);
  const mag = new THREE_.Mesh(new THREE_.BoxGeometry(0.16, spec.mag, 0.1), dark);
  mag.position.set(0.05, -spec.body / 2 - spec.mag / 2 + 0.04, 0);
  const grip = new THREE_.Mesh(new THREE_.BoxGeometry(0.12, 0.26, 0.09), dark);
  grip.position.set(-0.28, -0.2, 0);
  g.add(barrel, body, stock, mag, grip);

  if (spec.scope) {
    const tube = new THREE_.Mesh(new THREE_.CylinderGeometry(0.05, 0.05, 0.5, 14), dark);
    tube.rotation.z = Math.PI / 2; tube.position.set(0.05, spec.body / 2 + 0.09, 0);
    const lens = new THREE_.Mesh(new THREE_.CircleGeometry(0.045, 16),
      new THREE_.MeshBasicMaterial({ color: 0x9fe8ff }));
    lens.position.set(0.31, spec.body / 2 + 0.09, 0); lens.rotation.y = Math.PI / 2;
    g.add(tube, lens);
  }
  g.userData.spec = spec;
  return g;
}

/* 军火库 9 件商品的 3D 轮廓（非枪械的用代表性道具） */
export function makeArmoryProp(itemId) {
  if (GUN_SPEC[itemId]) return makeWeapon(itemId);
  const g = new THREE_.Group();
  const m = new THREE_.MeshStandardMaterial({ color: 0x9fb3c4, metalness: 0.5, roughness: 0.4 });
  if (itemId === 'gear_vest') {
    const v = new THREE_.Mesh(new THREE_.BoxGeometry(0.7, 0.8, 0.25), m);
    g.add(v);
  } else if (itemId === 'gear_magnet') {
    const t = new THREE_.Mesh(new THREE_.TorusGeometry(0.3, 0.09, 12, 24, Math.PI), m);
    g.add(t);
  } else if (itemId === 'gear_headset') {
    const band = new THREE_.Mesh(new THREE_.TorusGeometry(0.32, 0.04, 10, 24, Math.PI), m);
    const c1 = new THREE_.Mesh(new THREE_.CylinderGeometry(0.12, 0.12, 0.1, 16), m); c1.rotation.z = Math.PI / 2; c1.position.set(-0.32, -0.1, 0);
    const c2 = c1.clone(); c2.position.x = 0.32;
    g.add(band, c1, c2);
  } else if (itemId === 'flare') {
    const f = new THREE_.Mesh(new THREE_.CylinderGeometry(0.07, 0.07, 0.6, 12), new THREE_.MeshStandardMaterial({ color: 0xd9483b }));
    g.add(f);
  } else if (itemId === 'thermal') {
    const card = new THREE_.Mesh(new THREE_.BoxGeometry(0.5, 0.34, 0.04), new THREE_.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x0b3a52 }));
    g.add(card);
  } else {
    // 极光 / 烈焰 光轨：一条发光带
    const trail = new THREE_.Mesh(
      new THREE_.TorusGeometry(0.4, 0.05, 8, 32, Math.PI * 1.3),
      new THREE_.MeshBasicMaterial({ color: itemId === 'trail_flame' ? 0xff8a3c : 0x7fe9ff })
    );
    g.add(trail);
  }
  return g;
}
