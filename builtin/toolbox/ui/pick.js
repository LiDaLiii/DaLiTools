/* 屏幕取词 · 框选层
 *
 * 观感对着系统的 Win+Shift+S 做：整屏压暗 → 拖框时把框里挖亮。
 *
 * 这一层**不截图**：它是一扇透明窗，透出来的就是真实桌面（视频在动、光标在闪）。
 * 压暗和挖洞全靠 CSS 半透明黑（#dim 的 rgba 与 box-shadow），所以没有底图、
 * 不落盘、不等待、也不会把面板拍进去、不存在双屏缩放不一致。
 */
(function () {
  'use strict';

  var D = window.__DALI__ || {};
  var api = D.api || D.invoke || function (cmd, args) {
    return fetch('/__dali/api', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cmd: cmd, args: args || {} })
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (!j.ok) throw new Error(j.error || '调用失败');
      return j.data;
    });
  };

  var LABEL = 'mod-toolbox:pick';

  var dim = document.getElementById('dim');
  var sel = document.getElementById('sel');
  var badge = document.getElementById('badge');
  var tip = document.getElementById('tip');
  var cx = document.getElementById('cx');
  var cy = document.getElementById('cy');

  var winRect = { x: 0, y: 0, w: 1, h: 1 }; // 窗口物理矩形（= 所有显示器并集）
  var fx = 1, fy = 1;                        // 物理像素 → CSS 像素
  var drag = null;

  function log(msg) { if (D.log) D.log('info', msg); }

  function calibrate() {
    if (winRect.w > 0 && innerWidth > 0) {
      fx = innerWidth / winRect.w;
      fy = innerHeight / winRect.h;
    }
  }

  function close() { api('close_module', { id: 'toolbox:pick' }).catch(function () {}); }

  // ---------- 观感 ----------

  function rectOf(a, b) {
    return {
      x: Math.min(a.x, b.x),
      y: Math.min(a.y, b.y),
      w: Math.abs(a.x - b.x),
      h: Math.abs(a.y - b.y)
    };
  }

  // 整屏对齐到整数像素，否则 1px 的边框会糊成一团灰
  function snap(r) {
    var x = Math.round(r.x), y = Math.round(r.y);
    return { x: x, y: y, w: Math.round(r.x + r.w) - x, h: Math.round(r.y + r.h) - y };
  }

  function drawFull() {
    dim.className = 'full';
    dim.style.left = dim.style.top = dim.style.width = dim.style.height = '';
    sel.style.display = 'none';
    badge.style.display = 'none';
  }

  function draw(r) {
    r = snap(r);
    if (r.w < 1 || r.h < 1) { drawFull(); return null; }

    dim.className = 'hole';
    dim.style.left = r.x + 'px';
    dim.style.top = r.y + 'px';
    dim.style.width = r.w + 'px';
    dim.style.height = r.h + 'px';

    sel.style.display = 'block';
    sel.style.left = r.x + 'px';
    sel.style.top = r.y + 'px';
    sel.style.width = r.w + 'px';
    sel.style.height = r.h + 'px';

    // 尺寸标签贴右下角，撞到屏幕边就翻到另一边
    var pw = Math.round(r.w / fx), ph = Math.round(r.h / fy);
    badge.textContent = pw + ' × ' + ph;
    badge.style.display = 'block';
    var bw = badge.offsetWidth || 84, bh = badge.offsetHeight || 22;
    var bx = r.x + r.w + 8, by = r.y + r.h + 8;
    if (bx + bw > innerWidth) bx = r.x - bw - 8;
    if (by + bh > innerHeight) by = r.y - bh - 8;
    badge.style.left = Math.max(2, Math.min(bx, innerWidth - bw - 2)) + 'px';
    badge.style.top = Math.max(2, Math.min(by, innerHeight - bh - 2)) + 'px';

    return { r: r, pw: pw, ph: ph };
  }

  // 拖框时藏掉准星，松手/取消后再回来
  function cross(on) {
    cx.style.display = on ? 'block' : 'none';
    cy.style.display = on ? 'block' : 'none';
  }

  // CSS 像素的框 → 物理像素的屏幕区域
  function toPhysical(r) {
    var x = winRect.x + Math.round(r.x / fx);
    var y = winRect.y + Math.round(r.y / fy);
    var w = Math.round(r.w / fx);
    var h = Math.round(r.h / fy);
    // 太小的框没意义（手抖点一下）；OCR 那边也要求宽高 ≥ 40
    if (w < 24 || h < 24) return null;
    return { x: x, y: y, w: w, h: h };
  }

  function done(r) {
    var p = toPhysical(r);
    if (!p) {
      tip.innerHTML = '框太小了，重新拖一个';
      drawFull();
      cross(true);
      return;
    }
    tip.innerHTML = '正在保存…';
    cross(false);
    // 先把浮层叫起来（它会立刻按新区域读），再把自己关掉
    api('screen_cfg', { set: { x: p.x, y: p.y, w: p.w, h: p.h, running: true } })
      .then(function () { return api('open_module', { id: 'toolbox:ov' }); })
      .then(function () {
        log('新区域 ' + p.w + 'x' + p.h + ' @' + p.x + ',' + p.y);
        close();
      })
      .catch(function (e) {
        tip.innerHTML = '保存失败：' + String(e);
        drawFull();
        cross(true);
      });
  }

  // ---------- 拖框 ----------

  document.addEventListener('mousedown', function (e) {
    if (e.button !== 0) return;
    drag = { x0: e.clientX, y0: e.clientY };
    cross(false);
    tip.innerHTML = '松手生效';
    draw({ x: e.clientX, y: e.clientY, w: 0, h: 0 });
    e.preventDefault();
  });

  document.addEventListener('mousemove', function (e) {
    if (!drag) {
      cx.style.top = e.clientY + 'px';
      cy.style.left = e.clientX + 'px';
      return;
    }
    var d = draw(rectOf({ x: drag.x0, y: drag.y0 }, { x: e.clientX, y: e.clientY }));
    if (d) badge.textContent = d.pw + ' × ' + d.ph;
  });

  document.addEventListener('mouseup', function (e) {
    if (!drag) return;
    var r = rectOf({ x: drag.x0, y: drag.y0 }, { x: e.clientX, y: e.clientY });
    drag = null;
    done(r);
  });

  document.addEventListener('contextmenu', function (e) {
    e.preventDefault();
    if (drag) { drag = null; drawFull(); cross(true); return; }
    close();
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') close();
  });

  window.addEventListener('message', function (e) {
    var d = e.data;
    if (!d || d.type !== 'dali:theme') return;
    document.documentElement.dataset.theme = d.theme || 'dark';
  });

  // ---------- 启动 ----------

  api('win_info', { label: LABEL }).then(function (r) {
    // 用「客户区」而不是外层尺寸：无边框窗口的 outer 里含着一圈不可见边框
    // （实测 outer 4498×1449、客户区 4480×1440），拿 outer 算会整体偏几个像素。
    if (r && r.iw > 0) {
      winRect = {
        x: typeof r.cx === 'number' ? r.cx : r.x,
        y: typeof r.cy === 'number' ? r.cy : r.y,
        w: r.iw,
        h: r.ih
      };
    }
    calibrate();
    log('客户区 ' + winRect.w + 'x' + winRect.h + ' @' + winRect.x + ',' + winRect.y +
      ' · CSS ' + innerWidth + 'x' + innerHeight);
  }).catch(function (e) {
    log('取窗口位置失败：' + e);
  });

  drawFull();
  cross(true);
})();
