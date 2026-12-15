# Snow Phone D1 语言模型迁移

## 基线与恢复

已验收 C 工作树含 B1、B2、Fastify 核心、私聊以及后续聊天界面修正。Git HEAD 为 `bbb9c24a35fc0576809dbd72e338da6c8afdb850`，已验收实现当时位于工作树。持久检查点位于 `%USERPROFILE%\Documents\Snow Phone-Recovery\pre-d1-26504`。

| 文件 | SHA-256 |
| --- | --- |
| `history.bundle` | `BA449FC337A8F97832E55DAE97830373E542A95E6E5A52A8A441236A5C137791` |
| `sha256.txt` | `4A0A42CBCE66E49746B5F74021AC7D49F9B5DD655AB1AE8F7EBF1D7D36D74E86` |

检查点包含逐文件核验的 84 个源码文件，以及暂存区差异、工作树差异和 Git 状态。恢复 bundle 的独立检出与 HEAD 一致。恢复的 `source` 副本用 Node `24.13.0`、npm `11.20.0` 在根和 `server/` 分别执行 `npm ci --offline`，随后运行 `npm run test:all`。两次安装及完整门禁退出 `0`，五道检查通过，共 `32/32`。检查点不含真实业务存档、SQLite 或私密凭据。

## 调用入口与请求次数

迁移前，表内业务从浏览器旧文字配置、IndexedDB 密钥或 Gateway Profile 选择模型，再请求旧 `/api/v1/ai/text`。C 私聊已从 SQLite 读取。D1 核心的业务模块使用同一 B2 激活配置快照及 B1 Client。生成路由只接受业务数据和请求标识，拒绝请求级地址、Key、协议及模型覆写。切换影响下一次独立动作。各入口保留原有业务结果处理与写入位置。

| App / 能力 | 前端入口 | D1 入口 | 每次有效动作的 LLM 请求 |
| --- | --- | --- | ---: |
| 私聊发送、重试、重新生成 | `replyToPrivateMessage` | `/api/v1/b2/private-chat` | 1 |
| 桌面留言 | `createDesktopNote` | `/api/v1/b2/language/desktop-note` | 1 |
| 花园便签、收获图鉴评语 | `writeGardenText` / `generateGardenEntry` | `/api/v1/b2/language/garden-note` | 每项 1 |
| 外卖店铺刷新 | `refreshDeliveryShops` | `/api/v1/b2/language/delivery-shops` | 1 |
| 查手机同步 | `syncPhone` | `/api/v1/b2/language/phone-sync` | 1 |
| 购物推荐 | `shopRecommend` | `/api/v1/b2/language/shopping-recommendation` | 1 |
| Toys 角色对话 | `sendToysMessage` | `/api/v1/b2/language/toys-chat` | 1 |
| 论坛批量生成 | `generateForumPosts` | `/api/v1/b2/language/forum-generate` | 1 |
| 论坛回复及允许时的角色私信 | `forumReactTo` | `/api/v1/b2/language/forum-reply` | 条件满足时 1，否则 0 |
| 阅读共读 | `showBookDiscussion` 内表单 | `/api/v1/b2/language/book-discussion` | 1 |
| 通话文字生成 | `openVoiceCall` 中转写后回复 | `/api/v1/b2/language/voice-call-text` | 1，另有独立转写与语音合成 |
| 全局模型配置连接测试 | `server/b2/client.js` | `/api/v1/b2/probe` | JSON / SSE 各 1；拉取列表为 1 个 GET |

扫描覆盖 `小手机.html`、`ai/`、`server/src/` 的 Fetch、模型调用、定时器、平台适配和前端持久化。当前朋友圈发布、评论和社交互动未找到语言模型入口。日记、日志或记忆未找到模型提取及摘要任务。Toys 保留设备交互与角色对话，当前实现未声明模型工具或工具续轮。主动唤醒开关参与论坛互动条件，未发现可独立运行的主动消息模型调度器。这些路径不新增能力。

## 费用确认与数据边界

- 核心业务由已认证动作直接调用，保留 Origin、会话、CSRF、出站 HTTPS 及 DNS 固定、超时、取消、防重复和配置快照。私聊费用授权路由及核心模型试验 grant 已退出运行链。独立 B1/B2 与旧 Gateway 的兼容测试入口暂留。上游地址审批继续用于出站安全。
- 桌面、花园和论坛仍沿用 C 核心对未明确开启自动任务的限制。查手机只有原有显式同步流程开启该角色的本次会话自动刷新后，才按原频率检查变化。未启用和已离开该页面的任务不出站。
- 保留现有英文场景模板。花园操作说明、外卖主题、查手机引用标签及购物类别协议使用英文。购物类别映射回既有 UI 分类。角色人设、用户输入、历史、世界书、书摘与原有回复语言遵循原规则。语音转写、合成和生图保持独立配置。
- 调用结果提供实际模型、revision、请求次数、耗时、供应商 usage（如有）及分项估算。估算与实际 usage 分开，缺失数据照常返回。没有供应商提供的可验证费用字段时不推断费用。取消和断流可能留下未知计费状态。防重记录为进程内状态。

