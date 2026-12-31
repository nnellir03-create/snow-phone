# 情侣空间 · 梦境花园

在已建立的情侣空间里选「种花」。中央花盆用来养当下这一株，池岸留下你们已经养成的花。点右上角看图鉴。角色来过后，花台左边的信封可以读署名便签，右边的缎带袋可以收下角色带来的花种。左下角「便签」保留到访记录、邀请和自动到访开关。

## 养花和移栽

1. 点空花盆选种。初始可选粉玫瑰、铃兰和香豌豆，共 18 种。每移栽一株再解锁一种，直到全部集齐。角色提前发现的种子可以留着等你收下，额外获得的花种不占用养成奖励。
2. 点花盆叫出浇水、沐月和拂尘，长到幼苗后还可修剪。轻点工具或拖到花盆上松手。用手指划过池水会掀起一串波纹，涟漪能推开浮瓣。点水母，它会发亮并向上游。
3. 按浏览器所在时区的自然日计数。两人中先照料的一方记一天成长，另一方同日补上会留下双色标记。初绽后，花瓣上的纹路反映共同照料的日期数、先后顺序和工具。当天重复操作仍有动画。缺席不会扣血或清零，不要求连签。
4. 累计七个照料日后，点花名打开生长记录，选「移入花园」。第七天如果是角色先照料，仍可在移栽前补上自己的花纹。只有用户可以选种和移栽。
5. 每次移栽会在左右岸轮流添一簇花，两侧的花分布在不同的位置。满 16 株后，若有粉玫瑰、铃兰、香豌豆或白山茶，拱廊旁也会逐渐长出花藤。画面保留 24 个花丛位置，后续移栽会与已有花交错生长，池心保持开阔。
6. 点花丛查看这个位置最近移入的一株。图鉴每页九种花，点花可看这一种最新的植株，或预览还未移栽的品种。可以左右滑动花册、花种页和单株大图，也可以用箭头翻页。单株页按移栽顺序切换，保留每一株的花纹、岸别、便签和评语。轻点七日轨迹中的某一天可查看两人的照料。

种花入口只打开梦境花园。旧花盆原样保留在存档中，不参与展示、照料或到访判断，不需要清盆或迁移。

## 梦境碎片与神秘种子

点左上角返回键下方的水晶查看碎片余额。两人在同一自然日照料同一株花可获得 1 枚，同日换盆仍只计一次。每次应邀「一起看水母」再得 1 枚。自由触碰水母只触发光影和音效。

3 枚碎片可兑换一颗神秘种子，随机解锁一种新花。待领取的赠种会保留给你，兑换也不会抵扣移栽奖励。花种集齐后保留碎片余额。余额根据在养、已移栽的双人照料日期和已完成邀请计算，只在确认兑换时增加 `shardsSpent` 并将新花种写入 `found`。载入旧记录无需回填。

## 角色到访

### 每日照料

账号版在页面可见且联网时，每分钟检查已接受的情侣空间。打开页面满一分钟后，有共同花园权限（`garden.read`）的角色可以为当前盆栽每天照料一次。用户当天已照料仍可配对。照料前核对最新业务版本。如果其他页面只改了无关内容，使用新版本继续照料。目标花园有变动时保留已有记录。此操作不调用模型，也不依赖固定间隔、自然节律、主动联系、App 功能总开关或自动到访。关闭网页期间不运行，不补记错过的日期。

### 便签与水母邀请

需要调用模型的到访按情侣空间单独开启。可在为桌面角色播种时勾选，也可在「便签与到访」里开启或关闭。启用后从**下次打开或刷新整个小手机网页**生效。请确认以下条件。

- 当前桌面角色有已接受的情侣空间。
- 该角色拥有共同花园授权（`garden.read`）。
- 已配置可用的全局文字模型。最近明确拒绝、前台私聊占用、已有同角色到访进行中、角色或权限不匹配时跳过。感知判断和主动联系可以与到访并行。不会改用另一个角色。

一次到访只执行一次 `visit_dream_garden`。代码先从当下可用的照料、轻触水母、留言、发现花种和邀请里不重复抽取 1 至 3 项。照料可选浇水、沐月或拂尘。如果盆栽今天还可由角色照料，来访会包含照料。随后最多请求一次文字模型，用角色自己的口吻写一条便签或邀请。模型无法选择操作，无后续对话或自动重试。用量记在「花园到访」下。

有邀请时入口亮起水母。进花园点亮着的水母或「一起看水母」，读署名便签后可随时一起看。邀请和赠种每天各至多一次，未处理的邀请和种子不会过期或被替换。已看过的邀请留在「一起看过的水母」里。

