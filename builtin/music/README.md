# 音乐（modules/music）

登录自己的 B 站账号，在工具里搜歌、直接听。界面是工具自己的播放器，不跳转 B 站页面。

## 做什么

- **登录**：模块顶栏最右边（头像 + 昵称），没登录时只有一个人形占位，点开是账号小卡片；点里面的「登录」弹出一个窗口，里面就是 B 站自己的登录页（扫码 / 账号密码都行）。登完自动把 cookie 收回来存好，窗口自己关掉。卡片里还有「退出」。
- **搜索**：一个输入框（占位字「搜歌曲、歌手、UP 主…」），回车或点「搜索」，停止输入 350ms 也会自己搜，出来 20 条视频（B 站的音乐基本都在视频里）。空框时列表上方写着「输入歌名或歌手，开始搜索」，下面列的是**我的歌曲**、不是搜索结果；搜不到会写「没找到「xxx」」并给一句建议。
- **播放**：点一条就开始放，走的是这条视频里的**音频轨**，不加载画面。列表就是播放队列：上一首 / 下一首 / 列表循环 / 拖进度条 / 音量。
- **首页**：一排封面歌卡（M-235）。歌取自 B 站音乐区总榜，只留时长 60 秒以上、10 分钟以内的；每次进首页都是新的一批 20 首，右上角竖排的「换一换」再换一批，同一批里不重复，某天筛完不够 20 首就写实际条数、不放宽时长也不凑数。封面左下角压着播放量（接口真有收藏数时才补「· N 想听」），下面两行是歌名和「歌手 · 月-日」；点一张就播，正在放的那张歌名转强调色、封面描一圈。
- **精选**（原「推荐」改名，内容不变）：卡片式排布——第一张「B 站热歌榜」（B 站官方「全站音乐榜」，`music.bilibili.com` 的聚光音乐榜，每期 20 首，能翻上一期 / 下一期，点一行直接播那条二创视频）、第二张「我的歌曲」、第三张「我的歌单」入口。两张列表卡默认各露前 10 条，点卡片右上角「查看全部 N 首」展开成整张列表（展开后同一个按钮变「收起」）。首页副标题写「热歌榜 · 资料库 N 首」，「我的歌曲」卡片写「资料库 N 首，点一首就放」——数的是整个资料库，不是某个歌单。
- **歌曲分类**（侧栏「搜索」下面）：分**语言**和**曲风**两条线，互不相干、各记一份。点一条线、选歌单，进去就自动分，顺序是：先读 B 站视频自带的标签（`粤语`、`国风`、`摇滚`、`K-Pop`……），标签没写的查本地**分类词典**（从网易云公开分类歌单抓来的「歌名+歌手 → 分类」，约 7800 条），还没定的再按标题里的字猜；分不出的排最上面、整行红底。每行有下拉可单改；分类首页右上角是「重新抓取」「开始分类」，分组页顶部是「未分类一键归类」（没有未分类时是灰的）、「按 B 站标签重新分」、「按词典分」；点歌直接放。分类只是视图，不动原歌单。分类首页每个分类标签后面跟一个「+ 歌单」：点它把这一组整批放进同名歌单——没有就新建，已经有了只补新歌、不重复加，完事提示建了几首/补了几首/本来就有。
- **左侧栏**（照 B 站「我的音乐」页的排布）：首页 / 精选 / 歌曲分类 / 我喜欢的音乐 / 我的歌单（下面直接列出每个歌单，右边是首数）。最底下两条跟导航条目同一套长相（16px 图标 + 文字、整行可点、悬停浅底）：①「导入歌单」，点开是分享链接 / 截图 / 文本三种来源；②「缓存」，右边写着当前占用（如「1.3 GB」，没缓存写「暂无」），点开是「音频缓存」面板——缓了多少首、缓存在哪个目录、一句「清空缓存」（清之前问一句）。账号在模块顶栏右上角，不在侧栏底部。「查失效」这一版界面上撤掉了，命令 `music_check_avail` 还在（见「命令」）。
- **没有单独的「资料库」页**：所有歌就是「首页」这一页，歌单只是从里面挑出来的分组；一首歌以 bvid 为唯一键，出现在多个歌单里也只存一份。
- **歌单**：在「我的歌单」页顶部的输入框（占位「新歌单名字」）里输名字、点「新建歌单」起一个，从首页/搜索/收藏里往里加；点歌单进去是 B 站那种详情页——封面拼图、名字、「本歌单 N 首」（侧栏每个歌单右边也写「N 首」，悬停提示「本歌单 N 首」）、改名（点「改名」，就地编辑）、删除（点「删除」，点两次确认），下面是 # / 标题 / UP 主 / 时长 的表格，每行右边「移出歌单」（✕），点一行就播。
- **收藏**：底栏的心形或列表里的 ♡，收藏进「我喜欢的音乐」。
- **导入 B 站收藏夹**：左下「导入歌单」→「B 站收藏夹」页最上面就是「① 贴收藏夹链接」：把收藏夹地址（形如 `https://space.bilibili.com/xxx/favlist?fid=123456`）贴进去点「读取」（回车也行），整本搬成一个同名歌单。只读**公开**收藏夹，最多 200 个有效视频，失效条目跳过；不需要是自己的收藏夹。下面还有「② 或从登录的账号里选一个收藏夹」，两条路并存。搬来的歌单会记住这条链接（`Playlist.src`），详情页标题行最右用很淡的 11px 小字显示网址，点它用浏览器打开；以后每次开软件按这条链接**只补新歌、绝不删歌**（`music_fav_sync`）；没同步成不再静默——歌单页标题行后面会出现一行小字说明（没登录 / 不是公开收藏夹 / 这次没连上 B 站），后面跟一个「点这里登录」或「点这里重试」（M-245）。
- **导入 BV 号（界面上暂时没有入口）**：旧版侧栏有「导入 BV 号」一页（粘 BV 号或整段分享文案，一次补齐标题、UP 主、封面、时长，已有的跳过、失败的单独算），现在页面的渲染代码和接口（`music_import`）还在，但侧栏已经没有按钮，等于做不了。要恢复只是加回一个入口的事。
- **导入歌单（分享链接 / 截图 / 文本）**：左下「导入歌单」一页，顶上三个页签就叫「分享链接」「截图」「文本」，三种来源最后都归到同一张待匹配列表，再点「创建歌单」逐首去 B 站找。① **分享链接**（默认这一页）：贴网易云 / QQ音乐 / 酷狗 / 汽水音乐的公开歌单链接（整段分享文案也行），点「读取」读回整份歌名歌手，**四家都不用登录**；② **截图**：点「选择图片」，可一次选多张，长图分块识别，重复行按文字相似度去掉；③ **文本**：点「解析」，直接粘，一行一首，自动拆「歌名 - 歌手」、剥掉行首序号和勾选框、行尾截断号。结果一行两截：**上面是先原歌单里的歌名和歌手，下面才是 B 站找到的那首**（封面、标题、UP 主、时长），点行或点「试听」当场放，点「原视频」用系统浏览器打开那条 B 站视频；没找全可以点「重新匹配」。
- **播放栏**（照 B 站网页播放器的排布，从左到右四块）：
  - 左：封面、歌名、UP 主、当前时长。栏顶那条细线是进度，点它能跳（没下完的也能跳，见「关键实现 · 音频缓存」）；正在缓冲 / 加载时进度条上会走一条流动的虚线。
  - 中：「上一首」（悬停「上一首」）、「播放 / 暂停」（悬停「播放 / 暂停」）、「下一首」、「播放模式」（悬停「播放模式：列表循环（点一下切下一个）」，点一下换一种：列表循环 → 单曲循环 → 随机）、总时长。
  - 右：「收藏」（心形，悬停「收藏」；已收藏悬停「取消收藏」）、「加入歌单」（＋，点了先弹歌单选择：列全部歌单、「＋ 新建歌单」，上次选过的默认高亮，见下）、「复制链接」、「静音」（悬停「静音」，静音后图标和提示都变「取消静音」）、音量滑条（拖到 0 也算静音）。
  - 栏子上沿还有一条提示条，按钮文字跟着原因变：「重新下载」（本地缓存坏了）、「重试」（播不了 / 断流重试用尽）、「跳过这首」（单曲循环碰到失效歌），右边 ✕ 关掉。
