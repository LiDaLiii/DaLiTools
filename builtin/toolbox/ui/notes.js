// 工具箱 · 记事录（M-299，照 Memos 的做法重做）
// 一句话输入 → 时间线；#标签；全文搜索；置顶 / 归档 / 编辑历史 / 回收站；
// Markdown 渲染；粘贴图片进 assets/。
//
// 数据是内核数据目录 memos/ 下一条一个 .md 文件（命令 memos_*），
// 界面拿到全量备忘后在内存里搜——个人量级足够快，也不用引数据库。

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
  memos: [],
  trash: [],
  view: 'live',      // live | archived | trash | todo
  q: '',
  tag: '',
  range: null,       // {a:'YYYY-MM-DD', b:'YYYY-MM-DD'}（含两端，M-300）
  calMonth: null,    // 日历面板当前显示的月份
  calDrag: null,     // 正在拖选的临时范围
  pending: [],       // 新备忘里还没上传的图
  assets: new Map(), // rel -> data url
  openHist: {},      // id -> true（历史展开着）
  busy: false,
  trashCleaned: false, // 本次会话清没清过回收站（30 天自动清理）
};

// ---------- 小工具 ----------

function pad(n) { return String(n).padStart(2, '0'); }

function stamp(d) {
  d = d || new Date();
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
    '-' + pad(d.getHours()) + pad(d.getMinutes());
}

function fmtTime(sec) {
  if (!sec) return '';
  const d = new Date(sec * 1000);
  const now = new Date();
  const head = d.getFullYear() === now.getFullYear() ? '' : d.getFullYear() + '-';
  return head + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' +
    pad(d.getHours()) + ':' + pad(d.getMinutes());
}

function dayKey(d) {
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}

function keyDate(k) {
  const p = k.split('-').map(Number);
  return new Date(p[0], p[1] - 1, p[2]);
}

function normRange(r) {
  if (!r) return null;
  return r.a <= r.b ? { a: r.a, b: r.b } : { a: r.b, b: r.a };
}

// 按创建时间落在本地区间里（含两端，右端取第二天零点，避开时区/夏令时换算）
function inRange(m) {
  const r = normRange(S.range);
  if (!r || !m.created) return true;
  const t = m.created * 1000;
  const lo = keyDate(r.a).getTime();
  const d = keyDate(r.b);
  const hi = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
  return t >= lo && t < hi;
}

function rangeLabel(r) {
  const n = normRange(r);
  if (!n) return '点一天，或拖出一段日期';
  return n.a === n.b ? n.a + ' 这一天' : n.a.slice(5) + ' ~ ' + n.b.slice(5);
}

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

let toastTimer = 0;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('is-on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { t.classList.remove('is-on'); }, 2600);
}

function fileToB64(file) {
  return new Promise(function (res, rej) {
    const fr = new FileReader();
    fr.onload = function () {
      const s = String(fr.result || '');
      res(s.slice(s.indexOf(',') + 1));
    };
    fr.onerror = function () { rej(new Error('读图片失败')); };
    fr.readAsDataURL(file);
  });
}

function imgFiles(ev) {
  const out = [];
  const dt = ev.clipboardData;
  if (!dt) return out;
  for (let i = 0; i < dt.items.length; i++) {
    const it = dt.items[i];
    if (it.kind === 'file' && /^image\//.test(it.type)) {
      const f = it.getAsFile();
      if (f) out.push(f);
    }
  }
  return out;
}

function insertAt(ta, txt) {
  const s = ta.selectionStart || 0;
  const e = ta.selectionEnd || 0;
  ta.value = ta.value.slice(0, s) + txt + ta.value.slice(e);
  const pos = s + txt.length;
  ta.selectionStart = pos;
  ta.selectionEnd = pos;
  ta.dispatchEvent(new Event('input', { bubbles: false }));
}

// ---------- 输入增强（M-303）：# 标签提示 + 输入框高亮 + 「/」功能菜单 ----------

function allTags() {
  const counts = new Map();
  S.memos.forEach(function (m) {
    (m.tags || []).forEach(function (t) { counts.set(t, (counts.get(t) || 0) + 1); });
  });
  return Array.from(counts.keys()).sort();
}

// 光标的屏幕坐标：拿一个隐藏镜像 div 把「光标前的文字」排版一遍量出来
function caretXY(ta) {
  const st = getComputedStyle(ta);
  const div = document.createElement('div');
  div.style.position = 'absolute';
  div.style.visibility = 'hidden';
  div.style.whiteSpace = 'pre-wrap';
  div.style.wordBreak = 'normal';
  div.style.overflowWrap = 'break-word';
  div.style.width = ta.clientWidth + 'px';
  div.style.font = st.font;
  div.style.padding = st.padding;
  div.style.border = '0';
  div.textContent = ta.value.slice(0, ta.selectionStart || 0);
  const cur = document.createElement('span');
  cur.textContent = '\u200b';
  div.appendChild(cur);
  document.body.appendChild(div);
  const r = ta.getBoundingClientRect();
  const lh = parseFloat(st.lineHeight) || 20;
  const out = {
    x: r.left + (ta.clientLeft || 0) + cur.offsetLeft - ta.scrollLeft,
    y: r.top + (ta.clientTop || 0) + cur.offsetTop + lh - ta.scrollTop,
  };
  div.remove();
  return out;
}

// 「/」与 # 的候选弹层（复用卡片菜单的样式与交互习惯：↑↓ 选、回车确认、Esc 关）
let popEl = null, popItems = null, popSel = 0, popTa = null, popFrom = 0, popTo = 0;

