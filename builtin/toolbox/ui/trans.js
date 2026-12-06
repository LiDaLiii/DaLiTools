/* 屏幕取词 · 面板
 *
 * 工具箱里的「翻译」这一段（M-541：原 builtin/screen 的三页压成一页滚到底）：
 *   框选区域并开浮层 · 读取翻译（等口径） · 词库与扫词。
 * 真正的识别和铺字在浮层那一窗（toolbox:ov）里，两边靠 .state/screen.json 交换设置；
 * 命令名仍是 screen_* / dict_list（M-541 只改「谁在调」，没改命令）。
 */
(function () {
  'use strict';

  var D = window.__DALI__ || {};
  var api = D.api || D.invoke || function (cmd, args) {
    return fetch('/__dali/api', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cmd: cmd, args: args || {} })
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (!j.ok) throw new Error(j.error || '调用失败');
      return j.data;
    });
  };

  function el(id) { return document.getElementById(id); }

  // M-559：开关统一走 DaliSwitch（没加载到就直接写属性），未知态会被 set 顺手摘掉
  function setSwitch(id, on) {
    var n = el(id);
    if (!n) return;
    if (window.DaliSwitch && window.DaliSwitch.set) window.DaliSwitch.set(n, on);
    else { n.dataset.on = on ? 'true' : 'false'; n.removeAttribute('data-unknown'); }
  }
  function log(msg) {
    if (D.log) D.log('info', msg);
    var box = el('log');
    if (!box) return;
    var t = new Date().toTimeString().slice(0, 8);
    box.textContent = ('[' + t + '] ' + msg + '\n' + box.textContent).slice(0, 2000);
  }

  var cfg = {};        // 当前设置
  var overlayOpen = false;

  // #region 控件落值（M-559）
  /* M-559：字号 / 跟原文-固定 / 显示原文 / 翻译 这四处的真值在 screen.json（要异步问后端），
   * HTML 里不写死初值，先挂 .is-pending（占位但不出现），真值到了写完再露出来；
   * 500ms 还没回来才退回未知态（开关压暗点不动、分段和数字框禁用），别让人干等着。 */
  var PEND_IDS = ['seg', 'fs', 'swSrc', 'swTrans'];
  var pendTimer = 0;

  function reveal() {
    if (pendTimer) { clearTimeout(pendTimer); pendTimer = 0; }
    PEND_IDS.forEach(function (id) { var n = el(id); if (n) n.classList.remove('is-pending'); });
  }

  function showUnknown() {
    pendTimer = 0;
    reveal();
    var seg = el('seg');
    if (seg) Array.prototype.forEach.call(seg.children, function (b) {
      b.removeAttribute('data-on');
      b.disabled = true;
    });
    var fs = el('fs');
    if (fs) { fs.value = ''; fs.disabled = true; fs.placeholder = '—'; }
    ['swSrc', 'swTrans'].forEach(function (id) {
      var n = el(id);
      if (!n) return;
      if (window.DaliSwitch && window.DaliSwitch.mark) window.DaliSwitch.mark(n);
      else n.setAttribute('data-unknown', '');
    });
  }

  function startPending() {
    if (pendTimer) clearTimeout(pendTimer);
    pendTimer = setTimeout(showUnknown, 500);
  }
  // #endregion 控件落值（M-559）

  // 从侧边栏点进来时是本窗 iframe（外壳有它自己的标题栏和返回键），
  // 从 API 打开时是独立窗口（那时要靠自己的顶条拖动）。
  // ---------- 设置读写 ----------

  function apply(c) {
    cfg = c || {};
    dictOff = (cfg.dictOff || []).map(String);
    var rect = el('rect');
    if (cfg.w > 0 && cfg.h > 0) {
      rect.textContent = cfg.w + 'x' + cfg.h + '  @' + cfg.x + ',' + cfg.y;
    } else {
      rect.textContent = '还没框选';
    }
    // M-560：出厂默认改成「固定字号」那一档（以前默认跟原文 auto）。
    var mode = cfg.mode === 'auto' ? 'auto' : 'fixed';
    var seg = el('seg');
    if (seg) Array.prototype.forEach.call(seg.children, function (b) {
      b.disabled = false;
      b.dataset.on = b.dataset.mode === mode ? 'true' : 'false';
    });
    var fs = el('fs');
    if (fs) {
      fs.placeholder = '';
      // M-560：字号出厂默认 20（以前 14）。
      fs.value = String(cfg.fs || 20);
      fs.disabled = mode !== 'fixed';
    }
    // M-560：显示原文出厂默认开着（以前默认关）。
    setSwitch('swSrc', cfg.showSrc !== false);
    setSwitch('swTrans', cfg.transOn !== false);
    reveal();
    setRunning(!!cfg.running);
  }

  function save(patch) {
    return api('screen_cfg', { set: patch }).then(function (c) {
      apply(c);
      return c;
    });
  }

  function setRunning(on) {
    overlayOpen = on;
    el('bRun').textContent = on ? '停止取词' : '开始取词';
    el('dot').dataset.state = on ? 'ok' : '';
    el('state').textContent = on ? '正在读' : '还没开始';
    paintHero();
  }

  // 主操作区那句人话：现在走到哪一步、下一步点什么
  function paintHero() {
    var h = el('heroHint');
    if (!h) return;
    var hasRect = cfg.w > 0 && cfg.h > 0;
    if (overlayOpen) {
      h.textContent = '正在读屏幕上这块区域 · 点「停止取词」就停';
    } else if (hasRect) {
      h.textContent = '已经框好 ' + cfg.w + 'x' + cfg.h + ' · 点「开始取词」就开始读';
    } else {
      h.textContent = '还没框选区域 · 点「开始取词」会先让你框';
    }
  }

  function load() {
    return api('screen_cfg', {}).then(function (c) {
      apply(c);
      // 面板重开时，浮层如果还活着就跟着它走
      return api('list_modules', {}).catch(function () { return []; });
    }).catch(function (e) {
      log('读设置失败：' + e);
      showUnknown();
    });
  }

  // ---------- 交互 ----------

  // 打开框选层。框选按钮和「开始取词」（还没框过时）都走这里，
  // 这样第一步不认识页面的人点最大那个按钮也不会卡住。
  // 框完松手，框选层自己会把浮层叫起来（见 pick.js 的 done()），不用再点一次。
  function openPick() {
    // 框选层是一扇透明窗，直接把桌面透出来，不用先截图了
    if (cfg.running) {
      api('close_module', { id: 'toolbox:ov' }).catch(function () {});
    }
    api('close_module', { id: 'toolbox:pick' })
      .catch(function () {})
      .then(function () { return new Promise(function (r) { setTimeout(r, 60); }); })
      .then(function () { return api('open_module', { id: 'toolbox:pick' }); })
      .then(function () {
        log('框选层已打开，拖一个框');
      })
      .catch(function (e) {
        log('打开框选层失败：' + e);
      });
  }

  el('bPick').addEventListener('click', openPick);

  el('seg').addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b) return;
    save({ mode: b.dataset.mode }).catch(function (err) { log('保存失败：' + err); });
  });

  el('fs').addEventListener('change', function () {
    var v = parseInt(el('fs').value, 10);
    if (!(v >= 6 && v <= 48)) v = 14;
    el('fs').value = v;
    save({ fs: v, mode: 'fixed' }).catch(function (err) { log('保存失败：' + err); });
  });

  el('swSrc').addEventListener('click', function () {
    var on = el('swSrc').dataset.on !== 'true';
    save({ showSrc: on }).catch(function (err) { log('保存失败：' + err); });
  });

  el('bRun').addEventListener('click', function () {
    if (overlayOpen) {
      api('close_module', { id: 'toolbox:ov' }).catch(function () {});
      save({ running: false }).then(function () { log('已停止'); });
      setRunning(false);
      return;
    }
    if (!(cfg.w > 0 && cfg.h > 0)) {
      // 没框过就直接点「开始取词」的人，先带他去框；框完松手就自动开读
      log('还没有框选区域：拖一个框，松手后就开始读。');
      openPick();
      return;
    }
    api('open_module', { id: 'toolbox:ov' }).then(function () {
      save({ running: true });
      log('浮层已开');
    }).catch(function (e) {
      log('开浮层失败：' + e);
      setRunning(false);
    });
  });

  // M-541：原面板的顶条与退出键不再需要——工具箱有外壳顶栏，翻译只是其中一段。

  window.addEventListener('message', function (e) {
    var d = e.data;
    if (!d || d.type !== 'dali:theme') return;
    document.documentElement.dataset.theme = d.theme || 'dark';
  });

  // 浮层可能被别的途径关掉（API、内核错误），面板不能一直显示「正在读」：
  // 每 1.6 秒问一次那个窗口还在不在，不在就把状态改回来。
  // 顺带把设置重读一遍：框选层写完新区域后，面板上那行「1155x626 @285,214」要跟着变。
  function syncState() {
    api('screen_cfg', {}).then(function (c) {
      if (c && (c.x !== cfg.x || c.y !== cfg.y || c.w !== cfg.w || c.h !== cfg.h)) apply(c);
    }).catch(function () {});
    api('win_info', { label: 'mod-toolbox:ov' }).then(function () {
      if (!overlayOpen) setRunning(true);
    }).catch(function () {
      if (overlayOpen) setRunning(false);
      if (cfg.running) save({ running: false }).catch(function () {});
    });
  }
  setInterval(syncState, 1600);

  // ---------- 词库：勾上哪几本参与翻译 ----------
  var dictFiles = [];   // [{ rel, count }]
  var dictOff = [];     // 停用的文件名（存在 .state/screen.json 的 dictOff 里）

  function parseCount(text) {
    var n = 0;
    String(text).replace(/^\uFEFF/, '').split(/\r?\n/).forEach(function (line) {
      line = line.replace(/\s+$/, '');
      if (!line || line.charAt(0) === '#' || line.charAt(0) === ';') return;
      n++;
    });
    return n;
  }

  function dictUrl(rel) {
    return '/modules/toolbox/dict/' + rel.split('/').map(encodeURIComponent).join('/');
  }

  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  function paintDict() {
    var box = el('dictList');
    if (!box) return;
    var on = dictFiles.filter(function (f) { return dictOff.indexOf(f.rel) < 0; });
    var total = on.reduce(function (a, f) { return a + f.count; }, 0);
    el('dictSum').textContent = dictFiles.length
      ? ('启用 ' + on.length + ' / ' + dictFiles.length + ' 本 · ' + total + ' 条')
      : '词库文件夹是空的';
    if (!dictFiles.length) { box.innerHTML = ''; return; }
    box.innerHTML = dictFiles.map(function (f) {
      var isOn = dictOff.indexOf(f.rel) < 0;
      return '<div class="row"><div class="row-main">' +
        '<div class="row-title" title="' + esc(f.rel) + '">' + esc(f.rel) + '</div>' +
        '</div><div class="row-side">' +
        '<span class="row-meta">' + f.count + ' 条</span>' +
        '<span class="sw switch" data-file="' + esc(f.rel) + '" data-on="' + (isOn ? 'true' : 'false') + '"><span class="trk"></span><span class="dot"></span></span>' +
        '</div></div>';
    }).join('');
    var sel = el('impDict');
    if (sel) sel.innerHTML = dictFiles.map(function (f) {
      return '<option value="' + esc(f.rel) + '">' + esc(f.rel) + '</option>';
    }).join('');
  }

  function toggleDict(rel) {
    var i = dictOff.indexOf(rel);
    if (i >= 0) dictOff.splice(i, 1); else dictOff.push(rel);
    paintDict();
    save({ dictOff: dictOff }).then(function () {
      log((dictOff.indexOf(rel) >= 0 ? '已停用 ' : '已启用 ') + rel + '，浮层下一轮生效');
    }).catch(function (e) { log('保存失败：' + e); });
  }

  function loadDicts() {
    return api('dict_list', {}).then(function (d) {
      var files = (d && d.files) || [];
      return Promise.all(files.map(function (f) {
        return fetch(dictUrl(f.rel)).then(function (r) { return r.text(); })
          .then(function (t) { return { rel: f.rel, count: parseCount(t) }; })
          .catch(function () { return { rel: f.rel, count: 0 }; });
      }));
    }).then(function (rows) {
      dictFiles = rows;
      paintDict();
    }).catch(function (e) {
      el('dictSum').textContent = '读词库失败：' + e;
    });
  }

  el('dictList').addEventListener('click', function (e) {
    var sw = e.target.closest('.sw');
    if (!sw) return;
    toggleDict(sw.dataset.file);
  });

  // ---------- 扫词（M-219）：扫软件目录抽候选英文词条，存 txt 拿去翻 ----------
  function runScan() {
    var b = el('bScan');
    var dir = el('scanDir').value.trim();
    var hint = el('scanHint');
    if (!dir) { hint.textContent = '先填软件的安装目录'; return; }
    b.disabled = true;
    hint.textContent = '正在扫 ' + dir + ' …';
    api('screen_scan_words', { dir: dir }).then(function (r) {
      hint.textContent = r.kept + ' 条候选（原始 ' + r.raw + ' 条，扫了 ' + r.files + ' 个文件）→ ' + r.out;
      log('扫词完成：' + r.out);
      b.disabled = false;
    }, function (e) {
      hint.textContent = String(e.message || e);
      log('扫词失败：' + (e.message || e));
      b.disabled = false;
    });
  }
  el('bScan').addEventListener('click', runScan);
  el('scanDir').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') runScan();
  });

  // ---------- 换字注入（M-219） ----------
  function runInject() {
    var exe = el('injExe').value.trim();
    if (!exe) { el('injHint').textContent = '先填目标软件的 exe 路径'; return; }
    el('bInject').disabled = true;
    el('injHint').textContent = '正在挂起启动并注入 ' + exe + ' …';
    api('screen_translate_start', { exe: exe }).then(function (r) {
      el('bInject').disabled = false;
      el('injHint').textContent = (r.warn ? (r.warn + '；') : '') +
        'pid ' + r.pid + '，词典 ' + r.entries + ' 条，翻译' + (r.on ? '开' : '关');
      log('注入完成：pid ' + r.pid + (r.warn ? '（' + r.warn + '）' : ''));
    }, function (e) {
      el('bInject').disabled = false;
      el('injHint').textContent = String(e.message || e);
      log('注入失败：' + (e.message || e));
    });
  }
  el('bInject').addEventListener('click', runInject);
  el('injExe').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') runInject();
  });
  el('swTrans').addEventListener('click', function () {
    var on = el('swTrans').dataset.on !== 'true';
    el('swTrans').dataset.on = on ? 'true' : 'false';
    api('screen_translate_toggle', { on: on }).then(function (r) {
      el('injHint').textContent = '翻译已' + (on ? '打开' : '关闭') + '，词典 ' + r.entries + ' 条已同步，注入着的软件 0.5 秒内生效';
      log('换字翻译' + (on ? '开' : '关'));
    }, function (e) {
      el('swTrans').dataset.on = on ? 'false' : 'true';
      log('切换失败：' + (e.message || e));
    });
  });
  el('bMiss').addEventListener('click', function () {
    el('injHint').textContent = '正在导出漏网词…';
    api('screen_miss_export', { name: 'runtime_miss' }).then(function (r) {
      el('injHint').textContent = '漏网 ' + r.kept + ' 条（原始 ' + r.raw + '）→ ' + r.out;
      log('漏网词导出：' + r.out);
    }, function (e) {
      el('injHint').textContent = String(e.message || e);
    });
  });

  // ---------- 导入译文（M-219） ----------
  el('bImport').addEventListener('click', function () {
    var text = el('impText').value;
    var name = el('impDict').value || 'imported.txt';
    if (!text.trim()) { el('impHint').textContent = '先粘贴要导入的词条'; return; }
    el('bImport').disabled = true;
    el('impHint').textContent = '正在导入…';
    api('screen_dict_import', { name: name, text: text }).then(function (r) {
      el('impHint').textContent = '进 ' + r.added + ' 条，重复拒 ' + r.dup + '，烂行拒 ' + r.junk + ' → ' + r.file;
      log('导入 ' + r.added + ' 条进 ' + name + '，词库共 ' + r.entries + ' 条');
      el('impText').value = '';
      el('bImport').disabled = false;
      loadDicts();
    }, function (e) {
      el('impHint').textContent = String(e.message || e);
      el('bImport').disabled = false;
    });
  });

  // 词库：刷新 / 选 .txt 导入（原 screen 面板页的内联脚本，M-541 并到这一段里）
  (function bindDictFile() {
    var bf = el('bDictFile'), fi = el('fDict'), hint = el('impFileHint'), br = el('bDictRefresh');
    if (br) br.addEventListener('click', function () {
      br.disabled = true;
      setTimeout(function () { br.disabled = false; }, 600);
      loadDicts();
      log('词库已刷新');
    });
    if (!bf || !fi) return;
    bf.addEventListener('click', function () { fi.click(); });
    fi.addEventListener('change', function () {
      var f = fi.files && fi.files[0];
      if (!f) return;
      if (hint) hint.textContent = '正在读「' + f.name + '」…';
      var fr = new FileReader();
      fr.onload = function () {
        api('screen_dict_import', { name: f.name, text: String(fr.result || '') }).then(function (r) {
          var n = (r && r.n) || 0;
          if (hint) hint.textContent = '「' + f.name + '」已导入 ' + n + ' 个词';
          log('词库已导入「' + f.name + '」' + n + ' 词');
          loadDicts();
        }).catch(function (e) {
          if (hint) hint.textContent = '导入失败：' + e;
          log('导入失败：' + e);
        });
      };
      fr.onerror = function () { if (hint) hint.textContent = '读取文件失败'; };
      fr.readAsText(f, 'utf-8');
      fi.value = '';
    });
  })();

  // M-227：分页脚本要能重读词库、写同一份日志
  window.__screenDict = { reload: loadDicts, log: log };

  startPending();
  load();
  loadDicts();
})();