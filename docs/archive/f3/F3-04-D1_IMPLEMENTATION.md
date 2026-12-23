# F3-04-D1 隔离本地写入

检查点 codex/f3-04-d1-base = 6b84290ce428922d46267e3e00f5fb7491a14c95。候选 6ab4eb467ab43e7efd9d07e1a47abee01e05d848。git diff 6b84290 6ab4eb4 涉及 10 文件，+539/-27。报告另交。未合并、推送、部署或观察 CI。

## 执行范围
- server/src/core 下 app.ts、app-tool-policy.ts、private-chat.ts 与 server/src/prompts.ts 仅在显式 syntheticLocalWrite、严格确认和版本回调、synthetic-f3-write 授权绑定下投影一个动作。共读气泡，或歌单 create/add/replace。保持在线前台、SDK 单路径和资源门禁。无新增依赖和数据库迁移。
- app-tool-guard.ts、browser-tool-bridge.ts、local-write.ts 将目标摘要绑定确认。可信宿主独立读取，派发前校验版本，收据入站先对照预期业务状态再消费。小手机.html 复用原处理器并核对目标。共读核对书、锚点、操作 ID 和原文，音乐核对队列、曲序、标题和数量。无新增 UI。
- server/tests/browser-tool-bridge.test.mjs、local-write-cases.mjs 在新 Chromium 上下文使用合成存档和回环模型，含换页、换 attempt、提交丢回执、拒绝、撤权、陈旧确认、内容漂移、并发回执、队列、预算、取消、超时与恢复。
- 仅合成决策与独立读回回调。尚无生产确认界面、跨重启持久事务或远程撤权与浏览器写入的原子性保障。已派发后不明结果禁止自动重放。历史讨论缺少操作标识、超过 64 条或曲目超过 50 等不符合紧凑快照的目标拒绝。保持默认关闭。F2-08 合入后另核兼容性。

## 本地证据
local-evidence/F304/F3-04-D1/。Node 24.13.0、npm 11.20.0、Playwright 1.58.2 Chromium 1208，沿用双锁 npm ci 环境。before-forged.log 首次新增断言 0/4 退出 1，伪造回执被接口接受为 200。改为读回成功才接受，错误 409，proof2.log 4/4。special.log 84/84。固定候选 verified-exits.txt 和 verified-*.log 记录各步骤，均退出 0。
- npm --prefix server run build，node --test 对 app-tool-guard、agent-resources、sdk-app-contract（307），browser-tool-bridge 的 F304D1 cross-page（4），F304D1（84 实例，target2 另计一个无匹配文件）。关联上述四套加 app-tool-policy、sdk-calendar、tool-turns、app-tool-audit 共 1000/1000。
- npm run test:all 1265/1265，npm run test:memory 45/45，隔离 OB 测试副本。
- 12 组页面成功样本可见 71–170 ms，定义 361–583 B。页面模拟缺 usage，未推算实际费用。write.mjs、write-legacy.log、write-sdk.log、bench-exits.txt 为独立引擎对照，三协议 JSON/SSE，每引擎 720 任务，模拟工具成功，单任务两次 HTTP、一次工具、无嵌套，固定输入/输出 14/6。未计浏览器业务写入。两者结束时活动和排队均 0。

|引擎|HTTP|定义总 B|首任务 ms|后续 p50/p95 ms|RSS/堆增量 B|CPU 用户/系统 ms|
|---|---:|---:|---:|---|---|---|
|旧|1440|1374600|29.46|1.82/3.89|101527552/66807544|1938/250|
|SDK|1440|325860|38.39|2.89/5.60|151904256/92970688|2922/422|

投影减少定义开销，本次 SDK 延迟与内存较高。未控制 GC 与主机竞争，不外推线上。回滚先停用构造选项并取消在途任务，不重放不明写入。代码可在独立分支 revert 6ab4eb4 或从检查点恢复，已提交业务数据需独立核实。