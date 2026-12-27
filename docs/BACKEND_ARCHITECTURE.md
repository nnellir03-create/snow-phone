# Snow Phone 后端架构

## 当前架构

- 根目录 `npm start` 使用 Node 24.13.0、TypeScript 和 Fastify，在 `127.0.0.1:8765` 启动核心。文字接口与网易云适配、静态资源共享同一个监听。网易云验证码保留独立 Origin。已配置的私有 Tailscale 入口转到同一核心。
- 私聊、论坛、朋友圈、阅读、通话语言生成和其他文字场景由前端通过同源 API 调用，Fastify 校验会话、Origin 和 CSRF。应用上下文、提示词、输出结构与模型传输分开。内部 OpenAI Compatible 客户端按配置直接请求上游。旧 `/api/v1/ai/*` 仅返回 410。
- 账号的 [SQLite 配置库](../server/src/b2/repository.ts)按能力选取语言、生图、语音合成与识别配置，每次请求固定快照。上游地址由用户批准，后端保留 HTTPS、出站目的地和重定向限制。密钥在受 ACL 保护的 SQLite 中明文保存，读取响应只返回是否存在密钥。账号业务库、媒体、角色记忆空间与浏览器兼容存储各自保留原边界。
- 用户手动操作能直接进入应用服务。角色行为经事件核验和同角色调度。[账号网关](../server/src/core/account-gateway.ts)将已受理任务与页面连接分开。切屏、锁屏、刷新和关闭最后一页后，已启动的服务端工作继续。没有网页时默认不新开定时生成。显式取消、注销、撤权、来源失效和原有时限仍生效。
- [任务记录](../server/src/core/account-tasks.ts)仅在进程内按账号和原设备会话隔离。每次只允许一个页面领取同一结果。支持自动归位的任务由页面保存后确认，其余可在[任务结果](../server/src/core/task-inbox.ts)中查看。进程重启会失去临时结果。已派发的高风险动作、日程领取和已保存的业务结果可以跨重启复查。未知结果不重放。
- 系统生成的模型操作说明、工具和参数定义固定使用英文。界面语言与角色回复语言独立。保留原始中文资料和其他原文。普通私聊在 OpenAI Compatible、Gemini Native、Anthropic Native 三种协议上共用[单次语言决策](../server/src/b1/private-decision.ts)。

见 [D2 实施及验证](MONOLITH_BATCH_D2_STATUS.md) 和 [迁移决策历史](MODULAR_MONOLITH_DECISION.md)。

### 账号版角色调度