### 触发与保存

- [账号页](../server/src/core/account-page.ts)使用当前 HTML 文档的一次性标识请求 [到访接口](API.md)。标识限时五分钟，单账号服务最多保留 128 个。首次打开时若网页隐藏或离线，会等它可见且联网。页面内切换、切回前台、画面重载和再次联网均不会重复唤醒。
- [服务端](../server/src/core/dream-garden.ts)核验账号、当前桌面选择、授权、存档与当天日期，复用模型配置快照、预算、计量和中止机制。发送所需角色设定、已抽动作、留言重点和适用时的新种子名称。盆栽品种与养成天数不再作为留言的候选花种。近期对话用于本地拒绝检查。允许读取历史时，可用最近的用户发言在本地检索已授权的角色记忆。到访请求只补入选中的记忆，不附聊天原文。查询来源撤回或修改后丢弃过期结果。[说明提示词](../server/src/prompts.ts) `dreamGardenV3` 按邀请、赠种、照料、触碰水母和便签的优先顺序选一个重点，让角色写一行。邀请要明确请对方一起点水母，赠种要写出实际品种。两者同时选中时只写邀请，种子仍按原计划放在花台。回复默认使用英文，界面语言独立。留言须少于 200 个 UTF-16 代码单元，拒绝多行、链接、JSON 和花园工具名。校验邀请用词和种子名称，拒绝明显不符或截断的回复，整次不写入、不补发、不替角色改写。文字规则不能保证识别所有语义偏差。
- [客户端](../frontend/dream-garden.js)校验结果后在副本上一次执行全部动作。[保存通道](../frontend/persistence.js)等待本页正在进行的保存完成，只提交该角色的花园变更。服务端分别为日常照料和模型到访计算操作后整条情侣空间记录的摘要，拒绝夹带的旧盆、图鉴或其他字段变更。旧档已有的字符串 `date` 可以原值带回，不能通过保存情侣空间新增或改写。当前纪念日仍用 `anniversary`。
- 私聊说“去看看我们的花园”，或上一条用户消息已指明双方花园、本条只说“去看看”，会在已有读取权限下先取一次盆栽状态。`dreamGardenChatV1` 让角色根据真实花种和成长阶段自然回复，避免查询清单替代回复。查看不触发自动来访、照料或额外模型请求。明确拒绝、撤回和其他对象仍受读取限制。
- 入口渲染不等待来访。现有网关优先排队私聊，同角色前台请求可中断进行中的来访。保留单步 20 秒、上游 35 秒与客户端 40 秒的限时，付费到访不会轮询。首次隐藏或离线超过页面标识有效期的文档不会补发。
- 到访请求带上现有版本。生成期间本页保存了无关内容或收到主动消息，可以基于已知新版本保存同一份结果。若另一页先提交，[页面事务](../server/src/business/page-routes.ts)会在消费一次性标识前拒绝旧版本。[存储桥接](../ai/sqlite-page.js)只对这种明确的版本拒绝重读存档并最多重新提交一次。原账号存档、会话、角色、情侣记录、授权、最近拒绝、模型修订和日期仍须通过校验。目标变化、权限失效或再次冲突时停止。不会重发模型请求，也不把到访加入下次打开的恢复队列。
- 连接中断后先按原操作编号和摘要核实回执。仍未确认时只追加一次只读查询，绝不重发结果未知的写入。服务端在事务提交后确认到访账单。待保存标识按会话和角色绑定，从到访请求进入服务端起最多有效 40 秒，每个账号服务最多保留 128 个。关页或超时会中止尚未完成的请求。保存读回后，已打开的「便签」就地更新。只从记录中去掉与待处理邀请的动作、时间和原文匹配的一条副本，同一毫秒的普通便签仍可翻阅。
- 花园到访沿用全局文字模型参数，不再按来源或模型名称设置额外的输出 Token 上限。便签只写一行，少于 200 个字符。服务端拒收超长或截断的结果，不自动重试。
- [定时请求](../ai/core-client.js)使用会话的实际剩余时间。已过期或系统时间回拨时，会在下次定时请求前通过原同源入口取得有效会话。未新增轮询，也不会触发花园补访。
- [养成规则](../frontend/dream-plants.js)只在用户操作或已授权到访时写入 `couples[id].garden.dream`。其中 `active` 是盆栽，`beds` 逐株记录移栽，`recent` 与每株的 `notes` 各保留最近 12 条，`watched` 记录已完成邀请。移栽同步更新 `garden.journal` 供已有图鉴工具读取。旧盆数据不再影响梦境花园。

## 画面与资源