## 验收证据与待验项目

- 核心浏览器测试在旧代理指向不可用端口时运行。双配置矩阵对 11 个语言场景各跑两次，逐次核对 HTTPS 目标、合成凭据、模型、`temperature=0`、revision、英文系统指令、中文原始输入和单次出站。私聊另验证在途 SSE 跨配置切换、无弹窗、取消、重试和刷新恢复。
- 浏览器使用合成角色和受控上游，逐项执行桌面、花园、外卖、查手机、购物、Toys、阅读、论坛生成/回复和通话语言生成的实际处理器。检查商店、聊天等写入及阅读 IndexedDB 落盘；通话另断言独立语音配置。模型设置页直接点击 JSON / SSE。查手机分别测未开启、开启两种状态。浏览器期间未调用 `/api/v1/ai/`。
- 用根 `npm start` 在备用环回端口 `8896` 和临时 SQLite 启动核心。首页及设置页 `200`，无会话设置 `401`，无法连接的旧 Gateway 健康接口 `503`，旧语言代理入口 `410`。启动前后 `8766` 均无监听。生产 `8765` C 进程和 `8767` 兼容 Gateway 未重启或停用。
- D1 真实供应商验证均待用户逐项体验。C 已有真实私聊回复，不能替代 D1 的供应商端到端验收。未使用真实 API 配置、发送额外付费请求或核对私人存档。手机 Tailscale 私聊、网易云实机登录和播放及真实设备连接仍待人工回归。CI 未运行。
- D1 最终 `npm run test:all` 为 `32/32`，静态检查、根测试 6、服务端 21、存档浏览器 1、服务端浏览器 4 五道检查及总退出码均为 `0`。旧 Gateway 测试及独立 B1/B2 检查保持有效。核心测试覆盖无会话、无 CSRF、请求覆写、失败、重复提交、无激活配置和透传供应商 usage。

## 修改、D2 清单与回滚

- `小手机.html`、`ai/gateway-client.js` 迁移前端场景、设置入口和客户端发起方式。`server/src/core/private-chat.ts` 为业务场景复用私聊运行能力，`server/src/core/app.ts` 区分核心路径与遗留兼容入口。`server/src/b2/app.ts`、`server/b2/client.js` 移除核心连接测试的费用 gate，SQLite schema 与 B1 请求协议未变化。`snow-phone-music.cjs` 在核心入口退役旧文字转发。测试变更位于 `server/tests/core-browser.mjs`、`server/tests/private-chat-browser.mjs` 与共享合成夹具 `server/tests/app-browser-fixtures.mjs`。
- D2 待清理或拆分的候选包括 `server/src/index.ts`、`server/src/app.ts` 旧 Gateway 入口，Registry 中旧语言 Profile、场景绑定与旧凭据契约，`snow-phone-music.cjs` 的 `proxyGateway` 与 `SNOW_AI_PORT`，`小手机.html` 和 `ai/gateway-client.js` 的旧文字设置、Profile 和 IndexedDB 路径，独立 B1/B2 试验费用 grant 及旧启动脚本、过渡文档和旧测试。旧代码仍存以便回滚。`providers.ts`、`context.ts`、`prompts.ts`、`security.ts`、`upstream.ts` 有核心共享逻辑，删除前须拆清调用方。Tailscale 根代理仍指向旧端口，需独立验收后才能退役。
- 回滚停 D1 核心后从上述检查点的 `source` 恢复 C，再按两份锁文件安装并启动。沿用原 `8765` Origin 和 SQLite 路径。旧业务若仍依赖 Gateway，按 C 的 `SNOW_AI_PORT` 恢复。避免覆盖真实聊天、书架、凭据或 SQLite。

## D1 复审修正

