/* 开关的「未知态 → 真值」（M-558 立的规矩，详规见 docs/MODULE.md「开关的初值与真值」）
 *
 * 规矩：HTML 里不许写 data-on="true|false" 当默认值——那是把「真值」写进了页面，
 *       一旦和真值相反，页面就会在拿到真值那一刻自己滑一下（M-557 那个毛病）。
 *
 * 做法：HTML 里只挂 data-unknown（= 我还不知道），画成「关」的位置、压暗、不给点；
 *       问到真值以后调 DaliSwitch.set(el, on)：从「不知道」到「知道」这一下不要过渡，一帧到位；
 *       之后用户手点、或者别处改了状态再画一次，照常有 180ms 动画。
 *
 * 用法：
 *   HTML  <button class="switch" data-unknown role="switch" aria-checked="mixed"><span class="trk"></span><span class="dot"></span></button>
 *   JS    DaliSwitch.set(document.getElementById('xx'), true);   // 拿到真值后（也用于手点后重画）
 *         DaliSwitch.mark(el);                                   // 或者把元素标回未知态
 */
(function () {
  if (window.DaliSwitch) return;

  // #region 开关三态
  function set(el, on) {
    if (!el) return;
    // 只有「第一次知道真值」才掐过渡。已经有 data-on 的（手点、别处改状态）走正常动画，
    // 不然用户点开关会变成瞬间跳。
    var firstTruth = !el.hasAttribute('data-on');
    if (firstTruth) {
      el.setAttribute('data-snap', '');
      var release = function () { el.removeAttribute('data-snap'); };
      requestAnimationFrame(function () {
        requestAnimationFrame(release);
      });
      setTimeout(release, 120);   // 后台页/隐藏 iframe 里 rAF 不一定跑，补一条兜底
    }
    el.setAttribute('data-on', on ? 'true' : 'false');
    el.setAttribute('aria-checked', on ? 'true' : 'false');
    el.removeAttribute('data-unknown');
  }

  function mark(el) {
    if (!el) return;
    el.removeAttribute('data-snap');
    el.removeAttribute('data-on');
    el.setAttribute('data-unknown', '');
    el.setAttribute('aria-checked', 'mixed');
  }

  window.DaliSwitch = { set: set, mark: mark };

  // 未知态不吃点击：`pointer-events: none` 只挡真鼠标，程序里 el.click() 仍会把事件送到处理器。
  // 在 document 捕获阶段统一掐掉，一处管住所有开关（含第三方照抄模板写的处理器）。
  document.addEventListener(
    'click',
    function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      if (!t.closest('[data-unknown]')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    },
    true
  );
  // #endregion 开关三态
})();
