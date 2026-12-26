# 02 角色运行与服务端交接

工作树 `snow-02`，本地分支 `feature/agent-core-02`。与 `94c2b42` 比较，最后一个生产提交为 `76c2775`。本文只记录这一分支的合成证据。全局验收仍见 [差距清单](AGENT_ACCEPTANCE.md)。

## 账号版的八项职责

| 职责 | 运行路径 | 证据与边界 |
| --- | --- | --- |
| Event Manager | [roleEvents](../server/src/core/agent-runtime.ts) 按账号仓库读取私聊来源、空闲、Android 感知、习惯、日程、应用变化和独立托管触发。感知可合并到期空闲和习惯，托管保留习惯、事件、空闲的选择顺序。 | [事件连续性](../server/tests/role-event-continuity.test.mjs) 和 [应用变化](../server/tests/role-app-changes.test.mjs) 验证跨日、撤权再授权、去重、失败保存和换绑定。日历、花园、阅读变化只在有效私聊中提供已授权提示，不能唤起额外付费请求。 |
| Agent Runtime | [网关](../server/src/core/account-gateway.ts) 先鉴别账号再进入该账号的 Fastify 实例。[AgentGate](../server/src/core/agent-resources.ts) 按角色互斥。[acquireChatRole](../server/src/core/account-jobs.ts) 在等待角色时让出模型名额。 | [资源交接](../server/tests/agent-slot.test.mjs) 验证一个名额下的子日程、父总结、后续私聊顺序及撤销。主动请求已发送后被私聊取代，仍保留原防重记录。未增加名额或延长等待。 |
| State Manager | [roleState](../server/src/core/outreach-apps.ts) 依据 [ProfileRepository](../server/src/business/profile-repository.ts) 的授权、日程、日历修订、花园照料历史和可领取任务重建本轮视图。 | [重开两个 SQLite 库](../server/tests/role-state-recovery.test.mjs) 验证活动切换、实际保存先于结算、未知结果、花园目标和照料时窗。只使用已有目标，缺日程时不提供活动。 |
| Context Manager | [私聊](../server/src/core/private-chat.ts) 的 restrictReading、restrictPhone、restrictScene 和 sceneQuery 限制资料，ContextBuilder 保留整条原文。账号空闲、感知和托管使用 [outreachContext](../server/src/context.ts)。日程使用 [dailySource](../server/src/core/daily-input.ts) 对照已保存对话及通话。 | [上下文预算](../server/tests/role-context-budget.test.mjs) 验证账号 32,000 字节、托管 16,384 字节及原始输入不变。日程最多取 12 条，日记最多取对应日 40 条。裁剪不修改存档，拒绝写入的原话仍参与权限判断。 |
| Decision Engine | [选择器](../server/src/core/tool-selection.ts) 从当前授权中缩小范围。[callOutreach](../server/src/core/sense-tool.ts) 保留模型发送、跳过及工具选择。 | [私聊编排](../server/tests/agent-orchestration.test.mjs)、[感知](../server/tests/sense-chat.test.mjs) 和 [主动来电](../server/tests/agent-contact-flow.test.mjs) 覆盖多协议、拒绝及中断。未新增评判模型、额外调用或模型指令。 |
| Task Scheduler | [accountDaily](../server/src/core/account-daily.ts) 复用 claims、daily_runs、daily_sources。独立 [CharacterWake](../server/src/core/character-wake.ts) 复用原持久候选和原预算。 | [日程凭据](../server/tests/daily-dispatch.test.mjs) 验证账号、角色、来源、动作、日期、约定时刻、原文和授权。双页只发一次，过期任务不能凭迟到的失败回执进入重试。 |
| Tool Manager | [浏览器桥](../server/src/core/browser-tool-bridge.ts) 绑定角色、连接、轮次、尝试、操作和权限版本。[账号业务回执](../server/src/business/role-tool-receipt.ts) 在发送操作前记录基准，回执阶段核实提交后的业务事实。 | [回执测试](../server/tests/role-tool-receipt.test.mjs) 验证已存在、错角色、错轮次、错内容、重复及真实效果。[主动回执](../server/tests/contact-receipt.test.mjs) 验证消息与签名笔记共同提交或回滚。 |
| Memory Manager | 复用 [MemoryService](../server/src/memory/service.ts)。私聊 prepare、recall、openTools、verify 依角色绑定与权限工作。跨场景只由 bindScene 提供获准资料。 | [账号召回](../server/tests/memory-account-recall.test.mjs)、[感知记忆](../server/tests/sense-memory.test.mjs)、[整理断连](../server/tests/memory-organize-disconnect.test.mjs) 和 [路由](../server/tests/memory-routing.test.mjs) 检查来源、撤回、独立配置与取消。OB 内部与记忆界面归 03。 |

