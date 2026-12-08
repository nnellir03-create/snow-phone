# 阶段 2 · AI Gateway 设计

> 2026-12-07 架构决策：目标为单一 Fastify 核心后端及内部 LLM Client。本文保留历史方案与验收门槛。原 3B.1 B–F 暂停，正式迁移待验收，现有 P0 仍开放。见 [架构决策与迁移审计](MODULAR_MONOLITH_DECISION.md)。

阶段 2 已在独立的 `server/` 实施本机 API 和 mock 验收。运行方式及实际 API 见 [Gateway 使用说明](../server/README.md)。阶段 3 才切生产业务入口。根目录 `package.json` 的依赖保持独立。现有文本调用由 `小手机.html` 发往 OpenAI 兼容接口，语音使用 ElevenLabs，生图期待 OpenAI 兼容 base64。浏览器 `sessionKeys` 只存在当前页面内。

## 组件与模型路由

|组件|职责|
|---|---|
|ModelRegistry|以 `profileId` 保存 `label, kind, provider, endpointId, modelId, credentialRef, capabilities`。kind 区分 text、voice、image，voice 再区分 STT 与 TTS 能力。按显式场景绑定后按类别默认配置解析；场景绑定失效报错，避免改用另一供应商。兼容读取 `settings.textModel/voiceModel/imageModel` 数组与 Active ID，仅导入非秘密元数据。|
|ProviderAdapter|按能力实现 `listModels`、`generateText`、`streamText`、`transcribe`、`synthesize`、`generateImage`。支持的参数和输出类型显式声明。先建 mock，再建 OpenAI 兼容与 ElevenLabs 适配。STT 有独立模型 ID，保留当前 Scribe 选择；TTS 优先角色 Voice ID，再取配置。|
|SceneRegistry|静态声明场景、任务能力、模板版本、输入输出 schema、构成上限、绑定及权限。客户端提交 scene + 当前输入/所需上下文，禁止任意添加 system 或工具定义，禁止任意指定 URL/凭据。|
|ContextBuilder|在单人环回阶段从浏览器提交的结构化角色/历史投影构建。按场景校验大小、字段与角色一致性；阶段 4 以后由服务器以授权范围查询存储。处理角色系统说明、历史、当前输入与引用。预留 `WorldbookSource`、`MemorySource`、`ToolPolicy`，默认返回空结果和无工具。|

建议 `POST /api/v1/ai/text`、`POST /api/v1/ai/text/stream`、`POST /api/v1/ai/voice/transcriptions`、`POST /api/v1/ai/voice/speech`、`POST /api/v1/ai/images`。配置检查先验证 profile、端点和 capability；模型列表使用供应商枚举（若无实现则返回 unsupported），成功枚举只证明列表权限。测试生成作为单独显式操作，要说明能力、供应商和测试数据。连通性自动验收只访问 mock。HTTP 失败响应包含统一 error code、retryable 和 requestId。

## 已有设置的实际映射

当前文字配置页面保存 `temperature/topP/frequency/presence/tokens/history/maxReplies/interval/callHistory` 到 `state.settings`。代码中的现有 `/chat/completions` 未统一发送这些选项，历史主要由各入口的固定 slice 限制。设置滑块的默认值只在渲染时补全。迁移应显式区分缺失、零值、供应商默认值和场景兼容默认值。

|现有键与显示默认值|Gateway 行为|
|---|---|
|`temperature` 0.7，`topP` 1|校验现有 0–2、0–1 范围。按能力发 `temperature`、`top_p`，保留显式 0。场景试点对旧缺失值先维持上游默认。|
|`frequency`、`presence` 0|校验 -2 至 2，支持时分别映射 `frequency_penalty`、`presence_penalty`。能力缺失且自定义了值时报告不可用，避免显示已生效。|
|`tokens` 1024|含义为输出预算，校验 1–128000 后由模型/场景可用空间进一步限制。按 adapter 选 `max_tokens` 或 `max_completion_tokens` 等受支持字段，一次只发对应字段。|
|`history` 20、`callHistory` 10|作为私聊/通话的历史轮数上限，轮定义为一次用户输入与关联角色回复，0 明确表示不带旧历史；当前输入独立加入且仅出现一次。尚无 turnId 的旧消息用稳定顺序分组，保留孤立消息语义。原场景按消息条数切片时有单独的兼容测试。|
|`maxReplies` 3、`interval` 60 分钟|回复条数是客户端/场景输出规则，依据结构化回复限制。唤醒间隔属于阶段 7 的调度配置；两者均无通用供应商字段。|

