# F3-04 F 第三组实施与回滚

检查点 codex/f3-04-group3-base（9eab4de），独立恢复 base.zip 核对 app.ts。5d36885 解除自动生成，候选 f6e505d8f6c2cda866250571e5f1fa54939e0dee。git diff 9eab4de..f6e505d 共 14 文件，+432/-56。

- 小手机.html 仅改业务逻辑。手动照料和刷新不再自动生成便签。收获独立保留。
- server/src/core 下 garden-browser.ts、garden-write.ts、local-write.ts 复用 gardenNeed、gardenStart、tendGarden 和存档锁。校验已接受关系、角色、植物周期、日期时段和任务。提交前复核与撤权取消，提交后读回照料、奖励、健康和留言。跨页一次许可，turn 台账 256，历史 512 达限拒绝。
- 同目录 agent-resources.ts、app-tool-guard.ts、app-tool-policy.ts、app-tool-usage.ts、app.ts、browser-tool-bridge.ts、private-chat.ts 接入默认关闭的 tend_shared_plant，独立 garden.care，R3 逐次确认。已有留言优先。无留言时仅明确请求、获确认且可信配置允许才独立生成，沿用全局配置和人设语言。超额和失败不写入，不隐式重试。
- server/tests 下 browser-tool-bridge.test.mjs、garden-care-cases.mjs、sdk-app-contract.test.mjs 覆盖实际页面、撤权、取消、冲突、跨页、回执、重放、可选生成与预算。无依赖变化。

## 证据

local-evidence/F304/F-group3，Node 24.13.0、npm 11.20.0、锁定 Chromium 1208，合成页面与本地模拟。care-red.log 原手动照料额外 1 次请求，care-green.log 修后 1/1。首次构建修正可选语言类型。care.log、care2.log 保留预算错误被覆盖和键顺序影响摘要的失败，修正后 care3.log 7/7。

final-exits.txt 对应构建、专项 486/486（本项页面 35、合约 6）、关联 441/441、legacy 和 SDK 两组基准均退出 0。三协议正常照料 2 次主 HTTP、1 次工具、0 嵌套，明确独立生成增加 1 次文字请求。模拟单次 7 输入、3 输出、5 微单位 TST，未知费用保留未知。无真实计费。

final-all.log 首轮浏览器桥子进程 50916 停滞，采样后结束该隔离子进程，退出 1，见 idle.txt，根因未定。同一候选原样复跑 npm run test:all 1825/1825，npm run test:memory 45/45，均退出 0，见 retry-all.log、retry-memory.log、retry-exits.txt。

回滚先关闭试点并取消未提交任务，在独立副本依次 revert f6e505d、5d36885 可恢复检查点代码，后者会恢复旧自动生成行为。不可重放已提交照料。正式数据、付费服务和生产并发未验证。
