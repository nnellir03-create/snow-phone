# F3-04-B1b-R1 实施报告

2026-12-17 · codex/f3-04 · 申请 07 独立复验

本次只修复 P2-01。受审原代码 adead88c495a8fb9fcbe5906e71c6a8af9d5aa66，原报告基线 95c777ca190019b2f1611f8a4386838f6dc9a163。修订候选 **558076997cf0173f869dfb8cbfd27ca221eb996d**，报告另提。原 07 报告 SHA256 已核对为 AB50B1B91FE86D956C72DA877AD05864A0268386E2CA8155FB2B040F2F62E9C5。

## 差异与结论

- server/src/core/app-tool-policy.ts 第 25 行保留原始长度 1–240，增加 value.trim().length > 0 谓词，仅用于判定。合法文本不裁剪、不改写。共享日程回执校验生效，其他工具未改。
- server/tests/browser-tool-bridge.test.mjs 新增 5 个合成集成测试。总差异为两文件 +46/-1。没有修改 UI、依赖、权限、资源配置、原生协议、模型配置、计费或默认关闭的试点选项。

每种非法输入独立经过严格 SDK 试点和 Fastify 结果接口。三个半角空格、两个制表符、一个全角空格、含前导空格的 241 字符文本均返回 400 invalid_tool_result_schema。此时注入传输仅记录一次模型请求。使用同一操作提交 unavailable 空数据得到 200 和 done，第二次模型请求携带对应 ID 的合法空态。再提交被 409 或 410 拒绝，总请求数保持两次。另以首尾含制表符、全角空格的 240 字符合法活动验证续轮原文逐字一致。新增专项目标为 OpenAI compatible 模拟传输，三协议由既有页面与 SDK 合同套件覆盖。

## 修前修后证据

证据目录 local-evidence/F304/F3-04-B1b-R1/。两份 07 探针均在此目录复制运行，SHA256 与原件分别相同。resolve.mjs 仅将探针导入路径解析到隔离工作树 server/tests 对应的依赖和 dist。未改 07 原件。复跑时在工作树根目录用 node --import 指定 resolve.mjs 的 file URL，追加 --test --test-name-pattern="B1b schedule malformed" 和探针文件路径。

|探针|修前|修后|
|---|---|---|
|blank07.test.mjs|before-blank07.log 退出 1，实收 200，预期 400|after-blank07.log 退出 0，1/1|
|consume07.test.mjs|before-consume07.log 退出 0，旧缺陷成立，calls 2 corrected 410|after-consume07.log 退出 1，原探针第 1551 行预期错误接受 200，实收 400|
|新增 R1 专项|before.log 退出 1，2/5，三种空白均错误接受|fix.log 退出 0，5/5|

consume07 是断言旧缺陷存在的反向对照。原样保留其非零退出码。修后正确流程由五项正向回归及 blank07 检验。修前构建 before-build.log 退出 0。无环境失败。

## 同一候选回归

锁定 Node 24.13.0、npm 11.20.0、Playwright Chromium 1208、隔离 OB 3.6.14，沿用该独立工作树双锁安装。以下均为本地合成运行，退出码见 exits.txt。测试重叠，不相加。保留 SQLite 实验性警告，未运行远程 CI。

|命令或范围|结果|退出码|日志|
|---|---|---|---|
|npm --prefix server run build|通过|0|build.log|
|node --test --test-name-pattern=F3-04-B1b-R1 server/tests/browser-tool-bridge.test.mjs|5/5|0|fix.log|
|node --test server/tests/agent-resources.test.mjs|7/7|0|resources.log|
|node --test --test-name-pattern=B1b server/tests/browser-tool-bridge.test.mjs|31/31|0|target2.log|
|node --test server/tests/sdk-app-contract.test.mjs|307/307|0|focused.log|
|node --test 关联八文件|484/484|0|related.log|
|npm run test:all|静态检查通过，基础 7、服务端 728、存储浏览器 6、服务端浏览器 5，合计 746/746|0|all.log|
|npm run test:memory|45/45|0|memory.log|

关联文件位于 server/tests，后缀 .test.mjs，包含 agent-resources、sdk-app-contract、app-tool-policy、browser-tool-bridge、sdk-calendar、tool-turns、app-tool-guard、app-tool-audit。

仅判定 trim 后是否为空，未增加其他内容过滤。仍由原设备处理器提供活动，格式校验不能单独证明内容真实性。若需复查旧行为，可由 95c777c 建立独立隔离副本，旧版保留已知缺陷，不作为放行候选。默认关闭，未触碰 F2-08、G2、真实存档或付费模型，未合并、推送、部署或推进 B1c。待 07 独立复验。
