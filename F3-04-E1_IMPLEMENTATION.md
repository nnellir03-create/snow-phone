# F3-04-E1 模拟赠礼与论坛敏感操作

D2 独审通过的基线 fab50e2b6520544d1dedda3077b331e7319cd538，独立检查点 codex/f3-04-e1-base。在隔离目录从 git archive 解包，抽核 local-write.ts 按 Git 行尾归一化后与基线 Git 对象一致。代码 d5bda86b357dac27d30974072b0aea8d16ef94b0，git diff fab50e2 d5bda86，7 文件 +329/-29。报告单独提交。无依赖、配置、迁移、后台调度或 UI 变化。未合并、推送、部署，未观察 CI。

## 授权和执行
沿用 syntheticLocalWrite 隔离构造选项，默认关闭，仅 synthetic-f3-write 在线前台，要求独立宿主确认、版本、可信读回及模拟传输。server/src/core/app-tool-policy.ts、local-write.ts 只投影一个动作，风险 4。app-tool-guard.ts 和 browser-tool-bridge.ts 绑定角色、页面、版本、turn、attempt、参数、目标摘要、有效期及赠礼受益人。小手机.html 使用原业务处理器，在存档锁内向仅此试点注册的 /app-tools/bridge/permit 申请一次提交许可，复核权限、撤销、版本与参数，重新检查本地状态。无许可或业务读回不一致的成功回执不得续轮。sensitive-write.ts 按动作核对预期变化。未启用服务器业务库或外部设备。

|动作|授权|核对与边界|
|---|---|---|
|give_user_simulated_money|wallet.gift|模拟用户钱包，1–100000 分。只接受已初始化且无待结薪钱包。账本和当前角色转账消息匹配转账 ID、金额、时间和备注|
|publish|forum.use|本人文字、帖子 UUID、操作记录一致|
|reply|forum.use|文字回复已验证的可见顶层帖，核对父 ID、作者及正文|
|repost|forum.use|本人转发关系设定与取消，拒绝无变化请求|
|share|forum.use|核对本角色分享消息 UUID、帖 ID、摘要与操作键|
|vote|forum.use|核对已有选项及本人投票，拒绝改票|
|profile|forum.use|核对本人昵称、简介和账号名，保留业务重名检查|
|delete_own|forum.use|仅本人可见且无子回复的帖子，已有互动或分享引用时拒绝|

仅文本，禁止图片、贴纸、地点、发起投票和额外生成。保留其他角色和用户关系。快照上限含论坛原帖及回复共 32、操作 128、投票/转发/分享各 64、钱包账本及转账各 128，超限拒绝。宿主默认无生产确认能力。许可返回与浏览器落盘之间仍无法保证跨进程原子撤销，未验证跨服务重启、真实账户、正式存档、外部模型和云端性能。业务提交后丢失回执不自动重放。F2-08 合入后单独核对集成基线。

## 可复核证据
local-evidence/F304/F3-04-E1/。沿用双锁 npm ci 环境，Node 24.13.0，npm 11.20.0，Playwright 1.58.2 Chromium 1208。所有浏览器合成数据、回环模拟模型和独立上下文。
- server/tests/local-write-cases.mjs 首轮 page1.log 8/8、full1.log 168/168。新增无其他互动的转发取消用例，before-repost.log 0/1 退出 1，读回误报 409。将删除保护信息限制在删除动作，after-repost.log 1/1。full2.log 164/176 退出 1，保护用例夹具未同步新增帖子，修正合成数据后 full3.log 176/176。
- 固定提交首轮 verified-related.log 在 B2d query 后停止输出，核对父进程后结束本次测试子进程，verified-exits.txt 记录 related 1，未见先行断言失败。相邻 7 项 boundary.log 退出 0。原样重跑 retry-exits.txt、retry-*.log 均退出 0。retry-all.log 中复选框恢复测试停滞，结束本次对应 Chromium 后继续，耗时 204 秒，该轮不作最终门禁依据。未确定上述停滞根因。单跑 final-checkbox.log 1/1 后全程无干预复跑 final-all.log，final-exits.txt 均为 0，复选框 1.41 秒、B2d index 0.77 秒。全程未修改候选、断言或超时。npm --prefix server run build。node --test 下 browser-tool-bridge 的 F304E1 176/176（24 页面、8 非法参数或目标、8 跨页、136 保护），含撤权后持旧派发、确认拒绝、篡改参数、伪造回执、重复许可、跨页换 attempt、提交后丢回执、取消断连、队列过期溢出、超时、审计脱敏。另跑 app-tool-guard、agent-resources 和 sdk-app-contract 307/307。关联上述四套加 app-tool-policy、sdk-calendar、tool-turns、app-tool-audit 共 1274/1274。npm run test:all 1539/1539，npm run test:memory 45/45，仅隔离 OB 3.6.14。
- OpenAI、Gemini、Anthropic 页面各 8 动作，成功各两次模型 HTTP、一次应用执行、一条最终回复，无嵌套。retry-target2.log 首次可见 88–136 ms，工具定义 394–620 B。模拟页面未提供 usage，未推算费用。text.mjs 和 text-{legacy,sdk}.log、bench-exits.txt 为独立引擎对照，使用 E1 纯文字投影，三协议 JSON/SSE，每组 720 任务，固定输入/输出 14/6，活动与队列归零。不含页面落盘。另保留 sensitive.mjs 的通用投影初测，不混入下表。

|引擎|HTTP|定义总 B|首任务 ms|后续 p50/p95 ms|RSS/堆增量 B|CPU 用户/系统 ms|
|---|---:|---:|---:|---|---|---|
|旧|1440|4878660|29.61|2.46/4.44|147386368/74049104|2953/563|
|SDK|1440|356910|37.98|4.06/6.94|153837568/32126584|4187/531|

投影减少定义体积，SDK 本次延迟和 RSS 较高。与回归同机且未固定 GC，堆增量不代表稳定占用。维护成本集中在浏览器快照与服务端预期结构的同步。

回滚先停用隔离构造选项、取消在途，核查不明提交，不重放。可在独立分支 revert d5bda86 或从检查点恢复，代码回滚不会撤销已写业务记录。E2 等待用户单独批准。