- **AI 字幕**（M-371）：歌单里正在看那一集的「第 N P」右边有一枚小按钮，三种态分开写——有 AI 字幕是「字幕」、这一集没有是灰色「无字幕」（点了只说一句，不发请求）、没登录是「需登录」（点了提示去登录）。点「字幕」弹出一张 420 宽的文本页：头一行「第 N P · AI 字幕 · 共 X 句」，下面搜索框输入即过滤、命中标黄；列表一句一行（左边时间、右边文本，先渲染 100 条，滚到底再续 100），打开时滚到正在播的那一句并高亮；点某一条就跳到这一集的这一秒并收起，下次打开停在上次位置。字幕按 `bvid:cid` 在本地缓存最多 20 条，拉失败给「重试」。
- **加进歌单**：点底栏「加入歌单」会先弹「加进哪个歌单？」——列全部歌单（「N 首」+「上次」标）、最后一行「＋ 新建歌单」；选一个就加进去并提示「已加入《X》」（新加的那首排在歌单第一行），点「新建歌单」是当场输名字、「建好并加入」。✕ / 点空白处 / Esc 都不加。上次选的会记住，下次默认选中。
- **音乐设置**（外壳里「设置 → 模块设置 → 音乐」）：响度归一化开关、缓存文件夹（改 / 回默认）、缓存上限（MB）、当前占用与清理缓存。只影响音乐模块，换完立刻生效。

## 数据结构

- 数据目录 `<data>` = `%LOCALAPPDATA%\DaLiTools`（默认 `C:\Users\<你>\AppData\Local\DaLiTools`）。放用户目录、不放程序目录：程序挪个位置，歌单和登录不会「变新」，缓存也不会被打进发布包。老版本放在程序目录 `.state/` 的 `music.json`、`music-lib.json` 会在第一次运行时自动复制过来（旧文件留着不动）。
- 账号存 `<data>/music.json`：
  ```json
  { "cookie": "SESSDATA=...; bili_jct=...; DedeUserID=...", "mid": "59239189", "name": "昵称", "face": "头像地址" }
  ```
  只存 cookie 和昵称头像，不存密码（密码从头到尾没经过我们）。
- 搜索结果（前端内存里，不落盘）：`[{ bvid, title, author, cover, duration }]`。
- 取流返回：`{ bvid, cid, title, author, cover, duration, url, backups[] }`，`url` 是 DASH 音频地址，`backups` 是备用线路。
- 资料库与歌单存 `<data>/music-lib.json`：
  ```json
  {
    "songs": [{ "bvid": "BV…", "title": "…", "author": "…", "cover": "…",
                "duration": 239, "liked": false, "added": 1794237532857 }],
    "playlists": [{ "id": "pl1794237532864", "name": "晚上听",
                    "bvids": ["BV…"], "created": 1794237532864, "cat": false }]
  }
  ```
  歌单里只存 bvid，标题封面统一从 `songs` 里取。`cat:true` = 这个歌单是「一键按分类建歌单」造出来的，侧栏归到「分类歌单」那一组，不跟自己的歌单混排。
- **「听书」（M-379）**：侧栏「我喜欢的音乐」下面那一项，数据就是库里**唯一一本** `kind:"audio"` 的歌单——`kind` 本身即「固定」标记，不再另加字段。启动/每次 `music_lib_list` 时 `ensure_fixed_audio()` 兜底：没有就建一本；老版本留下的多本 `kind:"audio"` 按 `created` 升序并进最早那本（同 bvid 去重）、名字统一成「听书」、其余删掉。它不进「我的歌单」组，`music_pl_delete` / `music_pl_rename` 对它直接报错；加歌面板选「听书」就加进它，`music_pl_create(kind:"audio")` 也回既有那本、不建第二本。只有从这一页点开的书才记听书进度、出分P 条（`abOpenPl()` 只在 `S.view === 'listen'` 时非空）。
- 分类也在 `<data>/music-lib.json` 里，两条线各一张表：`langs` 是 `bvid → 语种`，`styles` 是 `bvid → 曲风`（都跟歌曲、歌单分开存，同一首歌在几个歌单里也只有一份；值空串 = 未分类）。
  ```json
  "langs":  { "BV1…": "粤语" },
  "styles": { "BV1…": "古风" }
  ```
- 音频缓存存 `<data>/audio/<bvid>.m4a`（文件夹可在设置里改，见 `music-prefs.json`）：放过的歌在播放时顺手写下来（下到一半断开就删残缺文件），下次同一首直接读本地。写完会核对字节数和 MP4 结构（`ftyp` / `moov`、每个盒子不越界），不完整的只留 `.part` 里、不转正；播放前发现本地文件是坏的，就在底栏提示「「歌名」的本地缓存坏了，后半首会断」+「重新下载」，点它删掉重下，不拿坏文件硬播。上限默认 800 MB，超了按文件最后写入时间从旧往新删；侧栏底部显示占用，点「清理」清空（不动歌单）。
- 音乐设置存 `<data>/music-prefs.json`：
  ```json
  { "cache_dir": "", "cache_max_mb": 800 }
  ```
  `cache_dir` 空串 = 用默认的 `<data>/audio`；`cache_max_mb` 0 = 默认 800。
