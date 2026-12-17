# F3-04-E1-R1 用户投票删除保护

07 在 c3e0823ef0c5f2a39d4d311b1e9c573a549bb614 上提出 P1-01，原 E1 候选不可签收。修前检查点 codex/f3-04-e1-r1-base。修订 94e671dfa981b93dcf757be8df7fe0bfe2d38004，git diff c3e0823 94e671d 共 3 文件 +60/-7。其余边界见 F3-04-E1_IMPLEMENTATION.md。

- 小手机.html 的 delete_own 快照增加 userVoted，只暴露是否已有用户投票，非空值含 0 一律保护。摘要和存档锁内提交许可前后检查使用同一快照。
- server/src/core/sensitive-write.ts 要求待删除帖明确 userVoted === false，同时保留角色、回复和其他互动检查。缺字段拒绝。
- server/tests/local-write-cases.mjs 加入已有第 0、1 项投票、未投票 null 与无投票字段对照。三协议各验证确认前已有投票、确认回调期间新增、提交许可发出后落盘前新增。核对实际存档与操作记录未变化，无成功回执、无续轮，新增投票以外论坛数据不变。仍无法保证异进程在最后检查和落盘之间的原子撤权，默认关闭。

## 证据
local-evidence/F304/F3-04-E1/R1/，Node 24.13.0，npm 11.20.0，Playwright 1.58.2 Chromium 1208。锁定双 npm ci 环境，合成数据、回环模型。未执行云端 CI。
- 原始 07 探针与 vote2.log 复制留存，未改源文件。修前上级目录 before-vote.log 预期拒绝却收到 tool_request，退出 1。before.log 0/3 包含一次初始化时序超时。将已有投票直接放入种子，seeded-before.log 0/3 退出 1，已有用户投票触发两次模型请求。修后 after.log 31/31。探针副本适配绝对依赖路径和拒绝预期，probe-check.log 首次 CommonJS 导入错误退出 1，改用锁定 Playwright ESM 入口，probe-check2.log 三协议 3/3 退出 0，均保留投票 0、一次请求、零确认、零回执。
- 同一修订 verified-exits.txt 和 verified-*.log 均退出 0。npm --prefix server run build，node --test 的 browser-tool-bridge 删除专项 31/31，E1 185/185，另跑 app-tool-guard、agent-resources、sdk-app-contract（307/307）。关联上述四套及 app-tool-policy、sdk-calendar、tool-turns、app-tool-audit 共 1283/1283。npm run test:all 1548/1548，npm run test:memory 45/45，隔离 OB 3.6.14。
- 回滚停用隔离试点，取消在途并核查未知结果，不重放。修前检查点仅供问题复现。需要恢复上一验收基线时从 codex/f3-04-e1-base（fab50e2）另建分支。未合并、推送、部署或进入 E2。