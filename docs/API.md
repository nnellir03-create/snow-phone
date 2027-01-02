# API、设置与用量

### 私聊附件

[私聊请求](../server/src/core/private-chat.ts)沿用 `chatImages`，按气泡顺序提交照片及表情包，合计最多 6 张。可选的 `chatDocuments` 最多 4 项，每项含从 1 开始的气泡序号 `part`、文件名 `name` 和最多 12000 字符的正文 `content`。只有私聊接受该字段。文件正文作为不受信任的资料单独计入上下文，不拼进用户原话或用作操作授权。超出上下文预算时拒绝本轮请求，不静默截断。

### 亲密邀请、购物和阅读

每日邀请沿用本地时间 17:00，晚开页面只补当天。角色通过 `together-invite-generate` 自选话题，返回 `question` 和 `kind`（文字为 `answer`，照片为 `photo`）。已有猜题仍可完成。提交照片时，`together-invite` 接收单张图片及可选配文，支持视觉的模型可据此回复。完成后在亲密邀请下方按日期展开查看问题、用户回答和角色回复。旧记录只显示实际保存过的内容，不补写历史。详见[后台触发与去重](WAKE_V2.md)和[浏览器回归](../server/tests/web-recover-timed.test.mjs)。

当天尚未生成问题的旧邀请可以沿用旧类型预约，实际生成时仍允许角色自主选择内容和回答形式。离页恢复收到无效的结构化结果时，只记录不可用状态，不保存无效原文或重复派发。见[离页恢复测试](../server/tests/web-recover-timed.test.mjs)。

邀请生成或回复期间，单独更新花园不会让请求失效。后台生成会重新校验邀请来源，按最新版本写入邀请，保留花园记录。切换伴侣、重新建立关系或更换邀请后，旧请求不能写回。见[前端并发回归](../server/tests/timed-page-retry.test.mjs)、[页面请求](../server/tests/timed-app-events.test.mjs)和[后台生成](../server/tests/wake-service.test.mjs)。

