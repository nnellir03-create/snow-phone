# Snow Phone 架构决策与迁移审计

日期 2026-12-07（香港时间）。本文保留决策时的历史审计。D2 已完成工程改造和生产切换，真实业务联调仍待验收。现行状态见 [D2 验证记录](MONOLITH_BATCH_D2_STATUS.md)。本报告的目标架构优先于旧 Gateway 设计及原开发批次。3B.1 B–F 暂停，3C 和其他正式迁移均等待验收。实际代码以本地 `bbb9c24a35fc0576809dbd72e338da6c8afdb850` 加当前未提交工作树为准。

## A 批次验收更新

阶段 0 决策已获确认，后文保留审计时的事实和当时待确认事项。A 批次原样固定工具链回归已完成，详细结果见 [A 批次验收](MONOLITH_BATCH_A_ACCEPTANCE.md)。用户已确认保留 `http://127.0.0.1:8765`、迁移期允许兼容 API 路径、网易云验证码独立 Origin 可使用受限辅助来源、语音与生图保留独立能力配置。全局语言配置通过现有网页管理并由后端 SQLite 保存，Key 为服务端明文，浏览器旧凭据库暂时保留。实施排序以 [B 批次实施规格](MONOLITH_BATCH_B_SPEC.md) 为准，先验证绕开 Gateway 的直接模型调用，再做配置持久化。B 尚未批准。

## 1. 保护检查点

已在仓库外创建 `snow-phone-checkpoint-2026-12-07T12-47-14-480Z`。目录包含 `repository.bundle`、`git-index`、`worktree/` 和 `manifest.json`，清单包含提交、55 个工作树条目与 SHA-256。Git bundle 检查成功；在独立临时目录从 bundle 检出原 HEAD、复制暂存索引并回放源文件，校验文件字节、Git porcelain 状态、暂存差异和未暂存差异均通过，原工作树在采集过程中一致。采集时暂存差异为空。原有未跟踪笔记仍在本机原位，未把其内容写进报告。检查点保留被跟踪与非忽略源文件；浏览器存档、凭据、忽略的日志、依赖及编译输出不属于源代码检查点。

恢复须选用独立空目录。先验证 bundle、索引和源文件摘要，再从 bundle 克隆并检出清单 HEAD，将 git-index 放入恢复目录的 .git/index，按清单覆盖工作树以及处理明确记录的缺失条目。最后核对清单中的状态与差异摘要。原项目目录无需重置或清理。浏览器数据回滚按第 8 节单独实施。

## 2. 当前实际架构与语言模型调用

`npm start → snow-phone-music.cjs` 提供 HTML、静态脚本、网易云/验证码、本机控制和 Tailscale 入口。AI 路径仅接受本机同源请求，再转发至独立 Fastify 进程 `server/src/index.ts`，默认 8766。浏览器原主站默认为 `127.0.0.1:8765`。请求链为：

`HTML 业务 → globalTextSelection / authorizeTextRequest → ai/gateway-client.js → 本机同源 HTTP 代理 → Fastify app.ts → ContextBuilder + Prompt Registry + provider 适配 → upstream.ts + 外部 API → JSON/SSE → 业务解析和写入`。

`security.ts` 使用精确 Host、Origin、环回来源与代理头检查、HttpOnly SameSite 会话和 CSRF，浏览器先用 bootstrap 建会话，再可用现有会话取 CSRF。请求细节按会话隔离。代理退出、客户端断开、首包/空闲/总超时及主动取消向上游传播。证书校验、白名单、公共 IPv4 DNS 检查、IP 固定以及拒绝重定向在 `upstream.ts`。安全边界应随能力一起迁移。

