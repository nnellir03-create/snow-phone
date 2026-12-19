# F3-04-B2c 六个被动应用反查

2026-12-17 · codex/f3-04 · 待 07 独立审查

07 已通过 B2b-R1。签收基线 bbad519f2c107e1e1029db004eee65b63afbe2a3，代码候选 1e8bb0f5f231ea377a1a4983e484328bf97f35d1，9 文件 +336 / −42。后续提交仅增加本报告。

## 入口和双重授权

默认关闭。仅隔离测试宿主构造器提供 syntheticPhoneRead，指定单个 app 和同步 allows(role,app) 范围检查，要求严格工具安全与隔离传输，与其他试点互斥。限定 synthetic-f3-phone。复用全局模型、原生协议、BrowserToolBridge 与 R2 权限 phone.inspect。角色、授权、绑定、版本和范围在执行中持续复核，撤销触发原有取消机制。仅允许一次 inspect_phone_app，定义中 app 为单一常量。非工具聊天保持直连，SDK 与旧路径互斥，不重放。

原页面先检查 behavior4、角色授权和反查范围。允许全部或恰好选中目标时才注册对应处理器。关闭、仅通讯、选错应用或未授权时试点不提供工具。执行时核对实时范围与已保存范围，沿用存档版本检查。试点隔离预览、阅读进度、音乐评论和表情检索。普通私聊人设和原有世界书上下文保留。服务端范围检查是合成宿主提供的独立门禁，实际浏览器设置仍由设备验证，未实现真实设备授权同步或存档真实性证明。

|目标|业务来源及结果|
|---|---|
|shopping|商城最新在前，限 roleId 和 char 收件人一致，最多四项。按现有 shopDeliveryStage 输出 preparing、shipped、delivered|
|takeout|当前角色最近四个外卖订单，仅允许五个业务状态|
|worldbook|已启用且角色列表为空或包含当前角色的书数，不返回条目|
|peek|当前角色模拟手机有无保存、照片和帖子数，不生成或刷新内容|
|games|仅报告 implemented 为 false|
|toys|仅报告 manualConnectionRequired 为 true，未连接外部设备|

成功回执附带 app，服务端核对目标后移除。按原始回执计量，严格校验摘要 JSON 类型、取值、键和规范序列化，拒绝重复键、额外文本、错误目标、无存档却有内容等矛盾。拒绝后不消耗操作，不发第二次请求。unavailable 不含摘要。保留单角色及全局默认并发 1、队列、步骤和总超时、请求与 Token 预算、单次及累计结果限制。

## 差异和边界

- server/src/core/app.ts、private-chat.ts 负责配置、隔离和路由。server/src/prompts.ts 增加自然英文只读指令。
- server/src/core/app-tool-policy.ts、browser-tool-bridge.ts 负责范围复核、定义投影、回执和严格模式结果校验。
- 小手机.html 调整原处理器和上下文选择，无 UI 改动。共享读取修复也适用于旧引擎。无法核实归属的历史记录会略过，例如缺少明确收件人或配送时间的商城记录、缺少角色列表的世界书。不会写回或迁移存档。
- server/tests/app-tool-guard.test.mjs、browser-tool-bridge.test.mjs、sdk-app-contract.test.mjs 覆盖摘要、防越权、资源、原页面和六种真实形状的协议夹具。无依赖、锁文件、F2 调度或计费变更。

## 本地合成验证

local-evidence/F304/F3-04-B2c/。Node 24.13.0、npm 11.20.0、Chromium 1208，复用本工作树两份锁文件 npm ci 环境。仅回环模拟模型、新浏览器上下文、临时数据库及隔离 OB 3.6.14。未运行远程 CI。

保留的首轮记录如下。

- prebuild.log 构建成功。before.log 修前 0/1，退出 1，短指令文本被误判为有效购物摘要。build1.log、initial.log 修后构建及 341/341 通过。
- pre-page.log 退出 1，普通聊天补入两本内置世界书。改为预置两条禁用合成记录，保留完整业务字段前后比较。pre-shop.log 退出 1，备货中订单错误返回空数组。改用实际阶段函数。
- page.log 21/24，退出 1。三条未授权场景的回复已显示但尚未落盘。分开记录显示耗时和等待存档，保留最终恰好一条回复的断言。special.log 146/146 通过。
- pre-tag.log 退出 1，缺少 app 的摘要被接收。成功回执增加目标核对后 build2.log、tag.log 构建及 17/17 通过。追加关闭范围及仅通讯的原页面验证。

