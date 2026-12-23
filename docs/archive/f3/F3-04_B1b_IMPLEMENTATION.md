# F3-04 B1b 角色日程只读实施报告

2026-12-17 · codex/f3-04 · 待 07 独立审查

用户签收的 B1a 资源门禁基线为 08386e429ca2c148a68fa884c084fd0e57959102。本次代码候选 **adead88c495a8fb9fcbe5906e71c6a8af9d5aa66**，报告另提。3 文件增加 202 行、删除 110 行，主要为测试抽取和参数化。只申请验收 B1b。

## 实施边界

|文件|改动|
|---|---|
|server/src/core/app.ts|增加默认关闭的主机构造选项 syntheticSchedulePilot。要求严格策略，与日历试点互斥，复用现有隔离主机检查，须注入模拟传输。|
|server/src/core/private-chat.ts|只对绑定 synthetic-f3-schedule 的试点私聊工具连接生效。构建上下文前，从本次解析的输入移除浏览器附送的 characterActivity 副本，避免未授权或重复注入。按已授权定义取 get_character_schedule，缺失则在首个模型请求前拒绝。调用既有 runSingleTool。|
|server/tests/browser-tool-bridge.test.mjs|增加三协议原页面新旧对照、时段切换、跨日、权限及异常回执等用例，复用 B1a 的资源测试并分别运行。|

角色仍需 character.schedule.read。SDK 只可调用一次无参数工具。复用 BrowserToolBridge、原页面 readCharacterActivity 和严格回执格式。由浏览器按当地日期和设备当前小时选择一条活动，缺失或日期不符返回 unavailable，不补生成。原协议、模型、记忆与资源门禁保持不变。没有设置时间偏好、改写角色存档、增加 UI 或新增依赖。普通聊天与未命中试点的原有路径不变。未启用后台、规划或花园工具试点。

## 证据和局限

- 三协议各用独立 Chromium 上下文、Asia/Hong_Kong、合成角色和原页面。在 04:59:59 只能读到 00 时活动，05:00:00 切至 05 时活动。昨日计划不可用。另一角色有独立活动标记。SDK 首轮不包含活动，续轮只出现本时段内容或空态。范围只覆盖独立活动字段，不会重写用户原话或历史消息中的相同文本。
- 页面成功用例每次 2 次模拟模型传输，严格审计记录 1 次派发、1 次完成，1 次桥结果提交、1 条最终消息。事件、角色及日程、日期和共同数据读前读后一致，仅聊天本身保留消息。页面侧读取受浏览器可信边界约束。服务端可验证身份、状态及数据形状，不能独立证明格式合法的活动文本一定源自真实设备。
- 无日程权限且仅授日历时零模型出站。普通无调用回复一次。额外角色参数、错误工具、撤权、切换、取消不进入错误续轮。不可用状态夹带活动、额外未来字段、空字符串及错 ID 均拒绝，同一操作随后可提交一次合法空态，禁止二次消费。
- SDK 与旧引擎互斥。受既有全局默认 1、角色 1、SDK 2 请求 / 1 工具 / 0 嵌套约束。对日程独立复跑并发、排队溢出、取消、过期、重复 attempt、超时、Token 和回执拒绝、普通聊天旁路以及恢复。保留原 F3-02、F3-03 保护。

## 模型及资源成本

证据目录 local-evidence/F304/B1b/。原页面走模拟 SSE，target2.log 每格为旧引擎 / SDK 在 05 时的单次结果，旧链路含多个已授权定义。页面模拟响应未提供 usage，不估算真实费用。

|协议|两轮工具定义 UTF-8 字节|首次可见 ms|
|---|---:|---:|
|OpenAI compatible|4244 / 233|69 / 111|
|Gemini native|4088 / 239|67 / 65|
|Anthropic native|3954 / 204|50 / 49|

