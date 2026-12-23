# Snow Phone

## 全局规则

- 开始任务先核对分支、工作区和 [当前状态](STATUS.md)。从下方选一个相关模块，定位需要的符号和测试。遇到跨模块调用、接口变化或失败用例再沿依赖读取。默认不扫描整个仓库，不加载全部文档或旧报告。
- 只改已授权范围。保留 Fastify 单体、回环端口 8765、已有私有入口、认证、Origin、CSRF、出站限制、账号隔离和角色授权。发布或迁移须在授权范围内。
- 改模型、工具、上下文或语言测试时遵循 [模型规则](docs/MODEL_RULES.md)。模型指令用自然英文，用户及角色原文保持不变。按能力使用全局 SQLite 配置快照。
- 文档改动检查链接、引用和差异。实现与发布按下方验收规则执行。更新对应模块说明，当前状态只记版本、最新进度和未解决问题，旧阶段报告归入 docs/archive/。

## 项目结构

- 小手机.html 是网页入口，ai/ 是客户端桥接，storage/ 负责浏览器存储。
- server/src/ 是 Fastify 服务与业务模块，server/tests/ 和 tests/ 是回归测试。
- android/ 是安卓助手，deploy/ 是部署配置，docs/ 是模块说明与归档。

## 文档索引

[API](docs/API.md) · [Agent](docs/ACCOUNT_AGENT_TOOLS.md) · [记忆](docs/MEMORY.md) · [日历](docs/CALENDAR.md) · [感知](docs/REALITY_SENSE.md) · [部署](docs/DEPLOYMENT.md)

[按功能查代码入口](docs/MODULE_INDEX.md) · [启动、权限与回滚](docs/PROJECT_HANDOFF.md)

## Engineering quality

- Work within the approved batch. Preserve the index, unstaged edits and untracked files before editing a dirty worktree. Store checkpoints locally, exclude credential files and user exports, and validate recovery in an independent directory. Do not reset, clean, overwrite, or publish existing work to create a checkpoint.
- Use the exact Node version in `.nvmrc` and npm version declared in `package.json`. Install from both lockfiles with `npm ci` and use the Chromium build selected by the locked Playwright package. Run `npm run test:all` for acceptance.
- For a bug fix, first capture the reproduction and add a focused automated test that fails for the expected reason. If an automated reproduction is technically unavailable, record the reason and reproducible manual steps. Separate environment failures from assertion failures.
- After the smallest in-scope fix, rerun the failing case and then the affected and full regression suites. Record the versions, commands, exit codes, counts, and unresolved failures. Keep assertions, timeouts, and required coverage intact. Report skipped or unavailable checks as unverified.
- Use synthetic fixtures, fresh browser contexts, and local providers for regression. Keep credentials, real user archives, and private logs out of fixtures, reports, and remote repositories. Report workflow configuration, local test results, and observed CI results independently.
