# F3-04-B1c 花园状态及任务只读接入

2026-12-17 · codex/f3-04 · 待 07 独立审查

B1b-R1 原 P2-01 经 07 独立复验关闭，用户已签收。基线 **9c5416822c9d42125a1474b3d283a39e248b8bf3**，受审候选 **39ece83d6d04e7cb5c4bbc6f12a14221da079f27**，实施报告另提。代码和测试 5 文件增加 154 行、删除 26 行。

## 审批范围

|操作|成功结果|空态|授权|
|---|---|---|---|
|get_garden_status|保存的品种、健康度、照料进度和目标，来源须为 saved_state|plant 为 null|garden.read，R1|
|get_garden_tasks|浏览器本地当日任务、目标和已完成数|tasks 为空数组|garden.read，R1|

两项均沿用原页面设备处理器，浏览器须在线。默认关闭。隔离主机可通过 syntheticGardenPilot 指定上表一个名称，须同时启用严格策略并使用模拟传输。日历及日程试点与之互斥。仅私聊工具连接绑定 synthetic-f3-garden 时进入 SDK 路径。角色必须拥有 garden.read，其他授权不能替代。每次只向模型提供一个无参数工具，拒绝越权指定角色或换成另一项读取。普通角色沿用原链路。无自动选择、无跨引擎降级、无嵌套生成。

## 修改清单

- server/src/core/app.ts 校验可选的隔离主机开关和互斥条件。
- server/src/core/private-chat.ts 按已绑定角色和主机选择提取一项已授权定义，复用日程的单工具执行入口及动态权限检查。
- server/src/core/app-tool-policy.ts 严格模式下验证成功状态的品种属于原页面九种植物，并拒绝同一回执内重复任务标识。保留已有来源、范围、目标、空态和完成数规则。
- server/tests/app-tool-guard.test.mjs 为重复任务和未知品种建立修前失败用例及合法对照。
- server/tests/browser-tool-bridge.test.mjs 增加两种花园读取的三协议原页面对照、权限和异常回执测试，扩展既有资源用例。

未修改小手机.html、浏览器存档、UI、依赖、锁文件、模型配置、F2 调度和预算。无数据迁移、后台工具或新增写入。服务端品种集合需要随原页面 gardenPlants 同步。严格校验能识别结构和字段矛盾，不能独立证明浏览器提交的每个合法值来自真实记录。

## 实际页面和异常验证

- Chromium 独立上下文使用 Asia/Hong_Kong，时间固定在 2025-01-04 00:01。第一角色保存柠檬树，另一角色保存玫瑰和独立历史。把生长时刻设在前一天，验证仍原样读取 83 健康度、3/8 进度。检查操作前、结果提交时和回复后共同空间一致，未推进生长、浇水、重置记录或发奖。
- 任务样本在午夜前 1 毫秒记录修剪，午夜时刻记录擦灰，之后两次浇水。实际读到浇水 1/1、擦灰 1/2、修剪 0/2。昨日记录与其他角色记录均不计入，空盆即使有历史也返回空态。SDK 出站不含原始照料历史、生长时刻或另一角色的玫瑰。
- 三协议每项各测旧引擎、SDK、SDK 空盆。每例注入传输收到两次模型请求，审计一次派发、一次完成，桥一次结果提交，页面一条最终回复。日历、角色、日期、共同空间不变。聊天原有收发消息正常留存。
- 两工具分别验证无权零模型调用、同权限下换工具、附带角色参数、撤权、切换、取消、普通文本和错误回执。空态矛盾、重复任务、超目标、未知品种、错误来源、额外字段等返回 400，错误 ID 返回 409。无效结果没有触发续轮，原操作可接受一次合法空态，随后重复被拒绝。
- 资源门禁复用既有单角色与全局默认 1、最多 2 次模型请求、1 次工具执行及零嵌套。两项均覆盖 Token、步超时、请求上限、并发、普通聊天旁路、溢出、等待过期、取消、重复尝试、超限回执和恢复。

## 修前与首轮记录

日志根 local-evidence/F304/F3-04-B1c/。base-build.log 退出 0。before.log 为在原代码运行 node --test --test-name-pattern=B1c server/tests/app-tool-guard.test.mjs，退出 1，两个反例均误收。修订后 build1.log 退出 0，first.log 两项校验通过，但 18 个页面用例在授权确认阶段失败，退出 1。首轮夹具采用 2027-01-02，浏览器时钟超前于服务端签发的授权期限。改用同一任务组合的固定历史日期，保留跨午夜边界和全部权限、超时及断言。second.log 20/20 退出 0。negative.log 37/37 退出 0，含既有 B1a、B1b 资源对照。

