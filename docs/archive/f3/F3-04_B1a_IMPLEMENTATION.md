# F3-04 B1a 日历只读实施与审批申请

2026-12-17 · codex/f3-04 · 待 07 独立审查及用户签收

A 批已由 07 APPROVE，用户签收。基线 3f381483cf2ef24e95630ab920f7b32242121dbb，候选 **4eef241122864943dc7287dbcc32f07cf68fa5a8**，报告另提。5 个文件增加 79 行、删除 22 行。仅申请验收 B1a 及 A 批 P3 回归。

## 执行范围

|主机选项 syntheticCalendarPilot|SDK 行为|
|---|---|
|省略或 false|关闭，沿用旧链路|
|true|保留 get_calendar_events 范围查询，拒绝近期查询|
|get_upcoming_events 字符串|仅近期查询，要求 syntheticToolSecurity 和隔离 mock transport。无有效时间上下文时在模型请求前失败|

两种 SDK 模式都限定私聊中绑定的 synthetic-f3-calendar 角色，仍须 calendar.read。选项由隔离主机构造时指定，用户输入、模型和页面没有切换入口。每任务固定一个工具，无自动意图选择或多步骤规划。未改普通角色的原有授权路径。保持默认关闭，未接入后台、真实角色、付费模型或正式存档。

近期读取以浏览器现有时间上下文为准。有效时间缺失时不猜日期，不退回旧引擎。成功夹具显式启用已有 behavior2 和 behavior4，真实用户设置不变。服务端基于派发时刻和本次 UTC 偏移校验窗口。设备上报的偏移并非可信定位，跨午夜不一致时可能拒收，未覆盖跨 DST 的长时悬挂。

## 文件与证据

- server/src/core/app.ts 扩展默认关闭的隔离主机选项，强制近期模式使用严格策略。
- server/src/core/private-chat.ts 保留角色判定、动态授权和记忆检查，新增时间检查并选择固定日历操作。
- server/src/b1/sdk-calendar.ts 从受权定义中仅取指定名称，复用单工具适配器。原 runCalendar 保留范围查询语义。
- server/tests/browser-tool-bridge.test.mjs 增加 Chromium 原页面旧引擎与 SDK 对照、主机约束、缺时、错工具、在途撤权、错误回执和重复提交验证。
- server/tests/sdk-app-contract.test.mjs 针对 07 的 A 批 P3，改用每轮动态读取所属角色的当前授权，在合成执行器内撤权后断言不再续轮。未改正式授权规则。

BrowserToolBridge 及策略现有逻辑已满足本批需要，未新增选择服务、路由或依赖。无 UI、锁文件、模型配置、F2 预算与调度改动。

## 首轮异常和复验

本地证据目录 local-evidence/F304/B1a/。保留失败日志。以下均为本机结果，无远程 CI。

1. repro.log 在 A 批静态回调上加 midRevoke，退出 1。三协议 JSON/SSE 共六例预期拒绝却成功，连同六个父测试计为 12 失败。修订后 bfirst.log 371/371，退出 0。最终 focused.log 六例均通过，撤权后仅首轮 HTTP，一次合成执行。
2. 加入缺时拒绝后 target.log 8/11，退出 1。三种协议的成功夹具均未开启时间上下文，实际返回 invalid_time_context，零模型请求。只为新对照夹具开启已有时间偏好。保留独立缺时拒绝用例、全部断言及超时，target2.log 11/11。
3. 原页面使用 Asia/Hong_Kong、隔离存档和模拟 SSE。近期窗口内放入其他角色和无主事件，结果只含两条本人授权事件，不带备注。分别核对一个结果提交、一次严格派发和完成、两次 transport 调用、一条最终消息。events、couples、date、roles 前后相同。聊天本身保留收发消息。范围查询原路径继续验证截断。跨年、闰日和日期边界由关联策略测试覆盖。
4. 近期错误回执含跨年超窗及单个过期日期，均返回 400，模型请求保持一次。随后同一操作合法空态可完成，重交被拒绝。撤权后迟到回执被拒绝，错工具无派发。没有扩大写权限。

## 性能与成本

原页面 target2.log 每格为旧引擎 / SDK，单次样本，仅供定位。此处统计注入 transport，未把它记作真实 HTTP。

|协议|近期查询全部轮次工具定义字节|首次可见 ms|
|---|---:|---:|
|OpenAI compatible|4244 / 436|71 / 106|
|Gemini native|4088 / 442|61 / 60|
|Anthropic native|3954 / 407|55 / 54|

另用证据目录 calendar-benchmark.mjs 运行双日历合同。基于候选合同夹具，限定前两项并重复 35 次，三协议分别 JSON/SSE。分别设置 SNOW_F304_BENCH 为 legacy 和 sdk 后执行 node --test --test-name-pattern=benchmark calendar-benchmark.mjs。日志 calendar-legacy.log、calendar-sdk.log 各退出 0。每引擎单独进程 420 任务，按本机 HTTP 服务实际收包统计。首任务在模块加载后开始，余 419 样本计算分位。未量整机冷启动。

|指标|旧引擎|SDK|
|---|---:|---:|
|实际主 HTTP / 子 HTTP|840 / 0|840 / 0|
|tools 数组累计 UTF-8 字节|601300|300650|
|每任务固定输入 / 输出 token|14 / 6|14 / 6|
|首次任务 ms|31.55|51.49|
|总耗时 p50 / p95 ms|2.47 / 4.61|4.12 / 7.91|
|RSS 增量 B|86011904|85876736|
|heapUsed 增量 B|50171224|11457800|

两引擎合同首轮均只有一个定义，SDK 续轮省去工具，定义体积减半。页面旧链路另含其他授权工具。合同样本缺失用量 0%，页面模拟响应缺失 100%，均不能外推真实费用。SDK 编排增加耗时。内存是进程前后差，受 GC 和并发回归负载影响，不能据一次测量断言节省。无真实档案差异测量。

## 最终候选回归

沿用 A 批双锁安装，Node 24.13.0、npm 11.20.0、Playwright Chromium 1208，记忆套件使用隔离 OB 3.6.14。退出码汇总 exits.txt。用例交叉覆盖，不相加。

|命令|结果|退出码|日志|
|---|---|---|---|
|npm --prefix server run build|通过|0|build.log|
|node --test --test-name-pattern=B1a server/tests/browser-tool-bridge.test.mjs|11/11|0|target2.log|
|node --test server/tests/sdk-app-contract.test.mjs|307/307|0|focused.log|
|node --test 关联七文件|441/441|0|related.log|
|npm run test:all|静态检查通过，基础 7、服务端 685、存储浏览器 6、服务端浏览器 5，703/703|0|all.log|
|npm run test:memory|45/45|0|memory.log|

关联测试位于 server/tests，均以 .test.mjs 结尾，包括 sdk-app-contract、app-tool-policy、browser-tool-bridge、sdk-calendar、tool-turns、app-tool-guard、app-tool-audit。另复跑 A 批全矩阵计量 legacy.log、sdk.log 各退出 0。SQLite 实验性警告保留。

## 回退与审批

隔离主机不设置试点即关闭，恢复 true 仅保留原范围试点。先结束或取消在途连接，新任务使用新配置，不跨引擎重放。代码级恢复可在独立分支撤回 4eef241，或从 A 批 SHA 建立副本，无数据库迁移。main 本地仍为 6df0e0f。F2-08 合入后需另核对共享代码、全局模型、记忆、预算、调度和启动并重新回归。未触碰长测和云端。未合并、推送、部署。等待 07 和用户审批，未实施 B1b。
