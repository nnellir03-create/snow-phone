# Snow Phone 项目移交说明

## 当前交付

账号版角色工具、网页前台主动唤醒与应用内语音来电已于 2026-12-22 上线，版本为 `agent-fcdf55936f05`。参见[工具清单和验收记录](ACCOUNT_AGENT_TOOLS.md)。网页回到前台或恢复联网会补查，锁屏或关闭网页期间没有常驻唤醒。本次发布基于本地验收构建，发布时尚未将该批修改同步到 GitHub。

Snow Phone 是运行于本机的手机浏览器角色互动应用。当前源码包含 D4.3 多模态联动，角色动态、每日角色日程与日记，私聊短信风格与气泡设置，以及 D4.4.0 设备定位和 D4.4.1A 天气感知。正式功能的供应商、实机和工程验收状态分别见下文。

账号版已接入[现实感知](REALITY_SENSE.md)。[安卓助手](../android/README.md) 0.2.2 支持在浏览器确认小米登录后同步健康摘要。网页按角色授权，使用 `get_user_status` 查询。后台仅同步数据，感知事件在网页回到前台后交由角色分别判断。临时摘要在服务端内存里最多保留 24 小时，重启会提前清空。安卓构建与测试独立于网页和服务端回归。

## 从源码启动

在仓库根目录使用 Node.js **24.13.0** 和 npm **11.20.0**。

```powershell
node --version
npm.cmd --version
npm.cmd ci
npm.cmd --prefix server ci
npm.cmd start
```

默认地址为 [小手机首页](http://127.0.0.1:8765/)。启动命令先编译 TypeScript，再启动 Fastify。遇到 `EADDRINUSE`，先检查 8765 的监听进程。更新服务端源码后，需重启已确认身份的 Snow Phone 进程。单独改动首页 HTML 时，可直接刷新浏览器。

在「设置 → 模型与连接」配置并激活文字、语音、生图模型。文字模型支持 OpenAI Compatible、Gemini Native 和 Anthropic Native。使用本地 Qwen3-ASR 时，需在主机上运行现有 ASR 服务，Snow Phone 从回环接口调用。移动端通过现有私有 Tailscale Serve 入口访问 Fastify。Tailscale、模型会话与音乐入口见 [README](../README.md)。

## 代码入口

| 范围 | 入口 |
| --- | --- |
| 手机网页、设置、聊天和日程 | [小手机.html](../小手机.html) |
| HTTP 客户端、登录与 CSRF | [core-client.js](../ai/core-client.js) |
| Fastify 核心、路由与静态入口 | [app.ts](../server/src/core/app.ts) |
| 私聊、语言模型请求及上下文 | [private-chat.ts](../server/src/core/private-chat.ts) · [context.ts](../server/src/context.ts) · [prompts.ts](../server/src/prompts.ts) |
| 定位、天气查询与缓存 | [location.ts](../server/src/core/location.ts) · [weather.ts](../server/src/core/weather.ts) |
| SQLite 打开、数据路径与配置 | [repository.ts](../server/src/b2/repository.ts) · [location.ts](../server/src/b2/location.ts) |
| 浏览器存档与备份 | [storage](../storage/) · [README 中的备份流程](../README.md#本地存档备份与恢复) |

## 数据和权限

- 模型配置与设备定位保存在后端受保护的 SQLite，Windows 默认目录为 `%LOCALAPPDATA%\Snow Phone\config`。模型凭据、会话链接、数据库及 WAL 文件由部署负责人在本机管理。
- 浏览器聊天存档按访问地址隔离。迁移设备前，从原访问地址导出业务备份，再在目标地址恢复。业务备份与后端配置库分别移交。
- 角色天气开关随浏览器业务设置保存。地点按浏览器标识在后端保存，设备位置可在天气感知区撤销。定位缓存 30 分钟，天气缓存 15 分钟。精确坐标用于天气供应商查询，模型上下文仅包含天气及位置说明。
- 热梗辅助使用固定公开查询，从 Hacker News 取得参考资料。测试和移交使用合成存档与合成模型配置。

## 维护与验收

```powershell
npm.cmd run test:browser:install
npm.cmd run test:all
```

交付时本地完整门禁为 **41 项通过**，其中静态分析退出 0、根测试 6 项、服务端 29 项、存档浏览器 1 项、服务端浏览器 5 项。浏览器定位授权与拒绝使用 Chromium 模拟验证。Open-Meteo 已通过真实查询验证。用户随后在本机成功保存了设备定位并取得对应天气，实测位置不记录在移交文档。

真实云端语言模型的全协议验收、真实语音联调和 Tailscale 手机实机定位属于待验收项目。CI 状态以 GitHub Actions 实际记录为准。本轮工作记录见 [D4.3 联动报告](MONOLITH_BATCH_D43.md)、[定位验收](MONOLITH_BATCH_D440_LOCATION.md)及[天气验收](MONOLITH_BATCH_D441A.md)。

## 回滚

上线前记录当前提交及运行环境。在单独的工作目录检出待恢复的提交，按该版本安装依赖并构建。确认监听 8765 的服务身份后用回滚版本重启。沿用原配置目录和原访问地址。涉及业务存档恢复时，先从维护界面导出当前快照，再验证目标备份。定位新增表与已有模型配置表独立。