点右上角的四角图标可进入「只看风景」。轻点画面或按 Esc 恢复操作。底部的七枚花瓣标出成长进度，同日两人都照料过的位置会显示粉蓝双色。看景、划水和触碰普通水母都不会写入存档或请求模型。

[场景](../frontend/dream-scene.js)把天空、池水与池前台面分开排布，月亮和拱门按同一比例缩放。18 种植物按各自的枝条结构、叶序和花序从土面生长。玫瑰的两根侧枝绕各自的分叉摆动，花朵和花苞跟随花萼。池水的反光会扫过花瓣、叶片和盆壁。图鉴按养成记录重绘双色花纹。池岸沿着水池透视放置花藤和花丛，用同一簇花的轮廓绘制水边倒影。

[界面样式](../frontend/dream.css)与[本地素材](../frontend/garden/)按需加载。19 张 WebP 包括 14 张基础图、花台信件和赠种袋共用的物件图、碎片水晶和 3 张近景花朵图集。非玫瑰盆栽初绽或打开相应单株页时才加载所需近景图集。粉玫瑰调整花冠角度、花瓣层次和枝条明暗，水池、月拱和花台在底图缓存时增强局部对比，盆底增加接触阴影，其余 17 种按品种调整花瓣饱和度，给白花保留珠光亮部。岸边继续使用小花图集。美术素材由 ImageGen 生成，运行时无需图像生成请求。

中文标题使用小幅渐变矢量字标并保留可访问文字。花园单独引用已有的 Smiley Sans 字体，便签、图鉴和评语中英文共用同一字形风格，缺字时回退。花园浮窗、便签、图鉴、评语框和领取按钮使用深紫半透明底，标题与操作用暖金，正文用象牙色，署名、日期与页码用浅丁香色。照料提示用 13px 暖金字配紫色渐隐底。仅在本模块覆盖通用输入框的白底。图鉴花名 12px，便签正文、评语和输入框 13px，浮窗标题 15px。水晶达到兑换条件时闪光，照料、收种和解锁提示显示对应的水晶或花朵。照料工具仍沿用玻璃圆键。

### 盆栽株形参考

以下资料用于校正枝条、叶序和花序。为让手机画面看清枝叶，游戏简化了花朵与叶片的数量。七日成长为玩法设定。

