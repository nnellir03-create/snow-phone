# F3-04-B2d 备忘录受限读取实施报告

2026-12-17 · codex/f3-04 · 待 07 独立审查

B2c 签收 3cad3b4c0a8a82d1f12a54798a46ade1d560849a。共享边界审计 5f0164ed64ba4712614bd8969214f78be3f75602。实现 95bc2cea632b4b61c6443f16111c5134d0f4dd85，权限测试同步后候选 4b0494f0bd0f858bfd8c68dfc462213b3ecbb5a0。相对审计提交 9 文件 +394 / −47。随后仅增加本报告。

## 实施范围与实际效果

用户批准逐角色、逐条、按版本共享。原有 notes.read 授权只是必要条件。**普通环境暂不提供 read_notes，即使此前已勾选读取权限。** 未指派真实清单，不会将历史记录视为共享。界面未改，已有开关不能完成逐条授权。情侣空间仍按 Char 独立，未读取或修改其花园、收藏、留言或纪念日。桌面便签、阅读批注、日记不进入本工具。

- 小手机.html 移除反查预览中的备忘录正文。未开启隔离试点时移除原工具处理器。启用时要求行为开关、当前角色及绑定、有效权限和单一工具。只从已保存的 notes 数组查找清单中的唯一 ID，核对 updatedAt 和标题、正文等字段的 SHA-256，按清单顺序组装共享集合，之后才搜索、编号和分页。排除旧字符串，拒绝缺失、重复、版本和内容不符的选中项。沿用读前读后版本检查。
- server/src/core/app.ts 与 app-tool-policy.ts 仅允许严格合成宿主从构造参数 syntheticNoteRead 注入范围回调和单一引擎，固定 synthetic-f3-notes，与其他试点互斥。能力接口不提供笔记内容或清单。
- 新增 server/src/core/note-scope.ts。合成宿主按角色与绑定 ID 给出已选版本快照，包含授权修订、ID、更新时间、标题和正文。试点单次限定 1 至 32 条，每条沿用编辑器 120 / 20000 字符上限。空清单、过大、重复、角色不符或回调异常均拒绝。服务器使用快照独立计算预期结果，校验标题、摘录、顺序、分页及空结果。仅选中笔记参与。该快照为隔离测试数据，不是生产同步方案。
- server/src/core/browser-tool-bridge.ts 对普通桥过滤 read_notes。试点操作随原工具事件携带 ID、版本与摘要，不向模型传递清单。派发、回执、续轮及等待期间复核范围，拒绝伪造内容后原操作仍可纠正。保留会话、授权、审计、取消、预算和超时。
- server/src/core/private-chat.ts 拒绝旧页面携带备忘录或截断的对象型预览进入上下文。试点抑制预览、音乐、表情检索和共读位置。新旧路径二选一，最多两次主模型、一次工具、零嵌套，沿用单角色与全局默认并发 1。server/src/prompts.ts 增加英文只读和防注入指令。
- server/tests/browser-tool-bridge.test.mjs、app-tool-guard.test.mjs 更新原页面与桥接回归，分开验证注册工具风险与实际可用范围。无接口写操作、UI、依赖、锁文件、全局模型、计费或 F2 调度变更。

## 合成证据

目录 local-evidence/F304/F3-04-B2d/。Node 24.13.0，npm 11.20.0，Playwright 1.58.2 选择的 Chromium 1208。沿用同工作树双锁文件 npm ci 环境。模拟回环提供方、新浏览器上下文、临时数据库、独立 OB 3.6.14。未运行远程 CI。

审计 probe.log 和修前 before.log 均为 1/7，退出 1。关闭反查的对照通过。其余覆盖指定备忘录、全部反查、无清单列表、搜索、索引及旧字符串。审计探针观察旧派发结果，正式回归进一步要求无清单时不提供定义、不派发、不回传，普通聊天一次 HTTP。修后 page.log 27/27，special.log 51/51，language.log 10/10。

首轮 final-related.log 880/882，退出 1。两项 F303 测试沿用旧假设，默认桥可见全部 11 项且仅有 notes.read 即可开读取轮。保留 11 项及混合动作风险断言，增加默认桥只提供其余 10 项、无清单拒绝、有效清单只提供 read_notes，并继续验证跨角色与会话隔离。修订只改该测试文件。guard.log 34/34，未放宽超时。首轮 final-exits.txt 与最终 verified-exits.txt 分开保存。

最终候选各项退出 0，门禁之间覆盖有重叠。

