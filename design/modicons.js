/* 模块图标（M-562）
 *
 * 模块在图标列 / 顶栏 tab 上原来显示 manifest 里的一个汉字（音 / 常 / 工），
 * 像「字」不像「图标」。这里给内置模块配一套线性 SVG，统一口径：
 *   24×24 视框、1.5px 描边、currentColor、圆头圆角、不填色。
 *   （M-565：用户嫌图标小，图标列 19→28.5px、顶栏 tab 14→21px，都放大 1.5 倍；
 *     描边按同比例提到 2.25 后被用户说「线条太粗」，先收到 1.75、仍嫌粗，最终回到 1.5。）
 * 外壳与模块页面都能用：
 *   DaliModIcon.svg(m)   // 认 m.uid / m.id；认不出的模块返回 ''，交给调用方退回汉字
 *   DaliModIcon.html(m)  // 认得出就返回 <svg>，否则返回转义后的汉字，直接塞 innerHTML 用
 *
 * 注意：只配内置模块。第三方模块（Mods/）没有对应图标时照旧显示自己的汉字，
 * 不要给它们套一个「通用盒子」——那会让「图标」和「名字首字」两种东西混在一起。
 */
(function () {
  if (window.DaliModIcon) return;

  var P = 'fill="none" stroke="currentColor" stroke-width="1.5" ' +
          'stroke-linecap="round" stroke-linejoin="round"';
  function svg(inner) {
    return '<svg viewBox="0 0 24 24" width="100%" height="100%" ' + P + ' aria-hidden="true">' + inner + '</svg>';
  }

  var MAP = {
    // 音乐：一个音符（符头 + 符干 + 符尾），跟顶栏 tab 里那颗同一套画法
    'dali.music': svg(
      '<path d="M18.3 4.6v9.6"/>' +
      '<path d="M18.3 4.6 9.6 6.4v9.2"/>' +
      '<ellipse cx="7.3" cy="16.6" rx="2.3" ry="1.9"/>' +
      '<ellipse cx="16" cy="15.2" rx="2.3" ry="1.9"/>'
    ),
    // 常驻功能：四宫格（两行两列的小方块）
    'dali.tidy': svg(
      '<rect x="4" y="4" width="7" height="7" rx="1.8"/>' +
      '<rect x="13" y="4" width="7" height="7" rx="1.8"/>' +
      '<rect x="4" y="13" width="7" height="7" rx="1.8"/>' +
      '<rect x="13" y="13" width="7" height="7" rx="1.8"/>'
    ),
    // 工具箱：一把扳手（斜柄 + 开口头）
    'dali.toolbox': svg(
      '<path d="M15.6 4.3a4.6 4.6 0 0 0-5.7 5.9L4.6 15.5a1.9 1.9 0 0 0 2.7 2.7l5.3-5.3a4.6 4.6 0 0 0 5.9-5.7l-2.9 2.9-2.1-2.1 2.1-3.7z"/>'
    )
  };

  function key(m) {
    if (!m) return '';
    return String(m.uid || m.id || '');
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  window.DaliModIcon = {
    // 认得出返回 <svg>，认不出返回空串（调用方退回汉字）
    svg: function (m) { return MAP[key(m)] || ''; },
    // 给 innerHTML 用：认得出给 SVG，认不出给转义后的汉字
    html: function (m) {
      var s = MAP[key(m)];
      if (s) return s;
      var ch = (m && (m.icon || (m.name || m.id || '').trim().slice(0, 1))) || '·';
      return esc(ch);
    }
  };
})();
