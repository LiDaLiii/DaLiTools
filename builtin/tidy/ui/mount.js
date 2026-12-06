/* 常驻功能 · 同页挂载适配器（M-537）
 *
 * 把本模块原来的 index.html 原样搬进外壳给的那块空位（Shadow DOM），不再开独立网页。
 * 界面、样式、脚本行为都还是原来那份，只是换了「怎么装进来」。
 *
 * 入口协议（docs/MODULE.md）：window.DaliMounts['<模块 id>'] = { mount(ctx), unmount() }
 *   ctx.host    外壳给的空位元素（影子宿主）
 *   ctx.root    ShadowRoot（open），界面往这里画
 *   ctx.module  内核给的模块信息
 *
 * 做法：取本模块自己的 index.html → 样式表取成文本、改写 body/html 选择器后塞进影子树
 *       → 正文节点搬进去 → 依次执行它自己的脚本，脚本里的 document 指向影子树。
 * 模块的业务代码一行不用改。
 */
(function () {
  'use strict';

  var MOD = 'tidy';
  var BASE = '/modules/' + MOD + '/ui/';

  function abs(url) {
    if (!url) return url;
    if (/^[a-z]+:/i.test(url) || url.charAt(0) === '/') return url;
    return BASE + url.replace(/^\.\//, '');
  }

  function fetchText(url) {
    return fetch(url, { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error(url + ' → HTTP ' + r.status);
      return r.text();
    });
  }

  /* M-557 / M-559：开关的 HTML 里不写死初值，真值在插进文档之前问回来写上，
   * 首帧就是对的——否则「HTML 关、后端开」会让圆钮挂在 180ms 的过渡上自己滑一下。
   * 三页的开关一次并行问齐（合并窗口 / 剪贴板 / 老板键），拿到再插；
   * 超过 500ms 没回来才退回未知态（data-unknown：压暗、点不动），不拖住挂载。 */
  function post(cmd) {
    return fetch('/__dali/api', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cmd: cmd, args: {} })
    }).then(function (r) { return r.json(); }).then(function (j) {
      return (j && j.ok && j.data) ? j.data : null;
    }).catch(function () { return null; });
  }

  function fetchStates() {
    var req = Promise.all([post('tidy_state'), post('clip_state'), post('boss_get')]).then(function (d) {
      return {
        tidy: d[0] ? d[0].enabled === true : null,
        clip: d[1] ? d[1].enabled === true : null,
        boss: d[2] ? d[2].enabled !== false : null
      };
    });
    return Promise.race([req, new Promise(function (ok) {
      setTimeout(function () { ok({ tidy: null, clip: null, boss: null }); }, 500);
    })]);
  }

  var STATE_IDS = {
    tidy: ['swTidy', 'swTidyPage'],
    clip: ['swClip', 'swClipPage'],
    boss: ['swBoss', 'swBossPage']
  };

  /* 把真值写进解析出来的文档：拿到的写 data-on（插入即正确），没拿到的挂未知态 */
  function applyStates(parsed, st) {
    Object.keys(STATE_IDS).forEach(function (k) {
      STATE_IDS[k].forEach(function (id) {
        var n = parsed.getElementById(id);
        if (!n) return;
        if (st[k] === null) n.setAttribute('data-unknown', '');
        else n.setAttribute('data-on', st[k] ? 'true' : 'false');
      });
    });
  }

  /* 影子树里没有 html / body：把这两个选择器改写到宿主和 .mod-body 上 */
  function scopeCss(css) {
    return String(css || '')
      .replace(/html\s*,\s*body/gi, ':host, .mod-body')
      .replace(/\bhtml\b/gi, ':host')
      .replace(/\bbody\b/gi, '.mod-body');
  }

  /* 给模块脚本用的 document：查询落到影子树，其余（建节点、事件、可见性）走真文档 */
  function makeDoc(root, bodyRoot, realDoc) {
    var api = {
      get body() { return bodyRoot; },
      get documentElement() { return bodyRoot; },
      get head() { return root; },
      get readyState() { return 'complete'; },
      get visibilityState() { return realDoc.visibilityState; },
      get hidden() { return realDoc.hidden; },
      getElementById: function (id) { return root.getElementById(id); },
      querySelector: function (sel) { return root.querySelector(sel); },
      querySelectorAll: function (sel) { return root.querySelectorAll(sel); }
    };
    return new Proxy(api, {
      get: function (t, k) {
        if (k in t) return t[k];
        var v = realDoc[k];
        return typeof v === 'function' ? v.bind(realDoc) : v;
      },
      set: function (t, k, v) { try { realDoc[k] = v; } catch (e) {} return true; }
    });
  }

  function runCode(code, name, doc) {
    try {
      (new Function('document', 'window', 'self', code)).call(window, doc, window, window);
    } catch (e) {
      console.error('[mount] 模块脚本出错：' + name, e);
    }
  }

  function shellNavForm() {
    try { return document.body.getAttribute('data-nav') === 'top' ? 'top' : 'side'; } catch (e) { return 'side'; }
  }

  /* 外壳顶栏高度：同页之后直接量，不用再发消息问 */
  function shellNavHeight() {
    try {
      var top = document.querySelector('.top');
      var h = top ? top.getBoundingClientRect().height : 0;
      return Math.round(h * 100) / 100;
    } catch (e) { return 0; }
  }

  var current = null;

  function buildBody(root, parsed) {
    var bodyRoot = document.createElement('div');
    bodyRoot.className = 'mod-body';
    if (parsed.body.className) {
      parsed.body.className.split(/\s+/).filter(Boolean).forEach(function (c) { bodyRoot.classList.add(c); });
    }
    if (parsed.body.style && parsed.body.style.cssText) bodyRoot.style.cssText += parsed.body.style.cssText;
    root.appendChild(bodyRoot);
    Array.prototype.forEach.call(parsed.body.childNodes, function (node) {
      if (node.nodeType === 1 && node.tagName === 'SCRIPT') return;
      bodyRoot.appendChild(document.importNode(node, true));
    });
    return bodyRoot;
  }

  function mount(ctx) {
    var root = ctx.root;
    var host = ctx.host;
    host.style.display = 'block';

    return Promise.all([fetchText(BASE + 'index.html?v=' + Date.now()), fetchStates()]).then(function (got) {
      var parsed = new DOMParser().parseFromString(got[0], 'text/html');
      applyStates(parsed, got[1]);
      // 模块脚本（tidy.js）要在插完之后自己 paint 一次，把这三份真值交给它，免得它再按默认值算一遍
      window.__daliTidyStates = got[1];
      var links = Array.prototype.slice.call(parsed.querySelectorAll('link[rel="stylesheet"]'))
        .map(function (l) { return l.getAttribute('href') || ''; })
        .filter(function (h) { return h && !/tokens\.css/.test(h); });
      return Promise.all(links.map(function (href) {
        return fetchText(abs(href)).catch(function () { return ''; });
      })).then(function (sheets) {
        var styleText = sheets.map(scopeCss).join('\n') + '\n';
        Array.prototype.forEach.call(parsed.querySelectorAll('style'), function (st) {
          styleText += scopeCss(st.textContent) + '\n';
        });
        // 宿主的一层底：字体、底色、撑满高度，对应 iframe 里 body 的作用
        styleText +=
          ':host{display:block;height:100%;overflow:hidden;background:var(--bg-base);color:var(--text);' +
          'font-family:var(--font);font-size:var(--fs-14);line-height:var(--lh);}\n' +
          '.mod-body{position:relative;height:100%;overflow:hidden;}\n';
        var styleEl = document.createElement('style');
        styleEl.textContent = styleText;
        root.appendChild(styleEl);

        var bodyRoot = buildBody(root, parsed);
        // 跟 iframe 里一样的上下文：外壳形态、顶栏高度、body 上的标记
        // M-548：data-shell-ready + --shell-top 是让位的统一口径（design/components.css「顶栏模式让位」），
        // 在跑模块脚本之前就落好，首帧就不会闪；--shell-nav-h 留着给还在读老变量的模块。
        var navH = shellNavHeight();
        var navNow = shellNavForm();
        bodyRoot.setAttribute('data-shell-nav', navNow);
        bodyRoot.setAttribute('data-shell-ready', '');
        // M-548：--shell-top 故意不写内联——同页模块要直接继承外壳 :root 上的那一份，
        // 这样切形态时和外壳同一帧生效；写内联反而会挡住继承、多等一次 postMessage。
        bodyRoot.style.setProperty('--shell-nav-h', navH + 'px');
        bodyRoot.classList.add('inframe'); // iframe 里由模块自己加，同页后由这里补上（标题行照旧不画）

        var doc = makeDoc(root, bodyRoot, document);
        var scripts = Array.prototype.slice.call(parsed.querySelectorAll('script'));
        return scripts.reduce(function (chain, s) {
          return chain.then(function () {
            var src = s.getAttribute('src');
            if (src) {
              var url = abs(src).split('?')[0];
              return fetchText(url + '?v=' + Date.now()).then(function (code) {
                runCode(code, url, doc);
              }).catch(function (e) {
                console.warn('[mount] 脚本没取到，跳过：' + src, e);
              });
            }
            var inline = s.textContent;
            if (inline && inline.trim()) runCode(inline, '(inline)', doc);
          });
        }, Promise.resolve());
      });
    }).then(function () {
      current = { host: host, root: root };
    });
  }

  function unmount() {
    // M-548：这个模块里的 design/shellnav.js 把监听器挂在外壳 window 上，
    // 拆掉前得摘下来，否则后面每次形态广播都会往已经拆掉的影子树写属性
    try { if (window.__daliShellNavOff) window.__daliShellNavOff(); } catch (e) {}
    current = null;
    clearInterval(fwBeat); fwBeat = 0; fwSeq = 0;
  }

  // M-543：跟外壳要「全窗层」——身份由外壳按「现在挂的是谁」判定，这里不报 id，冒充不了别人。
  // 占着全窗时外壳要心跳，这里跟着页面自身节奏补；模块卡死外壳会自己收回。
  var fwBeat = 0, fwSeq = 0;
  function fullWin(on) {
    var api = window.DaliShell;
    if (!api || typeof api.fullWin !== 'function') return false;
    clearInterval(fwBeat); fwBeat = 0;
    var ok = api.fullWin(!!on);
    if (on && ok) fwBeat = setInterval(function () { api.fullWinBeat(fwSeq); }, 3000);
    return ok;
  }
  // 外壳退出时会回调这里（模块自己退出、Esc、切模块、防呆超时都走这条）：把心跳表停掉
  function onFullWindow(on, reason, seq) {
    if (on) { fwSeq = seq || 0; return; }
    fwSeq = 0;
    clearInterval(fwBeat); fwBeat = 0;
  }

  window.DaliMounts = window.DaliMounts || {};
  window.DaliMounts[MOD] = { mount: mount, unmount: unmount, fullWin: fullWin, onFullWindow: onFullWindow };
})();
