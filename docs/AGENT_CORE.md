# 02 角色运行与服务端交接

当前账号版以[离页续办验收](AGENT_ACCEPTANCE.md)为准。以下早期关页测试保留对未托管连接的取消覆盖。托管任务由账号网关继续执行，关闭最后一页后不新开定时任务。

## 第二轮 · 账号事件与 21 私聊

本地分支 `feature/round2-02` 从 `0cfd950` 开始。代码依次为 `8d8a495`、`ce9ab22`、`018a407`。请和 04 的定时页面、03 的工具桥和回执一同整合。以下为隔离合成验证，无真实账号、真实模型、外部插件、部署或迁移。

### 04 调用合同

账号页面用同源会话和 CSRF 调用 [POST /api/v1/b2/timed-work](../server/src/core/timed-work.ts)。请求字段为 `openedAt`（本次页面的服务器开页毫秒）、`zone`（命名时区）、可选 `desktopRole` 和 `lastHabitActivity`（按同一时钟换算）。页面可在分钟变化、恢复及新业务确认后合并查询。该请求只读，不领取任务、不取模型密钥、不返回正文，也不启动工作器。

返回 `{now,day,minute,tasks}`。每项含 `role`、`day`、`kind`，习惯项另含 `habitAt`。同一角色有多个候选时，依原顺序合并习惯、感知和空闲。页面保留当前页面信号、未持久化编辑和对象一致性检查。实际领取、派发、回执分别复查。

| kind | 执行条件与恢复 |
| --- | --- |
| desktop-note-plan | 跨日才能生成新计划。已有正文跨过发布分钟后可展示。已占位而无正文不自动重放。 |
| together-invite-generate | 核对已选情侣、已接受状态、当日邀请和 17:00 边界。时钟回拨或跨日时放弃过期请求。两种定时场景保留原 `timed:{role,day,zone}`。仅同页明确收到派发前 `timed_event_busy` 可延后再试。 |
| habit-wake-up | 检查空闲间隔、已保存队列、真实打卡和已尝试的批次签名。独立请求携带 `timed:{role,day,zone,habitAt,openedAt}`，无需额外感知授权。合并感知时复核感知权限，并在同一事务领取习惯和观察事件。 |
| sense、idle | 感知只检查本页开启后收到且未处理的观察，重报按原始设备时间和事件摘要防重。空闲只看最新时点，列表、独立联系与合并感知共用 `idleSlot`。账号领取记录过滤占用、未知结果和跳过冷却。 |
| schedule、diary | 跨本地日期和 20:00 时检查历史、开关、已有内容和领取资格。同页确认的新消息、通话和新授权仍由网页提供来源，服务端按原日程凭据和真实历史复核。明确失败按原规则冷却，未知结果不自动重发。 |

### 逐项复核

| 范围 | 已验证的行为和限制 |
| --- | --- |
| 应用事件 | [变化索引](../server/src/business/role-changes.ts)按提交序号识别日历、花园、阅读、日程、日记、动态、购物、外卖、署名便签和共听。只传已授权名称，不增加唤醒。导入不触发，回复保存才消费，进行中的新变化保留。[变化测试](../server/tests/role-app-changes.test.mjs)涵盖角色隔离、重启及撤权。无恢复日志的兼容库沿用网页提示。 |
| 时间与日程 | [只读时钟](../server/src/core/daily-input.ts)在关页后仅保留时区时段。读取时映射已有日程，缺失、过期或无效时不补造活动。[生活时段](../server/tests/role-life.test.mjs)和[到期列表](../server/tests/account-timed-work.test.mjs)检查夏令时、跨日、旧值、冷却及零业务写入。 |
| 事件管理 | [来源复核](../server/src/core/agent-runtime.ts)绑定账号仓库、角色、时区和已保存来源，派发占位与提交证明分离。[定时场景](../server/tests/timed-app-events.test.mjs)核对跨页丢响应、权限和时钟变化。 |
| 运行 | [账号名额](../server/src/core/account-jobs.ts)保留同角色互斥、聊天抢占和等待时让出模型名额。[两页生命周期](../server/tests/agent-page-lifetime.test.mjs)与[真实浏览器断连](../server/tests/agent-last-page.test.mjs)中，隐藏仍可执行。单次路径在决策中关页时累计 1 次模型、0 次插件，插件中关页时累计 1 次模型、1 次插件。检测到最后关页、释放迟到响应、重开后均无新增。已有上游请求仍可能执行或计费。 |
| 状态 | [角色状态](../server/src/core/role-state.ts)按已存活动、照料、目标、日历和可领取日期重建，未来照料记录不计入进度。普通无日期工具聊天可跨日。撤权版本优先复用恢复日志，兼容库只在实际撤权成功的同一事务更新一条摘要。失败、重复撤权和读取不写入，见[恢复测试](../server/tests/role-state-recovery.test.mjs)。 |
| 上下文 | 已授权应用变化仅辅助选择，保留拒绝、原文、工具授权和预算。见[语言](../server/tests/core-language.test.mjs)、[预算](../server/tests/role-context-budget.test.mjs)及[授权预读](../server/tests/app-snapshot.test.mjs)。 |
| 决策 | [21 私聊](../server/src/core/private-chat.ts)合并菜单和商品筛选、待交付动作与重复导入。普通私聊、空闲和感知按每次尝试至多一次语言请求复核。三种协议的部分失败、拒绝、预算用尽不追加决策。旧协议对照、用户新尝试、独立日程、语音和生图另计。 |
| 调度 | [工作流](../server/src/core/private-workflow.ts)记录有序写入组、参数摘要和经核验的前序状态。[工具报告](../server/src/core/workflow-tool.ts)在后一步抛错时保留已核实数量和 `interrupted`。撤权、取消和超时仍向上传递。[私聊重启](../server/tests/role-chat-recovery.test.mjs)及[延迟日程](../server/tests/role-delay.test.mjs)检查跨页抢占、条件失效与丢响应。恢复需要新授权请求选中原步骤且事实匹配，不会自行补发。临时播放队列、未送达卡片和未知外部结果不能作为跨重启成功证明。 |

