# Snow Phone F3-05 实施报告

07 已逐批 APPROVE，申请用户签收隔离范围。代码候选 fa13254f2868539d63f489a396fbbbc3594fffe1。分支 codex/f3-05 从本地 main 0c72a26410b3533378ff060278863067eda71332 展开，用户修订方案 cc80c57。未合并、推送、部署或进入 F3-06。未动 G2、私人档案与正式服务。

[17 项联合验收](F3-05_JOINT_ACCEPTANCE.md) · [资源消耗对照](F3-05_RESOURCES.md) · [已批准方案](F3-05_PLAN.md)

## 实际交付

在 server/src/b1/sdk-single-tool.ts 复用 SDK 单轮适配和原协议客户端。core/app.ts 只允许显式注入严格合成宿主。core/private-chat.ts、agent-task.ts、agent-resources.ts 绑定请求身份、角色、授权版本与截止时间，跟踪排队、运行、等待、确认、成功、澄清、取消、失败、部分完成及未知。模型可提前收尾，宿主限定下一工具并拒绝整轮多动作。无额外规划调用或并行旧循环。prompts.ts 使用版本化英文说明，保留原回复气泡。日历状态文案由合成宿主提供，未验证任意人设下的自动本地化。

core/browser-tool-bridge.ts、local-write.ts、archive-write.ts 复用逐次确认、许可、浏览器存档与操作记录。原 turn 不因新 attempt 获得第二次提交。丢回执须由宿主指定原 turn 并重新授权，只核对业务记录，无自动写入或续跑。普通任务无新增持久化。未增加工具、依赖、数据库结构或 UI 改动。测试集中在 server/tests/{agent-orchestration,agent-resources,browser-tool-bridge}.test.mjs。

## 可恢复提交与验收

|批次及证据前缀|验收 SHA|专项及浏览器关联|完整门禁|07 独立结论|
|---|---|---|---|---|
|A2|a1aae344e8061f7da1bc624cbadcf4360369c3f2|21|1990|撤权复验 6+21+8 通过|
|B1|15f0bb3f902deddb32b3e57e8c7500c21b36d886|21+15|2005|42 通过|
|C|f90aeaa864f69a581a05f0fcc0854bed3989150b|21+33|2023|72 通过|
|D|1c056e7c76be450a7a046a67af385000583316a7|21+124|2052|201 通过，P3 留档|
|E3|a07daad9085b866fc300cfa4c643431c69a375af|21+141|2069|76 通过，两项关闭|
|F|fa13254f2868539d63f489a396fbbbc3594fffe1|22+142|2071|23+30+9 通过，无 P0 至 P2 必修|

Node 24.13.0、npm 11.20.0、Playwright 1.58.2、Chromium 1208。根及 server 双锁 npm ci --offline。npm run lint、npm --prefix server run build、node --test 指定专项、npm run test:all、npm run test:memory。各最终批次退出 0。完整数为各套件通过数加总，F 为 7+2053+6+5，不重复叠加专项。各批 Windows 记忆 45 通过、2 跳过，断网 Linux 3 通过含两项补验和私人音乐合成测试。仅本地合成环境，未验证远程 CI。07 独立复跑专项并核对全量日志，未单独重跑 F 全量。

原始证据 local-evidence/F305/ 下按表中前缀查找 -exits.txt、-focused.log、-browser.log（如有）、-all.log、-memory.log、-linux.log。07 独立证据 local-review/A107/ 下 R2、B1、C、D、E、E3、F。

## 异常记录

- A 首版测试误将截断响应计为已知费用，保留未知。07 发现撤权后续轮风险，A2-red 复现后增加发送前及回执检查。B 修正测试全局变量 lint，C 修正语言断言误匹配。
- D 完整门禁世界书浏览器停滞超过 6 分钟，仅终止该测试所属浏览器子进程后门禁退出 0。D-worldbook-probe 单跑 6/6，后续全量通过，根因未定。
- E-probe 首轮 16/19，修正刷新与撤权夹具。E-all 首开角色日程超 7 秒，Er-daily 25/25、Er-all 2057/2057。07 首审 HOLD。E2red 夹具分支未派发，纠正后 E3red-probe 12 项复现真实问题，E3green-probe 12 项转绿。原恢复请求缺连接提前拒绝，重复记录无法确认时保留 unknown。
- Fchat 首轮误以空工具数组表示终态，改为真实文本响应后 Fchat1 通过。07 单读延迟离群值见资源报告。

## 回滚及交接

关闭试点时不注入 syntheticTask，停止新任务，先核对已许可或未知业务，禁止重放、删除已提交事项或覆盖存档。代码回退在新目录从前一验收点建立独立分支。每批完整历史包位于 local-evidence/F305/，文件名为表中前缀加 .bundle，对应分支 codex/f3-05-小写前缀-candidate。首批之前使用 codex/f3-05-base 或 plan-0c72a26/base.bundle。

已用 git bundle verify 验包，执行 git clone -b codex/f3-05-f-candidate local-evidence/F305/F.bundle local-evidence/F305/F-restore 后执行 git fsck --full 和 git rev-parse HEAD，恢复结果与代码候选一致。再次演练须选新的空目录。恢复后按双锁安装和相同门禁验证。报告为候选之后的单独文档提交。保留开发树与全部检查点，等待用户确认。
