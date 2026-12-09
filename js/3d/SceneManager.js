/* ================================================================
 * SceneManager —— 全局单例 3D 场景管理器（Three.js r160）
 * 职责：渲染器 / 相机 / 自适应 FOV / 渲染循环 / 场景注册与切换 / 事件总线
 * 约定：上层 HTML HUD 不直接碰 Three，只通过 bus 事件和 setActive 通信。
 * ================================================================ */
import * as THREE from './three.module.min.js';

/* ---------------- 事件总线 ---------------- */
const handlers = {};
export const bus = {
  on(type, fn) { (handlers[type] = handlers[type] || []).push(fn); return fn; },
  off(type, fn) {
    if (!handlers[type]) return;
    handlers[type] = handlers[type].filter((f) => f !== fn);
  },
  emit(type, payload) {
    (handlers[type] || []).slice().forEach((f) => {
      try { f(payload); } catch (e) { console.error('[bus]', type, e); }
    });
  }
};

/* ---------------- 管理器 ---------------- */
class SceneManager {
  constructor(canvas) {
    this.canvas = canvas;
    this.scenes = {};          // name -> { group, camera?, update?, onEnter?, onExit? }
    this.active = null;
    this.running = false;
    this.raf = 0;
    this.last = 0;
    this.portrait = false;
    this.aspect = 1;
    this.ok = false;

    try {
      this.renderer = new THREE.WebGLRenderer({
        canvas: canvas,
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance'
      });
    } catch (e) {
      console.warn('[3D] WebGL 不可用，保持 2D 表现', e);
      return;
    }
    this.ok = true;

    /* 性能：pixelRatio 上限 2，避免手机上 3x 屏把填充率打爆 */
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    /* 没有色调映射时，聚光灯打在白色绷带上会直接削顶成纯白（细节全丢） */
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 200);
    this.clock = new THREE.Clock();

    this.resize();
    window.addEventListener('resize', () => this.resize());
    window.addEventListener('orientationchange', () => setTimeout(() => this.resize(), 120));
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.stop(); else if (this.active) this.start();
    });
  }

  register(name, scene) {
    this.scenes[name] = scene;
    if (scene.group) scene.group.visible = false;
    this.scene.add(scene.group);
  }

  setActive(name) {
    if (!this.ok) return;
    const next = this.scenes[name];
    if (this.active === name) return;
    const prev = this.scenes[this.active];
    if (prev) { if (prev.onExit) prev.onExit(); prev.group.visible = false; }
    this.active = next ? name : null;
    if (next) {
      next.group.visible = true;
      if (next.onEnter) next.onEnter();
      this.start();
    } else {
      this.stop();
    }
    bus.emit('scene:change', { name: this.active });
  }

  /* 横竖屏自适应：竖屏拉宽 FOV 并把相机拉远，保证主角不被 HUD 挡 */
  resize() {
    if (!this.ok) return;
    const w = window.innerWidth, h = window.innerHeight;
    this.aspect = w / Math.max(1, h);
    this.portrait = this.aspect < 0.85;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = this.aspect;
    /* baseFov 是「未做运镜」的基准值：跑酷/开镜会在它上面做 FOV 推拉，
       但离开场景时必须回到这里，否则大厅会继承上一个场景的镜头 */
    this.camera.fov = this.portrait ? 62 : 44;
    this.baseFov = this.camera.fov;
    this.camera.updateProjectionMatrix();
    const sc = this.scenes[this.active];
    if (sc && sc.onResize) sc.onResize(this);
  }

  start() {
    if (!this.ok || this.running) return;
    this.running = true;
    this.last = performance.now();
    const loop = (ts) => {
      if (!this.running) return;
      const dt = Math.min(0.05, (ts - this.last) / 1000);
      this.last = ts;
      const t = this.clock.getElapsedTime();
      const sc = this.scenes[this.active];
      if (sc && sc.update) sc.update(dt, t, this);
      this.renderer.render(this.scene, this.camera);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  /* 屏幕坐标 -> 射线拾取（给底座槽位用） */
  /* 返回 Raycaster：调用方自己 intersectObjects 拿 distance 排序 */
  ray(clientX, clientY) {
    if (!this.ok) return null;
    const r = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - r.left) / r.width) * 2 - 1,
      -((clientY - r.top) / r.height) * 2 + 1
    );
    const rc = new THREE.Raycaster();
    rc.setFromCamera(ndc, this.camera);
    return rc;
  }

  pick(clientX, clientY, objects) {
    if (!this.ok) return null;
    const r = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - r.left) / r.width) * 2 - 1,
      -((clientY - r.top) / r.height) * 2 + 1
    );
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const hit = ray.intersectObjects(objects, true)[0];
    return hit ? hit.object : null;
  }
}

export const THREE_ = THREE;
export default SceneManager;