预算按模板、角色、历史、当前输入、来源扩展、输出预留分别估算。优先保留系统约束和当前输入，逐步压缩低优先级的引用与历史，不可满足硬上限则明确拒绝。记录估算和供应商 usage、模型、模板版本、请求时长与终态，缺 usage 单独标记。统计保持数字及标识符范围，日志避免正文、录音、图片、密钥和查询字符串。

## 流、取消、重试与安全

- POST 流返回 SSE 编码的 `start/delta/usage/done/error`，客户端通过 fetch 消费，利用 AbortController 处理离开/取消。按供应商块缓冲处理拆分 UTF-8、分隔及 JSON；阶段 3 在收到成功终止时才把完整文本写入持久会话。无流能力时明确协商普通响应。
- 分别设置连接、首字节、流空闲和总超时，客户端断开时取消上游，终止后关闭定时器、读流与临时资源。终态只发送一次。已发给供应商或收到增量的请求不自动重发；界面可用同一 turnId 明确重试，保留结果来源和尝试 ID。费用状态未知时标记未知。
- 第一轮仅从环回接口调用，校验 Host、Origin、会话和 CSRF，禁止 CORS 通配和无需授权的公网、Tailscale 暴露。生产前补完整账户隔离。密钥使用环境/受控凭据库或服务端短期会话，配置只公开别名和已设置状态。HTTP headers、响应与管理员日志均脱敏。
- 受管端点由服务端配表，校验证书、协议、端口及 DNS 结果；限制出站地址，拒绝跳转和网络范围变化。自托管端点需管理员显式登记及上游出站限制。流量按账户/场景限制并发、音图尺寸、次数与预算。未授权的真实联网、付费探针和自动业务触发保持关闭。

## 业务切换计划

用户指定四个既有入口作为首批规模。本设计选取覆盖普通文本、结构化生成和世界书的四个场景；代码还包含其他真实文字请求，必须逐一迁移和验收。

|顺序|场景与旧入口|切换及合同|
|---|---|---|
|阶段 3 首先|私聊 `replyToPrivateMessage`|已有真实请求受回忆或 AI 表情开关控制，其他情况返回模拟回复。新逻辑以模型模式和配置启用真实回复，回忆/表情只改变上下文及输出合同。用户消息先写本地，生成绑定 turnId；无模型、失败、取消时显示状态及重试入口。显式模拟模式用独立 mock 或固定文本，UI 及返回元数据标明模拟。再生替换目标回复，避免附加重复用户消息。|
|首批 1|桌面便签 `createDesktopNote`|保持最近聊天摘要、短句裁剪和现有便签写入策略。自动触发在试点用 mock 及同一便签周期幂等键。|
|首批 2|论坛批量 `generateForumPosts`|检查帖子上限、生成路人和评论引用；对 JSON 校验通过再写。首帖生图属于独立场景，保持失败后文本帖子可用。|
|首批 3|论坛互动 `forumReactTo`|保留角色与路人分支、帖/父帖上下文、仅角色世界书注入和发帖后删除竞态。|
|首批 4|共读 `showBookDiscussion`|保留角色 ID、章节与片段锚点、同区域最近五轮及世界书注入；切书、取消或过期响应禁止写入错误书。|
|随后|花园、外卖、查手机、购物、Toys、语音通话文字阶段|各自将 `gardenModelText/refreshDeliveryShops/syncPhone/shopRecommend/Toys 提交/ replyToRecording` 的输入输出变成场景合同；查手机新闻是独立流量。通话按 STT → 文本 → 分段 TTS，分别记录失败。原有语音朗读与生图另切 adapter。朋友圈暂无现成模型入口。|

阶段 2 以合成数据验证配置优先级、缺失与禁用值、零参数、分块 JSON/UTF-8、超时、流取消、409/429/502、无 usage、无效媒体与超限，使用可控 mock 和记录到内存的假请求检查出站次数。对四个入口分别以合成 fixture 比较请求构成、解析结果和失败时的副作用。真实联调前明确选定供应商、数据与授权。

后续 ContextBuilder 以角色/场景授权加载世界书和记忆，加入总预算，内容语义仅供参考。工具由 Phase 5 固定名册、参数 schema、账户/角色权限、用户确认与幂等命令控制。Phase 6 按角色启用 Ombre 适配，Phase 7 才开放确定性后台任务及自主行为。

## 指令语言与提示词版本

UI Language 只控制页面显示。Instruction Language 固定为自然英文，`server/src/prompts.ts` 按场景管理模板并在请求详情中暴露版本。Character Response Language 由用户显式回复语言偏好、角色人设与对话决定。角色和用户人设、输入、历史、世界书、应用记录和记忆保留原文，使用英文标签包装。模型工具名称、参数和输出字段保持稳定英文。阶段 3A–3B 已覆盖私聊和 Gateway 公共指令；尚未迁移的页面入口按场景逐个审计。
