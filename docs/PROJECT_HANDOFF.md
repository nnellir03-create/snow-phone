# Snow Phone 项目移交说明

按任务查[模块索引](MODULE_INDEX.md)。安装与启动见[从源码启动](#从源码启动)，数据操作先看 [README 存储说明](../README.md#存储方式)。部署证据见 [G2 索引](G2_INDEX.md)。追溯 F3 批次看[历史目录](archive/f3/README.md)。

## 角色架构与性能候选版

[架构精简专项](AGENT_ACCEPTANCE.md#架构精简专项)的代码范围为 `c0e4fa3..4253e85`。后续[原地删减](AGENT_ACCEPTANCE.md#原地删减复验)至 `3995611`，已完成本地定向验证。随后对照账号版发布支线 `fix/turns21` 的 `c461693` 补回[按轮读取、参数保存与回复展示](API.md)，复核任务领取和账号准入。

2026-12-26 在 `ebf7465` 上接入[请求与 SQLite 日志](../server/README.md#http-与-sqlite-运行日志)，代码 `a90a299`。本地回放中 20 条私聊请求包含 25,916 次数据库调用，含语句准备。第四轮已用隔离账号定位并复用预编译语句，保留权限、来源和回执复核。`6521f8c` 修复了保存读回期间提前发起来电的问题。见[第四轮验收](AGENT_ACCEPTANCE.md#第四轮本地优化与五问复审)。详见[日志验收](AGENT_ACCEPTANCE.md#运行日志复验)。

先读[逐项验收与代码审查](AGENT_ACCEPTANCE.md)。当前整合目录为 `.snow-phone/snow-01`，分支 `feature/architecture-01`，本轮从 `d995b42` 接续。已接入 02、03、04、[21 私聊工作流](ACCOUNT_AGENT_TOOLS.md#私聊工作流)和 Android 0.2.7。旧标签 `snowphone/01-integrated-21` 仅标识上一轮。使用 `git diff --name-status d995b42 HEAD` 核对本轮文件，另用 `git status --short` 核对未提交内容。保留未跟踪的原交接文档。

2026-12-26 已用独立测试账号验证登录、保存、工具回执、离页接回、换行暂存操作、感知读回、模型请求体积和用量。此前两批真实请求授权均已用完。后续回归使用模拟服务。`8a618d1` 已完成[修复后的 20 轮复验](AGENT_ACCEPTANCE.md#修复后的-20-轮复验)。实测与离线回放的区别见[对话实测与离线复验](AGENT_ACCEPTANCE.md#对话实测与离线复验)。`Open-Snow-Test.cmd` 仅存在本机整合目录的上一级，使用临时回环地址和新浏览器。关闭最后一个测试页即可退出。

最新要求是离页后继续已受理任务。关闭最后一页后不新开定时任务。重开须核对账号、设备会话与原业务记录，禁止重发结果未知的模型或工具请求。仅用合成账号、全新浏览器和本地模拟服务验证。仍需核实性能和真机行为，最新 PR CI 通过前不得合并。未发布，保留原访问地址、设置、缓存与存档。

旧订单和缺留言计划不再因浏览自动处理。新到期事件与已成功保存的新业务可继续调度。桌面计划和情侣邀请由页面提供角色、日期及时区，服务器核对真实记录。缺凭据的旧账号页会拒绝这两类请求，正常重新打开即可取得新版。不要清站点数据。已发送而结果未知的操作不得自动重放。

网页入口、`frontend/desktop.js`、`phoneAssets` 和 Fastify 服务必须来自同一版本。记忆首页使用带 `summary: true` 的 `view`，浏览器和服务端一起回退。回退只切换隔离环境中的代码，保留访问地址、缓存配置和业务数据。

## 2A 前端拆分

[PR #26](https://github.com/nnellir03-create/snow-phone/pull/26) 已合入 main（[7a00b8c](https://github.com/nnellir03-create/snow-phone/commit/7a00b8c6ad5e9b80db2a0a79387bf31fb2c1a7a8)）。本次记录源码合并与测试结果，线上部署版本仍需单独核对。

- [小手机.html](../小手机.html) 仍是入口。按[模块索引](MODULE_INDEX.md)定位 6 份样式和 5 个脚本，分别处理样式层叠、应用目录、界面翻译、本地时间、钱包计算和字体设置。聊天、事件分发、存储初始化与写入仍在入口。
- 发布和回滚时，入口、[frontend 目录](../frontend/)、[静态资源白名单](../snow-phone-music.cjs)和 [Fastify 路由](../server/src/core/app.ts)须来自同一版本。新增资源时同步更新 `phoneAssets`。保留样式顺序与经典脚本加载顺序，检查本地文件、旧版 HTTP 和账号模式。
- 本地最终 `npm run test:all` 通过 2,756 项，无跳过。日程请求丢失响应后的重试用例曾失败一次，单文件复测和最终全量复测均通过。合成数据下，390×844 中文首页与 1280×900 英文首页拆分前后截图分别一致。GitHub [分支检查](https://github.com/nnellir03-create/snow-phone/actions/runs/51280310819)和 [PR 检查](https://github.com/nnellir03-create/snow-phone/actions/runs/51280398993)均通过。

[当前状态](../STATUS.md) · [部署说明](DEPLOYMENT.md) · [旧版交付与验收](archive/2026-12/HANDOFF.md)

## 从源码启动

在仓库根目录使用 Node.js **24.13.0** 和 npm **11.20.0**。

按[工程验收规则](../AGENTS.md#engineering-quality)，本地复验复现用例和受影响路径，代码合并前以最新提交的 GitHub PR 完整 CI 为准。合并提交通过 main CI 后不自动重复本地全量。仅在高风险、确认覆盖缺口或 CI 无法执行时按需补查。确需本地全量时才运行以下命令。

```powershell
node --version
npm.cmd --version
npm.cmd ci
npm.cmd --prefix server ci
npm.cmd start
```

默认地址为 [小手机首页](http://127.0.0.1:8765/)。启动命令先编译 TypeScript，再启动 Fastify。遇到 `EADDRINUSE`，先检查 8765 的监听进程。更新服务端源码后，需重启已确认身份的 Snow Phone 进程。单独改动首页 HTML 时，可直接刷新浏览器。

在「设置 → 模型与连接」配置并激活文字、语音、生图模型。文字模型支持 OpenAI Compatible、Gemini Native 和 Anthropic Native。使用本地 Qwen3-ASR 时，需在主机上运行现有 ASR 服务，Snow Phone 从回环接口调用。移动端通过现有私有 Tailscale Serve 入口访问 Fastify。Tailscale、模型会话与音乐入口见 [README](../README.md)。

## 数据和权限

- 模型配置与设备定位保存在后端受保护的 SQLite，Windows 默认目录为 `%LOCALAPPDATA%\Snow Phone\config`。模型凭据、会话链接、数据库及 WAL 文件由部署负责人在本机管理。
- 旧版浏览器聊天存档按访问地址隔离。账号版还需保留服务端业务库、媒体和记忆根。迁移设备前，从原访问地址导出业务备份，再在目标地址恢复。业务备份与后端配置库分别移交。
- 角色天气开关随浏览器业务设置保存。地点按浏览器标识在后端保存，设备位置可在天气感知区撤销。定位缓存 30 分钟，天气缓存 15 分钟。精确坐标用于天气供应商查询，模型上下文仅包含天气及位置说明。
- 热梗辅助使用固定公开查询，从 Hacker News 取得参考资料。测试和移交使用合成存档与合成模型配置。

## 工程验收

```powershell
npm.cmd run test:browser:install
npm.cmd run test:all
```

## 回滚

每次上线和回滚均须遵守[手机账号版数据保护要求](DEPLOYMENT.md#手机账号版数据保护)。上线前记录当前提交及运行环境。在单独的工作目录检出待恢复的提交，按该版本安装依赖并构建。确认监听 8765 的服务身份后用回滚版本重启。沿用原配置目录和原访问地址。回滚仅切换代码，不向用户本人账号或手机本地存储写入备份。定位新增表与已有模型配置表独立。