### 任务与真实结果的关联

1. [页面](../小手机.html) 的 requestCharacterDaily 将 `daily` 与普通语言请求并列，字段为 `role, kind, day, time, zone, token, mcp, manual`。账号身份由网关提供。计费角色标头不授予权限。凭据不会放进 prompt、工具结果或业务回执日志。兼容旧的独立核心，账号网关的日程生成必须携带凭据。新旧页面与服务端需同版本联验。
2. `ready` 校验活动租约、角色来源和已保存历史，`send` 在发送边界以账号、角色、动作、日期和尝试序号只登记一次，`sent` 复核原始状态。页面提交后重新读取真实日程或日记。进程在保存与结算之间停止时，已保存的业务事实优先。只有后端确认的保存能使下一轮读到活动。
3. 结果未知或运行超过 120 秒时停止自动重发。保留原有手动确认路径。明确失败仍沿用 10 分钟间隔及最多两次自动尝试。任务等待子请求时保留角色所有权，让出模型名额。恢复失败、断连及取消时归还已持有的名额。
4. 主动工具选择只返回 `pending_delivery`。下一轮从业务记录读取结果。花园目标沿用当天任务、完成数量和当前时窗，日程与日记待办取自真实可领取日期。私聊日历须出现派发后新增且属于该角色的对应条目。花园须出现更新版本、本轮标记及符合动作的效果。失败或缺失回执不能作为成功送入续轮。各业务仍保留自己的事务和标识，未建立影子数据库或全局事件日志。
5. 私聊保留获授权记忆的读取、提取、写入、更正及撤回检查。感知仅在角色已开启自动记忆且事件仍有效时提交 rememberSense。习惯合并不写该记忆。账号空闲与日程没有独立召回或写入授权。独立托管的 wakeRecall 仅适用于获授权的空闲来源，习惯与应用事件不能借用。

### 手动与角色路径

| 应用 | 角色端边界 |
| --- | --- |
| 聊天、通话、现实感知 | 私聊消息、主动邀请、时间与已授权的感知读取沿用原开关。邀请落盘后仍由用户决定是否接听。 |
| 日历、日程、日记、笔记、花园 | 原授权和原前台确认继续生效。日历创建、共享花园照料与管理增加服务端效果核对。日程和签名笔记保留原业务校验。 |
| 朋友圈、论坛、音乐、阅读、钱包、购物 | 沿用现有工具、内容边界、拒绝、确认和预算。手动浏览、编辑和执行不新增角色决策。未把所有手动能力转为角色工具。 |
| MCP 与插件 | 从现有授权发现，执行和续轮前复核。主动联系只允许已有只读插件。单轮插件结果后只允许最终回复。安装、管理与授权仍由用户操作。 |
| 文字、图片、TTS、STT | 各能力沿用 SQLite 配置及请求快照。账号页把请求和诊断绑定到原页面，目录与草稿测试保持原队列归属。 |

## 生命周期与发布边界

[账号页](../server/src/core/account-page.ts) 与 [客户端](../ai/core-client.js) 在协商会话前捕获原页面信号。隐藏仍可执行时保留一般聊天与调度。需前台确认的工具仍需可见页面。pagehide、账号退出和 HTTP 断连终止对应工作，恢复前重验账号。账号宿主在 [createCore](../server/src/core/app.ts) 拒绝混入独立离线工作器。

