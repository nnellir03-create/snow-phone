# 模块索引

[当前状态](../STATUS.md) · [API](API.md) · [Agent](ACCOUNT_AGENT_TOOLS.md) · [记忆](MEMORY.md) · [日历](CALENDAR.md) · [感知](REALITY_SENSE.md) · [部署](DEPLOYMENT.md)

跨模块改动先看[依赖与分层](DEPENDENCIES.md)。按关键词检索一行，先定位符号，再按调用关系扩展。启动、权限与回滚见[移交说明](PROJECT_HANDOFF.md)。

| 范围 | 入口 |
| --- | --- |
| 手机网页、装配与状态 | [双入口和各应用生命周期](FRONTEND.md) · [页面](../小手机.html) · [装配](../frontend/start.js) · [保存](../frontend/persistence.js) · [定时检查](../frontend/timed-work.js) |
| 导航、事件和渲染 | [路由](../frontend/route.js) · [返回与切换](../frontend/navigation.js) · [点击](../frontend/clicks.js) · [输入](../frontend/input-events.js) · [提交](../frontend/forms.js) · [页面选择](../frontend/screens.js) · [渲染](../frontend/render.js) |
| 角色、私聊与恢复 | [角色](../frontend/characters.js) · [发送](../frontend/chat-submit.js) · [历史](../frontend/chat-history.js) · [回复](../frontend/private-reply.js) · [上下文](../frontend/reply-context.js) · [回复草稿](../frontend/reply-draft.js) · [任务恢复](../frontend/task-recovery.js) |
| 手机设置 | [偏好](../frontend/preferences.js) · [账号](../frontend/account-settings.js) · [通知](../frontend/account-push.js) · [插件](../frontend/account-plugins.js) · [存档](../frontend/account-data.js) · [模型](../frontend/model-settings.js) |
| 日程与日历 | [日历](../frontend/calendar.js) · [日程](../frontend/daily-work.js) · [日记](../frontend/diary.js) · [后台联系](../frontend/account-contact.js) |
| 手机应用 | [音乐](../frontend/player.js) · [购物](../frontend/shopping.js) · [外卖](../frontend/delivery.js) · [论坛](../frontend/forum.js) · [阅读](../frontend/reader.js) · [备忘录](../frontend/notes.js) · [动态](../frontend/moments.js) · [情侣空间](../frontend/together.js) |
| 梦境花园 | [玩法与存档](DREAM_GARDEN.md) · [交互](../frontend/dream-garden.js) · [生长与解锁](../frontend/dream-plants.js) · [画面](../frontend/dream-scene.js) · [角色到访](../server/src/core/dream-garden.ts) |
| 记忆页面与来源绑定 | [页面、请求和历史](../frontend/memory-preview.js) · [角色与后台频道](../frontend/memory-binding.js) · [图谱](../frontend/memory-network.js) · [资料与事实](../frontend/memory-catalog.js) · [信件](../frontend/memory-letters.js) · [设置与详情](../frontend/memory-settings.js) |
| 前端样式与加载顺序 | [入口](../小手机.html) · [基础](../frontend/base.css) · [通讯](../frontend/communication.css) · [应用](../frontend/apps.css) · [布局](../frontend/layout.css) · [记忆图谱](../frontend/memory.css) · [后置样式](../frontend/overrides.css) |
| 桌面、显示与语言 | [应用目录](../frontend/catalog.js) · [桌面布局与视频](FRONTEND.md#桌面布局与视频) · [分页](../frontend/desktop.js) · [本地化](../frontend/localization.js) · [字体](../frontend/fonts.js) |
| 桌面音乐、私聊时间与火花 | [第二页音乐卡片](FRONTEND.md#第二页音乐卡片) · [消息时间](../frontend/chat-history.js) · [左滑](../frontend/press-events.js) · [火花展示](../frontend/chat-sparks.js) · [按日统计](../server/src/business/chat-spark.ts) · [主动联系](WAKE_V2.md#聊天火花与主动联系) |
| 本地时间、钱包 | [时钟](../frontend/clock.js) · [账本计算](../frontend/wallet.js) · [钱包结算](../frontend/ledger.js) · [提交协调](../frontend/persistence.js) |
| 前端资源访问 | [共享白名单与 HTTP 分组](../snow-phone-music.cjs) · [Fastify](../server/src/core/app.ts) · [静态资源测试](../tests/music-entry.test.cjs) |
| HTTP 客户端、登录与 CSRF | [core-client.js](../ai/core-client.js) |
| Fastify 核心、路由与静态入口 | [app.ts](../server/src/core/app.ts) |
| 角色运行与事件 | [事件和状态复核](../server/src/core/agent-runtime.ts) · [并发与预算](../server/src/core/agent-resources.ts) · [主动联系](../server/src/core/account-jobs.ts) · [日程领取](../server/src/core/account-daily.ts) |
| 账号页面生命周期 | [页面会话](../server/src/core/account-page.ts) · [请求队列](../server/src/core/account-gateway.ts) · [验收记录](AGENT_ACCEPTANCE.md) |
| 私聊、语言模型请求及上下文 | [private-chat.ts](../server/src/core/private-chat.ts) · [context.ts](../server/src/context.ts) · [prompts.ts](../server/src/prompts.ts) |
| [私聊历史检索](ACCOUNT_AGENT_TOOLS.md#私聊历史检索) | [工具参数](../server/src/tools/chat-history.ts) · [来源与复核](../server/src/business/chat-context.ts) · [续答](../server/src/b1/private-decision.ts) · [点击定位](../frontend/chat-history.js) · [账号测试](../server/tests/chat-history-search.test.mjs) |
| [私聊工作流](ACCOUNT_AGENT_TOOLS.md#私聊工作流) | [单次决策](../server/src/b1/private-decision.ts) · [工作流协议](../server/src/tools/workflow-tool.ts) · [执行器](../server/src/tools/private-workflow.ts) · [取数与缓存](../server/src/tools/workflow-reads.ts) · [结果展示](../server/src/tools/app-result-view.ts) |
| 私聊单次决策、应用预读和回执 | [app-snapshot.ts](../server/src/core/app-snapshot.ts) · [app-replies.ts](../server/src/tools/app-replies.ts) · [outreach-plan.ts](../server/src/core/outreach-plan.ts) · [故障复现](../server/tests/app-snapshot.test.mjs) · [记忆测试](../server/tests/memory-preload.test.mjs) · [主动测试](../server/tests/outreach-single.test.mjs) |
| App 工具首轮路由、单次操作与回执回复 | [tool-selection.ts](../server/src/core/tool-selection.ts) · [tool-turns.ts](../server/src/b1/tool-turns.ts) · [app-mcp.ts](../server/src/tools/app-mcp.ts) · [direct-app-turn.test.mjs](../server/tests/direct-app-turn.test.mjs) |
| 定位、天气查询与缓存 | [定位接口](../server/src/core/location.ts) · [位置记录](../server/src/b2/location-service.ts) · [天气](../server/src/core/weather.ts) · [定位测试](../server/tests/location.test.mjs) |
| B2 模型设置、SQLite 配置与数据路径 | [设置与连接测试](../server/src/b2/app.ts) · [配置仓库](../server/src/b2/repository.ts) · [私有路径](../server/src/b2/location.ts) · [设置测试](../server/tests/b2.test.mjs) |
| 设备密钥、语音与图像配置 | [密钥](../server/src/b2/device-keys.ts) · [语音配置](../server/src/b2/voice-repository.ts) · [图像配置](../server/src/b2/image-repository.ts) |
| 模型用量与账单回执 | [账单接口](../server/src/core/token-bill.ts) · [计量与存储](../server/src/b2/token-bill.ts) · [账单测试](../server/tests/token-bill.test.mjs) |
| 浏览器存档与备份 | [storage](../storage/) · [存储方式](../README.md#存储方式) |
| 数据管理、完整存档和角色清空 | [设置](API.md#数据管理) · [转移服务](../server/src/core/account-archives.ts) · [角色历史](../server/src/core/clear-interactions.ts) |
| 账号与会话 | [accounts.ts](../server/src/core/accounts.ts) · [账号测试](../server/tests/accounts.test.mjs) |
| 通知、后台推送、关页提醒 | [通知说明](NOTIFICATIONS.md) · [订阅和队列](../server/src/core/notifications.ts) · [事件](../server/src/core/notification-events.ts) · [后台脚本](../server/src/core/notification-worker.ts) · [出站](../server/src/core/notification-push.ts) |
| 第三方插件、在线 MCP、ZIP 和 Operit .toolpkg | [插件说明](PLUGINS.md) · [安装与授权](../server/src/core/plugins.ts) · [包解析](../server/src/core/plugin-package.ts) · [网络](../server/src/core/plugin-network.ts) · [角色调用](../server/src/core/plugin-agent.ts) |
| 工具权限与浏览器桥接 | [工具清单](ACCOUNT_AGENT_TOOLS.md) · [策略](../server/src/core/app-tool-policy.ts) · [桥接测试](../server/tests/browser-tool-bridge.test.mjs) |
| 唤醒与日程 | [角色唤醒](../server/src/core/character-wake.ts) · [日程](../server/src/core/character-daily.ts) · [唤醒测试](../server/tests/character-wake.test.mjs) |
| 账号版自主唤醒 | [通路与验收](WAKE_V2.md) · [节律](../server/src/core/wake-policy.ts) · [来源](../server/src/business/wake-input.ts) · [状态与授权](../server/src/core/wake-service.ts) · [后台](../server/src/core/wake-worker.ts) · [浏览器通路](../server/tests/wake-flow.test.mjs) |
| 记忆与后台任务 | [记忆服务](../server/src/memory/service.ts) · [任务](../server/src/memory/jobs.ts) · [重启测试](../server/tests/memory-restart.mjs) |
| 私聊中期记忆 | [读取规则](MEMORY.md#私聊中期记忆) · [来源和复核](../server/src/memory/midterm.ts) · [本地匹配](../server/src/memory/midterm-match.ts) · [私聊验证](../server/tests/midterm-private-chat.test.mjs) |
| 中长期混合检索 | [可用通道](MEMORY.md#混合检索) · [无模型回归](../server/tests/recall-without-e5.test.mjs) · [索引与排名](../server/src/memory/hybrid.ts) · [权限与降级](../server/tests/memory-hybrid.test.mjs) |
| 现实感知与安卓 | [感知说明](REALITY_SENSE.md) · [决策](../server/src/core/sense-decision.ts) · [安卓助手](../android/README.md) |
| 音乐、语音、生图 | [音乐工具](../server/src/tools/music-chat-tools.ts) · [语音](../server/src/core/voice.ts) · [生图](../server/src/core/image.ts) |
| Amber | [说明](AMBER.md) · [模型](../server/src/core/amber-model.ts) |
| 业务存储与配置 | [业务资料](../server/src/business/profile-repository.ts) · [配置](../server/src/b2/repository.ts) · [存储说明](../README.md#存储方式) |
| 部署与版本追溯 | [G2](G2_INDEX.md) · [F3 历史](archive/f3/README.md) · [F4 本地交接](F4_LOCAL_HANDOFF.md) |
