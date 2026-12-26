参阅[项目说明](../README.md)中的安装步骤、运行模式及许可范围。

# Snow Phone Fastify 核心

在仓库根目录用 Node 24.13.0 和 npm 11.20.0 安装两份锁文件依赖并运行 `npm start`。正式服务监听 `127.0.0.1:8765`。用受保护配置目录的 `session-links.txt` 中的完整链接为对应浏览器建立同源会话。接口读取服务端 SQLite 的激活模型配置，再通过内部客户端直接请求 OpenAI Compatible 供应商。

| 路径 | 用途 |
| --- | --- |
| `/model-settings/` | 配置管理和手动模型诊断 |
| `/api/v1/b2/session` | 建立或恢复浏览器会话 |
| `/api/v1/b2/settings` | 列表、配置编辑、删除与激活 |
| `/api/v1/b2/probe` | 当前配置的列表、非流式和 SSE 诊断 |
| `/api/v1/b2/private-chat` | 私聊生成 |
| `/api/v1/b2/language/:scene` | 业务场景语言生成 |
| `/api/v1/ai/*` | 已退役的接口，返回 410 |

B1 的低层协议用例保留在测试中。正常启动由 Fastify 核心提供全部正式文字接口。按[工程验收规则](../AGENTS.md#engineering-quality)在本地定向复验，代码合并前要求 GitHub PR 完整 CI 通过。部署、数据保护和回滚见 [D2 实施及验证](../docs/MONOLITH_BATCH_D2_STATUS.md)。

## HTTP 与 SQLite 运行日志

用 [核心入口](src/core/index.ts) 或 [账号入口](src/core/account-runtime.ts) 启动时，默认把摘要逐行输出为 JSON，写入进程的标准错误流。日志由现有服务管理器收集和轮转。程序不创建日志库或新增网页查询接口。单独导入模块的脚本和测试默认静默。

| 启动前设置 | 记录范围 |
| --- | --- |
| `SP_PERF_LOG=summary` | 每次 HTTP 请求的结束状态和数据库汇总。SQLite 报错或单次调用达到 50 ms 时另记明细。 |
| `SP_PERF_LOG=detail` | 在摘要基础上记录每次 SQLite 操作。只建议短时排查，日志量会明显增加。 |
| `SP_PERF_LOG=off` | 关闭这组日志。使用原生数据库对象，不安装请求计时钩子。 |

在浏览器网络面板复制响应头 `X-Request-ID`，用这个值查同一个 `requestId`。编号由服务端生成，账号网关转给核心时保留同一编号。没有收到响应头时，可按 UTC 时间、路径模板、状态和错误码缩小范围。

- `http` 每个外部请求只计一次。记录 `method`、`route`、`status`、`durationMs` 和出错时的 `error`。账号操作只附带允许列表内的 `action`。没有匹配到路由模板时使用 `unmatched`，未收到响应便断开时状态可为空。流式聊天即使返回 200，也要检查 `error`，例如 `invalid_tool_arguments`。
- `task` 表示客户端提前断开后，原服务端任务的终态。与 `http` 共用编号，耗时从最初接到请求算起。两行的耗时和数据库计数存在重叠。单看 `client_disconnected` 无法判断任务是否完成。
- `upstream` 记录经 [统一 HTTPS 传输](src/upstream.ts) 发出的请求，涵盖连接前校验、响应状态、读到流结束或提前断开。仅标记请求方法及是否为 MCP，不记录目标地址。调用传输函数之前的准备时间、独立音乐适配器及外部进程内部请求不在此范围。
- `dbCount`、`dbMs`、`dbErrors`、`dbMaxMs` 和 `dbSlowest` 分别是数据库调用次数、累计毫秒、错误次数、最慢一次耗时及操作类别。语句准备和执行分开计数。游标在耗尽、提前结束或出错时合并计一次，只累计原生调用耗时。HTTP 耗时已包含同步数据库耗时。
- `sqlite` 带库别名、操作类别和耗时。失败时记录 `sqlite_error` 和可用的数值 `sqliteCode`。例如 `accounts`、`run.update`、`2067` 表示账号库的一次更新遇到唯一约束。仅覆盖 [Node SQLite 适配器](src/timed-sqlite.ts) 的打开、关闭、直接执行、准备、查询、写入与迭代。独立 OB 进程内部查询没有纳入计时。后台工作可能没有请求编号。

[记录器](src/runtime-log.ts)不输出原始 URL、查询参数、账号或角色标识、请求头和正文、模型内容、密钥、SQL、绑定参数、文件路径、异常原文及堆栈。未知服务异常归类为 `service_error` 或 HTTP 状态码。错误流阻塞时丢弃当前记录，后续可写时用 `dropped` 报告数量。日志是排查线索，业务是否已生效仍须核对存档和回执。

## 浏览器回归

在仓库根目录构建服务后，运行 `node --test server/tests/navigation-refresh.test.mjs server/tests/business-cutover.test.mjs`。首次打开和刷新后需等页面的异步存档初始化完成，再访问测试接口。音乐分享用例检查丢失回执后的重试、消息去重和刷新页面后的读回结果。另有独立用例检查浏览器和 Fastify 服务重启后的恢复。

论坛用例在离开页面并返回生成结果前拦住默认帖的写入，只用含新帖样例的 PUT 作为保存凭据，并在刷新后核对内容。论坛等待本次初始化保存，不放宽其他写入的版本和冲突检查。