| 调用类型 | 当前工作树的入口与边界 |
|---|---|
| 私聊 | `replyToPrivateMessage`（HTML 3380 起）走 `/text/stream`。回忆/表情控制上下文和输出，独立于真实调用条件。UI 选中模型、显式 mock、每次真实授权、turnId/attemptId 和终态写入。 |
| 桌面、花园、外卖、查手机、购物 | `createDesktopNote`、`gardenModelText`、`refreshDeliveryShops`、`syncPhone`、购物推荐经 `requestGlobalText`，分别对应 `desktop-note/garden-note/delivery-shops/phone-sync/shopping-recommendation`。桌面周期、花园任务等可触发业务入口，保留现有授权和触发语义，禁止迁移后自行扣费。 |
| Toys、阅读、通话语言阶段 | Toys 对话、阅读共读、通话的文字回复共用 `requestGlobalText`。原蓝牙、共读上下文/世界书、录音和分段语音合成仍有各自业务边界。语音通话事先检查文字配置，STT、LLM、TTS 是不同能力。 |
| 论坛 | `forumReactTo`、`generateForumPosts` 自行读取全局选择及授权并调用 `/text`，论坛角色路径可带世界书；无既有人物时存在首次进入触发。批量结果有结构校验及业务端落盘逻辑。 |
| 设置与探针 | `gatewaySettingsAction` 生成/流式探针用**当前激活**配置；编辑页检查/列表走 `/models/:profileId/*` 的旧服务端目录。另有 `modelRequest('fetchModels')` 从编辑表单直接向供应商 GET models，可将第一个结果填进空白模型字段。 |
| 语音、生图、其他外部调用 | 前端 `requestVoice`、`replyToRecording` 的转写及 `generateAppImage` 仍直连专用供应商；后端也提供媒体路由。列模型、STT/TTS、生图、新闻和网易云与语言生成分开归类；语音通话的文字阶段必须用全局语言配置。未找到前端直发 chat completions 或其他原生语言生成协议的调用。 |

主要证据可在 `小手机.html` 搜索 `globalTextSelection`、`requestGlobalText`、`gatewayClient().request`、`fetch(` 交叉核对。后端模型 HTTP 生成集中于 `providers.ts`；业务输出写入大多仍在浏览器。

## 3. 配置失效与待移除路径

| 当前来源或分支 | 能出现的差异 | 迁移选择 |
|---|---|---|
| localStorage `settings.textModel[]`、`textModelActive` | 非秘密配置存在浏览器，多标签及不同 origin 可读到不同选择。 | 只作兼容迁移输入。保留 UI 表单与旧历史，权威激活值由核心后端发布。 |
| `snow-phone-text-credentials` IndexedDB | `gateway-client.js` 以 profile ID + API 地址关联同源 AES-GCM 记录；浏览器发送解密后的 Key 作为正文的一部分。更改 URL 而留空 Key 时旧记录可能不匹配。普通存档备份不含该库。 | 以用户再次提供 Key 为首选，服务端返回配置状态与版本；退役浏览器解密/随业务请求传 Key，原库待用户确认后处理。 |
| 文本选择三分支 | 浏览器直接传 API+Key，或空 API 时传 `legacyProfileId`，或显式 mock；`app.ts` 的普通文本分支固定 `openai-compatible`，并从 scene 读取输出预算。 | 去掉旧 profile 选择与客户端提交端点/凭据的运行时请求。显式 mock 只在测试或经明确选择的开发配置。场景预算保持输出策略，不参与模型选择。 |
| `SNOW_AI_CONFIG`、`SNOW_AI_KEY_*` | 目录可独立给同一模型名配置不同端点/凭据；缺省有 mock 目录。当前文字生成要求选择，**未见文本路由自动回退到目录默认**。目录的缺省值以及 media bindings 仍是真实代码。 | 文本只剩一个全局配置仓库。旧目录、示例默认值和选择器随兼容窗口退出。语音与图像采用明示的专用能力配置，与语言模型不同。 |
| `ModelRegistry.selectMedia`、profile 探针 | media 按 scene binding 优先于类别默认；旧 text 探针检查与列表可访问不同 provider。业务使用激活项，探针可能针对编辑态或旧 registry 项。 | 移除场景绑定。模型配置校验和枚举针对同一全局 revision；若支持草稿探针，必须标记且需明确授权，不得改变激活配置。 |
| 前端 `modelRequest`、旧配置编辑删除 | 直连访问列表使用浏览器 CORS 和当前 Key；选中项删除和新增自动激活逻辑需逐路径复核，空模型自动填首项容易被误认已选。 | 所有语言模型操作经同源配置端点。删除激活项后明确未配置，启动缺项时不发送请求，不自动挑选模型。 |
| 前端授权与请求时序 | 少数场景各自组织请求；异步获取配置、确认、发送之间可能切换配置。当前 `globalTextSelection` 仅在读取 Key 后检查选中对象。 | 服务端在调用前校验已授权 revision 并固定一个快照。切换后旧授权不能用于新地址、新协议或新模型。正在流式的请求继续用原快照或显式取消。 |

