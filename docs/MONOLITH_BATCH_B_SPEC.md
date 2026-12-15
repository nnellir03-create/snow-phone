# Snow Phone B 批次实施规格

状态为 A 批次设计交付，待批准。独立 Gateway 仅用于回归和回滚。B 的模型调用必须在 Fastify 核心进程内部执行，不通过 8766、旧代理、旧 Registry 或浏览器直连。保持 127.0.0.1:8765 和浏览器 Origin。网易云验证码继续隔离，允许必要的受限辅助来源。SQLite 的业务持久化与 Ombre-Brain 均留待后续批次。

> 复审修订，待批准。

## 1. 批次、进程与真实验收

- **B1 是替代路径。** 在新核心 Fastify app factory 中注册领域 handler，handler 通过函数调用内部 LLM Client。用 `app.inject` 或在同一个 Node 进程内执行显式诊断，B1 不新增监听端口、独立服务、代理或第二段业务 HTTP。旧 8766 进程仍只做旧基线及回滚。**C 批次才把 UI、音乐和新核心的生产入口合并到 8765**；B2 的同源配置 UI/API 可在隔离核心测试环境验收，生产旧页面继续走原入口直到 C 切换。网易云验证码保留独立 Origin。
- 合成连接证明合同、路径、请求目标和回退边界。真实连通必须另行授权，一次性使用明确的真实目标、费用范围及合成输入，收到非空、通过 schema 校验的供应商实际回复和成功终态，并记录脱敏请求摘要；HTTP 200、模型列表成功、Mock 通过或只接到 SSE start 均不算。真实验证通过后才进入 B2 持久化实现。
- **B2 仅模型配置 SQLite**，包括上游批准记录与配置 schema。**E 是业务 SQLite**（聊天、阅读、订单、同步等）。旧 P0-1 各类结论以 A 报告为准；新链有独立端到端证据才可称解决对应现象，B 不修旧链。

## 2. 上游批准与 SSRF 边界

采用**显式批准上游**，网址输入只是申请，不能自行授权。通过环回管理会话在设置页展示规范化 HTTPS 基址和精确 URL，用户在单独操作中确认批准，`POST /api/v1/settings/llm/upstreams/approve` 对同一基址执行校验并登记。保存配置前验证已批准；未批准返回 `upstream_approval_required`，禁止保存成可激活配置。UI 可填写新地址并就地完成批准，无需编辑环境变量或重启。B1 在同进程诊断用显式批准的单个端点注入，生产新设置不读 `SNOW_AI_UPSTREAMS`。可撤销批准，若已激活的地址被撤销，在同一事务清空激活并递增 revision。

复用现有 HTTPS、默认端口、拒绝 userinfo/query/hash/重定向、公网 IPv4 DNS 校验和固定连接 IP 的机制。批准时和每次连接时都重新解析并验证 **所有** IPv4 结果；任何保留/私网/回环或混合结果失败，校验后的地址用于本次连接，TLS 主机名校验使用原地址域名。私网、自托管特殊端口和 IPv6-only 在 B 首批不启用。路径只接受 API 基址，明确支持规范化尾部 `/chat/completions`，拒把 `/models` 或业务操作整路径作为基址；不猜版本路径。批准动作零模型调用，配置更换端点时必须重新输入 Key。既有 Key 不得发给新主机或路径。

## 3. 本机权限与一次性授权

核心复用 `LocalAccess` 的校验语义，把 Host/Origin 固定为映射的本机核心地址，生产为 `http://127.0.0.1:8765`。开发诊断注入允许地址，生产不接受透传头来扩大权限。核心首次启动用 CSPRNG 生成 256 位 bootstrap，由本机运行者在**交互终端**读取并在现有连接弹窗输入；普通服务日志、URL、HTML、localStorage 不记录令牌，服务重启使旧令牌、会话及 grant 失效。服务在无法安全显示令牌时，须由本机运行者显式供给启动令牌，否则配置与 LLM 路由保持禁用。首次配置也须先登录，仅健康检查可公开。

`POST /api/v1/session` 仅从精确本机 Origin 接受 bootstrap，签发短期 HttpOnly/SameSite=Strict 会话。现有 Cookie 有效时允许 GET session 返回该会话的 CSRF token。读取配置亦鉴权；保存、激活、批准/撤销上游、创建 grant、执行请求和取消一律 POST/PATCH/DELETE + Origin + CSRF。Tailscale 识别仍由现有受信代理与身份头约束；B 不以该身份替代本机管理会话，不开放模型配置或付费请求。非 AI 功能及验证码辅助来源继续按原规则提供。

