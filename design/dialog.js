// 通用弹窗（M-458）：居中一张卡片 = 标题 + 正文 + 1~2 个按钮。
// 外观全在 design/components.css 的 7.2（.scrim / .dialog / .card-head / .card-body / .card-foot），
// 这里只负责造 DOM、开合、Esc / 点遮罩 / Enter 这几条键盘行为。各模块要弹「结果」或「二次确认」
// 都调它，不要再各写一份自己的遮罩和卡片。
//
//   DSHDialog.show({ title, text, ok, cancel, danger }) → Promise<boolean>
//     title   标题（不传叫「提示」）
//     text    正文，字符串里的换行会排成新的一行
//     ok      确定键文字（默认「确定」）
//     cancel  取消键文字；传 null 就只有一个按钮，用来做提示
//     danger  true 时确定键用 .btn-danger（删除、清空这类不可逆动作）
//   返回值：点确定 → true；点取消 / 按 Esc / 点遮罩 → false；只有一个按钮时点它也是 true。
//   DSHDialog.close()：程序自己收起来（还在等的那个 Promise 当取消处理）。
window.DSHDialog = (function () {
  var box = null;      // 遮罩层（整个弹窗都装在里面）
  var pending = null;  // 这一次开着的 resolve，收起来时统一结算

  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function build() {
    box = document.createElement('div');
    box.className = 'scrim';
    box.hidden = true;
    box.innerHTML = '<div class="dialog"><div class="card-head"><span class="dlg-title"></span></div>' +
      '<div class="card-body"><div class="hint dlg-text"></div></div>' +
      '<div class="card-foot">' +
      '<button type="button" class="btn dlg-no">取消</button>' +
      '<button type="button" class="btn btn-primary dlg-yes">确定</button>' +
      '</div></div>';
    document.body.appendChild(box);
    // 点遮罩（不是卡片本身）＝取消
    box.addEventListener('click', function (ev) { if (ev.target === box) done(false); });
  }

  function onKey(ev) {
    if (ev.key === 'Escape') { ev.stopPropagation(); ev.preventDefault(); done(false); }
    else if (ev.key === 'Enter') { ev.stopPropagation(); ev.preventDefault(); done(true); }
  }

  function done(v) {
    if (!box) return;
    box.hidden = true;
    document.removeEventListener('keydown', onKey, true);
    var r = pending; pending = null;
    if (r) r(!!v);
  }

  function show(o) {
    var opt = o || {};
    if (!box) build();
    var t = box.querySelector('.dlg-title');
    var b = box.querySelector('.dlg-text');
    var yes = box.querySelector('.dlg-yes');
    var no = box.querySelector('.dlg-no');
    t.textContent = opt.title || '提示';
    // 正文只当天文本：先转义，再把换行排成行（不写进 innerHTML 的标签）
    b.innerHTML = esc(opt.text).replace(/\n/g, '<br>');
    yes.textContent = opt.ok || '确定';
    yes.className = 'btn ' + (opt.danger ? 'btn-danger' : 'btn-primary') + ' dlg-yes';
    var hasNo = opt.cancel !== null;
    no.hidden = !hasNo;
    if (hasNo) no.textContent = opt.cancel || '取消';
    yes.onclick = function () { done(true); };
    no.onclick = function () { done(false); };
    box.hidden = false;
    try { (hasNo ? no : yes).focus(); } catch (e) { /* 焦点给不上就算了 */ }
    document.addEventListener('keydown', onKey, true);
    // 上一次还没收（连点两下）就当取消收掉，不让两个 Promise 都吊着
    if (pending) { var old = pending; pending = null; old(false); }
    return new Promise(function (resolve) { pending = resolve; });
  }

  return {
    show: show,
    close: function () { done(false); },
    /// 「好，知道了」式的一句话提示：只有一个按钮
    alert: function (title, text) {
      return show({ title: title, text: text, ok: '知道了', cancel: null });
    }
  };
})();
