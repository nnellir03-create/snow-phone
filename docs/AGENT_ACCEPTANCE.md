# 角色架构验收与代码审查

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
