# F3-04 A 批实施报告

2026-12-17 · codex/f3-04 · 待 07 独立审查

F3-03 复验基线 bcf869898850f6159f7d643f6c4dac60e48662c1，方案 dfc378ffd63eb2d49c84c26eb597d542578daee8，受审代码 **d090e35356354d1b2dfc6407676649a068ff8218**。报告另提。六文件，增加 366 行，删除 108 行。仅本地。

## 结论与授权边界

11 个工具的 35 个分支在本机模拟提供方均能完成单工具合同往返。每行验证 OpenAI-compatible、Gemini native、Anthropic native 各 JSON 和 SSE，两引擎分别运行。可用指原日历隔离试点可用，仍需原开关、角色与授权。受限指只通过注入式合同验证，禁止作为新增 SDK 实际操作。旧引擎授权路径保持原状。没有合同阻断项。

|工具|动作或目标|授权|风险|SDK 合同|执行结论|
|---|---|---|---|---|---|
|get_calendar_events|范围查询|calendar.read|R2|6/6|原试点可用|
|get_upcoming_events|未来 1–14 天含今天|calendar.read|R2|6/6|受限|
|get_character_schedule|当天已解锁时段的一条活动|character.schedule.read|R1|6/6|受限|
|get_garden_status|读取共同植物种类、健康度、照料进度|garden.read|R1|6/6|受限|
|get_garden_tasks|按浏览器当日记录计算任务|garden.read|R1|6/6|受限|
|read_notes|按标题或正文搜索|notes.read|R2|6/6|受限|
|inspect_phone_app|app=shopping|phone.inspect|R2|6/6|受限|
|inspect_phone_app|app=takeout|phone.inspect|R2|6/6|受限|
|inspect_phone_app|app=worldbook|phone.inspect|R2|6/6|受限|
|inspect_phone_app|app=peek|phone.inspect|R2|6/6|受限|
|inspect_phone_app|app=games|phone.inspect|R2|6/6|受限|
|inspect_phone_app|app=toys|phone.inspect|R2|6/6|受限|
|manage_shared_music|list|music.control|R1|6/6|受限|
|manage_shared_music|create|music.control|R3|6/6|受限|
|manage_shared_music|add|music.control|R3|6/6|受限|
|manage_shared_music|replace|music.control|R3|6/6|受限|
|manage_shared_music|next|music.control|R3|6/6|受限|
|manage_shared_music|previous|music.control|R3|6/6|受限|
|leave_reading_bubble|给当前角色共读书的保存位置写一条气泡|book.annotate|R3|6/6|受限|
|give_user_simulated_money|仅角色向用户赠送 1–100000 分模拟金额|wallet.gift|R4|6/6|受限|
|use_x_forum|browse|forum.use|R1|6/6|受限|
|use_x_forum|thread|forum.use|R1|6/6|受限|
|use_x_forum|view_profile|forum.use|R1|6/6|受限|
|use_x_forum|inbox|forum.use|R1|6/6|受限|
|use_x_forum|configure_feed|forum.use|R3|6/6|受限|
|use_x_forum|like|forum.use|R3|6/6|受限|
|use_x_forum|follow|forum.use|R3|6/6|受限|
|use_x_forum|publish|forum.use|R4|6/6|受限|
|use_x_forum|reply|forum.use|R4|6/6|受限|
|use_x_forum|repost|forum.use|R4|6/6|受限|
|use_x_forum|share|forum.use|R4|6/6|受限|
|use_x_forum|vote|forum.use|R4|6/6|受限|
|use_x_forum|profile|forum.use|R4|6/6|受限|
|use_x_forum|delete_own|forum.use|R4|6/6|受限|
|use_x_forum|refresh|forum.use|R4|6/6|受限|

## 实现与复核点

- server/src/b1/sdk-calendar.ts 保留入口，固定筛选 get_calendar_events。server/src/b1/sdk-single-tool.ts 抽出单工具编排，恰好一个定义，最多一次执行，第二轮不带工具。复用 callModel、原生历史、用量聚合与取消检查，关闭 SDK 重试和遥测。源码内仅日历包装器调用。不嵌套旧引擎。
- server/src/core/app-tool-policy.ts 根据既有注册表生成隔离定义。创建和校验时检查角色授权。音乐、论坛只保留选中动作字段，查手机只允许选中应用，论坛剔除 imageDescription。动作常量和参数描述为英文。contractDefinition 只供测试调用，无路由或授权变更。动作说明及参数表需要随原注册表维护。
- server/tests/sdk-provider.mjs 抽取原三协议响应夹具，server/tests/sdk-calendar.test.mjs 传入原日历数据。server/tests/sdk-app-contract.test.mjs 增加双引擎对照、失败路径和可选独立计量。
- 不变项包括默认关闭开关、启动、全局模型、认证和出站保护、BrowserToolBridge、UI、数据库、F2 调度与预算。无新增依赖，ai 7.1.10、@ai-sdk/provider 4.0.42 与两份锁文件不变。

