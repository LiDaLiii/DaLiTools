// 屏幕取词：读前台窗口的英文，就在原文位置盖上中文。
//
// 数据只来自内核的 screen_probe：一次截屏 + 一次 OCR，返回按行合并的文字，
// 每行带「相对抓取区域的坐标」和「行高」。这里把行按原位置、原行高画成卡片，
// 看起来是原文被换成了中文，而不是旁边多一个框。
//
// 坐标一律按物理像素算（内核给的就是物理像素），落到 CSS 像素时用实测比例换算：
// fx = innerWidth / 窗口物理宽。不能信 devicePixelRatio —— 多显示器不同缩放下它会给错值。
(function () {
  'use strict';

  var D = window.__DALI__ || {};
  var MOD = D.moduleId || 'toolbox';
  var LABEL = 'mod-' + MOD;
  var el = function (id) { return document.getElementById(id); };

  function api(cmd, args) {
    if (D.api) return D.api(cmd, args || {});
    return fetch('/__dali/api', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cmd: cmd, args: args || {} })
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (!j.ok) throw new Error(j.error || 'failed');
      return j.data;
    });
  }

  var dbg = true;
  function dlog(m) {
    if (!dbg) return;
    try {
      api('mod_log', { id: MOD, level: 'info', msg: String(m).slice(0, 400) }).catch(function () {});
    } catch (e) { /* 日志失败不影响取词 */ }
  }
  window.addEventListener('error', function (e) {
    dlog('JS错误 ' + (e.message || '') + ' @' + (e.lineno || 0));
  });

  var dict = null;
  var stage = el('stage');
  var barEl = el('bar') || { style: {} };
  var timer = null;
  var busy = false;
  var paintedKey = '';
  var lastCfgSig = '';
  var paintedRects = [];
  var emptyStreak = 0;
  var lastRectKey = '';
  var placeKey = '';
  var winRect = { x: 0, y: 0, w: 0, h: 0 };
  var fx = 1, fy = 1;          // 物理像素 → CSS 像素
  var showSrc = false;
  var lastProbe = null;
  var lastCount = 0;     // 上一帧认到的行数，用来挡掉 OCR 偶发的「行数腰斩」
  var lastGoodAt = 0;    // 上一帧正常的时间戳
  var srcToggle = false; // 「原文」按钮刚按过，这一帧不做腰斩判断
  var ready = false;     // 比例还没量出来（或窗口刚建）时不画，否则第一帧字号会错
  var rect = null;       // 面板框定的那块区域（物理像素）——浮层窗口就是这个矩形，不随识别结果缩放

  // 气泡两侧的呼吸位（物理像素）：没有顶条了，窗口就是框选的那块区域
  var PADP = 3;

  // ---------- 词库（照 FanYi 的设计）----------
  //
  // 一本词库 = dict 文件夹里的一个 .txt，加载时全部读进来拼成一棵树。
  // 查词不是「字符串包含」，而是把英文切成词（token）后沿树往下走，能走多深走多深：
  // 所以 "save as" 不会被拆成 "save" + "as"，中间的逗号、空格、标点也一律忽略。
  //
  // 一行三种写法：
  //   File<TAB>文件                    ← 推荐，中文里可以有任意字符
  //   File文件                         ← 没有 TAB 就以第一个汉字为界
  //   run|runs|running<TAB>运行        ← | 分隔同义写法，各存一份
  // 以 # 或 ; 开头的行是注释。

  var dict = null;                 // trie 根节点
  var dictStat = { keys: 0, terms: 0, files: [] };
  var hitCache = new Map();        // 行文本 → 命中：字会动，命中不会变，缓存一份省事

  var CJK_RE = new RegExp('[' + String.fromCharCode(0x4e00) + '-' + String.fromCharCode(0x9fff) + ']');
  function isCjk(ch) { return !!ch && CJK_RE.test(ch); }

  // 全角转半角：词库里混进全角逗号、全角字母时也能对上
  function fw2half(ch) {
    var c = ch.charCodeAt(0);
    if (c === 0x3000) return ' ';
    if (c >= 0xff01 && c <= 0xff5e) return String.fromCharCode(c - 0xfee0);
    return ch;
  }

  // 什么算一个「词」：字母、数字、下划线。汉字、空格、标点都是分隔符，本身不进树。
  function isWordChar(ch) { return !!ch && !isCjk(ch) && /[0-9A-Za-z_\u00c0-\u02af]/.test(ch); }

  function tokenize(s) {
    var out = [], i = 0, n = s.length;
    while (i < n) {
      if (!isWordChar(fw2half(s.charAt(i)))) { i++; continue; }
      var start = i, buf = '';
      while (i < n) {
        var c = fw2half(s.charAt(i));
        if (!isWordChar(c)) break;
        buf += c.toLowerCase();
        i++;
      }
      out.push({ text: buf, start: start, end: i });
    }
    return out;
  }

  function newNode() { return { next: null, t: null, src: null }; }

  function dictAdd(root, en, zh) {
    var toks = tokenize(en);
    if (!toks.length) return false;
    var cur = root;
    for (var i = 0; i < toks.length; i++) {
      if (!cur.next) cur.next = Object.create(null);
      if (!cur.next[toks[i].text]) cur.next[toks[i].text] = newNode();
      cur = cur.next[toks[i].text];
    }
    var isNew = !cur.t;
    cur.t = zh;
    cur.src = en;
    return isNew;
  }

  // 英文尾巴上常挂着逗号、冒号、等号（"Save : 保存"），去掉再入库；头部不动
  var TRIM_TAIL = ' \t,，:：|-=;；.\u3000';

  function parseDictLine(line) {
    line = String(line).trim();
    if (!line || line.charAt(0) === '#' || line.charAt(0) === ';') return null;
    var en, zh, tab = line.indexOf('\t');
    if (tab > 0) {
      en = line.slice(0, tab);
      zh = line.slice(tab + 1).trim();
    } else {
      var cut = -1;
      for (var i = 0; i < line.length; i++) {
        if (isCjk(line.charAt(i))) { cut = i; break; }
      }
      if (cut <= 0) return null;
      en = line.slice(0, cut);
      zh = line.slice(cut).trim();
    }
    while (en.length && TRIM_TAIL.indexOf(en.charAt(en.length - 1)) >= 0) en = en.slice(0, -1);
    en = en.trim();
    if (!en || !zh) return null;
    return { en: en, zh: zh };
  }

  var dictKey = '';

  function dictOffList() {
    return (cfg.dictOff || []).map(String);
  }

  function loadDict() {
    var off = {};
    dictOffList().forEach(function (s) { off[s] = 1; });
    var key = dictOffList().sort().join('|');
    // 面板里勾掉/勾上一本词库时，key 变了就整个重建
    if (dict && key === dictKey) return Promise.resolve(dict);

    dict = null;
    dictKey = key;
    dictStat.files = [];
    dictStat.keys = 0;
    dictStat.terms = 0;

    var root = newNode();
    return api('dict_list', {}).then(function (r) {
      return (r && r.files) || [];
    }).catch(function () { return []; }).then(function (list) {
      // 老内核还没有 dict_list 时退回单文件，别把浮层饿死
      var all = list.length ? list : [{ rel: 'en-zh.txt' }];
      var files = all.filter(function (f) { return !off[String(f.rel || '')]; });
      return files.reduce(function (p, f) {
        var rel = String(f.rel || '').split('/').map(encodeURIComponent).join('/');
        return p.then(function () {
          return fetch('/modules/toolbox/dict/' + rel + '?v=' + Math.floor(Date.now() / 60000))
            .then(function (r) { return r.ok ? r.text() : ''; })
            .then(function (txt) {
              if (!txt) return;
              dictStat.files.push(f.rel);
              txt.split(/\r?\n/).forEach(function (ln) {
                var e = parseDictLine(ln);
                if (!e) return;
                e.en.split('|').forEach(function (v) {
                  v = v.trim();
                  if (!v) return;
                  if (dictAdd(root, v, e.zh)) dictStat.terms++;
                  dictStat.keys++;
                });
              });
            }).catch(function () { /* 单个文件坏了不影响其它 */ });
        });
      }, Promise.resolve());
    }).then(function () {
      dict = root;
      dlog('词库 ' + dictStat.keys + ' 键 / ' + dictStat.terms + ' 条 / ' +
        dictStat.files.length + ' 个文件：' + dictStat.files.join(', '));
      return root;
    });
  }

  // 词库里混着的虚词（the / and / of…）翻出来只会是噪音，单独命中时丢掉
  var STOP = {
    the: 1, a: 1, an: 1, and: 1, or: 1, of: 1, to: 1, in: 1, on: 1, at: 1, is: 1, are: 1,
    be: 1, it: 1, this: 1, that: 1, with: 1, for: 1, as: 1, by: 1, from: 1, you: 1, your: 1,
    we: 1, our: 1, not: 1, no: 1, yes: 1, if: 1, then: 1, so: 1, but: 1, can: 1, will: 1
  };

  // 贪心最长匹配：沿树一路往下走，走不动就停；途经最深的带译文的节点就是结果。
  // 命中之间不重叠，返回的 start/end 是在 text 里的字符区间（后面靠它对到词框上）。
  function matchText(text) {
    var toks = tokenize(text), hits = [], i = 0;
    while (i < toks.length) {
      var cur = dict, best = null, bestSrc = '', bestEnd = -1;
      for (var j = i; j < toks.length; j++) {
        if (!cur.next) break;
        var nx = cur.next[toks[j].text];
        if (!nx) break;
        cur = nx;
        if (cur.t) { best = cur.t; bestSrc = cur.src || ''; bestEnd = j; }
      }
      if (best) {
        var single = bestSrc.indexOf(' ') < 0;
        if (!(single && STOP[bestSrc.toLowerCase()])) {
          hits.push({ start: toks[i].start, end: toks[bestEnd].end, zh: best, src: bestSrc });
        }
        i = bestEnd + 1;
      } else {
        i++;
      }
    }
    return hits;
  }

  function cachedMatch(text) {
    if (hitCache.has(text)) return hitCache.get(text);
    var r = dict ? matchText(text) : [];
    if (hitCache.size >= 1024) hitCache.clear();
    hitCache.set(text, r);
    return r;
  }

  // 一行 OCR 结果 → 若干条译文
  //
  // 这是整件事的关键一步：词库匹配只给「字符区间」，气泡的位置得靠把区间覆盖到的
  // 那些 OCR 词框求并集算出来。漏了这步，所有译文都会叠在同一个点上。
  function lineItems(line) {
    var ws = [];
    (line.words || []).forEach(function (w) {
      if (!w || !w.text) return;
      var t = String(w.text);
      // OCR 认不出来时会连吐同一个词（comm comm comm），压成一个
      if (ws.length && ws[ws.length - 1].text.toLowerCase() === t.toLowerCase()) return;
      ws.push({ text: t, x: w.x, y: w.y, w: w.w, h: w.h });
    });

    // 内核没给词框（老版本）时退回整行一个框：翻得糙，但至少还能用
    if (!ws.length) {
      var raw = String(line.text || '');
      var hits0 = cachedMatch(raw);
      if (!hits0.length) return [];
      return [{
        x: line.x, y: line.y, w: line.w, h: line.h,
        zh: hits0.map(function (h) { return h.zh; }).join(' '), src: raw, lineText: raw
      }];
    }

    // 词用单空格拼成整行，同时记下每个词在整行里的字符区间 —— 和 matchText 是同一套坐标
    var text = '', spans = [];
    ws.forEach(function (w, k) {
      if (k) text += ' ';
      spans.push({ start: text.length, end: text.length + w.text.length, w: w });
      text += w.text;
    });

    var hits = cachedMatch(text), out = [];
    hits.forEach(function (h) {
      var u = null;
      spans.forEach(function (s) {
        if (s.start < h.end && s.end > h.start) {   // 半开区间重叠判定
          u = u ? {
            x: Math.min(u.x, s.w.x),
            y: Math.min(u.y, s.w.y),
            w: Math.max(u.x + u.w, s.w.x + s.w.w) - Math.min(u.x, s.w.x),
            h: Math.max(u.y + u.h, s.w.y + s.w.h) - Math.min(u.y, s.w.y)
          } : { x: s.w.x, y: s.w.y, w: s.w.w, h: s.w.h };
        }
      });
      if (!u) return;
      out.push({ x: u.x, y: u.y, w: u.w, h: u.h, zh: h.zh, src: h.src, lineText: text });
    });
    return out;
  }


  var hasLatin = function (s) { return /[A-Za-z]{2,}/.test(s); };

  // OCR 时不时会从图标、边线里认出两三个字母（"Li"、"pl"），那些行画出来就是一块空卡
  function junkLine(l) {
    var t = String(l.text || '').trim();
    if (!hasLatin(t)) return true;
    if (!/[A-Za-z]{3,}/.test(t)) return true;
    return false;
  }

  // ---------- 画 ----------

  // 物理像素 → CSS 像素的比例，不能用 devicePixelRatio：多屏不同缩放下它会给错值。
  // 只能实测 innerWidth / 窗口物理宽，但窗口 resize 是异步的，所以要等它稳定了再量。
  function calibrate() {
    if (winRect.w > 0 && innerWidth > 0) {
      var nx = innerWidth / winRect.w;
      if (Math.abs(nx - fx) > 0.02) {
        fx = nx;
        fy = winRect.h > 0 && innerHeight > 0 ? innerHeight / winRect.h : nx;
        styleChrome();
        paintedKey = '';
        ready = true; // 比例量准了才敢画，否则第一帧会画成整屏大的字
        if (lastProbe) render(lastProbe);
      } else {
        ready = true;
      }
    }
  }

  function tip(msg) {
    dlog(msg);
  }

  function fitFont(node, size) {
    var s = size;
    node.style.fontSize = s + 'px';
    // 中文比英文宽，同字号容易溢出：收到不溢出的最大字号，最小到 60%
    var floor = Math.max(6, size * 0.6);
    var guard = 0;
    while (node.scrollWidth > node.clientWidth + 1 && s > floor && guard < 40) {
      s -= 0.5;
      node.style.fontSize = s + 'px';
      guard++;
    }
  }

  var calTimer = 0;
  function scheduleCalibrate() {
    clearTimeout(calTimer);
    calTimer = setTimeout(calibrate, 180);
    setTimeout(calibrate, 600);
  }

  function place(px, py, pw, ph) {
    var key = [px, py, pw, ph].join(',');
    if (key === placeKey) return Promise.resolve(false);
    placeKey = key;
    winRect = { x: px, y: py, w: pw, h: ph };
    return api('win_place', { label: LABEL, x: px, y: py, w: pw, h: ph }).then(function (r) {
      // 内核会返回它实测到的真实矩形，以它为准（设进去的尺寸可能被缩放）
      if (r && r.w > 0) winRect = { x: r.x, y: r.y, w: r.w, h: r.h };
      dlog('place req=' + pw + 'x' + ph + ' -> ' + JSON.stringify(r) +
        ' inner=' + Math.round(innerWidth) + 'x' + Math.round(innerHeight) +
        ' dpr=' + (window.devicePixelRatio || 1).toFixed(2));
      scheduleCalibrate();
      return true;
    }).catch(function (e) {
      dlog('place 失败 ' + e);
      return false;
    });
  }

  // 浮层窗口 = 面板框定的那块区域，固定不动。
  // 早先是按识别到的行并集缩窗口，OCR 偶尔漏几行时窗口会突然缩成小条再弹回来，很难看；
  // 现在窗口守住区域不变，只改里面画什么。
  function syncRect() {
    if (!(cfg.w > 0) || !(cfg.h > 0)) return Promise.resolve(false);
    var r = {
      x: Math.round(cfg.x || 0), y: Math.round(cfg.y || 0),
      w: Math.round(cfg.w), h: Math.round(cfg.h)
    };
    if (rect && rect.x === r.x && rect.y === r.y && rect.w === r.w && rect.h === r.h) {
      return Promise.resolve(rect.w === winRect.w && rect.h === winRect.h);
    }
    rect = r;
    paintedKey = '';
    return place(r.x, r.y, r.w, r.h);
  }

  // 没有顶条了：气泡直接贴着原文铺
  function styleChrome() {}

  function render(p) {
    lastProbe = p;
    if (!ready) return; // 还没量出「CSS px ↔ 物理 px」的比例，先不画

    var lines = (p.lines || []).filter(function (l) { return !junkLine(l); });
    if (!lines.length) {
      // 空帧不一定真「空了」：可能正好抓到窗口重绘的瞬间，或者 OCR 抽风。
      // 上一帧还有内容、而且就是刚刚的事，就先保持不动；连着几帧都空才认账。
      if (lastCount > 0 && Date.now() - lastGoodAt < 4000 && emptyStreak < 2) {
        emptyStreak++;
        dlog('空帧，先保持画面 ' + emptyStreak);
        return;
      }
      lastCount = 0;
      emptyStreak = 0;
      paintEmpty(p);
      return;
    }
    emptyStreak = 0;
    // OCR 偶尔会丢一大半行（此时按它重排，浮层会闪）。上一帧正常、这一帧腰斩，就丢掉这一帧。
    if (lastCount >= 6 && lines.length < lastCount * 0.6 &&
      Date.now() - lastGoodAt < 4000 && !srcToggle) {
      dlog('跳过不稳的一帧 n=' + lines.length + ' prev=' + lastCount);
      return;
    }
    lastCount = lines.length;
    lastGoodAt = Date.now();

    // 窗口坐标 = 面板框定的区域；没有设置时退回这一帧抓取的区域
    var R = rect || { x: p.x, y: p.y, w: p.w, h: p.h };
    // 内核给的是「相对抓取区域」的坐标：加回抓取原点，再减去浮层窗口原点
    var ox = p.x - R.x;
    var oy = p.y - R.y;

    // 一个词条一个气泡，气泡框 = 它覆盖到的词框并集
    var items = [];
    lines.forEach(function (l) {
      lineItems(l).forEach(function (it) { items.push(it); });
    });

    lastCfgSig = cfgSig();
    lastRectKey = rectKey();
    var sig = (showSrc ? 'src' : 'zh') + (cfg.mode || 'auto') + (cfg.fs || '') + '|' +
      R.x + ',' + R.y + '|' +
      items.map(function (it) {
        return it.zh + '@' + snap2(it.x) + ',' + snap2(it.y) + ',' + snap2(it.w) + ',' + snap2(it.h);
      }).join('|');
    if (sig === paintedKey) return;
    paintedKey = sig;

    styleChrome();
    // 复用上一帧的气泡节点，只改内容/位置：整块删了再重建，屏幕上会闪一下
    var pool = stage.querySelectorAll('.ln');
    var empty = stage.querySelector('.empty');
    if (empty) stage.removeChild(empty);
    if (!items.length) {
      while (stage.firstChild) stage.removeChild(stage.firstChild);
      paintEmpty(p, '认到英文了，但词库里没有这些词');
      return;
    }

    items.forEach(function (it, i) {
      var d = pool[i];
      if (!d) {
        d = document.createElement('div');
        stage.appendChild(d);
      }
      // 气泡就是「这几个词的墨迹框」：左上角、宽高都对齐，才能把英文完全盖住。
      // 坐标先对到 2px 网格，OCR 每轮抖 1px 也不会让气泡跟着晃。
      var leftCss = Math.round((snap2(it.x) + ox) * fx);
      var topCss = Math.round((snap2(it.y) + oy) * fy);
      var hCss = Math.max(8, Math.round(snap2(it.h) * fy));
      // 字号先定下来：面板选「固定」就用那个值，选「跟原文」就按词高走
      var want = (cfg.mode === 'fixed' && cfg.fs > 0)
        ? Math.max(6, Math.round(cfg.fs * fy))
        : hCss * 0.84;
      // 固定字号时字可能比词框还高：盒子得跟着长，否则文字被切掉
      if (cfg.mode === 'fixed' && cfg.fs > 0) {
        hCss = Math.max(hCss, Math.round(want * 1.3));
      }
      var padB = Math.round(hCss * 0.22);
      var minW = Math.round(snap2(it.w) * fx);
      var cls = showSrc ? 'ln src' : 'ln';
      var txt = showSrc ? (it.src || it.zh) : it.zh;
      // 这一个词条逐项都没变：DOM 原地不动（不重排、不重绘）
      var sk = [leftCss, topCss, hCss, padB, minW, cls, txt].join('~');
      if (d._sk === sk) return;
      d._sk = sk;
      if (d.className !== cls) d.className = cls;
      d.style.left = leftCss + 'px';
      d.style.top = topCss + 'px';
      d.style.height = hCss + 'px';
      d.style.paddingBottom = padB + 'px';
      d.style.lineHeight = (hCss - padB) + 'px';
      d.style.minWidth = minW + 'px';
      d.style.maxWidth = Math.max(24, Math.round(innerWidth - leftCss - 2)) + 'px';
      if (d.textContent !== txt) d.textContent = txt;
      d.title = it.lineText || it.src || '';
      fitFont(d, want);
    });
    // 多出来的旧气泡删掉
    for (var k = items.length; k < pool.length; k++) pool[k].remove();

    // 记下这一帧的气泡矩形（物理像素），下一轮算「画面变没变」时只跳过这几块。
    // 整窗跳过是不行的：浮层本来就盖着选区，那样等于什么都不看。
    paintedRects = items.map(function (it) {
      var hPhys = Math.max(snap2(it.h), Math.round(hCssOf(it) / (fy || 1)));
      return [
        R.x + snap2(it.x) - 4,
        R.y + snap2(it.y) - 4,
        snap2(it.w) + 8,
        hPhys + 8
      ];
    });

    dlog('paint 词条=' + items.length + ' 行=' + lines.length +
      ' view=' + Math.round(innerWidth) + 'x' + Math.round(innerHeight) +
      ' fx=' + fx.toFixed(3) + ' fy=' + fy.toFixed(3) +
      ' R=' + R.x + ',' + R.y + ' ' + R.w + 'x' + R.h);
    tip('取词中' + (p.title ? '：' + trunc(p.title, 16) : ''), 'ok');
  }


  function paintEmpty(p, msg) {
    msg = msg || '这块地方没读到英文';
    if (paintedKey === 'empty:' + msg) return;
    paintedKey = 'empty:' + msg;
    styleChrome();
    while (stage.firstChild) stage.removeChild(stage.firstChild);
    var d = document.createElement('div');
    d.className = 'empty';
    d.style.left = '16px';
    d.style.top = '16px';
    d.textContent = msg;
    stage.appendChild(d);
    tip(msg, 'off');
  }

  // 「设置变了没」「窗口区域变了没」：变了就算画面没动也得重画一次
  // 气泡在物理像素上的高度（固定字号时盒子会比词框高，别漏掉那截）
  function hCssOf(it) {
    var hCss = Math.max(8, Math.round(snap2(it.h) * fy));
    if (cfg.mode === 'fixed' && cfg.fs > 0) {
      var want = Math.max(6, Math.round(cfg.fs * fy));
      hCss = Math.max(hCss, Math.round(want * 1.3));
    }
    return hCss;
  }

  function cfgSig() {
    return (cfg.mode || 'auto') + '|' + (cfg.fs || 0) + '|' + (showSrc ? 1 : 0);
  }

  function rectKey() {
    var R = rect || {};
    return R.x + ',' + R.y + ',' + R.w + ',' + R.h;
  }

  // 坐标对到 2px 网格：OCR 每轮的 1px 抖动不该让气泡跟着动
  function snap2(v) {
    return Math.round(v / 2) * 2;
  }

  function trunc(s, n) {
    s = String(s || '');
    return s.length > n ? s.slice(0, n - 1) + '…' : s;
  }

  // ---------- 轮询 ----------

  function tick() {
    if (busy) return;
    busy = true;
    loadCfg().then(syncRect).then(loadDict).then(function () {
      // force：手上还什么都没有的时候（刚打开浮层），别让内核用「跟上一轮一样」把它挡掉
      return api('screen_probe', { lang: 'en-US', mask: paintedRects, force: !paintedKey });
    }).then(function (p) {
      if (p && p.ok) {
        lastProbe = p;
        // same = 内核比对过，这块画面跟上一轮一模一样：保留现在画的，一个字节都不动。
        // 这是静止时不闪的关键：不藏浮层、不重画。
        var keep = !!p.same && !!paintedKey &&
          cfgSig() === lastCfgSig && rectKey() === lastRectKey;
        if (!keep) render(p);
      } else {
        dlog('probe 返回异常 ' + JSON.stringify(p).slice(0, 200));
      }
    }).catch(function (e) {
      var msg = String(e && e.message ? e.message : e);
      if (msg.indexOf('可读') >= 0) tip('没对准窗口', 'off');
      else {
        tip('读不动了', 'err');
        dlog('probe 失败 ' + msg);
      }
    }).then(function () {
      busy = false;
      // 画面没变的那一轮只要几毫秒，所以可以问得勤：改一个字也能马上认出来
      timer = setTimeout(tick, 120);
    });
  }

  // ---------- 交互 ----------
  // 浮层是纯展示（窗口本身鼠标穿透），开关都在面板里：没有按钮要绑。

  // 设置来自面板：字号模式、固定字号、要不要看原文
  var cfg = {};
  function loadCfg() {
    return api('screen_cfg', {}).then(function (c) {
      cfg = c || {};
      showSrc = !!cfg.showSrc;
    }).catch(function () { /* 读不到就按默认跑 */ });
  }

  // 窗口被外部改了尺寸（或跨屏换了缩放）时，比例要重新量一次
  var rzTimer = 0;
  window.addEventListener('resize', function () {
    clearTimeout(rzTimer);
    rzTimer = setTimeout(calibrate, 200);
  });

  window.addEventListener('message', function (e) {
    var d = e.data;
    if (!d || d.type !== 'dali:theme') return;
    document.documentElement.dataset.theme = d.theme || 'dark';
  });

  // 浮层必须「不入镜」：否则下一次截屏拍到的就是自己画的中文，
  // 原文被盖住、OCR 越读越少，画面会一直抖。
  function hideFromCapture() {
    api('win_no_capture', { label: LABEL, on: true }).then(function () {
      dlog('no_capture 已开启');
    }).catch(function (e) {
      dlog('no_capture 失败 ' + e);
    });
  }

  // 窗口刚建出来时先问一次真实矩形，量好比例再开始画
  function boot() {
    return api('win_info', { label: LABEL }).then(function (r) {
      if (r && r.w > 0) winRect = { x: r.x, y: r.y, w: r.w, h: r.h };
      return syncRect();
    }).then(function () {
      calibrate();
    }).catch(function (e) {
      dlog('win_info 失败 ' + e);
      ready = true;
    });
  }

  tip('启动中');
  styleChrome();
  hideFromCapture();
  loadCfg().then(boot).then(function () { tick(); });
})();
