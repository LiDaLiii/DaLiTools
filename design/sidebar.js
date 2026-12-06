/* M-489 / M-490 / M-493 / M-495：通用模块侧栏的宽度与折叠，tidy / toolbox / screen / music 共用。
   规则：全软件只存一个宽度（默认 236），可拖宽到 420；松手时窄到 96（约三个封面宽）
   以内才收成 48 的图标列，否则弹回 236；收起后往右一拖就回来。
   宽度与收起状态四个模块共用同一份 localStorage，一处改其余模块当场跟着变。
   M-493：四个模块一律能收；没有图标的侧栏（screen）收起后显示功能字，不留空列。
   M-495：松手判定加「甩」——位置不够、但最后 150ms 在往左甩（≥0.6px/ms）且没到 236，也收；
   反向往右甩且还没到 236，就弹回 236。手停住超过 150ms 再松只按位置算。 */
(function () {
  'use strict';

  var DEF = 236, MAX = 420, SNAP = 96, HINT = SNAP + 44;
  // M-531：收起态宽度跟着外壳的图标列走（--rail-w = 56 × 系数），两条左列一样宽，
  // 图标都居中，于是「切换键 / 外壳图标列 / 模块收起列」三者落在同一条中心线（--icon-line）上。
  // 早先按「行高 + 左右内距」凑正方形（M-500）会让收起列比外壳图标列窄 13px，
  // 两边图标中心差 6.5，用户看到的就是「收缩时不对齐」。
  var RAIL_W = 56;
  function uiScale() {
    var s = (window.DaliUiScale && typeof window.DaliUiScale.scale === 'function') ? window.DaliUiScale.scale() : 1;
    return isFinite(s) && s > 0 ? s : 1;
  }
  function railW() {
    return Math.round(RAIL_W * uiScale() * 100) / 100;
  }
  // M-495：甩动判定，两个数只在这里改
  var VEL_WIN = 150, VEL_TH = 0.6; // 松手前 150ms 内的平均速度（px/ms）

  var WK = 'dali:side:w';    // 全软件一个宽度
  var RK = 'dali:side:rail'; // 全软件一个收起状态

  function get(k, d) {
    try { var v = localStorage.getItem(k); return v == null ? d : v; } catch (e) { return d; }
  }
  function put(k, v) {
    try { localStorage.setItem(k, v); } catch (e) { /* 存不了就只活这一页 */ }
  }
  function num(k, d) {
    var n = parseFloat(get(k, ''));
    return isFinite(n) ? n : d;
  }
  function clamp(n, a, b) { return n < a ? a : (n > b ? b : n); }
  function widthNow() { return clamp(num(WK, DEF), DEF, MAX); }
  function railNow() { return get(RK, '0') === '1'; }

  // M-490：以前按模块 uid 分开存的旧键已经不用了，启动时顺手清掉，别留垃圾
  function purgeLegacy() {
    try {
      var kill = [];
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && /^dali:side:(?:w|rail):/.test(k)) kill.push(k);
      }
      kill.forEach(function (k) { localStorage.removeItem(k); });
    } catch (e) { /* 读不了就算了 */ }
  }

  function mount() {
    var side = document.querySelector('.mod-side');
    if (!side) return;
    if (side.querySelector('.mod-side-grip')) return;   // 只装一次

    var hasIcon = !!side.querySelector('.nav-item svg, .nav-item img, .mod-side-item svg, .mod-side-item img');
    purgeLegacy();

    function apply(width, isRail) {
      side.style.setProperty('--mod-side-w', width + 'px');
      side.classList.toggle('is-rail', !!isRail);
      // M-493：没有图标的侧栏（screen）收起后不摆空列，改显示功能字
      side.classList.toggle('is-rail-text', !!isRail && !hasIcon);
    }
    // M-494：挂载这一下必须「不抽」——先关掉过渡，直接落到记忆里的宽度与收起状态，
    // 两帧之后再恢复过渡（iframe 还没露出来时 rAF 不跑，所以切过去的首帧一定是对的）
    side.classList.add('is-booting');
    apply(railNow() ? railW() : widthNow(), railNow());
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        side.classList.remove('is-booting');
        // M-500：系数可能在这之后才生效（uiscale.js 后加载/刚切档），收起态宽度再对一次
        if (railNow()) apply(railW(), true);
      });
    });

    // 宽度/收起在别的模块里改了，这里当场跟上（storage 事件只在别的文档里触发）
    window.addEventListener('storage', function (e) {
      if (e.key !== WK && e.key !== RK) return;
      if (side.classList.contains('is-resizing')) return;
      var r = railNow();
      apply(r ? railW() : widthNow(), r);
    });
    // M-500：切缩放档时收起态宽度跟着行高变（否则又变回长方形）
    window.addEventListener('dali:uiscale', function () {
      if (railNow()) apply(railW(), true);
    });

    var grip = document.createElement('div');
    grip.className = 'mod-side-grip';
    grip.title = '拖动调整宽度；拖到最窄收起';
    grip.setAttribute('role', 'separator');
    grip.setAttribute('aria-orientation', 'vertical');
    side.appendChild(grip);

    // M-490：拖到临界宽度时露出来的那枚「再拖就收起」提示（圆角方块 + 箭头，不用文字）
    var hint = document.createElement('div');
    hint.className = 'mod-side-snap';
    hint.hidden = true;
    hint.setAttribute('aria-hidden', 'true');
    hint.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.5 7.5 8.5 12l6 4.5"/></svg>';
    side.appendChild(hint);

    var drag = null;
    grip.addEventListener('pointerdown', function (e) {
      if (e.button !== 0) return;
      e.preventDefault();
      drag = {
        left: side.getBoundingClientRect().left, width: side.getBoundingClientRect().width,
        min: railW(), hint: false, samples: []
      };
      side.classList.add('is-resizing');
      try { grip.setPointerCapture(e.pointerId); } catch (err) {}
    });
    // 移动/抬起挂在 document 上：指针捕获在个别环境会失败，挂在 7px 的细条上就会拖不动
    document.addEventListener('pointermove', function (e) {
      if (!drag) return;
      var nw = clamp(e.clientX - drag.left, drag.min, MAX);
      // M-494：拖动中不再在 96 处把宽度瞬间切成收起宽度——那一下就是用户说的「闪」。
      // 宽度一路连续跟手（最小＝收起态宽度），只是超过 96 时先把名字露出来；要不要收，松手时再决定并滑过去。
      apply(nw, nw <= SNAP);
      var showHint = nw <= HINT;
      if (showHint !== drag.hint) {
        drag.hint = showHint;
        hint.hidden = !showHint;
        side.classList.toggle('is-snap-hint', showHint);
      }
      drag.width = nw;
      // M-495：只留松手前 150ms 的采样，用来算「甩」的速度
      var t = performance.now();
      drag.samples.push([t, e.clientX]);
      while (drag.samples.length && drag.samples[0][0] < t - VEL_WIN) drag.samples.shift();
    });
    function endDrag() {
      if (!drag) return;
      var nw = drag.width;
      var now = performance.now();
      // M-495：出手速度——松手前 150ms 内有移动才算，手先停住再松就算 0
      var vx = 0;
      var s = drag.samples.filter(function (p) { return p[0] >= now - VEL_WIN; });
      if (s.length >= 2) {
        var dt = s[s.length - 1][0] - s[0][0];
        if (dt > 0) vx = (s[s.length - 1][1] - s[0][1]) / dt;
      }
      drag = null;
      side.classList.remove('is-snap-hint');
      hint.hidden = true;
      // M-490/M-495：位置到 96 以内就收；或者往左甩（≥0.6px/ms）且还没到 236 也收。
      // 往右甩且还没到 236 的，弹回 236，别卡在「收了一半」的样子。
      var flingLeft = vx <= -VEL_TH && nw < DEF;
      var flingRight = vx >= VEL_TH && nw < DEF;
      var toRail = nw <= SNAP || flingLeft;
      var toW = toRail ? railW()
        : (flingRight ? DEF : clamp(nw < DEF ? DEF : nw, DEF, MAX));
      if (toRail) put(RK, '1');
      else { put(RK, '0'); put(WK, String(toW)); }
      // M-494：松手不再「闪」——先撤掉拖动期的无过渡，下一帧再改目标宽度，浏览器就会滑过去；
      // 收起 48 和弹回 236 两条路都走这里，都是 200ms
      side.classList.remove('is-resizing');
      requestAnimationFrame(function () { apply(toW, toRail); });
    }
    document.addEventListener('pointerup', endDrag);
    document.addEventListener('pointercancel', endDrag);
    grip.addEventListener('lostpointercapture', endDrag);

    grip.addEventListener('dblclick', function () {
      apply(DEF, false);
      put(RK, '0');
      put(WK, String(DEF));
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();
})();
