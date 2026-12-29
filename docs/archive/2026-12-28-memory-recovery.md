# 2026-12-28 记忆召回与整理定向验证

本地基线为 `fix/memory-owner-wake-53` 的 `b737235`。本次覆盖[预算与资料竞争](../../server/tests/recall-material-budget.test.mjs)、[提取格式](../../server/tests/memory-extraction-format.test.mjs)、[过期队列与手动重试](../../server/tests/memory-retry-batches.test.mjs)、[角色设置与操作分发](../../server/tests/memory-settings-limits.test.mjs)以及[浏览器保存与回读](../../tests/memory-browser.cjs)。

## 独立审查后的回归

初审及首次复审共发现八项问题。新测试复现了任务在自动重试或等待存储时超过 24 小时、拆分后有消息失效或被其他任务占用、待审核期间撤回、偏好加长导致超限、同文资料压过普通记忆、明确指定段落被挤掉和同文入选后仍占用预留额度。对应失败组分别为 6/23、3/8 和 3/35，退出码均为 1。原同文夹具超过单个段落上限，缩短到不分块后成功复现。修复后独立静态复审通过。

最终在下方 26 个文件的定向命令后追加 `server/tests/memory-preload.test.mjs server/tests/memory-task-continuity.test.mjs server/tests/recall-semantic.test.mjs server/tests/account-open-speed.test.mjs`，共 809/809 通过。浏览器命令追加 `server/tests/account-browser.test.mjs`，共 21/21 通过，包括首次登录、重新加载、存储保护和日记。构建、ESLint、上述两组测试退出码均为 0，无跳过。均未使用个人账号或外部模型。

仅有回环设备时 Chromium 报告离线，合成日记未生成，账号用例在基线及候选版第 241 行均失败，退出码 1。换用仅连接本次测试容器、没有默认路由和主机网关的 Docker 内部网络，浏览器报告在线，保留原断言复测通过。

## 首轮复现与结果

- 首组 11 项中 9 项失败，退出码 1。包含一次测试配置缺项，修正夹具后再核对功能。资料未入选时仍计入资料说明、上限选项不完整、完整的单层 JSON 包装被拒绝均可在合成输入上复现。修复后第一轮关联回归 604/604，退出码 0。
- 队列与批次测试初次合跑 17 项中 12 项失败，退出码 1。包括 41 条过期消息挡住一条新消息，以及尚无手动拆分操作。第一轮修复后 43/43 通过，退出码 0。追加的阶段总结用例在 16 项中单独失败，退出码 1，手动重试仍提交 8 条。修复后先传 4 条，下一次再处理剩余 4 条。
- 初审前构建、脚本检查、下列两组定向测试退出码均为 0。26 个文件通过 755/755，浏览器通过 11/11，均无跳过或取消。一次模拟私聊在 4 条、4,800 字节下超过了 1,200 字节，仍在设定范围内，试算与正式选中条目一致。浏览器校验了返回设置页后的已保存值。
- 仅测试合成输入、内存库、模拟提供者和新建浏览器上下文。未运行全量回归或 GitHub CI，未部署，未验证真机、实际模型响应、线上端到端延迟或历史失败的具体返回格式。未重放旧任务。

## 环境和命令

Docker 内使用 Node 24.13.0、npm 11.20.0、Playwright 1.58.2 和 Chromium Headless Shell r1208。两个锁文件安装均退出 0。浏览器依赖初次下载遇到软件源和证书问题，调整临时容器内的安装环境后完成。初审前测试仅有回环网络。以下命令中的 npm 使用 `node /opt/cli/bin/npm-cli.js`。

```sh
npm ci --no-fund --no-audit --fetch-retries=1
npm --prefix server ci --no-fund --no-audit --fetch-retries=1
npm --prefix server run build
node node_modules/eslint/bin/eslint.js frontend/memory-settings.js server/tests/memory-extraction-format.test.mjs server/tests/recall-material-budget.test.mjs server/tests/memory-settings-limits.test.mjs frontend/memory-catalog.js frontend/memory-preview.js server/tests/memory-retry-batches.test.mjs tests/memory-browser.cjs
node --test --test-concurrency=2 --test-reporter=spec \
  server/tests/memory-extraction-format.test.mjs server/tests/recall-material-budget.test.mjs \
  server/tests/memory-settings-limits.test.mjs server/tests/recall-budget.test.mjs \
  server/tests/recall-pipeline.test.mjs server/tests/memory-hybrid.test.mjs \
  server/tests/midterm-memory.test.mjs server/tests/turn-recall.test.mjs \
  server/tests/prompt-compact.test.mjs server/tests/memory-routing.test.mjs \
  server/tests/memory-stages.test.mjs server/tests/memory-privacy.test.mjs \
  server/tests/token-bill.test.mjs server/tests/core-language.test.mjs \
  server/tests/memory-retry-batches.test.mjs server/tests/account-memory-opening.test.mjs \
  server/tests/account-memory-read.test.mjs server/tests/memory-lifecycle.test.mjs \
  server/tests/memory-organize-disconnect.test.mjs server/tests/memory-rebuild.test.mjs \
  server/tests/memory-recovery.test.mjs server/tests/memory-account-recall.test.mjs \
  server/tests/midterm-private-chat.test.mjs server/tests/recall-qualifiers.test.mjs \
  server/tests/recall-material-check.test.mjs server/tests/recall-batch-03.test.mjs
node --test --test-reporter=spec --test-concurrency=1 tests/memory-browser.cjs server/tests/turn-recall-details.test.mjs
```
