# Snow Phone

## 全局规则

- 开始任务先核对分支、工作区和 [当前状态](STATUS.md)。从下方选一个相关模块，定位需要的符号和测试。遇到跨模块调用、接口变化或失败用例再沿依赖读取。默认不扫描整个仓库，不加载全部文档或旧报告。
- 只改已授权范围。保留 Fastify 单体、回环端口 8765、已有私有入口、认证、Origin、CSRF、出站限制、账号隔离和角色授权。发布或迁移须在授权范围内。
- 云端备份已配置[自动轮换](docs/DEPLOYMENT.md#云端备份自动轮换)。部署、回滚或清理前核对实际运行版本、受保护的回滚备份和轮换任务状态。不要按备份总数手动删减，也不要将本地发布包、审批记录或恢复点纳入云端轮换。
- 每次部署、升级、迁移、回滚和验收都必须保留手机账号版原有访问地址和本地存储（包括 localStorage、IndexedDB 和站点数据）。即使已获上线授权，也不得写入、重置、覆盖、清除或迁移用户本人的本地数据、账号设置和存档。不得要求用户清除站点数据。验证只用隔离的合成账号、存档和全新浏览器上下文。若发布或首次加载会改变上述数据，停止发布并说明影响。
- 改模型、工具、上下文或语言测试时遵循 [模型规则](docs/MODEL_RULES.md)。模型指令用自然英文，用户及角色原文保持不变。按能力使用全局 SQLite 配置快照。
- 文档改动检查链接、引用和差异。实现与发布按下方验收规则执行。更新对应模块说明，当前状态只记版本、最新进度和未解决问题，旧阶段报告归入 docs/archive/。

## 项目结构

- 小手机.html 是网页入口，ai/ 是客户端桥接，storage/ 负责浏览器存储。
- server/src/ 是 Fastify 服务与业务模块，server/tests/ 和 tests/ 是回归测试。
- android/ 是安卓助手，deploy/ 是部署配置，docs/ 是模块说明与归档。

## 分层开发规则

开始改动前，先按下表确定业务归属，再从[模块索引](docs/MODULE_INDEX.md)定位实现与测试。服务端路径相对 `server/src/`。跨层调用和实例见[依赖与分层](docs/DEPENDENCIES.md)。

| 要改的行为 | 负责层和入口 |
| --- | --- |
| 页面、交互、浏览器存档 | `frontend/start.js` 装配页面，功能界面放在 `frontend/`。账号请求走 `ai/`，浏览器持久化走 `storage/`。区分本地存档与账号数据 |
| 服务启动、私聊编排、实时权限、任务调度、执行与恢复 | `core/app.ts` 装配各模块。私聊看 `core/private-chat.ts`，工具授权看 `core/app-tool-policy.ts`，日程调度看 `core/account-daily.ts` |
| 角色与用户资料、聊天记录、社交、日历日程、花园、业务回执 | `business/` 负责业务规则、业务路由与事务。数据入口看 `authority.ts` 和 `profile-repository.ts` |
| 记忆召回、空间、材料、事实、索引、整理与审核 | `memory/` 负责来源、角色与空间检查及记忆读写。请求看 `service.ts`，任务看 `jobs.ts` |
| 模型协议、请求、响应、工具轮次和模型决策 | `b1/` 负责模型调用。看 `client.ts`、`tool-turns.ts`、`private-decision.ts`。从调用方接收配置快照、预算、计费和执行能力 |
| 模型设置、设备密钥、语音和图像配置、位置记录、用量账单 | `b2/repository.ts` 管理配置库，`b2/app.ts` 提供设置接口和连接测试。设备定位看 `b2/location-service.ts`，私有数据路径看 `b2/location.ts`。媒体请求、定位和账单的 HTTP 鉴权留在 `core/` |
| 工具目录、参数、工作流、回执判定 | `tools/` 定义可用操作的格式和步骤，通过注入的函数执行。工具可见不代表已授权，具体操作仍须经 core 实时检查和对应业务校验 |
| 可复用判断与跨层契约 | `policy/` 放隐私、拒绝意图、字段筛选等纯规则。共用消息、应用参数和模型字段分别看 `contracts.ts`、`app-schemas.ts`、`model-contracts.ts` |

- 按职责拆分同一功能。例如新增日程工具，参数和回执判定放 tools，模型轮次放 b1，权限与派发放 core，日程校验和落库放 business。只改其中一个行为时，限定在对应层。
- business、memory、b1、b2、tools 都不得反向依赖 core。b1 和 tools 不依赖 business、memory、b2，tools 不依赖 b1。b2 不依赖 business、memory、tools，仅设置入口 `b2/app.ts` 可调用 b1。配置仓库不得间接加载设置入口或模型客户端。policy 在项目内只依赖自身。
- 上述边界也适用于直接类型引用。需要上层能力时，由调用方注入最小接口。新代码直接引用实现所在层，保留已有兼容出口，禁止通过再导出或共享文件绕行。新增职责或调整边界时同步更新本表、模块索引和依赖测试。
- 改动服务端依赖后，在已安装双锁文件依赖的 Docker 项目根目录先运行 `npm --prefix server run build`，再运行 `node --test server/tests/runtime-dependencies.test.mjs` 检查循环与越层，并按受影响行为运行针对性回归。

## 文档索引

[API](docs/API.md) · [Agent](docs/ACCOUNT_AGENT_TOOLS.md) · [记忆](docs/MEMORY.md) · [日历](docs/CALENDAR.md) · [感知](docs/REALITY_SENSE.md) · [部署](docs/DEPLOYMENT.md)

[按功能查代码入口](docs/MODULE_INDEX.md) · [启动、权限与回滚](docs/PROJECT_HANDOFF.md)

## Engineering quality

- 本项目后续开发和测试均在 Docker 中进行。每次开发、测试结束后，及时清理本次产生的开发测试缓存和废弃构建。保留开发环境、项目架构、核心项目开发资料和 Git 仓库。清理前核实资源归属，只处理本项目可重建的临时产物，保留在用镜像、持久卷、账号数据、配置、密钥和恢复资料，禁止全局清理。

- Work within the approved batch. Preserve the index, unstaged edits and untracked files before editing a dirty worktree. Store checkpoints locally, exclude credential files and user exports, and validate recovery in an independent directory. Do not reset, clean, overwrite, or publish existing work to create a checkpoint.
- Use the exact Node version in `.nvmrc` and npm version declared in `package.json`. Install from both lockfiles with `npm ci` and use the Chromium build selected by the locked Playwright package.
- For a bug fix, first capture the reproduction and add a focused automated test that fails for the expected reason. If an automated reproduction is technically unavailable, record the reason and reproducible manual steps. Separate environment failures from assertion failures.
- After the smallest in-scope bug fix, rerun the reproducer and targeted tests for the affected behavior locally. Do not require a full local regression run after every fix. For documentation-only changes, check the diff, references, and links.
- Require the full GitHub PR CI suite to pass on the latest revision before merging code changes. For documentation-only PRs, require all checks selected by the existing workflow. Local results cannot replace a required CI gate. Once main CI passes for the merged commit, do not automatically repeat the full suite locally.
- Run additional local checks only for high-risk changes, a confirmed coverage gap, or when CI cannot run. Explain the reason and limit checks to what is necessary. Run `npm run test:all` locally only when the full suite is necessary.
- Never remove existing tests, weaken assertions, or bypass failed gates. Record the versions, commands, exit codes, counts, and unresolved failures. Keep assertions, timeouts, and required coverage intact. Report skipped or unavailable checks as unverified.
- Use synthetic fixtures, fresh browser contexts, and local providers for regression. Keep credentials, real user archives, and private logs out of fixtures, reports, and remote repositories. Report workflow configuration, local test results, and observed CI results independently.