最终候选全部退出 0，见 final-exits.txt。各组有重叠，不累加。

|检查|结果|日志|
|---|---|---|
|npm --prefix server run build|通过|final-build.log|
|B2c isolated 六目标纠正回执|6/6|final-repro.log|
|agent-resources|7/7|final-resources.log|
|B2c 专项|158/158|final-target2.log|
|SDK 合同|307/307|final-focused.log|
|八套关联|831/831|final-related.log|
|旧引擎及 SDK benchmark|各 1/1|final-legacy.log、final-sdk.log|
|npm run test:all 含静态检查|1093/1093（7 + 1075 + 6 + 5），零跳过|final-all.log|
|npm run test:memory|45/45，零跳过|final-memory.log|

专项用 node --test --test-name-pattern=B2c 运行 server/tests 下 app-tool-guard 和 browser-tool-bridge 两个 .test.mjs。关联去掉过滤并加入 agent-resources、sdk-app-contract、app-tool-policy、sdk-calendar、tool-turns、app-tool-audit。

专项包括原页面三协议 SSE 六个目标 × 新旧路径，以及 OpenAI 兼容模式每目标四类拒绝。成功任务实收两次模型 HTTP、一次工具执行、一次回执、一条回复。页面拒绝场景无工具定义、无派发、普通聊天一次 HTTP。桥层授权或范围不满足时直接拒绝工具任务，零模型 HTTP。另验错 ID、切换角色、撤权、取消、错误摘要后纠正、重复拒绝、队列溢出、过期和异常恢复。未发嵌套请求。只读前后比较购物、外卖、模拟手机、世界书和论坛存档。

## 旧引擎与 SDK 对照

final-target2.log 中原页面首段可见文本，单位毫秒，每格旧 / SDK，各一次。模拟页面缺 usage，不推算账单。

|协议|商城|外卖|世界书|模拟手机|游戏|玩具|
|---|---|---|---|---|---|---|
|OpenAI 兼容|82 / 72|88 / 80|87 / 70|100 / 80|83 / 83|99 / 90|
|Gemini 原生|84 / 100|79 / 85|98 / 71|83 / 90|81 / 85|79 / 86|
|Anthropic 原生|86 / 85|86 / 84|86 / 99|81 / 83|87 / 82|86 / 85|

单独用证据目录 phone.mjs 引用候选构建，SNOW_F304_BENCH 取 legacy、sdk 运行 node --test --test-name-pattern=benchmark。三协议 × JSON/SSE × 六目标 × 20，首任务单列，其余 719 个取分位数。phone-legacy.log、phone-sdk.log 及 bench-exits.txt 均成功。

|指标|旧引擎|SDK|
|---|---:|---:|
|任务 / 实际 HTTP|720 / 1440|720 / 1440|
|每任务固定输入 / 输出 Token|14 / 6|14 / 6|
|工具定义累计字节|641280|261000|
|首任务总耗时 ms|34.537|50.824|
|热任务 p50 / p95 ms|2.889 / 6.992|3.459 / 7.626|
|CPU 用户 / 系统 ms|2625 / 531|3328 / 734|
|RSS / 堆增量 B|92774400 / 49124616|97882112 / 49277624|
|结束活动 / 排队任务|0 / 0|0 / 0|

工具定义字节减少 59.3%，请求次数相同。新增维护成本主要在六类结果合同及双端范围检查。SDK 在本机略慢，内存增量较高。两组退出前均为两个 PipeWrap 和一个 Timeout，正常退出。同期有回归负载，不能外推云端容量或证明节费。F3-09 压力测试仍待后续验收。

## 回滚和交接

停止注入 syntheticPhoneRead，取消或排空在途任务，新任务按旧路径执行，不重放。若需连同共享读取修正一起回滚，可在隔离分支撤销代码提交或从签收基线重建。无数据迁移。未使用私人数据或真实付费模型，未触碰 F2-08 长测或 G2 云端。待 F2-08 合入后重新核对共享代码、模型、记忆、预算、调度、并发与入口并回归。未合并、推送、部署或进入 B2d。
