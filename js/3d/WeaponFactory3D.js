/* ================================================================
 * WeaponFactory3D —— 参数化枪械（加大部件比例差异，一眼分清枪型与皮肤）
 *  突击步枪：中等枪管 + 弹匣突出 + 提把
 *  狙击步枪：超长枪管 + 高倍镜 + 两脚架
 *  冲锋枪  ：短枪身 + 长弹匣 + 折叠托
 *  皮肤    ：黄金（暖金自发光）/ 冰霜（冰蓝自发光 + 冰晶棱）
 * ================================================================ */
import { THREE_ } from './SceneManager.js';

export const GUN_SPEC = {
  '':        { name: '制式 M416', type: 'ar',  barrel: 1.5, body: 0.26, stock: 0.5,  mag: 0.38, scope: 0, color: 0x8fa3b5, glow: 0 },
  gun_gold:  { name: '黄金 M416', type: 'ar',  barrel: 1.5, body: 0.26, stock: 0.5,  mag: 0.38, scope: 0, color: 0xe8b02c, glow: 0x6b4a08 },
  gun_frost: { name: '冰霜 98K',  type: 'snp', barrel: 2.5, body: 0.22, stock: 0.72, mag: 0.14, scope: 1, color: 0x8fe0fa, glow: 0x0f4a5c },
  akm:      { name: 'AKM',      type: 'ar',  barrel: 1.6, body: 0.32, stock: 0.58, mag: 0.5,  scope: 0, color: 0x7a5a3c, glow: 0 },
  awm:      { name: 'AWM',      type: 'snp', barrel: 2.7, body: 0.24, stock: 0.8,  mag: 0.14, scope: 1, color: 0x4f6b4a, glow: 0 },
  smg:      { name: '冲锋枪',    type: 'smg', barrel: 0.85, body: 0.30, stock: 0.28, mag: 0.5,  scope: 0, color: 0x9aa7b3, glow: 0 },
  /* 法老能量手枪：沙鹰原型 + 贯穿滑套的绿色能量瓶 + 金色符文饰条 */
  gun_energy: { name: '法老能量手枪', type: 'pistol', barrel: 0.62, body: 0.17, stock: 0, mag: 0.1,
                scope: 0, color: 0x232a31, glow: 0x0f2a1e }
};