[Agent 统一调度](AGENT_ACCEPTANCE.md#01-第二轮联验)复用同一 Fastify 进程和账号业务仓库。账号网页在分钟变化、恢复或确认新业务后发起[只读到期查询](../server/src/core/timed-work.ts)。服务核对留言、邀请、习惯、感知、空闲、日程和日记，返回任务类型、角色与时间。查询不领取任务、不带模型密钥。用户手动操作保留独立入口。

账号库的[应用变化索引](../server/src/business/role-changes.ts)按已提交的业务记录重建十类变化，只有已获授权的名称能进入本轮筛选。跨页或重启后，[多步操作](../server/src/core/private-workflow.ts)只在新的有效请求中核对后续步骤。已发送、已保存和结果未知分别处理。最后有效页关闭后不新增模型调用或外部动作。

本地候选版的[角色架构与证据](AGENT_CORE.md)覆盖角色事件、日程单次派发、跨页恢复和工具回执。等待角色或日程子任务时让出模型名额。[私聊工作流](ACCOUNT_AGENT_TOOLS.md#私聊工作流)只执行已选步骤，复查权限和前一步结果。账号侧从已保存的业务记录重建活动、目标与待办，不挂载独立托管工作器。最后有效页离开后，[本地时钟](../server/src/core/daily-input.ts)只推进已知时区的时段，读取时映射已有日程。记忆分区读取见[记忆合同](MEMORY.md)。发布条件见[联验结论](AGENT_ACCEPTANCE.md)。

账号网关控制模型请求总并发。每代业务仓库共享一个角色调度器，同一角色的主动联系与私聊互斥。私聊成功排队会取消同角色已过时的主动任务。主动任务结束后才释放占用，已发送的请求保留去重记录。日程子任务沿用独立领取凭据，等待子任务期间父会话释放模型名额。

[角色事件](../server/src/core/agent-runtime.ts)从已有业务库读取私聊来源、空闲联系、感知和习惯记录，发出请求和使用结果前复核。应用变化只能影响已授权工具的选择。用户手动操作经鉴权后直接访问业务服务。工具回执进入本轮上下文，业务事务提交后才确认持久化。

页面隐藏、返回、刷新或关闭最后一页时，账号网关已经受理的任务继续运行。页面连接可以断开，需用户确认的步骤仍等待本人操作。只有显式开启[自主唤醒后台运行](WAKE_V2.md)的账号和角色可在页面停止检查后发起新的文字决策。从浏览器往返缓存恢复时，先核实账号和存档版本，再允许模型调用。未交给网关的请求仍取决于原连接。历史验收边界见[架构验收记录](AGENT_ACCEPTANCE.md)。

## 私聊与社交整合验证

- 配置 OB 的账号自动召回通过原角色队列刷新[内存索引](../server/src/memory/vault-index.ts)，由[记忆服务](../server/src/memory/service.ts)合并普通记忆、资料和已就绪的可选语义结果。查询与后台编码分开调度，保留原来的聊天轮数、工具、记忆预算和发送前复核。角色、来源、版本或权限失效时不得发送旧依据。未新增网络接口、存档格式、业务表或外部模型调用。详见[检索规则](MEMORY.md)及[隔离验证记录](archive/2026-12-27-recall.md)。

2026-12-27 的本地分支沿用 Fastify、全局模型配置、前端模块和现有 SQLite 表结构。与[前端交互](FRONTEND.md#私聊与社交交互)共同验证。

- [私聊](../server/src/core/private-chat.ts)在已授权时可由 `finish_private_reply` 一次返回气泡、当前消息引用、一个候选表情和一个已命名贴纸索引。引用只接收已提供的来源，保存继续要求原会话的有效回执。表情沿用开关和最近五条的间隔。恢复时核对原消息、角色和轮次，与回复一起保存，不重复请求模型。
- [本轮记忆](MEMORY.md)从实际进入上下文的内容复核，不补猜旧轮次的资料。贴纸只随请求提供名称和索引，不发送贴纸图片。
- [日程](../server/src/core/daily-input.ts)和[页面生成](../frontend/daily-work.js)在开启时间感知时提供本地时间及最后一条有效消息的时间，保留最近 12 条可用上下文和原始角色资料。时间自然跨分钟不会导致保存失效。手动、自动、私聊内联生成与后续私聊均按计划处理日程，要求优先服从实际对话，不把计划当作已发送消息的证据。

Docker 使用 Node 24.13.0、npm 11.20.0、双锁依赖与 Playwright 1.58.2 的 Chromium 1208。下列定向组均通过，存在重叠，不累计。另用 TypeScript 检查服务端，ESLint 检查改动的 JS 和 MJS。只用了合成数据和模拟提供者，未验证真实模型、真机与远端 CI。

```sh
# 270/270
node --test --test-concurrency=2 server/tests/combined-reply.test.mjs server/tests/core-language.test.mjs server/tests/prompt-compact.test.mjs server/tests/account-daily.test.mjs server/tests/character-daily.test.mjs server/tests/daily-flow.test.mjs server/tests/daily-dispatch.test.mjs server/tests/daily-tools.test.mjs server/tests/chat-refresh-speed.test.mjs server/tests/chat-message-browser.test.mjs server/tests/phone-interactions.test.mjs server/tests/chat-stickers.test.mjs server/tests/social-feed-refresh.test.mjs server/tests/turn-recall.test.mjs server/tests/private-forum-refresh.test.mjs server/tests/private-moments-refresh.test.mjs server/tests/archived-chat-browser.test.mjs server/tests/web-recover-chat.test.mjs server/tests/task-recovery-lease.test.mjs
# 调整时间感知和样式后 239/239
node --test --test-concurrency=2 server/tests/chat-context.test.mjs server/tests/memory-scene-access.test.mjs server/tests/turn-recall.test.mjs server/tests/account-daily.test.mjs server/tests/character-daily.test.mjs server/tests/combined-reply.test.mjs server/tests/core-language.test.mjs server/tests/prompt-compact.test.mjs server/tests/chat-refresh-speed.test.mjs server/tests/phone-interactions.test.mjs
# 多气泡收藏与图片预览 6/6
node --test --test-name-pattern='favorit|Saving a staged|Only the backdrop' server/tests/chat-refresh-speed.test.mjs server/tests/phone-interactions.test.mjs
# 恢复、改名、停用、转账样式 6/6
node --test --test-concurrency=2 --test-name-pattern='detached sticker|PRIVATE Me|PRIVATE transfer cards|named stickers' server/tests/web-recover-chat.test.mjs server/tests/chat-stickers.test.mjs server/tests/private-wallet-transfer.test.mjs
# 独立入口 4/4
node --test --test-name-pattern='reaction switch|staging more lines|chat photos|home skips memory CSS' tests/behavior-settings.cjs
```

## 私聊与日程本地复验

2026-12-27，基线 `0602bca`。账号入口、任务队列、授权、SQLite 配置快照及页面事务保持原有边界。改动见[角色工具](ACCOUNT_AGENT_TOOLS.md)、[网页](WEB_PERFORMANCE.md)、[记忆](MEMORY.md)和[日程](CALENDAR.md)。

Docker 29.9.2 内使用 Node 24.13.0、npm 11.20.0、Playwright 1.58.2、Chromium r1208。合成账号、模拟模型和新浏览器上下文。首次回归 162 项中 149 通过，12 项日程流程因浏览器离线失败，另 1 项中期记忆未显示。原版也复现离线失败。改用无外网的内部网络并修复记忆查看后，以下各命令退出 0。主组 172 项，配图 6 项，最后补测的参考图重开与跨角色隔离 1 项。未运行全量回归、远端 CI 或真实上游。

```sh
npm ci --no-audit
npm --prefix server ci --no-audit
npm --prefix server run build
node --test --test-concurrency=2 server/tests/chat-refresh-speed.test.mjs server/tests/core-language.test.mjs server/tests/chat-context.test.mjs server/tests/image.test.mjs server/tests/midterm-memory.test.mjs server/tests/account-tools.test.mjs server/tests/account-daily.test.mjs server/tests/daily-dispatch.test.mjs server/tests/daily-flow.test.mjs server/tests/image-choice.test.mjs server/tests/account-history-rounds.test.mjs server/tests/runtime-log.test.mjs
node --test --test-name-pattern='PRIVATE choose an image reply' server/tests/browser-tool-bridge.test.mjs
node --test --test-name-pattern='reopened profile' server/tests/chat-refresh-speed.test.mjs
node_modules/.bin/eslint 小手机.html ai/sqlite-page.js server/tests/chat-refresh-speed.test.mjs server/tests/core-language.test.mjs server/tests/chat-context.test.mjs server/tests/image.test.mjs server/tests/midterm-memory.test.mjs server/tests/runtime-log.test.mjs
```

独立复审沿用上述版本，在专用 Docker 容器安装双锁依赖与 Chromium 后切换到无外网的内部网络。第一组复现 6 项中 5 项失败，补测后 8 项中 7 项失败，均退出 1。修复重复的编辑接口路径、拆泡后越界索引和过长末泡、撤权后显示、漏显更正和阶段内容、同轮撤回后仍显示回答。重建并复跑 8/8。主组 671/671，工具 8/8。随后补测的独立转账备注和读取设置时替换角色均按预期失败，退出 1。修复后重建，相关组 68/68，定向 ESLint 通过。成功命令均退出 0，无跳过，各组有重叠。未调用真实模型。

```sh
npm install -g npm@11.20.0 --no-audit --no-fund
npm ci --no-audit --no-fund
npm --prefix server ci --no-audit --no-fund
node_modules/.bin/playwright install chromium --with-deps --only-shell
npm --prefix server run build
node --test --test-concurrency=2 --test-name-pattern="turn inspection|configured edits URL|out-of-range media|long image caption" server/tests/memory-facts.test.mjs server/tests/memory-stages.test.mjs server/tests/image.test.mjs server/tests/core-language.test.mjs server/tests/midterm-memory.test.mjs
node --test --test-concurrency=2 server/tests/chat-refresh-speed.test.mjs server/tests/core-language.test.mjs server/tests/chat-context.test.mjs server/tests/image.test.mjs server/tests/midterm-memory.test.mjs server/tests/memory-facts.test.mjs server/tests/memory-stages.test.mjs server/tests/account-tools.test.mjs server/tests/account-daily.test.mjs server/tests/daily-dispatch.test.mjs server/tests/daily-flow.test.mjs server/tests/image-choice.test.mjs server/tests/account-history-rounds.test.mjs server/tests/runtime-log.test.mjs server/tests/private-wallet-transfer.test.mjs server/tests/app-tool-guard.test.mjs
node --test --test-name-pattern="PRIVATE choose an image reply|authorized local wallet gifts|F303 strict host denies an unconfirmed gift" server/tests/browser-tool-bridge.test.mjs
node --test --test-name-pattern="outgoing transfer note|role replacement during" server/tests/chat-context.test.mjs server/tests/chat-refresh-speed.test.mjs
node --test --test-concurrency=2 server/tests/chat-context.test.mjs server/tests/chat-refresh-speed.test.mjs server/tests/private-wallet-transfer.test.mjs server/tests/account-history-rounds.test.mjs
node_modules/.bin/eslint 小手机.html ai/sqlite-page.js server/tests/memory-facts.test.mjs server/tests/memory-stages.test.mjs server/tests/image.test.mjs server/tests/core-language.test.mjs server/tests/midterm-memory.test.mjs server/tests/daily-dispatch.test.mjs server/tests/chat-refresh-speed.test.mjs server/tests/chat-context.test.mjs server/tests/runtime-log.test.mjs
```

## 历史方案

以下内容记录模块化单体决策前的阶段构想，保留供查阅。


> 2026-12-07 架构决策：目标为单一 Fastify 核心后端及内部 LLM Client。本文保留历史方案与验收门槛。原 3B.1 B–F 暂停，正式迁移待验收，现有 P0 仍开放。见 [架构决策与迁移审计](MODULAR_MONOLITH_DECISION.md)。

现有 HTML 继续负责 DOM、交互、本地设备与渲染。阶段 1 保持 localStorage 同步读取与阅读 IndexedDB 异步访问。阶段 2 先落地仅限环回的 Fastify AI Gateway，继续使用浏览器存档。阶段 3 切换真实私聊和已有 AI 应用。阶段 4 再将领域命令分批切到版本化 API，按身份提交 PostgreSQL 事务及同步日志。阅读解析、录音和蓝牙继续在浏览器运行。

### 架构依赖与交付门槛

1. **阶段 1 存档**。以原键、原 JSON 和原阅读记录往返恢复为门槛。
2. **阶段 2 基础后端和 Gateway**。依赖本地适配器。通过合成请求确认模型路由、参数、预算、授权、流取消和脱敏。[AI Gateway 设计](AI_GATEWAY_DESIGN.md)
3. **阶段 3 私聊和 AI 应用**。依赖 Gateway 合同。真实路径、带标记的模拟模式和可重试错误分别验收。
4. **阶段 4 数据库、隔离与迁移**。依赖恢复能力和稳定业务合同。跨设备冲突、越权、幂等和恢复通过后再扩大。
5. **阶段 5 上下文、世界书与工具**。依赖角色范围查询与 Gateway。按场景验收过滤、总预算与权限校验。
6. **阶段 6 长期记忆**。依赖上下文接口及角色隔离，验证归档、召回过滤及超时降级。
7. **阶段 7 后台任务和自主行为**。依赖事务、命令权限及重放保护，验证重复投递、时区与取消竞态。
8. **阶段 8 云端部署**。以前述阶段的验收为基础，验证完整鉴权、出站边界和灾难恢复。[分阶段开发计划](DEVELOPMENT_ROADMAP.md)

## 技术选型与兼容性

|选择|结合现有实现的验证|
|---|---|
|Node.js 24 LTS、TypeScript 5.9、Fastify 5|当前项目要求 Node >=22，现有 CJS 已通过 Node 24 语法检查。Fastify 5 支持 Node >=20，请求与响应采用完整 JSON Schema。独立 `server/` ESM 包承载新服务，现有 `.cjs` 继续由根 npm start 启动。新 API 试点通过同源代理转发，保留 localhost、Tailscale、验证码独立来源及 mpv 控制边界。Phase 1 不重写 HTTP 音乐服务。|
|阶段 4 PostgreSQL + Prisma ORM 7|PostgreSQL 提供关系约束、事务、增量游标与 JSONB 兼容字段。Prisma 7 使用 ESM 与 `@prisma/adapter-pg`，Node 22 至少 22.12，采用已经过语法检查的 Node 24 线。固定 CLI/Client/adapter 的兼容版本及 lockfile。集成测试验证金额、大整数序列、时区、并发与复合外键。|
|媒体和作业|起步使用私有文件卷或对象存储，数据库保留权限与校验元数据。先在 PG 实现 transactional outbox 与独立 worker，可减少部署组件。按吞吐决定是否拆队列。|

[Fastify v5 升级指南](https://fastify.dev/docs/v5.8.x/Guides/Migration-Guide-V5/) · [Prisma 7 环境要求](https://www.prisma.io/docs/orm/v7/reference/system-requirements) · [Prisma 7 ESM 与驱动](https://www.prisma.io/docs/guides/upgrade-prisma-orm/v7)

## 统一数据访问

- 阶段 1 的 `storage/legacy-store.js` 包装浏览器存储并保留 `xiaoshouji-demo-v1`、钱包合并契约及阅读进度合成逻辑。维护模式的 `storage/snapshot.js` 提供本地校验与恢复。阶段 4 用注入的接口接入 `RemoteRepository`，按域提供 `listMessages(role, cursor)`、`appendMessage(input, mutationId)`、`placeOrder(input, mutationId)` 等查询与命令。页面渲染读取当前视图，命令异步提交并反馈。
- 服务端以 `accountId` 从会话推导访问范围，角色作为额外的权限边界。初期同源 HTTPS、HttpOnly/Secure 会话、Origin/CSRF 校验，代理入口仅接受本机可信转发。固定白名单的音乐路由逐步迁移，API 访问策略与 UI 里的角色开关各自验证。
- 建议 `POST /api/v1/sync/mutations`、`GET /api/v1/sync/changes?after=…`、`GET /api/v1/sync/snapshot`。每次写带 deviceId、mutationId、baseRevision。每账户在事务内串行分配递增提交序，避免先拿序号后提交导致跳读。唯一键拒绝不同 payload 重用 mutationId，相同请求返回既有结果。快照附一致游标，过期游标要求重取快照并重放待提交命令，删除保留墓碑。单域只使用一个权威写入方。
- 聊天追加可并存，编辑/删除基于版本并返回 409，保留冲突副本供用户决策。钱包、支付和订单必须事务内校验余额、锁定账户、写账和变更订单，禁止按时间戳覆盖。阅读正文按版本固定锚点，进度冲突采用显式选择，自动覆盖会使重新阅读丢失。离线队列需区分已提交、待同步、冲突；离线钱包命令等待在线确认。
- 跨应用命令沿领域 API 写入。支付到账、订单送达、园艺与主动联系用可重放事件。worker 租约、最大重试与死信，业务幂等键按订单或周期生成；事务提交后才发通知。记录历史收件人与角色权限的重新校验。

## AI 网关

阶段 2 由 ModelRegistry 按场景绑定选模型，ProviderAdapter 调用供应商，SceneRegistry 校验输入，ContextBuilder 编译浏览器提供的最小上下文投影。先用 mock 验证，无需数据库。阶段 4 移到服务端按授权范围加载实体，阶段 5 实现跨应用上下文，阶段 6 启用记忆。文本预留输出预算，优先保留系统约束和当前输入。世界书、帖子、书摘和记忆作为标注来源的数据块。解析 JSON 以 schema 与实体引用校验，模板对照使用合成样本。

单体迁移 B2 按已确认决策将语言模型配置及当前 Key 以明文保存在服务端配置 SQLite，限制目录 ACL，禁止普通存档导出和日志包含 Key。业务 SQLite 留待 E。B 首批只接入独立批准的 HTTPS 公网上游，保留重定向、端口、DNS、固定 IP、超时及并发检查。配置、bootstrap 及一次性授权细节见 [B 规格](MONOLITH_BATCH_B_SPEC.md)。语音按 turnId 去重，保存文本和合成状态，录音默认用完释放。查询日志仅含不透明请求 ID、计量和错误类别。

## Ombre-Brain 适配

定义 `MemoryProvider` 的 capabilities、recall、ingestHistory、getJob、archive 接口，第一阶段仅规划，后续默认 Noop，超时回退为无外部记忆。每个 `(accountId, roleId)` 在服务端绑定私有实例与独立 vault/端口，角色 ID 不能决定 URL；domain 用于组织。同一进程内按 domain 过滤无法提供所需隔离。版本固定后，用合成数据验证接口、鉴权、限额、并发与返回结构。[Ombre-Brain 部署与隔离](https://github.com/P0luz/Ombre-Brain)

- REST 候选为 `GET /api/search?q=`、`GET /api/bucket/{id}`、`GET /api/buckets`，按固定版本验证查询召回语义。Dashboard REST 使用登录会话，MCP 的 OAuth、hook token 和 REST cookie 分别验证。若部署版本缺少稳定的程序鉴权或所需写入接口，保留 Noop 或采用经版本验证的 MCP 接口，禁止浏览器直连。Dashboard 的 `/api/breath-debug` 用于诊断，线上召回须验证实际排序、过滤和预算。
- 历史按角色与当时可见范围导出，经用户选择后使用 `/api/import/upload`、`/api/import/status`、`/api/import/results` 和审阅接口。先验证支持格式、接受大小、导入是否按实例共享状态，单实例串行。保存源记录映射、校验指纹、批次状态与返回桶 ID，重试前核对已有任务。Ombre 自有 ZIP 的 `/api/migrate/*` 是另一条恢复路径。导入可能额外持久化原文与处理缓存。
- `forget` 仅抑制主动浮现，显式搜索仍可能命中。归档/DELETE to archive 隐藏召回但保留磁盘记录，purge 接口已退役。Snow Phone 先写角色范围墓碑并过滤召回/缓存，再异步请求归档，失败可重试，明确显示归档及其原文、向量和备份保留边界。需要逐条物理擦除的场景须另选提供相应能力的适配器。关闭角色集成后立即屏蔽召回并停止导入。[Ombre-Brain REST 与删除语义](https://github.com/P0luz/Ombre-Brain/blob/main/docs/INTERNALS.md#4-rest-api-与-dashboard)

## 模型语言边界

UI 语言不参与系统指令或角色回复语言的选择。Gateway 使用可追踪版本的英文提示词模块。角色回复语言按用户显式设置、角色设定和对话上下文决定。业务原文以数据传入，英文包装不会翻译角色人设、消息、世界书和阅读内容。未来工具定义、记忆提取与召回、应用状态说明、调度和模型错误反馈沿用这一合同。规则与验收见 [AGENTS.md](../AGENTS.md)。
