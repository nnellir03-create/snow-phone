# Snow Phone 单体迁移 A 批次验收

日期 2026-12-07（香港时间）。仅验证旧基线、保护数据和形成 B 规格。源基线为 `bbb9c24a35fc0576809dbd72e338da6c8afdb850` 加先前验证过的工作树快照。旧 3B.1 B–F 继续暂停。A 不修补旧 Gateway，不执行新架构代码或数据迁移。

## A1 固定工具链

从已验证的本地检查点恢复源文件到独立目录 `%TEMP%\snow-phone-a-20261207\repo`。运行环境只在当前 PowerShell 进程设置 PATH 和 PLAYWRIGHT_BROWSERS_PATH。原项目、全局 PATH 和原版门禁保持原状。

| 项目 | 实际值与结果 |
|---|---|
| Node | `%TEMP%\snow-phone-a-20261207\package\bin\node.exe`，`v24.13.0`。来自 npm 固定版本 node-win-x64。 |
| npm | `D:\Node\node_modules\npm\bin\npm-cli.js`，由上述 Node 启动，`11.20.0`。 |
| 根目录及服务端依赖 | `npm ci --no-audit --no-fund` 退出 0，152 个包；`npm --prefix server ci --no-audit --no-fund` 退出 0，52 个包。已有可选依赖出现弃用警告。 |
| 浏览器 | 锁定 Playwright 1.58.2，`npm run test:browser:install` 退出 0，Chromium v1208 / Chrome for Testing 145.0.7632.6，包含同版 Headless Shell。未用系统 Chrome 或 Playwright 模块替换。 |

首次解包脚本误将可执行文件定位到 `package/node.exe`，因此该次未执行安装或测试。改用压缩包实际路径 `package/bin/node.exe` 后完成验证；该错误属于环境准备。

## A2 原样回归

在隔离工作目录执行既有 `npm run test:all`，统一入口退出 **0**。静态检查、测试与构建合计 **24 项测试通过**，无失败和跳过。

| 门禁 | 实际退出码 | 结果 |
|---|---:|---|
| 静态检查 `npm run lint` | 0 | ESLint 检查工程及两份 HTML。 |
| 根测试 `npm test` | 0 | 6 项通过，存储单元及音乐 HTTP 边界集成。 |
| Gateway `npm --prefix server test` | 0 | TypeScript 编译通过，16 项通过，包含内存协议、场景、授权及本机桥接。 |
| 存档浏览器 `npm run test:browser` | 0 | 1 项通过，合成数据往返与多个 Origin。 |
| 私聊浏览器 `npm --prefix server run test:browser` | 0 | TypeScript 编译通过，1 项通过，私聊及其他文字业务链路。 |

现有测试、预期、超时和门禁未改。CI 本轮未运行、未验证。真实供应商/真实账号配置、实际 Tailscale、网易云扫码和播放及真机语音/蓝牙未覆盖；它们与本地合成测试的通过结论分开。

## A3 旧链、404 与 P0-1

`现有网页 → 全局选择（浏览器）→ 同源代理 8765 → 旧 Fastify 8766 → Scene/Context/Prompt → 协议 adapter → 外部端点`。正常 inline 路径将选中的配置 ID、URL、Key 和 model 交给 Gateway；Gateway 该分支固定 OpenAI Compatible。旧 profile 引用仍由 Registry 解析，媒体还可按绑定与类别默认选择。实际 URL 由 `EndpointPolicy.base()` 规范化后再由 `OpenAICompatibleProvider` 追加相对路径；当前不猜测版本路径。探针使用构造函数注入的 `textTransport`，未放宽生产白名单、HTTPS、DNS 或重定向策略，零出站供应商流量。

### 可复现步骤与实际证据

1. 从本报告 A1 环境执行 `npm --prefix server test`，其中 `gateway.test.mjs` 的「one explicit global selection … redacted 521 diagnostics」会驱动两种上游失败，并断言摘要没有响应正文或 Key。
2. 补充探针以 `buildGateway` 启用合成真实模式注册 `audit.invalid` 白名单，建立同源会话和 CSRF，发送带稳定 turnId、独立 attemptId、合成模型与显式授权的 `POST /api/v1/ai/text/stream`。注入传输只在 `/v1/chat/completions` 返回有效 SSE，其他路径返回合成 404。把目标换成不存在的本机路由，再在正确目标注入 HTTP 521。探针退出 0。
3. 通过请求 ID 匹配 HTTP 结果与 SSE error。SSE 已输出 start 时 HTTP 200，端到端成功应以收到并校验 done 为准。