### 命令和结果

Node `24.13.0`、npm `11.20.0`、Playwright `1.58.2`、Chromium `1208`（`145.0.7632.6`）。下列命令在新工作树执行，临时目录指向树内隔离目录，浏览器每例使用新上下文。测试组有重叠，不能相加。

```powershell
npm ci --offline --no-audit --no-fund
npm --prefix server ci --offline --no-audit --no-fund
npm --prefix server run build
$all02 = 'account-timed-work timed-app-events role-event-continuity role-life account-idle-window account-jobs role-delay daily-dispatch account-daily agent-runtime agent-slot agent-last-page agent-page-lifetime timed-page-retry web-resume agent-contact-flow role-chat-recovery role-effect-replay private-workflow role-state-recovery role-app-changes agent-orchestration agent-resources role-context-budget tool-turns sense-chat sense-device sense-memory outreach-single outreach-workflow core-language native-protocol app-tool-policy app-tool-audit app-snapshot workflow-reads business-recovery background time-awareness-tool agent-call private-action-map round-trace direct-app-turn account-package-policy'.Split(' ')
$clock02 = 'agent-last-page account-timed-work agent-page-lifetime timed-app-events role-life role-event-continuity'.Split(' ')
$joint02 = 'timed-app-events account-idle-window timed-page-retry web-arrivals agent-last-page role-chat-recovery role-tool-receipt plugin-agent account-timed-work agent-page-lifetime'.Split(' ')
function Invoke-SnowRoleChecks($files) {
  $paths = $files | ForEach-Object { "server/tests/$_.test.mjs" }
  node --test --test-reporter=spec --test-concurrency=2 $paths
}
Invoke-SnowRoleChecks $all02
Invoke-SnowRoleChecks $clock02
$changed = git diff 0cfd950 --name-only -- server/tests
node node_modules/eslint/bin/eslint.js $changed
git diff --check 0cfd950
```

- 红测退出 1。原留言和邀请在丢响应后各派发两次，独立习惯无凭据返回 200，空闲请求不接受开页时间。另复现已领取任务仍在列表、旧权限字符串引发 500、时间回拨仍允许邀请、撤权重授重启后续步、前步未知仍能发出日历写入和中断计数丢失。对应复测均通过。
- 两份离线安装、构建、已改测试文件 ESLint 和差异检查退出 0。首次沙箱缓存缺包、嵌套临时目录错误、构建包装进程挂起中断和 Chromium 管道错误均单独处理。初次时钟组 69/71，两个浏览器未能启动。使用本机缓存和独立临时目录后 96/96。并行接线时 TypeScript 曾因缺少变化字段退出 2，接线后重建通过。
- `8d8a495` 的 44 文件定向组 549/549。旧值与单次关页修复 `ce9ab22` 的时钟组 34/34。邀请边界修复 `018a407` 的时钟组 35/35。均退出 0，零跳过、零取消。
- 在 02 树内独立副本，叠加 03 `e4432cc` 的服务端与回执测试、04 的页面及定时测试，另行构建后运行 `Invoke-SnowRoleChecks $joint02`。首次 278/280 退出 1，跨 17 小时的邀请在页面保存完成前超时。换入 04 等待真实保存完成的版本，283/283 退出 0。该次副本的 02 代码为 `ce9ab22`，04 页面含 `352e4e3` 的定时逻辑和当时未提交的历史翻页改动，HTML 文件 SHA-256 为 `2cf741ac89687fddae21fcadfe0a229e8612fb0f2c6329a0b89d3affa8d3a390`。另用同一副本运行下列跨页任务，16/16，退出 0。均为合成联验，最终整合提交仍需独立验收。

