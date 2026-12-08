/* ================================================================
 * MummyRig —— 程序化木乃伊特工（GLB 到位前的过渡强化版）
 *  · 胶囊骨架 + 多层交错绷带浮雕环 + 接缝明暗
 *  · 战术防弹背心（体积感）与腿挂手枪套
 *  · 脑后 4 条加长多段飘带，奔跑时明显向后飘扬
 * ================================================================ */
import { THREE_ } from './SceneManager.js';

let bandTex = null;
function bandageTexture() {
  if (bandTex) return bandTex;
  const c = document.createElement('canvas');
  c.width = 256; c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#eadfc6'; g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 28; i++) {
    const y = (i / 28) * 256;
    g.fillStyle = i % 2 ? 'rgba(150,128,92,0.34)' : 'rgba(255,251,238,0.4)';
    g.fillRect(0, y, 256, 9);
    g.strokeStyle = 'rgba(96,78,52,0.45)'; g.lineWidth = 1.6;
    g.beginPath(); g.moveTo(0, y + 9.5); g.lineTo(256, y + 9.5); g.stroke();
  }
  for (let i = 0; i < 520; i++) {
    g.fillStyle = 'rgba(112,92,62,' + (Math.random() * 0.12) + ')';
    g.fillRect(Math.random() * 256, Math.random() * 256, 2 + Math.random() * 6, 1);
  }
  bandTex = new THREE_.CanvasTexture(c);
  bandTex.wrapS = bandTex.wrapT = THREE_.RepeatWrapping;
  bandTex.repeat.set(1, 2);
  bandTex.colorSpace = THREE_.SRGBColorSpace;
  return bandTex;
}

export function makeMummy() {
  const g = new THREE_.Group();
  const wrap = new THREE_.MeshStandardMaterial({ map: bandageTexture(), roughness: 0.88 });
  const seam = new THREE_.MeshStandardMaterial({ color: 0xb9a583, roughness: 0.9 });
  const vest = new THREE_.MeshStandardMaterial({ color: 0x33453b, roughness: 0.58, metalness: 0.28 });
  const dark = new THREE_.MeshStandardMaterial({ color: 0x1b252c, roughness: 0.5, metalness: 0.35 });
  const eyeM = new THREE_.MeshBasicMaterial({ color: 0x8ff0ff });
  const ribM = new THREE_.MeshBasicMaterial({ color: 0x6fe3ff, transparent: true, opacity: 0.78, side: THREE_.DoubleSide });

  const parts = {};
  const cap = (r, len, mat) => new THREE_.Mesh(new THREE_.CapsuleGeometry(r, len, 8, 18), mat);
  /* 交错绷带浮雕环：沿肢体叠几圈略大的环，制造层次与接缝阴影 */
  const rings = (parent, r, y0, y1, n, tilt) => {
    for (let i = 0; i < n; i++) {
      const y = y0 + (y1 - y0) * (i / Math.max(1, n - 1));
      const ring = new THREE_.Mesh(new THREE_.TorusGeometry(r * 1.03, 0.018, 6, 20), seam);
      ring.rotation.x = Math.PI / 2 + (i % 2 ? tilt : -tilt);
      ring.position.y = y;
      parent.add(ring);
    }
  };

  /* 躯干 + 背心 */
  parts.torso = cap(0.30, 0.52, wrap); parts.torso.position.y = 1.18;
  g.add(parts.torso);
  const chest = new THREE_.Mesh(new THREE_.BoxGeometry(0.74, 0.56, 0.46), vest);
  chest.position.set(0, 1.26, 0.02);
  const plate = new THREE_.Mesh(new THREE_.BoxGeometry(0.5, 0.3, 0.1), dark);
  plate.position.set(0, 1.34, 0.26);
  const pouch = new THREE_.Mesh(new THREE_.BoxGeometry(0.62, 0.18, 0.18), dark);
  pouch.position.set(0, 0.98, 0.24);
  const strap = new THREE_.Mesh(new THREE_.BoxGeometry(0.78, 0.08, 0.48), dark);
  strap.position.set(0, 1.06, 0.02);
  g.add(chest, plate, pouch, strap);

  /* 头 + 发光双眸 */
  parts.head = cap(0.21, 0.14, wrap); parts.head.position.y = 1.82;
  g.add(parts.head);
  rings(g, 0.22, 1.74, 1.92, 3, 0.22);
  const eyeL = new THREE_.Mesh(new THREE_.SphereGeometry(0.048, 12, 12), eyeM);
  const eyeR = eyeL.clone();
  eyeL.position.set(-0.085, 1.84, 0.195);
  eyeR.position.set(0.085, 1.84, 0.195);
  g.add(eyeL, eyeR);

  /* 手臂 */
  const arm = (sx) => {
    const pivot = new THREE_.Group();
    pivot.position.set(sx * 0.40, 1.48, 0);
    const m = cap(0.078, 0.46, wrap); m.position.y = -0.30;
    pivot.add(m);
    rings(pivot, 0.08, -0.48, -0.12, 4, 0.3);
    g.add(pivot);
    return pivot;
  };
  parts.armL = arm(-1); parts.armR = arm(1);

  /* 腿 + 腿挂手枪套 */
  const leg = (sx) => {
    const pivot = new THREE_.Group();
    pivot.position.set(sx * 0.15, 0.82, 0);
    const m = cap(0.098, 0.52, wrap); m.position.y = -0.40;
    pivot.add(m);
    rings(pivot, 0.1, -0.62, -0.18, 4, 0.3);
    const boot = new THREE_.Mesh(new THREE_.BoxGeometry(0.21, 0.13, 0.34), dark);
    boot.position.set(0, -0.76, 0.05);
    pivot.add(boot);
    if (sx > 0) {
      const holster = new THREE_.Mesh(new THREE_.BoxGeometry(0.1, 0.26, 0.18), dark);
      holster.position.set(0.13, -0.34, 0);
      const gun = new THREE_.Mesh(new THREE_.BoxGeometry(0.06, 0.14, 0.06), vest);
      gun.position.set(0.13, -0.18, 0.02);
      pivot.add(holster, gun);
    }
    g.add(pivot);
    return pivot;
  };
  parts.legL = leg(-1); parts.legR = leg(1);

  /* 脑后 4 条加长多段飘带 */
  parts.ribbons = [];
  for (let i = 0; i < 4; i++) {
    const segs = [];
    const root = new THREE_.Group();
    root.position.set(-0.22 + i * 0.15, 1.86, -0.22);
    let parent = root;
    for (let s = 0; s < 4; s++) {
      const seg = new THREE_.Group();
      const pl = new THREE_.Mesh(new THREE_.PlaneGeometry(0.11 - s * 0.012, 0.34), ribM);
      pl.position.y = -0.17;
      seg.add(pl);
      seg.position.y = s === 0 ? 0 : -0.33;
      parent.add(seg);
      parent = seg;
      segs.push(seg);
    }
    root.userData = { seed: i * 1.3, segs };
    g.add(root);
    parts.ribbons.push(root);
  }

  const glow = new THREE_.PointLight(0x9fe8ff, 5, 5);
  glow.position.set(0, 2.0, 1.0);
  g.add(glow);

  g.userData.parts = parts;
  return g;
}

