/* 模块图标列（左栏）通用组件 —— M-464
 *
 * 外壳、模块页面都能直接用同一套「模块图标列」：
 *   var rail = DSHModRail.mount({
 *     nav: navEl, fade: fadeEl, bar: barEl, thumb: thumbEl,   // 四个 DOM
 *     icon: function (m) { return m.icon || (m.name || m.id).slice(0, 1); },
 *     isOn: function (m) { return m.id === cur; },           // 谁是当前选中
 *     onOpen: function (id) { ... },                          // 点了图标
 *     orderKey: 'dali:mod-order',                             // 拖动排序存哪
 *     lastKey: 'dali:last-mod'                                // 上次打开的是哪个
 *   });
 *   rail.paint(mods, curId);     // 画一列（内部按用户顺序排）
 *   rail.sync();                 // 装不下时的渐隐 + 自绘滚动条
 *   rail.lastId(); rail.remember(id);
 *
 * 记住的是模块 uid（M-385：模块身份按 uid，不按文件夹名），拿不到 uid 才退回 id。
 */
(function () {
  if (window.DSHModRail) return;

  function uidOf(m) {
    if (!m) return '';
    return String(m.uid || m.id || '');
  }

  /* M-465：localStorage 写失败不许静默吞掉。
     经理 2026-11-29 实测：一旦撞配额，「记住上次」和别的设置会无声失效，用户只会觉得「点了没反应」。
     失败时写 <html data-ls-full="1" data-ls-full-key="键:长度">，并在控制台留一条 [shell] ls-full。 */
  function markLsFull(key, size) {
    try {
      document.documentElement.dataset.lsFull = '1';
      document.documentElement.dataset.lsFullKey = String(key || '') + ':' + String(size || 0);
    } catch (e) {}
    try { console.warn('[shell] ls-full ' + key + ' size=' + size); } catch (e) {}
  }
  function lsSet(key, val) {
    try { localStorage.setItem(key, val); return true; }
    catch (e) { markLsFull(key, String(val == null ? '' : val).length); return false; }
  }
  window.DSHLS = { set: lsSet, mark: markLsFull };

  function mount(cfg) {
    var nav = cfg.nav;
    var fade = cfg.fade;
    var bar = cfg.bar;
    var thumb = cfg.thumb;
    var orderKey = cfg.orderKey || 'dali:mod-order';
    var lastKey = cfg.lastKey || 'dali:last-mod';
    var icon = cfg.icon || function (m) { return (m.name || m.id || '?').slice(0, 1); };
    var isOn = cfg.isOn || function () { return false; };
    var onOpen = cfg.onOpen || function () {};
    var suppressClick = false;
    var bound = false;

    /* ── 顺序：读 / 写 ── */
    // M-560：新用户（localStorage 里还没有顺序）默认按这四件的先后排；
    // 列表里没有的模块（以后新装的）一律排到最后，不报错、不影响已有顺序。
    var DEFAULT_ORDER = ['music', 'screen', 'tidy', 'toolbox'];
    function readOrder() {
      try {
        var a = JSON.parse(localStorage.getItem(orderKey) || 'null');
        return Array.isArray(a) ? a.map(String) : DEFAULT_ORDER.slice();
      } catch (e) { return DEFAULT_ORDER.slice(); }
    }
    // #region 模块排序
    // M-527：顶栏 tab 和左侧图标列共用这一份顺序。谁拖完都从这儿写，
    // 只有一份数据源，不存在「tab 一套 rail 一套」。
    function writeOrder(ids) {
      var dom = [];
      (ids || []).forEach(function (id) {
        var v = String(id);
        if (dom.indexOf(v) < 0) dom.push(v);
      });
      // 只重排「现在还在的」模块；暂时被移走的模块位置留着，放回去还回原位。
      // 做法：把老顺序切成「被移走的模块」的间隙（gap），再把要的先后顺序挨个填进间隙。
      // 这样「现在还看不到的模块」不会把可见项的相对次序搅乱，新装的模块也照它该在的位置落位。
      var old = readOrder();
      var domSet = {};
      dom.forEach(function (id) { domSet[id] = 1; });
      var gaps = [[]];
      old.forEach(function (id) {
        if (domSet[id]) gaps.push([]);
        else gaps[gaps.length - 1].push(id);
      });
      var out = [];
      dom.forEach(function (id, i) {
        if (gaps[i]) out = out.concat(gaps[i]);
        out.push(id);
      });
      for (var g = dom.length; g < gaps.length; g++) out = out.concat(gaps[g]);
      var seen = {};
      out = out.filter(function (id) {
        if (id == null) return false;
        if (seen[id]) return false;
        seen[id] = 1;
        return true;
      });
      lsSet(orderKey, JSON.stringify(out));
    }
    function saveOrder() {
      var dom = [];
      Array.prototype.forEach.call(nav.children, function (el) {
        if (el.dataset && el.dataset.mid) dom.push(el.dataset.mid);
      });
      writeOrder(dom);
      // M-527：顺序一变就吱一声——顶栏那排 tab 和图标列共用一份，谁都得立刻跟着变
      try { document.dispatchEvent(new CustomEvent('dali-modorder', { detail: dom })); } catch (e) {}
    }
    function sortByOrder(list) {
      var ord = readOrder();
      var idx = {};
      ord.forEach(function (id, i) { idx[id] = i; });
      return list.slice().sort(function (a, b) {
        var ia = idx[a.id], ib = idx[b.id];
        if (ia == null && ib == null) return 0;
        if (ia == null) return 1;      // 新模块排后面
        if (ib == null) return -1;
        return ia - ib;
      });
    }

    /* ── 装不下时：滚到底就收起渐隐，滚回中间又出现；顺带一条自绘滚动条 ── */
    function sync() {
      if (!fade || !bar || !thumb || !nav) return;
      if (!bound) {
        bound = true;
        nav.addEventListener('scroll', sync, { passive: true });
        window.addEventListener('resize', sync);
      }
      var more = nav.scrollHeight > nav.clientHeight + 1;
      nav.classList.toggle('is-scroll', more);
      var atEnd = nav.scrollTop + nav.clientHeight >= nav.scrollHeight - 2;
      fade.setAttribute('data-on', (more && !atEnd) ? 'true' : 'false');
      fade.style.top = Math.max(0, nav.offsetTop + nav.clientHeight - fade.offsetHeight) + 'px';
      bar.setAttribute('data-on', more ? 'true' : 'false');
      if (!more) return;
      var visH = nav.clientHeight;
      var fullH = nav.scrollHeight;
      var trackH = visH;
      var thumbH = Math.max(24, Math.round(trackH * visH / fullH));
      var maxScroll = Math.max(1, fullH - visH);
      var ratio = Math.min(1, Math.max(0, nav.scrollTop / maxScroll));
      bar.style.top = nav.offsetTop + 'px';
      bar.style.height = trackH + 'px';
      thumb.style.height = thumbH + 'px';
      thumb.style.marginTop = Math.round((trackH - thumbH) * ratio) + 'px';
    }

    /* ── 画一列 ── */
    function paint(list, curId) {
      nav.innerHTML = '';
      var mods = sortByOrder(list || []);
      if (!mods.length) {
        var e = document.createElement('div');
        e.className = 'rail-empty';
        e.textContent = '无';
        nav.appendChild(e);
        sync();
        return;
      }
      mods.forEach(function (m) {
        var b = document.createElement('button');
        b.className = 'rail-btn';
        b.dataset.mid = m.id;
        b.dataset.uid = uidOf(m);
        b.dataset.on = isOn(m, curId) ? 'true' : 'false';
        b.dataset.broken = m.broken ? 'true' : 'false';
        b.title = m.name || m.id;
        b.innerHTML = '<span class="ri"></span>';
        // M-562：icon() 现在可能给 SVG 字符串（内置模块）也可能给一个汉字（第三方），
        // 认前缀决定塞 innerHTML 还是 textContent，别把 <svg> 当文字画出来。
        var ic = icon(m);
        var ri = b.querySelector('.ri');
        if (/^\s*<svg/i.test(String(ic || ''))) ri.innerHTML = ic;
        else ri.textContent = ic;
        if (m.broken) {
          var bd = document.createElement('span');
          bd.className = 'rbadge';
          bd.textContent = '坏';
          b.appendChild(bd);
        }
        if (m.procState === 'crashed') {
          var bd2 = document.createElement('span');
          bd2.className = 'rbadge stop';
          bd2.textContent = '停';
          b.appendChild(bd2);
        }
        b.addEventListener('click', function () {
          if (suppressClick) { suppressClick = false; return; }
          remember(uidOf(m));
          onOpen(m.id);
        });
        attachDrag(b);
        nav.appendChild(b);
      });
      sync();
    }

    /* ── 记住上次打开的是哪个模块（按 uid） ── */
    function remember(id) {
      lsSet(lastKey, String(id || ''));
    }
    function lastId() {
      try { return localStorage.getItem(lastKey) || ''; } catch (e) { return ''; }
    }

    /* ── 拖动排序（M-464 图标列 / M-527 顶栏 tab）：一套手感、两个方向 ──
       竖向给左侧图标列，横向给顶栏那排 tab：
       跟手飞起、原位留半透明占位、邻居 150ms 平滑让位、松手滑到落点、Esc 取消回原位。 */
    function sortable(cfg) {
      var root = cfg.nav;
      var horiz = cfg.axis === 'x';
      var phClass = cfg.phClass || 'rail-ph';
      var liftClass = cfg.liftClass || 'rail-lift';
      var landClass = cfg.landClass || 'rail-land';
      var isPh = cfg.isPh || function (n) { return n.classList.contains(phClass); };
      var isItem = cfg.isItem || function (n) { return n.classList.contains('rail-btn'); };
      function pos(r) { return horiz ? r.left : r.top; }
      function size(r) { return horiz ? r.width : r.height; }
      function shift(v) { return (horiz ? 'translateX(' : 'translateY(') + v + 'px)'; }

      return function attach(el, onCommit) {
        el.addEventListener('pointerdown', function (ev) {
          if (ev.button !== 0) return;
          var y0 = ev.clientY, x0 = ev.clientX;
          var started = false, over = false;
          var ph = null, homeNext = null, log = null;

          function kids(except) {
            return Array.prototype.slice.call(root.children).filter(function (x) {
              return x !== except && (isItem(x) || isPh(x));
            });
          }
          function flip(fn) {
            var before = new Map();
            kids(el).forEach(function (k) { before.set(k, pos(k.getBoundingClientRect())); });
            fn();
            kids(el).forEach(function (k) {
              var b = before.get(k);
              if (b == null) return;
              var d = b - pos(k.getBoundingClientRect());
              if (Math.abs(d) < 0.5) return;
              k.style.transition = 'none';
              k.style.transform = shift(d);
              k.getBoundingClientRect();          // 先落到旧位置
              k.style.transition = '';
              k.style.transform = '';             // 再过渡回新位置 → 平滑让位
            });
          }
          function slotOf(node) {
            var ks = kids(el);
            for (var i = 0; i < ks.length; i++) if (ks[i] === node) return i;
            return ks.length;
          }

          function begin(e2) {
            started = true;
            var r = el.getBoundingClientRect();
            homeNext = el.nextElementSibling;
            ph = document.createElement('div');
            ph.className = phClass;
            // 横向的 tab 宽窄不一，占位得照抄被拖那个的宽；竖向是正方形，CSS 里定死
            if (horiz) ph.style.width = r.width + 'px';
            root.insertBefore(ph, el);
            el.classList.add(liftClass);
            el.style.left = r.left + 'px';
            el.style.top = r.top + 'px';
            el.style.width = r.width + 'px';
            el.style.height = r.height + 'px';
            el.style.transform = shift(horiz ? e2.clientX - x0 : e2.clientY - y0) + ' scale(1.04)';
            root.classList.add('sorting');
            if (!horiz) { log = []; window.__dragLog = log; }
          }

          function move(e2) {
            if (over) return;
            if (!started) {
              if (Math.abs(e2.clientY - y0) < 4 && Math.abs(e2.clientX - x0) < 4) return;
              begin(e2);
            }
            var d = horiz ? e2.clientX - x0 : e2.clientY - y0;
            el.style.transform = shift(d) + ' scale(1.04)';
            var c = horiz ? e2.clientX : e2.clientY;
            var ks = kids(el), target = null;
            for (var i = 0; i < ks.length; i++) {
              var r = ks[i].getBoundingClientRect();
              if (c < pos(r) + size(r) / 2) { target = ks[i]; break; }
            }
            if (target !== ph) {
              flip(function () {
                if (target) root.insertBefore(ph, target);
                else root.appendChild(ph);
              });
            }
            if (log) {
              log.push({
                t: Math.round(performance.now()),
                d: Math.round(d),
                slot: slotOf(ph),
                at: kids(el).map(function (k) { return Math.round(pos(k.getBoundingClientRect())); })
              });
            }
          }

          function drop(cancel) {
            if (over) return;
            over = true;
            try {
              (window.__dragDrops = window.__dragDrops || []).push({
                horiz: horiz, cancel: cancel, slot: ph ? slotOf(ph) : -1,
                kids: Array.prototype.map.call(root.children, function (n) {
                  return n.dataset && (n.dataset.mid || n.dataset.mod) ? (n.dataset.mid || n.dataset.mod) : n.className;
                })
              });
            } catch (e) {}
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', onUp);
            window.removeEventListener('pointercancel', onCancel);
            window.removeEventListener('keydown', onKey);
            if (!started) return;
            var from = pos(el.getBoundingClientRect());
            if (cancel) {
              if (homeNext && homeNext.parentNode === root) root.insertBefore(el, homeNext);
              else if (ph && ph.parentNode) root.insertBefore(el, ph);
            } else if (ph && ph.parentNode) {
              root.insertBefore(el, ph);
            }
            el.classList.remove(liftClass);
            el.style.left = el.style.top = el.style.width = el.style.height = '';
            el.style.transform = '';
            if (ph && ph.parentNode) ph.parentNode.removeChild(ph);
            root.classList.remove('sorting');
            // 从手指松开时的位置滑到落点
            var to = pos(el.getBoundingClientRect()), d = from - to;
            el.classList.add(landClass);
            el.style.transition = 'none';
            el.style.transform = shift(d);
            el.getBoundingClientRect();
            el.style.transition = '';
            el.style.transform = '';
            setTimeout(function () { el.classList.remove(landClass); }, 220);
            if (cancel) return;
            suppressClick = true;
            if (onCommit) onCommit(el);
            else saveOrder();
          }

          function onUp() { drop(false); }
          function onCancel() { drop(true); }
          function onKey(e2) { if (e2.key === 'Escape') { e2.preventDefault(); drop(true); } }

          // 监听挂在 window 上：WebView2 里鼠标拖拽时指针捕获不一定生效，
          // 挂在自己身上可能收不到 pointerup，顺序就存不下来。
          window.addEventListener('pointermove', move);
          window.addEventListener('pointerup', onUp);
          window.addEventListener('pointercancel', onCancel);
          window.addEventListener('keydown', onKey);
        });
      };
    }

    // 左侧图标列：竖向，沿用原来的类和手感
    var attachDrag = sortable({ nav: nav });
    // #endregion 模块排序

    return {
      paint: paint,
      sync: sync,
      sort: sortByOrder,
      remember: remember,
      lastId: lastId,
      saveOrder: saveOrder,
      writeOrder: writeOrder,
      sortable: sortable
    };
  }

  window.DSHModRail = { mount: mount };
})();
