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
import { MeshoptDecoder } from './meshopt_decoder.module.js';

const MANIFEST_URL = 'assets/models/manifest.json?v=1';

/* 渲染器绑定：只用来给贴图设 anisotropy（斜视角下贴图不发糊），
   没绑定就静默跳过，不影响任何加载流程 */
let _renderer = null;
export function bindRenderer(r) { _renderer = r; }

function applyTexQuality(root) {
  if (!_renderer || !root || !root.traverse) return;
  let max = 1;
  try { max = Math.min(8, _renderer.capabilities.getMaxAnisotropy() || 1); } catch (e) { return; }
  root.traverse((o) => {
    if (!o.isMesh || !o.material) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    mats.forEach((m) => {
      if (!m) return;
      ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap', 'alphaMap']
        .forEach((k) => {
          const t = m[k];
          if (t && t.isTexture && t.anisotropy !== max) { t.anisotropy = max; t.needsUpdate = true; }
        });
    });
  });
}
const KEY = { idle: ['idle', '待机', 'stand', 'breathe'], run: ['run', '跑步', 'jog', 'sprint', 'walk'],
              jump: ['jump', '跳跃', 'hop', 'leap'],
              victory: ['victory', '胜利', 'cheer', 'celebrat', 'wave'] };
/* 大厅点击彩蛋：从这些轨道里随机抽一段完整播放 */
const FUN_KEYS = ['舞蹈_', 'dance', '拳击', 'box', '施法', 'cast', '运球', 'crossover',
                  '大笑', 'laugh', '愤怒', 'angry', '开火', 'fire'];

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
  /* 先更新世界矩阵：GLB 的根节点常带缩放/位移，矩阵没更新时
     setFromObject 会算成局部包围盒，高度偏小 -> 缩放过头（曾把模型放大 3.6 倍） */
  obj.updateMatrixWorld(true);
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
  out.__fun = lower.filter((x) => FUN_KEYS.some((w) => x.n.indexOf(w) >= 0)).map((x) => x.c);
  return out;
}

/**
 * 载入一个模型；返回 { object, mixer, actions, hasClips }
 * 不存在时返回 null（调用方继续用占位体）
 */
