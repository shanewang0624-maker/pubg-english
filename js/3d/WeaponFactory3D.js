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
  smg:      { name: '冲锋枪',    type: 'smg', barrel: 0.85, body: 0.30, stock: 0.28, mag: 0.5,  scope: 0, color: 0x9aa7b3, glow: 0 }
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