| 输入或故障 | 实际目标 | 实测 |
|---|---|---|
| `https://audit.invalid/v1` 或完整 `/v1/chat/completions` | `/v1/chat/completions` | 均 HTTP 200 + 成功终态，发送 model 保持 `[fixture]model`。 |
| 只填根地址，桩要求 `/v1` | `/chat/completions` | HTTP 200，SSE `provider_failed`，`upstream.status=404`。 |
| 把列表端点 `/v1/models` 当基址 | `/v1/models/chat/completions` | HTTP 200，SSE `provider_failed`，`upstream.status=404`。 |
| 本地路由不存在 | 无上游调用 | HTTP 404，`route_not_found`。 |
| 代理端口由 Python 服务占用 | 桥接器转发到错误进程，Gateway 无请求 | 空正文 HTTP 404，无请求 ID，实际浏览器客户端代码报 `HTTP 404`。动态隔离端口复现了用户报告的 8766 错误进程行为。 |
| 正确路径，桩返回 521 | `/v1/chat/completions` | HTTP 200，SSE `provider_failed`，`upstream.status=521`；既有非流式测试另覆盖外层 502 包裹内部 521。 |
| 服务端未准入的基址 | 无上游调用 | HTTP 422，`endpoint_forbidden`。 |

### P0-1 重新基线

| 类别 | 请求阶段、现有定位与结论 |
|---|---|
| 历史代码缺陷 | 旧的 `confirm(t(...))` 可在授权前因 t 未定义而失败。当前 `小手机.html:3399` 调用 `authorizeTextRequest`，辅助函数在 3314 使用 `systemLocale` 与原生 confirm。旧 3349 行的调用已消失。探针直接断言当前函数含新调用、无旧写法，合成真实模式合同通过。该特定缺陷不在当前基线，本次无代码修复。 |
| 当前真实模式故障 | 没有会话在 `security.ts` 授权阶段返回 401，CSRF 不匹配返回 403，探针验证两者均零上游调用。`小手机.html:3295–3308` 先按配置 ID 和精确原 API 取 Key，`ai/gateway-client.js` 在地址不匹配时返回缺失，所以改地址不补 Key 可在发请求前失败；这项为源码条件，未使用真实凭据复现。随后白名单拒绝为 422，目标路径错误可产生上游 404，正确路径也可能收到 521。探针已复现 422、上游 404 和 521，不能据此推断其他真实用户失败的根因。 |
| 环境故障 | 用户报告当时 8766 由 Python 服务响应。`snow-phone-music.cjs:266–286` 向配置端口转发并透传 HTTP 状态。探针通过动态环回端口启动 Python 空响应服务，再让未修改的桥接器指向它，复现相同的 404、无 Gateway JSON 和无请求 ID。该复现验证因果机制，没有检查或占用现用 8766，也没有还原历史端口状态。 |

本机路由 404、上游 404 和代理错误进程的 404 现有证据可区分。B 验收用新链的实际证据逐项关闭现象；旧链仍保留用于回滚。

### 可重跑工件

- [探针脚本](evidence/batch-a-probe.mjs)，SHA-256 `c3d8374980c768441f8fc765ae8b07fe791837c09dfb6bb31ecd77f4b5471c5b`。
- [原始标准输出与退出码](evidence/batch-a-probe.stdout.txt)，SHA-256 `9c3ddfef7f8b5199a23cbbbc9104d123a527cb81b26d5afd238994c16f247ae5`。Python HTTP 请求日志在 stderr，额外记录了两次 GET health、一次 POST session，均为 404。Python 3.14.0。运行只接触独立工作目录和动态环回端口。

```powershell
$project = '<local-repo>'
$base = Join-Path $env:LOCALAPPDATA 'Temp/snow-phone-a-20261207'
$node = Join-Path $base 'package/bin/node.exe'
$probe = Join-Path $project 'docs/evidence/batch-a-probe.mjs'
Get-FileHash -Algorithm SHA256 $probe
Set-Location (Join-Path $base 'repo')
& $node server/node_modules/typescript/bin/tsc -p server/tsconfig.json
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
& $node $probe
"ACTUAL_EXIT=$LASTEXITCODE"
exit $LASTEXITCODE
```

