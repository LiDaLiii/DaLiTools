// 音乐模块前端：首页 / 搜索 / 收藏 / 歌单 / 导入（BV、B 站收藏夹）。
// 网络、取流、资料库落盘都在内核（music.rs），这里只管界面与 <audio>。
(function () {
  'use strict';
  // ---------------------------------------------------------------- 工具
  function el(id) { return document.getElementById(id); }
  // 底部不再留边，播放条一直坐到模块最底（M-183 取消了 --embed-pad）
  // M-226：不再给 body 加 embedded（那会让正文底色透成外壳色），四层底色由 tokens 统一
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /* M-459 返工：名字本身带书名号（《》很常见）时不再套外层那一对，改用「」——否则会出现《《…》》 */
  function bk(s) {
    var t = String(s == null ? '' : s);
    return (t.indexOf('《') >= 0 || t.indexOf('》') >= 0) ? '「' + t + '」' : '《' + t + '》';
  }

  /* ── 标题分层：主体（真歌名）原样，行首标记 / 括号说明 / 尾部标签 / 标题里带的歌手名压成灰小字 ── */
  var TT_TAGS = /^(live|现场|演唱会|纯音乐|纯享|伴奏|inst|instrumental|翻唱|cover|4k|8k|1080p|720p|高清|超清|合集|完整版|剧情|剪辑|混剪|片段|mv|官方|官摄|字幕|中字|无损|铃声|原声|demo|remix|高音质|无损音质|加速版|慢速版)$/i;
  function ttTag(s) {
    var t = String(s || '').replace(/^\s+|\s+$/g, '').toLowerCase();
    if (!t) return false;
    if (TT_TAGS.test(t)) return true;
    return t.length <= 18 && /(live|现场|演唱会|纯音乐|伴奏|翻唱|cover|inst|instrumental|4k|1080p|高清|合集|完整版|剪辑|混剪|mv|官方|字幕|中字|无损|铃声|原声|demo|remix|版)$/i.test(t);
  }
  function ttPack(s, dim) {
    var out = [], cur = '', cd = dim[0], k;
    for (k = 0; k < s.length; k++) {
      if (dim[k] !== cd) { out.push({ t: cur, dim: cd }); cur = ''; cd = dim[k]; }
      cur += s[k];
    }
    if (cur) out.push({ t: cur, dim: cd });
    // 没有亮段、或者亮的太少 → 不分层，整串当真歌名
    var lit = 0, all = 0;
    for (k = 0; k < out.length; k++) {
      all += out[k].t.length;
      if (!out[k].dim) lit += out[k].t.length;
    }
    if (!lit || lit < 2) return [{ t: s, dim: false }];
    return out;
  }
  /* 找出《…》「…」“…”的成对区间（支持里面再套一层书名号） */
  function ttQuoted(s) {
    var pair = { '《': '》', '「': '」', '“': '”' };
    var out = [], i = 0;
    while (i < s.length) {
      var o = s.charAt(i), close = pair[o];
      if (!close) { i++; continue; }
      var depth = 1, j = i + 1;
      while (j < s.length) {
        var c = s.charAt(j);
        if (c === o) depth++;
        else if (c === close) { depth--; if (!depth) break; }
        j++;
      }
      if (j < s.length && j - i > 2) { out.push([i, j + 1]); i = j + 1; }
      else i++;
    }
    return out;
  }
  function ttSplit(text) {
    var s = String(text == null ? '' : text);
    if (!s.replace(/\s/g, '')) return [{ t: s || '（无标题）', dim: false }];
    var n = s.length, dim = [], i, m, re;
    for (i = 0; i < n; i++) dim.push(false);
    function mark(a, b, v) {
      for (var k = Math.max(0, a); k < Math.min(n, b); k++) dim[k] = v;
    }

    // ① 有《…》「…」“…”时：引号里的才是真歌名，其余（歌手名、说明）压灰；引号本身跟着歌名走
    var quoted = ttQuoted(s).filter(function (q) {
      // 被括号包着的书名号多半是「（动画电影《你的名字。》主题曲）」这类附注，不拿它当真歌名
      var re2 = /[（(【\[〖][^）)】\]〗]{0,60}[）)】\]〗]/g, mm;
      while ((mm = re2.exec(s))) {
        if (q[0] > mm.index && q[1] < mm.index + mm[0].length) return false;
      }
      return true;
    });
    if (quoted.length) {
      for (i = 0; i < n; i++) {
        var lit = false;
        for (var q = 0; q < quoted.length; q++) if (i >= quoted[q][0] && i < quoted[q][1]) lit = true;
        dim[i] = !lit;
      }
      return ttPack(s, dim);
    }

    // ② 行首标记：【仙逆】 [4K] 〖x〗
    re = /^\s*[【\[〖][^】\]〗]{0,24}[】\]〗]/;
    m = re.exec(s);
    if (m) mark(0, m[0].length, true);

    // ③ 括号里的说明 (Live) （现场） [4K]；整串被一对括号包住的不算
    re = /[（(【\[〖][^）)】\]〗]{0,30}[）)】\]〗]/g;
    var trimmed = s.replace(/^\s+|\s+$/g, '');
    while ((m = re.exec(s))) {
      if (m.index === 0 && m[0].length === trimmed.length) continue;
      mark(m.index, m.index + m[0].length, true);
    }

    // ④ feat. / ft. 后面那段
    re = /\s*(?:feat\.|ft\.)\s*[^\s|｜\/]{1,24}/gi;
    while ((m = re.exec(s))) mark(m.index, m.index + m[0].length, true);

    // ⑤ " - 说明"、"| 说明"：是标签就灰尾部；前面像是歌手名（短）就灰头部
    re = /\s+[-—–|｜\/]\s+/g;
    while ((m = re.exec(s))) {
      var a = m.index, b = a + m[0].length;
      var tail = s.slice(b).split(/\s+[-—–|｜\/]\s+/)[0];
      var head = s.slice(0, a);
      if (ttTag(tail)) mark(a, b + tail.length, true);
      else if (head.replace(/\s/g, '').length <= 12 && tail.replace(/\s/g, '').length > head.replace(/\s/g, '').length) mark(0, b, true);
    }
    return ttPack(s, dim);
  }
  function ttHtml(text) {
    var parts = ttSplit(text), out = '';
    for (var i = 0; i < parts.length; i++) {
      out += parts[i].dim ? '<span class="x">' + esc(parts[i].t) + '</span>' : esc(parts[i].t);
    }
    return out;
  }
  function api(cmd, args) {
    return fetch('/__dali/api', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cmd: cmd, args: args || {} })
    }).then(function (r) { return r.json(); })
      .then(function (j) {
        if (!j || j.ok !== true) throw new Error((j && j.error) || '请求失败');
        return j.data;
      });
  }
  function fmt(sec) {
    var n = Number(sec);
    if (!isFinite(n) || n <= 0) return '-';
    n = Math.floor(n);
    var h = Math.floor(n / 3600), m = Math.floor((n % 3600) / 60), s = n % 60;
    var mm = h ? ('0' + m).slice(-2) : String(m);
    return (h ? h + ':' : '') + mm + ':' + ('0' + s).slice(-2);
  }
  function durText(d) { return typeof d === 'number' ? fmt(d) : (d || '-'); }
  var toastTimer = 0;
  function toast(msg) {
    var t = el('toast');
    t.textContent = msg; t.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('is-on'); }, 2400);
  }
  // M-351：播放页那条「归零」调试气泡按用户要求停掉了（不再弹）。
  // 同一个气泡挪到有声书页用：读上次听到哪儿时提示「第 N P」+ 那一段的时间。
  var ztipTimer = 0, ztipN = 0, ztipAt = 0;
  function histTipReset() { ztipN = 0; ztipAt = 0; }
  /// 时:分:秒（有声书那段「上次听到哪儿」按这个格式显示）
  function fmtHMS(sec) {
    var n = Math.max(0, Math.floor(Number(sec) || 0));
    var h = Math.floor(n / 3600), m = Math.floor((n % 3600) / 60), s = n % 60;
    return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s;
  }
  /// 第一行粗体（第几 P），第二行灰色（时间段）。3 秒后收起；一秒半内连着来只换字、不新开。
  function histTip(line1, line2) {
    var b = el('ztip'); if (!b) return;
    ztipN++;
    if (el('ztipA')) el('ztipA').textContent = String(line1 || '');
    if (el('ztipB')) el('ztipB').textContent = String(line2 || '');
    ztipAt = Date.now();
    b.classList.add('is-on');
    clearTimeout(ztipTimer);
    ztipTimer = setTimeout(function () { b.classList.remove('is-on'); }, 3000);
  }
  // 页面顶部的任务进度条：像下载进度那样，从 0 走到 100
  function jobStart(text) {
    var j = el('job'); if (!j) return;
    j.hidden = false;
    if (el('jobTxt')) el('jobTxt').textContent = text || '处理中';
    if (el('jobFill')) el('jobFill').style.width = '0%';
    if (el('jobNum')) el('jobNum').textContent = '0/0';
  }
  function jobSet(n, total) {
    if (!el('job')) return;
    var pct = total ? Math.round(n * 100 / total) : 0;
    if (el('jobFill')) el('jobFill').style.width = pct + '%';
    if (el('jobNum')) el('jobNum').textContent = n + '/' + total;
  }
  function jobDone(text) {
    var j = el('job'); if (!j) return;
    if (el('jobFill')) el('jobFill').style.width = '100%';
    if (el('jobTxt') && text) el('jobTxt').textContent = text;
    setTimeout(function () { if (el('job')) el('job').hidden = true; }, 1400);
  }

  function imgUrl(u, size) {    if (!u) return '';
    if (u.indexOf('http') !== 0) return u;
    if (u.indexOf('hdslb.com') >= 0) u = u + (size || '@320w_180h_1c.webp');
    return '/__dali/img?u=' + encodeURIComponent(u);
  }
  var NOTE_IMG = 'data:image/svg+xml;utf8,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><text x="20" y="28" font-size="20" text-anchor="middle" fill="#8a8a8a">\u266a</text></svg>');

  // 音频地址带上 bvid，内核才能把这一首缓存到本地（第二遍直接读文件，走拖动也秒开）。
  function audioUrl(u, bvid) {
    var s = '/__dali/audio?u=' + encodeURIComponent(u);
    if (bvid) s += '&b=' + encodeURIComponent(bvid);
    return s;
  }

  // ---------------------------------------------------------------- 主题
  function applyTheme(t) { if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t; }
  (function bootTheme() {
    var m = '';
    try { m = localStorage.getItem('dali:theme') || ''; } catch (e) {}
    var mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;
    applyTheme(m === 'light' || m === 'dark' ? m : (mq && mq.matches ? 'light' : 'dark'));
    window.addEventListener('message', function (e) {
      if (e.data && e.data.type === 'dali:theme') applyTheme(e.data.theme);
    });
    if (mq) mq.addEventListener('change', function () {
      var v = '';
      try { v = localStorage.getItem('dali:theme') || ''; } catch (e) {}
      if (v !== 'light' && v !== 'dark') applyTheme(mq.matches ? 'light' : 'dark');
    });
  })();

  // ---------------------------------------------------------------- 状态
  /// M-236：首页一批 30 首（内核 HOME_TAKE 同一个数），副标题按这个说「只找到 N 首」
  var HOME_N = 30;

  var S = {
    view: 'home',      // home（首页歌卡）| pick（精选）| search | like | pl | fav | bv
    /* M-235：首页那屏歌卡的数据。list 是当前这一批（最多 30 首），loading 管「换一换」的
       转圈和连点，err 只在这一批没拉到时有值——页面照实说，不拿旧的一批冒充新的一批 */
    home: { list: [], loading: false, err: '', pool: 0 },
    /* M-317：有声书歌单里正在放的那一条（bvid + 第几个 P）；不在有声书里恒为 null */
    abCur: null,
    /* M-317：这一首起播后该接着听的位置（0 = 从头） */
    abResume: 0,
    /* M-352 返修：这一首正在放第几个 P（不管从哪个入口点进来的）。以前只有有声书歌单里有 P 号，
       从「我喜欢的音乐 / 首页 / 搜索」点开同一本书时既看不出在第几 P、也没法换集 */
    pg: 1,
    /* M-212：推荐页卡头「全部」点进来的全量列表——记着是哪张卡、返回时该回到哪个滚动位置 */
    all: null,         // null | { kind: 'nw'|'rank'|'zone', key, name, y }
    items: [],
    /* M-477：浏览列表（这页画出来的那串歌）与播放队列（items）分开——只看某份歌单、
       我喜欢的音乐、听书、搜索结果，都不会改「下一首放什么」；真从这份列表点了才换队列 */
    rows: [],
    idx: -1,
    cur: null,
    lib: { songs: [], playlists: [], langs: {}, styles: {} },
    openPl: null,
    /* M-245：每个「跟着收藏夹走」的歌单上次同步的结果（id → {status, human, added, total}）。
       status 是 ok / need_login / private / net / no_fid / error，非 ok 时歌单页顶上说人话给入口 */
    favSync: {},
    addPl: '',         // 哪个歌单正开着「连续加歌」面板（'' = 没开）
    folders: null,
    mode: 1,           // 1 列表循环 / 2 单曲（由 pm 推出，见 applyMode）
    shuffle: false,
    pm: 'list',        // list | one | shuffle
    cat: { dim: 'lang', step: 'home', rows: [], groups: null, plId: null, grpFrom: 'groups', grpName: '' },
    shot: { step: 'in', rows: [], running: false, done: 0, name: '', text: '', linkUrl: '',
      src: '', srcTag: '', folder: '', favId: '', pn: 0, pt: 0, reading: false, building: false,
      fav: null, favTimer: null },
    rank: { list: [], periods: [], id: 0, label: '', loading: false, err: '' },
    /* M-199 首页两张新卡：新歌速递 / 音乐榜（周热度）。拉不到就留空数组，卡里出一句人话 */
    nw: { list: [], loading: false, err: '', done: false },
    hw: { list: [], loading: false, err: '', done: false },
    /* M-202 音乐区：分区表由后端给，前端不写死 rid。
       M-208 起 8 个分类各一张卡：每栏一份自己的状态（byKey[key] = {list, loading, err, done}），
       一栏拉不到只影响它那张卡 */
    zone: { tabs: [], loading: false, err: '', byKey: {} },
    dict: { built: 0, count: 0, cats: 0, busy: false },
    mk: { busy: false },   // 按分类建歌单正在进行（防连点）
    resumeAt: 0,       // 断流重试后要跳回的位置（秒），0 = 从头
    played: false,     // 这一条流是否已经真的出过声（用来区分「一上来就在缓冲」和「播着播着断了」）
    invRun: 0,         // 连着碰到几首失效稿件；播出声就清零，到队列长度就判定整队失效
    /* M-413：本次运行里已经单独确认过信息（还在不在）的 bvid。同一首只确认一次，
       既不批量刷，也不在放歌时反复打接口；下次启动重新确认一次 */
    fresh: {},
    slowRun: 0,        // 连着几首加载超时（10 秒没出声算一首）
    plan: [],          // 接下来要播的下标队列：预取和切歌读的是同一份，随机模式才不会预取 A 播 B
    seed: 0,           // 本次运行的随机种子（一次运行内不变）
    cyc: 0,            // 随机播放洗到第几轮
    hist: [],          // 随机模式下放过的歌：上一首就是从这里弹出来
    fwd: [],           // 用「上一首」退回来的路径，点下一首照原路走回去
    cycKey: '',        // 上一轮的顺序，保证新一轮不重样
    q: '',             // 搜索页当前搜索词
    searching: false,  // 是否处于搜索态（false = 引导态，列表里是我的歌曲）
    searchDone: false, // 搜索请求是否已返回
    searchErr: '',     // 搜索失败时的错误文字
    cacheFull: false   // 是否允许留完整缓存（M-58，默认关：只边听边播）
  };
  // M-250：播放底层换成「隐藏的官方视频页」，这个对象长得像 <audio>，下面逻辑不用改
  var au = window.DaliAu.create();

  // ---------------- 播放模式：列表循环 → 单曲循环 → 随机，一个按钮轮流切
  var PM_KEY = 'dali:music-mode';
  var PM_NAME = { list: '列表循环', one: '单曲循环', shuffle: '随机播放', book: '听书播放' };
  var PM_SVG = {
    list: '<svg viewBox="0 0 24 24"><path d="M17 2l4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>',
    one: '<svg viewBox="0 0 24 24"><path d="M17 2l4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/><path d="M11.2 10.2l1.6-1v6"/></svg>',
    // M-443：随机播放换成「两条交叉的弧形箭头」（用户给的参考图），两组箭头各朝右上 / 右下
    shuffle: '<svg viewBox="0 0 24 24"><path d="M4.5 17c6 0 8-10 14-10"/><path d="M15.6 4.4 18.6 7l-3 2.6"/><path d="M4.5 7c6 0 8 10 14 10"/><path d="M15.6 14.4 18.6 17l-3 2.6"/></svg>'
  };
  /* M-436：第四种模式「听书播放」（book）——只在侧栏「听书」页里放书时自己出现，
     不进 #playMode 的三挡轮转。它跟列表循环的区别只有一处：一集放完/点下一首走的是
     这本书的下一 P，最后一 P 就停住，不循环回第一集、也不跳去队列里别的书。 */
  function pmBook() { return S.pm === 'book'; }
  function pmBookEnter() {
    if (S.pm === 'book') return;
    S.pmBack = PM_NAME[S.pm] ? S.pm : 'list';        // 记住进来之前是哪一挡，出去时还回去
    applyMode('book', true);
  }
  function pmBookExit() {
    if (S.pm !== 'book') return;
    var back = (S.pmBack && PM_NAME[S.pmBack] && S.pmBack !== 'book') ? S.pmBack : 'list';
    S.pmBack = null;
    applyMode(back, true);
  }
  /// 在「听书」页里开始放书 → 自动进听书播放。别处点开的同一本书不算（那时 S.view 不是 listen）
  function pmBookSync() {
    if (abOpenPl() && S.cur && S.cur.bvid) pmBookEnter();
  }
  function applyMode(pm, quiet) {
    if (!PM_NAME[pm]) pm = 'list';
    S.pm = pm;
    S.mode = pm === 'one' ? 2 : 1;
    S.shuffle = pm === 'shuffle';
    S.plan = [];                                       // 换了模式，之前排好的「接下来」作废
    S.hist = []; S.fwd = [];                           // 随机队列和历史也重新来
    var b = el('playMode');
    if (b) {
      // 书本图标跟侧栏「听书」那条同一份 svg（M-382 那套），不另抄一遍 path
      b.innerHTML = pm === 'book' ? bookIconSvg() : PM_SVG[pm];
      b.title = pm === 'book' ? '播放模式：听书播放（这本书一集一集往下听）'
        : '播放模式：' + PM_NAME[pm] + '（点一下切下一个）';
      b.classList.toggle('on', pm !== 'list');
    }
    // 听书播放是「场景模式」，不落盘：下次启动仍按用户自己选的那一挡来
    if (pm !== 'book') { try { localStorage.setItem(PM_KEY, pm); } catch (e) {} }
    if (!quiet) toast(PM_NAME[pm]);
    if (typeof qSyncMode === 'function') qSyncMode();  // M-475：面板里的模式名跟着换
  }
  function pmFromStore() {
    try {
      var v = localStorage.getItem(PM_KEY) || 'list';
      return (v === 'book' || !PM_SVG[v]) ? 'list' : v;   // 旧数据里万一存了 book，落回列表循环
    } catch (e) { return 'list'; }
  }

  // ---------------- 响度归一化（设置里开关；只压不放，切歌不忽轻忽响）
  var LS_LOUD = 'dali:music-loud';
  var lo = {
    // M-560：响度归一化出厂默认开着（以前默认关）。
    on: (function () { try { return localStorage.getItem(LS_LOUD) !== '0'; } catch (e) { return true; } })(),
    ctx: null, src: null, gain: null, ana: null, timer: 0, sum: 0, n: 0
  };
  var TARGET_RMS = 0.12;

  function ensureChain() {
    if (lo.ctx || !lo.on) return;
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      lo.ctx = new AC();
      lo.src = lo.ctx.createMediaElementSource(au);
      lo.gain = lo.ctx.createGain();
      lo.ana = lo.ctx.createAnalyser();
      lo.ana.fftSize = 2048;
      lo.src.connect(lo.gain);
      lo.gain.connect(lo.ana);
      lo.ana.connect(lo.ctx.destination);
    } catch (e) { lo.ctx = null; }
  }
  function resetMeter() {
    lo.sum = 0; lo.n = 0;
    if (lo.gain && lo.ctx) lo.gain.gain.setTargetAtTime(1, lo.ctx.currentTime, 0.05);
    // 这首以前测过，就直接按测出来的起点走
    if (S.cur) {
      try {
        var was = Number(localStorage.getItem('dali:loud:' + S.cur.bvid) || 0);
        if (was > 0 && lo.gain && lo.ctx) {
          lo.gain.gain.setTargetAtTime(Math.min(1, TARGET_RMS / was), lo.ctx.currentTime, 0.2);
        }
      } catch (e) {}
    }
  }
  function tick() {
    if (!lo.on || !lo.ctx || au.paused) return;
    var buf = new Float32Array(lo.ana.fftSize);
    lo.ana.getFloatTimeDomainData(buf);
    var sum = 0;
    for (var i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
    var r = Math.sqrt(sum / buf.length);
    if (r < 0.0005) return;
    lo.sum += r; lo.n++;
    var avg = lo.sum / lo.n;
    if (lo.gain) {
      var g = Math.min(1, TARGET_RMS / Math.max(avg, 0.004));
      lo.gain.gain.setTargetAtTime(g, lo.ctx.currentTime, 0.8);
    }
    if (S.cur && lo.n % 8 === 0) {
      try { localStorage.setItem('dali:loud:' + S.cur.bvid, String(avg)); } catch (e) {}
    }
  }
  function startMeter() {
    if (lo.timer) return;
    lo.timer = setInterval(tick, 500);
  }
  function setLoud(v, quiet) {
    lo.on = !!v;
    try { localStorage.setItem(LS_LOUD, lo.on ? '1' : '0'); } catch (e) {}
    if (lo.on) { ensureChain(); startMeter(); }
    if (lo.gain && lo.ctx) {
      lo.gain.gain.setTargetAtTime(lo.on ? Math.min(1, TARGET_RMS / 0.08) : 1, lo.ctx.currentTime, 0.2);
    }
    if (!quiet) toast(lo.on ? '响度归一化已开' : '响度归一化已关');
  }
  window.addEventListener('message', function (e) {
    var d = e.data || {};
    if (d.type === 'dali:music-settings') {
      setLoud(!!d.loud, true);
      setPrefetch(d.prefetch !== false, true);
      // M-486：外壳把「画面播放」也一起推过来——改了当场换内核，不换歌
      if (typeof d.video === 'boolean') {
        try { localStorage.setItem('dali:music-video', d.video ? '1' : '0'); } catch (e) {}
        fetApplySetting(d.video);
      }
    }
    if (d.type === 'dali:music-cache-cleared') pfReset();   // 缓存被清掉了，预取记录也作废
  });
  // M-486：设置页（另一份文档）改了「画面播放」，storage 事件当场换内核，不换歌
  window.addEventListener('storage', function (e) {
    if (!e || e.key !== 'dali:music-video') return;
    fetApplySetting(videoOn());
  });
  var PLAY_SVG = '<svg viewBox="0 0 24 24"><path d="M8 5l11 7-11 7z"/></svg>';
  var PAUSE_SVG = '<svg viewBox="0 0 24 24"><path d="M7 5h4v14H7z"/><path d="M13 5h4v14h-4z"/></svg>';

  // ---------------------------------------------------------------- 侧栏
  // M-182：侧栏按组件层 .nav / .nav-sec / .nav-group /.nav-item 搭；
  // 这里只负责往两个分组里填歌单（封面 + 名字 + 首数），分组开合由 navToggle 管并记在 localStorage。
  var NAV_KEY = 'dali:music:nav';
  function navState() {
    try { return JSON.parse(localStorage.getItem(NAV_KEY) || '{}') || {}; } catch (e) { return {}; }
  }
  // 重开软件要还原每组的开合：默认都展开，用户收起过哪个就记哪个
  function navApply() {
    var st = navState();
    [['pl', 'secPl', 'plGroup'], ['cat', 'secCat', 'catGroup']].forEach(function (t) {
      var sec = el(t[1]), grp = el(t[2]);
      if (!sec || !grp) return;
      var open = st[t[0]] !== false;
      sec.setAttribute('aria-expanded', open ? 'true' : 'false');
      grp.hidden = !open;
    });
  }
  function navToggle(key) {
    var sec = el(key === 'cat' ? 'secCat' : 'secPl');
    var grp = el(key === 'cat' ? 'catGroup' : 'plGroup');
    if (!sec || !grp) return;
    var open = sec.getAttribute('aria-expanded') !== 'true';
    sec.setAttribute('aria-expanded', open ? 'true' : 'false');
    grp.hidden = !open;
    var st = navState();
    st[key] = open;
    try { localStorage.setItem(NAV_KEY, JSON.stringify(st)); } catch (e) {}
  }
  /// 侧栏「我的歌单」右边那个 +（M-188）：在组里就地长出一个输入框，
  /// 回车建歌单并直接进它的连续加歌面板，Esc 收起；不跳「全部歌单」那一页了
  function navNewPl() {
    var grp = el('plGroup');
    if (!grp) return;
    if (el('navNewRow')) { el('navPlName').focus(); return; }
    if (grp.hidden) navToggle('pl');                 // 收起状态先展开，不然输入框看不见
    var row = document.createElement('div');
    row.className = 'nav-newrow';
    row.id = 'navNewRow';
    row.innerHTML = '<input class="input nav-newinput" id="navPlName" type="text" ' +
      'placeholder="新歌单名，回车建" autocomplete="off" aria-label="新歌单名称">';
    grp.insertBefore(row, grp.firstChild);
    var inp = el('navPlName');
    inp.focus();
    var gone = false;
    function close() { if (gone) return; gone = true; var r = el('navNewRow'); if (r) r.remove(); }
    function create() {
      var name = inp.value.trim();
      if (!name) { toast('先起个名字'); inp.focus(); return; }
      close();
      api('music_pl_create', { name: name }).then(function (d) {
        loadLib().then(function () {
          setView('pl', d.id);
          addOpenFor(d.id, true);
          toast('歌单建好了，接着一行一个歌名往里加');
        });
      }).catch(function (e) { toast(e.message); });
    }
    inp.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); create(); }
      else if (e.key === 'Escape') { e.preventDefault(); close(); }
    });
    inp.addEventListener('blur', function () { setTimeout(close, 150); });   // 点别处就收起
  }
  // M-468：侧栏「我的歌单」按最近打开排——最新点开的那本排最上面，没打开过的按原顺序跟在后面。
  // 固定项（我喜欢的音乐 / 听书）在别的组里，不受这个影响。
  var PL_RECENT_KEY = 'dali.music.pl-recent';
  var PL_RECENT_MAX = 30;
  function plRecentList() {
    var raw = '';
    try { raw = localStorage.getItem(PL_RECENT_KEY) || ''; } catch (e) { raw = ''; }
    var arr = [];
    try { arr = JSON.parse(raw); } catch (e) { arr = []; }
    return Object.prototype.toString.call(arr) === '[object Array]'
      ? arr.filter(function (x) { return typeof x === 'string' && x; }) : [];
  }
  function plRecentTouch(id) {
    if (!id) return;
    var arr = plRecentList().filter(function (x) { return x !== id; });
    arr.unshift(id);
    if (arr.length > PL_RECENT_MAX) arr = arr.slice(0, PL_RECENT_MAX);
    try { localStorage.setItem(PL_RECENT_KEY, JSON.stringify(arr)); } catch (e) { /* 存不进就这一次不记 */ }
  }
  function plRecentSort(list) {
    var arr = plRecentList();
    if (!arr.length) return list;
    var rank = {};
    arr.forEach(function (id, i) { if (rank[id] === undefined) rank[id] = i; });
    return list.slice().sort(function (a, b) {
      var ra = rank[a.id], rb = rank[b.id];
      if (ra === undefined && rb === undefined) return 0;   // 都没开过：保持原顺序
      if (ra === undefined) return 1;                        // 开过的排前面
      if (rb === undefined) return -1;
      return ra - rb;
    });
  }
  // M-471：点一本歌单，它会按「最近打开」跳到「我的歌单」最上面（M-468）。
  // 直接换 DOM 是「啪」一下跳到新位置，这里用 FLIP 让它滑过去：先把旧位置量下来，
  // 换完新顺序按差值把行摆回原位、下一帧再回 0，别的行顺着让位。
  function plRects() {
    var map = {};
    var rows = document.querySelectorAll('#plGroup [data-pl], #catGroup [data-pl]');
    for (var i = 0; i < rows.length; i++) {
      // 量「排版位置」而不是 getBoundingClientRect：后者带着正在跑的动画位移，
      // 连点两下会把上一次的中间位置当基准，算出来的差值就不对了
      map[rows[i].dataset.pl] = { top: rows[i].offsetTop, h: rows[i].offsetHeight };
    }
    return map;
  }
  function plFlip(before) {
    if (!before) return;
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    var rows = document.querySelectorAll('#plGroup [data-pl], #catGroup [data-pl]');
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      var old = before[row.dataset.pl];
      if (!old) continue;                        // 新出现的行不参与，免得从别处飞进来
      if (old.h !== row.offsetHeight) continue;  // 行高变了（换字号等）就不动，省得叠着抖
      var dy = old.top - row.offsetTop;
      if (Math.abs(dy) < 1) continue;
      try {
        if (row.__flipAnim) { row.__flipAnim.cancel(); row.__flipAnim = null; }
        row.style.willChange = 'transform';
        var a = row.animate(
          [{ transform: 'translateY(' + dy + 'px)' }, { transform: 'translateY(0)' }],
          { duration: 340, easing: 'cubic-bezier(.22, .61, .36, 1)' }
        );
        row.__flipAnim = a;
        a.onfinish = a.oncancel = function () {
          if (row.__flipAnim === a) { row.__flipAnim = null; row.style.willChange = ''; }
        };
      } catch (e) { /* 老内核不支持 animate 就干脆不动，别让点击出错 */ }
    }
  }

  // M-489：歌单顺序由用户拖动决定。核心里没有排序命令，顺序就像壳层模块顺序那样
  // 存在前端（dali:music-plorder）；存过就按它排，不再按「最近打开」自动跳。
  // 新加进来的歌单没进过顺序表，统一排在末尾。
  var LS_PLORDER = 'dali:music-plorder';
  var plOrderCache = null;
  function plOrder() {
    if (plOrderCache) return plOrderCache;
    try { plOrderCache = JSON.parse(localStorage.getItem(LS_PLORDER) || '[]'); } catch (e) { plOrderCache = []; }
    if (!Object.prototype.toString.call(plOrderCache).includes('Array')) plOrderCache = [];
    return plOrderCache;
  }
  function plOrderSave(ids) {
    plOrderCache = ids.slice();
    try { localStorage.setItem(LS_PLORDER, JSON.stringify(plOrderCache)); } catch (e) {}
  }
  function plOrderSort(list) {
    var ord = plOrder();
    if (!ord.length) return list;
    var rank = {};
    ord.forEach(function (id, i) { if (rank[id] === undefined) rank[id] = i; });
    return list.slice().sort(function (a, b) {
      var ra = rank[a.id], rb = rank[b.id];
      if (ra === undefined && rb === undefined) return 0;
      if (ra === undefined) return 1;
      if (rb === undefined) return -1;
      return ra - rb;
    });
  }
  var plFlipOff = false;      // 删歌单那一次别做位移动画（M-489）
  var plDrag = null, plDragged = false;

  function renderSide() {
    var plBefore = plRects();
    var openPl = S.openPl ? S.lib.playlists.filter(function (p) { return p.id === S.openPl; })[0] : null;
    var byId = {};
    S.lib.songs.forEach(function (s) { byId[s.bvid] = s; });
    // 歌单封面用这个歌单里第一首有封面的歌；一首都没有就用组件层的中性占位，不留空白
    function coverOf(p) {
      for (var i = 0; i < p.bvids.length; i++) {
        var s = byId[p.bvids[i]];
        if (s && s.cover) return s.cover;
      }
      return '';
    }
    function plRow(p) {
      var c = coverOf(p);
      var cov = c
        ? '<span class="nav-item-cover" aria-hidden="true"><img src="' + esc(imgUrl(c)) + '" alt=""></span>'
        : '<span class="nav-item-cover is-empty" aria-hidden="true"></span>';
      return '<button class="nav-item is-child' + (S.view === 'pl' && S.openPl === p.id ? ' is-current' : '') +
        '" type="button" data-pl="' + esc(p.id) + '" title="' + esc(p.name) + ' · 本歌单 ' + p.bvids.length + ' 首">' +
        // M-497：六点柄不参与排版，绝对定位在「行左内距 → 封面」那段留白里，hover 只是出现（不挤动封面与歌数）
        '<span class="pl-grip" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i></span>' +
        cov + '<span class="nav-item-name">' + esc(p.name) + '</span>' +
        '<span class="nav-item-meta">' + p.bvids.length + '</span></button>';
    }
    // M-471：行内容没变、只是顺序变了（点歌单就会这样）时不要整块 innerHTML 重画——
    // 重画会换掉节点，滑过去的动画在下一帧就没了。同一批行只挪位置，节点留着。
    function plSig(p) { return p.name + '\u0001' + p.bvids.length + '\u0001' + (coverOf(p) ? imgUrl(coverOf(p)) : ''); }
    function domSig(r) {
      var n = r.querySelector('.nav-item-name'), m = r.querySelector('.nav-item-meta');
      var img = r.querySelector('.nav-item-cover img');
      return (n ? n.textContent : '') + '\u0001' + (m ? m.textContent : '') + '\u0001' + (img ? img.getAttribute('src') : '');
    }
    function paintPlGroup(box, list, htmls) {
      var cur = [].slice.call(box.querySelectorAll('[data-pl]'));
      var keep = cur.length === list.length;
      var map = {};
      if (keep) {
        cur.forEach(function (r) { map[r.dataset.pl] = r; });
        for (var i = 0; i < list.length; i++) {
          var r0 = map[list[i].id];
          if (!r0 || domSig(r0) !== plSig(list[i])) { keep = false; break; }
        }
      }
      if (!keep) { box.innerHTML = htmls.join(''); return; }
      for (var j = 0; j < list.length; j++) box.appendChild(map[list[j].id]);
      for (var k = 0; k < list.length; k++) {
        map[list[k].id].classList.toggle('is-current', S.view === 'pl' && S.openPl === list[k].id);
      }
    }
    // M-328：「特殊歌单」这一组收两类——按分类一键建出来的（cat），以及带 kind 的特殊歌单。
    // M-379：固定那本（kind:'audio'）两边都不列——它是侧栏里「听书」那条导航项，
    // 不属于「我的歌单」也不是「特殊歌单」，这里只把它从两个分组里摘出去。
    var fx = fixedPl();
    // M-468：「我的歌单」按最近打开排（最新点开的最上面），没打开过的按库里的原顺序跟在后面
    // M-471：特殊歌单那一组也按同一口径排，点哪本哪本进组内最上面
    var mineAll = S.lib.playlists.filter(function (p) { return !p.cat && !isSp(p); });
    var catsAll = S.lib.playlists.filter(function (p) {
      return (p.cat || isSp(p)) && (!fx || p.id !== fx.id);
    });
    // 用户拖过顺序就照存的排；没拖过还是 M-468 的「最近打开」
    var mine = plOrder().length ? plOrderSort(mineAll) : plRecentSort(mineAll);
    var cats = plOrder().length ? plOrderSort(catsAll) : plRecentSort(catsAll);
    // 组里只放歌单本身（M-188 撤掉了「全部歌单 / 全部特殊歌单」两条入口：
    // 我的歌单那组的标题右边带三角和最右的 +，特殊歌单那组只有标题 + 三角）
    paintPlGroup(el('plGroup'), mine, mine.map(plRow));
    paintPlGroup(el('catGroup'), cats, cats.map(plRow));
    if (plFlipOff) plFlipOff = false; else plFlip(plBefore);

    var navs = document.querySelectorAll('.nav-item');
    for (var i = 0; i < navs.length; i++) {
      var v = navs[i].dataset.view;
      // 「全部歌单 / 全部特殊歌单」两条入口 M-188 撤掉了，静态那几条按 data-view 高亮；
      // 歌单行的高亮在 plRow 里按 S.openPl 打，别两处同时亮（M-34）。
      // M-270：没有 data-view 的就是歌单行，这里一个字都别动——原先按 undefined 判定会把
      // plRow 刚打上的 is-current 又摘掉，结果点进歌单看不出任何选中态。
      if (!v) continue;
      navs[i].classList.toggle('is-current', v === S.view && !(v === 'pl' && S.openPl));
    }
  }

  // ---------------------------------------------------------------- 头部
  // M-492：歌单什么时候建的（老库没有 created 就不写这半句，别显示 1970）
  function plCreatedDay(pl) {
    var ms = Number(pl && pl.created) || 0;
    if (!ms) return '';
    var d = new Date(ms);
    return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
  }

  // M-520：歌单封面可以手动换（存 localStorage，键里带歌单 id）；「还原默认封面」删键回到自动拼图
  function plCoverKey(id) { return 'dali:music-plcover:' + id; }
  function plCoverGet(id) {
    try { return localStorage.getItem(plCoverKey(id)) || ''; } catch (e) { return ''; }
  }
  function plCoverSet(id, url) {
    try { if (url) localStorage.setItem(plCoverKey(id), url); else localStorage.removeItem(plCoverKey(id)); } catch (e) {}
  }
  /// M-520：右上三点菜单（批量操作 / 删除歌单 / 替换封面 / 还原默认封面）
  function plHeadMenu(pl) {
    var more = el('plMore'), menu = el('plMenu'), pick = el('plCoverPick');
    if (!more || !menu) return;
    function close() {
      menu.hidden = true;
      if (pick) pick.hidden = true;
      more.setAttribute('aria-expanded', 'false');
    }
    more.onclick = function (e) {
      e.stopPropagation();
      if (menu.hidden) { menu.hidden = false; more.setAttribute('aria-expanded', 'true'); }
      else close();
    };
    menu.onclick = function (e) {
      var b = e.target.closest ? e.target.closest('[data-pact]') : null;
      if (!b) return;
      var act = b.getAttribute('data-pact');
      close();
      if (act === 'batch') { plBatchOn(); return; }
      if (act === 'add') { toggleAdd(pl.id); return; }
      if (act === 'delete') { confirmDelete(pl); return; }
      if (act === 'cover') { plCoverPanel(pl, pick, close); return; }
      if (act === 'cover-reset') {
        plCoverSet(pl.id, '');
        toast('封面已还原成自动那张');
        renderHead();
      }
    };
    // 点菜单外面 / 按 Esc 收起（跟播放层那份一个手感）
    if (!plHeadMenu._bound) {
      plHeadMenu._bound = true;
      document.addEventListener('click', function (e) {
        var m = el('plMenu'), p = el('plCoverPick');
        if (!m || (m.hidden && (!p || p.hidden))) return;
        if (!e.target.closest || !e.target.closest('.pl-hd')) {
          m.hidden = true; if (p) p.hidden = true;
          var bt = el('plMore'); if (bt) bt.setAttribute('aria-expanded', 'false');
        }
      });
      document.addEventListener('keydown', function (e) {
        if (e.key !== 'Escape') return;
        var m = el('plMenu'), p = el('plCoverPick');
        if (m) m.hidden = true;
        if (p) p.hidden = true;
      });
    }
  }
  /// M-520：替换封面——把这首歌单里的歌摆出来当候选（没有封面图的歌不列）
  function plCoverPanel(pl, panel, close) {
    if (!panel) return;
    var byId = {};
    S.lib.songs.forEach(function (s) { byId[s.bvid] = s; });
    var list = pl.bvids.map(function (b) { return byId[b]; }).filter(Boolean)
      .filter(function (s) { return !!s.cover; });
    if (!list.length) { toast('这个歌单里的歌都还没有封面图'); return; }
    var html = '<div class="pl-pick-head">选一张当封面 · 共 ' + list.length + ' 张</div><div class="pl-pick-grid">';
    list.forEach(function (s, i) {
      html += '<button class="pl-pick" type="button" data-i="' + i + '" title="' + esc(s.name || '') + '">' +
        '<img src="' + esc(imgUrl(s.cover)) + '" alt=""></button>';
    });
    html += '</div>';
    panel.innerHTML = html;
    panel.hidden = false;
    panel.onclick = function (e) {
      var b = e.target.closest ? e.target.closest('.pl-pick') : null;
      if (!b) return;
      var s = list[Number(b.getAttribute('data-i'))];
      if (!s || !s.cover) return;
      plCoverSet(pl.id, s.cover);
      close();
      toast('封面已换成《' + (s.name || '这首歌') + '》那张');
      renderHead();
    };
  }

  function renderHead() {
    var h = el('head');
    var pl = S.openPl ? S.lib.playlists.filter(function (p) { return p.id === S.openPl; })[0] : null;
    if (S.view === 'pl' && pl) {
      var byId = {};
      S.lib.songs.forEach(function (s) { byId[s.bvid] = s; });
      var covers = pl.bvids.map(function (b) { return byId[b]; }).filter(Boolean)
        .map(function (s) { return s.cover; }).filter(Boolean).slice(0, 4);
      var c = '<div class="collage' + (covers.length === 1 ? ' one' : '') + '">';
      if (covers.length) covers.forEach(function (u) { c += '<img src="' + esc(imgUrl(u)) + '" alt="">'; });
      else c += '<img src="' + NOTE_IMG + '" alt="">';
      c += '</div>';
      // M-520：歌单页头改造（用户六条）。占位图只在歌单里真有歌时才可当封面候选，
      // 没有封面就用自动那张，别拿 NOTE_IMG 当「替换封面」的目标。
      var coverNow = plCoverGet(pl.id);
      if (coverNow) {
        c = '<div class="collage one"><img src="' + esc(imgUrl(coverNow)) + '" alt=""></div>';
      }
      // 这个歌单是从哪个收藏夹链接搬来的（M-195）：不是就整块不占位
      var src = (pl.src || '').trim();
      // M-379：固定那本（听书）不再以歌单页出现（它是导航项），这里按普通歌单画
      var subTxt = '本歌单 ' + pl.bvids.length + ' 首';
      var day = plCreatedDay(pl);
      // M-520：右栏四行——标题 / 本歌单 N 首 / 创建时间与收藏夹提示 / B 站网址；
      // 页头底部「播放全部（强调色）＋ 更多」，加歌也收进「更多」。
      // 用户 2026-12-04 定死：**网址永远是这些信息的最后一行、并且靠左对齐**，
      // 不要再像 M-195 那样把它甩到右端（那条 margin-left:auto 已删）。后面改页头的人照着这条走。
      h.innerHTML = '<div class="hd pl-hd">' + c +
        '<div class="info">' +
        '<div class="h1"><span id="plTitle">' + esc(pl.name) + '</span>' +
        '<button class="h1-edit" id="plRename" type="button" title="给歌单改名" aria-label="给歌单改名">' +
        '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 20h4L19.6 8.9a2.1 2.1 0 0 0-3-3L5.5 17v3z"/><path d="M14.9 7.6l3 3"/></svg>' +
        '</button></div>' +
        '<div class="pl-sub">' + esc(subTxt) + '</div>' +
        '<div class="pl-created-row">' +
        (day ? '<span class="pl-created">创建于 ' + day + '</span>' : '') +
        '<span class="pl-note" id="plNote" hidden></span>' +
        '</div>' +
        (src ? '<a class="pl-src" id="plSrc" href="' + esc(src) + '" title="' + esc(src) +
          ' 点开在浏览器里看这个收藏夹">' + esc(src) + '</a>' : '') +
        '<div class="pl-acts">' +
        '<button class="btn pl-playall" id="plPlayAll">播放全部</button>' +
        '<span class="pl-morewrap">' +
        '<button class="pl-more" id="plMore" type="button" title="更多操作" aria-label="更多操作" aria-haspopup="menu" aria-expanded="false">' +
        '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="5" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="12" cy="19" r="1.6"/></svg>' +
        '</button>' +
        '<div class="pl-menu" id="plMenu" role="menu" hidden>' +
        '<button class="pl-menu-item" type="button" role="menuitem" data-pact="add">' +
        (S.addPl === pl.id ? '收起加歌' : '＋ 加歌') + '</button>' +
        '<button class="pl-menu-item" type="button" role="menuitem" data-pact="batch">批量操作</button>' +
        '<button class="pl-menu-item" type="button" role="menuitem" data-pact="delete">删除歌单</button>' +
        '<button class="pl-menu-item" type="button" role="menuitem" data-pact="cover">替换封面</button>' +
        '<button class="pl-menu-item" type="button" role="menuitem" data-pact="cover-reset">还原默认封面</button>' +
        '</div>' +
        '<div class="pl-cover-pick" id="plCoverPick" hidden></div>' +
        '</span>' +
        '</div></div></div>';
      if (el('plSrc')) el('plSrc').onclick = function (ev) {
        ev.preventDefault();
        // M-245：这本收藏夹要登录才看得见时，别开浏览器（没登录会落到 B 站首页），
        // 直接走程序自己的登录窗，登完回到这本来
        var st = S.favSync[pl.id];
        if (favNeedLogin(st)) { favLogin(src); return; }
        api('open_url', { url: src }).catch(function (e) { toast((e && e.message) || '打不开'); });
      };
      paintFavNote();
      if (el('plAbLog')) el('plAbLog').onclick = abLogOpen;   // M-319：有声书歌单才有的入口
      el('plRename') && (el('plRename').onclick = function () { startRename(pl); });
      // M-492：播放全部 = 把这本当队列从头放
      el('plPlayAll') && (el('plPlayAll').onclick = function () {
        if (!pl.bvids.length) return;
        adoptRows();
        cutSong(0, { why: 'list' });
      });
      // M-520：批量 / 删除 / 替换封面 / 还原默认封面 都收进右上三点菜单
      plHeadMenu(pl);
      return;
    }
    if (S.view === 'home') {
      /* M-235：首页顶上一行标题、右上角「换一换」。副标题就说清这次拿的是什么、
         拿到了几首——没拉到就直说，不放旧数据 */
      var hn = Math.min(S.home.list.length, homeHide || S.home.list.length);
      var hsub = S.home.loading ? '正在挑一批新的…'
        : (S.home.err ? '这次没拿到推荐'
          : (hn ? '音乐区首页推荐里这 ' + hn + ' 首 · 每次进来都是一批新的'
            : '这批没拉到'));
      h.innerHTML = '<div class="hd"><div class="info"><div class="h1">首页</div>' +
        '<div class="sub">' + hsub + '</div></div></div>';
    } else if (S.view === 'pick') {
      /* M-208：推荐页两段（精选推荐 / 音乐区分类），音乐区按栏数报个数
         M-212：进了「全部」列表就把页头让给列表自己那条返回栏，不重复两个标题 */
      h.innerHTML = S.all ? '' : '<div class="hd"><div class="info"><div class="h1">精选</div>' +
        '<div class="sub">精选推荐 · 音乐区 ' + (S.zone.tabs.length || 8) + ' 个分类' +
        ' · 资料库 ' + S.lib.songs.length + ' 首</div></div></div>';
    } else if (S.view === 'like') {
      var n = S.lib.songs.filter(function (s) { return s.liked; }).length;
      h.innerHTML = '<div class="hd"><div class="info"><div class="h1">我喜欢的音乐</div>' +
        '<div class="sub">' + n + ' 首</div></div></div>';
    } else if (S.view === 'listen') {
      /* M-379：听书——固定那本 kind:'audio' 的列表行页头，跟「我喜欢的音乐」同一套写法。
         没书时这句引导要能照着做：去搜索找有声书、点「添加」 */
      var lb = fixedPl();
      var ln = lb ? lb.bvids.length : 0;
      h.innerHTML = '<div class="hd"><div class="info"><div class="h1">听书</div>' +
        '<div class="sub">' + (ln
          ? ln + ' 首 · 你自己搜来加进来的书，只有这里的记听书进度'
          : '还没有加书 · 在搜索里找到有声书，点「添加」就会到这里') + '</div></div>' +
        (ln ? '<div class="acts"><button class="btn" id="lnLog">听书记录</button></div>' : '') +
        '</div>';
      if (el('lnLog')) el('lnLog').onclick = abLogOpen;
    } else if (S.view === 'search') {
      /* M-186：页内不再有输入框，只留一行说明——把关键词也写在这，一眼能对上顶栏框里的词 */
      var ssub = !S.searching ? '在顶上那个搜索框里输入歌名或歌手，回车就搜'
        : (!S.searchDone ? '正在搜索「' + esc(S.q) + '」…'
          : (S.rows.length ? '搜索找到 ' + S.rows.length + ' 首 · ' + esc(S.q)
            : '没有找到「' + esc(S.q) + '」，换个关键词试试'));
      h.innerHTML = '<div class="hd"><div class="info"><div class="h1">搜索</div>' +
        '<div class="sub">' + ssub + '</div></div></div>';
    } else if (S.view === 'pl') {
      var mineN = S.lib.playlists.filter(function (p) { return !p.cat && !isSp(p); }).length;
      h.innerHTML = '<div class="hd"><div class="info"><div class="h1">我的歌单</div>' +
        '<div class="sub">' + mineN + ' 个歌单</div></div></div>';
    } else if (S.view === 'catpl') {
      var catN = S.lib.playlists.filter(function (p) { return p.cat || isSp(p); }).length;
      h.innerHTML = '<div class="hd"><div class="info"><div class="h1">特殊歌单</div>' +
        '<div class="sub">' + catN + ' 个歌单 · 按分类一键建出来的，和有声音书这类特殊歌单</div></div></div>';
    } else if (S.view === 'bv') {
      h.innerHTML = '<div class="hd"><div class="info"><div class="h1">导入 BV 号</div>' +
        '<div class="sub">一行一个，或整段分享文案</div></div></div>';
    }
  }

  function startRename(pl) {
    var h1 = el('plTitle');
    if (!h1) return;
    // M-421：固定那本（听书）不能改名，先把话说清，别让人对着输入框改完再被后端回绝
    if (pl && pl.kind === 'audio') { toast('「听书」是固定歌单，改不了名'); return; }
    var input = document.createElement('input');
    input.type = 'text'; input.value = pl.name;
    input.style.cssText = 'font-size:20px;font-weight:700;padding:2px 6px;width:100%';
    h1.replaceWith(input);
    input.focus(); input.select();
    function done(save) {
      if (save && input.value.trim() && input.value.trim() !== pl.name) {
        api('music_pl_rename', { id: pl.id, name: input.value.trim() }).then(function () {
          toast('已改名'); loadLib();
        }).catch(function (e) { toast(e.message); });
      } else {
        renderHead();
      }
    }
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') done(true);
      if (e.key === 'Escape') done(false);
    });
    input.addEventListener('blur', function () { done(true); });
  }

  function confirmDelete(pl) {
    // M-421：固定那本（听书，kind:'audio'）删不掉——与其等后端回绝，不如当场说清怎么清
    if (pl && pl.kind === 'audio') {
      toast('「听书」是固定歌单，删不掉；想把书清掉就在听书页一本本移出');
      return;
    }
    // M-520：改走通用居中确认弹窗（design/dialog.js），不再用「点一次变确认、3 秒内再点」那套
    askConfirm('删除歌单', '「' + pl.name + '」和里面的 ' + pl.bvids.length + ' 首会一起删掉，歌本身还在资料库里。', '删除')
      .then(function (ok) {
        if (!ok) return;
        api('music_pl_delete', { id: pl.id }).then(function () {
          // M-489：删掉一行后，下面的歌单跟着往上补位；这一次不做滑动动画（用户嫌跳）
          plFlipOff = true;
          toast('已删除'); S.openPl = null; S.view = 'pl'; loadLib();
        }).catch(function (e) { toast(e.message); });
      });
  }

  // #region 歌单批量
  // M-492：歌单批量选择——勾选、整批移出、整批加到别的歌单。
  // 只在「打开某一本歌单」时可用；退出这本或换页自动收掉（renderTable 开头兜底）。
  var BATCH = null;              // { plId, sel: { bvid: 1 } }
  function plBatchPl() {
    if (!BATCH) return null;
    return S.lib.playlists.filter(function (p) { return p.id === BATCH.plId; })[0] || null;
  }
  function plBatchN() { return BATCH ? Object.keys(BATCH.sel).length : 0; }
  function plBatchRows() {
    return (S.rows || []).filter(function (it) { return it && it.bvid && BATCH && BATCH.sel[it.bvid]; });
  }
  function plBatchPaintBar() {
    var bar = el('plBatchBar');
    if (!bar) return;
    bar.hidden = !BATCH;
    el('list').classList.toggle('is-batch', !!BATCH);
    if (!BATCH) return;
    var n = plBatchN(), total = (S.rows || []).length;
    el('plBatchN').textContent = '已选 ' + n + ' 首';
    el('plBatchAll').textContent = total && n >= total ? '取消全选' : '全选';
    el('plBatchRm').disabled = !n;
    el('plBatchTo').disabled = !n;
  }
  function plBatchOn() {
    if (!S.openPl) return;
    BATCH = { plId: S.openPl, sel: {} };
    renderTable(); renderHead(); plBatchPaintBar();
  }
  function plBatchOff() {
    BATCH = null;
    renderTable(); renderHead(); plBatchPaintBar();
  }
  function plBatchToggle(i) {
    var it = S.rows && S.rows[i];
    if (!it || !it.bvid || !BATCH) return;
    var on = !BATCH.sel[it.bvid];
    if (on) BATCH.sel[it.bvid] = 1;
    else delete BATCH.sel[it.bvid];
    // 只改这一行的勾：不重画整张表，免得点第二行时第一行已经失效、滚动位置也跳
    var row = el('list').querySelector('.srow[data-i="' + i + '"]');
    if (row) {
      row.classList.toggle('is-sel', on);
      var c = row.querySelector('.srow-chk');
      if (c) c.classList.toggle('is-on', on);
    }
    plBatchPaintBar();
  }
  function plBatchAll() {
    if (!BATCH) return;
    var rows = S.rows || [];
    var all = rows.length && rows.every(function (it) { return it && it.bvid && BATCH.sel[it.bvid]; });
    BATCH.sel = {};
    if (!all) rows.forEach(function (it) { if (it && it.bvid) BATCH.sel[it.bvid] = 1; });
    renderTable(); plBatchPaintBar();
  }
  function plBatchRemove() {
    var pl = plBatchPl(), rows = plBatchRows();
    if (!pl || !rows.length) return;
    askConfirm('从本歌单移除',
      '选中的 ' + rows.length + ' 首会从《' + pl.name + '》移出；资料库里还在，别的歌单不受影响。', '移除')
      .then(function (ok) {
        if (!ok) return;
        var seq = Promise.resolve();
        rows.forEach(function (it) {
          seq = seq.then(function () {
            return api('music_pl_remove', { id: pl.id, bvid: it.bvid }).catch(function () {});
          });
        });
        seq.then(function () {
          toast('已从《' + pl.name + '》移出 ' + rows.length + ' 首');
          BATCH.sel = {};
          return loadLib().then(function () {
            renderTable(); renderHead(); renderSide(); plBatchPaintBar();
          });
        });
      });
  }
  function plBatchAddTo() {
    var rows = plBatchRows();
    if (!rows.length) return;
    pickBvids = rows.map(function (it) { return it.bvid; });
    openPlPickBatch();
  }
  // #endregion 歌单批量

  // ---------------------------------------------------------------- 工具条
  function renderToolbar() {
    var t = el('toolbar');
    t.hidden = false;
    if (S.view === 'search') {
      // 搜索页不再自带输入框和「搜索」按钮（M-186）：前提词、结果数都在 #head 那行，
      // 输入框只有顶栏那一只，回车 / 点放大镜都是走 topSearch。
      t.hidden = true;
      t.innerHTML = '';
    } else if (S.view === 'pl' && !S.openPl) {
      // 从这里建歌单：点一下就地变成名字输入，建好直接进连续加歌（不再用底部按钮的弹窗）
      t.innerHTML = '<div class="plnewbar">' +
        '<button class="btn btn-primary" id="newPl">＋ 新建歌单</button>' +
        '<span class="plnewhint" id="plNewHint">建好以后一行一个歌名，连着往里加</span>' +
        '<span class="plnewform" id="plNewForm" hidden>' +
        '<input class="input" type="text" id="plName" placeholder="给歌单起个名字，回车建好" autocomplete="off">' +
        '<button class="btn btn-primary" id="plNewOk">建好</button>' +
        '<button class="btn" id="plNewCancel">取消</button>' +
        '</span></div>';
      el('newPl').onclick = showNewPlForm;
      el('plNewOk').onclick = function () { createPlaylist(); };
      el('plNewCancel').onclick = function () { hideNewPlForm(); };
      el('plName').addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); createPlaylist(); }
        else if (e.key === 'Escape') { e.preventDefault(); hideNewPlForm(); }
      });
    } else if (S.view === 'pl' && S.openPl) {
      // 歌单里：连续加歌面板（点「＋ 加歌」展开）
      if (S.addPl === S.openPl) { renderAddPanel(); } else { t.hidden = true; t.innerHTML = ''; }
    } else if (S.view === 'bv') {
      t.innerHTML = '<textarea class="input" id="bvText" style="width:100%;height:64px;resize:none" ' +
        'placeholder="BV1xx411c7mD，一行一个，或整段分享文案"></textarea>' +
        '<button class="btn btn-primary" id="bvGo">导入</button>';
      el('bvGo').onclick = doImportBv;
    } else {
      t.hidden = true;
      t.innerHTML = '';
    }
  }

  // ---------------------------------------------------------------- 列表
  // M-142：主文本是「真歌名 + 歌手」，原视频标题小一号、弱色跟在后面。
  // 老资料库里的 alias 可能是「真名 · 视频标题」拼起来的，这里拆开显示，不改库里的数据。
  function nameParts(it) {
    var a = (it.alias || '').trim();
    var v = (it.title || '').trim();
    if (a.indexOf(' · ') > 0) {
      var p = a.split(' · ');
      var head = p.shift().trim();
      var tail = p.join(' · ').trim();
      // 只拆老格式「真名 · 视频标题」（后半段就是这首歌的视频标题），用户自己改的名字原样保留
      if (!v || tail === v) {
        a = head;
        if (!v) v = tail;
      }
    }
    var s = a ? (it.singer || '').trim() : '';
    return {
      main: a || v || '（无标题）',
      singer: s,
      // M-300：原视频标题按「来源」单独带走，别再拿它跟歌名/UP 名做字符串比较——
      // 没识别出真歌名时歌名就是它，两个字符串必然相等，以前就会被判成「重复」整列不画。
      video: v || ''
    };
  }
  // ---- 歌曲行（M-173）：五个渲染口共用组件层 .srow 的骨骼，本模块只提供内容
  function srowBars() {
    return '<span class="srow-bars"><span></span><span></span><span></span></span>';
  }
  function srowMore(it) {
    return '<button class="srow-btn" data-act="more" data-b="' + esc(it.bvid || '') + '" title="更多操作">' +
      '<svg viewBox="0 0 24 24" fill="currentColor" stroke="none">' +
      '<circle cx="5.5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="18.5" cy="12" r="1.6"/>' +
      '</svg></button>';
  }
  /// 窄档判定：容器（.app）实测宽度 ≤ 620。窄档下歌行只留三枚按钮，
  /// 「序号」「时长」两列直接不生成（不是 display:none，DOM 里也不存在，M-257）
  /// 一次渲染要问几十次，按 120ms 缓存，避免每行都去量布局
  var _narrowCache = { at: 0, v: false };
  function isNarrow() {
    var now = Date.now();
    if (now - _narrowCache.at < 120) return _narrowCache.v;
    var root = document.querySelector('.app');
    var v = !!root && root.getBoundingClientRect().width <= 620;
    _narrowCache.at = now;
    _narrowCache.v = v;
    return v;
  }
  function srow(o) {
    var art = o.cover ? '<img src="' + esc(o.cover) + '" alt="">' : '<img src="' + NOTE_IMG + '" alt="">';
    var narrow = isNarrow();
    return '<div class="srow' + (o.cls || '') + '"' + (o.attrs || '') + '>' +
      (o.chk === true || o.chk === false
        ? '<div class="srow-chk' + (o.chk ? ' is-on' : '') + '"><i>' +
          '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.2 8.6l3.1 3.1 6.5-6.6"/></svg>' +
          '</i></div>'
        : (narrow ? '' : '<div class="srow-idx">' + ((o.cls || '').indexOf('is-playing') >= 0 ? srowBars() : '<span class="num">' + (o.idx === undefined ? '' : o.idx) + '</span>') +
          '<button class="srow-play" type="button" title="播放" aria-label="播放">' +
            '<svg viewBox="0 0 10 12" aria-hidden="true"><path d="M1 1l8 5-8 5z"/></svg>' +
          '</button>' +
        '</div>')) +
      '<div class="srow-art">' + art + '</div>' +
      '<div class="srow-main">' +
        '<div class="srow-title"><span class="srow-name">' + (o.name || '') + '</span>' +
          /* M-414：失效徽标是独立元素，绝不拼进歌名——重新搜索要拿原名去搜 */
          (o.deadTag ? '<span class="srow-dead-tag">' + esc(o.deadTag) + '</span>' : '') +
          (o.tag ? '<span class="srow-tag">' + esc(o.tag) + '</span>' : '') + '</div>' +
        (o.sub || o.views
          ? '<div class="srow-sub">' + nameBadge(o.subKind, o.sub || '') + viewsOf(o.views) + '</div>'
          : '<div class="srow-sub"></div>') +
      '</div>' +
      /* M-414：失效行右边这一块常显，跟 hover 才出来的三枚分开（中间一条竖线隔开） */
      (o.deadAct ? '<div class="srow-deadbox">' + o.deadAct + '</div>' : '') +
      '<div class="srow-act">' + (o.acts || '') + '</div>' +
      (narrow ? '' : '<div class="srow-when">' + (o.when || '') + '</div>') +
    '</div>';
  }
  function rowHtml(it, i, acts) {
    var on = S.cur && S.cur.bvid === it.bvid ? ' is-playing is-current' : '';
    /* M-413：这首在 B 站已经没了——歌名和行都留着，行右边常显一枚「重新搜索」，
       点了走跟「更多」菜单里那一个完全相同的 rsOpen（不复制一份实现） */
    if (it.dead) on += ' is-dead';
    var deadBtn = it.dead
      ? '<button class="srow-btn srow-rs" type="button" data-act="research" data-b="' +
        esc(it.bvid || '') + '" title="' + esc(deadWhy(it.reason)) + '，重新搜一条替上">重新搜索</button>'
      : '';
    var np = nameParts(it);
    var sel = !!(BATCH && it && it.bvid && BATCH.sel[it.bvid]);
    return srow({
      cls: on + (sel ? ' is-sel' : ''), attrs: ' data-i="' + i + '"', idx: i + 1,
      chk: BATCH ? sel : null,
      cover: it.dead ? NOTE_IMG : (imgUrl(it.cover, '@80w_80h_1c.webp') || NOTE_IMG),   // M-414：失效的行一律灰占位；M-566：歌行格子只有 43px，取 80 见方，别再拉 320×180
      name: ttHtml(np.main),
      sub: np.singer || it.author || '',
      subKind: np.singer ? 'singer' : 'up',
      // M-397：UP 名右边跟一枚播放量（库里没记过就是 0，viewsOf 会整块不画）
      views: it.play || 0,
      when: it.dead ? '--:--' : esc(durText(it.duration)),
      // M-414 / M-418：徽标跟歌名并排，文字按原因来（已失效 / 充电专属 / 需登录 / 大会员专属 / 预告），
      // 它是独立元素，不写进 alias/title
      deadTag: it.dead ? deadText(it.reason) : '',
      // M-414：「重新搜索」单独一块常显；下面那三枚照旧只在 hover / focus 时出来
      deadAct: deadBtn,
      // M-348：行尾只留「加入歌单 / 加入或移出 / 更多」三枚，点赞投币从行里删掉（播放条那边照旧）
      acts: (acts || '') + srowMore(it)
    });
  }

  function renderTable() {
    // M-431：试听期间列表按原队列画着不动（临时队列只有一首，重画会把整张歌单缩成一行）
    if (TMPQ.on) return;
    // M-492：批量状态只属于当前打开的那本歌单，换页/退出就清掉
    if (BATCH && (S.view !== 'pl' || !S.openPl)) {
      BATCH = null;
      el('plBatchBar').hidden = true;
      el('list').classList.remove('is-batch');
    }
    renderTableBody();
    /* M-357：列表每次重画都换掉了行，「第几 P」条要从旧行里搬回正在放的那一行；
       页面里没有正在放的那一行（首页、搜索、歌单目录…）就整条收起来 */
    abPickSync(S.idx >= 0 ? S.items[S.idx] : null);
    /* M-371：字幕入口同样每次重画都搬回正在放那一行（没在放就收起来） */
    subSync(S.idx >= 0 ? S.items[S.idx] : null);
    /* M-390：全文入口跟在字幕右边，判据一样（只在听书里露，没在放就收起） */
    trbSync(S.idx >= 0 ? S.items[S.idx] : null);
    /* M-440：听书那页的时长列要放宽（整本时长是 999:59:59 这种长串），别页照旧 */
    bookColsPaint();
  }
  function renderTableBody() {
    var box = el('list');
    var thead = el('thead');
    /* M-352：有声书的「第几 P」悬浮条只存在于有声书歌单页，离开就收起来（列表重画时也顺手收掉弹层） */
    // M-352 返修：条子不再绑「有声书歌单」，只跟正在放的那一首走——换页、离开歌单都别把它弄丢，
    // 只有换到不是多P 的歌时由 abPickSync 收起
    if (S.idx < 0) abPickHide();
    /* M-288：「换一换」在首页之外一律收起，免得上一个页的按钮留在新页上 */
    var rail0 = el('homeRail');
    if (rail0 && S.view !== 'home') rail0.hidden = true;
    if (S.view === 'search') { renderSearch(); return; }
    if (S.view === 'home') {
      thead.hidden = true;
      box.innerHTML = homeFeed();
      /* M-288：整块重画之后按钮要重新贴回卡片区（网格节点换了，原来那次摆位已经作废） */
      requestAnimationFrame(function () { homeRailPlace(); });
      return;
    }
    if (S.view === 'pick') {
      thead.hidden = true;
      /* M-212：点过卡头「全部」就整块换成这张卡的全量列表 */
      box.innerHTML = S.all ? allList() : pickView();
      if (!S.all) scrollToCur();
      return;
    }
    var rows = S.rows || [];                           // M-477：画的是浏览列表，不是播放队列

    if (S.view === 'pl' && !S.openPl) {
      var mine = S.lib.playlists.filter(function (p) { return !p.cat && !isSp(p); });
      thead.hidden = true;
      box.innerHTML = mine.length
        ? mine.map(function (p) {
          return '<div class="row" role="button" tabindex="0" data-openpl="' + esc(p.id) + '"><span class="row-main"><span class="row-title">' + esc(p.name) +
            '</span></span><span class="row-meta">' + p.bvids.length + ' 首</span></div>';
        }).join('')
        : '<div class="empty">还没有歌单，点上面「＋ 新建歌单」起一个</div>';
      return;
    }
    if (S.view === 'catpl') {
      // 特殊歌单（M-328 改名而来）：按分类一键建出来的 + 带 kind 的特殊歌单
      // （目前的「有声书」就在这）。点行进去都是普通歌单页。
      var cats = S.lib.playlists.filter(function (p) { return p.cat || isSp(p); });
      thead.hidden = true;
      box.innerHTML = cats.length
        ? cats.map(function (p) {
          return '<div class="row" role="button" tabindex="0" data-openpl="' + esc(p.id) + '"><span class="row-main"><span class="row-title">' + esc(p.name) +
            '</span></span><span class="row-meta">' + p.bvids.length + ' 首</span></div>';
        }).join('')
        : '<div class="empty">还没有特殊歌单。去「歌曲分类」里选一个歌单，点「一键按分类建歌单」；有声书页的「添加」也会建一个。</div>';
      return;
    }
    if (S.view === 'bv') {
      thead.hidden = true;
      box.innerHTML = '<div class="empty">粘到上面的框里，点导入</div>';
      return;
    }

    thead.hidden = false;
    if (!rows.length) {
      // 空歌单：别只留一句「还是空的」，给两个能立刻走的下一步
      if (S.view === 'listen') {
        box.innerHTML = '<div class="empty"><div class="empty-title">还没有加书</div>' +
          '<div class="empty-actions">' +
          '<button class="btn btn-primary" data-empty="search">去搜索找有声书</button>' +
          '</div></div>';
        return;
      }
      if (S.view === 'pl' && S.openPl) {
        box.innerHTML = '<div class="empty"><div class="empty-title">这个歌单还是空的</div>' +
          '<div class="empty-actions">' +
          '<button class="btn btn-primary" data-empty="add">一行一个歌名加歌</button>' +
          '<button class="btn" data-empty="search">去搜索</button>' +
          '<button class="btn" data-empty="import">去导入歌单</button>' +
          '</div></div>';
        return;
      }
      box.innerHTML = '<div class="empty">' +
        (S.view === 'like' ? '还没有喜欢的歌，播放时点底栏那颗心' :
            S.view === 'search' ? '搜点什么试试' : '这个歌单还是空的') + '</div>';
      return;
    }
    var html = '';
    for (var i = 0; i < rows.length; i++) {
      var it = rows[i], acts = '';
      acts = '<button class="srow-btn" data-act="pladd" data-b="' + esc(it.bvid) + '" title="加入歌单">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 5.5v13M5.5 12h13"/></svg></button>';
      if (S.view === 'like' || S.view === 'pick') {
        acts += '<button class="srow-btn" data-act="unlike" data-b="' + esc(it.bvid) + '" title="' +
          (it.liked ? '取消喜欢' : '喜欢') + '">' + heartSvg(it.liked) + '</button>';
      } else if (S.view === 'pl' && S.openPl) {
        acts += '<button class="srow-btn" data-act="rmpl" data-b="' + esc(it.bvid) + '" title="移出歌单">✕</button>';
      } else if (S.view === 'listen') {
        acts += '<button class="srow-btn" data-act="rmpl" data-b="' + esc(it.bvid) + '" title="移出听书">✕</button>';
      }
      html += rowHtml(it, i, acts);
    }
    box.innerHTML = html;
    scrollToCur();
    if (S.view === 'listen') setTimeout(fillBookLens, 0);   // M-402
  }

  /// 搜索页：空框给引导（并标清下面的列表是「我的歌曲」不是结果），搜索中给加载态，搜不到给空态
  /// M-382：行尾那颗加号跟别处同一个动作——弹「加入歌单」面板，不再往看不见的内部库里塞
  function searchAddBtn(it) {
    return '<button class="srow-btn" data-act="pladd" data-b="' + esc(it.bvid) + '" title="加入歌单">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 5.5v13M5.5 12h13"/></svg></button>';
  }
  function renderSearch() {
    var box = el('list'), thead = el('thead');
    if (!S.searching) {
      thead.hidden = true;
      var n = S.rows.length;
      var h = '<div class="sguide"><div class="sg-t">输入歌名或歌手，开始搜索</div>' +
        '<div class="sg-s">在 B 站找歌，按回车或停一下就开始搜。下面的列表是我的歌曲，不是搜索结果。</div></div>';
      if (n) {
        h += '<div class="ssec"><span class="ss-t">我的歌曲</span>' +
          '<span class="ss-n">' + n + ' 首 · 不是搜索结果，点一首直接放</span></div>';
        for (var i = 0; i < n; i++) h += rowHtml(S.rows[i], i, searchAddBtn(S.rows[i]));
      } else {
        h += '<div class="empty">我的歌曲还是空的，搜到喜欢的点「＋」加进来</div>';
      }
      box.innerHTML = h;
      var pg1 = pageBox();
      if (pg1 && pg1.scrollTop) pg1.scrollTop = 0;
      scrollToCur();     // M-143：我的歌曲里如果正在放的那首在，进搜索页也把它露出来
      return;
    }
    thead.hidden = false;
    if (!S.searchDone) {
      box.innerHTML = '<div class="searching"><span class="spn"></span>正在搜索「' + esc(S.q) + '」…</div>';
      return;
    }
    if (!S.rows.length) {
      box.innerHTML = '<div class="sempty"><div class="se-t">没找到「' + esc(S.q) + '」</div>' +
        '<div class="se-s">' + esc(S.searchErr || '换个关键词试试，或者只搜歌名 / 歌手名') + '</div></div>';
      return;
    }
    var html = '';
    for (var j = 0; j < S.rows.length; j++) html += rowHtml(S.rows[j], j, searchAddBtn(S.rows[j]));
    box.innerHTML = html;
    var pg2 = pageBox();
    if (pg2) pg2.scrollTop = 0;
    scrollToCur();       // M-143：搜索结果里正好有当前播放那首时，也滚到它
  }

  function rankRow(it, i) {
    var on = S.cur && S.cur.bvid === it.bvid ? ' is-playing is-current' : '';
    return srow({
      cls: ' rrow' + on, attrs: ' data-rk="' + i + '" data-b="' + esc(it.bvid || '') + '"',
      idx: esc(String(it.rank || i + 1)),
      cover: imgUrl(it.cover) || NOTE_IMG,
      name: ttHtml(it.title || '（无标题）'),
      sub: it.singer || it.up || '',
      subKind: it.singer ? 'singer' : 'up',
      when: esc(durText(it.duration)),
      acts: '<span class="rkheat">' + esc(fmtHeat(it.heat)) + '</span>' + srowMore(it)
    });
  }

  /// 首页卡里的精简行（M-199）：只留 封面 28 / 歌名 / 歌手 / 右端一个数字，
  /// 没有原视频、UP 主、时长那几列；行高 46，悬停时序号位换成 ▶。
  /// 这是给首页卡片的说新变体，歌曲列表页的 .srow 本体不动。
  function lrow(o) {
    /// M-211：画不画名次列由卡片来源显式决定（`showRank`），不看 `rank` 有没有值——
    /// 音乐区的分类接口本来就按顺序补了 rank，套用「有没有 rank」会让 8 张分类卡都长出
    /// 一列名次。音乐榜传 showRank: true，分类卡传 false，新歌速递本来就没 rank。
    var ranked = !!(o.rank && o.showRank !== false);
    var cls = 'lrow' + (ranked ? ' has-rank' : '') + (o.cls || '');
    /// 播放按钮：有名的放名次格里（悬停把数字换成 ▶）；没名次列的放封面上（悬停盖住封面）
    var play = '<button class="lrow-play" type="button" title="播放" aria-label="播放">' +
      '<svg viewBox="0 0 10 12" aria-hidden="true"><path d="M1 1l8 5-8 5z"/></svg>' +
    '</button>';
    return '<div class="' + cls + '"' + (o.attrs || '') + '>' +
      (ranked ? '<div class="lrow-idx">' +
        '<span class="num">' + esc(String(o.rank)) + '</span>' +
        (o.trend ? '<span class="lrow-trend ' + o.trend.cls + '">' + o.trend.t + '</span>' : '') +
        play +
      '</div>' : '') +
      '<div class="lrow-art"><img src="' + esc(o.cover || NOTE_IMG) + '" alt="" loading="lazy">' +
        (ranked ? '' : play) +
      '</div>' +
      '<div class="lrow-main">' +
        '<div class="lrow-name">' + (o.name || '') + '</div>' +
        '<div class="lrow-sub">' + nameBadge(o.subKind, o.sub) + '</div>' +
      '</div>' +
      '<div class="lrow-num">' + (o.num || '') +
        (o.bvid ? '<button class="lrow-add" type="button" data-act="pladd" data-b="' + esc(o.bvid) +
          '" title="加入歌单" aria-label="加入歌单">＋</button>' : '') +
      '</div>' +
    '</div>';
  }

  /// 推荐（M-208）：一页两段、整页左对齐——上「精选推荐」（新歌速递 + 音乐榜各一张小卡），
  /// 下「音乐区分类」（8 个分类各一张小卡）。每张卡正好 5 行、卡内不滚；一行最多 3 张、窄了自动减。
  function pickView() {
    ensureCards();
    ensureZones();
    if (!S.lib.songs.length && !S.rank.list.length && !S.nw.list.length && !S.hw.list.length) {
      return '<div class="empty">还没有歌，去搜一搜或导入歌单</div>';
    }
    return '<div class="home">' +
      '<section class="home-sec">' +
        '<div class="home-sec-title">精选推荐</div>' +
        '<div class="home-grid">' + newCard() + rankCard() + '</div>' +
      '</section>' +
      '<section class="home-sec">' +
        '<div class="home-sec-title">音乐区分类</div>' +
        '<div class="home-grid">' + zoneCards() + '</div>' +
      '</section>' +
    '</div>';
  }

  // ---------------------------------------------------------------- 首页（M-235 / M-237 / M-238）
  /// 首页：一屏歌卡。数据来自 B 站音乐区综合榜里「时长 60 秒以上、10 分钟以内」的那批，
  /// 内核每批给 30 条——每次进首页、每次点「换一换」都是另一批，同一批里不重复；
  /// 不足 20 首就照实数显示，不放宽时长、不拿重复的凑（用户定的规矩）。
  /// M-238：网格固定铺三行（张数 = 列数 × 3，最多 30），多的不在这一屏；页面允许滚动，
  /// 网格自己不设 overflow；「换一换」贴第一行右侧，所以网格右边让出一格（.home-feed）。
  var homeSeq = 0;
  var HOME_ROWS = 2;        // M-288：一屏固定两行（上 8 下 7），不再铺三行
  var HOME_CARD = 160;      // 与 .song-grid 的 160px 同数
  var HOME_GAP = 24;        // 与 .song-grid 的 gap: var(--sp-6) 同数
  var HOME_MIN_CARD = 150;  // M-288：算列数用的最小卡宽（1440 档正好 8 列）
  var HOME_MAX_COLS = 8;    // M-288：一行最多 8 张（15 首 = 8 + 7）
  var HOME_MIN_COLS = 3;    // M-288：再窄也至少 3 张一行
  var HOME_RESERVE = 64;    // 兜底值：窗口太窄、按钮只能挤在内容块边上时让出的宽度
  var homeHide = 0;         // 这一屏显示几张（列数 × 行数，见 syncHomeGrid）
  var tintCache = {};       // 封面地址 → 底部主色，换一批只补新的

  /// 心形图标：歌单行、底栏、歌卡共用一个类，点亮是实心 + 强调色
  function heartSvg(on) {
    return '<svg class="ico-heart' + (on ? ' is-on' : '') + '" viewBox="0 0 24 24" aria-hidden="true">' +
      '<path d="M12 20s-7-4.4-7-9a4 4 0 0 1 7-2.6A4 4 0 0 1 19 11c0 4.6-7 9-7 9z"/></svg>';
  }
  var ICON_PLADD = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor"' +
    ' stroke-width="1.8" stroke-linecap="round"><path d="M12 5.5v13M5.5 12h13"/></svg>';
  var ICON_MORE = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">' +
    '<circle cx="5.5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/>' +
    '<circle cx="18.5" cy="12" r="1.6"/></svg>';
  // 点赞 / 投币（M-257）：线条跟着字色走，点亮时由 .srow-btn.on 交给强调色
  var ICON_LIKE = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor"' +
    ' stroke-width="1.7" stroke-linejoin="round"><path d="M14.5 9V5.6a2.6 2.6 0 0 0-2.6-2.6l-3.4 7.6v10h9.1a2 2 0 0 0 2-1.7l1.2-7a2 2 0 0 0-2-2.3z"/>' +
    '<path d="M8.5 20.6H6a2 2 0 0 1-2-2v-6.6a2 2 0 0 1 2-2h2.5"/></svg>';
  var ICON_COIN = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor"' +
    ' stroke-width="1.7"><circle cx="12" cy="12" r="8.4"/>' +
    '<path d="M9.6 9.2h4.8M9.6 12h4.8M12 9.2v6.4"/></svg>';
  /// 播放量的小三角（M-291）：B 站那种实心播放标，12×12、跟数字同色，靠 CSS 定位不写死坐标
  var ICON_PLAY = '<svg class="song-card-playico" viewBox="0 0 24 24" width="12" height="12"' +
    ' fill="currentColor" aria-hidden="true">' +
    '<path d="M9 6.2v11.6a1.2 1.2 0 0 0 1.83 1.03l9.1-5.8a1.2 1.2 0 0 0 0-2.06l-9.1-5.8A1.2 1.2 0 0 0 9 6.2z"/></svg>';

  // ---- 徽标（M-292 / M-292 退回重做）：名字左边那一颗，说清「这是识别出来的歌手」还是「这是原视频的 UP 主」
  // 识别出的歌手 → 麦克风图标；只有源 → B 站那种带「UP」二字的空心小标。
  // 两个都 11 高、跟名字竖直居中对齐；UP 标不要实底、要空心描边、比名字字号小一圈（用户看成品后定）。
  var ICON_MIC = '<svg class="fbadge-ico" viewBox="0 0 24 24" width="11" height="11" fill="none"' +
    ' stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"' +
    ' aria-hidden="true"><rect x="9" y="2.6" width="6" height="10.8" rx="3"/>' +
    '<path d="M5.6 11.4a6.4 6.4 0 0 0 12.8 0"/><path d="M12 17.8v3.4"/><path d="M8.6 21.2h6.8"/></svg>';
  /// UP 空心小标：高 11、宽约 17~19、1px 描边圆角 3、字 8px，描边与字同色（--text-3）
  var TAG_UP = '<span class="fbadge-tag" aria-hidden="true">UP</span>';
  /// 名字 + 徽标；名字空的时候整块不生成（不许留一个孤零零的图标，M-292 条款 4）
  /// kind='singer' 才是识别结果，别的（含没写）一律按源 UP 标——不拿 UP 名冒充歌手
  function nameBadge(kind, name) {
    var n = (name || '').trim();
    if (!n) return '';
    var mic = kind === 'singer';
    return '<span class="fbadge' + (mic ? ' is-singer' : ' is-up') + '">' +
      (mic ? ICON_MIC : TAG_UP) +
      '<span class="fbadge-name">' + esc(n) + '</span></span>';
  }
  /// 这一条歌有没有「识别出来的歌手」：只有 singer 算，author / up 是源视频的 UP 主（M-292 条款 1）
  function singerOf(it) { return ((it && it.singer) || '').trim(); }

  function homeQueue() {
    return (S.home.list || []).map(function (x) {
      return { bvid: x.bvid, title: x.title, author: x.author, cover: x.cover, duration: x.duration };
    });
  }
  /// 这首歌现在是不是「喜欢」——以资料库为准，卡上、行上、底栏都问同一处
  function homeLiked(bvid) {
    var s = (S.lib && S.lib.songs || []).filter(function (x) { return x.bvid === bvid; })[0];
    return !!(s && s.liked);
  }

  /// 拉一批新的。连点「换一换」时只认最后回来的那批（homeSeq 对不上就丢掉），
  /// 免得 A、B 两次请求先后回来把列表拼成两份
  function loadHome() {
    var my = ++homeSeq;
    S.home.loading = true; S.home.err = '';
    paintHome();
    return api('music_home_feed').then(function (d) {
      if (my !== homeSeq) return;
      S.home.list = d.items || [];
      S.home.pool = d.pool || 0;
      S.home.loading = false;
      homeHide = 0;                       // 换了一批，一屏张数按新网格重算
      paintHome();
    }).catch(function (e) {
      if (my !== homeSeq) return;
      S.home.list = [];
      S.home.loading = false;
      S.home.err = (e && e.message) || '这批没拉到';
      paintHome();
    });
  }

  /// 只重画首页自己那两块（页头里「换一换」的转圈状态、正文的卡），别的页一概不动
  function paintHome() {
    if (S.view !== 'home') return;
    buildRows();
    renderHead();
    renderTable();
    syncHomeGrid();
  }

  /// 一屏放几张：网格固定三行，列数由网格实际宽度算（量出几列就铺几列 × 3），
  /// 最多 30 条。窗口宽度变了跟着重算；页面本身允许滚动，网格不设 overflow（M-238）
  /// 列宽随可用宽摊开（minmax(160px, 1fr)），卡片块顶到正文最大宽度（M-240）
  var homeResizeBound = false;
  var homeScrollBound = false;
  var homeCols = 0;          // M-288：当前列数；重画卡片时靠它把行数稳定在 3~8 列 × 两行
  var homeObs = null;
  /// M-288：网格的列数写在卡片容器的内联样式上——重画 .song-grid 时（换视图、拉新一批）
  /// 这段内联会被重建，所以模板必须由 homeFeed() 现拼，不能只在 syncHomeGrid 里写一次。
  function homeGridStyle() {
    return homeCols ? ' style="grid-template-columns: repeat(' + homeCols + ', minmax(0, 1fr))"' : '';
  }
  /// M-288：一屏固定两行；列数 3~8 由网格实际宽算；卡片块顶满内容最大宽度，
  /// 「换一换」挪到内容块右侧的空白里（窗口太窄挤不下时，才让网格让出一截）。
  function syncHomeGrid() {
    var rail = el('homeRail');
    if (S.view !== 'home') { if (rail) rail.hidden = true; return; }
    if (!homeResizeBound) {
      homeResizeBound = true;
      window.addEventListener('resize', function () {
        if (S.view === 'home') syncHomeGrid();
      });
    }
    var lane = el('rightcol');
    var feed = document.querySelector('.home .home-feed');
    var box = document.querySelector('.home .song-grid');
    if (!lane || !feed || !box || !rail) { if (rail) rail.hidden = true; return; }
    // 列表滚动时按钮要跟着卡片区走（它在 .rightcol 上，不在滚动容器里）
    if (!homeScrollBound) {
      homeScrollBound = true;
      var lst = pageBox();   // M-456：滚的是整页那一层（按钮在 .rightcol 上，跟着卡片区走）
      if (lst) lst.addEventListener('scroll', function () {
        if (!rail || rail.hidden || rail.__raf) return;
        rail.__raf = true;
        requestAnimationFrame(function () { rail.__raf = false; homeRailPlace(); });
      }, { passive: true });
    }
    // 网格被整块重画过（换了节点）就重新观察一次，尺寸一变立刻重摆按钮
    if (window.ResizeObserver) {
      if (!homeObs) {
        homeObs = new ResizeObserver(function () {
          if (S.view !== 'home' && S.view !== 'audio') return;
          var g = document.querySelector('.home .song-grid');
          if (!g) return;
          homeRailPlace();
          var w = g.getBoundingClientRect().width;
          if (Math.abs(w - (homeObs.__w || 0)) > 1) { homeObs.__w = w; syncHomeGrid(); }
        });
      }
      homeObs.disconnect();
      homeObs.observe(box);
    }
    // 先按「卡片顶满内容宽」量一遍：右侧剩下的空白放不放得下按钮
    feed.style.setProperty('--home-reserve', '0px');
    var laneR = lane.getBoundingClientRect();
    var feedR = feed.getBoundingClientRect();
    // 只在「拉数据中/不忙」切换时重画按钮，别每拍重建（会把转圈动画打断）
    var busy = !!S.home.loading;
    if (rail.dataset.busy !== (busy ? '1' : '0') || !rail.firstChild) {
      rail.innerHTML = refreshBtn();
      rail.dataset.busy = busy ? '1' : '0';
      var rb = rail.querySelector('#homeRefresh');
      if (rb) rb.onclick = function () {
        if (!S.home.loading) loadHome();
      };
    }
    rail.hidden = false;
    var btnW = rail.offsetWidth || 40;
    var outside = (laneR.right - feedR.right) >= btnW + 20;   // 8 空 + 12 右内距
    if (!outside) feed.style.setProperty('--home-reserve', (btnW + 24) + 'px');
    // 列数：按网格实际宽算；首页方卡 3~8 列（卡宽 ≥150）
    var minCard = HOME_MIN_CARD;
    var gridW = box.getBoundingClientRect().width || 0;
    var cols = Math.floor((gridW + HOME_GAP) / (minCard + HOME_GAP));
    cols = Math.max(HOME_MIN_COLS, Math.min(HOME_MAX_COLS, cols));
    homeCols = cols;
    var tpl = 'repeat(' + cols + ', minmax(0, 1fr))';
    if (box.style.gridTemplateColumns !== tpl) box.style.gridTemplateColumns = tpl;
    var vis = Math.min((S.home.list || []).length, cols * HOME_ROWS);
    if (vis !== homeHide) {
      homeHide = vis;
      box.innerHTML = homeCards();
      renderHead();
    }
    homeRailPlace();
    applyTints();
  }

  /// M-288：按钮右缘离模块右缘 12px（窗口再窄也完整可见），竖向与卡片区居中；
  /// 列表滚动时跟着卡片区重算 top，避免按钮浮在原地。
  function homeRailPlace() {
    var rail = el('homeRail');
    var lane = el('rightcol');
    var box = document.querySelector('.home .song-grid');
    if (!rail || !lane || !box || rail.hidden) return;
    var lr = lane.getBoundingClientRect();
    var g = box.getBoundingClientRect();
    var h = rail.offsetHeight || 0;
    var top = Math.round(g.top - lr.top + (g.height - h) / 2);
    rail.style.top = Math.max(4, top) + 'px';
    rail.style.right = '12px';
  }

  /// 封面底部那行小字：左边播放量（M-291 起是「小三角 + 数字」，不再写「播放」二字），右边时长
  /// （M-289 把弹幕数拿掉了）。没有某个数就不写，绝不编一个
  /// 时长：`mm:ss`；到 1 小时以上写 `h:mm:ss`；没有/不合法返回空串（整段留空，不写 – 或 00:00）
  function homeDur(x) {
    var s = Math.round(Number(x && x.duration) || 0);
    if (!(s > 0)) return '';
    var h = Math.floor(s / 3600);
    var m = Math.floor((s % 3600) / 60);
    var sec = s % 60;
    var ss = ('0' + sec).slice(-2);
    if (h > 0) return h + ':' + ('0' + m).slice(-2) + ':' + ss;
    return m + ':' + ss;
  }
  function homeNum(n) {
    n = Number(n) || 0;
    if (n >= 100000000) return (n / 100000000).toFixed(1).replace(/\.0$/, '') + '亿';
    if (n >= 10000) return (n / 10000).toFixed(1).replace(/\.0$/, '') + '万';
    return String(n);
  }
  /// M-363：卡上那枚播放量（小三角 + 数字），三处卡片共用一套 .card-views；
  /// 取不到播放量（0 / 没有这个字段）就返回空字符串——不显示 0、也不显示 -
  function viewsOf(n) {
    var v = Number(n) || 0;
    if (v <= 0) return '';
    return '<span class="card-views">' + ICON_PLAY +
      '<span class="card-views-num">' + esc(homeNum(v)) + '</span></span>';
  }
  /// 歌卡第二行后半截的「月-日」（发布日期）；没有日期就返回空，也别留一个孤零零的「·」
  function homeWhen(ts) {
    var n = Number(ts) || 0;
    if (!n) return '';
    var d = new Date(n * 1000);
    return ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
  }

  /// 卡本身：正方形封面 + 两行字。封面里那层渐变、三个按钮都在 span 里，
  /// 卡片容器不是 <button>（按钮不能套按钮），键盘用 tabindex + keydown 补
  function homeCards(from, to) {
    var list = S.home.list || [];
    var start = from || 0;
    var end = to === undefined ? Math.min(list.length, homeHide || list.length) : to;
    var html = '';
    for (var i = start; i < end; i++) {
      var x = list[i];
      if (!x) continue;
      var on = S.cur && S.cur.bvid === x.bvid ? ' is-current is-playing' : '';
      var when = x.when || homeWhen(x.pubdate);
      var dur = homeDur(x);
      var tip = (x.title || '') + (x.author ? ' · ' + x.author : '');
      var liked = homeLiked(x.bvid);
      var lname = liked ? '取消喜欢' : '喜欢';
      var voted = !!(voteCache[x.bvid] && voteCache[x.bvid].liked);
      // M-292：第二行先说清这个名字是谁——识别出的歌手挂麦克风，只有源就挂 UP 标
      var byName = singerOf(x) || x.author || '';
      var metaBadge = nameBadge(singerOf(x) ? 'singer' : 'up', byName);
      html += '<div class="song-card' + on + '" role="button" tabindex="0" data-hi="' + i + '"' +
        ' data-bvid="' + esc(x.bvid) + '" title="' + esc(tip) + '">' +
        '<span class="song-card-cover">' +
          '<img src="' + esc(imgUrl(x.cover, '@320w_320h_1c.webp') || NOTE_IMG) + '" alt="" loading="lazy">' +
          '<span class="song-card-drawer">' +
            '<span class="song-card-stat">' +
              '<span class="card-views song-card-stat-txt">' + ICON_PLAY +
                '<span class="song-card-playnum">' + esc(homeNum(x.play)) + '</span></span>' +
              '<span class="song-card-dur">' + esc(dur) + '</span>' +
            '</span>' +
            '<span class="song-card-acts">' +
              '<button class="song-card-act' + (voted ? ' on' : '') + '" type="button" data-card-act="blike" title="点赞"' +
                ' aria-label="点赞">' + ICON_LIKE + '</button>' +
              '<button class="song-card-act" type="button" data-card-act="bcoin" title="投币"' +
                ' aria-label="投币">' + ICON_COIN + '</button>' +
              '<button class="song-card-act" type="button" data-card-act="like" title="' + lname +
                '" aria-label="' + lname + '">' + heartSvg(liked) + '</button>' +
              '<button class="song-card-act" type="button" data-card-act="pladd" title="加入歌单"' +
                ' aria-label="加入歌单">' + ICON_PLADD + '</button>' +
              '<button class="song-card-act" type="button" data-card-act="more" title="更多"' +
                ' aria-label="更多">' + ICON_MORE + '</button>' +
            '</span>' +
          '</span>' +
        '</span>' +
        '<span class="song-card-name">' + esc(x.title || '（无标题）') + '</span>' +
        '<span class="song-card-meta">' + metaBadge +
          '<span class="song-card-when">' + (when ? (metaBadge ? ' · ' : '') + esc(when) : '') + '</span></span>' +
      '</div>';
    }
    return html;
  }

  /// 正文：卡区（M-288：「换一换」已挪到 .home-rail 那层，不再在网格里）
  function homeFeed() {
    var st = S.home;
    if (!st.list.length) {
      return '<div class="empty">' + (st.loading ? '正在挑一批新的…'
        : esc((st.err ? st.err + '，' : '') + '点右上角「换一换」再试')) + '</div>';
    }
    var show = Math.min(st.list.length, homeHide || st.list.length);
    return '<div class="home"><div class="home-feed">' +
      '<div class="song-grid"' + homeGridStyle() + '>' + homeCards(0, show) + '</div>' +
      '</div></div>';
  }

  /// 固定的那本「有声书」（M-379）：整个库只有一本 kind === 'audio' 的歌单。
  /// 内核读库时自动建好、老库里多本也会并成一本，所以前端只管认它、不再另建。
  function fixedPl() {
    var ps = (S.lib && S.lib.playlists) || [];
    for (var i = 0; i < ps.length; i++) if (ps[i].kind === 'audio') return ps[i];
    return null;
  }
  /// M-379：「听书」那一页的列表——固定那本里按加入顺序排好的书（库里找不到的条目跳过）
  function listenItems() {
    var pl = fixedPl();
    if (!pl) return [];
    var byId = {};
    (S.lib.songs || []).forEach(function (s) { byId[s.bvid] = s; });
    return pl.bvids.map(function (b) { return byId[b]; }).filter(Boolean);
  }

  /// 封面 → 这张图**底部那块**的平均色（M-238：渐变要跟卡片底部接得上，不取整图主色）。
  /// 只采底部 40% 的像素求平均；取不到就走深灰兜底
  var TINT_FALLBACK = 'rgb(56, 56, 56)';
  var tintCv = null;
  function tintOf(d) {
    var r = 0, g = 0, b = 0, n = 0, i;
    for (i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 120) continue;
      r += d[i]; g += d[i + 1]; b += d[i + 2]; n++;
    }
    if (!n) return TINT_FALLBACK;
    return 'rgb(' + Math.round(r / n) + ', ' + Math.round(g / n) + ', ' + Math.round(b / n) + ')';
  }
  /// 同一屏两张卡颜色几乎一样时，把后一张整体提亮/压暗一档（±10%，仍在原底部色 24/通道以内），
  /// 保证一眼看得出是两种颜色，又不至于偏离封面底部色
  function distinctTint(c, used) {
    var m = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(c);
    if (!m) return c;
    var r = Number(m[1]), g = Number(m[2]), b = Number(m[3]);
    var ratios = [1, 0.9, 1.1];
    for (var s = 0; s < ratios.length; s++) {
      var rr = Math.round(r * ratios[s]), gg = Math.round(g * ratios[s]), bb = Math.round(b * ratios[s]);
      var clash = false;
      for (var k = 0; k < used.length; k++) {
        var u = used[k];
        if (Math.abs(u[0] - rr) < 12 && Math.abs(u[1] - gg) < 12 && Math.abs(u[2] - bb) < 12) { clash = true; break; }
      }
      if (!clash) {
        used.push([rr, gg, bb]);
        return 'rgb(' + rr + ', ' + gg + ', ' + bb + ')';
      }
    }
    used.push([r, g, b]);
    return c;
  }
  /// 给屏上每张卡算出 --card-tint（同一张封面只算一次）；出错就走深灰兜底
  var tintPending = 0;
  function applyTints() {
    var cards = document.querySelectorAll('.home .song-card[data-hi]');
    tintPending = 0;
    for (var i = 0; i < cards.length; i++) {
      (function (card) {
        // M-353：有声书宽大卡没有渐变抽屉，不用取底部平均色
        if (card.classList.contains('is-ab')) return;
        var img = card.querySelector('.song-card-cover img');
        if (!img) return;
        var src = img.getAttribute('src');
        if (!src || tintCache[src]) return;
        tintPending++;
        var done = function () {
          tintPending--;
          if (tintPending <= 0) paintTints();
        };
        var probe = new Image();
        probe.onload = function () {
          var col = '';
          try {
            if (!tintCv) { tintCv = document.createElement('canvas'); tintCv.width = 16; tintCv.height = 16; }
            var ctx = tintCv.getContext('2d');
            ctx.clearRect(0, 0, 16, 16);
            // 只缩底部 40% 那一块（M-238）：渐变要跟卡片底部接得上
            var sw = probe.width || 16, sh = probe.height || 16;
            var cut = Math.round(sh * 0.4);
            ctx.drawImage(probe, 0, sh - cut, sw, Math.max(1, cut), 0, 0, 16, 16);
            col = tintOf(ctx.getImageData(0, 0, 16, 16).data);
          } catch (err) { col = ''; }
          tintCache[src] = col || TINT_FALLBACK;
          done();
        };
        probe.onerror = function () { tintCache[src] = TINT_FALLBACK; done(); };
        probe.src = src;
      })(cards[i]);
    }
    if (!tintPending) paintTints();
  }
  /// 一屏之内按顺序落色：撞色就压暗/提亮一档，保证同屏两张卡一眼看得出是两种颜色
  function paintTints() {
    var cards = document.querySelectorAll('.home .song-card[data-hi]');
    var used = [];
    for (var i = 0; i < cards.length; i++) {
      if (cards[i].classList.contains('is-ab')) continue;   // M-353：宽大卡不用底部渐变
      var img = cards[i].querySelector('.song-card-cover img');
      var src = img ? img.getAttribute('src') : '';
      var base = (src && tintCache[src]) || TINT_FALLBACK;
      cards[i].style.setProperty('--card-tint', distinctTint(base, used));
    }
  }

  /// 歌卡上的心：不在资料库就先收进来再点亮；点亮＝收进「我喜欢的音乐」
  function cardLike(bvid) {
    if (!bvid) return;
    var on = !homeLiked(bvid);
    var inLib = ((S.lib && S.lib.songs) || []).some(function (x) { return x.bvid === bvid; });
    var p = inLib ? Promise.resolve() : api('music_lib_add', { bvid: bvid, playlist: '' });
    p.then(function () { return api('music_lib_like', { bvid: bvid, liked: on }); })
      .then(function () {
        toast(on ? '已喜欢' : '已取消喜欢');
        return loadLib();
      })
      .then(function () { paintHome(); })
      .catch(function (e) { toast((e && e.message) || '没成功'); });
  }

  // ---- 点赞 / 投币（M-257）-----------------------------------------------
  // 状态一份缓存：bvid → {liked, coins}。界面上的按钮都从这里点亮，
  // 每次点完就按 B 站回的真实结果改缓存，不靠「请求成功就当赞了」。
  var voteCache = {};
  // M-271：view 接口的 60 秒缓存（同 bvid 不反复打接口）＋「这条试过页面兜底没」
  var voteAt = {};
  var statTried = {};
  var VOTE_TTL = 60000;
  var loginCache = { at: 0, on: false };   // 登录态 60 秒缓存，别每次点都问一次

  function loginNow() {
    if (Date.now() - loginCache.at < 60000) return Promise.resolve(loginCache.on);
    return api('music_login_state').then(function (d) {
      loginCache.at = Date.now();
      loginCache.on = !!(d && d.loggedIn);
      return loginCache.on;
    }).catch(function () { return loginCache.on; });
  }

  /// 顶部一句话提示（未登录之类）：自己消失，也能按 ✕ 关
  var tipTimer = 0;
  function tipTop(msg) {
    var box = el('tipTop'), txt = el('tipTopText');
    if (!box || !txt) return;
    txt.textContent = msg || '';
    box.hidden = false;
    clearTimeout(tipTimer);
    tipTimer = setTimeout(function () { box.hidden = true; }, 3200);
  }

  /// M-378：画面里那些「点了要登录」的入口（点赞、投币、收藏、评论）被我们的空壳 / 点击闸门拦下之后，
  /// 由内嵌的 B 站页 postMessage 报上来，这里替它说一句，免得用户觉得点了没反应。
  var LOGIN_ASK_TXT = { like: '点赞', coin: '投币', fav: '收藏', comment: '评论' };
  window.addEventListener('message', function (e) {
    var d = e && e.data;
    if (!d || typeof d !== 'object' || !d.__daliLoginAsk) return;
    var what = LOGIN_ASK_TXT[d.kind] || '这些功能';
    tipTop('登录 B 站之后才能' + what + '；点右上角「登录 B 站」');
  });

  /// 把一处按钮画成当前真实状态：点过的给 .on（强调色）
  function votePaint(scope) {
    var btns = (scope || document).querySelectorAll('[data-act="blike"],[data-card-act="blike"]');
    for (var i = 0; i < btns.length; i++) {
      var bv = btns[i].getAttribute('data-b') || (btns[i].closest('.song-card') || {}).dataset;
      var id = typeof bv === 'string' ? bv : (bv && bv.bvid) || '';
      var c = voteCache[id];
      var liked = !!(c && c.liked);
      btns[i].classList.toggle('on', liked);
      btns[i].title = liked ? '取消点赞' : '点赞';
    }
  }

  /// 数字写成「1.2万」（M-267）：一万以上才缩写，一万以下照原数，不加千分位
  function fmtNum(n) {
    var v = Number(n);
    if (!isFinite(v) || v < 0) return '–';
    if (v < 10000) return String(Math.round(v));
    var w = v / 10000;
    return (w >= 100 ? Math.round(w) : Math.round(w * 10) / 10) + '万';
  }

  /// 数字位：有数就写「1.2万」，没数就 hidden（M-271）
  function paintNum(node, v, unit, label) {
    if (!node) return;
    var ok = (typeof v === 'number') && isFinite(v);
    node.hidden = !ok;
    node.textContent = ok ? fmtNum(v) : '';
    node.title = ok ? (v + unit) : (label + '还没读到');
  }

  function barVotePaint() {
    var bv = S.cur ? S.cur.bvid : '';
    var c = voteCache[bv] || {};
    if (el('bLike')) {
      el('bLike').classList.toggle('on', !!c.liked);
      el('bLike').title = c.liked ? '取消点赞' : '点赞';
    }
    if (el('bCoin')) {
      el('bCoin').classList.toggle('on', (c.coins || 0) > 0);
      el('bCoin').title = c.coins ? '已投 ' + c.coins + ' 个币' : '投币';
    }
    // 两枚总数字（M-271）：读到才写，读不到整位藏掉——留个「–」比不显示更难看
    paintNum(el('likeNum'), c.like, ' 人赞过', '点赞数');
    paintNum(el('coinNum'), c.coin, ' 个币', '投币数');
  }

  /// 问一次这首的真实状态（赞过没、投了几个、总数字多少），回来点亮按钮
  function voteLoad(bvid, force) {
    if (!bvid) { barVotePaint(); return Promise.resolve(null); }
    if (voteCache[bvid]) { barVotePaint(); votePaint(); }
    // M-271：60 秒内问过就不再打接口（点了赞/投了币要校准就传 force 绕过）
    if (!force && voteAt[bvid] && Date.now() - voteAt[bvid] < VOTE_TTL) {
      return Promise.resolve(voteCache[bvid] || null);
    }
    return api('music_like_state', { bvid: bvid }).then(function (r) {
      if (r && r.ok) {
        var c = voteCache[bvid] || (voteCache[bvid] = {});
        // M-267：赞没赞过的值以「页面里那颗原生按钮的真实状态」为准（刚点完就是它）
        // 接口这条（archive/has/like）B 站常回 -400、值也不更新，只用来第一次填坑
        if (typeof c.liked !== 'boolean') c.liked = !!r.liked;
        c.coins = r.coins || 0;
        // M-267：总数字是只读的，拿不到（网络抽了）就保留上一次的数，别清成占位
        if (typeof r.like === 'number') c.like = r.like;
        if (typeof r.coin === 'number') c.coin = r.coin;
        voteAt[bvid] = Date.now();
      }
      barVotePaint();
      votePaint();
      return voteCache[bvid] || null;
    }).catch(function () { return null; });
  }

  // ---- 点赞也走页面里那颗原生按钮（M-260）------------------------------
  // 原来调 music_like（archive/like）：「点」能成，「取消」B 站一律回 -400，
  // 于是收口成「已赞不可取消」。用户不认这个收口——他要的是点了能撤。
  // 现在照投币那套：把指针序列打到视频页自己的点赞按钮上（页面对这个按钮
  // 的取消逻辑是自带的），回来再看按钮上有没有 .on，用真实结果点灯。
  var likeBusy = false;
  function likePressJs() {
    return pressJs('.video-like.video-toolbar-left-item', '.video-like-info');
  }
  function likeStateJs() {
    return '(function(){var e=document.querySelector(".video-like.video-toolbar-left-item");' +
      'if(!e)return "nobtn";' +
      'return (e.classList.contains("on")?"1":"0")+"|"+((e.textContent||"").trim());})()';
  }

  // ---- 总数真值从「真视频页」读（M-271）----------------------------------
  // 嵌入页（player.bilibili.com）里没有 __INITIAL_STATE__、也没有点赞/投币那两块 DOM，
  // 实测只有 window.player；真值只在真视频页上。所以读数字就临时起一个页（静音按住），
  // 读到立刻销毁——不常驻、不占声音。
  function pageStatJs() {
    return '(function(){try{var o={};var vd=window.__INITIAL_STATE__&&window.__INITIAL_STATE__.videoData;' +
      'if(vd&&vd.stat){if(typeof vd.stat.like==="number")o.like=vd.stat.like;' +
      'if(typeof vd.stat.coin==="number")o.coin=vd.stat.coin;}' +
      'if(o.like===undefined||o.coin===undefined){' +
      'var t=function(s){var e=document.querySelector(s);return e?((e.textContent||"").trim()):"";};' +
      'function n2(x){x=String(x).replace(/[^\\d.万]/g,"");if(!x)return null;' +
      'if(x.indexOf("万")>=0)return Math.round(parseFloat(x)*10000);return Math.round(parseFloat(x));}' +
      'if(o.like===undefined){var a=n2(t(".video-like-info"));if(a!==null)o.like=a;}' +
      'if(o.coin===undefined){var b=n2(t(".video-coin"));if(b!==null)o.coin=b;}}' +
      'return JSON.stringify(o);}catch(e){return "{}";}})()';
  }
  var statBusy = false;
  /// 读一次这首歌的点赞/投币总数：页已经开着就复用，没开就临时起一个读完销毁
  function pageStat(bvid) {
    if (!bvid || statBusy) return Promise.resolve(null);
    if (!S.cur || S.cur.bvid !== bvid) return Promise.resolve(null);
    statBusy = true;
    PAGE.mine = embedOn();
    PAGE.bvid = bvid;
    return api('music_video_open', { bvid: bvid }).then(function () {
      return pageHold('music-play');
    }).then(function () {
      function tick(n) {
        return coinSleep(n === 0 ? 500 : 320).then(function () {
          return coinEval(pageStatJs()).catch(function () { return '{}'; });
        }).then(function (raw2) {
          var o = {};
          try { o = JSON.parse(String(raw2 || '{}')) || {}; } catch (e) { o = {}; }
          if (typeof o.like === 'number' && typeof o.coin === 'number') return o;
          if (n >= 12) return null;
          return tick(n + 1);
        });
      }
      return tick(0);
    }).then(function (o) {
      statBusy = false;
      pageRelease();
      if (!o) return null;
      var c = voteCache[bvid] || (voteCache[bvid] = {});
      c.like = o.like;
      c.coin = o.coin;
      barVotePaint();
      return o;
    }).catch(function () { statBusy = false; pageRelease(); return null; });
  }

  // ---- 懒加载后台视频页（M-267）----------------------------------------
  // 点赞和投币都得点 B 站页面自己那颗按钮（接口取消点赞一律回 -400，投币气泡也
  // 只能长在它自己的页面上）。内嵌模式下平时没有这个页面：点一次才起一个隐藏页、
  // 用完销毁；独立窗模式下那页就是播放器本身，绝不能销毁。
  var PAGE = { mine: false, bvid: '' };
  /// 页一出来就把它按住：静音 + 不播（不然会和嵌入页双声道）。
  /// 这段源码同一份两处用：`Page.addScriptToEvaluateOnNewDocument` 让它在新文档的
  /// 第一刻就装上（赶在 B 站脚本之前），再用 `frame_main` 在「已经加载完」的当前文档
  /// 里补装一次——两个都装则后到的那个自己退出。
  function pageHoldSrc() {
    return '(function(){if(window.__daliHold)return "hold";window.__daliHold=1;' +
      'function stop(v){if(!v)return;try{if(!v.paused)v.pause();if(!v.muted)v.muted=true;}catch(e){}}' +
      'var iv=setInterval(function(){var a=document.querySelectorAll("video");' +
      'for(var i=0;i<a.length;i++)stop(a[i]);},120);' +
      'document.addEventListener("play",function(e){stop(e.target);},true);' +
      'window.__daliHoldIv=iv;return "hold";})()';
  }
  function pageReadyJs(sel) {
    return '(function(){return document.querySelector(' + JSON.stringify(sel) + ')?"1":"0";})()';
  }
  /// 把「按住视频」装进页面：先试 CDP 的新文档前置脚本，再在当前文档补一次
  function pageHold(label) {
    return api('frame_cdp', {
      webview: label,
      method: 'Page.addScriptToEvaluateOnNewDocument',
      params: { source: pageHoldSrc() },
    }).catch(function () { return null; }).then(function () {
      return coinEval(pageHoldSrc()).catch(function () { return ''; });
    });
  }
  /// 确保页在、那颗按钮出来了：起了页就每 250ms 问一次，最多等 limit 毫秒
  function pageEnsure(bvid, sel, limit) {
    var t0 = Date.now(), max = limit || 12000;
    PAGE.mine = embedOn();
    PAGE.bvid = bvid;
    function tick() {
      // 每拍都补装一次「按住」：页面导航到视频页那一下会把上一份脚本连同定时器丢掉，
      // 所以真正生效的往往是落到视频页之后的这一拍，而不是刚起页那次
      return coinEval(pageHoldSrc()).catch(function () { return ''; }).then(function () {
        return coinEval(pageReadyJs(sel)).catch(function () { return '0'; });
      }).then(function (v) {
        if (v === '1') return true;
        if (Date.now() - t0 > max) return false;
        return coinSleep(250).then(tick);
      });
    }
    return api('music_video_open', { bvid: bvid }).then(function () {
      // 先抢一次「新文档前置脚本」：抢到了视频页一出生就静音，声音一点不漏
      return pageHold('music-play');
    }).then(function () {
      return coinSleep(250);
    }).then(tick);
  }
  /// 用完销毁：只销毁我们自己为这次动作起的那个
  function pageRelease() {
    if (!PAGE.mine) return Promise.resolve();
    PAGE.mine = false;
    PAGE.bvid = '';
    return api('music_video_close', {}).catch(function () {});
  }

  function doLike(bvid) {
    if (!bvid) { toast('这首歌没有 BV 号'); return; }
    if (likeBusy) return;
    // 原生按钮只管页面里正在播的那首，别给别的歌点错
    if (!S.cur || S.cur.bvid !== bvid) { toast('先播这首，再点赞'); return; }
    likeBusy = true;
    // 看门狗：起后台页那一步偶尔不回来（IPC 卡住），busy 锁死之后就永远点不动了
    var wd = setTimeout(function () {
      if (!likeBusy) return;
      likeBusy = false;
      pageRelease();
      rollback('没点上，再点一次');
    }, 20000);
    function done() { if (wd) { clearTimeout(wd); wd = 0; } likeBusy = false; }
    // M-272：点下去先在界面上生效（100ms 内必须看得见），动作在后台跑；失败再回滚
    var vc0 = voteCache[bvid] || (voteCache[bvid] = {});
    var prevLiked = !!vc0.liked;
    var prevLike = vc0.like;
    var wantLiked = !prevLiked;
    vc0.liked = wantLiked;
    if (typeof vc0.like === 'number') vc0.like = Math.max(0, vc0.like + (wantLiked ? 1 : -1));
    barVotePaint();
    votePaint();
    function rollback(msg) {
      vc0.liked = prevLiked;
      if (typeof prevLike === 'number') vc0.like = prevLike;
      barVotePaint();
      votePaint();
      if (msg) toast(msg);
    }
    loginNow().then(function (on) {
      if (!on) { done(); rollback(); tipTop('未登录'); return; }
      return pageEnsure(bvid, '.video-like.video-toolbar-left-item').then(function (ok) {
        if (!ok) {
          done();
          pageRelease();
          rollback('后台页没起来，再点一次');
          return;
        }
        // M-272 返工（取消点赞要点两下）：不再死等 1200ms。
        // 窗口最小化时隐藏页加载慢，读早了会把「本来就没赞」当成基准，于是「取消」被判成「点赞」。
        // 改成：隔 300ms 连读两次、读到同一状态才算基准（总上限 2.5s）；按下后一路等到变成目标态。
        var want = wantLiked ? '1' : '0';
        function stableState(ms) {
          var t0 = Date.now();
          function once(prev) {
            return coinEval(likeStateJs()).then(function (s) {
              var p = String(s || '').split('|');
              var v = (p[0] === '0' || p[0] === '1') ? p[0] : null;
              if (v !== null && prev === v) return v;      // 两次一样，算稳
              if (Date.now() - t0 > ms) return v;          // 到点还没稳，用最后读到的
              return coinSleep(300).then(function () { return once(v); });
            });
          }
          return coinSleep(300).then(function () { return once(null); });
        }
        function waitState(target, ms) {
          var t0 = Date.now();
          function step() {
            return coinSleep(250).then(function () { return coinEval(likeStateJs()); })
              .then(function (s) {
                var p = String(s || '').split('|');
                if (p[0] === target) return target;
                if (Date.now() - t0 > ms) return null;
                return step();
              });
          }
          return step();
        }
        var tryN = 0;
        // 每次按下前都重读基准（不沿用旧的）：上一轮其实已经成功就直接认，不再多按一下
        function attempt() {
          return stableState(2500).then(function (b) {
            if (b === null) return 'nocostate';
            if (b === want) return want;
            return coinEval(likePressJs()).then(function (hit) {
              if (hit === 'nobtn') return 'nobtn';
              // 页刚起来那一下按下去只把按钮「唤醒」，状态不动——所以按到它真的变成目标态为止
              return waitState(want, 1600).then(function (got) {
                if (got === null) return next();
                // 变了还得看它稳不稳：请求失败页面会翻回去，翻了就当没成、重读基准再按
                return coinSleep(600).then(function () { return coinEval(likeStateJs()); })
                  .then(function (s) {
                    var now = String(s || '').split('|')[0];
                    return now === want ? want : next();
                  });
              });
            });
          });
        }
        function next() { if (++tryN < 3) return attempt(); return null; }
        return attempt().then(function (now) {
          done();
          if (now === 'nobtn' || now === 'nocostate' || now === null) { pageRelease(); rollback('没点上，稍后再试'); return; }
          var liked = now === '1';
            var c = voteCache[bvid] || (voteCache[bvid] = {});
            c.liked = liked;                       // 别整块覆盖：总数字要留着
            c.coins = c.coins || 0;
            // M-271：点了就跟手先动一格，别等网络；页面还开着，顺手读一次真值校准
            // 数字的 ±1 在点击那一刻已经做过了（乐观更新），这里只认状态
            barVotePaint();
            votePaint();
            toast(liked ? '已点赞' : '已取消点赞');
            coinEval(pageStatJs()).catch(function () { return '{}'; }).then(function (raw2) {
              var o = {};
              try { o = JSON.parse(String(raw2 || '{}')) || {}; } catch (e) { o = {}; }
              if (typeof o.like === 'number') c.like = o.like;
              if (typeof o.coin === 'number') c.coin = o.coin;
              barVotePaint();
            }).then(function () { pageRelease(); }, function () { pageRelease(); });
            // 总数字跟着差一格：B 站那边已经变了，过一会儿问一次真值（问不到就保留原数）
            setTimeout(function () { voteLoad(bvid, true); }, 1500);
        });
      });
    }).catch(function () { done(); pageRelease(); rollback('没点上，稍后再试'); });
  }

  // ---- 投币（M-268）：气泡我们自己画 --------------------------------------
  // 为什么不再用 B 站原生那个气泡：它只能长在它自己的页面上，为此要开一个真视频页、
  // 再把窗口裁到气泡大小——又脏又容易残留。而我们要的信息少到可以自己画：投 1 个还是 2 个。
  // 扣币只在用户点「确定」时发一次 coin/add，别的地方一律不碰。
  var coinState = { busy: false, el: null, bvid: '', n: 1 };

  /// frame_main 回的是 CDP 的 {type, value}，这里只取字符串
  function coinEval(js) {
    return api('frame_main', { webview: 'music-play', js: js }).then(function (r) {
      return (r && typeof r.value === 'string') ? r.value : '';
    });
  }

  function coinSleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  /// 在后台页上按一下 B 站自己的按钮（点赞用；投币已经不用了）。
  /// 只发 click() 不管用（按钮认 hover 态），得先把工具条 pointerover 起来，
  /// 再整串 pointerdown/up/click 打上去——这一版页面实测的配方。
  function pressJs(btnSel, target) {
    return '(' + function (o) {
      function q(s) { return document.querySelector(s); }
      var btn = q(o.btn) || q(o.target);
      if (!btn) return 'nobtn';
      var bar = q('.video-toolbar-left') || q('#video-toolbar') || btn.parentNode;
      var node = q(o.target) || btn;
      function fire(type, el, cx, cy) {
        var P = window.PointerEvent;
        var C = (type.indexOf('pointer') === 0 && P) ? P : MouseEvent;
        var init = { bubbles: true, cancelable: true, view: window, clientX: cx, clientY: cy };
        if (C === P) {
          init.pointerId = 1; init.pointerType = 'mouse'; init.isPrimary = true;
          init.width = 1; init.height = 1;
        }
        init.button = 0;
        init.buttons = (type === 'pointerdown' || type === 'mousedown') ? 1 : 0;
        el.dispatchEvent(new C(type, init));
      }
      function mid(el) {
        var r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2, r: r };
      }
      var bc = mid(bar), b = mid(node);
      var hover = ['pointerover', 'pointerenter', 'pointermove', 'mouseover', 'mouseenter', 'mousemove'];
      // 只发事件、不再补 node.click()：两个都发会连点两下，正好把刚要的动作又撤回去
      var press = ['pointerover', 'pointerenter', 'mouseover', 'mouseenter',
        'pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'];
      for (var i = 0; i < hover.length; i++) fire(hover[i], bar, bc.x, bc.y);
      for (var j = 0; j < press.length; j++) fire(press[j], node, b.x, b.y);
      return 'press@' + Math.round(b.r.left) + ',' + Math.round(b.r.top);
    }.toString() + ')(' + JSON.stringify({ btn: btnSel, target: target }) + ')';
  }

  function coinClose() {
    if (coinState.el && coinState.el.parentNode) coinState.el.parentNode.removeChild(coinState.el);
    coinState.el = null;
    coinState.busy = false;
    if (coinState.away) { document.removeEventListener('click', coinState.away, true); coinState.away = null; }
  }

  /// 摆位置：优先摆在这颗按钮正上方；上面放不开就摆下面；左右都不许出界
  function coinPlace(wrap, refEl) {
    var r = refEl && refEl.getBoundingClientRect ? refEl.getBoundingClientRect() : null;
    var br = wrap.getBoundingClientRect();
    var vw = window.innerWidth, vh = window.innerHeight;
    var gap = 8;
    var left = r ? Math.round(r.left + r.width / 2 - br.width / 2) : Math.round((vw - br.width) / 2);
    var top = r ? Math.round(r.top - br.height - gap) : Math.round((vh - br.height) / 2);
    if (top < gap) top = r ? Math.round(r.bottom + gap) : gap;
    var barEl = el('bar');
    var vhLimit = vh - gap;
    if (barEl) { var barTop = barEl.getBoundingClientRect().top; if (barTop > 80) vhLimit = Math.min(vhLimit, Math.round(barTop - gap)); }
    left = Math.max(gap, Math.min(left, vw - br.width - gap));
    if (r && br.width > r.width && (left === gap || left === vw - br.width - gap)) left = Math.max(gap, Math.round(r.left));
    if (top + br.height > vhLimit) top = vhLimit - br.height;
    top = Math.max(gap, Math.min(top, vhLimit - br.height));
    wrap.style.left = left + 'px';
    wrap.style.top = top + 'px';
  }

  /// 自己画的投币气泡：投 1 个 / 投 2 个（已经投过 1 个就只剩 1 个）＋ 确定 / 取消。
  /// room 是「这首还能投几个」，1 或 2。
  function coinBubble(bvid, refEl, room) {
    coinClose();
    var wrap = document.createElement('div');
    wrap.className = 'coin-pop';
    wrap.setAttribute('role', 'dialog');
    wrap.setAttribute('aria-label', '投币');
    var opts = '<button type="button" class="coin-opt" data-n="1" data-on="true" aria-pressed="true">投 1 个</button>';
    if (room >= 2) opts += '<button type="button" class="coin-opt" data-n="2" aria-pressed="false">投 2 个</button>';
    wrap.innerHTML =
      '<div class="coin-pop-t">给《' + esc(S.cur ? S.cur.title : '') + '》投币</div>' +
      '<div class="coin-pop-n" role="group" aria-label="投几个">' + opts + '</div>' +
      '<div class="coin-pop-a">' +
      '<button type="button" class="coin-yes">确定</button>' +
      '<button type="button" class="coin-no">取消</button>' +
      '</div>';
    document.body.appendChild(wrap);
    coinState.el = wrap;
    coinState.bvid = bvid;
    coinState.n = 1;

    var btns = wrap.querySelectorAll('.coin-opt');
    function paintOpt() {
      for (var i = 0; i < btns.length; i++) {
        var on = Number(btns[i].getAttribute('data-n')) === coinState.n;
        btns[i].setAttribute('data-on', on ? 'true' : 'false');
        btns[i].setAttribute('aria-pressed', on ? 'true' : 'false');
      }
    }
    paintOpt();
    setTimeout(function () {
      if (!coinState.el) return;
      coinState.away = function (e) {
        if (!coinState.el) return;
        if (coinState.el.contains(e.target)) return;
        if (e.target && e.target.closest && e.target.closest('#bCoin,[data-card-act="bcoin"]')) return;
        coinClose();
      };
      document.addEventListener('click', coinState.away, true);
    }, 0);
    for (var i = 0; i < btns.length; i++) {
      btns[i].onclick = function () {
        coinState.n = Number(this.getAttribute('data-n')) || 1;
        paintOpt();
      };
    }
    wrap.querySelector('.coin-no').onclick = function () { coinClose(); };
    wrap.querySelector('.coin-yes').onclick = function () {
      if (coinState.busy) return;
      coinState.busy = true;
      var n = coinState.n;
      var bid = coinState.bvid;
      var vc = voteCache[bid] || (voteCache[bid] = {});
      var prevCoin = vc.coin;
      // M-272：先关气泡、先把数字加 n（100ms 内看得见），请求在后台跑
      if (typeof vc.coin === 'number') vc.coin = vc.coin + n;
      barVotePaint();
      votePaint();
      coinClose();
      api('music_coin_add', { bvid: bid, multiply: n }).then(function (d) {
        var r = d || {};
        if (r.ok) {
          toast(n === 1 ? '投了 1 个币' : '投了 2 个币');
          vc.coins = Number(r.coins) || (Number(vc.coins) || 0) + n;
          // 拿到真值就以真值为准（刚才本地加的那一格只是跟手）
          if (typeof r.coin === 'number') vc.coin = r.coin;
          barVotePaint();
          votePaint();
          setTimeout(function () { voteLoad(bid, true); }, 1500);
          return;
        }
        // 失败：把刚才乐观加的那格退回去，再说话
        if (typeof prevCoin === 'number') vc.coin = prevCoin;
        else if (typeof vc.coin === 'number') vc.coin = Math.max(0, vc.coin - n);
        barVotePaint();
        votePaint();
        toast(r.human || '投币没成功');
      }).catch(function (e) {
        if (typeof prevCoin === 'number') vc.coin = prevCoin;
        else if (typeof vc.coin === 'number') vc.coin = Math.max(0, vc.coin - n);
        barVotePaint();
        votePaint();
        // 命令还没编译进来时别让人以为投上了：说清要等这次更新
        var msg = String((e && e.message) || '');
        toast(msg.indexOf('未知命令') >= 0 ? '投币要等这次更新装上才生效' : '投币没成功，再试一次');
      });
    };
    coinPlace(wrap, refEl);
  }

  /// 你点了播放条/歌卡上的投币：先看登录，再看还能投几个，然后摆出我们自己的气泡。
  function coinNative(bvid, refEl) {
    if (!bvid) { toast('这首歌没有 BV 号'); return; }
    if (coinState.busy) return;
    // 只有当前这首能投：气泡里的「确定」按的是这首歌，别投错
    if (!S.cur || S.cur.bvid !== bvid) { toast('先播这首，再点投币'); return; }
    if (bvid !== S.cur.bvid) { toast('先播这首，再点投币'); return; }
    loginNow().then(function (on) {
      if (!on) { tipTop('未登录'); return; }
      var mine = Number((voteCache[bvid] || {}).coins) || 0;
      var room = 2 - mine;
      if (room <= 0) { toast('这首已经投满 2 个币了'); return; }
      coinBubble(bvid, refEl, room);
    }).catch(function () { toast('投币没打开，再试一次'); });
  }


  /// 网格右上角「换一换」：细描边竖条，环形箭头在上、三个字竖排；拉数据时箭头转起来、
  /// 按钮 disable，连点也不会叠出两批
  function refreshBtn() {
    var busy = !!S.home.loading;
    return '<button class="refresh-btn' + (busy ? ' is-loading' : '') + '" id="homeRefresh" type="button"' +
      (busy ? ' disabled' : '') + ' title="换一批新的" aria-label="换一批新的">' +
      '<svg class="refresh-btn-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor"' +
      ' stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="M13.2 8a5.2 5.2 0 1 1-1.7-3.8"/><path d="M13.4 2.4v2.9h-2.9"/></svg>' +
      '<span class="refresh-btn-text">换一换</span></button>';
  }

  /// 卡头右侧的「全部」（M-212）：点一下在这块里换成这张卡的全量列表。
  /// 数据全用已经拉下来的那份（新歌 18 / 音乐榜一期 20 / 分类 8~10），不再发请求。
  function allBtn(kind, key, name) {
    return '<button class="card-split-all" type="button" data-act="all" data-all="' + kind + '"' +
      ' data-allkey="' + esc(key || '') + '" data-allname="' + esc(name || '') + '">全部</button>';
  }

  /// 全量列表视图（M-212）：顶上一条「← 返回 / 标题 / 共 N 首」，下面把这一栏全画出来
  function allList() {
    var a = S.all, list = [], rows = [], title = a.name || '', note = '', i, x, on;

    if (a.kind === 'nw') {
      list = S.nw.list || [];
      note = S.nw.err || '';
      title = title || '新歌速递';
      for (i = 0; i < list.length; i++) {
        x = list[i];
        on = S.cur && S.cur.bvid === x.bvid ? ' is-playing is-current' : '';
        rows.push(lrow({
          cls: on, attrs: ' data-src="nw" data-i="' + i + '" data-b="' + esc(x.bvid || '') + '"',
          cover: imgUrl(x.cover) || NOTE_IMG, name: ttHtml(x.title || '（无标题）'),
          sub: x.singer || '', subKind: 'singer', num: '<span class="rkheat">' + esc(fmtHeat(x.play)) + '</span>'
        }));
      }
    } else if (a.kind === 'rank') {
      var r = S.rank;
      list = r.list || [];
      note = r.err || '';
      /* 标题按卡上那一期的写法：「音乐榜 · 第 231 期」 */
      var pm = /第\s*\d+\s*期/.exec(r.label || '');
      title = '音乐榜' + (pm ? ' · ' + pm[0] : '');
      var trendOf = rankTrend();
      for (i = 0; i < list.length; i++) {
        x = list[i];
        on = S.cur && S.cur.bvid === x.bvid ? ' is-playing is-current' : '';
        rows.push(lrow({
          cls: ' rrow' + on, attrs: ' data-rk="' + i + '" data-b="' + esc(x.bvid || '') + '"',
          rank: x.rank || i + 1, showRank: true, trend: trendOf(x, i),
          cover: imgUrl(x.cover) || NOTE_IMG, name: ttHtml(x.title || '（无标题）'),
          sub: x.singer || x.up || '', subKind: x.singer ? 'singer' : 'up',
          num: '<span class="rkheat">' + esc(fmtHeat(x.heat)) + '</span>'
        }));
      }
    } else {
      var st = S.zone.byKey[a.key] || null;
      list = (st && st.list) || [];
      note = (st && st.err) || '';
      for (i = 0; i < list.length; i++) {
        x = list[i];
        on = S.cur && S.cur.bvid === x.bvid ? ' is-playing is-current' : '';
        rows.push(lrow({
          rank: x.rank, showRank: false,
          cover: imgUrl(x.cover) || NOTE_IMG, name: esc(x.title), sub: x.up,
          num: fmtHeat(x.play), cls: on,
          attrs: ' data-zk="' + esc(a.key) + '" data-zi="' + i + '"'
        }));
      }
    }

    var bar = '<div class="all-bar">' +
      '<button class="all-back" type="button" data-act="all-back">← 返回</button>' +
      '<div class="all-title">' + esc(title) + '</div>' +
      '<div class="all-count">' + (rows.length ? '共 ' + rows.length + ' 首' : '') + '</div>' +
      '</div>';
    if (!rows.length) return bar + '<div class="empty">' + esc(ZONE_EMPTY) + '</div>';
    return bar + '<div class="all-list">' + rows.join('') + '</div>';
  }

  /// M-456：整页一个滚动容器（页头、表头、歌行装在同一层一起滚，顶栏那组搜索/账号不跟滚）。
  /// 真正在滚的是 #page；#list 自己不再滚（overflow: visible），所以所有「读/写列表滚动位置」的地方
  /// 都改问它——老代码里 el('list').scrollTop 那套在这儿换成 pageBox()，语义不变。
  /// 拿不到 #page（老页面/异常）就退回 #pane / #list，别让调用方拿到 null。
  function pageBox() {
    return el('page') || el('pane') || el('list') || null;
  }

  /// 当前真正在滚的那个盒子（推荐页是外边那层，回来时要按它还原位置）
  function scroller() {
    var n = el('list');
    while (n && n !== document.body) {
      var cs = getComputedStyle(n);
      if (/(auto|scroll)/.test(cs.overflowY) && n.scrollHeight > n.clientHeight + 2) return n;
      n = n.parentElement;
    }
    return document.scrollingElement || document.documentElement;
  }

  /// 两张新卡的数据只在第一次进首页时拉一次（拉不到也记住，不反复重试）
  function ensureCards() {
    if (!S.nw.done && !S.nw.loading) loadNewSongs();
    if (!S.hw.done && !S.hw.loading) loadHotWeek();
  }

  /// 音乐区（M-208 拆成 8 张小卡）：第一次进推荐页拿栏表；拿到后每栏各自并发拉一次。
  /// 每栏的数据单独存（S.zone.byKey），一栏拉不到只影响它自己那张卡。
  function ensureZones() {
    var z = S.zone;
    if (!z.tabs.length) {
      if (!z.loading) loadZoneTabs();
      return;
    }
    for (var i = 0; i < z.tabs.length; i++) {
      var key = z.tabs[i].key;
      if (!z.byKey[key]) loadZone(key);
    }
  }

  function loadNewSongs() {
    var n = S.nw;
    n.loading = true;
    api('music_new_songs').then(function (d) {
      n.list = d.items || []; n.err = ''; n.done = true; n.loading = false;
      if (S.view === 'pick') renderTable();
    }).catch(function (e) {
      n.list = []; n.err = e.message || '新歌拉不到'; n.done = true; n.loading = false;
      if (S.view === 'pick') renderTable();
    });
  }

  function loadHotWeek() {
    var h = S.hw;
    h.loading = true;
    api('music_hot_week').then(function (d) {
      h.list = d.items || []; h.err = ''; h.done = true; h.loading = false;
      if (S.view === 'pick') renderTable();
    }).catch(function (e) {
      h.list = []; h.err = e.message || '音乐榜拉不到'; h.done = true; h.loading = false;
      if (S.view === 'pick') renderTable();
    });
  }

  /// 音乐区（M-208）：8 个分类各一张小卡，卡头写栏名，下面正好 5 行。
  /// 栏名和 rid 都归后端管（music_zone_tabs / music_zone_rank），这里只认 key。
  function zoneCards() {
    var z = S.zone;
    if (z.err) return '<div class="empty">音乐区这会儿读不到，过一会儿再看</div>';
    if (!z.tabs.length) return '<div class="empty">' + (z.loading ? '正在读分类…' : esc(ZONE_EMPTY)) + '</div>';
    return z.tabs.map(zoneCard).join('');
  }

  function zoneCard(tab) {
    var st = S.zone.byKey[tab.key] || { list: [], loading: true, err: '', done: false };
    var h = '<div class="card home-card"><div class="card-head"><div>' +
      '<div class="card-split-title">' + esc(tab.name) + '</div>' +
      '<div class="card-split-note">' + esc(st.err ? '没读到' : 'B 站音乐区 · 本周') + '</div>' +
      '</div>' + allBtn('zone', tab.key, tab.name) + '</div>';
    if (st.err) {
      h += '<div class="empty">这一栏这会儿读不到，' +
        '<button class="btn btn-ghost" type="button" data-act="zone-retry" data-zk="' + esc(tab.key) + '">重试</button></div>';
    } else if (!st.list.length) {
      h += '<div class="empty">' + (st.loading ? '正在读这一栏…' : '这一栏这会儿是空的') + '</div>';
    } else {
      h += '<div class="card-body card-list">' + st.list.slice(0, ZONE_ROWS).map(function (x, i) {
        var cur = !!(S.cur && x.bvid && S.cur.bvid === x.bvid);
        return lrow({
          rank: x.rank, showRank: false,          // M-211：分类卡不画名次列（数据里有 rank 也不画）
          cover: imgUrl(x.cover) || NOTE_IMG,
          name: esc(x.title),
          sub: x.up,
          num: fmtHeat(x.play),
          cls: cur ? ' is-current' : '',
          attrs: ' data-zk="' + esc(tab.key) + '" data-zi="' + i + '"'
        });
      }).join('') + '</div>';
    }
    return h + '</div>';
  }
  var ZONE_EMPTY = '这一栏这会儿读不到，过一会儿再看';
  var ZONE_ROWS = 5;          // M-208：每张卡正好 5 行，一屏装下、卡里不滚

  function loadZoneTabs() {
    var z = S.zone;
    z.loading = true;
    api('music_zone_tabs').then(function (d) {
      z.tabs = d.tabs || []; z.err = ''; z.loading = false;
      /* 拿到栏表后 renderTable 会回到 homeView，ensureZones 挨个补拉每一栏 */
      if (S.view === 'pick') { renderHead(); renderTable(); }
    }).catch(function (e) {
      z.tabs = []; z.err = e.message || ''; z.loading = false;
      if (S.view === 'pick') renderTable();
    });
  }

  /// 拉一栏（M-208）：每栏一份自己的状态，开始时就占位，避免 ensureZones 重复拉
  function loadZone(key) {
    var z = S.zone;
    var st = z.byKey[key] = { list: [], loading: true, err: '', done: false };
    api('music_zone_rank', { zone: key }).then(function (d) {
      st.list = d.items || []; st.name = d.name || ''; st.err = ''; st.loading = false; st.done = true;
      if (S.view === 'pick') renderTable();
    }).catch(function (e) {
      st.list = []; st.err = e.message || '读不到'; st.loading = false; st.done = true;
      if (S.view === 'pick') renderTable();
    });
  }

  /// 音乐榜（M-199 返工合并卡）：涨跌箭头 + 上一期/下一期 + 名次，10 条一屏。
  /// 不再和「B 站热歌榜」并排成两张一样的数据：名次与热度走排行榜那套（能切期数），
  /// 箭头只有最新一期有（周热度接口只给当前期），更早的期数只出名次，不编假箭头。
  /// 音乐榜的涨跌箭头（M-212 从 rankCard 里抽出来，卡和「全部」列表共用一份判断）。
  /// 只有最新一期有箭头（周热度接口只给当前期），更早的期数不编假箭头。
  function rankTrend() {
    var r = S.rank;
    var newest = !!(r.periods.length && String(r.periods[0].id) === String(r.id));
    var arrowOf = {};
    if (newest && !S.hw.err) {
      for (var k = 0; k < S.hw.list.length; k++) {
        var w0 = S.hw.list[k];
        arrowOf[String(w0.rank) + '|' + (w0.title || '')] = w0;
      }
    }
    return function (it, i) {
      var g = arrowOf[String(it.rank || i + 1) + '|' + (it.title || '')];
      if (!g) return null;
      var ch = Number(g.changes) || 0;
      if (g.isNew) return { cls: 'up', t: 'new' };
      if (ch > 0) return { cls: 'up', t: '↑' + ch };
      if (ch < 0) return { cls: 'down', t: '↓' + (-ch) };
      return null;
    };
  }

  function rankCard() {
    var r = S.rank;
    /* M-208：正好 5 行一屏，卡里不滚、也不再截断成 10 条 */
    var show = r.list.slice(0, ZONE_ROWS);
    var trendOf = rankTrend();
    /* M-212：卡头右边多了「全部」，卡只有 300 宽，说明文字只留「第 231 期」这一段，
       完整那串（含日期）挂在 title 上，鼠标停一下能看到 */
    var lab = r.label || '';
    var pmOnly = /第\s*\d+\s*期/.exec(lab);
    var h = '<div class="card"><div class="card-head"><div><div class="card-split-title">音乐榜</div>' +
      '<div class="card-split-note" title="' + esc(lab) + '">' +
      esc(r.err ? r.err : (pmOnly ? pmOnly[0] : (lab || '正在读…'))) + '</div></div>' +
      '<div class="card-head-acts">' + rankNav() + allBtn('rank', '', '音乐榜') + '</div></div>';
    if (show.length) {
      h += '<div class="card-body card-list">';
      for (var i = 0; i < show.length; i++) {
        var it = show[i];
        var on = S.cur && S.cur.bvid === it.bvid ? ' is-playing is-current' : '';
        h += lrow({
          cls: ' rrow' + on, attrs: ' data-rk="' + i + '" data-b="' + esc(it.bvid || '') + '"',
          rank: it.rank || i + 1, showRank: true,     // M-211：音乐榜保留名次列
          trend: trendOf(it, i), cover: imgUrl(it.cover) || NOTE_IMG,
          name: ttHtml(it.title || '（无标题）'), sub: it.singer || it.up || '',
          subKind: it.singer ? 'singer' : 'up',
          num: '<span class="rkheat">' + esc(fmtHeat(it.heat)) + '</span>'
        });
      }
      h += '</div>';
    } else {
      h += '<div class="empty">' + esc(r.err || '这一期还没读到') + '</div>';
    }
    return h + '</div>';
  }

  /// 新歌速递：封面 + 歌名 + 歌手 + 播放量，正好 5 行（M-208 每张卡一屏装下）
  function newCard() {
    var n = S.nw, show = n.list.slice(0, ZONE_ROWS);
    var h = '<div class="card"><div class="card-head"><div><div class="card-split-title">新歌速递</div>' +
      '<div class="card-split-note">' + esc(n.err ? '没读到' : 'B 站音乐中心 · 最近上架') + '</div></div>' +
      allBtn('nw', '', '新歌速递') + '</div>';
    if (show.length) {
      h += '<div class="card-body card-list">';
      for (var i = 0; i < show.length; i++) {
        var it = show[i];
        var on = S.cur && S.cur.bvid === it.bvid ? ' is-playing is-current' : '';
        h += lrow({
          cls: on, attrs: ' data-src="nw" data-i="' + i + '" data-b="' + esc(it.bvid || '') + '"',
          cover: imgUrl(it.cover) || NOTE_IMG, name: ttHtml(it.title || '（无标题）'),
          sub: it.singer || '', subKind: 'singer', num: '<span class="rkheat">' + esc(fmtHeat(it.play)) + '</span>'
        });
      }
      h += '</div>';
    } else if (n.err) {
      h += '<div class="empty">新歌这会儿读不到（' + esc(n.err) + '），过一会儿再看</div>';
    } else if (n.done) {
      h += '<div class="empty">这会儿没有新歌</div>';
    } else {
      h += '<div class="empty">正在读新歌…</div>';
    }
    return h + '</div>';
  }

  /// 播放后把当前那行滚进可视区（随机播放时最需要，否则看不出放了哪首）
  /// M-143：原来用 row.offsetTop 算位置，但 #list 是 static、offsetParent 是 .app，
  /// 算出来的值带着上面标题栏的高度，窗口一矮/列表一长就滚不到位（滚了也看不见）。
  /// 现在改用两个矩形的相对位置算，并且只滚「刚好露出来」的距离，已经在视野里就不动。
  function scrollToCur() {
    var box = pageBox();                 // M-456：滚的是整页那一层，行还在 #list 里
    if (!box) return;
    var list = el('list');
    var row = list ? list.querySelector('.srow.is-playing') : null;
    if (!row) return;
    var bh = box.clientHeight;
    var rb = row.getBoundingClientRect();
    if (!rb.height) return;              // 行还没排好版，等下面重试
    if (!bh) {                           // 容器此刻高度为 0（切视图/刚显示），下一帧再试一次
      if (!scrollToCur._retry) {
        scrollToCur._retry = true;
        requestAnimationFrame(function () { scrollToCur._retry = false; scrollToCur(); });
      }
      return;
    }
    var bb = box.getBoundingClientRect();
    var pad = 4;                          // 上下各留一点，别贴着边
    var top = rb.top - bb.top;            // 相对可视区的位置（负=在视野上方）
    if (top >= 0 && top + rb.height <= bh) return;   // 已经在可视区里：不乱滚
    var cur = box.scrollTop;
    var target;
    if (rb.height >= bh - pad * 2) {
      target = cur + top - pad;           // 行比可视区还高：顶对齐
    } else if (top < 0) {
      target = cur + top - pad;           // 在视野上方：滚到接近顶
    } else {
      target = cur + top + rb.height - bh + pad;   // 在视野下方：滚到接近底
    }
    box.scrollTop = Math.max(0, Math.round(target));
  }

  /// M-143：列表自己的高度也会变（底部弹出「播放失败」提示条、卡片变窄换行……），
  /// 那时正在放的行可能被挤出可视区。盯住 #list 的尺寸，一变就再露一次；60ms 合并连续变化。
  var _rzRo = null, _rzT2 = 0;
  function watchListResize() {
    var box = pageBox();                 // M-456：可视区高度变的是整页那层
    if (!box || typeof ResizeObserver === 'undefined' || _rzRo) return;
    _rzRo = new ResizeObserver(function () {
      if (_rzT2) clearTimeout(_rzT2);
      _rzT2 = setTimeout(function () { _rzT2 = 0; scrollToCur(); }, 60);
    });
    _rzRo.observe(box);
  }

  // 右键改一首歌的显示名（导入进来的默认是「原歌名 · 视频名」）
  function renameSong(it, row) {
    var tt = row.querySelector('.tt');
    if (!tt || row.querySelector('.rn')) return;
    var input = document.createElement('input');
    input.type = 'text';
    input.className = 'rn';
    input.value = it.alias || it.title || '';
    tt.replaceWith(input);
    input.focus(); input.select();
    var done = false;
    function fin(save) {
      if (done) return;
      done = true;
      var v = input.value.trim();
      if (!save || !v || v === (it.alias || it.title || '')) { renderTable(); return; }
      api('music_rename', { bvid: it.bvid, name: v }).then(function () {
        it.alias = v;
        toast('已改名');
        loadLib();
      }).catch(function (e) { toast(e.message); renderTable(); });
    }
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') fin(true);
      if (e.key === 'Escape') fin(false);
    });
    input.addEventListener('blur', function () { fin(true); });
  }
  // ---------------------------------------------------------------- 右键菜单
  // 右键不再直接进改名：先给一列能选的动作。菜单贴着鼠标出，靠近窗口右边/下边时翻到另一侧，留 8px
  var CTX = { it: null, row: null };
  function ctxClose() {
    var m = el('ctx');
    if (m) { m.hidden = true; m.innerHTML = ''; }
    CTX.it = null; CTX.trow = null;
  }
  function ctxShow(e, it, row) {
    var m = el('ctx');
    if (!m) return;
    CTX.it = it; CTX.trow = row;
    // M-421：听书页也要能移出——目标是固定那本（kind:'audio'），不再只认 S.openPl，
    // 否则听书页右键里压根没有「移出」这一项，点了毫无反应（用户报的「删不掉」）
    var ctxPlId = S.view === 'listen' ? ((fixedPl() || {}).id || '') : (S.view === 'pl' ? (S.openPl || '') : '');
    var inPl = !!ctxPlId;
    var h = '<button class="menu-item" data-ctx="rename">重命名</button>' +
      '<button class="menu-item" data-ctx="go">跳转原视频</button>' +
      '<button class="menu-item" data-ctx="research">重新搜索</button>' +
      '<button class="menu-item" data-ctx="swap">换 BV 号（换源）…</button>' +
      '<button class="menu-item" data-ctx="addpl">加入歌单…</button>';
    if (inPl) h += '<div class="menu-sep"></div><button class="menu-item is-danger" data-ctx="plrm">' +
      (S.view === 'listen' ? '移出听书' : '移出这个歌单') + '</button>';
    h += '<div class="menu-sep"></div><button class="menu-item is-danger" data-ctx="librm">从资料库移除</button>';
    m.innerHTML = h;
    m.hidden = false;
    // 摆位置：先量出真实大小，右边/下边放不下就翻到鼠标左边/上边，四周永远留 8px
    var w = m.offsetWidth, hh = m.offsetHeight, pad = 8;
    var x = e.clientX + 2, y = e.clientY + 2;
    if (x + w + pad > window.innerWidth) {
      x = Math.min(e.clientX - w - 2, window.innerWidth - w - pad);
    }
    if (y + hh + pad > window.innerHeight) {
      y = Math.min(e.clientY - hh - 2, window.innerHeight - hh - pad);
    }
    x = Math.max(pad, x);
    y = Math.max(pad, y);
    m.style.left = x + 'px';
    m.style.top = y + 'px';
  }
  el('list').addEventListener('contextmenu', function (e) {
    var row = e.target && e.target.closest ? e.target.closest('.srow') : null;
    if (!row || row.dataset.i === undefined) return;
    var it = S.rows[Number(row.dataset.i)];            // M-477：行里的条目按浏览列表取
    if (!it) return;
    e.preventDefault();
    ctxShow(e, it, row);
  });
  el('ctx').addEventListener('click', function (e) {
    var b = e.target && e.target.closest ? e.target.closest('button[data-ctx]') : null;
    if (!b) return;
    var act = b.getAttribute('data-ctx');
    var it = CTX.it, row = CTX.trow;
    ctxClose();
    if (!it) return;
    if (act === 'rename') { renameSong(it, row); return; }
    if (act === 'go') { openSourceVideo(it); return; }
    if (act === 'research') { rsOpen(it, row); return; }
    if (act === 'swap') { openSwap(it); return; }
    if (act === 'addpl') { openPlPickFor(it.bvid, plKindOf(it)); return; }
    var nm = it.alias || it.title || '这首歌';
    if (act === 'plrm') {
      // M-421：听书页没有 S.openPl，目标固定那本；其余情况仍是当前歌单
      var pid = S.view === 'listen' ? ((fixedPl() || {}).id || '') : (S.openPl || '');
      if (!pid) { toast(S.view === 'listen' ? '没找到「听书」这本，刷新一下再试' : '没找到这个歌单，刷新一下再试'); return; }
      var p = S.lib.playlists.filter(function (x) { return x.id === pid; })[0];
      var pn = p ? p.name : (S.view === 'listen' ? '听书' : '这个歌单');
      // M-474：听书那本移出时，字幕缓存与听书记录一起清；普通歌单不加这半句
      var isAudioPl = (S.view === 'listen') || !!(p && p.kind === 'audio');
      var askRm = isAudioPl
        ? ('把' + bk(nm) + '从' + bk(pn) + '里拿掉？这本的听书记录和字幕缓存也会一起删掉。')
        : ('把' + bk(nm) + '从' + bk(pn) + '里拿掉？资料库里还有这首。');
      askConfirm('移出歌单', askRm, '移出').then(function (ok) {
        if (!ok) return;
        api('music_pl_remove', { id: pid, bvid: it.bvid }).then(function () {
          if (isAudioPl) subStoreDropBook(it.bvid);
          toast('已移出' + bk(pn));
          loadLib();
        }).catch(function (er) { toast('没移出来：' + er.message); });
      });
      return;
    }
    if (act === 'librm') {
      askConfirm('从资料库移除', '把' + bk(nm) + '整个从资料库拿掉？所有歌单里都会一起消失，字幕缓存也一起清掉（本地音频缓存不动）。', '移除').then(function (ok) {
        if (!ok) return;
        api('music_lib_remove', { bvid: it.bvid }).then(function () {
          subStoreDropBook(it.bvid);
          toast('已从资料库移除');
          loadLib();
        }).catch(function (er) { toast('没移除：' + er.message); });
      });
    }
  });
  // 点别处、按 Esc、滚列表、窗口失焦都收菜单
  document.addEventListener('click', function (e) {
    var m = el('ctx');
    if (!m || m.hidden) return;
    if (e.target && e.target.closest && e.target.closest('#ctx')) return;
    ctxClose();
  }, true);
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { ctxClose(); rsClose(); }
  }, true);
  document.addEventListener('scroll', function () {
    var m = el('ctx');
    if (m && !m.hidden) ctxClose();
  }, true);
  window.addEventListener('blur', ctxClose);
  window.addEventListener('resize', ctxClose);

  // M-143：窗口拖小/拉大时，列表高度跟着变，正在放的那首可能被挤出可视区——停手后把它露出来。
  // 用定时器合并连续 resize，避免拖动窗口时一路上狂滚。
  var _rzTimer = 0;
  // M-257：窄档（≤620）歌行不生成「序号」「时长」两列，跨过 620 这条线要把当前列表重画一遍，
  // 否则已是窄档却还挂着宽档的 DOM（或反过来）。这里只认「跨越」，同一档内继续拖动不重画。
  var _narrowNow = isNarrow();
  window.addEventListener('resize', function () {
    var n = isNarrow();
    if (n !== _narrowNow) {
      _narrowNow = n;
      if (S.view === 'pick' || S.view === 'like' || S.view === 'pl' || S.view === 'catpl' ||
          S.view === 'search' || S.view === 'bv') renderTable();
    }
    if (_rzTimer) clearTimeout(_rzTimer);
    _rzTimer = setTimeout(function () { _rzTimer = 0; scrollToCur(); }, 120);
  });

  // 跳转原视频：用默认浏览器打开这首歌在 B 站的页面，bvid 就是这首歌现在记着的那条
  // 注意别叫 openVideo——榜单那边已经有一个同名函数（参数是下标），同名会互相覆盖
  function openSourceVideo(it) {
    var bv = (it && it.bvid) || '';
    if (!bv) { toast('这首歌没有 BV 号，打不开视频'); return; }
    api('open_url', { url: 'https://www.bilibili.com/video/' + bv }).catch(function (e) {
      toast('没打开浏览器：' + e.message);
    });
  }

  // ------------------------------------------------------- 重新搜索（原地展开的候选框）
  // 右键「重新搜索」：在这首歌正下方插一个框，把列表上那个歌名原样交给 B 站搜一次，
  // 结果照 B 站给的顺序列出来，人自己挑。
  // M-324：以前这条走的是「刷核心歌名 → 多路重搜 → 打分过滤」那套（照抄内核的 match_song），
  // 查询被改写、结果被筛，明明 B 站有的歌也会说没搜到；现在一个查询、一次搜索，不改写也不筛。
  // M-430：点候选＝直接换成这首播（以前是另一套「只听一下」），点右边「应用」把这歌换成那个源（music_swap_bv）。
  // 框是列表里的普通节点，列表一重画就跟着没了，所以不用额外的收尾。
  var RS = { it: null, box: null, row: null, items: [], busy: false, key: '', err: '', seq: 0 };
  function rsForget() { RS.it = null; RS.box = null; RS.row = null; RS.items = []; RS.busy = false; RS.key = ''; RS.err = ''; }
  /// M-435：收面板**只管收面板**——试听是「面板外还在放」的状态，Esc／「收起」／点面板外面
  /// 都不许把歌掐掉。结束试听只在：点了别的歌、切视图/切歌单、点「应用」换源、这一首自己放完。
  function rsClose() {
    if (RS.box && RS.box.parentNode) RS.box.parentNode.removeChild(RS.box);
    RS.seq++;                          // 框关了以后才回来的结果一律丢掉
    rsForget();
  }
  // M-194：候选框改成挂在 body 下的 fixed 浮层，位置跟着被点那行走（滚列表也不收）。
  // 水平对齐行左边缘、右边出界就回推；下面放不下翻到行上方；行滚出视口就贴住上/下边，别跟着跑出屏幕。
  function rsPlace() {
    var box = RS.box, row = RS.row;
    if (!box || !row || !row.isConnected) return;
    var r = row.getBoundingClientRect();
    var vw = window.innerWidth, vh = window.innerHeight, pad = 8;
    var bw = box.offsetWidth || 560, bh = box.offsetHeight || 240;
    var x = Math.round(r.left);
    if (x + bw > vw - pad) x = vw - pad - bw;
    if (x < pad) x = pad;
    var y = Math.round(r.bottom + 6);
    if (y + bh > vh - pad) y = Math.round(r.top - 6 - bh);   // 下面放不下就翻到行上方
    y = Math.max(pad, Math.min(y, vh - pad - bh));           // 两头都夹在视口里
    box.style.left = x + 'px';
    box.style.top = y + 'px';
  }
  function rsRowHtml(c, i) {
    var it = c.it || {};
    // M-434：正在试听的那条给个标记（宽屏是左侧那三根竖条、窄屏是标题后的「正在试听」小标），
    // 换一条就跟着走；判据只看条子上现在是不是这首候选，不另记一份状态。
    var aud = !!(TMPQ.on && S.cur && it.bvid && S.cur.bvid === it.bvid);
    return srow({
      cls: aud ? ' is-playing is-current' : '',
      attrs: ' data-rs="' + i + '"', idx: i + 1,
      cover: imgUrl(it.cover) || NOTE_IMG,
      name: ttHtml(it.title || '（无标题）'),
      sub: it.author || '',
      subKind: 'up',
      // M-460：候选行里 UP 名右边也跟一枚播放量（B 站搜索接口本来就带，拿不到就整块不画）
      views: it.play || 0,
      tag: aud ? ((c.tag ? c.tag + ' · ' : '') + '正在试听') : (c.tag || ''),
      when: esc(durText(it.duration)),
      acts: '<button class="btn btn-secondary" data-rs-apply="' + i + '">应用</button>'
    });
  }
  // 空态说人话：正在搜 / 搜出错 / 一条没搜到 / 还没填词
  function rsEmptyText() {
    if (RS.busy) return '正在搜「' + RS.key + '」…';
    if (RS.err) return '搜的时候出错了：' + RS.err;
    if (!RS.key) return '先填一个歌名再搜';
    return 'B 站没返回「' + RS.key + '」的结果';
  }
  function rsPaint() {
    var body = RS.box && RS.box.querySelector('.rs-body');
    if (!body) return;
    body.innerHTML = RS.items.length ? RS.items.map(rsRowHtml).join('') :
      '<div class="rs-note">' + esc(rsEmptyText()) + '</div>';
    rsPlace();   // 内容画完高度变了，重新摆一次
  }
  // M-324：一个查询、一次搜索，原样交给 B 站；结果照它给的顺序列出来。
  // 「重搜」= 拿框里那个词再搜一次（词没改就还是同一个查询）。
  function rsGo(keyText) {
    var it = RS.it, box = RS.box;
    if (!it || !box) return;
    var q = String(keyText == null ? RS.key : keyText).trim();
    // 同一个词再搜一次（「重搜」没改词）：上一批结果先留着，别在等网络那一下闪成空白
    var keep = (q === RS.key) && RS.items.length > 0;
    RS.key = q; RS.err = '';
    if (!keep) RS.items = [];
    if (!q) { RS.busy = false; rsPaint(); return; }
    RS.busy = true;
    rsPaint();
    var seq = ++RS.seq;
    api('music_search', { key: q, page: 1 }).then(function (d) {
      if (RS.it !== it || seq !== RS.seq) return;
      RS.items = ((d && d.items) || []).filter(function (c) { return c && c.bvid; }).map(function (c) {
        return { it: c, tag: c.bvid === it.bvid ? '正在用这条' : '' };
      });
      RS.busy = false;
      rsPaint();
    }).catch(function (e) {
      if (RS.it !== it || seq !== RS.seq) return;
      RS.items = []; RS.busy = false; RS.err = (e && e.message) || '网络不通';
      rsPaint();
    });
  }
  function rsOpen(it, row) {
    deadCancel();                                      // M-414：用户自己点了「重新搜索」，别再自动跳
    stallUser('research');                             // M-416：同上，10 秒从这一下重新数
    rsClose();
    if (!it || !row || !row.parentNode) return;
    // M-324：查询词 = 列表上显示的那个歌名（库里改过名的用改过的名），原样交出去，不改写
    var key0 = String((it.alias && it.alias.trim()) || it.title || it.alias || '').trim();
    var box = document.createElement('div');
    box.className = 'rsbox';
    box.innerHTML = '<div class="rs-hd">' +
      '<span class="grow">按这个歌名搜 B 站，挑一条换过来</span>' +
      '<input class="input rs-key" type="text" spellcheck="false" aria-label="搜索词" value="' +
        esc(key0) + '">' +
      '<button class="btn" data-rs-go="1">重搜</button>' +
      '<button class="btn" data-rs-close="1">收起</button></div>' +
      '<div class="rs-body"></div>';
    document.body.appendChild(box);   // M-194：浮层挂 body，不占列表高度
    RS.it = it; RS.box = box; RS.row = row; RS.items = []; RS.busy = false;
    RS.key = key0; RS.err = ''; RS.seq = 0;
    rsPaint();
    rsPlace();
    if (!key0) { rsPaint(); return; }
    rsGo(key0);
  }
  /// M-430：把一条 B 站候选放进队列并照常播——就在当前这首后面插一条；队列里已经有它就切过去。
  /// 插进来的这条只为这次播放（不进资料库、也不动那条失效记录），「上一首/下一首」照队列走。
  /// M-431：试听＝用一条「临时队列」走同一条播放路。
  /// 用户看到的坑：M-430 把候选当正常歌插进当前歌单，点一下试听歌单就凭空多一首（原话「直接就加进了
  /// 歌单这么离谱？不能保留我们之前那种形式吗」）。所以改成：队列换成只装这一首的临时队列，cutSong
  /// 正常起播（画面、条子、闸门、看护全走原来那套），歌单一行都不动；退出试听再把原来那份队列放回去。
  var TMPQ = { on: false, back: null };
  // M-431：退出试听时画面要挂回原来那首，但绝不许自己出声——这段时间里「画面自己报在播就补一下」的兜底全停
  var NOAUTO = false;
  var holdN = 0;                                     // M-431：挂回原来那首后按停它几次（B 站页面自己会开播）
  // M-435：试听那首刚自己放完的时刻。这段时间里一切「自动往下走」都压掉，条子停在它身上
  var tmpEnded = 0;
  function tmpPlay(c, why) {
    if (!c || !c.bvid) return false;
    if (!TMPQ.on) {
      // M-431 修：除了队列，还要记「试听前正在放的那首 + 放到第几秒 + 是否在播」。
      // 退出试听要靠它把条子摆回原来那首——用户是听着 A 切到别的歌单里点试听的，队列早被换成
      // 那一页的行了，只看 S.items[S.idx] 会摆成页面上某一行（经理实测：66CCFF 试听完变成「失效测试B」）。
      TMPQ.back = {
        items: S.items, idx: S.idx, cur: S.cur, pg: S.pg,
        plan: S.plan, fwd: S.fwd, abCur: S.abCur,
        view: S.view, openPl: S.openPl,
        song: S.cur || null,
        pos: (function () { var t = Number(uiCur()) || 0; return t > 0 ? t : 0; })(),
        playing: !document.body.classList.contains('paused')
      };
    }
    TMPQ.on = true;
    S.items = [{
      bvid: c.bvid, title: c.title || '', author: c.author || '', cover: c.cover || '',
      duration: c.duration || 0, liked: false, added: Date.now(),
      alias: '', singer: '', play: 0, dead: false, reason: ''
    }];
    S.idx = 0; S.plan = []; S.fwd = [];
    cutSong(0, { why: why || 'tmp', tmpKeep: true });
    return true;
  }
  /// 退出试听：队列、下标、视图放回原样；声音停掉；条子回到**试听前正在放的那首**
  /// （暂停态、位置留着、不自动重播打断用户）。M-431 修：原来那首以快照里的 `song` 为准，
  /// 不再拿「队列当前行」去猜；试听前本来就没在播就回「未播放」空态，别把候选留在条子上。
  /// 退出试听（静默）：只把原队列、下标、视图放回去，条子/声音/画面一概不动。
  /// M-435：给「马上要播别的歌」的入口用（点歌单另一首、上一首／下一首），
  /// 免得先闪一下原来那首再切走；要连条子一起摆回去的走 tmpOff。
  function tmpExit(keepView) {
    if (!TMPQ.on) return false;
    var b = TMPQ.back || {};
    TMPQ.on = false; TMPQ.back = null;
    stopSlowTimer();
    try { midStop(); } catch (e) {}
    S.failed = false; S.played = false;
    if (b.items) S.items = b.items;
    S.idx = typeof b.idx === 'number' ? b.idx : -1;
    S.plan = b.plan || S.plan;
    S.fwd = b.fwd || S.fwd;
    S.abCur = b.abCur || null;
    S.pg = Number(b.pg) || 1;
    if (!keepView && b.view) S.view = b.view;
    if (typeof b.openPl !== 'undefined') S.openPl = b.openPl;
    S.resumeAt = 0;
    return true;
  }
  /// 退出试听：队列、下标、视图放回原样；声音停掉；条子回到**试听前正在放的那首**
  /// （暂停态、位置留着、不自动重播打断用户）。M-431 修：原来那首以快照里的 `song` 为准，
  /// 不再拿「队列当前行」去猜；试听前本来就没在播就回「未播放」空态，别把候选留在条子上。
  function tmpOff(keepView) {
    if (!TMPQ.on) return false;
    var b = TMPQ.back || {};
    var back = b.song || null;
    var pos = Number(b.pos) || 0;
    tmpExit(keepView);
    try { openSound('none', { why: 'tmp-off' }); } catch (e) {}
    paintPlaying(false);
    S.cur = back;
    if (S.cur) { setNow(S.cur); barSeat(pos); }
    else barIdle();
    hideWarn();
    if (rowsShown()) renderTable();
    // M-431：画面也跟着回到原来那首（只摆着、不自动播），否则下一次按播放会放到候选那首去
    NOAUTO = true;
    if (S.cur && S.cur.bvid && !fetMode()) {
      // 条子先按原来那一秒占住：画面刚挂上时报的还是 0，不占就会被写成 0:00
      seekLock = pos > 0.5 ? pos : 0;
      seekLockAt = Date.now();
      try {
        REAL.forceZero = false;                    // 别让新挂上的页面又被「切歌回 0」按住
        embedMount(S.cur.bvid, false, Number(S.pg) || 1);
      } catch (e) {}
      tmpSeekBack(S.cur.bvid, pos);                // 位置留着：画面自己报 0 会把条子拉回 0:00
    } else if (S.cur && fetMode()) {
      // M-486b：取流模式不挂页面——原来那首的声音盒还留着源，把位置挪回试听前那一秒、按停，
      // 再把画面层那块 iframe 清空（别为了「摆个位置」又把 B 站页面拉起来）
      try { if (FET.el && FET.on) FET.el.currentTime = pos; } catch (e) {}
      FET.paused = true;
      paintPlaying(false);
      embedBlank();
    } else if (!S.cur) {
      // 没在播：连页面一起撤掉，否则候选那页自己报的位置会把「未播放」又刷回候选
      try { embedHide(); } catch (e) {}
      try {
        REAL.need = ''; REAL.needPage = 1; REAL.armed = false;
        REAL.t = 0; REAL.dur = 0; REAL.paused = true;
        EMB.bvid = ''; EMB.paused = true;
        var fr = embedFrameEl(); if (fr) fr.src = 'about:blank';
      } catch (e) {}
    }
    holdQuiet();
    // 声音真停了没有：等页面把 pause 报回来再看，`data-snd` 里 sources 要是空的
    try { sndCheck('tmp-off', true); } catch (e) {}
    setTimeout(function () { if (!TMPQ.on) { try { sndCheck('tmp-off-1', true); } catch (e) {} } }, 1300);
    setTimeout(function () { if (!TMPQ.on) { try { sndCheck('tmp-off-2', true); } catch (e) {} } }, 2700);
    return true;
  }
  /// M-431：把条子摆到某一秒（不启动、不下发任何命令）。时长拿不到就只写时间、不动进度条。
  function barSeat(pos) {
    var d = uiDur();
    pos = Number(pos) > 0 ? Number(pos) : 0;
    if (d > 0 && pos > d) pos = d;
    if (el('cur')) el('cur').textContent = pos > 0 ? fmt(pos) : '0:00';
    if (el('pfill')) el('pfill').style.width = (d > 0 && pos > 0) ? Math.min(100, pos / d * 100) + '%' : '0%';
  }
  /// M-431：试听前什么都没在播——条子摆回「未播放」，别把候选留在上面了
  function barIdle() {
    S.cur = null;
    if (el('title')) { el('title').textContent = '未播放'; el('title').title = ''; }
    if (el('author')) el('author').innerHTML = '';
    if (el('cover')) el('cover').src = NOTE_IMG;
    if (el('dur')) el('dur').textContent = '0:00';
    pgBadgePaint();   // M-439：没在放任何一首，「第 N P」也收掉
    viewsPaint();     // M-444：播放量同样收掉
    barSeat(0);
    try { syncLike(false); } catch (e) {}
    paintPlaying(false);
  }
  /// M-431：恢复后把画面拨回原来那一秒（暂停态下发 seek 不会出声）。页面对上这首、挂好了才发，最多 4 次。
  function tmpSeekBack(bv, pos) {
    if (!(pos > 3)) return;
    var n = 0;
    (function tick() {
      if (TMPQ.on || !S.cur || S.cur.bvid !== bv || !realOn()) return;
      if (REAL.armed && Math.abs((Number(REAL.t) || 0) - pos) > 3) {
        // 上限用这首自己的时长（画面刚挂上时 REAL.dur 还是 0，不能拿它当上限）
        var cap = Number(S.cur && S.cur.duration) || (Number(REAL.dur) > 0 ? Number(REAL.dur) : pos);
        try { realCtl('seek', Math.min(pos, cap)); } catch (e) {}
      }
      if (n++ < 4) setTimeout(tick, 900);
    })();
  }
  /// M-435：试听那首自己放完了——不跳下一首、也不变「未播放」：条子仍挂着这一首
  /// （停在它的时长上、不出声），原队列在后台放回去，用户点任何一行照常播。
  function tmpFinish() {
    if (!TMPQ.on) return;
    var song = S.cur || null;
    var d = Number(song && song.duration) || Number(REAL.dur) || 0;
    tmpEnded = Date.now();
    tmpExit(true);
    S.cur = song;
    if (song) setNow(song);
    if (d > 0 && el('dur')) el('dur').textContent = fmt(d);
    barSeat(d);
    NOAUTO = true;                                     // 页面那点残余动静不许把这首又续上
    realWantClear();                                   // M-437/M-454：放完收拾好了，谁也别再替它按播放
    REAL.playN = 0;
    paintPlaying(false);
    try { sndCheck('tmp-end', true); } catch (e) {}
  }
  /// M-431：挂回原来那首之后 B 站页面自己会开播——按住它，绝不替用户出声
  function holdQuiet() {
    holdN = 0;
    (function tick() {
      if (!NOAUTO || TMPQ.on) return;
      try { realCtl('pause'); } catch (e) {}
      REAL.paused = true;
      paintPlaying(false);
      if (holdN++ < 7) setTimeout(tick, 500);
    })();
  }
  try { window.daliTmpState = function () { return { on: TMPQ.on }; }; } catch (e) {}
  /// M-430/M-431：点候选＝换成这首播（试听不再另开一路 <audio>，也不再往歌单里插）
  /// M-434：面板**不再随点候选收起**——用户要接着听下一条，不用每次重开一遍重新搜索。
  /// 只换播放、只把「正在试听」标记挪到这一条（重画候选那几行，不是重画歌单），面板位置不动。
  /// M-435：收面板只管收面板——Esc／「收起」／点面板外面都**不动播放**，正在试听的那条继续放、
  /// 条子不动；试听只在点别的歌、切视图/切歌单、点「应用」换源、这首自己放完时结束。
  function rsPreview(c) {
    if (!c || !c.bvid) return;
    // 点的是正在试听的那条：什么都不用做，别把它从 0:00 重放一遍
    if (TMPQ.on && S.cur && S.cur.bvid === c.bvid) return;
    tmpPlay(c, 'rs-pick');
    if (RS.box) rsPaint();                       // 标记跟着走；候选框还在原地
  }

  function rsApply(it, c) {
    if (!it || !c || !c.bvid) return;
    api('music_swap_bv', { old: it.bvid, new: c.bvid }).then(function (d) {
      var s = d && d.song ? d.song : null;
      // M-435：收面板不再顺手结束试听，所以「应用」换源这条得自己收——换完回到原来那首
      if (TMPQ.on) tmpOff();
      rsClose();
      // M-415：换源＝换了一条别的视频，歌名和 UP 都跟着新源走（旧的自定义名、旧歌手已被清空）
      toast('已换成新源，歌名和 UP 跟着更新了');
      // 正在放的就是这首：底栏整条换成新记录，不打断当前播放
      if (S.cur && S.cur.bvid === it.bvid) {
        if (s) S.cur = s;
        S.cur.bvid = c.bvid;
        setNow(S.cur);
      }
      loadLib();
    }).catch(function (e) { toast('没换成：' + e.message + '（原曲没动）'); });
  }
  document.addEventListener('click', function (e) {
    var t = e.target;
    if (!RS.box || !t || !t.closest) return;
    var ap = t.closest('[data-rs-apply]');
    if (ap) {
      e.stopPropagation();
      var c = RS.items[Number(ap.getAttribute('data-rs-apply'))];
      if (c && c.it && RS.it) rsApply(RS.it, c.it);
      return;
    }
    if (t.closest('[data-rs-go]')) {
      e.stopPropagation();
      var kb = RS.box.querySelector('.rs-key');
      rsGo(kb ? kb.value : '');
      return;
    }
    if (t.closest('[data-rs-close]')) { e.stopPropagation(); rsClose(); return; }
    var r = t.closest('[data-rs]');
    if (r) {
      e.stopPropagation();
      var cc = RS.items[Number(r.getAttribute('data-rs'))];
      if (cc && cc.it) rsPreview(cc.it);
    }
  }, true);
  // 候选框顶部那个搜索词：回车就按它再搜一次（可以填别名）
  document.addEventListener('keydown', function (e) {
    if (!RS.box || e.key !== 'Enter') return;
    var t = e.target;
    if (t && t.classList && t.classList.contains('rs-key')) {
      e.preventDefault();
      e.stopPropagation();
      rsGo(t.value);
    }
  }, true);
  // M-194：候选框是浮层，滚列表时跟着被点那行走，不再一滚就收
  document.addEventListener('scroll', function () { if (RS.box) rsPlace(); }, true);
  window.addEventListener('resize', function () { if (RS.box) rsPlace(); });
  // 点框外（也别把右键菜单自己那次点击当外点）收掉
  document.addEventListener('click', function (e) {
    if (!RS.box) return;
    var t = e.target;
    if (!t || !t.closest) return;
    if (RS.box.contains(t)) return;
    // M-434：点候选之后候选那几行重画过一遍，手里这颗已经是旧节点、不在框里了——那不算点外面
    if (t.closest('[data-rs]') || t.closest('[data-rs-apply]')) return;
    // M-435：播放条上的一切（进度条、播放/暂停、音量、封面、上一首/下一首）都只是操作播放，
    // 不算「点外面」——试听是面板外还在放的状态，点条子不许把面板收掉、更不许把歌掐了
    if (t.closest('#bar')) return;
    if (t.closest('#ctx')) return;
    rsClose();
  }, true);

  // ---------------------------------------------------------------- 有声书续播（M-317）
  // 只有「有声书」歌单（kind === 'audio'）里点的那首才管：多P 选择、每 5 秒记听到哪、下次接着听。
  // 普通歌单里 S.abCur 恒为 null，下面这些函数全部空转，不写任何进度。
  var abPickTok = 0;
  function abOpenPl() {
    // M-379：只有从侧栏「听书」那一页点开的才算听书（记进度、多P 条、续播）；别处点开的长音频当普通歌
    if (S.view !== 'listen') return null;
    return fixedPl();
  }
  function abKeyOf(bvid, p) { return !p || Number(p) <= 1 ? bvid : bvid + ':p' + Number(p); }
  function abCurFor(it, p) {
    if (!it || !it.bvid || !abOpenPl()) return null;
    return { bvid: it.bvid, p: Number(p) || 1 };
  }
  /// M-352 返修：分P 表按 bvid 缓存。以前只有「点开有声书歌单里的这一首」才会去拉分P，
  //  从「我喜欢的音乐」、首页卡片、搜索点开同一本书时既没有换集入口、也看不出在第几 P——
  //  那是死路。现在只要正在放的是多P 长音频，条子就浮出来，跟从哪个入口进来无关。
  var abPartsCache = {};              // bvid -> 分P 表（null = 正在问 / 问失败，不再重发）
  function abPartsOf(bvid) {
    if (!bvid) return null;
    if (abPartsCache[bvid]) return abPartsCache[bvid];
    if (abPartsRef.bvid === bvid && abPartsRef.ps && abPartsRef.ps.length) return abPartsRef.ps;
    return null;
  }
  function abIsBook(bvid) {
    var ps = abPartsOf(bvid);
    return !!(ps && ps.length > 1);
  }
  /// 长音频（≥30 分钟）或有声书歌单里的，才去问一次分P：普通歌不用多发这个请求
  function abPartsProbe(it) {
    if (!it || !it.bvid) return;
    // M-379：只有从固定那本「有声书」里点开才去问分P 表；首页/搜索点开的长音频当普通歌
    if (abOpenPl()) abPartsFetch(it.bvid);
  }
  function abPartsFetch(bvid, cb) {
    if (!bvid || Object.prototype.hasOwnProperty.call(abPartsCache, bvid)) {
      if (cb) cb();   // M-406：已经在手上就直接叫一下（条子要按这一集时长改字）
      return;
    }
    abPartsCache[bvid] = null;
    api('music_parts', { bvid: bvid }).then(function (d) {
      var ps = (d && d.ok !== false && d.parts) || [];
      abPartsCache[bvid] = ps.length ? ps : null;
      if (cb) { try { cb(); } catch (e) {} }   // M-406
      // 还是正在放的这一首才把它摆出来（期间换歌了就算了，下一次起播自己会摆）
      if (ps.length > 1 && S.idx >= 0 && S.items[S.idx] && S.items[S.idx].bvid === bvid) {
        abPickSync(S.items[S.idx]);
        pgBadgePaint();   // M-439：分P 表到了，「第 N P」这时候才敢显示
        // M-371：分P 表到了才知道这一 P 的 cid，字幕那条跟着补问一次
        subSync(S.items[S.idx]);
      }
      // M-404：分P 表到了，被「时长还不知道」挡下的那次续读现在可以发了
      if (REAL.resume > 0 && REAL.need === bvid) realResumeGo();
      // M-361：刚才因为分集表没到被挡下的那一跳，表到了按同一个格位补上
      if (seekRatioPend > 0 && S.idx >= 0 && S.items[S.idx] && S.items[S.idx].bvid === bvid) {
        var sr = seekRatioPend; seekRatioPend = 0;
        var pd0 = abPartDurOf(bvid, Number(S.abCur ? S.abCur.p : S.pg) || 1);
        if (pd0 > 0) seekTo(sr * pd0);
      }
    }).catch(function () { delete abPartsCache[bvid]; });
  }
  /// 这一首（这一 P）该从哪儿接着听：没记过、听到 30 秒以内、或者已经在结尾 30 秒内，都从头放。
  /// M-321：partDur = 目标那一集自己的时长（分P 表里的 duration）。老版本记进度时把整本书
  /// 当一条 B 站时间线，裸键里存过「比单集还长」的坏值——不卡这个上限，一点行就被 seek 到书中间去。
  function abSaved(it, p, partDur) {
    if (!it || !it.bvid) return 0;
    var v = Number((S.lib.progress || {})[abKeyOf(it.bvid, p)]) || 0;
    if (v < 30) return 0;
    var dur = Number(partDur) || Number(it.duration) || 0;
    if (dur > 60 && v > dur - 30) return 0;
    return v;
  }
  // M-321：最近一次拿到的分P 表（abPlayRow / abPickSync 都会存），abSaved 卡上限时按它取单集时长
  var abPartsRef = { bvid: '', ps: [] };
  function abPartDurOf(bvid, p) {
    // M-361：分P 表除了 abPartsRef 那份，abPartsFetch 还会写进 abPartsCache——
    // 单P 的长音频（整本一个视频）走不到 abPickSync，只能从这里取到它自己的时长。
    var ps = abPartsOf(bvid);
    if (!ps || !ps.length) return 0;
    var want = Number(p) || 1;
    for (var i = 0; i < ps.length; i++) {
      if (Number(ps[i].page) === want) return Number(ps[i].duration) || 0;
    }
    var rec = ps[want - 1];
    return rec ? (Number(rec.duration) || 0) : 0;
  }
  /// M-439：播放条歌名左边那枚「第 N P」。只在「这一首确实有多个 P、表也在手上」时出现；
  /// 单 P 的视频、普通歌、分P 表还没到时一律隐藏（不写「第 1 P」，DOM 里也不留字）。
  function pgBadgePaint() {
    var b = el('pgBadge');
    if (!b) return;
    var it = S.cur;
    var ps = (it && it.bvid) ? abPartsOf(it.bvid) : null;
    var cur = Number(S.pg) || 1;
    if (!ps || ps.length < 2 || cur < 1 || cur > ps.length) {
      b.hidden = true;
      b.textContent = '';
      b.removeAttribute('title');
      return;
    }
    b.hidden = false;
    b.textContent = '第 ' + cur + ' P';
    b.title = '共 ' + ps.length + ' P';
  }
  /// M-444：歌名右边那枚播放量（跟歌单行、歌卡同一套 viewsOf：小三角 + 数字）。
  /// 库里没记过 / 是 0 就整块收掉，不显示 0、也不留个空壳。
  function viewsPaint() {
    var box = el('views');
    if (!box) return;
    var html = viewsOf(S.cur && S.cur.play);
    box.innerHTML = html;
    box.hidden = !html;
  }
  function abAfterBoot() {
    var r = Number(S.abResume) || 0;
    S.abResume = 0;
    if (r > 0) {
      // M-317 返修：这一跳是我们自己发的「接着上次听」，不是 B 站的记忆进度晚到——
      // 不然起播看门狗会把 200 秒的跳变当成「画面自己往前跳」又压回 0（实测整首从头放）。
      EMB.userSeek = true;
      EMB.wdAt = 0;
      embedSeek(r);                          // 走同一个 embedSeek，音画同步那套不用另写
    }
  }
  // 每 5 秒记一次「听到哪了」；暂停、没落位、不在有声书里都不写。
  // M-319：顺手做听书记录采样——每 60 秒落一个点（几点几分、哪本书哪集、听到第几秒）。
  // 暂停不落（这个函数本来就被暂停挡住），换书换集重新数 60 秒。
  var abSample = { key: '', at: 0 };
  function abSaveNow() {
    var c = S.abCur;
    // M-351：真页面模式（REAL）下 EMB.landed 永远是 false、embClock() 也不动，以前这里直接 return，
    // 导致有声书的「听到哪了」只在旧嵌入播放器时代记得下来——真页面上听一整本也一条进度都没有。
    // 现在两种播放壳都认：真页面看 REAL.armed / REAL.paused / REAL.t。
    var landed = realOn() ? !!REAL.armed : !!EMB.landed;
    var paused = realOn() ? !!REAL.paused : !!EMB.paused;
    if (!c || !landed || paused) return;
    var secs = Math.floor(Number(realOn() ? REAL.t : embClock()) || 0);
    if (!(secs > 0)) return;
    // M-317：本地这一份也得跟着走——不然暂停后马上再点同一首，读到的还是上次 loadLib 的旧值，从 0 起播
    if (!S.lib.progress) S.lib.progress = {};
    S.lib.progress[abKeyOf(c.bvid, c.p)] = secs;
    api('music_progress_set', { bvid: c.bvid, p: c.p, secs: secs }).catch(function () {});
    // M-319 采样：同一本书同一集，从落位那刻起每满 60 秒记一个点
    var key = c.bvid + ':' + c.p;
    var now = Date.now();
    if (abSample.key !== key) { abSample.key = key; abSample.at = now; abMark(c, secs); return; }
    if (now - abSample.at >= 60000) {
      abSample.at = now;
      abMark(c, secs);
    }
  }
  /// M-360：把「这本书 · 第几集 · 第几秒」立刻写进内核的「上次听到」（`music_listen_last` 读的就是它）。
  /// 这条路原来只有满 60 秒的采样才走，换集后 60 秒内离开就还停在上一次跑满 60 秒的那一集——
  /// 用户看到的就是「不管在哪一集听，回来永远接着第 4 集」。现在换集那一刻写一次、离开那一刻再补一次。
  function abMark(c, secs) {
    var it2 = (S.items || [])[S.idx] || {};
    api('music_listen_log_add', {
      bvid: c.bvid, p: c.p, pos: secs,
      title: it2.title || '',
      part: c.p > 1 ? (S.abPartName || ('P' + c.p)) : (it2.title || '')
    }).catch(function () {});                // 记录失败不弹框，不吵人
  }
  /// M-360：离开的那一刻补写一次——切页、切模块、关窗、切到别的程序都等不到下一拍 5 秒。
  function abFlush() {
    var c = S.abCur;
    if (!c) return;
    var landed = realOn() ? !!REAL.armed : !!EMB.landed;
    if (!landed) return;
    var secs = Math.floor(Number(realOn() ? REAL.t : embClock()) || 0);
    if (!(secs > 0)) return;
    if (!S.lib.progress) S.lib.progress = {};
    S.lib.progress[abKeyOf(c.bvid, c.p)] = secs;
    api('music_progress_set', { bvid: c.bvid, p: c.p, secs: secs }).catch(function () {});
    abMark(c, secs);
  }
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') abFlush();
  });
  window.addEventListener('pagehide', abFlush);
  window.addEventListener('beforeunload', abFlush);
  setInterval(abSaveNow, 5000);
  // 有声书里的行（M-320）：不再弹选P框——内核记着「这本书上次听到第几集」（music_listen_last），
  // 直接跳回那一集；每集听到第几秒由 M-317 的进度接上（applySong 里 abSaved），没听过的书从第一集开头放。
  // 想换集用有声书歌单里那条「第几 P」悬浮条（M-352，abPickSync 填充）。
  // M-318：分P 走 7 天落盘缓存，问过的书毫秒级回包；没问过的要等 B 站——
  // 超过 250ms 还没回包才 toast 提示一声，别让缓存命中时提示一闪而过。
  function abPlayRow(i) {
    var it = S.items[i];
    if (!it || !it.bvid) { cutSong(i, { why: 'audio' }); return; }
    var tok = ++abPickTok;
    var warnT = setTimeout(function () { toast('正在问 B 站要分P…'); }, 250);
    Promise.all([
      api('music_parts', { bvid: it.bvid }),
      api('music_listen_last', { bvid: it.bvid }).catch(function () { return null; })
    ]).then(function (rs) {
      if (tok !== abPickTok) return;         // 又点了别的歌，这回包作废
      clearTimeout(warnT);
      var ps = (rs[0] && rs[0].parts) || [];
      abPartsRef = { bvid: it.bvid, ps: ps }; // M-321：分P 表存给 abSaved 卡坏进度上限用
      var last = rs[1];
      var p0 = 1;
      if (last && Number(last.p) >= 1 && (!ps.length || Number(last.p) <= ps.length)) p0 = Number(last.p);
      // M-319：落听书记录采样点时 part 字段写集名；p=1 用书名，别留着上一本的集名
      S.abPartName = (p0 > 1 && ps[p0 - 1]) ? (ps[p0 - 1].part || ('P' + p0)) : '';
      cutSong(i, { p: p0, why: 'audio' });
    }).catch(function () {
      if (tok !== abPickTok) return;
      clearTimeout(warnT);
      cutSong(i, { p: 1, why: 'audio' });    // 问不到就当没听过，第一集开头放，不挡人
    });
  }

  // #region 听书续播
  // M-359：续读不分入口。以前只有「从有声书歌单的行点进去」（abPlayRow）才会问内核「上次听到第几集」，
  // 从首页 / 精选 / 搜索 / 有声书那一页的卡片点开，一律从第 1 P 的 0:00 起——用户看到的就是「只有第一集能续」。
  // 现在长音频（列表里记的是整本书，时长 ≥1800 秒）切歌前先问一次分P 表和上次听到第几集，
  // 再按「哪一集 + 那一集的第几秒」切过去；问不到就照旧从第 1 P 开头放，不挡人。
  var abResumeTok = 0;
  /// 这一集该从第几秒接：本地进度表优先，没有就问内核；30 秒以内、或已经到结尾 30 秒内都从头。
  function abProgSecs(bvid, p, ps) {
    var key = abKeyOf(bvid, p);
    var v = Number((S.lib.progress || {})[key]) || 0;
    var done = v > 0 ? Promise.resolve(v) : api('music_progress_get', { bvid: bvid, p: p })
      .then(function (d) { return Number(d && d.secs) || 0; })
      .catch(function () { return 0; });
    return done.then(function (secs) {
      var rec = ps && ps[Number(p) - 1];
      var dur = rec ? (Number(rec.duration) || 0) : 0;
      if (secs < 30) return 0;
      if (dur > 60 && secs > dur - 30) return 0;
      return secs;
    });
  }
  function abResumeCut(i, opt) {
    var it = S.items[i] || {};
    var tok = ++abResumeTok;
    Promise.all([
      api('music_parts', { bvid: it.bvid }).catch(function () { return null; }),
      api('music_listen_last', { bvid: it.bvid }).catch(function () { return null; })
    ]).then(function (rs) {
      if (tok !== abResumeTok) return;                 // 又点了别的歌，这回包作废
      var ps = (rs[0] && rs[0].parts) || [];
      var last = rs[1];
      abPartsRef = { bvid: it.bvid, ps: ps };
      var p0 = 1;
      if (ps.length > 1 && last && Number(last.p) >= 1 && Number(last.p) <= ps.length) p0 = Number(last.p);
      return abProgSecs(it.bvid, p0, ps).then(function (secs) {
        if (tok !== abResumeTok) return;
        if (p0 > 1) S.abPartName = (ps[p0 - 1] && ps[p0 - 1].part) || ('P' + p0);
        if (secs > 0) S.abJumpTo = secs;
        cutSong(i, { p: p0, why: opt.why || '', resume: true });
      });
    }).catch(function () {
      if (tok !== abResumeTok) return;
      cutSong(i, { p: 1, why: opt.why || '', resume: true });   // 问不到就当没听过，第一集开头放
    });
  }

  // #endregion 听书续播

  // M-352：有声书歌单里的「第几 P」悬浮条。M-320 那套摆在播放页画面左边的下拉框（#abSide / #abPartSel）
  // 已经整条删掉：现在它浮在歌单列表上方（内容区中间偏右），点开是一张「P 号 + 集名 + 单集时长」的列表，
  // 点一行就换到那一集；列表本身不吃鼠标，底下的行照常点、照常滚。
  var abPickTok2 = 0;
  /* M-357：分P 条跟着「正在放的那一行」走——它是行内一格（插在 .srow-act 后面，三枚按钮右边）。
     列表每重画一次，行连根换掉，这一格也被摘下来，所以节点引用攥在 abPill 手里，重画后重新插回去；
     不要再拿 getElementById 找它（被摘下来时找不着）。 */
  var abPill = el('abPick');
  var abPickCur = 1, abPickPart = '';
  function abQ(sel) { return abPill ? abPill.querySelector(sel) : null; }
  function abPickClose() {
    var pop = abQ('.ab-pick-pop'), btn = abQ('.ab-pick-btn');
    if (pop) pop.hidden = true;
    if (abPill) abPill.classList.remove('is-open');
    if (btn) btn.setAttribute('aria-expanded', 'false');
  }
  function abPickHide() {
    abPickTok2++;
    abPickClose();
    if (abPill) abPill.hidden = true;
  }
  /// 插到正在放那一行的行尾（三枚按钮右边），返回那一行；页面上没有这一行就返回 null
  function abPickMount() {
    if (!abPill || S.idx < 0) return null;
    var list = el('list');
    var row = list ? list.querySelector('.srow.is-current') : null;
    if (!row) return null;
    var act = row.querySelector('.srow-act');
    if (act) {
      if (abPill.previousElementSibling !== act) act.insertAdjacentElement('afterend', abPill);
    } else if (abPill.parentNode !== row) {
      row.appendChild(abPill);
    }
    return row;
  }
  /// 宽窗放完整条子，窄窗收成「P3 ▾」：内容区窄于 860（≈窗口 1100 以下）或塞完歌名剩不到 80px 就降级
  function abPickMode() {
    if (!abPill) return;
    var row = abPill.parentNode;
    abPill.classList.remove('is-short');
    var main = row && row.querySelector ? row.querySelector('.srow-main') : null;
    var pane = el('pane');
    var room = pane ? pane.clientWidth : 0;
    var tw = main ? main.getBoundingClientRect().width : 9999;
    abPill.classList.toggle('is-short', room < 860 || tw < 80);
  }
  /// 按钮上的字：宽窗「第 N P」+ 集名，窄窗只剩「PN」
  function abPickPaint() {
    if (!abPill) return;
    var short = abPill.classList.contains('is-short');
    var n = abQ('.ab-pick-n'), t = abQ('.ab-pick-t');
    if (n) n.textContent = short ? ('P' + abPickCur) : ('第 ' + abPickCur + ' P');
    if (t) t.textContent = abPickPart || ('P' + abPickCur);
  }
  /// 弹层贴着条子打开：默认在条子下方，下面装不下就翻到上方；左右上下都夹在模块内容区里。
  /// 窗口矮到整个弹层都放不下时先压矮（列表自己滚），不留一截伸到内容区外面
  function abPickPlace() {
    var pop = abQ('.ab-pick-pop'), pane = el('pane');
    if (!abPill || !pop || !pane || pop.hidden) return;
    var pr = pane.getBoundingClientRect();
    var cap = Math.round(pr.height - 16);
    pop.style.maxHeight = '';
    if (cap > 120 && pop.offsetHeight > cap) pop.style.maxHeight = cap + 'px';
    var r = abPill.getBoundingClientRect();
    var pw = pop.offsetWidth || 320, ph = pop.offsetHeight || 0, gap = 6;
    var left = r.left;
    if (left + pw > pr.right - 8) left = r.right - pw;
    left = Math.max(pr.left + 8, Math.min(left, pr.right - 8 - pw));
    var top = r.bottom + gap;
    if (window.innerHeight - r.bottom < ph + gap + 8 && r.top > ph + gap + 8) top = r.top - gap - ph;
    if (ph) top = Math.max(pr.top + 8, Math.min(top, pr.bottom - 8 - ph));
    else top = Math.max(pr.top + 8, top);
    pop.style.left = Math.round(left) + 'px';
    pop.style.top = Math.round(top) + 'px';
  }
  /// 把分P 表填进条子：按钮显示「第 N P + 这一集的名字」，弹层表头写共几P 和这一集的名字，
  /// 每行 P 号 / 集名 / 单集时长
  function abPickFill(ps) {
    var cur = Number(S.pg) || 1;   // 条子上显示的第几 P 跟正在放的那一 P 走，不分入口
    var part = '';
    for (var i = 0; i < ps.length; i++) {
      if (Number(ps[i].page) === cur) { part = ps[i].part || ''; break; }
    }
    abPickCur = cur;
    abPickPart = part || ('P' + cur);
    var h = abQ('.ab-pick-hd'), list = abQ('.ab-pick-list');
    if (h) h.textContent = '共 ' + ps.length + ' P · ' + abPickPart;
    if (!list) return;
    list.innerHTML = ps.map(function (p) {
      var pg = Number(p.page) || 1;
      var on = pg === cur;
      var nm = p.part || ('第 ' + pg + ' P');
      return '<button class="ab-pick-row' + (on ? ' is-current' : '') + '" type="button" role="option"' +
        ' aria-selected="' + (on ? 'true' : 'false') + '"' +
        ' data-abp="' + pg + '" data-abname="' + esc(nm) + '">' +
        '<span class="ab-pick-p">P' + pg + '</span>' +
        '<span class="ab-pick-c">' + esc(nm) + '</span>' +
        '<span class="ab-pick-d">' + durText(Number(p.duration) || 0) + '</span>' +
        '</button>';
    }).join('');
  }
  function abPickOpen() {
    var pop = abQ('.ab-pick-pop'), btn = abQ('.ab-pick-btn'), list = abQ('.ab-pick-list');
    if (!abPill || !pop || !pop.hidden) return;
    pop.hidden = false;
    abPill.classList.add('is-open');
    if (btn) btn.setAttribute('aria-expanded', 'true');
    abPickPlace();
    // 当前那一集滚到弹层里看得见的地方（几百 P 的书，打开时别停在最上面）
    var on = list ? list.querySelector('.is-current') : null;
    if (on && list) {
      var top = on.offsetTop, lh = on.offsetHeight, sh = list.clientHeight;
      if (top < list.scrollTop) list.scrollTop = Math.max(0, top - 8);
      else if (top + lh > list.scrollTop + sh) list.scrollTop = top + lh - sh + 8;
    }
  }
  /// 每次起播 / 换集（applySong、renderTable 画完）同步一次：正在放的不是多P 长音频、或者列表里
  /// 没有正在放的那一行（别的页），就把整条收起来。M-379 起只有从侧栏「听书」点开的才出这一条，
  /// 首页/搜索/别的歌单里点开同一本书都不出（用户改的口径：听书之外当普通歌）。
  function abPickSync(it) {
    if (!abPill) return;
    if (!abOpenPl()) { abPickHide(); return; }
    if (!it || !it.bvid) { abPickHide(); return; }
    var ps = abPartsOf(it.bvid);
    if (!ps) { abPartsProbe(it); abPickHide(); return; }   // 分P 还没问到：先收着，回来再摆
    if (ps.length <= 1) { abPickHide(); return; }
    abPartsRef = { bvid: it.bvid, ps: ps };  // M-321：分P 表存着，abSaved 卡坏进度上限要用
    abPill.hidden = false;
    if (!abPickMount()) { abPickHide(); return; }
    abPickFill(ps);
    abPickMode();
    abPickPaint();
    abPickPlace();
  }
  (function abPickBind() {
    var w = abPill, btn = abQ('.ab-pick-btn'), list = abQ('.ab-pick-list');
    if (!w || !btn) return;
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      var pop = abQ('.ab-pick-pop');
      if (!pop) return;
      if (pop.hidden) abPickOpen(); else abPickClose();
    });
    if (list) {
      list.addEventListener('click', function (e) {
        var b = e.target && e.target.closest ? e.target.closest('[data-abp]') : null;
        if (!b) return;
        e.stopPropagation();
        var p = Number(b.getAttribute('data-abp')) || 1;
        S.abPartName = b.getAttribute('data-abname') || ('P' + p);
        abPickClose();
        if (S.idx >= 0) cutSong(S.idx, { p: p, why: 'part' });  // 换集也走同一条规矩：听过的接着放，没听过的从头
      });
    }
    // 弹层是 fixed 的、条子跟着行滚：列表一滚就收起来，别让弹层悬在半空
    var listBox = pageBox();   // M-456：整页滚动，滚一下就把分P 弹层收起来
    if (listBox) listBox.addEventListener('scroll', function () { abPickClose(); }, { passive: true });
    // 点别处收弹层；Esc 先收弹层（播放页那层的 Esc 在冒泡阶段，这里先拦住）
    document.addEventListener('click', function (e) {
      if (w.hidden) return;
      if (e.target && w.contains(e.target)) return;
      abPickClose();
    }, true);
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape' || w.hidden) return;
      var pop = el('abPickPop');
      if (pop && !pop.hidden) { e.stopPropagation(); abPickClose(); }
    }, true);
    window.addEventListener('resize', function () {
      if (!abPill || abPill.hidden) return;
      abPickMode(); abPickPaint(); abPickPlace();
    });
  })();

  // ---------------------------------------------------------------- 这一集的 AI 字幕（M-371 / M-373）
  // 四态（有字幕 / 这一集没有 / 需登录 / 暂时取不到）由内核 music_subtitle 一次判清，前端只摆样子：
  // 未登录时 B 站对所有视频都回空字幕，跟「这一集真没字幕」长得一模一样，混着显示用户会白找；
  // 而接口本身**时有时无**（M-373 实测），所以「暂时取不到」必须单独一态、给重试，不能写成「没有字幕」。
  // 一集两千句，所以打开只画前 100 句、滚到底再续 100；搜索是拿整份在前端过滤。
  /* M-465：字幕缓存从「一个大键塞 20 集」改成「一集一个键 + 总量上限」。
     原因（经理 2026-11-29 实测）：`dali.music.subs.v1` 一条就 4,700,846 字符（4.48MB），
     占整个 localStorage 的 96%（322 个键合计 4,715,657 字符），再来两条就撞配额，
     而写入是 try/catch 静默吞掉的——一失败，「记住上次」这类设置也会无声失效。
     现在按 cid 分键、总字符数封顶，超了淘汰最久没用的；失败会写 <html data-ls-full>。 */
  var SUB_PFX = 'dali.music.sub.';
  var SUB_LEGACY = 'dali.music.subs.v1';   // 老的一整块缓存键（M-465 起只读一次用来拆分）
  var SUB_BUDGET = 1200000;                // 全部字幕缓存合计字符上限（约 1.2MB，给别的设置留足空间）
  var SUB_MAX_EP = 40;                     // 最多留多少集
  var SUB_VER = 2;      // M-448：缓存格式版本，2 起带 bvid/cid/count；老记录一律当没缓存
  var SUB_BATCH = 100;
  var SUB = {
    bvid: '', cid: 0, pg: 1, state: '', lan: '', count: 0, lines: [], hit: null,
    q: '', shown: 0, cur: -1, open: false, want: false, loading: false, err: '',
    scroll: {}, tok: 0, cal: '',
  };
  var subWrap = el('subPick'), subBtn = el('subBtn'), subPop = el('subPop');
  var subList = el('subList'), subQ = el('subQ'), subRetry = el('subRetry');

  /* M-373：缓存键用 cid（不是 bvid:cid）——同一集换了 bvid 写法、或者重发列表都不该重拉；
     cid 还不知道时（单 P 视频第一次问之前）先拿 bvid 占位，内核回来就带上真 cid，随后都按 cid 存。 */
  function subKeyOf(bvid, cid) { return cid ? ('c' + cid) : ('b' + bvid); }
  function subCurKey() { return subKeyOf(SUB.bvid, SUB.cid); }

  /// 写不进去时留个能断言的痕迹（M-465）：别再无声明地失败
  function subLsMark(full, key, size) {
    try {
      document.documentElement.dataset.lsFull = full ? '1' : '0';
      if (full) document.documentElement.dataset.lsFullKey = String(key || '') + ':' + String(size || 0);
    } catch (e) {}
  }
  function subStoreKeys() {
    var out = [];
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf(SUB_PFX) === 0) out.push(k);
      }
    } catch (e) {}
    return out;
  }
  /// 一集一个键：读进来拼成 { key: rec }，给「换存法之前只读一遍」的地方用
  function subStoreRead() {
    var o = {};
    subStoreKeys().forEach(function (k) {
      try {
        var rec = JSON.parse(localStorage.getItem(k) || 'null');
        if (rec) o[k.slice(SUB_PFX.length)] = rec;
      } catch (e) {}
    });
    return o;
  }
  /// 总量 / 集数都封顶，超了从最久没用的开始删。aggressive=true 时砍到一半，给「刚写失败」腾地方。
  function subStoreEnforce(aggressive) {
    var list = [], tot = 0;
    subStoreKeys().forEach(function (k) {
      var v = '';
      try { v = localStorage.getItem(k) || ''; } catch (e) {}
      var at = 0;
      try { at = Number((JSON.parse(v) || {}).at) || 0; } catch (e) {}
      list.push({ k: k, n: v.length, at: at });
      tot += v.length;
    });
    list.sort(function (a, b) { return a.at - b.at; });
    var lim = aggressive ? Math.floor(SUB_BUDGET / 2) : SUB_BUDGET;
    var maxEp = aggressive ? 10 : SUB_MAX_EP;
    while (list.length && (tot > lim || list.length > maxEp)) {
      var x = list.shift();
      tot -= x.n;
      try { localStorage.removeItem(x.k); } catch (e) {}
      rl('subs-evict ' + x.k + ' n=' + x.n);
    }
  }
  function subStoreDel1(key) { try { localStorage.removeItem(SUB_PFX + key); } catch (e) {} }
  function subStoreWrite1(key, rec) {
    var body = JSON.stringify(rec);
    try {
      localStorage.setItem(SUB_PFX + key, body);
      subLsMark(false);
      subStoreEnforce();
      return true;
    } catch (e) {
      // 满了：先砍一半再写一次；还写不进就当没缓存，但留下可断言痕迹
      subLsMark(true, key, body.length);
      rl('subs-ls-full key=' + key + ' size=' + body.length);
      subStoreEnforce(true);
      try {
        localStorage.setItem(SUB_PFX + key, body);
        subLsMark(false);
        return true;
      } catch (e2) {
        rl('subs-ls-drop key=' + key);
        return false;
      }
    }
  }
  function subStoreGet(bvid, cid) {
    var key = subKeyOf(bvid, cid);
    var raw = '';
    try { raw = localStorage.getItem(SUB_PFX + key) || ''; } catch (e) { return null; }
    if (!raw) return null;
    var rec = null;
    try { rec = JSON.parse(raw); } catch (e) { rec = null; }
    if (!rec || !rec.lines || !rec.lines.length) { subStoreDel1(key); return null; }
    var bad = !(Number(rec.v) >= SUB_VER)
      || (rec.bvid && bvid && rec.bvid !== bvid)
      || (Number(rec.cid) && cid && Number(rec.cid) !== Number(cid));
    if (bad) {
      subStoreDel1(key);
      rl('subs-drop key=' + key + ' v=' + rec.v + ' bv=' + (rec.bvid || '') + ' cid=' + (rec.cid || ''));
      return null;
    }
    rec.at = Date.now();
    subStoreWrite1(key, rec);   // 只刷新「最近用过」的时间，顺手做一次淘汰
    return rec;
  }
  function subStorePut(rec) {
    if (!SUB.bvid || !SUB.cid) return;
    if (!rec.at) rec.at = Date.now();
    subStoreWrite1(subCurKey(), rec);
  }
  function subStoreSave(o) {   // 兼容老调用：o 是 { key: rec }，逐条写
    if (!o) return;
    Object.keys(o).forEach(function (k) { subStoreWrite1(k, o[k]); });
  }
  function subStoreDrop(bvid, cid) { subStoreDel1(subKeyOf(bvid, cid)); }
  /* M-474：删书就把这本书的字幕缓存一起清掉（用户 2026-11-29 定的口径）。
     记录里带 bvid（M-448 起），所以按 bvid 认；返回删了几集，供调用处记日志。 */
  function subStoreDropBook(bvid) {
    if (!bvid) return 0;
    var n = 0;
    subStoreKeys().forEach(function (k) {
      var rec = null;
      try { rec = JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { rec = null; }
      if (rec && rec.bvid === bvid) { try { localStorage.removeItem(k); } catch (e) {} n++; }
    });
    if (n) rl('subs-drop-book ' + bvid + ' n=' + n);
    return n;
  }
  /// 兜底扫一遍：这本书已经不在「听书」那本歌单里了（移出了、或者从没进过），缓存直接清掉。
  /// M-474b：判据不再看资料库——从听书移出不会把歌移出资料库，所以只认 kind==='audio' 那本歌单
  function subStoreGc() {
    if (!S.lib) return 0;
    var audio = null;
    (S.lib.playlists || []).forEach(function (p) { if (p && p.kind === 'audio') audio = p; });
    var keep = {};
    ((audio && audio.bvids) || []).forEach(function (b) { if (b) keep[b] = 1; });
    var n = 0;
    subStoreKeys().forEach(function (k) {
      var rec = null;
      try { rec = JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { rec = null; }
      if (rec && rec.bvid && !keep[rec.bvid]) { try { localStorage.removeItem(k); } catch (e) {} n++; }
    });
    if (n) rl('subs-gc ' + n);
    return n;
  }
  /// M-448：没有 v（老版本）的记录清掉；M-465：老的「一整块大键」拆成一集一个键后删掉，一上来就腾出几 MB
  function subStoreMigrate() {
    var raw = '';
    try { raw = localStorage.getItem(SUB_LEGACY) || ''; } catch (e) {}
    if (raw) {
      var old = null;
      try { old = JSON.parse(raw); } catch (e) { old = null; }
      var moved = 0;
      if (old && typeof old === 'object') {
        Object.keys(old).forEach(function (k) {
          var r = old[k];
          if (!r || !(Number(r.v) >= SUB_VER) || !r.lines || !r.lines.length) return;
          if (subStoreWrite1(k, r)) moved++;
        });
      }
      try { localStorage.removeItem(SUB_LEGACY); } catch (e) {}
      rl('subs-split moved=' + moved + ' freed=' + raw.length);
    }
    var o = subStoreRead(), drop = 0;
    Object.keys(o).forEach(function (k) {
      var r = o[k];
      if (!r || !(Number(r.v) >= SUB_VER)) { subStoreDel1(k); drop++; }
    });
    if (drop) rl('subs-migrate drop=' + drop);
    subStoreEnforce();
    // 迁移时老的大键还在，中途可能短暂撞配额（那时会标红）；收尾再探一次，能写就清掉痕迹
    try {
      localStorage.setItem(SUB_PFX + 'probe', '1');
      localStorage.removeItem(SUB_PFX + 'probe');
      subLsMark(false);
    } catch (e) { subLsMark(true, SUB_PFX + 'probe', 1); }
  }
  subStoreMigrate();
  /// 这一 P 的 cid：多P 才能从分P 表里查出来；单 P 的视频前端不知道，让内核自己问（给 0）
  function subCidOf(bvid, pg) {
    var ps = abPartsOf(bvid);
    if (!ps) return 0;
    for (var i = 0; i < ps.length; i++) if (Number(ps[i].page) === Number(pg)) return Number(ps[i].cid) || 0;
    return 0;
  }

  function subPaintBtn() {
    if (!subWrap) return;
    var t = el('subBtnT');
    var label = SUB.state === 'ok' ? '字幕'
      : SUB.state === 'need_login' ? '需登录'
        : SUB.state === 'none' ? '无字幕'
          : SUB.state === 'unavailable' ? '重试' : '字幕';
    if (t) t.textContent = label;
    subWrap.classList.toggle('is-on', SUB.state === 'ok');
    if (subBtn) {
      subBtn.title = SUB.state === 'ok' ? ('看这一集的 AI 字幕，共 ' + SUB.count + ' 句')
        : SUB.state === 'need_login' ? '登录 B 站才能看 AI 字幕'
          : SUB.state === 'none' ? '这一集没有 AI 字幕'
            : SUB.state === 'unavailable' ? '暂时取不到，点一下重试'
              : SUB.loading ? '正在找这一集的字幕…' : '看这一集的 AI 字幕';
      subBtn.setAttribute('aria-expanded', SUB.open ? 'true' : 'false');
    }
  }
  /// 插到正在放那一行的行尾：「第 N P」条在就贴它右边，没有那条（单 P）就贴行尾三枚右边。
  /// 跟分P 条不一样，这里不吃 hover——不 hover 也要看得见这一集有没有字幕。
  function subMount() {
    if (!subWrap || S.idx < 0) return null;
    var list = el('list');
    var row = list ? list.querySelector('.srow.is-current') : null;
    if (!row) return null;
    var pill = el('abPick');
    var anchor = (pill && !pill.hidden && pill.parentNode === row) ? pill : row.querySelector('.srow-act');
    if (anchor) {
      if (anchor.nextElementSibling !== subWrap) anchor.insertAdjacentElement('afterend', subWrap);
    } else if (subWrap.parentNode !== row) {
      row.appendChild(subWrap);
    }
    return row;
  }
  function subHide() {
    SUB.tok++;
    subClose();
    SUB.want = false;
    if (subWrap) subWrap.hidden = true;
  }
  /// 起播 / 换集 / 列表重画都走这一条：先把入口摆到正在放那一行，再看要不要去问一次
  function subSync(it) {
    if (!subWrap) return;
    // M-390：字幕和全文只属于「听书」这一栏（用户：正常歌单不需要），别的页面一律收起来
    if (S.view !== 'listen') { subHide(); return; }
    if (!it || !it.bvid) { subHide(); return; }
    var bvid = it.bvid, pg = Number(S.pg) || 1;
    var cid = subCidOf(bvid, pg);
    var same = SUB.bvid === bvid && SUB.pg === pg && (!cid || !SUB.cid || SUB.cid === cid);
    if (!same) {
      SUB.tok++;
      subClose();
      SUB.bvid = bvid; SUB.pg = pg; SUB.cid = cid;
      SUB.state = ''; SUB.lan = ''; SUB.count = 0; SUB.lines = []; SUB.hit = null;
      SUB.q = ''; SUB.shown = 0; SUB.cur = -1; SUB.err = ''; SUB.loading = false;
      SUB.cal = '';
      var rec = cid ? subStoreGet(bvid, cid) : null;
      if (rec) {
        SUB.state = rec.state || 'ok';
        SUB.lan = rec.lan || '';
        SUB.lines = rec.lines;
        SUB.count = rec.count || rec.lines.length;
        if (Number(rec.cid)) SUB.cid = Number(rec.cid);
      }
    }
    subWrap.hidden = false;
    if (!subMount()) { subWrap.hidden = true; return; }
    subPaintBtn();
    if (!SUB.state) subStart();     // 这一集还没问过：后台问一次，回来把三态摆出来
    else subCalib();                // M-448：有缓存先按缓存显示，随后再默默跟后端核一次
  }

  /* M-448：缓存先给手感，但对错由后端说了算。
     后端有盘缓存，这一问很快；回来是 ok 就以后端为准并回写，是 none 说明缓存是错档、整条清掉，
     unavailable / 网络失败一律不动已有缓存（宁可先信它对，也不要把好东西删了）。 */
  function subCalib() {
    if (!SUB.bvid || !SUB.cid || SUB.state !== 'ok') return;
    var key = SUB.bvid + '|' + SUB.cid;
    if (SUB.cal === key) return;
    SUB.cal = key;
    var tok = SUB.tok, bv = SUB.bvid, cd = SUB.cid;
    api('music_subtitle', { bvid: bv, cid: cd }).then(function (d) {
      if (tok !== SUB.tok) return;
      var st = (d && d.state) || 'none';
      var lines = (d && d.lines) || [];
      if (st === 'ok') {
        SUB.cid = Number(d && d.cid) || cd;
        subApply('ok', lines, (d && d.lan) || '');
        subStorePut({
          v: SUB_VER, at: Date.now(), state: 'ok', bvid: SUB.bvid, cid: SUB.cid,
          lan: SUB.lan, count: lines.length, lines: lines,
        });
        rl('subs-cal ok cid=' + SUB.cid + ' n=' + lines.length);
      } else if (st === 'none') {
        // 后端明说这一集没有字幕：手上这条是错档，删掉，按「无字幕」摆出来
        subStoreDrop(bv, cd);
        SUB.cid = Number(d && d.cid) || cd;
        subApply('none', [], '');
        rl('subs-cal none drop cid=' + cd);
      }
      // need_login / unavailable：什么都不动，留着缓存继续能用
    }).catch(function () {
      // 网络失败也照旧留着缓存
    });
  }

  function subStart() {
    if (!SUB.bvid) return;
    var tok = ++SUB.tok;
    SUB.loading = true; SUB.err = ''; SUB.state = '';
    if (subFoot) subFoot.hidden = true;
    if (SUB.open) subRender();
    subPaintBtn();
    api('music_subtitle', { bvid: SUB.bvid, cid: SUB.cid || 0 }).then(function (d) {
      if (tok !== SUB.tok) return;
      var st = (d && d.state) || 'none';
      var lines = (d && d.lines) || [];
      SUB.cid = Number(d && d.cid) || SUB.cid || 0;
      subApply(st, lines, (d && d.lan) || '');
      if (st === 'ok') {
        subStorePut({
          v: SUB_VER, at: Date.now(), state: 'ok', bvid: SUB.bvid, cid: SUB.cid,
          lan: SUB.lan, count: lines.length, lines: lines,
        });
      }
    }).catch(function (e) {
      if (tok !== SUB.tok) return;
      SUB.loading = false;
      SUB.state = 'unavailable';
      SUB.err = (e && e.message) || '字幕没取到';
      subPaintBtn();
      if (SUB.open) subRender();
      if (SUB.want) { SUB.want = false; tipTop('暂时取不到，过会儿点「重试」再来一次'); }
    });
  }
  function subApply(state, lines, lan) {
    SUB.loading = false; SUB.err = '';
    SUB.state = state;
    SUB.lines = lines || [];
    SUB.count = SUB.lines.length;
    SUB.lan = lan || '';
    SUB.hit = null;
    // 「暂时取不到」跟「这一集没有」必须分开说：前者给重试，后者不用再点了
    if (state === 'unavailable') SUB.err = '暂时取不到，点下面的「重试」再取一次';
    subPaintBtn();
    if (SUB.want) {
      SUB.want = false;
      if (SUB.state === 'ok') subOpen();
      // 用户点了「重试」才有反馈，别让他觉得白点了一下
      else if (SUB.state === 'unavailable') tipTop('暂时取不到，过会儿点「重试」再来一次');
      else if (SUB.state === 'none') tipTop('这一集没有 AI 字幕');
      else if (SUB.state === 'need_login') tipTop('登录 B 站之后才能看 AI 字幕');
    } else if (SUB.open) subPaintPop();
  }

  function subOpen() {
    if (!subWrap || !subPop || SUB.state !== 'ok' || SUB.open) return;
    SUB.open = true;
    subPop.hidden = false;
    if (subQ) subQ.value = '';
    SUB.q = '';
    SUB.hit = null;
    subPaintPop();
    subPlace();
    var saved = SUB.scroll[subCurKey()] || 0;
    if (saved > 0 && subList) subList.scrollTop = saved;
    /* 上次看到哪算哪，但当前播到的那一句必须看得见——否则一打开停在离播放很远的地方，等于没滚。
       两件事都要：位置优先（用户可能正翻着），翻的位置里看不到当前句才拉回当前句。 */
    if (!subCurVisible()) subScrollCur();
    if (subQ) { try { subQ.focus(); } catch (e) {} }
  }
  function subClose() {
    if (!subPop || !SUB.open) return;
    if (subList) SUB.scroll[subCurKey()] = subList.scrollTop;
    SUB.open = false;
    subPop.hidden = true;
    SUB.want = false;
    if (subBtn) subBtn.setAttribute('aria-expanded', 'false');
  }
  /// 弹层贴条子打开，坐标全按视口算、上下左右都夹在模块内容区里（跟分P 弹层同一套算法）
  function subPlace() {
    if (!subPop || !subWrap || subPop.hidden) return;
    var pane = el('pane');
    if (!pane) return;
    var pr = pane.getBoundingClientRect();
    var cap = Math.round(pr.height - 16);
    subPop.style.maxHeight = '';
    if (cap > 160 && subPop.offsetHeight > cap) subPop.style.maxHeight = cap + 'px';
    var r = subWrap.getBoundingClientRect();
    var pw = subPop.offsetWidth || 420, ph = subPop.offsetHeight || 0, gap = 6;
    var left = r.left;
    if (left + pw > pr.right - 8) left = r.right - pw;
    left = Math.max(pr.left + 8, Math.min(left, pr.right - 8 - pw));
    var top = r.bottom + gap;
    if (window.innerHeight - r.bottom < ph + gap + 8 && r.top > ph + gap + 8) top = r.top - gap - ph;
    if (ph) top = Math.max(pr.top + 8, Math.min(top, pr.bottom - 8 - ph));
    else top = Math.max(pr.top + 8, top);
    subPop.style.left = Math.round(left) + 'px';
    subPop.style.top = Math.round(top) + 'px';
  }

  function subCount() { return SUB.hit ? SUB.hit.length : SUB.count; }
  function subAt(k) { return SUB.lines[SUB.hit ? SUB.hit[k] : k]; }
  function subMatchOf(idx) {
    if (!SUB.hit) return idx;
    for (var i = 0; i < SUB.hit.length; i++) if (SUB.hit[i] === idx) return i;
    return -1;
  }
  function subHitBuild() {
    var q = String(SUB.q || '').trim().toLowerCase();
    if (!q) { SUB.hit = null; return; }
    var out = [];
    for (var i = 0; i < SUB.lines.length; i++) {
      if (String(SUB.lines[i].t || '').toLowerCase().indexOf(q) >= 0) out.push(i);
    }
    SUB.hit = out;
  }
  function subHeadText() {
    var where = (SUB.pg > 1 || abIsBook(SUB.bvid)) ? ('第 ' + SUB.pg + ' P · ') : '';
    return where + 'AI 字幕 · 共 ' + subCount() + ' 句';
  }
  function subTime(sec) {
    var s = fmt(Number(sec) || 0);
    return s === '-' ? '0:00' : s;
  }
  function subEscRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  function subMark(text, q) {
    var safe = esc(String(text || ''));
    if (!q) return safe;
    var pat;
    try { pat = new RegExp(subEscRe(esc(String(q))), 'gi'); } catch (e) { return safe; }
    return safe.replace(pat, function (m) { return '<mark>' + m + '</mark>'; });
  }
  /// M-445：这一集真正能听到多久（只有 B 站少给了音频的残缺集才算，正常集返回 0）
  function subRealSec() {
    var bv = SUB.bvid, pg = Number(SUB.pg) || 1;
    if (!bv) return 0;
    var t = Number(truncGet(bv, pg)) || 0;
    if (!(t > 0) && S.cur && S.cur.bvid === bv && (Number(S.pg) || 1) === pg) t = Number(REAL.truncDur) || 0;
    var pd = abPartDurOf(bv, pg);
    if (t > 0 && pd > 0 && t >= pd * 0.95) t = 0;
    return t > 0 ? t : 0;
  }
  /// 第一句「落在真时长之后」的序号（搜索态不算：那时候列表是命中集，位置对不上）
  function subMuteFrom() {
    if (SUB.q || SUB.hit) return -1;
    var real = subRealSec();
    if (!(real > 0)) return -1;
    for (var k = 0; k < SUB.lines.length; k++) {
      if ((Number(SUB.lines[k].from) || 0) >= real) return k;
    }
    return -1;
  }
  /// 到了第一句「没声音」的地方插一行说明：光靠颜色看不出「后面全没了」
  function subMuteNote(k, mute) {
    if (!(mute >= 0) || k !== mute) return '';
    var n = SUB.lines.length - mute;
    return '<div class="tr-mute-note">B 站这一集只给了前 ' + fmt(subRealSec()) + ' 的音频，从这儿往后 ' + n + ' 句都没有声音。</div>';
  }
  function subRowHtml(k, mute) {
    var it = subAt(k);
    if (!it) return '';
    var on = (SUB.hit ? SUB.hit[k] : k) === SUB.cur;
    var off = mute >= 0 && k >= mute;
    return '<button class="sub-row' + (on ? ' is-cur' : '') + (off ? ' is-mute' : '') + '" type="button" role="listitem" data-k="' + k + '"' +
      (off ? ' disabled aria-disabled="true"' : '') +
      (off ? ' title="这一句在 ' + fmt(subRealSec()) + ' 之后，B 站这一集的音频到那儿就没了"' : '') + '>' +
      '<span class="sub-t">' + subTime(it.from) + '</span>' +
      '<span class="sub-c">' + subMark(it.t, SUB.q) + '</span></button>';
  }
  function subRender() {
    if (!subList) return;
    if (subFoot) subFoot.hidden = !SUB.err;
    var total = subCount();
    if (!total) {
      var msg = SUB.err ? esc(SUB.err)
        : SUB.q ? ('没搜到「' + esc(SUB.q) + '」')
          : SUB.loading ? '正在取这一集的字幕…'
            : SUB.state === 'unavailable' ? '暂时取不到，点下面的「重试」再取一次'
              : SUB.state === 'need_login' ? '登录 B 站之后才能看 AI 字幕'
                : '这一集没有字幕。';
      subList.innerHTML = '<div class="sub-empty">' + msg + '</div>';
      return;
    }
    var html = '', mute = subMuteFrom();
    for (var k = 0; k < SUB.shown; k++) html += subMuteNote(k, mute) + subRowHtml(k, mute);
    subList.innerHTML = html;
  }
  function subPaintPop() {
    if (!subPop || !subList) return;
    var hd = el('subHd');
    if (hd) hd.textContent = SUB.state === 'ok' ? subHeadText() : 'AI 字幕';
    subHitBuild();
    SUB.cur = subCurIndex(uiCur());
    var total = subCount();
    var curK = subMatchOf(SUB.cur);
    // 打开时把正在播的那一句一起画出来：它在第 1800 句也不用用户自己滚过去
    SUB.shown = Math.min(total, Math.max(SUB_BATCH, curK >= 0 ? curK + 20 : 0));
    subRender();
  }
  function subScrollCur() {
    if (!subList) return;
    var on = subList.querySelector('.sub-row.is-cur');
    if (!on) return;
    var top = on.offsetTop, lh = on.offsetHeight, sh = subList.clientHeight;
    if (top < subList.scrollTop || top + lh > subList.scrollTop + sh) {
      subList.scrollTop = Math.max(0, top - Math.round(sh / 3));
    }
  }
  /// 当前那一句是不是已经完整露在列表里（用来决定「保留上次滚动位置」还是「拉回当前句」）
  function subCurVisible() {
    if (!subList) return false;
    var on = subList.querySelector('.sub-row.is-cur');
    if (!on) return false;
    var top = on.offsetTop, lh = on.offsetHeight;
    return top >= subList.scrollTop && top + lh <= subList.scrollTop + subList.clientHeight;
  }
  function subMore() {
    var total = subCount();
    if (SUB.shown >= total || !subList) return;
    var start = SUB.shown;
    SUB.shown = Math.min(total, SUB.shown + SUB_BATCH);
    var html = '', mute = subMuteFrom();
    for (var k = start; k < SUB.shown; k++) html += subMuteNote(k, mute) + subRowHtml(k, mute);
    subList.insertAdjacentHTML('beforeend', html);
  }
  /// 当前播到第几句：字幕带起止秒，按 from 二分就够（一句一行，按时间排好）
  function subCurIndex(t) {
    var n = SUB.lines.length;
    if (!n) return -1;
    var lo = 0, hi = n - 1, best = 0, tv = Number(t) || 0;
    while (lo <= hi) {
      var mid = (lo + hi) >> 1;
      if ((Number(SUB.lines[mid].from) || 0) <= tv) { best = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return best;
  }
  function subPick(k) {
    var it = subAt(k);
    if (!it) return;
    var real = subRealSec();   // M-445：跳到「没声音」那几句，当场说一句，别让人以为坏了
    if (real > 0 && (Number(it.from) || 0) >= real) tipTop('这一句在 ' + fmt(real) + ' 之后，B 站这一集没有声音');
    if (subList) SUB.scroll[subCurKey()] = subList.scrollTop;
    subClose();
    seekTo(Number(it.from) || 0);     // 走已有 seek 通道，不新开播放逻辑
  }

  (function subBind() {
    if (!subWrap || !subBtn) return;
    subBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      if (SUB.state === 'ok') { if (SUB.open) subClose(); else subOpen(); return; }
      if (SUB.state === 'need_login') { tipTop('登录 B 站之后才能看 AI 字幕'); return; }
      if (SUB.state === 'none') { tipTop('这一集没有 AI 字幕'); return; }
      if (SUB.loading) { tipTop('正在找这一集的字幕…'); return; }
      // 取不到 / 还没问过：点一下当场再问（事件触发，不是定时器）
      SUB.want = true;
      tipTop('正在取这一集的字幕…');
      subStart();
    });
    if (subList) {
      subList.addEventListener('click', function (e) {
        var b = e.target && e.target.closest ? e.target.closest('[data-k]') : null;
        if (!b) return;
        e.stopPropagation();
        subPick(Number(b.getAttribute('data-k')) || 0);
      });
      subList.addEventListener('scroll', function () {
        SUB.scroll[subCurKey()] = subList.scrollTop;
        if (subList.scrollTop + subList.clientHeight >= subList.scrollHeight - 40) subMore();
      }, { passive: true });
    }
    if (subQ) {
      subQ.addEventListener('input', function () {
        SUB.q = subQ.value || '';
        subHitBuild();
        SUB.shown = Math.min(subCount(), SUB_BATCH);
        subRender();
        if (subList) subList.scrollTop = 0;
        var hd = el('subHd');
        if (hd) hd.textContent = subHeadText();
      });
    }
    if (subRetry) {
      subRetry.addEventListener('click', function (e) { e.stopPropagation(); subStart(); });
    }
    // 点别处 / 列表跟着行滚 / Esc 都收起来（跟分P 弹层一个规矩）
    document.addEventListener('click', function (e) {
      if (subWrap.hidden || !SUB.open) return;
      if (e.target && subWrap.contains(e.target)) return;
      subClose();
    }, true);
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape' || !SUB.open) return;
      e.stopPropagation();
      subClose();
    }, true);
    var box = pageBox();   // M-456：整页滚动，滚一下就收字幕弹层
    if (box) box.addEventListener('scroll', function () { subClose(); }, { passive: true });
    window.addEventListener('resize', function () { if (SUB.open) subPlace(); });
  })();

  // ---------------------------------------------------------------- 听书全文（M-390）
  // 整本字幕在 `music\books\<bvid>\transcript.txt`（M-389 定的格式：`#` 元信息行、`## 第 N 集`、每行「本集秒数 原句」）。
  // 用户口径：字幕和全文**只属于「听书」这个栏目**，普通歌单里不出现——所以入口按 `S.view === 'listen'` 摆。
  // 不一次渲染整本：先要概览（几集、每集几句），打开只取当前这一集的第一页，滚到底再要下一页、再下一集；
  // 搜索在内核里顺着文件过一次（百万字也不往页面里塞），只把命中的几条连同前后各一句带回来。
  // 模型不接：没有这个文件就写「这本还没有全文」，绝不在这里触发本地识别。
  var TR_PAGE = 200;
  var TRB = {
    bvid: '', exists: false, state: '', open: false, loading: false, err: '',
    eps: [], cur: 0, q: '', hits: [], hitTotal: 0, src: '', lan: '', tok: 0, qtok: 0,
    epFrom: 0, epTotal: 0, more: 0, want: false, reload: false, exp: null, exps: {},
    realdur: {}, rdurN: 0, view: 'list',
  };
  var trWrap = el('trPick'), trBtn = el('trBtn'), trPop = el('trPop');
  var trList = el('trList'), trQ = el('trQ'), trBar = el('trBar'), trBarIn = el('trBarIn');
  // M-445：点某一 P 翻到的那一页（跟「字幕」页同一套行样式，滚到底接着读）
  var trView = el('trView'), trLines = el('trLines'), trBack = el('trBack'), trViewT = el('trViewT');

  /// 读取进度条：分子分母都是真的（内核回的这一集总句数 / 已经取到第几句），不是定时器画出来的
  function trPaintBar(loaded, total) {
    if (!trBar || !trBarIn) return;
    if (!total) { trBar.hidden = true; trBarIn.style.width = '0%'; return; }
    trBar.hidden = false;
    trBarIn.style.width = Math.max(0, Math.min(100, Math.round(loaded / total * 100))) + '%';
  }
  /// M-412：这一集「真能播多长」（量不到是 0），以及「有多少句落在真时长之外」
  function realOf(ep) {
    var e = Number(ep) || 0;
    for (var i = 0; i < TRB.eps.length; i++) if (Number(TRB.eps[i].ep) === e) return Number(TRB.eps[i].real) || 0;
    return Number(TRB.realdur[e]) || 0;
  }
  function beyondOf(ep) {
    var e = Number(ep) || 0;
    for (var i = 0; i < TRB.eps.length; i++) if (Number(TRB.eps[i].ep) === e) return Number(TRB.eps[i].beyond) || 0;
    return 0;
  }
  /// 这一集的时长该不该标红：真时长比表里写的短 5% 以上才算（正常集一点都不变）
  function shortOf(ep) {
    var real = realOf(ep), pd = abPartDurOf(TRB.bvid, Number(ep) || 0);
    return real > 0 && pd > 0 && real < pd * 0.95;
  }
  /// 把 P 列表每一行右边写上「真时长」，短一截的标红并挂「无音频」徽标。
  /// 只改这几行自己的元素，不整表重画（M-409 那条规矩：不许动滚动位置）。
  function paintRdurRows() {
    if (!trList) return;
    var rows = trList.querySelectorAll('.tr-p');
    for (var i = 0; i < rows.length; i++) {
      var ep = Number(rows[i].getAttribute('data-trep')) || 0;
      var real = realOf(ep);
      if (!(real > 0)) continue;
      var short = shortOf(ep);
      var d = rows[i].querySelector('.tr-p-d');
      if (!d) {
        d = document.createElement('span');
        var n = rows[i].querySelector('.tr-p-n');
        if (n) rows[i].insertBefore(d, n); else rows[i].appendChild(d);
      }
      d.className = 'tr-p-d' + (short ? ' is-short' : '');
      d.textContent = fmt(real);
      if (short) {
        var tag = document.createElement('b');
        tag.className = 'tr-p-tag';
        tag.textContent = '无音频';
        d.appendChild(tag);
        d.title = 'B 站这一集只有 ' + fmt(real) + ' 的音频，后面 ' + beyondOf(ep) + ' 行字幕没有声音';
      } else {
        d.title = '这一集音频 ' + fmt(real);
      }
    }
  }
  /// M-412：要一次真时长；还没量完的就过 1.5 秒再问一次（后台一条一条量，不一次打几十个请求）
  function rdurKick() {
    if (!TRB.bvid) return;
    var bv = TRB.bvid;
    api('music_real_dur', { bvid: bv }).then(function (d) {
      if (!d || !d.ok || TRB.bvid !== bv) return;
      var m = d.map || {};
      for (var k in m) if (m.hasOwnProperty(k)) {
        var ep = Number(k) || 0;
        TRB.realdur[ep] = Number(m[k]) || 0;
        for (var i = 0; i < TRB.eps.length; i++) if (Number(TRB.eps[i].ep) === ep) TRB.eps[i].real = Number(m[k]) || 0;
      }
      paintRdurRows();
      if (TRB.open && TRB.cur) trPaintLines();
      if (Number(d.pending) > 0 && TRB.open && TRB.rdurN < 80) {
        TRB.rdurN = (Number(TRB.rdurN) || 0) + 1;
        setTimeout(rdurKick, 1500);
      } else if (Number(d.pending) === 0 && TRB.rdurN > 0) {
        TRB.rdurN = 0;
        trInfo();   // 量齐了再取一次概览，把每集「超出 N 行」刷成准确值
      }
    }).catch(function () {});
  }
  /// 这一集里超出真时长的那几句整行标红（只改 class，不动结构）。
  /// M-445：两种形态共用——列表形态的 .tr-lines、以及第二页（#trLines）本身。
  function trPaintLines() {
    var root = (TRB.view === 'lines' && trLines) ? trLines : trList;
    if (!root) return;
    var real = shortOf(TRB.cur) ? realOf(TRB.cur) : 0;
    var rows = root.querySelectorAll('.sub-row[data-trsec]');
    for (var i = 0; i < rows.length; i++) {
      var sec = Number(rows[i].getAttribute('data-trsec')) || 0;
      rows[i].classList.toggle('is-mute', real > 0 && sec > real);
    }
    if (TRB.view === 'lines' && real > 0) {
      if (!trLines.querySelector('.tr-mute-note')) {
        trLines.insertAdjacentHTML('afterbegin', '<div class="tr-mute-note">B 站这一集只给了前 ' + fmt(real) +
          ' 的音频，下面 ' + beyondOf(TRB.cur) + ' 行字幕没有声音。</div>');
      }
    }
    var hd = el('trHd');
    if (hd) hd.textContent = trHeadText();
  }
  function trHeadText() {
    if (TRB.q) return '全文 · 搜到 ' + TRB.hitTotal + ' 处';
    var head = '全文 · 共 ' + TRB.eps.length + ' 集 · ' + (TRB.curTitle || ('第 ' + (TRB.cur || 1) + ' 集'));
    var by = beyondOf(TRB.cur);
    if (by > 0) head += ' · 其中 ' + by + ' 行超出可播长度';
    return head;
  }
  function trPaintBtn() {
    if (!trWrap) return;
    var t = el('trBtnT');
    var label = TRB.state === 'ok' ? '全文'
      : TRB.state === 'loading' ? '读取中'
        : TRB.state === 'none' ? '没全文' : '全文';
    if (t) t.textContent = label;
    trWrap.classList.toggle('is-on', TRB.state === 'ok');
    if (trBtn) {
      trBtn.title = TRB.state === 'ok' ? ('看这本书的全文，共 ' + TRB.eps.length + ' 集')
        : TRB.state === 'loading' ? '正在找这本书的全文…'
          : TRB.state === 'none' ? '这本还没有全文' : '看这本书的全文';
      trBtn.setAttribute('aria-expanded', TRB.open ? 'true' : 'false');
    }
  }
  function trPlace() {
    if (!trPop || !trWrap || trPop.hidden) return;
    var pane = el('pane');
    if (!pane) return;
    var pr = pane.getBoundingClientRect();
    var cap = Math.round(pr.height - 16);
    trPop.style.maxHeight = '';
    if (cap > 160 && trPop.offsetHeight > cap) trPop.style.maxHeight = cap + 'px';
    var r = trWrap.getBoundingClientRect();
    var pw = trPop.offsetWidth || 420, ph = trPop.offsetHeight || 0, gap = 6;
    var left = r.left;
    if (left + pw > pr.right - 8) left = r.right - pw;
    left = Math.max(pr.left + 8, Math.min(left, pr.right - 8 - pw));
    var top = r.bottom + gap;
    if (window.innerHeight - r.bottom < ph + gap + 8 && r.top > ph + gap + 8) top = r.top - gap - ph;
    if (ph) top = Math.max(pr.top + 8, Math.min(top, pr.bottom - 8 - ph));
    else top = Math.max(pr.top + 8, top);
    trPop.style.left = Math.round(left) + 'px';
    trPop.style.top = Math.round(top) + 'px';
  }
  /// 取这本书的概览：有没有全文、一共几集、每集几句。没有文件就停在「没全文」，不再往下问。
  function trInfo() {
    if (!TRB.bvid) return;
    var tok = ++TRB.tok;
    TRB.state = 'loading'; TRB.err = ''; trPaintBtn();
    if (TRB.open) trPaintPop();
    api('music_transcript_info', { bvid: TRB.bvid }).then(function (d) {
      if (tok !== TRB.tok) return;
      TRB.exists = !!(d && d.exists);
      TRB.eps = (d && d.episodes) || [];
      TRB.src = (d && d.src) || '';
      TRB.lan = (d && d.lan) || '';
      TRB.state = TRB.exists ? 'ok' : 'none';
      trPaintBtn();
      rdurKick();   // M-412
      if (TRB.want) {
        TRB.want = false;
        trOpen();
      } else if (TRB.open) trPaintPop();
      if (TRB.reload) {
        TRB.reload = false;
        if (TRB.open) trLoad(Number(S.pg) || 1, 0, false);
      }
    }).catch(function (e) {
      if (tok !== TRB.tok) return;
      TRB.state = TRB.exists ? 'ok' : 'none';
      TRB.err = (e && e.message) || '';
      trPaintBtn();
      if (TRB.want) { TRB.want = false; tipTop('全文没读到，过会儿再点一次'); }
      else if (TRB.open) trPaintPop();
    });
  }
  function trClose() {
    if (!trPop || !TRB.open) return;
    TRB.open = false;
    trPop.hidden = true;
    TRB.want = false;
    // M-445：关了再开永远从 P 列表起头，不留在上一次那一页
    TRB.view = 'list';
    trChrome(false);
    if (trBtn) trBtn.setAttribute('aria-expanded', 'false');
  }
  function trClearList(hint) {
    TRB.q = ''; TRB.hits = []; TRB.hitTotal = 0;
    TRB.cur = 0; TRB.epFrom = 0; TRB.epTotal = 0; TRB.more = 0;
    TRB.view = 'list';
    trChrome(false);
    if (trLines) trLines.innerHTML = '';
    if (trList) trList.innerHTML = hint ? ('<div class="sub-empty">' + esc(hint) + '</div>') : '';
    if (trQ) trQ.value = '';
    trPaintBar(0, 0);
  }
  function trRowHtml(sec, text) {
    var realNow = shortOf(TRB.cur) ? realOf(TRB.cur) : 0;
    var mute = realNow > 0 && Number(sec) > realNow;
    return '<button class="sub-row' + (mute ? ' is-mute' : '') + '" type="button" role="listitem" data-trep="' + TRB.cur + '" data-trsec="' + Math.round(Number(sec) || 0) + '"' +
      (mute ? ' disabled aria-disabled="true"' : '') +
      (mute ? ' title="这一句在 ' + fmt(realNow) + ' 之后，B 站这一集的音频到那儿就没了"' : '') + '>' +
      '<span class="sub-t">' + subTime(sec) + '</span>' +
      '<span class="sub-c">' + esc(text) + '</span></button>';
  }
  /// 打开：先按正在放的那一集要第一页；分P 表还没到就退回第 1 集（正文照样能读）
  /// M-391 起没有全文也照样打开（正文写一句「还没有全文，点上面『导出全文字幕』」），
  /// 不再拦一道、也不弹确认层——用户就是要在面板里把全文导出来。
  function trOpen() {
    if (!trWrap || !trPop || TRB.open) return;
    if (TRB.state === 'loading') { TRB.want = true; tipTop('正在找这本书的全文…'); return; }
    TRB.open = true;
    trPop.hidden = false;
    TRB.view = 'list';   // M-445：每次打开都从 P 列表起头
    trChrome(false);
    if (trLines) trLines.innerHTML = '';
    // M-410：先别露脸——把里面的内容排完、量到真实宽高，再决定往上还是往下弹，
    // 这样第一次打开和第二次打开的结果一模一样（以前第一次是拿空壳量的，位置就错了）。
    trPop.style.visibility = 'hidden';
    if (TRB.state === 'ok') {
      trPaintList();
    } else {
      trClearList('还没有全文，点上面「导出全文字幕」');
      var hd0 = el('trHd');
      if (hd0) hd0.textContent = '全文';
      trExpPaint();
    }
    trPlace();
    trPop.style.visibility = '';
    if (trQ) { try { trQ.focus(); } catch (e) {} }
  }
  /// 列出全部 P（像分P 那样一条一 P）：点某一 P 才展开它自己的时间戳（M-391 用户口径）
  /// P 列表的表头：总集数 + 其中几集没字幕（M-391 起空集也占一行）
  function trListHead() {
    var n = TRB.eps.length, empty = 0;
    for (var i = 0; i < n; i++) if (!(Number(TRB.eps[i].lines) || 0)) empty++;
    return '全文 · 共 ' + n + ' 集' + (empty ? ' · ' + empty + ' 集没字幕' : '');
  }
  /// M-446：打开全文直接滑到「正在读的那一 P」，不用自己在几百集里找
  function trScrollCur() {
    if (!trList) return;
    var ep = Number(S.pg) || 1;
    var rows = trList.querySelectorAll('.tr-p'), row = null;
    for (var i = 0; i < rows.length; i++) if (Number(rows[i].getAttribute('data-trep')) === ep) row = rows[i];
    if (!row) return;
    var rr = row.getBoundingClientRect(), lr = trList.getBoundingClientRect();
    if (rr.top < lr.top || rr.bottom > lr.bottom) {
      trList.scrollTop = Math.max(0, trList.scrollTop + (rr.top - lr.top) - Math.round(trList.clientHeight / 3));
    }
  }
  function trPaintList() {
    TRB.cur = 0; TRB.epFrom = 0; TRB.epTotal = 0; TRB.more = 0; TRB.host = null;
    TRB.q = ''; TRB.hits = []; TRB.hitTotal = 0;
    if (trQ) trQ.value = '';
    if (!trList) return;
    var html = '';
    var pg = Number(S.pg) || 0;
    var empty = 0;
    for (var i = 0; i < TRB.eps.length; i++) {
      var e = TRB.eps[i];
      var n = Number(e.lines) || 0;
      if (!n) empty++;
      html += '<button class="sub-row tr-p' + (Number(e.ep) === pg ? ' is-current' : '') + (n ? '' : ' is-empty') + '" type="button" role="listitem" data-trep="' + Number(e.ep) + '">' +
        '<span class="tr-p-t">' + esc(e.title || ('P' + e.ep)) + '</span>' +
        (n ? '<span class="tr-p-n">' + n + ' 句</span>'
           : '<span class="tr-p-n tr-p-empty" title="这一集 B 站没有字幕">空</span>') +
        '</button>';
    }
    if (!html) html = '<div class="sub-empty">这本还没有正文。</div>';
    trList.innerHTML = html;
    paintRdurRows();   // M-412：已知的真时长先写上，量到的后面再补
    trPaintBar(0, 0);
    var hd = el('trHd');
    if (hd) hd.textContent = trListHead();
    trPlace();   // M-410：内容换了长度，位置跟着重新算一次
    trScrollCur();   // M-446：滑到正在读的那一 P
  }
  /// M-445：两个形态切换（P 列表 / 某一 P 的正文页）。只动显隐，不重建 P 列表，
  /// 这样回来时滚动位置、标红、每集几句都还在原处。
  function trChrome(on) {
    if (trList) trList.hidden = !!on;
    if (trView) trView.hidden = !on;
    var find = trQ ? trQ.closest('.sub-find') : null;
    var acts = trPop ? trPop.querySelector('.tr-acts') : null;
    if (find) find.hidden = !!on;
    if (acts) acts.hidden = !!on;
  }
  /// 点一条 P：翻到它自己那一页（不再就地展开）。第二页和「字幕」页一样一句一行、滚到底续读。
  function trEnter(ep) {
    if (!TRB.open || !trLines) return;
    var e = Number(ep) || 1, t = '';
    for (var i = 0; i < TRB.eps.length; i++) if (Number(TRB.eps[i].ep) === e) t = String(TRB.eps[i].title || '');
    TRB.view = 'lines';
    TRB.cur = e; TRB.curTitle = t; TRB.epFrom = 0; TRB.epTotal = 0; TRB.more = 0;
    TRB.host = trLines;
    trChrome(true);
    if (trViewT) trViewT.textContent = '第 ' + e + ' P' + (t ? ' · ' + t : '');
    trLines.innerHTML = '<div class="sub-empty">正在读第 ' + e + ' P 的正文…</div>';
    trPaintBar(0, 0);
    var hd = el('trHd');
    if (hd) hd.textContent = '全文 · 第 ' + e + ' P';
    trLoad(e, 0, false, trLines);
    trPlace();
  }
  /// 回到 P 列表
  function trLeave() {
    if (!TRB.open) return;
    TRB.view = 'list';
    TRB.tok++;
    TRB.host = null; TRB.cur = 0; TRB.epFrom = 0; TRB.epTotal = 0; TRB.more = 0;
    trChrome(false);
    if (trLines) trLines.innerHTML = '';
    trPaintBar(0, 0);
    var hd = el('trHd');
    if (hd) hd.textContent = trListHead();
    trPlace();
  }
  /// 第二页滚到底：接着要下一页（一页 TR_PAGE 句）
  function trLinesMore() {
    if (TRB.view !== 'lines' || !trLines || TRB.loading) return;
    if (!(TRB.more > 0)) return;
    if (!trLines.querySelector('.tr-more')) {
      trLines.insertAdjacentHTML('beforeend', '<div class="sub-empty tr-more">正在加载更多…</div>');
    }
    trLoad(TRB.cur, TRB.epFrom, true, trLines);
  }
  /// 取某一集的一页（from 起 TR_PAGE 句）。append=false 时整块换掉（搜索后回到正文用）
  function trLoad(ep, from, append, host) {
    if (!TRB.bvid) return;
    var box = host || trList;
    if (!box) return;
    var tok = ++TRB.tok;
    TRB.loading = true;
    if (!append) {
      if (host) box.innerHTML = '';
      else trClearList('');
    }
    trPaintBar(0, 0);
    TRB.epTotal = 0;
    api('music_transcript_lines', {
      bvid: TRB.bvid, ep: ep, from: from, limit: TR_PAGE,
    }).then(function (d) {
      if (tok !== TRB.tok) return;
      TRB.loading = false;
      if (!d || !d.exists) { TRB.state = 'none'; trPaintBtn(); trClearList('这本还没有全文'); return; }
      var lines = (d && d.lines) || [];
      var first = from === 0;
      var newEp = Number(d.ep) !== TRB.cur;
      TRB.cur = Number(d.ep) || ep;
      TRB.curTitle = (d && d.title) || '';
      TRB.epTotal = Number(d.total) || 0;
      TRB.epFrom = (Number(d.from) || 0) + lines.length;
      TRB.more = Number(d.next) || 0;
      if (!box) return;
      var ph = box.querySelector('.tr-more');
      if (ph) ph.parentNode.removeChild(ph);
      var html = '';
      if (!host && (first || newEp)) {
        if (first) box.innerHTML = '';
        html += '<div class="tr-ep">' + esc(TRB.curTitle || ('第 ' + TRB.cur + ' 集')) + '</div>';
      }
      for (var i = 0; i < lines.length; i++) html += trRowHtml(lines[i].sec, lines[i].text);
      if (!lines.length && (first || newEp)) html += '<div class="sub-empty">这一集 B 站没有字幕。</div>';
      // M-409：往下贴正文时不许把用户正在看的那一行顶走——交给浏览器自己的滚动锚点
      // （`.sub-list` 保持 overflow-anchor: auto），这里不动 scrollTop。
      box.insertAdjacentHTML('beforeend', html);
      trPaintBar(TRB.epFrom, TRB.epTotal);
      // M-409：只有「第一次打开/刚换集」才回到顶部；接着往下贴正文时绝对不许把位置打回 0
      if (first && !host && !append) trList.scrollTop = 0;
      if (box === trLines) {
        // M-445：第二页每次贴完都重算一遍标红与「后面没声音」那句
        trPaintLines();
        if (first && !append) trLines.scrollTop = 0;
      }
      var hd = el('trHd');
      if (hd) hd.textContent = (box === trLines) ? ('全文 · 第 ' + TRB.cur + ' P · ' + TRB.epTotal + ' 行') : trHeadText();
      if (TRB.open) trPlace();   // M-410：贴了正文高度会变，位置重算
    }).catch(function (e) {
      if (tok !== TRB.tok) return;
      TRB.loading = false;
      trPaintBar(0, 0);
      if (box) box.innerHTML = '<div class="sub-empty">' + esc((e && e.message) || '正文没读出来') + '</div>';
    });
  }
  function trNextEp() {
    for (var i = 0; i < TRB.eps.length; i++) {
      if (Number(TRB.eps[i].ep) === TRB.cur) {
        var n = TRB.eps[i + 1];
        return n ? Number(n.ep) : 0;
      }
    }
    return 0;
  }
  /// 滚到底：只续当前展开的这一集（列表形态下一页要自己点下一 P）
  function trMore() {
    if (!TRB.open || TRB.loading || TRB.q) return;
    if (TRB.more > 0) {
      // M-409：加载期间给一行占位，别让人以为已经到底
      var box = TRB.host || trList;
      if (box && !box.querySelector('.tr-more')) {
        box.insertAdjacentHTML('beforeend', '<div class="sub-empty tr-more">正在加载更多…</div>');
      }
      trLoad(TRB.cur, TRB.epFrom, true, TRB.host || null);
    }
  }
  // ---------------------------------------------------------------- 导出全文（M-391）
  // 用户口径：面板里点「导出全文字幕」，自己逐 P 去取 B 站 AI 字幕，取完写进整本那一个文件。
  // 落盘在内核里（music_subtitle 成功那一刻就把这一集以 src=bili 写进 transcript.txt，原子替换），
  // 这里只负责一集一集问、报进度：底部那一条是「已取第 X / N 集」，下面一行小字说结果。
  // 连续 3 集取不到就当到头（提示「第 X 集之后没有字幕了」）；一集都没有只说「这本 B 站没有字幕」，不写文件。
  // 导出状态按书（bvid）分开存：切到另一本时绝不能显示上一本的「导出中」（M-391 追加，用户实测报的）
  function trExpOf(bvid) { return (bvid && TRB.exps && TRB.exps[bvid]) || null; }
  function trExpBusy() { var ex = trExpOf(TRB.bvid); return !!(ex && ex.on); }
  function trExpPaint() {
    var b1 = el('trExpBtn'), note = el('trNote');
    if (b1) { b1.disabled = false; b1.textContent = '导出全文字幕'; }
    if (note) { note.hidden = true; note.textContent = ''; }
  }
  var trbPoll = null;
  /// 点「导出全文字幕」：活交给内核线程（切歌、关面板、切模块都不停），这里只管开始和看进度
  function trExpStart() {
    var bvid = TRB.bvid;
    if (!bvid) return;
    TRB.exps[bvid] = { on: true, done: 0, total: 0, title: '', msg: '' };
    trExpPaint();
    trbTickNow();
    api('music_transcript_export_start', { bvid: bvid }).then(function (d) {
      var cur = trExpOf(bvid);
      if (!cur) return;
      cur.done = Number(d && d.done) || 0;
      cur.total = Number(d && d.total) || 0;
      cur.title = (d && d.curTitle) || '';
      if (d && d.already) tipTop('这本正在导出');
      trExpPaint();
      trExpPoll();
      trbTickNow();
    }).catch(function (e) {
      var cur = trExpOf(bvid);
      if (!cur) return;
      cur.on = false;
      cur.msg = (e && e.message) || '导出没起来';
      trExpPaint();
    });
  }
  /// 800ms 查一次当前这本的进度（只在真有任务时查）；跑完把结果摆回面板，气泡从「没全文」变「全文」
  /// 小条只认内核：问「现在在导哪几本」，挑当前这本画（切歌、切模块、页面重开都靠它找回）
  var trbTickT = null;
  function trbTick() {
    if (trbTickT) { clearTimeout(trbTickT); trbTickT = null; }
    api('music_transcript_export_status', {}).then(function (d) {
      var list = (d && d.running) || [];
      var mine = null;
      for (var i = 0; i < list.length; i++) if (list[i].bvid === TRB.bvid) mine = list[i];
      var chip = el('trExpChip');
      if (chip) {
        if (mine) {
          chip.textContent = '已取 ' + (Number(mine.done) || 0) + ' / ' + Math.max(Number(mine.total) || 0, Number(mine.done) || 0) + ' 集';
          chip.hidden = false;
        } else if (TRB.doneMsg) {
          chip.textContent = TRB.doneMsg;
          chip.hidden = false;
          TRB.doneMsg = '';
          setTimeout(function () { if (el('trExpChip')) { el('trExpChip').hidden = true; el('trExpChip').textContent = ''; } }, 5000);
        } else {
          chip.hidden = true;
          chip.textContent = '';
        }
      }
      trbTickT = setTimeout(trbTick, list.length ? 1200 : 4000);
    }).catch(function () { trbTickT = setTimeout(trbTick, 4000); });
  }
  function trbTickNow() { if (trbTickT) { clearTimeout(trbTickT); trbTickT = null; } trbTick(); }
  setTimeout(trbTick, 1500);
  function trExpPoll() {
    if (trbPoll) { clearTimeout(trbPoll); trbPoll = null; }
    var bvid = TRB.bvid, cur = trExpOf(bvid);
    if (!cur || !cur.on) return;
    api('music_transcript_export_status', { bvid: bvid }).then(function (d) {
      if (TRB.bvid !== bvid) return;
      var e2 = trExpOf(bvid);
      if (!e2 || !e2.on) return;
      e2.done = Number(d && d.done) || 0;
      e2.total = Number(d && d.total) || 0;
      e2.title = (d && d.curTitle) || e2.title;
      if (d && d.running) {
        trExpPaint();
        if (TRB.open) trPaintBar(e2.done, e2.total);
        trbPoll = setTimeout(trExpPoll, 800);
        return;
      }
      e2.on = false;
      e2.msg = (d && d.stopReason) || '';
      if (/^全文已导出/.test(e2.msg)) TRB.doneMsg = '已导出 ' + (Number(d && d.done) || 0) + ' 集';
      trExpPaint();
      var ok = /^全文已导出/.test(e2.msg);
      if (e2.msg) tipTop(e2.msg);
      if (!ok) trPaintBar(0, 0);
      if (ok) {
        TRB.exists = true;
        setTimeout(function () { if (!trExpOf(bvid) || !trExpOf(bvid).on) { delete TRB.exps[bvid]; trExpPaint(); } }, 5000);
        trPaintBtn();
        TRB.reload = !!TRB.open;
        trInfo();
      }
    }).catch(function () {
      var e3 = trExpOf(bvid);
      if (e3 && e3.on) trbPoll = setTimeout(trExpPoll, 1500);
    });
  }
  /// 页面重开 / 换书时接着认领这本已在跑的任务（状态在内核，前端变量丢了也找得回来）
  function trExpAdopt() {
    var bvid = TRB.bvid;
    if (!bvid || trExpBusy()) return;
    api('music_transcript_export_status', { bvid: bvid }).then(function (d) {
      if (!d || !d.running || TRB.bvid !== bvid) return;
      TRB.exps[bvid] = { on: true, done: Number(d.done) || 0, total: Number(d.total) || 0, title: d.curTitle || '', msg: '' };
      trExpPaint();
      trExpPoll();
    }).catch(function () {});
  }
  function trPaintPop() {
    var hd = el('trHd');
    if (hd) hd.textContent = TRB.state === 'ok' ? trHeadText() : '全文';
    if (TRB.state !== 'ok') {
      if (trList) {
        trList.innerHTML = '<div class="sub-empty">' + esc(TRB.state === 'loading' ? '正在找这本书的全文…' : '还没有全文，点上面「导出全文字幕」') + '</div>';
      }
    }
    trExpPaint();
  }
  /// M-401：命中行按用户口径分三层——第一行「第 N P」徽标（带底色）＋这一句**在该 P 内**的时间，
  /// 这个 P 很长（一章并成一集的，动辄 7 个多小时）时再标出这一 P 的总长，免得那个 07:10:47
  /// 被读成整本累计时间；第二行命中原句（关键词上色）；第三行上一句／下一句。
  function trLenText(sec) {
    sec = Number(sec) || 0;
    if (sec <= 0) return '';
    var h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
    if (m >= 60) { h += 1; m = 0; }
    return h > 0 ? (h + ' 小时' + (m ? ' ' + m + ' 分' : '')) : (m + ' 分');
  }
  function trHl(text, q) {
    var s = String(text || ''), k = String(q || '');
    if (!k) return esc(s);
    var out = '', from = 0, low = s.toLowerCase(), need = k.toLowerCase(), at;
    for (;;) {
      at = low.indexOf(need, from);
      if (at < 0) break;
      out += esc(s.slice(from, at)) + '<mark>' + esc(s.slice(at, at + k.length)) + '</mark>';
      from = at + k.length;
    }
    return out + esc(s.slice(from));
  }
  function trHitHtml(h, i) {
    var ep = Number(h.ep) || 0;
    var len = trLenText(h.plen);
    var ctx = [];
    if (h.before) ctx.push('<span class="tr-ctx-line">↑ ' + esc(h.before) + '</span>');
    if (h.after) ctx.push('<span class="tr-ctx-line">↓ ' + esc(h.after) + '</span>');
    return '<div class="tr-hit">' +
      '<button class="sub-row tr-row" type="button" role="listitem" data-trhit="' + i + '">' +
      '<span class="tr-top"><span class="tr-badge">第 ' + ep + ' P</span>' +
      '<span class="sub-t">' + esc(h.time || '') + '</span>' +
      (len ? '<span class="tr-plen">共 ' + esc(len) + '</span>' : '') +
      '</span>' +
      '<span class="sub-c">' + trHl(h.text, TRB.q) + '</span></button>' +
      (ctx.length ? '<span class="tr-ctx">' + ctx.join('') + '</span>' : '') +
      '</div>';
  }
  function trSearch() {
    var q = String(TRB.q || '').trim();
    var hd = el('trHd');
    if (!q) {
      TRB.hits = []; TRB.hitTotal = 0;
      trPaintList();
      return;
    }
    var tok = ++TRB.qtok;
    if (hd) hd.textContent = '正在搜「' + q + '」…';
    api('music_transcript_find', { bvid: TRB.bvid, q: q, limit: 100 }).then(function (d) {
      if (tok !== TRB.qtok) return;
      TRB.hits = (d && d.hits) || [];
      TRB.hitTotal = Number(d && d.total) || TRB.hits.length;
      if (!trList) return;
      var html = '';
      for (var i = 0; i < TRB.hits.length; i++) html += trHitHtml(TRB.hits[i], i);
      trList.innerHTML = html || ('<div class="sub-empty">没搜到「' + esc(q) + '」</div>');
      trList.scrollTop = 0;
      if (hd) hd.textContent = trHeadText();
    }).catch(function (e) {
      if (tok !== TRB.qtok) return;
      if (trList) trList.innerHTML = '<div class="sub-empty">' + esc((e && e.message) || '搜索没做完') + '</div>';
    });
  }
  /// 点一条：同一集就地跳，另一集先换集（S.abJumpTo 是既有那套「切过去再跳」的口子）
  function trJump(ep, sec) {
    var pg = Number(S.pg) || 1;
    trClose();
    if (S.idx < 0) return;
    var want = Number(ep) || 0;
    var at = Math.max(0, Number(sec) || 0);
    // M-404：发出去的位置一律先按「这一集」自己的时长收口。数据里同一本书各集成长度能差十倍
    // （《仙逆》P24 只有 10486 秒、P49 有 27261 秒），越界的位置会把播放器甩到别的视频上。
    var pd = want ? abPartDurOf((S.cur && S.cur.bvid) || '', want) : 0;
    if (pd > 0 && at > pd) { clampLog('tr', at, pd); at = pd; }
    if (want && want !== pg) {
      S.abJumpTo = at;
      S.abPartName = '';
      cutSong(S.idx, { p: want, why: 'tr' });
      return;
    }
    seekTo(at);
  }
  /// 插到「字幕」右边（同一行行尾）；字幕没摆出来就贴行尾三枚右边
  function trMount() {
    if (!trWrap || S.idx < 0) return null;
    var list = el('list');
    var row = list ? list.querySelector('.srow.is-current') : null;
    if (!row) return null;
    var anchor = (subWrap && !subWrap.hidden && subWrap.parentNode === row) ? subWrap : row.querySelector('.srow-act');
    if (anchor) {
      if (anchor.nextElementSibling !== trWrap) anchor.insertAdjacentElement('afterend', trWrap);
    } else if (trWrap.parentNode !== row) {
      row.appendChild(trWrap);
    }
    return row;
  }
  function trHide() {
    TRB.tok++;
    trClose();
    TRB.host = null;
    TRB.want = false;
    // 导出现在在内核里跑，关面板/换歌都不停它——这里只是不再摆进度（内核那条任务不受影响）
    trExpPaint();
    if (trWrap) trWrap.hidden = true;
  }
  /// 起播 / 换集 / 列表重画都走这一条；只在听书里露出来
  function trbSync(it) {
    if (!trWrap) return;
    if (S.view !== 'listen' || !it || !it.bvid) { trHide(); return; }
    if (TRB.bvid !== it.bvid) {
      TRB.tok++; TRB.qtok++;
      trClose();
      TRB.reload = false;
      TRB.host = null;
      TRB.exps = {};
      trExpPaint();
      TRB.bvid = it.bvid;
      if (trbPoll) { clearTimeout(trbPoll); trbPoll = null; }
      if (el('trNote')) { el('trNote').hidden = true; el('trNote').textContent = ''; }
      if (el('trExpBtn')) { el('trExpBtn').disabled = false; el('trExpBtn').textContent = '导出全文字幕'; }
      if (el('trExpChip')) { el('trExpChip').hidden = true; el('trExpChip').textContent = ''; }
      if (el('trHd')) el('trHd').textContent = '全文';
      TRB.exists = false; TRB.state = ''; TRB.eps = []; TRB.err = '';
      trClearList('');
      trPaintBtn();
      trInfo();
      trExpAdopt();
      if (TRB.open) trPaintPop();
      trExpPaint();
    }
    trWrap.hidden = false;
    if (!trMount()) { trWrap.hidden = true; return; }
    trPaintBtn();
    trExpAdopt();
  }
  (function trBind() {
    if (!trWrap || !trBtn) return;
    trBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      if (TRB.open) { trClose(); return; }
      if (TRB.state === 'ok' || TRB.state === 'none') { trOpen(); return; }
      TRB.want = true;
      tipTop('正在找这本书的全文…');
      trInfo();
    });
    var expBtn = el('trExpBtn'), expM = el('trExpM');
    if (expBtn) {
      expBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        trExpStart();
      });
    }
    if (expM) {
      expM.addEventListener('click', function (e) {
        e.stopPropagation();
        tipTop('本地模型还没接好，先不用这个');
      });
    }
    if (trList) {
      trList.addEventListener('click', function (e) {
        var h = e.target && e.target.closest ? e.target.closest('[data-trhit]') : null;
        if (h) {
          e.stopPropagation();
          var one = TRB.hits[Number(h.getAttribute('data-trhit')) || 0];
          if (one) trJump(Number(one.ep) || 1, Number(one.sec) || 0);
          return;
        }
        var p = e.target && e.target.closest ? e.target.closest('.tr-p') : null;
        if (p) {
          e.stopPropagation();
          trEnter(Number(p.getAttribute('data-trep')) || 1);   // M-445：翻到这一 P 自己那一页
          return;
        }
        var b = e.target && e.target.closest ? e.target.closest('[data-trsec]') : null;
        if (!b) return;
        e.stopPropagation();
        trJump(Number(b.getAttribute('data-trep')) || 1, Number(b.getAttribute('data-trsec')) || 0);
      });
      trList.addEventListener('scroll', function () {
        if (TRB.view !== 'list') return;
        if (trList.scrollTop + trList.clientHeight >= trList.scrollHeight - 60) trMore();
      }, { passive: true });
    }
    // M-445：第二页跟「字幕」页一样，滚到底就接着读下一页
    if (trLines) {
      trLines.addEventListener('scroll', function () {
        if (trLines.scrollTop + trLines.clientHeight >= trLines.scrollHeight - 80) trLinesMore();
      }, { passive: true });
      trLines.addEventListener('click', function (e) {
        var b = e.target && e.target.closest ? e.target.closest('[data-trsec]') : null;
        if (!b) return;
        e.stopPropagation();
        trJump(Number(b.getAttribute('data-trep')) || 1, Number(b.getAttribute('data-trsec')) || 0);
      });
    }
    if (trBack) {
      trBack.addEventListener('click', function (e) { e.stopPropagation(); trLeave(); });
    }
    if (trQ) {
      var qt = 0;
      trQ.addEventListener('input', function () {
        TRB.q = trQ.value || '';
        if (qt) clearTimeout(qt);
        qt = setTimeout(function () { qt = 0; if (TRB.open) trSearch(); }, 260);
      });
    }
    document.addEventListener('click', function (e) {
      if (!TRB.open || !trWrap) return;
      if (e.target && trWrap.contains(e.target)) return;
      trClose();
    }, true);
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape' || !TRB.open) return;
      e.stopPropagation();
      trClose();
    }, true);
    var box = pageBox();   // M-456：整页滚动，滚一下就收全文面板
    if (box) box.addEventListener('scroll', function () { trClose(); }, { passive: true });
    window.addEventListener('resize', function () { if (TRB.open) trPlace(); });
  })();

  // ---------------------------------------------------------------- 听书记录（M-319）
  // 每分钟一个采样点的收听历史。时间轴拖动条拖到哪儿，就显示「几点几分 · 哪本书哪集 · 听到第几秒」；
  // 点列表里任意一行，就从那一秒接着听（复用 M-317 的续播跳转，不加新的播放逻辑）。
  var abLog = { items: [], total: 0, t: 0 };
  function abFmtTs(ms) {
    var d = new Date(Number(ms) || 0);
    var p2 = function (x) { return (x < 10 ? '0' : '') + x; };
    return (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + p2(d.getHours()) + ':' + p2(d.getMinutes());
  }
  function abLogOpen() {
    el('abLogMask').hidden = false;
    el('abLogList').innerHTML = '<div class="hint">正在取记录…</div>';
    el('abLogSlider').value = 0; el('abLogSlider').max = 0;
    el('abLogInfo').textContent = '';
    api('music_listen_log_get', { limit: 2000 }).then(function (d) {
      abLog.items = (d && d.items) || [];
      abLog.total = Number(d && d.total) || abLog.items.length;
      abLogPaint();
    }).catch(function (e) {
      abLog.items = []; abLog.total = 0;
      el('abLogList').innerHTML = '<div class="hint">' + esc((e && e.message) || '记录没取到') + '</div>';
    });
  }
  function abLogPaint() {
    var n = abLog.items.length;
    el('abLogSlider').max = Math.max(0, n - 1);
    if (!n) {
      el('abLogInfo').textContent = '';
      el('abLogList').innerHTML = '<div class="hint">还没有记录。在有声书里听满一分钟，这里就会有第一个点。</div>';
      return;
    }
    // 拖动条 0 端是最早的点、最右端是最近的点；记录本身是新→旧存的，换算一下
    var t = Math.min(Number(abLog.t) || 0, n - 1);
    abLogInfoAt(t);
    el('abLogList').innerHTML = abLog.items.map(function (r, i) {
      var seg = r.p > 1 ? ' · ' + esc(r.part || ('P' + r.p)) : '';
      return '<button class="row" data-ablogt="' + (n - 1 - i) + '">' +
        '<span class="row-main"><span class="row-title">' + esc(r.title || r.bvid) + seg + '</span></span>' +
        '<span class="row-meta">' + abFmtTs(r.ts) + ' · 听到 ' + fmt(Number(r.pos) || 0) + '</span></button>';
    }).join('');
  }
  function abLogInfoAt(t) {
    var n = abLog.items.length;
    var r = abLog.items[n - 1 - t];
    if (!r) return;
    var seg = r.p > 1 ? ' · ' + (r.part || ('P' + r.p)) : '';
    el('abLogInfo').textContent =
      abFmtTs(r.ts) + ' · ' + (r.title || r.bvid) + seg + ' · 听到 ' + fmt(Number(r.pos) || 0);
  }
  el('abLogClose').onclick = function () { el('abLogMask').hidden = true; };
  el('abLogCancel').onclick = function () { el('abLogMask').hidden = true; };
  el('abLogMask').addEventListener('click', function (e) {
    if (e.target === el('abLogMask')) el('abLogMask').hidden = true;
  });
  el('abLogSlider').addEventListener('input', function () {
    abLog.t = Number(this.value) || 0;
    abLogInfoAt(abLog.t);
  });
  el('abLogList').addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('[data-ablogt]') : null;
    if (!b) return;
    var t = Number(b.dataset.ablogt) || 0;
    abLog.t = t;
    el('abLogSlider').value = t;
    abLogInfoAt(t);
    var r = abLog.items[abLog.items.length - 1 - t];
    if (r) abLogJump(r);
  });
  function abLogJump(rec) {
    // 这本书得在当前这一页的列表里才跳得过去（M-477：看的是浏览列表 S.rows，点了才把它交给播放队列）
    var idx = -1;
    (S.rows || []).forEach(function (x, k) { if (x && x.bvid === rec.bvid) idx = k; });
    if (idx < 0) { toast('这本书不在这个歌单里，先打开它所在的歌单再跳'); return; }
    adoptRows();
    S.abJumpTo = Number(rec.pos) || 0;
    // M-319：从记录跳过去时没经过多P 选择层，集名得跟着记录走，不然下个采样点会写成上一集的名字
    if (Number(rec.p) > 1) S.abPartName = rec.part || ('P' + rec.p);
    el('abLogMask').hidden = true;
    cutSong(idx, { p: rec.p || 1, why: 'log' });
  }
  el('abLogClear').onclick = function () {
    askConfirm('清空听书记录', '把所有采样点都删掉。「接着听」的进度不受影响。', '清空').then(function (ok) {
      if (!ok) return;
      api('music_listen_log_clear', {}).then(function () {
        toast('已清空');
        abLog.items = []; abLog.total = 0;
        abLogPaint();
      }).catch(function (e) { toast((e && e.message) || '没清掉'); });
    });
  };

  // 二次确认与结果提示一律走通用弹窗（M-458，design/dialog.js），模块里不再自己写遮罩和卡片
  function askConfirm(title, text, okLabel) {
    if (!window.DSHDialog) return Promise.resolve(false);
    return window.DSHDialog.show({ title: title, text: text, ok: okLabel || '确定', cancel: '取消', danger: true });
  }
  /// 一句话结果（导入成/没成、0 首这种）：只有一个「知道了」
  function showResult(title, text) {
    if (!window.DSHDialog) { toast(text); return Promise.resolve(true); }
    return window.DSHDialog.alert(title, text);
  }

  // 换 BV 号：把这首歌换成另一个视频，歌名/收藏/歌单位置都不动
  var swapIt = null;
  function bvBad(msg) {
    var h = el('bvHint');
    if (!h) return;
    h.textContent = msg;
    h.classList.add('bad');
  }
  function bvHint() {
    var h = el('bvHint');
    if (!h) return;
    h.textContent = '换的是这首歌背后的视频：歌名、收藏、在歌单里的位置都不动，所有歌单一起换。' +
      '新的视频取不到信息就整体不动。';
    h.classList.remove('bad');
  }
  function openSwap(it) {
    swapIt = it;
    var cur = it.alias || it.title || '';
    el('bvCur').textContent = '现在这首：' + cur + '（' + it.bvid + '）';
    el('bvNew').value = '';
    bvHint();
    el('bvOk').disabled = false;
    el('bvOk').textContent = '换源';
    el('bvMask').hidden = false;
    try { el('bvNew').focus(); } catch (e) {}
  }
  function closeSwap() {
    el('bvMask').hidden = true;
    swapIt = null;
  }
  function doSwap() {
    if (!swapIt) return;
    var old = swapIt.bvid;
    var nv = (el('bvNew').value || '').trim();
    if (!/^BV[0-9A-Za-z]{10}$/.test(nv)) {
      bvBad('这不像 BV 号：要以 BV 开头、一共 12 位（例 BV1xx411c7mD）');
      el('bvNew').focus();
      return;
    }
    if (nv === old) { bvBad('新旧是同一个 BV 号，不用换'); el('bvNew').focus(); return; }
    var ok = el('bvOk');
    ok.disabled = true; ok.textContent = '换…';
    api('music_swap_bv', { old: old, new: nv }).then(function (d) {
      ok.disabled = false; ok.textContent = '换源';
      var s = d && d.song ? d.song : null;
      closeSwap();
      // M-415：歌名和 UP 跟着新源走
      toast('已换成新源，歌名和 UP 跟着更新了');
      // 正在放的就是这首：底栏整条换成新记录，不打断当前播放
      if (S.cur && S.cur.bvid === old) {
        if (s) S.cur = s;
        S.cur.bvid = nv;
        setNow(S.cur);
      }
      loadLib().then(function () {
        // M-477：换源之后把页面上（浏览列表）和播放队列里这首的记录一起换掉
        [S.rows, S.items].forEach(function (arr) {
          (arr || []).forEach(function (x) { if (x && x.bvid === old && s) Object.assign(x, s); });
        });
        if (S.view === 'search') renderTable();
      });
    }).catch(function (e) {
      ok.disabled = false; ok.textContent = '换源';
      bvBad('没换成：' + e.message + '（原曲没动）');
    });
  }
  el('bvOk').onclick = doSwap;
  el('bvCancel').onclick = closeSwap;
  el('bvClose').onclick = closeSwap;
  el('bvMask').addEventListener('click', function (e) { if (e.target === el('bvMask')) closeSwap(); });
  el('bvNew').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); doSwap(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeSwap(); }
  });

  // ---------------------------------------------------------------- 视图切换
  function setView(v, plId) {
    if (TMPQ.on) tmpOff(true);                         // M-431：切页/切歌单就结束试听，原队列放回去
    // M-431：只带「去歌单页」没带哪一本时，别把当前这本扔掉（否则画出一张空表）
    if (v === 'pl' && (plId === undefined || plId === null) && S.openPl) plId = S.openPl;
    deadCancel();                                      // M-414：切页 / 切歌单就取消失效计时
    preJudgeCancel();                                  // M-418：切页 / 切歌单也把后台预判停掉
    stallUser('view');                                 // M-416：切页面/切歌单，10 秒从这一刻重新数
    // M-203：音乐区排行那页并进推荐页了，旧入口/旧记忆里的 'zone' 一律落回精选（M-235 改名）
    if (v === 'zone') v = 'pick';
    // M-212：离开精选页就退出「全部」列表，下次回来是正常的两段卡
    if (v !== 'pick') S.all = null;
    S.view = v;
    // M-436：离开「听书」页就退出听书播放，图标/提示还给用户原来那一挡
    if (v !== 'listen' && S.pm === 'book') pmBookExit();
    S.openPl = v === 'pl' && plId !== undefined ? plId : null;
    // M-468：点开哪一本就把它记成最近，左栏下次按这个顺序排
    if (S.openPl) plRecentTouch(S.openPl);
    // 换了页面/歌单，加歌面板收起（记录还留在 ADD 里，切回同一个歌单能接着看）
    if (S.addPl && !(v === 'pl' && S.openPl === S.addPl)) S.addPl = '';
    if (v !== 'shot' && S.shot.favTimer) { clearInterval(S.shot.favTimer); S.shot.favTimer = null; }
    if (v === 'search') {
      if (sqTimer) { clearTimeout(sqTimer); sqTimer = 0; }
      searchSeq++;
      S.q = ''; S.searching = false; S.searchDone = false; S.searchErr = '';
    }
    // 从侧栏进分类永远落分类首页，不会停在分组/校对这类中间层
    if (v === 'cat') S.cat.step = 'home';
    renderSide();
    if (v === 'cat') { renderCat(); return; }
    if (v === 'shot') { renderShot(); return; }
    renderHead();
    renderToolbar();
    buildRows();                                       // M-477：只算这页画什么，不动播放队列
    renderTable();
    // M-235：每次进首页都换一批（先进 loading 态、再等数据回来重画）
    if (v === 'home') loadHome();
  }

  /* M-477：这里是「这页要画什么」。以前它叫 buildItems，直接写 S.items 并把 plan/hist/fwd 清空，
     于是光切歌单看一眼（setView 无条件调用），「下一首」就跟着换成了新歌单的第一首——用户报的毛病。
     现在只写 S.rows；播放队列只在真的从这份列表播时才换（见 adoptRows）。 */
  function buildRows() {
    if (S.view === 'home') S.rows = homeQueue();
    else if (S.view === 'pick') S.rows = S.lib.songs.slice();
    else if (S.view === 'like') S.rows = S.lib.songs.filter(function (s) { return s.liked; });
    else if (S.view === 'listen') S.rows = listenItems();
    else if (S.view === 'pl' && S.openPl) {
      var byId = {};
      S.lib.songs.forEach(function (s) { byId[s.bvid] = s; });
      var pl = S.lib.playlists.filter(function (p) { return p.id === S.openPl; })[0];
      S.rows = pl ? pl.bvids.map(function (b) { return byId[b]; }).filter(Boolean) : [];
    } else if (S.view === 'search') {
      /* 搜索中保留结果；空框时列的是我的歌曲，并在列表上方明确标成「不是搜索结果」 */
      if (!S.searching) S.rows = S.lib.songs.slice();
    } else S.rows = [];
  }

  /// M-477：真要从这份列表播了（点了行）才把 S.rows 交给播放队列。
  /// 同一串歌（按 bvid 序列比）就不动，这样在同一份歌单里换歌不会被重排随机序列。
  function adoptRows() {
    var rows = S.rows || [];
    if (!rows.length) return false;
    var same = rows.length === S.items.length;
    if (same) {
      for (var i = 0; i < rows.length; i++) {
        if ((rows[i] && rows[i].bvid) !== (S.items[i] && S.items[i].bvid)) { same = false; break; }
      }
    }
    if (!same) {
      S.items = rows.slice();
      S.plan = [];                                     // 队列换了，排好的「接下来」也作废
      S.hist = []; S.fwd = [];                         // 随机历史里的下标属于旧列表，一并清掉
    }
    return true;
  }

  // ---------------------------------------------------------------- 数据
  // B 站账号的登录/退出在新版应用顶栏里，音乐侧栏不再重复一块
  // M-504：侧栏那条「缓存」入口撤掉，各分组占用/清理整块搬进音乐模块设置页（settings.html 的「缓存与存储」）。
  // 这里只留几个与设置页共用的格式化函数；网页字幕缓存（localStorage，内核扫不到）也在设置页自己数。
  function fmtMB(n) {
    if (!n) return '0 MB';
    if (n < 1024 * 1024) return Math.max(1, Math.round(n / 1024)) + ' KB';
    return (n / 1024 / 1024).toFixed(1) + ' MB';
  }
  function fmtSize(n) {
    if (!n) return '0 MB';
    if (n >= 1024 * 1024 * 1024) return (n / 1024 / 1024 / 1024).toFixed(1) + ' GB';
    return fmtMB(n);
  }
  // M-473/M-504：网页这边存的字幕缓存（localStorage）内核扫不到，设置页自己数一份
  var SUB_LS_PFX = 'dali.music.sub.';
  function subLsUsage() {
    var n = 0, bytes = 0;
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (!k || k.indexOf(SUB_LS_PFX) !== 0) continue;
        n++;
        bytes += (k.length + (localStorage.getItem(k) || '').length) * 2;
      }
    } catch (e) { /* 读不了就当没有 */ }
    return { files: n, bytes: bytes };
  }

  function loadLib() {
    return api('music_lib_list').then(function (d) {
      S.lib = {
        songs: d.songs || [], playlists: d.playlists || [], langs: d.langs || {}, styles: d.styles || {},
        progress: d.progress || {}   // M-317：bvid / bvid:pN -> 听到的秒数，只给有声书用
      };
      // M-421：用户点名删掉「互动视频」这一档——老库里还留着这标记的（多 P 有声书被误判），
      // 前端先按能放处理（内核读库时也会清掉并落盘），别让人看着灰封面又没标签
      (S.lib.songs || []).forEach(function (s) {
        if (s && s.reason === 'interactive') { s.reason = ''; s.dead = false; }
      });
      langMigrate();
      // M-474：进模块时兜底扫一遍字幕缓存——书已经不在「听书」里的，网页里那几集直接清掉
      subStoreGc();
      renderSide();
      setTimeout(fillPlays, 0);   // M-397：第一屏先出来，播放量在后面慢慢补
      // M-421：听书页（listen）以前不在这个白名单里——移出成功、数据变了，但列表不重画，
      // 用户看着就是「没删掉」。听书页也得跟着重画。
      if (S.view === 'pick' || S.view === 'like' || S.view === 'pl' || S.view === 'listen') {
        renderHead();
        buildRows();
        renderTable();
      } else if (S.view === 'search' && !S.searching) {
        renderHead();
        buildRows();
        renderTable();
      }
      return S.lib;
    }).catch(function (e) { toast(e.message); });
  }

  /// 每次开模块对一次「跟着收藏夹走」的歌单（M-195 / M-245）：只补不删。
  /// 补到东西才提一句，正停在歌单页就地重画那一页，不把人顶走。
  /// 没读成（没登录 / 私密收藏夹 / 断网）不再静默：把状态记进 S.favSync，歌单页顶上给一条人话 + 入口。
  function favSyncOnce() {
    return api('music_fav_sync').then(function (r) {
      var rows = (r && r.playlists) || [];
      rows.forEach(function (p) {
        if (p && p.id) {
          S.favSync[p.id] = p;
          // M-447：记下这本「上次同步几点、补了几首」，歌单页顶常显一行，不用等它弹提示
          if (p.status === 'ok') favRecPut(p.id, p.added);
        }
      });
      var n = (r && r.added) || 0;
      var onPl = S.view === 'pl' && S.openPl ? S.favSync[S.openPl] : null;
      // 正停在这本歌单上：不管有没有补到歌，都把页头重画一次（提示条要跟着状态出现/消失）
      if (onPl) {
        var list = pageBox();
        var top = list ? list.scrollTop : 0;
        return loadLib().then(function () {
          var l2 = pageBox();
          if (l2 && top) l2.scrollTop = top;
          if (n) toast(favSyncMsg(rows, n));
        });
      }
      if (!n) return null;
      // 重画前后把滚动位置按住：补歌是把行插在别处，不能让正在看的位置跳回顶上（M-195 条款 10）
      var l0 = pageBox();
      var t0 = l0 ? l0.scrollTop : 0;
      return loadLib().then(function () {
        var l2 = pageBox();
        if (l2 && t0) l2.scrollTop = t0;
        toast(favSyncMsg(rows, n));
      });
    }).catch(function (e) {
      // 整个命令都没打通（后端没起来 / 端口没了）：照样在歌单页记一条，别假装同步过
      if (S.view === 'pl' && S.openPl) {
        S.favSync[S.openPl] = { status: 'net', human: (e && e.message) || '这次没连上 B 站' };
        paintFavNote();
      }
    });
  }

  function favSyncMsg(rows, n) {
    var hit = (rows || []).filter(function (p) { return (p.added || 0) > 0; });
    if (hit.length === 1) return '《' + hit[0].name + '》新增 ' + hit[0].added + ' 首';
    if (hit.length > 1) return hit.length + ' 个收藏夹歌单共新增 ' + n + ' 首';
    return '新增 ' + n + ' 首';
  }

  /// 没同步成的歌单：一句人话 + 一个入口（登录 / 重试）。只动歌单页那一行，不整页重画。
  /// M-447：同步成过的那本改常显一行「上次同步 17:25 · 无新增／新增 N 首」，让人能看出它跑没跑。
  function paintFavNote() {
    if (S.view !== 'pl' || !S.openPl) return;
    var st = S.favSync[S.openPl];
    var slot = document.getElementById('plNote');
    if (!slot) return;
    var pl = S.lib.playlists.filter(function (p) { return p.id === S.openPl; })[0];
    var hasSrc = !!(pl && (pl.src || '').trim());
    if (st && st.status !== 'ok' && st.status !== 'no_fid') {
      slot.hidden = false;
      slot.innerHTML = '<span>' + esc(favNoteText(st)) + '</span>' +
        '<button class="pl-note-x" id="plNoteAct" type="button">' +
        (favNeedLogin(st) ? '点这里登录' : '点这里重试') + '</button>';
      var b = document.getElementById('plNoteAct');
      if (b) b.onclick = function () { favNoteAct(); };
      return;
    }
    // 不是从收藏夹搬来的歌单：这一行不占位
    if (!hasSrc) { slot.hidden = true; slot.innerHTML = ''; return; }
    var rec = favRecOf(S.openPl);
    slot.hidden = false;
    if (!rec) { slot.innerHTML = '<span>还没同步过</span>'; return; }
    slot.innerHTML = '<span>上次同步 ' + esc(favAtText(rec.at)) + ' · ' +
      (Number(rec.added) > 0 ? ('新增 ' + Number(rec.added) + ' 首') : '无新增') + '</span>';
  }

  // ---------------------------------------------------------------- 收藏夹同步记录（M-447）
  // 每本歌单记「上次同步的时刻 + 那次补了几首」，落 localStorage：重启后还没跑完同步，页头也能如实显示。
  var FAVSYNC_KEY = 'dali.music.favsync.v1';
  function favRecRead() {
    try { return JSON.parse(localStorage.getItem(FAVSYNC_KEY) || '{}') || {}; } catch (e) { return {}; }
  }
  function favRecPut(id, added) {
    if (!id) return;
    var o = favRecRead();
    o[id] = { at: Date.now(), added: Number(added) || 0 };
    try { localStorage.setItem(FAVSYNC_KEY, JSON.stringify(o)); } catch (e) {}
  }
  function favRecOf(id) { return id ? (favRecRead()[id] || null) : null; }
  function favAtText(ms) {
    var d = new Date(Number(ms) || 0), n = new Date();
    var p2 = function (x) { return (x < 10 ? '0' : '') + x; };
    var hm = p2(d.getHours()) + ':' + p2(d.getMinutes());
    if (d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate()) return hm;
    return p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + ' ' + hm;
  }

  /// M-442：只有接口真的说「要登录」（-101/-400）才给登录入口；「不是公开收藏夹」不再骗人去登录
  function favNeedLogin(st) {
    return !!(st && st.status === 'need_login');
  }

  function favNoteText(st) {
    if (!st) return '';
    if (st.status === 'need_login') return '没同步到新的收藏：这本收藏夹要登录 B 站才看得到（公开收藏夹不用登录）';
    if (st.status === 'private') return '没同步到新的收藏：这本收藏夹不是公开的';
    if (st.status === 'net') return '没同步到新的收藏：这次没连上 B 站';
    return '没同步到新的收藏：' + (st.human || '这次没同步成');
  }

  function favNoteAct() {
    var pl = S.openPl ? S.lib.playlists.filter(function (p) { return p.id === S.openPl; })[0] : null;
    var st = S.openPl ? S.favSync[S.openPl] : null;
    if (favNeedLogin(st)) { favLogin(pl ? pl.src : ''); return; }
    toast('正在重新对一遍收藏夹…');
    favSyncOnce();
  }

  /// 走程序自己的登录窗（M-245）：把歌单的来源地址当 gourl，登完 B 站会回到那本收藏夹，
  /// 不再把人丢到 B 站首页；登录窗一出现 cookie 就自动写回，这里每 1.2 秒问一次，
  /// 成了就立刻重对一遍收藏夹（补上刚收藏的那首）。
  function favLogin(gourl) {
    api('music_login_open', { url: gourl || '' }).then(function () {
      toast('在打开的窗口里登录 B 站');
      var tries = 0;
      var timer = setInterval(function () {
        tries += 1;
        api('music_login_check').then(function (d) {
          if (d && d.ok) {
            clearInterval(timer);
            toast('已登录 B 站');
            favSyncOnce();
          } else if (tries >= 100) {
            clearInterval(timer);
          }
        }).catch(function () { clearInterval(timer); });
      }, 1200);
    }).catch(function (e) { toast((e && e.message) || '登录窗口没打开'); });
  }

  // ---------------------------------------------------------------- 动作
  // M-397：老库里的歌没有播放量（这个字段是后加的），读完库先补一批、够第一屏用，
  // 然后隔一会儿接着补下一批，直到补完（一次 40 首，几百首的书库两三分钟就齐了）；
  // 补到的自己重画一次列表，补不到的（接口失败/稿件没了）先空着，下次启动再试。
  /// M-402：听书列表那一列时长要「整本总长」（各 P 相加），不是单个视频的时长。
  /// 内核按批算好回传（缓存里有直出、没有的现问），这里先按单曲时长画，
  /// 拿到整本的再把这一格改写成「X 小时 Y 分」（M-407：不再加「整本」）。
  var bookLen = {};
  function fillBookLens() {
    if (S.view !== 'listen') return;
    var want = [];
    for (var i = 0; i < S.rows.length; i++) {
      var b = S.rows[i].bvid || '';
      if (b && !bookLen[b] && want.indexOf(b) < 0) want.push(b);
    }
    if (!want.length) { paintBookLens(); return; }
    api('music_books_len', { bvids: want.slice(0, 12) }).then(function (d) {
      var books = (d && d.books) || {};
      Object.keys(books).forEach(function (k) {
        if (books[k] && books[k].total > 0) bookLen[k] = books[k].total;
      });
      paintBookLens();
      if (want.length > 12 && S.view === 'listen') setTimeout(fillBookLens, 1200);
    }).catch(function () {});
  }
  function paintBookLens() {
    if (S.view !== 'listen') return;
    var box = el('list');
    if (!box) return;
    var rows = box.querySelectorAll('.srow[data-i]');
    for (var i = 0; i < rows.length; i++) {
      var it = S.rows[Number(rows[i].getAttribute('data-i'))];
      var when = rows[i].querySelector('.srow-when');
      if (!it || !when || !bookLen[it.bvid]) continue;
      // M-440：整本时长改成跟歌行同一套数字写法（52:37:00 / 37:00），不再写「26 小时 16 分」——
      // 那串汉字比 44px 的时长列宽，会顶出卡片右缘被裁掉。
      var txt = fmt(Math.round(bookLen[it.bvid]));
      if (when.textContent !== txt) when.textContent = txt;
      when.title = '整本 ' + txt + '（这本书所有 P 相加）';
    }
  }
  /// M-440：听书列表那一列是整本时长（最长 999:59:59），把这一列放宽；别页照旧 44px。
  function bookColsPaint() {
    var on = S.view === 'listen';
    var l = el('list'), h = el('thead');
    if (l) l.classList.toggle('is-books', on);
    if (h) h.classList.toggle('is-books', on);
  }
  var playFilled = false;
  function fillPlays() {
    if (playFilled) return;
    playFilled = true;
    var rounds = 0;
    function next() {
      rounds += 1;
      api('music_play_fill', { limit: 40 }).then(function (d) {
        if (!d) return;
        if (d.got) {
          loadLib().then(function () {
            var v = S.view;
            if (v === 'lib' || v === 'pl' || v === 'listen' || v === 'search') renderTable();
          });
        }
        // 还有没问过的、且没超过 20 轮（≈800 首）就接着来，别在后台无限打 B 站
        if (d.left > 0 && rounds < 20) setTimeout(next, 1200);
      }).catch(function () {});
    }
    setTimeout(next, 0);
  }

  function addToLib(bvid, playlist) {
    api('music_lib_add', { bvid: bvid, playlist: playlist || '' }).then(function (d) {
      toast(d.added ? '已加入' : '已经有了');
      loadLib();
    }).catch(function (e) { toast(e.message); });
  }
  function toggleLike(bvid) {
    var s = S.lib.songs.filter(function (x) { return x.bvid === bvid; })[0];
    var next = !(s && s.liked);
    api('music_lib_like', { bvid: bvid, liked: next }).then(function () {
      if (s) s.liked = next;
      if (S.cur && S.cur.bvid === bvid) { S.cur.liked = next; syncLike(next); }
      toast(next ? '已喜欢' : '已取消喜欢');
      loadLib().then(function () { buildRows(); renderTable(); });
    }).catch(function (e) { toast(e.message); });
  }
  function removeFromPlaylist(bvid) {
    // M-379：「听书」页也能移出——目标就是固定那本，不靠 S.openPl
    var fx = S.view === 'listen' ? fixedPl() : null;
    var id = fx ? fx.id : S.openPl;
    // M-421：拿不到歌单别再静默 return——用户点了像没反应，至少给一句话
    if (!id) { toast(S.view === 'listen' ? '没找到「听书」这本，刷新一下再试' : '没找到这个歌单，刷新一下再试'); return; }
    // M-398：行上那颗 ✕ 以前一按就移出，误点就找不回来；先问一句再动。
    var so = S.lib.songs.filter(function (x) { return x.bvid === bvid; })[0] || {};
    var pl = S.lib.playlists.filter(function (x) { return x.id === id; })[0];
    var nm = (so.alias || so.title || '这首');
    var plName = (pl && pl.name) || (fx ? '听书' : '这个歌单');
    // M-474：只有「听书」那本才提字幕缓存与听书记录一起清；普通歌单一个字都不加
    var isAudio = (S.view === 'listen') || !!(pl && pl.kind === 'audio');
    var ask = isAudio
      ? ('把' + bk(nm) + '从' + bk(plName) + '里移出？这本的听书记录和字幕缓存也会一起删掉。')
      : ('把' + bk(nm) + '从' + bk(plName) + '里移出？歌本身还在资料库里，别的歌单不受影响。');
    askConfirm('移出歌单', ask, '移出').then(function (ok) {
      if (!ok) return;
      api('music_pl_remove', { id: id, bvid: bvid }).then(function () {
        if (isAudio) subStoreDropBook(bvid);
        toast('已从' + bk(plName) + '移出'); loadLib();
      }).catch(function (e) { toast('没移出来：' + ((e && e.message) || '未知原因')); });
    });
  }
  function showNewPlForm() {
    var f = el('plNewForm');
    if (!f) return;
    if (el('newPl')) el('newPl').hidden = true;
    if (el('plNewHint')) el('plNewHint').hidden = true;
    f.hidden = false;
    var i = el('plName');
    if (i) { i.value = ''; i.focus(); }
  }
  function hideNewPlForm() {
    var f = el('plNewForm');
    if (!f) return;
    f.hidden = true;
    if (el('newPl')) el('newPl').hidden = false;
    if (el('plNewHint')) el('plNewHint').hidden = false;
  }
  function createPlaylist() {
    var inp = el('plName');
    var name = inp ? inp.value.trim() : '';
    if (!name) { toast('先起个名字'); if (inp) inp.focus(); return; }
    var ok = el('plNewOk');
    var btxt = ok ? ok.textContent : '';
    if (ok) { ok.disabled = true; ok.textContent = '建…'; }
    api('music_pl_create', { name: name }).then(function (d) {
      // 歌单先出来，然后直接停在它的连续加歌面板，不用再去搜索页一首首加
      loadLib().then(function () {
        setView('pl', d.id);
        addOpenFor(d.id, true);
        toast('歌单建好了，接着一行一个歌名往里加');
      });
    }).catch(function (e) {
      if (ok) { ok.disabled = false; ok.textContent = btxt; }
      toast(e.message);
    });
  }

  // ---------------------------------------------------------------- 连续加歌
  // 一行一个歌名：回车提交，逐行显示 ✓ 已加入 / ✗ 没找到；可以一直加，也可以一次粘多行
  var ADD = { pl: '', rows: [], busy: false, seq: 0, have: {} };

  function addOpenFor(plId, focus) {
    var pl = S.lib.playlists.filter(function (p) { return p.id === plId; })[0];
    if (!pl) return;
    // 同一个歌单切走再回来，之前加过的记录还留着
    if (ADD.pl !== plId) ADD = { pl: plId, rows: [], busy: false, seq: 0, have: {} };
    ADD.have = {};
    (pl.bvids || []).forEach(function (b) { ADD.have[b] = 1; });
    S.addPl = plId;
    renderHead();
    renderToolbar();
    if (focus) { var t = el('addText'); if (t) t.focus(); }
  }
  function addClose() {
    S.addPl = '';
    renderHead();
    renderToolbar();
  }
  function toggleAdd(plId) {
    if (S.addPl === plId) addClose(); else addOpenFor(plId, true);
  }

  var ADD_ICON = { wait: '·', search: '…', ok: '✓', dup: '•', none: '✗', err: '!' };
  function addMsg(r) {
    if (r.state === 'wait') return '排队';
    if (r.state === 'search') return '正在找…';
    if (r.state === 'ok') return '已加入' + (r.title ? '：' + r.title + (r.author ? ' · ' + r.author : '') : '');
    if (r.state === 'dup') return '已经在里面了' + (r.title ? '：' + r.title : '');
    if (r.state === 'none') return '没找到';
    return r.msg || '没加成';
  }
  function addPaint(r) {
    var box = el('addLog'); if (!box || !r) return;
    var node = box.querySelector('[data-k="' + r.k + '"]');
    if (!node) {
      node = document.createElement('div');
      node.setAttribute('data-k', r.k);
      box.appendChild(node);
    }
    node.className = 'adrow ' + r.state;
    node.innerHTML = '<span class="adi">' + (ADD_ICON[r.state] || '') + '</span>' +
      '<span class="adt" title="' + esc(r.text) + '">' + esc(r.text) + '</span>' +
      '<span class="adm" title="' + esc(addMsg(r)) + '">' + esc(addMsg(r)) + '</span>';
    box.scrollTop = box.scrollHeight;
  }
  function addSumPaint() {
    var b = el('addSum'); if (!b) return;
    var ok = 0, bad = 0, dup = 0, left = 0;
    ADD.rows.forEach(function (r) {
      if (r.state === 'ok') ok++;
      else if (r.state === 'dup') dup++;
      else if (r.state === 'none' || r.state === 'err') bad++;
      else left++;
    });
    if (!ADD.rows.length) { b.textContent = '一行一个歌名，回车就加'; return; }
    var s = [];
    if (ok) s.push('加入 ' + ok);
    if (dup) s.push('重复 ' + dup);
    if (bad) s.push('没加成 ' + bad);
    if (left) s.push('还剩 ' + left);
    b.textContent = '共 ' + ADD.rows.length + ' 行 · ' + s.join(' · ');
  }
  function renderAddPanel() {
    var t = el('toolbar');
    t.hidden = false;
    var pl = S.lib.playlists.filter(function (p) { return p.id === S.addPl; })[0];
    t.innerHTML = '<div class="addwrap">' +
      '<div class="addhd"><span class="adt">往《' + esc(pl ? pl.name : '') + '》里加歌</span>' +
      '<span class="ads" id="addSum"></span>' +
      '<button class="lnk" id="addClose" title="收起面板，加的都已经在歌单里了">完成</button></div>' +
      '<div class="addin">' +
      '<textarea class="input" id="addText" rows="2" placeholder="输入歌名，回车加一首；也可以一次粘多行（Shift+回车换行）"></textarea>' +
      '<button class="btn btn-primary" id="addGo">加入</button></div>' +
      '<div class="addlog" id="addLog"></div>' +
      '</div>';
    var ta = el('addText');
    ta.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); addSubmit(); }
    });
    el('addGo').onclick = addSubmit;
    el('addClose').onclick = addClose;
    ADD.rows.forEach(function (r) { addPaint(r); });   // 切走再回来，之前的行还在
    addSumPaint();
  }
  function addSubmit() {
    var ta = el('addText'); if (!ta) return;
    var lines = ta.value.split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean);
    if (!lines.length) return;
    ta.value = '';
    lines.forEach(function (txt) {
      ADD.rows.push({ k: ++ADD.seq, text: txt, state: 'wait', bvid: '', title: '', author: '', msg: '' });
    });
    addSumPaint();
    addPump();
  }
  // B 站搜索对「乱打的字」也会硬凑几条不相干的结果，取第一条前先看一眼：
  // 搜的歌名里至少有一个词（连续汉字 ≥2 字 / 连续字母数字 ≥2 位）真的出现在标题或歌手名里，
  // 一个都不沾就当没找到，别给用户塞一首莫名其妙的歌。
  function addHit(text, it) {
    var hay = (((it && it.title) || '') + ' ' + ((it && it.author) || '')).toLowerCase();
    var q = String(text || '').toLowerCase().replace(/[（(【\[].*?[)）】\]]/g, ' ');
    var parts = q.match(/[a-z0-9]{2,}|[\u4e00-\u9fa5]{2,}/g) || [];
    if (!parts.length) return true;              // 单字/纯符号的搜索词不拦
    for (var i = 0; i < parts.length; i++) if (hay.indexOf(parts[i]) >= 0) return true;
    return false;
  }
  function addPump() {
    if (ADD.busy) return;
    var row = null, i;
    for (i = 0; i < ADD.rows.length; i++) {
      if (ADD.rows[i].state === 'wait') { row = ADD.rows[i]; break; }
    }
    if (!row) { addSumPaint(); return; }
    ADD.busy = true;
    row.state = 'search';
    addPaint(row); addSumPaint();
    var plId = ADD.pl;
    api('music_search', { key: row.text, page: 1 }).then(function (d) {
      var items = (d && d.items) || [];
      if (!items.length) { row.state = 'none'; return null; }
      var it = items[0];
      if (!addHit(row.text, it)) { row.state = 'none'; return null; }
      row.bvid = it.bvid || '';
      row.title = it.title || '';
      row.author = it.author || '';
      if (!row.bvid) { row.state = 'none'; return null; }
      if (ADD.have[row.bvid]) { row.state = 'dup'; return null; }
      return api('music_pl_add', { id: plId, bvid: row.bvid }).then(function () {
        ADD.have[row.bvid] = 1;
        row.state = 'ok';
        return loadLib();          // 左栏数量、右边列表边加边长出来
      });
    }).catch(function (e) {
      row.state = 'err';
      row.msg = (e && e.message) || '搜索失败';
    }).then(function () {
      ADD.busy = false;
      addPaint(row); addSumPaint();
      addPump();
    });
  }
  // 搜索：空框回到引导态；打字停 350ms 自动搜；回车立刻搜；返回晚了的旧结果直接丢掉
  var sqTimer = 0, searchSeq = 0;
  function searchIdle() {
    if (sqTimer) { clearTimeout(sqTimer); sqTimer = 0; }
    searchSeq++;
    S.q = ''; S.searching = false; S.searchDone = false; S.searchErr = '';
    buildRows();
    renderHead();
    renderTable();
    var box = pageBox(); if (box) box.scrollTop = 0;   // M-456：整页滚动，回到顶上
  }
  function doSearch() {
    var inp = el('q') || el('topQ');     // M-186：搜索页没有自带输入框了，词在顶栏那只框里
    var q = ((inp && inp.value) || S.q || '').trim();
    if (!q) { searchIdle(); return; }
    if (sqTimer) { clearTimeout(sqTimer); sqTimer = 0; }
    var seq = ++searchSeq;
    S.q = q; S.searching = true; S.searchDone = false; S.searchErr = '';
    S.rows = [];                                       // M-477：搜索结果只进浏览列表，不动播放队列
    renderHead();
    renderTable();
    api('music_search', { key: q, page: 1 }).then(function (d) {
      if (seq !== searchSeq) return;
      S.rows = d.items || [];
      S.searchDone = true;
      renderHead();
      renderTable();
    }).catch(function (e) {
      if (seq !== searchSeq) return;
      S.rows = [];
      S.searchDone = true;
      S.searchErr = e.message || '搜索失败，稍后再试';
      renderHead();
      renderTable();
    });
  }
  function doImportBv() {
    var text = el('bvText').value.trim();
    if (!text) { toast('先粘点东西'); return; }
    api('music_import', { text: text }).then(function (d) {
      el('bvText').value = '';
      var msg = '导入 ' + d.added + ' 首';
      if (d.skipped) msg += '，已有 ' + d.skipped;
      if (d.failed && d.failed.length) msg += '，失败 ' + d.failed.length;
      toast(msg);
      loadLib();
    }).catch(function (e) { toast(e.message); });
  }

  // M-490：按住左边的六点柄上下拖，换歌单在本组里的顺序。拖动时这一行跟着手走，
  // 列表里先让出一行虚线占位、其它行平滑让位（跟模块卡片拖动同一个观感），
  // 松手才真正落进去；只在本组内挪（不跨「我的歌单 / 特殊歌单」两组），拖完挡掉紧接着那一下 click。
  function plTops(rows) {
    return rows.map(function (r) { return r.getBoundingClientRect().top; });
  }
  function plSettle(rows, before) {
    rows.forEach(function (r, i) {
      var d = before[i] - r.getBoundingClientRect().top;
      if (!Math.abs(d)) return;
      r.style.transition = 'none';
      r.style.transform = 'translateY(' + d + 'px)';
      requestAnimationFrame(function () {
        r.style.transition = 'transform 160ms var(--ease)';
        r.style.transform = '';
        setTimeout(function () { r.style.transition = ''; r.style.transform = ''; }, 220);
      });
    });
  }
  document.addEventListener('pointerdown', function (e) {
    var g = e.target && e.target.closest ? e.target.closest('.pl-grip') : null;
    if (!g) return;
    var row = g.closest('.nav-item[data-pl]');
    if (!row || !row.parentNode) return;
    e.preventDefault();
    e.stopPropagation();
    var r = row.getBoundingClientRect();
    plDrag = { row: row, box: row.parentNode, y0: e.clientY, moved: false, dy: e.clientY - r.top };
    try { g.setPointerCapture(e.pointerId); } catch (err) {}
  });
  document.addEventListener('pointermove', function (e) {
    if (!plDrag) return;
    var d = plDrag;
    if (!d.moved && Math.abs(e.clientY - d.y0) < 4) return;
    if (!d.moved) {
      d.moved = true;
      var r0 = d.row.getBoundingClientRect();
      d.drop = document.createElement('div');
      d.drop.className = 'pl-drop';
      d.box.insertBefore(d.drop, d.row);
      d.row.classList.add('is-dragging');
      d.row.style.position = 'fixed';
      d.row.style.left = r0.left + 'px';
      d.row.style.top = r0.top + 'px';
      d.row.style.width = r0.width + 'px';
      d.row.style.margin = '0';
      d.row.style.zIndex = '30';
      d.row.style.pointerEvents = 'none';
    }
    d.row.style.top = (e.clientY - d.dy) + 'px';
    var rows = [].slice.call(d.box.querySelectorAll('[data-pl]')).filter(function (r) { return r !== d.row; });
    var tops = plTops(rows);
    var before = null;
    for (var i = 0; i < rows.length; i++) {
      var b = rows[i].getBoundingClientRect();
      if (e.clientY < b.top + b.height / 2) { before = rows[i]; break; }
    }
    if (before) {
      if (d.drop.nextElementSibling !== before) d.box.insertBefore(d.drop, before);
    } else if (d.box.lastElementChild !== d.drop) {
      d.box.appendChild(d.drop);
    }
    plSettle(rows, tops);
  });
  function plDragEnd() {
    if (!plDrag) return;
    var d = plDrag;
    plDrag = null;
    d.row.classList.remove('is-dragging');
    d.row.style.position = '';
    d.row.style.left = '';
    d.row.style.top = '';
    d.row.style.width = '';
    d.row.style.margin = '';
    d.row.style.zIndex = '';
    d.row.style.pointerEvents = '';
    if (d.drop && d.drop.parentNode) d.drop.parentNode.replaceChild(d.row, d.drop);
    if (!d.moved) {
      // M-499：六点柄现在盖在封面上，指针按下时被 preventDefault 掐掉了原生 click——
      // 没拖动就按「点了这一行」处理，否则点封面选不了歌单
      try { d.row.click(); } catch (e) {}
      return;
    }
    var ids = [];
    [].slice.call(document.querySelectorAll('#plGroup [data-pl], #catGroup [data-pl]')).forEach(function (r) {
      ids.push(r.dataset.pl);
    });
    plOrderSave(ids);
    plDragged = true;
    setTimeout(function () { plDragged = false; }, 0);
  }
  document.addEventListener('pointerup', plDragEnd);
  document.addEventListener('pointercancel', plDragEnd);

  // 侧栏歌单行是 div：用 Tab 走到它、回车或空格打开，高亮表现跟鼠标点一样（M-34）
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Spacebar') return;
    var it = e.target && e.target.closest ? e.target.closest('.nav-item[data-pl]') : null;
    if (!it) return;
    e.preventDefault();
    setView('pl', it.dataset.pl);
  });

  // 音乐区（M-203 并进推荐页）：在推荐页按 ← → 换栏，跟点标签一回事
  /* M-208：音乐区不再是「一次一栏」，8 栏同屏，←/→ 换栏那套跟着撤掉 */

  // 歌卡不是 <button>（里面还套着按钮），回车 / 空格就靠这条补上（M-237）
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    var card = e.target && e.target.closest ? e.target.closest('.song-card[data-hi]') : null;
    if (!card || e.target.closest('.song-card-act')) return;
    e.preventDefault();
    var q = homeQueue();
    if (!q.length) return;
    S.items = q;
    cutSong(Number(card.dataset.hi), { why: 'home' });
  });

  // ---------------------------------------------------------------- 事件
  document.addEventListener('click', function (e) {
    if (e.target.id === 'rkPrev') { rankStep(1); return; }   // 上一期 = 更早
    if (e.target.id === 'rkNext') { rankStep(-1); return; }  // 下一期 = 更新

    // 音乐区某一张卡读不到时，那张卡里有一个「重试」（M-208）
    var zretry = e.target.closest ? e.target.closest('[data-act="zone-retry"]') : null;
    if (zretry) { loadZone(zretry.dataset.zk); return; }

    // 卡头右边的「全部」：整块换成这张卡的全量列表，记住进来之前的滚动位置（M-212）
    var allb = e.target.closest ? e.target.closest('[data-act="all"]') : null;
    if (allb) {
      S.all = {
        kind: allb.dataset.all, key: allb.dataset.allkey || '',
        name: allb.dataset.allname || '', y: (scroller() || {}).scrollTop || 0
      };
      renderHead(); renderTable();
      var sc0 = scroller(); if (sc0) sc0.scrollTop = 0;
      return;
    }
    // 「← 返回」：回到推荐页原位置，数据都是现成的、不重新拉（M-212）
    var allBack = e.target.closest ? e.target.closest('[data-act="all-back"]') : null;
    if (allBack) {
      var y = S.all ? S.all.y : 0;
      S.all = null;
      renderHead(); renderTable();
      var sc1 = scroller(); if (sc1) sc1.scrollTop = y;
      return;
    }

    // 侧栏「我的歌单」右边那个 +：就地长出输入框建歌单（M-188）
    var addBtn = e.target.closest ? e.target.closest('#plNew') : null;
    if (addBtn) { navNewPl(); return; }

    // 侧栏分组标题：点一下收起 / 展开这一组（M-182，开合记在 localStorage）
    var secBtn = e.target.closest ? e.target.closest('.nav-sec[aria-expanded]') : null;
    if (secBtn) { navToggle(secBtn.id === 'secCat' ? 'cat' : 'pl'); return; }

    var nav = e.target.closest ? e.target.closest('.nav-item[data-view]') : null;
    if (nav) { setView(nav.dataset.view); return; }

    var plItem = e.target.closest ? e.target.closest('.nav-item[data-pl]') : null;
    if (plItem) {
      // M-489：刚拖完松手会补来一下 click，别当成「打开歌单」
      if (plDragged) { e.preventDefault(); return; }
      setView('pl', plItem.dataset.pl); return;
    }


    var openPl = e.target.closest ? e.target.closest('[data-openpl]') : null;
    if (openPl) { setView('pl', openPl.dataset.openpl); return; }

    // 空歌单那两个「下一步」按钮
    var empBtn = e.target.closest ? e.target.closest('[data-empty]') : null;
    if (empBtn) {
      if (empBtn.dataset.empty === 'search') {
        setView('search');
        var q = el('topQ'); if (q) q.focus();        // 光标直接落在顶栏搜索框，打字就能搜
      } else if (empBtn.dataset.empty === 'import') {
        S.shot.mode = 'link';                        // 从这里进导入页一定停在「分享链接」
        setView('shot');
      } else if (empBtn.dataset.empty === 'add') {
        if (S.openPl) addOpenFor(S.openPl, true);    // 空歌单直接开连续加歌
      }
      return;
    }

    // M-348：按钮组是浮在行正中的一层，点它内部的空白（两枚按钮之间）不许当成「进这一行」
    var inAct = e.target.closest ? e.target.closest('.srow-act') : null;
    if (inAct && !(e.target.closest && e.target.closest('button[data-act]'))) return;

    var act = e.target.closest ? e.target.closest('button[data-act]') : null;
    if (act) {
      var b = act.dataset.b, a = act.dataset.act;
      if (a === 'add') addToLib(b);
      if (a === 'unlike') toggleLike(b);
      if (a === 'rmpl') removeFromPlaylist(b);
      if (a === 'pladd') { openPlPickFor(b, plKindOf(itemOfBvid(b))); return; }
      // M-348：行尾已经不放点赞/投币了（这两枚只剩首页歌卡与播放条），行里不再需要这两路
      // M-413：失效行右边那枚「重新搜索」——跟「更多」菜单里的「重新搜索」是同一份实现
      if (a === 'research') {
        var rrow = act.closest('.srow');
        var rit = rrow && rrow.dataset.i !== undefined ? S.rows[Number(rrow.dataset.i)] : null;
        if (!rit && act.dataset.b) {
          rit = (S.lib && S.lib.songs ? S.lib.songs.filter(function (x) { return x.bvid === act.dataset.b; })[0] : null)
            || itemOfBvid(act.dataset.b);
        }
        if (!rit) { toast('这一首找不到了'); return; }
        rsOpen(rit, rrow);
        return;
      }
      if (a === 'more') {
        var row = act.closest('.srow');
        if (!row) return;
        var one = row.dataset.i !== undefined ? S.rows[Number(row.dataset.i)]
          : (S.rank && row.dataset.rk !== undefined ? S.rank.list[Number(row.dataset.rk)] : null);
        if (!one) return;
        var rc = act.getBoundingClientRect();
        ctxShow({ clientX: rc.left, clientY: rc.bottom + 2 }, one, row);
      }
      return;
    }

    // 点下拉/输入框不算点这一行（分类页每行里都有个下拉）
    if (e.target.closest && e.target.closest('select,input,textarea')) return;

    // 推荐页「新歌速递」的精简行（M-199）：这张卡不是资料库里的歌，
    // 点一行就把整张卡当播放队列，放完接着下一首
    var lr = e.target.closest ? e.target.closest('.lrow[data-src]') : null;
    if (lr) {
      if (lr.dataset.src !== 'nw') return;
      var src = S.nw.list;
      if (!src.length) return;
      var lk = Number(lr.dataset.i);
      if (!(lk >= 0)) lk = 0;
      S.items = src.map(function (x) {
        return { bvid: x.bvid, title: x.title, author: x.singer, cover: x.cover };
      });
      // 没有代表视频的那种条目由 playIndex 自己先搜一次（M-199）
      cutSong(lk, { why: 'zone' });
      return;
    }

    // 音乐区某一栏的行（M-208）：这一栏的歌就是播放队列；
    // M-212 改成用整栏（不再只截 5 首），卡内第 6 首以后与「全部」列表共用同一份队列
    var zrow = e.target.closest ? e.target.closest('.lrow[data-zk]') : null;
    if (zrow) {
      var zst = S.zone.byKey[zrow.dataset.zk];
      if (!zst || !zst.list.length) return;
      var zl = zst.list;
      S.items = zl.map(function (x) {
        return { bvid: x.bvid, title: x.title, author: x.up, cover: x.cover, duration: x.duration };
      });
      cutSong(Number(zrow.dataset.zi), { why: 'zone' });
      return;
    }

    // 歌卡上那三个按钮（M-237）：只做自己的事，不触发「放这张卡」
    var cact = e.target.closest ? e.target.closest('.song-card [data-card-act]') : null;
    if (cact) {
      var cbox = cact.closest('.song-card');
      var cbv = cbox ? cbox.dataset.bvid : '';
      var ckind = cact.dataset.cardAct;
      if (ckind === 'like') { cardLike(cbv); return; }
      if (ckind === 'blike') { doLike(cbv); return; }
      if (ckind === 'bcoin') { coinNative(cbv, cact); return; }
      if (ckind === 'pladd') { openPlPickFor(cbv, plKindOf(itemOfBvid(cbv))); return; }
      if (ckind === 'more') {
        var cone = (S.home.list || []).filter(function (x) { return x.bvid === cbv; })[0];
        if (!cone) return;
        var crc = cact.getBoundingClientRect();
        ctxShow({ clientX: crc.left, clientY: crc.bottom + 2 }, cone, cbox);
        return;
      }
      return;
    }

    // 首页的歌卡（M-235）：这一批就是播放队列，点哪张从哪张放
    var hcard = e.target.closest ? e.target.closest('.song-card[data-hi]') : null;
    if (hcard) {
      var hq = homeQueue();
      if (!hq.length) return;
      S.items = hq;
      cutSong(Number(hcard.dataset.hi), { why: 'home' });
      return;
    }

    var rrow = e.target.closest ? e.target.closest('.rrow') : null;
    if (rrow) { playRankBy(rrow.dataset.b, Number(rrow.dataset.rk)); return; }

    // #region 点一行
    var row = e.target.closest ? e.target.closest('.srow') : null;
    if (row) {
      var ri = Number(row.dataset.i);
      // M-492：批量选择时点行只勾选，不切歌；行尾按钮也不响应（CSS 已藏起来）
      if (BATCH) { plBatchToggle(ri); return; }
      // M-441：导入时没搜到的那几行没有视频，点了不出声，直接给一句 + 重新搜索
      var nfIt = S.rows[ri];
      if (nfIt && nfIt.reason === 'notfound') {
        showWarn('gone', ri, DEAD_WHY.notfound, '重新搜索');
        return;
      }
      // M-477：点了这一行才算「真要从这份列表播」——这时才把浏览列表交给播放队列
      adoptRows();
      // M-317：有声书歌单里的行先问多P，P 数大于 1 就弹选择层；普通歌单照旧直接放
      if (abOpenPl()) { abPlayRow(ri); return; }
      cutSong(ri, { why: 'list' });
    }
    // #endregion 点一行
  });

  // M-459：从侧栏点「导入」永远从第一页开始——上一轮读到的行不留（免得点进来直接看到旧结果）
  el('importShot').onclick = function () {
    var st = S.shot;
    st.gen = (st.gen || 0) + 1;
    st.tab = 'in';
    st.rows = [];
    st.done = 0;
    st.running = false;
    st.reading = false;
    st.building = false;
    st.src = '';
    st.srcTag = '';
    st.folder = '';
    st.favId = '';
    st.pn = 0;
    st.pt = 0;
    st.text = '';
    st.linkUrl = '';
    st.name = '';
    setView('shot');
  };
  // M-504：侧栏那条「缓存」入口撤掉，面板整块搬进音乐模块设置页，这里不再挂这条入口
  // M-492：歌单批量条
  if (el('plBatchAll')) {
    el('plBatchAll').onclick = plBatchAll;
    el('plBatchRm').onclick = plBatchRemove;
    el('plBatchTo').onclick = plBatchAddTo;
    el('plBatchCancel').onclick = plBatchOff;
  }
  // M-504：缓存面板（#cacheMask）已从上个版本撤到音乐设置页，这里不再有它的关闭/点外面

  // ---------------------------------------------------------------- 播放
  // #region 播放主链
  // 决定放哪一首之后的主链：setNow 摆「正在放」这一份信息、cutPaint 把播放条画出来。
  function setNow(song) {
    S.cur = song;
    qhistPush(song);                                   // M-475：面板「历史播放」记这一首（本次运行）
    var tName = song.alias || song.title || '未播放';
    el('title').textContent = tName;
    // M-292：播放条上同样按「歌手 / 源 UP」挂徽标，跟卡上、行上同一套规则
    el('author').innerHTML = nameBadge(singerOf(song) ? 'singer' : 'up', singerOf(song) || song.author || '');
    // 窄窗口歌手可能被省略，悬停能看到完整的「歌名 - 歌手」
    el('title').title = song.author ? tName + ' - ' + song.author : tName;
    el('cover').src = imgUrl(song.cover) || NOTE_IMG;
    applyCoverBg();                                    // M-491：背景模糊跟着这一首走（层开着也当场换）
    // M-404：多 P 的书，条子总长按「这一 P」的真实时长算；分P 表还没到才退回这条目记的时长
    // （这一条以前只写 song.duration，《仙逆》整本记的是 3230 秒，条子就按 53:50 当上限，
    //  从 7 小时的 P 跳过来时位置被当成越界，播放器直接放完跑去播推荐片）
    // M-406：多 P 的书还不知道这一集多长时，不许退回条目里记的旧时长（《仙逆》记的是 3230 秒＝53:50，
    // 用户第一次跳的时候条子上就是这个数）。先摆「--:--」去要分P 表，拿到再改。
    var pdSeat = abPartDurOf(song.bvid, Number(S.pg) || 1);
    // M-408：量到过这一集是残缺的，条子按真实可播长度走
    var trSeat = truncGet(song.bvid, Number(S.pg) || 1);
    if (trSeat > 0 && (pdSeat <= 0 || trSeat < pdSeat)) pdSeat = trSeat;
    if (song.dead) {
      // M-413：这首在 B 站已经没了，条子上不摆一个假的时长
      el('dur').textContent = '--:--';
    } else if (pdSeat > 0) {
      el('dur').textContent = fmt(pdSeat);
    } else if (bookMode()) {
      el('dur').textContent = '--:--';
      var wantPg = Number(S.pg) || 1, wantBv = song.bvid;
      abPartsFetch(wantBv, function () {
        if (!S.cur || S.cur.bvid !== wantBv || (Number(S.pg) || 1) !== wantPg) return;
        var again = abPartDurOf(wantBv, wantPg);
        if (again > 0 && el('dur')) el('dur').textContent = fmt(again);
      });
    } else {
      el('dur').textContent = fmt(song.duration);
    }
    // 收藏状态以资料库为准：music_song 的回包里没有 liked，切歌回来不能靠它
    pgBadgePaint();                                    // M-439：歌名左边那枚「第 N P」跟着这一首/这一集换
    viewsPaint();                                      // M-444：名字右边那枚播放量跟着换
    var inLib = S.lib && S.lib.songs ? S.lib.songs.filter(function (x) { return x.bvid === song.bvid; })[0] : null;
    song.liked = inLib ? !!inLib.liked : !!song.liked;
    syncLike(song.liked);
    // 播放条上的点赞/投币状态跟着这首歌走（M-257）
    barVotePaint();
    voteLoad(song.bvid);
    // 推荐页卡片、音乐区那一栏里的当前行要跟着换色（M-199 / M-203）
    if (S.view === 'pick') renderTable();
    qSync();                                           // M-475：面板开着时列表立刻跟着换
  }
  /// M-322：老记录里多P 视频的时长存成了「各 P 相加」（列表写 4:17、播放器 2:08 就是这么来的，
  /// 257 = 2 × 128）。播放器放的永远是一 P，所以拿到接口这一 P 的时长后，把资料库那条就地改对，
  /// 列表和底栏从此同一个数。有声书那条记的是整本书，跳过去不动。
  function healLibDur(d) {
    if (!d || !d.bvid || S.abCur) return;
    var part = Number(d.duration) || 0;
    if (part <= 0) return;
    var row = S.lib && S.lib.songs
      ? S.lib.songs.filter(function (x) { return x.bvid === d.bvid; })[0] : null;
    if (!row || Math.abs((Number(row.duration) || 0) - part) <= 3) return;
    row.duration = part;
    api('music_lib_setdur', { bvid: d.bvid, duration: part }).catch(function () {});
    // 只在「列表就在眼前」的那几页重画，免得正在滚的首页/听书页被重排
    if (S.view === 'pl' || S.view === 'like' || S.view === 'catpl' || S.view === 'pick') renderTable();
  }
  // 底栏上沿的一条提示：缓存坏了 / 这首播不了。只认两种动作，按钮文字跟着变。
  var playWarn = { mode: '', idx: -1 };
  function showWarn(mode, idx, text, btn) {
    var go = el('playWarnGo');
    if (playWarn.mode === mode && playWarn.idx === idx && !el('playWarn').hidden
        && el('playWarnTxt').textContent === text && go.textContent === btn) return;   // 同一条不重画，避免刷屏/闪
    playWarn.mode = mode; playWarn.idx = idx;
    warnSeq++;                                         // 换了新的一条：之前排的自动收条作废，别把新的收掉
    el('playWarnTxt').textContent = text;
    go.textContent = btn;
    go.hidden = !btn;                                  // 只是通报一句的时候不给按钮
    el('playWarn').hidden = false;
  }
  function hideWarn() {
    playWarn.mode = ''; playWarn.idx = -1;
    el('playWarn').hidden = true;
  }
  // M-254：原来那条「在重连」的通报函数也跟着旧重连逻辑一起删了——
  // 现在「在等数据」只用播放条左边那个转圈表达，不写字。
  var warnSeq = 0;
  /// 榜单条目没挂代表视频时（音乐榜常见的 mv_bvid 空），照歌名歌手搜一次，
  /// 搜到第一条就替进队列再放；搜不到给一句提示，别点了没反应（M-199）
  function playBySearch(it, idx) {
    var kw = ((it.title || '') + ' ' + (it.author || it.singer || '')).trim();
    if (!kw) return;
    toast('正在找「' + (it.title || '') + '」');
    api('music_search', { key: kw, page: 1 }).then(function (d) {
      var hit = (d.items || [])[0];
      if (!hit || !hit.bvid) { toast('这首搜不到能放的视频'); return; }
      var cur = S.items[idx] || {};
      cur.bvid = hit.bvid;
      cur.title = cur.title || hit.title;
      cur.author = cur.author || hit.author;
      cur.cover = cur.cover || hit.cover;
      S.items[idx] = cur;
      cutSong(idx, { resolved: true, why: 'search' });
    }).catch(function (e) {
      toast((e && e.message) || '找这首歌时出错了');
    });
  }
  /// M-342：切歌的**唯一**入口。列表点歌、下一首、上一首、自动连播、换集、听书记录跳转全从这儿进；
  /// 它只把「切到哪一首、这次切是什么性质（why）」定下来，取流与挂画面仍然只有 playIndex 一处。
  /// 第二步起它还要在 playIndex 之前先把播放条写成新歌的 0:00（播放条为主、画面为从）。
  var CUT = { at: 0, bvid: '', idx: -1, why: '', seekAt: 0, seekT: 0 };
  /// M-342 第二步：按下切歌那一刻，播放条就按**我们的**口径写成新歌的 0:00 + 新时长 + 进度归零，
  /// 不等页面报时（播放条为主、画面为从）。真页面模式下同时把它摆成「只等这一页」的状态：
  /// 页面的旧位置只用来判断「该发 seek 了没」，不直接摆上界面（见 realZero）。
  /// 有声书接着上次听的那条不走这里——它的位置由 abAfterBoot 自己跳，别压成 0。
  function cutPaint(it, opt) {
    // M-450b：**上一集拖出来的位置只属于上一集**——换集/换歌就把那套「还在哪儿等落位」的挑位置连同
    // seekView 的占位一起作废，新一集按它自己的 0:00 画。不清的后果实测：拖到这一集末尾让它自动进
    // 下一集，新集条子先摆成「位置 = 总长」（还有一遍 7:25:59/7:24:56，位置比总长还大），
    // 要等 seekView 的 15 秒超时把它放掉才落回真实位置。用户真在新集上拖，seekTo 会重新记一笔。
    var cutBv = (it && it.bvid) || '';
    var cutPg = Number(opt && opt.p) || Number(S.pg) || 1;
    if (CUT.seekAt > 0 && (CUT.seekBv !== cutBv || Number(CUT.seekPg) !== cutPg)) {
      CUT.seekT = 0; CUT.seekAt = 0;
    }
    seekLock = 0; seekLockAt = 0;
    seekPend = 0; seekPendAt = 0;
    seekRatioPend = 0;
    // M-343：用户点了进度条之后，这道「归零」不许再盖到他挑的位置上。换歌 + 立刻点条子的时候，
    // applySong 里这一笔会晚到一百多毫秒，把 60% 画回 0:00（实测 253~627ms 看到回弹）。
    var seekWins = CUT.seekAt > 0 && CUT.seekAt >= CUT.at && Number(CUT.seekT) > 0;
    histTipReset();   // M-351：换歌就把气泡的连弹计数清掉
    // M-437：换歌/换集一律**先把上一集的「音频残缺」标记清干净**。这一条是按「上次量到过」缓存的，
    // 不清就会被带到新书新集上：实测《仙逆》P49 的 654 秒（10:54）套到了《凡人修仙传》P1 头上，
    // 条子一直写 10:54，自动接到 P2（5065 秒）也还是 10:54。清在这里，是因为下面几条早退
    // （不是真页面、接着上次听）以前会跳过清零那一段。
    REAL.trunc = false;
    REAL.truncDur = 0;
    REAL.truncSaid = false;
    REAL.truncStop = false;
    REAL.truncCheck = 0;
    REAL.pageShort = false;
    REAL.playN = 0;                                    // M-437：新的一次切歌，催起播的计数重来
    REAL.playAt = 0;
    realWant(false);                                   // M-437/M-454：切歌就是要放，清掉上一次「要求停着」，并起算这次意图
    if (REAL.truncTimer) { clearInterval(REAL.truncTimer); REAL.truncTimer = 0; }
    // M-437：「10 秒没动静 / 播到一半卡住，已跳到下一首」这类通报是一次性的，换歌/换集就该收掉；
    // 真页面模式下它以前永远收不掉（只有本地播放器报 playing 才收，那条路早就不走了）。
    if (playWarn.mode === 'slow' || playWarn.mode === 'skip') hideWarn();
    // M-342：这里直接写 0:00，不能走 fmt(0)——fmt 把 0 也当成「没数」画成 `-`，
    // 那会让切歌后条子上挂着 `-` 到页面第一次报时（实测 1.4 秒）。
    if (!seekWins) {
      seekRatioPend = 0;                             // M-361：换歌了，之前记下的那一格作废
      if (el('cur')) el('cur').textContent = '0:00';
      var d0 = Number(it && it.duration) || 0;
      // M-361：有声书这一行的 duration 是**整本书**的时长（实测 24:00:59 / 76:49:08 那种），
      // 不许当刻度写到条子上——分集表里有这一集就用它，没有就等页面自己报。
      var isBookNow = !!(S.abCur && S.abCur.bvid && it && it.bvid === S.abCur.bvid);
      if (isBookNow) {
        var pd1 = partDurNow();
        d0 = pd1 > 0 ? pd1 : 0;
        // M-408：这一集上次量到过是残缺的（B 站只给了前一段），条子直接写真实可播长度
        var tr1 = truncGet(it && it.bvid, (opt && opt.p) || 1);
        if (tr1 > 0 && (d0 <= 0 || tr1 < d0)) d0 = tr1;
      }
      if (d0 > 0 && el('dur')) el('dur').textContent = fmt(d0);
      if (el('pfill')) el('pfill').style.width = '0%';
      extBuf = null; paintBuf();                     // M-343：新歌的缓冲层等它自己报，别挂着上一首那段
    }
    paintPlaying(true);
    if (!realOn()) return;
    var ab = false;
    try { ab = Number(S.abJumpTo) > 0 || (abOpenPl() && abSaved(it, (opt && opt.p) || 1, 0) > 0); } catch (e) {}
    if (ab) {                                   // M-359：接着上次听——不许被「切歌归零」压回 0
      REAL.forceZero = false;
      REAL.guardUntil = 0;
      REAL.resume = 0;
      return;
    }
    REAL.need = (it && it.bvid) || '';
    REAL.needPage = Number(opt && opt.p) || 1;   // M-352：换集时 bvid 不变，地址认领要靠 p 才分得开
    // M-417：换歌了——上一首「被转到哪个地址」的认领作废；上一首最后报的地址留着，防止
    // 换歌那几百毫秒里旧文档的报时被当成新页面认领（见 realPageIsMine）
    REAL.prevUrl = REAL.lastUrl || REAL.prevUrl;
    REAL.alias = '';
    // M-406：这是我们自己发起的换集。B 站在页面里会自己再把集切走（地址上带 spm_id_from=…player.switch），
    // 切完报上来的 p 跟我们想要的不一样；这种时候要把它掰回目标集，不能顺着它认。
    REAL.jumpAt = Date.now();
    REAL.jumpTries = 0;
    REAL.pinFor = ''; REAL.pinTries = 0; REAL.pinSaid = false;
    REAL.idWait = 0;
    REAL.seekTry = 0;
    REAL.seekWant = 0;
    if (REAL.seekTimer) { clearTimeout(REAL.seekTimer); REAL.seekTimer = 0; }
    REAL.noFollowUntil = Date.now() + 20000;   // 自己发起的换集后 20 秒内不跟页面自己翻的集
    // M-437：截断长度按「这一首＋这一集」取（key 里本来就有 bvid 和 p），而且必须比这一集的分P 时长短
    // 一大截才算数；分P 表已经有了、缓存里的数却跟这一集差不多长，说明是别的集串过来的，直接忽略。
    // （trunc 标记本身已在 cutPaint 顶上清过，这里只补一份「上一轮量到过的」，省一次判断。）
    var preKeyBv = REAL.need, preKeyPg = Number(REAL.needPage) || 1;
    var preTr = truncGet(preKeyBv, preKeyPg);
    var prePd = abPartDurOf(preKeyBv, preKeyPg);
    if (preTr > 0 && preTr < prePd * 0.95) { REAL.trunc = true; REAL.truncDur = preTr; }   // 上次量到过，直接用
    else if (preTr > 0 && prePd > 0) truncDrop(preKeyBv, preKeyPg);   // M-437：明显对不上的旧值清掉，别留着害人
    REAL.armed = false;
    REAL.tries = 0;
    REAL.lastEvAt = 0;
    // M-450b：记下切集之前那一刻的位置——切集后旧文档还会响一两拍，它的「播到头了」和这一集没关系；
    // 新文档的位置会明显回落到开头那一段，拿这个差值就能认出「这一拍已经是新文档了」。
    REAL.cutT = Number(REAL.t) || 0;
    REAL.bookEnded = false;                            // M-450b：新的一次切歌，「最后一集停住」那条标记作废
    REAL.t = seekWins ? (Number(CUT.seekT) || 0) : 0;
    REAL.dur = seekWins ? REAL.dur : (Number(it && it.duration) || 0);
    REAL.armFrom = Date.now();
    REAL.cutAt = Date.now();
    // M-450b：切集/换歌之后的兜底校准——旧文档的报时被丢掉、新文档有时迟迟不武装，
    // 条子就冻在 0:00（实测冻了二十多秒，点两次播放键都救不回来）。5 秒还没拿到新报时就用
    // 后端读一次真状态把条子摆正（见 realCalibOnce）；期间又切了歌就作废。只做一次，不轮询。
    if (REAL.calTimer) { clearTimeout(REAL.calTimer); REAL.calTimer = 0; }
    var calStamp = CUT.at;
    REAL.calTimer = setTimeout(function () {
      REAL.calTimer = 0;
      realCalibOnce(calStamp);
    }, 5000);
    REAL.zeroN = 0;
    REAL.zeroAt = 0;
    REAL.advAt = 0;
    REAL.forceZero = !seekWins;
    // M-344：B 站整页自己记着「这首上次看到哪」，页面加载时先恢复一次、加载完还可能再恢复，
    // 把切歌后的 0 秒顶掉（用户看到的就是「点了歌还是从历史记录开始读」）。
    // 做法不是盯着差值猜，而是**在几个明确时刻各判一次**（见 realGuard）；8 秒只是兜底窗口。
    REAL.guardUntil = seekWins ? 0 : (REAL.cutAt + 12000);
    REAL.guardFrom = REAL.cutAt;
    REAL.guardBk = false;
    REAL.guardOK = false;
    REAL.guardN = 0;
    REAL.guardAt = 0;
    REAL.guardLast = -1;
    REAL.mkMeta = false;
    REAL.mkCanplay = false;
    REAL.mkFirstTu = false;
    REAL.mkSeeked = false;
    REAL.userOp = false;
    if (seekWins) { seekPend = Number(CUT.seekT) || 0; seekPendAt = Date.now(); }
  }
  // #endregion 播放主链
  // #region 切歌
  // 所有「换一首」的入口都落到这里：cutSong 认队列下标并处理失效/听书分支，
  // playIndex 才真正把这一首推上去（清计划、记随机历史、起 stall 计时都在它里面）。
  function cutSong(to, opt) {
    opt = opt || {};
    // M-431：用户点了歌单里别的歌 = 明确要离开试听，先把原队列放回来，再按那边的下标切
    // M-435：这里用静默退出——马上要播新歌了，别先闪一下原来那首
    if (TMPQ.on && !opt.tmpKeep) tmpExit();
    tmpEnded = 0;                                      // M-435：真要播一首了，压自动跳的窗关掉
    NOAUTO = false;                                    // M-431：真要播一首了，兜底恢复
    var i = typeof to === 'number' ? to : S.items.indexOf(to);
    if (!(i >= 0) || i >= S.items.length) return;
    // M-512：切歌清基线——新歌不该继承上一首的基线，否则头两秒按旧基线算相对量会发疯
    PSPEC.base = []; PSPEC.baseFrames = 0;
    PSPEC.pauseAt = 0;
    var it = S.items[i] || {};
    // M-436：点的不是「听书」页里的书 = 离开听书场景，模式还给用户原来选的那一挡
    if (S.pm === 'book' && !abOpenPl()) pmBookExit();
    /* M-418：标了「不能正常播」的歌一律不进播放——自动往下走的已经在 nextIndex / prevPlayable
       里筛掉了，这里兜的是手动点、列表从头播、续播恢复、跨歌单这些入口。
       点了就给一句人话 + 「重新搜索」，绝不点了没反应，也不能再白等 10 秒兜底。 */
    if (!opt.force && !playableIdx(i)) {
      var bad = it || {};
      var bnm = bad.alias || bad.title || '这首';
      stopSlowTimer();
      S.failed = true; S.played = false;
      try { au.pause(); } catch (e) {}
      try { au.removeAttribute('src'); au.load(); } catch (e) {}
      el('playBtn').innerHTML = PLAY_SVG;
      el('cur').textContent = '0:00';
      el('dur').textContent = '--:--';
      showWarn('gone', i, '「' + bnm + '」' + deadWhy(bad.reason), '重新搜索');
      if (rowsShown()) renderTable();
      deadPlan(it, i);
      return;
    }
    // M-359：长音频（有声书那种一本书）先把「上次听到第几集、那一集听到第几秒」问清楚再切；
    // 已经定好 p 的（歌单行 abPlayRow、换集、听书记录跳转）和正在收包的不再问。
    if (!opt.resume && !opt.p && !(Number(opt.jump) > 0) && abOpenPl()) {
      abResumeCut(i, opt);
      return;
    }
    CUT.at = Date.now();
    CUT.bvid = it.bvid || '';
    CUT.idx = i;
    CUT.why = String(opt.why || '');
    CUT.seekAt = 0;                                    // 新的一次切歌：之前的「用户点过条子」作废
    CUT.seekT = 0;
    cutPaint(it, opt);
    playIndex(i, opt);
  }
  /// M-347：内核把「在 B 站画面里点了推荐视频 / 标题 / UP 主」的顶层导航拦下来之后，
  /// 从这里把它变成一次换歌——外壳和播放层都留在原地，不让浏览器把整个窗口导航走。
  /// 当前列表里有这条就照常切（cutSong）；没有就只把画面和条子换成它，**不动歌单**
  /// （这种情况「上一首/下一首」仍是列表里的下一步，不会凭空长出一条记录）。
  function navBv(bv, p) {
    if (!bv) return false;
    // M-408：这一集音频残缺时，B 站自己放完会往后跳——那不是用户点的，
    // 照着跳就变成「点一条搜索结果，结果在放别的视频」。这种情况把画面拉回这一集，歌不动。
    if (REAL.trunc && S.cur && S.cur.bvid && String(bv) !== S.cur.bvid) {
      embedMount(S.cur.bvid, false, S.pg);
      return true;
    }
    var page = Number(p) || 1;
    for (var k = 0; k < S.items.length; k++) {
      var it0 = S.items[k];
      if (it0 && it0.bvid === bv) {
        cutSong(k, { p: page, why: 'nav' });
        return true;
      }
    }
    if (!EMB.expanded) embedOpen(true);
    api('music_song', { bvid: bv }).then(function (d) {
      if (!d || d.invalid) { toast('这条视频播不了'); return; }
      var meta = {
        bvid: bv,
        title: d.title || 'B 站视频',
        author: d.author || '',
        cover: d.cover || '',
        duration: d.duration || 0
      };
      S.failed = false;
      hideWarn();
      setNow(meta);
      cutPaint(meta, { p: page, why: 'nav' });
      embedMount(bv, true, page);
    }).catch(function (e) {
      toast('换不了这首：' + ((e && e.message) || ''));
    });
    return true;
  }
  try { window.__daliNavBv = navBv; } catch (e) {}
  function playIndex(i, opt) {
    if (i < 0 || i >= S.items.length) return;
    opt = opt || {};
    deadCancel();                                      // M-414：换歌就取消「失效 3 秒自动跳」
    preJudgeCancel();                                  // M-418：切歌就把没跑完的后台预判取消掉
    if (S.broken) barBroken(false);                    // 换歌重来一次，别把上一首的失败状态带过去
    // 榜单条目常常只挂歌名歌手、没有代表视频（mv_bvid 空）：
    // 先照歌名歌手搜一条替进队列，再照常走播放（M-199）
    var src0 = S.items[i];
    if (src0 && !src0.bvid && !opt.resolved) { playBySearch(src0, i); return; }
    var sameTrack = (i === S.idx);
    var from = S.idx;                                  // 换之前站的是哪首（随机历史要用）
    S.idx = i;
    var it = S.items[i];
    // M-317：有声书点进来时记「正在放哪一集」；M-359：续到第 N 集（N>1）时不管在哪个页面都算有声书，
    // 这样进度才会按集记下来（原来只有歌单里点进来的才算，从首页/搜索进来的不记）。
    S.abCur = abCurFor(it, opt.p) || (Number(opt.p) > 1 ? { bvid: it.bvid, p: Number(opt.p) } : null);
    S.failed = false; S.played = false;
    stallNew();                                        // M-416：换歌就让上一首的「有没有动静」作废
    if (!opt.auto) S.invRun = 0;                       // 用户自己点的：连跳计数重来
    if (!opt.auto) S.slowRun = 0;                      // 用户自己点的：定住连跳计数也重来
    if (!opt.auto && !opt.adv && !opt.back) {          // 用户自己挑的歌，之前排的「接下来」作废
      S.plan = [];
      S.fwd = [];                                      // 自己挑歌 = 另起一条路，旧的「下一首原路」作废
    }
    // 随机模式记下刚放完的是哪首：点「上一首」就按这条历史退回去，不重新抽
    if (!opt.back && !sameTrack && S.shuffle && from >= 0) S.hist.push(from);
    lastPos = 0; lastMoveAt = 0;                       // 新的一条流，卡死计时从头算
    // 换歌才丢断点；同一首重试/重连要保住 S.resumeAt，否则 2:30 断的人点一下从头听
    if (!opt.keepWarn) { hideWarn(); if (!sameTrack) S.resumeAt = 0; }
    // M-404：先定这一 P 再摆条子——条子的总长要按「这一 P」的真实时长，setNow 里就要用到 S.pg
    var pg = Number(opt && opt.p) || (S.abCur ? Number(S.abCur.p) || 1 : 1);
    S.pg = pg;
    setNow(it);
    refreshSong(it, i);                                // M-413：切到这首就单独确认一次信息/是否失效
    if (lo.on && !embedOn()) {                         // 内嵌模式声音在页面里，响度归一化不参与
      ensureChain();
      if (lo.ctx && lo.ctx.state === 'suspended') lo.ctx.resume();
      resetMeter();
    }
    au.pause();
    // M-323：换歌先把画面那一路按停——内嵌模式下声音在 iframe 里，不按停的话取新歌地址
    // 到新流出声这段时间（约 1 秒）上一首还在响，两首叠在一起；外挂音轨起来后更明显。
    if (!sameTrack && embeded()) embedPause();
    // M-306：换歌那一刻就把上一首的外挂音轨 80ms 淡出停掉——取新歌地址还要等网络（约 1 秒），
    // 不在这里停，这 1 秒里上一首还在响，听起来就是「点了新歌，耳朵里挂着上一首的尾巴」。
    if (!sameTrack) aqFadeStop();
    startSlowTimer();                                  // M-416：从点播这一刻开始数——10 秒内没拿到「真的在走」的证据就换下一首
    // M-317：多P 的音频流按 P 取（每 P 的 cid 不同）；预取表只按 bvid 存，对不上 P，所以第 2 个 P 起现取
    // M-352 返修：opt.p 优先——悬浮条换集时不管从哪个入口进来（不一定在有声书歌单里）都要按这一 P 取流
    // M-404：pg / S.pg 已经在 setNow 之前定好了（见上面那段）
    var pre = pg > 1 ? null : pf.info[it.bvid];
    if (pre && Date.now() - pre.ts < 5 * 60 * 1000) {
      applySong(i, it, pre.d);
    } else {
      api('music_song', { bvid: it.bvid, p: pg }).then(function (d) {
        if (pg <= 1) pf.info[it.bvid] = { d: d, ts: Date.now() };
        applySong(i, it, d);
      }).catch(function (e) {
        stopSlowTimer();
        try { console.warn('[music] 取播放地址失败', e); } catch (_) {}
        var nm = it.alias || it.title || '这首';
        // M-58：连不上的时候说人话，别把「WinHTTP 发送请求失败」这类原始错误甩给用户
        if (navigator.onLine === false) {
          showWarn('retry', i, '网络断了，「' + nm + '」还没存到本地，连上网再点重试', '重试');
          el('playBtn').innerHTML = PLAY_SVG;
          return;
        }
        // M-254：不甩「取不到播放地址」这类内行话，就说播不了、点重试
        showWarn('retry', i, '「' + nm + '」播不了，点重试再试一次', '重试');
        el('playBtn').innerHTML = PLAY_SVG;
      });
    }
  }
  // 拿到播放信息之后真正开播：预取命中与现取地址走同一条路
  function applySong(i, it, d) {
    // M-413：失效包是 `{invalid:true}`，里面没有歌名——名字还得从队列里那一条来，
    // 否则条子上会变成「未播放」，等于把歌名弄丢了（用户明确要求失效也不删名字）
    setNow(d.invalid ? it : d);
    healLibDur(d);
    // M-413：失效稿件（B 站回 -404 / 62002 稿件不可见）不再静默跳下一首——
    // 停下来把状态切成「已失效」，条子上说人话 + 给「重新搜索」，歌名和行都留着
    if (d.invalid) {
      // M-436：听书播放里某一集播不出来 —— 跳过它，接着放这本书的下一集，绝不跨书
      if (pmBook() && pmBookSkipDead(it)) return;
      markDead(it, i); return;
    }
    BOOK_MISS = 0;                                 // M-436：这一集正常播起来了，连跳计数清零
    // M-488：取流模式层里只摆封面，切歌时更新成新一首的封面（层不收起）；页面模式不动
    // M-486：默认走取流内核——只取这一首的音频流、不挂 B 站页面（听书续读的位置照样接上）
    if (fetMode()) {
      var ffrom = Number(S.abJumpTo) || 0;
      if (!ffrom && S.abCur && S.abCur.bvid === it.bvid) {
        ffrom = Number(abSaved(it, S.abCur.p, abPartDurOf(it.bvid, S.abCur.p))) || 0;
      }
      S.abJumpTo = 0;
      S.abResume = ffrom;
      try { au.pause(); } catch (e) {}
      try { au.removeAttribute('src'); au.load(); } catch (e) {}
      S.played = true; S.invRun = 0;
      EMB.bvid = '';
      EMB.ended = false;
      if (EMB.expanded) playArtShow();               // M-488：点着封面就换成这一首的封面，层不收起
      AQ.bvid = '';
      AQ.active = false;
      AQ.pending = false;
      abPickSync(it);                          // 多P 长音频把「第几 P」填上
      pmBookSync();                            // 从「听书」页开始放书 → 自动切成听书播放
      if (ffrom > 0 && abOpenPl()) {
        var fbP0 = Number(S.pg) || 1;
        var fbN = (abPartsRef.bvid === it.bvid && abPartsRef.ps) ? abPartsRef.ps.length : 0;
        histTip((fbN > 1 || fbP0 > 1) ? ('第 ' + fbP0 + ' P') : '单 P',
          fmtHMS(ffrom) + ' ~ ' + fmtHMS(ffrom + 30));
      }
      fetStart(it, d, ffrom);
      if (S.view !== 'cat' && S.view !== 'shot') { renderTable(); scrollToCur(); }
      return;
    }
    // M-265：画面声音由画面里的 B 站播放器自己出（M-426 起这是唯一一条播放路，
    // 下面不再有「本地音频接着放」那种分支）
    if (embedOn()) {
      try { au.pause(); } catch (e) {}
      try { au.removeAttribute('src'); au.load(); } catch (e) {}
      S.srcUrl = ''; S.srcBvid = '';
      // M-416：这里**不许**再停「没动静就跳」的计时（以前那行 stopSlowTimer 就是这个 bug 的第二个洞）——
      // 真页面模式声音在 B 站页面里，本地播放器恒为暂停，一停就再没人管「点了歌一直不动」；
      // 也不许把 slowRun 清零，否则连跳三首永远数不满、会无限跳。证据由页面自己报的位置给。
      S.played = true; S.invRun = 0;
      EMB.dur = Number(it.duration) || 0;
      EMB.cur = 0; EMB.seekT = 0; EMB.seekAt = 0; EMB.ended = false; EMB.curAt = 0;
      // M-426：外挂音轨整条停用（声音只由真页面自己出），这里不再预置「这一首要挂音轨」的状态
      AQ.bvid = '';
      AQ.active = false;
      AQ.pending = false;
      // M-305：门禁从「选歌」这一刻就开——挂载要到地址还要几百毫秒，这段时间外挂音轨一下都不许出声，
      // 否则会在 0 秒以外的旧位置上先响一截（正是用户报的「开头回溯」）。
      EMB.boot = Date.now(); EMB.bootWant = true; EMB.bootSeek = false;
      EMB.bootGo = false; EMB.bootTo = 0; EMB.gateAt = 0;
      // M-306：护住期与放行判据的临时状态，一律按新歌作废
      EMB.playAt = 0; EMB.bootCt = null; EMB.bootGrow = 0;
      EMB.reSeekAt = 0;
      trNew();                                         // M-306 临时诊断：这一首要量的四个时刻从这里起算
      // M-317：多P 时把 P 号带到画面地址上；这一首要接着听的位置也在这里定下来
      // M-352 返修：P 号用 S.pg（任何入口换集都算数），不再只认有声书歌单里的 S.abCur
      // M-424：画面这一路也先进闸门——先把别的（本地 audio、外挂音轨）全停掉；
      // 这里只「停」不「起」，页面挂上后由它自己的门禁起播。
      openSound(realPage() ? 'real' : 'embed', { why: 'cut', boot: true });
      embedMount(it.bvid, true, S.pg);
      // M-319：从听书记录跳过来的时候，跳转位置优先（只吃一次，别影响后面正常的续播）
      S.abResume = S.abJumpTo || (S.abCur ? abSaved(it, S.abCur.p, abPartDurOf(it.bvid, S.abCur.p)) : 0);
      S.abJumpTo = 0;
      // M-359：真页面模式下也要真跳过去（旧嵌入那条路由 abAfterBoot 在门禁放行时 seek，真页面没有那道门禁，
      // 以前这一步根本没做，续读只剩 B 站自己的记忆）。
      if (realOn() && S.abResume > 0) {
        REAL.resume = S.abResume;
        REAL.forceZero = false;
        REAL.guardUntil = 0;
        realResumeGo();                    // 页面已挂上就立刻跳；还没挂上等它第一次报时（onRealPush 里再叫）
      }
      abPickSync(it);                        // M-352：正在放的多P 长音频就把「第几 P」悬浮条填上，不是就收起来
      pmBookSync();                          // M-436：从「听书」页开始放书 → 自动切到听书播放
      // M-351：有声书接着上次听的时候，弹一条「第 N P + 上次听到的那一段」；分P 表这会儿已经拿到了。
      if (S.abResume > 0 && abOpenPl()) {
        var abP0 = Number(S.pg) || 1;
        var abN = (abPartsRef.bvid === it.bvid && abPartsRef.ps) ? abPartsRef.ps.length : 0;
        histTip((abN > 1 || abP0 > 1) ? ('第 ' + abP0 + ' P') : '单 P',
          fmtHMS(S.abResume) + ' ~ ' + fmtHMS(S.abResume + 30));
      }
      // M-426：音轨那套不挂了——这里原来还要进一次闸门起 192k 取流，现在整段删掉，
      // 声音只由画面里的 B 站播放器出。paintPlaying 之前不再有第二个声源。
      paintPlaying(true);
      paintEmbedTime();
      if (S.view !== 'cat' && S.view !== 'shot') { renderTable(); scrollToCur(); }
      return;
    }
    // M-426：原来这里还有「本地缓存坏了 → 重新下载」和「本地音频开 src」两段兜底，
    // 都是「内嵌关掉/画面挂不上」那条路的产物；现在播放只有真页面一条路，整段删除。
  }
  // #endregion 切歌
  // #region stall看护
  // 两个看护：开头 10 秒没起播就跳（M-416）、播到一半 15 秒没动就跳（M-420）。
  // 判据只认「位置有没有真的往前走」，不看 paused/readyState。
  // ---------------------------------------------------------------- M-416 切歌后「没动静就跳下一首」
  //
  // 用户报的兜底需求：有些页面本身就有毛病（取流拿不到、B 站那边不响应），点了歌以后既不报错、
  // 也永远不出声，人就对着转圈干等。这里定一条规矩：**从切歌那一刻起 10 秒内，只要没拿到
  // 「这一首真的在走」的证据，就当它卡住，跳下一首**；连跳 3 首还起不来就停手说一句人话。
  //
  // 证据只认两种（别的都不算）：
  //   ① 本地音频真的往前走了：`au`（或外挂音轨 `AQ.el`）的 currentTime > 0.3；
  //   ② 画面自己报来的位置在涨：连着两拍涨了 0.25 秒以上（真视频页 / 旧嵌入页都算）。
  // **不看** paused、readyState、是否在缓冲、S.played——真页面模式下本地播放器恒为暂停，
  // 老那套「au.paused 就重新计时」正是 10 秒永远到不了点的原因（M-416 的主 bug）。
  //
  // 判断口是一张注册表，跟 DEAD_HOOKS 一个风格：`addStallHook(fn)`。
  // 遍历**从后往前**（后注册的先说话），默认那条 10 秒只是兜底——否则默认永远抢先，
  // 这个口等于没用。hook(it, i, ctx) 的返回：
  //   数字            = 等这么多毫秒还没动静就跳（0 = 立刻跳，负数 = 不跳）
  //   true / 'jump'   = 用默认的 10 秒
  //   false / 'stay'  = 不跳，一直等
  //   { jump, delay } = 自己定
  //   其它（含抛错）   = 没意见，交给下一条 hook（抛错绝不影响播放）
  // 所有 hook 都没意见 = 默认 10 秒。
  var STALL_HOOKS = [];
  function addStallHook(fn) {
    if (typeof fn === 'function') STALL_HOOKS.push(fn);
    return STALL_HOOKS.length;
  }
  try { window.addStallHook = addStallHook; } catch (e) {}
  addStallHook(function () { return 10000; });         // 默认口径：10 秒
  var slowT = 0;
  var slowOK = false;        // 这一首已经拿到「真的在走」的证据
  var slowHold = false;      // 用户自己按了暂停：收手等他，不跳
  var slowBv = '';           // 这一轮盯的是哪一首
  var slowAt = 0;            // 这一轮从哪一刻开始数
  var slowPageLast = -1;     // 画面上次报来的位置（判「在涨」用）
  var slowWhy = '';          // 证据是哪条路给的（local / aq / page / state）
  // 只读探针：真机验收时看这一轮到底在不在数（不改任何状态）
  try {
    window.daliStallState = function () {
      return {
        armed: !!slowT, ok: slowOK, hold: slowHold, bv: slowBv, why: slowWhy,
        waited: slowAt ? (Date.now() - slowAt) : 0
      };
    };
  } catch (e) {}
  function stallPlan(it, i) {
    for (var k = STALL_HOOKS.length - 1; k >= 0; k--) {
      var r = null;
      try {
        r = STALL_HOOKS[k](it, i, { bvid: it && it.bvid, idx: i, total: S.items.length, at: Date.now() });
      } catch (e) { r = null; }
      if (r === null || r === undefined) continue;
      if (typeof r === 'number') {
        return isFinite(r) ? { jump: r >= 0, delay: Math.max(0, r) } : { jump: true, delay: 10000 };
      }
      if (r === true || r === 'jump') return { jump: true, delay: 10000 };
      if (r === false || r === 'stay') return { jump: false, delay: 0 };
      if (typeof r === 'object') {
        var dly = Number(r.delay);
        return { jump: r.jump !== false, delay: Math.max(0, isFinite(dly) ? dly : 10000) };
      }
    }
    return { jump: true, delay: 10000 };
  }
  function stopSlowTimer() { if (slowT) { clearTimeout(slowT); slowT = 0; } }
  /// 换歌：开一张白纸——证据、暂停态、画面基准位置全部作废
  function stallNew() {
    stopSlowTimer();
    slowOK = false; slowHold = false; slowBv = ''; slowAt = 0; slowPageLast = -1; slowWhy = '';
    midNew();                                        // M-420：换歌了，中途看护也作废
  }
  /// 从这一刻起数：窗口里没有证据就跳。已经在数的绝不往后推（不然 play 事件会把 10 秒无限延长）
  function startSlowTimer() {
    if (slowT || slowOK || slowHold) return;
    if (S.failed || S.broken) return;   // 已经失败、播放器不在就别跳歌
    if (!S.cur || S.idx < 0) return;
    var it = S.items[S.idx] || null;
    var act = stallPlan(it, S.idx);
    if (!act.jump) return;
    slowBv = String((S.cur && S.cur.bvid) || '');
    slowAt = Date.now();
    slowT = setTimeout(function () {
      slowT = 0;
      if (slowOK || slowHold || S.failed || S.broken) return;
      if (slowBv && S.cur && String(S.cur.bvid || '') !== slowBv) return;   // 窗口里已经换歌，这一轮作废
      // 到点再核一次真实位置：本地那两路直接读；真页面读一次状态（只读一次，不是轮询）
      if (liveLocal() > 0.3) { stallNote(liveLocal(), 'local'); return; }
      if (realOn()) {
        realApi('music_real_state', { webview: 'main' }).then(function (r) {
          var st = r && r.state;
          if (slowOK || slowHold || S.failed ) return;
          if (slowBv && S.cur && String(S.cur.bvid || '') !== slowBv) return;
          if (st && st.ok && !st.paused && !st.ended && Number(st.t) > 0.3 && !realHrefStale(st.url)) {
            stallNote(st.t, 'state');
            return;
          }
          stallFire();
        }).catch(function () { stallFire(); });
        return;
      }
      stallFire();
    }, act.delay);
  }
  function stallFire() {
    if (slowOK || slowHold || S.failed || S.broken) return;
    if (slowBv && S.cur && String(S.cur.bvid || '') !== slowBv) return;
    // M-437：听书里换到下一集时，画面自己换完文档是「暂停」的——这不是卡住，是我们还没催起来。
    // 以前这里会当成卡住、跳到下一首，结果直接从这本书跳走了。所以本书换集只催开声、再给 10 秒，
    // 绝不跳走（催满次数还没起来就停在这里等人点播放，也不替他去别的书）。
    if (pmBook() && (Number(S.pg) || 1) > 1) {
      if ((REAL.playN || 0) < 4) {
        REAL.playAt = 0;                    // 允许立刻催（平时有 1.5 秒间隔）
        realCtl('play');
        REAL.playN = (REAL.playN || 0) + 1;
        REAL.ctlAt = Date.now();
        realWant(false);                              // M-454：催播也算一次「要播」的意图
        rl('stall-book', { n: REAL.playN, pg: S.pg });
        startSlowTimer();                   // 再数 10 秒
        return;
      }
      rl('stall-book-hold', { pg: S.pg });
      toast('这一集没起来，点一下播放试试');
      return;
    }
    // 留一条日志凭据：真机验收时能确认跳走是这条路干的，不是别的路径顺手跳的
    try {
      console.warn('[music] stall-fire ' + slowBv + ' after ' +
        ((slowAt ? (Date.now() - slowAt) : 0) / 1000).toFixed(1) + 's');
    } catch (e) {}
    SND.fire = 'stall:' + slowBv + ' @' + new Date().toTimeString().slice(0, 8);   // M-425：给外面看「最近一次是谁把歌跳走的」
    onLoadSlow();
  }
  /// 证据入账：这一首真的在走（本地音频走来这里）
  function stallNote(t, from) {
    if (slowOK) { midArm(t); return; }               // M-420：开头这关早过了，只把位置喂给中途看护
    if (!(Number(t) > 0.3)) return;
    preJudgeKick();                                  // M-418：这一首真的在走了，顺手预判后面两首
    slowOK = true; slowWhy = from || '';
    S.slowRun = 0;                                   // 真的在走了，连跳计数清零
    stopSlowTimer();
    midArm(t);                                       // M-420：开头过关，进中途看护
  }
  /// 画面报来的位置只认「在涨」：B 站自己恢复上次位置那一下（切歌后晚一步插进来）不算在走
  function stallNotePage(t) {
    midNote(t);                                      // M-420：中途看护吃每一次位置报数
    if (slowOK) return;
    t = Number(t) || 0;
    if (!(t > 0.3)) return;
    if (slowPageLast < 0) { slowPageLast = t; return; }
    if (t > slowPageLast + 0.25) { preJudgeKick(); stallNote(t, 'page'); return; }
    if (t < slowPageLast) slowPageLast = t;          // 被掰回 0 了，重新等它涨
  }
  /// 本地音频（独立窗那条流 + 外挂音轨）现在播到第几秒
  function liveLocal() {
    var p = Number(au.currentTime) || 0;
    if (AQ.active && AQ.el) p = Math.max(p, Number(AQ.el.currentTime) || 0);
    // M-486：取流内核那一路也算「本地在走」（看护靠它才知道没卡住）
    if (FET.on && FET.el) p = Math.max(p, Number(FET.el.currentTime) || 0);
    return p;
  }
  /// 用户自己动了一下（拖进度 / 换集 / 重新搜索 / 切页面）：这一轮从现在重新数
  function stallUser(reason) {
    midUser();                                       // M-420：用户动了，中途看护也重新数
    if (slowOK || !slowT) return;                    // 没在数就别凭空起一个窗口
    stopSlowTimer(); slowPageLast = -1;
    startSlowTimer();
  }
  /// 用户自己按了暂停：收手等他（绝不跳），再按播放才重新数
  function stallHoldOn() { if (slowOK) return; slowHold = true; stopSlowTimer(); }
  function stallHoldOff() { if (!slowHold) return; slowHold = false; if (!slowOK) startSlowTimer(); }
  // 10 秒没动静：说一句人话就换下一首。连跳 3 首还起不来就停手，别无限跳
  function onLoadSlow() {
    if (slowOK || S.failed) return;
    if (S.broken) { stopSlowTimer(); return; }   // 播放器根本不在（M-252）：别把歌一首首跳掉
    stopSlowTimer();
    var it = S.items[S.idx] || {};
    var name = it.alias || (S.cur && S.cur.title) || '这首';
    S.slowRun = (S.slowRun || 0) + 1;
    try { au.pause(); } catch (e) {}
    try { au.removeAttribute('src'); au.load(); } catch (e) {}   // 别让播放键放出刚才那首
    el('playBtn').innerHTML = PLAY_SVG;
    buffering(false);
    if (S.slowRun >= 3) {
      S.failed = true;
      showWarn('retry', S.idx, '连着 ' + S.slowRun + ' 首都定住了、一直没动静，先停这儿，网络或 B 站那边好了点「重试」', '重试');
      return;
    }
    showWarn('slow', S.idx, '「' + name + '」10 秒都没动静，已跳到下一首', '');
    var n = nextIndex();
    if (n < 0) { showWarn('dead', S.idx, '没有下一首了，先停这儿', ''); return; }
    cutSong(n, { auto: true, keepWarn: true, why: 'slow' });      // 提示条留着，播出声音再收掉
  }
  // ---------------------------------------------------------------- M-420 播到一半卡住
  //
  // M-416 只管「点下去十秒还没出声」；这一条管「已经在播、播着播着自己卡死了」——有的页面播到
  // 中途网络断了、B 站那边掉了，播放条仍显示在播、进度却一动不动，人以为还在放。
  //
  // 判据只看**我们自己的播放条**：条子在播就判，暂停就不判（用户自己按了暂停，等他）。
  // 位置连着 15 秒没往前走（涨 ≥0.25 秒才算动）就跳下一首，并打
  // `[music] stall-mid <bvid> after Ns` 当日志凭据；连跳 3 首还不行就停手说一句人话。
  // 不轮询：位置报来一次就把计时重排一次，到点只读一次真实位置（真页面读一次状态）。
  // 开头那 10 秒（M-416）原样保留：**先拿到「真的在走」的证据，才进这条中途看护**。
  var MID_MS = 15000;
  var midT = 0;            // 看护计时器
  var midBv = '';          // 盯的是哪一首
  var midPos = -1;         // 上次确认到的位置（-1 = 还不知道）
  var midAt = 0;           // 这一轮从哪一刻开始数
  var midArmAt = 0;        // 这一轮是什么时候开始看护的（判「稳了就把连跳计数清零」）
  var midArmed = false;    // 开头那十秒过关了，才进中途看护
  var midRun = 0;          // 连跳计数（3 首就停手）
  var midMiss = 0;         // 连着几次读不到真实位置（读不到不算卡住，攒 3 次才当卡住）
  var midRound = 0;        // M-429：这一轮已经数过几轮 15 秒（0=第一轮；页面还在缓冲时给到第二轮）
  var midRs = -1;          // M-429：上一次读到的页面 readyState（写日志用，分清「缓冲慢」和「真死」）
  // 只读探针：真机验收时看中途看护在不在数（不改任何状态）
  try {
    window.daliMidState = function () {
      return {
        armed: midArmed, bv: midBv, pos: midPos, run: midRun, miss: midMiss,
        waited: midAt ? (Date.now() - midAt) : 0, playing: barPlaying()
      };
    };
  } catch (e) {}
  function midStop() { if (midT) { clearTimeout(midT); midT = 0; } }
  /// 换歌：中途看护整条作废，等这一首真的走起来再重新挂
  function midNew() {
    midStop();
    midArmed = false; midBv = ''; midPos = -1; midAt = 0; midArmAt = 0; midMiss = 0;
    midRound = 0; midRs = -1;
  }
  /// 我们自己的播放条现在是不是「在播」（paintPlaying 画的那个状态，唯一判据）
  function barPlaying() {
    return !document.body.classList.contains('paused');
  }
  function midSchedule() {
    midStop();
    if (!midArmed) return;
    midT = setTimeout(midCheck, MID_MS);
  }
  /// 拿到「真的在走」的证据（stallNote 那里）才正式开表
  function midArm(t) {
    if (midArmed) return;
    if (S.failed || S.broken) return;
    var bv = String((S.cur && S.cur.bvid) || '');
    if (!bv) return;
    midArmed = true; midBv = bv; midPos = -1; midAt = Date.now(); midArmAt = midAt; midMiss = 0;
    midRound = 0; midRs = -1;
    midNote(t);
  }
  /// 位置往前走了：重排计时（这就是「不轮询」的全部）
  function midNote(t) {
    if (!midArmed) return;
    t = Number(t) || 0;
    if (!(t > 0)) return;
    if (midBv && S.cur && String(S.cur.bvid || '') !== midBv) { midNew(); return; }
    if (midPos < 0) { midPos = t; midAt = Date.now(); midMiss = 0; midRound = 0; midSchedule(); return; }
    if (t < midPos - 2) { midPos = t; midAt = Date.now(); midMiss = 0; midRound = 0; midSchedule(); return; }   // 用户往回拖
    if (t < midPos + 0.25) return;                                // 没往前走：不重排，等它到点
    midPos = t; midAt = Date.now(); midMiss = 0; midRound = 0;
    // 稳稳走了 60 秒：把「连跳 3 首」的计数清零，别让上午的一次卡住影响晚上
    if (midRun && Date.now() - midArmAt > 60000) midRun = 0;
    midSchedule();
  }
  /// 用户自己拖了进度 / 换了集：从现在重新数
  function midUser() {
    if (!midArmed) return;
    midPos = -1; midAt = Date.now(); midMiss = 0; midRound = 0;
    midSchedule();
  }
  function midCheck() {
    midT = 0;
    if (!midArmed) return;
    if (S.failed || S.broken) { midNew(); return; }
    if (midBv && S.cur && String(S.cur.bvid || '') !== midBv) { midNew(); return; }
    if (!barPlaying()) { midSchedule(); return; }                 // 播放条在暂停：不判，等它继续
    var mine = (midPos < 0) ? 0 : midPos;
    var local = liveLocal();
    if (local > mine + 0.25) { midNote(local); return; }
    if (realOn()) {
      // 到点只读一次真实位置，不做轮询
      realApi('music_real_state', { webview: 'main' }).then(function (r) {
        var st = r && r.state;
        if (!midArmed) return;
        if (midBv && S.cur && String(S.cur.bvid || '') !== midBv) return;
        midRs = (st && st.ok) ? (Number(st.rs) || 0) : -1;
        if (st && st.ok && Number(st.t) > mine + 0.25) { midNote(Number(st.t)); return; }
        // M-429：到点页面自己还报 rs<2，说明它还在缓冲、不是真死了——再给一轮 15 秒（总共最多 30 秒）。
        // 只在这一刻多判一次、不轮询；真死的那种页面自己不会好，第二轮照样抓得到。
        if (midRs >= 0 && midRs < 2 && midRound === 0) {
          midRound = 1;
          try { console.warn('[music] stall-mid ' + midBv + ' rs=' + midRs + ' 还在缓冲，再给 15 秒'); } catch (e) {}
          midSchedule();
          return;
        }
        midFire(midRs);
      }).catch(function () {
        // 读不到不算卡住：攒够 3 次（约 45 秒都问不出位置）才当它真死了
        midMiss++;
        if (midMiss >= 3) { midFire(midRs); return; }
        midSchedule();
      });
      return;
    }
    midFire();
  }
  function midFire(rs) {
    if (!midArmed) return;
    midStop();
    midArmed = false;
    var secs = ((midAt ? (Date.now() - midAt) : 0) / 1000).toFixed(1);
    var rsNow = (rs === undefined || rs === null) ? midRs : rs;
    try {
      console.warn('[music] stall-mid ' + midBv + ' rs=' + rsNow + ' after ' + secs + 's');
    } catch (e) {}
    SND.fire = 'mid:' + midBv + ' rs=' + rsNow + ' @' + new Date().toTimeString().slice(0, 8);     // M-425：观测出口
    midRun = (midRun || 0) + 1;
    var it = S.items[S.idx] || {};
    var name = it.alias || (S.cur && S.cur.title) || '这首';
    if (midRun >= 3) {
      S.failed = true;
      // 停手就是真停：把这一首停住，别让条子还写着「在播」其实是死的
      try { if (realOn()) realCtl('pause'); } catch (e) {}
      try { au.pause(); } catch (e) {}
      paintPlaying(false);
      showWarn('retry', S.idx, '连着 ' + midRun + ' 首都播到一半卡住，先停这儿，网络或 B 站那边好了点「重试」', '重试');
      return;
    }
    showWarn('slow', S.idx, '「' + name + '」播到一半卡住了（' + (midRound ? '30' : '15') + ' 秒没往前走），已跳到下一首', '');
    var n = nextIndex();
    if (n < 0) { showWarn('dead', S.idx, '没有下一首了，先停这儿', ''); return; }
    cutSong(n, { auto: true, keepWarn: true, why: 'mid' });        // 提示条留着，播出声音再收掉
  }
  // #endregion stall看护
  // 「接下来播哪首」只排一次并记在 S.plan 里：预取和真正切歌读同一份计划，
  // 随机模式下才不会预取 A、实际播 B。
  // 随机播放：一次洗出整轮队列，之后严格按队列走。
  // 种子在本次运行里固定（S.seed），每轮用「种子 + 轮次」洗一次，同一轮顺序稳定、可复现；
  // 整轮换完才洗下一轮，轮内每首只出现一次。
  S.seed = (Math.random() * 2147483647) | 0;
  function rndOf(round) {                              // mulberry32：种子 + 轮次 -> 可复现的随机流
    var t = (S.seed ^ Math.imul(round + 1, 0x9E3779B9)) >>> 0;
    return function () {
      t = (t + 0x6D2B79F5) >>> 0;
      var x = Math.imul(t ^ (t >>> 15), t | 1);
      x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
      return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
    };
  }
  function cycleOrder(round, skip) {                   // 一整轮的下标顺序（洗牌，只动副本）
    var a = [], i;
    for (i = 0; i < S.items.length; i++) if (i !== skip) a.push(i);
    var rnd = rndOf(round);
    for (i = a.length - 1; i > 0; i--) {
      var j = Math.floor(rnd() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    // 新一轮第一首别紧接着又放刚放完的那首；顺序也别和上一轮一模一样
    if (a.length > 1 && a[0] === S.idx) { var x1 = a[0]; a[0] = a[1]; a[1] = x1; }
    var key = a.join(',');
    if (a.length > 2 && key === S.cycKey) { var x2 = a[0]; a[0] = a[a.length - 1]; a[a.length - 1] = x2; }
    S.cycKey = key;
    return a;
  }
  function fillCycle() {                               // 队列见底：补一整轮进来
    if (!S.items.length) return;
    var skip = (S.plan.length || S.hist.length) ? -1 : S.idx;   // 第一轮跳过正在放的这首
    var ord = cycleOrder(S.cyc++, skip);
    if (!ord.length) ord = [S.idx];                    // 列表只有一首：还是它
    for (var i = 0; i < ord.length; i++) S.plan.push(ord[i]);
  }
  function pickNext(from) {                            // 列表循环：顺着一首一首来
    if (!S.items.length) return -1;
    var n = from + 1;
    return n >= S.items.length ? 0 : n;
  }
  function planPeek(k) {                               // 第 k 个（从 1 起）接下来要播的下标
    if (!S.items.length) return -1;
    if (S.shuffle) {
      while (S.plan.length < k) fillCycle();
      return S.plan[k - 1];
    }
    while (S.plan.length < k) {
      var from = S.plan.length ? S.plan[S.plan.length - 1] : S.idx;
      S.plan.push(pickNext(from));
    }
    return S.plan[k - 1];
  }
  /* M-418：为什么放不了 → 给用户看的一句话 / 一枚徽标文字。
     判定只在核心里做一次（song_refresh 写库 reason），前端只查表，绝不自己再判一遍。 */
  var DEAD_TEXT = { gone: '已失效', upower: '充电专属', login: '需登录', vip: '大会员专属', preview: '预告', notfound: '未找到' };
  var DEAD_WHY = {
    gone: '这首歌在 B 站已经没了',
    upower: '这首是充电专属，UP 主没公开',
    login: '这首要登录才能看',
    vip: '这是大会员专属内容，没会员只能看一小段',
    preview: '这首还是预告片',
    // M-441：导入时在 B 站就没搜到，压根没有视频
    notfound: '导入时在 B 站没搜到这首，给它重新搜一条替上'
  };
  function deadText(reason) { return DEAD_TEXT[reason] || DEAD_TEXT.gone; }
  function deadWhy(reason) { return DEAD_WHY[reason] || DEAD_WHY.gone; }
  /* M-418：标了「不能正常播」的歌不进播放队列——上一首/下一首、连播、随机、列表从头播、
     续播恢复、跨歌单都不碰它，连 10 秒兜底都不该轮到它（否则又是白等 10 秒）。
     判定只看 dead / reason 这两个字段（内核判好写库），筛选只写在下面这一处。 */
  function playableIdx(i) {
    if (!(i >= 0) || i >= S.items.length) return false;
    var it = S.items[i];
    if (!it) return false;
    return !it.dead && !it.reason;                    // 两个标记任一为真就跳过（reason 是 M-418 新加的）
  }
  // 从 from 往后再绕一圈，找第一首能播的；整张列表都被标了就回 -1
  function nextPlayable(from) {
    var n = S.items.length;
    if (!n) return -1;
    for (var k = 1; k <= n; k++) {
      var i = (((from + k) % n) + n) % n;
      if (playableIdx(i)) return i;
    }
    return -1;
  }
  function prevPlayable(from) {
    var n = S.items.length;
    if (!n) return -1;
    for (var k = 1; k <= n; k++) {
      var i = (((from - k) % n) + n) % n;
      if (playableIdx(i)) return i;
    }
    return -1;
  }
  function nextIndex() {
    if (!S.items.length) return -1;
    if (S.shuffle) {
      var guard = S.items.length * 2 + 4;             // 队列里全是标掉的那几首时别空转
      while (guard-- > 0) {
        if (S.fwd.length) {
          var b = S.fwd.pop();
          if (playableIdx(b)) return b;
          continue;
        }
        if (!S.plan.length) fillCycle();
        if (!S.plan.length) return -1;
        var n = S.plan.shift();
        if (n === undefined || n === null || n < 0) return -1;
        if (playableIdx(n)) return n;
      }
      return -1;
    }
    return nextPlayable(S.idx);                       // 列表循环：跳过标了的，不占播放位置
  }
  // ---------------------------------------------------------------- 预取
  // 当前这首放得顺的时候，后台把接下来两首拉进本地缓存，切过去就不用等。
  // 当前歌一开始缓冲就让路（abort），预取失败一律静默。
  var LS_PREFETCH = 'dali:music-prefetch';
  var pf = { done: {}, fail: {}, info: {}, cur: '', ac: null, timer: 0, lastTry: 0, hinted: false };
  // M-560：预取出厂默认关（以前默认开）。
  function prefetchOn() { try { return localStorage.getItem(LS_PREFETCH) === '1'; } catch (e) { return false; } }
  function pfStop() {
    if (pf.ac) { try { pf.ac.abort(); } catch (e) {} }
    pf.ac = null; pf.cur = '';
    if (pf.timer) { clearTimeout(pf.timer); pf.timer = 0; }
  }
  function pfReset() { pfStop(); pf.done = {}; pf.fail = {}; }
  function pfAllowed() {
    if (!prefetchOn() || !S.played) return false;
    // M-58：不留完整缓存时，预取就没有意义了——把整首从头拉一遍却无处可存，只是白占带宽。
    // M-505：这种「开关开着却什么都不发生」的情况要跟人说一声，只提示一次，别每首弹。
    if (!S.cacheFull) {
      if (!pf.hinted) {
        pf.hinted = true;
        toast('预取要打开「允许完整缓存」才会存到本机，在音乐设置里打开');
      }
      return false;
    }
    // M-497：缓存与预取只服务听歌模式（不加载 B 站网页那一档）；看画面模式由页面自己缓冲。
    if (!fetMode()) return false;
    if (au.paused || !S.items.length) return false;
    if (au.readyState < 3) return false;                // 当前这首还没缓够，先顾它
    if (pbarEl && pbarEl.classList.contains('is-loading')) return false;
    return true;
  }
  function pfWant() {
    var out = [];
    for (var k = 1; k <= 2; k++) {
      var i = planPeek(k);
      if (i < 0 || i >= S.items.length) continue;
      var it = S.items[i];
      if (!it || !it.bvid || pf.done[it.bvid] || it.bvid === pf.cur) continue;
      if (Date.now() - (pf.fail[it.bvid] || 0) < 30000) continue;   // 刚失败过，歇一会儿再试
      out.push(it);
    }
    return out;
  }
  var LS_CACHE_FULL = 'dali:music-cache-full';
  // 设置窗口改了「允许完整缓存」：两个页面同源，靠 localStorage 的 storage 事件即时同步。
  function refreshCacheMode() {
    return api('music_prefs_get').then(function (p) {
      var on = !!(p && p.cacheFull);
      if (on !== S.cacheFull) {
        S.cacheFull = on;
        if (!on) pfReset(); else pfTick();
      }
      try { localStorage.setItem(LS_CACHE_FULL, on ? '1' : '0'); } catch (e) {}
      return on;
    }).catch(function () { return S.cacheFull; });
  }
  window.addEventListener('storage', function (e) {
    if (e.key !== LS_CACHE_FULL) return;
    S.cacheFull = e.newValue === '1';
    if (!S.cacheFull) pfReset(); else pfTick();
  });
  function pfTick() {
    if (pf.cur || !pfAllowed()) return;
    pf.lastTry = Date.now();
    var want = pfWant();
    if (!want.length) return;
    var it = want[0];
    pf.cur = it.bvid;
    api('music_song', { bvid: it.bvid }).then(function (d) {
      if (d && d.invalid) { pf.done[it.bvid] = 1; return; }      // 失效的直接记账，别再反复问
      if (!d || !d.url) throw new Error('no url');
      pf.info[it.bvid] = { d: d, ts: Date.now() };               // 顺手记住地址，切过去不用再取一次
      for (var bk in pf.info) {                                  // 地址有时效，太老的别留着占内存
        if (Date.now() - pf.info[bk].ts > 5 * 60 * 1000) delete pf.info[bk];
      }
      if (pf.cur !== it.bvid || !pfAllowed()) { pf.cur = ''; return; }
      // M-497：听歌模式下真把这两首存到本地（原来只把地址问好、并不落盘，见 M-58 的旧说明）。
      // 看画面模式由 B 站页面自己缓冲，预取不参与（pfAllowed 已挡掉），所以这里只可能是听歌模式。
      return api('music_cache_warm', { bvid: it.bvid, url: d.url }).then(function () {
        pf.done[it.bvid] = 1;
      }, function () {
        pf.done[it.bvid] = 1;                         // 没存成也别反复试，切过去照样能播
      });
    }).catch(function () {                            // 预取失败当没发生：不弹错、不影响播放，过会儿再试
      pf.fail[it.bvid] = Date.now();
    }).then(function () {
      if (pf.cur === it.bvid) pf.cur = '';
      if (pf.ac) { try { pf.ac.abort(); } catch (e) {} pf.ac = null; }
      if (pf.timer) clearTimeout(pf.timer);
      pf.timer = setTimeout(pfTick, 1200);             // 一首一首来，别同时抢带宽
    });
  }
  function pfYield() {                                 // 当前歌要带宽了，预取先让路
    if (!pf.cur && !pf.ac) return;
    if (pf.ac) { try { pf.ac.abort(); } catch (e) {} pf.ac = null; }
    pf.cur = '';
  }
  function setPrefetch(on, quiet) {
    try { localStorage.setItem(LS_PREFETCH, on ? '1' : '0'); } catch (e) {}
    if (!on) pfReset();
    else pfTick();
    if (!quiet) toast(on ? '预取已开启' : '预取已关闭');
  }
  /// M-403：听书（多 P 的书）这一集放完要接着放下一集，不能跳去队列里别的视频。
  /// 判据：这本书确实分了 P，且当前这集不是最后一集；换集走既有那条口子（cutSong 带 p），
  /// 播放条上的「第 N P」也跟着 S.pg 自己变。单曲循环不插手（行为保持原样）。
  /// 返回 true 表示「这次前进我自己接了」，调用处就别再 nextTrack。
  /// M-450：残缺集（B 站只给了前一段音频）走完能播的那段，就算这一集听完了，照常前进；
  /// 只在同一本书内进下一集，绝不跳别的书/别的视频。B 站页面自己往后翻集仍由 realApply 那套掰回来。
  function abNextPart(auto) {
    if (S.idx < 0 || S.mode === 2) return false;
    var it = S.items[S.idx];
    if (!it || !it.bvid) return false;
    var ps = abPartsOf(it.bvid);
    if (!ps || ps.length < 2) {
      // 分P 表还没到（从听书页刚点开就播完，很少见）：先要表，回来再决定，
      // 这一步先认下来，别在这个空档里去跳别的视频
      if (S.view !== 'listen') return false;
      api('music_parts', { bvid: it.bvid }).then(function (d) {
        var list = (d && d.ok !== false && d.parts) || [];
        abPartsCache[it.bvid] = list.length ? list : null;
        if (list.length > 1 && S.idx >= 0 && S.items[S.idx] && S.items[S.idx].bvid === it.bvid) {
          if (!abNextPart(true)) nextTrack(true);
        } else {
          nextTrack(true);
        }
      }).catch(function () { nextTrack(true); });
      return true;
    }
    var cur = Number(S.pg) || 1;
    if (cur >= ps.length) return false;            // 最后一集：交回老逻辑（下一首／停）
    var np = cur + 1;
    // M-450：上一集 B 站只给了前一段音频，能播的那段就是它的全部——接着放下一集时说明一句，
    // 别让人以为是自己点错了、或者少听了一大截。
    if (REAL.trunc && REAL.truncDur > 0) {
      toast('上一集 B 站只给了前 ' + fmt(REAL.truncDur) + '，已经接着放下一集');
    }
    S.abPartName = (ps[np - 1] && ps[np - 1].part) || ('P' + np);
    S.abJumpTo = 0;
    cutSong(S.idx, { p: np, why: 'auto' });
    return true;
  }
  /* M-436：听书播放里某一集「播不出来」（B 站回失效/不可见）——本书内跳过，接着下一集。
     连跳满一整本的集数就停手（别在整本书都播不了的时候绕圈），交回原来的失效处理。 */
  var BOOK_MISS = 0;
  function pmBookSkipDead(it) {
    var ps = abPartsOf(it && it.bvid);
    var cur = Number(S.pg) || 1;
    if (!ps || ps.length <= 1) return false;
    BOOK_MISS++;
    if (BOOK_MISS >= ps.length) { BOOK_MISS = 0; return false; }
    return abNextPart(true) === true;
  }
  /// M-436：这本书听完了（最后一集 / 只有一集）——停在这一集末尾：不出声、条子不动、
  /// 不循环回第一集、也不跳去队列里别的书，只说一句话
  function bookStop() {
    try { au.pause(); } catch (e) {}
    el('playBtn').innerHTML = PLAY_SVG;
    paintPlaying(false);
    // M-450b：说好「条子不动」——最后一集播完，条子留在这一集的末尾，不许跳回 0:00。
    // 页面接着还会报「放完了」的 0 秒/0 位置，realApply 那边按 bookEnded 顶住。
    REAL.bookEnded = true;
    realWantClear();                                  // M-454：说好停在这儿，别再补发
    toast('这本书最后一集听完了');
  }
  function nextTrack(auto) {
    // M-435：试听那首刚自己放完的两秒里，任何自动跳歌都压掉（条子要停在它身上，
    // 用户上次点的歌不许被「放完了」顺手顶掉）
    if (auto && tmpEnded && Date.now() - tmpEnded < 2000) return;
    if (TMPQ.on) { if (auto) return; tmpExit(); }       // M-435：自动的不许打断试听，用户点下一首才走
    if (!S.items.length) return;
    // M-436：听书播放——「下一首」= 这本书的下一集；最后一集就停住，绝不跳到别的书。
    // 分集表还没拿到时交给 abNextPart 去要（回来它自己决定，拿不到就停）。
    if (pmBook()) {
      var bit = S.items[S.idx] || {};
      var bps = abPartsOf(bit.bvid);
      var bcur = Number(S.pg) || 1;
      if (!bps) { if (abNextPart(auto === true)) return; }
      else if (bps.length > bcur && abNextPart(auto === true)) return;
      if (auto) { bookStop(); return; }
      toast(bcur > 1 ? '已经是这本书最后一集了' : '这本书只有这一集，没有下一集了');
      return;
    }
    if (S.mode === 0 && auto && S.idx >= S.items.length - 1) {
      au.pause(); embedPause();
      // M-322：放完最后一首要把条子收干净——原来只 pause，界面停在「暂停图标 + 满格条 + 一点提示都没有」，
      // 看着像卡死在「假结尾」。这里把图标、进度复位，再说一句，人知道是放完了不是坏了。
      el('playBtn').innerHTML = PLAY_SVG;
      if (el('pfill')) el('pfill').style.width = '0%';
      if (el('cur')) el('cur').textContent = fmt(0);
      toast('这一轮放完了');
      return;
    }
    var n = nextIndex();
    if (n < 0) return;
    cutSong(n, auto ? { auto: true, why: 'auto' } : { adv: true, why: 'next' });
  }
  // 轮到失效的稿件：不停在原地等用户手点，直接跳下一首并说一句。
  // 连跳几首时只更新同一条提示（同一根细条），不叠着弹、不刷屏；跳满一整圈就停下说话。
  function skipInvalid(i, force) {
    var it = S.items[i] || {};
    var name = it.alias || it.title || '这首';
    var tag = deadText(it.reason);            // M-418：按原因说话，不再一律喊「已失效」
    stopSlowTimer();
    S.failed = true;
    S.resumeAt = 0;
    lastPos = 0; lastMoveAt = 0;
    try { au.pause(); } catch (e) {}
    try { au.removeAttribute('src'); au.load(); } catch (e) {}   // 别让播放键放出上一首
    el('playBtn').innerHTML = PLAY_SVG;
    // 单曲循环：不替用户跳走。停下来讲清楚，想跳自己点按钮
    if (!force && S.mode === 2) {
      showWarn('invalid', i, '「' + name + '」' + tag + '，单曲循环不往下跳', '跳过这首');
      return;
    }
    S.invRun = (S.invRun || 0) + 1;
    var total = Math.max(1, S.items.length);
    if (S.invRun >= total) {
      showWarn('dead', i, '这些歌都' + tag + '，' + total + ' 首全都放不了，先停这儿', '');
      return;
    }
    var n = nextIndex();
    if (n < 0) { showWarn('dead', i, '这些歌都' + tag + '，先停这儿', ''); return; }
    showWarn('skip', i, '「' + name + '」' + tag + '，已跳到下一首', '');
    cutSong(n, { auto: true, keepWarn: true, why: 'invalid' });      // 提示条留着，播出新歌再收
  }

  /* M-413 / M-418：这首放不了（稿件没了 / 充电专属 / 要登录 / 只给试看）。
     停下来讲清楚，歌名和行都留着：条子上写清原因 +「重新搜索」，列表行右边也常显一枚「重新搜索」。
     reason 由内核 song_refresh 判好，前端只拿来决定文字，不自己判。 */
  function markDead(it, i, reason) {
    it = it || {};
    var why = reason || it.reason || 'gone';
    it.dead = true;
    it.reason = why;
    var inLib = S.lib && S.lib.songs
      ? S.lib.songs.filter(function (x) { return x.bvid === it.bvid; })[0] : null;
    if (inLib) { inLib.dead = true; inLib.reason = why; }
    stopSlowTimer();
    S.failed = true; S.played = false;
    try { au.pause(); } catch (e) {}
    try { au.removeAttribute('src'); au.load(); } catch (e) {}
    el('playBtn').innerHTML = PLAY_SVG;
    el('cur').textContent = '0:00';
    el('dur').textContent = '--:--';
    showWarn('gone', i, deadWhy(why) + '，重新搜一条替上', '重新搜索');
    if (rowsShown()) renderTable();
    deadPlan(it, i);                    // M-414：把「停多久、接下来怎么办」交给注册表
  }
  /* M-414：停在失效歌上的判断口——一张注册表。默认只注册一条「停 3 秒自动跳下一首」；
     以后别的判断页要接进来，就往里 addDeadHook 一个自己的函数。
     hook(it, i, ctx) 的返回：
       数字         = 等这么多毫秒后跳（0 = 立刻跳，负数当不跳）
       true/'jump'  = 用默认的 3 秒跳
       false/'stay' = 不跳，停在这儿
       { jump, delay } = 自己定
       其它（含抛错） = 没意见，交给下一条 hook（抛错绝不影响播放）
     所有 hook 都没意见 = 默认 3 秒跳。 */
  var DEAD_HOOKS = [];
  function addDeadHook(fn) {
    if (typeof fn === 'function') DEAD_HOOKS.push(fn);
    return DEAD_HOOKS.length;
  }
  try { window.addDeadHook = addDeadHook; } catch (e) {}
  addDeadHook(function () { return 3000; });
  var deadTimer = 0;
  function deadCancel() {
    if (deadTimer) { clearTimeout(deadTimer); deadTimer = 0; }
  }
  function deadPlan(it, i) {
    deadCancel();
    var act = { jump: true, delay: 3000 };
    var view0 = S.view;
    for (var k = 0; k < DEAD_HOOKS.length; k++) {
      var r = null;
      try {
        r = DEAD_HOOKS[k](it, i, { bvid: it && it.bvid, idx: i, total: S.items.length, at: Date.now() });
      } catch (e) { r = null; }
      if (r === null || r === undefined) continue;
      if (typeof r === 'number') {
        act = isFinite(r) ? { jump: r >= 0, delay: Math.max(0, r) } : { jump: true, delay: 3000 };
        break;
      }
      if (r === true || r === 'jump') { act = { jump: true, delay: 3000 }; break; }
      if (r === false || r === 'stay') { act = { jump: false, delay: 0 }; break; }
      if (typeof r === 'object') {
        var dly = Number(r.delay);
        act = { jump: r.jump !== false, delay: Math.max(0, isFinite(dly) ? dly : 3000) };
        break;
      }
    }
    if (!act.jump) return;
    var bv = it && it.bvid;
    deadTimer = setTimeout(function () {
      deadTimer = 0;
      // 这 3 秒里走了（换歌 / 点了别的行 / 换了页面或歌单 / 点了重新搜索）就什么都不做
      if (!S.cur || S.cur.bvid !== bv || S.idx !== i) return;
      if (S.view !== view0) return;
      if (i >= S.items.length - 1) {
        // 最后一首：停住并明说，绝不绕回第一首
        showWarn('gone', i, '最后这一首也失效了，先停这儿，想听别的再点一首', '重新搜索');
        return;
      }
      S.invRun = 0;
      // M-418：下一个能播的（跳过同样标了的那些），而不是天真地 i+1
      var nx = nextPlayable(i);
      if (nx < 0) {
        showWarn('gone', i, '这张列表都放不了，先停这儿，想听别的再点一首', '重新搜索');
        return;
      }
      cutSong(nx, { auto: true, why: 'dead' });           // 自动跳到下一首能播的
    }, act.delay);
  }
  function rowsShown() {
    return S.view === 'pl' || S.view === 'like' || S.view === 'listen'
      || S.view === 'search' || S.view === 'catpl';
  }
  /* M-413：每次切到一首歌，单独拉这一首的信息（标题 / 歌手 / 封面 / 时长 / 播放量）并确认还在不在。
     一次运行里同一首只确认一次：不做批量刷新，也不在放歌时反复打接口。 */
  function refreshSong(it, i) {
    if (!it || !it.bvid) return;
    if (S.fresh[it.bvid]) return;
    S.fresh[it.bvid] = 1;
    api('music_song_refresh', { bvid: it.bvid }).then(function (d) {
      if (!d || !d.ok) return;              // 取不到（网络/风控）：当「暂时取不到」，绝不标
      if (d.dead) { markDead(it, i, d.reason); return; }
      it.dead = false;
      it.reason = '';                       // M-418：重新搜索换源成功后复位，这首歌重新回到播放队列
      if (d.title) it.title = d.title;
      if (d.author) it.author = d.author;
      if (d.cover) it.cover = d.cover;
      if (d.duration) it.duration = d.duration;
      if (d.play) it.play = d.play;
      if (S.idx === i) setNow(it);
      if (rowsShown()) renderTable();
    }).catch(function () {});
  }

  /* M-418：后台预判后面两首（经理定的口径，别改成整张刷）。
     - 只往后看 2 首：一张 100 首的歌单整张刷就是 200 次请求，白花还容易撞限流；
     - 静默：失败不重试、不提示、不打断播放，也绝不动正在放的这一首；
     - 切歌 / 切页 / 手动点，把没跑完的那条链取消——同一时间只有一条预判链；
     - 判出来写进内存和库（落盘由内核 song_refresh 自己写），等真走到那首时已经标好了，
       第一次整张连播也不用白占那一两秒。 */
  var PRE_MAX = 2;
  var PRE = { tok: 0, run: false };
  var PRE_KICK = { idx: -1 };
  /// 换歌 / 切页：整条链作废
  function preJudgeCancel() { PRE.tok += 1; PRE.run = false; }
  /// 这一首开始走了：同一首只起一次（预判完了不再重复问）
  function preJudgeKick() {
    if (S.idx < 0 || !S.items.length) return;
    if (PRE_KICK.idx === S.idx) return;
    PRE_KICK.idx = S.idx;
    var idx0 = S.idx;
    setTimeout(function () {
      if (PRE_KICK.idx === idx0 && S.idx === idx0) preJudgeStart();
    }, 600);
  }
  function preJudgeStart() {
    if (S.idx < 0 || S.idx >= S.items.length) return;
    preJudgeCancel();                                  // 先让旧链作废，再开新的
    var tok = PRE.tok;
    var want = [];
    var i = S.idx, guard = 0;
    while (want.length < PRE_MAX && guard++ < S.items.length) {
      i = nextPlayable(i);
      if (i < 0 || i === S.idx) break;
      var it = S.items[i] || {};
      var bv = it.bvid || '';
      if (bv && !S.fresh[bv] && want.indexOf(bv) < 0) want.push(bv);
    }
    if (!want.length) return;
    PRE.run = true;
    var k = 0;
    function step() {
      if (tok !== PRE.tok || !PRE.run) return;
      if (k >= want.length) { PRE.run = false; return; }
      var bv = want[k++];
      if (S.fresh[bv]) { setTimeout(step, 200); return; }
      S.fresh[bv] = 1;
      api('music_song_refresh', { bvid: bv }).then(function (d) {
        if (tok !== PRE.tok) return;
        if (d && d.ok && d.dead) preJudgeMark(bv, d.reason);
        setTimeout(step, 350);                           // 一首一首来，别连着打
      }).catch(function () {
        if (tok !== PRE.tok) return;
        setTimeout(step, 350);
      });
    }
    setTimeout(step, 200);
  }
  /// 判出来是放不了的：写进内存（库里由 song_refresh 落盘），行在屏幕上就地补样子
  function preJudgeMark(bvid, reason) {
    var why = reason || 'gone';
    var ls = (S.lib.songs || []).filter(function (s) { return s.bvid === bvid; })[0];
    if (ls) { ls.dead = true; ls.reason = why; }
    for (var i = 0; i < S.items.length; i++) {
      var it = S.items[i];
      if (!it || it.bvid !== bvid) continue;
      if (it.dead && it.reason === why) continue;
      it.dead = true; it.reason = why;
      preJudgePaint(i);
    }
  }
  /// 那一行已经在屏幕上：就地补徽标 / 灰封面 / 常显重搜，不整表重画（不打断滚动、hover 和正在放的条子）
  function preJudgePaint(i) {
    if (!rowsShown()) return;
    var box = el('list');
    if (!box) return;
    var row = box.querySelector('.srow[data-i="' + i + '"]');
    var it = S.items[i];
    if (!row || !it) return;
    if (row.classList) row.classList.add('is-dead');
    var img = row.querySelector('.srow-art img');
    if (img) img.src = NOTE_IMG;
    var title = row.querySelector('.srow-title');
    if (title && !title.querySelector('.srow-dead-tag')) {
      var sp = document.createElement('span');
      sp.className = 'srow-dead-tag';
      sp.textContent = deadText(it.reason);
      title.appendChild(sp);
    }
    var when = row.querySelector('.srow-when');
    if (when) when.textContent = '--:--';
    var acts = row.querySelector('.srow-act');
    if (acts && !row.querySelector('.srow-deadbox')) {
      var db = document.createElement('div');
      db.className = 'srow-deadbox';
      db.innerHTML = '<button class="srow-btn srow-rs" type="button" data-act="research" data-b="' +
        esc(it.bvid || '') + '" title="' + esc(deadWhy(it.reason)) + '，重新搜一条替上">重新搜索</button>';
      acts.parentNode.insertBefore(db, acts);
    }
  }

  // 找不到播放器（M-254）：只有一条人话——播放条上的「播不了 + 重试」。
  // 播放键置灰、看门狗停掉，绝不再一首首往下跳，也不会两句提示同时挂着。
  function barBroken(on, why) {
    S.broken = !!on;
    var n = el('barNote');
    // 只有给了文案才铺那条覆盖层；不给就是「静默停手」：停看门狗、置灰播放键，
    // 人话由播放条上那条「播不了 + 重试」的提示说（M-254：同一件事只许出现一句）。
    if (n) { var txt = on ? (why || '') : ''; n.textContent = txt; n.hidden = !txt; }
    var p = el('playBtn');
    if (p) p.disabled = !!on;
    if (on) {
      stopSlowTimer();
      buffering(false);            // 报了「播不了」就别再转圈，两个信号不能同时挂着
      if (p) p.innerHTML = PLAY_SVG;
    }
  }

  // 已缓存区间画成淡底（M-252）：垫在已播段下面，最多 3 段、元素复用不重建。
  // 段与段之间的空档就是「跳到那儿还得等」的地方，深浅色都跟着 --text-4 走。
  var bufEls = [];
  // M-343：真页面和旧嵌入页读不到本地的 `au.buffered`，但它们的已缓冲位置是内核注入脚本
  // 在页面里读出来、随状态一起报回来的（真页面走推送的 `buf`，旧嵌入页走 `music_embed_state`
  // 的 `buffered`）。这里记最近一次拿到的那一段，跟本地这套画法共用一层。
  var extBuf = null;                                 // { end: 秒, dur: 秒 }
  function paintBufSegs(segs, d) {
    var bar = el('pbar');
    if (!bar) return;
    var n = d > 0 && segs && segs.length ? Math.min(3, segs.length) : 0;
    for (var i = 0; i < 3; i++) {
      var e = bufEls[i];
      if (i >= n) { if (e) e.style.display = 'none'; continue; }
      if (!e) {
        e = document.createElement('i');
        e.className = 'pbuf';
        var fill = el('pfill');
        if (fill && fill.parentNode === bar) bar.insertBefore(e, fill); else bar.appendChild(e);
        bufEls.push(e);
      }
      var s = Math.max(0, segs[i][0]) / d;
      var w = Math.min(1, Math.max(0, (segs[i][1] - segs[i][0]) / d));
      e.style.display = 'block';
      e.style.left = (s * 100) + '%';
      e.style.width = (w * 100) + '%';
    }
  }
  function paintBuf() {
    var bar = el('pbar');
    if (!bar) return;
    // M-322：分母用 uiDur（真时长优先）——用浏览器那份估出来的长度，已缓存区间会画到条子外面去
    var d = uiDur();
    if (embedOn()) {                                 // M-343：内嵌那两种模式用内核报回来的那一段
      var segs = extBuf && extBuf.end > 0 && d > 0 ? [[0, Math.min(extBuf.end, d)]] : [];
      paintBufSegs(segs, d);
      return;
    }
    var b = au.buffered;
    var list = [];
    if (d > 0 && b && b.length) {
      for (var i = 0; i < Math.min(3, b.length); i++) list.push([b.start(i), b.end(i)]);
    }
    paintBufSegs(list, d);
  }
  /// 内嵌页报回来的「已缓冲到 end 秒」——记下来并立刻重画（dur 缺省用当前这首歌的时长）
  function noteExtBuf(end, dur) {
    var d = Number(dur) || uiDur();
    var e = Number(end) || 0;
    if (!(d > 0)) return;
    extBuf = e > 0 ? { end: e, dur: d } : null;
    paintBuf();
  }

  // 找不到播放器（M-254）：只走 streamBreak 那条「播不了 + 重试」，这里不再单独出一句。
  // 两句同现正是用户截图里抱怨的东西。

  au.addEventListener('timeupdate', function () {
    if (AQ.active) return;                        // M-302：外挂音轨时进度以画面为准，别让本地流把界面顶回去
    paintBuf();                                   // 缓存淡底跟着走（拖动时也要画，所以放在提前 return 之前）
    el('cur').textContent = fmt(seekView(au.currentTime));
    // M-322：长度不再自己算一遍 `au.duration`（那份估算会把条子提前画满），统一交给 uiDur。
    if (pbarEl && pbarEl.classList.contains('is-drag')) return;
    paintEmbedTime();
    if (Date.now() - pf.lastTry > 3000) pfTick();       // 顺手看看接下来两首备好了没
  });
  // M-322：浏览器那份「估出来的时长」边下边播时会一边下一边往上长，变了就重画一次，
  // 免得条子停在错的长度上等下一次 timeupdate。
  au.addEventListener('durationchange', function () {
    if (AQ.active) return;
    paintEmbedTime();
    paintBuf();
  });
  // 断流重试后回到断掉的位置，别让人从头再听一遍。
  // 只在「这条流确实能跳到那儿」时才跳：刚拿到 metadata 就设 currentTime，浏览器在
  // 还不知道总长时会直接忽略，于是又从头放——所以要等 seekable 报出长度再补一刀。
  function tryResume() {
    if (!S.resumeAt) return;
    try {
      var sk = au.seekable;
      if (!sk || !sk.length) return;
      var end = sk.end(sk.length - 1);
      if (S.resumeAt > end + 0.5) return;      // 还不够长，等下一个事件再试
      au.currentTime = S.resumeAt;
      S.resumeAt = 0;
    } catch (e) {}
  }
  au.addEventListener('loadedmetadata', function () {
    if (AQ.active) return;                        // M-302：时长也以画面报上来的为准
    // M-322：别把 au.duration 直接写到底栏——边下边播时它是估算值（只有真时长的一半左右），
    // 底栏时长与进度条统一走 uiDur，真时长优先。
    paintEmbedTime();
    tryResume();
  });
  au.addEventListener('loadeddata', tryResume);
  au.addEventListener('canplay', tryResume);
  au.addEventListener('canplay', function () { if (S.broken) barBroken(false); });
  // M-343：点进度条时还跳不动的那些，等浏览器报出可跳区间再补一刀（挂事件，不轮询）
  ['progress', 'canplay', 'loadedmetadata', 'durationchange', 'seeked'].forEach(function (k) {
    au.addEventListener(k, flushSeekPend);
  });
  au.addEventListener('play', function () {
    if (AQ.active) return;                             // M-302：外挂音轨的启停由画面那边说了算
    // M-342：真页面模式下播放态**只认真页面报上来的**（realApply → paintPlaying）。
    // 切歌时隐藏的 au 会跟着换源、起停，它那一下会把播放键画成 ▶，看起来像「点了歌却暂停」。
    if (realOn()) return;
    if (S.broken) barBroken(false);
    // M-424：这里原来那句 `if (!embedOn()) embedPlay();` 是空操作（!embedOn() 时 embeded() 必为假），
    // 已按「不留裸开声调用」删掉；改成事后自检——它一开声，若别处还在响就顶掉别处。
    sndCheck('au-play');
    document.body.classList.remove('paused');
    document.querySelectorAll('.srow.is-playing').forEach(function (r) { r.classList.remove('is-paused'); });
    el('playBtn').innerHTML = PAUSE_SVG; if (!S.played) startSlowTimer();
  });
  au.addEventListener('pause', function () {
    if (AQ.active) return;                             // M-302：同上，别让隐藏播放页的暂停把播放键画成 ▶
    if (realOn()) return;                              // M-342：同上——真页面的暂停才会画成 ▶
    if (!embedOn()) embedPause();
    document.body.classList.add('paused');
    document.querySelectorAll('.srow.is-playing').forEach(function (r) { r.classList.add('is-paused'); });
    el('playBtn').innerHTML = PLAY_SVG; buffering(false); unwatchStall();
    // M-416：不能在这里一刀 stopSlowTimer——切歌时我们自己那次 au.pause 就在这个点之后到，
    // 一刀停下去等于把「10 秒没动静就跳」自己杀掉了。只有「真的在放过声音之后才停」才当用户暂停。
    if (S.played) stallHoldOn();
  });
  // 缓冲/跳转等待时，进度条上跑一条虚线，让人看得出来在加载，而不是卡死
  au.addEventListener('waiting', function () { if (AQ.active) return; buffering(true); watchStall(); pfYield(); });
  au.addEventListener('stalled', function () { if (AQ.active) return; buffering(true); watchStall(); pfYield(); });
  au.addEventListener('playing', function () {
    if (AQ.active) { buffering(false); S.played = true; return; }   // M-302：隐藏页出声只算「有声音了」，其余归画面
    buffering(false);
    S.played = true;
    // M-426：本地取流那条缓存（整首存盘）不再用于播放，这里原来「出声就顺手存整首」
    // 一并停用——播放不再取流，缓存只剩试听那一处按需拉流，盘上缓存留给老数据读取。
    S.invRun = 0;                                      // 真的放出声音了，失效连跳计数清零
    S.slowRun = 0;                                     // 出声了，加载超时计数也清零
    stopSlowTimer();
    pfTick();                                          // 播顺了就顺手准备接下来两首
    noteProgress();
    unwatchStall();
    // 播起来了 = 重试/跳过/超时跳歌成功。说明一下再收掉：刚弹出来就消失，人根本看不见
    // 超时跳歌（slow）也在这里收：新歌都出声了，还挂着上一首的「加载太慢」就是谎报。
    // 停下等「重试」的那种（retry/dead/redl/invalid）不在名单里，绝不能顺手收掉。
    if (playWarn.mode === 'skip' || playWarn.mode === 'slow') {
      el('playWarnTxt').textContent = '已开始播放下一首';
      var seq = ++warnSeq;
      setTimeout(function () { if (seq === warnSeq) hideWarn(); }, 900);
    }
  });
  au.addEventListener('seeking', function () { if (AQ.active) return; buffering(true); watchStall(6000); pfYield(); });
  au.addEventListener('seeked', function () { if (AQ.active) return; if (!embedOn()) embedSeek(au.currentTime); if (!au.paused) buffering(false); noteProgress(); unwatchStall(); });
  au.addEventListener('timeupdate', function () { if (AQ.active) return; buffering(false); noteProgress(); unwatchStall(); stallNote(au.currentTime, 'local'); midNote(au.currentTime); });
  au.addEventListener('ended', function () {
    if (AQ.active) return;                             // M-302：收尾/下一首由画面那一路判，隐藏页先到就忽略
    if (TMPQ.on) { tmpFinish(); return; }              // M-435：试听那首放完就停在这儿，不跳下一首
    if (S.mode === 2) { au.currentTime = 0; openSound('au', { why: 'loop' }); return; }   // M-424：单曲循环也从闸门起声
    nextTrack(true);
  });
  au.addEventListener('error', function () {
    if (AQ.active) { aqFail('AUDIO_ERROR'); return; }  // M-302：外挂流坏了回内嵌原声，不算「这首播不了」
    streamBreak();
  });

  // 连接断了有时不报 error，只是「卡住不动」：播着播着 waiting/stalled 就再也不来了。
  // 这种情况到点还没进展，也按断流处理，不然界面一点反馈都没有。
  // 倒计时一律从「currentTime 最后一次真的前进」起算；waiting/stalled 只会补闹钟，
  // 绝不把已经跑了一半的倒计时往后推（否则最坏要 2.4+1.2 秒才响）。
  var stallT = 0, stallDue = 0, lastPos = 0, lastMoveAt = 0;
  function noteProgress() {
    var t = au.currentTime || 0;
    if (t > lastPos + 0.02) { lastPos = t; lastMoveAt = Date.now(); }
  }
  function watchStall(grace) {
    if (au.paused || S.failed || !S.played) return;
    var wait = grace || 2400;
    if (!lastMoveAt) lastMoveAt = Date.now();
    var due = lastMoveAt + wait;
    if (stallT && stallDue <= due) return;          // 已有一个更早的闹钟，别再往后挪
    if (stallT) clearTimeout(stallT);
    stallDue = due;
    stallT = setTimeout(function () {
      stallT = 0; stallDue = 0;
      if (au.paused || S.failed) return;
      if ((au.currentTime || 0) > lastPos + 0.02) { noteProgress(); watchStall(grace); return; }  // 还在走，接着盯
      if (au.readyState >= 3) { lastMoveAt = Date.now(); return; }
      streamBreak();
    }, Math.max(0, due - Date.now()));
  }
  function unwatchStall() { if (stallT) clearTimeout(stallT); stallT = 0; stallDue = 0; }

  // 播不了（真 error 或卡死）统一走这里：说一句人话，给一个「重试」，绝不偷偷从头放。
  // M-254：声音已交给 B 站官方播放器，没有备用线路可换——旧那套多次重连+倒计数的逻辑整段撤掉。
  function streamBreak() {
    if (S.failed) return;
    unwatchStall();
    S.failed = true;
    stopSlowTimer();
    au.pause();
    el('playBtn').innerHTML = PLAY_SVG;
    var name = S.cur ? (S.cur.alias || S.cur.title || '这首') : '这首';
    // 断网是最常见的一种：别甩「下载失败」，直接说清楚，并告诉用户重试要做什么
    if (navigator.onLine === false) {
      showWarn('retry', S.idx, '网络断了，「' + name + '」还没缓存到本地，连上网再点重试', '重试');
      return;
    }
    // 「播不了」= 这一首到此为止：停看门狗、播放键置灰（静默，不再铺覆盖层文案）
    barBroken(true, '');
    showWarn('retry', S.idx, '「' + name + '」播不了', '重试');
  }

  el('playWarnGo').onclick = function () {
    var mode = playWarn.mode, i = playWarn.idx;
    if (mode === 'redl') {
      var b = S.items[i] && S.items[i].bvid;
      if (!b) { hideWarn(); return; }
      hideWarn();
      toast('正在重新下载这首歌…');
      api('music_cache_drop', { bvid: b }).then(function () {
        playIndex(i, { retry: 0 });
      }).catch(function (e) { toast(e.message); });
      return;
    }
    if (mode === 'retry') {
      S.slowRun = 0;                                   // 用户自己点了重试，超时连跳计数重来
      playIndex(i, { keepWarn: true });
      return;
    }
    if (mode === 'invalid') { skipInvalid(i, true); return; }   // 单曲循环里用户自己点「跳过这首」
    // M-413：失效的那一首——条子上这枚按钮跟行里、菜单里都是同一个 rsOpen
    if (mode === 'gone') {
      var one = S.items[i] || null;
      var grow = document.querySelector('#list .srow[data-i="' + i + '"]') || el('playWarn');
      hideWarn();
      if (!one) { toast('这一首找不到了'); return; }
      rsOpen(one, grow);
      return;
    }
  };
  el('playWarnClose').onclick = hideWarn;

  // ---------------------------------------------------------------- 底栏控件
  // 进度条上的「正在加载」虚线 + 封面上的转圈：等待数据时亮，播起来就灭
  var pbarEl = el('pbar');
  // M-343：缓冲满 500ms 才把播放键换成小转圈——短抖动不该闪一下又回去（用户口径：仅仅超过 500ms 显示）
  var bufSpinT = 0;
  function buffering(on) {
    if (pbarEl) pbarEl.classList.toggle('is-loading', !!on);
    var sp = el('pSpin');
    if (sp) sp.hidden = !on;                           // M-254：加载只留一个转圈，不写字
    var pb = el('playBtn');
    if (!pb) return;
    if (on) {
      if (!bufSpinT && !pb.classList.contains('is-buf')) {
        bufSpinT = setTimeout(function () { bufSpinT = 0; pb.classList.add('is-buf'); }, 500);
      }
    } else {
      if (bufSpinT) { clearTimeout(bufSpinT); bufSpinT = 0; }
      pb.classList.remove('is-buf');
    }
  }
  /// 浏览器是否认为当前这首可以跳：seekingable 为空或只有 0 点时拖了就会回 0:00
  function canSeek() {
    // M-340：真页面模式下可跳——目标就是页面里那个 `<video>`（有画面就能跳）
    // M-343：这里必须 realOn()（内嵌 + 真页面），不能只看 realPage()——关掉内嵌时 realPage() 仍读开关值，
    // 但那时放声的是隐藏的官方视频页（videoau 外壳），发给我这边「页面里的 <video>」没人接，
    // 实测点 50% 后 80ms 条子被打回真实位置。走 au 那条分支才能真跳。
    if (realOn()) return true;
    if (embedOn()) return EMB.ready && (EMB.dur > 0 || EMB.readyState >= 2);
    try {
      var r = au.seekable;
      if (!r || !r.length) return false;
      return r.end(r.length - 1) - r.start(0) > 0.5;
    } catch (e) { return false; }
  }
  // ---------------------------------------------------------------- M-343 随时能跳
  // 用户口径：点进度条立刻跳过去，别管下载没下载；下载好了从那儿接着放。
  // 做法：条子先按目标位置画（seekLock），能跳就直接跳；不能跳就先停住、记下目标（seekPend），
  // 等浏览器自己报出可跳区间（progress/canplay/loadedmetadata/seeked）再补一刀——不轮询。
  var seekPend = 0, seekPendAt = 0, seekLock = 0, seekLockAt = 0, seekWasPlaying = false;
  // M-361：分集表还没到时用户点了进度条——先记住「点在哪一格」，表到了按同一个比例补跳
  var seekRatioPend = 0;
  /// 刚点完还没真跳过去时，界面先按目标位置画，别被旧的 currentTime 拉回去
  function seekView(c) {
    if (!seekLock) return c;
    // M-450b：这个占位是**上一次切歌之前**点出来的（上一集/上一首那条），跟眼下这一集无关，直接作废。
    // 实测症状：拖到这一集末尾让它自动进下一集，新集条子先摆成「位置 = 总长」（还有 7:25:59/7:24:56
    // 这种位置比总长还大），要等下面那条 15 秒超时才放掉。cutPaint 里也会清一次，这里是兜底。
    if (seekLockAt < CUT.at) { seekLock = 0; return c; }
    // M-361：占位值本身超过了这一集的时长（刻度曾经退到整本时长、或那一次跳转算出来就是越界的），
    // 就作废——否则它会顶在条子上最多 15 秒，表现为「点中间、条子拉满、时间比总长还大」。
    var pd = partDurNow();
    if (pd > 0 && seekLock > pd * 1.02) { clampLog('lock', seekLock, pd); seekLock = 0; return c; }
    // M-450d：落位判据不许用「等值」——B 站的页面 seek 常常落在目标附近但不等于它（实测差十几秒），
    // 等值就会一直等不到，条子就永久冻在点下去的那一刻（实测点 30%/60% 都 100% 冻住）。
    // 现在三条任一成立就交回真实位置：① 真实位置到了目标附近（±3 秒，含越过）；② 3 秒硬超时；
    // ③ 占位本身已经越界（上面那条）。M-343 的原意仍然保住：刚点下去那几拍（3 秒内、位置还没跟上）
    // 条子先按用户挑的位置画，不许回弹。
    if (Math.abs(c - seekLock) <= 3 || c >= seekLock - 1.2) { seekLock = 0; return c; }   // 真到了附近，交回真实位置
    if (Date.now() - seekLockAt > 3000) {                                                 // 3 秒还没对上：别一直顶着
      var want = seekLock;
      seekLock = 0;
      clampLog('lock-exp', want, c);
      // 3 秒里页面根本没把位置挪过去（差得远）——补发一次，别让用户点了没反应；发完就不再顶着，
      // 条子先显示真实位置，跳过去落地后它自己会跟上。
      if (realOn() && REAL.armed && Math.abs(c - want) > 3) realCtl('seek', want);
      return c;
    }
    return seekLock;
  }
  function seekTo(t) {
    var d = uiDur();
    // M-361：分集表还没到（长音频刚点开那一下）就不许跳——此刻 d 可能是整本时长，
    // 按它算目标位置会跳到十几万秒之后。这一下直接丢掉并记一笔，等表到了再点就准。
    if (bookMode() && partDurNow() <= 0) {
      if (d > 0) seekRatioPend = Math.max(0, Math.min(1, t / d));
      clampLog('noPart', t, 0);
      return;
    }
    t = Math.max(0, t);
    if (d > 0) t = Math.min(t, d);
    // M-361：再按「这一集」收一道——上面那个 d 若退到整本时长（有声书没有 S.abCur 的入口
    // 会这样），半格就跳到 12 万秒之后、画面见底、条子拉满（用户看到的 268:13:54 / 拉满）。
    t = clampPos(t, 'seek');
    // M-343：记一笔「用户刚挑的位置」。切歌流程里晚到的 cutPaint 看到它就不再把条子归零。
    CUT.seekAt = Date.now();
    CUT.seekT = t;
    // M-450b：把这一笔绑在「哪一首的哪一集」上——切集时才知道它已经不属于新集了，一律作废
    CUT.seekBv = (S.cur && S.cur.bvid) || '';
    CUT.seekPg = Number(S.pg) || 1;
    stallUser('seek');                                 // M-416：用户自己拖了进度，10 秒从这一下重新数
    // M-344：用户自己挑的位置，比「切歌从 0 开始」和「B 站续播记忆看护」都优先，看护整条关掉
    REAL.guardUntil = 0;
    REAL.userOp = true;
    // M-361：用户点的这一下优先级最高——把还没下发的续读目标作废，
    // 免得它晚到一步又把画面顶回上次听到的位置
    REAL.resume = 0;
    if (d > 0 && el('pfill')) el('pfill').style.width = Math.min(100, t / d * 100) + '%';
    if (el('cur')) el('cur').textContent = fmt(t) === '-' ? '0:00' : fmt(t);
    // M-486：取流内核——那个 <audio> 直接跳，条子立刻跟手（没有画面要等）
    if (FET.on && fetMode()) {
      var fa = fetEl();
      try { fa.currentTime = t; } catch (e) {}
      FET.t = t;
      FET.at = perfNow();
      EMB.cur = t;
      EMB.curAt = FET.at;
      seekLock = t; seekLockAt = Date.now();
      return;
    }
    // 真页面：条子立即跟手，命令发给页面里那个 <video>；还没装上推送就先补挂，挂上再发
    if (realOn()) {
      REAL.forceZero = false;
      // M-343：画面落位前它报的还是旧位置/0 秒，条子先按用户挑的位置顶住（seekView 用它当占位）
      seekLock = t; seekLockAt = Date.now();
      if (REAL.armed) { REAL.t = t; REAL.at = perfNow(); realCtl('seek', t); return; }
      seekPend = t; seekPendAt = Date.now();
      realArm();
      return;
    }
    if (embedOn()) {                                  // 旧嵌入页：老通道原样（松手才发，只发一条）
      EMB.userSeek = true;
      EMB.zeroUsed = true;
      if (EMB.zeroT) EMB.zeroT.forEach(function (x) { clearTimeout(x); });
      EMB.zeroT = [];
      embedSeek(t);
      return;
    }
    seekLock = t; seekLockAt = Date.now();
    if (!canSeek()) {
      // 还在下载：先停在目标位置等人（声音停住，别让人听一段错的位置），能跳了从这儿接上
      seekPend = t; seekPendAt = Date.now();
      seekWasPlaying = !au.paused;
      try { au.pause(); } catch (e) {}
      buffering(true);
      return;
    }
    seekPend = 0;
    try { au.currentTime = t; } catch (e) { seekPend = t; seekPendAt = Date.now(); }
  }
  /// 之前跳不动的那一下，等浏览器报出可跳区间就补上（空闲 20 秒就放弃，别一直挂着）
  function flushSeekPend() {
    if (!seekPend) return;
    if (realOn()) {
      if (!REAL.armed) { realArm(); return; }
      var rt = clampPos(seekPend, 'pend');   // M-361：补发的跳转也按这一集收口
      seekPend = 0;
      REAL.t = rt; REAL.at = perfNow(); realCtl('seek', rt);
      return;
    }
    if (embedOn()) { seekPend = 0; return; }
    if (!canSeek()) {
      if (Date.now() - seekPendAt > 20000) { seekPend = 0; seekLock = 0; buffering(false); }
      return;
    }
    var t = seekPend, was = seekWasPlaying;
    seekPend = 0;
    try {
      au.currentTime = t;
      if (was) openSound('au', { why: 'seek' });      // M-424：拖完继续放也从闸门起声
    } catch (e) {}
  }
  el('playBtn').onclick = function () {
    // M-477：什么歌都没起过时，按播放键 = 从眼前的这份列表开始（把浏览列表交给播放队列）
    if (!S.cur) { if (!S.items.length) adoptRows(); if (S.items.length) cutSong(0, { why: 'playbtn' }); else toast('先搜点东西听'); return; }
    // M-486：取流内核下按播放键 = 让那个 <audio> 播 / 停（条子上显示什么就按相反方向来）
    if (FET.on && fetMode()) {
      if (barPaused()) { openSound('fet', { why: 'playbtn' }); FET.paused = false; paintPlaying(true); stallHoldOff(); }
      else { sndStopOne('fet'); FET.paused = true; paintPlaying(false); stallHoldOn(); }
      fetTick();
      return;
    }
    if (embedOn()) {
      // M-340：真页面模式下按我们自己的播放键 = 让页面那个 `<video>` 播/停（标准件，改版不失效）
      if (realPage()) {
        // M-454b：画面还没 arm（刚换文档那几秒）也要认用户这一下。以前这里直接
        // `toast('画面还在加载，稍等一下'); return;`，意图都不记——用户按了等于没按，
        // 等画面自己播起来就更像「弹回播放」（经理真机复现的就是这一条）。
        // 现在：记意图 + 立刻画出来，arm 之后由 realPendKick 落到页面上；
        // 连点两下＝最终跟最后一次点击一致（加载中点「播放」同理）。
        // M-454e：状态一律按条子当前显示判（`barPaused()`），并且按下之后立刻把 REAL.paused 写成同一个值，
        // 让「显示的」和「内部记的」始终一致——暂停中点两下＝最终要播，点三下＝最终要停，跟最后一次一致。
        if (!REAL.armed) {
          realArm();                                   // 该催还得催：页面还没读时长时它有用
          if (barPaused()) {
            realWant(false);
            REAL.paused = false;
            paintPlaying(true);
            stallHoldOff();
          } else {
            realWant(true);
            REAL.paused = true;
            paintPlaying(false);
            stallHoldOn();
          }
          return;
        }
        // M-424：起音走闸门（顺手把别路停掉）；停只停真页面这一路，别把别的也带走
        if (barPaused()) {
          REAL.paused = false;
          paintPlaying(true);
          openSound('real', { why: 'playbtn' });
          stallHoldOff();
        } else {
          REAL.paused = true;
          paintPlaying(false);
          openSound('real', { act: 'pause' });
          stallHoldOn();
        }
        return;
      }
      if (barPaused()) { openSound('embed', { why: 'playbtn' }); stallHoldOff(); } else { embedPause(); stallHoldOn(); }
      return;
    }
    if (barPaused()) { openSound('au', { why: 'playbtn' }); stallHoldOff(); } else { sndStopOne('au'); stallHoldOn(); }
  };
  // M-250：点封面 → 官方视频画面浮在模块中间那块区域，声音不断；再点（或 Esc）收回去
  // M-259：改成「面板」——底边贴播放条上沿、宽度跟模块内容区、高度按 16:9，
  //        出现/收起都是从播放条后面滑出来/滑回去（逐帧摆位在 Rust 侧）。
  function videoArea() {
    var host = document.body.getBoundingClientRect();
    var bar = el('bar') ? el('bar').getBoundingClientRect() : null;
    var bottom = bar ? bar.top : host.height - 60;              // 底边 = 播放条上沿
    var maxW = Math.max(320, Math.min(host.width, 1440) - 32);   // 内容区宽，左右各留 16
    var w = maxW;
    var h = Math.round(w * 9 / 16);
    var maxH = Math.max(180, bottom - 8);                        // 播放条上面能用的高度
    if (h > maxH) { h = Math.round(maxH); w = Math.round(h * 16 / 9); } // 放不下就先保 16:9
    return {
      left: Math.round((host.width - w) / 2),
      top: Math.round(bottom - h),
      width: w,
      height: h
    };
  }
  var vidArea = null;   // 上一次滑出来的那块，收起时按同一块往回滑，免得跳一下
  var vidOpen = false;  // 画面面板正开着：改窗口大小时要按新内容区重算一次（M-262）
  // M-262：主窗最小化时内核拒绝摆面板（那时主窗坐标是 -32000，硬摆会飞到屏幕外），
  // 这里认出来就说一句人话，别再退回 showVideo 硬摆一次。
  function needRestore(e) {
    var m = (e && (e.message || e.error || e)) + '';
    return m.indexOf('还原') >= 0 || m.indexOf('最小化') >= 0;
  }
  function closeVideo() {
    if (!window.DaliAu.shown()) return;
    var a = vidArea || videoArea();
    if (window.DaliAu.slideVideo) {
      // 等滑回动画真的走完再收窗：立刻 hide 会顶掉动画（Esc 看上去「啪」一下就没了）
      window.DaliAu.slideVideo(a, a.height, 1, 220)
        .then(function () { setTimeout(function () { window.DaliAu.hideVideo(); }, 240); })
        .catch(function (e) {
          if (needRestore(e)) toast('窗口已最小化，先把窗口还原');
          window.DaliAu.hideVideo();
        });
    } else {
      window.DaliAu.hideVideo();
    }
    vidArea = null;
    vidOpen = false;
  }
  // M-426：原来这里还有个 `toggleVideo()`（把画面塞进内核另开的隐藏窗口），
  // 用户要求「播放只走真页面 iframe」，这个入口连同整个函数一起删了；
  // `closeVideo()` 还留着，只为把「读点赞/投币时临时开的那个窗口」关干净。
  // ---------------------------------------------------------------- 内嵌播放（M-265）
  // 画面 = 模块里的一块 16:9 iframe（B 站嵌入页），坐在播放条正上方。
  // M-265：声音由嵌入页自己出（video.muted = false），内嵌模式下本地音频通路整条停用
  // （不设 au.src、不 play），所以不存在第二路声音；进度、时长、暂停态一律以页面为准，
  // 音量/静音只镜像过去。缓存、预取、响度归一化只服务独立窗兜底模式。
  // M-426：内嵌播放那个开关已经删了（用户要求「直接全部播放走真页面」）。
  // 下面这套 EMB 只管模块里那块真页面 iframe 的挂载、门禁和尺寸，不再有「退回独立窗」那种模式。
  var LS_EMBED = 'dali:music-embed';                 // 老键，启动时清掉（M-426）
  var EMB = {
    bvid: '', shown: false, expanded: false, login: null, poll: 0, ready: false,
    dur: 0, cur: 0, paused: true, ended: false, want: false, seekT: 0, seekAt: 0,
    // M-302 第三版：EMB.cur 是「上一拍收到状态那一刻」的画面位置，拿它直接当「现在」会永远慢
    // 半拍（实测声音被锁在画面后 0.37 秒、微调从没启动）。所以记下收到状态的时间戳，比较时外推。
    curAt: 0,
    busy: false, fails: 0, advAt: 0,
    // M-270：播放键图标以这里为准——和页面上一次画出来的状态比对，变了才重画
    uiPaused: null,
    // M-270：归零收敛用的三个标志（每首最多压一次、真播起来/用户拖过就永久收手）
    zeroAt: 0, zeroUsed: false, zeroStarted: false, zeroPrev: null,
    // M-304：落位门禁——拖完进度，画面还没跳到目标点时它报的还是旧位置。
    // `landed` 为 false 期间：一不许拿旧位置覆盖 `cur`，二不许让外挂音轨出声、三进度条继续显示目标点。
    // 判据只认两样：内嵌页报来新的 `seeked` 事件（`seekedRev` 涨了），或画面位置已经贴近目标（≤0.6s）。
    landed: true, landT: 0, landAt: 0, seekRevAt: 0, seekedRev: 0,
    // M-304 返修：刚落位时画面报的位置是「落点」，但它可能还没重新走起来（解码/缓冲）。
    // 这期间不许外推（外推会凭空多给 0.1~0.3 秒），等它真报出一次前进再恢复外推。
    freeze: false, landCt: 0,
    // M-304：轮询节奏——常态 800ms 兜底，落位等待期间 150ms 只去读页面的「事件账本」
    tickMs: 800,
    // M-306 返修：冷启动时音轨比画面晚就绪，这段时间先让画面等着，别让声音从 0.8 秒才接上
    audioWait: false,
    audioWaitAt: 0,
    // M-306：画面卡在 `waiting`（rs<2）超过 2 秒就再推一次 play——
    // 实测（2026-11-22 晚）拖完进度画面能永久卡在 waiting/rs=1，B 站自己不会起来，
    // 声音又按规矩在等画面，于是整首歌哑掉；推一次 play 就恢复了。
    waitAt: 0,
    // M-305：起播门禁——挂载时画面先不播（autoplay=0），等它加载出时长、我们压到 0 并落位，
    // 才发 play 起播。这样起播过程里绝不会先按「上次听到哪」响一段再被拽回 0。
    // `boot>0` = 这一首还在门禁里；`bootWant` = 挂上之后本来要不要自动播；
    // `bootSeek` = 已经压过 0；`bootGo` = 已放行起播（发过 play）。
    boot: 0, bootWant: false, bootSeek: false, bootGo: false, bootTo: 0, gateAt: 0,
    // M-306：回切的歌会带 B 站「上次听到哪」跑过来，压到 0 常被它覆盖回去——
    // 只要位置没到 0 就按住并重新压一次，`reSeekAt` 是节流用的（900ms 一次）。
    reSeekAt: 0,
    // M-306：放行要等「真出帧」——`readyState>=2` 且连续两次采样在往前走。
    // 只看位置是不是 0 不算数：没解码时它本来就报 0，声音会先响 0.25 秒、画面一动不动，
    // 再被「画面没动就不许出声」按掉 ≈1 秒——用户听到的就是「先响一下、顿一下」。
    bootCt: null, bootGrow: 0,
    // M-306：外挂音轨「第一次出声」那一刻。此后 1.5 秒内画面就算在缓冲也绝不暂停声音
    // （缓冲就掐声正是那个毛刺），只允许降速等它。
    playAt: 0,
    // M-305：起播看门狗——B 站的「记忆进度」有时晚几秒才到（实测正常播到 5.3s 时它才到、
    // 画面直接跳到 25.3）。起播后 5 秒内、用户没自己拖过，出现非我们 seek 的 >2s 跳变就压回 0 一次。
    wdAt: 0, wdUsed: false, wdPrev: null
  };

  function embedOn() {
    // M-426：恒真。开关和「退回独立窗」那条路一起删了，播放只有模块里这块真页面 iframe。
    // 保留这个函数是为了不去动几十处调用点（`if (embedOn())` 那些现在走的永远是「有画面」这一支）。
    return true;
  }

  // ---------------------------------------------------------------- M-339 真页面模式
  // 画面直接嵌 B 站真视频页（`www.bilibili.com/video/<bvid>`），声音也由那个页面自己出。
  // 必须认清的代价：真页面是跨源 OOPIF，内核那套 CDP 注入只认 `player.bilibili.com` 的 target
  // （`src-tauri/src/embed.rs` 的 EMBED_HOST），所以在真页面模式下 `music_embed_state` /
  // `music_embed_ctl` 一律 EMBED_NO_TARGET——里面的 video 我们**读不到位置、也控不了播放/进度/音量**。
  // 声音、进度、音量全归 B 站自己的播放器。于是这里定死三条，任何一条都不许装样子：
  //   ① 不再调 `embedVol()` 去压静音（调了也是 mute 失败，白多一路失败日志）；
  //   ② 取流那条 192k（LS_AQ）整条不启用——真页面自己出声，两路一起响就是双声道；
  //   ③ 播放条上管不了的播放键/进度/音量改成如实提示（见各自的 handler）。
  // 开关留在 localStorage：`dali:music-realpage` 设 `'0'` 回到旧的嵌入页，方便对照和出问题时退回。
  var LS_REALPAGE = 'dali:music-realpage';
  function realPage() {
    // M-426：只剩真页面这一条路（`player.bilibili.com` 那条外嵌页整条不再用）
    return true;
  }
  /// 画面地址（M-426 起只有真页面一种口径）
  function embedSrc(bvid, page) {
    var pg = Number(page) > 1 ? Number(page) : 1;
    // 真页面认 `p` 参数选分P；autoplay/danmaku 这些嵌入页参数它不认，不往里塞
    return 'https://www.bilibili.com/video/' + encodeURIComponent(bvid) + '/?p=' + pg;
  }

  // ---------------------------------------------------------------- M-302 音质优先（外挂音轨）
  // 画面还是那块 iframe、还是唯一时间源，只是声音换成我们自己取的那条流（内核给 30280，
  // 比嵌入页那路 64k 原声清楚）：画面 video 压到静音，另开一个 <audio> 放我们的流，
  // 同步挂在 embedTick 那一拍上。注意 `au` 是外壳（videoau.js，背后是隐藏的官方视频页），
  // 它只认 src 里的 BV 号、放不了我们自己的流，所以这里单独建一个元素。
  // 容差写死：微调带 0.12s（改速率悄悄追）、直接纠正 0.3s（seek 音频，本地音频 seek 很便宜）、
  // 起播最多等 4s。0.35 / 0.5 那版太大——见 aqSync 上面 embClock 的注释。
  // 任何一步不成就 aqFail → 取消静音回内嵌原声，播放不中断、不弹窗，只在控制台留一行原因。
  var LS_AQ = 'dali:music-audio-hq';                 // '0' = 关，回内嵌原声
  var AQ_ALIGN = 0.12, AQ_FIX = 0.3, AQ_START = 4000;
  // M-304 返修：声音领先的时候绝不往回 seek（用户听到的「响一下又退回去」就是这一下）。
  // 领先 0.3~0.6 用 0.9 速率慢慢收；超过 0.6 干脆暂停等画面追到 0.06 内再出声。
  // 落后 0.3~0.6 用 1.04 提速；落后超过 0.6 才允许一次**向前**的硬 seek（本地音频 seek 很便宜）。
  var AQ_WAIT = 0.6, AQ_LAG = 0.6;
  var AQ = { bvid: '', active: false, pending: false, failed: {}, rate: 1, armT: 0, lastD: null, el: null, why: '', hold: 0, fading: false, fadeT: 0 };
  function aqOn() {
    // M-426：外挂音轨（192k 取流）整条停用——声音只由真页面自己出。
    // 用户要求「那两个设置关掉删掉」「不走流式」，所以这里恒假，AQ 那套不再挂任何东西。
    return false;
  }
  function aqEl() {
    if (AQ.el) return AQ.el;
    var a = document.createElement('audio');
    a.preload = 'auto';
    a.setAttribute('playsinline', '');
    a.style.display = 'none';
    a.addEventListener('error', function () { if (AQ.active) aqFail('AUDIO_ERROR'); });
    // M-416：外挂音轨自己往前走了也算「有动静」，别把真在放的那首当卡住跳掉
    a.addEventListener('timeupdate', function () { if (!AQ.active) return; stallNote(a.currentTime, 'aq'); midNote(a.currentTime); });
    // M-424：音轨自己开声也过一次自检（漏掉的别路在这里被顶掉）
    a.addEventListener('playing', function () { sndCheck('aq-play'); });
    document.body.appendChild(a);
    AQ.el = a;
    return a;
  }
  function aqClear() {
    if (AQ.armT) { clearInterval(AQ.armT); clearTimeout(AQ.armT); AQ.armT = 0; }
    if (AQ.fadeT) { clearTimeout(AQ.fadeT); AQ.fadeT = 0; }
    AQ.fading = false;
    AQ.armTick = 0;
    AQ.active = false;
    AQ.pending = false;
    if (EMB.audioWait) { EMB.audioWait = false; if (EMB.want) pagePlay('aq-clear'); }
    AQ.rate = 1;
    AQ.hold = 0;
    var a = AQ.el;
    if (a) {
      try { a.pause(); } catch (e) {}
      try { a.removeAttribute('src'); a.load(); } catch (e) {}
    }
  }
  /// M-306：换歌那一刻就把上一首的外挂音轨 80ms 淡出停掉。
  /// 原来要等新歌取到音频流（约 1 秒）才在 aqStart 里停，这 1 秒里上一首还在响——
  /// 用户听起来就是「点了新歌，耳朵里还挂着上一首的尾巴」。淡出不带爆音，也不提前放新歌。
  function aqFadeStop() {
    // M-307：换歌那一刻旧音轨必须马上哑——先音量清零再暂停，两件事都在这一拍做完。
    // 原来只做「80ms 淡出 + 4 拍后暂停」，实测有 4/10 的换歌（换 iframe 那一档）它压根没被走到，
    // 旧歌一直响到新歌的音频流把 src 换掉才停（405~2347ms）。音量清零不依赖定时器，走不到也会有 0 声。
    var a = AQ.el;
    AQ.active = false;
    if (AQ.fadeT) { clearTimeout(AQ.fadeT); AQ.fadeT = 0; }
    AQ.fading = false;
    if (!a) return;
    var v0 = Number(a.volume);
    if (!(v0 > 0)) v0 = 1;
    try { a.volume = 0; } catch (e) {}
    try { a.pause(); } catch (e) {}
    try { a.volume = v0; } catch (e) {}
  }
  /// M-323：全局只有一个声音源。模块里能出声的一共三路——隐藏的官方视频页（`au`）、
  /// 嵌进卡片的 B 站播放器（iframe）、外挂音轨（`AQ.el`）。任何一处要开声之前先走这里，
  /// 把「这次不打算开的那几路」全部按掉：换歌、试听、从搜索结果点播都走同一条规矩，
  /// 就不会再出现两首歌一起响。
  function soloMute(keep) {
    if (keep !== 'aq') aqFadeStop();
    if (keep !== 'embed' && embeded()) embedPause();
    if (keep !== 'au') { try { au.pause(); } catch (e) {} }
  }
  // ---------------------------------------------------------------- M-424 唯一播放闸门
  //
  // 用户拍板：「谁开始播放都走这个入口，后来的顶掉前面，只有唯一一个」。
  // 能出声的一共这几种来源：真页面（B 站 iframe 自己出声）、旧嵌入页（同上）、本地 audio（`au`）、
  // 外挂音轨（`AQ.el`）。M-423 只把两个「只听一下」的出声口收了，用户又碰上「重新搜索点开、
  // 再点自己歌单」依然两首一起响——说明补口子这条路走不通，得做成机制。
  //
  //   `openSound(kind, arg)` = 先停掉除 kind 以外的**一切**，再启动 kind。
  // 全仓所有开声的调用点都走它（清单见 docs/tasks/M-424.md）；另有一道事后自检（事件驱动、不轮询）：
  // 闸门之后 500ms、以及几路自己报 play 的时刻各校一次，真发现两路同时在响就留最后启动那一路、
  // 其余全停，并打 `[music] dup-audio keep=<kind> stop=<kinds>`。
  var SND = { last: '', why: '', at: 0, dup: 0, t: 0, chkAt: 0 };
  function sndLabel(k) {
    return k === 'real' ? '真页面' : k === 'embed' ? '嵌入页' : k === 'fet' ? '取流' : k === 'aq' ? '外挂音轨' : '本地音频';
  }
  /// 这一刻真有哪几路在响。页面那一路只在「没被 AQ 按成静音」时才算——
  /// AQ 出声时画面仍在跑但音量被我们按到 0，那是同一路声音，不能算第二路。
  function sndSources() {
    var l = [];
    var aqOn = !!(AQ.active && AQ.el && !AQ.el.paused);
    if (aqOn) l.push('aq');
    else if (FET.on) {                                // M-486：取流内核这一路
      if (!FET.paused) l.push('fet');
    }
    else if (realOn()) {
      // M-424：看页面**自己报的**播放态；一次都还没报过就先当它在响（宁可多停一次，
      // 也不能在「页面刚起、还没 arm」那个窗口里漏判——用户就是这么听到两首的）。
      var rp = (typeof REAL.seenPaused === 'boolean' && REAL.seenAt) ? REAL.seenPaused : true;
      if (rp === false) l.push('real');
    }
    else if (embeded() && !EMB.paused && !FET.on) l.push('embed');
    if (au && au.paused === false) l.push('au');
    return l;
  }
  /// 只停这一路（闸门与自检共用一份，别再各写各的）
  function sndStopOne(k) {
    try {
      if (k === 'real') { realCtl('pause'); REAL.paused = true; REAL.guardUntil = 0; }
      else if (k === 'embed') { embedPause(); }
      else if (k === 'fet') { if (FET.el) FET.el.pause(); }   // M-486：取流这一路
      else if (k === 'aq') { aqFadeStop(); }
      else if (k === 'au') { au.pause(); }
    } catch (e) {}
  }
  /// 停掉除 keep 以外的一切。页面那一路在 AQ 出声时要留着（画面得继续跑，音量由我们按 0）
  function soundStopAll(keep) {
    var pageKeep = (keep === 'real' || keep === 'embed' || keep === 'aq');
    if (!pageKeep) { sndStopOne('real'); sndStopOne('embed'); }
    if (keep !== 'fet') sndStopOne('fet');
    if (keep !== 'aq') sndStopOne('aq');
    if (keep !== 'au') sndStopOne('au');
  }
  /// 唯一开声口。kind：`real`/`embed`/`aq`/`au`。arg：
  ///   `{src:{url,bvid}}` 本地那一路换源再放；`{act:'pause'}` 只停这一路（kind 给 'none' 全停）；
  ///   `{boot:true}` 只把别的停掉、不启动（画面类随后自己挂页面/音轨自己挂）。
  function openSound(kind, arg) {
    arg = arg || {};
    if (kind && kind !== 'none') NOAUTO = false;       // M-431：有谁真要出声了，兜底恢复
    if (arg.act === 'pause') {
      if (kind && kind !== 'none') sndStopOne(kind);
      sndAfter();
      return;
    }
    soundStopAll(kind === 'none' ? '' : kind);
    SND.last = (kind === 'none') ? '' : kind;
    SND.why = String(arg.why || '');
    SND.at = Date.now();
    if (arg.boot) { sndAfter(); return; }
    try {
      if (kind === 'real') {
        if (realOn()) { realCtl('play'); REAL.paused = false; paintPlaying(true); }
      } else if (kind === 'embed') {
        if (embeded()) embedPlay();
      } else if (kind === 'fet') {
        var fa = fetEl();
        if (arg.src) {
          S.srcUrl = arg.src.url || S.srcUrl;
          S.srcBvid = arg.src.bvid || S.srcBvid;
          FET.src = audioUrl(S.srcUrl, S.srcBvid);
          fa.src = FET.src;
        }
        FET.paused = false;
        var fp = fa.play(); if (fp && fp.catch) fp.catch(function () {});
      } else if (kind === 'au') {
        if (arg.src) {
          S.srcUrl = arg.src.url || S.srcUrl;
          S.srcBvid = arg.src.bvid || S.srcBvid;
          au.src = arg.src.url;
        }
        var p = au.play(); if (p && p.catch) p.catch(function () {});
      }
      // 'aq' 不在这里起音：音轨由 aqStart 挂（它会顺手把画面按静音），这里只负责把别路停干净
    } catch (e) {}
    sndAfter();
  }
  /// M-424：让「画面这一路」继续播。跟 `openSound` 只差一处——外挂音轨在出声时画面是被我们
  /// 按成静音的（同一路声音），这时只能让画面自己跑，不能把它当第二路停掉，所以这种场合直接
  /// 让画面播、不过闸门；没有音轨时才走闸门（顺手把别的几路停干净）。
  function pagePlay(why) {
    if (NOAUTO) return;                                // M-431：退出试听期间不许替用户把画面拉起来
    if (AQ.active || AQ.pending) { embedCtl('play'); return; }
    openSound(realOn() ? 'real' : 'embed', { why: why });
  }
  /// M-425：给外面看的一份现场快照（经理用 `frame_eval` 读 `<html data-snd>`）。
  /// 只要「哪一路在出声、谁把它跳走的」这两件事能一眼看出来就够了。
  function sndSnapshot(from) {
    function tail(s) { s = String(s || ''); return s.length > 64 ? '…' + s.slice(-64) : s; }
    var snap = {
      sources: sndSources(), active: SND.last, why: SND.why, dup: SND.dup,
      build: 'M456', at: from || '', bar: !document.body.classList.contains('paused'),
      fire: SND.fire || '',
      stall: { armed: !!slowT, ok: slowOK, hold: slowHold, bv: slowBv, why: slowWhy },
      mid: { armed: !!midArmed, run: midRun || 0, miss: midMiss || 0 }
    };
    try {
      snap.au = {
        paused: au.paused, rs: au.readyState || 0, t: Math.round((au.currentTime || 0) * 10) / 10,
        d: Math.round(au.duration || 0), err: (au.error && au.error.code) || 0,
        vol: au.volume, muted: !!au.muted, src: tail(au.src)
      };
    } catch (e) {}
    return snap;
  }
  /// 自检：同一刻超过一路在响，就留最后启动那一路、其余全停
  function sndCheck(from, force) {
    var now = Date.now();
    if (!force && now - SND.chkAt < 800) return 0;   // 一秒最多校一次，免得两边报时互相踩
    SND.chkAt = now;
    var l = sndSources();
    var keep = l.length > 1 ? ((SND.last && l.indexOf(SND.last) >= 0) ? SND.last : l[l.length - 1]) : '';
    if (l.length > 1) {
      var stop = [];
      for (var i = 0; i < l.length; i++) if (l[i] !== keep) stop.push(l[i]);
      for (var j = 0; j < stop.length; j++) sndStopOne(stop[j]);
      SND.dup++;
      try {
        console.warn('[music] dup-audio keep=' + keep + ' stop=' + stop.join(',') +
          (from ? ' at=' + from : ''));
      } catch (e) {}
    }
    // M-424：可观测出口。`frame_eval` 跑在隔离世界、读不到页面自己挂的 `window.*`，
    // 所以把状态写进 <html data-snd="…">，外面临时读 DOM 就能看见这一刻有几路在响。
    try {
      document.documentElement.setAttribute('data-snd', JSON.stringify(sndSnapshot(from)));
    } catch (e) {}
    return l.length > 1 ? keep : l.length;
  }
  function sndAfter() {
    if (SND.t) return;                               // 已经排过一次了，别被高频调用一路往后推
    SND.t = setTimeout(function () { SND.t = 0; sndCheck('gate', true); }, 500);
  }
  // 只读探针：真机验收就看它还剩几路
  try {
    window.daliSoundState = function () {
      return { sources: sndSources(), active: SND.last, why: SND.why, dup: SND.dup };
    };
  } catch (e) {}
  // M-454d：只读探针——真机验「按了暂停之后意图还在不在」看它就够
  // （`want` 是我们要的暂停、`pend` 是还没被页面确认的意图、`log` 是最近十几条 rl 日志）
  try {
    window.daliPauseState = function () {
      return {
        want: !!REAL.wantPaused, wantAt: REAL.wantAt, pendN: REAL.pendN, pend: realPend(),
        paused: !!REAL.paused, seen: !!REAL.seenPaused, armed: !!REAL.armed,
        uiAt: (function () { try { return Number(window.__daliUiAt) || 0; } catch (e) { return 0; } })(),
        log: REAL.log.slice(-12),
      };
    };
  } catch (e) {}
  /// M-430：原来这里有一整套「试听」旁路（一个隐藏的 <audio> 元素，加建它、播它、停它的几个函数），
  /// 用户要求全部播放走同一个入口，所以整套删了：点候选现在直接 `playCandidate` → `cutSong`，
  /// 播放条和画面一起换；`data-snd` 里那两项也去掉了。

  /// M-306：外挂音轨刚出声这 1.5 秒是「护住期」。画面刚出帧时常常在缓冲，`embMoving()` 会报没动，
  /// 这时把声音按掉，用户听到的就是「先响一下、顿一下、再接着响」。护住期内只允许降速等它。
  function aqGrace() {
    return !!EMB.playAt && (perfNow() - EMB.playAt) < 1500;
  }
  /// 降级：取消静音回内嵌原声。reason 只写控制台，不打扰用户（M-302 条款 5）
  function aqFail(reason) {
    if (!AQ.active && !AQ.pending) return;
    if (AQ.bvid) AQ.failed[AQ.bvid] = 1;             // 这首别再试了，免得来回抖
    aqClear();
    AQ.why = String(reason || '');
    try { console.warn('[music] 音质优先没起来，回内嵌原声：' + reason); } catch (e) {}
    embedVol();
    paintHq();                                       // M-303：兜底了按钮也要如实显示「普」
  }
  /// 换歌时挂外挂音轨。d 是 music_song 的返回（url 就是 30280 那条流）
  /// M-426：整条停用——声音只由真页面自己出，这里进来就返回，不再建 <audio>、不再取流。
  function aqStart(it, d) {
    return;
  }
  // M-426：外挂音轨那套挂载/同步代码已整段删除（声音只由真页面自己出）。

  // ---------------------------------------------------------------- M-486 两个播放内核
  // 「画面播放」开着＝挂 B 站真页面，画面和声音都由它自己出（以前唯一那条路）；
  // 关着（默认）＝只取这一首的音频流，用页面里的 <audio> 播，不挂 B 站页面，切歌不用等页面。
  // M-488：两套模式彻底分开、互不串门——取流模式任何时刻都不加载 B 站页面（点封面只摆封面大图）；
  // 页面模式整首走页面。开关只在设置里拨，拨的时候不换歌、当场把这一首交接过去。
  // 取流拿不到（接口非 0 / 没有音频流 / 播不动）就跳过这一首、给一句人话，绝不偷偷去挂页面。
  // #region 取流内核
  var LS_VIDEO = 'dali:music-video';                 // '1' = 画面播放（挂真页面）；默认关
  var FET = {
    on: false,           // 这一首正在走取流
    bvid: '', pg: 1,     // 现在取的是哪一首、哪一集
    dur: 0, t: 0, at: 0, // 时长、位置、报这个位置的时间
    paused: true, started: false,
    el: null, src: '', last: null, failN: 0, busy: false, noteAt: 0
  };
  function videoOn() {
    try { return localStorage.getItem(LS_VIDEO) === '1'; } catch (e) { return false; }
  }
  /// 这一首走取流吗：只看设置——取流模式全程取流，不因为点封面/失败临时切页面（M-488）
  function fetMode() { return !videoOn(); }
  /// 取流用的那个 <audio>（整页只有一个，换歌只换源）
  function fetEl() {
    if (FET.el) return FET.el;
    var a = document.createElement('audio');
    a.preload = 'auto';
    a.style.display = 'none';
    a.setAttribute('data-fet', '1');
    a.addEventListener('timeupdate', function () { fetTick(); });
    a.addEventListener('playing', function () {
      FET.started = true; FET.paused = false; FET.failN = 0; FET.busy = false;
      buffering(false);
      paintPlaying(true);
      sndCheck('fet-play');
      fetchNote('playing');
      fetTick();
    });
    a.addEventListener('play', function () { FET.paused = false; });
    a.addEventListener('pause', function () {
      FET.paused = true;
      paintPlaying(false); fetchNote('pause');
    });
    a.addEventListener('waiting', function () { buffering(true); });
    a.addEventListener('canplay', function () { buffering(false); });
    a.addEventListener('ended', function () { fetEnded(); });
    a.addEventListener('error', function () {
      // 换源时我们自己摘过 src（M-486），那一下的报错不算失败，否则切歌会被误判成取不到声音
      if (FET.busy) { FET.busy = false; return; }
      fetFail('AUDIO_ERROR');
    });
    document.body.appendChild(a);
    FET.el = a;
    return a;
  }
  /// 音量/静音跟着播放条那一套走（换了内核不用用户再调一次）
  function fetVol() {
    var a = FET.el;
    if (!a) return;
    try { a.volume = Number(au.volume) || 1; } catch (e) {}
    try { a.muted = !!au.muted; } catch (e) {}
  }
  /// M-488：取流模式整首都不许挂 B 站页面——切歌、收起、退出、切内核，这块 iframe 一律置回空白。
  /// 否则页面会在后台继续加载、继续出声，跟「只听声音」这件事正好相反（经理实测到过：
  /// 取流模式里 iframe 一直挂着上一首，切歌不变、收起也不清）。
  function embedBlank() {
    var fr = embedFrameEl();
    if (!fr) return;
    var cur = fr.getAttribute('src') || '';
    if (!cur || cur === 'about:blank') { try { fr.hidden = true; } catch (e) {} return; }
    try {
      EMB.bvid = '';
      EMB.shown = false;
      EMB.ready = false;
      EMB.cur = 0;
      EMB.dur = 0;
      EMB.paused = true;
    } catch (e) {}
    try { fr.hidden = true; } catch (e) {}          // 空白页也不许占着画面层露白
    try { fr.src = 'about:blank'; } catch (e) {}
  }
  /// M-488：取流模式点封面只摆「这一首」的封面大图（比例交给 CSS，等比居中不拉伸）
  function playArtShow() {
    var art = el('playArt'), fr = embedFrameEl();
    if (!art) return;
    var cv = (S.cur && S.cur.cover) || '';
    if (cv) art.src = imgUrl(cv, '@672w_378h_1c.webp'); else art.removeAttribute('src');
    art.hidden = false;
    if (fr) { try { fr.hidden = true; } catch (e) {} }   // 取流模式页面帧连空白都不露
    applyCoverBg();                                       // M-491：背景模糊跟着这一首的封面走
  }
  /// 回到页面模式/收起：封面大图藏起来，页面帧该露时再露（取流模式一直藏着）
  function playArtHide() {
    var art = el('playArt'), fr = embedFrameEl();
    if (art) art.hidden = true;
    if (fr && !fetMode()) { try { fr.hidden = false; } catch (e) {} }
  }
  // M-491：播放层背景两档——'cover'（默认，这一首封面模糊）/ 'accent'（强调色渐变）。
  // 模糊值只在这里的 PLAY_BG_BLUR 一处定，CSS 从 --play-bg-blur 读，改模糊只改这一行。
  var LS_COVERBG = 'dali:music-playbg';
  // M-539：用户要一个背景模糊度的数值框，默认 80px（M-524 时写死 100）；改了当场生效、重开保持
  var LS_BG_BLUR = 'dali:music-bg-blur';
  var PLAY_BG_BLUR_DEFAULT = 50;   // M-560：出厂默认 50px（以前 80）
  function playBgBlur() {
    var v = NaN;
    try { v = parseFloat(localStorage.getItem(LS_BG_BLUR)); } catch (e) {}
    if (!isFinite(v)) v = PLAY_BG_BLUR_DEFAULT;
    return Math.min(200, Math.max(0, Math.round(v)));
  }
  function setPlayBgBlur(v) {
    var n = Math.min(200, Math.max(0, Math.round(Number(v) || 0)));
    try { localStorage.setItem(LS_BG_BLUR, String(n)); } catch (e) {}
    var ly = playLayerEl();
    if (ly) ly.style.setProperty('--play-bg-blur', n + 'px');
    var inp = el('inpBgBlur');
    if (inp && String(inp.value) !== String(n)) inp.value = String(n);
    applyCoverBg();                                    // M-569：半径变了要重新烘焙那张糊图
    return n;
  }
  // M-569：播放层背景「预烘焙」。整屏底图原来是 672px 原图 + CSS filter:blur(50px)，而这层滤镜
  // 每帧都要 GPU 现算——实测一开播放层 GPU 进程涨 40~80MB，半径越大越多。改成：在 128px 小画布上
  // 按等比半径先糊一次，把糊好的小图当背景，层上不再挂 filter。小图被拉满整屏本来就是糊的，
  // 观感等价；糊一次就结束，运行时零滤镜开销。失败（跨域污染画布等）就保持原路，只是不省。
  var PLAY_BG_BAKE = { seq: 0 };
  function bakePlayBg(url, radius) {
    var bg = el('playBg');
    if (!bg || !url || !window.Image || !document.createElement) return;
    var seq = ++PLAY_BG_BAKE.seq;
    var img = new Image();
    img.onload = function () {
      if (seq !== PLAY_BG_BAKE.seq) return;            // 又换歌 / 又改半径了，这次作废
      try {
        var w = 128;
        var h = Math.max(8, Math.round(w * (img.naturalHeight || 9) / (img.naturalWidth || 16)));
        var cv = document.createElement('canvas');
        cv.width = w; cv.height = h;
        var ctx = cv.getContext('2d');
        var r = Math.max(0, Number(radius) || 0) * (w / 1400);   // 屏幕像素 → 小图像素，整屏约 1400 宽
        if (r > 0) { try { ctx.filter = 'blur(' + r.toFixed(2) + 'px)'; } catch (e) {} }
        ctx.drawImage(img, 0, 0, w, h);
        var out = cv.toDataURL('image/png');           // 同源图（走 /__dali/img 代理），画布不会被污染
        if (!out || out.length < 64) return;
        bg.style.setProperty('--play-bg-img', 'url("' + out + '")');
        bg.setAttribute('data-baked', '1');
        var ly = playLayerEl();
        if (ly) ly.style.setProperty('--play-bg-blur', '0px');   // 已经糊好了，别再让 GPU 每帧糊
      } catch (e) { /* 画布异常：保持上面的原图 + CSS 滤镜，只是不省内存 */ }
    };
    img.src = url;
  }
  function coverBgMode() {
    try { return localStorage.getItem(LS_COVERBG) === 'accent' ? 'accent' : 'cover'; } catch (e) { return 'cover'; }
  }
  function applyCoverBg() {
    var ly = playLayerEl(), bg = el('playBg'), btn = el('playBgBtn');
    var mode = coverBgMode();
    if (ly) {
      ly.style.setProperty('--play-bg-blur', playBgBlur() + 'px');
      ly.classList.toggle('is-coverbg', mode === 'cover');
    }
    if (bg) {
      var cv = (S.cur && S.cur.cover) || '';
      if (cv) {
        var bgUrl = imgUrl(cv, '@672w_378h_1c.webp');
        bg.style.setProperty('--play-bg-img', 'url("' + bgUrl + '")');   // 先按原路铺上，烘焙好再换
        bakePlayBg(bgUrl, playBgBlur());                            // M-569：糊一次，省掉每帧滤镜
      } else bg.style.removeProperty('--play-bg-img');
    }
    if (btn) {
      btn.title = '播放层设置';
      btn.setAttribute('aria-label', '播放层设置');
    }
    playBgPaint(mode);                                 // M-497：面板里那两枚选中态跟层上的实际档位走
  }
  /// M-497：面板「背景」两档（强调色 / 封面模糊）的选中态
  function playBgPaint(mode) {
    var m = mode || coverBgMode();
    [['accent', el('playBgAccent')], ['cover', el('playBgCover')]].forEach(function (t) {
      var b = t[1];
      if (!b) return;
      var on = m === t[0];
      b.setAttribute('data-on', on ? 'true' : 'false');
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  /// 选哪种记在本地（重开保持）
  function setCoverBg(mode) {
    var m = mode === 'accent' ? 'accent' : 'cover';
    try { localStorage.setItem(LS_COVERBG, m); } catch (e) {}
    applyCoverBg();
  }
  /// 两档互切（面板接手后仍留着这条口子，别的入口也能用）
  function toggleCoverBg() {
    setCoverBg(coverBgMode() === 'cover' ? 'accent' : 'cover');
  }
  /// 让取流这一路开始出声。d 是 music_song 的返回（d.url 已经选好了音频流），from 是从第几秒开始
  /// hold=true 时只把声音备好、先不出声（比如从画面那一路收起、但条子原本是暂停的）
  function fetStart(it, d, from, hold) {
    // M-488：走取流就不许有页面在跑——先把画面层那块 iframe 清空
    embedBlank();
    var a = fetEl(), u = String((d && d.url) || '');
    FET.last = d || FET.last;
    if (!u) { FET.bvid = (it && it.bvid) || FET.bvid || ''; fetFail('NO_URL'); return; }
    FET.on = true;
    FET.bvid = (it && it.bvid) || '';
    FET.pg = Number(S.pg) || 1;
    FET.dur = Number(d.duration) || 0;
    FET.t = Math.max(0, Number(from) || 0);
    FET.at = perfNow();
    FET.paused = true;
    FET.started = false;
    FET.src = audioUrl(u, FET.bvid);
    S.srcUrl = u;
    S.srcBvid = FET.bvid;
    buffering(true);
    try { a.pause(); } catch (e) {}
    // 换源前把旧源彻底摘掉：只 pause 再赋新 src 时，浏览器解新源的那几百毫秒里上一首还在响
    // （真机实测切歌瞬间能听到上一首的尾巴）。摘源会触发一次 error，用 FET.busy 挡掉。
    if (a.getAttribute('src')) {
      FET.busy = true;
      try { a.removeAttribute('src'); a.load(); } catch (e) { FET.busy = false; }
    }
    a.src = FET.src;
    fetVol();
    try { a.currentTime = FET.t; } catch (e) {}
    // 画面那套「落地/位置/时长」直接镜像过来：进度、播放条、听书记录就不用各写一份
    EMB.landed = true;
    EMB.cur = FET.t;
    EMB.curAt = perfNow();
    EMB.dur = FET.dur;
    EMB.paused = true;
    paintPlaying(false);
    paintEmbedTime();
    if (hold) { FET.paused = true; fetchNote('hold'); return; }   // M-486b：备好不出声
    openSound('fet', { why: 'cut' });
  }
  /// 停掉取流（clearSrc=true 连源一起摘掉）
  function fetStop(clearSrc) {
    var a = FET.el;
    FET.on = false;
    FET.paused = true;
    FET.started = false;
    if (!a) return;
    try { a.pause(); } catch (e) {}
    if (clearSrc) { try { a.removeAttribute('src'); a.load(); } catch (e) {} FET.src = ''; }
  }
  /// 每一拍（<audio> 的 timeupdate / playing）：把位置镜像给画面那套，并喂给看护
  function fetTick() {
    if (!FET.on) return;
    var a = FET.el;
    if (!a) return;
    var t = Number(a.currentTime) || 0;
    if (Number(a.duration) > 0) FET.dur = Number(a.duration);
    FET.t = t;
    FET.at = perfNow();
    FET.paused = !!a.paused;
    EMB.landed = true;
    EMB.cur = t;
    EMB.curAt = FET.at;
    EMB.paused = FET.paused;
    if (Number(FET.dur) > 0) EMB.dur = FET.dur;
    if (!FET.paused) {
      stallNote(t, 'fet');                            // 开头 10 秒那条（M-416）
      midNote(t);                                     // 播中看护（M-420）
    }
    // 每秒把现场写一次（验的时候一眼能看出取流在第几秒，别等人来点）
    if (!FET.noteAt || Date.now() - FET.noteAt > 1000) { FET.noteAt = Date.now(); fetchNote('tick'); }
    paintEmbedTime();
  }
  /// 播完了：按当前模式正常前进（听书自动进下一集由 nextTrack 管）
  function fetEnded() {
    FET.paused = true;
    EMB.paused = true;
    paintPlaying(false);
    if (TMPQ.on) { tmpFinish(); return; }
    nextTrack(true);
  }
  /// 取流失败：不挂页面、不换内核——这一首顺手跳过（用户口径：取流模式完全不碰页面）。
  /// 连着 3 首都不成，这次会话就停手，给一句人话，别一首首空跳烧流量。
  function fetFail(why) {
    var bv = FET.bvid || (S.cur && S.cur.bvid) || '';
    fetStop(true);
    FET.failN = (FET.failN || 0) + 1;
    try { console.warn('[music] fetch-fail ' + bv + ' ' + (why || '') + ' n=' + FET.failN); } catch (e) {}
    fetchNote('fail ' + why);
    if (FET.failN >= 3) {
      FET.paused = true;
      paintPlaying(false);
      toast('连着几首都取不到声音，先停下；要看画面就打开「画面播放」');
      return;
    }
    toast('这首取不到声音，跳过');
    // 等这一拍画完再走下一首；期间用户点了别的歌、或自己按了暂停，就不跳
    var at = S.cur;
    setTimeout(function () {
      if (!S.cur || S.cur !== at || barPaused()) return;
      if (TMPQ.on) { tmpFinish(); return; }
      nextTrack(true);
    }, 1200);
  }
  /// 看仔细一点：把取流的状态写进 <html data-fet> 那份快照（外面验的时候一眼能看出来）
  function fetchNote(why) {
    try {
      var root = document.documentElement;
      var o = {};
      try { o = JSON.parse(root.getAttribute('data-fet') || '{}') || {}; } catch (e) { o = {}; }
      o.mode = fetMode() ? 'fetch' : 'page';
      o.on = !!FET.on;
      o.bv = FET.bvid;
      o.pg = FET.pg;
      o.t = Math.round((FET.t || 0) * 10) / 10;
      o.paused = !!FET.paused;
      o.fail = FET.failN || 0;
      o.why = String(why || '');
      o.at = Date.now();
      root.setAttribute('data-fet', JSON.stringify(o));
    } catch (e) {}
  }
  /// M-488：设置里把「画面播放」打开时，不换歌、把正在响的这一首交给页面，从这一秒接上。
  /// 只有「拨开关」这一个入口会走这里；点头封面切页面那套已经删掉。
  function modeToPage() {
    if (!S.cur) return false;
    var t = Number(fetEl().currentTime) || Number(FET.t) || 0;
    fetchNote('to-page');
    fetStop(false);                      // 先停取流，声音交给页面
    REAL.resume = t > 0 ? t : 0;
    REAL.need = S.cur.bvid;
    buffering(true);
    EMB.bvid = '';
    embedMount(S.cur.bvid, true, S.pg);
    embedOpen(true);                     // 层要一起打开：Esc / 再点封面才知道该收起
    // 页面上来后把这一首摆到当前秒。普通歌没有分 P 表，realResumeGo 那条路发不出去
    // （它要求 partDurNow() > 0），所以这里自己等页面挂上再发一次位置。
    var armedAt = Date.now(), seeks = 0;
    var tick = setInterval(function () {
      if (!videoOn() || Date.now() - armedAt > 15000) { clearInterval(tick); return; }
      if (!REAL.armed || !(Number(REAL.dur) > 0)) return;
      try { realCtl('play'); } catch (e) {}     // 页面可能是「上次停在那」的状态，得让它真的响
      if (Math.abs((Number(REAL.t) || 0) - t) > 2 && seeks < 6) {
        seeks++;
        try { realCtl('seek', t); } catch (e) {}
      } else if (seeks > 0 || Math.abs((Number(REAL.t) || 0) - t) <= 2) {
        clearInterval(tick);
      }
    }, 400);
    return true;
  }
  /// M-488：设置里把「画面播放」关掉时，不换歌、从画面此刻这一秒接回取流。
  /// quiet=true：条子原本是暂停的，退回取流也别出声（备好、停在那一秒）
  function modeToFetch(quiet) {
    if (!S.cur) return false;
    var t = Number(REAL.t) || Number(EMB.cur) || 0;
    // 画面收起来了，这块 iframe 立刻置空——别让 B 站页面在后台接着跑
    embedBlank();
    // 画面那一路先停声，再让取流接上——不然两路同时响，声源闸门会把刚起的取流按掉
    try { sndStopOne('real'); sndStopOne('embed'); } catch (e) {}
    try { if (EMB.expanded) embedOpen(false); } catch (e) {}   // 换回只听声音，画面层一起收起
    fetchNote('to-fetch');
    api('music_song', { bvid: S.cur.bvid, p: S.pg }).then(function (d) {
      if (!d || d.invalid) { fetFail('BACK_INVALID'); return; }
      if (!S.cur || S.cur.bvid !== d.bvid) return;
      fetStart(S.cur, d, t, !!quiet);
    }).catch(function () { fetFail('BACK_FAIL'); });
    return true;
  }
  /// 设置里改了「画面播放」：不换歌，当场换内核（开着→挂页面；关掉→回到取流）
  function fetApplySetting(on) {
    if (!S.cur) { if (!on) embedBlank(); return; }   // 没在放歌，也把画面清空
    try { el('cover').title = on ? '看视频画面' : '看封面'; } catch (e) {}
    if (on) {
      // 开关刚打开时 realOn() 已经是 true（fetMode 变了），所以判据看「这一首现在是不是取流在响」
      if (FET.on || !realOn()) modeToPage();
    } else {
      FET.failN = 0;
      if (realOn() || !FET.on) modeToFetch(barPaused());  // 条子本来暂停就只备好、不出声
    }
    try { applyRealPage(); } catch (e) {}
    // M-497：缓存/预取只归听歌模式——切到看画面模式就收手，切回来重新排
    try { if (!on) { pfReset(); pfTick(); } else { pfStop(); } } catch (e) {}
  }
  // #endregion 取流内核
  /// M-304：内嵌页推上来的播放事件（`seeked`/`timeupdate`/`play`/`pause`/`ended`…）。
  /// 内核在画面里装的小脚本把事件 `postMessage` 给我们，这里直接改状态并让界面立刻重画；
  /// 800ms 的 `embedTick` 退居兜底（推送漏了、或要拿页面别的字段时才走它）。
  function onEmbPush(d) {
    if (!embedOn()) return;
    var t = Number(d.t) || 0;
    var kind = String(d.kind || '');
    if (Number(d.dur) > 0) EMB.dur = Number(d.dur);
    // M-343：页面报「已缓冲到哪」就画那一层（旧嵌入页的推送里也带 `buf` 了）
    if (Number(d.buf) > 0) noteExtBuf(Number(d.buf), Number(d.dur) > 0 ? Number(d.dur) : EMB.dur);
    EMB.paused = !!d.paused;
    EMB.ended = !!d.ended;
    // 落位：页面自己报「我跳完了」，这才是真凭据（不再是「等 1.5 秒大概到」）
    if (!EMB.landed && (kind === 'seeked' || kind === 'playing' || kind === 'loadedmetadata')) {
      if (Math.abs(t - (Number(EMB.landT) || 0)) <= 6) {
        embedLand(t);                                  // M-304 返修：落点只认画面报来的这个位置
        paintEmbedTime();
      }
    }
    if (EMB.landed) {
      EMB.cur = t;
      EMB.curAt = perfNow();
      if (kind === 'timeupdate' || kind === 'seeked') paintEmbedTime();
      stallNotePage(t);                               // M-416：画面真在往前走了，这就是「有动静」的证据
    }
    // M-304：画面自己在前述「前进」才记一次推进；卡缓冲（waiting）时它会停，声音就跟着闭嘴
    if (kind === 'timeupdate' || kind === 'seeked' || kind === 'playing' || kind === 'loadedmetadata') {
      embMarkProgress(t);
    }
    // M-306：门禁放行的主路是「画面报了 playing」——浏览器只在真能往上放（readyState>=3）
    // 才会派 `playing`，这就是「真出帧」的凭据，比隔 200ms 去问一次 readyState 快得多
    // （问一次就可能让画面先跑 0.3~0.6 秒，声音才从 0 起）。位置还要在 0 附近才算。
    if (EMB.boot && EMB.bootSeek && !EMB.bootGo && kind === 'playing') {
      var bTo = Number(EMB.bootTo) || 0;
      if (Math.abs(t - bTo) <= 0.2) bootGo(t, '', bTo);
    }
    wdCheck(t);                                        // M-305：起播后 5 秒内的跳变看门狗
    // 暂停/恢复/跳完/放完/卡顿这类事件值得跑一次完整刷新：合并 90ms，
    // 免得「一按暂停跟来一串事件」打多次接口。
    if (kind !== 'timeupdate') {
      if (EMB.pushT) clearTimeout(EMB.pushT);
      EMB.pushT = setTimeout(function () { EMB.pushT = 0; embedTick(); }, 90);
    }
  }
  window.addEventListener('message', function (e) {
    var d = e && e.data;
    if (!d) return;
    if (d.dali === 'emb') { onEmbPush(d); return; }
    // M-340：真视频页自己报的播放事件（timeupdate/play/pause/seeked/volumechange…）
    if (d.dali === 'real') onRealPush(d);
  });

  // ---------------------------------------------------------------- M-340 让播放条接管真画面
  //
  // M-339 之后画面是 B 站**真视频页**，我们自己的播放条要真能管它：
  //   跟随 = 页面自己报事件（零轮询，只有它自己的事件频率）；
  //   下发 = 只碰标准 `<video>`（`play()`/`pause()`/`currentTime`/`volume`/`muted`），
  //          不读它的按钮、不碰它的类名，B 站改版换皮肤也照样能用。
  // 内核那侧：`music_real_arm` 装事件推送、`music_real_ctl` 下发、`music_real_state` 一次性读。
  var REAL = { armed: false, t: 0, dur: 0, paused: true, vol: 1, muted: false, at: 0, tries: 0, why: '', armFrom: 0, lastEvAt: 0, need: '', needPage: 1,
    resume: 0,
    lastUrl: '',   // M-404：页面自己报上来的地址，续读前用来核对「还是不是这一集」
    // M-417：B 站会把 /video/BV… 转走（番剧单集 → /bangumi/play/ep2638641，地址里一个 BV 都没有），
    // 「地址里含这一首的 BV」这条认领判据于是全挂：报时被丢、补挂永远判成装错页、遮罩不撤。
    // alias 记这一首被转到的那个地址（只记路径，不带查询串），prevUrl 是上一首最后报上来的地址。
    alias: '', prevUrl: '',
    trunc: false, truncDur: 0, truncSaid: false,   // M-408：这一集 B 站只给了前一段（音频残缺），真实可播多少秒
    pageShort: false,   // M-437：页面自己报的可播长度比这一集分P 表短 5% 以上（条子按它显示）
    // M-437：换集后催画面起播的次数/时刻（页面自己换完文档常常是「暂停」的，见 realBootPlay）
    playN: 0, playAt: 0,
    // M-450b：切集后认「这一拍是不是新文档」要用切集前的位置，另记一个；bookEnded 是「最后一集停住」的显示锁
    bookEnded: false, cutT: 0, calTimer: 0,
    log: [],   // M-408 排查用：最近 24 条关键事件（页面换集、认领、掰回、判定残缺）
    skinUrl: '', skinAt: 0, skinWhy: '',
    forceZero: false, zeroN: 0, zeroAt: 0, cutAt: 0, advAt: 0,
    // M-344：切歌后的「续播记忆」看护（见 realGuard）——几个明确时刻各判一次 + 每次页面报时也判
    guardUntil: 0, guardOK: false, guardN: 0, guardAt: 0, guardLast: -1,
    guardFrom: 0, guardBk: false,
    mkMeta: false, mkCanplay: false, mkFirstTu: false, mkSeeked: false, userOp: false,
    // M-344：我们自己下发命令的时刻——用来把「页面报的 play/pause」分成我们发的和用户自己点的
    ctlAt: 0,
    // M-344：我们最后要的状态（true=停）；页面报来的 play/pause 跟它相反才算用户自己点的
    wantPaused: false,
    // M-454：这次「要停/要播」是什么时候提的，以及补发了几次、上次补发什么时候。
    // 页面还没跟上之前，条子按我们要的画（加载中点暂停不许被「在放」的报时顶回去）。
    wantAt: 0, pendN: 0, pendAt: 0,
    // M-454c：手势证据——uiFor 记「哪份文档已经装过监听」，flipQ 防同一拍堆请求
    uiFor: '', flipQ: 0 };
  function realOn() { return embedOn() && realPage() && !fetMode(); }
  function realApi(cmd, args) {
    return api(cmd, args || {}).catch(function (e) {
      REAL.why = String((e && e.message) || e);
      return null;
    });
  }
  /// 把真页面报上来的状态摆到界面（只动界面，不动播放）
  function rl(tag, extra) {
    try {
      REAL.log.push(tag + (extra === undefined ? '' : '@' + JSON.stringify(extra)));
      if (REAL.log.length > 24) REAL.log.shift();
    } catch (e) {}
  }
  // #region 暂停恢复
  /* ── M-454：条子认「我们要的状态」 ────────────────────────────────────────
     用户报：「视频在加载，我点暂停他会弹回来」。原因是页面的报时被无条件采信：暂停命令发出去
     还没在页面生效、页面随后自己报「在放」，条子就照着画回播放中。
     现在分两层：
       ① 记意图：每次我们下发 play/pause（用户点条子、补发、催播）都记 wantPaused + wantAt；
       ② 显示：页面还没跟上时按意图画（要停就停、要播就播），页面一跟上就作废、以页面为准。
     有上限，别撒谎太久：要停最多认 30 秒、要播最多认 8 秒；切歌/放完/用户在画面里自己操作立刻作废。
     补发（realPendKick）最多 4 次、间隔 ≥1.5 秒，只在页面报时就地判，不开常驻定时器。 */
  var PEND_STOP_MS = 30000;      // 要停：加载再慢也认这么久（用户点了暂停就是暂停）
  var PEND_GO_MS = 8000;         // 要播：别在真卡住时长时间画「播放中」
  /// M-454e：把「当前意图」写到 `<html data-want>` 上（stop / play / none）。
  /// 故意读 realPend() 而不是 wantPaused：意图过期（要播 8 秒、要停 30 秒）之后这里就该回到 none，
  /// 不然真机排查时看到的是「上一次的结果」，不是现在还算不算数。
  function wantMark() {
    var p = 0;
    try { p = realPend(); } catch (e) { p = 0; }
    try { document.documentElement.setAttribute('data-want', p < 0 ? 'stop' : (p > 0 ? 'play' : 'none')); } catch (e) {}
  }
  /// 记一次意图。注意真实状态用 pagePaused 那一路，这里只记「我们要的」。
  function realWant(pause) {
    REAL.wantPaused = !!pause;
    REAL.wantAt = Date.now();
    REAL.pendN = 0;
    REAL.pendAt = 0;
    // M-454d：把「我们要的」写到 DOM 上——真机排查时 frame_eval 在隔离世界里读不到 window 变量，
    // 但 DOM 属性两个世界共用，看 `<html data-want>` 就知道「要停」的意图还在不在。
    wantMark();
    return REAL.wantPaused;
  }
  function realWantClear() {
    REAL.wantAt = 0;
    REAL.pendN = 0;
    REAL.pendAt = 0;
    wantMark();
  }
  /// 还有没有「没被页面确认」的意图：-1 要停、1 要播、0 没有。
  function realPend() {
    if (!REAL.wantAt) return 0;
    var lim = REAL.wantPaused ? PEND_STOP_MS : PEND_GO_MS;
    if (Date.now() - REAL.wantAt > lim) return 0;
    return REAL.wantPaused ? -1 : 1;
  }
  /// 页面报时到了：意图跟页面还没对上就补发一次（最多 4 次、间隔 ≥1.5 秒）。
  /// 只在 loadedmetadata/canplay/playing/play/timeupdate 这些页面自己的时刻调，不自己开定时器。
  function realPendKick(d, kind) {
    var pend = realPend();
    if (!pend) { wantMark(); return; }
    if (kind !== 'loadedmetadata' && kind !== 'canplay' && kind !== 'playing' &&
        kind !== 'play' && kind !== 'timeupdate' && kind !== 'seeked') return;
    var pagePaused = !!d.paused;
    if ((pend < 0 && pagePaused) || (pend > 0 && !pagePaused)) {
      // M-454c：「要停」的意图页面停一次不算完（B 站换完文档会自己再起播），这里只续期；
      // 「要播」跟上了就算完成，清掉。
      if (pend < 0) { REAL.wantAt = Date.now(); REAL.pendN = 0; REAL.pendAt = 0; }
      else realWantClear();
      return;
    }
    if ((REAL.pendN || 0) >= 4) return;
    if (REAL.pendAt && Date.now() - REAL.pendAt < 1500) return;
    REAL.pendN = (REAL.pendN || 0) + 1;
    REAL.pendAt = Date.now();
    REAL.ctlAt = Date.now();              // 这次补发引起的报时不算「用户自己点的」
    if (pend < 0) {
      REAL.wantAt = Date.now();           // 补发也算一次意图，时限重新起算
      realApi('music_real_ctl', { webview: 'main', action: 'pause', value: 0 });
      rl('pend-pause', { n: REAL.pendN });
    } else {
      openSound('real', { why: 'pend' });
      rl('pend-play', { n: REAL.pendN });
    }
  }
  // #endregion 暂停恢复
  function realApply(t, dur, paused, vol, muted) {
    if (!realOn()) return;
    REAL.t = Number(t) || 0;
    REAL.dur = Number(dur) || 0;
    // M-454：页面报的播放态有两份——`seenPaused` 是页面自己说的（用来判「谁在响」），
    // `REAL.paused` 是条子画出来的（页面还没跟上我们的意图时按意图画）。
    var pagePaused = !!paused;
    var pend = realPend();
    if (pend && ((pend < 0 && !pagePaused) || (pend > 0 && pagePaused))) {
      REAL.paused = pend < 0;                        // 页面还没跟上：条子先按我们要的
    } else {
      if (pend < 0) {
        // M-454c：「要停」这件事页面停一次不算完——B 站换完文档会自己再起播（真机实测：
        // 我们的暂停落到页面 1 秒后它自己又播起来）。所以页面停着时只把意图续期、补发
        // 次数归零，等它真敢再播就再按一次；这不叫「跟上了就作废」。
        REAL.wantAt = Date.now();
        REAL.pendN = 0;
      } else if (pend > 0) {
        realWantClear();                             // 要播且页面已经在播：这条意图完成了
      }
      REAL.paused = pagePaused;
    }
    wantMark();                                      // M-454e：意图可能刚刚过期/完成，<html data-want> 跟着变
    // M-424：页面**自己报的**播放态单独记一份。`REAL.paused` 会被我们的闸门改写成「我们要的」，
    // 拿它判断「页面在不在响」会在试听刚起、还没 arm 的那几百毫秒里漏判（用户正好在这一步听到两首）。
    REAL.seenPaused = !!paused;
    REAL.seenAt = Date.now();
    REAL.at = perfNow();
    if (typeof vol === 'number') REAL.vol = vol;
    if (typeof muted === 'boolean') REAL.muted = muted;
    // M-342：位置也是 0 秒就写 0:00——原先 (t>0||dur>0) 的条件在「时长已知、位置还是 0」时
    // 会走 fmt(0) 画成 `-`，切歌后第 1.2 秒那一下就闪回 `-`（实测三处入口都这样）。
    // M-361：显示层再收一道 min(位置, 时长)——任何一路送来超出本集时长的数，屏幕上都不许
    // 出现「比总长还大」的时间（用户截图 268:13:54 / 2:27:27）。
    // M-408：B 站个别集的音频是残缺的（《仙逆》P49：视频轨 27260 秒、音频轨只有 654 秒，
    // 页面播放器按音频报时长）。判据就一条：页面报的可播长度比这一集表内时长短 5% 以上。
    // 认定后：条子按真实长度走、位置不许超过它、放完也不许自动翻别的集/别的视频，只说清原因。
    if (bookMode() && REAL.dur > 0) {
      var tgtG = Number(REAL.needPage) || 1;
      var wantBv = (S.cur && S.cur.bvid) || REAL.need;
      var pdG = abPartDurOf(wantBv, tgtG);
      // 先确认页面确实已经在要的那一集上（地址里的 p 对得上），否则换集那几百毫秒里
      // 上一集的时长会被拿来跟这一集比，凭空报一条「残缺集」。
      var mpG = String(REAL.lastUrl || '').match(/[?&]p=(\d+)/);
      var onP = mpG ? Number(mpG[1]) : 1;
      // 换集头两三秒页面还在旧文档上，会把上一集的时长报过来（实测 P1 的 3230 撞上 P50 的 26696），
      // 所以要求「切集后过了 2.5 秒」且「同一个时长连着报 3 次」才认定，别把正常集标成残缺。
      var candN = Math.abs((REAL.candDur || 0) - REAL.dur) < 1 ? (REAL.candN || 0) + 1 : 1;
      REAL.candDur = REAL.dur;
      REAL.candN = candN;
      var settled = Date.now() - (REAL.armFrom || 0) > 600;
      // M-437：**条子先按「页面报的这一集真实可播长度」走**——只要页面确实在这一集上、报的时长比这一集
      // 分P 表短 5% 以上，就是 M-408 说的残缺集（《仙逆》P49：表里 27261 秒，音频只有 654 秒），
      // 条子写 10:54，不许写 7 个半小时（那样进度条顶到头、拖到后面没声，用户会以为卡住）。
      // 这条不依赖后面那次 realId 复核：复核只负责打日志/落缓存，显示不用等它。
      REAL.pageShort = !!(settled && onP === tgtG && pdG > 0 && REAL.dur > 0 && REAL.dur < pdG * 0.95);
      // M-437：自愈——条子上如果还挂着「残缺」标记，而页面报的时长其实跟这一集的分P 表对得上，
      // 说明那个标记是别的集串过来的（实测《仙逆》P49 的 654 秒套到《凡人修仙传》P1 上，条子写 10:54），
      // 当场撤掉、顺手把缓存删了，条子立刻回到这一集的真实总长。
      if (REAL.trunc && pdG > 0 && onP === tgtG && REAL.dur >= pdG * 0.95) {
        REAL.trunc = false;
        REAL.truncDur = 0;
        REAL.truncStop = false;
        REAL.truncSaid = false;
        if (REAL.truncTimer) { clearInterval(REAL.truncTimer); REAL.truncTimer = 0; }
        truncDrop(wantBv, tgtG);
        rl('trunc-heal', { d: Math.round(REAL.dur), pd: Math.round(pdG) });
      }
      // M-437：连着 3 拍都报这个短时长，就先把「这一集音频残缺」记上——位置到 654 秒就按住、
      // 不许 B 站自己往后翻集，同时把这一集的可播长度落缓存给下次用（刷新/重启不用再量一遍）。
      if (REAL.pageShort && candN >= 3 && !REAL.trunc) {
        REAL.trunc = true;
        REAL.truncDur = REAL.dur;
        REAL.noFollowUntil = Date.now() + 30000;
        truncSave(wantBv, tgtG, REAL.dur);
        rl('trunc-short', { d: Math.round(REAL.dur), pd: Math.round(pdG) });
        // M-450b：这里不再弹「这一集只给了前 X，后面没有音频」——真到头时 abNextPart 会给一句
        // 「上一集只给了前 X，已经接着放下一集」，两句挨着弹像自相矛盾。说明只留后一句。
      }

      // M-411：光看「页面报的时长比表内短」不够——冷启动那次页面还在上一集，报的就是上一集的时长
      // （实测第 34 集先报 53:50＝第 1 集），会把正常集记成残缺集、条子从此只写 53:50。
      // 所以再问一次页面自己的 cid，确实是目标集这一集才认定。
      if (pdG > 0 && settled && candN >= 2 && onP === tgtG && REAL.dur < pdG * 0.95 && !REAL.truncCheck) {
        REAL.truncCheck = 1;
        var durAt = REAL.dur;
        realId(function (o) {
          REAL.truncCheck = 0;
          if (!o) return;
          var pp = Number(o.p) || 0;
          var cpp = Number(o.cp) || 0;
          var ok = pp === tgtG || (cpp > 0 && cpp === tgtG);
          if (!ok) return;                                  // 页面还没到这一集，别记
          // M-437：还要核「页面放的确实是这一本」——番剧/活动页的 bvid 不一定在地址里，但页面自己知道；
          // 核不上就不许把它的时长记成这一本的残缺（654 秒那个错就是这么串过去的）。
          if (o.bv && wantBv && String(o.bv) !== String(wantBv)) { rl('trunc-bv-miss', { got: o.bv }); return; }
          if (Math.abs((Number(o.d) || 0) - durAt) > 5) return;
          REAL.trunc = true;
          REAL.truncDur = durAt;
          REAL.noFollowUntil = Date.now() + 30000;          // 判成残缺后 30 秒内不跟页面自己换的集
          truncSave(wantBv, tgtG, durAt);
          rl('trunc', { d: Math.round(durAt), pd: Math.round(pdG) });
          // M-450b：同上面那条，说明只留 abNextPart 的「上一集只给了前 X，已经接着放下一集」
        });
      }
      // 这个标记不在这里撤：撤了以后页面一跳到别的集（S.pg 也跟着变）就再也对不上，
      // 「不跟它跳」那条守卫等于没装。每次换集/换歌由 cutPaint 清掉。
    }
    // M-406：听书里条子的总长一律是「这一集的真实时长」（分P 表）。
    // M-408：这一集音频残缺时（页面能播的就是短的），条子按真实可播长度走。
    var pdBar = bookMode() ? abPartDurOf((S.cur && S.cur.bvid) || REAL.need, Number(REAL.needPage) || Number(S.pg) || 1) : 0;
    // M-437：截断长度只在这一集「确实比表内时长短一大截」时才当总长。缓存里那个数如果没有比这一集
    // 的分P 时长小 5% 以上，就说明它是别的集带过来的，一律不当真（条子宁可写这一集的真实总长）。
    var trOK = REAL.trunc && REAL.truncDur > 0 && (pdBar <= 0 || REAL.truncDur < pdBar * 0.95);
    var barDur = trOK ? REAL.truncDur
      : (REAL.pageShort && REAL.dur > 0 && (pdBar <= 0 || REAL.dur < pdBar)
        ? REAL.dur                                   // M-437：这一集页面报的就是短的，按它显示
        : (pdBar > 0 ? pdBar : REAL.dur));
    // M-408：残缺集放到「能播的尽头」就按住——再放 B 站就会自己往后翻集、或者从头再放一遍，
    // 用户听到的就不是这一集了。判断交给下面那个 300ms 的看门计时器（推送不一定正好落在放完那一刻）。
    // M-408：推送不一定恰好落在放完那一刻，所以另起一个看门计时器，每 300ms 判一次，
    // 到这一集能播的尽头就按住（只按一次），不给 B 站自己往后翻集/从头再放的机会。
    if (REAL.trunc && REAL.truncDur > 0 && !REAL.truncTimer) {
      REAL.truncTimer = setInterval(function () {
        if (!REAL.trunc || REAL.truncDur <= 0) {
          if (REAL.truncTimer) { clearInterval(REAL.truncTimer); REAL.truncTimer = 0; }
          return;
        }
        // 位置又回到中间（比如刚开播、或 B 站从头再放），说明上一次「到头了」的判断作废，重新武装
        if (REAL.truncStop && REAL.t < REAL.truncDur - 5) REAL.truncStop = false;
        if (!REAL.paused && REAL.t >= REAL.truncDur - 1.5) {
          if (!REAL.truncStop) {
            REAL.truncStop = true;
            rl('truncStop', { t: Math.round(REAL.t) });
            // M-450：能播的那段走完就是这一集听完了，按正常播放前进（听书＝同一本书的下一集，
            // 那句「上一集只给了前 X」由 abNextPart 给）。已经是最后一集才按住不出声。
            // 页面自己往后翻集那种乱翻仍由 noFollow 那套掰回来，这条不受影响。
            if (abNextPart(true)) return;
            realCtl('pause');
            if (pmBook() || abOpenPl()) { bookStop(); return; }
            toast('这一集到 ' + fmt(REAL.truncDur) + ' 就没有了（B 站给的音频只有这么长）');
          }
        }
      }, 300);
    }
    var cShow = REAL.dur > 0 ? Math.min(REAL.t, REAL.dur) : REAL.t;
    // M-450b：听书最后一集放完（bookStop）之后页面还会报 0 秒/0 位置——条子按「这一集的末尾」写死，
    // 不许跳回 0:00（用户口径：说好条子不动）。
    if (REAL.bookEnded && barDur > 0) cShow = barDur;
    if (el('cur')) el('cur').textContent = cShow > 0 ? fmt(cShow) : '0:00';
    if (el('dur') && barDur > 0) el('dur').textContent = fmt(barDur);
    var bar = el('pbar');
    // M-343：用户刚点了条子、页面还在换文档/加载时，它会先报 0 秒（旧文档还没换掉的那几拍，
    // 或者新文档刚起来 position 仍是 0）。那几拍按用户挑的位置画，别把条子弹回 0:00（实测 284~834ms 回弹）。
    var tv = seekView(REAL.t);
    if (barDur > 0 && tv > barDur) tv = barDur;    // M-361：占位值也不许超过本集时长（M-406 改按 barDur）
    if (tv !== REAL.t && !REAL.bookEnded) {
      if (el('cur')) el('cur').textContent = tv > 0 ? fmt(tv) : '0:00';
      if (el('pfill') && barDur > 0) el('pfill').style.width = Math.min(100, tv / barDur * 100) + '%';
    }
    if (bar && !bar.classList.contains('is-drag') && tv === REAL.t) {
      el('pfill').style.width = barDur > 0 ? Math.min(100, (REAL.bookEnded ? barDur : REAL.t) / barDur * 100) + '%' : '0%';
    }
    paintPlaying(!REAL.paused);
    var s = el('vol');
    if (s && typeof vol === 'number') s.value = String(Math.round(Math.max(0, Math.min(1, REAL.vol)) * 100));
    syncMute();
  }
  /// M-450b：这一拍报时到底是不是「我们已经换到的这一集」——切集后旧文档还会响约两秒，
  /// 它报的时长/位置都是上一集的。判据跟残缺判定那条(realApply 里的 onP === tgtG)同一份口径：
  /// 地址里的 p 得是我们点名要的那一集；或者位置明显回落到切集前 30 秒以上（新文档从头起）。
  /// 认不出来的一拍，不许参与「收尾前 1 秒切走」和残缺判定。
  function realOnTarget(d) {
    if (!d) return false;
    var tgt = Number(REAL.needPage) || 1;
    var mp = d.url ? String(d.url).match(/[?&]p=(\d+)/) : null;
    var got = mp ? Number(mp[1]) : 1;
    if (got === tgt) return true;
    var cutT = Number(REAL.cutT) || 0;
    var t = Number(d.t);
    if (cutT > 30 && t >= 0 && t < cutT - 30) return true;   // 新文档从开头起，位置回落一大截
    return false;
  }
  /// M-450b：换集之后的兜底校准。旧文档那几拍被丢掉、新文档又没武装时，条子会一直冻在 0:00：
  /// 5 秒后拿后端 `music_real_state` 读一次真状态，位置/时长/播放态摆上去，armed 补上。
  /// 一次就够；页面报的 p 不是我们要的那一集就不动（别把错页当成本集），失败也不重试、不连跳。
  function realCalibOnce(stamp) {
    if (!realOn() || !stamp || CUT.at !== stamp) return;      // 期间又切了歌，这一跳作废
    if (REAL.at && Date.now() - REAL.at < 3000) return;       // 这期间已经有新报时了，不必校准
    realApi('music_real_state').then(function (d) {
      if (!d || CUT.at !== stamp) return;
      var mp = String(d.url || '').match(/[?&]p=(\d+)/);
      var got = mp ? Number(mp[1]) : 1;
      if (got !== (Number(REAL.needPage) || 1)) { rl('calib-off', { p: got }); return; }
      if (!(Number(d.dur) > 0)) return;
      REAL.armed = true;
      rl('calib', { t: Math.round(Number(d.t) || 0), d: Math.round(Number(d.dur) || 0) });
      realApply(d.t, d.dur, !!d.paused,
        typeof d.vol === 'number' ? d.vol : undefined,
        typeof d.muted === 'boolean' ? d.muted : undefined);
    });
  }
  /// M-437：换书/换集之后，画面把新文档挂上来了，可它自己是「暂停」的——B 站换 P、换视频都不
  /// 会替我们按下播放，我们这边只是把 iframe 换了个地址，于是「一集放完就没声了」，条子停在 0:00。
  /// 所以要主动催一下：认定页面已经在要的那一集上、且它自己没在放，就发一次 play（最多几次，
  /// 间隔拉开，别一直戳）。催的动作也记进 REAL.ctlAt，免得被当成「用户自己点的播放」。
  function realBootPlay(d) {
    if (!realOn() || !REAL.armed) return;
    if (!(Number(d && d.dur) > 0)) return;              // 页面还没读到时长，这拍不算数
    if (!(Number(d && d.t) < 3)) return;                // 已经在放着了（位置在走），不必催
    if (!d.paused) return;                              // 页面自己说在放，不催
    if (REAL.wantPaused) return;                        // 我们自己要求停着（试听退出/放完收拾/用户按了暂停），别唱反调
    // 只在刚换完之后那 20 秒里催：过了这个窗口页面还没起来，多半是别的原因（等它自己报或者让人点），
    // 别在用户手上这首已经放到一半时突然按下播放
    if (!REAL.cutAt || Date.now() - REAL.cutAt > 20000) return;
    var n = Number(REAL.playN) || 0;
    if (n >= 4) return;
    // 同一次切歌里催过的地方别太密：第 1 次立刻，往后 1.5 秒一次
    if (REAL.playAt && Date.now() - REAL.playAt < 1500) return;
    REAL.playN = n + 1;
    REAL.playAt = Date.now();
    REAL.ctlAt = Date.now();
    REAL.wantPaused = false;
    realCtl('play');
    rl('boot-play', { n: REAL.playN, t: Math.round(Number(d.t) || 0) });
  }
  /// M-453：单曲循环在真页面上「从头再放这一首」。
  /// 以前真页面这条路上只判「听书→下一集 / 否则→下一首」，把 `S.mode === 2` 漏了：
  /// 单曲循环一首放完就被当成列表循环跳到别的歌（用户报的「单曲循环播完变成别的了」）。
  /// 本地音频那条路一直有（`au` 的 ended 里 M-424 那句），所以只有画面那条出错。
  function realLoopGo() {
    if (!realOn()) return;
    REAL.advAt = Date.now();                            // 同一首只处理一次，别被连着几拍报时重复触发
    REAL.forceZero = false;
    REAL.wantPaused = false;
    REAL.ctlAt = Date.now();
    REAL.truncCheck = 0;
    realCtl('seek', 0);
    openSound('real', { why: 'loop' });                 // 走统一出声的口子：发 play、画成播放中
    REAL.t = 0;
    REAL.paused = false;
    barSeat(0);
    paintPlaying(true);
    rl('loop', { bvid: (S.cur && S.cur.bvid) || '', pg: Number(S.pg) || 1, dur: REAL.dur });
    setTimeout(function () { if (Date.now() - (REAL.advAt || 0) >= 1000) REAL.advAt = 0; }, 1400);
  }
  /* ── M-454c：给「用户真的在画面里按过」留证据 ─────────────────────────────
     B 站换文档后自己起播（B 站自己的 autoplay / 续播）在推送里长成 `kind:'play'`，
     跟用户在画面里点播放**一模一样**。以前那条 flipped 就是拿「报时跟我想要的反着来」
     当证据，于是「用户按下暂停 → 页面自己又播起来」被当成用户操作，把「要停」的意图清掉，
     条子弹回播放中（M-454 真机复现的就是这一下）。
     现在改成要有真手势：页面里装一个只记时间的监听，`isTrusted` 的真手势才记，
     需要时用 music_real_eval 取一次；只有「这份报时器前后 3 秒内真有手势」才认用户操作。
     只记时间、不拦事件、不改页面行为。 */
  var UI_HOOK_JS = '(function(){if(window.__daliUiAt!==undefined)return "have";' +
    'window.__daliUiAt=0;var mark=function(e){try{if(e&&e.isTrusted)window.__daliUiAt=Date.now();}catch(x){}};' +
    'document.addEventListener("pointerdown",mark,true);' +
    'document.addEventListener("click",mark,true);' +
    'document.addEventListener("keydown",mark,true);return "ok";})()';
  function realUiHook() {
    if (!realOn()) return;
    realApi('music_real_eval', { webview: 'main', js: UI_HOOK_JS }).catch(function () {});
  }
  /// 取一次页面记下的「最后一次真手势」时间戳（毫秒）；取不到给 0
  function realUiAt(cb) {
    realApi('music_real_eval', { webview: 'main', js: '(window.__daliUiAt||0)' }).then(function (r) {
      var raw = r && (r.result !== undefined ? r.result : r);
      var n = Number(raw);
      try { cb(n > 0 ? n : 0); } catch (e) {}
    });
  }
  // #region 进度上报
  // 真页面每报一拍（timeupdate/play/pause…）都进 onRealPush：先认「这是不是这一首的页面」，
  // 再决定收不收这一拍、要不要掰回本集、要不要续读，最后交给 realApply 摆到播放条上。
  function onRealPush(d) {
    if (!realOn()) return;
    var kind = String(d.kind || '');
    // M-341：换歌时**上一页**的监听还会多响几百毫秒（文档还没换掉）。那些报时是旧视频的，
    // 一旦收下就会把旧时间摆到界面上，更要紧的是它让补挂逻辑误以为「已经收到事件」而停手，
    // 于是新页面永远没被装上推送——用户看到的就是「点歌后进度条一动不动」。
    // 所以先按页面地址认领：不是当前这首的报时一律丢掉。
    // M-417：B 站把 /video/BV… 转到不带 BV 的地址时（番剧单集 /bangumi/play/ep…），上面这条判据
    // 会把每一拍都当「旧页面的报时」丢掉——条子不动、遮罩也不撤。现在认「地址含这一首的 BV」或
    // 「就是这一首被转到的那个地址」；第一次认领时页面报的时长还要和这一首对得上。
    if (REAL.need && d.url && !realPageIsMine(d.url, true, d.dur)) return;
    REAL.lastUrl = d.url || REAL.lastUrl;   // M-404：记下页面自己报的地址，续读前先核对是不是这一集
    // M-408：页面自己换了集（用户在画面里点「下一集」，或 B 站把这一集能播的那段放完自动连播）——
    // 它报上来的 p 就是现在真正在放的那一集，认下来。不认的话 needPage 一直卡在旧集：
    // 这一拍的地址就「对不上」，位置与总长都不再更新，条子永远停在旧集的 0:00。
    // M-406：正等着落到「第 N 集」的时候不许认（页面这一拍报的 p 还是旧集的），
    // 否则会先把目标改回旧集，紧接着把那颗 7 小时的位置发给旧文档——用户看到的就是
    // 「第一次跳过去内容完全不对、第二次才正常」。切集后 15 秒内一律不认。
    var justCut = REAL.cutAt && Date.now() - REAL.cutAt < 15000;
    var mpNow = d.url ? String(d.url).match(/[?&]p=(\d+)/) : null;
    var pNow = mpNow ? Number(mpNow[1]) : 1;
    if (d.url && REAL.need) rl('push', { p: pNow, need: REAL.needPage, tr: REAL.trunc, d: Math.round(Number(d.dur) || 0) });
    // M-406：B 站自己把集切走（地址上带 spm_id_from=…player.switch），切完报上来的 p 不是我们要的。
    // 只要还在「我们发起换集」的窗口里，就把它掰回目标集重挂一次（最多两次）——两集时长只差 2% 时，
    // 光靠时长比对分不开，位置于是落在错的那一集上（用户：第一次跳过去内容完全不对）。
    if (d.url && REAL.need && realPageIsMine(d.url, false)) {
      // M-408：页面自己换了集（B 站残缺集放完会往后翻、或点了它自己的选集）——不认这一拍。
      // 实测「点它自己的选集 + 重挂 iframe」会把 P49 一路带到 P50/P51，比不动更糟。
      // 残缺集另做一套：把画面掰回我们点名的那一集（最多两次），掰不回来就暂停并明说一句，
      // 条子的集号与总长在任何情况下都不跟着它翻。
      if (pNow !== REAL.needPage) {
        var noFollow = (REAL.noFollowUntil && Date.now() < REAL.noFollowUntil) || REAL.trunc;
        if (REAL.trunc) {
          var pinKey = REAL.need + ':' + REAL.needPage;
          if (REAL.pinFor !== pinKey) { REAL.pinFor = pinKey; REAL.pinTries = 0; REAL.pinSaid = false; }
          if ((REAL.pinTries || 0) < 2) {
            REAL.pinTries = (REAL.pinTries || 0) + 1;
            REAL.resume = 0;
            rl('pin', { to: REAL.needPage, n: REAL.pinTries });
            embedMount(REAL.need, false, REAL.needPage);
            realPickPart(REAL.needPage);
          } else if (!REAL.pinSaid) {
            REAL.pinSaid = true;
            rl('pinStop', { from: pNow });
            realCtl('pause');
            toast('这一集 B 站只给了前 ' + fmt(REAL.truncDur || REAL.dur) + '，后面没有音频；画面想往后翻，给它按住了');
          }
        } else if (!noFollow) {
          rl('adopt', { from: REAL.needPage, to: pNow });
        }
        return;
      }
    }
    if (d.url && REAL.need && realPageIsMine(d.url, false) && !(REAL.resume > 0 || justCut)) {
      if (pNow !== REAL.needPage) {
        REAL.needPage = pNow;
        S.pg = pNow;
        REAL.resume = 0;          // 换集了，旧集欠着的那颗 seek 作废
        REAL.forceZero = false;
        var psNow = abPartsOf(REAL.need);
        if (psNow && psNow[pNow - 1] && psNow[pNow - 1].part) S.abPartName = psNow[pNow - 1].part;
        if (psNow && psNow.length) { abPickFill(psNow); pgBadgePaint(); }   // 条子上那枚「第 N P」跟着换（M-439：播放条那枚也换）
      }
    }
    // M-352：同一本书换集时 bvid 一样，上面那条分不开新旧页——上一集的旧文档还会多响一两拍。
    // 只在「新文档还没挂上」的 4 秒窗口里按 p 拒（过了窗口就一律按 bvid 认，别把自动连播挡住）；
    // 否则这一拍会先把 REAL.armed 置上，补挂逻辑从此停手，条子就冻在 0:00。
    // M-404：还欠着一次「跳到第 N 集」的时候，p 对不上的报时一律不收（不再限 4 秒窗口）。
    // 以前过了窗口就把上一集的旧文档当成新页面挂上，续读那颗 7 小时的 seek 就发到了旧文档上。
    if (REAL.needPage > 1 && d.url && (REAL.resume > 0 || (!REAL.armed && Date.now() - REAL.armFrom < 8000))) {
      // 没有 p 参数就是第 1 P（从搜索/首页点开时地址本来就不带 ?p=），
      // 早先只挡「p 对不上」，缺 p 的那一拍被当成新页面收下 → REAL.armed 误置上、补挂从此停手。
      var mpStale = String(d.url).match(/[?&]p=(\d+)/);
      var gotP = mpStale ? Number(mpStale[1]) : 1;
      if (gotP !== REAL.needPage) return;
    }
    // M-352：只有「地址确实是这一首这一集」的推送才算挂上了。带空 url 或旧地址的那一拍
    // 一旦把 REAL.armed 置上，补挂逻辑就再也不会去装监听，条子永久冻在 0:00（实测从搜索
    // 点开 77 P 的书换到 P5：15 秒里只补挂过 1 次，之后一次都没有）。
    if (!REAL.armed && (!d.url || realHrefStale(d.url))) return;
    REAL.lastEvAt = Date.now();
    if (!REAL.armed) { REAL.armed = true; applyRealPage(); }
    stallNotePage(d.t);                               // M-416：画面自己报的位置在涨，就算「有动静」
    // M-437：画面真的走起来了，就把「10 秒没动静 / 已跳到下一首」这类通报收掉。以前只有本地
    // 播放器报 playing 才收，真页面这条路根本不走它，于是那行字一直挂到下一次切歌。
    if (!d.paused && Number(d.t) > 0.3 && (playWarn.mode === 'slow' || playWarn.mode === 'skip')) hideWarn();
    if (!d.paused) sndCheck('real-play');             // M-424：页面自己开声也过一次闸门自检
    // M-368：撤遮罩之后，页面第一次报出 t>0 就是「实际起播」——时间线第六个时刻，由页面自己报，不轮询
    if (MASK.revealedAt && !MASK.playLogged && Number(d.t) > 0) {
      MASK.playLogged = 1;
      maskLog('实际起播');
    }
    // M-364：新文档（换歌/换集/换页）一挂上就重新注入「只留视频本体」的样式，按地址只注一次
    realSkin(d.url);
    // M-454c：每份文档装一次手势监听（用它给「用户在画面里按过」作证据）
    if (d.url && d.url !== REAL.uiFor) { REAL.uiFor = d.url; realUiHook(); }
    if (REAL.resume > 0) realResumeGo();   // M-359：续读的位置等页面挂上再跳
    realBootPlay(d);                       // M-437：换集/换书后页面自己是暂停的，催它开声
    realPendKick(d, kind);                 // M-454：用户点了暂停/播放而页面还没跟上，就地补发一次
    // M-343：真页面的缓冲状态只看它自己报的事件——waiting 起，能播或往前走就灭
    if (kind === 'waiting') buffering(true);
    else if (kind === 'playing' || kind === 'play' || kind === 'canplay' ||
             kind === 'seeked' || kind === 'timeupdate') buffering(false);
    // M-343：刚才点了进度条但推送还没装上的，挂上就把那一下跳转补上
    if (seekPend) flushSeekPend();
    // M-343：画面自己报「已缓冲到哪」（同一条注入脚本读的 `video.buffered`），拿它画缓冲层
    if (Number(d.buf) > 0) noteExtBuf(Number(d.buf), Number(d.dur) || REAL.dur);
    // M-342：切歌后的画面必须先落到第 0 秒。它这时候报的位置只用来判断「该发 seek 了没」，
    // 界面上仍是我们写死的 0:00——播放条为主、画面为从。
    realZero(d.t);
    // M-344：B 站自己的续播记忆会在开头之后晚一步插进来，这里把它顶回去
    realGuard(d.t, kind, !!d.paused);
    // M-344：用户在画面里自己点了播放/暂停＝他的意图，看护整条立刻收手（不是只认进度条）。
    // 只认「跟我们要的状态相反」的那种报时：我们刚要它播、它报 play，那是它自己跟着执行，
    // 不是用户点的（B 站换文档时自己会先报一个 play，以前就是被这个把看护骗关了）。
    if (kind === 'play' || kind === 'pause') {
      var flipped = (kind === 'play' && REAL.wantPaused === true) ||
                    (kind === 'pause' && REAL.wantPaused === false);
      if (flipped && REAL.guardOK && REAL.cutAt &&
          Date.now() - REAL.cutAt > 1500 && Date.now() - (REAL.ctlAt || 0) > 700) {
        // M-454c：不靠「报时反着来」猜了——先问页面「3 秒内真有手指按过吗」。
        // 有：是用户操作，清意图、按他按的算；没有：当页面自己起播，意图留着交给 realPendKick 补发。
        if (!REAL.flipQ) {
          REAL.flipQ = 1;
          (function (k) {
            realUiAt(function (at) {
              REAL.flipQ = 0;
              if (!at || Date.now() - at > 3000) return;      // 没证据：页面自己起播，别动我们的意图
              REAL.userOp = true;
              REAL.guardUntil = 0;
              realWantClear();
              REAL.wantPaused = (k === 'pause');
              rl('ui-op', { k: k, ago: Math.round(Date.now() - at) });
            });
          })(kind);
        }
      }
    }
    var zt = REAL.forceZero ? 0 : d.t;
    var zdr = REAL.forceZero ? REAL.dur : d.dur;
    var zp = REAL.forceZero ? false : d.paused;
    // 拖动跟手期间别让页面的报时把条子拽回去（松手才发跳转，见进度条 pointerup）
    if (kind === 'timeupdate' && el('pbar') && el('pbar').classList.contains('is-drag')) return;
    // M-454：放完了这条报时是结果，不是「页面还落后于我们的意图」——先作废意图，
    // 否则条子会按「要播」的意图扛着，播完了还画成播放中。
    if (kind === 'ended') realWantClear();
    realApply(zt, zdr, zp, typeof d.vol === 'number' ? d.vol : undefined,
      typeof d.muted === 'boolean' ? d.muted : undefined);
    if (kind === 'ended') {
      REAL.paused = true;
      paintPlaying(false);
      // M-435：试听那首自己放完——条子留在它身上（停在末尾、不出声），不往下跳
      if (TMPQ.on) { tmpFinish(); return; }
      // M-453：单曲循环放完就重放这一首（以前这里漏判，播完直接跳下一首）
      if (S.mode === 2) { realLoopGo(); return; }
      // M-342：真页面没人替我们数「放完了」，以前只有旧嵌入页那套 tick 会走到下一首；
      // 这里按页面自己报的 ended 走一步（一次结束只走一条，切歌时清掉）。
      if (!REAL.advAt) {
        REAL.advAt = Date.now();
        setTimeout(function () {
          REAL.advAt = 0;
          if (!realOn() ) return;
          // M-450：残缺集也照常前进（上一集那句提示在 abNextPart 里给），不再在这里拦住
          if (abNextPart(true)) return;       // M-403：听书先放下一集
          nextTrack(true);
        }, 400);
      }
    }
    // M-354：真页面播到收尾前 1 秒就切走——B 站到最后一秒会在画面上盖一层「更多视频」推荐，
    // 那一层露出来很难看（旧嵌入页是 `embedTick` 里那句 `ct >= du - 1` 干的，真页面不跑 tick，
    // 所以以前要等它自己报 ended 才切）。这里用页面自己的报时判，不自己开定时器。
    // M-453：单曲循环也走这条，只是「切走」变成「回到 0 再放这一首」——不然要等它报 ended，
    // 那一层推荐已经露出来了。
    if (realOn() && kind === 'timeupdate' && !TMPQ.on &&
        !REAL.forceZero && !d.paused && Number(d.dur) > 2 &&
        Number(d.t) >= Number(d.dur) - 1 && !REAL.advAt && !REAL.trunc &&
        realOnTarget(d) &&                       // M-450b：旧文档那两拍报的「到头了」不算，别连跳两集
        Date.now() - (CUT.at || 0) > 1500) {
      REAL.advAt = Date.now();
      if (S.mode === 2) { realLoopGo(); return; }   // M-453：单曲循环，从头再放这一首
      if (abNextPart(true)) return;         // M-403：听书先放下一集
      nextTrack(true);
    }
  }
  // #endregion 进度上报
  /// M-344 收口版：把「B 站自己的续播记忆」按回去，不靠「跳远」这种差值去猜。
  /// 真页面换文档后它的顺序是：先按账号记的「上次看到哪」摆好位置，加载完再恢复一次，
  /// 这两下都可能落在我们下发 seek 0 之后——所以不去抢时间点，**每个该判的时刻都判一次**：
  ///   loadedmetadata / canplay / 首个 timeupdate / 每次 seeked（它自己恢复也算一次 seeked），
  ///   再加上 M-345 起的「每次页面报时」（timeupdate 推送）——切歌后 12 秒内每一条报时都判。
  /// 判决只有一条：这一刻位置不在 0（`> 2` 秒）就立刻 `seek 0`+`play`，最多 4 次、间隔 ≥600ms。
  /// 页面报时是它自己发的事件，不是我们开定时器轮询；8 秒那一下只是兜底，12 秒窗口到期彻底收手。
  /// M-454d：看护/归零这两条「我们替你按回 0 再开声」的动作，**不许盖掉用户按下的暂停**。
  /// 真机复现（经理三次打回的那一条）：350ms 时按暂停 → 意图记下、页面真的停了；紧接着
  /// arm 之后 realZero/realGuard 照旧 `openSound('real')` 开声，而 openSound 走 realCtl('play')，
  /// 里面一句 realWant(false) 就把「要停」清掉了——页面被我们自己推起来，意图也没了，
  /// 条子于是跟着页面弹回播放中，后面一次都不会再按回去。
  /// 所以这两条只在「没有『要停』的意图」时才开声；要停的时候只做 seek，不出声。
  function realGuardPlay(why) {
    if (realPend() < 0) { rl('hold-pause', { why: why }); return; }
    openSound('real', { why: why });
  }
  function realGuard(t, kind, paused) {
    if (NOAUTO) return;                                // M-431：退出试听期间不许自动补播
    if (!REAL.guardUntil) return;
    var now = Date.now();
    if (REAL.userOp) { REAL.guardUntil = 0; return; }   // 用户自己动过：整条收手
    if (now > REAL.guardUntil) {
      // 兜底：一个时刻都没能确认落在开头，临走前再按一次（用户已经自己动过就整个关掉，不按）
      if (!REAL.guardOK && REAL.cutAt && REAL.guardN < 4 && !REAL.userOp) {
        REAL.guardN++;
        REAL.guardAt = now;
        realCtl('seek', 0);
        realGuardPlay('guard');
        REAL.t = 0;
        REAL.forceZero = true;
        REAL.cutAt = now;
        REAL.zeroN = 0;
        REAL.zeroAt = 0;
      }
      REAL.guardUntil = 0;
      return;
    }
    var tt = Number(t) || 0;
    // 上一拍只记「判过的位置」——否则 seeking/waiting 这类中间推送会先把 100 秒写进来，
    // 等真正的报时到达时上一拍已经是 100，就看不出「突然跳远」了（踩过）。
    var prev = REAL.guardLast;
    // 8 秒那一下兜底：到了 8 秒还没确认落位（页面加载特别慢、时刻全落在报时里），先按一次，
    // 别等到 12 秒窗口过期才动。已经落位、或位置本来就在开头，就不按。
    if (!REAL.guardBk && REAL.guardFrom && now - REAL.guardFrom > 8000) {
      REAL.guardBk = true;
      if (!REAL.guardOK && REAL.guardN < 4 && tt > 2) {
        REAL.guardN++;
        REAL.guardAt = now;
        realCtl('seek', 0);
        if (!paused) realGuardPlay('guard');
        REAL.t = 0;
        REAL.forceZero = true;
        REAL.cutAt = now;
        REAL.zeroN = 0;
        REAL.zeroAt = 0;
        return;
      }
    }
    var hit = '';
    if (kind === 'loadedmetadata') { if (!REAL.mkMeta) { REAL.mkMeta = true; hit = 'loadedmetadata'; } }
    else if (kind === 'canplay') { if (!REAL.mkCanplay) { REAL.mkCanplay = true; hit = 'canplay'; } }
    else if (kind === 'timeupdate') {
      // 第一拍单独记名；之后的每一条报时都还要判（M-345：页面报时驱动，不赌时刻）
      hit = REAL.mkFirstTu ? '报时' : '首个 timeupdate';
      REAL.mkFirstTu = true;
    }
    else if (kind === 'seeked') { REAL.mkSeeked = true; hit = 'seeked'; }   // seeked 每次都判：它的恢复就是一次 seek
    if (!hit) return;
    if (Number(t) >= 0) REAL.guardLast = tt;   // 只把判过的位置记成「上一拍」
    // 时刻到了、位置就在开头 → 记「已落位」
    if (!(tt > 2)) { REAL.guardOK = true; }
    else {
      // 「报时」这一路只在两种情况下按回 0：一是还没确认落位（它一上来就把位置摆过了头），
      // 二是已经落位之后又突然跳到更后面（它的续播恢复晚到了）。正常播放每秒 +1 秒，不会触发。
      if (hit === '报时' && REAL.guardOK && !(prev >= 0 && tt > prev + 3)) return;
      // 时刻到了却不在开头 = 它的续播记忆把它摆走了，按回 0
      if (REAL.guardN >= 4) { REAL.guardUntil = 0; return; }
      if (REAL.guardAt && now - REAL.guardAt < 600) return;
      REAL.guardN++;
      REAL.guardAt = now;
      realCtl('seek', 0);
      if (!paused) realGuardPlay('guard');
      REAL.t = 0;
      REAL.forceZero = true;
      REAL.cutAt = now;
      REAL.zeroN = 0;
      REAL.zeroAt = 0;
      return;
    }
    // M-344：**不许在这里提前收工**。B 站的恢复常常在我们「已经确认落在开头」之后才来
    // （它加载完自己的观看记录再跳一次），提前关窗就正好漏掉第二下。
    // 所以这些时刻只负责「尽早按回去」，整段监听到 12 秒窗口自然到期为止。
  }
  /// M-342：把换歌后的画面压回第 0 秒。换歌=换文档，必须等它真报上来才发命令；
  /// 靠页面自己的报时驱动（每收到一次问一次，最多 6 次、间隔 700ms），不新增轮询。
  /// 落到 2 秒以内就算落位、交回真实位置；6 秒还没落位就兜底交回页面，别一直顶着。
  function realZero(t) {
    if (NOAUTO) return;                                // M-431：退出试听期间不许自动补播
    if (!REAL.forceZero) return;
    var tt = Number(t) || 0;
    // 已经在开头了（或者根本没在放）：落位，之后位置就交回真实值
    if (!(tt > 2)) { REAL.forceZero = false; return; }
    // 兜底两处都要把 forceZero 放下——只 return 不收手的话，界面会被永远钉在 0:00，
    // 实测「歌单里点播」那次就是这样：画面在别的位置正常播，条子却一直 0:00、进度条 0%。
    if (!REAL.cutAt || Date.now() - REAL.cutAt > 6000) { REAL.forceZero = false; return; }
    if (REAL.zeroN >= 6) { REAL.forceZero = false; return; }
    if (REAL.zeroAt && Date.now() - REAL.zeroAt < 700) return;
    REAL.zeroN++;
    REAL.zeroAt = Date.now();
    realCtl('seek', 0);
    realGuardPlay('zero');
  }
  /// M-417：地址认页的三个小工具。
  /// B 站会把 /video/BV… 转走：番剧单集 → /bangumi/play/ep2638641（地址里一个 BV 都没有）、
  /// 六耳那种活动页 → /festival/2025bnj?bvid=BV…（地址里还带着 BV，侥幸能过）。所以「这一页是不是
  /// 这一首」要么带这一首的 BV，要么就是这一首被转到的那个地址——第一次见到时记进 REAL.alias。
  var REAL_ALIAS_USED = {};   // 这条地址已经认给哪一首了（换歌时旧页面不许认到新歌头上）
  function realUrlPath(href) {
    var h = String(href || '');
    var m = h.match(/^[a-z]+:\/\/[^\/?#]+(\/[^?#]*)/i);
    var p = m ? m[1] : h.split('?')[0].split('#')[0];
    p = String(p || '').toLowerCase().replace(/\/+$/, '');
    return p || '/';
  }
  function realUrlIsBili(href) { return /^[a-z]+:\/\/([^\/?#]*\.)?bilibili\.com([\/?#]|$)/i.test(String(href || '')); }
  function realUrlHasBv(href) { return /bv[0-9a-z]{10}/i.test(String(href || '')); }
  /// 这一拍报的地址是不是当前这一首的页面。learn=true 时允许认领「被转到的那个地址」。
  function realPageIsMine(href, learn, dur) {
    var h = String(href || '');
    if (!h || !REAL.need) return false;
    if (h.indexOf(REAL.need) >= 0) return true;
    var al = REAL.alias;
    if (al && realUrlPath(h) === al) return true;
    if (!learn) return false;
    // 认领要收紧，否则换歌那一下旧文档的报时会被认成新页面，从此把所有真报时都扔掉：
    // ① 是 B 站页面 ② 地址里一个 BV 都没有（带 BV 就是别的视频）③ 不是上一首报过的地址
    // ④ 只在刚挂上这一首的 20 秒里认 ⑤ 这条地址没被别的歌认领过
    // ⑥ 知道这一首多长时，页面报的时长要对得上（挡住旧文档那几拍）
    if (!realUrlIsBili(h) || realUrlHasBv(h)) return false;
    var t = realUrlPath(h);
    if (!t || t === '/' || t.indexOf('/video') === 0) return false;
    if (REAL.prevUrl && realUrlPath(REAL.prevUrl) === t) return false;
    if (!REAL.armFrom || Date.now() - REAL.armFrom > 20000) return false;
    if (REAL_ALIAS_USED[t] && REAL_ALIAS_USED[t] !== REAL.need) return false;
    var mineDur = Number(REAL.dur || (S.cur && S.cur.duration) || 0);
    var pageDur = Number(dur || 0);
    if (mineDur > 30 && pageDur > 30 && Math.abs(pageDur - mineDur) > mineDur * 0.08) return false;
    REAL.alias = t;
    REAL_ALIAS_USED[t] = REAL.need;
    rl('alias', { url: h.slice(0, 120), d: Math.round(pageDur) });
    // 遮罩那侧也认这个地址：它一开始只按 BV 认页，番剧页永远判「不是这一首」，于是永远不撤。
    try { if (MASK.up) { maskLog('认领转到的页面'); maskWatch(''); } } catch (e) {}
    return true;
  }
  /// M-352：判断内核这次把监听装进了「不是我要的那一页」。
  /// M-341 只按 bvid 认领，可同一本有声书换集时 bvid 一个字都没变——装到上一集的旧文档上也会被
  /// 当成装好了，于是新文档一条推送都没有，用户看到的就是「换集后进度条冻住、时长还是上一集」。
  /// 所以地址比对要带上 p：两边都有 p 且不一样，才算装错了页（没有 p 参数的不算，别锁死）。
  function realHrefStale(href) {
    if (!REAL.need || !href) return false;
    var h = String(href);
    // M-417：番剧/活动页的地址里可能一个 BV 都没有（/video/BV… 被 B 站转走了）——
    // 以前这里一律判「装错页」，补挂 8 次后放弃，条子就冻在 0:00。现在认「BV 或这一首被转到的地址」。
    if (!realPageIsMine(h, true)) return true;
    // M-352：地址里没有 p 参数就是第 1 P。要的是第 5 P 而地址不带 p，装的仍是旧文档（实测：
    // 换到 P5 时内核回 href=.../?vd_source=...（无 p、reuse:true、n:20）＝挂在了上一集的文档上）。
    if (REAL.needPage > 1) {
      var mp = h.match(/[?&]p=(\d+)/);
      var gotP = mp ? Number(mp[1]) : 1;
      if (gotP !== REAL.needPage) return true;
    }
    return false;
  }
  /// 换歌/首次挂画面后给真页面装事件推送。
  /// 真页面换歌是**换文档**：注进去的监听随旧文档一起没了，而 target 可能在导航完成前
  /// 就已经能被挂上（注完就作废）。所以这里按「有没有收到过事件」判断——收过一次就彻底停，
  /// 收不到再补挂，最多 8 次、间隔 1.2 秒（不是周期轮询，装好就一条命令都不再发）。
  function realArm() {
    if (!realOn() || !EMB.bvid) return;
    if (REAL.armed && REAL.lastEvAt >= REAL.armFrom) return;
    REAL.tries++;
    realApi('music_real_arm', { webview: 'main' }).then(function (r) {
      // M-341/M-352：换歌那几百毫秒里旧文档还没换掉，内核可能把监听装进了**上一页**。
      // 装的这一页地址对不上当前这首（或还是上一集），就当没装上，接着补挂（不算收到事件）。
      var href = (r && r.result && r.result.href) || '';
      var stale = realHrefStale(href);
      if (r && r.armed && !stale) {
        REAL.armed = true;
        REAL.why = '';
        applyRealPage();
        if (seekPend) flushSeekPend();                            // M-343：挂上了就把欠的那一下跳转补上
        if (!REAL.lastEvAt && REAL.tries === 1) realSyncOnce();   // 装好先读一次摆位
      }
      if (REAL.lastEvAt >= REAL.armFrom) return;
      // M-342：换歌后头几次补挂快一点（页面刚换文档，几百毫秒就能挂上），
      // 挂上就不用等；前面几次都没成再退回 1.2 秒一次，别把「等页面」拖成 2 秒。
      if (REAL.tries < 8) setTimeout(realArm, REAL.tries <= 3 ? 400 : 1200);
      else {
        // M-342：8 次都没挂上（例如拜年纪那种整页没顶层 <video> 的活动页），
        // 就把「等它落位」放下，别让条子一直钉在 0:00。
        REAL.forceZero = false;
        applyRealPage();
        // M-352：但不能就此收手——换集时旧文档会被内核复用（地址还是上一集），
        // 前 8 次（约 6 秒）可能全被判成「装错了」，新文档一慢条子就永久冻住
        // （实测：从搜索点开 77 P 的书换到 P5，条子停在 0:00 / 41:49，手动补挂立刻 1:00 / 36:52）。
        // 所以退成 2.5 秒一次的低速补挂，直到真挂上（收到事件）或这首换掉为止。
        if (REAL.tries < 24) setTimeout(realArm, 2500);
      }
    });
  }
  /// 装好推送后只读一次（不是循环）：把条子摆到当前真实位置
  function realSyncOnce() {
    if (!realOn()) return;
    realApi('music_real_state', { webview: 'main' }).then(function (r) {
      var st = r && r.state;
      // M-341/M-352：读回来的也可能是上一页（换文档那几百毫秒 / 换集时还是上一集），地址对不上就别摆
      if (st && st.ok && realHrefStale(st.url)) return;
      // M-342：还在等画面落到第 0 秒的时候，读回来的旧位置只触发一次压回 0，别摆上界面
      if (st && st.ok && REAL.forceZero) { realZero(st.t); return; }
      if (st && st.ok) realApply(st.t, st.dur, st.paused, st.vol, st.muted);
    });
  }
  /// M-359：真页面模式下把「上次听到的那一秒」跳过去。旧嵌入那条路是 abAfterBoot 在门禁放行时 seek，
  /// 真页面没有那道门禁，所以这里补一条：页面一挂上（REAL.armed）就发一次 seek，并且明确取消
  /// 「切歌归零」看护（realZero / realGuard），否则刚跳过去就被压回 0。
  /// M-408：残缺集（B 站这一集音频只有前一段）的真实可播长度，量一次存本地，下次直接用。
  function truncKey(bv, pg) { return 'dali:trunc:' + String(bv || '') + ':' + (Number(pg) || 1); }
  function truncGet(bv, pg) {
    try { var v = localStorage.getItem(truncKey(bv, pg)); return v ? Number(v) || 0 : 0; } catch (e) { return 0; }
  }
  function truncSave(bv, pg, sec) {
    if (!bv || !(sec > 0)) return;
    try { localStorage.setItem(truncKey(bv, pg), String(Math.round(sec))); } catch (e) {}
  }
  /// M-437：明显对不上的残缺缓存（别的集串过来的）直接删掉，下次按这一集自己的数据重判
  function truncDrop(bv, pg) {
    if (!bv) return;
    try { localStorage.removeItem(truncKey(bv, pg)); } catch (e) {}
  }
  /// M-406：让真页面落到第 page 集。先看点它自己的分P 列表（跟用户手点一样），点不到再靠重挂。
  function realPickPart(page) {
    var pg = Number(page) || 1;
    if (pg <= 1) return;
    realApi('music_real_eval', {
      webview: 'main',
      js: "(function(){var ps=document.querySelectorAll('.video-pod__item');" +
          "if(!ps.length)return 'nopod';var it=ps[" + (pg - 1) + "];" +
          "if(!it)return 'noidx';it.click();return 'clicked';})()"
    });
  }
  /// M-411：问页面它自己报的「我在哪一集」——p 与 cid，时长只当参考。
  /// 冷启动第一次打开发现在页面还停在「上次看的那一集」，报上来的时长是上一集的（实测第 34 集先报 53:50＝第 1 集），
  /// 拿它当判据就会把位置发错、还会把正常集误判成「音频残缺」。集号只认页面自己报的 p/cid。
  function realId(cb) {
    var js = "(function(){var st=window.__INITIAL_STATE__||{};var v=document.querySelector('video');" +
      "var p=Number(st.p)||0;if(!p){var m=String(location.href).match(/[?&]p=(\\d+)/);p=m?Number(m[1]):1;}" +
      "var vd=st.videoData||{};return JSON.stringify({p:p,cid:Number(vd.cid)||0,bv:String((vd.bvid||(st.videoData&&st.videoData.bvid)||'')),d:Number(v&&v.duration)||0,t:Number(v&&v.currentTime)||0,paused:!!(v&&v.paused)});})()";
    realApi('music_real_eval', { webview: 'main', js: js }).then(function (r) {
      var o = null;
      try {
        var raw = r && (r.result !== undefined ? r.result : r);
        o = typeof raw === 'string' ? JSON.parse(raw) : raw;
      } catch (e) { o = null; }
      try { cb(o); } catch (e) {}
    });
  }
  /// M-408/M-411：把「这一集的音频只有前一段」记下来（条子按真实长度走、位置不超过它）。
  function markTrunc(dur) {
    var d = Number(dur) || 0;
    if (!(d > 0)) return;
    var pg = Number(REAL.needPage) || 1;
    var bv = (S.cur && S.cur.bvid) || REAL.need;
    // M-437：跟这一集分P 表对得上的长度不是残缺量，别记（记了就是别的集串过来的错数据）
    var pd = abPartDurOf(bv, pg);
    if (pd > 0 && d >= pd * 0.95) return;
    REAL.trunc = true;
    REAL.truncDur = d;
    REAL.truncStop = false;
    REAL.noFollowUntil = Date.now() + 30000;
    truncSave(bv, pg, d);
    rl('trunc', { d: Math.round(d) });
    if (!REAL.truncSaid) {
      REAL.truncSaid = true;
      toast('这一集 B 站只给了前 ' + fmt(d) + '，后面没有音频');
    }
    barApply({});
  }
  /// M-411：把位置发下去，并在 900ms 后回读一次；偏超过 3 秒就补发，最多 5 次，仍不成说一句人话。
  function sendSeek(t) {
    var want = Number(t) || 0;
    REAL.seekWant = want;
    REAL.seekTry = 0;
    REAL.t = want;
    REAL.at = perfNow();
    REAL.zeroN = 0;
    REAL.sentFor = (REAL.need || '') + ':' + (Number(REAL.needPage) || 1);
    REAL.resumeAgain = false;
    realCtl('seek', want);
    if (REAL.seekTimer) { clearTimeout(REAL.seekTimer); REAL.seekTimer = 0; }
    REAL.seekTimer = setTimeout(seekCheck, 900);
  }
  function seekCheck() {
    REAL.seekTimer = 0;
    var wantP = Number(REAL.needPage) || 1;
    realId(function (o) {
      if (!o) return;
      if (Number(o.p) !== wantP) return;            // 还没到目标集，等它自己报对再来
      if (Math.abs((Number(o.t) || 0) - REAL.seekWant) <= 3) return;
      REAL.seekTry = (Number(REAL.seekTry) || 0) + 1;
      if (REAL.seekTry > 5) { toast('这一集还没换过来，稍后再点一次'); return; }
      rl('reseek', { n: REAL.seekTry, t: Math.round(o.t || 0) });
      realCtl('seek', REAL.seekWant);
      REAL.seekTimer = setTimeout(seekCheck, 900);
    });
  }
  function realResumeGo() {
    if (!REAL.resume || !REAL.armed) return;
    // M-408：残缺集一律不发（只有前 10 分钟能播，发 7 小时的位置 = 让它当场放完翻下一集）
    if (REAL.trunc) { REAL.resume = 0; return; }
    // M-406：同一集只发一次。连点两次、切集回来再点，第二次都不许再补一发（重复 seek 会打断画面）
    var goKey = (REAL.need || '') + ':' + (Number(REAL.needPage) || 1);
    if (REAL.sentFor && REAL.sentFor === goKey && !REAL.resumeAgain) return;
    // M-404：页面报上来的还是上一集的地址就先别发——7 小时的位置发给一集 50 分钟的旧文档，
    // 它当场放完、B 站自动播推荐片，用户看到的就是「跳过去以后跑到别的视频里了」（实测加勒比海盗）。
    if (REAL.lastUrl && realHrefStale(REAL.lastUrl)) return;
    // M-404：这一 P 的时长还不知道也不发；分P 表到了 abPartsFetch 那边会再叫一次
    var pd = partDurNow();
    if (pd <= 0) { abPartsFetch((S.cur && S.cur.bvid) || REAL.need || ''); return; }
    // M-408：画面自己报的时长跟这一集对不上（还是上一集 / 音频残缺 / 页面还没换过来）就不发。
    // 实测《仙逆》P49 的页面在嵌入里只报到 654 秒（接口说 27261 秒），把 25847 秒发过去它就当场放完，
    // B 站自动播推荐片，用户看到的是「点了这条，跳到别的视频里去了」。等它报对再来；等不到就作废并说明。
    // M-411：冷启动第一次打开时，页面常常还停在上一集、报的是上一集的时长（实测第 34 集先报 53:50＝第 1 集）。
    // 所以「时长对不对」不能单独当判据：先问页面它自己报的 p/cid，确认已经在目标集上再看时长。
    var rd = Number(REAL.dur) || 0;
    var pdNow0 = partDurNow();
    if (rd <= 0 || Math.abs(rd - pdNow0) > pdNow0 * 0.05) {
      if (REAL.idWait) return;                     // 一次只问一个，别堆请求
      REAL.idWait = 1;
      rl('idwait', { d: Math.round(rd) });
      realId(function (o) {
        REAL.idWait = 0;
        var wantP = Number(REAL.needPage) || 1;
        var wantCid = subCidOf((S.cur && S.cur.bvid) || REAL.need, wantP);
        var p = o ? Number(o.p) || 0 : 0;
        var cid = o ? Number(o.cid) || 0 : 0;
        var onT = !!o && ((wantCid > 0 && cid === wantCid) || (wantCid === 0 && p === wantP));
        if (onT && (Number(o.d) || 0) > 0) {
          REAL.dur = Number(o.d) || 0;
          var pd2 = partDurNow();
          if (pd2 > 0 && REAL.dur < pd2 * 0.95) { markTrunc(REAL.dur); REAL.resume = 0; return; }
          REAL.durWait = 0;
          REAL.resumeAgain = true;                 // 时长这次对得上，重走一遍就发位置
          realResumeGo();
          return;
        }
        // 页面还在别的集：只等，不判残缺、不发位置
        if (!REAL.durWait) {
          REAL.durWait = Date.now();
          toast('正在切到第 ' + wantP + ' 集…');
        }
        if (Date.now() - REAL.durWait < 30000) return;
        REAL.resume = 0;
        REAL.durWait = 0;
        toast('这一集还没换过来，稍后再点一次');
      });
      return;
    }
    REAL.durWait = 0;
    var t = clampPos(REAL.resume, 'resume');   // M-361：续读的秒数也按这一集收口
    REAL.resume = 0;
    REAL.forceZero = false;
    REAL.guardUntil = 0;
    sendSeek(t);
  }
  function realCtl(action, value) {
    if (!realOn()) return;
    // M-344：记下「这条命令是我们发的」，免得它引起的 play/pause 报时被当成用户点的
    REAL.ctlAt = Date.now();
    // 我们最后一次要的是「播」还是「停」——用来分辨页面报的播放/暂停是跟着我们执行，还是用户自己点的
    if (action === 'play') realWant(false);
    else if (action === 'pause') realWant(true);
    else if (action === 'toggle') realWant(!REAL.wantPaused);
    realApi('music_real_ctl', { webview: 'main', action: action, value: Number(value) || 0 });
  }

  /* ── M-364：真页面「UI 剔除」 ────────────────────────────────────────────
     只留视频本体：把视频根（.bpx-player-container）以外的东西整块藏掉——按祖先链藏兄弟，
     比逐个列 B 站的选择器抗改版；再把播放器钉在页面正中、宽 min(780px, 100vw)、16:9。
     靠选择器与祖先链维持，脆弱：B 站改版会让这里失效，改的时候只改这一处（SKIN_HIDE / SKIN_CSS）。
     不进 video 元素本身、不碰它的 logo、不模拟点击、不拦它自己的控制条与弹幕开关。 */
  var SKIN_HIDE = ['#commentapp', 'bili-comments', '.bili-header', '#bilibili-header',
    '.mini-header', '#reco_list', '.recommend-list-v1', '.video-toolbar-container',
    '.video-info-container', '.bpx-player-sending-area', '#danmukuBox',
    '.ad-report', '#slide_ad', '.floor-single-card', '.palette-button-wrap'];
  /* ui-lint-ignore M-364 视频四周纯黑底：画面区的标准底，深浅色都一样 */
  // M-364 修：活动页会把主题色画在 #app 或别的画布层上，只刷 html/body 盖不住（实测四周是米黄），
  // 所以除了刷黑 html/body/#app，还垫一层纯黑层（#__daliSkinBg）。
  // M-427：这层**不再自己定 z**。原来写死 z-index:2147482999，而播放器根 `.bpx-player-container`
  // 的 z 由 B 站 `#bpx-player-container{z-index:100000!important}` 的 `#id` 特异性决定（我们的
  // `[data-dali-skin-root]` 抢不过），2147482999 > 100000 → 黑底整块压在画面上（用户「只看到一片黑」）。
  // 现在插成播放器根的**前一个兄弟**（同一层叠上下文），z 交给 JS 按「根有没有自己的 z」决定。
  var SKIN_RULES = [
    "html,body,#app{overflow:hidden !important;background:#000 !important;background-image:none !important;margin:0 !important}",
    "#__daliSkinBg{position:fixed !important;left:0 !important;top:0 !important;width:100vw !important;height:100vh !important;background:#000 !important;pointer-events:none !important}",
    "[data-dali-skin-off]{display:none !important}",
    "[data-dali-skin-bg]{background:#000 !important;background-image:none !important}",
    "[data-dali-skin-root]{position:fixed !important;left:50% !important;top:50% !important;transform:translate(-50%,-50%) !important;width:100vw !important;aspect-ratio:16/9 !important;height:auto !important;max-width:100vw !important;max-height:100vh !important;margin:0 !important;padding:0 !important;background:#000 !important;background-image:none !important;z-index:2147483000 !important}",
    "[data-dali-skin-root] video{max-width:100% !important;max-height:100% !important}"
  ];
  var SKIN_CSS = SKIN_RULES.join(String.fromCharCode(10));

  /* ── M-377：未登录时 B 站定时弹登录框、顺手把歌停掉 ──────────────────────
     实测（副本未登录、真页面放了 4 分钟）：第 65 秒 body 里出现 `div.bili-mini-mask`
     （position:fixed、z-index 10010，里面是扫码/密码登录），同一刻 `video.paused` 变 true、
     位置冻在 61 秒不动；把它藏掉再 play()，4 秒后 65 秒、10 秒后 71 秒，正常往下走。
     做法：MutationObserver 盯 body 子树新增（不用定时器），一出现就给节点打标记、由我们自己的
     style 藏掉，不点它任何按钮、不改它节点；视频若被它暂停，只在「本来是我们在播」时续上。
     选择器集中在这一个数组，B 站改版只改这里。 */
  var LOGIN_SEL = ['.bili-mini-mask', '.bili-mini-login'];
  var LOGIN_CSS = '[data-dali-login-off]{display:none !important}';
  var LOGIN_SEL_JS = JSON.stringify(LOGIN_SEL);
  var LOGIN_CSS_JS = JSON.stringify(LOGIN_CSS);

  var skinTok = 0;

  /// 在 B 站页面里跑的那段 JS：以 video 为锚点找播放器根，往上层层藏掉「不是祖先链」的兄弟，
  /// 再单例写入样式（关掉再开不叠加）。
  function realSkinJs(guard) {
    return '(function(){'
      + 'var CSS = ' + JSON.stringify(SKIN_CSS) + ';'
      + 'var HIDE = ' + JSON.stringify(SKIN_HIDE) + ';'
      + 'var v = document.querySelector("video"); if (!v) return "no-video";'
      + 'var root = v.closest(".bpx-player-container") || v.closest("#bilibili-player") || v.parentElement;'
      + 'if (!root) return "no-root";'
      + 'var a = root, n = 0;'
      + 'while (a && a !== document.documentElement && n < 12) {'
      + '  var p = a.parentElement;'
      + '  if (p) for (var i = 0; i < p.children.length; i++) {'
      // M-422：我们自己垫的黑层（#__daliSkinBg，带 data-dali-skin-fix）不许被这条规则藏掉——
      // 它挂在 body 下，正好是 #app 的兄弟，以前每次重注都被当成「播放器外围」标掉，
      // 于是「用黑底挡住活动页主题」只在页面第一首时侥幸生效过。
      + '    var c = p.children[i]; if (c !== a && !c.hasAttribute("data-dali-skin-fix")) c.setAttribute("data-dali-skin-off", "1");'
      + '  }'
      + '  a = p; n++;'
      + '  if (a) a.setAttribute("data-dali-skin-bg", "1");'
      + '}'
      + 'for (var h = 0; h < HIDE.length; h++) {'
      + '  var ns = document.querySelectorAll(HIDE[h]);'
      + '  for (var j = 0; j < ns.length; j++) if (!ns[j].hasAttribute("data-dali-skin-fix")) ns[j].setAttribute("data-dali-skin-off", "1");'
      + '}'
      + 'var st = document.getElementById("__daliRealSkin");'
      + 'if (!st) { st = document.createElement("style"); st.id = "__daliRealSkin"; '
      + '  (document.head || document.documentElement).appendChild(st); }'
      + 'st.textContent = CSS;'
      + 'root.setAttribute("data-dali-skin-root", "1");'
      + 'root.setAttribute("data-dali-skin-bg", "1");'
      + 'var appEl = document.getElementById("app") || document.querySelector("#app");'
      + 'if (appEl) appEl.setAttribute("data-dali-skin-bg", "1");'
      + 'if (document.body) document.body.setAttribute("data-dali-skin-bg", "1");'
      + 'var bg = document.getElementById("__daliSkinBg");'
      + 'if (!bg) { bg = document.createElement("div"); bg.id = "__daliSkinBg";'
      + '  bg.setAttribute("data-dali-skin-fix", "1"); }'
      // M-427：黑底仍然 fixed 铺满（要挡活动页画在别的画布层上的主题色），但**不写死 z**：
      // 插成播放器根的**前一个兄弟**，跟根在同一个层叠上下文里比高低——根自己有 z 时黑底 auto 就垫在下面。
      // 根自己有 z（B 站 `#bpx-player-container` 算出来是 100000）时，黑底 z 用 auto 就画在根下面；
      // 根没有 z（活动页那种退路）才退 -1。两种情况都不写死 z-index，也不跟 B 站抢 !important。
      + 'var par = root.parentElement || document.body;'
      + 'if (par && (bg.parentElement !== par || bg.nextElementSibling !== root)) par.insertBefore(bg, root);'
      + 'var rz = "";'
      + 'try { rz = window.getComputedStyle(root).zIndex || ""; } catch (e) {}'
      + 'bg.style.zIndex = (rz && rz !== "auto") ? "auto" : "-1";'
      // M-422：老页面可能已经被自己标过一遍，这里顺手把标记摘掉，别让旧标记继续把它藏住
      + 'if (bg.hasAttribute("data-dali-skin-off")) bg.removeAttribute("data-dali-skin-off");'
      + 'bg.setAttribute("data-dali-skin-fix", "1");'
      + 'document.documentElement.setAttribute("data-dali-skin", "1");'
      // M-377：登录弹层守卫。只在未登录时开（G.on），已登录时只把样式清空、不拦任何东西。
      + 'var G = window.__daliLoginGuard = window.__daliLoginGuard || { hits: 0, lastAt: 0, want: false, on: false, installed: false };'
      + 'G.on = ' + (guard ? 'true' : 'false') + ';'
      // M-378：把「判未登录 → 停播 → 建弹层」这条链从源头摘掉，不再靠弹出来再藏（M-377 留作兜底）。
      //   ① 弹层的构造入口 window.MiniLogin / window.miniLogin 换成空壳：播放器判完未登录照样调它，
      //      但什么也不建，也就不发扫码 / 验证码请求，画面上根本不出现那层；
      //   ② 只掐「这条登录流程」那一次 pause——栈里同时有 jinkela/video/video.* 和 :152: 才跳过；
      //      用户点暂停、换集、我们自己调的暂停照常执行。
      //   守卫关掉（已登录）时两条都不生效，描述符把真家伙原样交回去，页面行为跟没装一样。
      + 'var LS = window.__daliLoginSrc = window.__daliLoginSrc || { stub: 0, patched: false, suppressed: 0, allowed: 0 };'
      + 'if (LS.mn0 === undefined) LS.mn0 = window.MiniLogin;'
      + 'if (LS.mn === undefined) LS.mn = window.miniLogin;'
      + 'var lgNoop = function () {};'
      // 页面里那些「点了要登录」的入口（点赞、投币、收藏、评论）也是走 MiniLogin 的：
      // 空壳吃掉它们之后，同一次调用分两种——登录流程自己定时弹的那次（栈里有 video.js:152）静默吞掉，
      // 用户主动点出来的这次转给外层页面，由我们自己的提示条说一句，别变成「点了没反应」。
      + 'var lgAsk = function () {'
      + '  var st = ""; try { st = String((new Error()).stack || ""); } catch (e) {}'
      + '  try {'
      + '    if (st.indexOf("jinkela/video/video.") >= 0 && st.indexOf(":152:") >= 0) { LS.auto = (LS.auto || 0) + 1; return; }'
      + '    LS.ask = (LS.ask || 0) + 1;'
      + '    if (!LS.askSt) LS.askSt = st.split("\\n").slice(1, 6).join(" | ").slice(0, 400);'
      + '    if (window.parent && window.parent !== window) window.parent.postMessage({ __daliLoginAsk: 1, kind: "mini" }, "*");'
      + '  } catch (e) {}'
      + '};'
      + 'var lgFake = function () { var o = { show: lgAsk, open: lgAsk, close: lgNoop, hide: lgNoop, mount: lgNoop, destroy: lgNoop,'
      + '  then: function (f) { try { if (f) f(o); } catch (e) {} return o; }, catch: function () { return o; }, finally: function () { return o; } };'
      + '  return o; };'
      + 'try { Object.defineProperty(window, "MiniLogin", { configurable: true,'
      + '  get: function () { return G.on ? lgFake : LS.mn0; },'
      + '  set: function (v) { LS.mn0 = v; LS.stub++; } }); } catch (e) { LS.err0 = String(e && e.message ? e.message : e); }'
      + 'try { Object.defineProperty(window, "miniLogin", { configurable: true,'
      + '  get: function () { return G.on ? { default: lgFake } : LS.mn; },'
      + '  set: function (v) { LS.mn = v; LS.stub++; } }); } catch (e) { LS.err1 = String(e && e.message ? e.message : e); }'
      + 'if (!LS.patched) { LS.patched = true;'
      + '  var P0 = HTMLMediaElement.prototype.pause;'
      + '  HTMLMediaElement.prototype.pause = function () {'
      + '    var st = ""; try { st = String((new Error()).stack || ""); } catch (e) {}'
      + '    if (G.on && st.indexOf("jinkela/video/video.") >= 0 && st.indexOf(":152:") >= 0) { LS.suppressed++; return; }'
      + '    LS.allowed++; return P0.apply(this, arguments); };'
      + '}'
      // M-378 续：实测未登录时点画面里的点赞 / 投币 / 收藏，B 站页面自己**一点反馈都没有**
      // （既不弹登录层、也不调 MiniLogin、没有任何浮层），用户看到的就是「点了没反应」。
      // 所以这几个点直接在捕获阶段拦下，不交给我们猜不透的页面逻辑，转给外层弹我们自己的提示。
      + 'if (!LS.clickGuard) { LS.clickGuard = true;'
      + '  var LGATE = [["like", ".video-like"], ["coin", ".video-coin"], ["fav", ".video-fav"],'
      + '    ["comment", ".reply-box"], ["comment", ".reply-textarea"], ["comment", "#comment textarea"]];'
      + '  document.addEventListener("click", function (e) {'
      + '    if (!G.on) return;'
      + '    var t = e.target, k = null;'
      + '    for (var i = 0; i < LGATE.length && !k; i++) if (t && t.closest && t.closest(LGATE[i][1])) k = LGATE[i][0];'
      + '    if (!k) return;'
      + '    e.preventDefault(); e.stopPropagation();'
      + '    try { if (window.parent && window.parent !== window) window.parent.postMessage({ __daliLoginAsk: 1, kind: k }, "*"); } catch (e2) {}'
      + '  }, true);'
      + '}'
      + 'var LG = ' + LOGIN_SEL_JS + ';'
      + 'var lgs = document.getElementById("__daliLoginGuardStyle");'
      + 'if (!lgs) { lgs = document.createElement("style"); lgs.id = "__daliLoginGuardStyle";'
      + '  (document.head || document.documentElement).appendChild(lgs); }'
      + 'lgs.textContent = G.on ? ' + LOGIN_CSS_JS + ' : "";'
      + 'function lgAny() { var n = 0, i; for (i = 0; i < LG.length; i++) n += document.querySelectorAll(LG[i]).length; return n; }'
      + 'function lgHide() { var n = 0, i, j, els;'
      + '  for (i = 0; i < LG.length; i++) { els = document.querySelectorAll(LG[i]);'
      + '    for (j = 0; j < els.length; j++) if (!els[j].hasAttribute("data-dali-login-off")) {'
      + '      els[j].setAttribute("data-dali-login-off", "1"); n++; } } return n; }'
      + 'function lgResume() { if (!G.on || !v.paused) return;'
      + '  try { var p = v.play(); if (p && p.catch) p.catch(function () {}); } catch (e) {} }'
      + 'if (!G.installed) { G.installed = true; G.want = !v.paused;'
      + '  v.addEventListener("play", function () { G.want = true; G.playedAt = Date.now(); });'
      // 弹层先暂停、后插入也一样要认：只要 DOM 里有那层，或者刚被我们藏过 5 秒内，就当是它干的
      + '  v.addEventListener("pause", function () {'
      + '    var near = G.lastAt && (Date.now() - G.lastAt < 5000);'
      + '    if (G.on && (lgAny() || near)) { G.want = true; lgHide(); lgResume(); return; }'
      + '    G.want = false; });'
      + '  var ob = new MutationObserver(function () {'
      + '    if (!G.on || !lgAny()) return;'
      + '    if (lgHide()) { G.hits++; G.lastAt = Date.now(); lgResume(); } });'
      + '  try { ob.observe(document.body, { childList: true, subtree: true }); G.ob = ob; } catch (e) {}'
      + '} else if (G.on && lgHide()) { G.hits++; G.lastAt = Date.now(); lgResume(); }'
      // 每次注入都补一次：上一拍可能正好卡在「藏了但没续上」
      + 'if (G.on && G.want && v.paused) lgResume();'
      + 'var r = root.getBoundingClientRect();'
      + 'return "ok " + Math.round(r.width) + "x" + Math.round(r.height);'
      + '})()';
  }

  /// M-364：往当前真页面注入「只留视频」的样式。走已有 CDP 通道、不新增内核命令：
  /// Target.getTargets（找站内 iframe）→ Target.attachToTarget（flatten）→ Runtime.evaluate → detach。
  /// 换歌/换集/换页都是新文档，按地址记一次（同一地址只注一次；失败就把记录清掉好重试）。
  var skinFailUrl = '', skinFailN = 0;   // M-417：同一个地址的皮肤注入失败了几次（换地址就归零）
  function realSkin(url) {
    if (!realOn()) return;
    var u = String(url || '');
    if (!u || u === REAL.skinUrl) return;
    if (u !== skinFailUrl) { skinFailUrl = u; skinFailN = 0; }
    // M-377：注入时就知道该不该开登录守卫。登录态有 60 秒缓存，第一次没问过就先问一次。
    if (!loginCache.at) loginNow();
    var tok = ++skinTok;
    REAL.skinUrl = u;
    function fail() { if (tok === skinTok) REAL.skinUrl = ''; }
    realApi('frame_cdp', { webview: 'main', method: 'Target.getTargets', params: {}, session: '' })
      .then(function (r) {
        if (tok !== skinTok) return null;
        var infos = (r && r.cdp && r.cdp.targetInfos) || [];
        var pick = null, i;
        for (i = 0; i < infos.length; i++) {
          if (infos[i] && infos[i].url === u) { pick = infos[i]; break; }
        }
        if (!pick) {
          for (i = 0; i < infos.length; i++) {
            if (infos[i] && String(infos[i].url || '').indexOf('bilibili.com') >= 0) { pick = infos[i]; break; }
          }
        }
        if (!pick || !pick.targetId) { fail(); return null; }
        return realApi('frame_cdp', { webview: 'main', method: 'Target.attachToTarget',
          params: { targetId: pick.targetId, flatten: true }, session: '' });
      })
      .then(function (r) {
        if (tok !== skinTok) return null;
        var sid = (r && r.cdp && r.cdp.sessionId) || '';
        if (!sid) { fail(); return null; }
        return realApi('frame_cdp', { webview: 'main', method: 'Runtime.evaluate',
          params: { expression: realSkinJs(!loginCache.on), returnByValue: true }, session: sid })
          .then(function (r2) {
            realApi('frame_cdp', { webview: 'main', method: 'Target.detachFromTarget',
              params: { sessionId: sid }, session: '' });
            var val = (r2 && r2.cdp && r2.cdp.result && r2.cdp.result.value) || '';
            REAL.skinAt = Date.now();
            REAL.skinWhy = String(val || '');
            if (!/^ok/.test(String(val))) {
              fail();
              skinFailN++;
              // M-367：注不进去不许摘遮罩，写一句人话，别让原页面半裸。
              // M-417：但番剧那套播放器（bpx/番剧页）跟普通视频页不是一套，选择器可能永远对不上——
              // 光等就永远黑着。所以先隔 1.5 秒再注（页面可能还在建播放器），同一地址最多 4 次；
              // 4 次仍不成，凡是被 B 站转走的页面（番剧单集那类）就退成「有 video 且加载完就起播」，
              // 普通视频页照旧保持遮罩。
              if (skinFailN < 4) {
                setTimeout(function () { if (tok === skinTok) realSkin(u); }, 1500);
                if (MASK.up) maskWatch(u);
                if (el('playMaskT')) el('playMaskT').textContent = '画面加载中';
                return null;
              }
              if (MASK.up) {
                maskLog('皮肤注入失败');
                if (REAL.alias) maskWatch(u);
                else if (el('playMaskT')) el('playMaskT').textContent = '画面加载中';
              }
              return null;
            }
            if (MASK.up) maskLog('皮肤注入完成');
            maskWatch(u);          // M-367 / M-368：皮肤已在，等「这一首 + 就绪 + 已暂停」就起播并撤遮罩
            return null;
          });
      })
      .catch(function () { fail(); });
  }

  // ---------------------------------------------------------------- 切视频过渡遮罩（M-367 / M-368）
  /// 皮肤注入之前那一瞬会露出 B 站原页面（顶栏、评论、推荐闪一下）。做法：进播放层 / 换歌 /
  /// 收起再展开时，先在画面位置上盖一层不透明纯黑；等页面 readyState 完成、有 <video>、
  /// 皮肤样式（#__daliRealSkin）已经在、而且网址就是这一首之后，**先把它保持暂停**，
  /// 再直接撤掉遮罩让它起播——M-368 起撤遮罩不再淡出（用户要「先暂停、裁完样式、再直接出现并播放」）。
  /// 6 秒等不到就先写一句人话、遮罩继续留着：宁可多看一会儿黑，也不让原页面半裸。
  var MASK = { up: false, tok: 0, t: 0, need: '', at0: 0, pausedAt: 0, cutAt: 0, revealedAt: 0, playLogged: 0 };

  /// 时间线（M-368 验收要「六个时刻的毫秒数」）：只留最近 40 条，给复现/验收读
  function maskLog(tag, base) {
    var arr = window.__daliMaskLog || (window.__daliMaskLog = []);
    var b = typeof base === 'number' ? base : MASK.at0;
    arr.push({ tag: tag, ms: b ? Math.round(perfNow() - b) : 0 });
    if (arr.length > 40) arr.shift();
  }

  /// 盖上去（只在真页面模式；旧嵌入页的页面是我们自己的，没有可露的东西）。
  /// 传 url 表示「这份文档之前已经注干净了」，那就直接开始看就绪。
  function maskBegin(url, bvid) {
    if (!realOn()) return;
    var m = el('playMask');
    if (!m) return;
    MASK.up = true;
    MASK.need = String(bvid || '');
    // 切歌那一下的时刻（embedMount 里记的）比这里早几毫秒，时间线以它为 0
    MASK.at0 = MASK.cutAt || perfNow();
    MASK.cutAt = 0;
    MASK.pausedAt = 0;
    MASK.revealedAt = 0;
    MASK.playLogged = 0;
    clearTimeout(MASK.t);
    m.hidden = false;
    m.classList.remove('is-off');
    if (el('playMaskT')) el('playMaskT').textContent = '';
    maskLog('切歌');
    maskLog('遮罩盖上');
    var u = String(url || '');
    if (u && REAL.skinUrl === u && /^ok/.test(String(REAL.skinWhy || ''))) { maskWatch(u); return; }
    // 兜底：一直等不到「可以露」的条件，就写一句人话，遮罩不摘
    MASK.t = setTimeout(function () {
      if (MASK.up && el('playMaskT')) el('playMaskT').textContent = '画面加载中';
    }, 7000);
  }

  /// 收起来（收起播放层时用）：直接摘掉，不留半透明残影，下次进入重新走一遍
  function maskReset() {
    var m = el('playMask');
    MASK.up = false;
    MASK.tok++;
    clearTimeout(MASK.t);
    if (!m) return;
    m.hidden = true;
    m.classList.remove('is-off');
    if (el('playMaskT')) el('playMaskT').textContent = '';
  }

  /// 撤掉：M-368 起是**直接消失**（不再 240ms 淡出），撤完画面就已经在播
  function maskOff() {
    var m = el('playMask');
    if (!m || !MASK.up) return;
    MASK.up = false;
    MASK.tok++;
    MASK.revealedAt = perfNow();
    clearTimeout(MASK.t);
    m.hidden = true;
    m.classList.remove('is-off');
    if (el('playMaskT')) el('playMaskT').textContent = '';
    maskLog('撤遮罩');
  }

  /// 等「页面就绪 + 有 video + 皮肤样式在 + 网址是这一首」四件事都成立：
  /// 成立之前**让它保持暂停**（画面盖着，声音也不许先响），成立的那一刻就地起播，
  /// 然后才撤遮罩——用户看到的是「黑 → 直接出画并在播」，没有渐变。
  function maskWatch(url) {
    if (!MASK.up) return;
    var tok = ++MASK.tok;
    var u = String(url || '');
    var need = String(MASK.need || '');
    var sid = '';
    var tries = 0;
    // 页面里必须已经是「这一首」的文档：换歌时新文档还没起来，旧文档也 readyState 完成、
    // 也可能带着上一首的皮肤——不认地址就会在旧文档上提前揭开，正好把要藏的页面露出来。
    // M-417：番剧单集的地址里没有 BV（/video/BV… 被 B 站转成 /bangumi/play/ep…），认页要多认
    // 这一首被转到的那个地址；而且番剧那套播放器跟普通视频页不是一套，皮肤样式可能根本注不进去——
    // 那种页面不许死等 #__daliRealSkin，等够 2.4 秒就退成「有 video 且文档已加载完」照样起播撤遮罩。
    function readyExpr(allowNoSkin) {
      var al = String(REAL.alias || '');
      return '(function(){var v=document.querySelector("video");'
        + 'var bv=' + JSON.stringify(String(MASK.need || '')) + ';'
        + 'var al=' + JSON.stringify(al) + ';'
        + 'var here=location.href.split("?")[0].split("#")[0].toLowerCase();'
        + 'while (here.length > 1 && here.charAt(here.length-1) === "/") here = here.slice(0,-1);'
        + 'var mine=(bv && location.href.indexOf(bv) >= 0) || !!(al && here.length >= al.length && here.slice(-al.length) === al);'
        + 'if ((bv || al) && !mine) return "stale";'
        + 'if (!v) return "loading";'
        + 'var skin=document.getElementById("__daliRealSkin");'
        + 'var okNoSkin=' + (allowNoSkin ? 'true' : 'false') + ' && !skin && document.readyState==="complete" && v.readyState >= 1;'
        + 'if (!(skin && document.readyState==="complete") && !okNoSkin) {'
        + 'if (!v.paused) { try { v.pause(); } catch (e) {} }'
        + 'return v.paused ? "paused" : "pausing";'
        + '}'
        + 'if (v.paused) { try { var p=v.play(); if (p && p.catch) p.catch(function(){}); } catch (e) {} }'
        + 'return "playing";})()';
    }
    function detach() {
      if (!sid) return;
      realApi('frame_cdp', { webview: 'main', method: 'Target.detachFromTarget',
        params: { sessionId: sid }, session: '' });
      sid = '';
    }
    function stuck() {
      detach();
      if (tok !== MASK.tok) return;
      if (el('playMaskT')) el('playMaskT').textContent = '画面加载中';
    }
    function poll() {
      if (tok !== MASK.tok || !MASK.up) { detach(); return; }
      if (tries++ >= 40) { stuck(); return; }            // 40 × 150ms ≈ 6 秒
      realApi('frame_cdp', { webview: 'main', method: 'Runtime.evaluate',
        // M-417：只有「被 B 站转走的页面」（番剧单集那类，REAL.alias 非空）才允许没皮肤就撤遮罩——
        // 那套播放器的类名和普通视频页不同，皮肤可能根本注不进去。普通视频页仍按 M-367 死等皮肤。
        params: { expression: readyExpr(tries > 16 && !!REAL.alias), returnByValue: true }, session: sid })
        .then(function (r) {
          if (tok !== MASK.tok || !MASK.up) { detach(); return; }
          var val = (r && r.cdp && r.cdp.result && r.cdp.result.value) || '';
          if (val === 'paused' || val === 'pausing') {
            if (!MASK.pausedAt) { MASK.pausedAt = perfNow(); maskLog('视频已暂停'); }
            setTimeout(poll, 150); return;
          }
          if (val === 'playing') {
            maskLog('皮肤注入完成、起播');
            detach();
            maskOff();
            return;
          }
          setTimeout(poll, 150);
        })
        .catch(function () { stuck(); });
    }
    realApi('frame_cdp', { webview: 'main', method: 'Target.getTargets', params: {}, session: '' })
      .then(function (r) {
        if (tok !== MASK.tok) return null;
        var infos = (r && r.cdp && r.cdp.targetInfos) || [];
        var pick = null, i;
        for (i = 0; i < infos.length; i++) {
          if (infos[i] && infos[i].url === u) { pick = infos[i]; break; }
        }
        if (!pick && need) {
          for (i = 0; i < infos.length; i++) {
            if (infos[i] && String(infos[i].url || '').indexOf(need) >= 0) { pick = infos[i]; break; }
          }
        }
        // M-417：番剧单集的地址里没有 BV——按这一首被转到的那个地址认这一页
        if (!pick && REAL.alias) {
          for (i = 0; i < infos.length; i++) {
            if (infos[i] && realUrlPath(infos[i].url) === REAL.alias) { pick = infos[i]; break; }
          }
        }
        if (!pick) {
          for (i = 0; i < infos.length; i++) {
            if (infos[i] && String(infos[i].url || '').indexOf('bilibili.com') >= 0) { pick = infos[i]; break; }
          }
        }
        if (!pick || !pick.targetId) { stuck(); return null; }
        return realApi('frame_cdp', { webview: 'main', method: 'Target.attachToTarget',
          params: { targetId: pick.targetId, flatten: true }, session: '' });
      })
      .then(function (r) {
        if (tok !== MASK.tok) { detach(); return; }
        sid = (r && r.cdp && r.cdp.sessionId) || '';
        if (!sid) { stuck(); return; }
        poll();
      })
      .catch(function () { stuck(); });
  }

  /// 画面时钟（M-302 第三版）：`music_embed_state` 才回一拍，收到时 `EMB.cur` 记的是
  /// 「那一拍」的位置。拿它跟声音比 = 少了整整一拍，真实落后 0.37 秒会被算成 0.02、永远不纠正。
  /// 所以收到状态时记 `EMB.curAt`，比较时按流逝时间外推到「现在」。画面暂停/放完就不外推。
  /// M-304：还没落位（`!landed`）时画面报的一律是旧位置，直接按目标点算，绝不外推。
  function perfNow() { return (window.performance && performance.now) ? performance.now() : Date.now(); }
  /// M-304 返修：落位那一刻的「了结」只做一件事——把画面**自己报上来的位置**记成当前真值。
  /// B 站 seek 落在关键帧上，实际落点常比我们算的目标点早 0.2~0.3 秒，所以这里绝不能再用
  /// `EMB.seekT`（旧版就是这么对的声音，一出声就领先画面 0.3 秒）。
  /// 同时：时间戳记「现在」、关掉 seek 窗口、冻结外推——画面刚落位可能还在解码，位置会停一会儿，
  /// 这期间外推会凭空多算时间，声音就会跑在画面前面。
  function embedLand(ct) {
    var t = Math.max(0, Number(ct) || 0);
    EMB.landed = true;
    EMB.landCt = t;
    EMB.cur = t;
    EMB.curAt = perfNow();
    EMB.freeze = true;
    EMB.prevCt = t;                                  // 落点本身不算「前进」，免得刚落地就恢复外推
    EMB.landAt = 0;
    EMB.landT = 0;
    EMB.seekRevAt = Number(EMB.seekedRev) || 0;
    if (EMB.seekProbe) {
      EMB.seekProbe.forEach(function (x) { clearTimeout(x); });
      EMB.seekProbe = null;
    }
    setEmbTick(800);                                 // 落位了就别再密查，回常态
  }
  /// M-304：画面是不是真在往前走。拖完进度、或者画面卡在缓冲时，它报的位置会停住；
  /// 这时要是让声音照常播，声音就跑在画面前面，下一拍又被拉回来——用户听到的就是
  /// 「先响一下又退回去」。所以声音只跟着**真正在前进**的画面走。
  function embMarkProgress(t) {
    var p = Number(EMB.prevCt) || 0;
    if (t > p + 0.02) {
      EMB.prevCt = t; EMB.progAt = perfNow();
      if (EMB.freeze) EMB.freeze = false;            // 真报出前进：位置可信了，恢复外推
    }
    else if (t < p - 0.02) { EMB.prevCt = t; }     // 画面被拖回去：位置换了，别当前进
  }
  /// 画面有没有在最近这段时间里前进过（拖完进度 / 缓冲时都是 false，此时声音必须闭嘴）
  function embMoving() {
    if (!EMB.progAt) return false;
    return (perfNow() - EMB.progAt) < 700;
  }
  function embClock() {
    var c = Number(EMB.cur) || 0;
    if (!EMB.landed) return Number(EMB.landT) || c;
    if (EMB.paused || EMB.ended || !EMB.curAt) return c;
    if (EMB.freeze) return c;                        // M-304 返修：落位后还没真动起来，不外推
    var d = (perfNow() - EMB.curAt) / 1000;
    if (!(d > 0) || d > 2) return c;
    c += d;
    if (EMB.dur > 0 && c > EMB.dur) c = EMB.dur;
    return c;
  }
  /// 同步：画面是唯一时间源。差得少微调速率（听不出来），差得多直接 seek 音频。
  function aqSync() {
    if (!AQ.active || !embeded()) return;
    var a = AQ.el;
    if (!a) return;
    if (AQ.fading) return;                                 // M-306：正在淡出，别去摆它的音量和位置
    var v = Math.max(0, Math.min(1, Number(au.volume)));
    if (Math.abs(a.volume - v) > 0.001) a.volume = v;      // 音量滑块照样作用在外挂音轨上
    if (!EMB.ready) {                                      // 画面还没就绪：先别出声，免得起播先跑半秒
      if (!a.paused) { try { a.pause(); } catch (e) {} }
      return;
    }
    // M-305 起播门禁：画面还没放行（还在压到 0 / 等落位）时声音一律按住——
    // 否则会在 0 秒以外的旧位置上先响一下，正是用户报的「开头回溯」。
    if (EMB.boot && !EMB.bootGo) {
      if (!a.paused) { try { a.pause(); } catch (e) {} }
      return;
    }
    if (EMB.paused) { if (!a.paused) { try { a.pause(); } catch (e) {} } return; }
    // 画面已经换到另一首了，声音还在上一首：立刻掐掉，绝不让上一首的声音拖到新歌上（M-302 自动下一首）
    if (AQ.bvid && EMB.bvid && EMB.bvid !== AQ.bvid) { aqClear(); return; }
    // M-304 落位门禁：画面还没跳到拖到的那个点，绝不能拿旧位置把声音摆好再出声
    // （原来「差 >0.08 就先摆好再 play」这一条在落位前会把声音摆到旧位置，用户听到「先响一下又退回去」）
    if (!EMB.landed) {
      if (!a.paused) { try { a.pause(); } catch (e) {} }
      return;
    }
    // M-304：画面停在原地（刚落位还没解码、或者卡在缓冲）时声音也不许嘿嘿往前跑，
    // 否则下一拍纠正就是把声音拽回去——那一下正是用户听到的「先响一下又退回去」。
    if (!EMB.paused && !embMoving()) {
      // M-306：刚出声这 1.5 秒是护住期——画面刚出帧常还在缓冲，这时掐声就是用户听到的
      // 「先响一下、顿一下」。护住期内只慢慢降速等画面，绝不暂停，也不去改位置。
      if (aqGrace()) {
        if (!a.paused && Math.abs(a.playbackRate - 0.9) > 0.01) {
          AQ.rate = 0.9;
          try { a.playbackRate = 0.9; } catch (e) {}
        }
        return;
      }
      if (!a.paused) { try { a.pause(); } catch (e) {} }
      return;
    }
    if (AQ.hold && !aqGrace()) {                           // 刚从暂停恢复：等画面真跑起来再出声
      if (EMB.curAt && EMB.curAt >= AQ.hold) {
        AQ.hold = 0;
        embedCtl('volume', 0); embedCtl('mute');           // 这一小段先让画面自己出声，接上再切回外挂
      } else {
        if (!a.paused) { try { a.pause(); } catch (e) {} }
        embedCtl('volume', Math.round((Number(au.volume) || 1) * 100)); embedCtl('unmute');
        return;
      }
    }
    var target = embClock();                               // ← 外推到「现在」的画面位置
    var drift = (a.currentTime || 0) - target;
    if (a.paused) {
      // 起播这一拍：对到画面报上来的位置再出声（落位那是关键帧，别按我们算的目标摆）。
      // M-304 返修：对完把速率归 1 再 play，否则会带着上一拍的 0.96 起跑、越跑越偏。
      AQ.rate = 1;
      try { a.playbackRate = 1; } catch (e) {}
      if (Math.abs(drift) > 0.08) { try { a.currentTime = Math.max(0, target); } catch (e) {} }
      var p = a.play(); if (p && p.catch) p.catch(function () {});
      EMB.playAt = perfNow();                          // M-306：护住期从这里起算
      return;
    }
    // M-304 返修：**禁止反向硬 seek**。声音领先画面时把 currentTime 往回拽，就是可听的一次倒退；
    // 改成降速收敛或暂停等画面追上来。只有「声音落后 >0.6s」才允许一次向前的硬 seek。
    if (drift > AQ_WAIT) {                                 // 领先太多：闭嘴等画面追（不发一声倒退）
      try { a.pause(); } catch (e) {}
      AQ.rate = 1; try { a.playbackRate = 1; } catch (e) {}
      return;
    }
    if (drift > AQ_FIX) {                                  // 领先一点：降速慢慢收，不做跳变
      var slow = drift > 0.2 ? 0.9 : 0.96;
      AQ.rate = slow; try { a.playbackRate = slow; } catch (e) {}
      return;
    }
    if (drift < -AQ_LAG) {                                 // 落后太多：向前硬 seek 一次（听得出来是「跳一下」不是「退一下」）
      try { a.currentTime = Math.max(0, target); } catch (e) {}
      AQ.rate = 1; try { a.playbackRate = 1; } catch (e) {}
      return;
    }
    if (drift < -AQ_FIX) {                                 // 落后一点：提速追
      AQ.rate = 1.04; try { a.playbackRate = 1.04; } catch (e) {}
      return;
    }
    var want = Math.abs(drift) > AQ_ALIGN ? (drift > 0 ? 0.96 : 1.04) : 1;
    if (AQ.rate !== want) { AQ.rate = want; try { a.playbackRate = want; } catch (e) {} }
  }
  // ---------------- 播放条上的音质档位按钮（M-303）
  // 两档：高＝我们自己取流（192k）/ 普＝播放器原声。按钮显示的是「现在实际在用哪档」：
  // 用户选了高、但这一首没挂上（AQ.failed 记过）就如实显示普，下一首仍按用户的选择再试一次。
  // 选择本身只认 localStorage 那个键，和设置页那行同一个键，两边实时跟着变。
  function aqTierHigh() {
    // M-426：取流档位整套停用，播放条上那颗「高／普」不再有意义（按钮也从界面上删了）
    return false;
  }
  function paintHq() {
    var b = el('playHq');
    if (!b) return;
    var high = aqTierHigh();
    var t = el('hqTxt');
    if (t) t.textContent = high ? '高' : '普';
    b.classList.toggle('is-normal', !high);
    b.classList.toggle('on', high);
    b.title = high
      ? '音质：高，点一下换成播放器原声'
      : '音质：普通，点一下换成高音质';
    b.setAttribute('aria-pressed', high ? 'true' : 'false');
  }
  /// 切档：写同一个键（设置页那行跟着变），立刻换声——同一首接着放，不从头开始
  function aqSetTier(on) {
    // M-426：音质档位（外挂音轨取流）整条停用，声音只由画面里的 B 站播放器出，
    // 所以这颗按钮不再有意义——真点了就如实说一句，别给「切了就好了」的假象。
    toast('声音由 B 站播放器出，音质在画面里调');
  }
  // #region 播放层浮层
  /// 屏蔽层（M-266 加；M-268 一度默认关，M-517 按要求改回默认开）：开着时画面收不到鼠标事件，
  /// B 站自己的 hover 条、中央播放键就不出来；关掉就能直接点画面。开关状态跟设置页共用同一个 localStorage 键。
  /// 默认开，但存储里已经存过值的按存值走（老用户的选择不被覆盖）。
  var LS_SHIELD = 'dali:music-shield';
  var SHIELD_ON = true;                 // 没有任何存储值时的默认（M-517）
  function shieldOn() {
    var v = null;
    try { v = localStorage.getItem(LS_SHIELD); } catch (e) {}
    if (v === '0') return false;
    if (v === '1') return true;
    return SHIELD_ON;
  }
  function applyShield() {
    var sh = el('playShield');
    if (!sh) return;
    // M-339 曾让真页面模式下屏蔽层不生效（要能直接点播放/暂停）；M-517 用户要求屏蔽鼠标默认开着，
    // 所以只要开关是开就挡，真页面也一样——想直接操作画面就把开关关掉。
    sh.hidden = !shieldOn();
  }

  /// M-339/M-340：真页面模式下界面按「能不能管」如实摆：
  /// 音量滑块装上事件推送后就能拖（`data-realctl="1"`），没装上前仍置灰；
  /// 音质那颗（走我们取流的）在真页面模式下整颗隐藏——画面里自己选档。
  function applyRealPage() {
    var real = realPage();
    document.documentElement.setAttribute('data-realpage', real ? '1' : '0');
    var live = real && REAL.armed;
    document.documentElement.setAttribute('data-realctl', live ? '1' : '0');
    var v = el('vol');
    if (!v) return;
    // M-488：取流模式没有页面可管，音量归我们自己的 <audio>，滑块永远能拖
    v.disabled = real && !live && !fetMode();
    v.title = real ? (live ? '音量' : '音量（画面加载中）') : '';
    v.setAttribute('aria-label', v.title || '音量');
    // M-578：气泡里那根竖滑块跟着同样的「能不能管」灰着
    if (window.__daliVolPaint) window.__daliVolPaint();
  }

  // ---------------------------------------------------------------- 画面里的细悬浮层（M-281）
  // 用户口径（经理改过的卡）：条子在**视频画面内部**、贴画面底边，不是视频外面。
  // 屏幕外那层不吃鼠标：屏蔽层默认关，鼠标直接落在画面上（点一下暂停、再点继续，仍靠 M-279 的
  // __daliPlayFix 接管，我们不发模拟鼠标）。这条只占自己那一窄条（底 8、右 8、宽 ≤ 2/3），
  // 其它位置的点击照旧落到画面；点了用系统浏览器开当前 BV 的页面——不开我们的窗、不切歌、不暂停。
  // 摆位全交给 CSS（right/bottom/max-width），JS 只管显示/隐藏，所以缩放窗口也不会留旧宽度。
  var PH = { on: false, hideT: 0, holdT: 0 };

  /// M-366 B：条子摆在画面**外面**（.play-hover 是 .play-row 的兄弟，盖在画面上沿底边），
  /// 鼠标从画面挪到按钮上时，先离开 iframe → `box` 收到 pointerleave → 立刻收条子；
  /// 按钮的 pointerenter 根本来不及救（条子已经在 180ms 里被摘掉了），用户看到的就是
  /// 「一指向就消失」。所以离开画面不立刻收，先挂一个 480ms 的宽限：这段时间里鼠标落到
  /// 按钮上就把宽限取消、条子留着；真移走了才收。
  function playHoverHold() {
    if (!PH.on) return;
    clearTimeout(PH.holdT);
    PH.holdT = setTimeout(function () { playHoverShow(false); }, 480);
  }

  function playHoverShow(on) {
    var bar = el('playHover');
    if (!bar) return;
    clearTimeout(PH.hideT);
    if (on) clearTimeout(PH.holdT);
    if (on) {
      // M-496：取流内核不写 EMB.bvid（页面内核才写），以前只认它，导致换内核后这层悬浮再也不出来。
      // 挂在「层展开 + 有当前歌」上，两个内核都成立。
      var bv = EMB.bvid || (S.cur && S.cur.bvid) || '';
      if (!EMB.expanded || !bv) return;          // 没展开、没挂歌就不出来
      PH.on = true;
      bar.hidden = false;
      requestAnimationFrame(function () { if (PH.on) bar.classList.add('is-on'); });
    } else {
      PH.on = false;
      bar.classList.remove('is-on');
      PH.hideT = setTimeout(function () { if (!PH.on) { bar.hidden = true; bar.classList.remove('is-on'); } }, 180);
    }
  }

  (function playHoverBoot() {
    var box = el('playBox'), bar = el('playHover'), btn = el('playHoverOpen');
    if (!box || !bar || !btn) return;
    // 指针进/出画面：iframe 会把框内的移动全吃掉，所以只能靠进出这一下（够用，条子在画面外）
    box.addEventListener('pointerenter', function () { playHoverShow(true); });
    // M-366 B：离开画面先给 480ms 宽限，鼠标挪到按钮上就不收（原来直接收 → 一指向就消失）
    box.addEventListener('pointerleave', function () { playHoverHold(); });
    // 只有按钮自己吃鼠标（容器 pointer-events:none，M-298 起容器是画面 2/3 宽的一条带子，
    // 让它吃事件会把两侧画面的点击一起吞掉），所以「停在按钮上别缩回去」挂在按钮上
    btn.addEventListener('pointerenter', function () { playHoverShow(true); });
    // M-366 B：离开按钮同样给宽限——鼠标从条子移回画面时，画面那一侧会 pointerenter 接上
    btn.addEventListener('pointerleave', function () { playHoverHold(); });
    btn.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      var bv = EMB.bvid || (S.cur && S.cur.bvid);
      if (!bv) { toast('还没有正在播的视频'); return; }
      api('open_url', { url: 'https://www.bilibili.com/video/' + bv }).catch(function (err) {
        toast('没打开浏览器：' + ((err && err.message) || '未知错误'));
      });
    });
    window.addEventListener('resize', function () {
      if (!PH.on) return;
      // 摆位跟着 CSS，不用 JS 重算；这里只是保证条子在画面尺寸变化后还开着
      if (!EMB.expanded || !EMB.bvid) playHoverShow(false);
    });
  })();

  // #endregion 播放层浮层

  // ---------------------------------------------------------------- 第二强调色（M-280 / M-282）
  // 进播放层时按封面取「出现最多的那个颜色」写到 <html> 的内联 --accent-2（旧名 --accent-player），
  // 上方渐变、播放条底色、模块内强调色按钮都跟着走；收起时颜色留到落地动画结束再摘（M-282①），
  // 不在半路抢跳。取色口径（经理卡里定的）：只统计封面中心圆内（M-297）、量化直方图取众数、不是平均值；
  // 剔掉过亮（luma>0.9）、过暗（<0.12）、彩度太低（sat<0.12）的桶；取不到就静默落回 --accent（不乱给颜色）。
  var PA = { key: '', val: '', offT: 0, raf: 0, samples: 0, scope: '' };


  function paHex(r, g, b) {
    function h(v) {
      var s = Math.max(0, Math.min(255, Math.round(v))).toString(16);
      return s.length < 2 ? '0' + s : s;
    }
    return '#' + h(r) + h(g) + h(b);
  }

  /// 取色范围（M-297）：只统计**封面中心一个圆内**的像素。圆心＝画布中心、直径＝封面边长的 60%，
  /// 画布提到 48×48 是为了让圆内参与统计的像素数够（48 边长、半径 14.4，圆内约 651 个，条款要求 ≥400）。
  /// 为什么不是整图：封面四周常有黑边、水印、角标，面积往往比主体还大，整图众数会取到那些。
  var PA_N = 48, PA_RATIO = 0.6;

  /// 数一遍直方图：circle=true 只数圆内的像素。量化仍是每通道 4bit（4096 桶）、桶内攒平均色。
  function paTally(d, n, circle) {
    var hist = {}, seen = 0;
    var cx = (n - 1) / 2, cy = (n - 1) / 2;
    var rad = n * PA_RATIO / 2, rsq = rad * rad;
    for (var y = 0; y < n; y++) {
      for (var x = 0; x < n; x++) {
        if (circle) {
          var dx = x - cx, dy = y - cy;
          if (dx * dx + dy * dy > rsq) continue;              // 圆外不算
        }
        var i = (y * n + x) * 4;
        if (d[i + 3] < 128) continue;                         // 透明像素不算
        var r = d[i], gg = d[i + 1], b = d[i + 2];
        var k = (r >> 4) * 256 + (gg >> 4) * 16 + (b >> 4);   // 每通道 4bit → 4096 个桶
        var o = hist[k] || (hist[k] = { n: 0, r: 0, g: 0, b: 0 });
        o.n++; o.r += r; o.g += gg; o.b += b; seen++;
      }
    }
    return { hist: hist, n: seen };
  }

  /// 在一份直方图里挑众数：剔掉过亮（luma>0.9）、过暗（<0.12）、彩度太低（sat<0.12）的桶。
  function paBestOf(tally) {
    if (!tally) return '';
    var best = '', bestN = 0, k, o;
    for (k in tally.hist) {
      o = tally.hist[k];
      var rr = o.r / o.n, g2 = o.g / o.n, b2 = o.b / o.n;
      var luma = (0.2126 * rr + 0.7152 * g2 + 0.0722 * b2) / 255;
      var mx = Math.max(rr, g2, b2) / 255, mn = Math.min(rr, g2, b2) / 255;
      var sat = mx <= 0 ? 0 : (mx - mn) / mx;
      if (luma < 0.12 || luma > 0.9 || sat < 0.12) continue;
      if (o.n > bestN) { bestN = o.n; best = paHex(rr, g2, b2); }
    }
    return best;
  }

  function paFromImage(img) {
    try {
      var n = PA_N, cv = document.createElement('canvas');
      cv.width = n; cv.height = n;
      var g = cv.getContext('2d', { willReadFrequently: true });
      if (!g) return '';
      g.drawImage(img, 0, 0, n, n);
      var d = g.getImageData(0, 0, n, n).data;
      var inner = paTally(d, n, true);                       // 中心圆内
      PA.samples = inner.n;
      PA.scope = 'circle';
      var best = paBestOf(inner);
      if (!best) {
        // 圆内一个合格桶都没有：允许退回整图取一次（M-297 条款 4）；再没有就落回 --accent
        var whole = paTally(d, n, false);
        PA.samples = whole.n;
        PA.scope = 'full';
        best = paBestOf(whole);
      }
      return best;
    } catch (e) {
      return '';                                            // 画布拿不到像素（被 CORS 挡）就兜底
    }
  }

  /// 收起：颜色留到落地动画结束再摘（M-282①）。收口用 .play-layer 的 transform transitionend，
  /// 另留 320ms 定时兜底（动效被关掉/被别的样式覆盖时不至于永远留着）；落地前又展开就撤掉待办。
  function paClearLater() {
    var root = document.documentElement, body = document.body;
    var layer = document.querySelector('.play-layer'), done = false;
    function fin() {
      if (done) return;
      done = true;
      if (PA.offT) { clearTimeout(PA.offT); PA.offT = 0; }
      if (layer) layer.removeEventListener('transitionend', onEnd);
      if (EMB.expanded) return;                 // 已经又展开了：交给展开逻辑，这次不摘
      // 落地这一帧就要落回系统色：临时关掉播放条的 220ms 过渡，别在落地后又慢慢褪色
      if (body) body.classList.add('pa-snap');
      root.style.removeProperty('--accent-2');
      if (body) body.classList.remove('pa-on');
      setTimeout(function () { if (body) body.classList.remove('pa-snap'); }, 60);
    }
    function onEnd(e) {
      if (e.target === layer && e.propertyName === 'transform') fin();
    }
    if (PA.offT) clearTimeout(PA.offT);
    if (layer) layer.addEventListener('transitionend', onEnd);
    PA.offT = setTimeout(fin, 320);
  }

  /// on=true 时取封面色并写上；on=false 时按落地节奏延后摘（不再一收起就跳回系统色）。
  function applyPlayerAccent(on) {
    var root = document.documentElement, body = document.body;
    if (!on) { paClearLater(); return; }
    if (PA.offT) { clearTimeout(PA.offT); PA.offT = 0; }
    if (body) body.classList.add('pa-on');
    var img = el('cover');
    var src = img ? (img.currentSrc || img.src || '') : '';
    if (!src) { root.style.removeProperty('--accent-2'); return; }
    if (PA.key === src && PA.val) {
      root.style.setProperty('--accent-2', PA.val);
      return;
    }
    PA.key = src;
    var c = img.complete && img.naturalWidth ? paFromImage(img) : '';
    PA.val = c || '';
    if (c) root.style.setProperty('--accent-2', c);
    else root.style.removeProperty('--accent-2');
  }

  // 封面真正加载完再算一次：换歌时封面 src 会先被清空再填新图，
  // 那一下取不到像素，只靠调用方补算会漏（结构上留一个常驻监听兜住）。
  (function () {
    var c = el('cover');
    if (c) c.addEventListener('load', function () { if (EMB.expanded) applyPlayerAccent(true); });
  })();

  // ---------------------------------------------------------------- 第二强调色的取色源
  // M-283 曾让 --accent-2 跟着「视频画面主色」走（每秒问一次内核 music_embed_color）。
  // 用户 2026-11-22 改口：还是用封面那个稳的颜色（画面会随剧情/字幕一直变，播放条跟着抖）。
  // 所以 M-285 把这条周期性取色整段删了：一首歌从进播放层到收起，music_embed_color 调用 0 次；
  // 内核那条只读命令保留不删（没副作用，以后可能还要用），只是前端不再调。

  // ---------------------------------------------------------------- 播放条频谱（M-277）
  // 真实频段：声音由内核实测（WASAPI loopback + FFT），前端只负责画。
  // M-510：内核从 12 段改成 24 段（每段更窄），播放条这 12 根按比例重采样后再画。
  // 位置在播放条里 ♡ 左边，绝对定位——不占 flex、不推现有按钮、不改播放条高度。
  // 只在「画面真播着」时拉数；暂停/切歌本地按拍收干净（100ms 一拍，3 拍 ≈ 300ms）；
  // 设置里关掉就一条命令都不发，内核那边没人问满 5 秒会自己关掉采集。
  var LS_SPEC = 'dali:music-spectrum';
  var SPEC = { vals: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], bars: [], box: null, timer: 0, busy: false, ok: false, bvid: '', dirty: true, last: [] };
  function specOn() {
    var v = null;
    try { v = localStorage.getItem(LS_SPEC); } catch (e) {}
    return v !== '0';                       // 默认开
  }
  function specBars() {
    var box = el('specBar');
    if (!box) return [];
    if (SPEC.box !== box || !SPEC.bars.length) {
      SPEC.box = box;
      SPEC.bars = [].slice.call(box.children);
    }
    return SPEC.bars;
  }
  /// 摆位：贴着 ♡ 左边 8px、垂直居中。左边空间不够（窄窗口）就整条藏起来——
  /// 宁可没有，也不压住左边那组封面/歌名，更不把现有按钮推开。
  function specPlace() {
    var box = el('specBar'), bar = el('bar'), mode = el('playMode'), curT = el('cur');
    if (!box || !bar || !mode || !curT) return false;
    var br = bar.getBoundingClientRect(), mr = mode.getBoundingClientRect();
    var cr = curT.getBoundingClientRect();
    if (!mr.width || !br.width || !cr.width) { box.hidden = true; return false; }
    // M-443：频谱从 ♡ 左边挪到播放条右侧——落在中间那组键与右侧时间里那截空处，
    // 贴着右边时间（`#cur`）左缘 10px；至少要离「播放模式」那颗 8px，否则整条藏起来。
    // 右侧那组是 justify-content:flex-end，它左半边本来就是空的，频谱绝对定位落进去，不推任何按钮。
    var left = cr.left - br.left - 96 - 10;
    if (left < mr.right - br.left + 8) { box.hidden = true; return false; }
    box.style.left = Math.round(left) + 'px';
    box.style.top = Math.round(cr.top - br.top + (cr.height - 12) / 2) + 'px';
    return true;
  }
  /// 只写「确实变了」的那几段，而且写的是 transform（合成层，不触发布局）：
  /// 改 height 每拍都会让播放条重排、还连带里面的内嵌画面，实测多花 2%~58%（M-277 性能排查）。
  function specPaint(vals) {
    var bars = specBars();
    if (bars !== SPEC.bars) { SPEC.bars = bars; SPEC.last = []; }
    for (var i = 0; i < bars.length; i++) {
      var v = Math.max(0, Math.min(1, Number(vals[i]) || 0));
      var h = Math.round(v * 12);
      if (SPEC.last[i] === h) continue;
      SPEC.last[i] = h;
      bars[i].style.transform = 'scaleY(' + (h / 12).toFixed(3) + ')';
    }
  }
  function specShow(show) {
    var box = el('specBar');
    if (box) box.hidden = !show;
  }
  /// 一拍：没歌 / 关掉 → 整条藏；暂停 → 本地衰减到 0，不拉数；播着 → 拉内核缓存
  function specTick() {
    var box = el('specBar');
    if (!box) return;
    if (!specOn() || !S.cur || !EMB.bvid) { specShow(false); SPEC.ok = false; return; }
    // 摆位只在「换歌 / 窗口尺寸变了 / 开关切换」时重算。每拍都量 rect 会连带页面里的
    // 内嵌 iframe 一起重排重绘，实测那样能把开频谱的 CPU 推到 +58%（M-277 性能排查）。
    if (SPEC.dirty || SPEC.bvid !== EMB.bvid) {
      SPEC.dirty = false;
      SPEC.bvid = EMB.bvid;
      SPEC.ok = specPlace();
    }
    if (!SPEC.ok) { specShow(false); return; }
    if (SPEC.busy) return;
    if (EMB.paused) {
      var dec = [], top = 0;
      for (var i = 0; i < SPEC.vals.length; i++) {
        // 150ms 一拍、每拍减 0.5：从满格到 0 只要 2 拍（≈300ms），符合 M-277 的归零口径
        var d = SPEC.vals[i] - 0.5;
        dec.push(d < 0.02 ? 0 : d);
        if (dec[i] > top) top = dec[i];
      }
      SPEC.vals = dec;
      specShow(true);
      specPaint(dec);
      return;
    }
    SPEC.busy = true;
    api('audio_spectrum').then(function (d) {
      SPEC.busy = false;
      var bands = (d && d.bands) || [];
      // M-510：内核从 12 段改成 24 段，播放条还是 12 根——按比例重采样到条数，别只取前一半
      var _sb = specBars();
      if (_sb.length && bands.length && _sb.length !== bands.length) {
        var _o = [];
        for (var _k = 0; _k < _sb.length; _k++) {
          var _pos = (_k / Math.max(1, _sb.length - 1)) * (bands.length - 1);
          var _l0 = Math.floor(_pos), _h0 = Math.min(bands.length - 1, _l0 + 1), _fr = _pos - _l0;
          _o.push((Number(bands[_l0]) || 0) * (1 - _fr) + (Number(bands[_h0]) || 0) * _fr);
        }
        SPEC.vals = _o;
      } else {
        SPEC.vals = bands.length ? bands : SPEC.vals;
      }
      if (!SPEC.ok) { specShow(false); return; }
      specShow(true);
      specPaint(SPEC.vals);
    }).catch(function () { SPEC.busy = false; });
  }
  if (el('specBar')) {
    specPaint(SPEC.vals);
    if (!SPEC.timer) SPEC.timer = setInterval(specTick, 150);
    window.addEventListener('resize', function () {
      clearTimeout(SPEC._rz);
      SPEC._rz = setTimeout(function () { SPEC.dirty = true; if (specOn()) specTick(); }, 120);
    });
    window.addEventListener('storage', function (e) {
      if (!e || e.key !== LS_SPEC) return;
      SPEC.dirty = true;
      if (!specOn()) { specShow(false); return; }
      specTick();
    });
  }

  // #region 播放层频谱
  // 用户要的：频谱从播放条上那条 96×12 挪进播放层、贴着播放条上沿铺满整条宽度。
  // 数据是内核那 24 段真实频段（WASAPI loopback + FFT），前端只做横向插值铺宽，
  // 不编数据、不跟节拍乱跳。收起播放层就停表不拉数（省电，也符合 M-508 条款 3）。
  // M-509：光晕整段删除（用户嫌简陋、还能看到横线）；三点菜单那个开关改成「有没有频谱」。
  var LS_PLAY_SPEC = 'dali:music-spec';
  var LS_PLAY_SPEC_OLD = 'dali:music-spec-glow';   // 旧键（当年管光晕），读一次兼容后清掉
  // M-511：低频 onset 脉冲（经理定的规格，这几个数别改）
  var LS_PLAY_SPEC_PULSE = 'dali:music-spec-pulse';
  var PULSE_D = 0.10;      // 低频均值两帧间的最小突增
  var PULSE_GAP = 120;     // 两次触发最小间隔(ms)
  var PULSE_FLOOR = 0.30;  // 低频均值低于这个不触发（防噪声）
  var PULSE_DECAY = 0.85;  // 每帧衰减
  var PULSE_STR = 0.45;    // 强度（设置项可改，默认 0.45）
  // M-512：和绝对值混着画的「相对量」（用户选的 C 方案：显示 = 0.35 × 绝对 + 0.65 × 相对）
  // 音乐一直在响时绝对高度一直停在中高位，看不出「落下去」；每根减掉自己最近约 2.5 秒的基线，
  // 鼓点那一帧比基线高就冲上去、间隙比基线低就落下来，才有呼吸。
  var REL_RATE = 0.02;     // 基线每帧跟进速度（50ms 一帧 → 时间常数约 2.5s）
  var REL_RATE_FAST = 0.15;// 重置后头 2 秒（40 帧）用这个快挡，让基线几帧就跟上新歌的响度
  var REL_FAST_FRAMES = 40;// 快挡持续多少帧（50ms × 40 = 2s）
  var REL_GAIN = 3.0;      // 相对量放大倍数
  var REL_MIX = 0.65;      // 相对量占比（用户定的 0.65）
  var PSPEC = { cv: null, ctx: null, w: 0, h: 0, dpr: 0, bars: 0, vals: [], timer: 0, busy: false, energy: 0, env: 0, envLo: null, envHi: null, norm: 0.5,
    pulse: 0, pulseStr: PULSE_STR, lowPrev: 0, lastHit: 0, hits: 0, hpx: [],
    base: [], pauseAt: 0 };
  /// 播放层频谱显示开关：M-560 起出厂默认关（没存过值就不画）；旧键 '1' 兼容成开，然后迁移到新键
  function playSpecOn() {
    var v = null, old = null;
    try { v = localStorage.getItem(LS_PLAY_SPEC); old = localStorage.getItem(LS_PLAY_SPEC_OLD); } catch (e) {}
    if (v !== null) return v === '1';
    if (old === '1') { try { localStorage.setItem(LS_PLAY_SPEC, '1'); localStorage.removeItem(LS_PLAY_SPEC_OLD); } catch (e2) {} return true; }
    if (old === '0') { try { localStorage.removeItem(LS_PLAY_SPEC_OLD); } catch (e3) {} }
    // M-560：播放层频谱出厂默认关（以前默认开；用户拍板）。
    return false;
  }
  /// M-511：脉冲强度四档 0 / 0.25 / 0.45 / 0.7（键 dali:music-spec-pulse，默认 0.45）
  function playSpecPulse() {
    var v = null;
    try { v = localStorage.getItem(LS_PLAY_SPEC_PULSE); } catch (e) {}
    var x = parseFloat(v);
    if (!isFinite(x) || x < 0) return PULSE_STR;
    return Math.min(1, x);
  }
  /// M-511：每帧算低频 onset。b00~b03 是同一个 FFT 频点、b05/b06 同理，
  /// 所以用 8 段均值，一个鼓点天然只算一次事件，别逐段判成多次。
  /// 命中 → pulse 置 1、hits+1；之后每帧 ×0.85 衰减。强度 0 = 关，连命中的不记。
  function pspecPulseStep() {
    var str = playSpecPulse();
    PSPEC.pulseStr = str;
    var arr = PSPEC.vals || [], low = 0;
    for (var i = 0; i < 8; i++) low += Number(arr[i]) || 0;
    low /= 8;
    var d = low - (PSPEC.lowPrev || 0);
    PSPEC.lowPrev = low;
    var now = Date.now();
    if (d >= PULSE_D && low >= PULSE_FLOOR && now - (PSPEC.lastHit || 0) > PULSE_GAP) {
      PSPEC.lastHit = now;
      // 命中次数照记：设成「关」时也要能证明检测这一层还活着（验收第 3 条）
      PSPEC.hits = (PSPEC.hits || 0) + 1;
      // 强度 0 = 完全不抬，连 pulse 都不置 1
      if (str > 0) PSPEC.pulse = 1;
    }
    PSPEC.pulse = (PSPEC.pulse || 0) * PULSE_DECAY;
  }
  /// 强调色从 token 现取；取不到就这一帧不画——绝不在这写死一个色值
  function pspecAccent() {
    try { return getComputedStyle(document.documentElement).getPropertyValue('--accent-raw').trim(); } catch (e) { return ''; }
  }
  /// 尺寸/竖条数：宽度按「约每 5px 一根」算，最少 24、最多 240；换了宽度才重建
  function pspecFit() {
    if (!PSPEC.cv) PSPEC.cv = el('playSpec');
    var cv = PSPEC.cv;
    if (!cv) return false;
    var r = cv.getBoundingClientRect();
    var w = Math.round(r.width), h = Math.round(r.height);
    if (!w || !h) return false;
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    if (PSPEC.w === w && PSPEC.h === h && PSPEC.dpr === dpr && PSPEC.vals.length) return true;
    PSPEC.w = w; PSPEC.h = h; PSPEC.dpr = dpr;
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
    var ctx = cv.getContext('2d');
    if (!ctx) return false;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    PSPEC.ctx = ctx;
    // M-510 返修（用户说空间上「一截一截」）：24 段插到 200 根太密，每根才 1~2 条像素感很碎；
    // 根数上限降到 120（宽度 /12），条宽跟着放宽，相邻根之间的过渡才看得出来。
    var n = Math.max(20, Math.min(120, Math.floor(w / 12)));
    if (n !== PSPEC.bars) {
      PSPEC.bars = n;
      PSPEC.vals = new Array(n);
      PSPEC.smooth = new Array(n);                // M-510：时间平滑后的值（每根一份）
      PSPEC.disp = new Array(n);                  // M-510：真正画出来的高度（重力回落用）
      PSPEC.base = []; PSPEC.baseFrames = 0;                            // M-512：慢速基线，换了根数就重建（首帧按当帧值初始化）
      // M-509：数据源修在 kernel（回落 0.55、dB 区间 −45~0），前端不再做二次拉伸，直接画 vals
      for (var i = 0; i < n; i++) { PSPEC.vals[i] = 0; PSPEC.smooth[i] = 0; PSPEC.disp[i] = 0; }
    } else if (!PSPEC.smooth || PSPEC.smooth.length !== n || !PSPEC.disp || PSPEC.disp.length !== n) {
      // 根数没变但这俩数组还是旧的/没有（热重载或老状态）——补齐，别让整块不画
      PSPEC.smooth = new Array(n);
      PSPEC.disp = new Array(n);
      for (var j = 0; j < n; j++) { PSPEC.smooth[j] = 0; PSPEC.disp[j] = 0; }
    }
    return true;
  }
  /// 画一帧：只有竖条（贴底、宽度按格均分）；M-509 起光晕整段删除
  function pspecDraw() {
    if (!pspecFit()) return;
    var ctx = PSPEC.ctx, w = PSPEC.w, h = PSPEC.h, n = PSPEC.bars;
    if (!ctx || !n) return;
    ctx.clearRect(0, 0, w, h);
    var accent = pspecAccent();
    if (!accent) return;
    var padBottom = Math.round(6 * (h / 88));
    var base = h - padBottom;                     // 竖条底边：离播放条上沿留一点，不贴死
    // M-509：原来是 h - base - 6，画布只有 ~85px 高时算出来是 0，竖条全压成 1~4px。
    // 改成按底边以上的空间给比例。
    var maxH = Math.max(6, Math.round(base * 0.62));
    PSPEC.maxH = maxH;                            // 验收用：满高多少 px
    var step = w / n;
    // M-508 返修：以前夹在 1~4px，用户看着「好细」；现在按格距的 2/3 给，4~6px 之间取整
    // M-510 返修：根数降到 120 后格距变宽（~16px），条宽跟着放到格距的 ~78%，上限 14px，别还是 6px 一根
    var bw = Math.max(2, Math.min(14, Math.round(step * 0.78)));
    var hpx = PSPEC.hpx || (PSPEC.hpx = new Array(n));
    // M-509：整片包络调制（经理定）——单根在跳、整幅不动，用户看着还是平。
    // 第二层再套一个慢速归一：env 相对这首歌自己的低点/高点算 norm（0~1），
    // 然后系数 = 0.30 + 0.70 * norm，整片在「三成高」和「满高」之间来回呼吸。
    // M-510 补：门限按「整首歌的响度」划，高度按「当帧相对它多响」调（经理定）
    // peak 是当帧最强那根；慢速峰值 refPeak 每帧只掉 0.0007（约 30 秒落到 0.02），
    // 反映整首歌有多响，不被当帧抖动带偏。ref 下限 0.30，防极安静的开头把门限压穿、放出底噪。
    // 用独立字段 refPeak 而不是抢 M-509 的 envHi：那个每帧掉 0.003 还被 env 顶回去，两套衰减会打架。
    var peak = 0;
    for (var p = 0; p < n; p++) {
      var pv = Math.max(0, Math.min(1, PSPEC.vals[p] || 0));
      if (pv > peak) peak = pv;
    }
    PSPEC.refPeak = Math.max(peak, (PSPEC.refPeak || peak) - 0.0007);
    var ref = Math.max(0.30, PSPEC.refPeak);
    var gate = Math.max(0.22, 0.35 * ref);       // ① 门限：绝对 0.22 兜底，相对 35% 跟整首歌走
    var norm = Math.min(1, peak / ref);          // ② 当帧相对响度 0~1
    var gain = 0.40 + 0.60 * norm;               // 安静段整体压矮（0.40×），响段拉满（1.0×）
    // M-510 返修（用户点名 B/C）：门限之后先做时间平滑，再走「重力」回落——
    // 上升直接跟到位，下降按每帧固定量往下掉（不是指数趋近），看着是匀速落，不是断崖。
    // 参照 audioMotion-analyzer 的 smoothing / gravity：20fps 取 0.035/帧（约 1.4 秒从满到 0）。
    var SMOOTH = 0.35, GRAVITY = 0.035;
    var smoothArr = PSPEC.smooth, dispArr = PSPEC.disp;
    for (var i = 0; i < n; i++) {
      var rv = Math.max(0, Math.min(1, PSPEC.vals[i] || 0));
      var raw = rv < gate ? 0 : rv;              // M-510：够不着这道门就不画，别拖一截底噪
      var sm = (smoothArr[i] || 0) + (raw - (smoothArr[i] || 0)) * SMOOTH;
      smoothArr[i] = sm;
      var dv = dispArr[i] || 0;
      dv = sm > dv ? sm : Math.max(sm, dv - GRAVITY);   // 冲上去立即到位，落下来匀速
      dispArr[i] = dv;
    }
    // 竖条：均分整条宽度；高度 = 这一格的插值能量 × 增益，再叠一次脉冲抬升
    ctx.fillStyle = accent;
    var pstr = PSPEC.pulseStr == null ? PULSE_STR : PSPEC.pulseStr;
    var pulse = PSPEC.pulse || 0;
    var baseArr = PSPEC.base;
    // M-512：重置后的头 40 帧（2s）基线走快挡，几帧就跟上新歌响度；之后回到 0.02 的慢速跟随
    var bFrames = (PSPEC.baseFrames || 0) + 1;
    PSPEC.baseFrames = bFrames;
    var bRate = bFrames <= REL_FAST_FRAMES ? REL_RATE_FAST : REL_RATE;
    for (var j = 0; j < n; j++) {
      var v = Math.max(0, Math.min(1, (dispArr[j] || 0) * gain));
      // M-512（用户选 C）：每根维护慢速基线，相对量 = (当帧 − 基线) ×3，正负都算（间隙帧要能真的掉下去）；
      // 显示 = 0.35 × 绝对 + 0.65 × 相对。基线首帧直接用当帧值（不从 0 起，否则头 3 秒全体冲顶）。
      // 补：刚开层 / 刚切歌那一两帧 v 常常接近 0，拿它种基线会让随后真正的音乐一路爆表
      //（实测：切歌后 1 秒内冲到 96%），所以基线只在「有声音」（v ≥ 0.10）的那一帧才种。
      var b = baseArr[j], rel = 0;
      if (b == null) {
        if (v >= 0.10) { b = v; baseArr[j] = b; }
      } else {
        b += (v - b) * bRate; baseArr[j] = b;
        // M-512：重置后的头 2 秒（快挡）相对量封顶 0.35 —— 新歌第一声直接是副歌时，
        // 基线还没来得及跟上，不封顶就会一路冲到 95%（实测切歌后 0.2 秒就到 95%）。
        // 往下那半不封，间隙帧照样掉。2 秒后回到完整 [−1, 1]。
        rel = (v - b) * REL_GAIN;
        if (bFrames <= REL_FAST_FRAMES) rel = Math.min(rel, 0.35);
        rel = Math.max(-1, Math.min(1, rel));
      }
      var dv2 = Math.max(0, Math.min(1, (1 - REL_MIX) * v + REL_MIX * rel));
      if (j === 0) { PSPEC.dbgV = v; PSPEC.dbgB = b; PSPEC.dbgD = dv2; }   // 验收用：第 0 根的 v / 基线 / 混合后值
      // M-511：脉冲只抬「显示高度」，绝不写回 PSPEC.vals。
      // 乘性抬升 = 动态留白：峰值 0.94 时只剩 0.06 空间，抬 0.45 也只到 0.97，永远顶不满。
      // M-512：脉冲加在最后一级（混合之后再抬），顺序别换
      var vb = dv2 + (1 - dv2) * pulse * pstr;
      var bh = vb > 0 ? Math.max(1, Math.round(vb * maxH)) : 0;
      var top = base - bh;
      hpx[j] = bh;                              // 验收用：这一根的实际显示高度（px）
      var x = (j + 0.5) * step - bw / 2;
      ctx.globalAlpha = 0.55 + 0.45 * (bh / Math.max(1, maxH));
      if (ctx.roundRect) {
        ctx.beginPath();
        ctx.roundRect(x, top, bw, bh, Math.min(1.5, bw / 2));
        ctx.fill();
      } else {
        ctx.fillRect(x, top, bw, bh);
      }
    }
    pspecProbePush(hpx, maxH, pstr);
    ctx.globalAlpha = 1;
  }
  /// M-509：整片包络 + 慢速归一（经理定的参数，别改数值）
  /// env 快攻慢放（约 0.5~0.8 秒落到三成）；envLo 约 5 秒慢爬到这首歌的低点，
  /// envHi 约 6 秒慢降贴着高点；span 太窄（安静说话那种）就当没动态，norm 固定 0.5。
  function pspecEnv() {
    PSPEC.env = Math.max(PSPEC.energy, (PSPEC.env || 0) * 0.88);
    if (PSPEC.envLo == null) { PSPEC.envLo = PSPEC.env; PSPEC.envHi = PSPEC.env; }
    PSPEC.envLo = Math.min(PSPEC.env, PSPEC.envLo + 0.002);
    PSPEC.envHi = Math.max(PSPEC.env, PSPEC.envHi - 0.003);
    var span = PSPEC.envHi - PSPEC.envLo;
    PSPEC.norm = span < 0.08 ? 0.5 : Math.max(0, Math.min(1, (PSPEC.env - PSPEC.envLo) / span));
  }
  /// 一拍：收起 / 没歌 / 频谱关掉 → 不画不拉数；暂停 → 本地衰减到 0（≈300ms）；
  /// 播着 → 拉内核缓存那 24 段，横向插值到整条宽度
  function pspecTick() {
    // M-508 返修：以前要求 EMB.bvid 非空才画，画面那一路没挂上（或还没起播）时整条一直是空的；
    // 频谱读的是系统混音（跟哪一路出声无关），只要层开着、有歌在放就该画。
    if (!playSpecOn()) { pspecStop(); return; }
    if (!EMB.expanded) return;
    if (!S.cur && !EMB.bvid) return;
    var n = PSPEC.bars;
    if (EMB.paused) {
      if (!n || !PSPEC.vals.length) return;
      var top = 0;
      for (var i = 0; i < n; i++) {
        var d = (PSPEC.vals[i] || 0) - 0.5;
        PSPEC.vals[i] = d < 0.02 ? 0 : d;
        if (PSPEC.vals[i] > top) top = PSPEC.vals[i];
      }
      PSPEC.energy = top * 0.6;
      // M-512：暂停超过 1 秒就清基线，重新播时按当时的电平重建（暂停一会儿再播不该顶着一记旧基线）
      if (!PSPEC.pauseAt) PSPEC.pauseAt = Date.now();
      else if (Date.now() - PSPEC.pauseAt > 1000) PSPEC.base = []; PSPEC.baseFrames = 0;
      // M-511：暂停时脉冲也照常衰减，别让它冻在 1 上
      pspecPulseStep();
      // M-509：暂停时包络也一起掉下来，别让系数冻在鼓点那一下
      pspecEnv();
      pspecDraw();
      return;
    }
    // M-512：正常播着就不算「暂停计时」，下次暂停从头算
    PSPEC.pauseAt = 0;
    PSPEC.paused = false;
    if (PSPEC.busy) return;
    PSPEC.busy = true;
    api('audio_spectrum').then(function (d) {
      PSPEC.busy = false;
      var bands = (d && d.bands) || [];
      if (!bands.length) return;
      if (!pspecFit()) return;
      var cnt = PSPEC.bars, sum = 0, mx = 0, last = bands.length - 1;
      for (var i = 0; i < cnt; i++) {
        var pos = (i / Math.max(1, cnt - 1)) * last;
        var lo = Math.floor(pos), hi = Math.min(last, lo + 1), f = pos - lo;
        var raw = (Number(bands[lo]) || 0) * (1 - f) + (Number(bands[hi]) || 0) * f;
        raw = Math.max(0, Math.min(1, raw));
        var p = PSPEC.vals[i] || 0;
        // M-509：回落 0.35 → 0.55（上冲仍比回落快一点，但一拍就落下去大半）；
        // 再加噪声门：插值后低于 0.06 直接按 0 画，安静时真贴底、不拖着一截水位线。
        var nv = raw > p ? p + (raw - p) * 0.75 : p + (raw - p) * 0.55;
        PSPEC.vals[i] = nv < 0.06 ? 0 : nv;
        // M-509：前端不再做二次拉伸了（数据源已在 kernel 修好：回落 0.55、dB −45~0）。
        // 经理明确「不要两个地方同时动，否则调不出来」，所以这里只用活动值 vals。
        sum += PSPEC.vals[i];
        if (PSPEC.vals[i] > mx) mx = PSPEC.vals[i];
      }
      PSPEC.energy = (sum / cnt) * 0.55 + mx * 0.45;
      pspecPulseStep();
      pspecEnv();
      pspecDraw();
    }).catch(function () { PSPEC.busy = false; });
  }
  function pspecStart() {
    if (!el('playSpec')) return;
    PSPEC.w = 0;                            // 每次开层都重新量一次（层高/宽度可能变了）
    pspecFit();                             // 先按新宽度定好画布与竖条数
    pspecDraw();                            // 立刻出一帧（哪怕全是 0 高），免得开层先空一块
    pspecTick();                            // 顺手拉一次数据，不等第一个 50ms
    // M-510：采样从 100ms 提到 50ms（20fps）；内核同步改成 50ms 一拍，两边对齐
    if (!PSPEC.timer) PSPEC.timer = setInterval(pspecTick, 50);
  }
  function pspecStop() {
    if (PSPEC.timer) { clearInterval(PSPEC.timer); PSPEC.timer = 0; }
    if (PSPEC.ctx) { try { PSPEC.ctx.clearRect(0, 0, PSPEC.w, PSPEC.h); } catch (e) {} }
    if (PSPEC.vals.length) for (var i = 0; i < PSPEC.vals.length; i++) PSPEC.vals[i] = 0;
    // M-510：平滑/重力这两层状态也要清，否则关层再开第一帧会从旧高度往下掉
    if (PSPEC.smooth && PSPEC.smooth.length) for (var k = 0; k < PSPEC.smooth.length; k++) PSPEC.smooth[k] = 0;
    if (PSPEC.disp && PSPEC.disp.length) for (var d2 = 0; d2 < PSPEC.disp.length; d2++) PSPEC.disp[d2] = 0;
    PSPEC.energy = 0;
    // M-511：脉冲状态一起清，关层再开第一帧不会顶着一记旧脉冲
    PSPEC.pulse = 0;
    PSPEC.lowPrev = 0;
    PSPEC.lastHit = 0;
    // M-512：基线、暂停计时一起清
    PSPEC.base = []; PSPEC.baseFrames = 0;
    PSPEC.pauseAt = 0;
    if (PSPEC.hpx && PSPEC.hpx.length) for (var pz = 0; pz < PSPEC.hpx.length; pz++) PSPEC.hpx[pz] = 0;
    PSPEC.env = 0;
    PSPEC.envLo = null;
    PSPEC.envHi = null;
    PSPEC.norm = 0.5;
  }
  // M-511 验收探针：页面里的 window 全局在自动化那侧看不到，所以把状态写进一个隐藏节点的文本（DOM 是两边共用的）
  function pspecProbeEl() {
    var pe = el('pspecProbe');
    if (!pe) {
      pe = document.createElement('span');
      pe.id = 'pspecProbe';
      pe.hidden = true;
      pe.style.display = 'none';
      (document.body || document.documentElement).appendChild(pe);
    }
    return pe;
  }
  function pspecProbePush(hpx, maxH, pstr) {
    try {
      var mxh = 0;
      for (var q = 0; q < hpx.length; q++) if (hpx[q] > mxh) mxh = hpx[q];
      pspecProbeEl().textContent = (PSPEC.hits || 0) + '|' + (+(PSPEC.pulse || 0).toFixed(3)) + '|' +
        (hpx[0] || 0) + '|' + (hpx[20] || 0) + '|' + (hpx[40] || 0) + '|' + mxh + '|' + maxH + '|' + pstr + '|' + (+(PSPEC.lowPrev || 0).toFixed(3)) + '|' +
        (+(PSPEC.dbgV || 0).toFixed(3)) + '|' + (+(PSPEC.dbgB || 0).toFixed(3)) + '|' + (+(PSPEC.dbgD || 0).toFixed(3)) + '|' + (PSPEC.baseFrames || 0);
    } catch (e) {}
  }
  window.addEventListener('resize', function () {
    if (!EMB.expanded) return;
    PSPEC.w = 0;
    clearTimeout(PSPEC._rz);
    PSPEC._rz = setTimeout(function () { if (EMB.expanded) { pspecFit(); pspecDraw(); } }, 120);
  });
  // #endregion 播放层频谱

  /// M-540：播放层一展开就切暗底浅字——只认这一个开关，不看外壳形态/主题
  /// （样式全在 index.html 的 body[data-play-open="1"] 那组里）。
  /// M-555：顺手告诉外壳一声。顶栏模式下外壳要把顶栏里的字和图藏掉、只留右边四个窗口键
  /// （用户 2026-12-05 报的「画面和顶栏冲突」）；这只是一条可见性通知，不是原来那套
  /// 「让外壳让位」——卡片、图标列、边距都不动。
  function setPlayOpen(on) {
    document.body.setAttribute('data-play-open', on ? '1' : '0');
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ type: 'dali:play-open', on: !!on }, '*');
      }
    } catch (e) {}
  }
  function playLayerEl() { return el('playLayer'); }
  function playClipEl() { return el('playClip'); }
  function embedBox() { return el('playBox'); }
  function embedFrameEl() { return el('embedFrame'); }
  function embeded() { return embedOn() && EMB.shown && !!EMB.bvid; }

  /// 播放页底色（M-266）：auto / dark / light 三档只写在 <html data-play-bg>，
  /// 具体颜色由 design/tokens.css 的 --play-bg / --play-ink 给，模块里不写死颜色
  var LS_PLAYBg = 'dali:music-play-bg';
  function applyPlayBg() {
    var v = 'auto';
    try { v = localStorage.getItem(LS_PLAYBg) || 'auto'; } catch (e) {}
    if (v !== 'dark' && v !== 'light') v = 'auto';
    document.documentElement.setAttribute('data-play-bg', v);
  }
  /// 裁切容器下沿贴播放条上沿：高度实测，不在 CSS 里写死（M-268 起量的是 .play-clip）
  function playLayerFit() {
    var clip = playClipEl(), bar = el('bar');
    if (!clip || !bar) return;
    var bh = Math.round(bar.getBoundingClientRect().height) || 68;
    var gap = Math.max(0, Math.round(clip.getBoundingClientRect().top)) || 0;
    clip.style.bottom = (bh + gap) + 'px';
  }

  /// 画面尺寸（M-266 / M-268）：整层中间那块严格 16:9 的框。
  /// 宽 = min(列表可用宽, 舞台可用宽, 舞台可用高 × 16 / 9)——M-268 起用「最大宽」，不再按层宽 84%；
  /// 高度由宽度反推，所以框本身永远是 16:9，两侧露的是层底色而不是黑边。
  function embedSize() {
    var box = embedBox(), stage = el('playStage'), list = el('list');
    if (!box || !stage) return 0;
    var sr = stage.getBoundingClientRect();
    var cs = window.getComputedStyle(stage);
    var padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
    var padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
    var availW = Math.max(160, Math.round(sr.width - padX));
    // M-352：分P 选择搬进歌单后，播放行里只剩画面一格，可用宽不再扣分P 栏宽度
    var availH = Math.max(90, Math.round(sr.height - padY));
    // 列表可用宽：列表内壁宽度（扣掉它自己的左右内距）——画面和歌卡同一条竖线
    var maxW = availW;
    if (list && !realPage()) {
      var lcs = window.getComputedStyle(list);
      var lpad = (parseFloat(lcs.paddingLeft) || 0) + (parseFloat(lcs.paddingRight) || 0);
      var lw = Math.round(list.getBoundingClientRect().width - lpad);
      if (lw > 120) maxW = Math.min(maxW, lw);
    }
    // M-270：宽度是「上限」不是比例；M-275 把上限从 960 收到 480（16:9 → 270 高），
    // 可用宽不足 480 就按可用宽走——400 档就是 400；下限 360 的口径是「正常情况下别小过它」，
    // 可用宽本身不足 360 时仍按可用宽（不设硬下限，否则会撑出横向滚动）。高度再兜一层舞台可用高。
    // M-339：真页面是桌面版布局（内容最小宽 1100），480 这个上限会把播放器挤成小窗——上限抬到
    // 内容区最大宽 1440；窗窄时按可用宽给，B 站页面自己在框里出横向滚动条（我们不缩放、不裁它的 UI）。
    // M-364：真页面要「只留视频本体、最大 780 宽」，框子跟着收到 780（页面里的播放器也钉成 780），
    // 这样画面正好填满框、四周没有多出来的黑边。
    var capW = realPage() ? 780 : 480;

    var w = Math.min(maxW, capW, Math.round(availH * 16 / 9));
    var h = Math.round(w * 9 / 16);
    box.style.width = w + 'px';
    box.style.height = h + 'px';
    return h;
  }

  /// M-287：收起动画结束时，必须让「被播放层盖过、又让开」的那条带重新光栅化。
  /// .play-layer 带 will-change，动画全程跑在合成器上；Chromium 只搬这个层，不重绘它让出来的页面，
  /// 于是每一帧的层边缘会留下 1px 残影（当年按 300ms 算，120Hz 上间距≈962px/300ms/每帧≈27px，正好和用户截图对上；
  /// M-455 把滑动改成 400ms 后这个间距换成 ≈23px，收口做法不变）。
  /// 落地那一帧做两件事：层降级（will-change 收成 auto，下次动画再提）+ 让裁切容器重新合成一次。
  /// 两件都在同一帧、无视觉变化；不是「延时再藏一层」那种遮盖。
  var PLS = { on: false, t: 0, layer: null };

  // #region 播放层滑出
  function playLayerSettle() {
    if (EMB.expanded) return;
    var clip = playClipEl(), layer = playLayerEl();
    if (!clip || !layer) return;
    layer.style.willChange = 'auto';   /* 收起态不占合成层，等下次展开再提（见 embedOpen） */
    clip.style.transform = 'translateZ(0)';
    void clip.offsetWidth;   /* 逼一次同步重排，让上面的合成变更立刻生效 */
    clip.style.transform = '';
  }

  function playLayerArmSettle() {
    var layer = playLayerEl();
    if (!layer || PLS.on) return;
    PLS.on = true;
    PLS.t = setTimeout(function () { PLS.on = false; playLayerSettle(); }, 300);   // M-507：滑动 240ms，留 60ms 余量（恢复 M-489 的值）
    layer.addEventListener('transitionend', function once(e) {
      if (e.propertyName !== 'transform') return;
      layer.removeEventListener('transitionend', once);
      if (PLS.t) { clearTimeout(PLS.t); PLS.t = 0; }
      PLS.on = false;
      /* 下一帧再收口：这时 is-open 已经摘掉、容器也按收起态排过版了 */
      requestAnimationFrame(playLayerSettle);
    });
  }

  /// 展开 / 收起整层：只切外层裁切容器上的一个 class（内层动 transform），
  /// iframe 一直挂着——收起后声音继续，再展开也不重载。
    function embedOpen(on) {
    EMB.expanded = !!on;
    // M-540：先落暗底浅字这枚开关，下面的 playLayerFit 才知道形态 A 要让出多宽一圈
    setPlayOpen(EMB.expanded);
    var clip = playClipEl();
    if (clip) {
      clip.classList.toggle('is-open', EMB.expanded);
      clip.setAttribute('aria-hidden', EMB.expanded ? 'false' : 'true');
      // M-364：真页面模式下播放层底色回到跟封面取的第二强调色（M-366 A 还原，见 index.html）
      clip.classList.toggle('is-real', EMB.expanded && realPage());
      // M-554：同帧强刷一次布局，让 .play-layer 的 transform 过渡从下一帧就起跑。
      // 不刷的话点下去先有 10~16ms 完全不动、第一帧再跳 30px，读着像「愣一下才弹」。
      void clip.offsetHeight;
      // M-367：进播放层先盖一层黑（同一份已注干净的文档会几百毫秒内淡出）；收起时直接摘掉
      if (EMB.expanded) maskBegin(REAL.skinUrl, REAL.need);
      else maskReset();
      // M-488：取流模式层里只有封面大图；页面模式藏掉大图、露出页面帧
      if (EMB.expanded && fetMode()) playArtShow(); else playArtHide();
      if (EMB.expanded) applyCoverBg();   // M-491：每次开层都按当前这首重铺模糊背景
      // M-516：开层前按页面真实 cookie 校一次登录态（内核 5 秒内不会重复问）
      if (EMB.expanded && window.__acctReload) window.__acctReload();
      // M-497：开层就从收起态开始，别把上一次留着的设置面板带回来
      if (EMB.expanded) {
        var pm = el('playMenu'), pb = el('playBgBtn');
        if (pm) pm.hidden = true;
        if (pb) pb.setAttribute('aria-expanded', 'false');
      }
    }
    // M-287：只有展开动画期间把播放层提成独立合成层；收起动画保持原样，
    // 等落地后由 playLayerSettle() 收成 auto（收起动画中途就降级会变成逐帧重绘）
    var lyr = playLayerEl();
    if (lyr && EMB.expanded) lyr.style.willChange = 'transform';
    if (EMB.expanded) playLayerFit();
    // M-508：播放层底部的频谱——只在层展开时取数/画，收起就停表（不拉数据、不耗电）
    if (EMB.expanded) pspecStart(); else pspecStop();
    embedSize();
    applyShield();
    // M-280：进/退播放层时切「强调色_播放器」（封面还没加载完时 400ms 后再补一次）
    applyPlayerAccent(!!EMB.expanded);
    if (EMB.expanded) setTimeout(function () { if (EMB.expanded) applyPlayerAccent(true); }, 400);
    // M-281：收起时把画面下那条悬浮层一起收掉，别留在半空
    if (!EMB.expanded) playHoverShow(false);
    // M-287：收起落地那一帧把残影带重新光栅化（见 playLayerSettle 的说明）
    if (!EMB.expanded) playLayerArmSettle();
    // M-271：展开时顺手把这首的点赞/投币总数读真值（已经读到过就不重复起页）
    if (EMB.expanded && S.cur && !likeBusy) {
      var cb = S.cur.bvid;
      var cc = voteCache[cb] || {};
      if (typeof cc.like !== 'number' || typeof cc.coin !== 'number') {
        // 主路：view 接口（纯 HTTP，走内核，不受 CDP 桥影响）
        voteLoad(cb, true).then(function (vc) {
          var q = vc || {};
          if (typeof q.like === 'number' && typeof q.coin === 'number') return;
          // 兜底：页面里读（CDP 卡着时会超时，所以每条 bvid 只试一次）
          if (statTried[cb] || statBusy) return;
          statTried[cb] = 1;
          pageStat(cb);
        });
      }
    }
  }

  // #endregion 播放层滑出

  function embedCtl(action, value, force) {
    if (!EMB.bvid) return Promise.resolve(null);
    // M-339：真页面没有可控的 session，这条通道整条关掉（发出去只会得到 EMBED_NO_TARGET）
    if (realPage()) return Promise.resolve(null);
    // M-306 返修：等音轨出声的这段时间里，画面一条 play 都不许走（探针/自愈/门禁别处都会推）
    // M-317：门禁自己要「先让画面放起来才解得出帧」时不能也被这条挡住（force），否则画面一暂停就死锁
    if (action === 'play' && EMB.audioWait && EMB.want && !force) return Promise.resolve(null);
    return api('music_embed_ctl', { webview: 'main', action: action, value: value || 0 })
      .catch(function () { return null; });
  }

  /// 播放键图标、body 的 paused 类、歌行「暂停中」三处一起画：内嵌模式下没有 au 事件可听，自己画
  function paintPlaying(on) {
    document.body.classList.toggle('paused', !on);
    document.querySelectorAll('.srow.is-playing').forEach(function (r) { r.classList.toggle('is-paused', !on); });
    el('playBtn').innerHTML = on ? PAUSE_SVG : PLAY_SVG;
    if (!on) buffering(false);
  }
  /// M-454e：播放键判「现在显示的是停还是放」一律读条子本身的显示（`body.paused` 与键上的图标）。
  /// 以前读 REAL.paused，而暂停那一支只画界面、没回写字段 → 暂停中飞快连点两下，两下都判成「在放」。
  function barPaused() { return document.body.classList.contains('paused'); }

  /// 音量只镜像到页面 video：不在这边另算一份，静音与否就看 au.volume 是不是 0
  function embedVol() {
    if (!embeded()) return;
    // M-339：真页面自己出声，别去压它的静音（也压不动）——这一条是「不许装样子」的第一条
    if (realPage()) return;
    // M-302：外挂音轨时画面恒静音——声音只从那个 <audio> 出，绝不出第二路
    if (AQ.active || AQ.pending) { embedCtl('volume', 0); embedCtl('mute'); return; }
    var v = Number(au.volume);
    embedCtl('volume', isFinite(v) ? v : 1);
    embedCtl(v > 0 ? 'unmute' : 'mute');
  }

  function embedPlay() {
    if (!embeded()) return;
    EMB.want = true;
    EMB.paused = false;
    EMB.uiPaused = false;
    embedVol();
    embedCtl('play');
    if (AQ.active && AQ.el) {
      // M-302：恢复时别抢跑——画面从暂停到真跑起来有一小段，这时外推出来的「现在」是虚的。
      // 先让声音等着，等画面真的往前走了 0.15 秒（EMB.cur 涨了）再对上位置出声。
      AQ.hold = perfNow();                                 // 记「什么时候点的恢复」，等一拍新位置
      try { AQ.el.pause(); } catch (e) {}
    }
    EMB.progAt = perfNow();                                // M-304：刚点恢复，先当它马上就会往前走
    paintPlaying(true);
  }
  function embedPause() {
    if (!embeded()) return;
    EMB.want = false;
    EMB.paused = true;
    EMB.uiPaused = true;
    // M-302：先停声音、再让画面停——反过来的话要等下一拍（350ms）声音才跟上，按了暂停还多响一阵
    if (AQ.active && AQ.el) { try { AQ.el.pause(); } catch (e) {} }
    embedCtl('pause');
    // M-342：刚按下切歌、正等新画面落位时（REAL.forceZero），这一下是「停掉上一首」用的，
    // 不该把播放键画成 ▶——用户刚点了歌，条子看着应该是在播（实测切歌后 80ms 就闪成 ▶）。
    if (!REAL.forceZero) paintPlaying(false);
  }
  function embedSeek(t, fromGate) {
    if (!embeded()) return;
    // M-305：起播门禁期间用户自己拖了进度——以用户为准：不再压回 0，落位后直接按他挑的位置起播
    if (EMB.boot && !EMB.bootGo && !fromGate) {
      EMB.bootSeek = true;
      EMB.bootTo = Math.max(0, Number(t) || 0);
      EMB.userSeek = true;
    }
    EMB.seekT = Math.max(0, Number(t) || 0);
    EMB.seekAt = Date.now();
    // M-304：落位门禁的起点——目标点记下来，落位之前一切「现在播到哪」都按它算
    EMB.landT = EMB.seekT;
    EMB.landAt = Date.now();
    EMB.landed = false;
    EMB.freeze = false;                  // M-304 返修：新的 seek 重新开窗，落位前一律不外推
    EMB.landCt = 0;
    EMB.seekRevAt = Number(EMB.seekedRev) || 0;   // 只认这次 seek 之后新来的 seeked 事件
    EMB.cur = EMB.seekT;
    EMB.curAt = 0;                       // 刚落 seek，位置要等画面自己报，别外推
    embedCtl('seek', EMB.seekT);
    // M-304：落位靠画面自己推的 `seeked` 事件（见 onEmbPush）；这里只补一次「万一推送没来」的
    // 单发兜底（250ms / 1200ms 各跑一次完整读），不改成高频轮询。
    if (EMB.seekProbe) { EMB.seekProbe.forEach(function (t) { clearTimeout(t); }); }
    EMB.seekProbe = [
      setTimeout(function () { if (!EMB.landed) embedTick(); }, 250),
      setTimeout(function () { if (!EMB.landed) embedTick(); }, 1200)
    ];
    if (AQ.active && AQ.el) {
      // M-302：不按我们算的目标去摆声音——画面自己会落到它自己的位置（两边的时长常常差一点点，
      // 同一个百分比落点能差出一秒）。先把声音按下，等下一拍拿到画面的真位置再由 aqSync 对上去。
      AQ.rate = 1;
      try { AQ.el.playbackRate = 1; } catch (e) {}
      if (!AQ.el.paused) { try { AQ.el.pause(); } catch (e) {} }
    }
    paintEmbedTime();
  }
  /// 界面上的进度：内嵌模式读画面时钟（`embClock()` 会外推到「现在」，轮询降到 800ms 也不一顿一顿）。
  /// M-304：没落位期间 `embClock()` 直接返回目标点，所以拖动时条子稳稳停在手放的位置。
  function uiCur() {
    if (!embedOn()) return au.currentTime || 0;
    // M-486：取流内核没有画面，位置就是那个 <audio> 的（同一套镜像走 embClock 也行，这里直给更准）
    if (FET.on && fetMode()) return Number(fetEl().currentTime) || FET.t || 0;
    // M-340：真页面报上来的位置（事件驱动）；拖动跟手时由 paintEmbedTime 跳过重画
    if (realPage() && !fetMode()) {
      if (REAL.paused || !REAL.dur) return REAL.dur > 0 ? Math.min(REAL.t, REAL.dur) : REAL.t;   // M-361：暂停时也收口
      return Math.min(REAL.dur, REAL.t + (perfNow() - REAL.at) / 1000);
    }
    return embClock();
  }
  /// M-361：当前这一集自己的时长（秒），拿不到给 0。条子的刻度、任何一次跳转都必须以它为准——
  /// 有声书的 `S.cur.duration` 记的是整本书（实测《凡人修仙传》整本 1543451 秒 = 428:44:11，
  /// 而其中一集只有 8847 秒）。早先 `realDur()` 在没有 `S.abCur` 的入口会退回整本时长，
  /// 条子就按整本刻度算：点一半 = 跳到 12 万秒之后，画面直接见底、条子拉满，时间显示成
  /// 268:13:54 这种不可能的数（用户截图）。所以刻度只认「这一集」。
  function partDurNow() {
    var bv = (S.abCur && S.abCur.bvid) || (S.cur && S.cur.bvid) || REAL.need || '';
    var pg = Number(S.abCur ? S.abCur.p : S.pg) || 1;
    if (!bv) return 0;
    var pd = abPartDurOf(bv, pg);
    return pd > 0 ? pd : 0;
  }
  /// M-361：收口时记一笔（最多 20 条）。这不是日志输出，是复现时能直接读的证据：
  /// 谁把不可能的数送进来的（tag）一眼可见。留空就不占内存。
  function clampLog(tag, from, to) {
    try {
      window.__daliClampLog = window.__daliClampLog || [];
      window.__daliClampLog.push({ tag: tag, from: from, to: to, at: Date.now() });
      if (window.__daliClampLog.length > 20) window.__daliClampLog.shift();
    } catch (e) {}
  }
  /// M-361：位置按「这一集」收口——超过这一集时长的位置一律拉回集尾
  function clampPos(t, tag) {
    var n = Number(t) || 0;
    if (!(n > 0)) return 0;
    var cap = partDurNow();
    // M-408：残缺集的位置上限是真实可播长度，别把 7 小时的位置发给一段 10 分钟的音频
    if (REAL.trunc && REAL.truncDur > 0 && (cap <= 0 || REAL.truncDur < cap)) cap = REAL.truncDur;
    if (cap > 0 && n > cap) { clampLog(tag || 'pos', n, cap); return cap; }
    return n;
  }
  /// M-361：**时长**按「这一集」收口。整本时长（`S.cur.duration`）不许当刻度用，
  /// 差一点点（浏览器报的和接口报的差 1 秒内）不算错，超过 2% 才收。
  function capDur(d, tag) {
    var n = Number(d) || 0;
    if (!(n > 0)) return 0;
    var cap = partDurNow();
    if (cap > 0 && n > cap * 1.02) { clampLog('dur:' + (tag || ''), n, cap); return cap; }
    return n;
  }
  function uiDur() {
    if (embedOn() && realPage() && !fetMode() && REAL.dur > 0) {
      var rd = capDur(REAL.dur, 'real');
      // M-361：有声书刚点开的那几百毫秒，页面还是「整本一个视频」那档（实测《史上第一混乱》
      // 76:49:08 = 276548 秒，而第 1 集只有 40:47），分集表一到就正常。这期间不认它，
      // 否则进度条按整本算、点一半就是十几万秒（用户那张 268:13:54 / 2:27:27）。
      if (rd > 0 && bookMode() && partDurNow() <= 0) { clampLog('bookdur', rd, 0); return 0; }
      return rd;
    }
    if (embedOn() && EMB.dur > 0) return capDur(EMB.dur, 'emb');
    // M-322：本地流的长度以浏览器报的为准。实测三首（BV1jwV663EjR 接口 299 / 浏览器 298.11、
    // BV1zny8zjEQu 282 / 281.69、BV1Gx411L7mw 207 / 206.5）——边下边播并不像猜的那样把时长估错一半，
    // 容器头里 mvhd 写着 0 也不影响（Chrome 是按样本时间戳算的）。所以这里把接口给的「这一 P」时长
    // 只当兜底：浏览器还没拿到长度（0/Infinity）时才顶上去，省得底栏一直空着。
    var est = isFinite(au.duration) && au.duration > 0 ? au.duration : 0;
    if (est > 0) return capDur(est, 'au');
    var real = realDur();
    return real > 0 ? capDur(real, 'fallback') : 0;
  }
  /// M-322：这一首的**真实**时长（秒），拿不到给 0。
  /// 有声书里 S.cur.duration 记的是整本书，不能直接用——按这一 P 自己的时长（分P 表里那条）。
  /// 普通歌这里拿到的是 `music_song` 回包里「这一 P」的时长（多P 视频就是它自己那段）。
  function realDur() {
    // M-361：有声书从「有声书」页卡片、首页、搜索这些入口点开时 S.abCur 是 null，
    // 以前这里退回 S.cur.duration＝**整本书**的时长（实测《民调局异闻录》103:22:38 = 372158 秒，
    // 其中一集只有 8847 秒），进度条就按整本刻度算目标位置——点中间能算出十几万秒，
    // 屏幕上出现「268:13:54 / 2:27:27」那种比总长还大的时间。整本时长一律不当刻度用：
    // 不知道这一集的时长就先给 0（点击进度条那一下会被 if (d) 挡掉，等页面报上来再点就准了）。
    var bv = (S.abCur && S.abCur.bvid) || (S.cur && S.cur.bvid) || '';
    var pg = Number(S.abCur ? S.abCur.p : S.pg) || 1;
    var book = !!(S.abCur && S.abCur.bvid);
    if (book) {
      var pd = bv ? abPartDurOf(bv, pg) : 0;
      return pd > 0 ? pd : 0;
    }
    return S.cur ? Number(S.cur.duration) || 0 : 0;
  }
  /// M-361：长音频（有声书）当前这一首。这类视频的整本时长会当「一个视频的时长」报上来，
  /// 分集表还没拿到时不许拿它当刻度——见 uiDur / seekTo 里的收口。
  function bookMode() {
    if (S.abCur && S.abCur.bvid) return true;
    // M-379：只有从固定那本「有声书」里点开才按书算（整本时长不当刻度）；首页/搜索的长音频一律当普通歌。
    // 明确要了第 N 集的（分集表驱动的换集）仍是书。
    if (Number(REAL.needPage) > 1) return true;      // 明确要了第 N 集：一定是分集的长音频
    return false;
  }
  function paintEmbedTime() {
    var d = uiDur(), c = seekView(uiCur());
    // M-340：真页面的位置由它自己报事件给我们（REAL.t），不再显示 --:--
    // M-342：真页面模式下 0 秒一律写 0:00——fmt(0) 会画成 `-`，切歌刚过的那一下不该出现 `-`
    if (el('cur')) el('cur').textContent = (realPage() && !(c > 0)) ? '0:00' : fmt(c);
    if (el('dur') && d > 0) el('dur').textContent = fmt(d);
    var bar = el('pbar');
    if (bar && bar.classList.contains('is-drag')) return;
    el('pfill').style.width = d > 0 ? Math.min(100, c / d * 100) + '%' : '0%';
  }

  /// M-345：B 站画面里的「全屏」按钮曾经把整个界面顶掉——它一进全屏，外壳、播放条全被压在
  /// 下面，Esc 又发在跨域页里，用户只能重启软件。两件事一起做：① iframe 不再给 fullscreen
  /// 授权（见 index.html，它的全屏请求直接被拒）；② 万一哪条路还是进去了（例如 B 站自己用
  /// 网页全屏铺满），这里监听全屏变化，一发现任何一层进了全屏就立刻退出来。我们自己不做全屏，
  /// 播放层有展开/收起就够了。
  (function fullscreenGuard() {
    var lastAt = 0;
    function outOfFullscreen() {
      var now = Date.now();
      if (now - lastAt < 400) return;
      lastAt = now;
      try { if (document.fullscreenElement) { var p = document.exitFullscreen(); if (p && p.catch) p.catch(function () {}); } } catch (e) {}
      try {
        var tp = window.top && window.top.document;
        if (tp && tp !== document && tp.fullscreenElement) {
          var q = tp.exitFullscreen();
          if (q && q.catch) q.catch(function () {});
        }
      } catch (e) {}
    }
    try {
      document.addEventListener('fullscreenchange', function () {
        if (document.fullscreenElement) outOfFullscreen();
      });
    } catch (e) {}
    try {
      var tdoc = window.top && window.top.document;
      if (tdoc && tdoc !== document) {
        tdoc.addEventListener('fullscreenchange', function () {
          try { if (tdoc.fullscreenElement) outOfFullscreen(); } catch (e) {}
        });
      }
    } catch (e) {}
  })();

  /// 挂画面：换歌就换 iframe 的 src。M-305：`autoplay=0`——挂上先不播，因为 B 站会按
  /// 「上次听到哪」从记忆位置起播，我们的压回 0 是事后补刀，中间那 0.3~1 秒就在错的位置响。
  /// 现在改成「加载就绪 → 压到 0 → 落位 → 才发 play」（见 embedTick 里的起播门禁）。
  function embedMount(bvid, autoplay, page) {
    // M-488：取流模式一律不许挂页面（兜底：navBv / realResumeGo 这些老入口也走这里）
    if (fetMode()) { embedBlank(); return; }
    if (!embedOn() || !bvid) { if (!embedOn()) embedHide(); return; }
    var clip = playClipEl(), fr = embedFrameEl();
    if (!clip || !fr) return;
    EMB.shown = true;
    setPlayOpen(!!EMB.expanded);
    clip.classList.toggle('is-open', !!EMB.expanded);
    clip.setAttribute('aria-hidden', EMB.expanded ? 'false' : 'true');
    var pgNow = Number(page) > 1 ? Number(page) : 1;
    // M-406：还要看画面真的挂在哪儿。B 站自己翻到下一集、或者我们上一轮没把它换过来时，
    // EMB.p 记的是想要的集、iframe 里却是另一集，只看 EMB.p 就永远不重挂——位置发过去落到错的这一集上，
    // 用户看到的就是「第一次跳过去内容完全不对」。
    var srcNow = fr.getAttribute('src') || '';
    var mpSrc = srcNow.match(/[?&]p=(\d+)/);
    var srcP = mpSrc ? Number(mpSrc[1]) : 1;
    var srcBv = (srcNow.match(/video\/(BV[0-9A-Za-z]+)/) || [])[1] || '';
    var moved = (!!srcBv && srcBv !== bvid) || (!!srcBv && srcP !== pgNow);
    if (EMB.bvid !== bvid || (Number(EMB.p) || 1) !== pgNow || moved) {
      EMB.p = pgNow;
      EMB.bvid = bvid;
      EMB.ready = false;
      EMB.fails = 0;
      EMB.advAt = 0;
      // M-368：切歌这一刻作为遮罩时间线的 0ms（时间线里要能看到「切歌 → 遮罩」的真实间隔）
      MASK.cutAt = perfNow();
      // M-280：换歌就重新取封面色（清掉缓存键，挂好后重算）
      PA.key = '';
      if (EMB.expanded) applyPlayerAccent(true);
      // M-270：归零只压一次。B 站会记「上次听到哪」，点歌时先按旧进度起播，
      // 所以换歌后只留一次压回 0 的机会；压过就不再压，页面真走起来（连续两拍递增）
      // 或用户自己拖过也永久收手——不许出现「播一小段又回 0」「重置两次」。
      EMB.userSeek = false;
      // M-304：换歌就重新算落位（新画面一样会有「位置还没报上来」的时刻）
      EMB.landed = true;
      EMB.freeze = false;
      EMB.landCt = 0;
      EMB.landT = 0;
      EMB.landAt = 0;
      EMB.seekRevAt = 0;
      EMB.prevCt = 0;
      EMB.progAt = 0;                       // 新歌还没开始走，等它真报出前进再放声音
      EMB.zeroAt = Date.now();
      EMB.zeroUsed = false;
      EMB.zeroStarted = false;
      EMB.zeroPrev = null;
      if (EMB.zeroT) { EMB.zeroT.forEach(function (t) { clearTimeout(t); }); EMB.zeroT = []; }
      // M-305：每一首新挂的画面都从「起播门禁」走一遍——先不播，压到 0 落位再放行
      EMB.boot = Date.now();
      EMB.bootWant = !!autoplay;
      EMB.bootSeek = false;
      EMB.bootGo = false;
      EMB.playAt = 0; EMB.bootCt = null; EMB.bootGrow = 0; EMB.reSeekAt = 0;   // M-306
      EMB.wdAt = 0;
      EMB.wdUsed = false;
      EMB.wdPrev = null;
      // M-317：多P 合集按选中的那一 P 挂（B 站播放页认 p 参数）
      // M-339：地址由 embedSrc 决定——默认直接挂真视频页，旧嵌入页只在开关设 '0' 时用
      // M-339：真页面自己起播、也不给我们控，门禁整条跳过（否则状态永远卡在「等落位」）
      if (realPage()) {
        EMB.boot = 0;
        EMB.bootGo = true;
        EMB.want = !!autoplay;
        EMB.paused = !autoplay;
        EMB.ready = true;
      }
      // M-367：新文档马上要加载了，先把画面盖住，别把 B 站原页面露出来（等注入好再淡出）
      if (realPage()) maskBegin('', bvid);
      fr.hidden = false;
      fr.src = embedSrc(bvid, page);
      trMark('mount');                                 // M-306 临时诊断
      var mine = bvid;
      // M-339：真页面挂不上 CDP session（EMBED_HOST 只认 player.bilibili.com），别探测——
      // 探不到会被记成 EMBED_NO_TARGET，五拍之后就退回独立窗，画面反而白挂了
      if (!realPage()) {
        setTimeout(function () { if (EMB.bvid === mine) embedProbe(mine); }, 1500);
        setTimeout(function () { if (EMB.bvid === mine) embedProbe(mine); }, 4200);
      } else {
        // M-340：真页面——页面里 `<video>` 一出现就装事件推送（之后全靠它自己报，不轮询）
        REAL.armed = false;
        REAL.tries = 0;
        REAL.t = 0;
        REAL.dur = 0;
        REAL.lastEvAt = 0;
        REAL.armFrom = Date.now();
        REAL.need = bvid;          // M-341：只认这一首的报时（旧页面迟到的丢掉）
        REAL.needPage = Number(page) || 1;   // M-352：同一首歌换集时 bvid 一样，靠 p 认页
        // M-417：上一拍报的地址属于别的视频＝换的是另一首，上一首的「被转到哪」作废（换集不清）
        if (REAL.lastUrl && REAL.lastUrl.indexOf(bvid) < 0 && realUrlHasBv(REAL.lastUrl)) {
          REAL.prevUrl = REAL.lastUrl;
          REAL.alias = '';
        }
        applyRealPage();
        // M-342：早一点去挂（600ms 时新文档常常还没开始加载，白挂一次就多等 1.2 秒）；
        // 挂不上自己会按 400ms 的快节奏补挂，见 realArm。
        setTimeout(function () { if (EMB.bvid === mine) realArm(); }, 300);
      }
    } else {
      fr.hidden = false;
    }
    playLayerFit();
    embedSize();
    embedVol();
    applyShield();
    if (autoplay) {
      // M-305：这里只记「想播」，不真的发 play——等画面加载出时长、压到 0 落位后由 bootGo() 放行。
      // 外挂音轨也一起按住，免得声音先于画面在 0 秒以外冒出来。
      EMB.want = true; EMB.uiPaused = false;
      paintPlaying(true);
      if (!EMB.bootGo && !EMB.boot) EMB.boot = Date.now();
      if (!EMB.bootGo) EMB.bootWant = true;
      // autoplay=0 不被完全遵守（B 站仍会自己起播），门禁一开就补两记 pause 把它按住
      if (!EMB.bootGo) {
        EMB.gateAt = Date.now();
        setTimeout(function () { if (EMB.boot && !EMB.bootGo) embedCtl('pause'); }, 80);
        setTimeout(function () { if (EMB.boot && !EMB.bootGo && EMB.gateAt < Date.now() - 60) embedCtl('pause'); }, 320);
      }
      if (AQ.active && AQ.el) { try { AQ.el.pause(); } catch (e) {} }
    } else {
      EMB.want = false; EMB.uiPaused = true;
      paintPlaying(false);
      embedCtl('pause');                    // autoplay=0 万一半路自己起来，这一下也把它按住
    }
    // M-304：进度不再靠高频轮询撑——常态 800ms 只做兜底，落位等待时才密查（见 setEmbTick）
    // M-339：真页面读不到状态，轮询整条关掉（留着每拍都是 EMBED_NO_TARGET，白耗）
    if (!realPage()) setEmbTick(800);
    // M-306：门禁要「连续两次采样都在前进」才放行，800ms 一拍太慢（两次就 1.6 秒）；
    // 门禁期间收到 200ms，放行后 bootGo 再回 250ms。
    // M-306：门禁期间 200ms 一拍太粗——问一次就可能让画面先跑 0.3~0.6 秒，声音才从 0 起。
    // 改成 100ms 一拍（只在起播这一两秒里密一点），放行条件仍是「位置在 0 附近 + rs>=3」。
    if (EMB.boot && !EMB.bootGo) setEmbTick(100);
  }

  /// M-304：轮询节奏。画面位置的变化由内嵌页里的**真事件**（`seeked`/`timeupdate`/`play`/`pause`/
  /// `ended`，见 `src-tauri/src/embed.rs` 的 `state_js`）记成账本，这里只是按节奏去读；
  /// 因此常态放到 800ms 够用（进度条本身靠 `embClock()` 外推，不会一顿一顿），
  /// 只有「拖完进度等落位」这种要快一步的时候才临时收到 150ms，落位后立刻回 800ms。
  function setEmbTick(ms) {
    var want = Math.max(150, Number(ms) || 800);
    if (EMB.poll && EMB.tickMs === want) return;
    EMB.tickMs = want;
    if (EMB.poll) clearInterval(EMB.poll);
    EMB.poll = setInterval(function () { embedTick(); }, want);
  }

  /// 一次轮询只做两件事：把页面状态照抄到界面（页面是唯一时间源），以及「放完了 → 下一首」
  /// M-305：放行起播——门禁等到画面落位（默认 0 秒，用户自己拖过则用他挑的位置）后走这里：
  /// 记下起播位置、发 play、把外挂音轨摆到同一点、挂上 5 秒看门狗。此后 M-270 那套「事后压回 0」永久收手。
  /// M-306：放行判据——「真出帧」才算到位：`readyState >= 3`（能连续往上放，不只是有一帧）
  /// 且位置在目标附近。只看「位置是不是 0」不行：没解码时它本来就报 0，声音会先响 0.25 秒、
  /// 画面一动不动，再被「画面没动就不许出声」按掉 ≈1 秒——正是用户听到的「先响一下、顿一下」。
  /// 不要求「画面先走两步再放声」：那样歌就不是从 0 开始了（会从 0.2~0.3 秒切入）。
  /// 画面到底有没有在走，出声后两拍立刻能看出来（`EMB.bootGrow` 只做日志）。
  function bootFrameOK(ct, rs) {
    var to = Number(EMB.bootTo) || 0;
    if (Math.abs(ct - to) > 0.5) return false;
    // M-306 返修：冷启动第一个页面首帧慢，`rs` 常常停在 2（当前帧已经能解、但没有富余），
    // 早先要求 rs>=3 就会一直等到 8 秒兜底（经理冷启动实测第 1 首 14 秒没声）。
    // 所以：rs>=2 就够，但必须亲眼看到位置在走（连续两拍递增）才放声。
    if (rs < 2) return false;
    var p = EMB.bootCt;
    EMB.bootCt = ct;
    if (p !== null && p !== undefined && ct > p + 0.02) { EMB.bootGrow += 1; return true; }
    return false;
  }
  // M-306 临时诊断（验收期间用，测完整段删除）：点卡→拿到流→rs>=2→出声 四个时刻写到
  // <html data-m306>，隔离世界能读；只做观测，不改任何行为。
  var TR = null;
  function trNew() {
    TR = { t0: Date.now(), mount: 0, stream: 0, rs2: 0, go: 0, snd: 0, why: '', wk: 0, gate: 0, st: [] };
    trSync();
  }
  function trMark(k) { if (!TR || TR[k]) return; TR[k] = Date.now() - TR.t0; trSync(); }
  function trNote(s) { if (!TR) return; TR.st.push(s + '@' + (Date.now() - TR.t0)); trSync(); }
  function trSync() {
    try {
      var j = TR ? JSON.stringify({
        t0: TR.t0, mount: TR.mount, stream: TR.stream, rs2: TR.rs2, go: TR.go, snd: TR.snd,
        why: TR.why, wk: TR.wk, gate: TR.gate, st: TR.st.join('|'),
        bootAge: EMB.boot ? (Date.now() - EMB.boot) : -1,
        bootGo: !!EMB.bootGo, bootWant: !!EMB.bootWant, bootSeek: !!EMB.bootSeek,
        bp: EMB.paused, brs: EMB.readyState
      }) : 'null';
      document.documentElement.setAttribute('data-m306', j);
    } catch (e) {}
  }
  function bootGo(pos, why, audioAt) {
    if (EMB.bootGo) return;
    var t = Math.max(0, Number(pos) || 0);
    EMB.bootGo = true;
    EMB.boot = 0;
    EMB.zeroUsed = true;                             // 起播归门禁管，旧的「等 ct>2 再压回 0」不许再补刀
    EMB.want = true;
    EMB.uiPaused = false;
    EMB.cur = t;
    EMB.curAt = perfNow();
    EMB.landed = true;
    EMB.landCt = t;
    EMB.freeze = false;                              // 真起播了：位置可以外推
    EMB.prevCt = t;
    EMB.progAt = perfNow();
    EMB.paused = false;                              // 刚发 play，别让上一拍读到的「暂停」把声音按住
    EMB.ended = false;
    setEmbTick(250);                                 // 起播这一两秒密查几拍，等画面真动起来再回 800
    EMB.wdAt = Date.now();
    EMB.wdUsed = false;
    EMB.wdPrev = t;
    if (TR) { TR.why = String(why || ''); trMark('go'); }   // M-306 临时诊断
    // M-306 返修：音轨还没数据（冷启动常见）就先按住画面，等音轨真出数据再一起走——
    // 否则画面先跑 0.5~0.8 秒，声音才接上，听起来像「歌从 0.8 秒开始」。
    if (AQ.pending || (AQ.active && AQ.el && AQ.el.readyState < 2)) EMB.audioWait = true, EMB.audioWaitAt = Date.now(); else pagePlay('boot');
    paintPlaying(true);
    if (AQ.active && AQ.el) {
      // M-306：放行时画面已经为「证明确实出帧」先走了两三步（≤0.35 秒），但歌曲必须从 0 起：
      // 所以声音摆到 `audioAt`（正常就是门禁目标 0），画面照它自己的位置走，剩下的偏差交给
      // aqSync 的 1.04 微调（落后 0.2 秒 → 约几秒内收回 0.12 以内，不做跳变、不回拽）。
      var ax = (audioAt === undefined || audioAt === null) ? t : Math.max(0, Number(audioAt) || 0);
      AQ.rate = 1;
      try { AQ.el.playbackRate = 1; } catch (e) {}
      try { AQ.el.currentTime = ax; } catch (e) {}
      // 声音跟着这一下就出——别等下一拍轮询（那会让画面先跑 0.2 秒，出声时对不上 0）
      try { var bp = AQ.el.play(); if (bp && bp.catch) bp.catch(function () {}); } catch (e) {}
      EMB.playAt = perfNow();                        // M-306：护住期从「第一次出声」起算
    } else {
      EMB.playAt = perfNow();                        // 内嵌原声也是这一声起算
    }
    EMB.bootCt = null; EMB.bootGrow = 0;             // M-306：放行判据用完就清
    abAfterBoot();                                   // M-317：有声书接着上次的位置听
    if (why) {
      try { console.warn('[music] 起播门禁没等到 0，按画面报的 ' + t.toFixed(2) + 's 起播：' + why); } catch (e) {}
    }
    embedTick();                                     // 立刻跟一拍，让界面和声音都跟上新位置
  }
  /// M-305：起播看门狗。B 站的「上次听到哪」有时晚几秒才到——画面自己从 5.3s 跳到 25.3s，
  /// 我们跟着就往前跳了 20 秒。起播后 5 秒内、用户没自己拖过，出现「画面自己往前跳 >2 秒」就压回 0 一次。
  /// 落位过程中（我们自己发的 seek）不算跳变。
  function wdCheck(t) {
    if (!EMB.wdAt || EMB.wdUsed) return;
    if (EMB.userSeek) { EMB.wdAt = 0; return; }      // 用户自己拖过：以他为准，永久收手
    if (Date.now() - EMB.wdAt > 5000) { EMB.wdAt = 0; setEmbTick(800); return; }
    var p = EMB.wdPrev;
    EMB.wdPrev = t;
    if (p === null || p === undefined) return;
    if (!EMB.landed || EMB.boot) return;             // 我们自己发的 seek 正在落位，不参与判断
    if (t - p > 2) {
      EMB.wdUsed = true;
      try { console.warn('[music] 起播 5 秒内画面自己往前跳到 ' + t.toFixed(1) + 's（B 站记忆进度晚到），压回 0'); } catch (e) {}
      embedSeek(0);
    }
  }
  function embedTick() {
    if (!embeded()) return;
    // M-339：真页面的播放状态我们既读不到也控不了，这一拍整条不做
    if (realPage()) return;
    aqSync();                                        // M-302：每一拍顺手把声音拉回画面这一格
    if (EMB.busy) return;                             // 上一次还没回来，别叠加请求
    EMB.busy = true;
    AQ.t0 = perfNow();                                // M-302：请求发出那一刻——位置是这一来一回之间取的
    api('music_embed_state', { webview: 'main' }).then(function (d) {
      EMB.busy = false;
      EMB.fails = 0;
      var st = (d && d.state) || (d && d.data && d.data.state) || {};
      // M-273：`url` 还没有值（iframe 刚换 src、或 attach 没成）时不算「挂上了」——
      // 不许安静停在这一步：先按节拍催一次 attach，催到 ≈3 秒还不行就明说并降级。
      if (!st.ok || !String(st.url || '')) {
        EMB.fails = (EMB.fails || 0) + 1;
        if (EMB.fails === 5) embedProbe(EMB.bvid);
        else if (EMB.fails >= 9) embedFallback('EMBED_NO_VIDEO: 画面一直没挂上');
        return;
      }
      // 换歌那几百毫秒里页面还停在旧歌上：这时的 currentTime / ended 都是旧歌的，一个字都别信
      var m = String(st.url || '').match(/[?&]bvid=([A-Za-z0-9]+)/);
      if (m && EMB.bvid && m[1] !== EMB.bvid) return;
      if (!EMB.ready) {
        EMB.ready = true;
        // M-273：attach 恢复（或第一次挂上）之后，归零的 8 秒窗口从现在重新起算，
        // 否则「挂上得晚」就等于「归零没跑」，用户会从上次听到的位置接着播。
        if (!EMB.zeroUsed && !EMB.userSeek) {
          EMB.zeroAt = Date.now();
          EMB.zeroStarted = false;
          EMB.zeroPrev = null;
        }
      }
      var ct = Number(st.currentTime) || 0, du = Number(st.duration) || 0;
      if (du > 0) EMB.dur = du;
      // M-343：兜底那一拍也把已缓冲位置带上来（推送漏了的时候缓冲层不至于停住）
      if (Number(st.bufEnd) > 0) noteExtBuf(Number(st.bufEnd), du);
      else if (Number(st.buffered) > 0) noteExtBuf(Number(st.buffered), du);
      if (TR && !TR.rs2 && (Number(st.readyState) || 0) >= 2) trMark('rs2');   // M-306 临时诊断
      // M-305 起播门禁：挂上后先不播（URL 里 autoplay=0），等画面真加载出时长再压到 0，
      // 落位之后才发 play 起播——这样从头到尾不会先按「上次听到哪」响一段再被拽回 0。
      // 压不动也不哑着：3 秒还压不动/落不到位就按画面报的位置起播，并把原因写进日志（条款 5）。
      if (EMB.boot && !EMB.bootGo) {
        var bAge = Date.now() - EMB.boot;
        var bTo = Number(EMB.bootTo) || 0;
        var bRs = Number(st.readyState) || 0;
        if (!EMB.bootWant) {
          EMB.boot = 0;                              // 挂上时本来就不播（暂停态），门禁不参与
        } else if (bAge > 8000) {
          // 兜底必须排在最前：以前它放在最后，前面的分支永远先命中（位置就在 0 附近），
          // 于是画面一直 rs<2、声音一直等，点了十几秒一声不响（经理实测两次 11 秒没声）。
          if (Math.abs(ct - bTo) > 0.5) embedSeek(bTo, true);
          bootGo(bTo, 'BOOT_NO_LAND');
        } else if (!EMB.bootSeek) {
          if (du > 0) { EMB.bootSeek = true; EMB.bootTo = 0; embedSeek(0, true); }
          // M-306 返修：冷启动首个页面连时长都久久拿不到，3 秒就放声会「响了但画面一帧都没有」；
          // 放宽到 6 秒，再不行交给 8 秒兜底（那条会先压回 0 再放行）。
          else if (bAge > 6000) bootGo(ct, 'BOOT_NO_DUR');
        } else if (ct >= bTo - 0.5 && ct <= bTo + 2 && st.paused !== false && (!EMB.gateAt || Date.now() - EMB.gateAt > 150)) {
          // M-306：位置到 0 之后先让它自己播起来——B 站被按住时根本不往下缓冲
          // （实测 rs 卡在 1 能卡 2 秒），只有真放起来才拿得到 rs>=3，才谈得上「真出帧」。
          // M-317 返修：这一条必须排在「rs>=2 就判连拍」前面。画面暂停、位置不走时，
          // 先走 rs>=2 那条只会让 bootFrameOK 永远 false（没在涨），门禁一直卡到 8 秒兜底
          // ——有声书实测整首卡在 0.25 秒、一声不出。这里先放起来，声音仍被门禁按住。
          EMB.gateAt = Date.now();
          embedCtl('play', 0, true);
        } else if (ct >= bTo - 0.5 && ct <= bTo + 2 && bRs >= 2) {
          // M-306：位置在 0 附近、而且画面真能解出帧（rs>=2）并且在走（bootFrameOK 里连拍判增）才放声：
          // 声音从 0 起，画面按它自己的位置。
          if (bootFrameOK(ct, bRs)) bootGo(ct, '', bTo);
        } else if (ct >= bTo - 0.5 && ct <= bTo + 2 && bRs < 2 && bAge > 2500 && (!EMB.gateAt || Date.now() - EMB.gateAt > 900)) {
          // M-306：位置对、但画面连一帧都没解出来（rs<2）卡了两秒半——停一下再播，逼它重新取流。
          // 只推 play 对这种「paused=false 但卡在 waiting」没用（实测），等同用户点一次播放键才行。
          EMB.gateAt = Date.now();
          trNote('NUDGE');                           // M-306 临时诊断
          embedCtl('pause');
          setTimeout(function () { if (EMB.boot && !EMB.bootGo) embedCtl('play', 0, true); }, 150);
        } else if (ct >= bTo - 0.5 && ct <= bTo + 2) {
          // 已经在 0 附近、正在缓冲：让它继续缓冲，别去按它（按了就再也起不来）
        } else if (bAge > 400 && (!EMB.reSeekAt || Date.now() - EMB.reSeekAt > 900)) {
          // 回切的歌会带着 B 站「上次听到哪」（实测 5.0/7.0 秒）跑过来，我们压到 0 常常被它覆盖回去。
          // 所以只要位置跑远就按住并重新压一次（900ms 一次，别刷屏）。
          EMB.reSeekAt = Date.now();
          if (st.paused === false) embedCtl('pause');
          embedSeek(bTo, true);
        } else if (st.paused === false && (!EMB.gateAt || Date.now() - EMB.gateAt > 400)) {
          // 还没到 0 的时候一直按住它（每 400ms 补一次），别让旧位置先出声。
          EMB.gateAt = Date.now();
          embedCtl('pause');
        }
      }
      // M-270 归零收敛：每首最多压 1 次，只压「页面把上次进度放出来」那一下（ct > 2 秒）。
      // 收手条件（任一命中就永久不压）：已经压过、用户自己拖过、页面时间连续两拍递增（真播起来了）、
      // 换歌超过 8 秒。这样不会再出现「播一小段又回 0」「重置两次」。
      // M-305：起播门禁在跑的时候不归它管（门禁自己会压到 0）。
      if (!EMB.boot && !EMB.zeroUsed && !EMB.userSeek) {
        var znow = Date.now();
        if (!EMB.paused && EMB.zeroPrev !== null && ct > EMB.zeroPrev + 0.05) EMB.zeroStarted = true;
        if (!EMB.paused) EMB.zeroPrev = ct;
        if (!EMB.zeroStarted && ct > 2 && znow - EMB.zeroAt < 8000) {
          EMB.zeroUsed = true;                    // 这次机会用掉，之后绝不回头看
          EMB.zeroPrev = 0;
          embedSeek(0);
        }
      }
      // M-304：落位门禁。画面还没跳过去时它报的还是旧位置——这时**不覆盖目标位置**，
      // 判据只认两样：内嵌页报来新的 `seeked` 事件（账本里 seekedRev 涨了），或者画面位置已经贴近目标（≤0.6s）。
      // 不再用「等 1.5 秒大概就到了」那种时间窗猜。落位之后立刻把轮询放回 800ms。
      EMB.seekedRev = Number(st.seekedRev) || 0;
      if (!EMB.landed) {
        var nearLand = Math.abs(ct - (Number(EMB.landT) || 0)) <= 0.6;
        var evLand = EMB.seekedRev > (Number(EMB.seekRevAt) || 0);
        // 看门狗：画面死活不落位（页面卡住/链接失效）也不能一直不出声，8 秒后按它报的位置收手。
        // 这只是一个「别永远哑着」的兜底，不参与对齐算法。
        var stuck = Date.now() - (Number(EMB.landAt) || 0) > 8000;
        if (nearLand || evLand || stuck) {
          if (stuck && !nearLand && !evLand) {
            console.warn('[music] 拖进度后画面 8 秒没落位，按它报的位置继续（' + ct.toFixed(2) + 's）');
          }
          // M-304 返修：落点只认画面报来的 ct（关键帧落点常比目标早 0.3 秒），别再把 seekT 当真值
          embedLand(ct);
        } else {
          EMB.cur = Number(EMB.landT) || 0;    // 位置照旧显示目标点，等落位
          EMB.curAt = 0;
        }
      } else {
        EMB.cur = ct;
        EMB.curAt = (AQ.t0 + perfNow()) / 2;
      }
      // M-304：每次读到画面位置都记一笔「它有没有前进」，声音靠这个判断能不能出声
      embMarkProgress(ct);
      // M-306 临时诊断：外挂音轨四个时刻里的「拿到流」「真出声」
      if (EMB.audioWait && st.paused === false) embedCtl('pause');
      if (EMB.audioWait && EMB.want) {
        // M-306 返修：等音轨拿到数据（或已经出声）再让画面跟上，两边一起从 0 开始跑
        var awOk = !AQ.pending && (!AQ.active || !AQ.el || (AQ.el.readyState >= 3 && !AQ.el.paused && Number(AQ.el.currentTime) > 0.02));
        var awOld = EMB.audioWaitAt && Date.now() - EMB.audioWaitAt > 2500;
        if (awOk || awOld) {
          if (awOld && !awOk) console.warn('[music] 音轨 2.5 秒没出声，画面先走');
          EMB.audioWait = false;
          EMB.audioWaitAt = 0;
          pagePlay('awake');
          trNote(awOld && !awOk ? 'AWAKE_OLD' : 'AWAKE');
        }
      }
      if (TR && AQ.el) {
        if (!TR.stream && AQ.el.readyState >= 1) trMark('stream');
        if (!TR.snd && !AQ.el.paused && AQ.el.readyState >= 3 && AQ.el.currentTime > 0.02) trMark('snd');
      }
      // M-306：画面卡在 waiting（rs<2）超过 2 秒就再推一次 play——实测拖完进度画面能永久
      // 卡在 waiting/rs=1，B 站自己不会起来，声音又在等画面，于是整首歌哑掉；推一次就恢复。
      if (!EMB.boot && !EMB.audioWait && EMB.want && (Number(st.readyState) || 0) < 2) {
        if (!EMB.waitAt) EMB.waitAt = Date.now();
        else if (Date.now() - EMB.waitAt > 2000) {
          EMB.waitAt = 0;
          // 只推一次 play 对「已经 paused=false 但卡在 waiting」没用（实测），
          // 停一下再播（等同用户点一次播放键）才能让它重新取流。
          embedCtl('pause');
          setTimeout(function () { if (EMB.want) pagePlay('late'); }, 150);
        }
      } else if (EMB.waitAt) {
        EMB.waitAt = 0;
      }
      wdCheck(ct);                                     // M-305：起播后 5 秒内看有没有「记忆进度晚到」的跳变
      EMB.paused = !!st.paused;
      EMB.ended = !!st.ended;
      EMB.readyState = Number(st.readyState) || 0;
      paintEmbedTime();
      // M-270：播放键照页面真实状态画——paused 一变就换图标，点歌/切歌/暂停/恢复/自动下一首都在这一拍同步。
      // 页面刚起来还没起播那一两拍（paused 仍 true 但我们要播）按「播放中」画，免得刚点歌先闪一下 ▶。
      var uiPaused = !!st.paused;
      // M-305：起播门禁里画面本来就是停着的（autoplay=0），这段时间按「正在起播」画，别闪一下 ▶
      if (uiPaused && EMB.boot && EMB.bootWant && !EMB.bootGo) uiPaused = false;
      if (uiPaused && EMB.want && !EMB.zeroStarted && ct <= 0.05) uiPaused = false;
      if (uiPaused !== EMB.uiPaused) { EMB.uiPaused = uiPaused; paintPlaying(!uiPaused); }
      // M-268：提前 1 秒切下一首——B 站播完会在画面上盖一层「更多视频」推荐，
      // 结尾那一下别让它露出来；同一首只处理一次（advAt 冷却），最后一首按列表结尾停。
      if (!EMB.ended && du > 2 && !EMB.advAt && ct >= du - 1 && !EMB.paused) {
        EMB.advAt = Date.now();
        if (S.mode === 2) { embedSeek(0); pagePlay('loop'); }
        else nextTrack(true);
        return;
      }
      // 放完了：单曲循环就重放这一首，否则下一首（M-256 那条口径照旧）
      // 一次结束只走一步——切歌要取地址、挂新画面，几百毫秒里页面还报着 ended，别连跳两首
      if (EMB.ended) {
        EMB.ended = false;
        if (EMB.advAt && Date.now() - EMB.advAt < 4000) return;
        EMB.advAt = Date.now();
        if (S.mode === 2) { embedSeek(0); pagePlay('loop'); }
        else nextTrack(true);
      }
    }).catch(function (e) {
      EMB.busy = false;
      var m = (e && e.message) || '';
      if (m.indexOf('EMBED_NO_TARGET') >= 0 || m.indexOf('EMBED_NO_SESSION') >= 0) {
        // 换歌的瞬间 iframe 正在导航，这一刻本来就没有 target：连挂几秒都挂不上才算真挂不上，
        // 否则会一路退回独立窗，变成画面在内、声音从另一路出（两路声音）
        EMB.fails = (EMB.fails || 0) + 1;
        if (EMB.fails >= 9) embedFallback(m);
      }
    });
  }

  /// 只探测一次：画面挂得上就把登录态结论落到界面（游客也能看，只提示一句）。
  function embedProbe(bvid) {
    if (!embeded() || EMB.bvid !== bvid) return;
    api('music_embed_attach', { webview: 'main' }).then(function () {
      EMB.ready = true;
      EMB.fails = 0;
      embedVol();
      // M-305：起播门禁里别推 play——只让门禁在落位后放行
      if (EMB.want && !EMB.audioWait && !(EMB.boot && !EMB.bootGo)) pagePlay('tick');
      else if (EMB.audioWait) embedCtl('pause');
      else if (!EMB.want) embedCtl('pause');
      embedTick();
    }).catch(function (e) {
      var m = (e && e.message) || '';
      // 刚换 src 时 iframe 还在导航：重试几次；只有反复挂不上才退回独立窗
      if (m.indexOf('EMBED_NO_TARGET') >= 0 || m.indexOf('EMBED_NO_SESSION') >= 0) {
        EMB.fails = (EMB.fails || 0) + 1;
        if (EMB.fails < 5) setTimeout(function () { if (EMB.bvid === bvid) embedProbe(bvid); }, 1500);
        else embedFallback(m);
      } else embedFallback(m);
    });
  }


  /// 画面挂不上（拿不到 OOPIF session）：说一句人话，别让人对着黑框。
  /// M-426：不再「退回独立窗口播放」——那条路已经删了，播放只有这一块画面。
  function embedFallback(reason) {
    if (!EMB.shown) return;
    embedHide();
    toast('画面没挂上，重开一下这首歌');
    try { console.warn('[music] 内嵌挂不上：' + reason); } catch (e) {}
  }

  // #region 播放层开关
  function embedHide() {
    var clip = playClipEl();
    EMB.shown = false;
    EMB.expanded = false;
    setPlayOpen(false);   // M-540：收起即回主题色，播放条恢复跟着主题走
    EMB.boot = 0;                        // M-305：收起/换了休眠，门禁状态别留到下一首
    EMB.bootGo = true;
    if (clip) {
      var wasOpen = clip.classList.contains('is-open');
      clip.classList.remove('is-open');
      clip.setAttribute('aria-hidden', 'true');
      /* M-329：这条是「不带动画直接摘下」的收起（内嵌失败退回独立窗、设置里关掉内嵌），
         以前漏了 M-287 的收口——层还挂在合成器上，它让出来的那块没人重绘就会留残影。
         动画在这条路上不会跑，所以靠 arm 的 380ms 兜底收口，跟点名收起同一个终点。 */
      if (wasOpen) playLayerArmSettle();
    }
    if (EMB.poll) { clearInterval(EMB.poll); EMB.poll = 0; }
  }

  /// 点播放条封面：把画面从播放条上沿滑出来 / 再点收起（收起后声音继续）。
  /// 独立窗模式下还是老的那套滑出面板。
  function embedToggle() {
    if (!S.cur) { toast('先点一首歌'); return; }
    try { el('cover').title = fetMode() ? '看封面' : '看视频画面'; } catch (e) {}
    // M-488：取流模式点封面只开/收「封面大图」那一层——不挂页面、不出画面
    if (fetMode()) {
      if (!EMB.expanded) { playArtShow(); embedOpen(true); }
      else embedOpen(false);
      return;
    }
    if (!EMB.bvid) { EMB.expanded = true; embedMount(S.cur.bvid, true); return; }
    embedOpen(!EMB.expanded);
  }
  // #endregion 播放层开关

  // M-426：这三个老开关都删了（音质优先 / 内嵌播放 / 真页面），老键顺手清掉——
  // 留着的话哪天又被读到，或者设置页里冒出个幽灵开关，都是坑。
  try {
    localStorage.removeItem('dali:music-audio-hq');
    localStorage.removeItem('dali:music-embed');
    localStorage.removeItem('dali:music-realpage');
  } catch (e) {}

  // 页面这一版跑的是哪一份代码：写在 <html data-build> 上，外面用 frame_eval 一读就知道
  // （`frame_eval` 在隔离世界读不到页面 window.*，只能读 DOM）。M-430 起每版改一次。
  try { document.documentElement.setAttribute('data-build', 'M497'); } catch (e) {}

  if (playLayerEl()) {
    // 底色设置：进页面先落一次，设置页改了这边跟着换（同源 localStorage，storage 事件跨文档可达）
    applyPlayBg();
    applyCoverBg();                        // M-491：背景两档先按上次选的落一次
    // M-497：三点键 → 设置面板（背景两档 + 画面播放开关）。点面板外 / Esc 只收面板，不收播放层
    var playMenuEl = el('playMenu'), playMenuBtn = el('playBgBtn');
    function playMenuPaint() {
      var on = videoOn();
      // M-539：画面播放从开关改成下拉框（听歌模式 / 视频模式），下面那行短提示跟着换
      var sel = el('selPlayVid');
      if (sel) {
        var want = on ? '1' : '0';
        if (sel.value !== want) sel.value = want;
        var opt = sel.options[sel.selectedIndex];
        if (opt) sel.title = opt.getAttribute('title') || sel.title;
      }
      var hint = el('playVidHint');
      if (hint) hint.textContent = on ? '加载视频画面，加载没那么流畅。' : '只听音乐，流畅稳定。';
      var binp = el('inpBgBlur');
      if (binp) { var bv = String(playBgBlur()); if (binp.value !== bv) binp.value = bv; }
      // M-510：频谱开关（默认开，存 dali:music-spec）——控制整块频谱画不画
      var gw = el('swSpecGlow');
      if (gw) { var g = playSpecOn(); gw.setAttribute('data-on', g ? 'true' : 'false'); gw.setAttribute('aria-checked', g ? 'true' : 'false'); }
      // M-511：脉冲强度四档，按当前存的值点亮那一个
      var pv = playSpecPulse();
      ['pulseOff', 'pulseLow', 'pulseMid', 'pulseHigh'].forEach(function (id) {
        var b = el(id);
        if (!b) return;
        b.setAttribute('aria-pressed', Math.abs((parseFloat(b.getAttribute('data-pulse')) || 0) - pv) < 0.001 ? 'true' : 'false');
      });
      playBgPaint();
    }
    function playMenuSet(open) {
      if (!playMenuEl || !playMenuBtn) return;
      playMenuEl.hidden = !open;
      playMenuBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (open) playMenuPaint();
    }
    if (playMenuEl && playMenuBtn) {
      playMenuBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        playMenuSet(playMenuEl.hidden);
      });
      playMenuEl.addEventListener('click', function (e) { e.stopPropagation(); });
      document.addEventListener('click', function () { if (!playMenuEl.hidden) playMenuSet(false); });
      // 面板开着时 Esc 只收面板：capture 段先跑，不然会连播放层一起关掉（收层那条在冒泡段）
      document.addEventListener('keydown', function (e) {
        if (playMenuEl.hidden) return;
        if (e.key !== 'Escape' && e.key !== 'Esc') return;
        e.preventDefault();
        e.stopPropagation();
        playMenuSet(false);
      }, true);
      [el('playBgAccent'), el('playBgCover')].forEach(function (b) {
        if (!b) return;
        b.addEventListener('click', function () { setCoverBg(b.getAttribute('data-playbg')); });
      });
      // M-539：画面播放从开关改成下拉框（听歌模式 / 视频模式）；模糊度数值框也在这里接
      if (el('selPlayVid')) {
        el('selPlayVid').addEventListener('change', function () {
          var on = el('selPlayVid').value === '1';
          if (on === videoOn()) return;
          try { localStorage.setItem(LS_VIDEO, on ? '1' : '0'); } catch (e) {}
          fetApplySetting(on);                         // 不换歌、当场换内核（跟设置页那条同一个口子）
          playMenuPaint();
          toast(on ? '视频模式：加载视频画面' : '听歌模式：只听音乐');
        });
      }
      if (el('inpBgBlur')) {
        // 边输边看效果；松手/回车时把数值夹回 0~200 再回填
        var blurInp = el('inpBgBlur');
        blurInp.addEventListener('input', function () {
          var v = parseFloat(blurInp.value);
          if (!isFinite(v)) return;
          var ly = playLayerEl();
          if (ly) ly.style.setProperty('--play-bg-blur', Math.min(200, Math.max(0, v)) + 'px');
        });
        blurInp.addEventListener('change', function () { setPlayBgBlur(blurInp.value); });
      }
      if (el('swSpecGlow')) {
        el('swSpecGlow').addEventListener('click', function () {
          // M-510：这个开关现在管「画不画整块频谱」，不再只管光晕（光晕已整段删除）
          var on = !playSpecOn();
          try { localStorage.setItem(LS_PLAY_SPEC, on ? '1' : '0'); } catch (e) {}
          playMenuPaint();
          if (on) pspecStart(); else pspecStop();
          toast(on ? '频谱：开' : '频谱：关');
        });
      }
      // M-511：脉冲强度（0 关 / 0.25 弱 / 0.45 中 / 0.7 强），存 dali:music-spec-pulse
      ['pulseOff', 'pulseLow', 'pulseMid', 'pulseHigh'].forEach(function (id) {
        var b = el(id);
        if (!b) return;
        b.addEventListener('click', function () {
          var v = parseFloat(b.getAttribute('data-pulse')) || 0;
          try { localStorage.setItem(LS_PLAY_SPEC_PULSE, String(v)); } catch (e) {}
          PSPEC.pulseStr = v;
          if (v <= 0) PSPEC.pulse = 0;
          PSPEC.hits = 0;                       // 换档后重新计次数，验收口径清楚
          playMenuPaint();
          toast(v > 0 ? ('脉冲强度：' + b.textContent.trim()) : '脉冲：关（只做限幅）');
        });
      });
      playMenuPaint();
    }
    // 左上「下潜」：收起整层（等同 Esc / 再点一次封面）
    if (el('playDive')) el('playDive').addEventListener('click', function () {
      playMenuSet(false);
      embedOpen(false);
    });
    applyShield();
    applyRealPage();                       // M-339：真页面模式下把管不到的控件先摆成如实的样子
    playLayerFit();
    window.addEventListener('storage', function (e) {
      if (!e) return;
      if (e.key === LS_PLAYBg) { applyPlayBg(); return; }
      if (e.key === LS_COVERBG) { applyCoverBg(); return; }
      if (e.key === LS_SHIELD) { applyShield(); return; }
      // M-426：音质档位、内嵌播放、真页面这三个开关都不再存在——
      // 它们的老键在启动时清掉（见本节上面那段 M-426 清理），所以这里也不再有对应分支。
    });
    // #region 播放层收层
    // 层内控件（M-266 / M-369）：Esc、再点一次播放条封面两种收起；右上角那枚收起键已按用户要求删掉
    document.addEventListener('keydown', function (e) {
      if (!EMB.expanded) return;
      if (e.key === 'Escape' || e.key === 'Esc') {
        e.preventDefault();
        embedOpen(false);
      }
    });
    // #endregion 播放层收层
    window.addEventListener('resize', function () {
      playLayerFit();
      // M-364：真页面模式下画面由 iframe 撑（EMB.shown 为 false），窗口变窄也得重算框子，
      // 否则框子一直停在打开那一刻的 780，窄窗会被裁掉一截。
      if (!EMB.shown && !EMB.expanded) return;
      clearTimeout(EMB._rz);
      EMB._rz = setTimeout(function () { if (EMB.shown || EMB.expanded) embedSize(); }, 160);
    });
  }

  if (el('cover')) {
    el('cover').onclick = function () {
      // M-426：封面只开播放层那一条路（隐藏窗那条 toggleVideo 不再有入口）
      embedToggle();
    };
    el('cover').title = fetMode() ? '看封面' : '看视频画面';
  }
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && window.DaliAu.shown()) closeVideo();
  });
  // M-262：面板开着时改窗口大小，内核只按比例跟着缩，宽度会跟「内容区 −32」对不上；
  // 这里按新尺寸重算一次原地摆过去（不动画，免得拖窗口时一直抖）。
  var _rfT = 0;
  window.addEventListener('resize', function () {
    if (!vidOpen) return;
    clearTimeout(_rfT);
    _rfT = setTimeout(function () {
      if (!vidOpen || !window.DaliAu.shown()) return;
      vidArea = videoArea();
      window.DaliAu.showVideo(vidArea);
    }, 160);
  });
  el('prev').onclick = function () {
    if (TMPQ.on) tmpOff();
    if (!S.items.length) return;
    // M-436 / M-451：听书播放里「上一首」是这本书的上一集，到第一集就停在这儿（不跳别的书）
    if (pmBook()) {
      var curp = Number(S.pg) || 1;
      if (curp > 1) cutSong(S.idx, { p: curp - 1, why: 'prev' });
      else toast('已经是这本书第一集了');
      return;
    }
    // M-452：原来这里有一条「本首播过 3 秒就先回到本首开头、再点才换上一首」的规矩（照 B 站
    // 播放器的习惯抄的），用户明确要删：点一下直接换上一首，不再有这一步。
    if (S.shuffle) {                                   // 随机模式：顺着播放历史退回去
      if (!S.hist.length) return;
      var back = S.hist.pop();
      if (!playableIdx(back)) { back = prevPlayable(S.idx); if (back < 0) return; }   // M-418：标了的不占位
      S.fwd.push(S.idx);                               // 记下退之前站的地方，点下一首照原路回来
      cutSong(back, { back: true, why: 'prev' });
      return;
    }
    var n = prevPlayable(S.idx);                       // M-418：上一首也跳过标了的
    if (n < 0) return;
    cutSong(n, { why: 'prev' });
  };
  el('next').onclick = function () { nextTrack(false); };
  el('playMode').onclick = function () {
    // M-436：听书播放不轮转——它只管「这本书一集一集往下听」，点了就说清楚，别跳去单曲/随机
    if (pmBook()) { toast('听书就按这本书一集一集往下听'); return; }
    var order = ['list', 'one', 'shuffle'];
    var i = order.indexOf(S.pm);
    applyMode(order[(i + 1) % order.length]);
  };
  /* ---------------- 播放列表（M-475）：把内部播放顺序画出来 ----------------
     这张面板只显示、不参与播放：接下来的顺序全部问 planPeek 那条现成逻辑，
     所以面板里写的「接下来」和真按「下一首」跳到的是同一首。 */
  var QH = [];                                       // 本次运行放过的歌（最近在前，最多 50，不落盘）
  var Q_MAX = 50, Q_NEXT = 12, Q_PREV = 24;   // M-490：已播放也摆上来，往上最多 24 首
  var Q_TAB = 'now';
  function qName(it) { return (it && (it.alias || it.title)) || ''; }
  function qSinger(it) { return (it && (singerOf(it) || it.author)) || ''; }
  function qhistPush(it) {
    if (!it || !it.bvid) return;
    var p = Number(S.pg) || 1;
    var head = QH[0];
    if (head && head.bvid === it.bvid && head.p === p) return;   // 同一首重连/重放不记第二条
    QH.unshift({ bvid: it.bvid, p: p, title: qName(it), singer: qSinger(it), dur: Number(it.duration) || 0, at: Date.now() });
    if (QH.length > Q_MAX) QH.length = Q_MAX;
  }
  function qPartName(bvid, p) {
    var ps = abPartsOf(bvid);
    var one = ps && ps[Number(p) - 1];
    return (one && one.part) ? one.part : '';
  }
  function qNowRows() {                              // 当前播放页签：正在放的 + 接下来要播的
    var out = [], k;
    if (pmBook()) {
      var bit = S.items[S.idx] || {};
      var bps = abPartsOf(bit.bvid) || [];
      var bcur = Number(S.pg) || 1;
      for (k = 0; k < bps.length; k++) {
        out.push({ kind: 'part', p: k + 1, it: bit, cur: (k + 1) === bcur });
      }
      return out;
    }
    if (!S.items.length) return out;
    // M-490：面板 = 已播放 + 当前 + 待播。上面这段用「历史播放」里刚放过的歌
    // （QH 第 0 条就是现在这首），只摆还在当前列表里的；离当前最近的挨着当前。
    if (S.idx >= 0) {
      var k0, pos = {}, seenQ = {};
      for (k0 = 0; k0 < S.items.length; k0++) {
        var it0 = S.items[k0];
        if (it0 && it0.bvid && !(it0.bvid in pos)) pos[it0.bvid] = k0;
      }
      var curBv = (S.items[S.idx] && S.items[S.idx].bvid) || (S.cur && S.cur.bvid);
      for (k0 = 0; k0 < QH.length && out.length < Q_PREV; k0++) {
        var hq = QH[k0];
        if (!hq || !hq.bvid) continue;
        if (hq.bvid === curBv) continue;              // 现在这首自己（重连/重放会记多条）
        var ii = pos[hq.bvid];
        if (ii == null || seenQ[hq.bvid]) continue;
        seenQ[hq.bvid] = 1;
        out.push({ kind: 'song', i: ii, it: S.items[ii], played: true });
      }
      out.push({ kind: 'song', i: S.idx, it: S.items[S.idx], cur: true });
    }
    if (S.mode === 2) {                              // 单曲循环：接下来永远是这一首（只摆一行，不重复刷屏）
      if (S.idx >= 0) out.push({ kind: 'song', i: S.idx, it: S.items[S.idx] });
      return out;
    }
    // 随机模式下点过「上一首」退回来的那条路（S.fwd）先走完，才吃 S.plan；
    // nextIndex() 也是先弹 S.fwd、再 shift S.plan，这里按同一顺序摆，面板才不会指错。
    if (S.shuffle) {
      for (k = S.fwd.length - 1; k >= 0 && out.length <= Q_NEXT; k--) {
        var f = S.fwd[k];
        if (playableIdx(f)) out.push({ kind: 'song', i: f, it: S.items[f] });
      }
    }
    for (k = 1; k <= Q_NEXT; k++) {
      var j = planPeek(k);
      if (!(j >= 0) || j >= S.items.length) break;
      if (out.length > Q_NEXT) break;
      out.push({ kind: 'song', i: j, it: S.items[j] });
    }
    return out;
  }
  // #region 队列面板
  function qHistRows() {                             // 历史播放：最近的在最上
    return QH.map(function (h) { return { kind: 'hist', h: h }; });
  }
  function qDurText(o) {
    if (o.kind === 'part') {
      var ps = abPartsOf(o.it && o.it.bvid) || [];
      var one = ps[o.p - 1];
      return one && Number(one.duration) > 0 ? fmt(Number(one.duration)) : '--:--';
    }
    if (o.kind === 'hist') return o.h.dur > 0 ? fmt(o.h.dur) : '--:--';
    if (o.it && (o.it.dead || o.it.reason)) return '--:--';
    return Number(o.it && o.it.duration) > 0 ? fmt(Number(o.it.duration)) : '--:--';
  }
  function qRowHtml(o) {
    var name, sub, dead = false, attr = '';
    if (o.kind === 'part') {
      // 「第 N 集」当主行，P 自己的标题（有的书是 yzts_01_1_5 这类裸串）放副行，不拿它当歌名
      name = '第 ' + o.p + ' 集';
      sub = qPartName(o.it && o.it.bvid, o.p);
      attr = ' data-qpart="' + o.p + '"';
    } else if (o.kind === 'hist') {
      name = o.h.title || '';
      sub = o.h.singer || '';
      if (o.h.p > 1) name = '第 ' + o.h.p + ' 集 · ' + name;
      attr = ' data-qhist="' + esc(o.h.bvid) + '"';
    } else {
      name = qName(o.it);
      sub = qSinger(o.it);
      dead = !!(o.it && (o.it.dead || o.it.reason));
      if (!o.cur) attr = ' data-qidx="' + o.i + '"';
      else attr = ' data-qcur="1"';
    }
    return '<button class="qrow' + (o.cur ? ' is-cur' : '') + (o.played ? ' is-played' : '') + (dead ? ' is-dead' : '') + '" type="button"' + attr + '>'
      + '<span class="qn-t">' + esc(name || '未播放') + '</span>'
      + (sub ? '<span class="qn-s">' + esc(sub) + '</span>' : '')
      + (dead ? '<span class="qdead">已失效</span>' : '')
      + '<span class="qn-d">' + esc(qDurText(o)) + '</span>'
      + '</button>';
  }
  function qPaint() {
    var box = el('qList');
    if (!box) return;
    var rows = Q_TAB === 'hist' ? qHistRows() : qNowRows();
    el('qtabNow').classList.toggle('is-on', Q_TAB === 'now');
    el('qtabHist').classList.toggle('is-on', Q_TAB === 'hist');
    var total = pmBook() ? (abPartsOf((S.items[S.idx] || {}).bvid) || []).length : S.items.length;
    el('qNowN').textContent = total ? String(total) : '';
    el('qModeName').textContent = PM_NAME[S.pm] || PM_NAME.list;
    // M-476：模式行左边那枚图标跟播放条同一份 svg（听书那颗用侧栏「听书」的图标），不另画
    var qi = el('qModeIco'), pmb = pmBook();
    if (qi) qi.innerHTML = pmb ? bookIconSvg() : (PM_SVG[S.pm] || PM_SVG.list);
    el('qMode').title = pmb ? '播放模式：听书播放（这本书一集一集往下听）'
      : '播放模式：' + (PM_NAME[S.pm] || PM_NAME.list) + '（点一下切下一个）';
    el('qModeOn').textContent = pmBook() ? '这本书往下听' : (S.pm === 'list' ? '已开启' : '已开启');
    box.innerHTML = rows.length
      ? rows.map(qRowHtml).join('')
      : '<div class="qempty">' + (Q_TAB === 'hist' ? '还没有播放记录' : '队列里还没有歌') + '</div>';
    box.querySelectorAll('.qrow').forEach(function (b) {
      b.addEventListener('click', function () {
        if (b.dataset.qcur) return;                  // 点当前这首：什么都不做
        if (b.dataset.qpart) { cutSong(S.idx, { p: Number(b.dataset.qpart), why: 'qpanel' }); return; }
        if (b.dataset.qidx != null) { cutSong(Number(b.dataset.qidx), { why: 'qpanel' }); return; }
        if (b.dataset.qhist) {                       // 历史行：直接放这一首
          var bv = b.dataset.qhist, k;
          for (k = 0; k < S.items.length; k++) { if (S.items[k] && S.items[k].bvid === bv) { cutSong(k, { why: 'qhist' }); return; } }
          /* M-497：不在当前队列里也照放——拿整份「历史播放」（面板显示顺序）当这次的播放队列，
             再切到点的那一条；歌单页正在看的浏览列表（S.rows）不动，所以点完不会把歌单页换掉。 */
          var hist = qHistRows();
          var at = -1;
          for (k = 0; k < hist.length; k++) {
            if (hist[k].h && hist[k].h.bvid === bv) { at = k; break; }
          }
          if (at < 0) { toast('这条记录已经找不到了'); return; }
          var lib = S.lib && S.lib.songs ? S.lib.songs : [];
          var q = hist.map(function (o) {
            var h = o.h || {};
            for (var j = 0; j < lib.length; j++) { if (lib[j] && lib[j].bvid === h.bvid) return lib[j]; }
            return { bvid: h.bvid, title: h.title || 'B 站视频', author: h.singer || '', duration: Number(h.dur) || 0 };
          });
          S.items = q; S.plan = []; S.hist = []; S.fwd = [];   // 队列换了，排好的「接下来」作废
          var hp = Number(hist[at].h.p) || 0;
          cutSong(at, { why: 'qhist', p: hp > 1 ? hp : 0 });
        }
      });
    });
  }
  function qPlace() {
    var p = el('qpanel'), btn = el('queue'), bar = el('bar');
    if (!p || !btn || !bar) return;
    var rb = btn.getBoundingClientRect();
    var rbar = bar.getBoundingClientRect();
    p.style.right = Math.max(8, Math.round(window.innerWidth - rb.right)) + 'px';
    p.style.bottom = Math.max(8, Math.round(window.innerHeight - rbar.top) + 8) + 'px';
  }
  function qOpen() {
    var p = el('qpanel');
    if (!p) return;
    p.hidden = false;
    qPlace(); qPaint();
    // M-490：面板里前面多了「已播放」，打开时把当前这首滚到视线中间
    var lbox = el('qList'), curRow = lbox && lbox.querySelector('.qrow.is-cur');
    if (lbox && curRow) lbox.scrollTop = Math.max(0, curRow.offsetTop - lbox.clientHeight / 2 + curRow.offsetHeight / 2);
    requestAnimationFrame(function () { p.classList.add('is-on'); });
  }
  function qClose() {
    var p = el('qpanel');
    if (!p || p.hidden) return;
    p.classList.remove('is-on');
    setTimeout(function () { if (!p.classList.contains('is-on')) p.hidden = true; }, 200);
  }
  function qIsOpen() { var p = el('qpanel'); return !!(p && !p.hidden); }
  function qSync() { if (qIsOpen()) qPaint(); }      // 切歌/换集时跟着动，不用重开
  function qSyncMode() { if (qIsOpen()) qPaint(); }
  // #endregion 队列面板
  // M-505：面板刚点开的那一下如果又判成「关闭」，看着就是闪一下自己没了（听歌模式下用户报的），
  // 240ms 内的第二次触发忽略掉，当成同一次点开。
  var qOpenedAt = 0;
  el('queue').onclick = function () {
    if (qIsOpen()) { if (Date.now() - qOpenedAt < 240) return; qClose(); }
    else { qOpenedAt = Date.now(); qOpen(); }
  };
  el('qClose').onclick = function () { qClose(); };
  el('qtabNow').onclick = function () { Q_TAB = 'now'; qPaint(); };
  el('qtabHist').onclick = function () { Q_TAB = 'hist'; qPaint(); };
  el('qMode').onclick = function () {                 // 跟播放条那颗同一套轮转
    if (pmBook()) { toast('听书就按这本书一集一集往下听'); return; }
    var order = ['list', 'one', 'shuffle'];
    var i = order.indexOf(S.pm);
    applyMode(order[(i + 1) % order.length]);
  };
  document.addEventListener('mousedown', function (e) {
    if (!qIsOpen()) return;
    var p = el('qpanel'), btn = el('queue');
    if (p && p.contains(e.target)) return;
    if (btn && btn.contains(e.target)) return;       // 点图标走 onclick 自己收
    qClose();
  }, true);
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && qIsOpen()) qClose();
  });
  window.addEventListener('resize', function () { if (qIsOpen()) qPlace(); });
  applyMode(pmFromStore(), true);
  // M-426：播放条上那颗「音质档位」按钮（高／普）跟着取流一起删了，界面里不再有这个元素；
  // 这里原来挂的 onclick 一并去掉，免得留一个点不出来的死入口。
  el('like').onclick = function () {
    if (!S.cur) return;
    if (!S.lib.songs.some(function (s) { return s.bvid === S.cur.bvid; })) {
      return api('music_lib_add', { bvid: S.cur.bvid }).then(function () {
        return api('music_lib_like', { bvid: S.cur.bvid, liked: true });
      }).then(function () {
        S.cur.liked = true; syncLike(true); toast('已喜欢'); loadLib();
      }).catch(function (e) { toast(e.message); });
    }
    toggleLike(S.cur.bvid);
  };
  // 播放条上的点赞 / 投币（M-257）：做的是 B 站那两件事，跟底栏「喜欢」不是一回事
  el('bLike').onclick = function () { if (S.cur) doLike(S.cur.bvid); };
  el('bCoin').onclick = function () { if (S.cur) coinNative(S.cur.bvid, el('bCoin')); };
  el('tipTopX').onclick = function () { el('tipTop').hidden = true; };
  // 底栏「+」：先选歌单再加；上次选过哪个记着，下次默认高亮
  /// 特殊歌单（M-315）：kind 非空。在侧栏「特殊歌单」组里（M-328），但不进任何分类/导入的目标选择。
  function isSp(p) { return !!(p && p.kind); }
  /// M-376 的「按类型分池」在 M-380 作废：面板只有一个，所有目标都列出来。
  /// 这个判据还留着，给「这一条是不是长音频」用（别处逻辑还在调它）。
  /// 「长音频」的判据只此一处：一条 ≥ 60 分钟就算有声书那一类，否则算普通歌。
  var LONG_AUDIO_SEC = 3600;
  function plKindOf(it) {
    var d = Number(it && it.duration) || 0;
    return d >= LONG_AUDIO_SEC ? 'audio' : '';
  }
  /// 按 bvid 找这一条（时长要靠它判类型）：正在播的 → 当前列表 → 首页 → 有声书页 → 榜单 → 资料库
  function itemOfBvid(b) {
    if (!b) return null;
    if (S.cur && S.cur.bvid === b) return S.cur;
    var pools = [S.items, S.home && S.home.list, S.rank && S.rank.list];
    for (var i = 0; i < pools.length; i++) {
      var arr = pools[i] || [];
      for (var j = 0; j < arr.length; j++) if (arr[j] && arr[j].bvid === b) return arr[j];
    }
    var songs = (S.lib && S.lib.songs) || [];
    for (var k = 0; k < songs.length; k++) if (songs[k] && songs[k].bvid === b) return songs[k];
    return null;
  }
  /// M-380：面板不再按类型分池——一个面板里「我喜欢的音乐」「听书」固定在顶部，
  /// 下面按资料库现有顺序列出他的歌单，最后一行「＋ 新建歌单」。
  /// 长音频也能加进任何一本；判据不变（只有「听书」里的歌记听书进度、出 P 条）。
  var LIKE_ROW = '__like';
  var ICON_HEADSET = '<svg viewBox="0 0 16 16" aria-hidden="true">' +
    '<path d="M3.4 10.2a4.6 4.6 0 0 1 9.2 0"/>' +
    '<path d="M2.4 9.8h1.7a.7.7 0 0 1 .7.7v2.4a.7.7 0 0 1-.7.7H2.4z"/>' +
    '<path d="M13.6 9.8h-1.7a.7.7 0 0 0-.7.7v2.4a.7.7 0 0 0 .7.7h1.7z"/></svg>';
  /// M-382：面板里「听书」那一行跟侧栏用同一颗书图标——直接读侧栏那条的 svg 原样用，
  /// 不另抄一份 path；侧栏万一没渲染才退回耳机图标（ICON_HEADSET 本身留着，别处还要用）
  function bookIconSvg() {
    var it = document.querySelector('#sideNav .nav-item[data-view="listen"] svg');
    return it ? it.outerHTML : ICON_HEADSET;
  }
  /// 歌单封面（M-380）：这一本里第一首有封面的歌；一首都没有就用名字首字占位，不留空
  function plCoverTag(p) {
    var byId = {};
    ((S.lib && S.lib.songs) || []).forEach(function (x) { byId[x.bvid] = x; });
    var arr = (p && p.bvids) || [];
    for (var i = 0; i < arr.length; i++) {
      var s = byId[arr[i]];
      if (s && s.cover) {
        return '<span class="row-cover"><img src="' + esc(imgUrl(s.cover, '@96w_96h_1c.webp')) + '" alt=""></span>';
      }
    }
    var ch = ((p && p.name) || '歌').trim().charAt(0) || '歌';
    return '<span class="row-cover is-letter">' + esc(ch) + '</span>';
  }
  var PLPICK_KEY = 'dali:music:plpick';
  var pickBvid = '';
  var pickBvids = [];            // M-492：批量加到歌单时一次带多首（空 = 单首，用 pickBvid）
  function focusPlPick() {
    var on = el('plPickList').querySelector('.row.is-current') || el('plPickList').querySelector('.row[data-pl]');
    if (!on || !on.focus) return;
    try { on.focus(); on.scrollIntoView({ block: 'nearest' }); } catch (e) {}
  }
  function plPickLast() {
    try { return localStorage.getItem(PLPICK_KEY) || ''; } catch (e) { return ''; }
  }
  function plPickRemember(id) {
    try { localStorage.setItem(PLPICK_KEY, id); } catch (e) {}
  }
  function renderPlPick() {
    var box = el('plPickList');
    if (!box) return;
    var last = plPickLast();
    var rows = [];
    var fx = fixedPl();
    // M-492：批量时 pickBvids 里是多首；单首仍走 pickBvid
    var many = pickBvids.length > 0;
    var allBv = many ? pickBvids : [pickBvid];
    function inSet(bvids) {
      return !!(bvids && allBv.some(function (b) { return b && bvids.indexOf(b) >= 0; }));
    }
    // 顶部固定两项：我喜欢 / 听书（不随「上次」排序移动）
    rows.push({
      id: LIKE_ROW, name: '我喜欢的音乐',
      has: many ? allBv.every(homeLiked) : homeLiked(pickBvid),
      cover: '<span class="row-cover">' + heartSvg(false) + '</span>'
    });
    if (fx) {
      rows.push({
        id: fx.id, name: '听书',
        has: inSet(fx.bvids),
        cover: '<span class="row-cover">' + bookIconSvg() + '</span>'
      });
    }
    ((S.lib && S.lib.playlists) || []).forEach(function (p) {
      if (p.kind === 'audio') return;            // 「听书」已经在上面那一行
      rows.push({
        id: p.id, name: p.name || '未命名歌单',
        has: inSet(p.bvids), cover: plCoverTag(p)
      });
    });
    el('plPickTitle').textContent = many ? '加入歌单（' + allBv.length + ' 首）' : '加入歌单';
    // M-489：面板不再报「共 N 个」——这个数字没人用，只是占一行（每行的「N 首」M-381 已删）
    el('plPickHint').textContent = many
      ? '选个歌单，这几首一起加进去'
      : (rows.some(function (r) { return r.id === last; })
        ? '加进哪个歌单？（上次那个已经选中）' : '加进哪个歌单？');
    el('plPickNewName').setAttribute('placeholder', '新歌单名字，比如：晚上开车听');
    // 「＋ 新建歌单」放最后一行；行宽、封面位、文字缩进跟上面各行一套（M-380）
    box.innerHTML = rows.map(function (r) {
      var on = r.id === last;
      return '<button class="row' + (on ? ' is-current' : '') + '" type="button" data-pl="' + esc(r.id) + '"' +
        (r.has ? ' data-has="1"' : '') + '>' + r.cover +
        '<span class="row-main"><span class="row-name">' +
          '<span class="row-title">' + esc(r.name) + '</span>' +
          (r.has ? '<span class="pill">已有</span>' : (on ? '<span class="pill pill-accent">上次</span>' : '')) +
        '</span></span></button>';
    }).join('') +
      '<button class="row is-accent" type="button" id="plPickNewBtn">' +
        '<span class="row-cover">' +
          '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.4v9.2M3.4 8h9.2"/></svg>' +
        '</span>' +
        '<span class="row-main"><span class="row-name"><span class="row-title">新建歌单</span></span></span>' +
      '</button>';
  }
  function openPlPick() {
    if (!S.cur || !S.cur.bvid) return;
    openPlPickFor(S.cur.bvid, plKindOf(S.cur));
  }
  // 指定某一首歌加进歌单（右键菜单、行尾按钮、底栏「＋」都用它），不要求它正在播；
  // M-380 起不再按 kind 分池：面板一次列全，kind 只是调用方的语义，不影响渲染
  function openPlPickFor(bvid, kind) {
    if (!bvid) return;
    pickBvid = bvid;
    pickBvids = [];
    el('plPickNew').hidden = true;
    el('plPickNewName').value = '';
    el('plPickMask').hidden = false;
    renderPlPick();
    focusPlPick();
    // 顺手刷一遍歌单，别的窗口新建/改名也能立刻看到
    loadLib().then(function () {
      if (el('plPickMask').hidden) return;
      renderPlPick();
      focusPlPick();
    }).catch(function () {});
  }
  // M-492：批量加到歌单——面板跟单首一样，只是顶部那句话说清是几首
  function openPlPickBatch() {
    if (!pickBvids.length) return;
    el('plPickNew').hidden = true;
    el('plPickNewName').value = '';
    el('plPickMask').hidden = false;
    renderPlPick();
    focusPlPick();
    loadLib().then(function () {
      if (el('plPickMask').hidden) return;
      renderPlPick();
      focusPlPick();
    }).catch(function () {});
  }
  function closePlPick() {
    el('plPickMask').hidden = true;
    el('plPickNew').hidden = true;
    pickBvid = '';
    pickBvids = [];
  }
  function addToPl(id) {
    // M-492：批量面板里 pickBvids 是多首；单首老路仍用 pickBvid
    var bvids = pickBvids.length ? pickBvids.slice() : (pickBvid ? [pickBvid] : []);
    if (!bvids.length) return;
    // M-380：「我喜欢的音乐」不是一个歌单，加它 = 收进资料库并标喜欢（不是 B 站点赞）
    if (id === LIKE_ROW) {
      var add = bvids.filter(function (b) { return !homeLiked(b); });
      if (!add.length) {
        toast(bvids.length > 1 ? '这几首已经在《我喜欢的音乐》里' : '这首已经在《我喜欢的音乐》里');
        return;
      }
      var seq0 = Promise.resolve();
      add.forEach(function (b) {
        seq0 = seq0.then(function () { return api('music_lib_add', { bvid: b, playlist: '' }); })
          .then(function () { return api('music_lib_like', { bvid: b, liked: true }); });
      });
      seq0.then(function () {
        closePlPick();
        toast('已加入《我喜欢的音乐》' + (add.length > 1 ? ' ' + add.length + ' 首' : ''));
        return loadLib().then(function () { renderSide(); renderHead(); if (BATCH) { renderTable(); plBatchPaintBar(); } });
      }).catch(function (e) { toast('加入失败：' + e.message); });
      return;
    }
    var p = S.lib.playlists.filter(function (x) { return x.id === id; })[0];
    var nm = p ? p.name : '歌单';
    // M-376：已经在里面就不重复写，只说一句它在哪
    var fresh = bvids.filter(function (b) { return !(p && p.bvids && p.bvids.indexOf(b) >= 0); });
    if (!fresh.length) {
      toast(bvids.length > 1 ? '这几首已经在《' + nm + '》里' : '这首已经在《' + nm + '》里');
      return;
    }
    var seq = Promise.resolve();
    fresh.forEach(function (b) {
      seq = seq.then(function () { return api('music_pl_add', { id: id, bvid: b }); });
    });
    seq.then(function () {
      plPickRemember(id);
      closePlPick();
      toast('已加入《' + nm + '》' + (fresh.length > 1 ? ' ' + fresh.length + ' 首' : ''));
      // 加完只重画侧栏和页头（这本的条数变了）；列表本身在 pl 页那边自己重画
      return loadLib().then(function () {
        renderSide(); renderHead();
        if (BATCH) { BATCH.sel = {}; renderTable(); plBatchPaintBar(); }
      });
    }).catch(function (e) { toast('加入失败：' + e.message); });
  }
  function createPlAndAdd() {
    var inp = el('plPickNewName');
    var nm = (inp.value || '').trim();
    if (!nm) { toast('先给歌单起个名字'); inp.focus(); return; }
    var bvids = pickBvids.length ? pickBvids.slice() : (pickBvid ? [pickBvid] : []);
    if (!bvids.length) return;
    // M-380：面板不再分池，新建一律建普通歌单（「听书」是固定那本，不在这里造）
    var mk = { name: nm };
    var made = '';
    el('plPickNewOk').disabled = true;
    api('music_pl_create', mk).then(function (d) {
      made = d.id;
      var seq = Promise.resolve();
      bvids.forEach(function (b) {
        seq = seq.then(function () { return api('music_pl_add', { id: made, bvid: b }); });
      });
      return seq;
    }).then(function () {
      el('plPickNewOk').disabled = false;
      plPickRemember(made);
      closePlPick();
      // M-492：批量时一次说清加了几首
      toast('已加入新建的《' + nm + '》' + (bvids.length > 1 ? ' ' + bvids.length + ' 首' : ''));
      return loadLib().then(function () { renderSide(); renderHead(); });
    }).catch(function (e) {
      el('plPickNewOk').disabled = false;
      // 建好了却没加进去：别留一个空歌单
      if (made) api('music_pl_delete', { id: made }).catch(function () {});
      toast('没建成：' + e.message);
    });
  }
  el('addlib').onclick = function () {
    if (!S.cur) return;
    openPlPick();
  };
  el('plPickClose').onclick = closePlPick;
  el('plPickCancel').onclick = closePlPick;
  el('plPickMask').addEventListener('click', function (e) {
    if (e.target === el('plPickMask')) closePlPick();
  });
  el('plPickList').addEventListener('click', function (e) {
    var t = e.target;
    if (t && t.closest && t.closest('#plPickNewBtn')) {
      el('plPickNew').hidden = false;
      el('plPickNewName').focus();
      return;
    }
    var b = t && t.closest ? t.closest('.row') : null;
    if (b && b.getAttribute('data-pl')) addToPl(b.getAttribute('data-pl'));
  });
  el('plPickNewOk').onclick = createPlAndAdd;
  el('plPickNewName').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); createPlAndAdd(); }
    else if (e.key === 'Escape') {
      e.preventDefault(); e.stopPropagation();
      el('plPickNew').hidden = true;
    }
  });
  el('share').onclick = function () {
    if (!S.cur) { toast('还没在播'); return; }
    var link = 'https://www.bilibili.com/video/' + S.cur.bvid;
    try { navigator.clipboard.writeText(link).then(function () { toast('链接已复制'); }, function () { toast(link); }); }
    catch (e) { toast(link); }
  };
  // 声音开着 / 静音中，两个图标；提示语说「点下去会发生什么」
  var ICON_SOUND = '<svg viewBox="0 0 24 24"><path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M17 9.5a3.5 3.5 0 0 1 0 5"/></svg>';
  var ICON_MUTED = '<svg viewBox="0 0 24 24"><path d="M4 9h4l5-4v14l-5-4H4z"/><path d="m16.6 9.4 4.8 4.8"/><path d="m21.4 9.4-4.8 4.8"/></svg>';
  // #region 音量与静音
  // M-578：静音只有一个口径——那条藏起来的 #vol 是唯一真相，另外两种模式（取流 / 真页面）
  // 若是被外面掐了声音，也照样算静音，这样图标、数字、竖滑块三者不会各说一套
  function volNow() { var n = Number(el('vol').value); return isFinite(n) ? n : 0; }
  function volMuted() {
    if (volNow() <= 0) return true;
    if (FET.on && fetMode()) { try { return !!fetEl().muted; } catch (e) { return false; } }
    if (realOn()) return !!(REAL.muted || REAL.vol === 0);
    return au.volume === 0;
  }
  // 所有「改音量」都从这里走：写值 → 触发原来那条 input（取流 / 真页面 / 本地三态）→ 重画
  function setVolValue(n) {
    var v = Math.max(0, Math.min(100, Math.round(Number(n) || 0)));
    var src = el('vol');
    if (src.value !== String(v)) { src.value = String(v); src.dispatchEvent(new Event('input')); }
    if (window.__daliVolPaint) window.__daliVolPaint();
  }
  // 颜色、图标、tooltip 一律从「现在音量是不是 0」算出来，三者不会打架
  function syncMute() {
    var muted = volMuted();
    // M-578：播放条上那颗喇叭现在是「拉出音量气泡」的入口，不直接静音了，所以它的提示语固定是「音量」；
    // 真正切静音的是气泡里那一颗，图标与提示语照旧跟着静音状态走
    var b = el('mute');
    b.classList.toggle('on', muted);
    b.innerHTML = muted ? ICON_MUTED : ICON_SOUND;
    b.title = '音量';
    b.setAttribute('aria-label', '音量');
    var b2 = el('volMute');
    if (b2) {
      b2.classList.toggle('on', muted);
      b2.innerHTML = muted ? ICON_MUTED : ICON_SOUND;
      var t2 = muted ? '取消静音' : '静音';
      b2.title = t2;
      b2.setAttribute('aria-label', t2);
    }
    if (window.__daliVolPaint) window.__daliVolPaint();
  }
  // 底栏心形：点亮和提示语一样从「这首喜欢没喜欢」算出来，跟静音同一套
  function syncLike(liked) {
    var b = el('like');
    b.classList.toggle('on', !!liked);
    var ic = b.querySelector('.ico-heart');
    if (ic) ic.classList.toggle('is-on', !!liked);
    var t = liked ? '取消喜欢' : '喜欢';
    b.title = t;
    b.setAttribute('aria-label', t);
  }
  el('vol').oninput = function () {
    // M-486：取流内核下这条滑块直接控那个 <audio> 的音量
    if (FET.on && fetMode()) {
      try { fetEl().volume = Number(el('vol').value) / 100; } catch (e) {}
      try { fetEl().muted = Number(el('vol').value) === 0; } catch (e) {}
      syncMute();
      return;
    }
    // M-340：真页面模式下这条滑块直接控页面里那个 `<video>` 的音量
    if (embedOn() && realPage()) {
      REAL.vol = Number(el('vol').value) / 100;
      REAL.muted = REAL.vol === 0;
      realCtl('volume', REAL.vol);
      syncMute();
      return;
    }
    au.volume = Number(el('vol').value) / 100;         // 内嵌模式下它只是界面上的那份音量值
    syncMute();
    embedVol();
  };
  // 静音切换：气泡里那颗喇叭走这里（M-578 之前是播放条上那颗）
  function toggleMute() {
    // M-578：不再分三种模式各掐各的，只把那条 #vol 拨到 0 或拨回原来的数，
    // 图标、数字、竖滑块都由 syncMute / volPaint 自己对齐
    if (el('vol').disabled) return;          // 真页面还没接管播放时这条滑块本来就灰着，静音同样不许点
    var src = el('vol');
    if (volMuted()) { setVolValue(Number(src.dataset.prev || 60)); return; }
    src.dataset.prev = String(volNow());
    setVolValue(0);
  }
  // #endregion 音量与静音
  syncMute();
  syncLike(false);
  // ── M-578：音量气泡 ─────────────────────────────────────────────────────
  // 播放条上只留一颗喇叭（点它弹出/收起气泡），气泡里一根竖向滑块：往上拖变响、往下拖变小，
  // 拖到最底就是静音；气泡外观、180ms 淡入、点外面关掉、Esc 关掉都跟播放列表面板同一套。
  // #region 音量气泡
  (function () {
    var pop = el('volPop'), rail = el('volRail'), fill = el('volFill'), knob = el('volKnob'),
        num = el('volNum'), btn = el('mute'), bmute = el('volMute'), bar = el('bar');
    if (!pop || !rail) return;
    function volVal() { return Math.max(0, Math.min(100, Number(el('vol').value) || 0)); }
    function volPaint() {
      var v = volVal();
      if (fill) fill.style.height = v + '%';
      if (knob) knob.style.bottom = 'calc(' + v + '% - 6px)';
      if (num) num.textContent = String(Math.round(v));
      rail.setAttribute('aria-valuenow', String(Math.round(v)));
      // 真页面模式下还没接管播放时原横条是灰的（.range 透明度 .45），竖滑块照同一套口径灰着
      rail.classList.toggle('is-off', !!el('vol').disabled);
      rail.setAttribute('aria-disabled', el('vol').disabled ? 'true' : 'false');
    }
    function volSet(v) {
      if (el('vol').disabled) return;
      setVolValue(v);          // 统一走那条 input 链路（取流 / 真页面 / 本地三态），外面再重画一次足够
      volPaint();
    }
    function volPlace() {
      var rb = btn.getBoundingClientRect(), rbar = bar.getBoundingClientRect();
      // 右边对齐喇叭、底边贴在播放条上沿再抬 10；两头都夹在窗口里，不越出
      pop.style.right = Math.max(8, Math.round(window.innerWidth - rb.right - 10)) + 'px';
      pop.style.bottom = Math.max(8, Math.round(window.innerHeight - rbar.top) + 10) + 'px';
    }
    function volOpen() {
      pop.hidden = false;
      volPaint(); volPlace();
      requestAnimationFrame(function () { pop.classList.add('is-on'); });
    }
    function volClose() {
      if (pop.hidden) return;
      pop.classList.remove('is-on');
      setTimeout(function () { if (!pop.classList.contains('is-on')) pop.hidden = true; }, 200);
    }
    function volIsOpen() { return !pop.hidden; }
    // 竖滑块：轨道底端=0、顶端=100（往上拖是变响）
    function ratio(e) {
      var r = rail.getBoundingClientRect();
      if (!r.height) return 0;
      // 两端各留 2px 吸附：拖到最底就是 0（正好静音），拖到最顶就是 100，差半像素也不至于调不到头
      if (e.clientY >= r.bottom - 2) return 0;
      if (e.clientY <= r.top + 2) return 1;
      return Math.max(0, Math.min(1, (r.bottom - e.clientY) / r.height));
    }
    var dragging = false;
    rail.addEventListener('pointerdown', function (e) {
      dragging = true;
      // 按下就把焦点交给竖滑块（下面的 preventDefault 会拦掉默认聚焦），
      // 松手后方向键直接能调，跟原来那条 range 拿到焦点一样
      try { rail.focus({ preventScroll: true }); } catch (err) {}
      rail.classList.add('is-drag');
      try { rail.setPointerCapture(e.pointerId); } catch (err) {}
      volSet(ratio(e) * 100);
      if (e.cancelable) e.preventDefault();
    });
    rail.addEventListener('pointermove', function (e) { if (dragging) volSet(ratio(e) * 100); });
    rail.addEventListener('pointerup', function (e) {
      if (!dragging) return;
      dragging = false;
      rail.classList.remove('is-drag');
      try { rail.releasePointerCapture(e.pointerId); } catch (err) {}
    });
    rail.addEventListener('pointercancel', function () { dragging = false; rail.classList.remove('is-drag'); });
    rail.addEventListener('pointerenter', function () { rail.classList.add('is-hover'); });
    rail.addEventListener('pointerleave', function () { if (!dragging) rail.classList.remove('is-hover'); });
    // 键盘：横条藏起来了，方向键改由这根竖滑块自己接（上下/左右都行，Shift 一步 10，Home/End 到头尾）
    rail.addEventListener('keydown', function (e) {
      var v = volVal(), step = e.shiftKey ? 10 : 1;
      if (e.key === 'ArrowUp' || e.key === 'ArrowRight') volSet(v + step);
      else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') volSet(v - step);
      else if (e.key === 'Home') volSet(100);
      else if (e.key === 'End') volSet(0);
      else return;
      e.preventDefault();
    });
    btn.onclick = function () { if (volIsOpen()) volClose(); else volOpen(); };
    if (bmute) bmute.onclick = function () { toggleMute(); volPaint(); };
    document.addEventListener('mousedown', function (e) {
      if (!volIsOpen()) return;
      if (pop.contains(e.target) || (btn && btn.contains(e.target))) return;   // 点喇叭走 onclick 自己收
      volClose();
    }, true);
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && volIsOpen()) volClose(); });
    window.addEventListener('resize', function () { if (volIsOpen()) volPlace(); });
    window.__daliVolPaint = volPaint;   // 外部改 #vol 的值（真页面推流等）后气泡跟着刷新
    volPaint();
  })();
  // #endregion 音量气泡
  // 进度条：视觉就是播放条上沿那条细线（组件层 .player-prog），命中区上下各借 6px 透明热区；
  // 悬停时线变粗、已播末端冒圆把手；按住拖动跟手，松手才真正跳
  (function () {
    var bar = el('pbar');
    if (!bar) return;
    var dragging = false;
    function dur() { return uiDur(); }
    function ratio(e) {
      var r = bar.getBoundingClientRect();
      if (!r.width) return 0;
      return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    }
    function paint(p) { el('pfill').style.width = (p * 100) + '%'; }
    bar.addEventListener('pointerdown', function (e) {
      var d = dur();
      if (!d) return;
      // M-343：不拦了——不管下载没下载，按下就先跟手；能不能真跳由 seekTo 处理
      dragging = true;
      bar.classList.add('is-drag');
      try { bar.setPointerCapture(e.pointerId); } catch (err) {}
      paint(ratio(e));
      if (e.cancelable) e.preventDefault();
    });
    bar.addEventListener('pointermove', function (e) {
      if (!dragging || !dur()) return;
      paint(ratio(e));
    });
    bar.addEventListener('pointerenter', function () { bar.classList.add('is-hover'); });
    bar.addEventListener('pointerup', function (e) {
      if (!dragging) return;
      dragging = false;
      bar.classList.remove('is-drag');
      try { bar.releasePointerCapture(e.pointerId); } catch (err) {}
      var d = dur();
      if (d) seekTo(ratio(e) * d);                     // M-343：拖动跟手、松手才发跳转（单击也是松手这一下）
      if (e.cancelable) e.preventDefault();
    });
    bar.addEventListener('pointercancel', function () {
      dragging = false;
      bar.classList.remove('is-drag');
    });
    bar.addEventListener('pointerleave', function () {
      if (!dragging) bar.classList.remove('is-hover');
    });
  })();
  document.addEventListener('keydown', function (e) {
    var tag = document.activeElement ? document.activeElement.tagName : '';
    if (e.code === 'Space' && tag !== 'INPUT' && tag !== 'TEXTAREA') { e.preventDefault(); el('playBtn').click(); }
  });
  // Esc 关掉歌单选歌单弹窗（输入框里按 Esc 只收输入区，由它自己处理）
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    if (el('plPickMask') && !el('plPickMask').hidden) closePlPick();
  });


  // ---------------------------------------------------------------- 歌曲分类（语种）
  var LANGS = ['粤语', '普通话', '英文', '日语', '韩语', '纯音乐', '未分类'];

  /// 只按标题里的字猜一个语种；猜不到给空串（界面显示「未分类」）。
  function langSug(title) {
    var t = ' ' + (title || '') + ' ';
    if (/粤语|粵語|广东话|廣東話/.test(t)) return '粤语';
    if (/纯音乐|純音樂|伴奏|instrumental|钢琴版|鋼琴版|BGM/i.test(t)) return '纯音乐';
    if (/国语|國語|普通话|普通話|华语|華語|中文/.test(t)) return '普通话';
    if (/[ぁ-んァ-ン]/.test(t) || /日语|日文|日本語|japanese/i.test(t)) return '日语';
    if (/韩语|韩文|한국|korean/i.test(t)) return '韩语';
    if (/英文|英语|英語|english|EN ver/i.test(t)) return '英文';
    return '';
  }

  function catOf(bvid) {
    var v = S.lib.langs ? S.lib.langs[bvid] : '';
    return v && v.length ? v : '未分类';
  }

  function renderCat() {
    var h = el('head'), box = el('list'), c = S.cat;
    el('toolbar').hidden = true;
    el('thead').hidden = true;
    h.innerHTML = '<div class="hd"><div class="info"><div class="h1">歌曲分类</div>' +
      '<div class="sub">按语种分组，只是视图，不改动原歌单</div></div></div>';

    if (c.step === 'home') {
      var groups = {};
      S.lib.songs.forEach(function (s) {
        var k = catOf(s.bvid);
        groups[k] = (groups[k] || 0) + 1;
      });
      var order = LANGS.concat(Object.keys(groups).filter(function (k) { return LANGS.indexOf(k) < 0; }));
      var chips = '';
      order.forEach(function (k) {
        if (!groups[k]) return;
        chips += '<span class="chip" style="cursor:pointer" data-g="' + esc(k) + '">' + esc(k) + ' ' + groups[k] + '</span> ';
      });
      box.innerHTML =
        '<div class="card-split"><div><div class="card-split-title">语言分类</div>' +
        '<div class="card-split-note">选一个歌单，逐首确认它是什么语种；没勾的进「未分类」</div></div>' +
        '<button class="btn btn-primary" id="catStart">开始分类</button></div>' +
        (chips ? '<div class="catbar"><span class="card-split-note">当前分布</span>' + chips + '</div>' : '');
      el('catStart').onclick = function () { S.cat.step = 'pick'; renderCat(); };
      var gs = box.querySelectorAll('[data-g]');
      for (var i = 0; i < gs.length; i++) {
        gs[i].onclick = (function (g) {
          return function () { showGroup(g); };
        })(gs[i].dataset.g);
      }
      return;
    }

    if (c.step === 'pick') {
      var html = '<div class="card-split"><div><div class="card-split-title">选歌单</div>' +
        '<div class="card-split-note">这些歌要按语种分组</div></div>' +
        '<button class="btn" id="catBack">返回</button></div><div class="catlist">';
      html += '<div class="row" role="button" tabindex="0" data-pl=""><span class="row-main"><span class="row-title">全部歌曲</span></span><span class="row-meta">' +
        S.lib.songs.length + ' 首</span></div>';
      S.lib.playlists.forEach(function (p) {
        if (isSp(p)) return;
        html += '<div class="row" role="button" tabindex="0" data-pl="' + esc(p.id) + '"><span class="row-main"><span class="row-title">' + esc(p.name) +
          '</span></span><span class="row-meta">' + p.bvids.length + ' 首</span></div>';
      });
      html += '</div>';
      box.innerHTML = html;
      el('catBack').onclick = function () { S.cat.step = 'home'; renderCat(); };
      var rows = box.querySelectorAll('.row[data-pl]');
      for (var j = 0; j < rows.length; j++) {
        rows[j].onclick = (function (pl) {
          return function () { startClassify(pl); };
        })(rows[j].dataset.pl);
      }
      return;
    }

    if (c.step === 'review') {
      var unc = c.rows.filter(function (r) { return r.lang === '未分类'; }).length;
      var pickOpts = LANGS.filter(function (l) { return l !== '未分类'; }).map(function (l) {
        return '<option>' + l + '</option>';
      }).join('');
      var t = '<div class="catbar"><span class="card-split-note">共 ' + c.rows.length + ' 首 · 未分类 ' + unc + ' 首</span>' +
        '<select class="select" id="bulkLang">' + pickOpts + '</select>' +
        '<button class="btn btn-primary" id="bulkGo"' + (unc ? '' : ' disabled') + '>未分类一键归类</button>' +
        '<span class="hint">改下拉立刻生效</span></div><div class="catlist">';
      c.rows.forEach(function (r) {
        var opts = LANGS.map(function (l) {
          return '<option' + (l === r.lang ? ' selected' : '') + '>' + l + '</option>';
        }).join('');
        t += '<div class="row' + (r.lang === '未分类' ? ' is-warn' : '') + '">' +
          '<span class="row-main"><span class="row-title">' + esc(r.title) + '</span>' +
          '<span class="row-sub">' + esc(r.author || '') + '</span></span>' +
          '<select class="select" data-b="' + esc(r.bvid) + '">' + opts + '</select></div>';
      });
      t += '</div>';
      box.innerHTML = t;
      var sels = box.querySelectorAll('select[data-b]');
      for (var q = 0; q < sels.length; q++) {
        sels[q].onchange = function () { setOneLang(this.dataset.b, this.value); };
      }
      el('bulkGo').onclick = function () {
        var lang = el('bulkLang').value;
        var items = c.rows.filter(function (r) { return r.lang === '未分类'; })
          .map(function (r) { return { bvid: r.bvid, lang: lang }; });
        if (!items.length) return;
        api('music_lang_set', { items: items }).then(function (d) {
          items.forEach(function (it) { S.lib.langs[it.bvid] = it.lang; });
          S.cat.rows.forEach(function (r) { if (r.lang === '未分类') r.lang = lang; });
          sortCatRows();
          toast('归类 ' + (d.n || items.length) + ' 首');
          renderCat();
        }).catch(function (e) { toast(e.message); });
      };
      return;
    }

    if (c.step === 'groups') {
      var gs2 = {};
      S.lib.songs.forEach(function (s) {
        var k = catOf(s.bvid);
        (gs2[k] = gs2[k] || []).push(s);
      });
      var order2 = LANGS.concat(Object.keys(gs2).filter(function (k) { return LANGS.indexOf(k) < 0; }));
      var list = '';
      order2.forEach(function (k) {
        var arr = gs2[k] || [];
        if (!arr.length) return;
        list += '<div class="card-split"><div><div class="card-split-title">' + esc(k) + '</div>' +
          '<div class="card-split-note">' + arr.length + ' 首</div></div>' +
          '<button class="btn" data-g="' + esc(k) + '">查看</button></div>';
      });
      box.innerHTML = '<div class="card-split"><div><div class="card-split-title">分类完成</div>' +
        '<div class="card-split-note">下面是每组的数量</div></div>' +
        '<button class="btn" id="catAgain">再分一次</button></div>' + list;
      el('catAgain').onclick = function () { S.cat.step = 'pick'; renderCat(); };
      var vb = box.querySelectorAll('[data-g]');
      for (var q = 0; q < vb.length; q++) {
        vb[q].onclick = (function (g) {
          return function () { showGroup(g); };
        })(vb[q].dataset.g);
      }
      return;
    }
  }

  function songsOf(plId) {
    if (!plId) return S.lib.songs.slice();
    var pl = S.lib.playlists.filter(function (p) { return p.id === plId; })[0];
    if (!pl) return [];
    var byId = {};
    S.lib.songs.forEach(function (s) { byId[s.bvid] = s; });
    return pl.bvids.map(function (b) { return byId[b]; }).filter(Boolean);
  }

  function sortCatRows() {
    var rank = function (l) { var i = LANGS.indexOf(l); return i < 0 ? 99 : i; };
    S.cat.rows.sort(function (a, b) {
      var ua = a.lang === '未分类' ? 0 : 1, ub = b.lang === '未分类' ? 0 : 1;
      if (ua !== ub) return ua - ub;
      var d = rank(a.lang) - rank(b.lang);
      if (d) return d;
      return String(a.title).localeCompare(String(b.title), 'zh');
    });
  }

  /// 选完歌单立刻按标题猜一遍；已经分过的绝不动。
  function startClassify(plId) {
    var list = songsOf(plId);
    var langs = S.lib.langs || {};
    var guesses = [];
    S.cat.plId = plId || '';
    S.cat.rows = list.map(function (s) {
      var cur = langs[s.bvid] || '';
      if (!cur) {
        var g = langSug(s.title);
        if (g) guesses.push({ bvid: s.bvid, lang: g });
      }
      return { bvid: s.bvid, title: s.title, author: s.author, lang: cur || '未分类' };
    });
    S.cat.step = 'review';
    sortCatRows();
    renderCat();
    if (!guesses.length) return;
    api('music_lang_set', { items: guesses }).then(function (d) {
      var m = {};
      guesses.forEach(function (it) { m[it.bvid] = it.lang; S.lib.langs[it.bvid] = it.lang; });
      S.cat.rows.forEach(function (r) { if (m[r.bvid]) r.lang = m[r.bvid]; });
      sortCatRows();
      renderCat();
      var left = S.cat.rows.filter(function (r) { return r.lang === '未分类'; }).length;
      toast('自动分了 ' + (d.n || guesses.length) + ' 首，还剩 ' + left + ' 首待定');
    }).catch(function (e) { toast(e.message); });
  }

  function setOneLang(bvid, lang) {
    var real = lang === '未分类' ? '' : lang;
    api('music_lang_set', { items: [{ bvid: bvid, lang: real }] }).then(function () {
      if (S.lib.langs) S.lib.langs[bvid] = real;
      S.cat.rows.forEach(function (r) { if (r.bvid === bvid) r.lang = lang; });
      sortCatRows();
      renderCat();
    }).catch(function (e) { toast(e.message); });
  }

  function showGroup(g) {
    var pl = el('list');
    var arr = S.lib.songs.filter(function (s) { return catOf(s.bvid) === g; });
    var html = '<div class="card-split"><div><div class="card-split-title">' + esc(g) + '</div>' +
      '<div class="card-split-note">' + arr.length + ' 首</div></div>' +
      '<button class="btn" id="grpBack">返回</button></div><div class="catlist">';
    arr.forEach(function (s) {
      html += '<div class="row"><span class="row-main"><span class="row-title">' + esc(s.title) + '</span>' +
        '<span class="row-sub">' + esc(s.author || '') + '</span></span></div>';
    });
    pl.innerHTML = html;
    el('grpBack').onclick = function () { renderCat(); };
  }

  // ---------------------------------------------------------------- 导入歌单（M-459：导入 → 读取 两页）
  /// 只有还停在导入页时才重画：后台那些异步回调不能把用户正在看的歌单顶掉。
  function shotPaint() { if (S.view === 'shot') renderShot(); }

  var SRC_NAME = { qq: 'QQ音乐', kugou: '酷狗', netease: '网易云', qishui: '汽水音乐' };

  /// 用户自己填的歌单名字；空着就按来源自动取（见 shotNameAuto）
  function shotNameTyped() { return String(S.shot.name || '').trim(); }

  /// M-459：读取页第一排那条进度（读取收藏夹、匹配 B 站都往这一个口写）
  function shotProg(n, t) {
    var st = S.shot;
    st.pn = Number(n) || 0;
    st.pt = Number(t) || 0;
    var box = el('shotProg');
    if (!box) return;
    var fill = box.querySelector('.sb i'), num = box.querySelector('.sn');
    var pct = st.pt > 0 ? Math.min(100, Math.round(st.pn / st.pt * 100)) : (st.pn ? 100 : 0);
    if (fill) fill.style.width = pct + '%';
    if (num) num.textContent = st.pt > 0 ? (st.pn + ' / ' + st.pt) : (st.pn ? st.pn + ' 首' : '');
  }

  function shotProgHtml() {
    var st = S.shot, n = st.pn || 0, t = st.pt || 0;
    var pct = t > 0 ? Math.min(100, Math.round(n / t * 100)) : (n ? 100 : 0);
    return '<span class="shotprog" id="shotProg"><span class="sb"><i style="width:' + pct + '%"></i></span>' +
      '<span class="sn">' + (t > 0 ? (n + ' / ' + t) : (n ? n + ' 首' : '')) + '</span></span>';
  }

  /// 读完了：进第二页（读取页），把行交出去接着匹配
  function shotToRead(src, rows, tag) {
    var st = S.shot;
    st.src = src;
    st.srcTag = tag || '';
    st.rows = rows || [];
    st.done = 0;
    st.running = false;
    st.tab = 'read';
    st.pn = st.rows.length;
    st.pt = st.rows.length;
    renderShot();
    if (st.rows.length) runMatch();
  }

  /// M-460：导入和读取不再是「第一页/第二页」，而是像浏览器标签一样平排着、随时能切。
  function renderShot() {
    var st = S.shot;
    if (st.tab !== 'read') st.tab = 'in';
    el('toolbar').hidden = true;
    el('thead').hidden = true;
    el('head').innerHTML = '<div class="hd"><div class="info"><div class="h1">导入歌单</div>' +
      '<div class="sub">选一种来源读进来，切到「读取」挑要的歌再建歌单</div></div></div>';
    if (st.tab === 'read') renderRead(); else renderIn();
  }

  /// M-461：两个标签放在标题下面并放大（原来挤在页头右边太小，用户说看不见）
  function impTabsHtml() {
    var st = S.shot;
    return '<div class="imp-tabs" role="tablist">' +
      '<button class="imp-tab' + (st.tab === 'in' ? ' is-on' : '') + '" data-imptab="in" role="tab">导入</button>' +
      '<button class="imp-tab' + (st.tab === 'read' ? ' is-on' : '') + '" data-imptab="read" role="tab">读取' +
      (st.rows.length ? '<span class="imp-tab-n">' + st.rows.length + '</span>' : '') + '</button></div>';
  }

  function bindImpTabs(box) {
    var tabs = box.querySelectorAll('[data-imptab]');
    for (var ti = 0; ti < tabs.length; ti++) {
      tabs[ti].onclick = function () {
        var s2 = S.shot, t = this.getAttribute('data-imptab');
        if (t === 'read' && !s2.rows.length && !s2.reading) { toast('先在「导入」里选一种来源读进来'); return; }
        s2.tab = t;
        renderShot();
      };
    }
  }

  /// M-461：一种来源一张有底色的卡片，免得四段输入框糊在一片白上
  function impCardHtml(title, note, body) {
    return '<div class="impcard"><div class="impcard-h"><div class="card-split-title">' + title + '</div>' +
      '<div class="card-split-note">' + note + '</div></div>' + body + '</div>';
  }

  /// ---------------- 「导入」这一页：选来源、读进来
  function renderIn() {
    var box = el('list'), st = S.shot;
    if (!st.fav) st.fav = {};
    var html = impTabsHtml() + '<div class="impcards">';
    // 歌单名字：单独一张卡，不填就自动取
    html += impCardHtml('歌单名字', '不填就按来源 + 时间自动取',
      '<div class="impfoot"><input class="input" type="text" id="shotName" value="' + esc(st.name || '') +
      '" placeholder="新建的歌单叫什么（可以不填）"></div>');
    // B 站收藏夹（M-460：用户定了只留「填地址 + 读取」，不再把账号里的收藏夹平铺出来）
    html += impCardHtml('B 站收藏夹导入', '贴收藏夹地址就行，自己的和公开的都能读，不用登录', favLinkHtml(st.fav));
    // 分享链接
    html += impCardHtml('分享链接导入', '网易云、QQ音乐、酷狗、汽水音乐；整段分享文案直接粘也行，都不用登录',
      '<div class="impfoot">' +
      '<input class="input" type="text" id="linkUrl" value="' + esc(st.linkUrl || '') +
      '" placeholder="https://music.163.com/playlist?id=… 或 https://qishui.douyin.com/s/…">' +
      '<button class="btn btn-primary" id="linkRead">读取</button></div>');
    // 截图
    html += impCardHtml('截图导入（不推荐）', '识别不一定准；能贴文字就别用截图',
      '<div class="impfoot"><button class="btn btn-primary" id="shotPick">选择图片读取</button></div>');
    // 文本
    html += impCardHtml('文本导入', '一行一首，写成「歌名 - 歌手」最准',
      '<div class="txtwrap"><textarea class="input" id="shotText" spellcheck="false" placeholder="海阔天空 - Beyond&#10;富士山下 - 陈奕迅">' +
      esc(st.text || '') + '</textarea></div>' +
      '<div class="impfoot"><button class="btn btn-primary" id="textRead">读取文字</button></div>');
    html += '</div>';
    box.innerHTML = html;
    bindImpTabs(box);

    if (el('shotName')) el('shotName').oninput = function () { st.name = this.value; };
    if (el('linkUrl')) el('linkUrl').oninput = function () { st.linkUrl = this.value; };
    if (el('shotText')) el('shotText').oninput = function () { st.text = this.value; };
    if (el('linkRead')) el('linkRead').onclick = readLink;
    if (el('textRead')) el('textRead').onclick = readText;
    if (el('shotPick')) el('shotPick').onclick = pickShot;
    if (el('favGo')) el('favGo').onclick = readFavLink;
    if (el('favUrl')) {
      el('favUrl').oninput = function () { if (st.fav) st.fav.url = this.value; };
      el('favUrl').onkeydown = function (ev) {
        if (ev.key === 'Enter') { ev.preventDefault(); readFavLink(); }
      };
    }
  }

  /// ---------------- 「读取」这一页：读取结果
  function renderRead() {
    var box = el('list'), st = S.shot;
    var nOn = st.rows.filter(function (r) { return r.on && (r.state === 'ok' || r.state === 'miss'); }).length;
    var nNf = st.rows.filter(function (r) { return r.state === 'miss'; }).length;
    // M-470：识别还没跑完时不许建单（以前能点，只把搜完的那几首加进去，剩下的被静默丢掉）
    var nPend = st.rows.filter(function (r) { return r.state !== 'ok' && r.state !== 'miss' && r.state !== 'skip'; }).length;
    if (!st.rows.length && !st.reading) {
      box.innerHTML = impTabsHtml() +
        '<div class="empty">还没读东西：切回「导入」选一种来源，读完的结果会出现在这里。</div>';
      bindImpTabs(box);
      return;
    }
    var goHtml;
    if (nPend) {
      goHtml = '<button class="btn btn-primary" id="shotGo" disabled>还有 ' + nPend + ' 首在搜…</button>';
    } else {
      goHtml = '<button class="btn btn-primary" id="shotGo"' + (nOn ? '' : ' disabled') + '>创建歌单' +
        (nOn ? '（' + nOn + ' 首）' : '') + '</button>';
    }
    var html = impTabsHtml() + '<div class="impbar top">' +
      '<span class="impbar-n">' + (st.srcTag ? esc(st.srcTag) + '：' : '') + (nPend
        ? '还在搜，剩下的 ' + nPend + ' 首出来就能建单'
        : (nOn
          ? '已勾选 ' + nOn + ' 首' + (nNf ? '（其中 ' + nNf + ' 首没搜到，进来标「未找到」）' : '')
          : '勾上要的几首，再建歌单')) + '</span>' +
      shotProgHtml() + goHtml + '</div>';
    html += shotRowsHtml();
    box.innerHTML = html;

    if (el('shotGo')) el('shotGo').onclick = commitShot;
    if (el('shotAgain')) el('shotAgain').onclick = function () { runMatch(true); };
    bindShotRows(box);
    bindImpTabs(box);
    shotProg(st.pn || 0, st.pt || 0);
  }

  /// M-460：不再有「返回」，切标签就回去了；这个函数只留给别处可能的重置口
  function shotBack() {
    var st = S.shot;
    st.running = false;
    st.tab = 'in';
    renderShot();
  }

  function shotRowsHtml() {
    var st = S.shot, html = '';
    if (!st.rows.length) return html;
    html += '<div class="card-split"><div><div class="card-split-title">识别结果</div>' +
      '<div class="card-split-note">' + st.done + ' / ' + st.rows.length + ' 首处理完 · 点「播放」直接放，勾上要的再建单</div></div>' +
      (st.src === 'fav' ? '' : '<button class="btn" id="shotAgain">重新匹配</button>') + '</div><div class="catlist imp">';
    st.rows.forEach(function (r, i) {
      var tag = r.state === 'ok' ? '<span class="chip ok">已找到</span>' :
        r.state === 'miss' ? '<span class="chip miss">未找到</span>' :
        r.state === 'skip' ? '<span class="chip miss">跳过</span>' :
        r.state === 'run' ? '<span class="chip run">搜索中…</span>' : '<span class="chip">等待</span>';
      var sub;
      if (r.state === 'ok') {
        var cov = imgUrl(r.mcover);
        sub = (cov ? '<img class="th sm" src="' + esc(cov) + '" loading="lazy">' : '<span class="th sm noimg"></span>') +
          '<span class="mt">' + esc(r.mtitle || '') + '</span>' +
          '<span class="mu">' + esc(r.mauthor || '') + '</span>' + viewsOf(r.mplay) +
          (r.mdur ? '<span class="cd">' + fmt(r.mdur) + '</span>' : '') +
          '<button class="btn is-sm" data-play="' + i + '">播放</button>' +
          '<button class="btn is-sm btn-ghost" data-open="' + i + '">原视频</button>';
      } else if (r.state === 'miss') {
        // M-441：没搜到的照样能勾（会进歌单占一行，标「未找到」，以后重新搜索换源）
        sub = '<span class="mt mut">' + (r.why === 'artist' ? '搜到同名的了，但歌手对不上，进来留个位子' : 'B 站没搜到，进来留个位子（标「未找到」）') + '</span>';
      } else if (r.state === 'skip') {
        sub = '<span class="mt mut">' + esc(r.note || '这个视频看不见，跳过') + '</span>';
      } else {
        sub = '<span class="mt mut">' + (r.state === 'run' ? '正在搜…' : '排队中') + '</span>';
      }
      var canPick = (r.state === 'ok' || r.state === 'miss');
      html += '<div class="row imp" data-row="' + i + '">' +
        '<label class="check"><input type="checkbox" data-i="' + i + '"' +
        (r.on ? ' checked' : '') + (canPick ? '' : ' disabled') + '></label>' +
        '<div class="ip"><div class="ip1"><span class="ot">' + esc(r.title) + '</span>' +
        (r.artist ? '<span class="oa">' + esc(r.artist) + '</span>' : '') + tag + '</div>' +
        '<div class="ip2">' + sub + '</div></div></div>';
    });
    html += '</div>';
    return html;
  }

  function bindShotRows(box) {
    var cks = box.querySelectorAll('input[type=checkbox]');
    for (var ci = 0; ci < cks.length; ci++) {
      cks[ci].onclick = function (ev) { ev.stopPropagation(); };
      cks[ci].onchange = function () {
        S.shot.rows[Number(this.dataset.i)].on = this.checked;
        renderRead();
      };
    }
    var plays = box.querySelectorAll('[data-play]');
    for (var pi = 0; pi < plays.length; pi++) {
      plays[pi].onclick = function (ev) { ev.stopPropagation(); previewRow(Number(this.dataset.play)); };
    }
    var opens = box.querySelectorAll('[data-open]');
    for (var oi = 0; oi < opens.length; oi++) {
      opens[oi].onclick = function (ev) { ev.stopPropagation(); openSourceVideo(S.shot.rows[Number(this.dataset.open)]); };
    }
    var rows = box.querySelectorAll('.row.imp');
    for (var ri = 0; ri < rows.length; ri++) {
      rows[ri].onclick = function () {
        var r2 = S.shot.rows[Number(this.dataset.row)];
        if (r2 && r2.bvid) previewRow(Number(this.dataset.row));
      };
    }
  }

  // ---------------------------------------------------------------- B 站收藏夹
  /// M-460：收藏夹这一格只剩「地址 + 读取」——用户定了不再把账号里的收藏夹平铺出来。

  /// 「贴公开收藏夹链接」那一行：不需要登录也能读
  function favLinkHtml(f) {
    return '<div class="impfoot end"><input class="input" id="favUrl" type="text" spellcheck="false" ' +
      'placeholder="公开收藏夹：https://space.bilibili.com/12345678/favlist?fid=1234567" value="' +
      esc(f.url || '') + '"><button class="btn" id="favGo">读取</button></div>';
  }

  /// 从收藏夹链接里抠 fid（和内核 favlink 那条规则一致：纯数字或 fid= 后面那串）
  function fidOfLink(s) {
    var t = String(s || '').trim();
    if (/^\d+$/.test(t)) return t;
    var m = t.match(/fid=(\d+)/);
    return m ? m[1] : '';
  }

  function readFavLink() {
    var inp = el('favUrl');
    var link = inp ? inp.value.trim() : ((S.shot.fav && S.shot.fav.url) || '');
    if (!link) { toast('先贴一条收藏夹链接'); return; }
    var fid = fidOfLink(link);
    if (!fid) {
      showResult('导入失败', '没认出链接里的 fid，示例：https://space.bilibili.com/xxx/favlist?fid=123456');
      return;
    }
    readFav(fid, '', 0);
  }

  /// 读一整份 B 站收藏夹（自己的或公开的都走这里）：只读到第二页列表为止，不建歌单。
  /// 一页 20 个，最多 40 页（与内核一致）；看不见的视频标「跳过」，不塞进歌单。
  function readFav(id, name, count) {
    var st = S.shot;
    if (st.reading) { toast('正在读上一份，等一下'); return; }
    st.reading = true;
    st.gen = (st.gen || 0) + 1;
    var gen = st.gen;
    st.folder = name || ('收藏夹 ' + id);
    st.favId = id;
    st.src = 'fav';
    st.srcTag = 'B 站收藏夹 · ' + st.folder;
    st.rows = [];
    st.done = 0;
    st.pn = 0;
    st.pt = count || 0;
    if (!shotNameTyped()) st.name = st.folder;
    st.tab = 'read';
    renderShot();
    jobStart('正在读《' + st.folder + '》');
    var rows = st.rows;
    function page(p) {
      return api('music_fav_items', { id: id, page: p }).then(function (d) {
        if ((st.gen || 0) !== gen) return;
        var items = (d && d.items) || [];
        for (var i = 0; i < items.length; i++) {
          var it = items[i];
          if (!it || !it.bvid) continue;
          rows.push({
            title: it.title || '', artist: it.author || '', state: 'ok', on: true,
            bvid: it.bvid, mtitle: it.title || '', mauthor: it.author || '',
            mcover: it.cover || '', mdur: it.duration || 0, mplay: it.play || 0
          });
        }
        var sk = (d && d.skipped) || [];
        for (var j = 0; j < sk.length; j++) {
          rows.push({
            title: sk[j].title || '（没名字的视频）', artist: '', state: 'skip', on: false,
            bvid: '', note: sk[j].why || '视频看不见，跳过'
          });
        }
        st.done = rows.length;
        st.pn = rows.length;
        st.pt = Math.max(st.pt || 0, rows.length);
        shotProg(st.pn, st.pt);
        jobSet(st.pn, st.pt);
        shotPaint();
        if (d && d.hasMore && p < 40) return page(p + 1);
      });
    }
    return page(1).then(function () {
      if ((st.gen || 0) !== gen) return;
      st.reading = false;
      jobDone('读到 ' + st.rows.length + ' 首');
      shotProg(st.rows.length, st.rows.length);
      renderShot();
      if (!st.rows.length) {
        st.tab = 'in';
        renderShot();
        showResult('导入失败', '《' + st.folder + '》里没有能读的视频，换一个收藏夹试试。');
      }
    }).catch(function (e) {
      st.reading = false;
      if ((st.gen || 0) !== gen) return;
      st.tab = 'in';
      renderShot();
      jobDone('没读出来');
      showResult('导入失败', (e && e.message) || '收藏夹没读出来');
    });
  }

  /// 分享链接：只读到列表为止，建单交给第二页
  function readLink() {
    var st = S.shot, inp = el('linkUrl');
    var url = inp ? inp.value.trim() : (st.linkUrl || '');
    if (!url) { toast('先贴一条歌单链接'); return; }
    st.linkUrl = url;
    st.gen = (st.gen || 0) + 1;
    var gen = st.gen;
    jobStart('正在读这个歌单');
    toast('正在读这个歌单…');
    api('music_link_entries', { url: url }).then(function (d) {
      if ((S.shot.gen || 0) !== gen) return;
      var items = (d && d.items) || [];
      jobDone('读到 ' + items.length + ' 首');
      if (!items.length) {
        showResult('导入失败', '这个歌单里没读到歌，检查一下是不是歌单地址（不是单曲）。');
        return;
      }
      shotToRead('link', items.map(function (it) {
        return { title: it.title, artist: it.artist, state: 'wait', on: false, bvid: '' };
      }), (d.name ? d.name : '分享链接') + '（' + (SRC_NAME[d.source] || '外站') + '）');
    }).catch(function (e) { jobDone('没读出来'); toast(e.message); });
  }

  /// 粘贴文字：只读到列表为止，建单交给第二页
  function readText() {
    var st = S.shot, t = el('shotText');
    var text = t ? t.value : (st.text || '');
    if (!text.trim()) { toast('先粘点文字'); return; }
    st.text = text;
    st.gen = (st.gen || 0) + 1;
    var gen = st.gen;
    jobStart('正在解析文字');
    api('music_text_entries', { text: text }).then(function (d) {
      if ((S.shot.gen || 0) !== gen) return;
      var items = (d && d.items) || [];
      jobDone('认出 ' + items.length + ' 首');
      if (!items.length) {
        showResult('导入失败', '这段文字里没认出歌，检查一下是不是「歌名 - 歌手」一行一首。');
        return;
      }
      shotToRead('text', items.map(function (it) {
        return { title: it.title, artist: it.artist, state: 'wait', on: false, bvid: '' };
      }), '粘贴的文字');
    }).catch(function (e) { jobDone('没读出来'); toast(e.message); });
  }

  /// M-462：截图 OCR 出来的垃圾词（纯符号、同一字符重复、乱刷的）不进读取列表
  function shotJunk(s) {
    var t = String(s || "").trim();
    if (!t) return true;
    var chars = t.replace(/\s+/g, "").split("");
    var ok = chars.filter(function (c) { return /[\u4e00-\u9fffA-Za-z0-9]/.test(c); });
    if (ok.length < 2) return true;
    if (ok.length / chars.length < 0.6) return true;
    var uniq = {};
    ok.forEach(function (c) { uniq[c] = 1; });
    var n = Object.keys(uniq).length;
    if (n === 1) return true;
    if (n <= 2 && ok.length >= 6) return true;
    return false;
  }

  function pickShot() {
    api('music_shot_pick_multi').then(function (d) {
      if (!d || !d.ok) return;
      var paths = (d.paths && d.paths.length) ? d.paths : (d.path ? [d.path] : []);
      if (!paths.length) return;
      toast('正在识别 ' + paths.length + ' 张图…');
      var rows = [], i = 0;
      function normKey(s) { return String(s || '').replace(/\s+/g, '').toLowerCase(); }
      function next() {
        if (i >= paths.length) {
          if (!rows.length) { showResult('导入失败', '这些图里没认出文字，换一张清楚点的截图再试。'); return; }
          shotToRead('shot', rows, '截图');
          return;
        }
        var p = paths[i]; i++;
        return api('music_ocr_shot', { path: p }).then(function (r) {
          (r.items || []).forEach(function (it) {
            var key = normKey(it.title);
            if (!key || shotJunk(it.title)) return;
            var dup = rows.some(function (x) {
              var k2 = normKey(x.title);
              if (!k2) return false;
              if (k2 === key) return true;
              if (key.length >= 4 && k2.indexOf(key) >= 0) return true;
              if (k2.length >= 4 && key.indexOf(k2) >= 0) return true;
              return false;
            });
            if (!dup) rows.push({ title: it.title, artist: it.artist, state: 'wait', on: false, bvid: '' });
          });
        }).catch(function () { }).then(next);
      }
      next();
    }).catch(function (e) { toast(e.message); });
  }

  /// 一首一首去搜，边搜边把状态画出来。一轮完了把「没找到」的再补搜一次——多半是被风控挡了。
  function runMatch(reset) {
    var st = S.shot;
    if (!st.rows.length) { toast('先读进来一份再匹配'); return; }
    if (st.running) return;
    if (reset) {
      st.rows.forEach(function (r) {
        if (r.state === 'ok' || r.state === 'skip') return;
        r.state = 'wait'; r.bvid = ''; r.on = false; r.why = ''; r.retried = false;
      });
      st.done = 0;
      st.round = 0;
      shotPaint();
    }
    st.running = true;
    if (!st.round) st.round = 0;
    var gen = st.gen || 0;
    var queue = [], at = 0;

    function settle() {
      st.done = st.rows.filter(function (r) { return r.state === 'ok' || r.state === 'miss' || r.state === 'skip'; }).length;
      shotProg(st.done, st.rows.length);
    }
    function finish() {
      st.running = false;
      // M-459 返工：这句的数和列表里每行的标签必须是同一份事实——按行状态数，
      // 「未找到」算没搜到、看不见的算跳过、还没轮到的算没搜完，绝不把没找到说成找到。
      var ok = 0, miss = 0, skip = 0, left = 0;
      st.rows.forEach(function (r) {
        if (r.state === 'ok') ok++;
        else if (r.state === 'skip') skip++;
        else if (r.state === 'miss') miss++;
        else left++;
      });
      shotProg(st.rows.length, st.rows.length);
      shotPaint();
      var parts = [ok + ' 首找到'];
      if (miss) parts.push(miss + ' 首没搜到');
      if (skip) parts.push(skip + ' 首看不见跳过');
      if (left) parts.push(left + ' 首没搜完');
      toast('匹配完了：' + parts.join('，'));
    }
    function nextPass() {
      var miss = [];
      st.rows.forEach(function (r, i) { if (r.state !== 'ok' && r.state !== 'skip' && !r.retried) miss.push(i); });
      if (!miss.length) { finish(); return; }
      miss.forEach(function (i) { st.rows[i].retried = true; st.rows[i].state = 'wait'; });
      queue = miss;
      at = 0;
      shotPaint();
      setTimeout(step, 900);
    }
    function step() {
      if ((st.gen || 0) !== gen) return;
      if (at >= queue.length) { nextPass(); return; }
      var r = st.rows[queue[at]];
      if (!r || r.state === 'ok' || r.state === 'skip') { at++; return step(); }
      r.state = 'run';
      shotPaint();
      api('music_match', { title: r.title, artist: r.artist }).then(function (d) {
        if ((st.gen || 0) !== gen) return;
        if (d && d.found) {
          r.state = 'ok'; r.bvid = d.item.bvid; r.on = true; r.why = '';
          r.mtitle = d.item.title; r.mauthor = d.item.author;
          r.mcover = d.item.cover || ''; r.mdur = d.item.duration || 0; r.mplay = d.item.play || 0;
        } else {
          // M-441：没搜到的也留一行，建单时用占位 id 进歌单，界面上标「未找到」
          r.state = 'miss'; r.on = true; r.why = (d && d.reason) || '';
        }
      }).catch(function () {
        if ((st.gen || 0) !== gen) return;
        r.state = 'miss'; r.on = true; r.why = '';
      })
        .then(function () {
          if ((st.gen || 0) !== gen) return;
          // 一首一首来，每首间隔一点点，别让 B 站把整轮当刷接口。
          setTimeout(function () { at++; settle(); shotPaint(); step(); }, 160);
        });
    }
    queue = [];
    st.rows.forEach(function (r, i) { if (r.state !== 'ok' && r.state !== 'skip') queue.push(i); });
    settle();
    step();
  }

  /// M-430：导入列表里点一行＝直接把这首放进队列播放（以前是另开一路 <audio> 试听）。
  function previewRow(i, redl) {
    var st = S.shot, r = st.rows[i];
    if (!r || !r.bvid) return;
    tmpPlay({
      bvid: r.bvid, title: r.mtitle || r.title || '', author: r.mauthor || r.artist || '',
      cover: r.mcover || '', duration: r.mdur || 0
    }, 'imp-pick');
  }


  /// 建单名字：用户填了就用他的，没填按来源自动取（M-432 / M-459）
  function shotNameAuto() {
    var st = S.shot, src = '导入 ';
    if (st.src === 'fav') {
      src = (st.folder || '收藏夹') + ' ';
    } else if (st.src === 'text') {
      src = '粘贴文字导入 ';
    } else if (st.src === 'shot') {
      src = '截图导入 ';
    } else {
      var u = String(st.linkUrl || '');
      if (u) {
        if (u.indexOf('163.com') >= 0) src = '网易云';
        else if (u.indexOf('qq.com') >= 0) src = 'QQ音乐';
        else if (u.indexOf('kugou') >= 0) src = '酷狗';
        else if (u.indexOf('qishui') >= 0 || u.indexOf('douyin') >= 0) src = '汽水音乐';
        else if (u.indexOf('bilibili') >= 0) src = 'B 站';
        else src = '分享链接';
        src += '导入 ';
      } else {
        src = '导入 ';
      }
    }
    var d = new Date();
    function p2(n) { return (n < 10 ? '0' : '') + n; }
    return src + d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes());
  }
  /// M-441：没搜到的歌在歌单里占一行，用 `nf:` 开头的占位 id（不是真 BV 号）。
  /// 同一次导入里名字+歌手一样就给同一个 id（重复名字不会堆成两行），凭原文字面稳定。
  function nfId(title, artist) {
    var s = String(title || '').trim() + '|' + String(artist || '').trim();
    var h = 5381;
    for (var i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
    return 'nf:' + h.toString(16) + s.length.toString(16);
  }

  /// M-470：按钮在「还有行没搜完」时是灰的；万一从别的路径调到建单，也先把话说清楚再建。
  function commitShot() {
    var st = S.shot;
    if (st.building) return;
    var nPend = st.rows.filter(function (r) { return r.state !== 'ok' && r.state !== 'miss' && r.state !== 'skip'; }).length;
    if (!nPend || !window.DSHDialog) { commitShotNow(); return; }
    window.DSHDialog.show({
      title: '还有 ' + nPend + ' 首没搜完',
      text: '现在建单只会加上已经搜完的那些，剩下 ' + nPend + ' 首会被漏掉。要照样建吗？',
      ok: '照样建单',
      cancel: '等搜完'
    }).then(function (yes) { if (yes) commitShotNow(); });
  }

  function commitShotNow() {
    var st = S.shot;
    if (st.building) return;
    var aliasOf = {};
    var singerOf = {};
    var nfN = 0;
    st.rows.forEach(function (r) {
      if (r.on && r.bvid) {
        var a = (r.title || '').trim();
        var v = (r.mtitle || '').trim();
        // M-142：真歌名和歌手分开存（不再拼成「真名 · 视频标题」），原视频标题留在 song.title
        aliasOf[r.bvid] = a || v;
        singerOf[r.bvid] = (r.artist || '').trim();
        return;
      }
      // M-441：没搜到的也进歌单（占位 id + 原名），以后靠「重新搜索」换源
      if (r.on && r.state === 'miss') {
        var k = nfId(r.title, r.artist);
        if (aliasOf[k] === undefined) nfN++;
        aliasOf[k] = (r.title || '').trim() || '未命名的歌';
        singerOf[k] = (r.artist || '').trim();
      }
    });
    var all = [];
    Object.keys(aliasOf).forEach(function (b) { if (all.indexOf(b) < 0) all.push(b); });
    if (!all.length) { showResult('导入失败', '没有勾上能加的歌，先勾几首再点「创建歌单」。'); return; }
    // M-469：单首添加是「插到歌单最前」（M-441 之后的口径，不许动），
    // 所以要按识别结果倒着加，加完歌单从上到下才跟识别结果一行一行对得上（含「未找到」的占位行）。
    var seq = all.slice().reverse();
    // M-459：名字先看用户填的，没填才按来源 + 时间自动取
    var name = shotNameTyped() || shotNameAuto();
    st.name = name;
    st.building = true;
    var btn = el('shotGo');
    if (btn) { btn.disabled = true; btn.textContent = '正在建歌单…'; }
    api('music_pl_create', { name: name }).then(function (d) {
      var id = d.id;
      var n = 0, okN = 0, failN = 0;
      // 歌单先出来：左栏出现空歌单，右边直接打开它，然后一首首往里填
      return loadLib().then(function () {
        setView('pl', id);
        jobStart('正在往《' + name + '》里加歌');
        jobSet(0, seq.length);
        return step();
      });

      function step() {
        if (n >= seq.length) return end();
        var b = seq[n];
        return api('music_pl_add', { id: id, bvid: b, alias: aliasOf[b] || '', singer: singerOf[b] || '' })
          .then(function () { okN++; }, function () { failN++; })
          .then(function () {
            n++;
            jobSet(n, seq.length);
            // 每 4 首刷一次，歌一条条长出来；顺手把左栏的数字也跟着变
            if (n % 4 === 0 || n >= seq.length) return loadLib().then(step);
            return step();
          });
      }

      function end() {
        return loadLib().then(function () {
          setView('pl', id);
          st.building = false;
          var nf = nfN ? '，' + nfN + ' 首没搜到（标了「未找到」）' : '';
          var msg = '加好了：' + okN + ' 首' + nf + (failN ? '，' + failN + ' 首没加上' : '');
          jobDone(msg);
          showResult('导入完成', '《' + name + '》建好了：成功 ' + okN + ' 首' + nf +
            (failN ? ' · 没加上 ' + failN + ' 首' : ''));
        });
      }
    }).catch(function (e) {
      st.building = false;
      if (btn && document.body.contains(btn)) {
        btn.disabled = false; btn.textContent = '创建歌单';
      }
      if (el('job')) el('job').hidden = true;
      showResult('导入失败', (e && e.message) || '歌单没建起来，稍后再试。');
    });
  }

  // ================================================================ 首页：B 站热歌榜
  var RANK_TYPE = 1;

  function fmtHeat(n) {
    n = Number(n) || 0;
    if (n >= 10000) return (n / 10000).toFixed(1).replace(/\.0$/, '') + ' 万';
    return String(n);
  }

  function rankLabel(p) {
    if (!p) return '';
    var d = new Date((Number(p.time) || 0) * 1000);
    var md = (d.getMonth() + 1) + '月' + d.getDate() + '日';
    return (p.period ? '第 ' + p.period + ' 期 · ' : '') + md;
  }

  function loadRank(periodId) {
    var r = S.rank;
    if (r.loading) return Promise.resolve();
    r.loading = true;
    return api('music_rank_periods', { listType: RANK_TYPE }).then(function (d) {
      r.periods = d.list || [];
      var pick = null;
      if (periodId) {
        r.periods.forEach(function (p) { if (String(p.id) === String(periodId)) pick = p; });
      }
      if (!pick) pick = r.periods[0];
      if (!pick) throw new Error('榜单是空的');
      r.id = pick.id;
      r.label = rankLabel(pick);
      return api('music_rank_list', { listId: pick.id });
    }).then(function (d) {
      r.list = d.items || [];
      r.err = '';
      r.loading = false;
      if (S.view === 'pick') renderTable();
    }).catch(function (e) {
      r.err = e.message || '榜单拿不到';
      r.loading = false;
      if (S.view === 'pick') renderTable();
    });
  }

  /// 期数列表是「最新在前」：上一期 = 更早 = 下标 +1，下一期 = 更新 = 下标 -1
  function rankIndex() {
    var r = S.rank;
    for (var k = 0; k < r.periods.length; k++) {
      if (String(r.periods[k].id) === String(r.id)) return k;
    }
    return -1;
  }
  function rankNav() {
    var r = S.rank, i = rankIndex(), n = r.periods.length;
    var noOlder = i >= 0 && i >= n - 1;
    var noNewer = i === 0;
    return '<div class="rknav">' +
      '<button class="btn" id="rkPrev" title="更早一期"' + (noOlder ? ' disabled' : '') + '>上一期</button>' +
      '<button class="btn" id="rkNext" title="更新一期"' + (noNewer ? ' disabled' : '') + '>下一期</button>' +
      '</div>';
  }

  function rankStep(delta) {
    var r = S.rank, i = rankIndex();
    if (i < 0) { loadRank(); return; }
    var n = i + delta;
    if (n < 0) { toast('已经是最新一期了'); return; }        // 往更新走，到头了
    if (n >= r.periods.length) { toast('没有更早的期了'); return; }  // 往更早走，到头了
    loadRank(r.periods[n].id);
  }

  function rankSongs() {
    return S.rank.list.filter(function (x) { return x.bvid; }).map(function (x) {
      return {
        bvid: x.bvid, title: x.title, alias: x.title,
        author: x.up || x.singer, cover: x.cover, duration: x.duration
      };
    });
  }

  function playRank(i) {
    var items = rankSongs();
    if (!items.length) return;
    S.items = items;
    cutSong(Math.min(i, items.length - 1), { why: 'rank' });
  }

  /// 榜单里有些条目没有代表作视频（bvid 空），所以按 bvid 找，别按下标硬对
  function playRankBy(bvid, i) {
    var items = rankSongs();
    if (!items.length) return;
    var k = -1;
    if (bvid) {
      for (var j = 0; j < items.length; j++) if (items[j].bvid === bvid) { k = j; break; }
    }
    S.items = items;
    cutSong(k >= 0 ? k : Math.min(i, items.length - 1), { why: 'rank' });
  }

  function rankBlock() {
    var r = S.rank;
    var h = '<div class="rkbar"><div><div class="card-split-title">B 站热歌榜</div>' +
      '<div class="card-split-note">' + esc(r.err ? r.err : (r.label || '正在读…')) + '</div></div>' +
      rankNav() + '</div>';
    if (!r.list.length) return h;
    r.list.forEach(function (it, i) { h += rankRow(it, i); });
    return h + '<div class="sepline">我的歌曲</div>';
  }

  // ================================================================ 分类：语言 / 曲风（两条独立的线）
  var STYLES = ['流行', '摇滚', '电子', '古风', '说唱', '民谣', '爵士', '古典', '纯音乐', 'ACG', '未分类'];

  // B 站标签 → 语种（标签是小写化后做包含匹配）
  var TAG_LANG = {
    '粤语': '粤语', '粵語': '粤语', '广东话': '粤语', 'cantonese': '粤语',
    '国语': '普通话', '國語': '普通话', '普通话': '普通话', '华语': '普通话', 'mandarin': '普通话',
    '日语': '日语', '日文': '日语', 'j-pop': '日语', 'jpop': '日语', 'japanese': '日语',
    '英文': '英文', '英语': '英文', 'english': '英文', '欧美': '英文',
    '韩语': '韩语', 'k-pop': '韩语', 'kpop': '韩语', 'korean': '韩语',
    '纯音乐': '纯音乐', '纯享': '纯音乐', '轻音乐': '纯音乐', '器乐': '纯音乐',
    '钢琴曲': '纯音乐', '伴奏': '纯音乐', 'instrumental': '纯音乐'
  };

  // B 站标签 → 曲风
  var TAG_STYLE = {
    '摇滚': '摇滚', 'rock': '摇滚', '金属': '摇滚', 'metal': '摇滚', '朋克': '摇滚', 'punk': '摇滚',
    '电子': '电子', '电音': '电子', 'edm': '电子', 'remix': '电子', 'dj': '电子', 'house': '电子', 'techno': '电子',
    '古风': '古风', '国风': '古风', '戏腔': '古风', '中国风': '古风', '仙侠': '古风',
    '说唱': '说唱', 'rap': '说唱', 'hip-hop': '说唱', 'hiphop': '说唱', '嘻哈': '说唱',
    '民谣': '民谣', 'folk': '民谣',
    '爵士': '爵士', 'jazz': '爵士',
    '古典': '古典', '交响': '古典', '管弦': '古典', 'classical': '古典',
    'acg': 'ACG', '二次元': 'ACG', '动漫': 'ACG', 'vocaloid': 'ACG', '初音': 'ACG', '洛天依': 'ACG',
    '流行': '流行', 'pop': '流行', '情歌': '流行'
  };

  // ---------------------------------------------------------------- 语种规则
  //
  // B 站标签大多没有，词典噪声又大，所以语种主要靠「标题 + 歌手」推：
  // 先把标题里明写的语种认出来，再按文字（假名/谚文）、纯音乐标记、
  // 歌手、作品名、文字面各自加分，谁分高算谁。基准 135 首自测 129 对。

  var LANG_YUE_ART = ['beyond', '黄家驹', '黃家駒', '陈奕迅', '陳奕迅', '谭咏麟', '譚詠麟',
    '林子祥', '黄霑', '黃霑', '黄凯芹', '许冠杰', '許冠傑', '梅艳芳', '梅艷芳', '张国荣', '張國榮',
    '李克勤', '张学友', '張學友', '刘德华', '劉德華', '郭富城', '黎明', '王杰', '王傑',
    '杨千嬅', '楊千嬅', '陈慧娴', '陳慧嫻', 'twins', '卫兰', '衛蘭', '郑秀文', '鄭秀文',
    '谢安琪', '謝安琪', '古巨基', '张敬轩', '張敬軒', '梁咏琪', '梁詠琪', '周柏豪',
    '肥妈', '肥媽', '梁兆基', '林帆', '叶倩文', '葉蒨文', '关淑怡', '關淑怡', '陈百强',
    '罗文', '羅文', '甄妮', '徐小凤', '徐小鳳', '郑少秋', '鄭少秋', '汪明荃', '雷颂德', '吕方', '呂方'];
  var LANG_CN_ART = ['周杰伦', '周杰倫', '五月天', '张杰', '張傑', '张韶涵', '張韶涵', '毛不易',
    '汪苏泷', '汪蘇瀧', '凤凰传奇', '鳳凰傳奇', '王心凌', '杨宗纬', '楊宗緯', '张震岳', '張震嶽',
    '杨培安', '告五人', '华晨宇', '華晨宇', '张蔷', '張薔', '新裤子', '江语晨', '张信哲', '張信哲',
    '李佳航', '佟大为', '邓超', '黄晓明', '沈腾', '尹正', '黄景瑜', '魏翔', '李汶凡', '刘中秋',
    '张志林', '葛亮', '陶文文', '六耳', '吴俊佑', '圈9', '马頔', '李荣浩', '薛之谦', '陈粒',
    '赵雷', '朴树', '许巍', '孙燕姿', '林俊杰', '王力宏', '陶喆', '周深', '张碧晨', '邓紫棋',
    '鄧紫棋', 'g.e.m', '毛亮', '杨树', '不是花火呀', '暴躁的兔子', '国风堂', '哦漏', '满汉',
    '裂天', '小魂', '宝石gem', '王宇宙leto', '李宇春', '张靓颖', '韩红', '刘欢', '孙楠',
    '腾格尔', '乌兰图雅', 'tank', '余佳运', '龚琳娜', '杨丞琳', '王赫野', '吉克隽逸', '阿肆', '筷子兄弟'];
  // 器乐演奏者不要放进歌手表（pachelbel / richard clayderman / yiruma 等已剔除）
  var LANG_JP_ART = ['米津玄师', '米津玄師', 'radwimps', 'jam project', 'jamproject', '八爷', 'ado',
    '宇多田', 'aimer', 'lisa', '大黒摩季', '大黑摩季', '和田光司', '高橋洋子', '高桥洋子',
    '水树奈奈', '水樹奈々', 'yoasobi', 'yorushika', 'reol', '初音', 'kohana', 'reona',
    'acane', 'yama', 'chelmico', 'きゃりーぱみゅぱみゅ', '滨崎步', '安室奈美恵',
    '中島美嘉', '平井堅', '久石让', '久石讓', '梶浦由記', '澤野弘之', '菅野よう子',
    '神山羊', 'なとり', 'majiko'];
  var LANG_EN_ART = ['taylor swift', '霉霉', 'anamanaguchi', 'huntr', 'the weeknd',
    'imagine dragons', 'queen', 'shakira', 'kda', 'sia', 'ed sheeran', 'coldplay',
    'maroon 5', 'billie eilish', 'dua lipa', 'adele', 'bruno mars', 'rihanna',
    'beyonce', 'eminem', 'post malone', 'avicii', 'alan walker', 'marshmello', 'pink',
    'katy perry', 'linkin park', 'green day', 'nirvana', 'beatles', 'michael jackson',
    'lady gaga', 'charlie puth', 'troye sivan', 'halsey', 'kirax', 'oliver tree', 'sasha sloan'];
  var LANG_KR_ART = ['bts', 'blackpink', 'twice', 'bigbang', 'exo', 'seventeen', 'stray kids',
    'newjeans', 'psy', 'girls generation', '少女时代', 'super junior', 'nct', 'aespa',
    'itzy', 'ive', 'red velvet', 'gidle'];
  // 日本动漫/影视/游戏作品名（陈情令、多可比不是日系，别放进来）
  var LANG_JP_WORKS = ['火影', 'naruto', '奥特曼', 'ウルトラマン', '欧布', '捷德', '泽塔', '银河奥特曼',
    '宝可梦', '寶可夢', 'pokemon', '你的名字', '君の名は', '辉夜', '輝夜', '恶魔人',
    'devilman', '一拳超人', 'ワンパンマン', '进击的巨人', '進撃の巨人', 'overlord',
    'megalo box', 'メガロボックス', '超时空辉夜姬', '自恋刑警', '洛克人', 'rockman',
    '千本樱', '千本桜', '鬼灭', '鬼滅', '咒术回战', '呪術廻戦', '间谍过家家', 'eva',
    '新世纪福音战士', '高达', 'ガンダム', '海贼王', 'ワンピース', '名侦探柯南', 'コナン',
    '犬夜叉', '灌篮高手', 'スラムダンク', '龙珠', 'ドラゴンボール', '圣斗士', '美少女战士',
    'セーラームーン', '夏目友人帐', '未闻花名', 'あの花', '四月是你的谎言', '刀剑神域',
    'ソードアート', '命运石之门', 're:zero', '紫罗兰永恒花园', '轻音少女', 'けいおん',
    '白色相簿', 'clannad', '宫崎骏', 'ジブリ'];
  var LANG_EN_WORKS = ['飞哥与小佛', 'phineas', '加勒比海盗', 'pirates of the caribbean', '世界杯',
    '英雄联盟', 'league of legends', '守望先锋', 'overwatch', '迪士尼', 'disney',
    '漫威', 'marvel', '哈利波特', 'harry potter', '辛普森', '海绵宝宝'];
  var LANG_PURE_STRONG = ['纯音乐', '純音樂', '轻音乐', '輕音樂', '器乐', '器樂', 'instrumental',
    'offvocal', 'off vocal', 'カラオケ', '卡拉ok', 'bgm', '无歌词', '無歌詞',
    '演奏', '合奏', '四手连弹', '四手聯彈', '纯享音乐', '伴奏'];
  var LANG_PURE_WEAK = ['配乐', '配樂', '钢琴', '鋼琴', 'piano', '古筝', '古箏', '古琴', '竹笛', '笛子',
    '唢呐', '嗩吶', '二胡', '琵琶', '大提琴', '小提琴', 'violin', 'cello', '卡农',
    'canon', '练习曲', '練習曲', '助眠', '白噪音', '三弦琴', '指弹', '交响', '音乐盒'];
  var LANG_VOCAL = ['演唱', '演唱会', '现场', 'live', 'mv', '大合唱', '翻唱', 'cover', '唱', '歌',
    'ost', '主题曲', '片尾曲', '片头曲', '插曲', 'ed', 'op', 'vocal', '歌词', '歌詞',
    '人声', '女声', '男声'];

  function langNorm(s) {
    var v = String(s || '');
    try { v = v.normalize('NFKC'); } catch (e) {}
    return v.toLowerCase().replace(/\u2215/g, '/');
  }
  function langSqueeze(s) { return String(s || '').replace(/[\s\u3000]+/g, ''); }
  /// 中文词按去空格包含算；纯英文数字词按词边界算（免得 pin 命中 pink）
  function langHasKw(text, kw) {
    if (/^[a-z0-9 .&!\/]+$/.test(kw) && kw.indexOf(' ') < 0) {
      var re = new RegExp('(?:^|[^a-z0-9])' + kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![a-z0-9])');
      return re.test(text);
    }
    return langSqueeze(text).indexOf(langSqueeze(kw)) >= 0;
  }
  function langLatinPhrase(t) {
    if (/(?:^|[^a-z])[a-z]{3,}(?: [a-z]{2,}){1,}(?![a-z])/.test(t)) return true;
    return (t.match(/[a-z]{3,}/g) || []).length >= 4;
  }
  function langAny(text, arr) {
    for (var i = 0; i < arr.length; i++) if (langHasKw(text, arr[i])) return true;
    return false;
  }

  /// 猜语种：返回 粤语/普通话/日语/英文/韩语/纯音乐，猜不出返回空串
  function langClassify(title, author) {
    var t = langNorm(title), ta = t + ' ' + langNorm(author);
    var yue = /粤语|粵語|广东话|廣東話/.test(t);
    var guo = /国语|國語|普通话|普通話|华语|華語|mandarin/.test(t);
    if (yue && guo) return '普通话';
    if (yue) return '粤语';
    if (guo) return '普通话';
    if (/日语|日文|日本語|japanese/.test(t)) return '日语';
    if (/韩语|韓語|韩文|korean/.test(t)) return '韩语';
    if (/英文|英语|英語|english/.test(t)) return '英文';

    var sc = {}, PRIO = { '粤语': 0, '普通话': 1, '英文': 2, '日语': 3, '韩语': 4, '纯音乐': 5 };
    var add = function (k, w) { sc[k] = (sc[k] || 0) + w; };

    if (/[\uac00-\ud7af\u1100-\u11ff]/.test(t)) add('韩语', 90);
    var kana = t.match(/[\u3040-\u309f\u30a0-\u30ff]/g) || [];
    if (kana.length >= 2 || (kana.length === 1 && kana[0] !== 'の')) add('日语', 90);

    if (langAny(t, LANG_PURE_STRONG)) add('纯音乐', 58);
    else if (langAny(t, LANG_PURE_WEAK)) add('纯音乐', langAny(t, LANG_VOCAL) ? 8 : 58);

    var pairs = [['粤语', LANG_YUE_ART], ['日语', LANG_JP_ART], ['英文', LANG_EN_ART],
      ['韩语', LANG_KR_ART], ['普通话', LANG_CN_ART]];
    pairs.forEach(function (p) { if (langAny(ta, p[1])) add(p[0], 68); });
    if (langAny(t, LANG_JP_WORKS)) add('日语', 50);
    if (langAny(t, LANG_EN_WORKS)) add('英文', 50);
    if (/韩国|韓國|korea/.test(t)) add('韩语', 70);

    var cjk = /[\u4e00-\u9fff]/.test(t), lat = /[a-z]/.test(t);
    if (cjk) add('普通话', 12);
    else if (lat) add('英文', 34);
    if (cjk && langLatinPhrase(t)) add('英文', 34);

    var best = '', bestN = -1;
    for (var k in sc) {
      if (!sc.hasOwnProperty(k)) continue;
      if (sc[k] > bestN || (sc[k] === bestN && PRIO[k] < PRIO[best])) { best = k; bestN = sc[k]; }
    }
    return best;
  }

  var LANG_RULE_KEY = 'dali:music-langrule';
  /// 老版本存的语种一大半是错的（词典噪声），规则升级后整体重算一次，只跑一次
  function langMigrate() {
    if (S.langMigrated) return;
    S.langMigrated = true;
    var ver = '';
    try { ver = localStorage.getItem(LANG_RULE_KEY) || ''; } catch (e) {}
    if (ver === '3') return;
    if (!S.lib || !S.lib.songs || !S.lib.songs.length) return;
    if (!S.lib.langs) S.lib.langs = {};
    var items = [];
    S.lib.songs.forEach(function (s) {
      var got = langClassify(s.alias || s.title, s.author);
      var raw = S.lib.langs[s.bvid] || '';
      var cur = LANGS.indexOf(raw) >= 0 ? raw : '';
      if (got) { if (got !== cur) items.push({ bvid: s.bvid, val: got }); }
      else if (raw) items.push({ bvid: s.bvid, val: '未分类' });
    });
    var mark = function () { try { localStorage.setItem(LANG_RULE_KEY, '3'); } catch (e) {} };
    if (!items.length) { mark(); return; }
    saveVals('lang', items).then(function () {
      items.forEach(function (it) { setMap('lang', it.bvid, it.val); });
      mark();
      if (S.view === 'cat') renderCat();
      toast('语种按新规则重算了 ' + items.length + ' 首');
    }).catch(function () {});
  }

  /// 按曲风词表猜一个（纯音乐优先，避免「钢琴版」被风格抢走）
  function styleSug(title) {
    var t = ' ' + (title || '') + ' ';
    if (/纯音乐|純音樂|輕音樂|轻音乐|伴奏|instrumental|钢琴版|鋼琴版|钢琴曲/i.test(t)) return '纯音乐';
    if (/摇滚|rock|金属|metal|朋克|punk/i.test(t)) return '摇滚';
    if (/电子|電音|电音|EDM|remix|house|techno/i.test(t)) return '电子';
    if (/古风|古風|国风|國風|戏腔|戲腔|中国风|仙侠/i.test(t)) return '古风';
    if (/说唱|說唱|rap|hip.?hop|嘻哈/i.test(t)) return '说唱';
    if (/民谣|民謠|folk/i.test(t)) return '民谣';
    if (/爵士|jazz/i.test(t)) return '爵士';
    if (/古典|交响|交響|管弦|classical/i.test(t)) return '古典';
    if (/ACG|二次元|动漫|動漫|vocaloid|初音|洛天依/i.test(t)) return 'ACG';
    if (/流行|pop|情歌|热歌|熱歌/i.test(t)) return '流行';
    return '';
  }

  function dimName(dim) { return dim === 'style' ? '曲风' : '语言'; }
  function dimValues(dim) { return dim === 'style' ? STYLES : LANGS; }
  function dimMap(dim) { return dim === 'style' ? (S.lib.styles || {}) : (S.lib.langs || {}); }

  function catOf(bvid) {
    var v = dimMap(S.cat.dim)[bvid] || '';
    return v && v.length ? v : '未分类';
  }

  function tagPick(tags, dim) {
    var dict = dim === 'style' ? TAG_STYLE : TAG_LANG;
    for (var i = 0; i < (tags || []).length; i++) {
      var t = String(tags[i] || '').toLowerCase();
      for (var k in dict) {
        if (dict.hasOwnProperty(k) && t.indexOf(k) >= 0) return dict[k];
      }
    }
    return '';
  }

  function renderCat() {
    var h = el('head'), box = el('list'), c = S.cat;
    el('toolbar').hidden = true;
    el('thead').hidden = true;
    h.innerHTML = '<div class="hd"><div class="info"><div class="h1">歌曲分类</div>' +
      '<div class="sub">语言、曲风各一条线，分开记；只做视图，不改原歌单</div></div></div>';

    if (c.step === 'home') {
      box.innerHTML = dictCard() + catCard('lang') + catCard('style');
      if (el('dictBuild')) el('dictBuild').onclick = dictBuild;
      var btns = box.querySelectorAll('[data-dim]');
      for (var i = 0; i < btns.length; i++) {
        btns[i].onclick = (function (dim) {
          return function () {
            // M-396：语言分类离不开词典，没词典就当场开抓，不放进选歌单那一步
            if (dim === 'lang' && !S.dict.count) { dictBuild(); return; }
            S.cat.dim = dim; S.cat.step = 'pick'; renderCat();
          };
        })(btns[i].dataset.dim);
      }
      var cks = box.querySelectorAll('[data-g]');
      for (var k = 0; k < cks.length; k++) {
        cks[k].onclick = (function (g, dim) {
          return function () { S.cat.dim = dim; showGroup(g, 'home'); };
        })(cks[k].dataset.g, cks[k].dataset.gd);
      }
      var mks = box.querySelectorAll('[data-mk]');
      for (var m = 0; m < mks.length; m++) {
        mks[m].onclick = (function (v, dim) {
          return function (e) {
            if (e) e.stopPropagation();
            mkPlaylist(dim, v);
          };
        })(mks[m].dataset.mk, mks[m].dataset.mkd);
      }
      return;
    }

    if (c.step === 'pick') {
      var html = '<div class="card-split"><div><div class="card-split-title">选歌单</div>' +
        '<div class="card-split-note">这些歌要按' + dimName(c.dim) + '分组</div></div>' +
        '<button class="btn" id="catBack">返回</button></div><div class="catlist">';
      html += '<div class="row" role="button" tabindex="0" data-pl=""><span class="row-main"><span class="row-title">全部歌曲</span></span><span class="row-meta">' +
        S.lib.songs.length + ' 首</span></div>';
      S.lib.playlists.forEach(function (p) {
        if (isSp(p)) return;
        html += '<div class="row" role="button" tabindex="0" data-pl="' + esc(p.id) + '"><span class="row-main"><span class="row-title">' + esc(p.name) +
          '</span></span><span class="row-meta">' + p.bvids.length + ' 首</span></div>';
      });
      html += '</div>';
      box.innerHTML = html;
      el('catBack').onclick = function () { S.cat.step = 'home'; renderCat(); };
      var rows = box.querySelectorAll('.row[data-pl]');
      for (var j = 0; j < rows.length; j++) {
        rows[j].onclick = (function (pl) {
          return function () {
            if (c.dim === 'lang' && !S.dict.count) {
              toast('先抓分类词典才能按语言分');
              dictBuild();
              return;
            }
            startClassify(pl, c.dim);
          };
        })(rows[j].dataset.pl);
      }
      return;
    }

    if (c.step === 'review') {
      S.rows = c.rows.slice();                         // M-477：这页画什么只进浏览列表，点了才进队列
      var unc = c.rows.filter(function (r) { return r.val === '未分类'; }).length;
      var vals = dimValues(c.dim).filter(function (v) { return v !== '未分类'; });
      var pickOpts = vals.map(function (v) { return '<option>' + esc(v) + '</option>'; }).join('');
      var t = '<div class="catbar"><button class="btn" id="catHome">返回</button>' +
        '<span class="card-split-note">' + esc(dimName(c.dim)) + ' · 共 ' +
        c.rows.length + ' 首 · 未分类 ' + unc + ' 首</span>' +
        '<select class="select" id="bulkVal">' + pickOpts + '</select>' +
        '<button class="btn btn-primary" id="bulkGo"' + (unc ? '' : ' disabled') + '>未分类一键归类</button>' +
        '<button class="btn" id="catTag">按 B 站标签重新分</button>' +
        '<button class="btn" id="catDict">按词典分</button>' +
        '<button class="btn btn-primary" id="catMkAll">一键按分类建歌单</button>' +
        '<span class="hint">点一首能直接放，改下拉立刻生效</span></div><div class="catlist">';
      c.rows.forEach(function (r, i) {
        var opts = dimValues(c.dim).map(function (v) {
          return '<option' + (v === r.val ? ' selected' : '') + '>' + esc(v) + '</option>';
        }).join('');
        t += srow({
          cls: (r.val === '未分类' ? ' un' : '') + (S.cur && S.cur.bvid === r.bvid ? ' on' : ''),
          attrs: ' data-i="' + i + '"', idx: i + 1,
          cover: imgUrl(r.cover) || NOTE_IMG,
          name: ttHtml(r.title || '（无标题）'),
          sub: r.author || '',
          subKind: 'up',
          when: '<select class="select" data-b="' + esc(r.bvid) + '">' + opts + '</select>',
          acts: srowMore(r)
        });
      });
      t += '</div>';
      box.innerHTML = t;
      var sels = box.querySelectorAll('select[data-b]');
      for (var q = 0; q < sels.length; q++) {
        sels[q].onchange = function () { setOneVal(this.dataset.b, this.value); };
      }
      el('catHome').onclick = function () { S.cat.step = 'pick'; renderCat(); };
      el('bulkGo').onclick = function () { bulkClassify(el('bulkVal').value); };
      el('catTag').onclick = function () { tagClassify(true); };
      el('catDict').onclick = function () { dictClassify(false).then(function (n) { if (n) { sortCatRows(); renderCat(); } }); };
      el('catMkAll').onclick = mkAllPlaylists;
      return;
    }

    if (c.step === 'groups') {
      var gs2 = {};
      S.lib.songs.forEach(function (s) {
        var k = catOf(s.bvid);
        (gs2[k] = gs2[k] || []).push(s);
      });
      var order2 = dimValues(c.dim).concat(Object.keys(gs2).filter(function (k) {
        return dimValues(c.dim).indexOf(k) < 0;
      }));
      var list = '';
      order2.forEach(function (k) {
        var arr = gs2[k] || [];
        if (!arr.length) return;
        list += '<div class="row" role="button" tabindex="0" data-g="' + esc(k) + '"><span class="row-main"><span class="row-title">' + esc(k) + '</span>' +
          '<span class="row-sub">' + arr.length + ' 首</span></span></div>';
      });
      box.innerHTML = '<div class="card-split"><div><div class="card-split-title">' + esc(dimName(c.dim)) + '分类</div>' +
        '<div class="card-split-note">点一组看里面的歌，点歌直接放</div></div>' +
        '<button class="btn" id="catAgain">返回</button></div>' + list;
      el('catAgain').onclick = function () { S.cat.step = 'home'; renderCat(); };
      var vb = box.querySelectorAll('[data-g]');
      for (var z = 0; z < vb.length; z++) {
        vb[z].onclick = (function (g) {
          return function () { showGroup(g, 'groups'); };
        })(vb[z].dataset.g);
      }
      return;
    }
  }

  /// 一排「分类 n 首」小标签，点一颗看这一组里的歌
  function catChips(dim, cnt) {
    var vals = dimValues(dim).filter(function (v) { return v !== '未分类'; });
    var chips = '';
    vals.forEach(function (v) {
      if (!cnt[v]) return;
      chips += '<span class="chip" style="cursor:pointer" data-g="' + esc(v) + '" data-gd="' + dim + '">' +
        esc(v) + ' ' + cnt[v] + '</span> ';
    });
    return chips;
  }

  /// 分类首页那两张卡：语言 / 曲风，各带当前分布
  function catCard(dim) {
    var cnt = {};
    S.lib.songs.forEach(function (s) {
      var v = dimMap(dim)[s.bvid] || '未分类';
      cnt[v] = (cnt[v] || 0) + 1;
    });
    var chips = catChips(dim, cnt);
    var un = cnt['未分类'] || 0;
    // M-396：曲风这条线还没做，卡上直接写明、按钮不给点；语言必须先把分类词典抓下来才给用，
    // 没词典时那颗按钮就是「先抓词典」，点了当场开抓（带进度条）。
    if (dim === 'style') {
      return '<div class="card-split"><div><div class="card-split-title">曲风分类（未开发）</div>' +
        '<div class="card-split-note">曲风（摇滚、电子、古风……）这条线还没做，先放一放，不影响语言分类</div>' +
        '</div><button class="btn" disabled>未开发</button></div>';
    }
    var needDict = !S.dict.count;
    return '<div class="card-split"><div><div class="card-split-title">语言分类</div>' +
      '<div class="card-split-note">语种（粤语、普通话、日语……）靠分类词典判定' +
      (needDict ? '：还没有词典，先抓一次才能开始' : '') +
      '，只做视图' + (un ? ' · ' + un + ' 首还没分' : '') + '</div>' +
      (chips ? '<div class="catbar" style="padding:8px 0 0;border:0">' + chips + '</div>' : '') +
      '</div><button class="btn btn-primary" data-dim="lang">' + (needDict ? '先抓词典' : '开始分类') + '</button></div>';
  }

  /// 一键：把这次分类（S.cat.plId 那个歌单）里每个分类各落成同名歌单，有了只补新歌。
  /// 只看这次选的歌单，不碰库里别的歌单。
  function mkAllPlaylists() {
    var c = S.cat;
    if (S.mk.busy) { toast('上一个还在建，稍等一下'); return; }
    S.mk.busy = true;
    jobStart('正在按分类建歌单…');
    jobSet(0, 1);
    api('music_cat_playlists', { dim: c.dim, pl: c.plId || '' }).then(function (d) {
      jobSet(1, 1);
      var items = d.items || [];
      if (!items.length) {
        jobDone('没有可建的');
        toast('这次分类里还没有能建歌单的类');
        return;
      }
      var names = items.map(function (x) { return '《' + x.name + '》' + x.total + ' 首'; }).join('、');
      jobDone(items.length + ' 个歌单');
      toast('建好 ' + items.length + ' 个歌单：' + names);
      return loadLib().then(function () { if (S.view === 'cat') renderCat(); });
    }).catch(function (e) {
      jobDone('没建成');
      toast(e.message || '没建成');
    }).then(function () { S.mk.busy = false; });
  }

  /// 第二顺位：拿网易云公开歌单搭的词典定类（B 站标签没有时才用它）
  function dictCard() {
    var d = S.dict;
    var txt = d.count
      ? '词典 ' + d.count + ' 首 · ' + d.cats + ' 个分类'
      : '还没有词典，抓一次就能离线用';
    return '<div class="card-split"><div><div class="card-split-title">分类词典</div>' +
      '<div class="card-split-note">' + esc(txt) + ' · 来源是网易云的公开歌单，只读歌名歌手</div></div>' +
      '<button class="btn" id="dictBuild"' + (d.busy ? ' disabled' : '') + '>' +
      (d.busy ? '抓取中…' : (d.count ? '重新抓取' : '抓取词典')) + '</button></div>';
  }

  function loadDict() {
    return api('music_dict_status').then(function (d) {
      S.dict.built = d.built || 0;
      S.dict.count = d.count || 0;
      S.dict.cats = d.cats || 0;
      return d;
    }).catch(function () { return {}; });
  }

  // M-396：词典丢给内核后台抓，这里只轮询music_dict_progress 画进度条（分类数 + 已收歌数），
  // 抓的过程中界面照常用，不用干等一个转圈。
  function dictBuild() {
    if (S.dict.busy) { toast('词典正在抓，稍等一下'); return; }
    S.dict.busy = true;
    if (S.view === 'cat') renderCat();
    jobStart('正在抓分类词典（第一次要几十秒）');
    jobSet(0, 1);
    var timer = null;
    function stop() { if (timer) { clearInterval(timer); timer = null; } }
    function poll() {
      api('music_dict_progress').then(function (p) {
        jobSet(p.done || 0, p.total || 1);
        if (el('jobTxt')) {
          el('jobTxt').textContent = p.busy
            ? ('正在抓分类词典 · ' + (p.count || 0) + ' 首')
            : '词典抓完了';
        }
        if (p.busy) return;
        stop();
        S.dict.busy = false;
        if (p.err) {
          jobDone('抓词典失败');
          toast(p.err);
          if (S.view === 'cat') renderCat();
          return;
        }
        jobDone('词典建好了：' + (p.count || 0) + ' 首');
        loadDict().then(function () {
          if (S.view === 'cat') renderCat();
          toast('词典能用了，点「开始分类」试试');
        });
      }).catch(function () {
        stop();
        S.dict.busy = false;
        jobDone('抓词典失败');
        if (S.view === 'cat') renderCat();
      });
    }
    api('music_dict_build', { perCat: 10 }).then(function () {
      timer = setInterval(poll, 600);
      poll();
    }).catch(function (e) {
      S.dict.busy = false;
      jobDone('抓词典失败');
      toast(e.message || '没抓成');
      if (S.view === 'cat') renderCat();
    });
  }

  /// 给当前还没分类的行查词典，命中的写库；silent 时不打扰用户
  function dictClassify(silent) {
    var c = S.cat, dim = c.dim;
    if (!S.dict.count) {
      if (!silent) toast('还没有分类词典，先在分类首页抓一次');
      return Promise.resolve(0);
    }
    return api('music_dict_classify', { dim: dim }).then(function (d) {
      if (!d.ok) { if (!silent) toast('词典还是空的'); return 0; }
      var want = {};
      (d.items || []).forEach(function (it) { want[it.bvid] = it.val; });
      var hits = [];
      c.rows.forEach(function (r) {
        if (r.val !== '未分类') return;
        var v = want[r.bvid];
        if (v) { r.val = v; setMap(dim, r.bvid, v); hits.push({ bvid: r.bvid, val: v }); }
      });
      if (!hits.length) {
        if (!silent) toast('词典没认出这些');
        return 0;
      }
      return saveVals(dim, hits).then(function () { return hits.length; });
    }).catch(function (e) {
      if (!silent) toast(e.message);
      return 0;
    });
  }

  function sortCatRows() {
    var order = dimValues(S.cat.dim);
    var rank = function (v) { var i = order.indexOf(v); return i < 0 ? 99 : i; };
    S.cat.rows.sort(function (a, b) {
      var ua = a.val === '未分类' ? 0 : 1, ub = b.val === '未分类' ? 0 : 1;
      if (ua !== ub) return ua - ub;
      var d = rank(a.val) - rank(b.val);
      if (d) return d;
      return String(a.title).localeCompare(String(b.title), 'zh');
    });
  }

  function startClassify(plId, dim) {
    var c = S.cat;
    c.dim = dim || c.dim;
    c.plId = plId || '';
    var map = dimMap(c.dim);
    c.rows = songsOf(plId).map(function (s) {
      var cur = map[s.bvid] || '';
      return {
        bvid: s.bvid, title: s.alias || s.title, author: s.author,
        cover: s.cover, duration: s.duration, val: cur || '未分类'
      };
    });
    c.step = 'review';
    sortCatRows();
    renderCat();
    // 进去就自己分：先读 B 站标签，标签没有再看标题
    tagClassify(false);
  }

  /// 把「未分类」的行交给内核读 B 站标签；onlyUnc=false 时连标题猜一起做
  function tagClassify(onlyTags) {
    var c = S.cat, dim = c.dim;
    var pend = c.rows.filter(function (r) { return r.val === '未分类'; }).map(function (r) { return r.bvid; });
    if (!pend.length) { toast('没有未分类的歌了'); return; }
    if (pend.length > 60) pend = pend.slice(0, 60);
    toast('正在读 B 站标签…');
    api('music_tag_batch', { bvids: pend }).then(function (d) {
      var tags = d.tags || {}, hits = [];
      c.rows.forEach(function (r) {
        if (r.val !== '未分类') return;
        var v = tagPick(tags[r.bvid] || [], dim);
        if (v) { r.val = v; setMap(dim, r.bvid, v); hits.push({ bvid: r.bvid, val: v }); }
      });
      return saveVals(dim, hits).then(function () {
        if (onlyTags) return hits.length;
        // 语言：标签之后先按标题规则猜（比词典准），剩下的再交给词典；
        // 曲风：还是老顺序，词典在前、词表在后。
        if (dim !== 'lang') {
          return dictClassify(true).then(function (dn) {
            var guesses = [];
            c.rows.forEach(function (r) {
              if (r.val !== '未分类') return;
              var v = styleSug(r.title);
              if (v) { r.val = v; setMap(dim, r.bvid, v); guesses.push({ bvid: r.bvid, val: v }); }
            });
            return saveVals(dim, guesses).then(function () {
              return hits.length + dn + guesses.length;
            });
          });
        }
        var gs = [];
        c.rows.forEach(function (r) {
          if (r.val !== '未分类') return;
          var v = langClassify(r.title, r.author);
          if (v) { r.val = v; setMap(dim, r.bvid, v); gs.push({ bvid: r.bvid, val: v }); }
        });
        return saveVals(dim, gs).then(function () { return dictClassify(true); })
          .then(function (dn) { return hits.length + gs.length + dn; });
      });
    }).then(function (n) {
      sortCatRows();
      if (S.view === 'cat') renderCat();
      var left = c.rows.filter(function (r) { return r.val === '未分类'; }).length;
      toast('分了 ' + n + ' 首' + (left ? '，还剩 ' + left + ' 首等你定' : ''));
    }).catch(function (e) { toast(e.message); });
  }

  /// 一键把未分类全归到某个值
  function bulkClassify(val) {
    var c = S.cat;
    var items = c.rows.filter(function (r) { return r.val === '未分类'; })
      .map(function (r) { return { bvid: r.bvid, val: val }; });
    if (!items.length) return;
    saveVals(c.dim, items).then(function () {
      items.forEach(function (it) { setMap(c.dim, it.bvid, it.val); });
      c.rows.forEach(function (r) { if (r.val === '未分类') r.val = val; });
      sortCatRows();
      toast('归类 ' + items.length + ' 首');
      renderCat();
    }).catch(function (e) { toast(e.message); });
  }

  function setOneVal(bvid, val) {
    var c = S.cat;
    saveVals(c.dim, [{ bvid: bvid, val: val }]).then(function () {
      setMap(c.dim, bvid, val);
      c.rows.forEach(function (r) { if (r.bvid === bvid) r.val = val; });
      sortCatRows();
      renderCat();
    }).catch(function (e) { toast(e.message); });
  }

  /// 两种维度共用一个保存入口：曲风走 music_style_set，语言走 music_lang_set
  function saveVals(dim, items) {
    if (!items || !items.length) return Promise.resolve({ n: 0 });
    if (dim === 'style') {
      return api('music_style_set', {
        items: items.map(function (it) { return { bvid: it.bvid, style: it.val === '未分类' ? '' : it.val }; })
      });
    }
    return api('music_lang_set', {
      items: items.map(function (it) { return { bvid: it.bvid, lang: it.val === '未分类' ? '' : it.val }; })
    });
  }

  function setMap(dim, bvid, val) {
    if (!S.lib.styles && dim === 'style') S.lib.styles = {};
    var m = dim === 'style' ? S.lib.styles : S.lib.langs;
    m[bvid] = val === '未分类' ? '' : val;
  }

  function showGroup(g, from) {
    var box = el('list');
    var arr = S.lib.songs.filter(function (s) { return catOf(s.bvid) === g; });
    S.cat.grpFrom = from || 'groups';
    S.cat.grpName = g;
    var t = '<div class="card-split"><div><div class="card-split-title">' + esc(g) + '</div>' +
      '<div class="card-split-note">' + arr.length + ' 首 · 点一首直接放</div></div>' +
      '<button class="btn" id="grpBack">返回</button></div><div class="catlist">';
    arr.forEach(function (s, i) {
      t += srow({
        cls: (S.cur && S.cur.bvid === s.bvid ? ' on' : ''),
        attrs: ' data-i="' + i + '"', idx: i + 1,
        cover: imgUrl(s.cover) || NOTE_IMG,
        name: ttHtml(s.alias || s.title || '（无标题）'),
        sub: s.author || '',
        subKind: 'up',
        when: esc(durText(s.duration)),
        acts: srowMore(s)
      });
    });
    box.innerHTML = t + '</div>';
    S.rows = arr;                                      // M-477：分组页也一样，点了才换播放队列
    // 从哪进来就回哪：首页 chip 进来回分类首页，分组总览进来回总览
    el('grpBack').onclick = function () {
      S.cat.step = S.cat.grpFrom === 'home' ? 'home' : 'groups';
      renderCat();
    };
  }

  // ---------------------------------------------------------------- B 站账号（顶栏右侧，唯一入口）
  /* M-168：账号整套从外壳搬进模块——头像、昵称、弹层（登录/退出）、1.2s 登录轮询都在这，
     外壳不再有账号按钮。M-184 又从侧栏底部挪到顶栏右侧，id 与行为不变。
     取图跟外壳原来一样：hdslb.com 加 @96w_96h_1c.webp 再走 /__dali/img。 */
  // #region 账号面板
  // 侧栏账号按钮 + 弹层：显示登录态、开登录窗、退出 B 站（M-515 起退出会真清 cookie）
  (function sideAcct() {
    var btn = el('acctBtn'), img = el('acctImg'), glyph = el('acctGlyph');
    var nameEl = el('acctName'), pop = el('acctPop');
    if (!btn || !pop) return;
    var apImg = el('apImg'), apName = el('apName'), apLogin = el('apLogin'), apOut = el('apOut');
    var timer = null;
    var busy = false;

    function faceUrl(u) {
      if (!u) return '';
      if (u.indexOf('http') !== 0) return u;
      if (u.indexOf('hdslb.com') >= 0) u += '@96w_96h_1c.webp';
      return '/__dali/img?u=' + encodeURIComponent(u);
    }

    function paint(st) {
      var on = !!(st && st.loggedIn);
      var url = on ? faceUrl(st.face) : '';
      if (unkTimer) { clearTimeout(unkTimer); unkTimer = 0; }
      btn.removeAttribute('data-unknown');
      if (url) { img.src = url; img.hidden = false; glyph.hidden = true; }
      else { img.removeAttribute('src'); img.hidden = true; glyph.hidden = false; }
      var nm = on ? (st.name || '已登录') : '未登录 B 站';
      nameEl.textContent = nm;
      btn.title = on ? nm : '点这里登录 B 站';
      nameEl.title = btn.title;
      btn.dataset.on = on ? 'true' : 'false';
      btn.classList.remove('is-pending');
      nameEl.classList.remove('is-pending');
      apName.textContent = nm;
      if (url) { apImg.src = url; apImg.hidden = false; }
      else { apImg.removeAttribute('src'); apImg.hidden = true; }
      apLogin.hidden = on;
      apOut.hidden = !on;
    }

    // M-559：登录态要先问后端（首次还可能 synced:"unknown" 要重试），这段空窗期控件不画；
    // 500ms 还没结论才退回未知态——头像压暗、名字留一个破折号，别先冒充「未登录」。
    var unkTimer = setTimeout(function () {
      btn.classList.remove('is-pending');
      nameEl.classList.remove('is-pending');
      btn.dataset.unknown = '';
      btn.title = '正在读取登录状态';
      nameEl.textContent = '—';
      nameEl.title = '正在读取登录状态';
    }, 500);

    // M-516：登录态以页面里真实 cookie 为准。load(true) 绕过内核 5 秒缓存（开面板 / 退完再看）。
    // M-516：模块页刚起时 WebView2 的 cookie 罐还没读出来，后端会回 synced:"unknown"。
    // 这种结论不进缓存，所以有界重试 3 次（每次 0.9 秒）就能很快拿到真结论——不是常驻定时器。
    var unkTry = 0;
    function load(force) {
      return api(force ? 'music_login_sync' : 'music_login_state').then(function (d) {
        paint(d);
        if (d && d.synced === 'unknown') {
          if (unkTry < 3) { unkTry++; setTimeout(function () { load(false); }, 900); }
        } else { unkTry = 0; }
      })
        .catch(function () { paint(null); });
    }
    // 别的区域（打开播放层等）也能按事件刷新一下账号状态
    window.__acctReload = function () { load(false); };

    function close() { pop.hidden = true; }
    function toggle() {
      var open = pop.hidden;
      close();
      if (open) { pop.hidden = false; load(true); }
    }

    btn.onclick = function (e) { e.stopPropagation(); toggle(); };
    nameEl.onclick = function (e) { e.stopPropagation(); toggle(); };
    pop.addEventListener('click', function (e) { e.stopPropagation(); });
    document.addEventListener('click', function () { close(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); });

    function setBusy(v) { busy = v; apLogin.disabled = v; apOut.disabled = v; }

    apLogin.addEventListener('click', function (e) {
      e.stopPropagation();
      if (busy) return;
      setBusy(true);
      api('music_login_open').then(function () {
        if (timer) clearInterval(timer);
        timer = setInterval(function () {
          api('music_login_check').then(function (d) {
            if (d && d.ok) {
              clearInterval(timer); timer = null; setBusy(false); close(); load(true);
              toast('已登录 B 站');
            } else if (d && d.reason === 'closed') {
              clearInterval(timer); timer = null; setBusy(false); load();
            }
          }).catch(function () {});
        }, 1200);
      }).catch(function (err) { setBusy(false); toast((err && err.message) || '登录窗口没打开'); });
    });

    apOut.addEventListener('click', function (e) {
      e.stopPropagation();
      if (busy) return;
      setBusy(true);
      api('music_logout').then(function () {
        setBusy(false); close(); load(true); toast('已退出 B 站');
      }).catch(function (err) { setBusy(false); toast((err && err.message) || '退出没成功'); });
    });

    load();
    // 登录窗是独立窗口，回来时（窗口重新获得焦点）再读一次，头像自己出现
    window.addEventListener('focus', function () { load(false); });
  })();
  // #endregion 账号面板

  // ---------------------------------------------------------------- 启动
  el('cover').src = NOTE_IMG;
  if (lo.on) startMeter();
  // M-504：侧栏的缓存数字跟着撤了（面板搬去设置页，那里打开时自己算一次）
  refreshCacheMode();          // 先取一次「允许完整缓存」，预取要不要跑看它
  watchListResize();           // M-143：列表高度变化时把正在放的那行重新露出来
  // ---------------------------------------------------------------- 顶栏搜索（M-184 / M-186）
  /* 搜索只有顶栏这一只框（M-186 把搜索页里那只重复的 #q 删了）：
     回车或点放大镜跳搜索页；已经停在搜索页时，一边打字一边自动搜（停 350ms），清空回空态。 */
  (function topSearch() {
    var tq = el('topQ');
    if (!tq) return;
    function jump() {
      var v = tq.value.trim();
      if (S.view !== 'search') setView('search');
      if (!v) { searchIdle(); } else { doSearch(); }
      tq.focus();          // 光标留在顶栏这只框里，接着改词还能直接回车
    }
    tq.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); jump(); }
    });
    // 已经在搜索页：打字就跟着搜，不用再按一次回车（原来是 #q 的 input 干的活）
    tq.addEventListener('input', function () {
      if (S.view !== 'search') return;
      var v = tq.value.trim();
      if (!v) { searchIdle(); return; }
      S.q = v; S.searching = true; S.searchDone = false; S.searchErr = '';
      renderHead();
      renderTable();
      if (sqTimer) clearTimeout(sqTimer);
      sqTimer = setTimeout(function () { sqTimer = 0; doSearch(); }, 350);
    });
  })();

  loadDict();
  loadLib().then(favSyncOnce);   // 首屏先出来，收藏夹同步在后面慢慢跑（M-195）
  navApply();                  // 重开软件还原侧栏两组的展开状态（M-182）
  setView('home');
  loadRank();
})();