## 性能与资源

原页面模拟 SSE，target2.log 每格为旧引擎 / SDK，各一例非空样本。旧引擎页面包含其他授权定义，SDK 只提供本轮读取。页面模拟响应缺失 usage 比例 100%。

|协议|状态定义 B|任务定义 B|状态首次可见 ms|任务首次可见 ms|
|---|---:|---:|---:|---:|
|OpenAI compatible|4244 / 210|4244 / 236|57 / 105|49 / 53|
|Gemini native|4088 / 216|4088 / 242|52 / 60|44 / 60|
|Anthropic native|3954 / 181|3954 / 207|54 / 54|47 / 51|

在证据目录分别设置 SNOW_F304_BENCH 为 legacy 和 sdk，执行 node --test --test-name-pattern=benchmark garden.mjs。使用带门禁的本机 HTTP 模拟提供方和合成执行器。两项工具、三协议、JSON 和 SSE，每种组合 35 次。每引擎独立进程 420 任务，首项在模块加载后开始，余 419 样本计算分位。日志 garden-legacy.log、garden-sdk.log 各退出 0。

|指标|旧引擎|SDK|
|---|---:|---:|
|实际本机 HTTP 主 / 子|840 / 0|840 / 0|
|工具定义累计 UTF-8 B|180880|90440|
|每任务固定输入 / 输出 token，缺失率 0%|14 / 6|14 / 6|
|首次任务 ms|32.84|37.80|
|总耗时 p50 / p95 ms|1.68 / 4.10|2.39 / 5.81|
|CPU 用户 / 系统 ms|1032 / 282|1422 / 328|
|RSS 增量 B|82976768|81494016|
|heapUsed 增量 B|34971720|18574496|
|结束时运行 / 等待|0 / 0|0 / 0|

单工具合同对照中续轮省去定义，累计字节减半。SDK 增加耗时。内存增量受 GC 和框架影响，不能据此承诺长期节省。退出采样均有两个 PipeWrap 与一个 Timeout，形态同 B1b 退出观察。未测真实供应商、进程冷启动、长期压力或真实费用，F3-09 终验保留。

## 候选回归

锁定 Node 24.13.0、npm 11.20.0、Playwright Chromium 1208，沿用该工作树双锁安装，隔离 OB 3.6.14。本地合成验证，未运行远程 CI。退出码汇总 exits.txt，范围重叠不相加。保留 SQLite 实验性警告。

|命令或范围|结果|退出码|日志|
|---|---|---|---|
|npm --prefix server run build|通过|0|build.log|
|node --test server/tests/agent-resources.test.mjs|7/7|0|resources.log|
|node --test --test-name-pattern=B1c server/tests/app-tool-guard.test.mjs server/tests/browser-tool-bridge.test.mjs|47/47|0|target2.log|
|node --test server/tests/sdk-app-contract.test.mjs|307/307|0|focused.log|
|node --test 关联八文件|531/531|0|related.log|
|全合同计量 legacy 和 sdk|各 1/1|各 0|legacy.log、sdk.log|
|npm run test:all|静态检查通过，基础 7、服务端 775、存储浏览器 6、服务端浏览器 5，合计 793/793|0|all.log|
|npm run test:memory|45/45|0|memory.log|

关联文件位于 server/tests，后缀 .test.mjs，包括 agent-resources、sdk-app-contract、app-tool-policy、browser-tool-bridge、sdk-calendar、tool-turns、app-tool-guard 和 app-tool-audit。

## 回退与后续

隔离主机省略 syntheticGardenPilot，先排空或取消在途任务，新任务不再进入花园 SDK 路径，不重放。关闭试点仍保留严格回执检查。完整代码回退可在独立副本从 9c54168 恢复，会重新带回两个已知校验缺口。无迁移。主线仍为 6df0e0f，F2-08 合入后核对共享代码、模型、记忆、预算、启动和统一资源协调并回归。未触碰 F2-08 长测、G2、正式数据库、私人存档或付费模型。未合并、推送、部署或推进 B2。等待 07 独立审查及用户签收。