```powershell
node --test --test-concurrency=2 --test-reporter=spec --test-name-pattern='same-day|same day|across tabs|newly|opening|fresh|midnight|20:00|scheduled account|overlapping scheduled|One account pass|automatic Sense polls|Visible account checks|Account idle replies|ignores pending replies|Unpaired sense' server/tests/account-daily.test.mjs server/tests/sense-browser.test.mjs
```

相对 `0cfd950`，20 个生产文件增加 498 行、删除 139 行，私聊入口净减 9 行，生产合计净增 359 行。仍未验证真机冻结、强杀、独立 OB、真实服务及最新 PR 完整 CI。未执行全量、推送、合 main 或发布。

## 1be6822 整合后的角色核心

本轮在 `feature/agent-core-02` 本地快进到 `1be6822`，私聊编排冻结在 `8e7cf6e`。`b1aaabe` 只增加共听回归。01 接入无页面时的本地生活推进并整合 21 的私聊单次语言决策，03 负责工具效果证明和记忆，04 负责页面定时任务。以下结果限本分支和列明的合成联验。

### 提供给 01 的纯读取接口

[daily-input.ts](../server/src/core/daily-input.ts) 的 `roleLifeAt({day,text}, zone, now)` 接收已保存日程、有效命名时区和毫秒时刻，返回 `{day,slot,activity}`。例如柏林 2032 年 3 月 28 日 03:00 UTC 使用 `05:00` 的原文。缺日程、格式错误、跨日均返回 `undefined`。`activeSchedule` 共用该函数，调用方缓存的昨日日期不能延长活动。函数不访问数据库、不写状态、不调用模型或外部服务。[时段测试](../server/tests/role-life.test.mjs) 包括夏令时和跨日。无页面定时接线由 01 在整合分支验证。

### 从入口到回执

| 职责 | 当前调用与本轮证据 |
| --- | --- |
| 事件 | [roleEvents](../server/src/core/agent-runtime.ts) 按账号仓库绑定已保存的私聊消息、日程凭据、空闲、感知及习惯来源。托管沿用 managed。普通应用变化仅在现有对话中筛选已授权工具，不增付费请求。见 [事件连续性](../server/tests/role-event-continuity.test.mjs) 与 [应用变化](../server/tests/role-app-changes.test.mjs)。 |
| 运行 | [账号任务](../server/src/core/account-jobs.ts) 复用 AgentGate、模型名额让渡和主动请求占用。私聊、日程及主动行为通过 eligible 复核中止、配置、来源和需要的本地日期。[单名额测试](../server/tests/agent-slot.test.mjs) 与 [关页测试](../server/tests/agent-last-page.test.mjs) 覆盖排队、抢占和迟到响应。 |
| 状态 | [roleState 与 chatTasks](../server/src/core/role-state.ts) 依据当前角色、授权、当日活动、日历、情侣空间、照料日志、日程及日记可领取日期恢复。只读已保存事实，私聊不借用主动开关。缺时区的兼容请求保留原工具校验，不能推断时段。[双库恢复](../server/tests/role-state-recovery.test.mjs) 验证未落盘的拟议任务不会计入目标。 |
| 上下文 | [私聊](../server/src/core/private-chat.ts) 在取得角色名额后读取当前状态，按原开关、拒绝和预算选择资料。[主动联系](../server/src/core/account-jobs.ts) 与 [感知](../server/src/core/sense-decision.ts) 共用 outreachContext。语言、原文和预算见 [core-language](../server/tests/core-language.test.mjs) 与 [role-context-budget](../server/tests/role-context-budget.test.mjs)。 |
| 记忆 | 继续使用原 MemoryService、私聊来源绑定、写入与更正授权、感知记忆条件。习惯合并、日程、普通应用变化不增加记忆权限。见 [记忆场景](../server/tests/memory-scene-access.test.mjs) 与 [感知记忆](../server/tests/sense-memory.test.mjs)。未验收 03 的独立记忆内部实现。 |
| 决策 | [decideOutreach](../server/src/core/sense-tool.ts) 统一主动行为的模型快照、原有超时、发送前复核和有界工具续轮，沿用各场景原提示和选择合同。私聊按原合同判断回复可见性和媒体。未添加裁判模型。 |
| 调度 | [accountDaily](../server/src/core/account-daily.ts) 继续绑定日期、来源、领取令牌和业务事实。[账号接口](../server/src/core/accounts.ts) 在返回到期任务前排除已保存、已撤权和所有时区均不可能的日期，领取时依实际时区精确复查。[延迟测试](../server/tests/role-delay.test.mjs) 在 599999 和 600000 毫秒边界、重启、两页抢占、过期和未知结果下核实原有次数限制。 |
| 工具 | [仓库](../server/src/business/profile-repository.ts) 和 [插件](../server/src/core/plugin-agent.ts) 复用 operations 记录同一来源已派发的动作。[插件测试](../server/tests/role-effect-replay.test.mjs) 验证跨页和重启后未知外部效果只派发一次，另一账号及只读插件不受影响。[私聊恢复](../server/tests/role-chat-recovery.test.mjs) 验证日历提交后重开只继续日程、伪回执中止、共听、主题和撤权。 |