- 分类词典存 `<data>/music-dict.json`：抓一次、离线用。
  ```json
  { "built": 1794300000000, "cats": 14, "count": 7845,
    "entries": { "海阔天空|beyond": { "scores": { "粤语": 3 } } } }
  ```
  键是「歌名|歌手」（已去空白标点、转小写），`scores` 记每个分类被几份歌单收录；查的时候取分最高那个，同名歌被分到两个分类就不算数。
- 有声书的分P 缓存和听书记录也在 `music-lib.json` 里（M-318 / M-319）：
  ```json
  "parts_cache": { "BV1…": { "parts": [ { "page": 1, "part": "片花", "duration": 499, "cid": 845525354 } ], "fetched": 1795400000000 } },
  "listen_log":  [ { "ts": 1795400000000, "bvid": "BV1…", "p": 2, "pos": 756, "title": "…", "part": "1.2&1.3" } ],
  "ab_last":     { "BV1…": { "p": 3, "ts": 1795400000000 } }
  ```
  `parts_cache`：问过的分P 列表 + 问到的日期，7 天内直接用缓存不再问 B 站（M-318）。`listen_log`：听书记录采样点，播放中每 60 秒一条、暂停不落、封顶 10000 条；「听书记录」弹层和时间轴跳播读它（M-319）。`ab_last`：每本书上次听到第几集，点开有声书时决定从哪集放（M-320）。

## 对外接口