- [英国皇家园艺学会的大叶绣球](https://www.rhs.org.uk/plants/40792/hydrangea-macrophylla-h/details)和[北卡州立大学的枝叶与花序说明](https://plants.ces.ncsu.edu/plants/hydrangea-macrophylla/)是蓝绣球的参考。三根枝条从基部抽出，宽叶成对着生，内层叶受花球遮蔽。第五日枝端出现花蕾，第六日中间的花球先开，第七日两侧盛开。
- [铃兰](https://www.rhs.org.uk/plants/4327/convallaria-majalis/details)以基生叶衬托下垂的花铃，[洋水仙](https://www.rhs.org.uk/plants/84463/narcissus-pseudonarcissus-lobularis/details)的花葶直立、顶端弯向外侧。[香豌豆](https://climbers.lsa.umich.edu/lathyrus-odoratus/)沿主蔓抽出腋生花序，[倒挂金钟](https://plants.ces.ncsu.edu/plants/fuchsia-x-hybrida/common-name/fuchsia/)的花从叶腋垂落。
- [粉芍药](https://www.rhs.org.uk/plants/12123/paeonia-lactiflora/details)舒展下层复叶，[白山茶](https://plants.ces.ncsu.edu/plants/camellia-japonica/)的花贴近木质枝条。[勿忘我](https://plants.ces.ncsu.edu/plants/myosotis-sylvatica/)、[飞燕草](https://plants.ces.ncsu.edu/plants/delphinium/)和[秋明菊](https://plants.ces.ncsu.edu/plants/eriocapitella-hupehensis/)分别调整小花簇、直立花序和细枝的方向。

### 音效与动效

点按入口时，[声音控制器](../frontend/dream-audio.js)在同一次手势中启动本地配乐。浏览器阻止播放时，仍可在花园内点按或按键启动。右上角音符和扬声器分别控制背景音乐和互动音效，开关只在本次页面会话中保留。切到后台或退出花园时暂停，重绘不会叠播。Sound 生成的原创音乐剪成约 54 秒的循环，另一份录音剪配为七个音效，每段占两秒。触水、浇水、拂尘、修剪、触碰水母、翻信和沐月各有声音，播种与解锁复用沐月的提示音。

动画上限约 30 帧每秒，页面隐藏时暂停，离开场景时移除监听和动画帧。关闭界面动效或开启系统减少动态效果后仍可照料。若图片加载失败，可在花园里重载画面。

## 线上版本整合验证

与 `b1fe3e7` 整合后，[首轮 CI](https://github.com/nnellir03-create/snow-phone/actions/runs/52053508766) 的两组旧夹具在 Docker 复现 4 项失败（12/16，退出 1）。[定时任务](../server/tests/timed-app-events.test.mjs)现在分别检查已知到期时间时先续期、未知时间时保留 401 后续期。两种路径均检查私聊占用后只重试一次、续期被拒后不写入及刷新不补发。[旧盆回执](../server/tests/web-tool-receipts.test.mjs)使用和入口一致的花种模块，保留每日奖励与写入冲突断言。

使用 Node 24.13.0、npm 11.20.0、Playwright 1.58.2、Chromium r1208，以下命令 21/21 通过，无跳过，退出 0。两份修改的测试经 ESLint 检查退出 0。

```sh
node --test --test-concurrency=2 server/tests/timed-app-events.test.mjs server/tests/web-tool-receipts.test.mjs server/tests/web-timed-session.test.mjs
```

## 定向验收

### 花种、邀请、会话与 11lab 验收

2026-12-27 在 `9643d7a` 上开发，使用 Docker、Node 24.13.0、npm 11.20.0、Playwright 1.58.2 和 Chromium 145.0.7632.6。两个锁文件安装、浏览器安装、构建和 lint 退出 0。最终模拟定向组 251/251，独立会话兼容用例 1/1 均通过，退出 0，无跳过或取消。未运行本地全量、远程 CI、真机或生产站验收。

- [留言测试](../server/tests/dream-garden.test.mjs)先复现花种、邀请和未选动作的问题，新增 10 项最初均失败。输出截断与默认额度用例最初 2/4，通过供应商和模型区分额度的用例最初 3/5。上述失败均退出 1。调整后服务端花园组 48/48 通过，退出 0，含三种协议、重复请求、前台抢占和取消。
- [浏览器测试](../server/tests/web-dream-garden.test.mjs)先复现同毫秒漏显，邀请组 1/2，修复后 2/2。[会话测试](../server/tests/web-timed-session.test.mjs)复现跨日或复用会话到期后的首个定时请求返回 401，修复前 0/2，修复后 2/2。前后退出码分别为 1 和 0。兼容组首次缺少容器内的 `server/b2/index.html`，24/25 退出 1，补齐原资源后 25/25 退出 0。
- 11lab 最初被本机虚拟 DNS 解析到 `198.18.0.0/15`，由原出站策略在连接前拒绝。恢复公网解析后，原策略验证地址、TLS 通过。未带密钥查询模型列表返回 401，与定时会话问题无关。未放宽域名、地址或证书校验。
- 经授权，使用全新 Chromium 上下文、合成账号与内存 SQLite 文字配置。只在隔离验收进程中固定动作抽样。真实服务走原 HTTPS 通道，按每次打开或刷新分别计量。首次两次独立请求的输出上限为 256、512，分别用掉 252、508 个输出 token，均返回 `length`。首次接口报 500，处理截断后返回空结果，均未写入，验收退出 1。未自动重发。临时测试脚本调整刷新场景时曾因抽样序列不匹配失败，修正后模拟预演通过。
- 追加授权后使用 2048 上限。首次打开测白山茶与便签，刷新测邀请与照料。两次均为 1 个工具批次、1 次真实模型调用、1 次保存，上游及页面到访接口均为 HTTP 200，结束原因均为 `stop`。逐条比对模型原文、回执、存档读回、界面文本及另一角色存档。两项子测试及父测试 3/3 通过，退出 0。本轮累计 4 次外部模型调用，不含未带密钥的连通检查。

| 真实场景 | 首页可操作 | 模型请求至完整响应 | 模型完成至读回 | 打开至看到留言 | 输入 / 输出 token |
| --- | ---: | ---: | ---: | ---: | ---: |
| 白山茶赠种 | 251 ms | 5522 ms | 44 ms | 7059 ms | 311 / 747 |
| 一起点水母 | 181 ms | 6092 ms | 42 ms | 7544 ms | 286 / 708 |

真实测试使用 11lab 的 `ais-gemini-3.8-flash`，单次样本包含网络延时。最后一段包括脚本进入花园和打开便签的时间。测试入口采用隔离的账号路由，未验证生产网关。临时凭据不落盘，临时脚本随本轮容器清理。

```sh
npm ci --no-fund --no-audit
npm --prefix server ci --no-fund --no-audit
./node_modules/.bin/playwright install --with-deps chromium
npm --prefix server run build
npm run lint
node --test --test-concurrency=2 tests/dream-garden.test.cjs tests/desktop-startup.test.cjs tests/frontend-modules.test.cjs tests/persistence.test.cjs tests/storage-compat.test.cjs tests/account-settings.test.cjs server/tests/dream-garden.test.mjs server/tests/web-dream-garden.test.mjs server/tests/account-open-speed.test.mjs server/tests/app-tool-policy.test.mjs server/tests/core-language.test.mjs server/tests/character-output.test.mjs server/tests/prompt-compact.test.mjs server/tests/agent-resources.test.mjs server/tests/agent-page-lifetime.test.mjs server/tests/web-manual-save.test.mjs server/tests/account-tools.test.mjs server/tests/web-timed-session.test.mjs server/tests/account-timed-work.test.mjs server/tests/timed-page-retry.test.mjs server/tests/core-tailnet.test.mjs server/tests/web-timed-conflict.test.mjs server/tests/outreach-single.test.mjs server/tests/outreach-apps.test.mjs
node --test --test-name-pattern='PRIVATE visible page renews' server/tests/browser-tool-bridge.test.mjs
# 仅在临时容器内执行，真实测试的密钥通过标准输入传入
node server/tests/garden-check-11lab.mjs --dry
node server/tests/garden-check-11lab.mjs --two
```

### 单次来访与保存时序

2026-12-27 在独立工作树中以 `c847826` 为基线。Docker 使用 Node 24.13.0、npm 11.20.0、Playwright 1.58.2 与 Chromium 145.0.7632.6。使用隔离合成账号、全新浏览器上下文和本地模型替身。两个锁文件安装、浏览器安装、构建、静态检查均退出 0。最终定向组共 169 项，通过 169，失败 0，取消 0，跳过 0，退出 0。

```sh
npm ci --no-fund --no-audit
npm --prefix server ci --no-fund --no-audit
./node_modules/.bin/playwright install --with-deps chromium
npm --prefix server run build
npm run lint
node --test --test-concurrency=2 tests/dream-garden.test.cjs tests/desktop-startup.test.cjs tests/frontend-modules.test.cjs tests/persistence.test.cjs tests/storage-compat.test.cjs tests/account-settings.test.cjs server/tests/dream-garden.test.mjs server/tests/web-dream-garden.test.mjs server/tests/account-open-speed.test.mjs server/tests/app-tool-policy.test.mjs server/tests/core-language.test.mjs server/tests/character-output.test.mjs server/tests/prompt-compact.test.mjs server/tests/agent-resources.test.mjs server/tests/agent-page-lifetime.test.mjs server/tests/web-manual-save.test.mjs server/tests/account-tools.test.mjs
node --test --test-name-pattern="Slow visit" server/tests/web-dream-garden.test.mjs
```

[浏览器用例](../server/tests/web-dream-garden.test.mjs)打开便签后才释放上游响应，确保慢回复期间仍能操作首页和花园。每版各做三次打开和三次刷新，表中为各段中位数，单位毫秒。首页可操作以消息入口通过 Playwright 点击可用性检查为准。工具计时只含批次登记，动作在提交前应用于副本。替身一次性返回完整响应，不区分流式首字和末字。读回结束取保存后第二次版本查询返回，首条可见以已打开浮窗内出现便签原文为准。

| 阶段 | 首次打开（原版） | 首次打开（改后） | 刷新（原版） | 刷新（改后） |
| --- | ---: | ---: | ---: | ---: |
| 导航至首页可操作 | 274.1 | 258.8 | 161.8 | 155.4 |
| 导航至发起来访 | 233.6 | 184.9 | 126.9 | 106.8 |
| 导航至调用替身 | 247.6 | 195.8 | 131.4 | 110.5 |
| 工具批次登记 | 0.065 | 0.054 | 0.006 | 0.005 |
| 替身等待打开便签 | 1292.6 | 1315.3 | 1387.6 | 1415.2 |
| 替身返回至收到来访响应头 | 12.8 | 10.9 | 5.1 | 7.6 |
| 收到来访响应头至发出保存 | 9.9 | 4.4 | 10.9 | 5.4 |
| 发出保存至读回 | 27.8 | 30.8 | 28.3 | 39.5 |
| 替身返回至便签可见 | 超时 | 54.3 | 超时 | 61.3 |
| 导航至便签可见 | 超时 | 1564.1 | 超时 | 1587.1 |

每次合格来访记录到 1 个工具批次、1 个模型请求和 1 次保存。含启动和读回的页面版本查询从 6 次减至 4 次。基线六次都已写入，但读回后再等 1,400 毫秒仍未在已打开的便签窗显示，三组退出 1。改后六次均可见，三组退出 0。发起保存更早，保存至读回的中位数有所增加。 本机样本不代表真实模型或手机网络速度。

- 原实现还复现了撤权后仍提交、页面进入浏览器缓存时仍发出写入、接受 200 字符和纯文本工具指令，均退出 1。修复后定向复跑通过。前台私聊测试在同角色调度器上验证抢占，不测真实私聊首字延迟。
- 首次搭建容器时遗漏音乐入口，补齐仓库文件后继续。初版计时夹具的固定等待、时间取整、预热页面识别和预期冲突响应处理导致测试失败，分别改为事件同步、原始计时、显式窗口标记和精确核对 409。计时复测中 Chromium 曾有一次启动崩溃，退出 1。重启本次容器后完整重做三组，表中只用完整组。未放宽超时。未跑本地全量、远程 CI、真机或真实付费模型，未合并或发布。

### 蓝绣球、近景色彩、浮窗和碎片

2026-12-27 在 `13e8f5c` 的独立工作树中调整。隔离 Docker 采用 Node 24.13.0、npm 11.20.0、Playwright 1.58.2、Chromium 145.0.7632.6。合成账号、存档和本地模型替身均与用户数据隔离。

```sh
npm ci --no-audit --no-fund
npm --prefix server ci --no-audit --no-fund
./node_modules/.bin/playwright install --with-deps chromium
npm --prefix server run build
npm run lint
node --test --test-concurrency=2 tests/dream-garden.test.cjs tests/desktop-startup.test.cjs tests/frontend-modules.test.cjs tests/music-entry.test.cjs server/tests/dream-garden.test.mjs server/tests/web-dream-garden.test.mjs server/tests/web-fonts.test.mjs
```

- [浏览器用例](../server/tests/web-dream-garden.test.mjs)先复现绣球基部缺叶、香豌豆色彩偏淡和碎片弹窗缺少资源。[独立入口](../tests/music-entry.test.cjs)复现资源 404。初测退出 1。修复后上列命令均退出 0，49/49 通过，无取消、跳过或遗留失败。
- 同一时刻、尺寸及减少动效设置下检查 18 种盆栽。粉玫瑰前景图层的 SHA-256 与上版相同，另 17 种单株近景取样饱和度均有提升。蓝绣球近景取样从 31.5% 提高到 40.1%。合成账号界面截图 9/9 通过，离线样例覆盖 1280 × 900、390 × 844、320 × 568，无外部请求或本地存储写入，检查退出 0。
- 用 Playwright 在离线试玩中录制蓝绣球七日成长和花园交互，使用加速日期、示例来访与游戏内原有配乐和音效。前者验证 7 次成长、1 次双人照料及 1 次水母邀请。FFmpeg 5.1.9 编码，`ffmpeg -v error -i <视频> -f null -` 解码和 `ffprobe` 检查均退出 0。两段均为 H.264 和 AAC，分别为 1080 × 1920、825 帧、33 秒和 810 × 1440、666 帧、26.64 秒。
- 未运行全量本地回归、远程 CI、真实模型或真机验收，未合并或发布。合并仍需最新修订完整 PR CI 通过。

### 近景花朵、花台、碎片和声音

2026-12-27 在 `c7c9a3d` 的独立工作树上调整。使用隔离 Docker、合成账号与本地模型替身，Node 24.13.0、npm 11.20.0、Playwright 1.58.2 和 Chromium 145.0.7632.6。以下命令最终退出 0，定向回归 46/46 通过，无跳过、取消或遗留失败。

```sh
npm ci --no-audit --no-fund
npm --prefix server ci --no-audit --no-fund
./node_modules/.bin/playwright install --with-deps chromium
npm --prefix server run build
npm run lint
node --test --test-concurrency=2 tests/dream-garden.test.cjs tests/desktop-startup.test.cjs tests/frontend-modules.test.cjs tests/music-entry.test.cjs server/tests/dream-garden.test.mjs server/tests/web-dream-garden.test.mjs
```

- 初测时三项碎片规则、资源路由和花台玻璃按钮用例未通过，退出 1。补齐规则、接入资源和还原按键后复验通过。增加近景花朵时，香豌豆页面与独立资源入口先后复现缺图和 404，补充按需加载与精确白名单后两项通过。
- 连续点按时较早音效末尾的空白占满四路播放，七项中只触发四项，退出 1。改为快速淡出最早的声音，复验七项播放、单次循环、切出暂停与回到花园时恢复，退出 0。音频开关和碎片兑换测试使用独立浏览器上下文，未操作用户数据。
- 在同一时间、尺寸和动效设置下分别对比上版、只更新枝叶时和本版的盆栽层。两次均为 17 种变化、粉玫瑰完全一致。六组合成账号界面截图 6/6 通过。离线试玩覆盖 1280 × 900、390 × 844、320 × 568，验证花台读信、收种、兑换、来访、移栽、翻页、刷新隔离和无外部请求，上述检查退出 0。
- 未运行全量本地回归和远程 CI，未验证真机或真实模型。未合并或上线。

### 花枝光影、错落花岸和透明花册

2026-12-27 在 `bb25694` 的专用功能分支上调整。验证环境为隔离 Docker，Node 24.13.0、npm 11.20.0、Playwright 1.58.2 和 Chromium 145.0.7632.6。以下安装、构建、检查和定向测试最终均退出 0，41/41 通过，无跳过、取消或未解决失败。

```sh
npm ci --no-audit --no-fund
npm --prefix server ci --no-audit --no-fund
./node_modules/.bin/playwright install --with-deps chromium
npm --prefix server run build
npm run lint
node --test --test-concurrency=2 tests/dream-garden.test.cjs tests/desktop-startup.test.cjs tests/frontend-modules.test.cjs tests/music-entry.test.cjs server/tests/dream-garden.test.mjs server/tests/web-dream-garden.test.mjs
```

- 用旧场景复现图鉴折叠行和粉玫瑰亮部不足，定向用例 0/2，退出 1。[浏览器回归](../server/tests/web-dream-garden.test.mjs)现覆盖独立单株页、七日照料、翻页和焦点、两岸接触位置与花瓣亮部。[独立入口](../tests/music-entry.test.cjs)逐张比对十一项资源。图鉴操作不会请求到访或写入存档。
- 调整期间，第二页返回焦点、赠种按钮随动画位移、移栽后点花丛下缘和池岸覆盖各有一次或多次失败，退出 1。分别修正焦点、限制动效到按钮内部、扩展花丛点按范围并调整花簇落点后复验通过。首次 lint 误扫容器里的离线演示脚本，退出 1，将演示脚本移出项目检查目录后原命令通过。
- 在合成账号上核对七种界面，截图 7/7 通过。离线试玩覆盖 1280 × 900、390 × 844 和 320 × 568，核对七日照料、图鉴、模拟来访和水母邀请。最后调整花岸时固定时钟和动画相位，18 种花的盆栽层逐一比对完全一致。以上均退出 0。未验证真机、真实模型和远程 CI，未发布。

### 月夜花岸与互动调整

2026-12-27 基于 `c650a3d` 在专用 Docker 容器中复验。使用 Node 24.13.0、npm 11.20.0、Playwright 1.58.2、Chromium 145.0.7632.6。下方两个锁文件安装、浏览器安装、构建和静态检查命令均退出 0。此轮定向用例 39/39 通过，退出 0，无跳过、取消或未解决失败。

```sh
node --test --test-concurrency=2 tests/dream-garden.test.cjs tests/desktop-startup.test.cjs tests/frontend-modules.test.cjs tests/music-entry.test.cjs server/tests/dream-garden.test.mjs server/tests/web-dream-garden.test.mjs
```

- 先在旧渲染器上复现屏幕拉伸。390 × 880 时横纵缩放比为 0.78746，单测退出 1。分层后在 390 × 880、375 × 630 复测，通过比例误差小于 0.5% 的断言。新增看景切换、划水经过花丛、点水母和两个入口的图片加载检查。
- 首次截图时容器缺少 `fonts`，首次组合测试缺少 `voice-runtime`，各退出 1。补齐仓库中的原资源后，截图 7/7、独立入口单测及整组复测通过。未改动字体或语音模块。
- 使用隔离合成账号和离线样例核对 18 种花、玫瑰成长阶段、早期和盛放期花岸，以及桌面、手机和小屏交互。加速演示为合成日期和模拟来访。真机、真实模型和远程 CI 未验，未发布。

### 首版养成与角色到访

2026-12-27 在本地 Docker 中，以 `e3d7457` 为基线完成验证。使用 Node 24.13.0、npm 11.20.0、Playwright 1.58.2 与对应 Chromium 145.0.7632.6。模型使用本地合成提供方，账号、存档和浏览器上下文均隔离。

- [纯逻辑](../tests/dream-garden.test.cjs)覆盖跨日养成、共同照料、重复移栽、提前获得的种子、私聊工具可用动作和旧记录。
- [角色到访](../server/tests/dream-garden.test.mjs)覆盖抽选、三种模型协议、一次性页面标识、角色切换、拒绝、权限变化、跨日和过期结果。
- [账号页面](../server/tests/web-dream-garden.test.mjs)覆盖拖放、不同屏宽、减少动效、刷新、便签、邀请、移栽、花纹重绘、旧盆和插图加载失败。另用离线合成样例检查 1280×900、390×844 和 320×568 三种窗口及所有 18 种花的盛开画面。

两个锁文件安装、浏览器安装、构建、静态检查和下列三组定向用例退出码均为 0。前端 35 项、服务端及账号页 345 项、工具兼容 119 项，合计 499 项通过，无失败、取消或跳过。较早基线 `d2ee1ca` 的旧花园夹具在 `F304F07 openai-compatible plain` 失败，切到已更新该夹具的基线后单独复测及整组复测通过。未改动该夹具或削弱断言。

图鉴特写的回归用例先以缺少移栽花朵画面失败（退出 1），再按实际绘制完成时机检查花纹。修复后单测和最终组均通过（退出 0）。场景截图另以 11 组合成数据检查，退出 0。离线试玩使用加速日期和示例便签，刷新即重置，不连接账号。

```sh
npm ci --no-fund --no-audit
npm --prefix server ci --no-fund --no-audit
./node_modules/.bin/playwright install --with-deps chromium
npm --prefix server run build
npm run lint
node --test --test-concurrency=2 tests/dream-garden.test.cjs tests/desktop-startup.test.cjs tests/frontend-modules.test.cjs tests/persistence.test.cjs tests/music-entry.test.cjs tests/storage-compat.test.cjs tests/account-settings.test.cjs
node --test --test-concurrency=2 server/tests/dream-garden.test.mjs server/tests/web-dream-garden.test.mjs server/tests/web-manual-save.test.mjs server/tests/account-open-speed.test.mjs server/tests/account-tools.test.mjs server/tests/agent-orchestration.test.mjs server/tests/agent-wake-actions.test.mjs server/tests/app-tool-policy.test.mjs server/tests/business-social.test.mjs server/tests/core-language.test.mjs server/tests/outreach-apps.test.mjs server/tests/outreach-single.test.mjs server/tests/role-tool-receipt.test.mjs server/tests/character-output.test.mjs server/tests/prompt-compact.test.mjs server/tests/account-tool-boundaries.test.mjs server/tests/agent-resources.test.mjs
node --test --test-concurrency=2 --test-name-pattern='garden|Garden|B1c|manual care and refresh|F304F07|F305B|role controls|shared plant' server/tests/browser-tool-bridge.test.mjs server/tests/scene-continuity.test.mjs server/tests/app-snapshot.test.mjs server/tests/direct-app-turn.test.mjs tests/behavior-settings.cjs
```

以上只记录本地定向结果。未运行全量本地测试、远程 PR CI、真机或真实模型验收，未部署。合并仍以最新修订的完整 PR CI 为准。

### 私聊查看与入园声音复测（本地）

Docker 使用 Node 24.13.0、npm 11.20.0、Playwright 1.58.2 和 Chromium 145.0.7632.6。合成账号与本地模型下，修复前私聊查看测试 1/5 通过，公共花园误读及首次入园未启动配乐也分别复现，退出码均为 1。修复后以下命令退出码均为 0，定向测试 393/393 通过，无跳过。另用 320×568、390×844、1280×900 验证离线预览。未使用真实账号、付费模型或真机，未跑本次远程 CI。

```sh
npm --prefix server run build
node_modules/.bin/eslint frontend/dream-audio.js frontend/dream-garden.js frontend/dream-scene.js frontend/together.js server/tests/app-snapshot.test.mjs server/tests/web-dream-garden.test.mjs
node --test --test-concurrency=2 server/tests/app-snapshot.test.mjs server/tests/dream-garden.test.mjs server/tests/web-dream-garden.test.mjs server/tests/character-output.test.mjs server/tests/app-tool-policy.test.mjs server/tests/core-language.test.mjs server/tests/direct-app-turn.test.mjs server/tests/private-workflow.test.mjs server/tests/workflow-reads.test.mjs tests/dream-garden.test.cjs tests/frontend-modules.test.cjs
```

### 花园配色复测（本地）

Docker 内 Node 24.13.0、npm 11.20.0、Playwright 1.58.2。合成账号下先复现便签标题仍为深色（退出 1）。更新后 `node_modules/.bin/eslint server/tests/web-dream-garden.test.mjs` 与 `node --test server/tests/web-dream-garden.test.mjs` 均退出 0，23/23 通过，无跳过。检查账号版实际渲染的标题、便签、图鉴、评语输入框、记录、礼物和兑换文字。另用 320×568、390×844、1280×900 检查离线预览。未验证本次远程 CI 或真机。