function closePop() {
  if (popEl) { popEl.remove(); popEl = null; popItems = null; popTa = null; }
}

document.addEventListener('mousedown', function (ev) {
  if (popEl && !(ev.target instanceof Element && popEl.contains(ev.target))) closePop();
});

function paintPop() {
  if (!popEl) return;
  const btns = popEl.querySelectorAll('button');
  btns.forEach(function (b, i) { b.classList.toggle('is-sel', i === popSel); });
}

function openPop(ta, items, trig) {
  closePop();
  if (!items.length) return;
  const menu = document.createElement('div');
  menu.className = 'mpop';
  items.forEach(function (it) {
    const b = document.createElement('button');
    b.type = 'button';
    b.innerHTML = it.html || esc(it.label);
    b.addEventListener('click', function () { pickPop(popItems.indexOf(it)); });
    menu.appendChild(b);
  });
  document.body.appendChild(menu);
  const c = caretXY(ta);
  let x = Math.min(c.x, window.innerWidth - menu.offsetWidth - 8);
  let y = c.y + 4;
  if (y + menu.offsetHeight > window.innerHeight - 8) y = c.y - menu.offsetHeight - 6;
  menu.style.left = Math.max(8, x) + 'px';
  menu.style.top = Math.max(8, y) + 'px';
  popEl = menu;
  popItems = items;
  popSel = 0;
  popTa = ta;
  popFrom = trig.from;
  popTo = trig.to;
  paintPop();
}

function moveSel(d) {
  if (!popItems) return;
  popSel = (popSel + d + popItems.length) % popItems.length;
  paintPop();
}

function pickPop(i) {
  if (!popItems || i < 0 || i >= popItems.length) { closePop(); return; }
  const it = popItems[i];
  const ta = popTa;
  const from = popFrom;
  const to = popTo;
  closePop();
  if (it.slash) recordSlash(it.label);
  ta.focus();
  let insTxt = it.ins;
  if (it.needLine) {
    const before = ta.value.slice(0, from);
    const lineStart = before.lastIndexOf('\n') + 1;
    if (before.slice(lineStart).trim() !== '') insTxt = '\n' + insTxt;  // 行中有内容就另起一行
  }
  ta.setRangeText(insTxt, from, to, 'end');
  ta.dispatchEvent(new Event('input', { bubbles: false }));
  if (it.after) it.after();
}

// / 菜单项按最近使用排前：localStorage 记一个 label 列表，最新在最前
function slashMru() {
  try { return JSON.parse(localStorage.getItem('dali-notes-slash-mru') || '[]'); }
  catch (e) { return []; }
}
function recordSlash(label) {
  try {
    const m = slashMru().filter(function (l) { return l !== label; });
    m.unshift(label);
    localStorage.setItem('dali-notes-slash-mru', JSON.stringify(m.slice(0, 10)));
  } catch (e) {}
}
function slashItems() {
  const base = [
    // needLine：待办的 `- [ ]` 必须顶到行首才渲染成勾选框，插入前自动补换行
    { label: '待办清单', ins: '- [ ] ', slash: true, needLine: true },
    { label: '标签', ins: '#', slash: true },
    { label: '今天日期', ins: dayKey(new Date()) + ' ', slash: true },
  ];
  const mru = slashMru();
  const ix = function (l) { const i = mru.indexOf(l); return i < 0 ? 999 : i; };
  return base.slice().sort(function (a, b) {
    return ix(a.label) - ix(b.label);
  });
}

// 看光标前面是不是正在打「/…」或「#…」，是就弹候选
function detectPop(ta, isEdit) {
  const pos = ta.selectionStart || 0;
  const before = ta.value.slice(0, pos);
  const sl = /(?:^|\s)\/([^\s/]*)$/.exec(before);
  if (sl) {
    openPop(ta, slashItems(), { from: pos - sl[1].length - 1, to: pos });
    return;
  }
  const tg = /#([^\s#]*)$/.exec(before);
  if (tg) {
    const typed = tg[1].toLowerCase();
    const tags = allTags().filter(function (t) {
      return !typed || t.toLowerCase().indexOf(typed) >= 0;
    }).slice(0, 8);
    if (tags.length) {
      openPop(ta, tags.map(function (t) {
        return {
          label: '#' + t,
          ins: '#' + t + ' ',
          html: '<span class="mtag">#' + esc(t) + '</span>',
        };
      }), { from: pos - tg[1].length - 1, to: pos });
      return;
    }
  }
  closePop();
}

// 弹层开着时，键盘事件先给弹层
function popKeydown(ev) {
  if (!popEl || popTa !== ev.target) return false;
  if (ev.key === 'ArrowDown') { moveSel(1); ev.preventDefault(); return true; }
  if (ev.key === 'ArrowUp') { moveSel(-1); ev.preventDefault(); return true; }
  if (ev.key === 'Enter' || ev.key === 'Tab') { pickPop(popSel); ev.preventDefault(); return true; }
  if (ev.key === 'Escape') { closePop(); ev.preventDefault(); return true; }
  return false;
}