| 命令 | 入参 | 返回 |
| --- | --- | --- |
| `music_login_open` | `url?` | `{ok}`，开 B 站登录窗（label `music-login`）；`url` 是登完跳回的地址，从收藏夹歌单点登录时传那本收藏夹（M-245） |
| `music_login_check` | — | `{ok:true,name,face,mid}` / `{ok:false,reason:"waiting"\|"closed"}` |
| `music_login_cancel` | — | `{ok}`，关掉登录窗 |
| `music_login_state` | — | `{loggedIn,cached,cleared,synced,name,face,mid}`，M-516 起以页面真实 cookie 为准：罐读得到但 `SESSDATA`+`DedeUserID` 缺一个就按没登录清我们的记录、都在但记录空就调 `nav` 补回；只有调用失败/拿不到 cookie 字段才回 `synced:"unknown"`（保记录），结论缓存 5 秒（M-251 的 nav 判定另有 60 秒缓存） |
| `music_login_sync` | — | 同 `music_login_state`，强制绕过 5 秒缓存（开账号面板、退出后、开播放层前用，M-516） |
| `music_video_open` | `bvid` | `{ok,created,bvid}`，开/复用后台播放窗装官方视频页（窗口 `music-play`） |
| `music_video_state` | — | `{ok,bvid,ready,paused,t,d,v,muted,err,href}`，播放条每 200ms 轮询（M-250）；M-254 起多 `buf`（缓存段）与 `doc`（页面 readyState），M-256 起多 `loop`/`ended`/`ends`/`watch` |
| `music_video_ctl` | `action`（`play`/`pause`/`seek`/`volume`/`mute`）+ `value` | `{result}`，操作官方 `video` |
| `music_video_show` / `music_video_hide` | `left,top,w,h`（或老 `x,y,w,h`）/ — | `{ok,visible}`，把播放窗摆到指定位置显示 / 收回屏幕外继续出声（M-259 起 `left/top` 是相对外壳客户区，`w/h` 指内容区；`hide` 回读的真实可见性在 `visible`） |
| `music_video_slide` | `left,bottom,w,h0,h1,ms` | `{ok,gen}`，底边钉住的滑出滑回（M-259）：高度 `h0→h1`，逐帧 `SetWindowPos`、`HWND_TOP` 压在主窗上、不抢焦点、只认最新一代；M-262 起这个相对矩形被内核记住，主窗移动/缩放时自己跟随（模块在 `resize` 后按新内容区重算并重发 `show`，宽度恒 `min(内容区,1440)−32`）、最小化时收窗（最小化时点封面回错误「窗口已最小化，先把窗口还原」，别硬摆） |
| `music_video_close` | — | `{ok}`，回收播放窗 |
| `music_video_cookie` | — | `{ok,wrote,failed}`，把 `music.json` 的 cookie 写进播放窗 |
| `music_video_login` | — | `{loggedIn,code,name,mid,vip}`，在播放窗里问一次 `nav` 确认登录态 |
| `music_video_watch` | — | `{watch:1,…}`，在播放窗页里装一次「放完」监听并把 `video.loop` 盖成只读 `false`（M-256，无定时器） |
| `music_embed_attach` | `webview`（默认 `main`） | `{targetId,session}`，给内嵌画面挂一次 CDP session（M-265，诊断/预热用；拿不到 iframe 回 `EMBED_NO_TARGET`，换歌过渡期属正常） |
| `music_embed_state` | `webview` | `{state:{ok,url,duration,currentTime,paused,readyState,volume,muted,ended,buffered,bufEnd,seeking,cookieHasSession}}`，读内嵌画面里那个 `video`（M-265，播放条 350ms 轮询） |
| `music_embed_ctl` | `webview`,`action`（`play`/`pause`/`seek`/`volume`/`mute`/`unmute`）+ `value` | `{result}`，写内嵌画面里那个 `video` 的属性和方法（M-265） |
| `music_real_arm` | `webview` | `{armed,tries,targetId,result:{ok,n,href}}`，给**真视频页**（M-339 之后的画面）装事件推送；内部最多等 ~4 秒让 `<video>` 出现，装好即回，之后靠页面自己 postMessage（M-340）；`result.href` 是装上的那一页地址，用来识别「装进了旧文档」（M-341） |
| `music_real_ctl` | `webview`,`action`（`play`/`pause`/`toggle`/`seek`/`volume`/`mute`/`unmute`）+ `value` | `{result}`，只写真页面里那个标准 `<video>`（M-340） |
| `music_real_state` | `webview` | `{targetId,state:{ok,url,t,dur,paused,ended,seeking,rs,vol,muted,rate,buf,w,h,armed}}`，一次性读真页面状态（对表用，不做周期调用，M-340） |
| `music_like_state` | `bvid` | `{ok,loggedIn,liked,coins,like,coin}`，`like`/`coin` 是总数字（`view.stat`，未登录也给）；未登录时 `liked:false`、`coins:0`、不发要登录的请求（M-257 / M-267） |
| `music_like` | `bvid`, `like`（1/0） | `{ok,liked,code}`，替用户在 B 站点赞 / 取消 |
| `music_logout` | — | `{ok,cookiesRemoved,cookiesFailed}`，清掉账号记录，并把 WebView2 里域名含 `bilibili` / `bilivideo` / `hdslb` 的 cookie 和这些域名的 localStorage 一起删掉，最后重载内嵌页（M-515） |
| `music_cache_info` | — | `{ok,dir,files,bytes}`，本地音频缓存占用 |
| `music_cache_clear` | — | `{ok,removed}`，只删 `<data>/audio/` 里的音频 |
| `music_storage_info` | — | `{ok,root,files,bytes,groups[]}`，按类统计 `music/` 下的占用（音频残留 / 听书字幕 / 书籍信息 / 歌曲库 / 词典 / 迁移留底），前端只画不扫盘 |
| `music_storage_clear` | `key` | `{ok,key,removed}`，只认 `audio` / `subs` / `old`，别的 key 报「这一类不能清」 |
| `music_cache_drop` | `bvid` | `{ok,bvid,removed}`，只删这一首的 `<bvid>.m4a` 和 `<bvid>.part`（坏缓存点「重新下载」时用） |
| `music_check_avail` | `bvid` | `{bvid,state,code,reason}`，问 B 站这条稿件还在不在（`ok`/`dead`/`unknown`）；**界面已无入口**（M-193 撤掉了「查失效」），命令保留、可直接调 |
| `music_prefs_get` | — | `{ok,cacheDir,cacheDirCustom,cacheMaxMB,defaultMaxMB,defaultDir}` |
| `music_prefs_set` | `cacheDir`, `cacheMaxMB` | 同 `prefs_get`；`cacheDir` 空串 = 默认目录，上限限 16~100000 MB；写不进去会报错 |
| `music_cache_pick_dir` | — | `{ok,path}` / `{ok:false,canceled}`，系统选文件夹 |
| `music_search` | `key`, `page` | `{items:[...]}` |
| `music_song` | `bvid` | `{cid,title,author,cover,duration,url,backups,cacheBroken}`；失效稿件回 `{invalid:true,code,reason}`；`cacheBroken:true` 表示本地缓存不完整 |
| `music_parts` | `bvid` | `{ok,total,parts:[{page,part,duration,cid}],cached?}`，多P 列表（M-317）；M-318 起 7 天落盘缓存，命中不发网络请求、回 `cached:true`，网络失败退回过期缓存 |
| `music_subtitle` | `bvid`、`cid`(可省) | `{ok,state:"ok"\|"none"\|"need_login",cid,lan,count,lines:[{from,to,t}]}`，这一集的 AI 字幕（M-371）；走 `x/player/wbi/v2`，正文在 `aisubtitle.hdslb.com` 必须带登录 cookie；模块记录里没 cookie 时从 WebView2 cookie 罐里捞 |
| `music_real_dur` | `bvid` | `{ok,map:{page:秒},pending,total}`，每一集真能播多长（读音频流头量出来的，缺的后台排队量、存 `books/<bvid>/audio.json`）（M-412） |
| `music_song_refresh` | `{ bvid }` | 切歌时单独确认这一首能不能放：更新标题/歌手/封面/时长/播放量，并写回 `dead` 与 `reason`（`gone` 已失效 / `upower` 充电专属 / `login` 需登录 / `vip` 大会员专属 / `preview` 预告，空串＝能放），`label` 是对应中文（M-413、M-418、M-419；`interactive` 互动视频那一档 M-421 已删） |
| `music_transcript_info` | `bvid` | `{ok,exists,src,lan,episodes:[{ep,src,title,lines,real,beyond}],eps,lines,file}`，这本听书有没有全文、一共几集（M-390/391） |
| `music_transcript_lines` | `bvid`、`ep`、`from`、`limit` | `{ok,exists,ep,src,title,total,from,lines:[{sec,time,text}],next}`，一页页取，`next:0` 到底 |
| `music_transcript_find` | `bvid`、`q`、`limit` | `{ok,total,eps,hits:[{ep,sec,time,title,text,before,after}]}`，搜整本、只报不跳 |
| `music_transcript_export_start` | `bvid` | 内核后台线程逐 P 取官方字幕、整本原子重写 `transcript.txt`；已在导回 `already:true`（M-391） |
| `music_transcript_export_status` | `bvid`(空=全部) | `{ok,running,done,total,curEp,curTitle,lines,failed,stopReason}`；空 `bvid` 回 `{ok,count,running:[…]}`（M-391） |
| `music_progress_set` | `bvid`, `p?`, `secs` | `{ok,key,secs}`，记「听到哪了」，key 是 bvid 或 `bvid:pN`（M-317） |
| `music_progress_get` | `bvid`, `p?` | `{ok,key,secs}`，没记过 `secs:0`；整张表随 `music_lib_list` 的 `progress` 一起给（M-317） |
| `music_listen_log_add` | `bvid`, `p?`, `pos`, `title`, `part` | `{ok,ts,count}`，落一个听书记录采样点（M-319）；时间戳内核打，同 bvid+P 30 秒内去重，封顶 10000 条 |
| `music_listen_log_get` | `limit?`（缺省 500，上限 10000） | `{ok,total,items:[{ts,bvid,p,pos,title,part}]}`，新→旧倒序（M-319） |
| `music_listen_log_clear` | — | `{ok,cleared}`，清空听书记录；不动「接着听」的进度（M-319） |
| `music_listen_last` | `bvid` | `{ok,p,ts}`，上次听到第几集（没听过 p:0）；采样落点时更新，清空记录不清它（M-320） |
| `music_lib_list` | — | `{songs:[…], playlists:[…]}` |
| `music_lib_add` | `bvid`, `playlist?` | `{ok,added,total}`；不在资料库就现取元信息（M-397 起顺手记下 `stat.view` 进 `play`）；带 `playlist` 时歌排到该歌单第一首 |
| `music_play_fill` | `limit?`（默认 40，1~200） | `{ok,tried,got,left,total}`；给库里 `play` 还是 0 的歌补播放量，走入库同一条 `wbi/view` 取 `stat.view`（M-397） |
| `music_lib_remove` | `bvid` | `{ok,total}`，同时从所有歌单里移出 |
| `music_lib_like` | `bvid`, `liked` | `{ok,liked}` |
| `music_lib_setdur` | `bvid`, `duration` | `{ok,changed,duration}`；只改时长。M-322 用来把老记录里「多P 各P 相加」的时长改成这一 P 自己的 |
| `music_pl_create` | `name`, `kind?`（空=普通歌单，`audio`=固定那本「听书」） | `{ok,id}`；M-379 起 `kind:"audio"` 不再新建第二本，回既有那本的 `{ok,id,fixed:true}` |
| `music_cat_playlists` | `dim`（`lang` / `style`）, `pl`（这次选的歌单 id，空=整个库） | `{ok,count,items}`；在这个歌单范围内，每个非空分类各建/补一个同名歌单，不混别的歌单的歌 |
| `music_pl_delete` | `id` | `{ok}`；固定那本「听书」报错「是固定歌单，不能删」 |
| `music_pl_add` | `id`, `bvid`, `alias?`, `singer?` | `{ok}`；歌不在资料库会先补进去；新加入的歌排歌单第一首；`alias` 是显示名（导入时形如「原歌名 · 视频标题」），`singer` 是歌手名（M-142，都只在库里没记过时写入） |
| `music_rename` | `bvid`, `name` | `{ok,alias}`；改一首歌的显示名，传空串恢复视频原名 |
| `music_pl_remove` | `id`, `bvid` | `{ok}` |
| `music_import` | `text` | `{ok,added,skipped,failed:[{bvid,why}],total}` |
| `music_pl_rename` | `id`, `name` | `{ok}`；固定那本「听书」报错「是固定歌单，不能改名」 |
| `music_fav_folders` | — | `{folders:[{id,name,count}]}`，读账号自己的收藏夹列表 |
| `music_fav_items` | `id`, `page` | `{items:[…], hasMore}`，单个收藏夹的一页 |
| `music_fav_import` | `id`, `name?` | `{ok,id,total}`，整份收藏夹搬成同名歌单（最多 40 页） |
| `music_fav_import_link` | `link` | `{ok,id,name,total,added}`，按收藏夹链接导入（公开即可，最多 200 条）；`name` 是收藏夹自己的名字（M-195 加的，前端拿它写「已导入《…》N 首」） |
| `music_fav_sync` | — | `{ok,added,playlists:[{id,name,status,added,total,human?}]}`，把带 `src` 链接的歌单跟收藏夹对一次：只补本地没有的歌，**不删**；`status` 是 `ok`/`need_login`/`private`/`net`/`no_fid`/`error`，非 `ok` 时 `human` 是给用户看的那句话（M-195 / M-245） |
| `music_lang_set` | `items:[{bvid,lang}]` | `{ok,n}`，写语种；`lang` 空串 = 未分类 |
| `music_style_set` | `items:[{bvid,style}]` | `{ok,n}`，写曲风；和语种分开存，互不影响 |
| `music_rank_periods` | `listType?`（默认 1） | `{list:[{id,period,time}]}`，音乐榜的期数，新的在前 |
| `music_rank_list` | `listId` | `{items:[{rank,title,singer,album,cover,heat,bvid,vtitle,up,duration,play}]}`，一期 20 首；`bvid` 是代表作视频 |
| `music_new_songs` | — | `{items:[{title,singer,cover,bvid,play,wish,when}]}`，音乐中心「新歌速递」（推荐页左上那张窄卡）；接口回空就是空数组（M-199，已实测） |
| `music_hot_week` | — | `{period,items:[{rank,title,singer,album,cover,heat,lastRank,changes,isNew,bvid}]}`，音乐中心**当前期**周热度（只回 5 条、`mv_bvid` 常为空，播放时先按歌名搜）；M-199 返工后只用来给「音乐榜」最新一期叠涨跌箭头，名次与切期走 `music_rank_periods` + `music_rank_list`（已实测） |
| `music_zone_tabs` | — | `{ok:true,tabs:[{key,name}]}`，音乐区八栏的 key 与名字（原创/翻唱/演奏/VOCALOID/电音/音乐现场/MV/音乐综合），rid 表在内核里、前端不写死（M-202，已实测） |
| `music_zone_rank` | `{zone:"original"}` | `{ok:true,key,name,rid,items:[{rank,title,up,play,cover,bvid,duration,zone}]}`，该子分区这一周的排行（最多 10 条，条数以接口当天为准）；`zone` 认不出按原创；拉不到回空数组（M-202，已实测） |
| `music_home_feed` | — | `{ok:true,total,pool,items:[{bvid,title,author,cover,duration,play,fav,pubdate}]}`，首页那屏歌卡：取音乐区总榜、只留时长 60~600 秒、每次调用洗牌取 20 条（批内不重复，不足 20 照实数给）；`total` 是总榜条数、`pool` 是筛完时长能挑的条数（M-235，已实测） |
| `music_tag_batch` | `bvids:[…]`（最多 60） | `{ok,tags:{bvid:[标签…]}}`，读 B 站视频自带的标签，逐首之间有 110ms 间隔 |
| `music_dict_status` | — | `{ok,built,count,cats,dir}`，本地分类词典的状态 |
| `music_dict_build` | `perCat?`（默认 10，1~12） | M-396 起后台跑、立刻返回 `{ok,started}`（已在跑就回当前进度），每个分类抓前 N 份公开歌单建词典；进度看 `music_dict_progress` |
| `music_dict_progress` | — | `{ok,busy,done,total,count,err}`，抓词典的进度快照（`done/total` 是分类批数，`count` 是已收条数） |
| `music_dict_classify` | `dim`（`lang` / `style`） | `{ok,items:[{bvid,val}],sample,hit,total,count}`，只给出建议，不写库 |
| `music_shot_pick` | — | `{ok,path}` / `{ok:false}`，系统选图框（单选） |
| `music_shot_pick_multi` | — | `{ok,paths:[…]}`，多选，顺序即选择顺序 |
| `music_text_entries` | `text` | `{items:[{title,artist}]}`，一行一首，自动清洗与拆分 |
| `music_link_entries` | `url` | `{ok,source,name,count,items:[{title,artist}]}`，贴外站歌单链接读整份；`source` 为 `qq` / `kugou` / `netease` / `qishui` |
| `music_ocr_shot` | `path` | `{ok,lines,count,items:[{text,title,artist}]}`，识别歌单截图 |
| `music_match` | `title`, `artist` | `{ok,found,score,item?,reason?}`，去 B 站搜最像的那首；歌手对不上时 `reason:"artist"` |
| `open_url` | `url` | `{ok}`，用系统默认浏览器打开链接（导入结果的「原视频」用），只收 http/https |

