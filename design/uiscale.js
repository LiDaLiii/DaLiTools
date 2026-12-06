/* 界面大小引擎（M-498 立、M-500 换基准、M-507 再换一次）
 * 唯一真相：localStorage['dali:ui-scale'] 存档位百分比（'80' / '90' / '100' / '110' / '120'），空 = 100。
 * 这里只做三件事：读值、把 --ui-scale 写到根元素上、值变了派一条消息。
 * 真正放大发生在 design/tokens.css：--fs-* / --sp-* / --r-* 全是 calc(原值 * var(--ui-scale))，
 * 组件里的图标、封面也按这个系数算。布局机制一根手指都不碰——没有 zoom、没有 transform: scale、
 * 没有 calc(100% / s)，所以弹层位置、鼠标坐标、页面高度全都还是原来那套。
 *
 * M-500：用户把「120 档的观感」定成了新的 100%；M-507 又把它降到 1.08——
 * 也就是「今天 90 档的观感」＝ 新的 100%：
 * 真实系数 = 档位 / 100 × 1.08（80→0.864、90→0.972、100→1.08、110→1.188、120→1.296）。
 * 尺寸值一个都没动，比例关系跟上一版完全一样，只挪了刻度。
 *
 * 被外壳 iframe 包着的模块页不用自己设置：外壳会往每个模块页灌 --ui-scale（见 shell/index.html
 * 的 injectUiScale）；这里自己也落一次，单独打开模块页（开发 / 预览）时同样跟手。
 */
(function () {
  var LS = 'dali:ui-scale';
  var STEPS = [80, 90, 100, 110, 120];
  var DEF = 100;
  // M-507：今天 90 档 = 新口径的 100 档（比 M-500 的 1.2 再降一档）
  var BASE = 1.08;

  function pct() {
    var v = 0;
    try { v = parseInt(localStorage.getItem(LS) || '', 10); } catch (e) { v = 0; }
    if (!v) return DEF;
    if (STEPS.indexOf(v) < 0) return DEF;   // 脏值（含上一版留下的 125/150）一律回 100
    return v;
  }
  function scale() { return (pct() / 100) * BASE; }

  function apply() {
    var s = scale();
    var root = document.documentElement;
    root.style.setProperty('--ui-scale', String(s));
    root.setAttribute('data-ui-scale', String(Math.round(s * 100)));
    // 尺寸变了，让各页按新尺寸量一遍（侧栏、播放层、画布 fit 都靠这个）
    try {
      requestAnimationFrame(function () { window.dispatchEvent(new Event('resize')); });
    } catch (e) {}
    try { document.dispatchEvent(new CustomEvent('dali:uiscale', { detail: { scale: s } })); } catch (e) {}
  }

  function set(p) {
    var v = parseInt(p, 10);
    if (STEPS.indexOf(v) < 0) return false;
    try { localStorage.setItem(LS, String(v)); } catch (e) {}
    apply();
    return true;
  }
  function reset() {
    try { localStorage.removeItem(LS); } catch (e) {}
    apply();
  }

  window.DaliUiScale = {
    LS: LS, STEPS: STEPS, DEF: DEF,
    pct: pct, scale: scale, apply: apply, set: set, reset: reset
  };

  apply();
  window.addEventListener('storage', function (e) {
    if (e.key === LS) apply();
  });
})();
