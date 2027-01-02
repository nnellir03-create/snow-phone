# 网页入口与前端模块

[模块索引](MODULE_INDEX.md) · [日历](CALENDAR.md) · [网页行为与性能](WEB_PERFORMANCE.md)

## 入口与资源

账号版从「角色行为 → App 工具与权限」进入通讯录，选择角色后展开「角色权限」。[角色主页](../frontend/characters.js)集中显示本次会话的[增强私聊推理](ACCOUNT_AGENT_TOOLS.md#本轮工具反馈与增强决策)、当前角色的现实感知、[App 工具](../frontend/tool-binding.js)和后台任务。App 总开关保持全局作用，关闭会撤销所有角色的 App 权限。角色行为页不再重复显示该开关。权限分组只改变展示，不改变存档字段、角色授权或默认值。

### 私聊待发送队列

[选择附件](../frontend/chat-extras.js)后，输入框已有的文字先入队，图片、拍摄或文件按选择顺序跟在后面。可以继续输入，按换行再排一条，点附件查看预览或移除。队列按角色保留在当前页面内，刷新会丢失未发送内容。点发送后才[保存并提交同一轮](../frontend/chat-submit.js)。单独选择表情包仍沿用原行为。

服务版的[文档读取](../frontend/chat-document.js)在浏览器内完成，按需加载本地 PDF.js 和 fflate。支持 UTF-8 TXT、Markdown、可提取文字的 PDF 和 DOCX 正文。每份最多 5 MB、12000 字符，PDF 最多 100 页，DOCX 主文档 XML 最多 2 MiB。不做扫描件识别，不发送原始文档或内嵌图片。发送后提取的文字随消息保存，并作为[本轮附件](API.md#私聊附件)发给模型。读取期间锁定输入和引用，防止后输入的文字插队。读取失败不发送文件名。多图可分别收藏，刷新后重试会按授权读取媒体。见[账号浏览器测试](../server/tests/board-vision.test.mjs)。

### 页面资源

[小手机.html](../小手机.html) 保留文档信息、安装提示、页面容器、资源顺序、存储选择和维护分支。样式按基础、通讯、应用、布局、记忆、覆盖顺序排列。记忆样式按需设置已有 link 的 href，避免改变覆盖顺序。

- 双击文件时，浏览器直接按顺序加载经典脚本。工厂定义不创建应用实例。对话框、[浏览器存储](../storage/legacy-store.js)、[快照维护](../storage/snapshot.js)、[模型客户端](../ai/core-client.js) 沿用原入口。独立版继续提供原有 `go` 入口。
- [Fastify 页面](../server/src/core/app.ts) 在标题后注入账号信息。保留 `<title>Snow Phone</title>` 和末尾独立的 `<script>` 及 `const legacyStore=SnowPhoneLegacyStore.createStore();`。账号版先加载 [SQLite 适配器](../ai/sqlite-page.js)，在模块脚本里完成页面会话与能力配置，等待 `openSnowPhonePage` 后才调用工厂。维护参数 `?maintenance=1` 只挂载快照工具。
- [共享白名单](../snow-phone-music.cjs) 的 `phoneAssets` 列出文件，`phoneScripts` 给出固定的 HTTP 传输分组。服务端只读取登记过的源码，按文件入口的顺序连接静态字节。进程只缓存源码，账号响应仍沿用私有、不存储策略。HTTP 页面使用七组工厂、对话框和启动脚本，共九个 `frontend/` 脚本请求。存储与 AI 资源另计。改动后重启本地测试服务以更新进程内字节。
- 增加工厂时，在 HTML 与分组中按同一顺序各登记一次，接到 [start.js](../frontend/start.js) 的实际消费者。不要拼接来自请求的路径。按需加载的 [阅读器](../frontend/reader.js) 和 [语音分段器](../frontend/calls.js) 从页面 URL 解析，HTTP 和账号入口各有精确路径。Chromium 默认限制本地文件的动态模块请求。语音分段不可用时保留文字回复。

## 情侣空间花园

花园浮窗从 [Noto Serif CJK SC 子集](../frontend/garden/petal-serif.woff2)读取固定标题字形，[水晶](../frontend/garden/shard.webp)用于碎片入口、奖励提示和兑换。独立入口与账号版仅开放这两个新增文件的精确路径。蓝绣球等盆栽的株形和近景光色见[画面与资源](DREAM_GARDEN.md#画面与资源)。

[梦境花园](DREAM_GARDEN.md) 在「种花」页面加载[样式](../frontend/dream.css)和本地 WebP，近景花朵与花台物件按需加载。[生长和碎片规则](../frontend/dream-plants.js)、[场景](../frontend/dream-scene.js)、[声音控制](../frontend/dream-audio.js)与[交互和保存](../frontend/dream-garden.js)均在 social 脚本组。月亮和拱门保持原始宽高比，池水单独适配屏幕。花册和单株页支持滑动或点按箭头翻页。切页或重新渲染时释放上一幅画面的动画帧、尺寸观察和可见性监听。两个本地 MP3 在首次交互时加载，切后台或退出花园时暂停。打开整页时只登记一次角色到访，渲染和重载画面都不会再次登记。

## 状态和生命周期

每个文档有一次装配。工厂参数列出所需能力，相互依赖的功能通过回调或具名访问器延迟取用，私聊仍依赖多个应用提供的具体操作。应用的草稿、请求、播放器和弹窗由各自实例保管。切换页面复用实例，事件委托与定时器在首次装配时注册。

### 账号版并发保存

- [备忘录](../ai/sqlite-page.js)在首次保存时区分缺少列表和明确删除。两个已打开的页面分别添加第一条笔记时，按笔记编号保留双方记录。遇到同一新编号对应不同正文时停止保存。[双页用例](../server/tests/notes-concurrent.test.mjs)覆盖没有列表、空列表和已有笔记。
- [自动换头像](../frontend/reply-media.js)在图片返回后等待在途保存。无关笔记可以先写入，头像提交只更新目标角色。改写或撤回原消息、切换角色、更换头像、账号会话或角色资料改变、换头像权限关闭时放弃旧结果。见[账号并发用例](../server/tests/avatar-concurrent.test.mjs)。
- [花园到访与照料](DREAM_GARDEN.md#触发与保存)会重新核对目标和一次性凭据。[需明确确认的操作](../server/tests/tool-save-boundaries.test.mjs)保留原有保护。购物和外卖不沿用已变化的商品，日历、朋友圈、备忘录追加和背景主题不在确认内容过期后代替用户再次执行。

| 范围 | 状态所有者及退出动作 |
| --- | --- |
| 持久化 | [persistence](../frontend/persistence.js) 持有原存档、版本、保存锁内的读回、待保存计数、延后通知及提交失败处理。装配器用 `fields(read,replace)` 挑选可见和可替换的顶层字段。嵌套对象仍有共享引用，修改须经所属功能的保存流程。阅读、生成、撤回和重试使用原消息引用。 |
| 路由与返回 | [route](../frontend/route.js) 保存页面、角色和历史，记忆页只用 `memoryHistory`。日历和朋友圈只需丢弃已完成的父页面。[history](../frontend/history.js) 优先关闭浮层或对话框，[navigation](../frontend/navigation.js) 处理应用内返回、历史恢复、切角色解绑和进入目标页。安卓独立模式在应用内通过 `CloseWatcher` 接收系统关闭请求，返回桌面后解除监听。普通浏览器和不支持该接口的环境沿用历史返回。[交互测试](../server/tests/phone-interactions.test.mjs)覆盖浏览器关闭请求与历史返回，安卓边缘手势仍需真机验证。 |
| 渲染与事件 | [screens](../frontend/screens.js) 选择目标页面，[appearance](../frontend/appearance.js) 设置主题和设备样式，[render](../frontend/render.js) 依次通知旧视图退出、替换内容和调用挂载方法。[clicks](../frontend/clicks.js) 保持事件优先级，处理器返回 `false` 表示继续分派。[输入](../frontend/input-events.js)、[表单](../frontend/forms.js)、[长按](../frontend/press-events.js) 只在文档装配时接线。 |
| 定时与后台 | [timed-work](../frontend/timed-work.js) 的 `startTimers` 可重复调用。页面离开暂停检查并清掉延后轮询，独立版从页面缓存恢复后重查。账号等待会话恢复事件。保存未完成时只记会话，完成后按当前授权和任务复核。 |
| 记忆 | [binding](../frontend/memory-binding.js) 保持前台选择次序和独立的后台分享频道。[preview](../frontend/memory-preview.js) 保管角色会话和屏幕，挂载后读取，重复挂载复用进行中的读取。离开取消查询及分区读取，已发出的首页计数只让原屏幕消费。切角色使旧历史失效。[图谱](../frontend/memory-network.js) 断开观察器、动画帧与监听。 |
| 角色与私聊 | [角色](../frontend/characters.js) 持有编辑草稿，[消息提交](../frontend/chat-submit.js) 生成原始消息，[聊天任务](../frontend/chat-jobs.js) 管理每个角色的在途任务。[私聊](../frontend/private-reply.js) 按原次序核对会话、授权、记忆和工具，调用[上下文](../frontend/reply-context.js)与[回复草稿](../frontend/reply-draft.js)。保存失败时恢复原消息、反应和角色状态。[历史](../frontend/chat-history.js) 与[播放](../frontend/chat-playback.js) 退出时释放过期视图。 |
| 重开与媒体 | [任务恢复](../frontend/task-recovery.js) 按账号会话、角色、来源及尝试标识复核未确认任务，通过保存模块读回确认。[回复媒体](../frontend/reply-media.js)、[图片](../frontend/images.js)、[语音](../frontend/speech.js) 和[录音](../frontend/recording.js) 分别管理附加内容、缓存与录制取消。 |
| 设置 | [账号设置](../frontend/account-settings.js) 用访问序号忽略旧结果，切页调用[插件](../frontend/account-plugins.js)、[通知](../frontend/account-push.js)的退出方法。[数据管理](../frontend/account-data.js) 在保存中阻止冲突操作。模型配置、预览取消和返回确认见[模型设置](../frontend/model-settings.js)、[语音设置](../frontend/voice-settings.js)与[生图设置](../frontend/image-settings.js)。 |
| 桌面与生活 | [桌面](../frontend/home.js) 保管分页与编辑状态。[日历](../frontend/calendar.js) 保管当前月、选择日、事件草稿及提交锁。[日程](../frontend/daily-work.js) 负责角色日程与日记刷新。[账本](../frontend/ledger.js)、[购物](../frontend/shopping.js)、[外卖](../frontend/delivery.js) 分别处理付款、购物车和订单交互。 |
| 媒体与社交 | [播放器](../frontend/player.js) 按消息身份重新定位播放卡片，离开时按原规则缩小或停止。[音乐界面](../frontend/music-view.js) 保留列表与搜索返回位置。[论坛](../frontend/forum.js) 退出清理草稿，[朋友圈](../frontend/moments.js) 管理动态，[情侣空间](../frontend/together.js) 关闭面板，[查手机](../frontend/inspection.js) 结束访问计时。[阅读](../frontend/reader.js)、[世界书](../frontend/worldbook.js) 优先处理应用内返回，[备忘录](../frontend/notes.js) 管理编辑与搜索。 |

## 桌面布局与视频

手机模式下，页面从系统安全区下沿开始。普通页面由正文预留安全区，私聊页面随可视窗口单独预留。桌面首张音乐卡片不再叠加顶部间距。桌面浏览器的手机外框不变。

在「设置 → 主题 → 桌面布局」切换应用名称、图标间距和布局锁定。[卡片位置](../frontend/preferences.js)可指定首页、第二页或隐藏。应用推荐布局后，首页放视频、Our Days 和最近消息，第二页放音乐和方形留言板。未选择视频时不占位。原有桌面首次打开不重排。

[长按卡片](../frontend/desktop-gestures.js)或按 Shift+F10 可移页、隐藏或选择互换，再点目标卡片或应用。[布局](../frontend/desktop.js)分开保存卡片页码和混排顺序，保留原应用槽位。锁定后仍能翻页、使用应用和播放音乐。[分页胶囊](../frontend/desktop-layout.css)按实际页数显示圆点，白点指示当前页。

[视频编辑器](../frontend/desktop-video.js)在本机截取、缩放与裁切，输出静音 960 × 440，目标 24 帧/秒，最长 10 秒，成片上限 3 MB。保存到当前浏览器的 IndexedDB，按账号分开，不随设置同步。需浏览器支持源视频解码、画布捕获和 MediaRecorder。卡片可见时循环播放，离屏或切后台暂停。

在主题中可关闭「堆叠视频与纪念日」。默认情况下，已选视频与 Our Days 同页可见时共用一个 960 × 440 比例的卡位。上下滑动、点侧边圆点或按上下键可切换，切到纪念日暂停视频。互换位置时整组移动，单独隐藏或分开放置时恢复独立卡片。时钟沿用原字体和字重。

堆叠首页会将剩余高度的 68% 分给时钟区域。视口高度至少 716 像素、时钟区域宽度至少 310 像素时，默认 Roboto 数字等比放大 25%，字重不变。较小屏幕和其他字体保留原显示大小。

分页白点为无阴影的实心圆。中心间距为 15 像素，透明胶囊随页数收缩。两页可见边框为 52 × 24 像素，四页为 82 × 24 像素。

可从图标、卡片和桌面空白处左右短滑翻页，也可以直接滑动底部分页胶囊。上下滑动堆叠卡片时不翻桌面。音乐滑杆、卡片调整手柄和长按图标拖动保留自己的手势。

## 第二页音乐卡片

在[第二页桌面](../frontend/home.js)的应用网格上方显示[播放器](../frontend/player.js)。[卡片左右边缘](../frontend/layout.css)与第一列和第四列图标的外缘对齐，待机、播放和暂停时保持相同尺寸。

未选播歌曲时显示灰色音符和「未在播放」，上一首和下一首不可用。仅导入歌单或加入播放队列不会自动播放。有待播歌曲时点中央播放键开始播放，空队列时点中央进入「一起听」选歌。右上角的图案仅作装饰。暂停后保留封面、歌名、歌手和进度。点封面、曲名和空白处进入「一起听」，保留原来的队列、进度、暂停状态和共听伙伴。

播放、暂停、切歌、拖动进度、调整音量及喜欢各自独立操作。音量只在本次播放器会话内沿用，设备不支持调节时提示使用系统音量键。网易云喜欢沿用[已登录的音乐账号](../frontend/music-library.js)，本地曲目的喜欢按钮不可用。

卡片独立于原有 28 个应用槽，窄屏可纵向滚动，不改写应用排序。显示卡片时隐藏重复的音乐悬浮按钮。封面加载失败时使用音符占位。关闭界面动效或开启系统减少动态效果时，暂停律动和点赞动画。见[音乐浏览器回归](../server/tests/music-app-browser.test.mjs)。

## 私聊与社交交互

- [私聊时间](../frontend/chat-history.js)按首条消息、相邻消息间隔至少 15 分钟和跨本地日期分组。向左拖动消息可查看右侧时间，松手收起。多段消息按一次发送显示时间，保留气泡下方的原有回执。缺少可靠时间的记录不补写时间戳。
- [聊天边缘](../frontend/layout.css)让滚动中的消息在头像和输入栏下方逐渐虚化，首尾消息保留可读间距。自己发送的普通气泡只在[外投影](../frontend/overrides.css)右侧渐隐，文字、回执、照片和时间不随阴影变淡。见[手机交互回归](../server/tests/phone-interactions.test.mjs)。
- [聊天火花](../frontend/chat-sparks.js)显示在消息列表的角色名旁和私聊顶部头像旁，只有顶部火花打开详情。点亮天数达到 1、7、30、60、100、365 天时依次显示初燃、暖焰、金焰、绯焰、星焰和永恒之焰。账号版读取[服务端统计](API.md#聊天火花)，独立版只用已保存的本地消息。详见[手势及缓存回归](../server/tests/chat-message-browser.test.mjs)和[账号重燃回归](../server/tests/chat-spark-journey.test.mjs)。

- 点击角色回复的「消息操作 → 本轮记忆」会收起操作菜单并打开独立的[本轮记忆窗口](../frontend/message-actions.js)。先展示实际提供的记忆，底部的「召回详情」默认收起。展开后可对照普通长期记忆、参考资料、七天内对话和主动读取，查看初次命中、排除原因和检索耗时。普通检索超时但资料可用时，两者分别显示。长内容在标题下方滚动，关闭后回到聊天。窗口关闭、换角或撤回后不展示迟到的结果。仅渲染后端返回的本轮统计，旧记录不推算。单机导入的旧回复只提示没有记录，账号归档保持只读引用。样式限定在本轮记忆内，不改聊天气泡、发送栏、常驻导航或浏览器存储。见[手机端回归](../server/tests/account-recall-phone.mjs)和[中英文窗口回归](../server/tests/turn-recall-details.test.mjs)。

- [消息操作](../frontend/message-actions.js)和[气泡](../frontend/bubbles.js)共用收藏的上一次确认状态。点击后弹层用 175 毫秒收起，保存成功再绘制爱心，失败沿用现有保存错误提示。分段文字的爱心固定在最后一段，系统减少动态效果和应用动画开关均生效。
- [共用样式](../frontend/overrides.css)为浮窗、弹层及发送栏设置 12 像素背景模糊。常驻导航沿用各页面原有样式，不套用浮窗规则。面板底色和内层按钮分开控制，避免低透明度下叠成白板。发送气泡保持主题色及透明度，气泡和输入栏不加白边。通话设置、转账、位置和购物车栏复用这套样式。[任务收件箱](../server/src/core/task-inbox.ts)通过 CSS 变量继承页面材质。未加载样式、不支持模糊或系统要求降低透明度时保留实底。全屏查看和通话主体保持原样。
- [表情设置](../frontend/preferences.js)按导入顺序保存可编辑名称。表情索引跟随暂存文字段落。编辑合并末尾气泡时，保留这些段落的表情顺序。[私聊上下文](../frontend/reply-context.js)只在允许 App 功能时提供最近至多 64 个命名表情的索引和名称。名称最多 32 个字符，目录序列化后上限 4000 个字符。空名仅供用户自己用。角色回复与[任务恢复](../frontend/task-recovery.js)复核名称、索引和开关，贴在最后一条回复下。恢复提交时以最新存档再次核对表情回应开关和贴纸权限，失效时保留文字。
- [X 论坛](../frontend/forum-posts.js)沿用全局开关和角色授权。刷新回到新帖，保留旧帖，标题和选项卡位于滚动区外。[页面写入](../ai/sqlite-page.js)补齐首次打开时合并所需的初始帖子和作者集合，从两个页面合并预置帖基线，保留双方的新增与删除。
- [朋友圈](../frontend/moments.js)单图按原比例缩放。手动刷新时，同一角色最近两条都带照片或关闭配图时仅发文字，其余轮次由模型选择。

## 修改与验证

- [独立模块测试](../tests/frontend-modules.test.cjs)、[保存测试](../tests/persistence.test.cjs) 与[账号设置测试](../tests/account-settings.test.cjs) 可在没有完整页面时加载实际工厂。使用合成消息、受控返回和失败读写。
- [静态入口测试](../tests/music-entry.test.cjs) 比较分组与原文件顺序和字节，检查未登记路径和跨站拒绝。[账号首页测试](../server/tests/account-open-speed.test.mjs) 核对压缩与入口。[三入口语音测试](../server/tests/voice-module-path.test.mjs) 使用外部脚本并记录实际模块 URL。
- 需要观察闭包时，[浏览器夹具](../tests/phone-fixture.cjs) 在合成响应中定位真实工厂的语法节点，按测试需要暴露指定字段。产品不提供测试读写入口。完整路由与恢复见[账号浏览器](../server/tests/account-browser.test.mjs)、[私聊](../server/tests/chat-message-browser.test.mjs)及[记忆浏览](../server/tests/memory-browse.test.mjs)。
- 旧行为仍有边界。购物或外卖触发整份钱包回滚时沿用 `structuredClone` 快照，未修改消息也可能变成新对象。普通模块交接和私聊回复失败回滚保留消息身份。首次启动仍可能处理原有到期业务，发布须另行核验，禁止用本人数据试跑。

## 窗口 02 本地验证

基线 `dae34bc`，本地产品代码至 `f092049`。Docker 内使用 Node 24.13.0、npm 11.20.0，根目录和 server 按锁文件分别执行 `npm ci --no-audit --no-fund`，Playwright 1.58.2 使用锁定的 Chromium 145.0.7632.6。浏览器仅用新上下文和本地合成服务。下列命令按批次运行，最终各组均退出 0、无跳过，组间有重叠。217 项与 307 项在最后一次记忆挂载调整前执行，调整后重跑相关的 53 项及 360、36 项。未执行远程 CI、真机、真实模型或发布验证。

初测曾出现 HTTP 脚本请求数超限，外部脚本解析语音路径错误，私有入口分段文件返回 404，重复启动注册相同定时器和生成记忆 HTML 时发起读取。保留复现断言，修复后通过。模拟主机遗漏分组、保存失败插桩引用过期、测试副本缺 b1 与 b2 静态资源时也曾退出 1，分别修好夹具和测试环境再复跑。旧版整份钱包回滚的身份限制单独用基线合成例复现，仍保留原事务语义。

```sh
npm --prefix server run build
npm run lint
node deploy/scene-privacy.mjs       # 8/8
node deploy/challenge-site.test.mjs # 合成挑战页、来源和 nonce

# 账号、私聊、恢复、保存、入口与模块 360/360
node --test --test-concurrency=1 tests/music-authorization.test.mjs tests/music-private.test.mjs \
  tests/desktop-startup.test.cjs server/tests/chat-message-browser.test.mjs \
  server/tests/web-tool-receipts.test.mjs server/tests/account-tool-boundaries.test.mjs \
  server/tests/app-tool-executor.test.mjs server/tests/archive-reads-04.test.mjs \
  server/tests/business-apps.test.mjs server/tests/character-output.test.mjs \
  server/tests/direct-app-turn.test.mjs server/tests/inline-app-generation.test.mjs \
  server/tests/joint-context.test.mjs server/tests/music-chat-tools.test.mjs \
  server/tests/openai-parameters.test.mjs server/tests/private-action-map.test.mjs \
  server/tests/private-activity.test.mjs server/tests/recall-budget.test.mjs \
  server/tests/role-app-changes.test.mjs server/tests/role-chat-recovery.test.mjs \
  server/tests/core-browser.mjs server/tests/voice-browser.mjs server/tests/image-browser.mjs \
  server/tests/voice-module-path.test.mjs server/tests/account-open-speed.test.mjs tests/music-entry.test.cjs \
  tests/persistence.test.cjs server/tests/account-idle-window.test.mjs \
  server/tests/task-recovery-lease.test.mjs server/tests/account-daily.test.mjs \
  server/tests/daily-flow.test.mjs server/tests/web-recover-binding.test.mjs server/tests/web-resume.test.mjs \
  server/tests/timed-page-retry.test.mjs tests/account-settings.test.cjs tests/frontend-modules.test.cjs

# 双入口浏览器、记忆、设置、阅读和社交 217/217
node --test --test-concurrency=2 tests/storage-browser.cjs tests/behavior-settings.cjs \
  tests/memory-browser.cjs server/tests/memory-browse.test.mjs server/tests/phone-interactions.test.mjs \
  server/tests/music-app-browser.test.mjs server/tests/account-browser.test.mjs \
  server/tests/ob-memory-center.test.mjs server/tests/private-forum-refresh.test.mjs \
  server/tests/private-moments-refresh.test.mjs server/tests/private-book-import.test.mjs \
  server/tests/business-cutover.test.mjs server/tests/chat-refresh-speed.test.mjs \
  server/tests/desktop-appearance.test.mjs

# 合成账号任务、角色、日历与恢复 307/307
node --test --test-concurrency=2 server/tests/account-tools.test.mjs server/tests/agent-call.test.mjs \
  server/tests/agent-contact-flow.test.mjs server/tests/agent-wake-actions.test.mjs \
  server/tests/amber-browser.test.mjs server/tests/archived-chat-browser.test.mjs \
  server/tests/character-daily.test.mjs server/tests/character-wake.test.mjs \
  server/tests/couple-reading-flow.test.mjs server/tests/navigation-chat.test.mjs \
  server/tests/navigation-refresh.test.mjs server/tests/private-wallet-transfer.test.mjs \
  server/tests/sense-browser.test.mjs server/tests/shop-note-tools.test.mjs \
  server/tests/timed-app-events.test.mjs server/tests/web-chat-exit.test.mjs \
  server/tests/web-recover-media.test.mjs server/tests/web-recover-navigation.test.mjs \
  server/tests/web-recover-reading.test.mjs server/tests/web-recover-timed.test.mjs \
  server/tests/web-timed-conflict.test.mjs

# 工具桥与跨角色权限抽样 36/36
node --test --test-concurrency=2 --test-name-pattern='ACCOUNT daily check-ins|PRIVATE home reads|SQLite character life feeds|all five saved-data|authorized local wallet gifts|notes read, anchored|shares music comments|F303 P2 persisted|B2a browser .* (empty|normal)$|F304F0. browser|legacy date is preserved|manual care and refresh|PRIVATE role controls|F305B garden page' server/tests/browser-tool-bridge.test.mjs

# 记忆挂载变更后定向复验 53/53
node --test --test-concurrency=2 tests/frontend-modules.test.cjs tests/memory-browser.cjs \
  server/tests/memory-browse.test.mjs server/tests/ob-memory-center.test.mjs \
  server/tests/account-open-speed.test.mjs tests/music-entry.test.cjs server/tests/navigation-chat.test.mjs \
  server/tests/navigation-refresh.test.mjs
```

在独立版用 390 × 844 视口和固定时钟打开同一份合成初始状态，等待字体和动画结束，对照基线与本窗口截图。桌面、消息、通讯录、角色资料、聊天、日历、备忘录、设置、行为、朋友圈和个人页共 11 张像素一致。未覆盖所有主题和设备。

在同一测试容器用 [web-account-fixture](../server/tests/web-account-fixture.mjs) 为基线和本窗口页面提供同一账号注入、20 条合成消息与本地网关。两版交替，各场景每版五个全新上下文，从导航开始计到点击消息后角色列表首行可见。前端脚本请求由基线 7 个变为 9 个。无附加延时中位数分别为 230 和 194 毫秒。每次最多六个前端脚本并发等待 60 毫秒后放行时，分别为 329 和 280 毫秒。浏览器拦截绕过缓存，未模拟吞吐量，结果只代表这个合成环境。测量前后合成账号的业务水位一致。