- [双页模拟](../server/tests/agent-page-lifetime.test.mjs) 在全新 Chromium 上下文覆盖 13 条请求路径。关闭一页保留另一页，第二页退出后所有旧信号终止，再次请求没有增加发送次数。缓存页恢复不复活旧会话请求。
- [实际关页](../server/tests/agent-last-page.test.mjs) 使用自身回环 HTTP 测试端点、真实 Chromium 标签页、ModelQueue、contact 和本地模拟插件。先关闭排队图片的标签页，再关闭主动联系页。发现中关闭最终为 1 次模型、0 次插件，插件调用中关闭最终为 2 次模型、1 次插件。放行迟到结果并重开后计数不变。该测试以合成账号来源和防重集合代替身份网关，SQLite 重启由另一组测试验证。
- 验证范围到客户端和服务端感知关页、断连或撤销的边界。此前已经发送的请求可能继续在上游执行或计费。没有实测真机锁屏冻结、强杀、网络分区、真实模型、真实第三方动作或跨设备生产时序。离线独立托管仍按其原有显式授权工作，不可将其作为账号版关闭后零调用的证据。
- 本地未上线、迁移、推送或合并。完整 PR CI 和 01 跨窗口联验未运行。原访问地址、认证、Origin、Tailscale、缓存与存储策略未改。旧版首次加载可能写入的行为仍按 [发布阻断项](AGENT_ACCEPTANCE.md) 处理，没有访问本人数据。

## 代码审查与十问

采用 code-simplifier 和 ponytail-review 复核。以下为同一基线下的差异，未删除功能、既有测试或断言。

| 问题 | 判断 |
| --- | --- |
| 目标是否达成 | 账号角色路径有本地执行证据。真实设备、独立托管及所有窗口合并后的整体行为仍需分别验收。 |
| 有无过度防御 | 未增加定时探测或通用重试。复核集中在入队、发送、工具回执、续轮及保存。 |
| 是否补丁式修复 | 领取、检查、派发及结算共享 activeLease，重启后回到同一批持久事实。 |
| 是否存在多余抽象或重复实现 | 复用原 AgentGate、应用仓库和任务表。网关名额与角色互斥约束不同，两者都保留。 |
| 是否真正拆分解耦 | 预览和场景筛选、工具供给、花园校验、价格、角色排队、回执核对各有独立调用点。generate 仍然较长，回复组合和流式发送仍在同一函数。 |
| 能删什么 | 删除私聊分支中的第二次角色获取与重复并发计数、重复的 system 消息查找、重复的变化去重。 |
| 能合并什么 | 账号主动和托管的上下文预算共用原文裁剪。父任务等待与角色排队共用名额让渡。 |
| 能简化什么 | 固定工具与普通发现的判断集中，价格仅来自实际供给的商品，避免原地替换整个列表。 |
| 必须拆什么 | 区分拟执行、已派发、业务落盘及结果未知，分离账号前台与独立离线宿主。 |
| 哪些不该动 | 各能力配置、授权与拒绝、原文、回复合同、工具额度、前台确认、缓存、手动入口及真实用户数据。 |

`git diff --numstat 94c2b42..76c2775 -- server/src ai/core-client.js 小手机.html` 共 23 个生产文件，增加 539 行、删除 293 行，净增 246 行。9 个新增合成测试文件增加 687 行。私聊文件从 1,284 行到 1,334 行，generate 从 935 行到 828 行。

复杂度按同一 TypeScript AST 口径计算。起点 1，每个 if、条件表达式、for、for…of、for…in、while、do、case、catch、逻辑与、逻辑或及空值合并各加 1，包含嵌套回调。generate 从 1,012 到 944，整个 private-chat.ts 从 1,106 到 1,126。主函数下降，文件总分支仍增加，不能据此宣称整体复杂度降低。

## 本地验证与复跑

Node 24.13.0，npm 11.20.0，Playwright 1.58.2，Chromium revision 1208。以下命令从本工作树执行，node 和 npm 已指向指定版本，Playwright 指向锁定浏览器。全程使用合成数据、临时目录和 mock。下面的通过数组存在重叠，不能相加作为不重复总数。

- 初始 agent-runtime、account-daily、web-resume、account-jobs 共 37/37。双锁安装和 TypeScript 构建退出 0。
- 修复前的断言复现均退出 1。包含仅计费提示的日程请求被接受、恢复后旧请求复活、诊断未中止、过期决策送达、10 个无效业务回执获通过、名额交接期间取消被忽略、保存失败丢失变化、过期日程结算、错误时刻、旧活动继续使用。对应新增测试修复后全部通过。
- 环境失败与断言失败分列。沙箱初次 sense-browser 为 0/16，另一组私聊测试为 556/558，退出 1。原因均为合成推送初始化 `push_key_unavailable`。允许初始化测试密钥的同一隔离目录中分别复跑 16/16、3/3，末版三文件合跑 19/19。
- 事件、托管与唤醒组 189/189，裁剪调整后 character-wake 单独重跑 136/136。账号日程与状态组 39/39。最后一次私聊场景拆分前，47 文件定向回归 1,172/1,172。末版场景 617/617，应用补充 26/26，桥接 83/83 和 24/24，账号浏览器 19/19。通过组均退出 0，零取消和跳过。
- 未运行全量本地回归。未运行或观察远程 CI。下列为主回归、末版与关键复核命令，复跑前应确保是可写的全新隔离目录。

