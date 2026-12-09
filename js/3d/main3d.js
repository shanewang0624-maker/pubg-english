/* ================================================================
 * main3d —— 3D 层与现有主入口的对接
 *  · 建一个 <canvas id="game-3d-canvas"> 铺在所有 .screen 之下
 *  · 注册 Lobby3D / Runner3D，按当前屏幕切换场景
 *  · 通过事件总线与上层 HUD 通信（不改动任何存档与音频逻辑）
 *  · 任何一步失败都自动退回 2D 表现，不影响现有玩法
 * ================================================================ */
import SceneManager, { bus } from './SceneManager.js';
import { bindRenderer } from './ModelLoader.js';
import Lobby3D from './Lobby3D.js';
import Runner3D from './Runner3D.js?v=137';
import Shooting3D from './Shooting3D.js?v=137';
import Evac3D from './Evac3D.js?v=138';

const LOBBY_SCREENS = ['screen-lobby', 'screen-zones', 'screen-trophies', 'screen-shop', 'screen-loadout'];
const RUN_SCREENS = ['screen-parkour', 'screen-cipher', 'screen-scope', 'screen-gunfight'];

function boot() {
  const canvas = document.getElementById('game-3d-canvas');
  if (!canvas) return;

  let sm;
  try { sm = new SceneManager(canvas); } catch (e) { console.warn('[3D] 初始化失败', e); return; }
  if (!sm.ok) return;
  bindRenderer(sm.renderer);   // 贴图各向异性过滤要拿到 renderer 才能设

  const lobby = new Lobby3D(sm);
  const runner = new Runner3D(sm);
  const shooting = new Shooting3D(sm);
  const evac = new Evac3D(sm);
  sm.register('lobby', lobby);
  sm.register('runner', runner);
  sm.register('shooting', shooting);
  sm.register('evac', evac);

  /* 上层（engine.js）通过 window.Game3D.setScreen 告诉 3D 层当前屏幕 */
  const api = {
    sm, lobby, runner, shooting, evac, bus, enabled: true,
    setScreen(id) {
      if (!api.enabled) return;
      if (LOBBY_SCREENS.indexOf(id) >= 0) {
        sm.scene.fog = null;
        sm.setActive('lobby');
        document.body.classList.add('has3d');
      } else if (id === 'screen-evac') {
        sm.scene.fog = null;
        sm.setActive('evac');
        document.body.classList.add('has3d');
      } else if (id === 'screen-scope' || id === 'screen-gunfight') {
        sm.setActive('shooting');
        document.body.classList.add('has3d');
        const lv = window.__getLevel ? window.__getLevel() : null;
        if (lv) shooting.setTheme(lv.id <= 6 ? 'metro' : (lv.id === 8 ? 'highway' : 'camp'));
      } else if (RUN_SCREENS.indexOf(id) >= 0) {
        sm.setActive('runner');
        document.body.classList.add('has3d');
        const lv = window.__getLevel ? window.__getLevel() : null;
        if (lv) runner.setTheme(lv.id <= 6 ? 'space' : (lv.id === 8 ? 'highway' : 'camp'));
      } else {
        sm.setActive(null);
        document.body.classList.remove('has3d');
      }
    },
    setSeason(s) { lobby.setSeason(s); },
    setWeapon(id) { lobby.setWeapon(id); },
    disable() { api.enabled = false; sm.setActive(null); document.body.classList.remove('has3d'); }
  };
  window.Game3D = api;

  /* 事件：上层点木乃伊 / 切武器 */
  bus.on('lobby:agentTap', () => {
    const el = document.getElementById('lb-agent');
    if (el) el.click();               // 复用 2D 的语音与立绘逻辑
  });
  bus.on('lobby:weapon', (p) => {
    const slots = document.querySelectorAll('#lb-slots .lb3-slot');
    const order = ['', 'gun_gold', 'gun_frost'];
    const i = order.indexOf(p.id);
    if (slots[i]) slots[i].click();   // 复用 2D 的装备与提示逻辑
    /* 2D 那边只改存档与 DOM，3D 的枪得自己换（否则点了底座画面不动） */
    const owns = !p.id || (() => {
      try {
        const a = JSON.parse(localStorage.getItem('pubg_armory_v1') || '{}');
        return (a.owned || []).indexOf(p.id) >= 0;
      } catch (e) { return false; }
    })();
    if (owns) lobby.setWeapon(p.id || '');
  });

  /* 跑酷：每帧从现有 Parkour 实例取状态来画 */
  const pull = () => {
    if (sm.active === 'runner' && window.__getParkour) {
      const pk = window.__getParkour();
      if (pk) runner.sync(pk);
    } else if (sm.active === 'shooting' && window.__getShooting) {
      const st = window.__getShooting();
      if (st) shooting.sync(st);
    }
    requestAnimationFrame(pull);
  };
  requestAnimationFrame(pull);
}

/* 模块脚本是延迟执行的：启动时补一次「当前屏幕」，否则首屏不会进 3D */
function bootAndSync() {
  boot();
  if (window.Game3D) {
    window.Game3D.setScreen(document.body.getAttribute('data-screen') || '');
    if (window.__getSeason) window.Game3D.setSeason(window.__getSeason());
  }
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bootAndSync);
else bootAndSync();
