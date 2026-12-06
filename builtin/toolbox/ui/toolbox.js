// 工具箱 · 格式转换
// 图片：Canvas 解码重编码（png/jpg/webp）；音频视频：mediabunny（ui/vendor/mediabunny.js，
//   MPL-2.0，走 WebCodecs 硬件编解码）。引擎缺失时图片照常，音视频给明确提示。

const IMG_EXT = { png: 1, jpg: 1, jpeg: 1, webp: 1, gif: 1, bmp: 1, ico: 1, avif: 1 };
const AUD_EXT = { mp3: 1, wav: 1, ogg: 1, oga: 1, flac: 1, m4a: 1, aac: 1, opus: 1 };
const VID_EXT = { mp4: 1, m4v: 1, mov: 1, webm: 1, mkv: 1 };

// 每类的可转目标（静态清单；能不能真的编在转换时按环境检测）
const TARGETS = {
  image: [
    { id: 'png', label: 'PNG' },
    { id: 'jpg', label: 'JPG' },
    { id: 'webp', label: 'WebP' },
  ],
  audio: [
    { id: 'm4a', label: 'M4A (AAC)', fmt: 'mp4' },
    { id: 'ogg', label: 'OGG (Opus)', fmt: 'ogg' },
    { id: 'flac', label: 'FLAC', fmt: 'flac' },
    { id: 'wav', label: 'WAV', fmt: 'wav' },
    { id: 'aac', label: 'AAC', fmt: 'adts' },
  ],
  video: [
    { id: 'mp4', label: 'MP4', fmt: 'mp4' },
    { id: 'mov', label: 'MOV', fmt: 'mov' },
    { id: 'mkv', label: 'MKV', fmt: 'mkv' },
    { id: 'webm', label: 'WebM', fmt: 'webm' },
  ],
};

const KIND_NAME = { image: '图片', audio: '音频', video: '视频' };
const HIST_KEY = 'dali:toolbox:hist';
const HIST_MAX = 50;

const $ = (id) => document.getElementById(id);

const S = {
  files: [],          // { file, kind, st: '', ok, err }
  targets: { image: 'jpg', audio: 'm4a', video: 'mp4' },
  q: 85,              // 质量滑条的值（滑条随格式栏重画，值要存住）
  dirHandle: null,
  running: false,
  conv: null,         // 当前 mediabunny Conversion，用于取消
  cancelReq: false,
  engine: null,       // 缓存 mediabunny 模块
};

/* ── 小工具 ───────────────────────────────── */

