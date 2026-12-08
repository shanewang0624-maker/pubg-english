/* ================================================================
 * ModelLoader —— GLB 热插拔管线
 *  · 只按 assets/models/manifest.json 里登记的文件名加载；
 *    没登记就静默用占位体，绝不对不存在的路径发请求（保证 0 个 404）
 *  · 加载后自动归一化：包围盒脚底中心对齐原点，按目标身高缩放
 *  · 有 AnimationClip 就按关键词绑定 idle/run/jump/victory 并做 0.2s 淡入淡出
 *    没有骨骼就叠加程序化律动（呼吸 / 奔跑颠簸 / 跳跃倾斜）
 * ================================================================ */
import { THREE_ } from './SceneManager.js';
import { GLTFLoader } from './GLTFLoader.js';

const MANIFEST_URL = 'assets/models/manifest.json?v=1';
const KEY = { idle: ['idle', 'stand', 'breathe', 'wait'], run: ['run', 'jog', 'sprint', 'walk'],
              jump: ['jump', 'hop', 'leap'], victory: ['victory', 'cheer', 'celebrat', 'wave', 'dance'] };

let manifestPromise = null;
const cache = {};

export function loadManifest() {
  if (!manifestPromise) {
    manifestPromise = fetch(MANIFEST_URL)
      .then((r) => (r.ok ? r.json() : {}))
      .catch(() => ({}));
  }
  return manifestPromise;
}

/* 归一化：脚底中心 -> 原点；按 targetHeight 等比缩放 */
export function normalize(obj, targetHeight) {
  const box = new THREE_.Box3().setFromObject(obj);
  const size = new THREE_.Vector3(), center = new THREE_.Vector3();
  box.getSize(size); box.getCenter(center);
  const h = size.y || 1;
  const k = targetHeight / h;
  obj.scale.multiplyScalar(k);
  obj.updateMatrixWorld(true);
  const box2 = new THREE_.Box3().setFromObject(obj);
  const c2 = new THREE_.Vector3(); box2.getCenter(c2);
  obj.position.x -= c2.x;
  obj.position.z -= c2.z;
  obj.position.y -= box2.min.y;
  return { height: targetHeight, sourceHeight: h, scale: k };
}

/* 按关键词挑动作 */
function pickClips(clips) {
  const out = {};
  const lower = clips.map((c) => ({ c, n: (c.name || '').toLowerCase() }));
  Object.keys(KEY).forEach((k) => {
    const hit = lower.find((x) => KEY[k].some((w) => x.n.indexOf(w) >= 0));
    if (hit) out[k] = hit.c;
  });
  if (!out.idle && clips.length) out.idle = clips[0];
  return out;
}

/**
 * 载入一个模型；返回 { object, mixer, actions, hasClips }
 * 不存在时返回 null（调用方继续用占位体）
 */
export function loadModel(path, targetHeight) {
  const key = path + '@' + targetHeight;
  if (cache[key]) return cache[key];
  const p = new Promise((resolve) => {
    let loader;
    try { loader = new GLTFLoader(); } catch (e) { resolve(null); return; }
    loader.load(path, (gltf) => {
      const obj = gltf.scene;
      normalize(obj, targetHeight);
      const mixer = gltf.animations && gltf.animations.length ? new THREE_.AnimationMixer(obj) : null;
      const clips = mixer ? pickClips(gltf.animations) : {};
      const actions = {};
      Object.keys(clips).forEach((k) => { actions[k] = mixer.clipAction(clips[k]); });
      resolve({ object: obj, mixer, actions, hasClips: !!mixer });
    }, undefined, () => resolve(null));   // 失败也静默
  });
  cache[key] = p;
  return p;
}

/* 在 manifest 里查模型路径；没登记返回 null */
export function modelPath(manifest, kind, id) {
  if (!manifest) return null;
  if (kind === 'mummy') return manifest.mummy ? 'assets/models/' + manifest.mummy : null;
  if (kind === 'weapon') {
    const f = manifest.weapons && manifest.weapons[id];
    return f ? 'assets/models/weapons/' + f : null;
  }
  return null;
}

/* 程序化律动（无骨骼时用）：phase 由外部推进 */
export function proceduralMotion(obj, state, t) {
  if (!obj) return;
  const base = obj.userData.baseY || 0;
  if (state === 'run') {
    obj.position.y = base + Math.abs(Math.sin(t * 11)) * 0.09;
    obj.rotation.x = 0.16;
  } else if (state === 'jump') {
    obj.position.y = base;
    obj.rotation.x = -0.18;
  } else {
    obj.position.y = base + Math.sin(t * 1.6) * 0.03;   // 呼吸
    obj.rotation.x += (0 - obj.rotation.x) * 0.12;
  }
}

/* 动作切换：0.2s 交叉淡入淡出 */
export function crossFade(model, next, fade) {
  if (!model || !model.mixer) return;
  const dur = fade == null ? 0.2 : fade;
  const to = model.actions[next];
  if (!to || model.current === next) return;
  const from = model.actions[model.current];
  to.reset().fadeIn(dur).play();
  if (from && from !== to) from.fadeOut(dur);
  model.current = next;
}
