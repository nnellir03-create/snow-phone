# F3-04-E2 论坛嵌套生成与逐请求费用核对

E1-R1 验收基线及检查点 codex/f3-04-e2-base 为 5d62b62f7ea511fe9c8fc46acbd238ae7727395a。独立目录恢复 git archive，抽核 sensitive-write.ts 与基线 Git 对象一致。功能提交 478f9d908602f12ac878f4725b4465f9bcac61ae，仅测试时钟修订后固定候选 d316145ff4831c2c1d2a48e5152e78e7121fa158。git diff 5d62b62 d316145 共 17 文件 +547/-55。报告另交。未合并、推送、部署或观察 CI。

## 权限与效果
- 默认关闭。仅显式 syntheticLocalWrite.generation、隔离传输、宿主审计与确认、角色 synthetic-f3-write、在线 forum.use 授权。一次只提供一个动作。确认绑定角色、连接、权限版本、目标摘要、参数及生成种类。继续使用一次提交许可、存档锁以及实际业务读回，许可逐字段核对生成内容。不走旧引擎回退。
- refresh 使用本次全局语言模型配置快照、callModel 和 forum-generate 注册场景。隔离范围限一条合成帖子、零评论，保留偏好国家和可用语言设置。原页面 collectForumRecords 落盘，核对新帖子、合成作者、原文、回执和操作记录。返回内容仅作数据，续轮无工具。
- publish/reply 必须有文字。可选图片同时要求自动图片开关及全局 SQLite 图片配置。仅一个内联图片请求，限制编码不超过 3000 字符，拒绝外部下载、隐式重试及再次走页面生图。核对正文、父帖、图片及操作记录。上游返回图片错误时允许经确认的文字单独提交，续轮明确 failed_text_only。取消、超时和权限失效不能自动改走文字提交。
- 一次任务上限两次主请求、一个工具动作、一次子请求，合计不超过 Agent 的三次模型及三步上限。嵌套可配置为 0。模型调用总额度不足时拒绝生成。共用原 Token、单步与总超时、队列、结果大小及取消链。未放宽其他批次权限、后台行为或 F2 计价策略。

## 费用与审计
主请求和子请求各有匿名 ID，共用父任务审计 trace。宿主回调记录权限版本、动作、耗时、尝试、模型配置版本、状态、分项 usage、账单及单次工具效果。按实际传输派发计数。语言汇总逐次相加，图片请求与图片 Token 独立，不重复加入 SDK 汇总。没有可信回单时费用未知，币种不同时不相加。宿主只接受绑定具体 Response 的可信账单，浏览器和模型内容不能指定金额。初测的虚拟费率计算已移除。无真实货币价表、付费流量或生产对账结论。
- 27 组 Chromium 主页面样本包括 9 组刷新、6 组图文、6 组图片失败文字成功、6 组纯文字。回环实际主 HTTP 54、论坛子 HTTP 9、图片子 HTTP 12。每组一次工具、一次终态。可见 87–106 ms，工具定义 294–779 B。缺 usage 15/75（3 组全缺和 6 个图片失败），未知不填零。混合币种样本保留分项。正常刷新夹具主输入/输出 14/6、论坛子 11/4。正常图文主 14/6、图像子 5/4。仅为模拟值。
- engine.mjs 和 engine-{legacy,sdk}.log，三协议 JSON/SSE、相同任务与回环子调用，每引擎 720 条。引擎夹具不含真实页面落盘，旧引擎仅在对照中使用相同子调用适配。主 14/6，刷新子 11/4 或图像子 5/4，夹具均带 usage。任务结束活动、队列均 0。未控制 GC，不外推云端或据此推算节费。

|引擎|主/子 HTTP|定义总 B|冷启动 ms|后续 p50/p95 ms|RSS/堆增量 B|CPU 用户/系统 ms|
|---|---|---:|---:|---|---|---|
|旧|1440/720|5475360|32.99|2.88/5.11|161476608/58143496|3406/312|
|SDK|1440/720|414480|41.27|4.07/7.02|171241472/92290888|4187/438|

SDK 缩小了定义体积，本次延迟和内存增量较高。主要维护成本为生成内容、浏览器存档和服务端证明的一致性。

## 文件与证据
- server/src/b1 下 sdk-single-tool.ts、tool-turns.ts 记录主调用完成状态。server/src/core 下 app.ts、private-chat.ts、local-write.ts、app-tool-policy.ts 管理隔离选项、请求快照与工具投影。app-tool-usage.ts、image.ts 处理生成与账单。app-tool-guard.ts、app-tool-audit.ts、browser-tool-bridge.ts、sensitive-write.ts 管理确认、审计、派发和证明。server/src/prompts.ts 增加英文说明。小手机.html 复用处理器，未改界面。server/tests 下 browser-tool-bridge.test.mjs、local-write-cases.mjs、app-tool-usage-cases.mjs 使用合成夹具和回环 HTTP。未改依赖、锁文件或数据库。
- local-evidence/F304/F3-04-E2/。Node 24.13.0、npm 11.20.0、Playwright 1.58.2 Chromium 1208，沿用双锁 npm ci。首轮编译发现生成结果联合类型未收窄，已修正。初版 verified-related.log 1352/1364 退出 1，凌晨实时时钟与固定 05:00 合成页面相差超过 15 分钟授权有效期。schedule.log 及恢复目录独立双锁 npm ci --offline 后 base-schedule.log 均复现。仅在 B1b 测试对齐 Node Date 与 Playwright，保留实际超时、断言和 04:59:59/05:00:00 边界，schedule-fixed.log 12/12。
- 最终候选 final-exits.txt、final-*.log 均退出 0。npm --prefix server run build。node --test 的 browser-tool-bridge 下 B1b 时钟 12、E2 重点 63、E2 专项 81 全过，含拒绝、篡改、预算、断连、丢回执、换页、换角色、在途撤权、超时、溢出、过期、图片外链拒绝及混合账单。app-tool-guard 34、agent-resources 7、sdk-app-contract 307。上述四套及 app-tool-policy、sdk-calendar、tool-turns、app-tool-audit 关联 1364/1364。npm run test:all 1629/1629，npm run test:memory 45/45，隔离 OB 3.6.14。
- 回滚停用 generation，刷新须同时卸载该试点，取消在途，已发未决逐项核查，禁重放。可在独立分支从检查点恢复，不撤销已落盘业务数据。未验证正式账号、真实供应商费用、持久跨重启防重、跨进程原子撤权、外部图片或全量论坛生成。F2-08 合入后另核。F 只在 E2 验收后提交清单。