# F3-04-E2-R1 图片用量与预算保护

07 对 ee72219da0da472b4cc1ead1edce4e3420d05308 提出 P1-01，修前检查点 codex/f3-04-e2-r1-base。修订候选 8432c7f1b5a6fe4247ff29acc14cc47c80384a3a。git diff ee72219 8432c7f 仅两文件 +78/-12，其他实现及限制见 F3-04-E2_IMPLEMENTATION.md。未合并、推送、部署或观察 CI。

## 复现与修复
原图像响应把 usage 与图片字段放在同一校验里。HTTP 200 即使已报告 250000 输入、4 输出、250004 总量，外链图片仍会先触发格式错误，跳过预算核算并继续提交文字。原验收未覆盖这个组合。
- server/src/core/image.ts 在 8192 字节受限响应内先独立提取用量，先记录、再交既有 AgentBudget.observe，随后才依据 HTTP 状态及图片格式决定能否继续。超额沿用 agent_token_limit，畸形用量中止，不进入纯文字提交。未提供用量时保留原有预留和未知状态。未知费用不填零，已收到的独立账单不丢失。未增加外链访问、重试或新权限。超出响应读取上限或无法解析的内容不能据以确定实际用量。
- server/tests/app-tool-usage-cases.mjs 为发布与回复各增加 8 项。包括有效图片、外链、过长内联数据、HTTP 429 报告超额，限内无效图片，缺用量，缺账单和畸形用量。核对主子请求、费用、错误、操作记录与实际帖子，换 attempt 同 turn 重试无第二次子调用。超额仅一次主请求及一次图片请求，不向页面派发、不续轮、无写入。

## 回归证据
local-evidence/F304/F3-04-E2/R1/。锁定 Node 24.13.0、npm 11.20.0、Playwright 1.58.2 Chromium 1208，沿用双锁 npm ci。仅合成存档、回环模型与隔离 OB 3.6.14。
- 07 原始 probe.log、reverse.log 及脚本保留副本。修前 before.log 4/16 退出 1，修后 after.log 16/16 退出 0。独立探针副本适配工作树依赖路径并交换外链与有效图两组，fixed-forward.log、fixed-reverse.log 各 2/2 退出 0。
- 固定提交 final-exits.txt 及 final-*.log，均退出 0。npm --prefix server run build，node --test 下 B1b 时钟 12、app-tool-guard 34、agent-resources 7、browser-tool-bridge 修订重点 18、E2 专项 97、sdk-app-contract 307。八套关联（另含 app-tool-policy、sdk-calendar、tool-turns、app-tool-audit）1380/1380。npm run test:all 1645/1645，npm run test:memory 45/45。
- 回滚先关 generation，卸载 refresh，核实未知业务结果，禁重放。修前检查点仅供复现，需要退回已验收状态时从 codex/f3-04-e2-base（5d62b62）恢复。F 未实施。