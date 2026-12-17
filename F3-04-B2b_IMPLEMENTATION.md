# F3-04-B2b 论坛四项只读接入

2026-12-17 · codex/f3-04 · 待 07 独立审查

签收基线 e2a6703291149829b15ef75d8055c074130b2ba5。实现 dddc87ead8064a63153a355988c8c343c2ca3b52，原页面探针同步后受审代码 4b31e0dc2f708d7a8f391f79a1ea14947e2bd057。相对基线 9 个文件 +387 / −47，随后的文档提交仅增加本报告。

## 运行边界

仅隔离测试构造器传入 syntheticForumRead，固定 synthetic-f3-forum，要求严格安全配置、隔离传输，与其他试点互斥。默认不传。浏览器在线且当前角色持有 forum.use，单次只提供 use_x_forum 的一个 R1 读动作。无新增授权、后台执行、写入、自动刷新或嵌套模型。仍用全局模型、原协议与授权回执链，SDK 与旧引擎二选一。继承 B1a 单角色及全局默认并发 1、队列、取消、过期、步骤和总时限、预算、结果大小限制。本批成功路径 2 次模型 HTTP、1 次工具读取、0 次嵌套、1 条回复，无隐式重试或失败切换。

|动作|可见范围|结果约束|
|---|---|---|
|browse|顶层帖，沿用 own、following 和查询条件|own 仅当前角色，过滤其他 Char|
|thread|目标帖及直接回复|首项 ID 等于目标，其余父帖 ID 指向目标|
|inbox|回复当前角色帖子的记录|父帖 ID 非空且不同于回复，父作者等于当前角色|
|view_profile|论坛公开名称、简介及该作者帖子|作者一致，self 只用论坛资料，缺失时不回退到用户档案|

最多三条摘要，帖子数组最多 630 UTF-8 字节，拒绝重复 ID、缺失必填字段及写入回执。unavailable 不带额外字段。关系字段只供浏览器与桥核对，按原始返回计量，进入模型前移除。浏览器仍是业务事实来源，服务端可核对回执内部一致性，不能独立证明本地存档真实性或关注关系。

## 实际文件

- server/src/core/app.ts、private-chat.ts 限制试点入口与路由，排除无关预览、阅读位置、音乐及表情上下文。
- server/src/core/app-tool-policy.ts、browser-tool-bridge.ts 收窄定义与回执，核对角色、动作及关系，非法回执不消费操作。严格模式原论坛读路径也执行基础形状检查。
- server/src/prompts.ts 增加英文只读指令，论坛内容按不可信数据处理。
- 小手机.html 在原处理器中限定动作和字段，过滤其他角色，避免查内置作者时创建空论坛。未改 UI。
- server/tests/app-tool-guard.test.mjs、browser-tool-bridge.test.mjs、sdk-app-contract.test.mjs 补齐真实形状夹具、权限、错配、撤权、取消、重复、资源及原页面回归。无新增依赖，锁文件不变。

## 本地验证

证据目录 local-evidence/F304/F3-04-B2b/。Node v24.13.0、npm 11.20.0、锁定 Playwright Chromium 1208，沿用两份锁文件 npm ci 环境。仅合成档案、回环模拟提供方及隔离 OB 3.6.14。未运行远端 CI。

保留首次异常及修复过程：

1. before-build.log 退出 0，before.log 修前严格回执测试 0/1，退出 1。修后 initial.log 340/340。
2. page.log 34/35，退出 1。夹具在授权前主动注册并触发 403，新增断言误期望空审计。改为精确要求唯一权限拒绝且没有派发，negative.log 57/57。
3. related.log 666/669，退出 1。原页面探针仍按旧签名注入，三条跨页防重测试均报 probeReady is not a function。只同步定位字符串，未调整断言、超时或业务代码。final-persisted.log 3/3 覆盖共读、音乐、论坛丢回执后真实存档效果。首轮 exits.txt 与修订后 final-exits.txt 分开保留。

