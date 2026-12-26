# 角色架构验收与代码审查

## 账号发布支线复审

比较 main `1407aed`、账号发布支线 `c461693` 与整合树 `4aa1393`，覆盖后续修复。发布前核对账号站运行程序为 `ui9-2647fde861e6`。两条支线各有独立改动，审查同时核对线上功能和主线用例。

| 范围 | 复现与复核 |
| --- | --- |
| 任务受理与恢复 | 打开账号失败或会话失效时释放尚未移交的名额。旧页失去领取权后停止自动写入。同 ID 的替代任务不受影响。覆盖离页、刷新、跨页、重开、取消、重置和保存确认。 |
| 私聊与费用 | 账号版 52 轮样例曾仅保留 20 轮或 6 轮。修复后两种旧配置均保留 52 轮，模拟模型调用一次。超出轮数或代理令牌上限时不派发。独立版仍有窗口预算。覆盖三协议、快照、工具权限和回执。 |
| 网页与业务 | 补回参数滑杆保存、输入提示、消息入场和语音顺序。账号页保留旧配置。用新上下文检查首次登录、只读操作和刷新无业务写入。检查存档读回、转账去重、论坛和媒体恢复。五项已删除的客户端包装未发现仓内使用方，仓外兼容性未知。 |
| 记忆 | 酒吧中文生日与纪念日查询曾把旁及同名人物的材料计入冲突，漏选正确记忆。先核对人物关系再判断唯一性，保留多日期冲突、撤权、隐私和预算限制。 |
| Android | 缺少小睡标记时核对实睡加清醒与时间跨度。9 小时内实睡 540 分钟又清醒 35 分钟的冲突样例不再推断为主睡眠。只跑合成 JVM 测试。 |

使用 Node 24.13.0、npm 11.20.0、Playwright 1.58.2 和 Chromium 145.0.7632.6 r1208。沙箱首次构建停滞，结束后在隔离目录用 `npm --prefix server run build` 重建退出 0。`npm run lint`、`git diff --check` 退出 0。以下各组在整合树使用 `node --test --test-concurrency=2`，组间有重叠，均无跳过。

- 语言、协议、记忆、回执、日志与存储等 17 个文件，701/701，退出 0。
- 账号、任务、页面与场景等 29 个文件，390/405，退出 1。15 项均在 `scene-continuity.test.mjs`。
- 修复后复跑上述失败文件及相关记忆、权限、历史、领取与准入测试，11 个文件，447/447，退出 0。
- 单列 Android，Corretto 17.0.21.1、android-json 0.0.20131108.vaadin1，`android/test.ps1` 7 组退出 0，含 76 项记录和 21 项生命周期检查。

本轮未跑本地全量，未使用真实模型、真机或本人存档。性能目标与体积目标仍未全面达到。GitHub PR 完整 CI、发布及线上验证单独记录，不以本地结果替代。

## 原地删减复验

`7bf686f..3995611` 沿用下节生产范围。23 个文件增加 117 行、删除 208 行，净减 6,185 字节。程序逻辑净减 24 行，样式 13 行，旧文案及重复词条 54 行。没有新增模块、调整测试或改动依赖。

删除世界书注入层、过期分页判断、记忆导入的重复集合和五个已由页面事务替代的客户端写入包装。服务端路由保留。仓外脚本如直接使用 `saveUser`、`saveCall`、`saveMoment`、`saveForum` 或 `saveInteraction`，兼容性未验证。259 组模拟保存的命令和冲突结果一致，五种窗口宽度下 650 组标准计算样式一致。

使用下节相同工具版本。构建、lint、未用声明检查和差异检查退出 0。定向组按改动阶段分别为协议与私聊 705/705、记忆 214/214、工具与导入 934/934、网页 140/140、最终保存与恢复 157/157。均退出 0，零跳过，组间有重叠。未跑全量、PR CI、真机或真实模型，未部署。

## 架构精简专项

2026-12-26，`feature/architecture-01` 从 `c0e4fa3` 到 `4253e85`。只记录精简和定向验证，整体审查另行安排。

- 旧档导入共用角色映射和 ID 生成逻辑。重复来源仍隔离，角色 ID 沿用旧算法。六类写入共用[防重回执](../server/src/business/operation.ts)，五处只读事务共用快照处理。权限检查和事务边界留在各业务入口。
- 文字、语音、生图设置共用页面和保存流程。B1、B2 共用[探测响应](../server/src/b1/probe.ts)。私聊和主动联系复用工具参数校验，实时复核授权时只取工具名。记忆操作复用请求定义和候选检查。移除无调用的包装、预留接口和多余样式。
- 按 `小手机.html ai frontend storage server/src snow-phone-music.cjs` 统计，66 个生产文件 +1,117/−1,351，后端净减 143 行，网页净减 91 行。Git 文件总量从 3,839,912 降至 3,813,340 字节。新增与删除的非空行分别为 1,093 和 1,348。差异中超过 240 字符的行由 17 降至 8。4 个测试文件 +13/−4。Android、依赖和锁文件未改。相对架构起点 `1407aed` 生产仍净增 6,244 行，Android 另增 200 行。

**回归记录**　Node 24.13.0、npm 11.20.0、Playwright 1.58.2、Chromium 145.0.7632.6 r1208。只用隔离合成账号、无头浏览器和本地提供方。各组有重叠。

| 检查 | 结果 | 退出码 |
| --- | --- | --- |
| 日程权限夹具补齐真实保存收尾函数 | 22/24 → 24/24 | 1 → 0 |
| 音乐分享模拟重新联网，补齐测试页的账号信号 | 0/1 → 1/1 | 1 → 0 |
| 可读记忆省略空的 `unavailableReason`，保留不可读原因和原断言 | 分线 250/251 → 251/251 | 1 → 0 |
| 账号和业务切换，业务与后台任务，网页联验 | 113/113、321/321、97/97 | 0 |
| 合入三线后的 45 文件定向组 | 1,193/1,193，零跳过 | 0 |
| 最终撤权、便笺、离页续办、转账丢回执和音乐分享复验 | 10/10，零跳过 | 0 |

`npm --prefix server run build`、`npm run lint`、`tsc -p server/tsconfig.json --noEmit --noUnusedLocals --noUnusedParameters` 和 `git diff --check` 最终均退出 0。沙箱内首次 lint 卡住后结束，单独复跑发现测试脚本使用了未声明的 `window`，改用 `globalThis` 后通过。额外静态检查的未用声明由 6 处降至 0。

<details>
<summary>整合定向组复跑方式</summary>

将 `SNOW_PHONE_OB_SERVER` 和 `SNOW_PHONE_OB_PYTHON` 指向[独立 OB 测试安装](MEMORY.md)，在仓库根目录执行。

```powershell
npm --prefix server run build
$cases = @(
  'account-browser','account-daily','account-idle-window','account-task-sessions','agent-contact-flow',
  'agent-last-page','account-runtime-log','runtime-log','b1','b2',
  'native-protocol','tool-turns','round-trace','core-language','sdk-app-contract',
  'prompt-compact','private-workflow','workflow-reads','private-note-boundaries','outreach-workflow',
  'account-tool-boundaries','app-tool-policy','app-tool-executor','app-snapshot','mcp-package',
  'role-tool-receipt','role-app-changes','web-tool-receipts','task-inbox','task-gateway-chat',
  'business-apps','business-authority','business-conversation','business-library','business-life',
  'business-migration','business-profiles','business-recovery','business-social','memory-management',
  'recall-budget','memory-account-recall','memory-privacy','music-workflow-invite'
)
$files = $cases | ForEach-Object { "server/tests/$_.test.mjs" }
node --test --test-concurrency=2 $files server/tests/memory-service.mjs
```

</details>

未重跑本地全量。分线有两项 Linux 专属测试跳过。最新 PR CI、真机、真实模型、性能及本人体验未验证。未推送、合并 main 或部署。

## 第四轮本地优化与五问复审

