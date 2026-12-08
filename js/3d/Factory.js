/* ================================================================
 * Factory —— 统一出口（实现已拆分到 MummyRig / WeaponFactory3D）
 * ================================================================ */
export { makeMummy, poseMummy } from './MummyRig.js';
export { makeWeapon, GUN_SPEC } from './WeaponFactory3D.js';
import { THREE_ } from './SceneManager.js';
import { makeWeapon } from './WeaponFactory3D.js';

/* 军火库 9 件商品里非枪械的道具轮廓 */
export function makeArmoryProp(itemId) {
  try { return makeWeapon(itemId); } catch (e) {}
  const g = new THREE_.Group();
  const m = new THREE_.MeshStandardMaterial({ color: 0x9fb3c4, metalness: 0.5, roughness: 0.4 });
  if (itemId === 'gear_vest') g.add(new THREE_.Mesh(new THREE_.BoxGeometry(0.7, 0.8, 0.25), m));
  else if (itemId === 'gear_magnet') g.add(new THREE_.Mesh(new THREE_.TorusGeometry(0.3, 0.09, 12, 24, Math.PI), m));
  else if (itemId === 'gear_headset') {
    g.add(new THREE_.Mesh(new THREE_.TorusGeometry(0.32, 0.04, 10, 24, Math.PI), m));
  } else if (itemId === 'flare') {
    g.add(new THREE_.Mesh(new THREE_.CylinderGeometry(0.07, 0.07, 0.6, 12),
      new THREE_.MeshStandardMaterial({ color: 0xd9483b })));
  } else if (itemId === 'thermal') {
    g.add(new THREE_.Mesh(new THREE_.BoxGeometry(0.5, 0.34, 0.04),
      new THREE_.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x0b3a52 })));
  } else {
    g.add(new THREE_.Mesh(new THREE_.TorusGeometry(0.4, 0.05, 8, 32, Math.PI * 1.3),
      new THREE_.MeshBasicMaterial({ color: itemId === 'trail_flame' ? 0xff8a3c : 0x7fe9ff })));
  }
  return g;
}
