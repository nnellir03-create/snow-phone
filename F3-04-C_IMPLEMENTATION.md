# F3-04-C 服务端日历只读与浏览器对照

2026-12-17 · codex/f3-04 · 待 07 独立审查

B2d 签收与检查点 codex/f3-04-c-base 指向 37c4f36ae74bc27da5122d26eb9109ba6a09b4b9。C 候选 9345c66584c4f6c041839b2ce066e7dc4f27dc84，9 文件 +451 / −15。随后只提交本报告。

## 范围和实现

按 F3-04_PLAN.md 只验证 get_calendar_events，R2，calendar.read。默认关闭。没有切换近期事件、角色日程、花园、备忘录等其他工具，也未开放后台执行。保留原在线前台连接、Origin、会话、CSRF、角色与页面绑定、授权版本、操作 ID、模型配置、协议历史和资源门禁。模型不能选择执行位置、角色或版本。SDK 单工具路径不嵌套旧引擎。

- server/src/core/app.ts 限定 syntheticServerCalendar、syntheticCalendarPilot=true、严格安全、隔离传输、syntheticCharacterLife 及专用内存仓库同时存在。排除正式 authority、记忆配置、其他试点和后台任务。未改正式启动、安全条件、F1 或数据库结构。
- server/src/core/app-tool-executor.ts 复用 ProfileRepository 及 life.read(role,'calendar') 的业务事务。专用子类只构造 :memory: 库。锁定事务代次，任何业务写事务均保守地令在途版本失效，包括无关变更。无手写 SQL、无全用户视图。沿用原投影的可信行 ID 和角色字段，剔除空归属及 anniversary，不输出备注、ID 或其他载荷。按本地日期标签处理首尾、月末和闰年，原始记录先于同序循环记录，按日期时间排序并限制 600 UTF-8 字节。
- server/src/core/app-tool-policy.ts 共享原参数校验和试点能力标识。browser-tool-bridge.ts 在原操作授权后固定单一投影，派发前、读取后、续轮及等待中复核。服务端操作内部结算，所有外部回执均拒绝。失败、撤销或超时不改派页面。结果沿用严格合同和大小预算。
- server/src/core/private-chat.ts 限制两次模型和一次工具、零嵌套。小手机.html 继续用原页面连接，抑制无关预览及附加请求。服务端试点的页面不执行本地读取。没有 UI 修改。
- server/tests/calendar-trial.mjs、app-tool-executor.test.mjs、browser-tool-bridge.test.mjs 通过业务导入合成存档，运行原页面、桥与资源对照。无新依赖或锁文件改动。

本次保守限定已验证的 UTC、Asia/Hong_Kong、America/New_York 三个时区，要求原有时间开关提供有效且新鲜的样本。未自动开启时间设置。无样本或范围外时区拒绝本次服务端工具请求。样本及页面在线信号并非硬件证明。未测正式存档、持久化多进程并发或其他时区，不构成生产切换依据。

## 证据与回归

local-evidence/F304/F3-04-C/，Node 24.13.0、npm 11.20.0、Playwright 1.58.2 的 Chromium 1208，沿用两份锁文件 npm ci 环境。仅本机回环模拟提供方、隔离临时存储及测试 OB 3.6.14。无远端 CI 结论。

unit1.log 首次 2/3，退出 1。模拟 authority 缺少 repo，先触发 dailyManaged 类型错误。补齐合成引用后 page1.log 6/6，实际命中隔离断言。negative.log 29/29，新增首轮和续轮断流后 negative2.log 31/31。未放宽断言或超时。

候选全部退出 0，详见 verified-exits.txt。各组重叠，不累加。

|命令或范围|结果|日志|
|---|---|---|
|npm --prefix server run build|成功|verified-build.log|
|权限及资源|34/34、7/7|verified-guard.log、verified-resources.log|
|三协议原页面|3/3|verified-repro.log|
|C 专项|37/37|verified-target2.log|
|SDK 合同|307/307|verified-focused.log|
|十套关联|926/926|verified-related.log|
|双引擎合同基准|各 1/1|verified-legacy.log、verified-sdk.log|
|npm run test:all|1181/1181（7 + 1163 + 6 + 5），零跳过|verified-all.log|
|npm run test:memory|45/45，零跳过|verified-memory.log|

