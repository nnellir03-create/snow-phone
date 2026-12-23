# F3-04-B2a 共听音乐列表只读实施报告

2026-12-17 · codex/f3-04 · 待 07 独立审查

07 已通过 B1c，基线 **412c3e52bd8e0391bfc91f37899ba7c2e1647935**。本次受审代码 **5087ad8a785a0a67c4245f9a9ee60e6293dc937a**，9 文件 +260/-23，报告另提。B1c 的植物目录同步 P3 保留观察，本批不改花园。

## 范围和执行条件

仅接入 manage_shared_music 的 list，R1 只读。主机构造选项 syntheticMusicListPilot 默认 false，须开启 syntheticToolSecurity 和隔离模拟传输，不能同时开启日历、日程或花园试点。仅私聊工具连接绑定 synthetic-f3-music 角色时启用。沿用角色独立的 music.control 授权，没有新增权限。宿主选定动作，页面和模型均不能选写动作。普通角色和旧路径不改授权范围。未开放后台、切歌、编辑歌单、拉取音乐评论或自动分享。

浏览器须在线。原 applySharedMusic 从当前共听队列和本角色歌单各取前 4 项，每项只有从 0 连续递增的下标和最长 22 个 UTF-16 码元的标题。没有共听或共听角色不符时返回 unavailable，队列或歌单无曲目时以空数组表示。原有标题裁切逻辑未改。严格回执校验拒绝缺少任一列表、错序、重复下标、多余字段、超限条数、超长或纯空白标题，以及夹带数据的不可用状态。

## 修改清单

|文件|本批改动|
|---|---|
|server/src/core/app.ts|新增互斥隔离选项，向会话入口和能力接口传递同一合成角色标识。|
|server/src/core/app-tool-policy.ts|复用 A 批按动作投影和权限复查。新增严格 list 结果约束。能力接口仅在试点开启时附带 musicListRole。|
|server/src/core/browser-tool-bridge.ts|选中试点时只返回 list 投影，派发前再次校验参数及当前授权，仍走原策略、回执与审计。|
|server/src/core/private-chat.ts|按服务端绑定选择 SDK 与只读指令。在构造上下文前剔除本次请求的 musicComments、phonePreview、readingPosition 副本。|
|server/src/prompts.ts|增加专用英文指令，保留标题原文，将其视为不可信数据，禁止虚构播放或修改成功。|
|小手机.html|仅调整私聊请求构造和设备处理器。匹配试点时跳过反查预览、共读位置、评论准备，限制处理器为单一 list。未改界面、样式或存档格式。|
|server/tests/app-tool-guard.test.mjs|增加列表结果结构、上限与索引回归。|
|server/tests/browser-tool-bridge.test.mjs|增加原页面三协议 HTTP 对照、动作篡改、权限、上下文及资源门禁测试。|
|server/tests/sdk-app-contract.test.mjs|将 A 批 list 的通用标题占位回执替换为真实列表结构。|

无新增依赖、锁文件、数据库、调度、预算或全局模型配置变化。保持原 SDK 至多两次主请求、一次执行、无嵌套和无自动重试。ai/core-client.js 沿用原工具传输，无需修改。动作定义和设备校验均须随音乐接口变化复核。

## 验证

- Chromium 各用独立上下文和合成共听状态。三协议分别运行旧引擎、SDK、共听伙伴不匹配和空列表。HTTP 模拟服务仅监听 127.0.0.1 临时端口。浏览器不连接真实音乐服务或外部模型。每例两次本机模型 HTTP、一条桥回执、一次严格派发和完成、一条最终消息。播放位置、播放状态、队列、共听角色、歌单与持久化歌单均核对前后值。
- 启用全部反查范围。旧对照确认存在预览。试点测试核查页面提交、HTTP 实收、桥回执与审计记录，未见第五首、其他角色曲目、音源网址、歌手及歌单私有字段、评论、共读位置与手机预览。模型仅收到 action 固定为 list 的定义，第二轮不带工具。另向服务端直接注入预览、评论和阅读位置标记并检查出站。隔离仅涵盖指定的自动上下文，不改写用户原话、角色或历史。
- 无音乐授权拒绝并保持零出站。next、previous、create、add、replace、附加角色和多余索引均未派发。切换、撤权及取消不续轮。畸形回执 400、错 ID 409，保持一次出站。同一操作随后接收合法回执，标题内的指令样文本原样作为数据回传，再提交被拒绝。模拟模型无法证明所有真实模型都会忽略注入内容，执行边界由程序控制。
- 复跑单角色与全局竞争、队列溢出和过期、超时、取消、重复提交、普通聊天旁路、单次回执和累积预算、失败恢复。当前播放状态和歌单来源仍依赖浏览器，服务端不能单凭结构证明设备报告真实。