export function makeWeapon(id) {
  const spec = GUN_SPEC[id] || GUN_SPEC[''];
  const g = new THREE_.Group();
  const mat = new THREE_.MeshStandardMaterial({
    color: spec.color, metalness: 0.92, roughness: 0.16,
    envMapIntensity: 1.8,
    emissive: spec.glow || 0x000000, emissiveIntensity: spec.glow ? 1.0 : 0
  });
  const dark = new THREE_.MeshStandardMaterial({ color: 0x232c35, metalness: 0.85, roughness: 0.25, envMapIntensity: 1.6 });

  /* ---------- 手枪：短滑套 + 能量瓶 + 斜握把 ---------- */
  if (spec.type === 'pistol') {
    const gold = new THREE_.MeshStandardMaterial({
      color: 0xd6a648, metalness: 0.96, roughness: 0.22, envMapIntensity: 1.7,
      emissive: 0x3a2508, emissiveIntensity: 0.35
    });
    const steel = new THREE_.MeshStandardMaterial({
      color: 0x222a31, metalness: 0.86, roughness: 0.38, envMapIntensity: 1.0
    });
    const energy = new THREE_.MeshStandardMaterial({
      color: 0x38ffa8, emissive: 0x18ff92, emissiveIntensity: 1.9,
      metalness: 0.15, roughness: 0.12, transparent: true, opacity: 0.94
    });

    // 滑套主体
    const slide = new THREE_.Mesh(new THREE_.BoxGeometry(0.76, 0.132, 0.132), steel);
    slide.position.set(0.16, 0.10, 0);
    g.add(slide);

    // 滑套侧面能量瓶（横向圆柱，前后各一个金属封头）
    /* 两侧对称各一组：手持翻转时总有一面对着镜头，绿瓶不会藏在里侧 */
    [1, -1].forEach((side) => {
      const zz = 0.074 * side;
      const bottle = new THREE_.Mesh(new THREE_.CylinderGeometry(0.05, 0.05, 0.44, 20), energy);
      bottle.rotation.z = Math.PI / 2;
      bottle.position.set(0.15, 0.105, zz);
      const capF = new THREE_.Mesh(new THREE_.CylinderGeometry(0.056, 0.056, 0.05, 16), gold);
      capF.rotation.z = Math.PI / 2; capF.position.set(0.39, 0.105, zz);
      const capB = capF.clone(); capB.position.x = -0.09;
      g.add(bottle, capF, capB);
    });

    // 能量瓶下方的金色符文条
    [1, -1].forEach((side) => {
      const zz = 0.076 * side;
      const t1 = new THREE_.Mesh(new THREE_.BoxGeometry(0.66, 0.02, 0.012), gold);
      t1.position.set(0.14, 0.032, zz);
      const t2 = new THREE_.Mesh(new THREE_.BoxGeometry(0.66, 0.02, 0.012), gold);
      t2.position.set(0.14, 0.176, zz);
      g.add(t1, t2);
    });

    // 枪管 + 枪口制退器（带散热槽）
    const bar = new THREE_.Mesh(new THREE_.CylinderGeometry(0.027, 0.027, 0.34, 14), dark);
    bar.rotation.z = Math.PI / 2; bar.position.set(0.70, 0.10, 0);
    const comp = new THREE_.Mesh(new THREE_.BoxGeometry(0.15, 0.105, 0.13), steel);
    comp.position.set(0.86, 0.10, 0);
    g.add(bar, comp);
    for (let i = 0; i < 3; i++) {
      const slot = new THREE_.Mesh(new THREE_.BoxGeometry(0.012, 0.07, 0.155), dark);
      slot.position.set(0.82 + i * 0.04, 0.10, 0);
      g.add(slot);
    }

    // 顶部战术导轨
    for (let i = 0; i < 5; i++) {
      const rib = new THREE_.Mesh(new THREE_.BoxGeometry(0.055, 0.014, 0.10), steel);
      rib.position.set(-0.06 + i * 0.075, 0.185, 0);
      g.add(rib);
    }

    // 击锤
    const hammer = new THREE_.Mesh(new THREE_.BoxGeometry(0.07, 0.09, 0.06), steel);
    hammer.position.set(-0.24, 0.155, 0); hammer.rotation.z = 0.35;
    g.add(hammer);

    // 握把（后倾）+ 弹匣井 + 金色圆徽
    const gripMat = new THREE_.MeshStandardMaterial({ color: 0x23282e, metalness: 0.35, roughness: 0.72, envMapIntensity: 0.8 });
    const grip = new THREE_.Mesh(new THREE_.BoxGeometry(0.165, 0.44, 0.112), gripMat);
    grip.position.set(-0.25, -0.20, 0); grip.rotation.z = 0.20;
    const well = new THREE_.Mesh(new THREE_.BoxGeometry(0.155, 0.06, 0.10), gold);
    well.position.set(-0.31, -0.44, 0); well.rotation.z = 0.20;
    const badge = new THREE_.Mesh(new THREE_.CircleGeometry(0.048, 18), gold);
    badge.position.set(-0.28, -0.20, 0.062);
    g.add(grip, well, badge);

    // 扳机护圈 + 扳机
    const guard = new THREE_.Mesh(new THREE_.TorusGeometry(0.085, 0.013, 8, 22, Math.PI), steel);
    guard.position.set(-0.055, -0.075, 0); guard.rotation.z = Math.PI;
    const trig = new THREE_.Mesh(new THREE_.BoxGeometry(0.018, 0.062, 0.028), gold);
    trig.position.set(-0.045, -0.085, 0); trig.rotation.z = 0.18;
    g.add(guard, trig);

    /* 顶部红点瞄准镜：两段镜座 + 一个发光目镜 */
    const mount = new THREE_.Mesh(new THREE_.BoxGeometry(0.10, 0.028, 0.06), dark);
    mount.position.set(-0.02, 0.152, 0);
    const tube = new THREE_.Mesh(new THREE_.CylinderGeometry(0.042, 0.042, 0.14, 14), dark);
    tube.rotation.z = Math.PI / 2; tube.position.set(0.02, 0.196, 0);
    const lens = new THREE_.Mesh(new THREE_.CircleGeometry(0.030, 16),
      new THREE_.MeshBasicMaterial({ color: 0x6fff8f }));
    lens.position.set(0.095, 0.196, 0); lens.rotation.y = Math.PI / 2;
    g.add(mount, tube, lens);

    // 准星 / 照门
    const front = new THREE_.Mesh(new THREE_.BoxGeometry(0.02, 0.03, 0.03), gold);
    front.position.set(0.52, 0.205, 0);
    const rear = new THREE_.Mesh(new THREE_.BoxGeometry(0.03, 0.028, 0.07), gold);
    rear.position.set(-0.18, 0.205, 0);
    g.add(front, rear);

    /* 能量瓶中央的辉光，让它在暗厅里自己发亮 */
    const halo = new THREE_.Mesh(
      new THREE_.SphereGeometry(0.16, 16, 12),
      new THREE_.MeshBasicMaterial({ color: 0x35ffa0, transparent: true, opacity: 0.16,
        blending: THREE_.AdditiveBlending, depthWrite: false })
    );
    halo.position.set(0.15, 0.105, 0.074);
    halo.scale.set(1.6, 0.9, 1);
    g.add(halo);

    g.userData.pistol = true;
    return g;
  }

  const half = spec.barrel * 0.5;

  // 枪管（狙击枪明显更长更粗）
  const barrelR = spec.type === 'snp' ? 0.036 : (spec.type === 'smg' ? 0.026 : 0.03);
  const barrel = new THREE_.Mesh(new THREE_.CylinderGeometry(barrelR, barrelR, spec.barrel, 14), mat);
  barrel.rotation.z = Math.PI / 2;
  barrel.position.set(spec.barrel / 2 - 0.25, 0.02, 0);
  const muzzle = new THREE_.Mesh(new THREE_.CylinderGeometry(barrelR * 1.7, barrelR * 1.7, 0.12, 14), dark);
  muzzle.rotation.z = Math.PI / 2;
  muzzle.position.set(spec.barrel - 0.25, 0.02, 0);

  // 机匣
  const body = new THREE_.Mesh(new THREE_.BoxGeometry(half + 0.25, spec.body, 0.13), mat);
  body.position.set(-0.1, 0, 0);

  // 枪托
  const stock = new THREE_.Mesh(new THREE_.BoxGeometry(spec.stock, spec.body * 1.15, 0.11), dark);
  stock.position.set(-0.22 - spec.stock / 2, -0.03, 0);
  const butt = new THREE_.Mesh(new THREE_.BoxGeometry(0.08, spec.body * 1.5, 0.13), mat);
  butt.position.set(-0.22 - spec.stock, -0.03, 0);

  // 弹匣（冲锋枪最长，狙击枪最短）
  const mag = new THREE_.Mesh(new THREE_.BoxGeometry(0.17, spec.mag, 0.1), dark);
  mag.position.set(0.06, -spec.body / 2 - spec.mag / 2 + 0.03, 0);
  mag.rotation.z = spec.type === 'ar' ? 0.18 : 0;

  // 握把
  const grip = new THREE_.Mesh(new THREE_.BoxGeometry(0.13, 0.28, 0.09), dark);
  grip.position.set(-0.26, -0.22, 0);
  grip.rotation.z = -0.2;

  g.add(barrel, muzzle, body, stock, butt, mag, grip);

  if (spec.type === 'ar') {
    const handle = new THREE_.Mesh(new THREE_.BoxGeometry(0.36, 0.07, 0.07), dark);
    handle.position.set(0.0, spec.body / 2 + 0.07, 0);
    const sight = new THREE_.Mesh(new THREE_.BoxGeometry(0.08, 0.1, 0.06), dark);
    sight.position.set(0.28, spec.body / 2 + 0.06, 0);
    g.add(handle, sight);
  }
  if (spec.scope) {
    const tube = new THREE_.Mesh(new THREE_.CylinderGeometry(0.065, 0.065, 0.62, 16), dark);
    tube.rotation.z = Math.PI / 2;
    tube.position.set(0.02, spec.body / 2 + 0.13, 0);
    const bell = new THREE_.Mesh(new THREE_.CylinderGeometry(0.085, 0.065, 0.14, 16), dark);
    bell.rotation.z = Math.PI / 2;
    bell.position.set(0.38, spec.body / 2 + 0.13, 0);
    const lens = new THREE_.Mesh(new THREE_.CircleGeometry(0.075, 18),
      new THREE_.MeshBasicMaterial({ color: 0x9fe8ff }));
    lens.position.set(0.455, spec.body / 2 + 0.13, 0);
    lens.rotation.y = Math.PI / 2;
    const bipod = new THREE_.Mesh(new THREE_.BoxGeometry(0.04, 0.26, 0.3), dark);
    bipod.position.set(0.7, -0.16, 0);
    g.add(tube, bell, lens, bipod);
  }
  if (spec.type === 'smg') {
    const fore = new THREE_.Mesh(new THREE_.BoxGeometry(0.3, 0.07, 0.1), dark);
    fore.position.set(0.34, -0.1, 0);
    g.add(fore);
  }
  if (spec.glow) {
    // 皮肤特效：发光棱线
    const edge = new THREE_.Mesh(new THREE_.BoxGeometry(half + 0.3, 0.02, 0.15),
      new THREE_.MeshBasicMaterial({ color: spec.color }));
    edge.position.set(-0.1, spec.body / 2 + 0.012, 0);
    g.add(edge);
  }

  g.userData.spec = spec;
  return g;
}