专项在 server/tests 下对 app-tool-executor、browser-tool-bridge 两个 .test.mjs 使用 node --test --test-name-pattern=F304C。关联去掉过滤并加入 business-life、agent-resources、sdk-app-contract、app-tool-policy、sdk-calendar、tool-turns、app-tool-guard、app-tool-audit。

- 日期与角色对照使用实际页面函数和相同业务投影，三个时区 × 九组参数，逐字段相等。覆盖跨年、2 月 29 日、月末跳过、同时间排序、无主、跨角色、纪念日、无效日期、Unicode、空态与截断。另拒绝超出 31 天、反序范围、非法字段和上限。
- 原页面端到端分别对同源合成档案执行页面与服务端两条路径，每一任务单一派发，无双读。每例实收两次模型 HTTP、一次角色日历读取、一条终态。校验浏览器与业务存档未变，出站文本无备注及未授权标记。
- 覆盖缺主数据、缺角色、越权参数、切角、撤权、取消、断连、错工具、伪造回执、读取前后版本漂移、重复尝试、单步超时、模型与结果预算、队列竞争与过期、聊天旁路和恢复。没有失败后隐式重试。试点复用全局及单角色默认并发 1。

## 开销对照

verified-target2.log 原页面 SSE，每格为浏览器 / 服务端。每协议每路径一次，首条回复延迟从输入提交到最终文字可见。两端模拟响应都缺少 usage，实际 Token 未知，不能据此推算费用。

|协议|可见延迟 ms|工具定义 B|页面日历 GET|页面回执 POST|
|---|---:|---:|---:|---:|
|OpenAI 兼容|210 / 95|1011 / 1011|1 / 0|1 / 0|
|Gemini 原生|95 / 94|1017 / 1017|1 / 0|1 / 0|
|Anthropic 原生|95 / 94|982 / 982|1 / 0|1 / 0|

补充基准首轮 compare.mjs 将同一内存库交给三个宿主管理，样本结束后清理失败，已单独终止本次残留进程，compare-page.log 退出 −1，数据弃用。compare2.mjs 改为每协议单独建库。由 server/tests 以标准输入运行 node --input-type=module --test-name-pattern="location comparison" -，CALENDAR_COMPARE 分别为 page、server。compare2-page.log、compare2-server.log 和 compare2-exits.txt 退出 0。

此基准用同源业务 GET 与预先核对的固定回执模拟页面往返，未计 Chromium 渲染与客户端计算。三协议各 30 次，去掉首项后取分位数，包含本机模型 HTTP 与工具执行。业务读取计数只含 calendar 视图。

|指标|页面往返模拟|服务端|
|---|---:|---:|
|任务 / 模型 HTTP / 日历读取|90 / 180 / 90|90 / 180 / 90|
|工具定义累计 B|90300|90300|
|首次总耗时 ms|122.61|98.89|
|热任务 p50 / p95 ms|11.42 / 20.24|11.38 / 20.75|
|CPU 用户 / 系统 ms|1703 / 391|1703 / 328|
|RSS / 堆增量 B|122130432 / 4824144|128253952 / 44320312|

每次成功读取少两次浏览器与宿主之间的请求，模型请求未减少。热任务 p95 无明显收益。同期回归和 GC 会影响测量，内存差值不能外推到 G2。双端日期逻辑需持续做等价测试。压力验收留在 F3-09。

## 回滚

取消或排空在途任务，关闭 syntheticServerCalendar，新任务继续走原浏览器试点。不得补发旧操作。可从 codex/f3-04-c-base 重建，或在独立分支逆序撤回文档和代码。无迁移。未合并、推送、部署，未接触真实存档、付费模型、F2-08 长测或 G2。当前 main 仍为 6df0e0f，F2-08 合入后另核对共享代码、模型、记忆、预算、调度与入口并回归。D1 待 C 独立审查通过后才开始。
