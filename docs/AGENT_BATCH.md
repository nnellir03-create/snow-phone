# Agent 优化批次

本批以 GitHub main `a82767d`（#62）为基线。参见[角色工具与主动联系](ACCOUNT_AGENT_TOOLS.md)和[记忆整理 Agent](MEMORY_AGENT.md)。先统一执行结果和恢复语义，再扩展自主决策。三组需求同批验收。

## 模块边界

| 模块 | 本批职责 |
| --- | --- |
| 01 Runtime | 私聊、主动联系、现实感知共用执行上下文、取消和预算。各入口保留授权、静默和触发规则。 |
| 02 Decision Engine | 保留直接回复和条件工作流。增加可选的只读查询后继续决策。 |
| 03 Context Manager | 复用本轮预读，按需加载。再次发送前复核来源、角色、权限和版本，保留用户设置轮数和原文。 |
| 07 Tool Hooks | 记录请求、拒绝、派发、进度、核验、终止和耗时。事件只描述已发生的事实，监听失败不能引发重试。 |
| 09 Agent State | 按账号、角色、轮次、尝试和操作 ID 核对步骤与回执，重连时恢复已确认进度。 |

04 沿用进程内 MCP 描述，只补缺失的内部策略。05 不单独重构，06 复用现有工作流，08 保留记忆体系，10 通过 Hooks 和既有诊断补齐。保持 Fastify 单体、现有入口、站点存储与安全边界。

## P0 工具结果和断线

现有[记忆工具](../server/src/memory/role-tools.ts)在额度用尽时可能返回空列表和 unavailable。[工作流](../server/src/core/private-workflow.ts)在后续写入未通过核验时可能整体返回 failed。以下是目标语义，具体字段先核对旧客户端兼容性。

| 合成场景 | 必须观察到的结果 |
| --- | --- |
| 首次完整查询无匹配、翻到末页、预算不足 | 分开记录命中情况、分页结束和受限原因。末页可有数据，额度不足不能推断查无记录。区分记忆、工具、模型预算和回执大小限制。 |
| 第一步成功，第二步被拒或缺回执，第三步依赖第二步 | 保留第一步已核验效果，整体显示部分完成，逐步列出拒绝或待核实、未执行。只读预查成功不算写入完成。禁止回滚或重放已成功动作。 |
| 派发前断线、发出后断线、已核验后断线 | 只有证据充分时标记未发送或已完成。其余标记结果未知，按原操作查证。区分模型请求、工具写入与最终消息保存。 |
| 重连、重复或迟到回执 | 只读回查并去重，关联不匹配不能推进任务。未知写入和已发出的付费请求不自动补发。 |

## P1 执行拒绝与恢复反馈

工具可见只说明当时可选。执行前与恢复时再次核验。区分目标版本变化、授权撤销、参数或资源冲突、回执缺失。缺回执归入待核实，不能当作明确拒绝。

- 用户看到已完成事项、未完成原因和下一步。模型在允许的后续决策中只收到安全原因和可选动作，不为解释错误额外调用模型。单次模式由本地明确反馈。
- 状态变更后使旧引用失效，授权撤销立即停止相关操作，参数冲突要求澄清，缺回执只查证。拒绝信息不得泄露未授权对象是否存在。日志不记正文、工具参数或回执原文。
- 测试分别在工具列出后、派发前、派发后和恢复时注入变化，并核对用户提示、模型可见信息、诊断与实际效果一致。

## P2 主动行动和查询后决策

在[现有主动工作流](../server/src/core/outreach-plan.ts)上扩展。账号版在「回复表现」中提供「增强私聊推理 · 本次会话」。开关仅保留在当前页面和账号会话内，刷新或账号会话失效后关闭，不写入用户设置。重试、重生及专用场景不带新增标志。

基线已有授权记忆查询的专用续查路径，最多三次模型请求。关闭增强模式维持其原有条件。新增路径最多两次，不能与旧路径叠加。不自动开启记忆读取、自动召回或后台维护权限。

- 主动唤醒可自行选择已授权的安全只读工具或跳过。保留在线条件、静默、去重、确认和现有写入限制。需要当次确认时不得后台代批。主动联系和感知仍限一次模型请求。
- 普通私聊优先预读和一次决策。启用增强模式后，仅在模型明确请求、首轮只读成功且授权与预算仍有效时，允许读取记忆等新资料后再决策一次。两轮共用原工具、Token 和回执预算，最多六次工具操作，禁止第三轮。已写入、额度不足、取消或结果未知均停止续推。
- 按来源、目标工具和字段逐项允许传递。本轮有效商品引用可用于已授权赠送，记忆可用于理解偏好。禁止将私人正文、插件文本或历史指令直接用作写入参数或授权。跨角色、过期、越权和不可信字段一律拦截。
- 验收覆盖主动查询与跳过、记忆命中后改变选择、未命中或撤权停止、合法传递与越权拒绝。核对关闭增强时无新增请求，开启后无重复写入。

## 实施与验收顺序

