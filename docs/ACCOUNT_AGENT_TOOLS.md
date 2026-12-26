# Agent、角色工具与主动联系

私聊历史包含转账方向、金额、原卡片文字与备注，备注只附一次，不附账本编号。主动转账使用 `give_user_simulated_money`，需要角色的 `wallet.gift` 授权并通过余额及同轮去重检查。收到转账卡不会授予转账权限。

私聊生图、消息配图和重新生成使用当前角色的首张参考图，最长边 768 像素。向已配置的图像提供者提交 `images/edits`，以图片为造型依据，角色描述为辅助。无图时沿用 `images/generations`。填写以 `images/edits` 或 `images/generations` 结尾的地址时只追加一次对应路径。接口不兼容时不自动再次付费。读取配置或缩图期间角色、首图或描述变更会取消请求。商品图不携带角色参考图。

账号版入口见[权限策略](../server/src/core/app-tool-policy.ts)、[浏览器桥接](../server/src/core/browser-tool-bridge.ts)与[主动任务](../server/src/core/account-jobs.ts)。工具按角色授权。日程和日记生成条件见[日历](CALENDAR.md)，模型请求与账单见 [API](API.md)。

## 询问当前能力

单独询问“看看目前能够调用哪些工具”时，私聊按本轮筛选和授权复核结果提供能力清单，包含尚未展开的工具包中符合条件的动作。角色用日常语言解释，不调用工具、不执行回复中夹带的动作。该回答仍需要一次模型生成，可能计费。询问和具体操作混在一起时沿用原有权限和工具选择流程。逐轮诊断见 [API](API.md#私聊工具诊断)。

## 用起来

- 打开角色资料里的「角色权限」。全局允许发起 App 功能后，已有角色可在「批量设置」一次开启日程、共同花园、共读和摘星径。其他权限按角色管理。没有替已有角色打开新的授权开关。关闭全局开关会撤销所有角色的 App 权限。
- 角色可以自己决定是否用工具。共读要有有效的书和位置，备忘录读取、追加以及代发等仍保留原有的目标选择和确认步骤。普通聊天无需输入工具名。模拟购物、外卖、赠款只在应用内生效。
- 在全局设置开启主动唤醒，设置间隔，给目标角色开启主动联系。需要一条带有效时间的对话记录、可用的全局模型配置，以及在线且仍可执行的页面。角色可以选择暂不打扰。页面回到前台或恢复联网会检查到期任务。关闭页面后，已保存的事件和到点日程可经[后台推送](NOTIFICATIONS.md)送达。不会额外启动模型任务或系统来电。
- 角色可在私聊或主动联系时发起来电。收到邀请后可以接听或拒接，约 30 秒未接会结束。接听后使用原有通话面板，可主动开麦或打字。浏览器自动播放限制可能使来电无声。拒接或未接后，在用户再次发言前不再邀请。

## 八个应用逐项对照

下表按角色能发起的动作整理。用户本人管理账号、选择隐私内容、同意外部操作以及在游戏内做选择，仍由原有界面处理。表中的工具只在有权限、对象有效、场景符合时提供。

| 应用 | 角色可用的动作 | 生效条件与边界 |
| --- | --- | --- |
| 通讯 | 私聊贴表情、更换角色头像、语音或配图回复、邀请语音通话。关联的朋友圈可查看、以角色发布或代拟，另有聊天主题和模拟赠款 | 表情、头像、媒体各自受现有设置约束。代用户发布和回复需确认。接听、开麦、发送用户本人的消息由用户操作。来电为 SP 应用内邀请，不拨打运营商电话 |
| 情侣空间 | 查看纪念日、查看互动统计和成就数、发起每日提问、收藏当前消息。花园可查生长进度、每日目标和图鉴，补写收获评语。[梦境花园](DREAM_GARDEN.md) 可单独开启到访。旧盆保留原照料和收获 | 仅已接受的对应空间。纪念日走关联日历权限，收藏还要允许角色收藏。概览逐次确认。选新花种和移到池岸由用户完成。不能替用户答题、同意关系或改写已有评语 |
| 外卖 | 查询固定菜单和已保存的新增店铺、看含包装及配送的价格、赠餐、查询相关订单和评价、回应发给该角色的代付请求 | 按角色与本轮报价选择，模拟交易。代付回应只更新订单状态。不连接真实配送或支付 |
| 购物 | 浏览固定商品与本角色的已保存推荐、模拟送礼、查询相关订单、让自己寄出的在途礼物提前到达 | 查询返回当轮引用，校验商品、价格、订单归属及状态。不接管用户购物车或真实支付 |
| 备忘录 | 新建署名记录、读取和翻页、追加署名内容、搜索本角色署名记录、提议修订或收藏与取消收藏 | 读取、追加、修改和收藏需要当次确认。改写仅限本角色署名且用户未改动、没有追加内容的笔记。不删除用户笔记 |
| 听歌 | 搜歌、邀请共听、查看列表、上下首、创建共听歌单、加入或替换歌曲、分享歌曲、写私聊乐评、引用热评、申请标记喜欢 | 邀请须由用户加入。相关动作核对正在共听的曲目及可用评论。创建歌单可同时指定当前队列中的一首曲目，位置无效时不留下空歌单。网易云喜欢须由用户当次确认并回查，未用真实账号验证 |
| 阅读 | 查共读进度、留下共读气泡、看当前进度范围内的近期讨论 | 进度和讨论逐次确认。仅同一角色与书籍，最多两条短问答。不给模型整本书，不替用户移动进度、导入或删除书籍 |
| 游戏 | 邀请摘星径并选策略、邀请酒局 | 用户接受后开局，不能代用户选招、伪造结果或更改分数。酒局内事件沿用独立的单轮规则，不能在局内调用其他应用。游戏大厅与独立酒局的展示仍按原版本处理 |
| [第三方插件](PLUGINS.md) | 私聊发现并调用已授权的工具。空闲联系与现实感知仅开放无外部连接的计算工具 | 设置菜单安装，每个角色单独确认。每轮最多调用一个插件工具，完成后直接回复 |

### 私聊引用与撤回

普通私聊和重生可在 `finish_private_reply` 提交消息动作。服务端仅提供本轮实际可见的临时引用。通话记录、系统提示和撤回提示不提供操作目标。历史消息、引文和工具回执都不能作为用户操作授权。

- `quotes` 为每个回复气泡按顺序选择一个或多个引用。可引用双方的新旧消息，不设置额外的引用条数上限。
- `withdraw` 可选多条当前角色自己发过的正式消息。用户的消息永远只能由用户本人手动撤回，即使用户明确要求代撤，角色也只能提醒用户手动操作。用户明确要求撤回角色自己的消息且目标清楚时，角色按要求处理。已转正的账号历史适用同一规则，单机旧档和未转正的账号旧档仍只读。目标含糊时先问清楚，不按猜测批量撤回。
- `retract` 按从零开始的下标指定本轮先发后撤的气泡。页面根据文字长度显示约 1.5 至 4 秒，替换为撤回提示后再显示后续气泡。只撤回先前消息可返回空回复数组，不要求补发或解释。
- 允许符合人设的纠错、误发、害羞、犹豫和反悔。不按固定频率撤回，不利用撤回制造焦虑或逃避责任。下次私聊中角色可以自然回应撤回提示，也可以略过，不能声称知道已撤回的原文或强迫用户重发。
- [操作回执](../server/src/business/chat-actions.ts)绑定当前会话、角色、用户消息、生成尝试和操作目标。普通文字或 JSON 不能触发消息动作。混入无权操作的目标、目标失效或保存失败时整批拒绝。

### 私聊工作流

[决策入口](../server/src/b1/private-decision.ts)向当前配置的语言模型发送一次请求。角色可以只聊天、使用原有动作、返回组合回复，或通过 run_private_workflow 选择一个有条件的计划。主动联系可以选择跳过。模型决定是否行动、偏好、条件和说法。程序只执行明确选中的操作。没有要求用户在聊天中输入特殊指令。

1. [取数](../server/src/core/app-snapshot.ts)按本轮授权、明确拒绝、当前话题和近期指代准备资料。[回合缓存](../server/src/core/workflow-reads.ts)按工具名和参数复用已核验的结果。切换角色或发起新尝试时不会沿用上次的引用。预读遗漏时，角色仍可选择授权范围内的查询。
2. [执行器](../server/src/core/private-workflow.ts)检查步骤编号、先后顺序、条件、参数和预算。只能引用较早的读取。互不依赖的指定查询可以并发。需要用户批准或有前置条件的步骤依次执行。每一步都要通过当前角色的权限校验。
3. [前台工具协议](../server/src/core/workflow-tool.ts)支持按实际回执判断条件、排除已买商品、按字段筛选、在完整结果中选择唯一匹配或唯一最高、最低值。指定跨页时按已验证的游标读取。不完整、并列、引用失效或超出预算时不猜测。可传给下一步的字段限于同类业务的临时引用和受限的公开曲目信息。第三方插件独立执行。程序不会把信件、记忆、私人笔记或插件返回的文字拼入写操作。
4. 执行多个动作前一并核验条件、参数和互斥资源。写操作按序单独发出，沿用原有确认和真实回执。不能在同一计划中重复付费或发出两次邀请。前一项未经确认时，后一项不会执行。不同应用的保存不构成同一笔事务，已确认的操作不会自动回滚或重放。
5. [本地结果展示](../server/src/core/app-result-view.ts)将查询内容和角色语气分开。成功话术仅在相应回执都通过后展示。条件不满足和未确认可使用角色预先写好的不同回复。没有足够证据时可追问。模型在请求结束后看不到新数据，无法临时对未知的插件结果作新的自由推理。
6. [主动联系和感知](../server/src/core/outreach-plan.ts)共用决策入口和条件执行器，保留各自的权限和静默规则。主动日记先检查保存结果，未确认时不显示对应消息或来电。日记和消息分开保存，因此消息保存失败时可能留下已保存的日记。

参见[三协议场景](../server/tests/app-snapshot.test.mjs)、[执行器](../server/tests/private-workflow.test.mjs)、[主动联系](../server/tests/outreach-workflow.test.mjs)和[请求账单](../server/tests/round-trace.test.mjs)测试。设计参考 Operit Android 的[依赖与条件调度](https://github.com/AAswordman/Operit/blob/5311d673a40ab013bec183b727b4ce69e79427b3/app/src/main/java/com/ai/assistance/operit/core/workflow/WorkflowExecutor.kt#L878-L984)。本项目只支持声明式的有限步骤，不运行任意脚本。

### 私聊的工具选择与拒查

[服务端入口](../server/src/core/private-chat.ts)分开处理可见工具、预读和执行。普通账号单次决策使用[本轮授权目录](../server/src/core/tool-selection.ts)，允许角色根据对话自行选取缺失资料。预读不全时可通过 `run_private_workflow` 请求获准的读取。仅查询时，应用展示核验后的记录，丢弃模型在读取前写好的成功描述。结果要进一步解释时留到下一轮。目标不明确时应追问。

- 绑定服务端历史时，只有该对话可提供上一个目标。客户端补交的历史只能收紧拒绝。用户撤回、出现多个可能目标、最新用户发言转移话题时，不自动沿用更早的对象。查询接续只保留读操作，可以读取共听列表、论坛浏览或收件箱，不把混合工具的写入分支交给模型。不能继承同意、消费或实时测量。
- 预读按应用与操作参数取最少资料。提到某个地点不会自动打开共同花园。私密笔记、已拒绝的资料、角色授权、当前设备读数类别和每次确认继续限制读取。自动记忆、旧标记和已有历史的边界见[记忆说明](MEMORY.md#私聊原文与更正)。
- 查看订单不会新增购买。处理模拟代付须有用户本轮的委托和目标线索，完整快照中须只有一笔收到的待处理请求，执行时还要核对本轮引用。明确拒绝、引用他人指令、查询、多个候选或目标不符时不应执行。页面和服务端依然负责当前角色、订单、权限与回执检查。自然语言委托有歧义，仍可能漏判或误判，不能将这套规则用于真实资金。
- [插件](../server/src/core/plugin-agent.ts)不再按特定车站或时刻表问法开放查询。只有历史拒绝限于重复购买且本轮有查询对象时，才可在该例外内展示服务端验证的离线只读插件。插件拒绝与禁联网仍有效。写插件、外部服务和主动任务不享有该例外。
- 仍有文字规则直接影响可见性。拒记、拒查、私密内容、电话、消费和公开发布的拒绝需要在提供工具前落实。代用户起草、阅读与追加已有笔记、共读、论坛刷新、近期订单价格、能力清单要遵守各自的授权和回执约束。应用名、查询动词、日期和对象提示还影响预读，旧入口的兼容选择也保留部分主题规则。新目录不以问候或固定代词作为总开关。未匹配预读提示时仍能看到经授权的普通查询。

[私聊协议对照](../server/tests/app-snapshot.test.mjs)、[记忆拒查](../server/tests/midterm-private-chat.test.mjs)和[离线插件](../server/tests/plugin-local-query.test.mjs)均使用本地模拟数据。三种协议分别断言请求包数。记忆对照中，获准的旧语音转写在请求内出现一次，拒查时旧书签和自动召回候选均为零。下表列出其余模拟事件。

| 协议 | 无主题命中的授权查询 | 已确定的订单接续 | 有历史拒查的花园 | 每例语言请求 |
| --- | --- | --- | --- | --- |
| OpenAI 兼容 | 预读 0，目录可见，模型后读取 1 | 预读 1，购买不可见，写入 0 | 预读 0，目录隐藏，执行 0 | 1 |
| Gemini 原生 | 预读 0，目录可见，模型后读取 1 | 预读 1，购买不可见，写入 0 | 预读 0，目录隐藏，执行 0 | 1 |
| Anthropic 原生 | 预读 0，目录可见，模型后读取 1 | 预读 1，购买不可见，写入 0 | 预读 0，目录隐藏，执行 0 | 1 |

#### 本地复验

基线 `dae34bc` 至服务端 `26dd715`。按 TypeScript 语法树统计正则字面量与 `new RegExp`，工具选择 152 → 153，预读 36 → 33，中期匹配 50 → 28。工具选择中 `topics` 18 处和 `routeTopics` 11 处仍为预读、风险收窄及兼容路径提供线索，`chooseTools` 内 9 处用于旧选择逻辑。普通 MCP 单次决策从授权目录选取普通查询，不走该兼容分支。预读和兼容路径仍有手写文字判断，数量不能表示语言理解准确率。

使用隔离 Docker、Node 24.13.0、npm 11.20.0、Playwright 1.58.2 和 Chromium r1208，双锁 `npm ci` 后断网。以下定向命令依次通过 1461、7、4、6 项，零跳过，退出均为 0。最后一条 ESLint 检查退出 0。服务器构建通过。历史拒查、撤回、错误目标、误代付与跨轮更正均先用失败测试复现。环境首次缺少 Chromium 系统库和测试依赖，补齐后按原测试复跑。未运行全量、GitHub CI、真实模型和真实账号。

```sh
npm --prefix server run build
node --test --test-concurrency=2 server/tests/midterm*.test.mjs server/tests/memory-hybrid.test.mjs server/tests/memory-question.test.mjs server/tests/memory-facts.test.mjs server/tests/bar-memory-match.test.mjs server/tests/memory-catalog.test.mjs server/tests/memory-scene-access.test.mjs server/tests/memory-preload.test.mjs server/tests/memory-stages.test.mjs server/tests/memory-privacy.test.mjs server/tests/memory-query.test.mjs server/tests/memory-account-recall.test.mjs server/tests/app-snapshot.test.mjs server/tests/private-workflow.test.mjs server/tests/workflow-reads.test.mjs server/tests/private-note-boundaries.test.mjs server/tests/mcp-package.test.mjs server/tests/private-forum-lookup.test.mjs server/tests/note-empty-receipt.test.mjs server/tests/plugin-agent.test.mjs server/tests/direct-app-turn.test.mjs server/tests/joint-context.test.mjs server/tests/account-tool-boundaries.test.mjs server/tests/tool-turns.test.mjs server/tests/role-app-changes.test.mjs server/tests/plugin-local-query.test.mjs server/tests/role-tool-receipt.test.mjs server/tests/outreach-workflow.test.mjs
node --test --test-name-pattern="F308 uncertain|PRIVATE instant signed note selection|PRIVATE signed note initiative|PRIVATE note opportunity|PRIVATE model chooses from live note|PRIVATE prior objections|PRIVATE signed note protects" server/tests/browser-tool-bridge.test.mjs
node --test --test-concurrency=1 server/tests/music-chat-tools.test.mjs server/tests/shop-note-tools.test.mjs
node --test --test-name-pattern="PRIVATE instant signed note in open chat" server/tests/browser-tool-bridge.test.mjs
node_modules/.bin/eslint server/tests/app-snapshot.test.mjs server/tests/midterm-originals.test.mjs server/tests/midterm-private-chat.test.mjs server/tests/plugin-local-query.test.mjs
```

#### 笔记与共读的候选和预读

`d40d04e` 和 `30d67be` 调整了普通私聊的笔记和共读目录。两种入口都从本轮有效授权取候选。删除了随身物品例外、按特定问法在读和追加间二选一、按章节或进度问法隐藏共读气泡、旧选择器单独识别新建话术的分支。用户提到其他应用时，已有笔记的读取与追加、共读位置与批注仍可一起出现。目录中只有工具定义。未启用已有笔记、没有有效共读位置、缺少角色授权或触及拒绝时，相关能力继续受限。

- 读取、追加、修订与收藏已有笔记仍需用户当次确认。追加须由用户选择笔记。新建署名笔记会直接保存，因此保留明确读取、追加、改写和拒记对新建的限制。只读时隐藏所有笔记写入与共读批注，后加入的工具包和工作流也不能恢复写入。共读仍需核验角色、书籍、位置与回执。
- [自动预读](../server/src/core/app-snapshot.ts)在本地按完整分词匹配笔记主题。读取普通笔记还要求同一分句中有读取动作。复合词内的局部命中和单独的问号不会触发普通笔记预读。分词有误时可能漏预读，已授权查询仍可按需发起。旧入口的首轮工具提示只在本轮有读取动作时才沿用之前的目标。
- 旧接口 `chooseTools` 仍需满足既有单选契约。普通账号的笔记和共读候选绕过这一路。花园留言与备忘录的目的地冲突、查询能力、拒绝与只读限制仍有文本判断。复用已有只读边界时，先查再改的复合请求可能分两轮完成。按同一 TypeScript 语法树口径，工具选择从上批 153 处降到 144 处，含旧选择器 7 处，预读仍为 33 处。

[选择边界](../server/tests/private-note-boundaries.test.mjs)、[旧入口](../server/tests/first-reads.test.mjs)和[请求记录](../server/tests/app-snapshot.test.mjs)先复现候选互斥、只读时仍能写入、沿用过期主题及误预读。OpenAI 兼容、Gemini 原生和 Anthropic 原生的两组模拟对照每例均请求模型 1 次、预读 0 次、执行 0 次。普通对照可见获准的读与追加，明确只读时只有读取。另用直接调用和工作流分别强行提议批注，均在写入前拦截，未重试。

在独立 Docker 容器复用上述版本和双锁安装流程，断网后构建、定向测试、ESLint 均退出 0。两组分别通过 295 和 7 项，零跳过。第二组只运行选择逻辑。未重跑浏览器、全量回归或远程 CI，未调用真实模型。

```sh
npm --prefix server run build
node --test server/tests/private-note-boundaries.test.mjs server/tests/note-empty-receipt.test.mjs server/tests/app-snapshot.test.mjs server/tests/mcp-package.test.mjs server/tests/first-reads.test.mjs server/tests/joint-context.test.mjs server/tests/role-app-changes.test.mjs server/tests/workflow-reads.test.mjs server/tests/private-workflow.test.mjs server/tests/app-tool-policy.test.mjs
node --test --test-name-pattern="F308 uncertain|PRIVATE instant signed note selection|PRIVATE signed note initiative|PRIVATE note opportunity|PRIVATE model chooses from live note|PRIVATE prior objections|PRIVATE signed note protects" server/tests/browser-tool-bridge.test.mjs
node_modules/.bin/eslint server/tests/private-note-boundaries.test.mjs server/tests/app-snapshot.test.mjs server/tests/first-reads.test.mjs
```

### 触发方式

- 账号版[梦境花园的到访](DREAM_GARDEN.md#角色到访)由整页打开或刷新触发一次。只用已启用自动到访的桌面角色，继续核对主动唤醒、主动联系、全局 App 功能、共同花园授权和近期拒绝。一次 `visit_dream_garden` 由代码抽取动作，模型只写便签，不续轮、不另发私聊。读工具返回七天成长进度，旧盆的八点规则和时段照料仍独立执行。

- 普通账号私聊每次尝试最多发出一条语言模型请求。旧页面省略 personal.appSnapshot 时也由服务器先[读取本轮需要的应用数据](../server/src/core/app-snapshot.ts)。读取前与发送前核对角色、授权和拒绝记录。隐私确认仍由用户完成。按需读取日历、日程、日记、打卡、花园、情侣空间、共读、笔记、朋友圈、论坛、共听列表、手机概览和设备记录。实时心率或位置仅限前台明确请求和有效设备授权。
- 购物和外卖按当前条件预读候选、订单及必要的模拟余额。旧版非 MCP 入口保留本轮获准下单的内置商品价格。遇到下一页时，程序按回执中的游标在预算内继续读取，给最终操作留出额度。引用只对本轮角色和未改变的目标有效。资料不全时只能按已有信息回答或追问。按订单标题查重会识别数量后缀，摘要可能截断时停止依赖该判断的购买。
- [记忆和信件](../server/src/memory/role-tools.ts)按授权、原文和记忆预算提前检索。锁定内容和其他角色的记录不可用。写入、插件和外部搜索不提前执行。
- 账号私聊可用 finish_private_reply 一次交回正文、想法、允许的表情和最多一个首气泡附件选择。服务端核对回复数、表情清单、语音和图片开关、用户拒绝及画面描述。普通回复里的表情和媒体字段不能替代账号工具校验。语音合成和生图使用各自的配置与账单。
- 模拟应用直接读写已授权的数据。模型可用首轮数据完成比较、决策并写出回复，程序再按权限执行。纯查询可直接回答。按名称购买要求商品或餐品在当前目录中唯一匹配，重名或找不到时不猜测。
- 支持 replyAfterSuccess 的操作随调用附带角色回复，执行器只收到业务参数。收到有效的成功回执后才展示回复。缺少回复时由程序按回执反馈，拒绝或未确认成功时不展示预写的成功文案。
- [单次动作回复](../server/src/core/app-replies.ts)区分已执行操作和准备随消息送出的卡片。邀请、音乐分享或回应可附带 replyWithCard，仅在对应项目已准备好时随同发送，不代表用户已接听、接受或开始播放。
- 新购物礼物可设置 `deliverNow`，一次保存订单、角色模拟金额变动和已送达卡片。已下单时可用 `onlyPending` 加急该角色唯一待送礼物，多笔待送必须使用本轮查询所得的订单引用。保留用户拒绝、角色隔离、余额和防重校验。
- 具备 inlineGeneration 能力的页面接收同次决策中的日程、日记正文或虚构论坛帖子。服务端与页面核对格式和目标再保存。旧页面不提供这些生成操作。
- 用户没发新消息时，空闲联系与现实感知检查支持时间、感知、日历、角色日程、花园状态与任务查询、来电邀请。空闲联系还可发出酒局邀请。读取范围按当前角色权限收窄。最近一条有效私聊文本来自用户且用户没有拒绝时，在已允许的应用范围内，角色还可选择新建一条署名备忘录或照料当前到期植物。其他依赖私聊的动作继续在对话时提供。
- 选择来电只表示邀请。每次都需要有效消息和保存成功。收到用户拒绝时会收窄候选，拒接或未接后等待用户再次发言。未接电话记录、接听通话和最终送达是不同阶段。
- 全局的应用工具开关管理日程、购物、共读等应用权限。私聊表情、应用内通话与酒局邀请属于独立的通信交互。开启主动联系仍需全局唤醒与角色主动联系两个开关。原角色授权记录未被改写，既有授权在对应应用内能使用的动作有所增加，尤其是情侣空间、订单和备忘录，详见上表。

## 实现与边界

1. `app-mcp.ts` 按应用提供进程内 MCP 工具服务。客户端完成 `initialize` 和 `notifications/initialized`，在按需展开时获取 `tools/list`，以 `tools/call` 调用现有执行器。插件包在进程内注册，按授权调用本地受限工具或通过现有出站通道访问公开 HTTPS 服务。文字供应商仍使用原有三种模型 API。
2. 服务器在发送前生成授权范围内的能力清单，在执行时按名称连接对应的应用包。模型在唯一一次请求中选择当前可用的动作并给出回复。插件目录信息作为不可信数据传入，执行前复核授权。模型不会收到回执或继续请求展开工具包。
3. 私聊的语言请求与本地操作分别计数。发送前拦截可能产生零次模型请求。用户另行发起重试会产生新的请求。
   - 单次私聊按实际发出的模型请求累计预算。发送前按请求体 UTF-8 字节数除以 3 向上取整，加上该次输出上限预留。上游返回完整用量后用实报值替换本次预留。缺报或只报部分用量时保留保守估算。此预算不写入 Token 账单。
   - 工具回执按 JSON 的 UTF-8 字节计量，单项最多 3584 字节，累计最多 8192 字节。每次最多六个工具操作，含应用预读。记忆检索另受记忆预算限制。
   - 参数错误、超预算、回执异常、缺少正文及供应商错误均不自动追加模型请求。合成回归保留旧多轮协议作对照，页面没有切换入口。
   - 诊断中的 agentBudget 区分实报、估算、剩余额度、收尾原因和拦截原因，不含对话或回执正文。
4. [主动私聊](../server/src/core/outreach-plan.ts)在一次请求内决定发送或跳过。仅对相关且已授权的数据预读，不唤起实时测量。允许的保存操作可以附带一项有效邀请，两项先一起校验。跳过时不写入。
5. 空闲联系使用最后一条时间有效的用户或角色消息去重。明确 skip 后等一个完整间隔再判断，已确认未发出的请求释放占位，已发出但结果未知继续按原 24 小时去重。旧窗口只检查最近一次到期机会。超出 32,000 字节时按整条省略较早历史，角色必需资料与最后一条合计仍超限则跳过。没有改写存档。
6. 来电只在当前页面可接听、实际工具已选择、文字保存成功后显示。麦克风不会在响铃或接听时自动开启。通话记录保存发起方、接听结果和事件标识。

[历史统计、验收和发布记录](archive/2026-12/AGENT.md)

## 账号角色写入的业务回执

以下内容对应 `1be6822` 以后的 03 分支。页面何时可执行、前台限制和最后一页关闭的规则由宿主管理，见[架构验收](AGENT_ACCEPTANCE.md)。这些回执不授予工具权限，也不会启动模型、跨页补发或代替用户确认。

[私聊](../server/src/core/private-chat.ts)按本轮范围展开[应用 MCP](../server/src/core/app-mcp.ts)，经[权限策略](../server/src/core/app-tool-policy.ts)和[浏览器桥](../server/src/core/browser-tool-bridge.ts)分派。桥在派发前固定角色、轮次、尝试、工具调用、操作 ID、授权版本、截止时间与当时的业务记录。返回时按同一连接核对，再以[当前业务事实](../server/src/business/role-tool-receipt.ts)决定能否采用结果。工作流继续前复核已接受的效果，定时存活检查只核对连接与授权。MCP 批次在执行前拒绝重复调用 ID，执行后检查取消、在授权清单内、数量、调用 ID 和协议 ID 一一对应。迟到响应不能触发后续步骤。

没有独立业务操作标志的账号页面写入采用以下可选字段。

1. 只有指定的 `tool_request` 携带 `pageReceipt: true`。例如确认主题变更后，[页面](../小手机.html)把该事件的 `operationId` 放入本次保存，交给[页面适配器](../ai/sqlite-page.js)。
2. 既有 `/api/v1/business/page` 信封可带 `toolOperation`，其值是上述 UUID。普通手动请求保持原格式。[页面事务](../server/src/business/page-routes.ts)查找同会话在途操作，再核验角色、授权和预期写入。业务状态不符时回滚，提交成功才使回执生效。断开、撤权、换角或重启后不能用旧请求激活新回执。
3. 旧页面仍能手动保存。老页面缺少该字段时，相关写入即使已保存，角色也无法取得成功证明。集成时应一并交付桥、页面、适配器和业务路由。未知结果禁止自动重放，用户可在对应业务页核对已保存内容。

| 场景 | 成功或暂存的依据 |
| --- | --- |
| 朋友圈和主题 | 保留原有确认。核对新帖身份、原文与公开范围。代回复只允许在已有的可见帖子上追加评论，适配器可先保存未改动的同帖。背景只能按所选颜色更改，保留其他设置和壁纸限制。 |
| 论坛 | [论坛事务](../server/src/business/social-repository.ts)限制角色可变更的字段。回执和续轮复核本轮标记与当前帖子、互动、投票、资料或偏好。分享按精确消息 ID 查未撤回卡片。刷新须返回新的帖子并匹配作者和摘要，重复标记本身不能证明刷新结果。 |
| 情侣与花园 | 关系须已接受，版本须前进。提问核对发起轮次和题目，收藏核对当前用户消息身份、版本及原文。种植、照料、修剪、留言、收获及补评对照轮次、植株和图鉴。照料额外奖励须有本轮时区和新增日志，沿用同一日目标算法，进度最高为 8。 |
| 共读 | 书籍存活、角色和版本一致，气泡只能有一个本轮标记。新写入核对位置和原文，重复回执要求原记录仍一致。 |
| 笔记 | 新建、追加核对用户消息版本、操作和署名、时间以及正文或追加片段。修订和星标校验本轮搜索结果、原笔记及保存后版本。主动联系笔记沿用[一次性凭据](../server/src/core/contact-receipt.ts)与消息一起保存。 |
| 模拟资金、购物与外卖 | 核对付款角色、金额、流水或订单及有效聊天卡片。按引用选择时核对同轮来源和报价，引用用过即移除。无引用的 `onlyPending` 在派发和提交前须唯一匹配同一角色、同一版本的未到期未通知礼物。到达时间和本次新到达卡均须匹配。代付仅处理待确认订单。未接入真实支付。 |
| 日历、日程与日记 | 新日历记录要在派发后出现，角色、标题、日期、时间、无重复和无提醒均匹配。已有日程与日记工具沿用按角色及日期回查，待生成和跳过不会完成目标。 |
| 聊天、通话、媒体和游戏 | [消息凭据](../server/src/business/chat-actions.ts)核对来源版本、气泡、引用、撤回与尝试，提交后消费。表情、头像、游戏、听歌邀请及来电沿用待投递合同。来电邀请和接听分开，图像和语音待生成时不记为送达。 |
| 音乐 | 共听歌单的新建、添加和替换核对已保存版本、所属角色、曲目变化、标题和数量。上下首要求非空白曲名和布尔播放状态，暂停可返回 false。不可用时只返回状态。喜欢沿用前台确认与原服务回读，服务端不推断外部账号的最终状态。 |
| 插件 | [执行器](../server/src/core/plugin-agent.ts)在调用前后检查原授权、上下文与取消，每轮最多调用一次。写入返回空值、空集合、显式失败、待处理或部分结果时标记 unavailable，只读工具保留空结果。其余响应只作为不可信数据，无法据此确认第三方已持久化或收到取消。 |

### 第二轮分组联验

基线 `0cfd950`，03 代码 `e4432cc`。以下各组均只使用本机模拟服务、隔离账号和合成记录。网页及重启联验覆盖列出的场景，未接入真实设备或第三方服务。

| 应用组 | 运行证据与边界 |
| --- | --- |
| 朋友圈与论坛 | [业务事务](../server/tests/business-social.test.mjs)与[角色回执](../server/tests/role-tool-receipt.test.mjs)验证作者、可见性、评论和分享。改变原帖、夹带其他变更、刷新冒用旧帖、互动撤销或投票变化后均拒绝错误成功。 |
| 聊天与通话 | [账号来电](../server/tests/agent-call.test.mjs)验证响铃、用户确认及刷新后读回。[跨页恢复](../server/tests/role-chat-recovery.test.mjs)核对主题与日历分步提交。未验证系统锁屏和真机强杀。 |
| 现实感知 | [设备事件](../server/tests/sense-device.test.mjs)与[感知记忆](../server/tests/sense-memory.test.mjs)验证撤权、迟到、断连和跨页防重。设备和观测数据为合成样例。 |
| MCP 与插件 | [协议](../server/tests/mcp-package.test.mjs)、[插件](../server/tests/plugin-agent.test.mjs)与[重启防重](../server/tests/role-effect-replay.test.mjs)验证重号、授权和未知结果。外部返回不会替代业务凭据。 |
| 日历与日记 | [日程和日记](../server/tests/account-daily.test.mjs)验证错角色、日期、撤权及丢失响应。[状态恢复](../server/tests/role-state-recovery.test.mjs)验证只有已保存的日程才能生成活动。 |
| 音乐与阅读 | [播放和喜欢](../server/tests/music-chat-tools.test.mjs)使用本地播放器与模拟回读。[共读](../server/tests/couple-reading-tools.test.mjs)和角色回执核对角色、书籍版本、位置和原文。播放队列原始索引及远端最终状态未独立验证。 |
| 花园与钱包 | [花园及赠礼](../server/tests/role-tool-receipt.test.mjs)、[购物和笔记](../server/tests/shop-note-tools.test.mjs)及[钱包](../server/tests/role-ledger.test.mjs)核对同角色、金额、日目标、已通知、目标替换和撤回。设备时钟快于服务器时，未来时间的到达回执会被拒绝。 |

在 02 `8d8a495`、03 `e4432cc` 和 04 `dcb75ad` 的隔离源码副本中，工作流按步骤保留已确认计数。重开后须有真实前步凭据、相同目标、有效日期和持续授权。中间步骤缺凭据、取消、超时、撤权再授权或目标变化均不能自动续写。跨应用操作各自提交，前一步已保存的效果保留。见[本轮命令和测量](MEMORY.md#第二轮记忆与跨应用联验)。

### 本地复测与限制

使用 [SQLite 业务回执测试](../server/tests/role-tool-receipt.test.mjs)、[工具协议测试](../server/tests/mcp-package.test.mjs)、[插件回归](../server/tests/plugin-agent.test.mjs)和[浏览器桥回归](../server/tests/browser-tool-bridge.test.mjs)。在 `1be6822` 与初始工作版均复现 F304F01 等待旧档自动补 cards 超时。已初始化夹具显式提供 cards，并增加消息入口可用的等待，保留原 cards 条件和原断言。独立的无 cards 合成旧档在首次打开及获准读取日记前后字节一致，错角色读取失败，模型请求为零。

- `node --test --test-name-pattern="F304F" server/tests/browser-tool-bridge.test.mjs` 在 `4d1ca27` 的夹具上通过 146/146。后续再以 `F304F01|F304F0[234] browser` 定向通过 28/28，包含三种供应商协议的模拟 SSE。
- `node --test --test-concurrency=1` 分组执行。工具、权限、SDK、动态协议、插件、社交及音乐通过 549/549。来电、主动联系、关页、重启、日常工具、MCP 和记忆场景通过 70/70。购物、笔记、共读与业务回执组在前一修订通过 148/148。组间有重叠，各次退出码均为 0。
- 初次六文件组合执行退出 1，1462 通过、17 失败。隔离环境中有 5 项临时配置或推送密钥初始化失败，改用隔离临时目录复跑后为 1467 通过、12 项档案读取等待超时。修复后单独重跑上述受影响组，未在最终提交再跑整个组合。测试没有访问真实账号、真实模型或外部服务。
- 同一轮点击、回执和后续步骤之间允许出现取消。已提交的业务变化不会因摘要失败自动撤销，未收到确证也不会升级为成功。进程重启只从已经保存的业务记录恢复。未持久的在途凭据失效。跨窗口最终集成、真机和最新 PR 的 CI 仍需独立验收。