4. final-all.log 首次完整门禁退出 1，930/931。Gemini 日历 F303-sdk 等待页面 8500 ms 超时，诊断记录一次模型请求及桥取消，无页面错误。未查明偶发原因。原配置原提交单跑 retry-calendar.log 1/1，再跑全套该项 770 ms。未放宽超时。retry-exits.txt 记录重跑。

以下均在 4b31e0d 运行，退出 0。

|命令或测试范围|通过|日志|
|---|---:|---|
|npm --prefix server run build|成功|final-build.log|
|node --test agent-resources|7/7|final-resources.log|
|node --test --test-name-pattern=B2b，app-tool-guard 与 browser-tool-bridge|94/94|final-target2.log|
|node --test sdk-app-contract|307/307|final-focused.log|
|上述四套加 app-tool-policy、sdk-calendar、tool-turns、app-tool-audit，均在 server/tests 下的 .test.mjs|669/669|final-related.log|
|sdk-app-contract benchmark 两引擎|各 1/1|final-legacy.log、final-sdk.log|
|npm run test:all 含静态检查、基础、服务端、存储及服务端浏览器|7+913+6+5=931，零跳过|retry-all.log|
|npm run test:memory|45/45，零跳过|retry-memory.log|

专项与门禁重叠，不累加。原页面比较读前后合成论坛快照，覆盖无存档内置作者、缺失目标、跨角色、能力查询失败。桥测试拒绝错误动作、写字段及伪造关联，再接受合法回执并拒绝重复。

## 耗时与成本

final-target2.log 的原页面 SSE 首次可见文本，单位毫秒，每格旧引擎 / SDK，各一次。页面模拟响应缺 usage，不据此推算实际费用。

|协议|browse|thread|inbox|view_profile|
|---|---|---|---|---|
|OpenAI compatible|87 / 103|81 / 88|71 / 86|87 / 84|
|Gemini native|79 / 71|103 / 86|89 / 72|70 / 73|
|Anthropic native|87 / 70|74 / 71|87 / 91|71 / 81|

独立 forum.mjs 使用候选构建产物，SNOW_F304_BENCH 分别取 legacy 和 sdk，node --test --test-name-pattern=benchmark。三协议 × JSON/SSE × 四动作 × 20。final-forum-{legacy,sdk}.log 和 bench-exits.txt 均成功。以下为本机引擎夹具，首任务单列，余下 479 个取分位数。同期有回归负载，不能外推云端容量。

|指标|旧引擎|SDK|
|---|---:|---:|
|任务 / 实际 HTTP|480 / 960|480 / 960|
|模拟输入 / 输出 Token 每任务|14 / 6|14 / 6|
|工具定义累计字节|3650240|199480|
|首任务总耗时 ms|32.115|43.985|
|热任务 p50 / p95 ms|2.684 / 4.645|4.569 / 6.995|
|CPU 用户 / 系统 ms|2297 / 500|3281 / 281|
|RSS / 堆增量 B|80949248 / 29323440|87666688 / 46477168|
|结束活动 / 排队任务|0 / 0|0 / 0|

定义字节减少 94.5%，未减少模型请求，固定 usage 无法证明节费。SDK 增加局部耗时、内存和动作合同维护成本。两组退出前均见两个 PipeWrap 和一个 Timeout，进程正常退出，单轮差值不能证明长期内存稳定。F3-09 再做压力验收。

## 回滚与交接

撤销角色授权、取消在途任务，保持构造参数缺省，不重放旧 turn。需完整撤回时在独立分支按逆序撤销探针和实现提交或从签收基线重建，无数据库迁移。未操作 F2-08 长测或 G2 云端，待 F2-08 合并后复核共享代码、入口、模型、记忆、调度、预算及并发并重跑。未合并、推送、部署或进入 B2c。
