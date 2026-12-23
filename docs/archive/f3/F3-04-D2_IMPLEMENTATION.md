# F3-04-D2 模拟播放与隔离论坛写入

独立检查点 codex/f3-04-d2-base = 553a5ebe88059bb720754819a4dd92553f2d4084。代码 9c7ed03fde4f0c9ea78d95e3b873b4ad4ddbef28。git diff 553a5eb 9c7ed03，7 文件 +241/-30。未改锁文件、依赖、调度、生产配置或 UI。未合并、推送、部署。CI 未观察。

## 范围及边界
- server/src/core/app.ts、local-write.ts、browser-tool-bridge.ts 复用严格隔离、目标摘要、版本、角色授权、在途取消、单次确认和单动作投影。仅 synthetic-f3-write 在线前台，默认关闭。private-chat.ts 和 server/src/prompts.ts 指示模型如实标注模拟播放。
- next/previous 只允许显式 TrialPlayer 内存实例，三首合成曲目循环，保留播放或暂停状态。服务端确认后同步检查、移动、读回位置/标题/版本/播放状态，拒收浏览器回执。每实例最多 128 次，已使用 turn 不淘汰。无真实音频、账号、设备或远程播放器。真实切歌缺少原子防重和撤权保证，继续禁用该接入路径。模拟结果不代表设备能力。
- 小手机.html 使用原 applyForumTool 和存档锁执行 configure_feed、like、follow。宿主读回当前角色的偏好、关系集合与操作键，按预期效果核验后才接受成功。只处理合成快照，最多 32 帖，关系目标限定可核对的非角色顶层帖或其作者，拒绝重复 ID 目标、不支持地区及无变化的关系请求。用户与其他角色的关系独立。沿用 D1 可信回调，未提供生产确认、跨重启事务或远程撤权原子性。协议三类，单任务最多两次模型、一次工具，无嵌套。F2-08 合入后另核集成基线。
- server/tests/local-write-cases.mjs 覆盖三协议页面、换页换 attempt、成功后响应丢失、同 turn 防重、新 turn 重确认、伪造回执、拒绝撤权、错角色、版本漂移、断连取消、队列超时和溢出。模拟播放只在隔离进程中核验。

## 本地证据
local-evidence/F304/F3-04-D2/，Node 24.13.0、npm 11.20.0、Playwright 1.58.2 Chromium 1208，沿用双锁 npm ci。首轮 test1.log 65/69 退出 1，运行期间修正页面能力列表，另存 diag.log 0/1 退出 1，原超时未放宽，test2.log 69/69。播放器 test3.log 22/26 退出 1，同一绑定重连替换前次连接，误测为 200。改两个独立授权绑定竞争，test4.log 26/26。test5.log 98/98。
- 固定候选 verified-exits.txt 与 verified-*.log，各项退出 0。npm --prefix server run build。node --test 下 browser-tool-bridge 的 F304D2 98/98，sdk-app-contract 307/307，单跑 app-tool-guard 和 agent-resources。关联上述四套另加 app-tool-policy、sdk-calendar、tool-turns、app-tool-audit 共 1098/1098。npm run test:all 1363/1363。npm run test:memory 45/45，仅隔离 OB 3.6.14。
- 15 组页面成功用例，回环 HTTP 各 2，首次可见 71–119 ms，工具定义 279–713 B，模拟未提供 usage，不推算实际计费。control.mjs、control-legacy.log、control-sdk.log、bench-exits.txt 单独比较引擎模拟工具，三协议 JSON/SSE，各 720 任务，固定输入输出 14/6，活动与队列最终均 0。不含浏览器存档成本。

|引擎|HTTP|定义总 B|首任务 ms|后续 p50/p95 ms|RSS/堆增量 B|CPU 用户/系统 ms|
|---|---:|---:|---:|---|---|---|
|旧|1440|3944928|34.50|2.77/5.34|142397440/65216176|2812/609|
|SDK|1440|339936|48.94|5.90/10.16|143798272/66564016|5437/859|

定义显著缩小，本次 SDK 耗时和内存增量较高。与回归同机，未控制 GC，不能外推云端。回滚停用隔离选项、取消在途，不自动重试未知结果。独立分支可 revert 9c7ed03 或从检查点恢复，不改写已提交业务记录。E1 等待单独批准。