两条 HTTP 代理（不是 API，给 `<audio>`/`<img>` 直接用）：

- `GET /__dali/audio?u=<百分号编码的真实地址>&b=<bvid>`：补 `Referer`/`Cookie`，按浏览器发来的 `Range` 转发，**边收边发**；响应固定带 `Content-Length`（上游回分块、没长度时从 `Content-Range` 的总长补），带 `Range` 时回 `206` + `Content-Range` + `Accept-Ranges`。带 `b` 且这次是从头下整首时，顺手写进本地缓存；命中缓存且结构校验通过就直接读文件、不再请求上游，校验不过就删掉重下。
- `GET /__dali/img?u=<...>`：同一套逻辑，给封面图用（不补 Referer 会 403）。

## 关键实现

- **登录取 cookie**：窗口开的是 `https://passport.bilibili.com/login`，登完用 `webview.cookies()` 读这一窗的 cookie，只留 `SESSDATA`/`bili_jct`/`DedeUserID`/`DedeUserID__ckMd5`/`buvid3`/`b_nut`/`sid` 这几个，域名必须属于 `bilibili.com`。没有 `SESSDATA` 就继续等。
- **WBI 签名**（`src-tauri/src/music.rs`）：请求 `x/web-interface/nav` 拿 `wbi_img.img_url`/`sub_url`，各取文件名拼起来，按 64 位打乱表重排取前 32 位当 mixin key；参数按 key 排序、过滤 `!'()*`、加 `wts`，拼上 mixin key 算 MD5 得 `w_rid`。MD5 是自己写的（不引依赖）。
- **网络层**：WinHTTP（`windows-sys` 的 `Win32_Networking_WinHttp`），不引任何第三方 HTTP 库。`HttpStream` 把 WinHTTP 的读句柄包成 `Read`，这样 tiny_http 能直接把上游的字节流转给浏览器——一首歌几 MB，整段缓冲会让播放器等好几秒才开始。
- **取流**：`x/web-interface/wbi/view` 拿 `cid`，再 `x/player/wbi/playurl?fnval=16&fourk=1` 要 DASH，从 `dash.audio` 里按 `30280(192k) > 30232(132k) > 30216(64k)` 选最高的一轨，`baseUrl` 当主线路，`backupUrl` 排后面。
- **容错与断流（M-254 起）**：声音由 B 站官方播放器出声，没有「备选线路」可换，旧那套「换线路重试（1/2）」连同计数已经删掉。`<audio>` 报错或播放器结构没了（`ready:-1`）就停在那首，底栏只写一句「「歌名」播不了」+「重试」；断网时写「网络断了，「歌名」还没缓存到本地，连上网再点重试」。等数据时**不写字**，只在播放条左边转一圈。浏览器对「声明了完整长度、但中途不再来数据」的响应**不报错**（只会一直 waiting），所以另有一个看门狗：播放中 `currentTime` 超过 2.4 秒没前进就按播不了处理，计时从「最后一次真的前进」算起。
- **代理必须多线程**：`/__dali/audio` 的请求在 `kernel/server.rs` 里直接 `std::thread::spawn`，否则一条音频流会把整个 API 服务（含所有模块的轮询）堵住。