function ext(name) {
  const i = name.lastIndexOf('.');
  return i < 0 ? '' : name.slice(i + 1).toLowerCase();
}
function baseName(name) {
  const i = name.lastIndexOf('.');
  return i < 0 ? name : name.slice(0, i);
}
function kindOf(name) {
  const e = ext(name);
  if (IMG_EXT[e]) return 'image';
  if (AUD_EXT[e]) return 'audio';
  if (VID_EXT[e]) return 'video';
  return null;
}
function fmtSize(n) {
  if (n < 1024) return n + ' B';
  if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1048576).toFixed(1) + ' MB';
}
let toastTimer = 0;
function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('is-on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('is-on'), 2600);
}
function esc(s) {
  return s.replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* ── 历史 ─────────────────────────────────── */

function histLoad() {
  try { return JSON.parse(localStorage.getItem(HIST_KEY)) || []; } catch (e) { return []; }
}
function histAdd(entry) {
  const list = histLoad();
  list.unshift(Object.assign({ t: Date.now() }, entry));
  while (list.length > HIST_MAX) list.pop();
  try { localStorage.setItem(HIST_KEY, JSON.stringify(list)); } catch (e) {}
  paintHist();
}
function paintHist() {
  const list = histLoad();
  const box = $('histList'), empty = $('histEmpty');
  box.hidden = list.length === 0;
  empty.hidden = list.length > 0;
  if (!list.length) return;
  const d = new Date();
  const two = (n) => String(n).padStart(2, '0');
  box.innerHTML = list.map((it) => {
    d.setTime(it.t);
    const when = `${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
    const what = it.ok
      ? `${esc(it.name)} → ${esc(it.to)}　${it.size ? fmtSize(it.size) : ''}`
      : `${esc(it.name)} → ${esc(it.to)}　失败：${esc(it.err || '未知原因')}`;
    return `<div class="hist-row${it.ok ? '' : ' is-fail'}">` +
      `<span class="hist-when">${when}</span>` +
      `<span class="hist-what">${what}</span></div>`;
  }).join('');
}

/* ── 界面绘制 ─────────────────────────────── */

function paintFiles() {
  const box = $('files'), empty = $('filesEmpty');
  box.hidden = S.files.length === 0;
  empty.hidden = S.files.length > 0;
  box.innerHTML = S.files.map((f, i) => {
    const cls = f.st === 'ok' ? 'ok' : f.st === 'fail' ? 'fail' : f.st === 'run' ? 'run' : '';
    const st = f.st === 'ok' ? `完成 ${f.outSize ? fmtSize(f.outSize) : ''}`
      : f.st === 'fail' ? `失败：${esc(f.err || '')}`
      : f.st === 'run' ? `${Math.round(f.p * 100 || 0)}%`
      : f.st === 'skip' ? '已取消'
      : '待转换';
    return `<div class="frow">` +
      `<span class="frow-name" title="${esc(f.file.name)}">${esc(f.file.name)}</span>` +
      `<span class="frow-size">${fmtSize(f.file.size)}</span>` +
      `<span class="frow-st ${cls}" title="${esc(st)}">${st}</span>` +
      `<button class="frow-x" type="button" data-i="${i}" title="移除">×</button></div>`;
  }).join('');
}

// 格式栏：一行装完，只显示拖进来的文件对应的那一类（拖了什么显示什么），
// 没有文件时整栏不显示；质量滑条并在同一行
function paintFmts() {
  const box = $('fmts');
  const kinds = ['image', 'audio', 'video'].filter((k) => S.files.some((f) => f.kind === k));
  box.hidden = kinds.length === 0;
  if (!kinds.length) return;
  box.innerHTML = kinds.map((k) => {
    const cur = S.targets[k];
    const opts = TARGETS[k].map((t) =>
      `<option value="${t.id}"${t.id === cur ? ' selected' : ''}>${t.label}</option>`).join('');
    return `<span class="fmt-label">${KIND_NAME[k]}转为</span>` +
      `<select class="select" data-kind="${k}">${opts}</select>`;
  }).join('') +
    `<span class="spacer"></span>` +
    `<span class="fmt-label" title="质量只对 JPG / WebP 和有损音视频生效；PNG、WAV、FLAC 是无损格式，不吃质量">质量</span>` +
    `<input id="quality" type="range" min="1" max="100" value="${S.q ?? 85}">` +
    `<span id="qualityN" class="note">${S.q ?? 85}</span>`;
  box.querySelectorAll('select').forEach((sel) => {
    S.targets[sel.dataset.kind] = sel.value;
    sel.addEventListener('change', () => { S.targets[sel.dataset.kind] = sel.value; });
  });
  const q = box.querySelector('#quality');
  if (q) q.addEventListener('input', () => {
    S.q = q.value;
    const n = $('qualityN');
    if (n) n.textContent = q.value;
  });
}

function paintBars() {
  $('goBtn').disabled = S.running || !S.files.length;
  $('cancelBtn').hidden = !S.running;
  $('saveBtn').disabled = S.running;
}

/* ── 引擎（mediabunny）───────────────────── */

async function engine() {
  if (S.engine) return S.engine;
  try {
    S.engine = await import('./vendor/mediabunny.js');
  } catch (e) {
    throw new Error('音视频引擎没装好（ui/vendor/mediabunny.js 缺失），图片不受影响');
  }
  return S.engine;
}

function qualityLevel() {
  const v = Number($('quality').value) || 85;
  return v < 34 ? 'low' : v < 67 ? 'medium' : 'high';
}

// 输出格式类名表（已对照 mediabunny 文档核实）
function outFormat(mb, id) {
  const M = mb;
  switch (id) {
    case 'm4a': return new M.Mp4OutputFormat();   // 音频轨的 mp4 即 m4a
    case 'ogg': return new M.OggOutputFormat();
    case 'flac': return new M.FlacOutputFormat();
    case 'wav': return new M.WavOutputFormat();
    case 'aac': return new M.AdtsOutputFormat();
    case 'mp4': return new M.Mp4OutputFormat();
    case 'mov': return new M.MovOutputFormat();
    case 'mkv': return new M.MkvOutputFormat();
    case 'webm': return new M.WebMOutputFormat();
    default: throw new Error('未知目标格式 ' + id);
  }
}

async function canEncodeAudio(mb, fmtId) {
  const fmt = outFormat(mb, fmtId);
  const codec = await mb.getFirstEncodableAudioCodec(fmt.getSupportedAudioCodecs());
  return codec || null;
}
async function canEncodeVideo(mb, fmtId) {
  const fmt = outFormat(mb, fmtId);
  const codec = await mb.getFirstEncodableVideoCodec(fmt.getSupportedVideoCodecs());
  return codec || null;
}

/* ── 转换管线 ─────────────────────────────── */

async function convertImage(f, target) {
  const q = Number($('quality').value) / 100;
  const bmp = await createImageBitmap(f.file);
  const canvas = document.createElement('canvas');
  canvas.width = bmp.width; canvas.height = bmp.height;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  const mime = target === 'jpg' ? 'image/jpeg' : target === 'webp' ? 'image/webp' : 'image/png';
  // PNG 无损，质量参数无意义；只给 JPG / WebP 传
  const blob = await new Promise((res, rej) =>
    canvas.toBlob((b) => (b ? res(b) : rej(new Error('编码失败'))),
      mime, mime === 'image/png' ? undefined : q));
  canvas.width = canvas.height = 0;
  return blob;
}

async function convertMedia(f, target, onProg) {
  const mb = await engine();
  const fmtId = (TARGETS[f.kind].find((t) => t.id === target) || {}).fmt;
  const input = new mb.Input({ formats: mb.ALL_FORMATS, source: new mb.BlobSource(f.file) });
  const output = new mb.Output({ format: outFormat(mb, fmtId), target: new mb.BufferTarget() });
  const q = new mb.Quality(qualityLevel());
  const opts = { input, output };
  if (f.kind === 'audio') {
    if (!(await canEncodeAudio(mb, fmtId))) throw new Error('此环境编码不了 ' + target.toUpperCase());
    opts.audio = { quality: q };
  } else {
    if (!(await canEncodeVideo(mb, fmtId))) throw new Error('此环境编码不了 ' + target.toUpperCase());
    opts.video = { quality: q };
    opts.audio = { quality: q };
  }
  const conv = await mb.Conversion.init(opts);
  if (!conv.isValid) throw new Error('这个文件转不成 ' + target.toUpperCase());
  S.conv = conv;
  conv.onProgress = (p) => onProg(p);
  await conv.execute();
  S.conv = null;
  return new Blob([output.target.buffer]);
}

async function saveBlob(blob, name) {
  if (S.dirHandle) {
    const fh = await S.dirHandle.getFileHandle(name, { create: true });
    const w = await fh.createWritable();
    await w.write(blob);
    await w.close();
    return '已保存到所选文件夹';
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return '已存到浏览器下载';
}

async function runJob() {
  if (S.running || !S.files.length) return;
  S.running = true; S.cancelReq = false;
  document.body.classList.add('is-running');
  paintBars();

  const total = S.files.length;
  let done = 0;
  const setP = (p) => {
    const v = Math.round(((done + p) / total) * 100);
    $('progFill').style.width = v + '%';
    $('progTxt').textContent = v + '%';
  };
  $('prog').hidden = false;
  setP(0);

  const queue = S.files.slice();
  for (const f of queue) {
    if (S.cancelReq) { f.st = 'skip'; paintFiles(); continue; }
    f.st = 'run'; f.p = 0; paintFiles();
    const target = S.targets[f.kind];
    try {
      const blob = f.kind === 'image'
        ? await convertImage(f, target)
        : await convertMedia(f, target, (p) => { f.p = p; paintFiles(); setP(p); });
      const outName = baseName(f.file.name) + '.' + target;
      await saveBlob(blob, outName);
      // 转成功的从「转前」列表移走，出现在右侧「转后」里
      const idx = S.files.indexOf(f);
      if (idx >= 0) S.files.splice(idx, 1);
      histAdd({ name: f.file.name, to: target, ok: true, size: blob.size });
    } catch (err) {
      S.conv = null;
      if (S.cancelReq || (err && /cancel/i.test(String(err && err.name ? err.name : err)))) {
        f.st = 'skip';
      } else {
        f.st = 'fail'; f.err = String(err && err.message ? err.message : err);
        histAdd({ name: f.file.name, to: target, ok: false, err: f.err });
        toast(`${f.file.name} 转换失败：${f.err}`);
      }
    }
    done++; paintFiles(); paintFmts(); setP(0);
  }

  S.running = false; S.conv = null;
  document.body.classList.remove('is-running');
  $('prog').hidden = true;
  paintFiles(); paintFmts(); paintBars();
  if (S.cancelReq) toast('已取消剩余任务');
}

/* ── 事件 ─────────────────────────────────── */

function addFiles(list) {
  for (const file of list) {
    const k = kindOf(file.name);
    if (!k) { toast('不认识这个文件：' + file.name); continue; }
    if (S.files.some((f) => f.file.name === file.name && f.file.size === file.size)) continue;
    S.files.push({ file, kind: k, st: '' });
  }
  paintFiles(); paintFmts(); paintBars();
}

const drop = $('drop');
drop.addEventListener('click', () => $('pick').click());
drop.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('pick').click(); }
});
$('pick').addEventListener('change', () => { addFiles([...$('pick').files]); $('pick').value = ''; });

// 手动移除「转前」列表里的文件（转换中不让动）
$('files').addEventListener('click', (e) => {
  const b = e.target.closest('.frow-x');
  if (!b || S.running) return;
  const i = Number(b.dataset.i);
  if (i >= 0 && i < S.files.length) S.files.splice(i, 1);
  paintFiles(); paintFmts(); paintBars();
});
['dragenter', 'dragover'].forEach((ev) =>
  drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('is-over'); }));
['dragleave', 'drop'].forEach((ev) =>
  drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('is-over'); }));
drop.addEventListener('drop', (e) => addFiles([...e.dataTransfer.files]));

// 拖到窗口任意位置都能接收（不只拖放框）；拖放框自己的 drop 冒泡上来时跳过，避免重复
['dragover', 'drop'].forEach((ev) =>
  document.addEventListener(ev, (e) => {
    if (drop.contains(e.target)) return;
    e.preventDefault();
    if (ev === 'drop' && e.dataTransfer) addFiles([...e.dataTransfer.files]);
  }));

// 质量滑条的监听在 paintFmts 里挂（滑条随格式栏重画）

$('saveBtn').addEventListener('click', async () => {
  if (!window.showDirectoryPicker) {
    toast('这个环境不支持选文件夹，会存到浏览器下载');
    return;
  }
  try {
    S.dirHandle = await window.showDirectoryPicker();
    $('saveNote').textContent = '保存到：' + (S.dirHandle.name || '所选文件夹');
  } catch (e) { /* 用户取消选择，不算错 */ }
});

$('cancelBtn').addEventListener('click', async () => {
  S.cancelReq = true;
  if (S.conv) { try { await S.conv.cancel(); } catch (e) {} }
});

$('goBtn').addEventListener('click', runJob);

$('histClear').addEventListener('click', () => {
  try { localStorage.removeItem(HIST_KEY); } catch (e) {}
  paintHist();
});

/* ── 启动 ─────────────────────────────────── */

paintHist();
paintFmts();
paintBars();
