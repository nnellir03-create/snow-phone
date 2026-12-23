# F-07 R1 逾期结算复验

基准 f6e505d，修订 cf1ebea60869add8a067d68a751726340564fd5d。server/src/core/garden-browser.ts 在分离的页面快照调用 growGarden，拒绝过期时段、枯萎、自动照料竞争，提交许可返回后再次从原状态结算比对。garden-write.ts 校验 missedLoss 并纳入摘要与结果。server/tests/garden-care-cases.mjs 加五条浏览器用例。

local-evidence/F304/F-group3，沿用第三组工具链。g3-red.log 2/5，退出 1。g3-green.log 4/5，退出 1，导航后模拟时钟失效，改为上下文初始化。g3-green2.log 5/5，退出 0。20 降至 19 拒绝且原存档不变，80 扣 1 加 5 得 84，已扣不重复，跨时段与自动照料均无写入、无成功回执、仅 1 次主请求。

care-r1-exits.txt 与同前缀日志。构建、专项 491、关联 441、两种引擎各两项基准、npm run test:all 1830 全通过，退出 0。npm run test:memory 首轮 44/45 退出 1，memory-live.mjs:68 页面初始化 SnowPhoneLegacyStore is not defined，原页面同步脚本先于引用，未能确定原因。同 SHA 原样重跑 45/45 退出 0，见 memory2-exits.txt、memory2-memory.log。未改超时及断言。关闭试点后可单独 revert cf1ebea，但会恢复逾期缺陷。完整回退见第三组报告。
