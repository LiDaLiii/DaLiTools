// 常驻功能（M-349 起改名，模块 id 仍是 tidy）
// 三个页面：合并窗口（同一个文件夹只留一个窗口）、剪贴板历史（clipboard.js 管）、
// 老板键（boss.js 管，M-350 搬进来的第三页）。
// 侧栏每页名字右边一个开关：开=这个功能干活，关=停手；状态存后端，重启记住。
// 合并窗口后端在 src-tauri/src/tidy.rs（命令 tidy_state / tidy_set）；
// 剪贴板开关在 src-tauri/src/clipboard.rs（命令 clip_state / clip_set）；
// 老板键开关在后端 boss.rs 配置的 enabled 字段（命令 boss_get / boss_set）。

(function () {
  'use strict';

  var MOD = 'tidy';
  var el = function (id) { return document.getElementById(id); };

  function call(cmd, args) {
    var body = { cmd: cmd, args: args || {} };
    if (/^(mod_fs_list|mod_fs_read|mod_log)$/.test(cmd)) body.args.id = MOD;
    return fetch('/__dali/api', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (!j.ok) throw new Error(j.error || 'failed');
      return j.data;
    });
  }

  var S = { enabled: false, intervalMs: 900, windows: [], dups: [], total: 0 };
  var clipEnabled = true;

  // M-559：同页挂载时 mount.js 已经并行问齐了三份真值（tidy_state / clip_state / boss_get），
  // 并且在插进文档之前就把开关画对了；这里直接沿用，免得脚本再按默认值算一遍、
  // 也免得开关刚出现就被点时按错方向翻。
  var PRE = window.__daliTidyStates || {};
  function pre(k, fallback) { return (PRE[k] === null || PRE[k] === undefined) ? fallback : !!PRE[k]; }
  S.enabled = pre('tidy', S.enabled);
  clipEnabled = pre('clip', clipEnabled);

  // 嵌在外壳里：不画自己的标题行（页面里的大标题已经说明这是什么）
  if (window.self !== window.top) {
    document.body.classList.add('inframe');
  }

  function showPath(url) {
    var s = String(url || '').replace(/^file:\/\/\//, '').replace(/\//g, '\\');
    try { s = decodeURIComponent(s); } catch (e) {}
    return s;
  }

  /* ── 页面切换 ─────────────────────────────── */
  // M-467：切页与「记住上次停在哪页」交给通用组件 design/pagerail.js，
  // 外观仍是这三行（整行挂 is-current），记忆键是 dali:page.dali.tidy。
  var rail = window.DSHPageRail ? window.DSHPageRail.mount({
    uid: 'dali.tidy',
    items: [
      { id: 'tidy', btn: 'navTidy', mark: 'navTidyRow', panel: 'viewTidy' },
      { id: 'clip', btn: 'navClip', mark: 'navClipRow', panel: 'viewClip' },
      { id: 'boss', btn: 'navBoss', mark: 'navBossRow', panel: 'viewBoss' }
    ]
  }) : null;

  function showView(which) {
    if (rail) { rail.show(which); return; }
    el('viewTidy').hidden = which !== 'tidy';
    el('viewClip').hidden = which !== 'clip';
    el('viewBoss').hidden = which !== 'boss';
    el('navTidyRow').classList.toggle('is-current', which === 'tidy');
    el('navClipRow').classList.toggle('is-current', which === 'clip');
    el('navBossRow').classList.toggle('is-current', which === 'boss');
  }
  el('navTidy').addEventListener('click', function () { showView('tidy'); });
  el('navClip').addEventListener('click', function () { showView('clip'); });
  el('navBoss').addEventListener('click', function () { showView('boss'); });

  // 全局热键 ctrl+alt+v：外壳切到常驻功能后给模块发这条，转到剪贴板页
  window.addEventListener('message', function (e) {
    if (e.data && e.data.type === 'dali:page' && e.data.page === 'clip') showView('clip');
  });

  /* ── 合并窗口页 ───────────────────────────── */

  // M-559：写开关统一走 DaliSwitch.set（没加载到就退化成直接写 data-on）：
  // 只有「从未知态第一次落地」那一次掐过渡，用户手点仍按 180ms 走。
  function setSw(id, on) {
    var n = el(id);
    if (!n) return;
    if (window.DaliSwitch && window.DaliSwitch.set) window.DaliSwitch.set(n, on);
    else { n.dataset.on = on ? 'true' : 'false'; n.removeAttribute('data-unknown'); }
  }

  // M-312：开关已搬进侧栏（M-349），页面里只留「正在看护的文件夹地址」，
  // 一串分号隔开，全量塞 title
  function paint() {
    setSw('swTidy', S.enabled);
    setSw('swTidyPage', S.enabled);

    var paths = (S.windows || []).map(function (w) { return showPath(w.url); });
    var stat = el('stat');
    stat.textContent = paths.length ? paths.join('；') : '现在没有打开的文件夹窗口';
    stat.title = paths.join('\n');
  }

  function load() {
    return call('tidy_state').then(function (d) {
      S = d || S;
      paint();
    }).catch(function (e) {
      el('stat').textContent = '读取失败：' + e.message;
    });
  }

  function toggleTidy() {
    var next = S.enabled !== true;
    S.enabled = next;
    paint();
    call('tidy_set', { enabled: next }).catch(function () { load(); });
  }
  el('swTidy').addEventListener('click', toggleTidy);
  el('swTidyPage').addEventListener('click', toggleTidy);

  /* ── 剪贴板开关（列表逻辑在 clipboard.js）──── */

  function paintClip() {
    setSw('swClip', clipEnabled);
    setSw('swClipPage', clipEnabled);
  }

  call('clip_state').then(function (d) {
    clipEnabled = !!(d && d.enabled);
    paintClip();
  }).catch(function () { /* 读不到就保持默认开 */ });

  function toggleClip() {
    clipEnabled = !clipEnabled;
    paintClip();
    call('clip_set', { on: clipEnabled }).catch(function () {
      clipEnabled = !clipEnabled;
      paintClip();
    });
  }
  el('swClip').addEventListener('click', toggleClip);
  el('swClipPage').addEventListener('click', toggleClip);

  /* ── 老板键开关（页面内容在 boss.js）────────── */

  var bossOn = pre('boss', true);

  function paintBoss() {
    setSw('swBoss', bossOn);
    setSw('swBossPage', bossOn);
  }

  call('boss_get').then(function (d) {
    bossOn = !!(d && d.enabled !== false);
    paintBoss();
  }).catch(function () { /* 读不到就保持默认开 */ });

  function toggleBoss() {
    bossOn = !bossOn;
    paintBoss();
    call('boss_set', { enabled: bossOn }).catch(function () {
      bossOn = !bossOn;
      paintBoss();
    });
  }
  el('swBoss').addEventListener('click', toggleBoss);
  el('swBossPage').addEventListener('click', toggleBoss);

  load();
  setInterval(function () {
    if (document.hidden) return;
    // 只在合并窗口页可见时刷地址；剪贴板页有自己的轮询
    if (el('viewTidy').hidden) return;
    load();
  }, 2500);
})();
