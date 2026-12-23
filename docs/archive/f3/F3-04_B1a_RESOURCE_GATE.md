# F3-04 B1a 资源门禁补充验收

2026-12-17 · codex/f3-04 · 申请 07 独立增量审查

原日历版本 4de50124f736aa1258c258b9d751b7dc9b6774db 已获 07 APPROVE，A 批 P3 已关闭。该结论仅覆盖原版。本次受审资源候选 **886ed6bd6b5eacf2a28d6bea72fc3742dde5bdeb**，8 文件增加 365 行、删除 10 行，报告另提。未进入 B1b。

## 复用审计

- private-chat.ts 已有单主机 4 个运行请求、2048 个 attempt 记录上限、重复尝试拒绝、首包和空闲超时、总超时及断连取消。复用总计时、取消控制器和 finally 清理。排队不占聊天名额。等待结束重新确认连接、授权和剩余容量。普通无工具对话直接使用原并发路径。带工具连接的请求在看到模型输出前无法区分是否要调工具，一律受限。
- browser-tool-bridge.ts 已有单连接互斥、连接过期、关闭清理、撤权检查、单操作默认 8 秒、回执路由 4096 B 包体限制和严格语义校验。增加按任务累计结果大小，在原校验后、登记接受前检查。任何超限均拒绝，原操作可在期限内接收一次合规回执。
- tool-turns.ts 已有 3 轮上限，前两轮各至多 3 个工具。sdk-single-tool.ts 保持最多 2 轮、1 次执行、零自动重试、零回退。保留 F3-03 的授权、确认与防重。没有启用复杂规划、新工具或后台。
- F2 的 wake-budget.ts 及后台调度仍由既有预算预留、派发和结算负责。新门禁不写费用账本，不另扣实际用量。F2-08 尚未合入，跨 F2/F3 统一准入和后台优先级联测仍待基线对齐，不能声称现阶段已限制所有进程之和。

## 新增保护

|位置|行为|
|---|---|
|server/src/core/agent-resources.ts|单 Fastify 主机内共享，按桥绑定的 roleRef 互斥。全局默认 1，主机构造参数 agentLimits.concurrency 可配 1–3。队列默认 4，可设 0–32，等待默认 5 秒，排队时前台优先，跳过已占用角色。到期和取消清理监听器及定时器。|
|server/src/core/app.ts、private-chat.ts|可信主机注入配置。现有私聊及通用语言路由共用同一入口。每次工具任务一个预算，返回、失败、取消都释放。无外部配置接口。|
|server/src/b1/client.ts|三协议原生请求体生成后、onDispatch 和发送前校验。每步从一次模型请求开始，含随后的工具批次，默认 20 秒，任务沿用默认 45 秒含等待。普通 3 步，复杂上限 5 仅作保护测试。现有模型总上限仍为 3。|
|server/src/core/browser-tool-bridge.ts|回执值 UTF-8 JSON 单次 3584 B、累计 8192 B，可从主机收紧。工具总数至多 6。|
|server/tests/agent-resources.test.mjs、browser-tool-bridge.test.mjs|独立门禁测试与真实 Fastify 路由、合成传输、实际浏览器对照。|
|F3-04_PLAN.md|补充 F3 全阶段要求、每批验收和 F3-09 共同压力验收指标。|

Token 预留默认 196608，按完整模型请求的 UTF-8 字节数加配置输出上限作保守估计，含工具、历史、原生字段和媒体。每轮按 usage 报告的更高值补足，重复快照不重复计量，缺失时保留预留。该值与费用统计分离。可能提前拒绝大附件。无法保证精确预测第三方分词或撤销已发生的供应商消耗。

嵌套预算独立。当前 SDK 和严格主机为零，旧非严格模式每任务最多准入一次已识别的论坛刷新或图片生成意图。按意图预留可能高于实际调用。旧浏览器内部的实际子请求尚无跨路由统一计量，本批没有接入这两项 SDK 能力。未来每个嵌套入口必须先完成独立实际请求和预算绑定。没有放宽 SDK 限制。

## 证据

本地目录 local-evidence/F304/B1a-R/。Node 24.13.0、npm 11.20.0、Chromium 1208、隔离 OB 3.6.14，沿用原双锁安装。无依赖和数据库变更。无远程 CI。首轮 rfirst.log 11/11，退出 0，后增加等待时取消和过期的集成验证。最终退出码见 exits.txt。

|命令或范围|结果|日志|
|---|---|---|
|npm --prefix server run build|退出 0|build.log|
|node --test server/tests/agent-resources.test.mjs|7/7|resources.log|
|node --test --test-name-pattern=B1a server/tests/browser-tool-bridge.test.mjs|16/16|target2.log|
|node --test server/tests/sdk-app-contract.test.mjs|307/307|focused.log|
|原 B1a 七文件加 agent-resources.test.mjs 经 node --test|453/453|related.log|
|npm run test:all|静态检查通过，基础 7、服务端 697、存储浏览器 6、服务端浏览器 5，合计 715/715|all.log|
|npm run test:memory|45/45|memory.log|

以上退出码均为 0，各范围重叠。资源专项覆盖同角色跨连接竞争、全局配置、前台优先、100 次排队取消和异常释放、步数和独立预算。实际接口覆盖令牌不足零发送、超时、模型次数、重复 attempt、队列溢出、取消和过期、普通聊天旁路、超限回执拒绝与恢复。保留 SQLite 实验性警告。

## 资源短测

另在证据目录运行 SNOW_F304_BENCH 分别设为 legacy 和 sdk 的 node --test --test-name-pattern=benchmark drain.mjs。直接给双日历隔离合同接入门禁，三协议 JSON/SSE 每项各重复 35 次，每进程 420 个串行任务。固定每任务 14 输入、6 输出 token，无缺失，无真实计费。首任务已加载模块，余 419 样本统计往返。对照日志 drain-legacy.log、drain-sdk.log。独立测试进程均退出 0。

|指标|旧引擎|SDK|
|---|---:|---:|
|本机实际 HTTP 主 / 子|840 / 0|840 / 0|
|累计工具字节|601300|300650|
|首任务 ms|30.78|36.18|
|往返 p50 / p95 ms|1.81 / 3.66|2.82 / 5.41|
|进程 CPU 用户 / 系统 ms|1204 / 313|1641 / 375|
|RSS 增量 B|84770816|85057536|
|heapUsed 增量 B|35862608|15683968|
|结束时运行 / 排队|0 / 0|0 / 0|

首轮 gated-*.log 在模拟 HTTP 服务关闭前观察到 21 个资源，故再取 drain-*.log 的 beforeExit 样本。两进程起始均为两个 PipeWrap，结束时 TCP 资源已清除，均剩两个 PipeWrap 和一个 Timeout。去掉门禁的 control.mjs 对照同样有一个 Timeout，详见 control.log。未定位该计时器来源，不作长期无泄漏承诺。页面原测试 target2.log 中近期查询首条可见延迟按 OpenAI、Gemini、Anthropic 顺序为旧 65/57/52 ms、SDK 120/53/54 ms，均为单次。另复跑全合同 legacy.log 和 sdk.log。短测含测试框架及 GC 波动，不代表 G2 容量或 F3-09 压力验收。

## 回退和审查边界

保持 SDK 默认关闭。关闭 SDK 不会解除共享资源保护。若需恢复原审查版本，先取消或排空任务，在独立副本定位到 4de5012，禁止通过切换引擎重放。资源门禁为新增强制验收项，退回旧版本不能按新标准放行。未触碰 F2-08 长测、G2 部署、真实归档或付费模型。未合并、推送、部署。待 07 复验和用户审批。
