# 常驻功能（tidy）

## 做什么

常驻后台的小功能，三个各占一页，名字右边各一个开关：

- **合并窗口**：同一个文件夹被打开第二次时，关掉旧窗口、留下你刚打开的那个，窗口不再越开越多。只处理资源管理器（文件夹）窗口，不碰浏览器和别的程序。
- **剪贴板历史**：复制过的文字和图片自动留档，可搜索、置顶、点一条写回剪贴板。全局热键 `Ctrl+Alt+V` 直接弹到这一页。
- **老板键**：一键藏起勾选的程序，再按一下全部恢复；「更透明 / 更不透明」两个步进热键只作用于当前活动窗口。页面是热键键帽（点按改键）+ 程序图标墙（点图标勾选）+ 状态。

三个开关都是功能的总闸：关掉了看护/记录/热键都不动，但配置和已有记录保留。开关状态存后端，重启记得住。

模块身份：`uid = dali.tidy`，权限 `shell:open` + `win:control`（老板键要动别人的窗口，第一次进页面确认一次）。

## 界面

工具箱同款侧边栏布局（`.app` / `.mod-side` / `.nav` / `.view` 全在 `design/components.css`）：

- 三行导航：**合并窗口 / 剪贴板历史 / 老板键**，各带一个 `.switch` 开关。
- 合并窗口页：一句话说明 + 灰字列出当前看护的文件夹地址（「；」串起来，全量塞悬停提示）。没有「现在合并一次」「刷新」按钮、没有状态徽标（`tidy_clean` 接口仍在，只是 UI 不给入口）。
- 剪贴板页：搜索框、计数、清空、条目列表；文本两行预览（压缩空白、截 200 字），图片显示缩略图 + `宽×高`；空态有提示。页面可见时每 2 秒拉一次，切走就停表。
- 老板键页：三个热键键帽 + 程序图标墙 + 当前状态。

## 数据结构

模块数据在 `%LOCALAPPDATA%\DaLiTools\tidy\`（M-463 起从 `.state` 收进来，老位置仍兼容读取）：

```jsonc
// tidy\tidy.json —— 合并窗口配置（原子写 + 保留 3 份 .bak）
{
  "enabled": true,
  "intervalMs": 900,          // 被 clamp 到 300 ~ 10000
  "ignore": ["C:\\Windows"]   // 路径前缀，命中则不合并（预留，UI 尚未提供编辑）
}
```

```
tidy\tidy.log                    每次合并记一行：[1793881987719] closed=1 图片
tidy\clipboard\history.json      剪贴板历史（文本 {id,kind,text,app,time,pin}；图片多 w/h/bytes/file/digest）
tidy\clipboard\images\<id>.png   图片本体
tidy\clipboard\state.json        监听开关 {"enabled":true}
```

去重后最多 300 条文本、单条上限 200KB；图片最多 100 张、合计 200MB，超了挤最旧的非置顶。

老板键配置仍在 `.state\boss.json`（里面是隐藏窗口的运行时状态，不是用户数据）。

## 对外接口

完整字段见 [`docs/API.md`](../../../docs/API.md)。

| 命令 | 说明 |
| --- | --- |
| `tidy_state` / `tidy_set` / `tidy_clean` | 合并窗口：状态 / 改配置 / 立刻合并一次 |
| `clip_list` / `clip_copy` / `clip_get_asset` | 剪贴板：列出（可搜）/ 写回剪贴板 / 取图片 base64 |
| `clip_pin` / `clip_del` / `clip_clear` | 剪贴板：置顶 / 删一条 / 清空 |
| `clip_state` / `clip_set` | 监听开关读 / 写 |
| `boss_get` / `boss_set` | 老板键配置读写，`enabled` 是总开关 |
| `boss_apps` / `boss_add` / `boss_remove` | 可隐藏程序列表（带真实图标）/ 手动加 / 移除 |
| `boss_hide` / `boss_show` / `boss_toggle` | 藏 / 恢复 / 反转，跳过自身进程 |
| `boss_hotkey_set` / `boss_ghost_down_hotkey_set` / `boss_ghost_up_hotkey_set` | 改三个热键；被别的程序占用时回人话提示 |
| 全局热键 | `ctrl+alt+v` 剪贴板页；`ctrl+shift+z` 老板键；`x` / `c` 透明步进。三个老板键热键无条件注册，总开关关了按了不动 |

## 关键实现

### 合并窗口

用 COM 的 `IShellWindows` 只拿资源管理器窗口，`norm(url)` 归一化后分组；`static SEEN` 记上次扫描，上次就在的当旧窗口关掉，新出现的留下并提前台（早期按 hwnd 大小判断是错的，句柄会复用）。触发三路：`SetWinEventHook`（`EVENT_OBJECT_CREATE` / `EVENT_OBJECT_FOCUS`）+ 2 秒兜底扫描（打开已存在的文件夹只是导航、不产生事件）。激活走四级降级（`ShowWindowAsync`+`SetForegroundWindow` → `AttachThreadInput` → `SwitchToThisWindow` → `SetWindowPos` TOPMOST/NOTOPMOST），必须在主线程调。

### 剪贴板

内核起一条后台线程建 message-only 窗口 + `AddClipboardFormatListener`，**不轮询**；`WM_CLIPBOARDUPDATE` 里先看自写标记（`clip_copy` 写回的不重复记），再看总开关。常见密钥前缀（`-----BEGIN`、`ghp_`、`xoxb-`、`AKIA`、`sk-ant-`、`glpat-`、`eyJ` JWT 等）跳过不记。图片只收 CF_DIB 位图（PNG/JPG 文件、文件路径不收），超大图（>4000 万像素）跳过。

热键链路：`main.rs` 收到 `ctrl+alt+v` → `clipboard::hotkey_jump` → 外壳开 `tidy` → 给 iframe 发 `dali:page{page:'clip'}` → `tidy.js` 的 `showView('clip')`。

## 已知边界

1. `ignore` 列表只存在配置里，UI 没有编辑入口。
2. 不同分辨率下同一路径也算重复。
3. 只认资源管理器（`CabinetWClass` / `ExploreWClass`），第三方文件管理器不处理。
4. 合并时没有屏幕提示。
5. 剪贴板不收复杂格式（Excel 单元格、文件路径等）；不做「自动粘贴进原窗口」。
6. 剪贴板热键的按键触达需真机手测；热键之后的开页链路已验。