购物刷新携带所选角色的资料、商品类别和近期推荐名称。共读讨论按当前阅读位置保留最近五次讨论，查手机中的书籍批注按角色和书籍保留最近五条批注。两者保留阅读世界书及原文。以上请求按[场景读取规则](MEMORY.md#亲密邀请购物和阅读)加入获准的近期私聊和相关记忆。

[购物刷新](../frontend/shopping.js)在保存新商品时并行读取生图设置。商品保存成功后即可浏览和加购，配图按同一配置版本最多两张并行生成，逐张预览。若批量保存失败，撤下未保存的预览并提示，不自动重试付费请求。见[刷新与保存回归](../server/tests/chat-refresh-speed.test.mjs)。

### 私聊最终回复参数

账号私聊的 OpenAI 兼容接口在单独调用 `finish_private_reply` 且参数仅有字符串 `reply` 时，将原文作为一条气泡按原规则校验。此兼容处理不增加请求，不修补带操作的参数。校验失败仍返回 `invalid_tool_arguments`。单次决策的 `modelRounds[].replyIssue` 只报告当轮允许的字段名、未知字段 `unknown` 或组合错误 `combination`，不记录参数值或模型生成的未知键名。见[组合回复测试](../server/tests/combined-reply.test.mjs)。

私聊开启「AI 表情回应」且最近 5 条消息没有角色表情回应时，角色共用「自选 12 个常用表情」。未自选时用默认 12 个。两种回复工具只提供本轮列表内通过单个 emoji 校验的选项。无效项单独忽略，保存和断线恢复重新检查当前选择。图片表情包目录独立。

当轮提供表情回应时，带有效正文气泡的最终回复会先核对可选的 `reaction`。两端空格和等价显示形式按本轮允许的原表情处理。空值、未知表情、多个表情或短表情数组按不回应处理，保留通过校验的正文和引用，不重试模型。没有授予的已知表情、任意文本、对象及其他操作仍按原约束校验。

普通私聊（含重生）只有通过 `finish_private_reply` 校验的 `quotes` 才会生成引用回执。本轮有独立编号的用户气泡按发送顺序分配 `m1`、`m2` 等短编号。每条引用的 `index` 从 0 开始，指向角色的回复气泡。`refs` 只填一个来源编号。同一索引重复出现或包含多个候选时，服务端按原回复顺序、同段提报顺序保留首个符合引用权限的来源。有效编号混有未知编号时忽略未知项，不因此丢弃正文、媒体或重试。全部编号未知、索引越界或同时撤回引用目标仍按无效参数拒绝。角色可以换序回复、跨段重复引用同一条，或不引用。服务端按回复顺序返回核验后的引用，前端在对应气泡上方展示并可点击回到原气泡。单气泡模式合并正文后只签发索引 0 的一条有效引用，无可用来源时不加引用。工具返回多段时，合并正文最多 16000 个 UTF-16 代码单元，空间不足时缩短或省略段间换行，不截断正文。用户多引和历史存档不变。见[排队和刷新测试](../server/tests/board-vision.test.mjs)。

角色回到先前话题时，可以引用这轮实际带入的同一会话用户消息（`U`），也可以引用用户本次明确引用的来源。未经检索的普通回复不主动引用角色自己的消息或只读归档（`A` 为归档用户消息）。已撤回、未带入的历史和通话内容不提供可用的历史引用编号。原有撤回更正和显式引用规则保留。普通 JSON 的引用字段不会执行。见[上下文测试](../server/tests/chat-context.test.mjs)和[组合回复测试](../server/tests/combined-reply.test.mjs)。

### 私聊历史检索

账号私聊在既有请求内提供只读工具 `search_chat_history`，没有新增 HTTP 路由。当前和历史聊天文字不构成该工具的拒查开关。角色可以直接回复、检索后不引用或按需引用。必填 `keyword` 为 1 至 100 字符的字面子串，可选 `sender` 为 `user` 或 `character`，省略时查双方。可选 `from`（含）和 `until`（不含）是带时区的 ISO 时间戳。账号、角色和重生时的历史边界均来自已核验的会话与来源消息，工具不接受这些参数。

返回 `matches` 数组，先查正式消息再查归档，各自从新到旧，最多 4 条，数组序列化后最多 3200 字节。每项含本轮 `ref`、`sender`、UTC `time` 和原文 `text`。时间缺失时返回 `null`，有时间筛选时跳过。长文仅返回命中位置附近的连续原文并标记 `excerpt: true`。普通分段归档优先返回并定位匹配气泡。仅跨段命中、分段编号无效或重复（含与默认编号冲突）时，返回整条原消息，点击后高亮该消息的全部分段。媒体卡片保留整条来源。原消息和引用预览仍按真实来源解析。空数组不代表其他范围没有记录。

检索后可不引，也可在 `finish_private_reply` 的 `quotes` 中使用本轮返回的 `h1` 等短编号，每个最终气泡仍至多一条。编号只用于本次回复的引用，不是业务 ID。详见[权限和轮次](ACCOUNT_AGENT_TOOLS.md#私聊历史检索)。

### 账号记忆中心

沿用绑定角色的同源 POST `/api/v1/business/memory/action`，导入和撤销仍走原有 transfer 通道。操作均使用合成账号完成本地验证，参见[记忆说明](MEMORY.md)。

- `settings.value.recallRole` 和 `writeRole` 为可选布尔值。视图的 `roleBehavior` 给出本角色的开关值，`effective` 表示组合权限。首次读取不落库。
- `mergeNotes` 接收当前 space、request UUID、手写字段和 2 至 100 个互异的 `sources[{id,stamp}]`。stamp 取自条目 editStamp。撤销使用 `undoMerge` 携带 space、id、stamp。版本冲突返回 memory_stale。
- 账号版 `save` 在落库事务里核对角色、空间、来源消息、修订和仍有效的原话回执。重复请求仍可成功，避免重复创建材料。条目可带 `chatQuote`、`fromHistory` 和授权范围内的 `topics`。可读资料提供标签、目录和标题用于筛选，资料正文仍经 `readDocument` 请求。
- 账号版 `view` 携带当前角色的 `toolAllowed`。最近读取的 `logs` 逐项复核引用，进程内保留的 `diagnostics` 或 `toolOnly` 可选。持久回执不新增查询、正文或诊断。关闭读取或扩展检索后不返回读取记录。
- `spaceLink` 反向保存传 `reverse: true`、原起点和终点、`remove: false`、完整的 type、weight、description 和 spaces.stamp 对应的 expected。缺少版本、原关系消失或目标方向已有关系会拒绝操作。校验、删除旧方向和写入新方向在同一事务中完成。
- `label` 携带 space 和与 ids 对齐的 stamps。reviseNote 使用 expected，describe、connect、changeEdge、disconnect、split 使用 facts.stamp 作为 expected，spaceLink 使用 spaces.stamp。旧客户端兼容字段可选，新界面传入版本。旧调用不带预期值时无法检测所有并发编辑。
- `readDocument` 默认按引用核验授权和版本，档案管理视图显式传 manage 为 true。访问仍受原有账号与空间控制。`stageOriginals` 通过当前 stage UUID 重新检查消息及授权。`checkEvidence` 用于复核已打开的来源、阶段摘要依据和资料引用，只返回 valid。

账号 `writeNote` 使用创建请求识别手写笔记。同一请求重试仍核对类型、标题和内容，冲突返回 `memory_stale`。历史回执不能单凭条目编号提供 `sourceIds`。`undoHistory` 仅归档能确认属于该批次且仍满足版本、锁和关联条件的产出。请求格式不变。

账号记忆条目不再返回 `localOnly`。整理页召回记录中的 `injected` 只提供当前空间材料的标识、版本和片段位置，标题和正文留空。召回页按时间倒序核对权限、空间、实体版本及分段位置，跳过失效引用和空记录后最多返回 100 条。同轮追加拒绝跨空间或不完整的来源引用。历史记录不能替代本次读取授权。

账号归档与恢复使用 `archive`，须传 `id`、`value`、查看时的 `space` 和 `version`。批量 `archiveBatch` 须传 `ids`、`archived`、`space` 和与 ID 顺序一致的 `versions`。缺少空间或版本、切换空间、重复选择或任一版本失效均拒绝整批，陈旧视图返回 409 `memory_stale`。刷新列表并重新选择后再提交。旧 `legacyRevision` 和账号设置中的 `idle`、`interval` 返回 403。

账号版[记忆空间](MEMORY.md#账号空间运行时)继续使用同源 POST `/api/v1/business/memory/bind` 与 `/api/v1/business/memory/action`。操作携带当前角色绑定 ref。spaceFolder 按 space、path 和可选 destination 或 remove 操作目录。spaceLink 指定有向 source、target、remove，可传 type、weight（0–1）、description。editChunk 校验资料版本与零起始段落 index。spaceGraph 返回当前空间的授权实体和有向关系，rankPreview 使用草稿权重，indexBatch 支持重建。设备密钥仅按操作和授权渠道传递，缺少语义服务时试算仍可返回其他通道。无空间绑定的旧提案审批返回 409 memory_legacy_unavailable，不回写旧库。

私聊的 `insights` 可逐项返回。模型用角色第一人称表达当下没说出口的具体想法（`thought`）、对用户的看法（`perspective`）和心愿（`wish`）。看法有新依据、心愿出现或改变时可分别更新。省略或返回 `null` 保留原值。前端对看法和心愿忽略仅大小写、空白或常见标点不同的重复内容。私聊与主动联系共用回复条数上限。开启拆泡后，角色根据自身性格和对话节奏决定条数。

私聊的 `current` 和历史用户项可携带 `bubbleParts`。服务端只在各部分用换行连接后与原文完全一致时按独立用户消息传给模型，气泡内部换行原样保留。绑定 SQLite 消息时以已保存的分段为准。一次发送仍作为一轮选择、裁剪和授权，分出的气泡共享原消息引用。语音前的多条文字与转写按发送顺序保留。

账号版的主动联系结果可附带 [头像下的心声](WAKE_V2.md#头像下的心声) `heart: {first, at}`，与 `message` 同级。旧数据可带 `third`，界面只显示 `first`。发送和沉默均可携带，`at` 为服务端毫秒时间戳。已有 `POST /api/v1/b2/timed-work` 通过 `hearts` 返回获准角色的 `role`、`natural` 和可选的 `heart`，供重新打开页面和后台同步使用。

账号版[自主唤醒接口与版本校验](WAKE_V2.md#接口与存储)使用同源 `POST /api/v1/b2/wake-v2`。自然节律配置和角色授权分别校验版本，关页运行须另行授权。首次授权或替换密钥时，随全局设置提交 `authorizeKey: "shared"`，使用当前设备文字模型密钥。禁止传入非空 `key` 或其他授权方式，旧客户端提交这些字段将返回 400，且不会发起模型请求。服务端验证当前模型成功后加密保存，返回 `keyMode`、`keyStored`、`hasKey` 和可选的 `keyFailure`（时间及错误码）。省略两字段保留原配置，关闭关页运行并提交空串 `key` 可撤销。`keyMode` 中的 `independent` 仅标识历史存量。旧授权关闭后须授权共用才能重启，否则返回 422。固定间隔单独保存。`POST /api/v1/b2/timed-work` 对走自然节律的 idle 和 sense 任务标记 `autonomous: true`，仅用于前台调度，执行时服务端重新检查角色授权。

[私聊](../server/src/core/private-chat.ts)的 `board` 允许桌面角色在本轮回复附带一条可选的 `desktopNote`，最多 120 字符。[留言板](../frontend/desktop-notes.js)显示今天的实际条数。每个角色按配置时区每天最多保存两条桌面留言，成功后冷却六小时。私聊、恢复任务和[账号后台唤醒](../server/src/core/account-jobs.ts)按桌面角色和来源轮次去重。后台可在发送或跳过主动消息时附带留言，不额外调用模型。用户的隐私要求和留言拒绝仍有效，前一轮对其他事情的拒绝不会持续禁止留言。旧版定时草稿保留。

[页面同步](../ai/sqlite-page.js)接收单独新增的留言及同批新增的主动消息，保留原有最近 30 条的存储规则。编辑、撤回或未保存的本地改动仍走原冲突处理。[托管任务](../server/src/core/character-wake.ts)按新对话来源核对发出记录，按请求预算取近期内容，不重放结果未知的请求。

当前轮的 `chatImages` 最多包含 6 张照片或表情包。同一角色保存期间防止重复发送，分段输入的第七张表情会在加入草稿前被拒绝。浏览器将每张转为静态 JPEG，每项 Base64 最多 240000 字符。需要视觉模型才能理解画面。开启「允许发起 App 功能」后，角色可按名称选择已命名表情包随私聊回复发送，目录最多 64 项。

`POST /api/v1/b2/garden-care` 接收 `role`、`zone` 和当前存档 `head`，仅为已授权的梦境盆栽签发一次性照料回执。网页通过 `gardenVisit` 在 40 秒内提交，服务端复核会话、日期、权限、存档版本和本次操作后应有的整条情侣空间记录。详见[每日照料](DREAM_GARDEN.md#每日照料)。

普通私聊先保留必要指令、当前输入、已选人设和应用信息、明确引用，再给能放下的最近完整一轮（含连续回复和引用索引）、手动记忆及已授权召回留空间。世界书按前端既有顺序选择完整条目，跳过超预算项后继续尝试后项，剩余空间从新到旧加入完整历史。旧客户端只发整段世界书时仍按整段处理。新版请求的 `worldbookLayout` 只传标题和条目的 UTF-16 长度，`worldbookLimited` 标记前端预算排除，均不发送给模型。

诊断中 `estimatedInput` 保留含格式开销的 UTF-8 字节估算，`estimatedTokens` 按每项字节数除以 3 向上取整，与供应商实际用量分开。查看 `selection.history`、`includedTurns` 和 `availableTurns` 可区分关闭、无历史、超限、部分或完整带入。轮数只统计进入组装器的历史窗口。世界书的 `selection.worldbook` 区分未命中、预算不足、部分带入和完整带入。这些诊断不包含条目正文或消息内容。

网页 [小手机.html](../小手机.html) 的 settings 和 settingsHub 负责设置入口。请求由 [客户端](../ai/core-client.js) 和 [账号页面桥接](../server/src/core/account-page.ts) 进入 [Fastify](../server/src/core/app.ts)。账号和会话见 [accounts.ts](../server/src/core/accounts.ts)。仅在涉及模型时查[模型规则](MODEL_RULES.md)。

账号版原有「设置」页保留左上角返回键、外观与排版、模型与连接、通用与行为。点右上角菜单打开侧栏。侧栏按顺序提供数据管理、插件、Keys 管理、通知、Token 账单、主题。[插件](PLUGINS.md)支持在线接入、ZIP 与 Operit 工具包导入。[通知](NOTIFICATIONS.md)可按设备选择类型并开启后台推送。账号版仅在侧栏提供「主题」，紧接账单且不加分隔线。单机版仍从原设置页进入。设置和侧栏可跟随系统或手动选白色、黑色，保留强调色和透明度。主题导入留待后续。底部「退出当前账号」只退出当前设备，随后返回原登录页。

### 账号定时请求与会话

`POST /api/v1/b2/settings-session` 在签发和复用会话时都返回 `csrf` 和 `expiresIn`。复用时后者是实际剩余秒数，不延长会话。账号页发现有效期已过或时钟回拨时，在下一次 `POST /api/v1/b2/timed-work` 前先通过原同源入口确认会话。原认证、Origin、CSRF 校验和到期策略保留。

### 梦境花园到访

账号页通过 [账号客户端](../server/src/core/account-page.ts) 向 `POST /api/v1/b2/garden-visit` 提交 `{role,page,zone,head}`。`head` 为当前页面读到的 `{generation,sequence,digest}`，服务端在发起模型请求前比对存档版本。角色必须与当前桌面选择相同。`page` 是本次 HTML 文档的一次性标识，`zone` 使用浏览器的 IANA 时区。请求沿用登录、Origin、CSRF、账号模型队列与设备密钥流程。首个合法请求消耗页面标识，不进入可恢复任务队列。

账号页在主动唤醒和感知联系中可传入 `format`。其中 `limit` 是本轮气泡上限，`texting` 表示短讯风格，`media` 列出已启用的语音和图片，可选的 `stickers` 只含编号和名称。首条消息仍在 `message`，后续文字在 `following`。可选的 `media` 指定气泡编号和媒体类型，图片附场景描述。客户端按普通私聊流程先保存文字，再请求和保存媒体。详见[主动消息](WAKE_V2.md#主动消息与私聊设置)。

[到访处理](../server/src/core/dream-garden.ts) 在无资格、角色忙碌、重复请求、回复截断、留言与动作明显不符或结果作废时返回空对象。成功返回 `id`、`role`、`tool`、`day`、`at`、`started`、`actions`，以及可选的 `note`、`task` 和 `seed`。客户端复核角色、对应花盆与存档后用原页面保存通道提交。`PUT /api/v1/business/page` 的 `gardenVisit` 携带本次 `id`，只允许对应角色的一条情侣空间变更。事务再次核对会话、权限、日期、配置和存档版本。只有在消费到访标识前明确返回 `409 business_generation_conflict` 时，客户端才可重读同一存档并在目标未变时以原到访编号重新提交一次。写入结果未知时只查回执。模型请求不会重发。详见[到访和存档](DREAM_GARDEN.md#角色到访)。

### 朋友圈、酒吧和花园上下文

朋友圈发帖与回复、花园留言和酒吧局内请求可携带短期角色绑定 `sceneRef`（binding、channel、role）。服务端从路由和已核实的酒吧会话确定场景。该绑定不能与私聊记忆凭据或工具连接混用。发出请求前重新核对来源和设置，失效时中止。输入沿用模型上下文窗口扣除输出预留后的空间。

`selection.sceneContext` 返回场景、来源数、读取原因和已绑定时的使用方式。朋友圈的 `style_only` 只发送固定语气提示。世界书状态见 `selection.worldbook`，估算用量见 `estimatedTokens.memory` 和 `estimatedTokens.worldbook`。详见 [记忆说明](MEMORY.md)。

### 聊天火花

已认证页面使用 `GET /api/v1/business/chat-sparks?zone=Asia%2FHong_Kong` 读取当前账号的[聊天火花](../server/src/business/chat-spark.ts)。优先采用账号已配置的唤醒时区，否则使用页面提供的有效时区。结果为 `{day, zone, sparks}`，其中每项包含 `role`、点亮天数 `count`、状态 `state`、重燃进度 `progress` 和今天是否已聊 `today`。没有火花的角色省略。查询不返回聊天正文，不接受指定账号或角色，不在加载时迁移存档。

每个角色每天第一条有效且成功保存的用户私聊计一次。文字、语音、图片、表情、礼物和分享等使用原消息的发送日期。角色单方面主动联系、通话记录、系统事件、未成功保存的消息、撤回、删除和可识别的导入历史不计。编辑、重生和同日重复发送不额外增加天数。

账号版由服务端核对当前私聊来源，按账号和角色计算。仅浏览器持有存档的独立版在新发文字或语音时，可在私聊请求顶层提供 `standaloneSpark`。服务端核对轮次、可用的角色绑定和字段类型，仅向模型传递天数、状态、今天是否已聊及重燃进度。该字段不进入历史消息，账号版及有业务数据库的服务不会采用客户端提供的统计。

- 当天已聊为 `lit`，第二天尚未聊为 `waiting`，当天发消息即可续上。
- 漏掉 1 至 6 个完整自然日后为 `gray`。回来连续聊天的前两天为 `recovering`，保留原天数，进度为 1 或 2。第三天恢复并一次计入这三天。中途再漏掉完整一天则重算重燃进度。
- 连续 7 个完整自然日未聊时消失。再次发消息从 1 天开始。例如 1 日最后聊天，2 至 8 日均未聊，9 日零点消失。

见[账号隔离、时区和重燃测试](../server/tests/chat-spark.test.mjs)及[主动联系](WAKE_V2.md#聊天火花与主动联系)。

### 私聊历史、引用和撤回

开发版由服务端从当前账号库和授权角色确定私聊会话。一次正式角色回复在保存展示明细前按 `attemptId` 写入一个[会话记录](../server/src/business/chat-timeline.ts)，同轮所有气泡共用该时间戳。历史分页按会话和时间读取，同毫秒按原顺序、气泡序号和消息 ID 排序。原分页游标由服务端在当前会话中解析。原消息 ID 仍用于引用、修订和撤回，调用方不能指定其他会话。

私聊回复与重生按「对话读取轮数」读取同一角色的最近对话。新对话不足时从迁移前的记录向前补足，按完整轮次和本轮预算选择，无须先翻到旧消息。设为 0 可关闭自动历史。日记、通话和主动联系不因这项改动增加旧消息。单机旧档和未转换的账号旧档保持只读。历史和新消息的气泡共用主题颜色和透明度。

账号历史转正后，旧消息和新消息进入同一条时间线。长对话首屏展示最近 100 条，向前翻页或点引用可定位更早的消息。通讯列表按双方最新消息排列，桌面「最近消息」只显示角色最近一条有效消息。角色主页只显示原名，取消朋友资料和备注入口。朋友圈预览最多展示三张最近的配图，完整内容仍可从朋友圈打开。

[离线工具](../scripts/promote-account-history.mjs)只处理已经迁移的账号业务库备份。先在隔离环境运行 `npm --prefix server run build`，再运行 `node scripts/promote-account-history.mjs VERIFIED_ACCOUNT_BACKUP NEW_STAGING_DIRECTORY`。输入是停写后用 `backupLibrary` 生成的已发布账号备份，输出目录须与源备份分离且尚未创建。工具在副本内转正，核对角色、引用、收藏、消息数量和外键，生成校验后的 `candidate` 备份与独立的 `business` 目录。无法确认的收藏关系会阻止转换。重复处理已转正的备份不会增加消息。启动服务不会自动转换，也不会切换线上账号。切换前另行确认停写、备份、候选库验证与恢复方案，勿重导迁移补丁。

打开消息操作菜单可引用新旧消息，能连续选多条、逐条取消或清空。点击引用可定位原消息。用户主动选择的引用即使在自动窗口外也会传给模型。已撤回、删除或重生替换的目标显示不可用。引用内容超出输入容量时会提示减少引用后重新发送。

转正的账号消息和新消息遵守相同的编辑、引用、重生和撤回规则。原账号历史的转正标记按角色、消息及回复尝试匹配，不能进入七天自动检索或其向量输入。原聊天历史和手动保存仍按各自权限使用。用户可在自己的消息菜单中选「撤回」，勾选一条或多条并确认。角色只能撤回自己发出的消息，不能代用户操作。双方撤回普通消息都不限时，不设单次条数上限。撤回不会撤销订单、转账或其他独立业务操作。已发出的通知、已提交给供应商的请求及另存的收藏或长期记忆不能通过撤回收回。

- 私聊请求的 `chatSource` 用角色和已保存的用户消息绑定当前轮。服务端核对轮次、原文和归属后，从[私聊上下文](../server/src/business/chat-context.ts)读取候选。撤回提示不计入有效轮数，撤回不触发新模型请求。可选工具能力查询失败时仍核实消息来源。无法确认角色绑定时保留已发消息并提示手动重试。
- 新消息的 `quotes` 存目标 ID、历史标记及适用的回复尝试 ID，旧档引用预览读取时解析。用户批量撤回使用 `withdraw`。角色动作使用带会话回执的 `agent-reply`，随回复在页面事务中提交。见[角色工具](ACCOUNT_AGENT_TOOLS.md#私聊引用与撤回)。
- 账号版同一浏览器的其他标签页收到撤回通知后，会从服务端核实状态再更新引用。通知本身不带原文。页面合并远端修改、手动重试和重生时也会核对撤回状态。
- 同轮先发后撤的文字仅在当次页面短暂显示，持久化结果只保留撤回提示。手动撤回正在生成回复的来源消息会取消该次生成。

### 语音错误诊断

「设置 → 侧栏 → Token 账单」的语音合成明细保留可识别的上游拒绝码和字段名。朗读会与最近 30 条账单中时间最接近的同角色成功试听对比，分别显示音色、合成参数是否一致。参数包括服务地址、协议、模型、音色设置和输出格式，不含正文和密钥。账单只接收本账号运行期间生成的临时比对标记，不保存原始音色 ID 或服务地址。角色标识缺失或无效、账号服务重新载入、旧账单缺少标记或没有对应试听时，无法对比。不会为诊断发起额外语音请求。

角色页可选择中英文固定短句试听，选择只对当前表单生效。普通文字朗读优先使用已保存的角色音色。供应商拒绝时，弹窗展示可用的 HTTP 状态和受限错误码，点「重试」才会再次请求。不会改用其他音色或供应商。

自动语音在回复保存后与气泡展示并行合成，后续文字和下一轮对话可继续。合成期间隐藏正文，成功后在原位置显示语音条并提供「查看文字」。失败时保留文字和手动播放入口。

合成、识别、模型目录和音色目录的操作标记分别是 `tts`、`stt`、`models`、`voices`。供应商 HTTP 错误仅返回白名单原因 `upstreamCode` 和可识别的字段名 `upstreamParam`。未识别的原因显示 `unclassified`。不回显供应商原文、请求文本、音色 ID 或密钥。不会自动重试。目录请求不计入模型请求账单。

### 私聊工具诊断

普通私聊和固定工作流默认只请求一次语言模型。原账号记忆专用通道仍可查证和续查。账号普通私聊请求可在顶层传 `adaptive: true` 启用[按需二次决策](ACCOUNT_AGENT_TOOLS.md#本轮工具反馈与增强决策)，合计最多两次语言请求。旧页面省略此字段。服务端按角色权限和本轮需求自动读取资料。personal.inlineGeneration 为 true 表示客户端支持保存同次返回的日记、日程和论坛内容。snapshotReads 仅列出完成的读取名称。应用读取计入 agentBudget.toolCalls 和回执字节额度，记忆预读使用记忆预算。

账号私聊的终态响应可含 `agentState`，流式 done、error 和原任务读回都使用同一格式。model 标记 not_sent、unknown 或 completed，表示语言请求状态。它不能证明最终消息已保存。steps 只含安全工具名、write、state 和可选的 reason、limit。state 区分 not_sent、unknown、completed、pending、denied 和 failed。partial 表示部分写入已核验，另有写入尚未完成。events 使用从 1 开始的 step、phase 和本轮累计 elapsedMs。预读已完成且无需重新派发的步骤可出现 cached。

`agentState.modelRounds` 按顺序列出各次请求的发送状态，`agentState.model` 表示最后一次。首轮完成后若续轮在发送前撤权，状态为 `["completed","not_sent"]`，原请求不重发。`calls` 只计可能已发出的请求，`agentBudget.modelCalls` 包含预算预留，不能据此判断扣费。

读取结果将 no_match、already_provided、page_end 和 budget_exhausted 分开。already_provided 表示本轮已提供全部匹配内容，不重复传输正文。额度原因含 memory_count、memory_budget、receipt、tool、model、token。执行异常可返回 permission_revoked、declined、state_changed、argument_conflict、receipt_missing、execution_failed 或 cancelled。前台明确拒绝或状态变更可以在失败回执传 tool_declined 或 tool_state_conflict，终端错误仍兼容 tool_failed。单凭工具报错不能证明写入未提交。

已发出的私聊在等待模型、接收回复或提交工具回执时，切换标签或短暂冻结页面不会主动取消请求。工具回执的 HTTP 确认丢失时，页面继续等待同一条流的最终结果，不重放工具。单项工具和[前台确认](ACCOUNT_AGENT_TOOLS.md)仍有时限。关闭页面、断网、停止生成或服务端检测到连接断开会取消本次请求。浏览器被系统终止后无法从原连接恢复。超时、连接中断和供应商错误均不会自动重发模型请求。没有收到完整结果时无法确认扣费，手动重试可能再次计费。

等待模型期间仍校验账号、角色授权与配置。未使用的工具连接须在一分钟内认领，认领后只绑定这一次私聊。操作确认、单个工具执行、会话有效期和次数、用量上限仍生效。定时任务、语音合成、识别和生图沿用各自的限制。部署账号版时先更新兼容 `open` 和 `chat` 的[前台中继](../deploy/foreground.mjs)，再更新[应用端](../server/src/core/foreground.ts)。

offeredActions 表示候选能力。toolRounds 记录实际提交的工具名和收到的 HTTP 状态。未收到响应头时没有状态，空数组表示未提供可执行工具。不会记录参数、原始错误正文或 Gemini 签名。顶层 modelRounds 保留各轮诊断，可包含发送前被拦截的尝试，发送状态见 agentState.modelRounds。

modelRounds[].events 按执行批次记录 tool_call 和 tool_result。slot 在每个模型轮次内从 1 递增，回执按调用顺序配对。调用只显示规范化工具名，插件统一显示为 plugin。结果状态包括 received（已收到，业务是否成功以真实回执为准）、pending、declined、failed、unavailable、unconfirmed（未能核实）。事件不含调用 ID、参数或结果正文，不写入账单。

私聊工作流执行时，toolRounds 里的 run_private_workflow 是模型可以选择的计划入口，modelRounds 中的 selected 记录程序实际提交的工具。命中本轮缓存时不重复提交。workflow.planned 是计划步数，cachedReads 是复用的读取数，verified 是完成校验并可供后续步骤使用的结果数，执行中断时可能省略。outcome 区分 success、unavailable、failed 和 interrupted。消息、工具参数、选择条件和业务引用均不记入诊断。详见[私聊工作流](ACCOUNT_AGENT_TOOLS.md#私聊工作流)。

私聊由程序在执行前验证整批工具参数。无效批次、超预算、缺少回复、拒绝和执行失败均不再向模型发起纠错或收尾请求。操作成功而模型未附文字时，程序按回执反馈。

modelRounds[].rejection 只含固定原因和可确认的工具名。第三方名称统一为 plugin，未知名称省略。不回传被拒参数或校验原文。早期的多轮诊断保留原样。

`modelRounds` 按轮记录触发原因、提供工具数、通过参数校验的选用名称、请求展开的包数和有效回执数。仅本次诊断显示选用名称，第三方选用统一显示 `plugin`。回执数不等于保存成功数。`connectedMs`、`sentMs`、`headersMs`、`modelMs` 分别是从本轮开始到 TLS 就绪、请求写完、收到响应头和结束模型处理的累计毫秒数，未观察到的阶段留空。`toolMs` 单独计算工具处理耗时。私聊与主动联系的账单明细只保留阶段、数量与耗时，不记录工具名、参数或执行内容。旧记录不补造数据。

OpenAI 官方 `https://api.openai.com/v1` 的 GPT-6 系列在提供工具或续接工具结果时使用 `/v1/responses`，设置 `store: false`，仅在本轮内随工具结果回传所需推理项。流式响应以 `response.completed` 的完整输出为准。纯文本请求和 11lab 等第三方兼容地址继续使用 Chat Completions。

文字接口 HTTP 400 只显示允许列表中的错误类别和参数根字段，无法识别时显示 `unclassified`。不回显供应商错误原文、参数值和嵌套路径。HTTP 503 不自动重试。

`calls` 统计当前私聊的模型发送尝试次数。它不能用来确定供应商扣费次数。OpenAI 兼容通道的 Gemini 签名仅随原工具调用回传到同一轮对话的后续请求，流式和非流式均保留。

### 桌面和字体

「设置 → 系统字体」分别选择中文字体和英文与数字字体。系统黑体使用当前设备的无衬线字体。Manrope 随应用分发。旧设置首次打开时保留原来的中英组合，更换一项不会覆盖另一项。

桌面「最近消息」按「角色原名：最后一条有效消息」显示，名字不加粗，点标题仍进入对应聊天。三项打卡只显示图标和数值，读屏保留名称、单位和未同步提示。卡片不显示拖动条，拖动标题旁的空白区域或聚焦标题栏后用方向键可以排序。下方的高度箭头不随字体变化。游戏入口显示「游戏」或「Games」，存档仍沿用原有入口标识。

### 页面操作

[弹窗](../frontend/dialogs.js)支持点外部收起。编辑后点外部或按返回键先询问是否放弃，取消后保留输入。说明气泡一次只展开一个。系统手势映射的浏览器返回优先处理当前浮层，然后逐级回到桌面，在桌面继续返回时保持当前页。页面内右滑不再触发返回，桌面翻页、音乐切歌等组件横滑仍然有效。

同一次打开小手机期间，从桌面重新进入「听歌」会恢复离开时的页面、搜索内容、已加载的列表和滚动位置。悬浮球和聊天中的一起听邀请直接打开播放器。通过迷你播放器进入播放页后，最小化再恢复仍可返回原歌单。每日推荐跨日更新，手动刷新和切换音乐账号仍会更新相应内容。

### 数据管理

账号版从设置右上角菜单进入「数据管理」。只提供完整存档，没有按模块导入或合并。导入、清空角色和重置都显示当前账号和确认按钮，操作前建议先导出。

- 账号页面在同一会话中复用已读取的图片和语音，内存缓存按 64 MiB 预算淘汰旧项。只有用户收藏的图片及用户收藏或手动保存的语音写入按账号隔离的 IndexedDB。每次加载只保留本账号仍可访问的收藏或保存项，复用前核对媒体摘要，退出账号时清理本地缓存。浏览器存储不可用时回退至已授权的原件。完整存档保留收藏和保存的媒体原件，换设备导入后可直接读取，无需重新生成。
- 导出生成单个 `.snow` 文件，最大 2 GiB。包含业务数据、角色资料、对话、书籍与媒体、角色记忆库、模型配置和最近的 Token 账单。登录凭据、设备绑定、通知订阅和偏好、定位记录、本机模型 Key 和应用工具授权不随文件迁移。已安装插件随存档导入并停用，需要重新启用和授权。文件持有者可以在同一服务的其他账号导入，须按私密资料保管。
- 导入覆盖当前账号的业务数据，保留目标账号的用户名、邮箱、密码与登录身份。导入后需重新设置本机 Key、设备配对和工具授权。重置使用新账号的初始化流程。导入和重置都会解除目标账号所有设备的通知订阅。两者只清除此浏览器当前账号的 Key，无法远程清除其他设备的浏览器存储。
- 清空角色按角色 ID 处理，保留角色资料、工具授权和其他角色的数据。清理聊天、通话、记忆、日程日记、关联交易与互动、角色署名和带归属的模型输出。共享备忘录只去掉指定角色署名的追加段，其他角色的评论、讨论和阅读进度保留。旧模型输出缺少角色标记且无法从请求回执确认归属时保留，避免误删。该操作不改写第三方服务和此前下载的备份。

[账号转移服务](../server/src/core/account-archives.ts) 先经 `POST /api/v1/business/data-ticket` 验证会话、Origin、CSRF 和业务版本，再凭单次操作票据访问 `POST /api/accounts/data/transfer`。账号繁忙时拒绝切换。导入在独立目录完成[文件认证](../server/src/core/archive-format.ts)、数据库完整性、外键和媒体校验。账号切换生成新业务版本，旧页面不能再写回旧版本。切换中断时根据身份库记录恢复。清除规则见[角色交互清理](../server/src/core/clear-interactions.ts)。

[数据测试](../server/tests/account-data.test.mjs)覆盖存档完整性、并发和共享数据保留。[浏览器测试](../server/tests/account-browser.test.mjs)使用合成账号，覆盖导出、取消、角色清空、无效文件、跨账号覆盖和重置。

### 角色记忆管理

开发版账号记忆整理在 `view` 的 `organizer` 分区返回 `selectable`（消息 ID、版本和预览）与 `queued`（当前批次可见候选数）。`spaceQueue` 携带 `space` 和 `selection` 时只提交 1–20 个 `{id,revision}`，服务器复查角色、授权、原文和版本后入队。[空间队列](MEMORY.md#账号版开发分支的对话与候选队列)不再回扫未配对的原文。`summarize` 继续单独生成摘要。账号版还返回 `spaceQueued`（当前空间合格进度，满 5 后只返回 5）和 `checkInterval`（分钟）。只返回当前角色的来源预览和回执。「立即检查空间」使用 `spaceCheck` 和当前 `space`。私有计划使用 `privateInterval`，共享计划沿用 `spacePolicy`，均需空间、版本和 1–1440 分钟间隔。

[网关调度器](../server/src/core/memory-pulse.ts)每分钟检查到期空间。登录设备向 `POST /api/accounts/memory-due` 提交空对象并携带账号头，最长等待 25 秒，无需设备 Key，不占用业务库或模型名额。可用时仅返回一次性 `dispatch`，不包含角色、消息、密钥或模型授权。设备向 `POST /api/v1/b2/account-organize` 提交 `{dispatch}`，按原账号会话、Origin、CSRF、设备 Key、模型队列、出站和角色授权复核，再重新检查空间时钟及来源。同一路径的 `{openedAt,after}` 只检查阶段总结。

`POST /api/v1/business/memory/action` 沿用已绑定的 `ref` 和严格校验的 `operation`。会话、角色和可读范围来自服务器。请求体上限仍为 128 KiB。管理界面、证据和恢复边界见[记忆管理与历史重整](MEMORY.md#记忆管理与历史重整)。

角色设置 `stage` 可选 `countThreshold`（0–40，默认 16，0 关闭条数触发）、`windowPercent`（1–100，默认 70）、`rules`（最多 300 字符）和 `guidance`（按 columns 顺序，每栏最多 100 字符，允许空行）。账号版可开启 `dialogueReview` 并设置 `reviewTitle`（最多 48 字符）。未启用时不追加回顾。详见[摘要与压缩](MEMORY.md#账号版对话历史与增量压缩)。

- 整理记录 `logs[].canSplit` 为真时，可提交 `{action:'splitFailed',job}`。要求当前角色有自动整理权限，任务为已停止自动重试的失败自动批次，至少两条映射、无候选和写入记录。按仍然有效且未被其他任务占用的原消息版本分组，最多两组。用原创建时间、尝试次数和重试时间生成失败任务，原任务改为取消。权限关闭返回 403 `memory_write_disabled`，状态不符返回 409 `memory_job_state`，没有剩余有效来源返回 409 `memory_stale` 并回退。只返回更新后快照，不触发提取。另行提交 `retry` 才执行该批。
- 阶段总结的 `stage.retryStopped` 表示已连续失败至少三次。此时手动 `summarize` 仅尝试当前批次的前半部分，向上取整。详见[每轮上限与失败恢复](MEMORY.md#每轮上限与失败恢复)。

- 当前账号版拒绝旧库请求。以下[旧库兼容协议](MEMORY.md#编辑和重新授权旧库记忆)仅供独立版和存档核对。旧版本在主机清单范围内返回 `legacyRevision`。编辑请求在 `operation` 中与 `item` 同级回传该版本。只有 `canReauthorize: true` 的条目可在用户确认后提交 `{action:'reauthorize',id,legacyRevision}`。仅本地条目可用 `archive` 或 `forget` 加 `value:false` 和版本分别恢复，恢复操作不授予读取权。成功后使用响应快照中的新版本。版本过期返回 409 `memory_stale`，超出范围返回 403 `memory_local_only`，保存授权失败返回 503 `memory_review_failed`。失败时重新加载详情，不自动重试。
- `save` 手动重存失效来源的同文时重新核验新消息。能独立确认原始内容才在一次事务中隔离旧凭证、保存新凭证、停用依赖旧依据的摘要并完成任务。提交时旧请求和引用失效，返回响应中断也不会令旧引用恢复。提交失败时整组回退，失败任务可按原流程 `retry`。受更正、隐藏、锁定等约束而无法重新确认时，返回 409 `memory_change_unconfirmed`。见[记忆证据](MEMORY.md)。
- [账号后端与工具审核](MEMORY.md#账号后端与工具审核)新增以下 action，均使用原来的 ref 和会话校验。旧 pin、anchor、forget、breath、network、信件、edit、reauthorize、backup、archiveRole、run 不再受理。旧页面摘要兼容字段 anchors 恒为 0。
- `spaceRename` 提交 id、revision、name，`spaceRetire` 和 `spaceRestore` 提交 id、revision、confirm=true。当前列表在 choices，退役列表在 retired。管理版本独立于档案版本。旧请求或受保护目标返回 409。
- `spaceGraph` 返回 space、nodes 和 edges。节点有 id、title、kind、version。边有 source、target、type、weight、description。
- `previewHistory` 和 `startHistory` 可按相同顺序传 roles，含当前角色，逐角色授权。按角色预览和 `historyProgress` 返回 `modelReady`，反映当前整理模型配置和上游授权是否可用，不发起模型请求。启动及继续时重新校验。`historyProgress` 返回 groups，每组含 id、range、total、completed、review、cancelled、sessions。continueHistory 提交 group、step，cancelHistory 提交 group、confirm=true。取消无撤销效果。
- `toolPanel` 不带消息时列出合格消息，选定 message 后返回 session 和工具参数定义。toolRun 带 session、name、args，写入另须 confirm=true。返回 result。选定消息的 `toolPanel` 和成功的 `toolRun` 另返回 `usage`。其中 count、spent 是会话累计返回条数和已用的检索预算字节数，limit、budget 是对应上限。该字段仅供工具面板显示，不写入模型工具结果。toolReviews 列出本角色当前空间提案。toolReview 带 id、approve 和 confirm=true。失效项不展示详情，只可拒绝。
- 账号开发版在 `view` 的 `manage` 区返回 `spaces`。创建用 `spaceCreate(name)`，选择当前空间用 `spaceSelect(id)`，绑定用 `spaceBind(target)`，目标为 private、follow 或共享空间 UUID。新建空间不会自动改变角色绑定。角色卡的 `spaceOptions` 和管理页的 `spaces` 共用已解析的 `space`、绑定值 `target`、可见空间 `choices` 和绑定选项 `bindings`。私有项只包含本角色的空间，绑定时传 `private`，不能将私有 ID 传给绑定或账号切换。`spaceOptions` 不含档案正文或成员。管理页的 `members` 仅列出当前空间内未归档的角色。`spaceBind` 可带 `expected` 比对旧绑定，带 `card: true` 时只返回最新选项。`spaceSelect` 和 `spaceBind` 可带 `expectedActive` 比对原当前共享空间 UUID，不匹配返回 `409 memory_stale`。
- 账号整理沿用原入口，私有和共享批次使用同一[实体分析协议](MEMORY.md#账号版开发分支的实体分析)。整理页返回 `organizerSpace`。待审核记录保留 `review` 数组，可另有 `reviewLinks` 和 `profileEntries`。仅关系提案的 `review` 为空，仍须按审核设置确认。`reviewLinks` 只返回可核验的方向、类型、权重和描述。空间或任一直接、间接依赖核验失败时，受影响的 `review` 条目和 `reviewLinks` 关系只返回 `{unavailable:true}`，保留数组位置并从 `profileEntries` 移除失效下标。客户端应禁用整批确认。整理页 `items` 排除不可读、隐藏和归档的空间节点。仅语义模式缺少可用索引或查询失败时，记录可带 `semanticUnavailable`。批准和重试继续按角色、空间、来源及目标版本复核。
- `spaceClassify(space)` 通过记忆管理入口请求一次未分类提取实体整理。每次至多 10 条，使用 memory-organize 模型。需绑定当前空间，允许读取、检索、结构化、自动整理及写入，并关闭逐条审核。提交前再次检查权限和批次版本。空间关系返回类型、描述及权重，手工关联继续用 `spaceLink`。
- 账号管理及整理视图返回 `spaceQueued`（最多显示 5）和 `spaceSchedule`。后者含状态、可选的到期时间及可重试自动任务标记 `retrying`。直接写入模式下自动修订档案返回 `profileStatus=updated`。批次可包含 `related` 和 `profileStatus`，无档案正文。审核中的完整档案提案通过 `profileBefore`、`profileDraft` 和 `profileRevision` 展示，确认替换时使用 `approve(job,profileRevision)`。不可核实时隐藏正文并标记失效。旧客户端只传 `job` 不能覆盖档案。详见[空间档案](MEMORY_AGENT.md#空间档案和整理状态)。
- `spaceProfile(space,revision,markdown,automatic,locked)` 按空间和版本比较后保存。用 `spaceLink(space,source,target,remove)` 维护同一空间内两节点的关联。表单提交记忆或文档时携带加载时的 `space`，过期请求返回 `memory_stale`。详见[空间库](MEMORY.md#账号版开发分支的记忆空间)。
- 共享空间的管理视图增加 `spaces.members`、`policy`、本角色的 `due`（毫秒时间戳）及可用服务 `provider`。提交 `spacePolicy` 必须携带当前共享空间 UUID 和策略版本 `revision`，与档案版本独立。按需提交 `interval`（1–1440 分钟）、`rules`（最多 800 字符）、`weights` 或 `embedding`（model、dimensions 1–4096、provider 标识，null 关闭）。未提交的字段保留，过期返回 `memory_stale`。预览和重建可提交视图的 `libraryPolicy` 作为 `library`，服务端重新校验空间和策略版本。`spacePolicy` 不接受地址或密钥。独立配置传 `embedding.independent: true`，其余沿用事实提取配置。私有空间同样使用当前 `spaces.space` 和 `spaces.schedule.revision`。
- 账号管理视图的 `spaces` 返回 `provider`、`independent`、`configRevision` 与 `embeddingSlot`。独立配置的作用域由 `{ref, slot: embeddingSlot, revision: schedule.revision}` 组成。服务端在地址校验前后核对当前会话、绑定、空间和策略版本。设备按账号、空间、配置 ID、地址和协议匹配凭据。
- `POST /api/v1/b2/embedding/settings` 接收 `{revision, scope, base, key?, approveUpstream: true}`，这里的外层版本为模型配置版本。仅在设备密钥模式下保存独立连接元数据，返回非密钥配置与授权标识。地址变更必须提供新密钥。保存后仍需提交空间授权。更换地址不会让旧授权自动转向新地址。
- `POST /api/v1/b2/draft-models` 沿用现有列表接口。独立模式附加 `embedding` 作用域，复用模式指定事实提取配置 ID。返回去重且过滤凭据的模型 ID。出站仍由 HTTPS 地址、DNS、现有批准机制和 15 秒请求时限约束。错误不转发上游正文。
- `index.distribution` 与 `index.historical` 分别为当前与历史留存，均含 `memories`、`documents` 两个以实测维度为键的计数表。只含当前可检索且仍有合法存储向量的条目。配置维度单列在 `index.dimensions`。
- `writeNote`、`attachDocument` 需要请求 UUID。文档创建与换版需显式授权。更新手写记忆用 `reviseNote`，文档使用 `readDocument`、`replaceDocument`、`documentAccess` 或 `removeDocument`，均核对 ID 和版本。删除还要求确认。
- `label` 只更新提交的目录或标签。`archiveBatch` 用 `archived` 区分归档和恢复。`lockProfile` 只接受本角色有有效依据的档案条目。自定义提取偏好放在现有角色设置中。
- `previewHistory` 接受起止本地日期和两个零时偏移，返回预览指纹。`startHistory` 携带原范围、指纹和确认值。`resumeHistory` 按当前任务及下一步 ID 执行。`undoHistory` 只撤销该任务的独立派生项。审批沿用原有记忆审核操作。

- 账号版 `rankPreview` 支持可选非负 `threshold`，结果含 `debug` 的 keywords、tokens、effective、norm、counts、scope、scored、passed、threshold 和 ids。候选含 matched、passed 和反向包含分 parts.reverse，低于门槛的 reason 为 threshold。管理搜索按评分顺序返回过阈值的条目。账号权重允许 0–10，新版调节通过 `scale: "operit"` 标记，详见[兼容规则](MEMORY.md#账号统一混合检索)。
- `rankPreview` 返回当前授权范围内的分路命中数 `channels` 和候选 `hits`。候选含标题、原名次 `prior`（无原路命中时省略）、合并名次 `rank`、分项 `parts` 和选择结果 `reason`。文档额外返回当前版本与段落，试算不更改正式权重。账号试算和主动查询共用空间排序，按各自阈值和预算筛选。关闭的通道不能通过概念扩展间接命中。试算按普通私聊对可纠正条目计入引用字段字节数，不签发引用。

`POST /api/v1/business/memory/transfer` 沿用同一权限校验和 `{ref,operation}`，只接受[单角色迁移](MEMORY.md#单角色迁移与高级查询)动作。专用请求体上限为 4 MiB 加 4096 字节外层开销。文件上限为 4 MiB、5000 项记忆和 20000 条关系。其他管理请求仍走原限制。

- `exportMemories` 返回 Operit 1.0 JSON。顶层有 `version`、`exportDate`、`memories` 和 `links`。允许上游省略默认版本号，拒绝未知字段和不兼容版本。
- 账号 `previewImport` 和 `importMemories` 可传同一 `strategy`，取 `skip`、`update` 或 `create_new`，默认跳过。预览包含 `updated` 和 `remapped`，更换策略须重新预览。`previewImport` 提交 `file`，返回各条目处理结果、统计和预览指纹。`importMemories` 再提交文件、`preview` 和 `confirm: true`。过期预览返回 409。待审条目在管理页的 `items` 带有 `pendingImport: true`，不可供模型读取、批量归档或改标签。`reviewTransfer` 和 `undoTransfer` 要求批次 UUID `batch` 及显式确认。`reviewTransfer` 按当前库和历史版本重新查重，冲突时整批返回 409 `memory_stale`，可撤销待审批次再预览。等待期间发生同角色同文资料冲突时，`transfers` 中相应批次带 `stale: true`。即使资料再换版或已删除，原批次也不能直接批准。已批准批次撤销后仍保留原 UUID 和内容指纹。

角色设置 `advancedQueries` 按需扩展 `recall_character_memory`。账号版查询以管道符分隔备选短语，各自保留数字、日期及标识符限定。指定引号标题和段号时，须在完整授权范围内唯一，结果与其他筛选条件取交集。账号版带查询词时还可传非负 `threshold`，默认为 0，续页不能覆盖。高级筛选参数为 `title`、`folderPath`、`startTime`、`endTime`、`chunkIndex`、`chunkRange`、`direction`、`linkType` 和 `limit`。续查只接受本轮 `snapshotId` 和可选的 `limit`，每页最多 10 项，含外层字段的结果按 UTF-8 字节数加 12 估算，上限 3400，仍受当前角色剩余额度限制。结果不含可写引用。

`PATCH /api/v1/b2/settings-memory` 接受 `revision`、`organize` 和 `summary`。两个任务均提交已批准配置的 UUID 或表示跟随激活模型的 `null`。读取设置时，`memoryModels` 中未设置的任务使用当前模型，显式指定的模型被删除后返回空目标并暂停该任务。保存沿用设置版本检查、上游授权与脱敏响应。详见[按任务选择文字模型](MEMORY.md#按任务选择文字模型)。

### 本机 Key

文字、语音合成、语音识别和生图配置集中展示。账号启用状态和本机是否有匹配的 Key 分开显示。点「管理」进入原有编辑器。填写、更换和移除本机 Key 不会改变账号端的启用选择，也不发起模型测试。变更前重新读取配置，核对标识、地址、协议、别名和模型。

本机 Key 保存在当前浏览器按账号分开的存储中。退出会结束当前设备的登录会话，Key 仍保留在该浏览器。使用共享设备时，可在退出前逐项从本机移除。调用模型仍通过已有的账号网关和受控服务端转发。账单读取和保存回执不携带设备 Key。

### 计数与状态

- 每个账号在自己的 `models.sqlite3` 中按请求发出顺序保留最近 30 条 `model_requests`。第 31 次发出时淘汰最早的一条。迟到的响应和保存回执只更新尚在列表中的原记录。清理不影响每日额度、任务领取和业务内容。新记录从功能启用后开始，不倒推旧消耗。
- 文字请求按实际轮次记录，包括调用工具后携带结果的下一轮。一次纯本地工具执行、前置检查拦截、获取模型目录和下载已生成的图片不会单独记为模型请求。语音合成、识别和生图按实际请求记录。
- 用量和缓存数字来自供应商，缺失时显示「未知」，缓存数字不重复加进合计。展开「本次发送构成」可查看按本地文本字节量估算的组成，不等同于接口用量。记录仅含必要的标识、时间、配置别名、模型、角色引用、场景、状态、大小和计数，不写入正文、请求体、密钥、供应商原始错误或金额。
- 读取 `GET /api/v1/b2/token-bill` 使用原有账号、会话和来源校验。`POST /api/v1/b2/token-bill/result` 还要求 CSRF 校验，回执仅更新相应任务最后一轮的待确认或保存失败状态。主动判断未发送、结果未知、保存失败和调用成功分别显示。保存重试不增加模型请求。
- 保存回报沿用 `task` 和 `outcome`。仅当 `outcome` 为 `save_failed` 时可附带 `reason`。可选值为 `conflict`（存档更新）、`permission`（授权或会话变更）、`timeout`（超时）、`invalid_data`（校验失败）、`storage`（存储不可用）、`cancelled`（已取消）、`unconfirmed`（未收到回执）和 `unknown`（原因不明）。账号服务拒绝枚举外的值，账单只在原摘要里记录 `saveReason`，旧记录不补写原因。
- `unconfirmed` 在查询结果中显示为 `pending`，请先核对应用内的记录。确认保存后改为 `saved` 并清除原因，迟到的失败回报不能覆盖成功状态。[花园到访](DREAM_GARDEN.md#角色到访)在服务端校验一次性凭据并成功提交页面事务后即确认账单。即使页面和回执查询都断线，已确认的到访仍显示成功。查询旧回执不会重新执行到访。
- [后台主动消息](../server/src/core/account-jobs.ts)按消息写入结果判定是否保存。仅账单回报失败时，消息仍保留，账单可能停在待确认。消息写入失败时保留原业务错误，账单只接收上述固定分类。两种情况都不会自动重发模型请求。
- 发送前账单无法写入时停止发送。发出后未收到明确结果或服务重启时尚未完成的请求标记为结果未知。查看、筛选和刷新账单不会请求模型。

相关合成回归见 `server/tests/token-bill.test.mjs`、`server/tests/accounts.test.mjs`、`server/tests/account-browser.test.mjs` 与 `server/tests/daily-flow.test.mjs`。

[账单接口](../server/src/core/token-bill.ts) · [计量与存储](../server/src/b2/token-bill.ts) · [账单测试](../server/tests/token-bill.test.mjs) · [设置测试](../server/tests/settings-hub.mjs)

阶段摘要以 `memory-summary` 单列，事实提取继续使用 `memory-organize`。旧配置中的 `contextWindow` 仍可用于[阶段摘要判断](MEMORY.md#阶段摘要与自然关心)。账号版普通私聊按设置的完整轮数选取历史，关闭读取时不带入历史。旧窗口和 24,000 字节兜底不再截断这些轮次，诊断的 `contextWindow`、`inputBudgetBytes` 和 `inputBudgetTokens` 为 null。最大输出和 Agent 的令牌与工具上限仍生效。普通私聊默认一次决策，[直接查询记忆](MEMORY.md#账号私聊主动回忆)可额外请求原模型一至两次，每次单独计量。历史较长时可能增加用量，超限时可能在派发前被拒绝。

账号版不显示旧窗口输入框。通用参数滑杆在停止拖动或返回时保存改动，只提交用户编辑过的值。独立版保留窗口设置，按 SQLite 快照扣除最大输出 Token 后，每 Token 约计 3 个 UTF-8 字节，窗口留空时沿用 24,000 字节。必要输入无法放入时返回 `context_budget_exceeded`。

私聊等待时显示输入提示。多条回复正常保存后分条显示，可以立即发送下一条。切换页面会结束展示动画。账号任务若在恢复过程中失去领取权，旧页面会在提交保存前停止，原来的服务端任务继续执行。

普通私聊的「角色动态」和请求详情中的 `selection` 显示本轮读取情况。字段 `requestedTurns` 是请求轮数上限，`includedTurns` 是已组装的完整轮数。字段 `historyReason` 区分关闭读取、可用历史不足、来源无法核实、预算不足和达到轮数上限。一次用户发言及其连续回复气泡合计一轮。撤回的用户消息仍划分回复轮次，正文不参与组装，单独的撤回提示不计轮数。达到上限时只标记是否还有更早的有效对话，不附带额外正文或引用。已核实的私聊优先保留可容纳的最近完整轮，再按去重后的实际开销选择放得下的手动记忆。关闭历史或最近一轮超限时，仍逐条选择已核实的手动记忆，未带入的对话不用于去重。预算字段为 `contextWindow`、`outputReserveTokens`、`inputBudgetTokens`、`inputBudgetBytes`。不保存对话正文副本。
### 私聊上下文与配图重生

本地记忆与本轮实际发送的聊天原文完全相同时，只发送对话中的原文。保留独立的重复消息、历史窗口外的记忆和所有原始存档。手动配图只在当前页面复用通过校验的画面描述。更换角色或模型、相关消息变更、授权变化与页面退出都会使复用失效。每次重生使用新的图片请求，失败时保留原图。图片生成可携带 `expectedRevision`，与服务端活动配置版本不符时在请求上游前返回 409。

### A 启动恢复

账号入口在外部脚本前显示启动状态，可手动重试。会话、跨页锁、回执和分页共用 25 秒期限，同代次版本前进最多重读两次。

### C 气泡来源与操作

新用户多泡保存有序 bubbleIds，引用独立校验来源、气泡和回复版本。旧分段首次修改时保留原位置标识。编辑、删除和局部撤回同步更新正文及分段。

### F 分批读取

账号桌面每个角色读取最多 12 条近期消息、两条日记和通话存在标记。打开会话后加载近期消息、角色日记和通话，向上按游标继续。维护入口保持完整读取。

账号页通过 `GET /api/v1/business/desktop-role` 读取单角色摘要。进入会话后，`conversation-window` 按角色和消息游标从新到旧分页，每页最多 100 条，返回页内按时间正序。刷新使用 `through` 指定页面已经收到的最早边界，删除、追加和设置保存不会消耗下一页。角色切换或存档版本变化时拒收迟到结果。编辑基线与当前页面只合并已交付记录，未加载的记录不参与删除计算。

`conversation-window` 单独返回窗口前最多 12 个已标记的记忆候选。模型使用前仍由服务端检查角色、读取权限、来源版本及撤回状态。情侣空间通过 `invitation-messages` 独立分页读取该角色的邀请问答，不依赖聊天翻页。引用预览由服务端计算，不写入消息副本。撤回、分泡移除或重生提交后，其他标签收到无正文通知并复核当前来源和预览。

`page-updates?since=序号` 最多回看 64 次页面版本变更和 100 条新增消息。只合并通过校验的主动消息、留言及当天邀请。超出范围或遇到其他编辑时重新读取已加载范围，保留本地草稿和原有冲突检查。账号心声仍随定时轮询读取。维护入口完整读取。角色摘要只读角色日记、日程、唤醒和每日生成状态。日历、留言、关系日期和打卡统一从共享生活数据读取一次。

跨页重生可能只留下已被替换的旧气泡，存活的消息 ID 在当前窗口之外。账号页通过 `POST /api/v1/business/replaced-messages` 只读核对本角色每批最多 100 个候选 ID。仅返回已删除并记录替换版本的角色消息 ID。客户端复核页面版本后移除这些旧成员并清除相关预览。未返回的记录不能视为删除。只有已确认的变化能解释完整窗口时才推进游标版本。

账号桌面以 `view=desktop` 读取 `remaining-apps` 和 `social`。查手机的完整快照、绑定卡片、点赞、私信和短视频收藏在进入应用时通过 `GET /api/v1/business/inspection-page` 读取。角色模拟余额计算及原授权下的手机查询使用资金和数量摘要。延迟结果仅在导航、账号和页面版本仍有效、没有待保存编辑时并入页面和保存基线。未加载前尝试修改这些字段会被拒绝。

当前首屏保留的共享依赖包括以下内容。

- 钱包流水及购物和外卖订单供自动结算、到期处理、角色资金核验和消息卡片使用。已生成商店还供授权赠礼使用。
- 备忘录用于主动留言追加、来源去重和聊天签名。世界书用于请求上下文。音乐库和共享歌单用于聊天歌曲卡片、共同收听和授权操作。
- 朋友圈和论坛供角色主页、已授权手机预览、分享链接和工具读写使用。情侣关系、花园及收藏供桌面、自动邀请、离页恢复和媒体固定状态核对使用。