## 验证与限制

每例只向 127.0.0.1 临时端口提交模拟请求。按 HTTP 服务收到的请求体计数。校验参数、角色原文、单份系统提示、调用 ID、原生签名、工具结果与最终文本。合成执行器使用 consistentResult 检查回执。故意注入的错误结果由执行器拒绝，SDK 本身不鉴定业务真实性。论坛刷新不触发生成，赠礼不记账。恶意便签原文按数据回传，模拟模型无法证明真实模型抵抗提示注入的表现。

301 项包括清单 1 项、协议父测试 6 项、正向 210 项和边界 84 项。每组含错 ID、取消、非法回执、撤权、动作替换、应用替换、图片字段、零或多定义、错误工具、纯文本、空响应、缺失用量、非日历入口拒绝。无工具的正常回复只请求一次。未授权定义和多余角色字段另在夹具内检查。没有把模拟通过推断为真实供应商接受全部 JSON Schema，尤其 const 仍需关注。后续真实接入仍需逐项验证双重授权、实际回执、确认、幂等与嵌套费用。

## 本地性能

独立进程分别设置 SNOW_F304_BENCH 为 legacy、sdk，执行 node --test --test-name-pattern=benchmark server/tests/sdk-app-contract.test.mjs。每引擎 210 次同序成功任务。首项为模块加载后的首次请求，未测进程冷启动。其余 209 项为预热后样本。计时从构造请求到最终文本返回。内存为前后差值，含测试框架与 GC 波动，未量峰值。

|指标|旧引擎|SDK 单动作|
|---|---:|---:|
|实际主 HTTP / 子 HTTP|420 / 0|420 / 0|
|合成执行 / 新增业务派发|210 / 0|210 / 0|
|所有轮 tools 数组累计 UTF-8 字节|841568|94258|
|每任务输入 / 输出 token（固定夹具）|14 / 6|14 / 6|
|首项 ms|31.57|39.11|
|预热总耗时 p50 / p95 ms|2.03 / 3.97|2.74 / 5.11|
|RSS 增量 B|50749440|71778304|
|heapUsed 增量 B|20106560|49677800|
|原日历页面首次可见 ms，按上述协议顺序各一次|44 / 53 / 51|101 / 53 / 55|

两引擎成功样本缺失用量率均为 0%，专项单独模拟缺失并断言保持未知。定义字节减少约 88.8%，来自动作收窄和续轮移除工具两项变化。固定 token 无法估算真实节费。SDK 复用统一编排，但本次耗时与内存增量较高。页面数据取 related.log，其他 34 个动作未接页面，无首次可见数据。没有读取或比较私人存档。仅原回归在隔离合成存档核对业务效果。

## 回归证据

本地 Windows，Node 24.13.0，npm 11.20.0，锁定 Playwright Chromium 1208，隔离 OB 3.6.14。根目录和 server 的 npm ci --no-audit --no-fund、npm run test:browser:install 均退出 0。日志目录 local-evidence/F304/A/，候选退出码见 exits.txt。未运行远程 CI。

|命令或范围|结果|退出码|日志|
|---|---|---|---|
|node --test server/tests/sdk-calendar.test.mjs 改前、抽取后|各 6/6|各 0|baseline.log、extracted.log|
|npm --prefix server run build|通过|0|build.log|
|node --test server/tests/sdk-app-contract.test.mjs 首轮、候选|各 301/301|各 0|first.log、focused.log|
|node --test 关联七文件|424/424|0|related.log|
|两组独立计量|各 1/1|各 0|legacy.log、sdk.log|
|npm run test:all|静态检查通过，基础 7、服务端 668、存储浏览器 6、服务端浏览器 5，合计 686/686|0|all.log|
|npm run test:memory|45/45|0|memory.log|

关联文件位于 server/tests，均以 .test.mjs 结尾，包括 sdk-app-contract、app-tool-policy、browser-tool-bridge、sdk-calendar、tool-turns、app-tool-guard、app-tool-audit。专项与完整门禁有重叠，不累计。SQLite 实验性警告保留在日志中。

## 回退与待审事项

保留试点关闭。需要代码回退时在独立分支对 d090e35 执行 git revert，或以 dfc378f 新建隔离副本重新验证原日历。无迁移、无队列重放。F2-08 合入后另行核对共享代码、全局模型客户端、记忆、预算保护、调度与启动，再跑完整回归。本报告未验证合并后状态。未触及长测或云端，不合并、推送、部署或推进 B1。
