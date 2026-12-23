# F3-04-B2a-R1 能力查询异常及只读隔离修复

2026-12-17 · codex/f3-04 · 申请 07 独立复验

基线 c7c4d2cb0a0265cae4e16e3de8599f8726a78ebf，受审代码 **1ed3c99814f4cb41c5387e43fa01c35fa0a09146**，报告另提。仅处理 07 提出的 P2-01。

## 问题与修改

已有音乐授权可独立恢复。旧页面把能力查询失败缓存为成功解析的空对象，误判普通模式，触发热评准备并在私聊提交中附加手机预览。07 的模拟服务核对表明服务端过滤仍有效，未证实预览进入模型或发生越权写入。

- 小手机.html 校验能力响应的三个布尔字段和可选的非空 musicListRole。网络失败、超时、字段缺失或异常时清除失败缓存，不自动重试。当前请求未确认 localActions 时沿用列表只读保护。后续主动请求重新获取能力。成功响应仍按原方式缓存。
- server/tests/browser-tool-bridge.test.mjs 在三协议原页面测试中增加 12 项刷新用例。保留 localStorage，验证授权恢复，分别注入网络失败、真实 2 秒超时、缺失两个能力字段的响应和普通角色失败后恢复。测试页只插入处理器观察点，使用现有页面和桥。现有成功、空态、非共听角色、普通对照的断言保留。

两个文件 +71/-9。页面外观、服务端过滤、权限、资源上限、模型与计费、依赖和数据库均未修改。未知状态下即使普通角色也暂时不准备预览、共读位置及热评。已有授权只允许设备上的音乐 list，其他处理器暂不提供。若未授权音乐，不会凭空获得读取权限。确认普通模式后恢复原行为。保持试点默认关闭。

## 复现及结果

证据目录 local-evidence/F304/F3-04-B2a-R1/。从 07 的 F304B2a/server/tests 复制 caps07.test.mjs、control07.test.mjs，逐份 SHA256 与原件一致。原件未改。使用隔离目录中的 storage 依赖副本和 resolve.mjs，将两个探针的模块导入指向本工作树构建结果及锁定依赖。在工作树根用 node --import 指定 resolve.mjs 的 file URL，再以 --test --test-name-pattern 运行相应文件。

|检查|修前|修后|
|---|---|---|
|caps07，B2a browser openai-compatible sdk|before-caps07.log 退出 1，存在额外热评和预览|after-caps07.log 退出 0，1/1|
|control07，B2a browser .* sdk|before-control07.log 退出 0，3/3 复现旧缺陷|after-control07.log 退出 1，三例均不再产生旧行为|
|新增四类场景 × 三协议|before.log 退出 1，12/12 均观察到额外热评请求|after.log 与候选 fix.log 均退出 0，各 12/12|

control07 是反向对照，明确断言存在 /api/music/comments。修后三例输出均为 EXTRA [] preview false，因不再出现热评而在该断言失败。保留其原始退出码。修前所有音乐服务请求均被浏览器拦截。before-build.log 退出 0。

异常轮确认只查询一次能力，未提交 phonePreview、readingPosition、musicComments，设备处理器只余 manage_shared_music，直接尝试 create 被拒绝。当前队列、播放状态、位置及歌单不变。每轮一次桥提交、两次本机模型 HTTP。普通角色恢复用例在同一页面发起下一条消息，确认第二次能力查询成功，预览恢复、一次热评请求由本地夹具响应，两个主动轮次共四次本机模型 HTTP、两次桥回执。未接触真实音乐服务。

## 同一候选回归

Node 24.13.0、npm 11.20.0、锁定 Chromium 1208、隔离 OB 3.6.14，沿用该工作树双锁安装。退出码见 exits.txt。范围有重叠，不加总。保留 SQLite 实验性警告。未运行远程 CI。

|命令或范围|结果|退出码|日志|
|---|---|---|---|
|npm --prefix server run build|成功|0|build.log|
|node --test --test-name-pattern="B2a browser .* caps-" server/tests/browser-tool-bridge.test.mjs|12/12|0|fix.log|
|node --test server/tests/agent-resources.test.mjs|7/7|0|resources.log|
|node --test --test-name-pattern=B2a server/tests/app-tool-guard.test.mjs server/tests/browser-tool-bridge.test.mjs|44/44|0|target2.log|
|node --test server/tests/sdk-app-contract.test.mjs|307/307|0|focused.log|
|node --test 关联八文件|575/575|0|related.log|
|npm run test:all|静态检查通过，基础 7、服务端 819、存储浏览器 6、服务端浏览器 5，合计 837/837|0|all.log|
|npm run test:memory|45/45|0|memory.log|

关联文件位于 server/tests，后缀 .test.mjs，包括 agent-resources、sdk-app-contract、app-tool-policy、browser-tool-bridge、sdk-calendar、tool-turns、app-tool-guard、app-tool-audit。

## 回退与限制

若能力持续故障，每次主动请求可能等待原有两秒超时，受限模式持续至成功确认。已成功缓存的配置在同一页面内保持原有生命周期，切换主机配置需刷新页面。关闭试点时先取消或排空任务，不重放。旧版 c7c4d2c 可用于独立复现，仍有已知缺陷。未合并、推送、部署或进入 B2b。未操作 F2-08、G2、正式库、私人存档或付费模型。待 07 独立复验。
