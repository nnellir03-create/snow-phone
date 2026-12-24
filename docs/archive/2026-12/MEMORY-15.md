# 记忆升级本地验证

开发基线为 GitHub main `10214af1662bcc0ac639fb685349624b45b0594d`。使用独立克隆 `feature/memory-15`，原工作区和运行版本未改动。仅使用合成对话、临时业务库和模拟文字服务，未接入用户存档或外部文字模型。下列结果为开发机观察值，GitHub CI 与部署另记。

## 环境和命令

Windows，Node 24.13.0，npm 11.20.0，Playwright 1.58.2 与 Chromium 1208，OB 3.6.14。首次沙箱内 npm 下载因 DNS 失败（退出 1）。在获准环境执行 `npm ci`、`npm --prefix server ci`、`npm run test:browser:install` 和 `npm --prefix server run build`，均退出 0。安装时使用已有缓存，关闭审计和募资提示。可选运行库单独锁定，`npm --prefix server/memory-runtime ci --ignore-scripts` 退出 0。

每批依次检查受影响模块、独立记忆套件与全量回归，计数按命令单列，各组可能重复。失败会阻止进入下一批。下列命令在项目根目录执行，Chromium、临时目录及 OB 均由隔离测试环境指定。

```powershell
npm --prefix server run build
node --test server/tests/midterm*.test.mjs server/tests/memory-*.test.mjs server/tests/chat-context.test.mjs server/tests/core-language.test.mjs server/tests/token-bill.test.mjs server/tests/ob-memory-center.test.mjs
node --test server/tests/memory-account-volume.mjs
npm run test:memory
npm run test:all
```

## 15A 本地检索