另用本机 HTTP 模拟服务运行 schedule.mjs，复用 B1a 资源短测，限定日程合同。SNOW_F304_BENCH 分别设为 legacy 和 sdk 后执行 node --test --test-name-pattern=benchmark schedule.mjs。三协议各 JSON 和 SSE，每组合 70 次，共 420 个串行任务。独立进程首样本已加载模块，余 419 样本统计分位。两次退出 0，详见 schedule-legacy.log 和 schedule-sdk.log。

|指标|旧引擎|SDK|
|---|---:|---:|
|本机实收主 HTTP / 子 HTTP|840 / 0|840 / 0|
|累计工具定义字节|189280|94640|
|固定输入 / 输出 token 每任务，缺失率 0%|14 / 6|14 / 6|
|首次任务 ms|39.73|43.38|
|总耗时 p50 / p95 ms|2.13 / 5.06|3.10 / 6.87|
|CPU 用户 / 系统 ms|1328 / 281|1547 / 438|
|RSS 增量 B|74039296|80703488|
|heapUsed 增量 B|4637864|22831832|
|排空后运行 / 等待|0 / 0|0 / 0|

两套合同首轮各发送同一单工具，SDK 续轮移除定义，字节减半，本次耗时和内存增量更高。短测包含框架与 GC 波动，不代表长期趋势、进程冷启动或云端容量。原页面验证真实应用处理器，本机 HTTP 合同使用注入的合成执行器。

### B1a P3 计时器补证

同一锁定 Node 版本，使用 --import ./exitprobe.mjs 在测试框架退出处理前采样，通过 async_hooks 捕获新增计时器调用栈。执行 node --import ./exitprobe.mjs --test --test-name-pattern="benchmark|empty" 分别传 empty.mjs 和 schedule.mjs（SDK），均退出 0。exit-empty.log、exit-schedule.log 都显示首先只剩两个 PipeWrap，随后 node:internal/test_runner/harness:268 的 process.exitHandler 调用 setInterval，后注册的 beforeExit 观察者才看到额外 Timeout。说明本次重现的这一项来自测试框架。建议 07 独立核对。无长期泄漏保证，F3-09 持续压力验收仍保留。

## 本地回归

Node 24.13.0、npm 11.20.0、锁定 Chromium 1208，沿用本工作树双锁安装。OB 3.6.14 使用隔离测试根。首轮页面 first.log 9/9，补充边界后 second.log 26/26，均退出 0。最终代码候选各命令退出码记录在 exits.txt，以下均为 0。测试范围重叠，不加总。SQLite 实验性警告保留。未运行远程 CI。

|命令或范围|结果|日志|
|---|---|---|
|npm --prefix server run build|通过|build.log|
|node --test server/tests/agent-resources.test.mjs|7/7|resources.log|
|node --test --test-name-pattern=B1b server/tests/browser-tool-bridge.test.mjs|26/26|target2.log|
|node --test server/tests/sdk-app-contract.test.mjs|307/307|focused.log|
|node --test 关联八文件|479/479|related.log|
|全合同计量 legacy 和 sdk|各 1/1|legacy.log、sdk.log|
|npm run test:all|静态检查通过，基础 7、服务端 723、存储浏览器 6、服务端浏览器 5，合计 741/741|all.log|
|npm run test:memory|45/45|memory.log|

关联文件位于 server/tests，后缀 .test.mjs，分别为 agent-resources、sdk-app-contract、app-tool-policy、browser-tool-bridge、sdk-calendar、tool-turns、app-tool-guard、app-tool-audit。

## 回退与待审范围

关闭 syntheticSchedulePilot 对新任务生效，原连接先排空或取消，禁止跨引擎重放。代码回退可从 08386e4 建独立副本，或在独立分支撤回 adead88。无数据迁移。主线本机仍为 6df0e0f，F2-08 对齐后需复查共享代码、模型、记忆、预算、启动及统一资源协调。未验证真实供应商、正式存档或云端容量。未操作长测与 G2。未合并、推送、部署或进入 B1c。
