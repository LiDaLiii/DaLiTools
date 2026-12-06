// 常驻功能 · 剪贴板历史（M-339 文本 / M-346 图片；M-349 从工具箱搬进常驻功能模块）
// 后台监听在 Rust 端（src-tauri/src/clipboard.rs）：任何程序复制文本或截图就记一条。
// 这里只管显示：列表 + 搜索；点一条写回剪贴板；置顶收藏；单条删 / 清空。
// 数据存 %LOCALAPPDATA%\\<app>\\clipboard\\history.json（命令 clip_*），
// 图片另存 clipboard\\images\\<id>.png，缩略图走 clip_get_asset 转 base64。
// 页面可见时每 2 秒拉一次（不搞事件推送，量级小，轮询够用也不抢焦点）。

const $ = (id) => document.getElementById(id);

async function call(cmd, args) {
  const r = await fetch('/__dali/api', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cmd: cmd, args: args || {} }),
  });
  const j = await r.json();
  if (!j.ok) throw new Error(j.error || 'failed');
  return j.data;
}

const S = {
  items: [],
  q: '',
  visible: false,
  timer: 0,
  assets: {}, // id → data:image/png;base64,...（缩略图缓存，拉过一次就不重复拉）
};

let toastTimer = 0;
function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('is-on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('is-on'), 1800);
}
function esc(s) {
  return s.replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function when(ms) {
  const d = new Date(ms);
  const two = (n) => String(n).padStart(2, '0');
  const sameDay = new Date().toDateString() === d.toDateString();
  const hm = `${two(d.getHours())}:${two(d.getMinutes())}`;
  return sameDay ? hm : `${two(d.getMonth() + 1)}-${two(d.getDate())} ${hm}`;
}

// 搜索命中高亮：把预览文本节点里命中的词包上 <mark class="mhit">（M-347 的做法，
// 原来挂 window 共用记事录的 hlHits；搬进常驻功能后自带一份，不再依赖 notes.js）
function hlHits(root, q) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: function (n) {
      if (!n.nodeValue || n.nodeValue.toLowerCase().indexOf(q) < 0) return NodeFilter.FILTER_REJECT;
      const p = n.parentElement;
      if (p && p.closest('pre')) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  nodes.forEach(function (n) {
    const s = n.nodeValue;
    const low = s.toLowerCase();
    const frag = document.createDocumentFragment();
    let i = 0;
    for (;;) {
      const j = low.indexOf(q, i);
      if (j < 0) { frag.appendChild(document.createTextNode(s.slice(i))); break; }
      if (j > i) frag.appendChild(document.createTextNode(s.slice(i, j)));
      const mark = document.createElement('mark');
      mark.className = 'mhit';
      mark.textContent = s.slice(j, j + q.length);
      frag.appendChild(mark);
      i = j + q.length;
    }
    n.parentNode.replaceChild(frag, n);
  });
}

async function refresh() {
  try {
    const data = await call('clip_list', { q: S.q });
    S.items = data.items || [];
    paint();
  } catch (e) {
    if (S.visible) toast('读历史失败：' + e.message);
  }
}

function paint() {
  const box = $('clist'), empty = $('cempty');
  const n = S.items.length;
  box.hidden = n === 0;
  empty.hidden = n > 0;
  $('ccount').textContent = n ? n + ' 条' : '';
  // 缓存里已经不在列表的（删了/清了）顺手清掉
  const alive = new Set(S.items.map((it) => it.id));
  for (const k of Object.keys(S.assets)) {
    if (!alive.has(k)) delete S.assets[k];
  }
  box.innerHTML = S.items.map((it) => {
    const img = it.kind === 'image';
    let prev;
    if (img) {
      const src = S.assets[it.id];
      prev = '<div class="cprev cprev-img">' +
        `<img class="cthumb" ${src ? 'src="' + src + '"' : 'data-asset="' + it.id + '"'} alt="">` +
        '</div>';
    } else {
      prev = `<div class="cprev">${esc(it.text.replace(/\s+/g, ' ').slice(0, 200))}</div>`;
    }
    const dim = img && it.w ? `${it.w}×${it.h}` : '';
    return `<div class="citem${it.pin ? ' is-pinned' : ''}" data-id="${it.id}" title="点击复制">` +
      prev +
      `<div class="cmeta">` +
      `<span class="ctime">${esc(when(it.time))}</span>` +
      (dim ? `<span class="capp">${esc(dim)}</span>` : '') +
      `<span class="capp">${esc(it.app || '')}</span>` +
      `<span class="cspacer"></span>` +
      `<button class="mic${it.pin ? ' is-on' : ''}" data-act="pin" data-id="${it.id}" type="button" title="${it.pin ? '取消置顶' : '置顶收藏'}">★</button>` +
      `<button class="mic" data-act="del" data-id="${it.id}" type="button" title="删除">×</button>` +
      `</div></div>`;
  }).join('');
  // 搜索命中高亮：把预览文本里的命中词包上 <mark class="mhit">
  const q = S.q.trim().toLowerCase();
  if (q) hlHits(box, q);
  loadAssets();
}

// 给图片条目拉缩略图（base64）。一条拉一次，之后走缓存。
async function loadAssets() {
  const need = S.items.filter((it) => it.kind === 'image' && !S.assets[it.id]);
  for (const it of need) {
    try {
      const a = await call('clip_get_asset', { id: it.id });
      const url = 'data:' + a.mime + ';base64,' + a.data;
      S.assets[it.id] = url;
      const img = document.querySelector(`.cthumb[data-asset="${it.id}"]`);
      if (img) img.src = url;
    } catch (e) {
      // 图片文件不在了：占位灰块，别刷错误
      const img = document.querySelector(`.cthumb[data-asset="${it.id}"]`);
      if (img) { img.removeAttribute('data-asset'); img.alt = '图片丢失'; }
    }
  }
}

/* ── 事件 ─────────────────────────────────── */

$('clist').addEventListener('click', async (ev) => {
  const btn = ev.target.closest('button[data-act]');
  const row = ev.target.closest('.citem');
  if (!row && !btn) return;
  const id = (btn || row).dataset.id;
  try {
    if (btn && btn.dataset.act === 'pin') {
      const it = S.items.find((x) => x.id === id);
      await call('clip_pin', { id, on: !(it && it.pin) });
      await refresh();
      return;
    }
    if (btn && btn.dataset.act === 'del') {
      await call('clip_del', { id });
      await refresh();
      return;
    }
    await call('clip_copy', { id });
    toast('已复制，直接 Ctrl+V 粘贴');
    await refresh();
  } catch (e) {
    toast(e.message);
  }
});

$('csearch').addEventListener('input', function () {
  S.q = this.value;
  refresh();
});

$('cclear').addEventListener('click', async function () {
  var ok = await DSHDialog.show({
    title: '清空剪贴板历史',
    text: '会把全部剪贴板记录都删掉，包括置顶的那几条。删了拿不回来。',
    ok: '清空',
    danger: true
  });
  if (!ok) return;
  try {
    await call('clip_clear', {});
    await refresh();
    toast('已清空');
  } catch (e) {
    toast(e.message);
  }
});

// 页面可见才轮询：切走这一页（IntersectionObserver）或整个窗藏了（visibilitychange）都停表
let viewOn = false;
function setVisible() {
  const on = viewOn && document.visibilityState === 'visible';
  S.visible = on;
  clearInterval(S.timer);
  if (on) {
    refresh();
    S.timer = setInterval(refresh, 2000);
  }
}

new IntersectionObserver(function (entries) {
  viewOn = entries[0].isIntersecting;
  setVisible();
}, { threshold: 0.05 }).observe($('viewClip'));

document.addEventListener('visibilitychange', setVisible);
