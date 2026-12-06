/* DaLiTools 共享：会话角色形象生成器（pet 用，保证同一会话形象一致）
   纯 SVG，无依赖。暴露 window.DALI_PET */
(function () {
  'use strict';

  function hash(s) {
    var h = 2166136261, i;
    s = String(s);
    for (i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function rng(seed) {
    var x = hash(String(seed)) || 1;
    return function () {
      x ^= x << 13; x >>>= 0;
      x ^= x >> 17;
      x ^= x << 5;  x >>>= 0;
      return x / 4294967296;
    };
  }
  function pick(R, a) { return a[Math.floor(R() * a.length) % a.length]; }
  function between(R, a, b) { return a + R() * (b - a); }

  var PALETTE = [
    '#f2542d', '#f7b32b', '#3bb273', '#2e86de',
    '#7b5cd6', '#e5383b', '#00b8a9', '#d64fb0',
    '#ff7a00', '#12b5b0', '#8f5cf6', '#f759ab'
  ];
  var INK = '#0e1116';
  var SHAPES = ['box', 'box', 'box', 'tri', 'diamond', 'pent', 'hex'];
  var SHAPE_NAMES = { auto: '随机', box: '方块', tri: '三角', diamond: '菱形', pent: '五边', hex: '六边' };

  function petKey(s) { return (s && (s.botSlug || s.id)) || 'x'; }

  function petCfg(k) {
    try { return JSON.parse(localStorage.getItem('dali:pet:' + k) || '{}'); } catch (e) { return {}; }
  }
  function petSet(k, patch) {
    var c = petCfg(k), q;
    for (q in patch) c[q] = patch[q];
    try { localStorage.setItem('dali:pet:' + k, JSON.stringify(c)); } catch (e) {}
  }
  function colorOf(s) {
    var k = petKey(s), c = petCfg(k);
    if (c.color) return c.color;
    return PALETTE[hash(k) % PALETTE.length];
  }
  function svgKeyOf(s, cfg) {
    return petKey(s) + '|' + (!!s.busy) + '|' + (cfg.color || '') + '|' + (cfg.shape || '');
  }

  function polyPts(cx, cy, rad, n, rot, chAmt) {
    var pts = [], i, a, r;
    for (i = 0; i < n; i++) {
      a = rot + i * Math.PI * 2 / n;
      r = rad * (1 - (i % 2) * chAmt);
      pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
    return pts;
  }

  /* 形象：几何硬边（直角）+ 两个小黑点眼 + 悬空方块手，左右严格对称，同一会话恒定 */
  /* 某高度 y 处身体的实际半宽（用于统一眼距） */
  function halfAtPts(pts, y) {
    var m = 0;
    for (var i = 0; i < pts.length; i++) {
      var a = pts[i], b = pts[(i + 1) % pts.length];
      if (a[1] === b[1]) { if (Math.abs(a[1] - y) < 0.6) m = Math.max(m, Math.abs(a[0] - 50)); continue; }
      if ((a[1] - y) * (b[1] - y) <= 0) {
        var t = (y - a[1]) / (b[1] - a[1]);
        m = Math.max(m, Math.abs(a[0] + (b[0] - a[0]) * t - 50));
      }
    }
    return m;
  }

  /* 形象：几何硬边（直角）+ 两个小黑点眼 + 悬空方块手，左右严格对称，同一会话恒定 */
  function petSvg(seed, color, busy, ov) {
    ov = ov || {};
    var R = rng('pet:' + seed + ':' + (ov.shape || 'auto'));
    var shape = (ov.shape && ov.shape !== 'auto') ? ov.shape : pick(R, SHAPES);
    var rad = between(R, 24, 33);
    var cy = 92 - rad * 0.92;
    var gy = cy, body = '', bodyHalf = rad * 0.95, pts = null, boxW = 0;

    if (shape === 'box' || shape === 'wide' || shape === 'tall') {
      var ratio = between(R, 0.94, 1.06);
      boxW = Math.min(rad * 1.72 * ratio, 84);
      var boxH = Math.min(rad * 1.72 / ratio, 82);
      body = '<rect x="' + (50 - boxW / 2).toFixed(1) + '" y="' + (cy - boxH / 2).toFixed(1) +
             '" width="' + boxW.toFixed(1) + '" height="' + boxH.toFixed(1) + '" fill="' + color + '"/>';
      bodyHalf = boxW / 2;
    } else if (shape === 'diamond') {
      var dr = rad * 0.98, dw = rad * between(R, 0.86, 1.0);
      pts = [[50, cy - dr], [50 + dw, cy], [50, cy + dr], [50 - dw, cy]];
      body = '<polygon points="' + pts.map(function (p) { return p[0].toFixed(1) + ',' + p[1].toFixed(1); }).join(' ') + '" fill="' + color + '"/>';
      bodyHalf = dw * 0.9;
    } else {
      var n = shape === 'tri' ? 3 : (shape === 'pent' ? 5 : 6);
      var flat = (n === 6) && R() < 0.4;
      var rot = -Math.PI / 2 + (flat ? Math.PI / n : 0);
      pts = polyPts(50, cy, rad, n, rot, 0);
      var ps = [], i;
      gy = 0;
      for (i = 0; i < pts.length; i++) { ps.push(pts[i][0].toFixed(1) + ',' + pts[i][1].toFixed(1)); gy += pts[i][1]; }
      gy /= pts.length;
      body = '<polygon points="' + ps.join(' ') + '" fill="' + color + '"/>';
      bodyHalf = rad * 0.88;
    }

    // 眼睛所在高度与「该高度处的身体半宽」——眼距只跟这个走，不再乘形状系数
    var eyeY = (pts ? gy + rad * 0.05 : gy);
    var eyeHalf = boxW ? boxW / 2 : (pts ? halfAtPts(pts, eyeY) : bodyHalf);
    if (!(eyeHalf > 5)) eyeHalf = bodyHalf * 0.62;

    var size = between(R, 2.9, 3.7);
    var lo = size * 1.7;
    var hi = Math.max(lo + 0.6, eyeHalf - size * 0.9);
    var spread = Math.min(Math.max(between(R, 13.0, 15.2), lo), hi);
    var blinkDelay = -(R() * 5.2).toFixed(2);
    var back = !!ov.back;
    var eyes = back
      ? '<g class="nape">' +
          '<path d="M50 ' + (eyeY - 4.5).toFixed(1) + ' L50 ' + (eyeY + 4.5).toFixed(1) + '" stroke="' + INK + '" stroke-opacity=".3" stroke-width="1.3" stroke-linecap="round"/>' +
          '<path d="M50 ' + (eyeY - 8).toFixed(1) + ' L50 ' + (eyeY - 3).toFixed(1) + '" stroke="#ffffff" stroke-opacity=".09" stroke-width="1.2" stroke-linecap="round"/>' +
        '</g>'
      : '<g class="gaze"><g class="eyes" style="animation-delay:' + blinkDelay + 's">' +
        '<circle cx="' + (50 - spread).toFixed(1) + '" cy="' + eyeY.toFixed(1) + '" r="' + size.toFixed(1) + '" fill="' + INK + '"/>' +
        '<circle cx="' + (50 + spread).toFixed(1) + '" cy="' + eyeY.toFixed(1) + '" r="' + size.toFixed(1) + '" fill="' + INK + '"/>' +
        '</g></g>';

    var armW = Math.min(11, between(R, 7.5, 10.5));
    var armH = armW * between(R, 1.0, 1.35);
    var gap = between(R, 4, 8);
    var armY = gy + rad * 0.08;
    var off = Math.min(bodyHalf + gap, 50 - armW - 2);
    if (back) { armY = gy + rad * 0.66; off = Math.max(6, Math.min(bodyHalf * 0.88, 50 - armW - 2)); }
    var arms =
      '<g class="arm l"><rect x="' + (50 - off - armW).toFixed(1) + '" y="' + (armY - armH / 2).toFixed(1) + '" width="' + armW.toFixed(1) + '" height="' + armH.toFixed(1) + '" fill="' + color + '"/></g>' +
      '<g class="arm r"><rect x="' + (50 + off).toFixed(1) + '" y="' + (armY - armH / 2).toFixed(1) + '" width="' + armW.toFixed(1) + '" height="' + armH.toFixed(1) + '" fill="' + color + '"/></g>';

    // 背面：头顶一撮呆毛（跟身体同色，朝后脑勺方向翘）
    if (back) {
      var topY = pts ? Math.min.apply(null, pts.map(function (p) { return p[1]; })) : (cy - rad * 0.86);
      var ah = between(R, 7, 10.5);
      var aw = between(R, 3.4, 5.4);
      body += '<path d="M' + (50 - aw * 0.5).toFixed(1) + ' ' + (topY + 1.2).toFixed(1) +
        ' q' + (aw * 0.34).toFixed(1) + ' ' + (-ah * 0.74).toFixed(1) + ' ' + (aw * 0.06).toFixed(1) + ' ' + (-ah).toFixed(1) +
        ' q' + (-aw * 0.52).toFixed(1) + ' ' + (ah * 0.4).toFixed(1) + ' ' + (-aw * 0.64).toFixed(1) + ' ' + (ah * 0.98).toFixed(1) +
        ' Z" fill="' + color + '"/>';
    }

    var inner = arms + body + eyes;
    return '<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">' + inner + '</svg>';
  }

  window.DALI_PET = {
    hash: hash, rng: rng, pick: pick, between: between,
    PALETTE: PALETTE, INK: INK, SHAPES: SHAPES, SHAPE_NAMES: SHAPE_NAMES,
    petKey: petKey, petCfg: petCfg, petSet: petSet,
    colorOf: colorOf, svgKeyOf: svgKeyOf, petSvg: petSvg, petInner: function (seed, color, busy, ov) { var r = petSvg(seed, color, busy, ov); return r.slice(r.indexOf('>') + 1, r.lastIndexOf('</svg>')); }
  };
})();
