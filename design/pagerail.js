// 模块内页侧栏的通用行为（M-467）
// 模块自己画侧栏的 DOM 和样式（外观一个字都别改），这里只统一「切页 + 记住上次那一页」。
//
// 用法：
//   var rail = DSHPageRail.mount({
//     uid: 'dali.tidy',                    // 模块身份，记忆键是 dali:page.<uid>
//     items: [                             // 按侧栏里从上到下的顺序写
//       { id: 'tidy', btn: 'navTidy', mark: 'navTidyRow', panel: 'viewTidy' },
//       ...
//     ],
//     legacy: { key: 'dali:screen-page', map: { ocr: 'ocr' } }  // 可选：老键迁移一次
//   });
//   rail.show('clip');          // 切页（记录里的页不存在时自动退回第一页）
//   rail.current();             // 现在是哪一页
//
// btn / mark / panel 既可以是元素，也可以是 id 字符串；mark 省略时就是 btn。
// 有 mark 的（常驻功能那种「整行高亮」）挂 is-current 到 mark 上，按钮带 aria-selected 时一起写。

(function () {
  'use strict';

  var PFX = 'dali:page.';

  function pick(v) {
    if (!v) return null;
    if (typeof v === 'string') return document.getElementById(v);
    return v;
  }

  function read(key) {
    try { return localStorage.getItem(key) || ''; } catch (e) { return ''; }
  }

  function write(key, val) {
    if (window.DSHLS && window.DSHLS.set) return window.DSHLS.set(key, val);
    try { localStorage.setItem(key, val); return true; } catch (e) {
      if (window.DSHLS && window.DSHLS.mark) {
        try { window.DSHLS.mark(key, String(val).length); } catch (e2) { /* 标注本身失败就算了 */ }
      }
      return false;
    }
  }

  function mount(cfg) {
    cfg = cfg || {};
    var key = cfg.key || (PFX + String(cfg.uid || 'unknown'));
    var items = (cfg.items || []).map(function (it) {
      var btn = pick(it.btn);
      var mark = pick(it.mark) || btn;
      var panel = pick(it.panel);
      return { id: String(it.id), btn: btn, mark: mark, panel: panel };
    }).filter(function (it) { return it.id && (it.btn || it.panel); });

    var fallback = String(cfg.fallback || (items[0] && items[0].id) || '');
    var cur = '';

    function has(id) {
      for (var i = 0; i < items.length; i++) if (items[i].id === id) return true;
      return false;
    }

    function apply(id) {
      cur = id;
      items.forEach(function (it) {
        var on = it.id === id;
        if (it.panel) it.panel.hidden = !on;
        var mk = it.mark || it.btn;
        if (mk && mk.classList) mk.classList.toggle('is-current', on);
        if (it.btn && it.btn.setAttribute && it.btn.hasAttribute('aria-selected')) {
          it.btn.setAttribute('aria-selected', on ? 'true' : 'false');
        }
      });
    }

    function show(id, silent) {
      var want = has(String(id)) ? String(id) : fallback;
      apply(want);
      if (!silent) write(key, want);
      return want;
    }

    // 启动时恢复：先看自己的键，再（只一次）看老的专有键
    var saved = read(key);
    if (!saved && cfg.legacy && cfg.legacy.key) {
      var old = read(cfg.legacy.key);
      if (old) {
        var map = cfg.legacy.map || {};
        saved = Object.prototype.hasOwnProperty.call(map, old) ? String(map[old]) : old;
        if (has(saved)) write(key, saved);
      }
    }
    if (has(saved)) apply(saved);
    else apply(fallback);

    return {
      key: key,
      show: show,
      current: function () { return cur; },
      ids: function () { return items.map(function (it) { return it.id; }); }
    };
  }

  window.DSHPageRail = { mount: mount, keyFor: function (uid) { return PFX + String(uid || 'unknown'); } };
})();
