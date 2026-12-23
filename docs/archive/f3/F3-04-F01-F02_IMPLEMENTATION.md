# F3-04 F-01、F-02 隔离只读实施报告

分支 codex/f3-04。E2-R1 验收 fe16c9cf23eb5b315ac6132f598c15013f0ee89a，清单基线 465eed578c545bed5ce6d0047b21073554603904。用户仅批准 F-01 和 F-02。F-03 至 F-07 暂缓。

|检查点|实现提交|范围|
|---|---|---|
|codex/f3-04-f01-base|f0545b8bf341941d4c29d81f7390b6fa8ba7b954|单角色单日期已存日记及隔离链路|
|codex/f3-04-f02-base|a25de9d49e501c87960b9ecfdc41401a08662103|朋友圈可见文字、两项业务对照与门禁补测|

合并计 9 文件 +312 −24。server/src/core 下 app.ts 校验独占合成宿主，app-tool-policy.ts 增加两个 R2 合约并限制授权挑战，private-chat.ts 按需提供一个工具并排除旧预览，browser-tool-bridge.ts 在派发、回执和续轮复核，role-read.ts 校验宿主授权快照，role-read-browser.ts 为隔离浏览器读取适配器。server/src/prompts.ts 提供英文只读约束。server/tests 下 browser-tool-bridge.test.mjs 与 sdk-app-contract.test.mjs 增加协议、业务对照、安全和性能验证。依赖和锁文件无变化。

## 边界

- 仅显式注入 syntheticRoleRead、严格安全与本地模拟传输的隔离宿主可用。每实例指定一个工具、一个合成角色 synthetic-f3-reader-a 或 b。宿主 scope(role,binding) 需提供可信、实时、递增 revision 的授权内容。失败关闭，不能让模型或页面自报授权范围。仍须绑定及单独挑战确认。默认无授权，未改正式 UI。
- read_character_diary 需要 diary.read。日期必须真实存在且等于批准日期，最多 160 个 Unicode 码点。缺失返回 null，重复记录拒绝，无每日刷新。read_visible_moments 需要 moments.read。先排除异常和删除项并复用原页 canViewMoment，按存档顺序返回最近三条可见非空文字，每条最多 80 个码点。无游标、总数、ID、评论、媒体及受众。角色切换、撤权、版本或内容变化拒收旧回执。无效回执 400 后可再交一次真实结果。
- 浏览器通过 Playwright 在原页面执行只读函数。隔离测试宿主衔接真实桥事件与回执，未开放生产页面自动派发或新增权限按钮。自动审批拒绝了涉及页面文件的写入，改为仅 server 下的隔离适配器。对照通过独立 :memory: 业务服务导入合成有效记录，浏览器额外加入已删和异常记录。服务端不代读正式业务库。宿主提供的授权投影仍是信任边界，未验证真实用户环境或生产接线。
- SDK 单路径最多两次主请求、一次读取、零嵌套，沿用队列、超时、撤权和结果大小门禁。普通聊天一次请求。未触碰 F2-08、G2、私人数据、调度或计费，未合并推送部署。F2-08 合入后另核共享代码、全局客户端、记忆、预算、并发与入口。F3-09 压测及远端 CI 未执行。

## 证据

local-evidence/F304/F3-04-F01-F02/。两个检查点分别 git archive 到 base.zip、f02.zip 并独立解压，抽查 note-scope.ts、role-read.ts 的 Git 对象哈希一致。锁定 Node 24.13.0、npm 11.20.0，恢复目录双锁 npm ci --offline 退出 0，测试沿用工作树锁定安装和 Playwright 1.58.2 Chromium 1208。

首轮 focus.log 14/19 退出 1。三项浏览器 SSE 请求收到 JSON，另两项页面初始化补存 cards 等默认值。现按桥协议测 SSE，SDK 另测三协议 JSON 和 SSE，待初始存档就绪后严格比对整份原始存档。focus2 至 focus5 分别 328、350、350、354 通过。E2 独审曾出现一次 tool_failed，原样复跑通过，原因未定。

固定 a25de9d，见 final-exits.txt 与 final-*.log。所有退出码 0。npm --prefix server run build 通过。node --test 重点 F304F|JSON|SSE 354/354，agent-resources 7/7，legacy 和 sdk benchmark 各 1/1，十套关联 1443/1443（app-tool-audit、app-tool-policy、app-tool-guard、browser-tool-bridge、sdk-app-contract、sdk-calendar、tool-turns、agent-resources、business-life、business-social）。npm run test:all 静态检查通过，7 + 1675 + 6 + 5 = 1693/1693。隔离 OB 3.6.14 npm run test:memory 45/45。零跳过。

## 隔离对照

final-legacy.log、final-sdk.log。每组 60 个任务，三协议两种格式各工具五轮。每任务实际回环 HTTP 2 次、一次工具回调，固定模拟 usage 输入 14、输出 6，无额外模型费用。旧引擎仅用于独立合约对照。未配置单价，未估算货币金额。

|引擎|工具定义总字节|首任务 / p50 / p95 毫秒|CPU 用户和系统合计毫秒|RSS / 堆增量字节|
|---|---:|---|---:|---|
|旧|53980|31.89 / 2.47 / 5.46|296|24903680 / 2873880|
|SDK|26990|40.78 / 2.83 / 6.55|437|30400512 / 12555016|

SDK 续轮省去重复定义。本次耗时及内存增量较高，单次进程采样受启动与垃圾回收影响。首任务耗时为合约完成时间，未测生产界面首字延迟。

## 回滚

先移除宿主注入并取消在途任务，禁止重放。仅退 F-02 时在独立目录恢复 f0545b8，全部回退恢复 465eed5。无数据迁移。复核默认关闭、旧权限及普通聊天后再启用隔离测试。