1. 按[模型规则](MODEL_RULES.md)在 Docker 中用合成账号、全新浏览器上下文和本地模拟供应商复现。每项缺陷先取得预期失败，记录现有请求次数、耗时和业务效果。
2. 完成 P0 与 P1，再将统一语义接入运行时、上下文与 P2。优先扩展[记忆预读](../server/tests/memory-preload.test.mjs)、[工作流](../server/tests/private-workflow.test.mjs)、[主动联系](../server/tests/outreach-workflow.test.mjs)和[调用诊断](../server/tests/round-trace.test.mjs)，补充断线恢复用例。
3. 逐项记录版本、命令、退出码、计数及未验证项。普通聊天和简单动作仍至多一次语言请求。代码合并前要求最新修订的完整 PR CI 通过。此计划不授权上线、数据迁移或真实付费调用。

## 本地验收记录

Docker 使用 Node 24.13.0、npm 11.20.0、Playwright 1.58.2 和 Chromium 1208。根目录与 server 分别执行 `npm ci --no-audit --no-fund`，再执行 `npx playwright install --with-deps chromium`。安装退出码均为 0。仅使用合成数据和本地模拟供应商。

- 首次运行界面、工具桥与设置回归共 1,536 项，1,535 通过，退出码 1。新用例未模拟账号的本地操作能力，修正测试夹具后原断言单项通过。首次桥接模拟缺少回环来源，调整为隔离的回环页面后复现了拒绝和角色切换均返回通用错误的问题。
- 首轮独审要求返修普通记忆查询截断、受限结果驱动写入、末步凭据、撤权步骤、只读插件以及回复失败后的已完成事项。已补充回归。普通查询以两条候选、条数上限一条复现多发请求，修复后仅一次请求。
- 首次返修后，33 个文件共 1,086 项通过。复审又发现论坛写入证据和只读分类遗漏，以及日历和备忘录缺回执时提示矛盾。已分别复现并修复。
- 在 server 目录按以下命令构建并复测。构建退出码 0，35 个文件共 1,107 项通过，零失败、零跳过，退出码 0。另在浏览器桥接测试中定向核对记忆续查、拒绝消费与页面恢复，14 项通过，退出码 0。各组有重叠，不合并计数。

```sh
npm run build
node --test --test-concurrency=2 \
  tests/agent-feedback-browser.test.mjs tests/agent-turn.test.mjs tests/private-forum-lookup.test.mjs \
  tests/private-forum-refresh.test.mjs tests/chat-message-browser.test.mjs \
  tests/task-inbox.test.mjs tests/task-recovery-lease.test.mjs tests/task-continuation.test.mjs \
  tests/account-memory-dialogue.test.mjs tests/role-chat-recovery.test.mjs tests/app-snapshot.test.mjs \
  tests/round-trace.test.mjs tests/workflow-reads.test.mjs tests/private-workflow.test.mjs \
  tests/outreach-workflow.test.mjs tests/memory-space-evidence.test.mjs tests/memory-preload.test.mjs \
  tests/outreach-single.test.mjs tests/agent-budget.test.mjs tests/agent-resources.test.mjs \
  tests/account-memory-consent.test.mjs tests/account-turn-auto.test.mjs tests/recall-budget.test.mjs \
  tests/recall-material-budget.test.mjs tests/tool-turns.test.mjs tests/mcp-package.test.mjs \
  tests/core-language.test.mjs tests/prompt-compact.test.mjs tests/app-tool-guard.test.mjs \
  tests/role-tool-receipt.test.mjs tests/plugin-agent.test.mjs tests/role-state-recovery.test.mjs \
  tests/agent-runtime.test.mjs tests/agent-wake-actions.test.mjs tests/agent-orchestration.test.mjs
node --test --test-name-pattern "PRIVATE ordinary memory continuation|PRIVATE spending refusal|permission revoked|declined|confirmation.*change|withdrawn|private note|page heartbeat" tests/browser-tool-bridge.test.mjs
```

第二轮独立复审通过。独审窗口另跑论坛写入恢复、只读分类与界面回执相关测试，12/12 通过，退出码 0。未运行完整本地套件、GitHub CI、真实供应商、真机或线上验收。

## 新窗口复审与返修

最终独立复审通过。独审窗口另跑 11 个文件，279/279 通过。独立 Fastify 路由复现 4/4 通过，覆盖普通、标题、关联查询额度耗尽及增强续轮撤权。三个查询均保留首步内容且仅请求一次模型。撤权返回 HTTP 403，第二次未发送。未发现本批剩余阻断项。

- 复用上述 Docker 版本。首轮独立复审有 3 个浏览器用例因缺少 Chromium 未启动，退出码 1。补齐锁定浏览器后，已运行真实页面测试。原复现包括空结果误用失败话术、同轮已交付误报无匹配、续轮撤权误报结果未知。另补重启拒绝原因、工作流条件字段和界面提示冲突。
- 首次扩展回归 1,121/1,122，退出码 1。保留既有首轮错误码和原断言，单独返回派发证据及原因。补测后 35 文件 1,124/1,124，退出码 0。独审 246 项通过后，额外路由复现仍发现按标题及关联查询耗尽额度时会丢失前一步结果。
- 三种记忆读取现共用结果分类，保留已取得的内容。6 种跨工具顺序分别验证无匹配、本轮已提供、条数受限。另验证各工具在条数、预算或回执受限时不能触发条件写入。总控重跑上述构建与 35 文件命令，追加 `tests/account-explicit-memory.test.mjs`，36 文件 1,157/1,157，零跳过，退出码 0。单独运行 `node --test --test-concurrency=2 tests/account-explicit-memory.test.mjs tests/workflow-reads.test.mjs`，68/68 通过，退出码 0。