隔离目录若已清理，可用阶段 0 检查点恢复同一源码、按 A1 安装锁文件后执行。探针只使用合成值；生产出站策略没有改动。

### 全局配置一致性与退役

- 既有合成测试通过。两组地址、合成 Key、模型逐一覆盖桌面、花园、外卖、查手机、购物、Toys、阅读、通话文字，断言 16 次出站匹配选择；另交叉覆盖私聊/论坛、缺失选择、非法模型及未准入端点。浏览器套件通过现有选中配置、调用和本地写入合同。当前验证的是**旧请求携带的明确选择**，后端单一权威、跨标签 revision 和重启持久化属于 B。
- 可复用范围为协议编码/解码、SSE/取消/超时/usage、错误脱敏、出站约束、会话权限、请求详情、预算及提示词、私聊终态守卫。应退役范围为独立监听/代理、客户端携带 URL/Key 的业务请求、Registry 的文本 profile/default/bindings、旧 profile 探针和浏览器直连语言模型列表。场景适配、历史与成功终态写入继续保留。
- 私聊先保存用户消息；SSE delta 预览仅在内存，成功 done 的结构化气泡才写主存档。取消、断流、候选消息被删除或切换角色不写 Char 回复。重生复用 turnId 而用新 attemptId，替换该组旧回复。目前防重随进程重启清空，失败计费可以未知。

## A4 存档保护

现有合成浏览器流程已原样验证下载、SHA-256 校验、覆盖确认、主存档字符串和 IndexedDB 书架往返；覆盖目标变化、配额和事务中止补偿。单元测试覆盖损坏 JSON 保留、缺失旧字段、重复消息、图片及订单。

| 类型 | 边界及处理 |
|---|---|
| 源代码检查点 | Git bundle、索引及未提交文件。用于独立目录回滚源代码；不含浏览器或服务器私人数据。 |
| 浏览器主存档 | localStorage `xiaoshouji-demo-v1`，原始 JSON 和其中的 data URL。 |
| 阅读库 | IndexedDB `snow-phone-books` 包含正文书架与 `progress:<id>` 独立进度、共读，现有维护导出含两种记录。 |
| 媒体 | 内联 data URL 与已持久化封面随对应记录。外部 URL、Blob URL、音频内存或仅原设备文件不保证可恢复；未来 SQLite 媒体应独立核对内容和引用。 |
| 凭据和 Origin | 旧 `snow-phone-text-credentials` 独立于维护备份。本次未访问、迁移、导出或删除；网易云凭据及运行时配置也不属于业务快照。file、各端口/主机、Tailscale 和浏览器 profile 各维护独立数据。 |

**真实备份仅待另行批准。** 批准后使用原浏览器 profile 与原 Origin，关闭同源其他标签，进 `?maintenance=1` 下载至 Git 外并安全保管；线下核对文件来源、SHA-256 及书架记录。先在隔离临时目标验证读取和恢复；如确需覆盖正式目标，另存目标的恢复备份，复核冲突后才恢复。恢复后核对消息数、重复消息、书架/进度、图片和账本，必要时从目标备份复原。原凭据库保持在原 profile，凭据由用户另行保管和输入。未来 SQLite 含明文 Key 的完整数据库副本应视为单独的凭据备份。

## A5 交付、未解项与 B 准入

[B 批次实施规格](MONOLITH_BATCH_B_SPEC.md) 写明直接调用、配置 schema/revision、SQLite 明文 Key、设置操作、重启、出站策略与验收。B 应先执行合成直连合同，再经单独授权做真实验证，连通后实施 SQLite 设置持久化。A 无 SQLite schema、运行时代码、存储迁移或真实调用。

A 交付本报告和 B 规格。本轮复审补齐探针脚本、stdout、决策文档及后端架构文档的同步。未解决历史 P0-1 根因，未进行真实供应商或者 CI 验证。进入 B 需用户批准 B 实施范围；真实模型验证还需目标、测试输入及费用授权。旧 Gateway 保留供回滚，退役时点以后续新链与业务验收为准。