// 新建输入框的 # 标签高亮镜面（textarea 文字透明，颜色画在下面的镜面层）
function mhlSync() {
  const ta = $('mnew');
  const hl = $('mhl');
  if (!ta || !hl) return;
  let t = esc(ta.value).replace(/(^|[\s（(【「>])#([^\s#<，。！？]+)/g,
    function (m, pre, tag) { return pre + '<span class="mtag">#' + tag + '</span>'; });
  hl.innerHTML = (t || '\u200b') + '\n\u200b';
  hl.scrollTop = ta.scrollTop;    // 输入框内容超过可视高度时，镜面层跟着滚
}

// ---------- Markdown 渲染（够用就好：标题/列表/引用/代码/粗斜体/链接/图片/#标签） ----------

function inlineMd(s) {
  let t = esc(s);
  t = t.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, function (m, alt, src) {
    if (src.indexOf('assets/') === 0) {
      return '<img class="mimg" data-asset="' + src + '" alt="' + alt + '">';
    }
    if (/^https?:/i.test(src)) {
      return '<img class="mimg" src="' + src + '" alt="' + alt + '">';
    }
    return m;
  });
  t = t.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g,
    '<a href="$2" target="_blank" rel="noreferrer">$1</a>');
  t = t.replace(/`([^`]+)`/g, '<code>$1</code>');
  t = t.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
  t = t.replace(/~~([^~]+)~~/g, '<s>$1</s>');
  t = t.replace(/(^|[\s（(【「>])#([^\s#<，。！？]+)/g,
    function (m, pre, tag) { return pre + '<span class="mtag">#' + tag + '</span>'; });
  return t;
}

function md(src) {
  const lines = String(src || '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let buf = [];
  let taskNo = 0;                        // 全文第几个任务勾选框（写回时按序号定位）
  let i = 0;
  function flush() {
    if (buf.length) {
      out.push('<p>' + buf.map(inlineMd).join('<br>') + '</p>');
      buf = [];
    }
  }
  while (i < lines.length) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      flush();
      const code = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) { code.push(lines[i]); i++; }
      i++;
      out.push('<pre><code>' + esc(code.join('\n')) + '</code></pre>');
      continue;
    }
    if (/^\s*$/.test(line)) { flush(); i++; continue; }
    const h = /^(#{1,3})\s+(.*)$/.exec(line);
    if (h) {
      flush();
      const lv = h[1].length;
      out.push('<h' + lv + '>' + inlineMd(h[2]) + '</h' + lv + '>');
      i++;
      continue;
    }
    if (/^>\s?/.test(line)) {
      flush();
      const q = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        q.push(lines[i].replace(/^>\s?/, ''));
        i++;
      }
      out.push('<blockquote>' + q.map(inlineMd).join('<br>') + '</blockquote>');
      continue;
    }
    if (/^\s*[-*]\s+\[( |x|X)\]\s+/.test(line)) {
      flush();
      const items = [];
      while (i < lines.length && /^\s*[-*]\s+\[( |x|X)\]\s+/.test(lines[i])) {
        const done = /^\s*[-*]\s+\[[xX]\]/.test(lines[i]);
        const txt = lines[i].replace(/^\s*[-*]\s+\[( |x|X)\]\s+/, '');
        items.push('<label class="mtask' + (done ? ' is-done' : '') + '">' +
          '<input type="checkbox" data-tk="' + taskNo + '"' + (done ? ' checked' : '') + '>' +
          '<span class="mtask-txt">' + inlineMd(txt) + '</span></label>');
        taskNo++;
        i++;
      }
      out.push('<div class="mtasks">' + items.join('') + '</div>');
      continue;
    }
    if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
      flush();
      const ordered = /^\s*\d+\./.test(line);
      const items = [];
      while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) {
        items.push('<li>' + inlineMd(lines[i].replace(/^\s*([-*]|\d+\.)\s+/, '')) + '</li>');
        i++;
      }
      out.push((ordered ? '<ol>' : '<ul>') + items.join('') + (ordered ? '</ol>' : '</ul>'));
      continue;
    }
    if (/^\s*(---|\*\*\*)\s*$/.test(line)) { flush(); out.push('<hr>'); i++; continue; }
    // 表格：当前行是 |a|b|，下一行是 |---|---| 这样的分隔行
    if (/^\s*\|.*\|\s*$/.test(line) && i + 1 < lines.length &&
        lines[i + 1].indexOf('-') >= 0 && /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[i + 1])) {
      flush();
      const splitRow = function (r) {
        return r.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(function (c) { return c.trim(); });
      };
      const hd = splitRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) { rows.push(splitRow(lines[i])); i++; }
      const th = '<tr>' + hd.map(function (c) { return '<th>' + inlineMd(c) + '</th>'; }).join('') + '</tr>';
      const trs = rows.map(function (r) {
        return '<tr>' + hd.map(function (c, k) { return '<td>' + inlineMd(r[k] || '') + '</td>'; }).join('') + '</tr>';
      }).join('');
      out.push('<table><thead>' + th + '</thead><tbody>' + trs + '</tbody></table>');
      continue;
    }
    buf.push(line);
    i++;
  }
  flush();
  return out.join('');
}

async function loadAssets(root) {
  const imgs = root.querySelectorAll('img[data-asset]');
  for (let k = 0; k < imgs.length; k++) {
    const img = imgs[k];
    const rel = img.dataset.asset;
    try {
      let url = S.assets.get(rel);
      if (!url) {
        const d = await call('memos_get_asset', { rel: rel });
        url = 'data:' + d.mime + ';base64,' + d.b64;
        S.assets.set(rel, url);
      }
      img.src = url;
    } catch (e) {
      img.alt = '图片读不出来';
    }
  }
}

// ---------- 数据 ----------

// 回收站自动清理：删除超过 30 天的自动彻底删（含图片与历史）。
// 每次会话第一次 refresh 时清一遍；在回收站页里每次都清。
async function cleanTrash() {
  const t = await call('memos_trash');
  const cut = Math.floor(Date.now() / 1000) - 30 * 86400;
  const stale = (t.memos || []).filter(function (m) { return m.deleted && m.deleted < cut; });
  let n = 0;
  for (let i = 0; i < stale.length; i++) {
    try { await call('memos_purge', { id: stale[i].id }); n++; } catch (e) { /* 单条失败不挡别的 */ }
  }
  if (n) toast('回收站清掉了 ' + n + ' 条超过 30 天的');
  return n;
}

async function refresh() {
  if (S.busy) return;
  S.busy = true;
  try {
    const d = await call('memos_list');
    S.memos = d.memos || [];
    if (S.view === 'trash') {
      await cleanTrash();
      const t = await call('memos_trash');
      S.trash = t.memos || [];
    } else if (!S.trashCleaned) {
      S.trashCleaned = true;
      await cleanTrash();
    }
    paint();
  } catch (e) {
    toast('读不出来：' + e.message);
  } finally {
    S.busy = false;
  }
}

function visible() {
  let arr = S.memos.slice();
  if (S.view === 'live') arr = arr.filter(function (m) { return !m.archived; });
  if (S.view === 'archived') arr = arr.filter(function (m) { return m.archived; });
  if (S.tag) arr = arr.filter(function (m) { return (m.tags || []).indexOf(S.tag) >= 0; });
  if (S.range) arr = arr.filter(inRange);
  const q = S.q.trim().toLowerCase();
  if (q) {
    arr = arr.filter(function (m) {
      return m.text.toLowerCase().indexOf(q) >= 0 ||
        (m.tags || []).join(' ').toLowerCase().indexOf(q) >= 0;
    });
  }
  arr.sort(function (a, b) {
    return (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || b.created - a.created;
  });
  return arr;
}

// ---------- 绘制 ----------

function paintTags() {
  const bar = $('mtagbar');
  const counts = new Map();
  S.memos.forEach(function (m) {
    (m.tags || []).forEach(function (t) { counts.set(t, (counts.get(t) || 0) + 1); });
  });
  const tags = Array.from(counts.keys()).sort();
  bar.innerHTML = '';
  if (!tags.length) { bar.hidden = true; return; }
  bar.hidden = false;
  const all = document.createElement('button');
  all.type = 'button';
  all.className = 'mchip' + (S.tag === '' ? ' is-on' : '');
  all.textContent = '全部';
  all.addEventListener('click', function () { S.tag = ''; paint(); });
  bar.appendChild(all);
  tags.forEach(function (t) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'mchip' + (S.tag === t ? ' is-on' : '');
    b.textContent = '#' + t + ' ' + counts.get(t);
    b.addEventListener('click', function () {
      S.tag = S.tag === t ? '' : t;
      paint();
    });
    bar.appendChild(b);
  });
}

function head(timeSec, extraHtml) {
  const hd = document.createElement('div');
  hd.className = 'mcard-hd';
  hd.innerHTML = '<span class="mtime">' + fmtTime(timeSec) + '</span>' +
    '<span class="spacer"></span>' + (extraHtml || '');
  return hd;
}

function dotsHtml() {
  return '<button class="mic" data-act="copy" type="button" aria-label="复制整条" title="复制整条">' +
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"' +
    ' stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<rect x="9" y="9" width="12" height="12" rx="2"></rect>' +
    '<path d="M5 15V5a2 2 0 0 1 2-2h10"></path></svg></button>' +
    '<button class="mic" data-act="menu" type="button" aria-label="更多">⋯</button>';
}

async function copyText(s) {
  try { await navigator.clipboard.writeText(s); return; } catch (e) { /* 走兜底 */ }
  const ta = document.createElement('textarea');
  ta.value = s;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand('copy'); } catch (e2) { throw new Error('复制失败'); }
  ta.remove();
}

function memoCard(m) {
  const el = document.createElement('article');
  el.className = 'mcard' + (m.pinned ? ' is-pinned' : '') + (m.archived ? ' is-archived' : '');
  el.dataset.id = m.id;
  el.appendChild(head(m.created, dotsHtml()));

  const body = document.createElement('div');
  body.className = 'mbody';
  body.innerHTML = md(m.text);
  const q = S.q.trim().toLowerCase();
  if (q) hlHits(body, q);
  el.appendChild(body);
  loadAssets(body);

  if (S.openHist[m.id]) {
    const box = document.createElement('div');
    box.className = 'mhist';
    box.textContent = '读历史中…';
    el.appendChild(box);
    call('memos_history', { id: m.id }).then(function (d) {
      const vs = d.versions || [];
      box.innerHTML = '';
      if (!vs.length) { box.textContent = '还没有改过的版本'; return; }
      vs.forEach(function (v) {
        const row = document.createElement('div');
        row.className = 'mhist-row';
        row.innerHTML = '<span class="mtime">' + fmtTime(v.ts) + '</span> ' +
          '<button class="mic" data-act="use" data-ts="' + v.ts + '" type="button">用这版</button>';
        const txt = document.createElement('div');
        txt.className = 'mhist-txt';
        txt.textContent = v.text;
        row.appendChild(txt);
        box.appendChild(row);
      });
    }).catch(function (e) { box.textContent = '读历史失败：' + e.message; });
  }
  return el;
}

function trashCard(m) {
  const el = document.createElement('article');
  el.className = 'mcard';
  el.dataset.id = m.id;
  el.appendChild(head(m.created, dotsHtml()));
  const body = document.createElement('div');
  body.className = 'mbody';
  body.innerHTML = md(m.text);
  el.appendChild(body);
  loadAssets(body);
  return el;
}

// 这条备忘里的任务行：返回没勾完的（data-tk 保留在全文里的序号，勾选写回按它定位）
function openTasks(m) {
  const lines = String(m.text).replace(/\r\n?/g, '\n').split('\n');
  const rows = [];
  let n = 0;
  lines.forEach(function (ln) {
    const hit = /^\s*[-*]\s+\[( |x|X)\]\s+(.*)$/.exec(ln);
    if (!hit) return;
    if (hit[1] === ' ') {
      rows.push('<label class="mtask"><input type="checkbox" data-tk="' + n + '">' +
        '<span class="mtask-txt">' + inlineMd(hit[2]) + '</span></label>');
    }
    n++;
  });
  return rows;
}

function todoCard(m) {
  const el = document.createElement('article');
  el.className = 'mcard';
  el.dataset.id = m.id;
  const rows = openTasks(m);
  const hd = document.createElement('div');
  hd.className = 'mcard-hd';
  hd.innerHTML = '<span class="mtime">' + fmtTime(m.created) + '</span>' +
    '<span class="spacer"></span><span class="note">' + rows.length + ' 个没做完</span>';
  el.appendChild(hd);
  const body = document.createElement('div');
  body.className = 'mbody';
  body.innerHTML = '<div class="mtasks">' + rows.join('') + '</div>';
  el.appendChild(body);
  loadAssets(body);
  return el;
}

// 搜索命中高亮：把正文文本节点里命中的词包上 <mark>（跳过代码块）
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

function paint() {
  const list = $('mlist');
  list.innerHTML = '';
  const trashMode = S.view === 'trash';
  const todoMode = S.view === 'todo';
  $('composer').hidden = trashMode || todoMode;
  $('mclear').hidden = !trashMode;
  $('marchBtn').hidden = trashMode || todoMode;
  $('marchBtn').textContent = S.view === 'archived' ? '全部' : '归档';
  $('mtrashBtn').hidden = todoMode;
  $('mtodoBtn').textContent = todoMode ? '返回时间线' : '待办';
  $('mtrashBtn').textContent = trashMode ? '返回时间线' : '回收站';
  $('msearch').placeholder = trashMode ? '在回收站里搜…' : '搜索备忘、标签…';
  $('mcalBtn').classList.toggle('is-active', !!S.range);
  $('mcalRange').textContent = rangeLabel(S.range);
  if (!$('mcalPanel').hidden) paintCal();
  paintTags();

  if (trashMode) {
    let arr = S.trash.slice();
    if (S.range) arr = arr.filter(inRange);
    const q = S.q.trim().toLowerCase();
    if (q) arr = arr.filter(function (m) { return m.text.toLowerCase().indexOf(q) >= 0; });
    arr.forEach(function (m) { list.appendChild(trashCard(m)); });
    $('mempty').hidden = arr.length > 0;
    $('mempty').textContent = '回收站是空的';
    return;
  }

  if (todoMode) {
    const q = S.q.trim().toLowerCase();
    const arr = S.memos.filter(function (m) {
      return !m.archived && openTasks(m).length > 0 &&
        (!q || m.text.toLowerCase().indexOf(q) >= 0);
    }).sort(function (a, b) { return b.created - a.created; });
    arr.forEach(function (m) { list.appendChild(todoCard(m)); });
    $('mempty').hidden = arr.length > 0;
    $('mempty').textContent = S.memos.length ? '没有没做完的待办' : '还没有备忘，在上面写一句试试';
    return;
  }

  const arr = visible();
  arr.forEach(function (m) { list.appendChild(memoCard(m)); });
  $('mempty').textContent = S.memos.length
    ? '没有符合的备忘'
    : '还没有备忘，在上面写一句试试';
  $('mempty').hidden = arr.length > 0;
}

// ---------- 日历筛选（M-300） ----------

function ensureMonth() {
  if (S.calMonth) return;
  const r = normRange(S.range);
  const d = r ? keyDate(r.a) : new Date();
  S.calMonth = new Date(d.getFullYear(), d.getMonth(), 1);
}

function paintCal() {
  ensureMonth();
  const y = S.calMonth.getFullYear(), mo = S.calMonth.getMonth();
  $('mcalTitle').textContent = y + '年' + pad(mo + 1) + '月';
  const grid = $('mcalGrid');
  grid.innerHTML = '';
  ['日', '一', '二', '三', '四', '五', '六'].forEach(function (w) {
    const s = document.createElement('span');
    s.className = 'mcal-wd';
    s.textContent = w;
    grid.appendChild(s);
  });
  const start = new Date(y, mo, 1 - new Date(y, mo, 1).getDay());
  const r = normRange(S.calDrag || S.range);
  const today = dayKey(new Date());
  for (let i = 0; i < 42; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    const k = dayKey(d);
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'mcal-day';
    b.dataset.k = k;
    b.textContent = String(d.getDate());
    if (d.getMonth() !== mo) b.classList.add('is-out');
    if (k === today) b.classList.add('is-today');
    if (r && k >= r.a && k <= r.b) b.classList.add('is-in');
    if (r && (k === r.a || k === r.b)) b.classList.add('is-edge');
    grid.appendChild(b);
  }
}

function openCal(on) {
  $('mcalPanel').hidden = !on;
  if (on) { ensureMonth(); paintCal(); }
}

function setRange(r) {
  S.range = r ? normRange(r) : null;
  S.calDrag = null;
  paint();                              // paint() 会在面板开着时重画日历
}

// ---------- 动作 ----------

async function addMemo() {
  const ta = $('mnew');
  const text = ta.value;
  if (!text.trim() && !S.pending.length) return;
  const btn = $('madd');
  btn.disabled = true;
  try {
    const m = await call('memos_add', { text: text || '（图片）', stamp: stamp() });
    let final = text || '（图片）';
    for (let i = 0; i < S.pending.length; i++) {
      const f = S.pending[i];
      const a = await call('memos_put_asset', {
        id: m.id, name: f.name || 'image.png', b64: await fileToB64(f),
      });
      final = final.split('pending:' + i).join(a.rel);
    }
    if (final !== text) await call('memos_update', { id: m.id, text: final });
    ta.value = '';
    ta.style.height = '';
    S.pending = [];
    $('mnewHint').textContent = '';
    mhlSync();
    await refresh();
    list.scrollTop = 0;
    toast('已 Save');
  } catch (e) {
    toast('存不下：' + e.message);
  } finally {
    btn.disabled = false;
  }
}

const list = $('mlist');

async function startEdit(id) {
  const m = S.memos.filter(function (x) { return x.id === id; })[0];
  const card = list.querySelector('.mcard[data-id="' + id + '"]');
  if (!m || !card || card.querySelector('.mta')) return;
  const body = card.querySelector('.mbody');
  const ta = document.createElement('textarea');
  ta.className = 'mta';
  ta.value = m.text;
  ta.addEventListener('paste', function (ev) { pasteIntoEdit(ev, ta, id); });
  ta.addEventListener('input', function () { detectPop(ta, true); });
  ta.addEventListener('keydown', popKeydown);
  const row = document.createElement('div');
  row.className = 'mrow-btns';
  const save = document.createElement('button');
  save.className = 'btn primary';
  save.type = 'button';
  save.textContent = '保存';
  const cancel = document.createElement('button');
  cancel.className = 'btn';
  cancel.type = 'button';
  cancel.textContent = '取消';
  row.appendChild(save);
  row.appendChild(cancel);
  body.hidden = true;
  card.insertBefore(ta, body.nextSibling);
  card.insertBefore(row, ta.nextSibling);
  ta.focus();
  const close = function () {
    closePop();
    ta.remove();
    row.remove();
    body.hidden = false;
  };
  cancel.addEventListener('click', close);
  save.addEventListener('click', async function () {
    save.disabled = true;
    try {
      await call('memos_update', { id: id, text: ta.value });
      S.assets = new Map();
      await refresh();
      toast('改好了');
    } catch (e) {
      toast('保存失败：' + e.message);
      save.disabled = false;
    }
  });
}

async function pasteIntoEdit(ev, ta, id) {
  const files = imgFiles(ev);
  if (!files.length) return;
  ev.preventDefault();
  try {
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const a = await call('memos_put_asset', {
        id: id, name: f.name || 'image.png', b64: await fileToB64(f),
      });
      insertAt(ta, '\n![](' + a.rel + ')\n');
    }
    toast('图存好了，记得点保存');
  } catch (e) {
    toast('存图失败：' + e.message);
  }
}

list.addEventListener('click', function (ev) {
  const btn = ev.target.closest('button[data-act]');
  if (!btn) return;
  const card = ev.target.closest('.mcard');
  if (!card) return;
  doAct(card.dataset.id, btn.dataset.act, btn);
});

// 任务勾选框：点一下改写原文那一行并保存（产生一条编辑历史）
list.addEventListener('change', async function (ev) {
  const t = ev.target instanceof Element ? ev.target.closest('input[data-tk]') : null;
  if (!t) return;
  const card = ev.target.closest('.mcard');
  if (!card) return;
  const id = card.dataset.id;
  const m = S.memos.filter(function (x) { return x.id === id; })[0];
  if (!m) return;
  const k = Number(t.dataset.tk);
  const lines = String(m.text).replace(/\r\n?/g, '\n').split('\n');
  let n = 0;
  for (let j = 0; j < lines.length; j++) {
    const hit = /^(\s*[-*]\s+\[)( |x|X)(\]\s*.*)$/.exec(lines[j]);
    if (!hit) continue;
    if (n === k) { lines[j] = hit[1] + (hit[2] === ' ' ? 'x' : ' ') + hit[3]; break; }
    n++;
  }
  try {
    await call('memos_update', { id: id, text: lines.join('\n') });
    await refresh();
  } catch (e) {
    toast(e.message);
    await refresh();
  }
});

// ---------- 卡片「⋯」菜单（M-303，照 Memos） ----------

let menuEl = null;
function closeMenu() {
  if (menuEl) { menuEl.remove(); menuEl = null; }
}
document.addEventListener('mousedown', function (ev) {
  if (menuEl && !(ev.target instanceof Element && menuEl.contains(ev.target))) closeMenu();
});

function openMenu(anchor, items) {
  closeMenu();
  const menu = document.createElement('div');
  menu.className = 'mmenu';
  items.forEach(function (it) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = it.label;
    if (it.danger) b.classList.add('is-danger');
    b.addEventListener('click', function () { closeMenu(); it.run(); });
    menu.appendChild(b);
  });
  document.body.appendChild(menu);
  const r = anchor.getBoundingClientRect();
  let x = Math.min(r.left, window.innerWidth - menu.offsetWidth - 8);
  let y = r.bottom + 4;
  if (y + menu.offsetHeight > window.innerHeight - 8) y = r.top - menu.offsetHeight - 4;
  menu.style.left = Math.max(8, x) + 'px';
  menu.style.top = Math.max(8, y) + 'px';
  menuEl = menu;
}

function cardMenu(btn, id) {
  if (S.view === 'trash') {
    openMenu(btn, [
      { label: '还原', run: function () { doAct(id, 'restore'); } },
      { label: '彻底删除', danger: true, run: function () { doAct(id, 'purge'); } },
    ]);
    return;
  }
  const m = S.memos.filter(function (x) { return x.id === id; })[0] || {};
  openMenu(btn, [
    { label: m.pinned ? '取消置顶' : '置顶', run: function () { doAct(id, 'pin'); } },
    { label: m.archived ? '取消归档' : '归档', run: function () { doAct(id, 'archive'); } },
    { label: '编辑', run: function () { doAct(id, 'edit'); } },
    { label: '历史', run: function () { doAct(id, 'hist'); } },
    { label: '删除', danger: true, run: function () { doAct(id, 'del'); } },
  ]);
}

// ---------- 确认气泡（M-303）：替代系统 confirm ----------

function askConfirm(msg) {
  return new Promise(function (res) {
    const mask = document.createElement('div');
    mask.className = 'mdlg-mask';
    const dlg = document.createElement('div');
    dlg.className = 'mdlg';
    const p = document.createElement('div');
    p.className = 'mdlg-msg';
    p.textContent = msg;
    const row = document.createElement('div');
    row.className = 'mdlg-row';
    const ok = document.createElement('button');
    ok.className = 'btn primary';
    ok.type = 'button';
    ok.textContent = '确定';
    const no = document.createElement('button');
    no.className = 'btn';
    no.type = 'button';
    no.textContent = '取消';
    row.appendChild(ok);
    row.appendChild(no);
    dlg.appendChild(p);
    dlg.appendChild(row);
    mask.appendChild(dlg);
    document.body.appendChild(mask);
    function done(v) { mask.remove(); res(v); }
    ok.addEventListener('click', function () { done(true); });
    no.addEventListener('click', function () { done(false); });
    mask.addEventListener('mousedown', function (ev) {
      if (ev.target === mask) done(false);
    });
  });
}

async function doAct(id, act, btn) {
  try {
    if (act === 'menu') {
      cardMenu(btn, id);
    } else if (act === 'copy') {
      const m = S.memos.filter(function (x) { return x.id === id; })[0];
      if (!m) return;
      await copyText(m.text);
      toast('复制好了');
    } else if (act === 'pin') {
      const m = S.memos.filter(function (x) { return x.id === id; })[0];
      await call('memos_pin', { id: id, on: !(m && m.pinned) });
      await refresh();
    } else if (act === 'archive') {
      const m = S.memos.filter(function (x) { return x.id === id; })[0];
      await call('memos_archive', { id: id, on: !(m && m.archived) });
      await refresh();
    } else if (act === 'edit') {
      startEdit(id);
    } else if (act === 'hist') {
      S.openHist[id] = !S.openHist[id];
      paint();
    } else if (act === 'use') {
      const v = await call('memos_history', { id: id });
      const ts = Number(btn.dataset.ts);
      const hit = (v.versions || []).filter(function (x) { return x.ts === ts; })[0];
      if (!hit) { toast('这版找不到了'); return; }
      if (!await askConfirm('用这版覆盖现在的内容？')) return;
      await call('memos_update', { id: id, text: hit.text });
      S.assets = new Map();
      await refresh();
      toast('换回这版了');
    } else if (act === 'del') {
      if (!await askConfirm('删掉这条？会先进回收站')) return;
      await call('memos_delete', { id: id });
      await refresh();
      toast('已放进回收站');
    } else if (act === 'restore') {
      await call('memos_restore', { id: id });
      await refresh();
      toast('还原好了');
    } else if (act === 'purge') {
      if (!await askConfirm('彻底删除？图片和编辑历史也一起清掉')) return;
      await call('memos_purge', { id: id });
      await refresh();
      toast('彻底删掉了');
    }
  } catch (e) {
    toast(e.message);
  }
}

// ---------- 导航与事件 ----------

// M-467：切页与「记住上次停在哪页」交给通用组件 design/pagerail.js，
// 外观仍是这两个按钮，记忆键是 dali:page.dali.toolbox。
const pageRail = window.DSHPageRail ? window.DSHPageRail.mount({
  uid: 'dali.toolbox',
  items: [
    { id: 'conv', btn: 'navConv', panel: 'viewConv' },
    { id: 'notes', btn: 'navNotes', panel: 'viewNotes' },
    // M-541：翻译并进工具箱，成为第三个分类（面板内容在 trans.js）
    { id: 'trans', btn: 'navTrans', panel: 'viewTrans' }
  ]
}) : null;

function showView(which) {
  if (pageRail) pageRail.show(which);
  else {
    $('viewConv').hidden = which !== 'conv';
    $('viewNotes').hidden = which !== 'notes';
    $('viewTrans').hidden = which !== 'trans';
    $('navConv').classList.toggle('is-current', which === 'conv');
    $('navNotes').classList.toggle('is-current', which === 'notes');
    $('navTrans').classList.toggle('is-current', which === 'trans');
  }
  if (which === 'notes') refresh();
}

$('navConv').addEventListener('click', function () { showView('conv'); });
$('navNotes').addEventListener('click', function () { showView('notes'); });
$('navTrans').addEventListener('click', function () { showView('trans'); });
// 上次停在「记事录」的话，进来就得把列表拉起来（mount 是静默恢复的，不经过 showView）
if (pageRail && pageRail.current() === 'notes') refresh();

$('msearch').addEventListener('input', function () { S.q = this.value; paint(); });

// 日历图标：默认收起，点一下才弹面板；点面板外面收起
$('mcalBtn').addEventListener('click', function () {
  openCal($('mcalPanel').hidden);
});
document.addEventListener('mousedown', function (ev) {
  const inside = ev.target instanceof Element && ev.target.closest('.mcal-wrap');
  if (!$('mcalPanel').hidden && !inside) openCal(false);
});

$('mcalPrev').addEventListener('click', function () {
  ensureMonth();
  S.calMonth = new Date(S.calMonth.getFullYear(), S.calMonth.getMonth() - 1, 1);
  paintCal();
});
$('mcalNext').addEventListener('click', function () {
  ensureMonth();
  S.calMonth = new Date(S.calMonth.getFullYear(), S.calMonth.getMonth() + 1, 1);
  paintCal();
});
$('mcalClear').addEventListener('click', function () { setRange(null); });

// 两种手势（M-303 定稿）：按住从一格拖到另一格 = 范围；单击 = 只看这一天，
// 再点同一天 = 取消筛选
$('mcalPanel').addEventListener('mousedown', function (ev) {
  const day = ev.target instanceof Element ? ev.target.closest('.mcal-day') : null;
  if (!day) return;
  ev.preventDefault();
  ev.stopPropagation(); // paintCal 会重建格子，等冒泡到 document 时目标已脱离 DOM，会被误判成「点外面」而关面板
  S.calDrag = { a: day.dataset.k, b: day.dataset.k };
  paintCal();
  $('mcalRange').textContent = rangeLabel(S.calDrag);
});
$('mcalPanel').addEventListener('mouseover', function (ev) {
  if (!S.calDrag) return;
  const day = ev.target instanceof Element ? ev.target.closest('.mcal-day') : null;
  if (!day || day.dataset.k === S.calDrag.b) return;   // 重画后鼠标下的格子会再冒泡一次，防重入
  S.calDrag.b = day.dataset.k;
  paintCal();
  $('mcalRange').textContent = rangeLabel(S.calDrag);
});
document.addEventListener('mouseup', function () {
  if (!S.calDrag) return;
  const d = S.calDrag;
  S.calDrag = null;
  if (d.a !== d.b) {
    setRange(d);                         // 拖选：直接落定
    return;
  }
  const cur = normRange(S.range);
  if (cur && cur.a === d.a && cur.b === d.a) {
    setRange(null);                      // 单击的又是当前这一天 = 取消筛选
  } else {
    setRange({ a: d.a, b: d.a });        // 单击 = 只看这一天
  }
});

$('marchBtn').addEventListener('click', function () {
  S.view = S.view === 'archived' ? 'live' : 'archived';
  refresh();
});

$('mtrashBtn').addEventListener('click', function () {
  S.view = S.view === 'trash' ? 'live' : 'trash';
  refresh();
});

$('mtodoBtn').addEventListener('click', function () {
  S.view = S.view === 'todo' ? 'live' : 'todo';
  refresh();
});

$('mclear').addEventListener('click', async function () {
  if (!await askConfirm('清空回收站？里面的备忘会被彻底删除')) return;
  try {
    const d = await call('memos_empty_trash');
    await refresh();
    toast('清掉了 ' + (d.removed || 0) + ' 条');
  } catch (e) { toast(e.message); }
});

$('mfolder').addEventListener('click', async function () {
  try { await call('memos_open_dir'); } catch (e) { toast(e.message); }
});

$('madd').addEventListener('click', addMemo);

// 「+」插入图片（M-303）：走文件选择，和粘贴同一条 pending 通路
$('mplus').addEventListener('click', function () { $('mpick').click(); });
$('mpick').addEventListener('change', function () {
  const files = Array.prototype.slice.call(this.files || []);
  this.value = '';
  files.forEach(function (f) {
    const idx = S.pending.length;
    S.pending.push(f);
    insertAt($('mnew'), '\n![图片](pending:' + idx + ')\n');
  });
  if (files.length) {
    $('mnewHint').textContent = '有 ' + S.pending.length + ' 张图，Save 时一起存';
  }
});

$('mnew').addEventListener('input', function () { mhlSync(); detectPop(this, false); });
$('mnew').addEventListener('scroll', mhlSync);
mhlSync();

$('mnew').addEventListener('keydown', function (ev) {
  if (popKeydown(ev)) return;
  if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) {
    ev.preventDefault();
    addMemo();
  }
});

$('mnew').addEventListener('paste', function (ev) {
  const files = imgFiles(ev);
  if (!files.length) return;
  ev.preventDefault();
  files.forEach(function (f) {
    const idx = S.pending.length;
    S.pending.push(f);
    insertAt($('mnew'), '\n![图片](pending:' + idx + ')\n');
  });
  $('mnewHint').textContent = '有 ' + S.pending.length + ' 张图，Save 时一起存';
});

// 单独打开这个页面时不自动刷新，避免无谓请求；进记事录时再拉。
export {};
