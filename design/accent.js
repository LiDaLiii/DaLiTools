/* 强调色引擎（M-166）
 * 唯一真相：localStorage['dali:accent'] 里存用户挑的色号（#rrggbb），空 = 用 tokens 默认色（M-560 确认：默认色就是色板第一格「粉」#f4a7bb）。
 * 深浅共用同一个色号：浅色往外压黑、深色往白提亮，百分比按「白字/卡片底对比 ≥4.5」算出来，
 * 写进 --accent-pick / --accent-pick-darken / --accent-pick-lift，由 tokens.css 用 color-mix 落地，
 * 所以任何模块只要引了 tokens.css 就跟着变，模块自己一行代码都不用改。
 */
(function () {
  var LS = 'dali:accent';
  var TARGET = 4.6;   // 条款要 ≥4.5，留一点余量
  var WHITE = '#ffffff';
  var DARK_INVERT = '#161616';   // 深色主题下压在强调色上的字
  var DARK_CARD = '#242424';     // 深色主题下强调色当文字用的底
  // M-395：粉排第一 —— 它就是默认强调色（tokens 里的 #f4a7bb），也是用户自己挑的那枚，
  // 没自选时这一枚亮着；原来排在倒数第二的洋红（#c2185b）按用户要求删掉，同一位置不留空。
  var PRESETS = [
    { id: 'pink', label: '粉' },
    { id: 'blue', label: '蓝' },
    { id: 'purple', label: '紫' },
    { id: 'green', label: '绿' },
    { id: 'orange', label: '橙' },
    { id: 'red', label: '红' },
    { id: 'cyan', label: '青' }
  ];

  /* ── 颜色换算：sRGB ↔ 线性 ↔ oklab（跟 CSS 的 color-mix(in oklab, …) 同一套公式） ── */
  function hex2rgb(h) {
    var s = String(h).trim().replace(/^#/, '');
    if (s.length === 3) s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
    if (!/^[0-9a-fA-F]{6}$/.test(s)) return null;
    return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
  }
  function rgb2hex(c) {
    function p(v) {
      var n = Math.round(Math.min(255, Math.max(0, v)));
      return (n < 16 ? '0' : '') + n.toString(16);
    }
    return '#' + p(c[0]) + p(c[1]) + p(c[2]);
  }
  function enc(v) {
    v = Math.min(1, Math.max(0, v));
    return (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055) * 255;
  }
  function dec(v) {
    var c = v / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }
  function lin(rgb) { return [dec(rgb[0]), dec(rgb[1]), dec(rgb[2])]; }
  function unlin(rgbLin) { return [enc(rgbLin[0]), enc(rgbLin[1]), enc(rgbLin[2])]; }
  function lin2lab(c) {
    var l = 0.4122214708 * c[0] + 0.5363325363 * c[1] + 0.0514459929 * c[2];
    var m = 0.2119034982 * c[0] + 0.6806995451 * c[1] + 0.1073969566 * c[2];
    var s = 0.0883024619 * c[0] + 0.2817188376 * c[1] + 0.6299787005 * c[2];
    var l_ = Math.cbrt(l), m_ = Math.cbrt(m), s_ = Math.cbrt(s);
    return [
      0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_,
      1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_,
      0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_
    ];
  }
  function lab2lin(lab) {
    var l_ = lab[0] + 0.3963377774 * lab[1] + 0.2158037573 * lab[2];
    var m_ = lab[0] - 0.1055613458 * lab[1] - 0.0638541728 * lab[2];
    var s_ = lab[0] - 0.0894841775 * lab[1] - 1.2914855480 * lab[2];
    var l = l_ * l_ * l_, m = m_ * m_ * m_, s = s_ * s_ * s_;
    return [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
    ];
  }
  /* 等同 CSS 的 color-mix(in oklab, hex (100-t)%, 目标色 t%) */
  function mix(hex, to, t) {
    var lab = lin2lab(lin(hex2rgb(hex)));
    var tl = to === 'white' ? [1, 0, 0] : [0, 0, 0];
    var out = [
      lab[0] + (tl[0] - lab[0]) * t,
      lab[1] + (tl[1] - lab[1]) * t,
      lab[2] + (tl[2] - lab[2]) * t
    ];
    return rgb2hex(unlin(lab2lin(out)));
  }
  function lum(hex) {
    var c = lin(hex2rgb(hex));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }
  function contrast(a, b) {
    var la = lum(a), lb = lum(b);
    var hi = Math.max(la, lb), lo = Math.min(la, lb);
    return (hi + 0.05) / (lo + 0.05);
  }
  /* 浅色：往外压黑到白字 ≥4.5；深色：往白提亮到深卡上当前景字、反色字都 ≥4.5 */
  function solve(hex) {
    var darken = 0;
    for (var i = 0; i <= 200; i++) {
      var t = i / 200;
      if (contrast(mix(hex, 'black', t), WHITE) >= TARGET) { darken = t; break; }
      darken = 1;
    }
    var lift = 0;
    for (var j = 0; j <= 200; j++) {
      var u = j / 200;
      var c = mix(hex, 'white', u);
      if (contrast(c, DARK_INVERT) >= TARGET && contrast(c, DARK_CARD) >= TARGET) { lift = u; break; }
      lift = 1;
    }
    var lightBg = mix(hex, 'black', darken);
    var darkBg = mix(hex, 'white', lift);
    return {
      hex: hex,
      darken: Math.round(darken * 1000) / 10,
      lift: Math.round(lift * 1000) / 10,
      light: { bg: lightBg, white: r1(contrast(lightBg, WHITE)), card: r1(contrast(lightBg, '#ffffff')) },
      dark: { bg: darkBg, invert: r1(contrast(darkBg, DARK_INVERT)), card: r1(contrast(darkBg, DARK_CARD)), white: r1(contrast(darkBg, WHITE)) }
    };
  }
  function r1(n) { return Math.round(n * 100) / 100; }

  function stored() {
    try {
      var v = localStorage.getItem(LS);
      if (!v) return '';
      var h = rgb2hex(hex2rgb(v) || []);
      return hex2rgb(v) ? h.toLowerCase() : '';
    } catch (e) { return ''; }
  }
  function applyTo(root, hex) {
    var h = hex || '';
    if (!h) {
      root.removeAttribute('data-accent');
      root.style.removeProperty('--accent-pick');
      root.style.removeProperty('--accent-pick-darken');
      root.style.removeProperty('--accent-pick-lift');
      return;
    }
    var st = solve(h);
    root.setAttribute('data-accent', 'custom');
    root.style.setProperty('--accent-pick', h);
    root.style.setProperty('--accent-pick-darken', st.darken + '%');
    root.style.setProperty('--accent-pick-lift', st.lift + '%');
  }
  function apply(hex) { applyTo(document.documentElement, hex === undefined ? stored() : hex); }
  function set(hex) {
    var h = hex2rgb(hex) ? rgb2hex(hex2rgb(hex)).toLowerCase() : '';
    if (!h) return false;
    try { localStorage.setItem(LS, h); } catch (e) {}
    apply(h);
    return true;
  }
  function reset() {
    try { localStorage.removeItem(LS); } catch (e) {}
    apply('');
  }
  function presetList() {
    var cs = getComputedStyle(document.documentElement);
    return PRESETS.map(function (p) {
      return { id: p.id, label: p.label, hex: (cs.getPropertyValue('--accent-preset-' + p.id) || '').trim() };
    }).filter(function (p) { return !!p.hex; });
  }

  window.DaliAccent = {
    LS: LS, TARGET: TARGET,
    hex: hex2rgb, toHex: rgb2hex,
    contrast: contrast, mix: mix, solve: solve,
    stored: stored, apply: apply, applyTo: applyTo, set: set, reset: reset,
    presets: presetList
  };

  apply();
  window.addEventListener('storage', function (e) {
    if (e.key === LS) apply();
  });
})();