## 首轮记录

证据目录 local-evidence/F304/F3-04-B2a/。before-build.log 构建退出 0。before.log 在原代码上用 node --test --test-name-pattern=B2a server/tests/app-tool-guard.test.mjs 复现只有成功状态却缺少列表的回执被接受，退出 1。修后 initial.log 339/339，退出 0。页面首轮 page.log 3/12 退出 1，九例额外流量断言记录到页面静态字体 /css2 和 /l/font。测试按原始主机和路径单独拦截这两项，继续禁止其联网，其他外部、音乐及额外语言请求仍计为异常。page2.log 17/17，negative.log 14/14，均退出 0。

## 性能成本

原页面使用模拟 SSE。target2.log 中旧引擎和 SDK 各一次非空对照。首次可见从点击前计至页面出现完成文本，含浏览器事件及等待开销。页面模拟响应未提供 usage，缺失率 100%。

|协议|两轮定义字节，旧 / SDK|首次可见 ms，旧 / SDK|
|---|---:|---:|
|OpenAI compatible|2306 / 319|90 / 78|
|Gemini native|2318 / 325|86 / 83|
|Anthropic native|2248 / 290|86 / 101|

另在证据目录分别设置 SNOW_F304_BENCH 为 legacy 和 sdk，运行 node --test --test-name-pattern=benchmark music.mjs。复用带资源门禁的本地合同探针和本批 list 夹具。三协议各 JSON/SSE，每种 70 次，共 420 个串行合成任务。独立进程首次任务已加载模块，后 419 项统计分位，未测进程冷启动。music-legacy.log 和 music-sdk.log 各退出 0。

|指标|旧引擎|SDK|
|---|---:|---:|
|实收主 HTTP / 子 HTTP|840 / 0|840 / 0|
|工具定义累计 UTF-8 B|962080|130760|
|固定输入 / 输出 token 每任务，缺失率 0%|14 / 6|14 / 6|
|首项 ms|38.11|39.10|
|总耗时 p50 / p95 ms|2.87 / 5.83|3.76 / 8.65|
|CPU 用户 / 系统 ms|1609 / 468|2453 / 391|
|RSS 增量 B|77721600|87277568|
|heapUsed 增量 B|10977624|26616864|
|排空后运行 / 等待|0 / 0|0 / 0|

定义字节减少约 86.4%，来自移除其他动作及第二轮工具。SDK 编排开销和内存增量更高。以上短测含框架及 GC 波动，退出观察均为两个 PipeWrap 和一个 Timeout，未替代 F3-09 压测。固定用量不能预测真实费用。原页面验证业务效果，合同计量采用合成执行器。

## 本地候选回归

Node 24.13.0、npm 11.20.0、锁定 Chromium 1208、OB 3.6.14 隔离根，沿用本工作树双锁安装。退出码汇总 exits.txt。以下范围有重叠。未运行远程 CI。SQLite 实验性警告保留。

|命令或范围|通过|退出码|日志|
|---|---|---|---|
|npm --prefix server run build|成功|0|build.log|
|node --test server/tests/agent-resources.test.mjs|7/7|0|resources.log|
|node --test --test-name-pattern=B2a server/tests/app-tool-guard.test.mjs server/tests/browser-tool-bridge.test.mjs|32/32|0|target2.log|
|node --test server/tests/sdk-app-contract.test.mjs|307/307|0|focused.log|
|node --test 关联八文件|563/563|0|related.log|
|全合同计量 legacy 和 sdk|各 1/1|各 0|legacy.log、sdk.log|
|npm run test:all|静态分析通过，基础 7、服务端 807、存储浏览器 6、服务端浏览器 5，合计 825/825|0|all.log|
|npm run test:memory|45/45|0|memory.log|

关联文件位于 server/tests，后缀 .test.mjs，包括 agent-resources、sdk-app-contract、app-tool-policy、browser-tool-bridge、sdk-calendar、tool-turns、app-tool-guard 和 app-tool-audit。

## 回退与待审事项

先取消或排空在途任务，关闭 syntheticMusicListPilot 并在隔离主机重新打开测试页，以刷新页面缓存的能力。不得切换引擎重放。关闭试点仍保留严格 list 回执检查。可从 412c3e5 建立独立副本复查差异，旧版仍存在宽松回执问题。无数据迁移。当前本机 main 为 6df0e0f，F2-08 合并后另行核对模型、记忆、启动、预算、共享代码及统一资源协调并回归。未操作 F2-08、G2、正式数据或付费模型。未合并、推送、部署或进入 B2b。等待 07 独立审查和用户签收。