### 01 与 21 整合时必须保留的挂接点

位置以 [private-chat.ts](../server/src/core/private-chat.ts) 的 `8e7cf6e` 为准。改变语言决策次数时，以下检查仍在对应业务边界执行，不依赖另一次模型调用。

| 时机 | 必留行为 | 定向回归 |
| --- | --- | --- |
| 请求进入，约 534、645、704 行 | roleEvents.daily、chat、eligible 校验任务、账号角色、持久来源及配置快照。计费字段不能代替来源。 | daily-dispatch、chat-context、role-event-continuity |
| 角色排队后，约 910 行 | acquireChatRole、toolTurn.beforeRound、validateMemory 逐项复核，使用绑定的账号仓库、角色、turnId、时区和授权工具创建 chatTasks。 | agent-slot、agent-runtime、role-chat-recovery |
| 发现和实际调用，约 1026、1090、1184 行 | work.available 与 canOffer 保留仍合法的读取，turnLocks 使用实际 action 拒绝第二次同组写入。每次执行前复核当前工具授权。 | account-package-policy、role-chat-recovery 的共听与重开用例 |
| 发出前，约 739、750、876、1121 行 | 模型 beforeSend、validateMemory 都检查 work.verify。写出 tool_request 之前同步 work.dispatch，插件在 invoke 前原子 claim。已取消或断连不得开始新的模型或外部调用。 | role-effect-replay、agent-last-page、agent-page-lifetime |
| 结果与结束，约 329、332、1261、1286、1313 行 | 日程子任务通过 waitForDaily 让出父名额。按 callId 关联工具桥已核验的业务回执并调用 work.receipt，随后重读当前状态。保留 visibleReply、消息撤回、媒体可见性和最终提交前的授权、来源、记忆复核。 | role-chat-recovery、role-tool-receipt、daily-flow、private-action-map |

### 派发、恢复和未知效果的界限