- **导入只认 BV 号**：把整段文本里的 `BV` + 10 位字母数字抠出来去重，逐个走 `wbi/view` 补元信息；失败的不静默丢，回在 `failed` 里让界面说清楚。
- **分类两条线怎么分**：进去先调 `music_tag_batch` 读这批歌的 B 站标签（`x/tag/archive/tags?bvid=`，一次最多 60 首，逐首 110ms 别被风控），按两张词典映射——语种（粤语/国语/日语/英文/韩语/纯音乐）、曲风（流行/摇滚/电子/古风/说唱/民谣/爵士/古典/纯音乐/ACG）；标签没命中的查本地分类词典（见下一条），最后才按标题里的字猜（`styleSug`、`langSug`，纯音乐优先判断，免得「钢琴版」被抢走）。已经分过的行绝不被覆盖，`startClassify` 只处理「未分类」。两条线的值分开存（`langs` / `styles`），改一条不影响另一条。
- **分类词典怎么建**：`music_dict_build` 拿 14 个分类名（粤语/华语/日语/英语/韩语/轻音乐 + 摇滚/电子/国风/说唱/民谣/爵士/古典/二次元）去 `music.163.com/api/playlist/list?cat=` 找歌单，按播放量取前 N 份，再用 `ne_fetch_playlist` 取全量歌名歌手，键写成「歌名|歌手」累加分类票数。歌单名本身就是分类标签，不用猜。
- **词典怎么查**：三级匹配——先整键（歌名+歌手）；对不上只按歌名精确查（同名歌分到不同类就不算）；再放宽到包含关系（「周杰伦 - 晴天」里认出「晴天」），长歌名优先、至少两个字，反向收窄时要求自己的歌名 ≥3 字，免得短名乱配。只回建议，写库仍走 `lang_set`/`style_set`，你改过的永远以你为准。
- **首页卡片**：`homeView()` 拼三张 `.card`，两张列表卡各取前 10 条，`S.homeAll` 记「展开的是哪张」，卡片右上「查看全部 N 首」/「收起」切换整表。榜单行用 `data-b`（B 站视频号）定位而不是下标——榜单里有条目没有代表作视频，按下标会错位。
- **随机播放要能看见当前行**：`playIndex` 成功后按当前 bvid 在列表里找行，`scrollToCur()` 把它滚到可视区中间并加高亮。随机模式下队列和列表是两回事，绝不能拿「队列下标」去高亮「列表」。

