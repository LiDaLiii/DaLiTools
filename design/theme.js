/* 模块主题：外壳加载 iframe 后会发 {type:'dali:theme', theme:'light'|'dark'}。
   没收到之前先按 localStorage 的 dali:theme（light / dark / system）落地，
   system 时跟随系统深浅；收到外壳的消息、或系统深浅变了，实时改 data-theme。
   用法：<script src="/design/theme.js"></script> 放在 <head> 里，越早越好。 */
(function () {
  'use strict';
  var root = document.documentElement;

  function real(mode) {
    if (mode === 'light' || mode === 'dark') return mode;
    try {
      return matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
    } catch (e) { return 'dark'; }
  }
  function apply(mode) { root.dataset.theme = real(mode); }
  function saved() {
    try { return localStorage.getItem('dali:theme') || 'system'; } catch (e) { return 'system'; }
  }

  apply(saved());

  /* 强调色：模块页面单独打开也要跟着用户的色号走（外壳里由外壳注入，这里是兜底） */
  if (!document.querySelector('script[src$="/design/accent.js"]')) {
    var sc = document.createElement('script');
    sc.src = '/design/accent.js';
    document.head.appendChild(sc);
  }

  window.addEventListener('message', function (e) {
    if (e.data && e.data.type === 'dali:theme') apply(e.data.theme);
  });

  try {
    matchMedia('(prefers-color-scheme: light)').addEventListener('change', function () {
      if (saved() === 'system') apply('system');
    });
  } catch (e) {}
})();