- 同一账号业务库内，以角色和已保存用户消息对应的 turnId 摘要绑定一次对话。普通写操作按已有互斥组防重，赠送、笔记、花园和共听各有自己的额度。无组的写工具按工具名，论坛按动作和目标摘要。新 attemptId、换页、重启不获得新写额度。不同角色、账号或新用户轮次独立。插件非只读调用同轮最多一次。纯读取、待随回复送达的附件和独立日程租约保留原规则。
- `operations` 标记只证明已保留派发机会。提交成功仍需真实业务记录，未收到回执、断连、超时或只返回 `unavailable` 均不会自动重发。普通工具不持久化另一份成功或失败状态，不保存参数、令牌或内容。已知未执行也不退回同轮额度。只有后续获授权请求可以继续未完成的其他步骤。日程另用原有 saved、failed、unknown 协议，只有已知失败依原冷却期与次数重试。
- 共听只剩一首时，网页原 `applySharedMusic` 对 next 返回 unavailable。当轮和重开后仍可 list，第二次切歌写入被拦截。使用隔离脚本环境、合成队列和模拟播放器，未连接音乐服务。
- 主题更新要求 03 工具桥发出 pageReceipt、提交验证通过、设置修订恰好前进一次且除背景外的设置保持不变。未核实、缺少提交、混合写入、额外写入、撤权或撤权再授权均中止。情侣问答及花园动作可推进对应空间，收藏消息的独立回执不能掩盖空间变化。需和 03 的 `0cf17a8` 或后继兼容版本一同整合。
- 最后一页关闭的 Chromium 回环测试在发现阶段记录 1 次模型、0 次插件，在插件执行阶段记录 2 次模型、1 次插件。释放迟到结果并重开后计数不变。双页生命周期模拟覆盖 13 条路径。只证明客户端和服务端感知关闭后的行为，无法保证已发出的上游请求停止执行或计费。未测真机冻结、强杀、网络分区和真实第三方服务。

### 本轮复核与交付

按 code-simplifier 和 ponytail-review 复核两组问题。

| 检查 | 保留或调整 |
| --- | --- |
| 目标达成程度 | 有角色来源、授权、跨步骤恢复和关页证据。01 与 21 整合后的私聊、纯本地推进、完整 PR CI 和真机仍待验证。 |
| 过度防御 | 在实际发送、回执及结束前复核，未增加轮询或模型。设置摘要只为主题写入计算。 |
| 补丁风险 | 复用角色仓库、operations、daily_runs 和原有授权。未增加状态表或迁移。 |
| 重复和抽象 | 共用主动决策、角色状态和已有互斥组。日程租约与普通写入的失败恢复不同，保持各自语义。 |
| 拆分程度 | 私聊的可见回复和工具回执已独立处理，generate 仍较长，冻结给 21 后续整合。 |
| 可删 | 去掉主动模型参数和发送检查的重复实现，去掉私聊主函数对非应用回执的遍历。 |
| 可合并 | 活动、照料目标和可领取日期共用同一已存事实视图。 |
| 可简化 | 发现与执行复用同一组互斥规则，混合工具保留可用读操作。 |
| 必须拆开 | 模型选择、派发占位、已核验业务提交、超时或未知结果分别处理。 |
| 不动 | 授权、前台确认、缓存、手动入口、原文、模型预算、超时、访问地址、用户设置和存档。 |

`git diff --numstat 1be6822..b1aaabe -- server/src server/tests` 中生产 12 文件增加 334 行、删除 194 行，新增合成测试 4 文件增加 457 行。沿用下文 TypeScript AST 计数口径，generate 行数 828 → 815、分支分数 944 → 924。private-chat.ts 行数 1334 → 1345、分支分数 1126 → 1127。改动生产文件合计分数 1866 → 1941，包含新增角色状态和恢复逻辑，整体仍增加。

按提交顺序为 `a48a453` 纯活动读取、`8b4180c` 插件防重、`1e54340` 共同资格与主动决策、`627041b` 跨应用私聊状态、`06936ab` 到期复核、`dcfc6eb` 普通工具派发、`86df69b` 可见回复与执行回执、`8e7cf6e` 主题与共听续轮、`b1aaabe` 单曲回归。整合保留 03 的工具桥事务证明，按反向依赖顺序回退代码，保留现有数据库和派发记录。

### 合成验证记录

- 首次核对 6 个文件 23 项通过。修复前的复现命令因断言失败退出 1。已复现跨日沿用昨日活动、未知插件动作同来源执行 3 次、重开重复创建日历、丢失回执重发、活动变化后继续执行、已撤权及已保存任务仍被列入重试、跨页赠送未互斥、已提交主题被中止、缺提交未中止、切歌后无法读取播放列表，以及收藏回执掩盖空间变更。修复后相关用例通过，未修改原有断言或超时。
- Node 24.13.0、npm 11.20.0、Playwright 1.58.2、Chromium 1208。复用此工作树按下文双锁离线 ci 安装的依赖，锁未变。限定新建合成库、临时目录、模拟提供商及新浏览器上下文。build、lint 和 diff 检查退出 0。
- 最终分组分别通过 723 项、232 项、134 项，均退出 0，无跳过、取消或失败。各组不与前序及跨线测试相加。
- 单独在内存中通过 Node registerHooks 读取 `git show 0cf17a8:server/src/business/role-tool-receipt.ts` 与同提交的 `server/src/core/browser-tool-bridge.ts`，以本地 TypeScript 转译后替换这两个测试模块。运行本分支 role-chat-recovery 及该提交 role-tool-receipt 共 104 项通过，退出 0。没有变更其他分支或工作树。该组验证工具桥、仓库与私聊的联动，未覆盖 03 完整网页入口。
- 下列 PowerShell 调用使用下文 Invoke-AgentTests 函数及同一隔离临时目录。全量 PR CI 未运行。没有推送、合并到 main、部署、迁移或本人数据操作，首开风险仍以 [总体验收](AGENT_ACCEPTANCE.md) 为准。

