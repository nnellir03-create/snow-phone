# F3-03 工具权限与安全控制实施报告

2026-12-17 · 本地候选 · 供 07 独立审查

**结论**　现有 11 个工具、9 个具名权限已经接入动作分类。逐次确认、跨页撤权联动、写入防重及严格审计仅在隔离宿主显式启用。正式入口仍按原授权方式运行。没有新增工具、交互界面、后台执行权限或供应商请求路径。

## 基线与恢复

- 07 批准的 F3-02 实现为 6ab41680e631d8d65e375d6414c67dfc7b233ece。最终 13ff4495ff0d78f7bcc68a70c1c1a26a652628d3 只追加 F3-02_IMPLEMENTATION.md。原树干净，建立本地引用 refs/checkpoints/f3-03 指向最终提交。
- 以 git clone --no-local --single-branch 独立恢复，git fsck --full 退出 0，恢复树干净，树对象 3d96ffe648b1002c75d900dcf2daa2ceb47e2d3c。随后用 git worktree add 建立独立 codex/f3-03 工作树。本地 Git 作者按上一批使用一次性 Codex 身份，不改全局配置。
- 实现候选 b331e727c9dd63c3df9b34b9d596a6bba3f94530，报告另提交。git diff --stat 13ff449 b331e72 共 12 个文件，增加 610 行、删除 55 行。无依赖或锁文件变化。未改正式数据库、存档、OB Vault、F2 调度、模型选择、预算或计费。未合并、推送或部署。

## 修改清单

|文件|变更|
|---|---|
|server/src/core/app-tool-policy.ts|复用权限注册表，按工具和动作分级，解析参数，补充回执语义校验和授权变更通知。严格模式下同会话同角色的其他页也同步撤权|
|server/src/core/app-tool-guard.ts（新增）|一次性挑战、目标版本复核、意图占位及成功与未知状态|
|server/src/core/app-tool-audit.ts（新增）|请求级随机跟踪号、受控工具名、动作、级别、阶段、原因码与耗时|
|server/src/core/app.ts|为隔离测试接入 syntheticToolSecurity 和本机审计接收器。未传该选项即关闭|
|server/src/core/browser-tool-bridge.ts|按阶段复核、联动取消、回执消费、论坛操作绑定及防重，保留单批写上限|
|server/src/core/private-chat.ts|只向工具桥传 turnId 和 attemptId，避免工具事件复制整份请求|
|server/src/business/social-routes.ts、ai/core-client.js、小手机.html|工具专用社交读取透传并核验 connectionId 和 operationId。页面仅改原有工具执行函数参数，不改 DOM、样式、文案和操作界面|
|server/tests/app-tool-guard.test.mjs、server/tests/app-tool-audit.test.mjs（新增）|动作表双向覆盖、授权、并发、生命周期、确认、防重、恶意参数和日志测试|
|server/tests/browser-tool-bridge.test.mjs|三协议严格日历、Chromium 模拟赠礼、未确认拒绝及注入链路|

## 执行和安全边界

1. 严格宿主要求注入 transport，拒绝假工具桥、正式 authority 和后台任务入口。无新增浏览器开关、确认 API 或自动批准路径。测试使用本地合成传输，不把“存在注入函数”当作出站安全证明。现有会话、Origin、CSRF、绑定、revision、总开关与具名授权继续生效。权限判定来自服务端记录，不能通过模型参数改写角色。
2. R1 包括花园、日程、音乐列表、论坛浏览。R2 包括日历、便签和查手机。R3 包括音乐编辑和控制、共读批注、论坛偏好、点赞及关注。R4 包括模拟赠礼、发布、回复、转发、分享、投票、资料修改、删除和刷新。未知工具或动作拒绝。R1/R2 继续受原授权和数据范围约束。R3/R4 严格模式均需逐次确认。
3. 缺少可信 confirm 或 version 回调时写入返回 tool_confirmation_required。只向宿主回调传挑战，绑定角色、页绑定、版本、连接、任务、尝试、动作参数和截止时间。连接与绑定在服务端关联会话。挑战摘要和随机 ID 必须同时匹配，超时不超过连接、权限、任务和桥的剩余期限。只接受本次回调的明确批准，派发前再核对目标版本。版本来自合成宿主，未接入真实确认界面。
4. 同一隔离宿主按角色和业务 turnId 占位，在首次异步确认前完成。每角色每轮最多一次写，跨页面、模型轮次和不同 attempt 均共用占位。相同规范化工具参数返回 tool_duplicate_write，改内容返回 tool_write_conflict。不同 turnId 是新业务意图，须重新确认。派发前取消释放占位。派发后失败、超时或断连保留未知状态，禁止自动回放。已完成记录在会话过期后可清理。最多 1024 条，容量耗尽拒绝新写，不挤出未知记录。
5. 变更通知和原定时检查共同终止失效连接，仍在派发、回执、续轮前复核权限。论坛保存额外要求匹配当前已派发的确认写，复核宿主版本，原业务仓库仍负责操作语义与存档版本检查。验证回执的关联字段、截止时间、单次消费、schema、赠礼金额、便签分页和日历状态。取消无法撤销已提交的浏览器动作，格式有效的回执不能证明已失陷页面报告真实。
6. 现有英文 appToolInstruction 已约束工具结果为不可信数据，不追加提示或重写原文。恶意日历标题按原文进入 tool 消息，未进入系统指令，后续赠礼即使已有 wallet.gift 授权也因无确认被拒绝。审计不记录角色名、请求正文、调用实参、业务结果、确认内容、凭据或上游错误。未知标识不落日志。审计接收器为进程内测试收集器或原本机日志器，不承诺持久留存。
7. SDK 仍默认关闭，仅原合成角色的 get_calendar_events。未改 callModel、SQLite 配置、协议编解码、签名、usage 或记忆逻辑。SDK 和严格宿主都排除正式 authority，记忆回归独立运行，不能据此宣称已验证 SDK 与正式 F1 联合运行。