真实请求采用两步 `POST /api/v1/llm/grants` 与业务调用。确认页显示 scene、上游 host、模型及费用可能性。用户确认后才调用 grant 路由，传 `expectedRevision, scene, operation, turnId, attemptId, intentDigest`，其中 digest 为协议规定的规范化输入哈希。服务端生成 256 位随机不透明 grant，内存保存令牌哈希及会话、scene、operation、规范化 endpoint/host、model、revision、turn/attempt、digest，TTL 60 秒。业务提交 `expectedRevision` 与 grant；服务端校验会话、权限、当前配置版本、绑定及输入哈希，在并发安全临界区先消耗再出站。过期、重放、并发重发及配置切换均拒绝，零出站；已开始的流使用原快照，可显式取消。取消后凭据不重用、grant 不恢复。

可信同源页面及本机运行者是 B 的威胁模型。Grant 是服务端能验证的一次性授权边界，不能证明物理点击，也不能阻止已控制受信页面的 XSS；拒绝跨站、仅应用入口可构造确认、保留 CSP/输出转义、无自动 grant、另设服务端自动策略。需要抗受信脚本伪造手势的用户证明时另立决策。旧 `authorizeReal` 布尔值不构成授权。

## 4. 模型配置 SQLite 实施约束

- 驱动固定使用 Node 24.13.0 内建 `node:sqlite` 的 `DatabaseSync`，无新增 npm/Windows 原生构建依赖，现有锁文件与版本门禁照用。B1 验证锁定版本的 Windows 模块可用性，SQLite 调用只持短事务，禁在事务内 await 或联网。服务端默认 Windows 路径 `%LOCALAPPDATA%\Snow Phone\config\language-model.sqlite3`，测试显式用临时目录。新目录及 DB/WAL/SHM 限当前运行用户与系统管理员，禁将目录指向 Git 工作树。启动前核查 ACL，目录安全性未验证时拒绝运行配置写入。
- schema v1 由有序 SQL migrations 管理，以 SQLite `PRAGMA user_version` 记录已提交版本；未知更高版本拒绝打开写入，迁移先做一致性安全备份，`BEGIN IMMEDIATE` 同事务执行 DDL 和版本更新。每个连接 `foreign_keys=ON`、`busy_timeout=1000`，本地库启用 `journal_mode=WAL`。写入锁超时返回明确的可重试错误，模型调用不重试。状态变更只在 `BEGIN IMMEDIATE` 的事务中 CAS revision。
- `approved_llm_upstreams` 用 canonical_base_url 主键，保存 approved_at；撤销/删除时事务内同步处理引用、清空活动配置及修订号。`language_model_configs` 包含稳定 id、label、base_url 外键、protocol（首批 CHECK 为 openai-compatible）、非空 model_id、当前明文 api_key、合法 parameters_json、created_at/updated_at/key_updated_at。禁空字符串 Key，未配置用 NULL；新地址不复用旧 Key。单例 `language_model_state` 使用 `CHECK(id = 1)`、可空 `active_config_id` 外键及非负 revision，事务校验并以 SQL trigger 防止激活项无 Key、缺批准、删除仍被引用。清除激活项 Key 须先在同一事务停用。首次状态为空选择。发布验收对驱动、约束和 busy 行为做故障注入。
- 同一配置只保留当前 Key，无历史列、审计快照或 revision Key 回滚。覆盖后的旧页可能保留于 WAL、备份或 SQLite 空闲页，普通覆盖不作为物理擦除承诺。回滚配置值时用户重新输入 Key 或经授权恢复独立凭据备份。DB 备份使用节点 SQLite 一致快照能力或停写并完结 WAL 后安全复制，禁止运行时仅复制主库文件；在独立目录恢复后验 user_version、integrity_check、foreign_key_check、激活、revision、已配置状态及重启。普通聊天/阅读导出以 schema 白名单隔离 DB、配置表及 Key，并用合成标记断言不出现。
- 多条已保存配置仅通过设置页原子激活一个，全局 LLM 无请求 profile/model 参数。旧 localStorage profile 只经用户显式导入非秘密字段，Key 重新输入；无激活设置就返回 `llm_not_configured`，禁使用旧 active、`SNOW_AI_CONFIG` 或隐式 mock。测试 mock 由独立注入配置指定。本阶段“不在浏览器持久化 API Key”明确适用于新语言模型链；B 不增改现有语音/生图的页内内存 Key 行为，也不给这两类新增持久化。旧文字 IndexedDB 不读写、清理、解密、导出或自动迁移。

## 5. 自动付费与最小前端接线

B 的服务端自动真实请求开关默认关闭且**不提供开启路径**，自动/隐式触发一律在服务端拒绝生成 grant 和出站；保留本地交互，提供原界面上明确的手动生成。未来若另行批准，才建立独立的用户启用开关、可撤销场景允许列表、日/分钟费用与次数上限以及持久预算计数，定时器不能复用手动 grant。业务后端按注册场景和服务端操作类型只向已鉴权的手动确认请求签发授权，不接受页面自报 `authorizeReal` 或一个自动标志来绕过。新增检查覆盖以下现有触发点：

