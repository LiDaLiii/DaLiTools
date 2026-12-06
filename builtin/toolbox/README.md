# 工具箱（toolbox）

## 做什么


## 数据结构

无后端进程，全部在内核 + 浏览器（WebView2）完成：

- 转换历史：`localStorage['dali:toolbox:hist']`，最多留 50 条，界面上可一键清空。
- 转换引擎：`ui/vendor/mediabunny.js`（mediabunny，MPL-2.0，约 1.6MB，走 WebCodecs 硬件编解码）。文件缺失时图片功能照常，音视频给出「引擎未装」的明确提示。
- 记事录：数据目录（`%LOCALAPPDATA%` 下的 app 目录）里的 `memos/`，**一条备忘一个 `.md`**：文件头 front matter（`id` / `created` / `updated` / `pinned` / `archived`）加 Markdown 正文；配图在 `assets/<id>/`，回收站在 `trash/`，编辑历史在 `history/<id>/`（每条留最近 20 版）。文件名就是 `<时间戳>-<4 位随机>`，没有数据库、没有索引文件，拷走目录即备份。

## 对外接口


## 关键实现

- **图片**：`createImageBitmap` 解码 → Canvas 重绘 → `toBlob` 编码，支持 png / jpg / webp / gif / bmp / ico / avif 进，png / jpg / webp 出。质量滑条控制 jpg / webp 的压缩率；PNG / WAV / FLAC 是无损格式，不认质量参数（PNG 转换不传质量；界面上有说明文字）。
- **布局**：顶部是拖放区（拖到窗口任意位置都能接收，不只拖放框）；拖入文件后格式栏自动出现一行——只显示识别出的那一类（图片 / 音频 / 视频）的目标格式下拉 + 质量滑条，混合类型会有多个下拉；下面左右两栏只摆文件——转前在左、转后（历史）在右；开始转换在底部。转换失败的文件留在转前并标原因，成功的自动移到转后。
- **文件列表**：每行固定单行（长文件名 / 失败原因截断，悬停看全文），有「×」可移除（转换中锁定）；转换成功的文件自动从「转前」消失，出现在「转后」。目标格式全量可选（包括转成自己——同格式等于重编码，png 体积可能不降反升，音视频则可用于重新编码压体积）。
- **音频视频**：mediabunny 的 `Conversion`（转码 / 转封装自动选），目标格式音频 m4a / ogg / flac / wav / aac，视频 mp4 / mov / mkv / webm（容器四种都给，编码能不能走系统编解码在转换前检测，编不了明说）。老容器 avi / flv / wmv 引擎不支持，属二期 FFmpeg 范围。开始前用 `getFirstEncodableAudioCodec` / `getFirstEncodableVideoCodec` 检测环境能力，编不了就明确报「此环境编码不了 X」。
- **保存位置**：File System Access API 的 `showDirectoryPicker` 选一次文件夹，批量产出都写进去；不支持该 API 的环境回退到浏览器下载。
- **取消**：停止后续文件，正在转的那个调 `Conversion.cancel()`，标「已取消」。
- **失败**：单文件失败不中断批量，行内标红原因，写历史，弹提示条。
- **记事录**：一句话一条（`ui/notes.js`）。列表由 `memos_list` 一次拿全量在内存里筛（搜索正文、标签 chips 计数、置顶排最前、归档/回收站切换）；日历筛选在搜索左边的图标里（默认收起），`S.range` 存 `YYYY-MM-DD` 两端，`inRange()` 按创建时间的本地区间过滤，单击=单日、拖选=范围（M-303 定稿，`calPick` 点两下凑范围已删），与搜索/标签/视图叠加；Markdown 与 `#标签`、`![图](assets/…)`、`- [ ]` 任务勾选框都是前端自己渲染（手写的小渲染器，不引外部库），配图从内核 `memos_get_asset` 取 base64 再转 data URL 缓存，勾选框点击按全文第 N 个任务的序号改写原行再 `memos_update`；图片入口=粘贴或「+」（`mpick`），都先进 `S.pending`，点「Save」时 `memos_put_asset` 存盘并把正文里的 `pending:N` 换成真实相对路径；卡片动作收进「⋯」菜单（`openMenu`/`doAct`），确认气泡是 `askConfirm()` 的 Promise；编辑是就地换输入框，保存走 `memos_update`（内核自动留旧版），「历史」列出最多 20 版可一键用回某一版；删除只进 `trash/`，回收站里能还原或彻底删。内容区宽度上限走 `--content-max`（同音乐模块）。输入增强（M-303）：新建框是透明文字 + `.mhl` 镜面层的叠层（`#标签` 上色，文字本体由镜面画），`mhlSync()` 随 input/scroll 同步；`detectPop()` 检测光标前的 `/…` 与 `#…`，候选弹层走 `openPop()`（光标坐标由隐藏镜像 div 量出，`caretXY()`），`popKeydown()` 接管 ↑↓/Enter/Tab/Esc；就地编辑框只有候选弹层、无镜面。
- **主题**：跟随外壳 `dali:theme` 消息与系统深浅色（与 boss / music 模块同一套写法）。

## 已知边界

- mp3 编码没带（WebCodecs 不支持，需 `@mediabunny/mp3-encoder` 补充包，二期再议）。
- HEIC / TIFF 读不了（浏览器解码器没有）；gif 只能转出静帧。
- 文档类（pdf / docx / txt）不在本期，列二期。
- 记事录：单条正文上限 2MB、单张图 32MB；Markdown 只支持常用语法（标题 / 列表 / 引用 / 代码块 / 行内码 / 粗体 / 删除线 / 链接 / 图片 / `#标签`），不认表格和 HTML；时间是本地时间秒级精度，不做到期提醒（另开卡）。
