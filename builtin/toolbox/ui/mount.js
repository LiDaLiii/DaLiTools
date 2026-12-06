/* 工具箱 · 同页挂载适配器（M-541）
 *
 * 照 builtin/tidy/ui/mount.js 那套：把本模块的 index.html 原样搬进外壳给的空位
 * （Shadow DOM），不再开独立网页。界面、样式、脚本行为都还是原来那份。
 *
 * 入口协议（docs/MODULE.md）：window.DaliMounts['<模块 id>'] = { mount(ctx), unmount() }
 *   ctx.host    外壳给的空位元素（影子宿主）
 *   ctx.root    ShadowRoot（open），界面往这里画
 *   ctx.module  内核给的模块信息
 *
 * 跟 tidy 那份的两处差别（工具箱原本是 type="module" 的三个脚本）：
 *   1. `export {}` 这种模块尾注要摘掉，不然塞进函数里语法错；
 *   2. 脚本里的 `import('./vendor/xxx.js')` 会按外壳页的地址解析（404），要改成模块绝对地址。
 * 子窗（取词浮层 / 框选层）不受影响：它们仍然是独立原生窗口，由内核按 manifest 的 windows 开。
 */
(function () {
  'use strict';

  var MOD = 'toolbox';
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

  /* 影子树里没有 html / body：把这两个选择器改写到宿主和 .mod-body 上 */
  function scopeCss(css) {
    return String(css || '')
      .replace(/html\s*,\s*body/gi, ':host, .mod-body')
      .replace(/\bhtml\b/gi, ':host')
      .replace(/\bbody\b/gi, '.mod-body');
  }

  /* 模块脚本 → 能塞进函数的普通脚本：摘掉 export、把相对 import 改成绝对地址 */
  function prepareCode(code) {
    return String(code || '')
      .replace(/^\s*export\s*\{[^}]*\}\s*;?\s*$/gm, '')
      .replace(/^\s*export\s+default\s+/gm, 'void ')
      .replace(/(\bimport\s*\(\s*)(['"])\.\//g, function (m, p, q) { return p + q + BASE; });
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
      (new Function('document', 'window', 'self', prepareCode(code))).call(window, doc, window, window);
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

    return fetchText(BASE + 'index.html?v=' + Date.now()).then(function (html) {
      var parsed = new DOMParser().parseFromString(html, 'text/html');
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
        // M-548：--shell-top 不写内联，直接继承外壳 :root 上那一份，切形态时同一帧生效。
        bodyRoot.style.setProperty('--shell-nav-h', navH + 'px');
        bodyRoot.classList.add('inframe');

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
  }

  window.DaliMounts = window.DaliMounts || {};
  window.DaliMounts[MOD] = { mount: mount, unmount: unmount };
})();