export function loadModel(path, targetHeight, faceY, opts) {
  opts = opts || {};
  const key = path + '@' + targetHeight + (faceY == null ? '' : '@' + faceY.toFixed(3)) +
              (opts.raw ? '#raw' : '') + (opts.keepScale ? '#keep' : '');
  if (cache[key]) return cache[key];
  const p = new Promise((resolve) => {
    let loader;
    try {
      loader = new GLTFLoader();
      /* Tripo 导出的 glb 用 EXT_meshopt_compression 压缩，必须装解码器 */
      if (MeshoptDecoder && loader.setMeshoptDecoder) loader.setMeshoptDecoder(MeshoptDecoder);
    } catch (e) { resolve(null); return; }
    loader.load(path, (gltf) => {
      const obj = gltf.scene;
      /* 根节点常带导入时的小倾斜，清零后再统一朝向，避免人物歪着站 */
      obj.rotation.x = 0;
      obj.rotation.z = 0;
      /* Tripo 模型默认朝 +X（侧身对镜头）：大厅转 -90° 正脸对镜头，
         跑酷转 +90° 背对镜头朝前跑；faceY 由场景显式指定，武器模型不传 */
      obj.rotation.y = faceY == null
        ? (targetHeight === 2.2 ? -Math.PI / 2 : 0)
        : faceY;
      /* 武器/道具按真实尺寸建模时不能按「身高」归一化：枪的高度只有几厘米，
         归一化会把它吹成 1.6 米长的巨物；这类资产走 keepScale 原样使用 */
      if (!opts.keepScale) normalize(obj, targetHeight);
      /* RoomEnvironment 的强反射会把白绷带打成死白，压低环境光贡献。
         但武器/无人机是金属，降级后会被磨成塑料，raw 模式跳过这一步 */
      obj.traverse((o) => {
        if (!o.isMesh || !o.material) return;
        if (opts.raw) { o.frustumCulled = false; return; }
        if (!o.isMesh || !o.material) return;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (let i = 0; i < mats.length; i++) {
          const m = mats[i];
          if (!m) continue;
          if ('envMapIntensity' in m) m.envMapIntensity = 0.35;
          if ('roughness' in m && (m.roughness == null || m.roughness < 0.55)) m.roughness = 0.8;
          if ('metalness' in m) m.metalness = Math.min(m.metalness || 0, 0.1);
          m.needsUpdate = true;
        }
        o.frustumCulled = false;   // 骨骼动画会撑出原包围盒
      });

      /* ---------- 右手挂点：让武器跟着骨骼动（含所有彩蛋动作） ---------- */
      const RIGHT = /^(r_hand|righthand|hand_r|handr|bip01_r_hand|right_hand)$/i;
      let handBone = null;
      obj.traverse((o) => {
        if (handBone || !o.isBone) return;
        const nm = (o.name || '').replace(/[\s\-]/g, '_');
        if (RIGHT.test(nm)) handBone = o;
      });
      let socket = null;
      if (handBone) {
        socket = new THREE_.Group();
        socket.name = 'rightHandSocket';
        /* 骨骼常带 0.01 之类的世界缩放，先把它抵消掉，
           否则挂上去的枪会缩成针尖大小 */
        handBone.updateWorldMatrix(true, false);
        const ws = new THREE_.Vector3();
        handBone.getWorldScale(ws);
        const inv = 1 / (ws.x || 1);
        socket.scale.setScalar(inv);
        handBone.add(socket);
      }

      applyTexQuality(obj);

      const mixer = gltf.animations && gltf.animations.length ? new THREE_.AnimationMixer(obj) : null;
      const clips = mixer ? pickClips(gltf.animations) : {};
      /* Tripo 重定向把「根位移」烘进了 Hip.position：跑起来整具身体会一路飘走，
         镜头里只剩空跑道。这里把水平位移锁在第一帧，只保留竖直起伏。 */
      if (mixer) {
        gltf.animations.forEach((c) => {
          c.tracks.forEach((t) => {
            if (!/\.position$/.test(t.name)) return;
            const v = t.values;
            if (!v || v.length < 3) return;
            const x0 = v[0], z0 = v[2];
            for (let i = 0; i < v.length; i += 3) { v[i] = x0; v[i + 2] = z0; }
          });
        });
      }
      const actions = {};
      Object.keys(clips).forEach((k) => { if (k.charAt(0) !== '_') actions[k] = mixer.clipAction(clips[k]); });
      resolve({ object: obj, mixer, actions, hasClips: !!mixer, fun: clips.__fun || [],
                socket: socket, handBone: handBone, clips: gltf.animations || [] });
    }, undefined, (err) => {
      /* 失败静默降级（用占位体），只留一条 warn 便于排查，不算 pageerror */
      try { console.warn('[ModelLoader] load failed:', path, (err && err.message) || err); } catch (e) {}
      resolve(null);
    });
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
  if (kind === 'prop') {
    const f = manifest.props && manifest.props[id];
    return f ? 'assets/models/props/' + f : null;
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

/* 完整播一段（LoopOnce），结束后回调；用于大厅点击彩蛋 */
export function playOnce(model, clip, onDone, fade) {
  if (!model || !model.mixer || !clip) return 0;
  const dur = fade == null ? 0.2 : fade;
  const act = model.mixer.clipAction(clip);
  /* 先停掉当前动作，只留这一路权重，避免两段动作互相干扰 */
  Object.keys(model.actions).forEach((k) => {
    const a = model.actions[k];
    if (a && a.isRunning()) a.stop();
  });
  act.reset();
  act.setLoop(THREE_.LoopOnce, 1);
  act.clampWhenFinished = true;
  act.setEffectiveWeight(1);
  act.play();
  model.onceMode = true;
  model.current = '__once';
  const h = (e) => {
    if (e.action !== act) return;
    model.mixer.removeEventListener('finished', h);
    model.onceMode = false;
    if (onDone) onDone();
  };
  model.mixer.addEventListener('finished', h);
  return act.getClip().duration || 1;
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