- **热歌榜**：`music_rank_periods` → `toplist/all_period`（年份 → 期数），`music_rank_list` → `toplist/music_list?list_id=`，每首只取 20 条里的 `rank / music_title / singer / heat / creation_bvid / creation_duration / creation_nickname`；点行时用的是 `creation_bvid`（代表作视频），走正常的取流。二创榜（`list_type=3`）的 `creation_bvid` 实测是空的，所以只做了全站榜（`list_type=1`）。
- **截图导入怎么认**：GDI+ 解码图片（不引新依赖），高图切成 1800 像素的块、块间重叠 80 像素，逐块丢给系统自带中文 OCR（`zh-Hans`），y 坐标加回全局、块间重复行按「文本相同且 y 差 < 24」去掉。配对规则：行内有 ` - ` / ` | ` / ` · ` 这类分隔符就左右切；否则看下一行——间距 < 行高 2.4 倍、≤ 24 字、本身不带分隔符，就当歌手。中文 OCR 按单字给词，所以汉字之间夹的空格要合掉（`请 记 住 我` → `请记住我`）。
- **外站歌单链接**：读公开歌单，不碰账号里的私人数据，**四家全都不需要登录**。网易云走 `/api/v6/playlist/detail?id=`（老的 `/api/playlist/detail` 对「我喜欢的音乐」一律回 `20001`，反而读不到；v6 只回前几首 + 全部 `trackIds`，剩下的按 200 一批用 `/api/song/detail?ids=[…]` 补齐，那边歌手是 `artists[]` 老结构）；QQ音乐走 `c.y.qq.com/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg?disstid=`，必须带 `Referer: https://y.qq.com/`，否则回 `invalid referer`，手机 App 分享出来的 `i2.y.qq.com/...playlist.html?id=` 链接也认；酷狗走移动端 CDN `mobilecdn.kugou.com/api/v3/special/song`，必须用 **http**（https 证书在这台机器上不信任）、按 `page`/`pagesize` 翻页，且它的 `filename` 是字面 `\uXXXX` 双层转义，得自己还原；汽水音乐先把分享短链 `qishui.douyin.com/s/…` 跟 302 拿到 `music.douyin.com/qishui/share/playlist?playlist_id=…`（WinHTTP 不自动跟 3xx，得自己读 `Location`），再 `POST beta-luna.douyin.com/luna/playlist/detail`（头 `User-Agent: Luna/19.1.0 Android`，体 `{"playlist_id","cursor","count":200}`），按 `has_more`/`next_cursor` 翻页，歌名歌手在 `media_resources[].entity.track_wrapper.track`（或 `video_wrapper.video`）里。
- **导入的清洗规则**（截图与文本共用）：`strip_index` 剥行首勾选框、序号框（`[]`、`【2】`、`1.`、`- `，其中 `【粤语】` 这种有内容的括号保留）和行尾 `…`/`...`；有 ` - ` / `｜` / ` · ` 就左右切歌名歌手，没有就用「最后一个空格」切（右侧 2~24 字、左侧不以数字结尾才算），再不行整行当歌名。
- **怎么算「找到」**：搜「歌名 歌手」第一页 20 条，歌名和 B 站标题做相似度（占 70 分）——一方完整包含另一方时，按「多出来多少字」扣分（每字 3%，最多扣 45%），否则算二元组重合率；歌手拆成一个个名字（`、` `/` `&` `feat.` 都算分隔），任意一个出现在标题或 UP 主名里再加 20 分，**歌手对不上就不收**——同名的歌太多了，只看标题会认错（「痛彻心扉」在网易云是张敬轩的，B 站搜出来的是别人的 DJ 版）。标题带「伴奏 / 纯音乐 / KTV / instrumental / 钢琴版 / 吉他版 / 小提琴版 / 舞蹈版 / 演奏 / 翻唱 / cover / 串烧」这类字的那条不当首选，只有当别的都不行才拿来兜底（原歌名自己就带这些字时不算）。歌手一个都没对上的那条会回 `reason:"artist"`，界面显示「搜到同名的了，但歌手对不上」。给了歌手时 52 分算找到；没给歌手时相似度要 0.85 以上（只差几个字），短歌名干脆不配。
- **没找到的会再补搜一次**：整轮跑完，所有「没找到」的隔 900ms 再补跑一遍。B 站搜索偶尔回 `v_voucher`（要人机校验）会被误判成没有，补一遍能救回一部分；补完还是没有才是真没有。
- **搜索被风控时**：B 站时不时不回结果，而是回 `{"v_voucher": "..."}`（要人机校验）。`search` 依次试「带 cookie 的 wbi 搜索 → `search/all/v2`（不用签名）→ 匿名 wbi 再试一次」，整轮还拿不到就把这首歌标成「没有」，可点「重新匹配」再来一遍。逐首之间留 160ms 间隔，别让 B 站把整轮当刷接口。
- **导入列表能试听**：每条找到的歌都带封面、UP 主、时长和一个「试听」；点它就当场播这一首，底部栏跟着显示，播完就停，不会把正在播的队列顶掉（`S.preview` 标记，`ended` 时直接停）。
- **导入页的后台回调不抢视图**：匹配是异步的，用户中途点回歌单也得能看。所有异步回调里都走 `shotPaint()`（`S.view === 'shot'` 才重画），否则会把正在看的歌单页刷成导入页。
- **主题跟随系统**：模块不写死颜色，全用 `design/tokens.css` 的语义变量。启动时先看 `localStorage['dali:theme']`（外壳存的选择），没设过就看 `prefers-color-scheme`；之后跟着外壳发来的 `{type:'dali:theme'}` 切换。

- **显示名与右键改名**：导入建单时给每首存 `songs[].alias`（「原歌名 · 视频标题」），列表和底栏优先显示它；右键任意一行就地改名，写回 `alias`。
- **右键还有「跳转原视频」「重新搜索」**（M-133）：跳转用默认浏览器打开 `https://www.bilibili.com/video/<bvid>`；重新搜索在这首歌**正下方**插一个候选框，用「歌名 歌手」再搜一遍，列最多 6 条别的源（已经在资料库里的自动剔掉），点一条试听（走 `S.preview`，不碰正在播放的队列），点右边「应用」调 `music_swap_bv`——歌名、封面、时长、播放地址都换成新的，**`alias`（自定义名）与 `singer` 会被清空、失效标记复位**（M-415：换源就是换了一条别的视频，歌名与 UP 都跟新源走），收藏 / 添加时间 / 歌单位置不动，所有歌单一起换；换失败原曲不动。框是列表里的普通节点，列表一重画就跟着消失，按 Esc 或点「收起」也能关。
- **切模块不停**：音乐页面常驻在壳的 `#hold` 里，切走只 `display:none`、不销毁，所以音频继续放，回来还是同一首。代价是壳一刷新（热重载）音乐就重来。
- **响度归一化**（设置 → 模块设置 → 音乐，默认关）：`createMediaElementSource` 接一条 `GainNode` 链，播放时每 500ms 取一次 Analyser 的 RMS，把增益慢慢调到「目标 0.12 / 实测 RMS」，只压不放（增益上限 1）。测到的均值按 `dali:loud:<bvid>` 存 localStorage，下一回开始就按它起准。

- **播放模式是一个按钮**：底栏中间那个循环图标点一下换一种——列表循环 → 单曲循环 → 随机 → 回到列表循环，选中的存 `localStorage['dali:music-mode']`，重开音乐还在这个模式。单曲循环优先：放完原地重播。图标在非「列表循环」时点亮成强调色。
- **随机播放是整轮洗牌队列**（M-132）：开随机那一刻用「本次运行的固定种子 + 轮次」把当前列表洗成一整轮顺序，存进 `S.plan`（预取和切歌读的是同一份，不会预取 A 播 B）；之后严格按队列走，一轮里每首只出现一次，走完才洗下一轮，新一轮第一首不会是刚放完那首、顺序也不会和上一轮一模一样。上一首按 `S.hist` 里记的播放历史退、下一首再用 `S.fwd` 照原路走回来，都不重新抽；手动点某一首才算另起一条路。关随机、切歌单、换模式都会把队列和历史清掉，回到列表原顺序；原始 `S.items` 只读不写，洗牌只动下标副本。
- **缓存设置存哪**：`<data>/music-prefs.json`（`cache_dir` / `cache_max_mb`），`PREFS` 有一层内存缓存，写盘后马上生效。改目录时会先试建文件夹、写一个 `.dali-write-test` 再删掉，写不进去直接报「这个位置写不进去，换个位置试试」；改完顺手 `prune_cache()` 按新上限收一次。
- **音频缓存**：`/__dali/audio` 带 `b=<bvid>` 时才缓存。判断「整首」有两个条件——请求没带 `Range` 或带的是 `bytes=0-`；响应是 200，或 206 且 `Content-Range` 的起点是 0、长度等于总长。满足就包一层 `CacheTee`：读多少写多少、同时记已写字节；读到结尾只有「已写字节 == `Content-Length`」**且** MP4 结构走查通过（`ftyp` + `moov`、每个盒子不越界）才把 `.part` 改名成 `<bvid>.m4a`，不满足就删掉 `.part`；播放器中途关掉（Drop）也删。命中缓存时先用同一套结构检查，坏了就删掉重新下；通过才 `serve_cached`，它自己解析 `Range`、`Seek` 后只回那一段，所以拖动是毫秒级。
- **未缓存的歌也能拖**：起播那次浏览器不带 `Range`，回源时一律补一条 `Range: bytes=0-`，上游回 `206` + `Content-Range` 就拿到了整首总长；响应再用 `with_chunked_threshold(usize::MAX)` 强制写出 `Content-Length` 并回 `Accept-Ranges`，播放器才认定这条流「整首可跳」。拖到没下过的地方就带着 `Range` 现场回源，边下边播。浏览器坚持认为不可跳时（`au.seekable` 为空或跨度 ≤0.5 秒），点进度条不硬拖，只提示「这首还在下载，听完一遍就能拖」，绝不悄悄跳回 0:00。

