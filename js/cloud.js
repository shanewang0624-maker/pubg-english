/* =========================================================================
 * 云同步（WorkBuddy Cloud Service）
 * 只做三件事：登录、拉存档、推存档。
 * SDK 从 CDN 以 IIFE 形式加载，全局是 WorkBuddyCloud；加载失败时整块降级为
 * 不可用，绝不阻塞游戏本身。
 * ========================================================================= */
(function () {
  'use strict';

  var CONFIG = {
    endpoint: 'https://metro-escape-english.app.workbuddy.host',
    oauthRelayBaseUrl: 'https://www.workbuddy.cn/v2/as/genie-baas/oauth',
    publishableKey: 'wbpk_pOdbr98IaRycSlloskB5CU_X4Roa8C4XNLfqtcAUw5vYhT2QBZ0a7KK'
  };

  var cloud = null;
  var session = null;
  var saveTimer = null;
  var state = 'boot';        // boot | offline | out | ready | syncing | error
  var lastError = '';
  var listeners = [];

  function emit() {
    listeners.forEach(function (fn) {
      try { fn(state, session, lastError); } catch (e) { /* 监听者自己的问题，不影响主流程 */ }
    });
  }

  function setState(s, err) {
    state = s;
    lastError = err || '';
    emit();
  }

  function initClient() {
    if (!window.WorkBuddyCloud || !window.WorkBuddyCloud.createWorkBuddyCloud) {
      setState('offline', '云服务组件未能加载');
      return false;
    }
    try {
      cloud = window.WorkBuddyCloud.createWorkBuddyCloud(CONFIG);
      return true;
    } catch (e) {
      setState('offline', e && e.message ? e.message : '云服务初始化失败');
      return false;
    }
  }

  /* ---------------------------------------------------------------- 登录 */

  /* 回调地址必须是站点根路径；但要把分享码带上，
     否则登录回来后丢掉 ?sharecode=，分享链接那一层可能打不开。 */
  function redirectTarget() {
    var u = new URL(location.href);
    var code = u.searchParams.get('sharecode');
    return u.origin + '/' + (code ? '?sharecode=' + encodeURIComponent(code) : '');
  }

  function signIn() {
    if (!cloud) { setState('offline', '云服务组件未能加载'); return; }
    setState('syncing');
    cloud.auth.signInWithOAuth({ provider: 'wechat', redirectTo: redirectTarget() })
      .then(function (r) {
        if (r && r.error) { setState('out', r.error.message || '登录失败'); return; }
        if (r && r.data && r.data.url) { location.assign(r.data.url); return; }
        setState('out', '登录未返回跳转地址');
      })
      .catch(function (e) {
        setState('out', (e && e.message) || '登录失败');
      });
  }

  function signOut() {
    if (!cloud) return;
    cloud.auth.signOut().then(function () {
      session = null;
      setState('out');
    });
  }

  /* 回调分发：只有带 code/error 才走对应 provider 的处理函数 */
  function restore() {
    if (!initClient()) return Promise.resolve();

    var url = new URL(location.href);
    var hasCallback = url.searchParams.has('code') || url.searchParams.has('error');

    if (!hasCallback) {
      return cloud.auth.getSession().then(function (r) {
        session = (r && r.data) || null;
        setState(session ? 'ready' : 'out');
        if (session) pullAndMerge();
      }).catch(function (e) {
        setState('out', (e && e.message) || '会话读取失败');
      });
    }

    var provider = url.searchParams.get('provider');
    if (provider !== 'wechat' && provider !== 'workbuddy') {
      setState('out', '授权回调缺少有效的登录方式，请重新登录。');
      return Promise.resolve();
    }

    var handler = provider === 'wechat'
      ? cloud.auth.handleWechatWebCallback
      : cloud.auth.handleWorkBuddyCallback;

    if (typeof handler !== 'function') {
      setState('out', '当前云服务组件不支持该登录方式');
      return Promise.resolve();
    }

    return handler.call(cloud.auth).then(function (r) {
      if (r && r.error) { setState('out', r.error.message || '登录失败'); return; }
      if (r && r.data) {
        session = r.data;
        ['code', 'state', 'provider'].forEach(function (k) { url.searchParams.delete(k); });
        history.replaceState(null, '', url.pathname + url.search + url.hash);
        setState('ready');
        pullAndMerge();
      } else {
        setState('out');
      }
    }).catch(function (e) {
      setState('out', (e && e.message) || '登录失败');
    });
  }

  /* ---------------------------------------------------------------- 数据 */

  function game() { return window.MetroGame || null; }

  function pullAndMerge() {
    var g = game();
    if (!g) return Promise.resolve();
    setState('syncing');
    return cloud.database.from('progress').select('*').maybeSingle()
      .then(function (r) {
        if (r && r.error) throw r.error;
        var row = r && r.data;
        if (row) {
          g.applyCloud(row);
        } else {
          // 云端还没有记录：把本机进度推上去
          pushNow();
        }
        setState('ready');
      })
      .catch(function (e) {
        setState('error', (e && e.message) || '读取云端存档失败');
      });
  }

  function pushNow() {
    var g = game();
    if (!g || !cloud || !session) return Promise.resolve();
    var snap = g.snapshot();
    return cloud.database.from('progress').upsert({
      coins: snap.coins,
      unlocked: snap.unlocked,
      equip: snap.equip,
      weak: snap.weak,
      trophies: snap.trophies,
      updated_at: new Date().toISOString()
    }, { onConflict: 'owner_id' }).then(function (r) {
      if (r && r.error) throw r.error;
      setState('ready');
    }).catch(function (e) {
      setState('error', (e && e.message) || '保存到云端失败');
    });
  }

  /* 本地每次存档后调用：1.5s 防抖，避免答题时每答一题打一次网络 */
  function schedulePush() {
    if (!cloud || !session) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(pushNow, 1500);
  }

  window.MetroCloud = {
    restore: restore,
    signIn: signIn,
    signOut: signOut,
    schedulePush: schedulePush,
    pull: pullAndMerge,
    onChange: function (fn) { listeners.push(fn); fn(state, session, lastError); },
    status: function () { return { state: state, session: session, error: lastError }; }
  };
})();