01 在 `feature/architecture-01` 从 `5162c17` 整合到 `6521f8c`。本页下方有[数据库计数和跨点复现](#连接内语句复用与跨整点来电)。本轮只改本地功能分支。合成服务和无头浏览器覆盖了实际产品入口，未使用真实模型或本人站点。

### 先优化后复审

- 01 的 `6bd3cf3` 复用 SQLite 语句，合并可选表恢复和导入分支，共用浏览器指标采集。设备会话、角色授权和恢复水位仍逐次查询。账号任务容量检查不再生成两份临时数组。记忆匹配保留排序、原文和召回窗口。
- 02 的 `6859e3d` 在本地为 `da80ec3`，引入真实登记和领取后跨点组曾过 37/37。另一轮 33/34 暴露了独立故障。服务端已提交来源，页面尚在读回，定时任务提前派发，结果在 commitAppToolFields 遇到 tool_state_conflict，已领取的来电无法重发。确定性交错测试 0/1 退出 1，实测保存期间派发 1 次，预期 0 次。修复 `167479f` 在本地为 `4a12ac3`。[页面](../小手机.html)的三个保存出口统一调用 finishPageSave。等待期间只保留会话信号，保存结束后由在线有效页重新查询，不复用旧任务、授权或结果。原冲突保护仍生效。分线原例 1/1、定向 46/46 退出 0。
- 02 的 `34cce58` 在本地为 `6e19085`。[工作流](../server/src/core/workflow-tool.ts)只共用静态结构，逐轮复制后填入授权。分页读取由 [TurnReads](../server/src/core/workflow-reads.ts) 统一核对连续性、状态和总数。原始回执仍带游标，外部工具和写操作不预执行。
- 03 的 `5db7248` 在本地为 `6521f8c`。[记忆候选](../server/src/memory/jobs.ts)按角色批查，八条候选的锁查询由八次降至一次。原文摘要、当前空间和权限在发放引用时核对，[写入](../server/src/memory/role-tools.ts)前仍检查当前记录、来源、锁和授权。感知记录按时间倒序读取，同一原因先取最新事件再检查冷却，保留八项上限。新增复现两项预期失败，修后 3/3。分线定向 1,108/1,108、工具桥 1,455/1,455，本地 OB 9 通过、2 项 Linux 专属跳过。
- 04 的 `40821fb` 与 `a6e7cf5` 合成 `710e381`。[归档](../server/src/business/account-history.ts)每页按角色批量查引用。100 条带引用记录的读取由 103 次降至 4 次，撤回后重读仍会隐藏。通知只渲染当前时间段，样例由八次降到三次。新增复现 0/2，修后 2/2。分线定向 128/128、82/82、4/4。分线曾因沙箱临时路径异常中断，04 原组合中 643 项环境失败没有整组重跑。保留原测试断言，分线覆盖有重叠，不能累计。

**性能边界**　04 对 5,085 条合成消息使用 `node node_modules/round04.mjs 7 --scroll --archive-phases` 每版七轮交替，原终点保留至 1,000 条。撤回了收益不稳定的数组前插。独立树最终刷新首翻中位数 41.9 → 36.0 ms，P95 44.4 → 46.3 ms，首开列表中位数 250.4 → 257.7 ms，刷新后聊天堆 5.78 → 5.78 MiB。P95 是七轮中的最慢样本。不能认定整合版网页普遍提速 20%。

### 整合版定向复验

`6e19085` 的归档、历史、网页到达、工作流、语言和接口交叉组 571/571。最终 `6521f8c` 使用 Node 24.13.0、npm 11.20.0、Playwright 1.58.2、Chromium 145.0.7632.6 r1208，运行 `npm --prefix server run build`、`npm run lint`、`git diff --check 5162c17 HEAD` 均退出 0。TypeScript 由 tsc 检查。最终定向组 989/989，退出 0，无跳过。两组覆盖重叠。仓库根目录在 PowerShell 执行以下命令，使用独立临时目录。

```powershell
$cases = @(
  'agent-contact-flow','account-idle-window','account-timed-work','account-jobs','wake-reliability',
  'agent-page-lifetime','agent-last-page','task-gateway-chat','account-task-sessions','account-runtime-log',
  'runtime-log','business-life','business-recovery','role-app-changes','archive-reads-04',
  'archived-chat-browser','web-arrivals','workflow-reads','app-snapshot','private-workflow',
  'outreach-workflow','sdk-app-contract','core-language','tool-turns','prompt-compact',
  'round-trace','recall-batch-03','memory-account-recall','memory-catalog','memory-privacy',
  'memory-management','midterm-match','midterm-private-chat','midterm-drink-evidence','sense-device',
  'sense-memory','sense-browser','sense-chat'
)
$files = $cases | ForEach-Object { "server/tests/$_.test.mjs" }
node --test --test-concurrency=2 $files
```

### 工程五问

**本轮本地改动 8.8/10，通过本地代码复审。** 从 `1407aed` 到 `6521f8c` 的 251 个差异文件做范围扫描，另扫描其中 222 个 JS、CJS、MJS、TS 文件的重复函数体。仅对本次 `5162c17` 到 `6521f8c` 的 27 个代码、测试和测量文件及相关调用链评分。根目录没有 docs/PRODUCT_PREMISE.md，需求按用户说明、项目移交和既有产品入口核对。未给整仓、Android 或线上性能打分。

| 问题 | 得分 | 证据与扣分 |
| --- | ---: | --- |
| 目标 | 1.7 | 注册登录、跨点保存、响铃、拒接、重开和撤权均经过本地入口。真实锁屏及端到端提速缺少证据。 |
| 重复与边界 | 1.9 | 恢复表顺序、导入分区和分页判定已集中。保留活跃授权检查。其他业务仓库仍独立表达工具总开关条件。 |
| 可读性 | 1.7 | 日志错误优先级和保存后续办状态显式可查。部分浏览器测试仍依赖 HTML 函数片段定位。 |
| 职责 | 1.6 | 归档、记忆和分页分别在原模块处理。保存与调度仍跨网页入口内多个位置，新增保存出口要同步遵循 finishPageSave。 |
| 依赖与解耦 | 1.9 | 无新增依赖。模拟来电复用真实领取，写入前复核。生活分区查询与存储表布局仍耦合。 |

同口径生产代码 17 文件 +267/−163，净增 104 行。测试 6 文件 +253/−12，净增 241 行。测量脚本 4 文件 +33/−33。第三方和 Android 无变化。生产差异中最长删除行 206 字符，最长新增行 135 字符。预编译语句和会话延后处理增加了代码，本轮未实现总量缩减。

**交付边界**　先行检查发现的跨点故障已用强制交错回归核对。若保存发生在请求已派发之后，仍拒绝冲突并禁止自动重放。未跑本地全量，未修改 CI 工作流，最新 PR CI、Linux 专项、真实模型、真机退出与 Lan 实际体验未验证。未合并 main、未推送或部署。

## 连接内语句复用与跨整点来电

2026-12-26，01 的本地基线为 `5162c17`，服务改动 `6bd3cf3`，跨整点用例 `da80ec3`。使用 Node 24.13.0、npm 11.20.0、Playwright 1.58.2、无头 Chromium 145.0.7632.6 r1208。仅用全新合成账号、临时库和模拟上游，未部署。

**对照**　[会话](../server/src/core/accounts.ts)、[角色授权](../server/src/business/profile-repository.ts)、[生活分区](../server/src/business/life-repository.ts)及[恢复水位](../server/src/business/recovery.ts)复用连接内的预编译语句。每次重新绑定条件、执行查询。未存储查询结果，未删除撤权、设备、来源或回执检查。恢复的八组可选表按原顺序处理。首次导入与重试共用后续分区导入逻辑。

| 合成场景 | 准备次数，前 → 后 | 其他 SQLite 操作，前 → 后 |
| --- | ---: | ---: |
| 预热后轮流读两个角色和共享视图 500 次 | 5,334 → 0 | SELECT 5,334 → 5,334 |
| 普通单次决策私聊 | 112 → 98 | 121 → 121 |
| 同一用例的主动来电 | 64 → 53 | 64 → 64 |

第一行使用内存库、空生活分区和两个角色。后两行用同一版 [agent-contact-flow](../server/tests/agent-contact-flow.test.mjs) 的 normal 单次决策场景，分别加载基线和候选的服务代码，按请求编号汇总 `SP_PERF_LOG=detail`，各 1/1 退出 0。两条路由均返回 200，数据库错误为 0，核对来电、拒接、保存和重开。只对照操作次数，不能外推整页或真实模型提速。

**跨点复现**　准备次数探针在账号浏览、工具和来电组先通过 18/18，中途一次 17/18 退出 1。单跑 6/6 和原组 18/18 未再次触发。02 固定 19:59:59 至 20:00:01 复现 0/1。计时与联网检查都触发了主动来电，测试服务原来无条件允许领取。改接实际账号注册、登录、可用性查询和 SQLite 领取，分别在过点前后保存来源。保留 9 秒超时、包数和重开后的内容检查，另查同键不可再次领取。该修正只改测试，未证明线上曾发生重复派发。

**回归**　下列组覆盖重叠，正常结束均退出 0，无跳过。沙箱最初出现临时目录 ENOENT 和构建挂起，挂起命令中断退出 1。改用隔离临时目录独立复验。一次本地计数脚本给 legacy_id 传入非 JSON，合成库拒绝插入，修正夹具后才采集对照。

- `npm --prefix server run build`、`npm run lint`、`git diff --check` 通过。三个浏览器脚本共用 [设备与指标逻辑](../scripts/browser-metrics.mjs)。`node scripts/measure-page.mjs 1`、`node scripts/measure-memory-account.mjs 1 5085 500`、`node scripts/measure-account-page.mjs 1 --scroll` 各退出 0。单轮只验测量入口。
- `node --test --test-concurrency=2` 加下列 server/tests 下的 .test.mjs 文件。中间阶段 119/119、385/385。扩展授权及恢复读取后 550/550，文件为 accounts、account-runtime-log、runtime-log、account-task-sessions、business-life、business-recovery、managed-recovery、memory-recovery、role-state-recovery、role-chat-recovery、account-legacy-history、business-profiles、business-apps、business-library、business-migration、business-social、task-continuation、task-gateway-chat、midterm-*、core-language、role-app-changes、daily-dispatch、role-tool-receipt、outreach-apps、account-tools。
- 生活视图最终调整后同命令 44/44，文件为 business-life、role-life、business-recovery、account-task-sessions、role-app-changes、daily-dispatch、runtime-log、account-runtime-log。账号浏览探针使用并行度 1，文件为 account-browser、account-tools、agent-contact-flow。
- `da80ec3` 上 `node --test --test-concurrency=1` 加 agent-contact-flow、account-timed-work、account-jobs、wake-reliability、account-idle-window 共 37/37。

## 运行日志复验

2026-12-26，`feature/architecture-01` 从 `ebf7465` 到 `a90a299`。见[日志开关和字段](../server/README.md#http-与-sqlite-运行日志)。Node 24.13.0、npm 11.20.0、Playwright 1.58.2、Chromium 145.0.7632.6 r1208。使用临时合成账号、SQLite、独立 OB 和本地模拟服务。未读取本人站点，未使用 11lab，未发布。

- 旧版 HTTP 专项 1/4，账号网关 9 次返回但没有运行日志，SQLite 旧接口对照 0/3，退出 1。首次沙箱临时目录 ENOENT 属环境失败。首版整合 5/8，定位到本地管道客户端先于服务端完成、B1 的错误状态映射及断流代码分类。测试改为等服务端完成，按 B1 原有映射构造状态，并验证原错误码与日志一致。复验 15/15。
- 第二次增加并发和计时检查时 6/8，错误码归类过宽，且请求结束后触发的独立工作会沿用旧编号。收紧请求有效期并区分已受理的离页任务。增加允许列表中的账号操作名和拒绝原因。最终专项 17/17，包含合成库触发器抛错、9 个请求与日志一一对应、SQLite 迭代中断、单次离页任务终态、跨请求复用语句和敏感字段排除。关闭日志后另行核对原生方法、HTTP 结果和无日志输出，退出 0。
- `npm --prefix server run build`、`npm run lint`、`git diff --check` 均通过。第一组为 `node --test --test-concurrency=1` 的 17 项。后两组设置 `SP_PERF_LOG=summary`，使用 `node --test --test-concurrency=2`。第二组在补充后台关联验证前通过 753/753，第三组在 `a90a299` 通过 169/169，均退出 0、零跳过，组间重叠。文件名补上 `server/tests/` 与 `.test.mjs`。

```text
runtime-log account-runtime-log timed-sqlite task-gateway-chat

accounts account-data account-reopen account-legacy-history b1
b2 core-language core-tailnet task-continuation task-response
task-response-access business-authority business-recovery business-library business-migration
business-profiles memory-exchange memory-management managed-guard managed-start
midterm-memory role-tool-receipt agent-orchestration private-workflow native-protocol
sdk-app-contract token-bill

runtime-log account-runtime-log timed-sqlite task-gateway-chat accounts
account-task-sessions agent-last-page core-tailnet core-language account-timed-work
private-workflow business-recovery b1 b2 agent-orchestration
memory-management managed-start task-response task-response-access task-continuation
account-browser agent-contact-flow
```

开启摘要执行本机 `../replay-01-r20.ps1`，退出 0。20 轮离线对话 20 次模型派发、20 次保存，工具结果和实际存档相符。提取标准错误流的结构化记录，1,576 条 HTTP 日志对应 1,576 个不同编号，包含登录前预期的 401。无意外 HTTP 错误、数据库错误、丢弃或合成敏感标记。SQLite 共 58,794 次调用，包括 20 次私聊中的 25,916 次。业务页请求 279 次，含测试脚本主动读回。统计包含准备和执行，无法直接判定重复查询量。未向真实供应商发出验证请求，未验证线上日志采集与轮转、Linux 专项、真机或最新 PR CI，未跑本地全量。

## 本地通路与用户操作轮查（从 `d995b42` 开始）

本轮只合入本地 `feature/architecture-01`。使用 Node 24.13.0、npm 11.20.0、Playwright 1.58.2、Chromium 145.0.7632.6 r1208。三个新树分别按双锁离线 `npm ci`。01 复用原整合树，核对原交接文件与独立恢复副本一致。使用独立账号、合成存档和全新浏览器上下文。除下节单独列出的两批授权调用，均使用模拟上游。未访问本人站点。

### 对话实测与离线复验

2026-12-26 按授权先跑合成通路，再用 11lab 的 OpenAI Compatible 接口和 `ais-gemini-3.8-flash` 测试闲聊联想。只发送虚构资料。歌曲目录、站台插件、购物、游戏和感知数据均为本机模拟。未连接真实音乐服务、付款、发货或向第三方插件发送消息。两批额度已用完，失败计入次数。不得自动重放。

| 阶段 | 已核对 | 结论 |
| --- | --- | --- |
| 首批 10 次 | 1 次因域名解析在派发前拦截，9 次正常保存。9 次用量合计输入 50,285、输出 2,939，缓存读取为 0。 | 已保留原出站限制。单轮耗时中位数 4,558 ms，最长 31,178 ms。 |
| 另批 20 次 | 20 次 HTTP 200，每轮一次语言调用，19 次保存、1 次工具参数无效。5 次中途刷新与末次重开。0 个页面错误、0 个意外失败请求、0 次额外调用。 | HTTP 成功不保证工具或答案正确。第 5、8、10、20 轮需单独复验。 |
| 用量 | 20 轮返回输入 98,376、输出 2,102、总计 100,478、缓存读取 0。请求字节与 4 项上游用量字段逐轮对照 SQLite，20/20 一致。 | 分区估算合计 94,490，较真实输入少 3,886，约 3.95%。工具分区估算 48,979，约占分区总数 51.8%。分区按字节估计，不能换算出精确账单。 |
| 数据与权限 | 第 1、19 轮都找回 120 条旧消息前的柜号和伞，另一角色标记始终未进入请求。第 3 轮命中近聊。第 4 轮 Enter 分三段，一次决策。 | 第 6 轮拒听未新增邀请。第 11 轮读到一单，第 12 轮读到本地插件的发车时间、目的地、站台。第 13 轮发游戏邀请后婉拒。第 15–17 轮只保存一张便笺。第 18 轮花园健康值 80、照料 2 次。 |

**异常定位**

- 第 5 轮选择 `run_private_workflow` 后报 `invalid_tool_arguments`，未执行工具。未留存原始参数，无法确认线上出错字段。离线复现了一种把卡片答复嵌入唯一听歌邀请步骤的错误。仅对这一种能完整验证的结构归位。混合、重复或冲突操作仍拒绝，邀请不等于播放。见 [工作流测试](../server/tests/music-workflow-invite.test.mjs)。
- 第 8 轮检索没有命中却出现推荐成功的前言。空商城和空歌曲列表只展示实际回执。第 9 轮模拟订单实付 39.90 元，余额从 540,000 分降至 536,010 分。第 10 轮拒绝重买也阻止了泛查，模型只见标题，误报 38。新增[上一笔实付核验](../server/tests/recent-order-price-04.test.mjs)，核对当前角色、来源、可见卡片、授权、唯一商品、扣款、版本与撤回状态。单纯询价不给操作工具，金额矛盾时展示核实后的实付金额。权限不足时不提供价格。
- 第 20 轮误报饮料。原排序仅凭“的是”命中助手回答。现在仅以本人可用的原话为据，排除他人、冲突、否定、隐私、撤回和非饮料。明确日期需要已授权的时间信息。对话回顾单独复核第二个话题，保留 12 轮近聊和原始记忆预算。见[记忆边界](../server/tests/midterm-drink-evidence.test.mjs)与[复合问题](../server/tests/midterm-recap.test.mjs)。
- 离线把第 4 轮改成真正的空歌曲搜索后，标准提示中的“记录”会把随后拒听误解为拒绝备忘录。第 15 轮未提供备忘录工具，严格模拟器拒绝继续该调用。已区分[标准空回执与真实记录提议](../server/tests/note-empty-receipt.test.mjs)。拒绝重买也曾误挡后续独立站台查询，修复仅限经核验的本地只读插件。网络、写入或未知插件仍受原限制。

**模型请求中的提示和工具**

本机使用同一合成输入比较最终序列化的 UTF-8 字节。私聊工具规则、重复回执说明、插件目录、无可用记录时的主动查询指令、无可用能力的媒体与感知提示、记忆提取与摘要、对话引用表及手机分区刷新均已检查。保留许可、出处、真实回执、参数类型与原文。未通过减少历史轮数、删除测试或放宽权限换取降幅。

| 样本 | 原字节 | 当前字节 |
| --- | ---: | ---: |
| 无工具私聊整包 | 2,694 | 1,488 |
| 两个插件整包 | 5,132 | 3,040 |
| 花园整包 | 8,473 | 5,747 |
| 卡片整包 | 12,002 | 8,510 |
| 便笺整包 | 13,798 | 10,212 |
| 购物整包 | 14,759 | 10,967 |
| 音乐整包 | 5,203 | 3,099 |
| 17 项授权、无插件，OpenAI Compatible 整包 | 51,932 | 39,915 |
| 17 项授权、32 个普通插件，同协议整包 | 70,232 | 53,285 |
| 17 项授权、32 个大参数插件，同协议整包 | 97,431 | 80,484 |
| 基础私聊系统提示 | 2,553 | 1,351 |
| 记忆摘要指令 | 1,489 | 1,067 |
| 记忆提取与偏好指令 | 2,049 | 1,443 |
| 唤醒、习惯、感知提示 | 1,238 / 1,109 / 1,881 | 972 / 897 / 1,483 |
| 100 条历史消息的引用元数据 | 2,892 | 1,173 |
| 手机相册、动态、书架的系统提示 | 各 1,835 | 874 / 911 / 912 |

同机 `node node_modules/.r401/measure.mjs` 及 `node --test --test-concurrency=1 server/node_modules/.probe-01/app.mjs server/node_modules/.probe-01/plugins.mjs` 均退出 0。临时探针不入库。93 组三协议样本每组一次请求，工具数量、插件参数结构大小及实际选中动作一致。整包下降 17.3%–25.2%。测试输入、历史长度和协议不同，不能把各项降幅相加。以上没有复测远端计费 token 或响应时间。

**调用限制**

[私聊入口](../server/src/core/private-chat.ts)沿用全局配置快照。默认文本预算 24,000 字节，指定上下文窗口时按预留输出后的剩余 token 乘 3。超出必要文本预算可返回 422。工具定义按协议最终编码另计。[角色调度](../server/src/core/agent-resources.ts)默认 1 个活跃、4 个排队、等候上限 5 秒、单步 20 秒，另有 196,608 token 和 6 次工具上限，单个回执 3,584 字节、合计 8,192 字节。[网关](../server/src/core/account-jobs.ts)默认 4 个模型名额。21 私聊仍为一次语言决策。无合格工具、个人关闭能力、拒绝、撤权、设备或配置变化可阻止相应操作。20 次实测未命中队列或 token 限流。

**感知助手**

Android 0.2.7，Corretto 17.0.21.1。7 组 JVM 验证、Java 序列化至测试账号和网页读回 1/1、感知相关定向测试 87/87，最终退出 0。步数 0 → 2,718，重复同步不翻倍，心率 72、血氧 98、睡眠 7 小时 30 分，解除配对后旧设备 401。首次验证小于 1 秒重发命中 429，测试代理 3 条连接也被长轮询占满。调整合成发送间隔和测试代理容量后通过，生产限制不变。未安装或强杀真实手机应用。

### 修复后的 20 轮复验

整合到 `b7ad1a5`，另以 `8a618d1` 留下总控复现。使用 `../replay-01-r20.ps1` 启动临时 HTTPS 代理、真实账号网关、Chromium、独立 SQLite 和 OB。脚本只读前次合成样本，重放原问题并用本机模拟上游返回指定文本与结构化调用。听歌使用可复现的异常参数，报价刻意返回错误金额。第 20 轮只有在请求里同时读到两条原文时才组合答复。该组验证输入、工具、回执与保存，无法预测真实模型是否会作出相同选择。

| 复核点 | 观察 |
| --- | --- |
| 20 轮 | 20 次派发、20 条请求记录、20 次正常保存。5 次中途刷新与末次重载。0 个页面异常、0 个意外 HTTP 失败、0 次额外调用。按整包实际字节及系统、工具分区公式逐条核对，全部一致。 |
| 听歌和游戏 | 第 4 轮分段后合并发出。第 5 轮只建立一张一起听邀请，第 6 轮拒绝后未追加。第 13 轮游戏卡片可婉拒，第 14 轮没有再邀请。 |
| 购物和插件 | 第 8 轮空结果只显示无记录。第 9 轮下单一次。第 10 轮无操作工具，原错误金额由已核实的 ¥39.90 替代。第 11 轮读取一笔订单。第 12 轮本地插件返回 18:42、云杉港、3 号站台。最终余额 536,010 分。 |
| 便笺与花园 | 第 15 轮保存一张，拒绝和撤权后仍为一张。第 18 轮回执含柠檬树、健康值 80、照料 2 次。 |
| 记忆 | 第 1、19 轮均命中旧记录。第 20 轮找回第 2 轮饮料，结合第 9 轮礼物。其他角色的标记未出现在请求中。只在已选对话中查第二主题，普通排序仍用最近三轮。没有轮次号的订单卡须紧邻对应用户消息，订单号也须匹配。见[可见话题测试](../server/tests/midterm-visible-topic.test.mjs)。 |

**已知边界**　未授权时间信息时，“今天聊了很多”可作对话开场，不能据此推断某天饮用了什么。第二主题已离开可见对话时，这条复合追问路径不能保证找回两个话题。历史被截断时，程序不能从窗口外核对早先的口头限制。核对实付仅支持明确查单，或在可见消息中有完整商品名、明确赠送请求且本次点名同一商品。权限仍需有效，不授予通用读取或下单能力。

**修复过程与本机命令**　以下各组会重复覆盖同一测试。表内修复前的失败断言退出 1，修后通过的命令退出 0。除明确提到的环境问题和中止外，最终列出的定向组均零跳过。使用根目录固定版本的 `node` 和 `npm`。

| 本地提交 | 复现及结果 |
| --- | --- |
| `13abf62`、`ec92195`、`858f435` | 最终系统提示和协议工具计量 1/5 → 5/5，关联 308/308。页面用例改为等保存确认，0/1 → 17/17，前一组 271/273。拒绝或撤权后便笺误入花园，3/8 → 12/12，关联 389/389。 |
| `c1f7dbf`、`8403800`、`1c725b2` | OB 冷启动和 1.8 秒普通检索分开，3/4 → 4/4，关联 43/43。冷启样本 4,085 ms，普通读取 128 ms。中文原句 19/22 → 22/22，关联 547/547。日期数字类复现 19/38 → 38/38，扩大范围曾为 43/70、816/850，补齐历史边界后 855/855。 |
| `a65ddea`、`b7bb764`、`db82752`、`d422043` | 插件目录和回执去重 0/3 → 3/3，关联 866/866。过期游戏卡 0/2 → 8/8。独立本地只读查询 0/2 → 51/51。空主动查询 3/5 → 39/39。 |
| `badf76f`、`0ee4e91`、`8ee090b`、`969622e` | 精简条件提示时修正类型错误和预算样本，121/128 → 128/128。扩大组 1,251/1,257。恢复授权及后续工具限制，校准预算样本、等待游戏按钮就绪，单组 12/12，另组 310/311 → 351/351。空商城 0/3 → 206/206。歌曲空回执与单次邀请 1/4 → 4/4，关联 296/296。 |
| `d3792aa`、`dfda30e`、`6c0432d` | 精简摘要和提取提示后扩大组 1,023/1,034。恢复阶段及人物区分要求。旧 OB 模拟对象缺少启动检查 `health()`，补齐后 14/23 → 23/23。另修正饮料证据选择。关联 1,142/1,142。 |
| `519796b`、`83161be`、`8123eed` | 价格只读核对 0/5 → 5/5，错误金额复现 0/4。提示缩短使原 4,202 字符的填充超出单字段 4,000 限制，改用当前文本承接超出部分，仍在 24,000 字节中只余 15，0/1 → 1/1。中止的组重开后通过 2,031/2,031。此为整合期间结果。 |
| `9597880`、`7090ae5`、`0d4843f` | 对话引用 0/2 → 112/112，手机分区 1/4 → 4/4。首轮 199/200，论坛图片测试误用只读设置方法。改用偏好编辑入口后 1/1，末次 200/200。 |
| `d171214`、`25fa586`、`0849b16`、`95d4d69` | 历史拒绝 26/36 → 40/40，关联 253/253。饮料与非饮料、人物、否定、改写和时间复核 93/93。长历史误挡实付核对 49/51 → 51/51，关联 264/264。无授权中文金额 5/7 → 7/7，关联 639/639。 |
| `53a435c`、`8a8cbff`、`b7ad1a5` | 第一版复合问题 106/106 用的是第 18 轮陈述。完整重放又暴露空回执误挡便笺，1/3 → 3/3，关联 12/12 和 10/10。便笺恢复后第 20 轮仍缺饮料。用第 9 轮合成原问句复现 13/14，补核所选对话和卡片后 14/14。03 独立组 130/130，01 严格重放 20/20。 |

构建用 `npm --prefix server run build`。本轮末次沙箱内构建挂起并中止，隔离环境重跑成功。最终 `npm run lint`、`../replay-01-r20.ps1` 与 `../snow-lab.ps1 --smoke` 均退出 0。启动专项在独立测试账号完成 7 次模拟调用，复核重新打开、保存、取消、两段气泡单点操作、新窗口发送与刷新。临时联调程序均保留在本机仓库外，不携带真实凭据。

最终定向命令为 `node --test --test-concurrency=2` 加第一组文件（1,025/1,025），以及 `node --test --test-concurrency=1` 加第二组（200/200）。下列名称补上 `server/tests/` 前缀和 `.test.mjs` 后缀，已带扩展名的保留原名。第三组为上述整合期间 2,031 项的文件，并发 2。

```text
app-snapshot recent-order-price-04 chat-context note-empty-receipt app-result-view
private-workflow workflow-reads token-bill prompt-compact combined-reply
mcp-package native-protocol plugin-agent role-context-budget private-note-boundaries
role-chat-recovery role-tool-receipt plugin-local-query music-chat-tools music-workflow-invite
round-trace role-app-changes midterm-drink-evidence midterm-match midterm-memory
midterm-private-chat midterm-user-facts midterm-recap midterm-visible-topic memory-privacy
memory-routing memory-question memory-query character-output core-language
recall-budget sense-memory

prompt-compact character-output chat-context combined-reply midterm-private-chat
recall-budget role-context-budget archived-chat-browser core-language navigation-refresh
task-inbox image-browser.mjs

app-snapshot recent-order-price-04 chat-context browser-tool-bridge role-tool-receipt
app-result-view private-workflow workflow-reads token-bill prompt-compact
combined-reply mcp-package native-protocol plugin-agent role-context-budget
private-note-boundaries role-chat-recovery
```

与 `1407aed` 比较，`git diff --shortstat 1407aed 8a618d1 -- 小手机.html frontend ai storage server/src snow-phone-music.cjs` 为增加 8,420 行、删除 2,284 行，净增 6,136 行。Android 的 `android/src` 另增 237 行、删 37 行。代码总量精简和普遍提速 20% 均未达标。未跑全量，最新 PR CI、Linux 专项、真机冻结和强杀、最新模型效果均待验。未合入主线或发布。

### 运行通路

| 范围 | 失败原因及修复 | 本地证据 |
| --- | --- | --- |
| 01 任务领取 | 网关已给出 60 秒租期，但领取响应在途中丢失，原页没有下一次事件。网络读取失败后，同一有效会话在 61 秒后补查一次。不会重发模型、工具或保存请求。单块响应直接保留已复制的缓冲区。 | `335d0de`，丢响应 0/1 → 1/1，任务组 42/42 |
| 01 运行期限 | 30 分钟期限到达后、清理器执行前，迟到结果原可变成新的 1 小时结果。现在完成时也查到期时间。 | `33c67af`，边界 0/1 → 1/1，提前 1 毫秒仍成功，结果保留期不变 |
| 02 角色调度 | 无偏移和显式偏移 0 重复读取同一页。按现有单轮缓存键去重，不同页仍允许并行。 | `3448478` → `fb89d9f`，0/1 → 1/1，调度 194/194、运行 76/76、语言原文和工具合同 658/658 |
| 03 记忆与工具 | 图谱和评分在队列释放时可能失去原消息依据。返回前复核来源，有无标题均拒绝失效结果。 | `785522e` → `d5a3035`，0/4 → 4/4，记忆 145/145、授权和回执 235/235、桥接 13/13、插件与页面 54/54、独立 OB 3.6.14 共 30/30 |
| 04 网页 | 纯文字历史消息直接使用原气泡元素，保留换行、可选文字、完整分页和锚点。 | `6ae6bb5` → `64ffaa2`，七组应用 37/37 和 8/8。[网页实测](WEB_PERFORMANCE.md) |

定向命令先运行 `npm --prefix server run build`，再用 `node --test --test-concurrency=2` 加下列文件，文件名省略 `server/tests/` 和 `.test.mjs`。在 `64ffaa2` 通过 172/172，退出 0，零跳过。各组重叠，不相加。

```text
account-browser task-gateway-chat task-continuation private-workflow workflow-reads
memory-management web-arrivals web-recover-chat web-recover-media web-recover-timed
web-recover-binding web-recover-navigation web-recover-reading web-resume agent-last-page
managed-tool-departure web-tool-receipts memory-task-continuity
```

01 任务组使用并发 1，文件为 task-continuation、task-response、task-response-access、task-gateway-chat、account-task-sessions、task-inbox。两条新增用例通过 `node --test --test-name-pattern="lost take|late finish" server/tests/task-continuation.test.mjs` 验证。修前断言退出 1，修后退出 0。浏览器变量未显式写出 globalThis 导致 ESLint 首轮退出 1，`10a5d25` 修正后两例 2/2、四个改动的测试文件及网页 ESLint 退出 0。现有 ESLint 配置不覆盖 TypeScript，服务端另用 tsc 构建。首次沙箱临时目录重复拼接导致 ENOENT，02 的 82 项和 03 的 18 项属于环境失败。另有沙箱构建挂起后中止。切换隔离临时目录后构建和上述各组均退出 0，零跳过。

### 同一账号连续操作

本机专用 `../snow-lab.ps1` 与 `../isolated-01.mjs` 留在仓库外。测试代理使用临时回环 HTTPS 和独立命名管道，浏览器仅信任本次测试证书，保留账号网关的来源、会话和 CSRF 检查。只在准备合成角色及核对 OB 时使用页面测试钩子，后续重载原页面。模型按固定情景返回，不能据此判断真实模型的语言质量。未登录的账号状态请求预期为 401，单独断言。登录后核对页面异常、失败请求、保存确认、实际工具结果和重复生成。

模拟服务首次循环导入、测试代理缓冲整段 SSE、HTTP 入口不符合推送模块的 HTTPS 要求均已定位。改为独立模拟模块及本地 HTTPS 流式转发。合成账号未开启工具时没有花园权限，按正常设置开启后，核对花园返回柠檬树、健康值 80、照料次数 2。持续连接下使用保存确认作为完成依据。登录、私聊、OB 保存和读回、全关重开、花园工具、生成中关闭最后一页、重新领取、日历填写和刷新、生成中退回列表、主动停止均已在同一合成账号执行。每次私聊尝试一次模型调用。本组使用本地模拟模型。两批真实调用单独记录在上文。浏览器强杀、实际手机锁屏、Linux 专项、全量回归与最新 PR CI 均未验证。未部署。

### 用户操作和工具专项补验

- 生成中退回列表，重进聊天输入下一句，完成或主动停止时整个输入框被替换。04 的 `web-chat-exit` 修前 0/2，修后 2/2，相关 16/16。引入 `b5b9c1e` 为 `1f709f7`。只在同角色回复刷新时保留未提交的新文本、焦点和选区。双角色连续操作已复核，不新增存储。
- Enter 与手机换行生成的暂存气泡缺少操作入口。04 单点复现 0/1 → 1/1，相关 20/20。引入 `4382197` 为 `561f006`。暂存段可以复制、编辑或删除，保留其他段和引用。手机换行采用 beforeinput，剪贴板采用模拟接口。01 的 `../snow-lab.ps1` 在整合树上修前第一段单点找到 0 个菜单，修后两段在暂存、发送和刷新后三种状态下都可单点，合计 6 次私聊尝试 6 次模拟调用，退出 0。
- 17 个工具专项文件在私聊设备上下文修复前 1,845/1,845，退出 0、零跳过。这组结果未覆盖账号网关跨请求的设备密钥读取。使用 `node --test --test-concurrency=2`，文件如下，前后缀同上。

```text
account-tool-boundaries account-tools app-snapshot app-tool-executor app-tool-guard
browser-tool-bridge contact-receipt couple-reading-tools daily-tools managed-tool-departure
music-chat-tools role-effect-replay role-tool-receipt shop-note-tools time-awareness-tool
tool-turns web-tool-receipts
```

- 01 在合成账号授权后调用 `create_signed_note`，连续两次复现业务 PUT 403。模型配置复核在业务请求中读取了不存在的设备密钥，触发 `new_key_required`。02 将模型复核绑定到原始尝试，保留当前授权、会话、来源和配置变化检查。引入 `bcf754d` 为 `bcb91dd`，定向用例 4/5 → 6/6，关联 293/293、合同 389/389。03 复核主动、感知、记忆和业务回执，没有找到独立的同类故障。
- 整合版 `../tools-lab.ps1` 验证未授权、授权、明确拒绝和撤权四轮，刷新后署名备忘录数分别为 0、1、1、1。脚本初稿误以为空档必有 notes 数组，后改用原应用读取函数。拒绝语句会移除新建工具，脚本原本期望仍提供工具，核对后改为明确断言不可用。`../calendar-lab.ps1` 逐次确认日历新建，拒绝后 0 条，同意后 1 条。两组最终退出 0。上述失败断言均退出 1。
- 按 `git diff --shortstat 1407aed bcb91dd -- 小手机.html frontend ai storage server/src snow-phone-music.cjs` 统计，增加 7,821 行、删除 2,159 行，净增 5,662 行。Android 另计。代码总量精简与网页全面提速 20% 仍未通过。

## 账号任务离页续办

**当前验收规则**　切换应用、返回、锁屏、刷新或关闭最后一页，已经交给账号服务的任务继续。全关后不开新的定时生成。旧版的断连取消测试仍覆盖未托管连接。以下各轮结果均限隔离合成环境，不能代替真机或发布验收。

| 图中位置 | 行为和证据 |
| --- | --- |
| ✓ Agent 统一调度 → 任务调度 | [网关断连](../server/tests/task-gateway-chat.test.mjs)在私聊开始且模拟上游收到请求后销毁最后一条连接。服务端完成原响应，时钟跨过 65 秒，任务、模型名额和模型请求各一次。两页只允许一页领取，另一设备看不到。主动取消、注销、撤权分别验证。 |
| ✓ 网页 → 私聊 → 业务存储 | [私聊归位](../server/tests/web-recover-chat.test.mjs)仅解析完整终态，核对角色、来源、原文摘要、轮次及尝试。双页不重复落库。编辑、撤回、删除和已有新回复时不覆盖。正常私聊在保存成功后确认。 |
| ✓ 网页 → 媒体和定时结果 | [图片与语音](../server/tests/web-recover-media.test.mjs)匹配待接收的消息、角色和音色。[桌面留言与邀请](../server/tests/web-recover-timed.test.mjs)核对日期、角色和已存尝试，不覆盖新计划。手动图片、听写和共读区分离页与取消。 |
| ✓ 工具管理 → 连接回收 | [离页通知](../server/tests/managed-tool-departure.test.mjs)只处理匹配的绑定。握手和已开始的调用可继续，最后桥接关闭后释放绑定，保留 32 页上限。前台操作、撤权与未知回执仍需复核。 |
| ✓ 记忆管理 → 独立 OB | [已受理记忆操作](../server/tests/memory-task-continuity.test.mjs)切换角色仍按原空间处理，重查期限、权限和来源。写入回执未知先核实，不自动重写。独立 OB 的 30 个用例单独执行。 |
| ✓ 应用事件 → 工作流 | 只消费实际进过上下文且与已保存回复匹配的变化。连续两次重开 SQLite 核验三步流程，不可改挂其他写入。内联日程已交给页面但回执未知时同轮不再派发。 |
| ✓ Android 0.2.7 → 感知 | 最后一页离开时，已开始的天气查询可完成。新上报仍可保存设备观测，不会新发天气或地名请求。解绑仍能停止在途查询。 |

### 结果有效范围

复用现有 Fastify 和账号级模型队列。[独立响应](../server/src/core/task-response.ts)保留原流式转发，直到执行结束才归还名额和设备上下文。[领取记录](../server/src/core/account-tasks.ts)按原账号和设备会话隔离，同一结果一次只租给一个页面，租期 60 秒，页面查看时每 20 秒续期。恢复只读取已有结果，不执行流中的工具指令。无法验证归属时交给[任务结果查看器](../server/src/core/task-inbox.ts)明确确认。

本轮选择进程内临时保存，以避免新增存档和密钥持久化。运行上限 30 分钟，原请求较短的超时仍有效。结果保留 1 小时，单项最多 32 MiB，全局结果缓存 128 MiB，每账号最多 32 项，全局最多 256 项。超限、进程重启或原设备会话失效时不能保证取回。离页前尚未交给服务的输入、需前台同意的工具、已发但结果未知的写入不能自动代办。页面脱离通知丢失可能延迟回收。真机冻结和强杀、真实上游、远端插件效果、Linux 专项和本次 PR CI 未验证。

### 本轮定向记录

版本同下方 01 本地记录。测试文件名省略 `server/tests/` 和 `.test.mjs`，每组通过命令为 `node --test --test-concurrency=2 --test-reporter=spec` 后接各文件。服务端更改先运行 `npm --prefix server run build`。通过组均退出 0，组间有重叠，不相加。

- `fdfbf68` 共读和聊天组原有 36/37，单跑复现。合成页面在第二条回复重绘前注入共读按钮。等待原会话呈现完整后再操作，保持原超时，串行复测 37/37。文件为 archived-chat-browser timed-page-retry timed-app-events web-arrivals web-timed-conflict web-manual-save 和 `core-browser.mjs`。
- `8c5bd08` 浏览器原来没有任务编号，红测 0/1。网关首轮 41/42，排队时失去尚未读取的请求体。将托管排队移至核心解析后，内层会话缺失仍返回 401，有效会话完成 200。复验 70/70，覆盖 accounts task-continuation task-response task-response-access agent-page-lifetime web-chat-exit web-chat-media-exit account-memory-opening agent-last-page account-browser account-tools agent-call web-resume。
- `47114cb` 角色、语言、原文、协议及工具合同 694/694，覆盖 role-app-changes role-event-continuity role-state-recovery role-effect-replay role-chat-recovery private-workflow role-context-budget role-tool-receipt core-language native-protocol sdk-app-contract app-tool-audit account-timed-work agent-slot sense-chat。
- `5970a3c` 私聊终态曾在保存之前提前确认。修复后测试还需等待真实退订回执，109/110 后复测 110/110，覆盖 task-continuation task-response task-response-access role-chat-recovery daily-tools daily-dispatch account-daily web-resume。
- `b331ec1` 加查看器入口，90/90，覆盖 task-inbox task-continuation task-response task-response-access web-recover-chat web-recover-binding web-chat-exit web-chat-media-exit web-resume account-browser accounts account-tools timed-app-events agent-last-page agent-page-lifetime。
- `7a56dd5` 记忆及交互 86/86，覆盖 memory-task-continuity account-memory-opening account-memory-read memory-management memory-organize-disconnect memory-browse task-continuation。独立进程 `node --test --test-concurrency=1 --test-reporter=spec server/tests/memory-live.mjs` 30/30。
- 跨线检查先后出现 59/60、95/96 和 178/179。分别补齐浏览器夹具的注入入口、在第二次真实在途查询上验证解绑、将预览离页逻辑放回导航模块。保留业务断言，失败组均退出 1。
- `eb036ac` 复测 179/179，Android 0.2.7 跨端 1/1。覆盖 task-gateway-chat task-continuation task-inbox web-recover-chat web-recover-media web-recover-binding web-chat-media-exit memory-task-continuity account-tools web-settings-start web-recover-timed managed-tool-departure app-tool-policy app-tool-guard account-package-policy timed-app-events timed-page-retry sense-device。
- `ea6a03a` 带工具私聊曾在终态后误发取消，站内返回曾多发桥接取消。红测 0/2，修正后 58/58。另复现五类生成请求早于归档确认。论坛夹具先于首个 PUT 返回，原组 111/112，等待真实请求后 112/112。
- `360e853` 站内切换、返回、关页恢复和手动取消 141/141，覆盖 task-continuation task-gateway-chat web-recover-binding web-recover-media web-recover-chat web-recover-timed web-resume private-background web-media-start navigation-refresh timed-app-events account-daily web-manual-save web-recover-navigation web-recover-reading accounts agent-page-lifetime account-browser。两次 lint 退出 1，均为测试脚本直接引用浏览器全局变量，改为由 `globalThis` 访问。

- `b39a5eb` 领取超时和断开兜底 48/48，覆盖 task-inbox task-continuation task-gateway-chat task-response task-response-access accounts web-resume。`c964cd3` 桌面、导航及定时 70/70，覆盖 desktop-appearance desktop-entry web-recover-timed web-recover-navigation 以及 tests/desktop-startup.test.cjs、tests/desktop-layout.test.cjs、tests/behavior-settings.cjs。
- `df58c79` 真实账号网页读回断开后完成的私聊，确认并刷新不会重复展示，模拟模型仅调用一次。task-inbox task-gateway-chat task-continuation web-recover-reading web-recover-navigation 共 28/28。
- `903f0f6` 酒吧已结算的回复没有确认，红测 0/1。补确认后 59/60，注销误报配置变化 409。恢复原授权错误 403，排队期间换角、换库和编辑消息也纳入联验，216/216，覆盖 inline-app-generation amber-model amber-service amber-browser archived-chat-browser web-recover-chat task-continuation memory-task-continuity memory-organize-disconnect account-memory-opening memory-management memory-exchange role-chat-recovery task-gateway-chat。
- `c65bc23` 连接测试、模型列表、语音和图片目录及听写测试最初两项均失败，接入后 60/60。仅预览成功状态、条目数或听写文本，不回填设置。登录替换只释放原会话，重置密码释放原账号的全部会话，数据库事务失败不取消任务。合并复验 130/130，覆盖 accounts account-task-sessions task-gateway-chat task-continuation task-inbox web-resume web-chat-exit memory-task-continuity managed-tool-departure web-recover-binding web-recover-chat web-recover-media web-recover-timed account-timed-work agent-slot。构建及 `npm run lint` 退出 0。进度图在 320、736、1024 像素宽度逐项展开，19 项均可读。

- `0180d7c` 主动和感知消息保存前就被确认，冻结页面仍显示另一页已确认的结果，两项均先复现。消息和合并习惯提醒保存后才确认，空决定立即释放。恢复可见及续约时复核领取权，失效条目关闭并停止续约。首次联验 121/122，新增用例在确认请求到达前取样，单跑复现。等待实际确认及退订响应后，task-continuation task-inbox sense-browser timed-app-events account-idle-window contact-receipt 共 59/59，零跳过。构建和 lint 退出 0。冻结通过浏览器时钟和服务端过期模拟，未覆盖真机。

### 性能复核

02 在 `5a5b140` 隔离副本执行 `node scripts/measure-account-page.mjs 7 working 1be6822 --compare-serving 0cfd950`，退出 0。5,085 条合成消息，从 `1be6822` 到整合版的 P50 毫秒，首开 371.2 → 245.0，刷新 286.9 → 159.9，首聊 26.7 → 25.0，刷新后首聊 25.6 → 38.5。该脚本给各版使用同一客户端，没有加载网关专用结果查看器。

相同数据经本地账号网关复测七轮，`0cfd950` 前端 → `5a5b140` 的首开 P50 为 248.0 → 243.0 毫秒，刷新 156.7 → 159.6，首次聊天 28.4 → 25.1，刷新后首聊 45.2 → 41.5，首次分页 24.1 → 39.9，八帧滚动 118.6 → 118.8。单独关闭任务恢复时首次分页仍需 40.1 毫秒。原始数据和复测脚本保存在本地 `.snow-phone/r3-02-perf-results-5a5b140`。在该版本之后，网关已可通知新页跳过空队列首次查询。

03 对 5,085 条消息和 500 条记忆进行三批各五轮交替测量，模拟 OB 的首开 P50 为 37.1 → 35.9 毫秒，图谱 P95 为 68.5 → 76.2，分类筛选 P95 为 9.5 → 12.8。图谱保留授权复核，分类筛选没有网络请求。搜索已有改善，网页提速 20% 仍未全面通过。

03 使用 `node scripts/measure-page.mjs 7 --compare` 对照原基线和 `5306291`，退出 0。兼容版大档冷启动 P50/P95 从 171/198 到 158/218 毫秒，主线程 137.75/159.30 到 119.87/166.65。七轮 P95 为最慢一次。另做 15 轮交替对照，`6225bed` 到候选版为 161/187 到 160/180 毫秒。

04 用本地账号网关、5,085 条合成消息和空任务队列复测 20 轮，退出 0。依次为 `0cfd950`、`4e12114` 和后者加 `1a85c0e` 的分块布局。刷新后首聊 P50 为 41.50 → 43.55 → 40.05 毫秒，首次翻页 34.20 → 40.45 → 38.45，刷新后翻页 40.70 → 38.80 → 35.35。首次翻页的锚点定位 8.0 → 2.6 → 2.2，但请求返回及后续绘制仍耗时。早期七轮中曾有一帧 117.3 毫秒，复测 20 轮最慢 18.5 毫秒。未缩小显示范围。各次测量使用的版本不同，不能当作最终整合版的统一提速比例。

截至 `0180d7c`，按下方同一生产范围与 `1407aed` 对照，增 7,734 行、删 2,146 行，净增 5,588 行。另计 android/src 净增 200 行。页面和账号队列复用现有入口，新增离页续办、结果校验及回收逻辑。总量精简和网页普遍提速 20% 两项未通过。分阶段测量见[网页验收](WEB_PERFORMANCE.md)。

## 01 第二轮联验

账号版沿用原 Fastify、SQLite 和应用服务。图中的 Agent 统一调度由账号级并发队列、同角色互斥、事件核验和任务执行器共同承担。页面提供有效会话、时区和交互，服务端读取已保存的事实，决定哪些角色任务可以派发。用户手动操作另走鉴权后的应用入口。

```mermaid
flowchart TB
  U[用户] --> W[网页端] --> F[Fastify] --> A[账号认证与权限]
  A --> H[手动操作] --> S[应用服务]
  A --> E
  T[时间与日程] --> E
  P[Android 感知] --> E
  V[授权应用变化] --> E
  subgraph AG[Agent 统一调度]
    E[统一事件管理] --> R[角色运行管理 · 排队与让位]
    R --> B[角色状态] --> C[上下文]
    C <--> M[记忆管理]
    C --> D[决策 · 21 私聊每次尝试最多一次语言请求]
    D --> Q[任务调度 · 领取与续办] --> K[工具管理 · 复核授权]
    K -->|核实业务回执| B
  end
  K --> S
  S -->|保存结果| K
  S --> J[业务 SQLite · 媒体 · 浏览器兼容存储]
  M --> I[独立 OB 与角色记忆空间]
  C --> L[统一模型服务]
  D --> L
  L --> G[SQLite 分能力全局配置快照]
```

### 本轮复现

在 `0cfd950` 上，离线恢复失败、再次离页、再收到联网事件后，账号探测次数从 1 变为 2，任务信号重新有效。沙箱首跑因临时路径过长报 ENAMETOOLONG，未执行断言。隔离 Chromium 复现 0/1，退出 1。`f9d8d14` 让已离开的页面仅在缓存页返回后开始核验。构建及 web-resume、agent-page-lifetime、agent-last-page 共 14/14，退出 0。

### 01 逐项证据

✓ 指 01 用隔离数据跑通表内路径。桌面 Chromium 的手机视口不能证明真机行为。七组应用的范围见[工具与业务回执](ACCOUNT_AGENT_TOOLS.md#第二轮分组联验)，定时触发和角色恢复见[角色核心](AGENT_CORE.md#第二轮--账号事件与-21-私聊)。

| 图中节点 | 本地验收依据 |
| --- | --- |
| ✓ 网页端、Fastify、账号认证 | 合成注册、设置、刷新、设备退出、会话恢复。旧页在账号和存档复核前不可用。只读到期请求不带设备密钥。 |
| ✓ 手动操作、应用服务、数据持久化 | 两页业务保存、首开和浏览原档、日历、购物、花园、论坛、通话、共读及音乐。保存失败或未确认不展示成功。仅对所测旧档确认站点存储和业务版本未被改写。 |
| ✓ Android 感知助手 0.2.7 | [Android 源码](../android/AndroidManifest.xml)与本机 0.2.7 目录一致。Java 生成合成请求，Fastify 和内存 SQLite 核实配对、同步、实时回复、取消、重复补报、限流与解绑。未连接真机。 |
| ✓ 应用事件、时间与日程、统一事件管理 | 十类已授权变化从事务记录重建。定时列表按服务器开页时间判断七类工作，读取不领取。时钟回拨至 17 时前会取消尚未派发的邀请。 |
| ✓ Agent 统一调度、状态管理 | 同角色互斥、等待让出名额、私聊抢占。单次决策在请求阶段关页时累计 1 次模型、0 次插件，在插件阶段关页时为 1 次模型、1 次插件。关页后均零新增。只按已存日程和时区推算活动。 |
| ✓ 上下文、决策、统一模型服务 | 21 私聊三协议、场景语言、原文与引用位置、预算及工具合同。每次尝试至多一次语言调用。媒资、明确重试和独立定时任务分别计数。 |
| ✓ 记忆管理、独立记忆系统 | [OB 专项](MEMORY.md#第二轮记忆与跨应用联验)使用独立 Python 进程、临时角色库和合成模型。三角色快速切换后立即进入设置可正常读取。未验证真实检索质量。 |
| ✓ 任务调度、工具管理 | 有业务证明且日期、目标和权限仍一致才能续办。缺少中间证明、撤权后重授、取消或未知结果均不得自行续写。远端效果无法由本地回执证明。 |

### 01 本地记录

Node 24.13.0、npm 11.20.0、Playwright 1.58.2、Chromium 145.0.7632.6。沿用交接时从两份锁文件安装的依赖。下列各组均退出 0、无跳过，范围有重叠。服务端变动后先用 `npm --prefix server run build` 重新构建。

| 版本 | 验证 |
| --- | --- |
| `a692396` | core 901/901。独立进程 memory-live 30/30。 |
| `81537bf` | web 283/283，含账号浏览器、手动操作、原档只读、感知和双页关停。 |
| `5eb88c8` | receipt 193/193，含时钟回拨、三协议应用操作与钱包回执。 |
| `cb18320` | timed-app-events 13/13。移除夹具手动续签，17 小时后真实内部会话自动续签。外层登录由夹具模拟，拒绝续签时无写入、重新进入不补发。 |
| `82407b4` | session 85/85。明确列出无需设备密钥的读取路径，分开习惯与留言、邀请的请求凭据。 |
| `45cc94b` | sense 139/139，含过期标签不能覆盖留言与邀请、日程竞争、五分钟钟差、真实点击花园与日历、感知、断连及最后关页。Android JVM 7/7 个测试类，跨端 1/1。 |

Android 从本地 `sense18/v27/android` 同步 10 个差异文件，整个目录比较无差异。只读 aapt 核对现有 APK 为 `app.snowphone.sense` 0.2.7，versionCode 9，最低 29，目标 35。JDK 17.0.21.1、android-json 0.0.20131108.vaadin1，含 38 项请求合同、73 项记录、56 项助手检查和 21 项生命周期。另用本地检查点中的 Java 适配器截取合成请求，提交给 Fastify.inject，外部模型调用为零。未重新打包、安装或访问设备。

<details>
<summary>01 定向命令</summary>

```powershell
npm --prefix server run build
npm run lint
$coreFiles = 'role-app-changes role-event-continuity role-state-recovery role-life role-effect-replay role-chat-recovery role-context-budget agent-runtime agent-slot agent-resources agent-budget agent-orchestration account-timed-work account-daily role-delay private-workflow midterm-private-chat combined-reply native-protocol outreach-single sense-chat core-language sdk-app-contract app-tool-audit account-memory-opening account-memory-read memory-management memory-organize-disconnect role-tool-receipt plugin-agent app-tool-policy business-recovery'.Split(' ') | ForEach-Object { "server/tests/$_.test.mjs" }
node --test --test-concurrency=2 --test-reporter=spec $coreFiles
$webFiles = 'accounts account-browser agent-last-page agent-page-lifetime web-resume web-settings-start web-tool-receipts web-arrivals web-media-start web-fonts timed-app-events timed-page-retry account-idle-window memory-browse sense-browser sense-device private-background navigation-refresh business-cutover account-timed-work account-daily business-social agent-call daily-tools role-ledger sense-memory'.Split(' ') | ForEach-Object { "server/tests/$_.test.mjs" }
node --test --test-concurrency=2 --test-reporter=spec $webFiles tests/behavior-settings.cjs
$receiptFiles = 'music-chat-tools couple-reading-tools shop-note-tools app-snapshot mcp-package account-package-policy direct-app-turn inline-app-generation private-wallet-transfer couple-reading-flow timed-app-events account-timed-work role-life role-event-continuity'.Split(' ') | ForEach-Object { "server/tests/$_.test.mjs" }
node --test --test-concurrency=2 --test-reporter=spec $receiptFiles
$sessionFiles = 'timed-app-events timed-page-retry web-settings-start web-resume agent-page-lifetime agent-last-page account-timed-work sense-browser account-idle-window account-memory-opening'.Split(' ') | ForEach-Object { "server/tests/$_.test.mjs" }
node --test --test-concurrency=2 --test-reporter=spec $sessionFiles
node --test --test-concurrency=1 --test-reporter=spec server/tests/timed-app-events.test.mjs
# SNOW_PHONE_OB_SERVER 和 SNOW_PHONE_OB_PYTHON 指向独立 OB 测试安装
node --test --test-concurrency=1 --test-reporter=spec server/tests/memory-live.mjs
$senseFiles = 'web-habit-work web-manual-save web-timed-conflict web-arrivals account-daily account-idle-window timed-app-events sense-browser sense-chat sense-device sense-memory agent-last-page'.Split(' ') | ForEach-Object { "server/tests/$_.test.mjs" }
node --test --test-concurrency=2 --test-reporter=spec $senseFiles
# $jdk 和 $jar 指向本机开发依赖。跨端探针保留在本地代码检查点。
$out = Join-Path $PWD 'node_modules/.tmp01/android-v27'
& ./android/test.ps1 -Jdk $jdk -JsonJar $jar -Output $out
node ../checkpoint-01-0cfd950/android-wire/wire27.mjs $PWD.Path (Resolve-Path ./android).Path $jdk $jar $out
```

</details>

### 两组五问

按一个账号、多标签页、不同角色并发及 5,085 条合成消息审查。下表使用 code-simplifier 和 ponytail-review 对照调用者、存储和错误分支。

| 日常审查 | 结论 | 精简审查 | 处理 |
| --- | --- | --- | --- |
| 目标达成了吗 | 19 个节点的本地主路径均有运行证据，性能及发布条件另列。 | 能删什么 | 账号页不再重复计算空闲时点。兼容页仍保留本地定时逻辑。 |
| 是否过度防御 | 只对明确尚未派发的忙碌拒绝延后重试。结果未知保持停止。 | 能合并什么 | 空闲、习惯和感知复用同一时点和领取依据。照料奖励复用同一算法。 |
| 是否补丁式修复 | 过期页面的冲突在保存前核对，回执在业务事务内核对。权限变化使旧步骤失效。 | 能简化什么 | 定时凭据按场景分支，统一列明无需设备密钥的请求。私聊入口较交接点减少 9 行。 |
| 是否有无效抽象 | 事件索引从提交记录重建，未增加常驻 Agent 服务或第二份业务存档。 | 必须拆什么 | 只读到期查询、实际派发占位、已保存证明各自承担不同判断。 |
| 拆分后是否简单 | 定时列表、应用变化和工作流可分别测试。网页入口仍大，生产代码总量有增长。 | 不应动什么 | 原地址、站点存储、用户与角色原文、鉴权、业务回执、调用上限和测试门禁。 |

## 上一轮验收 · 含 21 私聊重构

**四条线已在本地整合，主流程通过定向验证，整体尚未通过发布验收。** 代码和测试为 `feature/architecture-01` 上的 `9c3cd0a`，标签 `snowphone/01-integrated-21`。本节更新了旧报告对首开写入、私聊多轮协议和性能的判断。以下“通过”均限所列的隔离合成场景。

| 目标 | 结论 | 还缺什么 |
| --- | --- | --- |
| 目标架构 | 两条入口、八项角色职责和 21 私聊已接通 | 应用变化只覆盖已定义的事件。未证明每个应用的每种任务都能在任意步骤恢复。 |
| 代码精简 | 未通过 | 生产代码对原基线净增 3,796 行，私聊入口和网页仍大。 |
| 网页与首开 | 部分通过 | 所测旧档只读场景通过。账号启动至会话可用缩短超过 20%，主线程、兼容版冷启动、刷新后首次打开聊天均未达标。 |
| 上线 | 未验证，保持阻断 | 独立 OB、真实设备与上游、真机冻结及强杀、最新 PR 完整 CI 未验证。未推送、合入 main、迁移或部署。 |

### 对照目标图

```mermaid
flowchart TB
  U[用户] --> W[网页端] --> F[Fastify 统一入口] --> A[账号认证与权限]
  A --> H[手动操作] --> S[应用服务]
  A --> E[统一事件管理]
  T[时间与日程] --> E
  P[Android 感知 · 模拟验证] --> E
  V[授权应用变化 · 部分覆盖] --> E
  E --> R[角色运行管理] --> B[状态管理] --> C[上下文管理]
  C <--> M[记忆管理] --> I[独立记忆系统]
  C --> D[思考与决策 · 含 21 私聊]
  D --> Q[任务调度] --> K[工具管理] --> S
  K -->|核验真实回执| B
  C --> L[统一模型服务]
  D --> L
  L --> G[SQLite 分能力配置快照]
  I --> O[角色独立记忆空间]
  S --> J[业务 SQLite · 媒体 · 浏览器兼容存储]
```

| 目标节点 | 运行证据与范围 |
| --- | --- |
| 网页、Fastify、认证和手动操作 | **通过**。[账号网关](../server/src/core/account-gateway.ts)和[服务入口](../server/src/core/app.ts)鉴权后，手动保存可直达[页面事务](../server/src/business/page-routes.ts)。保留原 Origin、会话、CSRF、回环端口 8765、Tailscale 私有入口与缓存。 |
| Event Manager | **限定范围通过**。[事件入口](../server/src/core/agent-runtime.ts)核对聊天、时间、日程、空闲、感知、习惯、桌面计划和情侣邀请。日历、花园与阅读位置的变化只筛选本次已获授权的工具，匹配回复落盘后才消费，见[应用变化](../server/tests/role-app-changes.test.mjs)。没有给每个应用新增付费唤醒。 |
| Agent Runtime | **通过**。同账号多页共用[角色互斥和预算](../server/src/core/agent-resources.ts)。私聊能中止过期主动工作，等待角色或日程时让出模型名额。见[离页](../server/tests/agent-last-page.test.mjs)和[排队](../server/tests/agent-slot.test.mjs)。 |
| State Manager | **限定范围通过**。[角色状态](../server/src/core/role-state.ts)按已存日程、日历、花园目标、照料期限和待办重建。动作占位跨重启保留，单独占位不再使页面版本失效。见[重启](../server/tests/role-state-recovery.test.mjs)与[版本回归](../server/tests/background.test.mjs)。 |
| Context Manager | **通过**。[场景上下文](../server/src/context.ts)和[预读](../server/src/core/app-snapshot.ts)按来源、角色、授权、明确拒绝与预算取数。保留用户配置，未配置时沿用 24,000 字节输入预算。界面语言、英文指令与角色回复语言独立，裁剪只作用于请求副本。 |
| Memory Manager | **本地模拟通过**。[记忆服务](../server/src/memory/service.ts)复核账号、角色、场景及来源。短期上下文、中期整理、长期 OB、语义与混合检索和图谱按需读取。已测断连、撤权、搜索旧结果与首开不处理历史待办，见[记忆证据](MEMORY.md)。独立进程和真实检索质量未验。 |
| Decision Engine 与 21 私聊 | **通过**。普通私聊、主动联系和感知共用[单次决策](../server/src/b1/private-decision.ts)。每次尝试最多一次语言请求，发送前拦截可以为零。角色能自主决定是否行动、查重、选择条件、发送或跳过。资料不足时不再追加总结、规划或纠错请求。用户主动重试、独立定时业务、语音和生图分别计数。 |
| Task Scheduler | **限定范围通过**。[日程领取](../server/src/core/account-daily.ts)和[条件执行器](../server/src/core/private-workflow.ts)覆盖到期、延迟、并行查询与顺序写入。已保存的新消息、存档通话或新授权能恢复当日资格。仅浏览或重载不能触发。见[同日任务](../server/tests/account-daily.test.mjs)、[延迟](../server/tests/role-delay.test.mjs)与[定时应用](../server/tests/timed-app-events.test.mjs)。 |
| Tool Manager | **限定范围通过**。[浏览器桥](../server/src/core/browser-tool-bridge.ts)复核权限和确认，[业务回执](../server/src/business/role-tool-receipt.ts)对照实际记录回写状态。改主题后建日历等多步操作遇撤权、缺回执或结果未知即停。跨应用写入分别提交，不能整体回滚。插件远端效果与临时播放队列的原始索引无法仅凭本地记录证明。 |
| 统一模型服务 | **本地通过**。[SQLite 配置](../server/src/b2/repository.ts)按文字、图像、语音合成和语音识别能力固定请求快照。三种文字协议使用本地模拟供应商验证调用、计费、工具定义与原文。 |
| 应用服务与存储 | **已接入，部分未实测**。朋友圈与论坛、聊天与通话、感知、MCP 与插件、日历与日记、音乐与阅读、花园与钱包保留手动路径。业务 SQLite、媒体、角色独立记忆与浏览器兼容存储边界见[网页证据](WEB_PERFORMANCE.md)和[工具合同](ACCOUNT_AGENT_TOOLS.md)。真实设备、音乐服务及第三方插件未实测。 |

**锁屏、切应用与最后关页**。页面仍能执行时，隐藏本身不会取消已授权工作。检测到最后有效页离开后，所测场景中新增模型调用和外部动作均为零。账号网关的[本地时钟](../server/src/core/daily-input.ts)只维护时区时段，再次读取时按保存的日程还原活动。缺日程沿用原逻辑。没有在后台生成新剧情。已发出的请求可能已计费。独立托管工作器不计入账号版验收。

**首开与重试**。复查了到期订单、未确认留言、旧记忆待办、旧定位设备、世界书原文、论坛预览、空书架、默认钱包与只读设置。到期旧订单与缺计划的留言不再因浏览自动处理，新事件仍可调度。桌面计划与情侣邀请需要角色、日期和时区凭据。旧账号页缺凭据时会拒绝这两类请求，正常重新打开即可取得新页面。仅同页明确收到派发前忙碌拒绝才重试，取消、超时与结果未知不重发。无需清理或迁移用户存储。

### 交付与纠偏

| 来源 | 已整合的交付 | 01 联验后的处理 |
| --- | --- | --- |
| 02 角色 | `29bc62a` | 关页取消感知和天气后续请求，补上时区时钟、同日新业务资格与定时应用互斥。 |
| 03 记忆与回执 | `bb8d3f4` | 服务端游标隔离打开前的记忆待办。核对即时送达、按名购买、首曲歌单及空插件回执。 |
| 04 网页 | `f22342c`，生产至 `967a93b` | 保留关页取消和设置只读，修复旧空闲时点阻断后续到期。真实点击进入留言板，未确认记录不重放。 |
| 21 私聊 | 交付树 `8dd693b`，来源 `c461693`。01 接入提交 `96bccb0`、`d6a2210` | 按私聊范围核对差异，保留 01 运行时、预算与 03 回执。修复共读被派发占位误拦和订单数量后缀导致重复送礼。摘要可能截断时停止依赖查重的购买。21 的交付树没有独立提交。 |

### 01 整合版性能复测

`aaa7c2c` 测量后只改了测试替身和文档。以下是 5,085 条合成消息、7 轮、毫秒 P50/P95。使用锁定的桌面 Chromium 和全新上下文。P95 是该批最大值。账号网页对比轮换新旧入口，路由代理无 br 且禁用 HTTP 缓存。部分轮次与其他合成测试或恢复演练重叠，另见 [04 独立 20 轮对照](WEB_PERFORMANCE.md)。不外推到真机或本人站点。

| 账号页面 | 上一整合点 1be6822 | 01 整合版 | 结论 |
| --- | --- | --- | --- |
| 首开到会话列表可用 | 356.2 / 383.5 | 234.1 / 272.3 | 中位数缩短 34.3% |
| 刷新到会话列表可用 | 287.8 / 329.1 | 155.4 / 159.8 | 缩短 46.0% |
| 首开到点击处理结束 | 232.1 / 241.2 | 227.4 / 262.8 | 缩短 2.0%，尾部变慢 |
| 首开主线程任务 | 162.67 / 177.55 | 164.11 / 188.72 | 未达标 |
| 首次进入聊天 | 31 / 40.7 | 28.2 / 30.9 | 缩短 9.0% |
| 刷新后首次进入聊天 | 27.1 / 46.7 | 43.8 / 49.8 | **回退 16.7 毫秒** |
| 首开后历史翻页 | 39.5 / 44.2 | 37.1 / 41.9 | 缩短 6.1% |

首开点击处理结束到代理测量终点的等待中位数从 125.7 降至 7.7 毫秒。主要收益来自避免符号控件触发大字体传输，不能据此宣称主线程快了三成。

| 账号记忆中心，500 条模拟记忆 | 1be6822 | 01 整合版 |
| --- | --- | --- |
| 首次进入 | 32.5 / 38.1 | 30.7 / 36.9 |
| 再次进入 | 32.1 / 32.8 | 30.9 / 33.2 |
| 图谱 | 40.5 / 44 | 36.5 / 41.8 |
| 详情 | 19.9 / 25.7 | 9.9 / 11 |
| 搜索 | 224.5 / 241.3 | 225 / 242.7 |
| 管理 | 50.3 / 63.9 | 45.7 / 47.2 |

记忆中心两版分别连续执行，先旧后新。搜索中位数相差 0.5 毫秒，未见明显改善。兼容存储使用不同口径，对原基线 `1407aed` 冷启动 175 → 144 毫秒，缩短 17.7%，未达标。重载 107 → 84 毫秒，首次进入聊天 267.4 → 50.8 毫秒，首次进入记忆页 291 → 31 毫秒，滚动 118 → 121.7 毫秒。仅代表模拟数据。

```powershell
node scripts/measure-account-page.mjs 7 working 1be6822 --compare-serving
node scripts/measure-page.mjs 7 --compare
node scripts/measure-memory-account.mjs 7 5085 500 1be6822
node scripts/measure-memory-account.mjs 7 5085 500 current
```

中断后核对各版本 7 轮输出齐全。原测量进程退出码未能取回。

### 定向联验

Node `24.13.0`、npm `11.20.0`、Playwright `1.58.2`、Chromium `145.0.7632.6`。根目录和 server 分别执行 `npm ci --offline --no-audit --no-fund`，均退出 0。最终代码上重新构建、lint 与 481 项联验退出 0。使用临时目录、合成账号、全新浏览器和本地模拟供应商。为核对跨页防重、关页、权限时序及只读存档，扩大了相关模块覆盖。各组有重叠，不相加。

| 范围 | 执行记录 |
| --- | --- |
| 账号、日程、关页、共读、手动应用和私聊 | 397 项初测有 3 项失败。补齐真实定时场景、忙碌重试和中英双语测试，404/404 通过。04 最后改动后再跑 88/88。 |
| 记忆、语言、原文、计费与工具合同 | 935/935 通过。 |
| 角色与工具大组 | 1,973 项初测有 18 项失败。合成页面与业务库未同步署名便签，部分模拟授权缺少回执方法，52 轮长历史超出默认预算。补入真实保存步骤、独立回执副本及合成长窗口配置，保留原来的 52 轮断言和生产预算。桥接复测 98/98，应用与内联回执复测 131/131。未重跑完整 1,973 项。 |
| 工作流、模拟记忆浏览器与恢复 | 初测 475/481。补齐信件、图谱、断连、默认标记与已保存回复的日程来源。最终 481/481，零取消、零跳过。模拟评分只供接口与页面测试。 |
| 独立 OB 入口 | 另一次组合执行 465/494。28 项来自未配置独立 OB 进程的 memory-live 入口，未获预期结果，不能用模拟组替代。另 1 项应用变化测试漏传新日程依赖，补齐后 2/2，已纳入 481 项复测。 |

<details>
<summary>定向命令与范围（PowerShell，仓库指定环境）</summary>

```powershell
npm --prefix server run build
npm run lint
$bridgeInitial = 'app-snapshot workflow-reads app-result-view outreach-workflow outreach-single role-life role-delay role-chat-recovery role-effect-replay agent-resources core-language tool-turns memory-scene-access account-idle-window mcp-package agent-budget private-workflow agent-runtime agent-slot role-state-recovery direct-app-turn role-tool-receipt role-app-changes role-event-continuity app-tool-policy round-trace browser-tool-bridge background business-recovery role-context-budget private-action-map agent-page-lifetime agent-last-page agent-orchestration'.Split(' ') | ForEach-Object { "server/tests/$_.test.mjs" }
$account = 'timed-app-events daily-flow private-moments-refresh account-daily web-arrivals web-resume web-settings-start web-media-start web-fonts account-browser account-memory-opening account-memory-read account-reopen account-legacy-history account-tool-boundaries account-tools account-jobs account-idle-window agent-wake-actions agent-contact-flow agent-last-page agent-page-lifetime sense-browser sense-chat sense-device couple-reading-flow shop-note-tools inline-app-generation role-chat-recovery private-background plugin-agent memory-preload combined-reply time-awareness-tool midterm-private-chat private-wallet-transfer timed-page-retry'.Split(' ') | ForEach-Object { "server/tests/$_.test.mjs" }
$memory = 'account-memory-opening account-memory-read memory-lifecycle memory-organize-disconnect background-lifecycle memory-stages memory-management sense-memory memory-account-recall memory-routing scene-continuity sdk-app-contract app-tool-audit app-tool-executor app-tool-guard token-bill role-letters role-ledger character-output owner-model-id joint-context daily-tools agent-call private-wait private-note-boundaries memory-scene-access core-language'.Split(' ') | ForEach-Object { "server/tests/$_.test.mjs" }
$workflow = 'native-protocol account-package-policy agent-budget agent-resources app-snapshot direct-app-turn outreach-workflow outreach-single private-workflow role-delay role-effect-replay role-state-recovery role-tool-receipt round-trace app-result-view role-app-changes role-event-continuity workflow-reads agent-runtime agent-slot role-context-budget agent-orchestration mcp-package tool-turns background business-recovery app-tool-policy role-life private-action-map'.Split(' ') | ForEach-Object { "server/tests/$_.test.mjs" }
$web = 'web-arrivals web-media-start web-fonts web-settings-start web-resume timed-app-events timed-page-retry account-daily'.Split(' ') | ForEach-Object { "server/tests/$_.test.mjs" }
node --test --test-concurrency=2 --test-reporter=spec $bridgeInitial
node --test --test-concurrency=2 --test-reporter=spec $account tests/behavior-settings.cjs
node --test --test-concurrency=1 --test-reporter=spec $memory
node --test --test-concurrency=2 --test-reporter=spec $workflow server/tests/memory-browser-mock.mjs
node --test --test-concurrency=2 --test-reporter=spec $web tests/behavior-settings.cjs
node --test --test-reporter=spec --test-name-pattern="^PRIVATE |^All authorized apps |^late time context keeps|^F304F05 |^real tool stream|^F304C bridge (models|tokens|result|queue)$" server/tests/browser-tool-bridge.test.mjs
node --test --test-concurrency=2 --test-reporter=spec server/tests/inline-app-generation.test.mjs server/tests/direct-app-turn.test.mjs server/tests/account-package-policy.test.mjs server/tests/app-snapshot.test.mjs
```

失败组退出 1，列为通过的复测退出 0。未运行本地全量 `test:all`。现有 [CI 配置](../.github/workflows/quality.yml)对代码改动要求浏览器与九个服务端分组。未改工作流，合并前仍须最新 PR 的完整检查通过，main CI 未验证。

</details>

### 两组五问

使用 code-simplifier 和 ponytail-review 对照调用和回归证据复核。按 `git diff --shortstat 1407aed 9c3cd0a -- 小手机.html frontend ai storage server/src snow-phone-music.cjs` 统计，生产文件增 5,709 行、删 1,913 行。对上一整合点 `1be6822` 增 3,966 行、删 1,035 行，净增 2,931 行。

| 日常审查 | 本轮结论 | 精简审查 | 处理 |
| --- | --- | --- | --- |
| 目标达成了吗 | 主流程联通，性能有回退，发布仍缺证据 | 能删什么 | 普通私聊去掉自动追加的纠错、总结和二次规划，保留旧协议对照测试。 |
| 是否过度防御 | 明确未派发的忙碌任务允许再试，未知结果不重放 | 能合并什么 | 同时到期的两类订单一次保存，已核验的本轮读取复用。 |
| 是否补丁式修复 | 在仓库版本判定处区分派发占位与真实业务修改 | 能简化什么 | 复用时区、角色互斥和日程领取，避免复制业务数据。 |
| 是否有无效抽象 | 未增加服务进程、第二份角色库或付费判断模型 | 必须拆什么 | 语言决策、工具额度、用户确认、保存事实与成功回复分别核验。 |
| 拆分后是否简单 | 工作流可单测，私聊和网页入口仍大，整体代码量上升 | 不应动什么 | 原访问地址、权限、缓存、设置、原文、存档、真实回执和既有测试门禁。 |

### 本地恢复

01 内独立目录和独立索引检出 `snowphone/01-before-completion`（`1be6822`），用二进制 Git 差异正向应用到 `9c3cd0a`，再逆向还原。两次 `git write-tree` 分别得到 `50735e42507209645fbf9b236b7d5e78728662fc` 和 `d6351cdc0cdfa3303059d656b4eb5ba24c289e3c`，与两端目标树相符。差异为空，未跟踪文件为 0，退出 0。仅验证代码恢复，未操作本人数据库、站点数据或浏览器存档。

---

## 历史记录（上一整合点 1be6822）


**本地整合完成，整体验收未通过，禁止发布。** 本轮生产代码为 `40eb415`，增补联验至 `8954086`。02 角色 `3115506`、03 记忆 `66771ce`、04 网页 `842723f` 均已纳入。01 先快进到 02，再以 `7db4973` 整合 03，最后解决 04 在 [账号页](../server/src/core/account-page.ts) 的冲突。保留 modelSignal、设置读取的内存路由，去掉账号脚本启动时对恢复标记的清除。客户端保留记忆分区协商和断连信号。

| 目标 | 通过 | 未通过或未验证 |
| --- | --- | --- |
| 架构 | 八项职责在下列路径有实现和定向验证。手动业务可经鉴权直接进入业务服务。 | 尚未证明每个应用都有完整的跨步骤恢复。独立托管与账号宿主分开，不能把独立宿主的后台能力算入账号验收。 |
| 精简 | 合并重复的上下文预算、来源查询和钱包回滚，拆出角色状态及业务回执核验。 | 总量未达标。对 `1407aed` 增 1,905、删 1,040、净增 865 行。仅本轮对 `94c2b42` 净增 591 行。 |
| 网页 | 普通只读首开、刷新、钱包、历史翻页、设置读取与记忆入口通过所测场景。 | 账号启动未达 20%。到期业务仍可自动写入。真机冻结、强杀、耗电及真实上游是否停止均未验证。 |

## 八项职责与持久化

1. **事件**。[roleEvents](../server/src/core/agent-runtime.ts) 接入聊天、感知、空闲、习惯、应用提示、日程与托管候选。应用变化仅缩小已授权工具范围，保存成功后消费。
2. **运行**。同代账号仓库按角色互斥，私聊让过期主动任务退出。等待角色或日程时释放模型名额。[实际关页](../server/tests/agent-last-page.test.mjs) 在排队、发现和执行中断开，解除阻塞后未增加模型或插件调用。隐藏页面仅模拟，已发请求不承诺免计费。
3. **状态**。[角色状态](../server/src/core/outreach-apps.ts) 从持久日程、日历、花园目标和待办重建。[重启验证](../server/tests/role-state-recovery.test.mjs) 覆盖时段、照料期限和结果未知。缺日程保持原逻辑，没有另建通用目标库。
4. **上下文**。私聊按场景限制阅读、手机预览与召回。主动联系只裁剪本次副本。账号和托管预算分别为 32,000、16,384 字节。
5. **决策**。保留发送、跳过和工具选择，复核撤权、跨日和私聊抢占。模型能力配置沿用 SQLite 请求快照。
6. **调度**。[日程凭据](../server/src/core/account-daily.ts) 贯通领取、校验、派发和结算。跨页单发，过期凭据不能把未知状态改成可重试失败。账号最后一页关闭后不启动托管工作器，既有时间规则仍可重建生活状态。
7. **工具**。[回执核验](../server/src/business/role-tool-receipt.ts) 对照日历新增记录与花园前后状态，再允许成功回执进入续轮。未证明全部第三方工具的远端效果。
8. **记忆**。[场景测试](../server/tests/memory-scene-access.test.mjs) 区分账号空闲、日程与托管唤醒。记忆中心按需读取，核验来源和授权，忽略旧页面结果。未用真实 OB 或真实模型。

详见[角色证据](AGENT_CORE.md)、[记忆合同与测量](MEMORY.md)、[手动应用和性能](WEB_PERFORMANCE.md)。

## 发布阻断项

- **到期订单**。[入口](../小手机.html) 首次渲染后直接调用 completeDeliveries 和 completeShopDeliveries。用 Node vm 分别取这两个函数，在首页放入一笔角色付款配送中外卖和一笔未通知的非自购订单，均在时间 1 到期。用计数替身替代 save，时间 2 调用两函数，得到两条通知、两次保存尝试，零写入断言失败，退出 1。该探针没有写真实存档，也不能证明事务已提交。
- **缺当日留言计划**。每秒定时器进入 refreshPlannedDesktopNote，存在激活配置时先保存计划再生成。合成 [daily-flow](../server/tests/daily-flow.test.mjs) 验证空白日调用一次、已有留言不调用。有效习惯导入和其他自动事件也未证明零写入。
- 保留既有自动送达与自主行为。只读场景通过不能解除上述阻断。未改变原访问地址、缓存策略、账号设置或本人站点数据。未推送、开 PR、合入 main、迁移或部署。最新 PR 完整 CI 和 main CI 均未验证。

## 两组五问

| 日常审查 | 结论 | 精简审查 | 结论 |
| --- | --- | --- | --- |
| 目标是否达成 | 角色和记忆主路径有证据，启动、减量和首开保护未全部达标 | 能删除什么 | 删除首开回执核销和无条件清除会话标记，避免重复绘制时钟 |
| 是否过度防御 | 隐藏仍允许授权工作，离页才取消。保留工具前台确认 | 能合并什么 | 主动上下文、同次读取的授权批查、失败钱包恢复 |
| 是否补丁式修复 | 以持久事实核验回执。钱包恢复属性描述符，避免失败后默认钱包变成可保存字段 | 能简化什么 | 首页只读计数，列表增量追加，旧服务仍可返回完整视图 |
| 是否有无效抽象 | 复用业务仓库与任务领取表。未增通用总线和影子库 | 必须拆什么 | 角色资格、派发、业务保存与未知结果必须分开判断 |
| 拆分后是否简单 | generate 从 935 行降至 828 行，私聊文件整体仍增加，网页仍承担自动结算 | 不应动什么 | 存储地址、缓存、原文、授权、确认流程、真实回执和输出合同 |

代码量按 `git diff --shortstat 1407aed 8954086 -- 小手机.html frontend ai storage server/src snow-phone-music.cjs`。分线报告有交叉，未相加。

## 01 联验与测量

Node 24.13.0，npm 11.20.0，Playwright 1.58.2，Chromium 145.0.7632.6。根和 server 各执行 `npm ci --offline --no-audit --no-fund`，再执行 `npm --prefix server run build`，均退出 0。临时目录独立，账号、存档、浏览器上下文及供应商均为合成或本地替身。以下组有交集，不相加。

各组执行 `node --test --test-concurrency=2 --test-reporter=spec`，下列短名展开为 `server/tests/<短名>.test.mjs`。

- 组一 `agent-last-page agent-page-lifetime agent-slot agent-runtime daily-dispatch role-app-changes role-context-budget role-event-continuity role-state-recovery role-tool-receipt account-daily daily-flow agent-orchestration web-media-start web-settings-start account-browser memory-scene-access memory-browse memory-lifecycle memory-management ob-center ob-memory-center core-language tool-turns app-tool-policy private-wallet-transfer business-apps character-daily`。296/298，退出 1。沙箱出现 push_key_unavailable 和媒体暂存 local_configuration_failed。相同代码在沙箱外隔离复跑 `account-browser business-apps`，33/33，退出 0，包含前次未进入的子测试。
- 组二 `web-settings-start agent-page-lifetime agent-last-page character-output sdk-app-contract app-tool-executor payment-stats account-tool-boundaries memory-account-recall chat-context sense-chat contact-receipt archived-chat-browser` 加 `tests/memory-browser.cjs tests/behavior-settings.cjs`。475/475，退出 0。覆盖原文、语言、结构、工具接口、钱包回滚、归档和记忆页面。
- `npm run lint` 初次退出 1，两份测试共 9 处浏览器全局引用。显式引用后退出 0。最后复跑 `agent-page-lifetime web-settings-start`，4/4，退出 0。各组零跳过。未运行本地全量套件。

三条脚本均退出 0。每版 5 轮，单位为毫秒。短测 P95 即最大值，仅用于整合复核。分线长测见上述报告。

| 合成账号启动 P50 / P95 | 00 基线 | 94c2b42 | 01 整合 |
| --- | --- | --- | --- |
| 20 条首开 | 369.2 / 456.2 | 364.3 / 505.1 | 337.9 / 346.6 |
| 20 条刷新 | 314.7 / 328.4 | 300.6 / 313.9 | 265.1 / 280.9 |
| 5,085 条首开 | 362.3 / 382.9 | 368.3 / 420.4 | 337.4 / 378.8 |
| 5,085 条刷新 | 300.4 / 326.9 | 311.1 / 323.7 | 251.9 / 253.8 |

- `node scripts/measure-account-page.mjs 5` 使用同一服务及账号注入脚本轮换三版客户端。大档首开、刷新中位数相对 00 改善 6.9%、16.1%，均未到 20%。业务水位不变。
- `node scripts/measure-memory-account.mjs 5 5085 500 current` 的 Fastify 合成账号记忆首次和再次打开中位数为 33.5、31.5，图谱 38.5，搜索 224.9，管理 48.9。未在本次短测轮换记忆后端版本。
- `node scripts/measure-page.mjs 5` 的兼容大档启动 141，首次打开长聊天 55.4。大小档首开和刷新共 20 次，探针记录的存储写入尝试均为零，localStorage 与 IndexedDB 快照一致。03 分支单独出现的 removeItem 在这组未复现。

## 01 回退演练

本地标签 `snowphone/01-before-integration` 指向 `94c2b42`。独立目录与独立索引从该版本检出，用 `git diff --binary` 和 `git apply --index` 正向到 `8954086`，树为 `a08b554ab9842a352b40b319db1f0781b34b80c2`。逆向后为 `eded1e9feef5df21d67d43c08b52f848759fef72`，与回退点完全一致，无差异和未跟踪文件。首次检出未刷新独立索引，应用被拒绝。改用 `checkout-index -a -u` 并刷新索引后演练退出 0。只验证代码恢复，未操作数据库或用户浏览器。

---

## 历史记录（截至 94c2b42）

**结论为阶段通过，架构终验未通过，暂停发布。** 对照用户确认的八项职责和分层图，候选代码为 `4ebd190`，基线为 `1407aed`。以下证据来自本地代码与隔离合成数据。图中的方框按运行时职责核对，单有同名文件不计通过。

## 两条路径

- 角色行为从网页进入 [Fastify 账号入口](../server/src/core/account-gateway.ts)，在账号和角色授权范围内进入事件处理、角色调度、状态复核、上下文与决策。模型可选择工具，工具返回结果进入下一轮。持久化由业务模块确认。
- 用户直接操作应用时，认证后可走 [页面事务](../server/src/business/page-routes.ts) 和各应用仓库。手动记账、查看收藏、更新日历无需先请求模型。涉及生成的用户操作仍按能力读取模型配置。

## 八项职责验收

| 职责 | 当前证据 | 结论与剩余工作 |
| --- | --- | --- |
| Event Manager 事件管理 | [roleEvents](../server/src/core/agent-runtime.ts) 接收私聊来源、空闲、感知、习惯记录。应用变化按本轮授权筛选。 | 部分接入。日程领取和普通应用变化仍有独立入口，缺统一事件到完成回执的追踪。 |
| Agent Runtime 角色运行 | [AgentGate](../server/src/core/agent-resources.ts) 按账号仓库和角色协调排队、让位、取消。私聊入队后取消同角色过期主动联系，已发请求保留去重记录。 | 私聊和主动联系局部通过。需在同一场景验证多标签页、日程子任务、工具续轮与最后一页关闭。 |
| State Manager 状态管理 | [ProfileRepository](../server/src/business/profile-repository.ts) 提供活动、日程、授权和待处理记录。角色事件重新读取来源，业务事务成功后才确认写入。 | 未贯通。当前活动、目标和待办分布在不同业务模块。工具结果能驱动本轮对话，尚缺统一的角色任务状态和跨步骤恢复证据。 |
| Context Manager 上下文 | [ContextBuilder](../server/src/context.ts)、[私聊上下文](../server/src/business/chat-context.ts) 和记忆服务共同组装人设、世界书、消息与记忆。空闲和感知共用整条裁剪逻辑。 | 已覆盖私聊原文、来源和预算。主动联系仍有独立上下文，须逐场景核对所有获授权资料的选取。 |
| Decision Engine 决策 | [工具选择](../server/src/core/tool-selection.ts) 从已授权集合筛选。空闲与感知使用 [callOutreach](../server/src/core/sense-tool.ts) 保留发送和跳过选择。 | 部分接入。资格判断、日程规则与模型决策仍由各入口协调。未加额外裁判模型。 |
| Task Scheduler 任务调度 | [账号任务](../server/src/core/account-jobs.ts) 管理并发名额，等待日程子任务会临时释放父任务名额。[日程领取](../server/src/core/account-daily.ts) 使用任务凭据和现有重试限制。 | 未贯通。领取凭据用于检查与结算，生成请求未与同一任务在服务端绑定。需覆盖排队、恢复、撤权、跨日和结果未知时不重发。 |
| Tool Manager 工具管理 | [浏览器桥接](../server/src/core/browser-tool-bridge.ts)、[工具续轮](../server/src/b1/tool-turns.ts) 和 [私聊](../server/src/core/private-chat.ts) 复核权限、结果与预算。应用变化只能影响已获授权的工具。 | 本轮执行与回执路径有覆盖。跨轮角色目标回写仍需与状态管理一起验收。 |
| Memory Manager 记忆管理 | [MemoryService](../server/src/memory/service.ts) 协调召回、写入、更正、整理和摘要。合成测试覆盖来源变化、权限、断连、撤回和迟到响应。 | 记忆中心和已接入的私聊路径局部通过。账号空闲联系与托管唤醒是不同路径，尚需逐场景核实记忆使用边界。 |

## 服务与数据边界

- 文字、图片、语音合成和语音识别使用 [SQLite 配置仓库](../server/src/b2/repository.ts) 的能力配置与请求快照。设备密钥仍按原机制匹配。账号页取消与队列覆盖实际 `voice/tts`、`voice/stt`。草稿测试和配置目录保留原手动路径。
- 独立记忆系统保留短期上下文、中期检索、按角色划分的长期 OB、语义与混合检索、图谱。同一操作可复用读取，不跨账号、角色或版本持久缓存。
- 朋友圈与论坛、聊天与通话、现实感知、MCP 与插件、日历与日记、音乐与阅读、花园与钱包仍有部分业务逻辑在网页中。逐应用的手动操作与角色工具对照未全部完成。手动操作须保留独立通道和相同的数据校验。
- [业务持久化](../server/src/business/authority.ts)、角色记忆库、独立媒体与浏览器兼容存储保持现有边界。未修改访问地址、端口、缓存配置、存档结构或执行数据迁移。

## 发布阻断项

用全新 Chromium 上下文、合成账号和拦截接口对照原版与候选版。两版首次打开均可能核销本地事务回执，初始化 IndexedDB 媒体库或移除未固定的媒体缓存。缺少当日留言计划时，读取模型设置可重写本设备配置。钱包未初始化或到结算时间时，可能提交工资结算。见 [sqlite-page.js](../ai/sqlite-page.js) 的 `media.sync`、[客户端](../ai/core-client.js) 的 `reconcile`、[账号脚本](../server/src/core/account-page.ts) 的 `save` 和 [页面入口](../小手机.html) 的工资结算调用。

按数据保留要求，首开写入影响解决前不发布。不要清理站点数据或用本人账号复现。已发到供应商的请求只能尝试取消，不能保证上游停止执行或免计费。锁屏与切应用仅模拟了浏览器隐藏状态，系统冻结、强杀和真实网络断连尚不能承诺即时检测。关闭页面后未建立新的后台模型任务。缺少日程时沿用原有显示逻辑。

## 日常代码审计五问

1. **原始目标达成了吗？** 角色调度已覆盖私聊与主动联系，记忆首页等待明显减少。架构仍有上表缺口，启动耗时未达目标，不能据此宣称整体验收通过。
2. **有没有过度防御？** 隐藏页面曾直接打断私聊，现保留普通回复和定时任务。涉及交互的浏览器工具仍要求页面可见，权限、来源、回执和预算检查保留。
3. **有没有补丁式修复？** 删除独立的主动联系占用表，复用角色调度。解决同角色私聊等待 5 秒就失败的问题，未延长超时。摘要路径与完整列表服务不同页面，保留原完整读取合同。
4. **有没有无效抽象？** 六个存储工厂共享来源选择和 JSON 请求。未另建角色数据库、消息总线或额外模型。生产文件合计新增 680 行、删除 406 行，净增 274 行，整体减量目标仍未完成。
5. **拆分后是否更简单？** 桌面分页、角色来源复核、工具筛选和预算各有明确归属。网页入口仍承担多项业务，私聊主流程仍大，后续按真实依赖边界继续拆分。

## 代码精简专项五问

| 问题 | 处理与证据 |
| --- | --- |
| 能删除什么 | 已移除重复的存储来源判断、逐条消息来源扫描、逐气泡全表索引和每帧图谱标签排序。对照六个存储接口、重复编号和消息来源测试。 |
| 能合并什么 | 空闲和感知共用上下文大小控制，账号网关与账号页共用模型路径，整理和摘要复用断连信号。 |
| 能简化什么 | 记忆首页只读统计，收藏和信箱不取完整管理快照。聊天退出时跳过旧视图尺寸读取，桌面每轮只计算一次分页。 |
| 必须拆分什么 | 日程领取、生成、结算需同一身份贯通。将角色目标与待办的更新从各页面回调收回业务层，保留状态与真实回执的一致性。 |
| 不应该动什么 | 现有账号地址、缓存策略、原始档案、角色授权、确认流程、模型配置和输出合同。媒体二进制响应、未知写入回执和原有兼容入口继续保留。 |

## 性能对照

使用 `scripts/measure-page.mjs` 与本地标签 `snowphone/00-base`。Chromium 145.0.7632.6、390 × 844、全新上下文、回环服务、模拟记忆响应，首开和同上下文刷新各测一次。每版按 5 轮一组交替顺序，共 20 轮。基线和调整后依次列出中位数与第 95 百分位，单位为毫秒。网页脚本测量版本为 `a8ed742`，其后改动集中在账号注入和后端，不在本模拟页内。

| 样本与动作 | 启动至可读会话 | 首次打开记忆首页 | 重复打开记忆首页 |
| --- | --- | --- | --- |
| 20 条消息，4 条记忆，首次加载 | 195.5 / 220 → 194.5 / 215 | 31 / 34 → 31 / 32 | 31 / 33 → 31 / 33 |
| 同一小样本刷新 | 126.5 / 143 → 124.5 / 127 | 32 / 33 → 32 / 33 | 31.5 / 33 → 31 / 32 |
| 5,085 条消息，500 条记忆，首次加载 | 194.5 / 221 → 187.5 / 198 | 316 / 349 → 146.5 / 174 | 300 / 348 → 133.5 / 156 |
| 同一大样本刷新 | 127.5 / 149 → 113.5 / 232 | 305 / 346 → 136.5 / 152 | 291.5 / 330 → 130.5 / 147 |

大样本首次、重进记忆页中位等待分别减少 53.6%、55.5%。启动只减少 3.6%，低于 20% 目标。首轮刷新启动第 95 百分位升至 232 毫秒，第四组有 247 和 232 毫秒两次慢样本。单独复测同一大样本，各版 20 次，启动中位数 188 → 180.5 毫秒，刷新启动中位数 118 → 111 毫秒，第 95 百分位 137 → 127 毫秒。未重现首轮尾部回退，原因尚未确认。复测首次与重进记忆页的中位数分别为 313.5 → 143.5 和 295 → 127 毫秒。

这组测试走浏览器兼容存储，模拟数据没有旧密码键。虽观察到每次一次 `removeItem`，合成存档和书籍库前后相同。不能据此判断账号版首次打开零写入。账号版长聊天已有独立分批机制，不能将兼容版提速直接外推到手机账号版。

03 窗口用 1,000 条合成记忆和模拟 OB 交替测量 5 轮。相同记忆数量和锚点数量，完整视图与首页摘要的服务端中位耗时分别为 792.9 和 23.7 毫秒，SQL 语句数为 14,033 和 3,017，响应为 432,800 和 51 字节。摘要仍需一次 OB 扫描。04 窗口测得首屏资源少 3,448 字节，请求总数不变。未验证真机能耗、长时间锁屏、真实 OB 网络和所有详情页的性能目标。

## 本地验证与回退

使用 Node 24.13.0、npm 11.20.0、Playwright 1.58.2 选定的 Chromium 1208。根目录与 server 各执行 `npm ci --offline --no-audit --no-fund`。`npm --prefix server run build`、变更文件 ESLint 和 `git diff --check` 均退出 0。所有模型测试使用合成数据和本地提供商。各批有重复覆盖，不将下表相加。

| 范围 | 结果 |
| --- | --- |
| 00 基线与账号集成 | 基线 68 通过，账号集成 102 通过。 |
| 角色和语言 | 02 窗口三组 262 通过。总控语言、原文、结构、工具协议和预算 783 通过。 |
| 浏览器桥接 | 一次在改动中启动的测试进程使用旧构建和旧静态白名单，出现 `agent-runtime.js` 缺失和 `createDesktopLayout` 未定义。进程中止前记录 765 通过、360 失败，退出 1。重建并固定入口后，按互斥名称分组复跑 `browser-tool-bridge.test.mjs`，229、800、457 项分别通过。此组早于最后一次角色事件重构。 |
| 记忆、存储和网页 | 03 窗口管理 438、摘要 363 通过。断连及整理 302、摘要与图谱 12、六个存储工厂 67、04 窗口 38 通过。沙箱媒体硬链接 EPERM 初跑 60/67，隔离临时目录复跑成功。 |
| 最终角色事件路径 | 18 个文件首轮 547/548，沙箱初始化合成推送配置出现 `push_key_unavailable`，退出 1。隔离临时目录、同版本构建，补入后台与日程用例后 587/587 通过。 |
| 最新客户端和角色联动 | 联合上下文、应用变化、工具授权、私聊与记忆 58 项通过。另复测私聊签名、语音和图片回复、授权应用及取消 24 项通过。以上三组 669 项针对相同代码版本。 |

表中成功的定向复测均退出 0，零跳过。复现阶段失败项包括后台定时联系、关页中断、隐藏时习惯合并、日程续领、语音路由、同角色私聊优先、记忆断连和旧搜索覆盖。原有断言、超时和门槛保留。

复跑最终角色事件与授权用例时，在已安装锁定依赖并构建的隔离副本中运行以下命令。

```powershell
node --test --test-concurrency=1 server/tests/agent-runtime.test.mjs server/tests/account-jobs.test.mjs server/tests/sense-chat.test.mjs server/tests/outreach-apps.test.mjs server/tests/chat-context.test.mjs server/tests/account-tools.test.mjs server/tests/account-tool-boundaries.test.mjs server/tests/agent-orchestration.test.mjs server/tests/app-tool-policy.test.mjs server/tests/agent-budget.test.mjs server/tests/core-language.test.mjs server/tests/character-output.test.mjs server/tests/voice.test.mjs server/tests/image.test.mjs server/tests/sdk-app-contract.test.mjs server/tests/tool-turns.test.mjs server/tests/memory-management.test.mjs server/tests/memory-organize-disconnect.test.mjs server/tests/sense-browser.test.mjs server/tests/web-resume.test.mjs server/tests/account-daily.test.mjs
node --test --test-concurrency=1 server/tests/joint-context.test.mjs server/tests/mcp-package.test.mjs server/tests/private-forum-lookup.test.mjs server/tests/private-note-boundaries.test.mjs server/tests/private-action-map.test.mjs server/tests/midterm-private-chat.test.mjs server/tests/memory-account-recall.test.mjs
node --test --test-concurrency=1 --test-name-pattern="PRIVATE instant signed note in open chat|PRIVATE choose a voice reply|PRIVATE choose an image reply|PRIVATE gateway capability question|All authorized apps|cancels a pending synthetic handler|private model disconnect" server/tests/browser-tool-bridge.test.mjs
node scripts/measure-page.mjs 5 --base
node scripts/measure-page.mjs 5
```

本地集成分支为 `feature/architecture-01`。架构阶段检查点 `bc278d0` 仅记录版本。候选版 `4ebd190` 已在独立工作树做代码回退演练，整套差异正向应用后的 Git 树与候选版完全一致，逆向后与 `1407aed` 完全一致，索引和工作区均干净。回退按依赖逆序处理，记忆首页与服务端摘要、网页与静态资源白名单、角色调度与调用入口分别成套恢复。该演练没有启动真实服务、替换数据库或还原用户存档。

未向远端推送，未开 PR，未合入主分支。未执行本地全量套件。GitHub PR CI 及合入后 main CI 均未验证，最终合并仍需最新 PR 修订完整 CI 通过。