## 已知限制

- **必须登录才有高音质**：不登录也能放，但只有 64k 一档，且部分视频直接不给流。
- **只能听音频轨**：纯音乐、翻唱、live 都能听；但「视频里才有的东西」（画面、字幕）没有。
- **版权与大会员**：`playurl` 返回 `-10403` 这类错误时，这条就是不给听，本模块没有绕过手段，也不打算加。
- **失效视频会自动跳过**：轮到的视频已失效（稿件被删、不可见）时，自动跳下一首并提示「「歌名」已失效，已跳到下一首」；一路全是失效就停下说「这些歌都失效了，N 首全都放不了，先停这儿」，不无限重试；单曲循环模式下不跳走，只提示「单曲循环不往下跳」并给「跳过这首」。手动点一首失效的，2 秒内出同样的提示，不会干转圈。
- **播不了只停不重连**：没有换线路这回事了，出错就停在那首给「重试」，不自己偷偷从 0:00 再放一遍，也不无限重连。
- **B 站风控时可能取不到视频信息**：搜索回 `v_voucher`（要人机校验）或取流回 `-352` 时，这首会显示「没找到」或「播不了」，隔一会儿点「重试」或重新搜；导入匹配也会因此多跑一遍补搜。
- **「导入 BV 号」暂时没有入口**：页面和接口还在，侧栏没有按钮，按 BV 号加歌现在做不到（见上面「做什么」）。
- **第一次听要等取流**：没缓存过的歌切过去要现取流（约 0.6~1.5 秒），连播时会有短暂间隙；听过的歌走本地缓存，切回去基本瞬间出声。
- **缓存不区分音质**：同一个 bvid 只存一份，账号音质变了也不会重下；想换就在侧栏点「清理」（或设置里的清理缓存）清掉再放一次。换缓存文件夹不会搬旧文件，旧目录里的 `<bvid>.m4a` 要自己删。
- **历史坏缓存会被拦下**：老版本会在断流时把半截文件改名成正式缓存。这些文件现在播放前就能识别出来，给「重新下载」；不点它就一直不会拿坏文件播。要一次性清掉，还是侧栏「清理」。
- **自动分类靠三样东西**：B 站标签 → 本地分类词典 → 标题里的字。三样都命不中就是「未分类」，排最上面标红等你点——猜错比漏掉更烦人，所以不瞎猜。
- **词典的覆盖率也就一半上下**：词典是从网易云公开歌单抓的，中文老歌、翻唱、B 站原创视频对不上名（入库时记的是 UP 主，不是歌手）。实测用户库里语种能补 55 首、曲风只能补 26 首；而且旧歌、冷门歌基本查不到。
- **标签覆盖率有限**：很多翻唱、老歌、纯音乐上传时不打标签，`music_tag_batch` 一次也只读 60 首（多了会被风控），所以第一次自动分完通常还剩一大半未分类，得靠「一键归类」或手动点。
- **截图识别有天花板**：中文 OCR 会把小字认错（`晴夭`、标点丢失），歌手和歌名在一行里又贴得很近时可能配错；认错的可以在列表里不勾，或事后再改。
- **链接导入只认公开歌单**：QQ音乐、酷狗的「我喜欢的」这类私人列表，链接贴进来读不出歌，会直接报错；这两家没有做登录，要自己的私人列表只能复制文字粘到「文本」页签。网易云、汽水音乐不需要登录——网易云 `v6/playlist/detail` 匿名就能读自己的「我喜欢的音乐」，汽水的 Luna 接口对分享出来的歌单一律给读。
- **导入上限 200 条**：按链接导 B 站收藏夹只翻 10 页，超过的部分不导；外站歌单没有条数上限，有多少读多少（汽水单页 200，最多 30 页）。
- **没有播放历史**：听过什么都没记。AI 推荐按需求没做。
- **`buvid3` 会过期**：游客指纹失效时取流可能失败，重新登录一次即可。

## 规划：情绪 / 曲风的自动打分（未实现）

语言、曲风两条分类线已经做了（见上面「关键实现」），现在剩下的是「机器听音频打分」这一层。

曲风和情绪是两件事：曲风是客观分类（摇滚、电子、民谣），情绪是主观感受（伤感、治愈、燃），一首歌可以又伤感又治愈。要做只能给每首打几个 0~1 的分，不能像语种那样一栏一栏硬分。

候选都是本地离线跑的小模型：YAMNet（约 17MB，AudioSet 自带 Rock/Pop/Jazz/Classical 与 Happy/Sad/Tender 这类标签，Apache 2.0，CPU 也快，首选）、Essentia MTG（happy/sad/aggressive/relaxed/party，但 Windows 集成麻烦、非商用）、CLAP（600MB+，能用任意词，但慢）。

代价说清楚：曲风大概七八成准、情绪六七成且跟人感觉不一致；要先把缓存里的 m4a 解成波形（纯 Rust 解码，不装 Python），再接模型推理，代码比分类重一层。所以真做也是「机器给分 + 可以手动改」，不做死分类。

### B 站「音乐实体」可以当加分项

B 站视频如果挂了站内曲库的音乐条目（评论区那块「🎵 发现《…》」），播放页数据里就有官方给的标准歌名/歌手，比标题猜得准。这是**加分项**：有就用，没有就回到标题 + 搜索打分。该接口没有公开文档，需要先抓一次确认字段，抓不到就不依赖它。