- **私有 Tailnet。** 核心监听仍为 `127.0.0.1:8765`。启用时设置 `SNOW_PHONE_CORE_TAILNET=1`，复用 `SNOW_PHONE_MUSIC_TAILNET_ORIGIN` 的精确 HTTPS 域名（无尾斜杠）和 `SNOW_PHONE_MUSIC_TAILNET_LOGIN` 的允许身份。核心检查环回来源、Host、Tailscale Serve 注入的登录身份、`X-Forwarded-Proto: https`、Origin、会话和 CSRF。手机使用独立的启动链接和 `Secure` Cookie；电脑和手机会话按 Host 隔离。保留 `trustProxy=false`。该部署信任本机进程和私有 Serve，不使用 Funnel。 [Tailscale Serve 身份头说明](https://tailscale.com/docs/features/tailscale-serve)
- **预览切换所需路径。** 保留同一 HTTPS 域名和 `/snow-phone` 路径。将私有 Serve 的 `/snow-phone`、`/ai/gateway-client.js`、`/model-settings/` 和 `/api/v1/b2/` 路由到核心的对应路径。保留存档脚本、阅读、音乐和独立 `:8443` 验证码映射。验收时用核心打印的 Tailnet 完整链接初始化手机会话，再从 `/snow-phone` 打开 测试角色。实际 Serve 配置本轮未修改，真实手机及模型验收仍待执行。
- **输出预算。** 已配置的 B2 `tokens` 优先。未配置时，外卖使用 `3072`，购物使用 `2048`，有既有场景默认值时按该值，其余使用 `4096`。同一有效预算用于上下文构建和上游 `max_tokens`。继续使用 B2 的参数范围校验。兼容协议没有可靠的逐模型上限元数据，服务端不按模型名推测上限，供应商拒绝时保留上游错误诊断。
- **revision 与并发。** 业务提交以服务端实际接收时的激活项为准，响应带实际 revision。客户端未提供预期 revision，因此无法检测用户打开设置后看到较早模型的竞态。模型探针仍检查 revision。四路并发为全场景共享，已启用的查手机后台同步也可能占用一个名额。
- **D2 兼容面。** 旧 `/api/v1/ai/text`、`/api/v1/ai/text/stream` 在核心已返回 `410`。其余仍可经 `proxyGateway` 和 `SNOW_AI_PORT` 到旧 Gateway，包含 `/api/v1/ai/models`、`/models/:profileId/validate`、`/models/:profileId/list`、`/models/:profileId/test`、`/images`、`/voice/transcriptions`、`/voice/speech`、`/health`、`/session`、`/requests/:requestId` 和 `/requests/:requestId/cancel`（各自省略公共前缀时均在 `/api/v1/ai` 下）。旧设置里的供应商测试确认及 `/language/model-test` 的额外可达性也列入 D2 审核。
- **复审门禁。** `npm run test:all` 共 `33/33`，五道检查及总退出码均 `0`，CI 未运行。移动 Chromium 通过合成 HTTPS Tailnet 转发打开现有 `/snow-phone`，完成独立会话和私聊。拒绝测试覆盖错误身份、明文转发、跨 Origin、本机令牌用于远程、跨 Host Cookie、无 CSRF 和重复提交。双配置测试断言默认预算及显式全局配置覆盖。未请求真实供应商。

## 本机切换

收到旧 Gateway 会话错误及费用弹窗反馈后，实测 `8765` 的 PID `40456` 仍在运行 C，提供的脚本缺少 D1 标志位。核对 C 检查点后，仅替换该监听进程。D1 成功由 PID `7952` 启动。首页、配置页、授权配置读取和旧代理健康探针返回 `200`，现有 revision `11` 与激活配置可读。旧文字路径返回 `410`。外卖、购物、共读和查手机的新路由均执行 CSRF 校验，未发起上游请求。Tailscale 路由、`8767` 兼容进程和真实存档未改动。

## 用户反馈后的补充

- 朋友圈增加手动「请 Char 回复」，仅使用能看到该动态的角色；亲密邀请通过 `together-invite` 对实际回答生成回应；手动照料植物后生成 Char 便签。继续使用同一激活配置，无费用弹窗。
- 查手机同步的一次生成同时返回书架内容和每本书的 `annotation`，保留手写批注。手动生成批注也使用模型。购物推荐、外卖刷新和查手机同步由用户主动选择，查手机在 D1 不再后台自动同步。
- D1 论坛接受有可用帖子但数量不足或可选字段缺失的结构化回复，也接受 `posts` 包装对象。无可用帖子或无法解析的内容仍报错，供应商失败不会自动重试。用户报告的原始供应商正文未保留，确切失败字段无法追溯。
- 完整门禁 `33/33`、五道检查及总退出码均 `0`。本机部署 PID `7272`，首页、配置页正常，授权读取 revision `14`。新业务路由以无效合成请求验证 schema，零出站。手机 Tailscale 路由未改变，真实联调待用户触发。