| 触发位置 | B 的要求 |
|---|---|
| 桌面 `refreshDesktopNote` 与定时器 | 不自动生成；点便签生成才走确认。 |
| 论坛 `appScreen` 首次进入微任务；点赞/发帖派生 `forumReactTo`；批量完成后的可选首帖配图 | 打开、点赞、发帖或完成批量不构成对额外生成的授权。各生成操作单独确认，配图为专用模型链，不纳入语言 grant。 |
| 花园 `writeGardenText` 与收获/图鉴 `generateGardenEntry`；刷新图鉴可补生成 | 照料、收获与缺图渲染只能产生本地业务结果或待生成提示。文字与专用生图分别授权。 |
| 查手机首次/手动同步后的 `refreshInspectedPhone` 15 秒轮询 | 定时器只刷新本地状态；手动同步确认一次，授权不延续到后续变化。 |
| 购物/外卖刷新、Toys、共读、语音通话文本、私聊及模型探针 | 按明确的生成操作授权一次。进入页面、蓝牙事件、其他模型步骤成功、恢复请求或刷新会话均不自动签发付费授权。 |

前端修改限定于文字设置表单的同源校验、列表、保存、编辑、删除、切换、模型探针及复用现有交互；业务侧移除 `selection/apiKey/profile/model`，停止读写 textKeys，把 `globalTextSelection` 变为同源非秘密配置和 revision 查询。保留其本机 Origin 检查以及服务端权威验证。私聊保留流预览、终态落盘、turn/attempt、取消、重试和再生。B2 的隔离实现不得把仍使用旧路径的生产页面半切换；C 同源合并与后续逐场景切换前保留兼容实现。

## 6. 诊断映射与验收增量

| 来源 | HTTP（流已开始则 SSE error 内同样 code/status） | 上游元数据 |
|---|---|---|
| 本机会话缺失、CSRF / Origin、不支持远程 | 401 `session_required`；403 `csrf_invalid` / `origin_forbidden` / `local_access_required` | 无出站 |
| 本机路由不存在、配置未准备、授权版本变化 | 404 `route_not_found`；422 `llm_not_configured` / `upstream_approval_required`；409 `config_changed` / `grant_consumed` | 无出站 |
| 上游 401、402、403 | 502 `provider_auth_failed`、402 `provider_payment_required`、502 `provider_forbidden` | 固定记录实际 upstream.status，避免和本机会话混淆 |
| 上游 404、429 | 502 `provider_endpoint_or_model_not_found`、429 `provider_rate_limited` | upstream.status 与限额的安全元数据 |
| 上游 521、502/其他 5xx | 502 `provider_origin_unavailable`、502 `provider_failed` | 实际 HTTP 状态与可解析且安全的 reportedStatus 分列 |
| 超时、取消、断流 | 504 `provider_timeout`、409 `request_cancelled`、502 `provider_stream_incomplete` | 状态未知时计费标 unknown，不能据此推断未计费 |

统一错误只记录允许的 code、requestId、状态、脱敏关联信息和经过校验的数字，不回传上游正文、头中的秘密、完整查询或 Key。401/402/403/404/429/521 等失败均无自动重试、模型回退或供应商切换。新增验收必须覆盖本机鉴权失败零出站、grant 重放/过期/跨会话/跨 scene、revision 竞态、旧 Key 不发送到新地址、撤销批准、自动触发零出站、重启后持久化、DB/WAL 恢复以及普通导出排除。合成和真实连通性分别出具结果。

## 7. 最小接口与退役顺序

```ts
interface LlmClient {
  complete(config: ActiveLlmSnapshot, input: LlmInput, signal: AbortSignal): Promise<LlmResult>;
  stream(config: ActiveLlmSnapshot, input: LlmInput, signal: AbortSignal): AsyncIterable<LlmEvent>;
  listModels(config: ActiveLlmSnapshot, signal: AbortSignal): Promise<string[]>;
}
```

`ActiveLlmSnapshot` 包含 ID、revision、规范化地址、协议、Model ID、已校验参数和当前 Key，只在核心内存中使用。`LlmInput` 包含模型消息和已校验生成参数。业务引擎负责提示词、上下文、工具权限和输出校验；系统说明、工具与参数使用稳定英文，原文保持其语言。temperature/topP/frequency/presence/tokens 按能力映射，0 与缺失独立，history/maxReplies 属业务规则，不当作供应商参数。

设置 API 提议为 GET 列表与激活状态、POST 创建、PATCH 更新、POST 激活、DELETE 删除，响应只给非秘密配置、revision 与 hasKey。设置写入用期望 revision，在较新 revision 下冲突时返回 409 并重新读取。区分配置校验、供应商枚举、实际生成及流式成功。

复用旧 providers/upstream 的纯协议构造、SSE、限额和出站策略，复用会话边界、UsageTracker、Prompt Registry 与领域上下文。B 建新路径；C 接生产同源；所有语言域通过等价验收且保留回滚后，依次退出旧浏览器 profile/Key 运行路径、旧路由与 Registry、进程间代理、8766 服务。旧 IndexedDB 凭据继续原位保留。任何兼容期都禁止同一用户操作双发模型。
