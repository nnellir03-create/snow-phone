# F3-04-B2b-R1 收件箱回执修订

2026-12-17 · 待 07 独立复验

07 对 B2b 提出唯一必修 P2-01。基线 2d2180211eda0f3ae5d69334eaa1471f71092ca1，修订候选 c608d3d155d88bc6d8f97fdc2ed5a64a04f00d33。代码与测试共两文件 +50 / −1，后续提交仅新增本报告。

## 修复与验证

server/src/core/app-tool-policy.ts 在生成模型摘要时保留本批最多三帖的关系索引。对每个回复独立追溯父链，父帖在窗口内时核对作者等于已验证的当前角色，遇到重复节点拒绝，父帖在窗口外时停止。检查在桥消费操作和续轮前完成。保留现有角色、授权、回执大小及默认关闭限制。浏览器仍提供业务事实，无法证明窗口外父帖的实际作者。

server/tests/browser-tool-bridge.test.mjs 新增四项端到端测试，覆盖作者冲突的两种排列、两节点环和三节点环。修前全部返回 200，修后均返回 400 且仅一次模型 HTTP。每项随后在同一操作提交合法无环嵌套，其中两个回复共用父帖，该父帖再指向窗口外。纠正返回 200，第二次模型请求只含去除关系字段后的摘要，最终完成后重复回执被拒绝，出站总计两次。

## 本地证据

local-evidence/F304/F3-04-B2b-R1/，使用 Node 24.13.0、npm 11.20.0、Chromium 1208，沿用 B2b 双锁文件安装，依赖无变化。合成角色、回环模拟服务与隔离 OB 3.6.14。未触碰私人数据、付费模型、F2-08 长测或 G2 云端。未运行远端 CI。

|检查|通过|退出码|证据|
|---|---:|---:|---|
|修前构建与新增测试|构建成功，0/4，均为 200 !== 400|0、1|prebuild.log、before.log|
|npm --prefix server run build 及修后 B2b inbox relationships|4/4|0|final-build.log、final-repro.log|
|07 原探针副本，B2b isolated inbox correct|各 1/1|0|conflict-07.log、cycle-07.log、probes.txt|
|agent-resources|7/7|0|final-resources.log|
|B2b 专项|98/98|0|final-target2.log|
|SDK 合同|307/307|0|final-focused.log|
|八套关联|673/673|0|final-related.log|
|旧引擎与 SDK benchmark|各 1/1|0|final-legacy.log、final-sdk.log|
|npm run test:all|935/935（7 + 917 + 6 + 5）|0|final-all.log|
|npm run test:memory|45/45|0|final-memory.log|

门禁退出码见 final-exits.txt，各套覆盖重叠。专项用 node --test --test-name-pattern=B2b 运行 server/tests 下 app-tool-guard 与 browser-tool-bridge 两个 .test.mjs。关联另含 agent-resources、sdk-app-contract、app-tool-policy、sdk-calendar、tool-turns、app-tool-audit。两个探针复制后从 server/tests 用 node --input-type=module 和原测试名过滤执行，07 原始证据未改动。旧 consumeForum07 以错误消费为期望，本次以新增四项验证修复后的消费行为。

回滚可在独立分支撤销 c608d3d 并保持试点关闭，避免恢复已知矛盾回执风险。无迁移或重放。未合并、推送、部署或进入 B2c。F2-08 合入后的统一兼容回归仍待基线对齐。