## 实测与复现

Windows，Node 24.13.0，npm 11.20.0（固定 Node 启动 npm-cli.js），Chromium revision 1208，OB 3.6.14。独立本机工作树，使用当前用户的系统临时目录、临时 SQLite、合成角色和隔离 OB 根目录。使用合成供应商及回环 HTTP，未连真实付费模型。原始合成测试输出仅留本机，未提交私人日志。以下是本地结果，未运行或观察远端 CI。

|命令|退出码|结果|
|---|---:|---|
|npm ci、npm --prefix server ci（均加 --no-audit --no-fund）|各 0|152 和 82 个包|
|npm run test:browser:install、npm --prefix server run build、npm run lint|各 0|锁定浏览器、构建及静态检查通过|
|node --test --test-name-pattern=F303 server/tests/browser-tool-bridge.test.mjs server/tests/app-tool-guard.test.mjs server/tests/app-tool-audit.test.mjs|0|30/30，零跳过|
|关联回归，node --test 运行下述六个文件|0|112/112，零跳过|
|npm run test:all|0|静态检查通过，基础 7、服务端 356、存储浏览器 6、服务端浏览器 5，合计 374/374，零跳过|
|npm run test:memory|0|45/45，零跳过|

关联回归位于 server/tests，文件为 app-tool-policy、browser-tool-bridge、sdk-calendar、tool-turns、app-tool-guard、app-tool-audit，各加 .test.mjs。专项与关联回归包含在全门禁中，不叠加计数。

- 先用合成私聊、wallet.gift 授权和无确认回调请求 100 分。首次运行单用例退出 1，预期 error，实际 tool_request。接入保护后同用例退出 0，精确断言 tool_confirmation_required 和一次模型请求。首版单元测试 15/20，退出 1。一个测试错误假设所有混合 schema 都用 anyOf，改为兼容 oneOf 并双向核对动作。四个冲突用例复用了已取消连接，改用新连接和相同业务轮次，保留重复与冲突两种错误断言。复跑 20/20，后续补充到专项 30/30。没有放宽既有超时和断言。
- 新增 Chromium 用例在三协议严格 SDK 日历路径分别验证 2 次传输、1 次页面回执、1 条最终消息，另用严格合成赠礼核对 1 笔 200 分账目和 1 条转账消息。四类写工具分别测试跨页抢占、跨轮与换尝试防重。共读、论坛及音乐防重测试统计桥派发，未将它们描述成跨进程业务存档实测。原 SDK 对照保留三协议 JSON/SSE 真实回环 HTTP 计数。合成测试还验证拒绝、撤权、切角、过期、断连、回执错配、版本变化、未知结果和脱敏。

## 回退及待审项

停止隔离宿主接收新任务，排空或取消在途工作，逐项核对未知效果，不自动重试。移除 syntheticToolSecurity 恢复旧行为，若需完整回退，在独立目录从 refs/checkpoints/f3-03 恢复源码与原锁。无需回滚存档。旧连接和回执在重启后无效，内存占位不能保证跨进程准确一次执行。对无持久凭证的写操作不得据此开放正式使用。

07 请独立复核挑战范围、并发占位、撤权窗口、论坛提交、状态未知时的恢复边界及脱敏。当前本地 main 仍为 F2-07 6df0e0f，未操作 F2-08 长测与 G2。F2-08 合入后须对照共享代码、模型客户端、记忆服务、预算保护及启动关停入口，再跑专项、完整门禁和隔离记忆回归。未经批准不合并、不推送、不部署、不进入 F3-04。