export function poseMummy(g, state, t) {
  const p = g.userData.parts;
  if (!p) return;
  const lerp = (o, k, v) => { o[k] += (v - o[k]) * 0.25; };
  let wind = 0.12;

  if (state === 'run') {
    const s = Math.sin(t * 11);
    lerp(p.legL.rotation, 'x', s * 0.9); lerp(p.legR.rotation, 'x', -s * 0.9);
    lerp(p.armL.rotation, 'x', -s * 0.8); lerp(p.armR.rotation, 'x', s * 0.8);
    lerp(p.armR.rotation, 'z', 0);
    lerp(g.rotation, 'x', 0.16);
    g.position.y = Math.abs(Math.sin(t * 11)) * 0.07;
    wind = 0.95;                       // 奔跑时飘带明显向后
  } else if (state === 'jump') {
    lerp(p.legL.rotation, 'x', -0.5); lerp(p.legR.rotation, 'x', 0.4);
    lerp(p.armL.rotation, 'x', -1.6); lerp(p.armR.rotation, 'x', -1.6);
    lerp(g.rotation, 'x', -0.14);
    wind = 0.6;
  } else if (state === 'slide') {
    lerp(g.rotation, 'x', -0.9);
    lerp(p.legL.rotation, 'x', 1.1); lerp(p.legR.rotation, 'x', 0.9);
    wind = 0.7;
  } else if (state === 'wave' || state === 'salute') {
    lerp(p.armR.rotation, 'z', -2.3 + (state === 'wave' ? Math.sin(t * 13) * 0.35 : 0));
    lerp(p.armL.rotation, 'x', 0);
    lerp(g.rotation, 'x', 0);
  } else {
    const b = Math.sin(t * 1.6);
    lerp(p.legL.rotation, 'x', 0); lerp(p.legR.rotation, 'x', 0);
    lerp(p.armL.rotation, 'x', b * 0.05); lerp(p.armR.rotation, 'x', -b * 0.05);
    lerp(p.armR.rotation, 'z', 0.06);
    lerp(g.rotation, 'x', 0);
    g.position.y = b * 0.025;
  }

  /* 多段飘带：逐段累积摆动 + 向后扬起 */
  p.ribbons.forEach((root) => {
    const u = root.userData;
    root.rotation.x = -wind - 0.1;
    u.segs.forEach((seg, i) => {
      seg.rotation.x = Math.sin(t * (2.2 + wind * 4) + u.seed + i * 0.7) * (0.16 + wind * 0.16);
      seg.rotation.z = Math.sin(t * 1.5 + u.seed + i) * 0.08;
    });
  });
}