|检查|通过|证据|
|---|---:|---|
|npm --prefix server run build|成功|verified-build.log|
|权限与风险|34/34|verified-guard.log|
|B2d boundary|7/7|verified-repro.log|
|资源|7/7|verified-resources.log|
|B2d 专项|52/52|verified-target2.log|
|SDK 合同|307/307|verified-focused.log|
|八套关联|882/882|verified-related.log|
|双引擎合同 benchmark|各 1/1|verified-legacy.log、verified-sdk.log|
|npm run test:all 含静态检查|1144/1144（7 + 1126 + 6 + 5），零跳过|verified-all.log|
|npm run test:memory|45/45，零跳过|verified-memory.log|

专项用 node --test --test-name-pattern=B2d 运行 server/tests 下 app-tool-guard 与 browser-tool-bridge 两个 .test.mjs。关联去掉过滤并加入 agent-resources、sdk-app-contract、app-tool-policy、sdk-calendar、tool-turns、app-tool-audit。

原页面三协议 SSE 成功每例两次模型 HTTP、一次工具读取、一条终态，模拟响应无 usage。覆盖中英文界面与相反回复偏好、原文、Unicode 分页、跨角色标记、旧路径、恶意指令、同版本改正文、删除、重复、授权变更、取消、错 ID、伪造与重复回执、抢占资源、超时、排队取消和恢复。只读前后比较 notes 和 note。三协议 JSON/SSE 另由 SDK 合同测试覆盖。

## 成本对照

verified-target2.log 原页面列表读取，各一次，显示延迟为点击至可见回复，不含持久化等待。

|协议|旧引擎 / SDK 可见延迟 ms|旧引擎 / SDK 工具定义 B|
|---|---:|---:|
|OpenAI 兼容|70 / 83|1204 / 602|
|Gemini 原生|84 / 84|1216 / 608|
|Anthropic 原生|88 / 86|1146 / 573|

独立引擎夹具 notes.mjs 引用候选构建，SNOW_F304_BENCH 分别设 legacy、sdk，运行 node --test --test-name-pattern=benchmark。三协议 × JSON/SSE × 120，首任务单列，其余 719 项取分位数。verified-notes-legacy.log、verified-notes-sdk.log 与 bench-exits.txt。仅测引擎和合同，不含设备授权与摘要计算。

|指标|旧引擎|SDK|
|---|---:|---:|
|任务 / HTTP|720 / 1440|720 / 1440|
|每任务固定输入 / 输出 Token|14 / 6|14 / 6|
|工具定义累计 B|855840|427920|
|首任务总 ms|32.375|40.835|
|热任务 p50 / p95 ms|1.589 / 3.997|2.603 / 5.679|
|CPU 用户 / 系统 ms|1547 / 531|2469 / 468|
|RSS / 堆增量 B|83488768 / 29476064|79929344 / 9870744|
|结束活动 / 排队|0 / 0|0 / 0|

定义总量减半，HTTP 次数相同，SDK 本地耗时较高。双端摘录规则需要同步维护。固定 usage 不能证明节费。退出前两组均见两个 PipeWrap 和一个 Timeout，正常退出。回归同期运行，单次内存差值不能外推 G2，压力测试留给 F3-09。

## 真实逐条授权界面提案（未实施）

1. 在角色的应用权限中为备忘录提供“选择可读笔记”，显示当前角色、已选数量与最后授权时间。首次全不选，搜索只在设备本地进行。显示标题与更新时间，用户展开才预览正文。
2. 保存前列出本次新增与撤销，明确模型可能接收短摘录。授权只对应当前角色、选中 ID 与内容版本，不因复制角色、账号切换或设备导入继承。
3. 备忘录编辑后旧版本自动失效，显示“修改后需重新授权”。删除或一键撤销立即取消在途任务。旧字符串先由用户显式保存并重新选择。不给模型授权或自动选择能力。
4. 上线前另审持久化方案、设备与服务端版本同步、跨页撤销、断线恢复与最小化验证。当前只对合成宿主快照和页面读取时刻做校验，不能证明真实设备存档真实性，也不能撤回已出站的内容。

## 回退和交接

停止注入 syntheticNoteRead，取消或排空在途任务，不重放。保留默认禁止无清单读取和取消正文预览的修正。直接回退到 B2c 会重新引入审计发现的暴露路径，不建议用于恢复访问。没有迁移。未使用私人存档、付费模型，未操作 F2-08、G2。F2-08 合入后重新核对共享代码、启动入口、记忆、预算、调度、并发及模型请求。未合并、推送、部署或进入后续批次。
