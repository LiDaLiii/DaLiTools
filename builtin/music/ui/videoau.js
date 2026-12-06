/* M-250：音乐模块的播放底层，从「自己取流 + <audio>」换成「隐藏的官方视频页」。
 *
 * 为什么这么做：<audio> 是自己去拉音频流，B 站那边没有播放记录、拿不到会员音质、接口一改就废。
 * 现在改成在宿主里开一个隐藏 webview 装 `https://www.bilibili.com/video/<BV>`，
 * 靠宿主的 `music_video_*` 命令操作它自己的 `video` 元素（M-249 实测：暂停 5.2ms、
 * 跳秒准确、换歌 1.4 秒出声、藏起来照样出声）。
 *
 * 这个对象「长得像」<audio>：src / paused / currentTime / duration / volume / readyState
 * 加 addEventListener，所以 player.js 的播放逻辑一行不用重写。
 * `src` 上仍然接受原来的 `/__dali/audio?u=…&b=BV号` 地址——只从里面取 BV 号。
 */
(function (global) {
  var API = '/__dali/api';

  function api(cmd, args) {
    return fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cmd: cmd, args: args || {} })
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (!j || !j.ok) throw new Error((j && j.error) || (cmd + ' 失败'));
      return j.data;
    });
  }

  function bvidOf(src) {
    if (!src) return '';
    var m = String(src).match(/[?&]b=(BV[0-9A-Za-z]+)/) || String(src).match(/video\/(BV[0-9A-Za-z]+)/);
    return m ? m[1] : '';
  }

  function Au() {
    this._bvid = '';
    this._src = '';
    this._paused = true;
    this._t = 0;
    this._d = 0;
    this._ready = 0;
    this._vol = 1;
    this._muted = false;
    this._wantPlay = false;
    this._listeners = {};
    this._timer = 0;
    this._ended = false;
    this._volTimer = 0;
    this._playing = false;   // 是否已经真的在放出声音（用来发 playing 事件）
    this._seekTo = 0;        // 刚跳到的位置，到了就发 seeked
    this._seekUntil = 0;     // 跳转的等落定截止时间（这段时间本地进度不许被页面旧时间拉回去）
    this._seekSkip = 0;      // 跳转后先让开的轮询次数（别跟 seek 抢通道）
    this._buf = [];          // 已缓存区间 [[start, end], …]
    this._novideo = false;   // 页面里根本没有 video：这跟「还在缓冲」不是一回事
    this._seekPending = false;  // 有一次跳转还没落定（哪怕目标是 0 秒）
    this._zeroUntil = 0;        // 换歌后盯「从头播」的截止时间（M-253，8 秒；M-333 兜底延到 10 秒）
    this._zeroLast = 0;         // 上一次按回 0 的时间（两次按之间至少隔 1.5 秒，M-333）
    this._zeroTries = 0;        // 按回 0 的次数（一首歌最多 2 次，M-333；写进测试回执）
    this._zeroLog = [];         // M-333：每次按回 0 记一笔 {at, from}，DaliAu.debugGate() 只读取证
    this._userSeek = false;     // 用户自己拖过进度条：不许再抢他的位置
    this._holdT = 0;            // 暂停时停在哪（页面晚点偷跳就拉回来）
    this._holdUntil = 0;        // 这条护栏的有效期
    this._openedAt = 0;
    this._ends = 0;          // 页面自己记录的「真·放完」次数（M-256：页内 ended 监听只增不减）
    this._lastT = 0;         // 上一拍的位置：用来兜底识别「页面不暂停直接重来」
    this.dataset = {};
  }

  Au.prototype.addEventListener = function (type, fn) {
    (this._listeners[type] = this._listeners[type] || []).push(fn);
  };

  Au.prototype.removeEventListener = function (type, fn) {
    var a = this._listeners[type];
    if (!a) return;
    var i = a.indexOf(fn);
    if (i >= 0) a.splice(i, 1);
  };

  Au.prototype._fire = function (type) {
    var a = this._listeners[type];
    if (!a || !a.length) return;
    for (var i = 0; i < a.length; i++) {
      try { a[i].call(this, { type: type, target: this }); } catch (e) { /* 一个监听器炸了不影响别的 */ }
    }
  };

  Object.defineProperty(Au.prototype, 'src', {
    get: function () { return this._src; },
    set: function (v) {
      this._src = String(v || '');
      var bv = bvidOf(this._src);
      if (bv === this._bvid && bv) return;          // 同一首还在放，别重载（重载会断音）
      this._bvid = bv;
      this._t = 0; this._d = 0; this._ready = 0;
      this._paused = true; this._ended = false; this._playing = false; this._seekTo = 0;
      this._seekUntil = 0; this._seekSkip = 0; this._buf = []; this._novideo = false;
      this._openedAt = Date.now();      // 换歌这一刻：页面加载期间「没有 video」是正常的，不能当播不了
      this._seekPending = false;
      this._zeroUntil = Date.now() + 8000;   // M-253：换歌后 8 秒内盯着「从头播」
      this._zeroLast = 0;
      this._zeroDone = false;                // M-332：这一首已经按回 0 成功了，别再按第二次
      this._zeroStart = Date.now();          // M-332：换歌这一刻起算，用来判断「页面是自己从头放的」
      this._userSeek = false;
      this._zeroTries = 0;
      this._zeroLog = [];                    // M-333：新歌从零记
      this._ends = 0;
      this._lastT = 0;
      if (!bv) { this._stop(true); return; }
      this._wantPlay = true;
      this._start();
      api('music_video_open', { bvid: bv }).catch(function () { /* 失败由播放器自己的兜底处理 */ });
    }
  });

  Object.defineProperty(Au.prototype, 'currentTime', {
    get: function () { return this._t; },
    set: function (v) {
      var t = Number(v) || 0;
      this._t = t; this._ended = false;
      if (!this._bvid) return;
      if (t > 1) { this._userSeek = true; this._zeroUntil = 0; }   // 用户自己挑的位置，不再按回 0
      this._seekTo = t;
      this._seekPending = true;
      // 跳转从这一刻起算：2.5 秒内进度就停在目标位，页面再报旧时间也不认；
      // 紧跟着的两次轮询先让开，别跟这一刀抢通道。
      this._seekUntil = Date.now() + 2500;
      this._seekSkip = 2;
      api('music_video_ctl', { action: 'seek', value: t }).catch(function () {});
      this._fire('seeking');
    }
  });

  Object.defineProperty(Au.prototype, 'duration', { get: function () { return this._d; } });
  Object.defineProperty(Au.prototype, 'paused', { get: function () { return this._paused; } });
  Object.defineProperty(Au.prototype, 'readyState', { get: function () { return this._ready; } });
  Object.defineProperty(Au.prototype, 'muted', {
    get: function () { return this._muted; },
    set: function (v) {
      this._muted = !!v;
      api('music_video_ctl', { action: 'mute', value: this._muted ? 1 : 0 }).catch(function () {});
    }
  });

  Object.defineProperty(Au.prototype, 'volume', {
    get: function () { return this._vol; },
    set: function (v) {
      var n = Math.max(0, Math.min(1, Number(v)));
      if (!isFinite(n)) return;
      this._vol = n;
      var self = this;
      clearTimeout(this._volTimer);            // 拖滑块会连发，串一下
      this._volTimer = setTimeout(function () {
        api('music_video_ctl', { action: 'volume', value: self._vol }).catch(function () {});
      }, 120);
    }
  });

  // 进度条那边会读 seekable：给一个「从 0 到总长」的形状就够
  Object.defineProperty(Au.prototype, 'seekable', {
    get: function () {
      var d = this._d;
      return { length: d > 0 ? 1 : 0, start: function () { return 0; }, end: function () { return d; } };
    }
  });

  // 已缓存区间，形状跟 HTMLMediaElement.buffered 一样：播放条拿它画一条淡底
  Object.defineProperty(Au.prototype, 'buffered', {
    get: function () {
      var b = this._buf || [];
      return {
        length: b.length,
        start: function (i) { return b[i] ? b[i][0] : 0; },
        end: function (i) { return b[i] ? b[i][1] : 0; }
      };
    }
  });

  Au.prototype.play = function () {
    this._wantPlay = true;
    this._ended = false;
    this._holdUntil = 0;        // 继续播了：不再把位置往回拉
    this._openedAt = Date.now();   // 重播同一首也算一次新的起播：页面加载期间别当成「没有播放器」
    var self = this;
    if (!this._bvid) return Promise.resolve();
    return api('music_video_ctl', { action: 'play' }).then(function () {
      self._paused = false;
      return undefined;
    }).catch(function () { /* 页面还没准备好，等轮询把 ready 报上来再放 */ });
  };

  Au.prototype.pause = function () {
    this._wantPlay = false;
    this._zeroUntil = 0;                       // 用户自己按了暂停：就停在他听到的地方，别再按回 0
    this._holdT = this._t;                     // 记下他停在哪：页面晚点偷偷跳走，就拉回来
    this._holdUntil = Date.now() + 6000;
    if (!this._bvid) return;
    api('music_video_ctl', { action: 'pause' }).catch(function () {});
  };

  Au.prototype.load = function () { /* 页面自己管加载，这里什么都不用做 */ };

  Au.prototype.removeAttribute = function (name) {
    if (name !== 'src') return;
    this._src = '';
    this._stop(false);
  };

  Au.prototype._stop = function (close) {
    clearInterval(this._timer);
    this._timer = 0;
    this._bvid = '';
    this._paused = true;
    this._ready = 0;
    this._t = 0;
    this._d = 0;
    this._playing = false;
    this._seekTo = 0;
    this._seekUntil = 0;
    this._seekSkip = 0;
    this._buf = [];
    this._novideo = false;
    this._seekPending = false;
    this._zeroUntil = 0;
    this._zeroLast = 0;
    this._zeroDone = false;
    this._userSeek = false;
    this._zeroTries = 0;
    this._zeroLog = [];                      // M-333：一并清
    this._holdT = 0;
    this._holdUntil = 0;
    this._ends = 0;
    this._lastT = 0;
    if (close) api('music_video_close', {}).catch(function () {});
  };

  Au.prototype._start = function () {
    if (this._timer) return;
    var self = this;
    this._timer = setInterval(function () { self._tick(); }, 200);
  };

  Au.prototype._tick = function () {
    var self = this;
    if (!this._bvid) return;
    api('music_video_state', {}).then(function (st) {
      if (st && st.ok === false && Number(st.ready) === -1) {
        // 页面里还没有 <video>：换歌后页面要 load 几秒，这期间「没有播放器」是正常的，
        // 只有当页面已经 load 完（doc=complete）且等够了，才算那边真的没有播放器了——
        // 那时才报一次 error，让上层说一句人话、别再当没出声跳歌。
        var waited = Date.now() - (self._openedAt || 0);
        if (st.doc === 'complete' && waited > 8000) {
          if (!self._novideo) { self._novideo = true; self._ready = 0; self._fire('error'); }
          return;
        }
        self._fire('waiting');   // 页面还在起来：转个圈等它（M-254：加载期间界面上只有这一颗圈）
        return;
      }
      if (!st || !st.ok) return;   // 还在换页，先等
      // 页面自己连播到别的视频去了：那这首就算放完了，不能装着还在放原来那首。
      if (st.bvid !== self._bvid) {
        if (!self._ended && self._bvid) { self._ended = true; self._paused = true; self._fire('ended'); }
        return;
      }
      // M-256：页内 ended 监听只增不减，涨了就说明这首真放完了。
      // 页面自己循环同一首时不暂停、video.ended 一闪就没，只有这个计数抓得住。
      // `_ends` 就是「已处理到第几次」的标记：记下来之后连着的下一拍不会重复判结束。
      var ends = Number(st.ends) || 0;
      if (ends > self._ends) {
        self._ends = ends;
        if (!self._ended) { self._ended = true; self._paused = true; self._fire('ended'); }
        return;
      }
      if (self._seekSkip > 0) { self._seekSkip -= 1; return; }  // 跳转刚发出，先让一让
      self._novideo = false;
      var wasPaused = self._paused;
      var wasReady = self._ready;
      var pageT = Number(st.t) || 0;
      self._buf = Array.isArray(st.buf) ? st.buf : [];
      // 暂停后被页面偷跳到别处（它记的「上次听到哪」有时隔几秒才生效）：拉回暂停时那个位置。
      // 只护 6 秒、每次抖动只拉一次并顺延 3 秒，用户继续播就立刻撤掉。
      if (self._holdUntil && Date.now() < self._holdUntil && Math.abs(pageT - self._holdT) > 2) {
        self._seekSkip = 1;
        self._seekTo = self._holdT; self._seekPending = true;
        self._seekUntil = Date.now() + 1200;
        self._t = self._holdT;
        api('music_video_ctl', { action: 'seek', value: self._holdT }).catch(function () {});
        self._holdUntil = Date.now() + 3000;
        self._fire('seeking');
        return;
      }
      // M-253：每首都从 0 开始（官方页面会记「上次听到哪」，不归零就从中间接着放）。
      // 换歌后 8 秒内盯着：只要它把记忆位置放出来（>1.5 秒）就按回 0，两次按之间至少隔 1.5 秒（M-333）。
      // 用户自己拖到别处就立刻停手（_userSeek），绝不跟人抢进度条。
      // M-332：按回 0 成功一次就收手（_zeroDone）。以前只按时间窗收手，于是「我们自己正常放出来的
      // 那 1.5 秒」也被当成「页面恢复了记忆位置」，每隔一秒多又按回 0——试听就是这样不断从头回溯的。
      // M-332 第二条：页面若本来就从头放，别按。换歌到这一刻已经过了 sinceStart 秒，页面位置比这还小
      // （或只多一点点）说明它是自己从 0 放起来的；只有明显超前（页面恢复了记忆位置）才值得按一下。
      // M-332 返修：判断「自己从头放」必须先看到页面真的在走（pageT > 0.3）——刚换歌、页面还没起播时
      // 它报的就是 0，这时若直接收手，等它过两秒把记忆位置（比如 90 秒）报上来时门禁已经关了，
      // 没人按回 0，M-253 就破了。所以页面贴着 0 时什么都不做，等它报出真实位置：
      //   ① 还在起播 / 缓冲（pageT ≤ 0.3）→ 等它；
      //   ② 自己从 0 正常放出来了（0.3 < pageT ≤ sinceStart + 1.5）→ 收手，别再管；
      //   ③ 恢复了记忆位置（pageT > sinceStart + 1.5）→ 按回 0，只按这一次。
      if (self._zeroUntil && self._ready >= 1) {
        var now0 = Date.now();
        var sinceStart = (now0 - (self._zeroStart || now0)) / 1000;
        if (!self._userSeek && !self._zeroDone && now0 < self._zeroUntil && now0 - self._zeroLast > 1500) {
          if (pageT > 0.3 && pageT <= sinceStart + 1.5) {
            self._zeroDone = true;               // 页面确实在从 0 往前走，不用管
          } else if (pageT > sinceStart + 1.5) {
            self._zeroLast = now0;
            self._zeroTries = (self._zeroTries || 0) + 1;
            self._zeroLog.push({ at: Math.round(sinceStart * 10) / 10, from: Math.round(pageT * 10) / 10 });
            self._t = 0; self._seekTo = 0; self._seekPending = true;
            self._seekUntil = now0 + 1200; self._seekSkip = 1;
            api('music_video_ctl', { action: 'seek', value: 0 }).catch(function () {});
            self._fire('seeking');
          }
          // 否则 pageT 还贴着 0（还没起播 / 在缓冲）：什么都不做，等它报真实位置
        } else if (now0 >= self._zeroUntil && sinceStart > 10) {
          self._zeroUntil = 0;                   // 主窗 8 秒 + 兜底 10 秒都过了才收摊（M-333）
        }
        // M-333 兜底：B 站的记忆位置有时晚到好几秒——门禁本体已经收手了，页面又把旧进度推下来
        // （用户没有任何操作，位置往前跳 >2 秒）。起播后 10 秒内允许再按，一首歌最多按 2 次；
        // 用户拖过进度条（_userSeek）就永久闭嘴，绝不跟人抢；按满 2 次彻底放手，宁可偏一点也不闹循环。
        if (!self._userSeek && self._zeroDone && self._zeroTries < 2 &&
            sinceStart <= 10 && now0 - self._zeroLast > 1500 && !self._seekPending &&
            self._lastT > 0.3 && pageT - self._lastT > 2) {
          self._zeroLast = now0;
          self._zeroTries += 1;
          self._zeroLog.push({ at: Math.round(sinceStart * 10) / 10, from: Math.round(pageT * 10) / 10 });
          self._t = 0; self._seekTo = 0; self._seekPending = true;
          self._seekUntil = now0 + 1200; self._seekSkip = 1;
          api('music_video_ctl', { action: 'seek', value: 0 }).catch(function () {});
          self._fire('seeking');
        }
      }
      if (self._seekPending) {
        // 跳转落定之前，进度停在目标位：页面报的旧时间不许覆盖（那一下就是回弹）
        var tgt = self._seekTo || 0;
        var arrived = Math.abs(pageT - tgt) < 1.5;
        if (arrived || Date.now() >= self._seekUntil) {
          if (arrived && tgt === 0) self._zeroDone = true;   // M-332：这一首的「回到 0」已经做到，收手
          self._t = pageT;
          self._seekTo = 0;
          self._seekPending = false;
          if (arrived && !self._paused) self._fire('seeked');
        } else {
          self._t = tgt;
        }
      } else {
        self._t = pageT;
      }
      self._d = Number(st.d) || 0;
      self._ready = Number(st.ready) || 0;
      self._paused = !!st.paused;
      if (typeof st.v === 'number' && Math.abs(st.v - self._vol) > 0.001) {
        self._vol = st.v;                                     // 以页面为准，滑块才不打架
      }
      if (wasReady < 1 && self._ready >= 1) self._fire('loadedmetadata');
      if (wasReady < 2 && self._ready >= 2) self._fire('loadeddata');
      if (wasReady < 3 && self._ready >= 3) self._fire('canplay');
      if (wasPaused && !self._paused) self._fire('play');
      if (!wasPaused && self._paused) self._fire('pause');
      if (self._ready < 3 && (self._wantPlay || !self._paused)) self._fire('waiting');
      // playing = 真的放出声音了。模块靠这条把「已播」记下来、收掉加载超时看门狗，
      // 少了它，好好的歌放 10 秒就被当成「没出声」跳走。
      var live = !self._paused && self._ready >= 3;
      if (live && !self._playing) { self._playing = true; self._fire('playing'); }
      if (!live) self._playing = false;
      self._fire('timeupdate');
      // 兜底：页面不暂停、直接从结尾跳回开头（老播放器的循环口径），
      // 上一拍已经在后段、这一拍掉回开头，就当这首放完了。
      // 阈值放宽到「后 20% 或最后 30 秒」：有些视频实际结束点比接口给的时长早十几秒，
      // 卡死 -2 秒会漏判，然后同一首原地重放（用户报的就是这个）。
      // 我们自己发起的跳转（_seekPending / 刚拖完 2.5 秒内）不算，避免把用户往回拖当成放完。
      var nearEnd = self._d > 0 && (self._lastT >= self._d - 30 || self._lastT >= self._d * 0.8);
      var selfJump = Date.now() < (self._seekUntil || 0);
      if (!self._ended && nearEnd && pageT < 2 && self._lastT - pageT > 3 && !self._seekPending && !selfJump) {
        self._ended = true;
        self._paused = true;
        self._fire('ended');
      }
      self._lastT = pageT;
      if (!self._ended && self._d > 0 && self._paused && self._t >= self._d - 0.35) {
        self._ended = true;
        self._paused = true;
        self._fire('ended');
      }
      if (self._wantPlay && self._ready >= 2 && self._paused && !self._ended) {
        // 页面有时还没起播（换歌后），主动催一下
        api('music_video_ctl', { action: 'play' }).catch(function () {});
      }
    }).catch(function () { /* 页面正在换，下一次再读 */ });
  };

  // ---------------------------------------------------------------- 视频画面窗
  // 同一个播放窗就地显形：不重建页面，所以声音不断。
  var shown = false;

  // 模块被外壳装进 iframe，这里只报「相对外壳视口」的矩形：屏幕原点由内核用主窗
  // 自己的坐标算（`window.screenX` 在副屏 / 125% 缩放下实测差 500 多，摆出来整块歪）。
  function shellRect(rect) {
    var left = rect.left || 0;
    var top = rect.top || 0;
    try {
      var fe = global.frameElement;
      if (fe) {
        var fr = fe.getBoundingClientRect();
        left += fr.left;
        top += fr.top;
      }
    } catch (e) { /* 跨源就拿不到 iframe 位置，按整页算 */ }
    return {
      left: Math.round(left),
      top: Math.round(top),
      w: Math.round(rect.width),
      h: Math.round(rect.height)
    };
  }

  function showVideo(rect) {
    var r = rect || { left: 0, top: 0, width: 960, height: 540 };
    var p = shellRect(r);
    shown = true;
    return api('music_video_show', p).catch(function () { shown = false; });
  }

  function hideVideo() {
    shown = false;
    return api('music_video_hide', {}).catch(function () {});
  }

  // M-259：底边钉住、只长高/缩矮的滑出滑回（逐帧 SetWindowPos 在 Rust 侧干）。
  // h0/h1 都是高度（逻辑像素），底边一律取 rect 的底边，所以往下滑回去也贴着播放条。
  // 失败（比如内核还是旧版、没这条命令）由调用方退回 showVideo()。
  function slideVideo(rect, h0, h1, ms) {
    var r = rect || { left: 0, top: 0, width: 960, height: 540 };
    var p = shellRect(r);
    shown = true;
    return api('music_video_slide', {
      left: p.left,
      bottom: p.top + p.h,
      w: p.w,
      h0: Math.round(h0 == null ? 1 : h0),
      h1: Math.round(h1 == null ? p.h : h1),
      ms: Math.round(ms || 260)
    }).catch(function (e) {
      shown = false;
      throw e;
    });
  }

  function videoShown() { return shown; }

  var _gateBox = [];   // M-333 取证：活过的实例都记在这，debugGate() 只读
  global.DaliAu = {
    create: function () {
      var a = new Au();
      _gateBox.push(a);
      return a;
    },
    // M-333：只读的门禁取证（给 frame_eval / 排查用，不上界面）：每个实例按回 0 的次数与记录
    debugGate: function () {
      return _gateBox.map(function (a) {
        return {
          bvid: a._bvid || '',
          tries: a._zeroTries || 0,
          done: !!a._zeroDone,
          userSeek: !!a._userSeek,
          log: (a._zeroLog || []).slice()
        };
      });
    },
    showVideo: showVideo,
    slideVideo: slideVideo,
    hideVideo: hideVideo,
    shown: videoShown
  };
})(window);