```powershell
node $npm ci --offline --no-audit
node $npm --prefix server ci --offline --no-audit
node $npm --prefix server run build
$env:TMP=$env:TEMP=(New-Item -ItemType Directory -Force -Path ./server/dist/synthetic-tmp).FullName
function Invoke-AgentTests([string]$Names) {
  $files = $Names.Split(' ') | ForEach-Object { "server/tests/$_.test.mjs" }
  node --test --test-concurrency=2 --test-reporter=spec @files
  if ($LASTEXITCODE -ne 0) { throw "Test exit $LASTEXITCODE" }
}
Invoke-AgentTests 'account-daily account-jobs account-tool-boundaries agent-budget agent-contact-flow agent-last-page agent-orchestration agent-page-lifetime agent-resources agent-runtime agent-slot app-tool-executor app-tool-guard app-tool-policy chat-context contact-receipt core-language daily-dispatch daily-flow daily-tools image joint-context memory-account-recall memory-organize-disconnect memory-privacy memory-routing memory-stages music-chat-tools outreach-apps plugin-agent private-action-map private-wait recall-budget role-app-changes role-context-budget role-event-continuity role-state-recovery role-tool-receipt sdk-app-contract sense-chat sense-memory token-bill tool-turns voice wake-agent wake-reliability web-resume'
Invoke-AgentTests 'role-app-changes joint-context character-wake wake-agent wake-reliability agent-wake-actions'
Invoke-AgentTests 'daily-dispatch role-state-recovery account-daily daily-tools daily-flow'
Invoke-AgentTests 'memory-account-recall memory-privacy memory-routing role-context-budget role-app-changes chat-context core-language joint-context sdk-app-contract private-action-map agent-orchestration agent-last-page role-state-recovery daily-dispatch sense-memory account-tool-boundaries token-bill'
Invoke-AgentTests 'mcp-package private-forum-lookup private-note-boundaries midterm-private-chat'
Invoke-AgentTests 'sense-browser account-tools agent-call'
node --test --test-reporter=spec --test-name-pattern="^PRIVATE social checks phone previews|^B2d rejects old structured|^F303 P2 (invalid receipt|persisted effects)|^B1a invalid receipt|resource (competition|queued abort)|^F308 calendar receipt|^PRIVATE (home|spending refusal|social a user draft)|^PRIVATE ordinary memory continuation|^F304E2 protected (refresh|publish|reply) (no-final|nested-limit|model-limit)$|^F305F ordinary chat|^F304C bridge (models|tokens|result|queue)$" server/tests/browser-tool-bridge.test.mjs
node --test --test-concurrency=1 --test-reporter=spec --test-name-pattern="PRIVATE instant signed note in open chat|PRIVATE choose a voice reply|PRIVATE choose an image reply|PRIVATE gateway capability question|All authorized apps|cancels a pending synthetic handler|private model disconnect" server/tests/browser-tool-bridge.test.mjs
git diff --check 94c2b42..HEAD
```

## 提交与集成

从早到晚为 `8bbae7a` 日程凭据、`5e25ff0` 页面存活、`b136630` 主动决策、`39960bd` 业务回执、`da4990c` 排队让位、`f149591` 事件接入、`1ec4734` 上下文、`9b18113` 私聊工具、`f1ab89a` 状态恢复、`6a07ddb` 账号关页、`d9da720` 凭据时刻、`76c2775` 场景筛选。集成时检查 [账号页](../server/src/core/account-page.ts)、[客户端](../ai/core-client.js)、[页面日程参数和保存完成点](../小手机.html) 与 04 的相邻修改，保留 03 的 MemoryService 实现。无新增迁移。回退按依赖逆序处理同一组前后端改动，保留业务库、任务表和防重标记。