- 改动范围为 [运行库](../../../server/memory-runtime/encoder.mjs)及锁文件、[进程调度](../../../server/src/memory/encoder.ts)、[排名与索引](../../../server/src/memory/hybrid.ts)、OB 快照、记忆服务与设置、中期原文、记忆中心、导入菜单、合成测试和记忆文档。未改动 OB 持久化配置或历史原文。
- 基线独立记忆套件退出 1，49 通过、1 失败、2 项平台跳过。原始 `memory-live.mjs:715` 单测也因入口为 0 失败。修复本地旧回复的只读入口后，后续断言又与服务端补足历史的[现行合同](../../API.md#私聊历史引用和撤回)冲突。关闭历史时继续断言所有请求都没有原文，默认窗口逐项核对问答只在服务端历史出现，两种模式均核实浏览器输入、召回记录和实际提取请求不含导入原文。账号归档仍只能引用。
- 菜单两项退出 0，媒体硬链接在沙箱内被拒，获准环境中重跑菜单两项及归档与上下文 20 项均通过。混合排序测试发现缺省置顶字段的次序问题和编码中关闭权限的竞态，修复后排名与中期 48 项及 lint 均退出 0。
- `node --test server/tests/memory-hybrid-local.mjs` 使用固定权重、真实本地 E5 和 OB，预算为三条及 3000 个估算单位。首轮与其他重负载并行时混合检索 29/40，第 95 百分位约 1803 毫秒。改为并行准备本地查询向量与 OB 只读快照，保留同一 1.8 秒检索限制。错峰复测 2 项通过，退出 0。原检索 2/40，语义通道 31/40，混合 32/40（中期 15/20、长期 17/20），预留改写样本从 0/20 提升至 15/20。三组在 20 个无关问题均无命中。混合检索中位数 205 毫秒，第 95 百分位 262 毫秒，60 次常规查询无超时。901 条近期消息的压力场景在约 1813 毫秒完成词面回退。20 条长期记忆冷建索引约 1673 毫秒。单独加载后运行八条样本，进程常驻内存约 470 MiB。这些样本刻意采用改写，不能外推日常命中率。
- 记忆中心首次并行验证在等待页面时超过原有 10 秒上限，独立套件退出 1。原超时及断言未变，按测试名复测通过。最新受影响模块 136 项通过，897 条合成记忆的重启测试 1 项通过，均退出 0。Windows 条件跳过的两项 Linux 进程测试已在本机禁网、只读 Docker 容器中运行 `node --test /verify/tests/memory-stdio.mjs`，11 项全部通过，退出 0。
- 单独进程另测 16 条合成中长段落，模型冷加载 1301 毫秒，三次编码分别为 605、327 和 309 毫秒。进程常驻约 478 MiB，Node 的 `process.resourceUsage().maxRSS` 报告峰值 562 MiB。此为当前 CPU 主机的样本值。部署前应核对目标主机可用内存，尤其是多进程实例。
- 独立记忆 52 项通过、2 项 Linux 专用条件跳过，退出 0。复查发现重建和预览持有 OB 队列，合成阻塞编码测试中两项操作都未释放队列，测试退出 1。将编码移到队列外，复核权限、来源和快照后再使用结果。单项及混合检索、中期回归 61 项通过，退出 0。
- 首轮 `npm run test:all` 静态检查通过，3123 通过、3 失败，退出 1。合成唤醒、聊天取消导航、转账卡片三处均为 Chromium 打开本地页面超过 7 秒。在三个文件上用 `node --test --test-concurrency=1 --test-name-pattern` 依原测试名串行重跑，3 项均通过，退出 0。后续整套验收仅将本机测试父进程限定为 8 个逻辑处理器（PowerShell `ProcessorAffinity=21845`），沿用原脚本、全部用例和超时。
- 再次执行本地 E5 对照 2 项和关联回归 137 项，退出 0。原检索 2/40、语义 32/40、混合 33/40，预留样本 15/20，负例 0/20，混合中位数 144 毫秒、第 95 百分位 162 毫秒。两轮分数有波动。启用 E5 的独立记忆套件首次 48 通过、4 失败、2 条件跳过，退出 1。3 项 OB 初始化超时，1 项等待页面超时。保留模型和同一组参数，按名串行复测 4 项，随后 `npm run test:memory` 52 通过、2 条件跳过，两轮均退出 0。
- 未设置模型目录的标准 `npm run test:all` 重跑退出 0。静态检查通过，基础 18、服务端 3094、存储浏览器 9、服务端浏览器 5，共 3126 通过，零跳过、零失败。通过 15A 后进入 15B。

### 适配主线更新

15A 原检查点 `bdf0d20` 留在 `feature/memory-15-original`。开始 15B 前核对 GitHub，发现主线已合入 #34、#35。沙箱内 Git 解析主机失败，获准后仅在独立克隆取回 `53d810d6c0c6d16d1eae9e722012b61a903c5c9b`。在这条主线上重新应用 15A，得到 `6af73a5`，代码树与 Git 的无冲突三方合并结果一致。转正后的账号历史按新主线规则支持手动记忆，原消息及原回复版本跳过自动批量提取。没有运行转正、切换账号或部署。

- 两套锁文件安装、Chromium 安装和构建均退出 0。关联测试加入 `account-legacy-history.test.mjs` 与 `archived-chat-browser.test.mjs`，150 通过。容量重启 1 通过。独立记忆 53 通过、2 项 Linux 条件跳过。全量 3158（18、3126、9、5）通过，零跳过，全部退出 0。此后在这条主线上进行 15B。

## 15B 组织和更正

- 变更包括 [schema.ts](../../../server/src/memory/schema.ts)、[facts.ts](../../../server/src/memory/facts.ts)、jobs.ts、service.ts、context.ts、prompts.ts、手机记忆中心、memory-live.mjs、[关系测试](../../../server/tests/memory-facts.test.mjs)、[恢复测试](../../../server/tests/memory-recovery.test.mjs)及记忆文档。
- 先用两项合成测试记录缺少旧版过滤和跨角色关系校验。增加实现后测试发现只有明确日期时漏检，修复后关联 150 项通过。临时 SQLite、OB 和 Chromium 实测手机标注、连线、反向、拆分，单项和独立记忆 54 项通过，2 项 Linux 条件跳过。
- 审核期间目标已被更新的测试曾在拒绝前多写一个未确认 OB 条目。改为写入前检查现行状态，撤回、编辑、停用、隐藏及再次更正的 5 个分支均通过。完全重复的证据与同名歧义测试初次均失败，分别改为合并来源凭证和强制审核。执行 `node --test server/tests/memory-facts.test.mjs server/tests/memory-recovery.test.mjs` 共 23 项通过，退出 0。旧备份回放、第二次回放零增量、单角色清空、原备份只读验证通过。
- 第一轮构建、175 项关联（另含账号历史、账号数据、业务恢复）、容量重启 1 项、独立记忆 54 项通过。全量退出 1，3180 通过、1 失败，静态分析另报手机测试的两个浏览器全局变量。改用 `globalThis`。浏览器桥接 `B2c browser anthropic-native peek legacy` 报页面函数未定义，单项复测未复现，未改动桥接或原断言。
- 追加两人同名、同为面试但完整别名不同的反例，先复现误过滤，再按完整别名消歧。重跑 `npm run lint` 和 3 个定位用例均通过。构建、176 项关联、容量 1 项、独立记忆 54 项（2 个 Linux 条件跳过）通过。保持页面文件不变重跑全量 3182 项（18、3150、9、5），零跳过，均退出 0。

## 15C 阶段摘要和关心

- 变更包括 [stages.ts](../../../server/src/memory/stages.ts)、[source-window.ts](../../../server/src/memory/source-window.ts)、记忆任务、服务、工具和 SQLite 表，文字配置、私聊、计费、提示词、手机摘要页与文字参数，测试 memory-stages、memory-live、memory-recovery、token-bill，以及记忆和 API 文档。旧角色默认关闭阶段摘要。没有调用真实文字服务。
- 初次触发测试确认缺失模块，初次编译退出 2，调整私聊服务的最小接口后通过。合成时间覆盖第 15/16 条、窗口 69.99% 与 70%、持续高位、重复触发、5 分钟合并和 24 小时补充。首组 15 项通过。手机端最初等待按钮超时，改为进入摘要页时刷新角色设置。实际 Chromium、模拟摘要服务与 OB 复测 1 项通过，计费 12 项通过。
- 补测发现已隐藏、归档、编辑、升级前隐藏的来源在重建时可能再次被选择，英文关心中文事件也可能漏记。修正后含关联用例 56 项通过。继续补测结果已知时暂停旧提示、拒绝虚构结果和长时钟下的会话重绑。首次在沙箱内运行含恢复的关联组，191 通过、11 个媒体硬链接被拒，退出 1。获准环境重跑 202 项通过。
- 模型遗漏已结束事件时，先复现旧状态被继承，再用用户的明确结果阻止该状态延续。重新按锁文件安装两套依赖、Chromium 和构建，静态检查、阶段与计费及恢复 39 项、关联 204 项和容量重启 1 项均退出 0。
- 标准独立记忆 55 通过、2 个 Linux 条件跳过。全量 3210 项（18、3178、9、5）通过，零跳过，均退出 0。恢复回放及清空覆盖摘要、关心凭证与来源可见性。未在真实模型上评估自然度，跨语言关心使用已提交的文字线索判断，未必能识别每一种表达。

## 15D 认知档案、资料与历史重整

- 变更包括 [catalog.ts](../../../server/src/memory/catalog.ts)、[rebuild.ts](../../../server/src/memory/rebuild.ts)、记忆任务、服务、来源窗口、OB 类型、主动工具、中期预算、上下文、提示词、SQLite 表、手机页和样式。合成用例覆盖 memory-catalog、memory-rebuild、memory-live 和 memory-recovery。模块细节见[记忆管理与历史重整](../../MEMORY.md#记忆管理与历史重整)和[动作接口](../../API.md#角色记忆管理)。
- 初测原有关联 132 项通过。资料撤权的两条新用例最初误选一条无关问候，定位为合成向量对所有输入均返回相同数值。改用互相正交的主题与问候向量，保留空结果断言。历史预览测试最初把乙角色消息算进甲的总数，修正样本计数并校验总数恒等式。替换同时命中保密词的同轮回复样本后，单测区分了直接拒记和同轮排除。
- 执行 `node --test server/tests/memory-catalog.test.mjs server/tests/memory-rebuild.test.mjs server/tests/memory-recovery.test.mjs`，19 项通过。真实 OB 与 Chromium、模拟语言服务下，两项手机流程通过。首轮静态检查退出 1，浏览器测试改用 `globalThis.document`，并调整批量选框样式。
- 重装两套依赖、锁定浏览器、构建、19 项专项、静态检查、222 项关联、容量重启 1 项通过，均退出 0。
- 第一轮独立记忆 56 项通过、1 项失败、2 项 Linux 条件跳过，退出 1，未进入全量。原有 memory-service 第 76 行对比发现新增的来源、可读状态与召回凭证不一致。复用同一格式化函数，省略未定义的资料字段，区分已转正历史来源。保留原断言，`node --test --test-name-pattern="E3 sources|Catalog manages" server/tests/memory-service.mjs server/tests/memory-live.mjs` 两项均通过，退出 0。
- 重新构建、19 项专项、静态检查、222 项关联和 1 项容量均退出 0。独立记忆第二轮原字段用例通过，合计 56 项通过、1 项失败、2 项 Linux 条件跳过。发送批次用例在初始化等待记忆库入口时超过 10000 ms，尚未调用发送操作，退出 1。未改测试或应用，单独执行 `node --test --test-name-pattern="chat composer persists a batch" server/tests/memory-live.mjs` 通过，退出 0。
- 原样重跑独立记忆，57 项通过、2 项 Linux 条件跳过。全量 3228 项通过（18、3196、9、5），零失败、零跳过，均退出 0。另核对 390 × 844 合成截图，资料命中从段落跳回原文，批量选中有勾选标记。