除上述分支外，`SNOW_AI_UPSTREAMS` 是出站安全白名单，不是模型解析来源。模型的协议由显式全局配置给出，协议适配器的静态注册不等于供应商默认。Host 仅用于核验端点，不能根据 host 或模型名推断供应商身份。

## 4. Morrow 实际源码对照

源码检出 `c496d20df70f0ba5e32556d2eb69045f56b63bf5`，本次只阅读，未运行 Morrow 或调用模型。

| 主题 | 实际实现及 Snow Phone 取舍 |
|---|---|
| LLM 与编排 | `chat_engine.py` 的 `stream_chat` 从 provider 或 env 选模型与协议，构造上下文后按协议进入内部 OpenAI / Anthropic 流和工具循环。`app.py::_stream_reply_impl` 持有业务终态。可借鉴内部调用与终态分工；Morrow 有请求级 provider/model 覆盖、DeepSeek 缺省和 env 回退，均与 Snow Phone 决策不符。 [chat_engine.py](https://github.com/ariaprism/Morrow/blob/c496d20df70f0ba5e32556d2eb69045f56b63bf5/chat_engine.py#L1071) |
| SQLite 与恢复 | `app.py::get_db/init_db` 使用 Flask 请求作用域连接、外键及兼容迁移。`backup_service.py` 校验目标并在恢复前建立安全备份，恢复写采用事务。Snow Phone 保留 Fastify，用版本化 schema、事务、独立恢复演练；服务端密钥与普通导出隔离。 [app.py](https://github.com/ariaprism/Morrow/blob/c496d20df70f0ba5e32556d2eb69045f56b63bf5/app.py#L717) · [backup_service.py](https://github.com/ariaprism/Morrow/blob/c496d20df70f0ba5e32556d2eb69045f56b63bf5/backup_service.py#L409) |
| 上下文 | `build_system_sections` 划分稳定人设/固定记忆与动态召回/时间。`_window_plan` 使用已覆盖消息 ID 和可见历史选择摘要边界，另有摘要失效处理。可借鉴来源、覆盖水位及编辑时失效；原中文系统说明须用 Snow Phone 的英文模板，避免引入当前未授权的自动压缩模型调用。 [chat_engine.py](https://github.com/ariaprism/Morrow/blob/c496d20df70f0ba5e32556d2eb69045f56b63bf5/chat_engine.py#L447) · [app.py](https://github.com/ariaprism/Morrow/blob/c496d20df70f0ba5e32556d2eb69045f56b63bf5/app.py#L2139) |
| 记忆召回 | `recall_sync.py::fetch_snapshot` 检查游标、hash、容量及重复，`replace_snapshot` 按 server 事务切换快照。聊天对本地镜像按关键词评分，可补远端语义候选并限制条数。借鉴限额及原子切换；Snow Phone 额外要求角色命名空间、删除/撤回失效和诊断无 query 原文，不能直接照搬其召回日志。 [recall_sync.py](https://github.com/ariaprism/Morrow/blob/c496d20df70f0ba5e32556d2eb69045f56b63bf5/recall_sync.py#L125) · [chat_engine.py](https://github.com/ariaprism/Morrow/blob/c496d20df70f0ba5e32556d2eb69045f56b63bf5/chat_engine.py#L224) |
| 后台调度 | `wsgi.py` 在单 worker 启动内部调度器。`app.py` 每 30 秒检查夜间、闹钟、主动联系、备份与 Ombre 同步；独立 tick 可注入时钟，SQLite记录到期与状态，并回收过期运行。可借鉴内部调度模块、确定性 tick、作业租约和失败恢复。Snow Phone 先保持禁用，批准后先迁确定性任务。 [wsgi.py](https://github.com/ariaprism/Morrow/blob/c496d20df70f0ba5e32556d2eb69045f56b63bf5/wsgi.py) · [app.py](https://github.com/ariaprism/Morrow/blob/c496d20df70f0ba5e32556d2eb69045f56b63bf5/app.py#L7077) |

## 5. 新旧边界与目标配置

| 边界 | 当前 | 目标 |
|---|---|---|
| 进程与入口 | Node 音乐 HTTP 与 Fastify AI 分别监听，HTTP 代理跳转 | 单一 TypeScript/Fastify 核心、唯一业务监听地址；同一进程挂载 UI、音乐和领域 API，保留本机播放 helper 的现有隔离。 |
| LLM | HTTP 通用文本接口同时承担鉴权、选择、编排、供应商传输 | 同源领域路由调用业务引擎，业务引擎用内部 `LlmClient`；该模块负责协议、传输、取消、超时、归一化事件和计量。引擎负责提示词、上下文、工具与输出。 |
| 配置 | 浏览器活动 profile、浏览器凭据、服务端目录及按场景路径共存 | 一个 `GlobalLanguageModelConfig` 持有 base URL、服务端 Key 引用、显式协议、model、能力/全局参数、revision；缺失和不支持均明确失败。 |
| 持久化与记忆 | 浏览器 LS/IDB 为主，运行态请求详情与防重随进程退出 | 先继续兼容浏览器存档，后引入 SQLite；Ombre-Brain 以后经核心进程内部适配，按本账户/角色授权，可关闭且无自动外部历史上传。 |

配置保存由经过本机授权与 CSRF 保护的设置操作执行。API 返回脱敏元数据、revision 和 Key 是否可用，不返回 Key。全局配置变更应原子提交；模型、协议或端点缺失拒绝激活。端点改动需显式重新绑定 Key，禁止旧 Key 自动发往新端点。B2 按已确认决策在服务端配置 SQLite 明文保存当前 Key，不增加应用层加密或独立密钥管理。普通业务导出排除配置库，E 批次单独实施业务 SQLite。每次请求在授权前展示目标，携带期望 revision，运行时只读一次。授权失效必须重新由用户发起。按 [B 规格](MONOLITH_BATCH_B_SPEC.md) 对上游单独批准，保留出站安全检查及限额。业务请求只携带 scene/关联 ID/上下文/允许的参数、授权与 revision，禁止传入 profile、provider、URL、Key 或模型覆写。按能力分配请求预算和输出验证。UI Language、Instruction Language 和 Character Response Language 三层继续独立，所有自动说明与工具/参数描述统一英文，原文按数据处理。

## 6. 受影响文件及资产分类

| 文件 | 可直接复用或保留 | 后续改造或有条件退役 |
|---|---|---|
| `server/src/index.ts` | 环回启动、受控启动日志、退出生命周期 | 成为核心入口。退役独立端口、bridgeOrigin/独立进程配置、隐式 mock 目录。 |
| `server/src/app.ts` | schemas、HTTP/SSE 事件、统一错误、请求 ID、配置探针语义、终态 | 拆出 UI/音乐/领域路由、执行管线和内部 client。移除 LLM 直通选择、legacyProfileId、独立网关目录路由；可在同进程短期兼容旧 URL。 |
| `server/src/contracts.ts`, `registry.ts` | Zod 参数、零值、预算/容量、媒体兼容、纯模型能力校验 | 建单一配置仓库和协议 adapter 选择。替换文本 profiles/defaults/bindings/legacy 转换；媒体配置也取消场景覆盖。 |
| `server/src/context.ts`, `prompts.ts` | Scene 输入约束、历史去重/预算、English Prompt Registry、WorldbookSource/MemorySource/ToolPolicy | 按引擎组织，独立模型配置；审计旧中文业务目的值和世界书包装文案，仅原始条目保留原文。 |
| `server/src/providers.ts`, `upstream.ts` | OpenAI-compatible、ElevenLabs、Mock、UTF-8/SSE、失败/媒体约束、DNS/TLS/重定向限制及秘密引用 | 用显式协议选择和内部接口。移除请求体中的 inline Key；添加协议能力需单独合同，无连接失败切换。 |
| `server/src/security.ts`, `usage.ts` | Host/Origin/CSRF、会话隔离、授权、请求限额、摘要和取消 | 单一来源边界，继续拒绝远程 AI；将统计归于核心。防重暂为进程内；后续 SQLite 可记已接受尝试，仍不能证明上游未计费。 |
| `snow-phone-music.cjs`, `netease.cjs`, `netease-challenge.html` | 白名单资源、音乐会话和控制约束、独立验证码 origin、现有音乐功能 | 先提取服务逻辑，再将 HTTP 路由挂在 Fastify。迁移后移除 proxyGateway 和旧监听入口；验证码独立 origin 如何兼容须先做原型与验收。 |
| `ai/gateway-client.js`, `小手机.html` | 现有组件与交互、SSE 预览、取消、聊天重生和落盘、原 profile 非秘密字段兼容 | 浏览器同源 session/SSE 客户端改用业务 API。去掉运行时 URL/Key/profile 选择、直连语言模型列表；旧 IDB 仅在授权兼容期可读。 |
| `storage/*`, `book-engine/*`, `voice-runtime/*`, `mpv-config/*` | 浏览器快照及恢复、阅读引擎、语音分段和本机媒体辅助 | 持久化阶段再接仓库接口，保留原 origin 与兼容测试。 |
| 根与 server 的 package/lock/tsconfig、`.github/workflows/quality.yml`、`scripts/test-all.mjs` | 锁定工具链与测试门禁 | 将 `npm start` 指向唯一入口；是否合并包与锁文件留到独立批次，CI 只在等价测试通过后调整编排。 |
| `README.md`, `server/README.md`、`docs/*`、`AGENTS.md` | 历史决策、英文指令规范、P0/P1 检查依据 | 以本决策标注旧文档适用范围；正式迁移后更新实际运行及回滚说明。 |

可删除指后续经同等覆盖与回滚验收后移除的旧服务入口、代理、独立端口及 bootstrap 双入口、旧模型路由/绑定和客户端秘密发送。现有真实存档键、历史消息、阅读记录、音乐处理、安全能力、测试断言及工具契约均属保留范围。

## 7. 拟批准批次与验收

1. **A 冻结基线与复现**。用锁定工具链和合成输入跑现有门禁，明确 P0-1 的可复现症状与调用阶段。记录实际退出码和失败，禁止通过回退到 mock、删除测试或调整预期来达标。
2. **B 内部 LLM 与配置 SQLite**。先用协议桩验证单一配置、参数、配置变更 revision、URL/Key 绑定、安全边界、取消和量化。旧执行路径保留便于比对，试验不得为一个用户操作发两次真实请求。该批次通过后才切独立服务入口。
3. **C 核心进程合并**。单一 npm start、单业务监听端口、UI/音乐/聊天能力。优先保持 8765 原地址，保留 URL 合同或短期同进程兼容；关闭旧进程后才启动新入口，禁止两个写入方并存。通过进程/端口检查、原 origin 存档、网易云/验证码/Range/Tailscale 和未授权访问回归。
4. **D 场景收敛**。私聊、通话文字、桌面/论坛/阅读、花园/购物/Toys/查手机等按领域小批切换。所有场景以两组不同的合成全局配置逐一断言地址、协议、Key 标记和 model 同步切换，旧绑定、失败及省略配置均不能触发任何备选调用。同一请求只出站一次，逐项比对业务结果、原文、英文指令和 UI。最后退役旧服务入口和兼容接口。
5. **E 业务 SQLite**。先备忘录试点，再按域迁移消息、阅读、媒体引用、钱包订单。选择 Node 24 上成熟驱动并单独验证；事务运行 schema 迁移、外键/唯一键、备份完整性、写入冲突及崩溃恢复。保留原始导入数据及来源、哈希、全部字节/业务对账。
6. **F Ombre 与内部调度**。等 SQLite 和角色权限就绪后设计受控 Recall 接口、版本固定和快照/删除失效；后台工作使用核心内部可测试 tick、租约和幂等。主动行为、外部记忆历史上传和真实生成需另行批准。

## 8. 数据安全与回滚

阶段 0 只保护源码与现状。下一阶段先在原 origin 用维护模式导出主 JSON 与书架，校验并独立恢复；SQLite 出现后，保存一致性快照与媒体清单、校验 schema/外键并验证恢复。备份含隐私，留在本机仓库外并按需加密。既有浏览器 Key 不能靠普通备份恢复，旧环境配置及新服务端 Key 由授权用户独立保管。桌面文件、127.0.0.1 与 Tailscale 属不同 origin，变更浏览器地址前应先明确迁移选项。

回滚先停止新入口和后台动作，保留现有未提交工作树和故障信息，在独立目录用检查点恢复旧代码。用相同协议、域名及端口启动旧环境，避免看到空存档。若已写 SQLite，冻结写入，保留 DB/WAL 的一致性备份，依据最后水位逆映射新写和删除，在临时环境校验后再启旧端；不直接覆盖较新的浏览器数据。校验无法对账时保持只读。源代码检查点与存档备份分别验证，互不能代替。

## 9. 自动化测试迁移

- 保留两级锁文件、固定工具链及现有门禁。A 已在 Node 24.13.0 和 npm 11.20.0 上完成：24 项测试通过，五道检查及总入口退出 0，CI 未实跑。此前的版本门禁结果仅属阶段 0 历史。详见 [A 验收](MONOLITH_BATCH_A_ACCEPTANCE.md)。
- `server/tests/providers.test.mjs` 移至内部 client 合同，保留 UTF-8 分块、终止、媒体、速率/上游失败、重定向拒绝、DNS 校验和密钥隔离。
- `server/tests/gateway.test.mjs` 改为核心业务路由 + 全局配置合同。先保留旧行为样本，并新增配置缺失、地址/协议/模型同时切换、revision 竞态、失效授权、无出站回退和各场景相同配置断言。原授权、429/502/521、计量、轮数、预算和结构校验覆盖继续存在。
- `server/tests/bridge.test.mjs` 中的 Host/Origin/Tailscale/代理头、安全、SSE 取消与断开测试迁到单监听的端到端入口。双进程代理本身只在旧基线保留；新验收另断言不存在第二端口。
- `server/tests/private-chat-browser.mjs`、`tests/storage-browser.cjs`、`tests/music-entry.test.cjs` 与存档测试沿用隔离 profile、同源、合成输入和现有断言。补充授权与真实模式本地桩、双气泡、再生、取消、刷新、世界书作用范围、二维码 iframe、媒体和音乐关键路径。测试驱动未覆盖的实机路径单列。SQLite/记忆再加导入中断、重复回放、角色隔离、撤回归档、调度重启及假时钟测试。

## 10. 风险、阻塞与待确认

- **P0-1 按类别记录。** 历史 t 未定义的调用已从当前工作树消失。当前会话/配置/上游失败及代理误连 Python 的症状已在合成环境分开验证。历史真实请求的其他根因仍未确认。存档可恢复与服务账户隔离继续是发布门槛，详见 [A 验收](MONOLITH_BATCH_A_ACCEPTANCE.md)。
- **唯一业务监听与验证码隔离。** 当前验证码依赖另一个 origin，且通过现有 loopback/Tailscale 拓扑交付。需确认接受同进程下的独立来源机制；先证明兼容，不能通过同源提权或开放第二个业务进程解决。
- **配置权威与凭据保存。** 已确认后端权威和配置 SQLite 明文仅保存当前 Key，浏览器旧凭据暂留。由用户重新输入 Key。实施细节见 [B 规格](MONOLITH_BATCH_B_SPEC.md)。
- **协议与兼容范围。** 首批建议复用当前 OpenAI-compatible 合同并要求明确选择该协议。需要确认是否同批要求 Anthropic/Gemini 原生或支持自托管私网端点；后者须有独立安全策略。语音/生图专用配置与语言模型全局项的范围应确认。
- **账单、持久化及外部记忆。** 防重目前随进程退出清空，取消或断流时计费未知。SQLite 持久化、Ombre 接入、远程 AI 授权和自动行为分别验收；Morrow 的模型回退、默认供应商、原文召回日志与后台行为不能直接挪用。
- **迁移批准。** A 已完成并补齐证据。B 尚未批准，真实模型联调仍需另行授权。
