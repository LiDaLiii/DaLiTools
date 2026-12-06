// 老板键页（M-350）：从 modules/boss/ui/index.html 原样搬进常驻功能第三页。
// 后端 boss_* 命令没动；总开关 swBoss 在 tidy.js 里管（boss_set enabled）。
(function () {
  'use strict';
  if (window.__bossLoaded) return;
  window.__bossLoaded = true;

  var state = { targets: [], apps: [], hotkey: 'ctrl+shift+z',
                ghostDnHotkey: 'ctrl+shift+x', ghostUpHotkey: 'ctrl+shift+c',
                ghosted: false, hidden: false, moveOffScreen: true,
                busy: false, capturing: false, capSlot: '' };

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  /* ---------- 主题 ---------- */
  function applyTheme(t) { document.documentElement.dataset.theme = (t === 'light' ? 'light' : 'dark'); }
  try {
    var savedT = localStorage.getItem('dali:theme') || 'system';
    applyTheme(savedT === 'system' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : savedT);
  } catch (e) { applyTheme('dark'); }
  window.addEventListener('message', function (e) {
    if (!e.data || e.data.type !== 'dali:theme') return;
    var t = e.data.theme;
    applyTheme(!t || t === 'system' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : t);
  });
  try {
    matchMedia('(prefers-color-scheme: light)').addEventListener('change', function (e) {
      var s = localStorage.getItem('dali:theme') || 'system';
      if (s === 'system') applyTheme(e.matches ? 'light' : 'dark');
    });
  } catch (e) {}

  /* ---------- API ---------- */
  function call(cmd, args) {
    return fetch('/__dali/api', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cmd: cmd, args: args || {} })
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (!j || j.ok === false) throw new Error((j && j.error) || 'api error');
      return j.data;
    });
  }

  /* ---------- 图标：没有真图标时用名字首字生成色块 ---------- */
  var HUES = [212, 268, 158, 32, 340, 190, 22, 122, 300, 46];
  function hueOf(s) {
    var h = 0;
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return HUES[h % HUES.length];
  }
  function iconHtml(app) {
    if (app.icon) return '<img src="' + app.icon + '" alt="">';
    var t = (app.title || '').trim();
    var ch = t ? Array.from(t)[0] : ((app.name || '?')[0] || '?').toUpperCase();
    var h = hueOf((app.name || '') + (app.title || ''));
    return '<span class="ic" style="background:hsl(' + h + ' 62% 46%)">' + esc(ch) + '</span>';
  }

  /* ---------- 热键改键 ---------- */
  function pretty(hk) {
    return String(hk || '').split('+').map(function (p) {
      if (!p) return p;
      if (p.length === 1) return p.toUpperCase();
      return p.charAt(0).toUpperCase() + p.slice(1).toLowerCase();
    }).join('+');
  }
  function codeToKey(code) {
    if (/^Key[A-Z]$/.test(code)) return code.slice(3);
    if (/^Digit[0-9]$/.test(code)) return code.slice(5);
    if (/^F([1-9]|1[0-2])$/.test(code)) return code;
    var m = { Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']',
              Backslash: '\\\\', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/',
              Space: 'Space', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
              Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', Insert: 'Insert', Delete: 'Delete' };
    return m[code] || '';
  }
  // slot：'boss'=老板键，'dn'=更透明，'up'=更不透明
  function keyEl(slot) { return slot === 'dn' ? $('kDn') : (slot === 'up' ? $('kUp') : $('kBoss')); }
  function curKey(slot) {
    return slot === 'dn' ? state.ghostDnHotkey : (slot === 'up' ? state.ghostUpHotkey : state.hotkey);
  }
  function setCapture(on, slot) {
    state.capturing = on;
    state.capSlot = slot || '';
    document.body.dataset.cap = on ? '1' : '0';
    ['kBoss', 'kDn', 'kUp'].forEach(function (id) { $(id).classList.toggle('cap', false); });
    if (on) keyEl(slot).classList.add('cap');
    keyEl(slot).textContent = on ? '按下组合键…' : pretty(curKey(slot));
  }
  ['kBoss', 'kDn', 'kUp'].forEach(function (id) {
    $(id).addEventListener('click', function () {
      var slot = id === 'kDn' ? 'dn' : (id === 'kUp' ? 'up' : 'boss');
      setCapture(!state.capturing || state.capSlot !== slot, slot);
    });
  });
  document.addEventListener('keydown', function (e) {
    if (!state.capturing) return;
    e.preventDefault(); e.stopPropagation();
    if (e.key === 'Escape') { setCapture(false, state.capSlot); return; }
    if (['Control', 'Shift', 'Alt', 'Meta'].indexOf(e.key) >= 0) return;
    var main = codeToKey(e.code);
    if (!main) return;
    var slot = state.capSlot;
    if (!e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) {
      keyEl(slot).textContent = '至少带 Ctrl / Alt / Shift';
      return;
    }
    var parts = [];
    if (e.ctrlKey) parts.push('Ctrl');
    if (e.altKey) parts.push('Alt');
    if (e.shiftKey) parts.push('Shift');
    if (e.metaKey) parts.push('Super');
    parts.push(main);
    if (slot === 'dn') saveGhostHotkey('dn', parts.join('+'));
    else if (slot === 'up') saveGhostHotkey('up', parts.join('+'));
    else saveHotkey(parts.join('+'));
  });
  function saveHotkey(s) {
    var el = $('kBoss');
    el.textContent = '注册中…';
    call('boss_hotkey_set', { hotkey: s }).then(function (d) {
      state.hotkey = (d && d.hotkey) || s.toLowerCase();
      setCapture(false, 'boss');
      foot('老板键已改为 ' + pretty(state.hotkey));
    }).catch(function (e) {
      setCapture(false, 'boss');
      foot('改键失败：' + e.message);
    });
  }
  function saveGhostHotkey(slot, s) {
    var el = keyEl(slot);
    if (s.toLowerCase() === state.hotkey) {
      setCapture(false, slot);
      el.textContent = '跟老板键一样';
      foot('透明热键要换个组合');
      return;
    }
    var other = slot === 'dn' ? state.ghostUpHotkey : state.ghostDnHotkey;
    if (s.toLowerCase() === other) {
      setCapture(false, slot);
      el.textContent = '两个键一样';
      foot('两个透明热键要不一样');
      return;
    }
    el.textContent = '注册中…';
    call(slot === 'dn' ? 'boss_ghost_down_hotkey_set' : 'boss_ghost_up_hotkey_set', { hotkey: s }).then(function (d) {
      if (slot === 'dn') state.ghostDnHotkey = (d && d.hotkey) || s.toLowerCase();
      else state.ghostUpHotkey = (d && d.hotkey) || s.toLowerCase();
      setCapture(false, slot);
      foot('透明热键已改为 ' + pretty(curKey(slot)));
    }).catch(function (e) {
      setCapture(false, slot);
      foot('改键失败：' + e.message);
    });
  }

  /* ---------- 渲染 ---------- */
  var GENERIC_TITLE = /^(设置|选项|偏好设置|属性|settings|options|preferences|properties)$/i;
  var FRIENDLY = { weixin: '微信设置', systemsettings: '系统设置', applicationframehost: '系统设置', qq: 'QQ 设置', wxwork: '企业微信设置' };
  function appLabel(a) {
    var raw = String(a.title || a.name || '').trim();
    var key = String(a.name || '').toLowerCase();
    if (GENERIC_TITLE.test(raw) && FRIENDLY[key]) return FRIENDLY[key];
    return raw || a.name;
  }

  function foot(msg) { $('foot').textContent = msg || ''; }

  function render() {
    var st = $('st');
    st.textContent = state.hidden ? '已藏起来' : (state.ghosted ? '已透明' : '待命');
    st.className = 'pill' + ((state.hidden || state.ghosted) ? ' pill-accent' : '');
    if (!state.capturing) {
      $('kBoss').textContent = pretty(state.hotkey);
      $('kDn').textContent = pretty(state.ghostDnHotkey);
      $('kUp').textContent = pretty(state.ghostUpHotkey);
    }

    var box = $('list');
    if (!state.apps.length) {
      box.innerHTML = '<div class="empty"><div class="empty-title">没读到可以藏的程序</div><div class="empty-sub">等程序跑起来再看看</div></div>';
      return;
    }
    var h = '';
    state.apps.forEach(function (a) {
      var on = state.targets.some(function (t) { return t.toLowerCase() === a.name.toLowerCase(); });
      var tip = appLabel(a) + '\n进程：' + a.name + (a.running === false ? '（现在没在运行）' : '');
      h += '<div class="tile" title="' + esc(tip) + '" data-on="' + on +
           '" data-run="' + (a.running !== false) + '" data-name="' + esc(a.name) + '">' +
           iconHtml(a) + '</div>';
    });
    box.innerHTML = h;
  }

  function load() {
    return Promise.all([call('boss_get'), call('boss_apps')]).then(function (r) {
      var c = r[0] || {};
      state.targets = c.targets || [];
      state.hotkey = (c.hotkey || 'ctrl+shift+z').toLowerCase();
      state.ghostDnHotkey = (c.ghost_down_hotkey || 'ctrl+shift+x').toLowerCase();
      state.ghostUpHotkey = (c.ghost_up_hotkey || 'ctrl+shift+c').toLowerCase();
      state.ghosted = !!c.ghosted;
      state.hidden = !!c.hidden;
      state.moveOffScreen = c.move_off_screen !== false;
      state.apps = (r[1] || []).filter(function (a) { return !/^dali$/i.test(a.name); });
      render();
    }).catch(function (e) {
      $('list').innerHTML = '<div class="empty"><div class="empty-title">读取失败</div><div class="empty-sub">' + esc(e.message) + '</div></div>';
    });
  }

  function persist() {
    return call('boss_set', { targets: state.targets, moveOffScreen: state.moveOffScreen }).catch(function () {});
  }

  $('list').addEventListener('click', function (e) {
    var it = e.target.closest('.tile');
    if (!it) return;
    var name = it.dataset.name;
    var i = state.targets.findIndex(function (t) { return t.toLowerCase() === name.toLowerCase(); });
    if (i >= 0) state.targets.splice(i, 1);
    else state.targets.push(name);
    render();
    persist();
  });

  load();
  setInterval(load, 3000);
})();
