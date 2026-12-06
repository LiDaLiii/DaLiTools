/* M-525 / M-548：外壳「顶栏模式」时，模块自己把顶部让出来。
 *
 * 外壳在形态落定时会广播一次，另外在模块 iframe 加载完时再单独发一次：
 *   { __daliShellNav: 'top' | 'side', topH: 43 }
 * 模块这边只落三件事：
 *   1. <body data-shell-nav="top|side"> —— 让样式能按形态分支（兼容旧模块自写的样式）
 *   2. --shell-nav-h —— 顶栏实际高度（像素，外壳量好了带过来）
 *   3. --shell-top 与 data-shell-ready —— M-548 起的**唯一让位入口**
 *
 * 为什么不让模块自己写死 43：顶栏高度是 34 + 间距、会跟着界面缩放变，外壳量最准。
 * 让位的具体规则在 design/components.css 的「顶栏模式让位」区域里，模块不用重复写。
 *
 * M-548 为什么换 --shell-top：以前让位规则挂在 body[data-shell-nav="top"] 上，
 * 换形态时属性是瞬间翻的、padding 没有过渡，于是模块先跳一整条顶栏高、外壳再 260ms 追上来。
 * 现在 padding 由变量驱动、过渡常驻，和外壳那条 padding-top 走同一条节奏，净位移恒定。
 */
(function () {
  'use strict';

  function inFrame() {
    try { return !!(window.parent && window.parent !== window); } catch (e) { return true; }
  }

  /* M-548：换形态那 260ms 的让位值**只有外壳一个来源**。
   * 试过、不行的两条路：
   *   ① 各走各的 CSS 过渡 —— iframe 是独立文档，过渡起点和外壳差一帧，实测净位移抖 1.69~3.3px；
   *   ② iframe 每帧读外壳的 padding 反算 —— rAF 回调里读到的是**上一帧提交值**（浏览器在本帧
   *      rAF 之后才做 style/layout），模块永远落后一帧，实测劣化到 48.9px。
   * 现在：外壳用 rAF 自己算每帧的让位（`__daliShellTop` 逐帧塞进来），模块只负责照单落值。
   * 逐帧写值时挂 data-shell-live 关掉自己的过渡，否则 CSS 过渡会再平滑一遍、又落后半拍。 */
  function liveBody() {
    var b = document.body;
    if (!b) return null;
    b.setAttribute('data-shell-live', '');
    return b;
  }

  // 外壳逐帧调用：v = 本条消息该让出多少像素
  window.__daliShellTop = function (v) {
    var b = liveBody();
    if (!b) return;
    var px = Math.round((Number(v) || 0) * 100) / 100;
    b.style.setProperty('--shell-top', px + 'px');
  };

  // 外壳跑完：落最终值、撤掉 live（之后形态再变就走 CSS 过渡那条兜底路）
  window.__daliShellTopEnd = function (v) {
    var b = document.body;
    if (!b) return;
    var px = Math.round((Number(v) || 0) * 100) / 100;
    b.style.setProperty('--shell-top', px + 'px');
    b.removeAttribute('data-shell-live');
  };

  function apply(form, h) {
    var b = document.body;
    if (!b) return;
    var top = form === 'top';
    var px = h ? Math.round(h * 100) / 100 : 0;
    b.setAttribute('data-shell-nav', top ? 'top' : 'side');
    if (px) b.style.setProperty('--shell-nav-h', px + 'px');
    // M-548：让位高度（变量改了，过渡常驻在 components.css 里）
    // 同页挂载的模块跑在外壳窗口里：这一份**不要写**，让它直接继承外壳 :root 上的 --shell-top，
    // 换形态时才和外壳的 padding 同一帧动（写内联要多等一次 postMessage，慢一帧、净位移就抖一下）。
    // 正在被外壳逐帧驱动时（data-shell-live 在场）也不能写，否则一帧回到终点值。
    if (inFrame() && !b.hasAttribute('data-shell-live')) {
      b.style.setProperty('--shell-top', top && px ? px + 'px' : '0px');
    }
    // 规则靠这个标记才生效：刚加载那一下变量与标记同一帧落，不会从 0 滑到 43（不闪）
    b.setAttribute('data-shell-ready', '');
    // M-526：形态换了，外壳要靠侧栏宽度摆顶栏左段——当场再报一次（宽度没变也报）
    watchSide();
    reportSide(true);
  }

  function onMsg(e) {
    var d = e.data;
    if (!d) return;
    // M-550：外壳加载完 / 切模块后主动问一次侧栏宽度（模块自己那次上报可能早于外壳就绪）
    if (d.type === 'dali:side-width-ask') {
      watchSide();
      reportSide(true);
      return;
    }
    if (typeof d.__daliShellNav !== 'string') return;
    apply(d.__daliShellNav, d.topH);
  }
  window.addEventListener('message', onMsg);
  /* M-548：同源 iframe 里对外壳暴露一个同步入口（外壳在 pushShellNav 里直接调用）。
   * 为什么不用 postMessage 就够：postMessage 是任务级异步，切换那一帧外壳的 padding 已经在动、
   * 模块这边还是老值，净位移会抖一帧（实测反向 1.69px）。同源直接调用 = 同一帧改值、同一帧起过渡。 */
  window.__daliShellApply = apply;

  /* M-548：同页挂载时这段脚本跑在**外壳窗口**里，一个模块卸掉后监听器得摘掉，
     否则后面每次广播都会往已经拆掉的影子树写属性。mount.js 的 unmount() 调它。 */
  window.__daliShellNavOff = function () {
    try { window.removeEventListener('message', onMsg); } catch (e) {}
  };

  // 单独开窗跑模块（不在外壳里）时没人发消息：按侧栏模式摆，顶部不让位
  function init() {
    // 同页挂载时 mount.js 会先写好形态与高度：这时候直接把让位落定，别再盖成 side
    if (!document.body.hasAttribute('data-shell-nav')) {
      document.body.setAttribute('data-shell-nav', 'side');
    }
    watchSide();
    // 刚加载完先问外壳一句：它可能在我加载之前已经发过一次了，那次我没听到
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ type: 'dali:shell-nav-ask' }, '*');
      }
    } catch (e) {}
  }
  /* M-526：把自己侧栏有多宽报给外壳（顶栏模式下顶栏左段要跟它一样宽）。
   * 用 ResizeObserver 盯 .mod-side：拖动中宽度一帧一变就一帧报一次，
   * 松手、窗口缩放、模块自己改宽度也都会再报一次。外壳拿不到就退化成固定 300。 */
  var sideEl = null;
  var sideRo = null;
  var lastW = -1;

  function reportSide(force) {
    if (!sideEl) sideEl = document.querySelector('.mod-side');
    if (!sideEl) return;
    var w = Math.round(sideEl.getBoundingClientRect().width * 100) / 100;
    if (!force && w === lastW) return;
    lastW = w;
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ __daliSideWidth: w }, '*');
      } else if (typeof window.__daliShellSide === 'function') {
        // M-550：同页挂载时跑在外壳窗口里，postMessage 的来源是 window 自己、
        // 外壳那条校验会拒掉，直接调外壳的入口。
        window.__daliShellSide(w);
      }
    } catch (e) {}
  }

  function watchSide() {
    if (!window.ResizeObserver) return;
    var el = document.querySelector('.mod-side');
    if (!el) return;
    if (el === sideEl && sideRo) return;
    sideEl = el;
    if (sideRo) sideRo.disconnect();
    sideRo = new ResizeObserver(function () { reportSide(false); });
    sideRo.observe(sideEl);
    reportSide(true);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