```powershell
node $npm --prefix server run build
node $npm run lint
Invoke-AgentTests 'account-daily account-jobs account-package-policy agent-budget agent-contact-flow agent-last-page agent-orchestration agent-page-lifetime agent-resources agent-runtime agent-slot agent-wake-actions app-tool-policy chat-context contact-receipt core-language daily-dispatch daily-flow daily-tools joint-context mcp-package memory-account-recall memory-scene-access outreach-apps plugin-agent private-action-map private-note-boundaries private-wait role-app-changes role-chat-recovery role-context-budget role-delay role-effect-replay role-event-continuity role-life role-state-recovery role-tool-receipt sdk-app-contract sense-chat sense-memory tool-turns web-resume'
Invoke-AgentTests 'account-tool-boundaries app-tool-guard app-tool-executor music-chat-tools token-bill image voice memory-organize-disconnect wake-agent wake-reliability character-wake'
node --test --test-reporter=spec --test-name-pattern="^PRIVATE social|^SQLite character life|^E2.4 authorized garden|^PRIVATE instant signed note in open chat|^PRIVATE choose a voice reply|^PRIVATE choose an image reply|^PRIVATE gateway capability question|All authorized apps|cancels a pending synthetic handler|private model disconnect|bridge terminates pending work|bridge resolves out-of-order|^B2d rejects old structured|^F303 P2 (invalid receipt|persisted effects)|^B1a invalid receipt|resource (competition|queued abort)|^F308 calendar receipt|^PRIVATE (home|spending refusal|social a user draft)|^PRIVATE ordinary memory continuation|^F304E2 protected (refresh|publish|reply) (no-final|nested-limit|model-limit)$|^F305F ordinary chat|^F304C bridge (models|tokens|result|queue)$" server/tests/browser-tool-bridge.test.mjs
git diff --check 1be6822..HEAD
```

## 历史记录（94c2b42 基线）

工作树 `snow-02`，本地分支 `feature/agent-core-02`。与 `94c2b42` 比较，最后一个生产提交为 `76c2775`。本文只记录这一分支的合成证据。全局验收仍见 [差距清单](AGENT_ACCEPTANCE.md)。

## 账号版的八项职责

| 职责 | 运行路径 | 证据与边界 |
| --- | --- | --- |
| Event Manager | [roleEvents](../server/src/core/agent-runtime.ts) 按账号仓库读取私聊来源、空闲、Android 感知、习惯、日程、应用变化和独立托管触发。感知可合并到期空闲和习惯，托管保留习惯、事件、空闲的选择顺序。 | [事件连续性](../server/tests/role-event-continuity.test.mjs) 和 [应用变化](../server/tests/role-app-changes.test.mjs) 验证跨日、撤权再授权、去重、失败保存和换绑定。日历、花园、阅读变化只在有效私聊中提供已授权提示，不能唤起额外付费请求。 |
| Agent Runtime | [网关](../server/src/core/account-gateway.ts) 先鉴别账号再进入该账号的 Fastify 实例。[AgentGate](../server/src/core/agent-resources.ts) 按角色互斥。[acquireChatRole](../server/src/core/account-jobs.ts) 在等待角色时让出模型名额。 | [资源交接](../server/tests/agent-slot.test.mjs) 验证一个名额下的子日程、父总结、后续私聊顺序及撤销。主动请求已发送后被私聊取代，仍保留原防重记录。未增加名额或延长等待。 |
| State Manager | [roleState](../server/src/core/role-state.ts) 依据 [ProfileRepository](../server/src/business/profile-repository.ts) 的授权、日程、日历修订、花园照料历史和可领取任务重建本轮视图。 | [重开两个 SQLite 库](../server/tests/role-state-recovery.test.mjs) 验证活动切换、实际保存先于结算、未知结果、花园目标和照料时窗。只使用已有目标，缺日程时不提供活动。 |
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
