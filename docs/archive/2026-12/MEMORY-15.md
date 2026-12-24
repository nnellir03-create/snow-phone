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

## 15E 迁移、查询与分任务模型

- 变更包括 [exchange.ts](../../../server/src/memory/exchange.ts)、[query.ts](../../../server/src/memory/query.ts)、catalog、jobs、ob、rebuild、role-tools、schema、service、stages、context、prompts、b2 的 app 和 repository、core 的 app 和 account-page、手机记忆与文字模型设置、样式和文档。测试涉及 memory-exchange、memory-query、memory-routing、memory-hybrid、memory-recovery 与 memory-live。
- 以 Operit Android `5311d673a40ab013bec183b727b4ce69e79427b3` 为准，按[可序列化字段、工具参数和边界](../../MEMORY.md#单角色迁移与高级查询)编写兼容层。导入采用待审和撤销流程，禁止文件修改本地事实、权限或用户档案。未引入 Android 环境、第三方提示词或上游源码。未增加独立世界线。
- 早期构建因只读筛选和旧工具响应的泛型推断不同报 TS2322，修正管理器的返回类型后重建通过。托管、重试、摘要与账单关联 99 项通过。文件预览新增换选用例复现旧按钮仍可点，退出 1。更换文件后立即丢弃预览，核对文件名称并再次预览，定位测试通过。
- 端点已存在时，两次提交只有关系的文件曾产生重复待审连线。撤销端点后，其他批次仍留有关系描述。分别通过新断言复现，退出 1。预览纳入待复核关系，归档隐藏连线，撤销在同一事务移除关联记录，`node --test server/tests/memory-exchange.test.mjs` 9 项通过，含独立数据库副本回退。
- 跨批复查发现试算页漏掉已命中的文档，服务端首次没有分路计数。两例初测退出 1。新样本改为先明确上传再撤权，并为首条完整提示和小条目保留 1024 个估算单位，另用超过 3000 字节的条目核对预算排除。页面使用服务端本次复核的标题和段落，避免旧目录漏显。上下文构建器按真实选择过程返回未入选原因。`node --test server/tests/memory-hybrid.test.mjs server/tests/chat-context.test.mjs` 45 项通过。
- 英文界面模型激活状态原为中文，新增浏览器断言退出 1。修正后运行 `node --test --test-name-pattern="Phone model choices|Operit file preview|Advanced document tool|hybrid ranking previews" server/tests/memory-live.mjs`，4 项通过。核对 390 × 844 截图中的文字模型分配、换选文件预览、资料段落与排名。
- 正式验收从两套 `npm ci`、Chromium 安装和构建开始。`node --test server/tests/memory-exchange.test.mjs server/tests/memory-query.test.mjs server/tests/memory-routing.test.mjs server/tests/memory-recovery.test.mjs server/tests/token-bill.test.mjs` 33 项通过。`npm run lint` 通过。关联命令在前述基础上加入 `account-legacy-history.test.mjs`、`account-data.test.mjs`、`business-recovery.test.mjs`、`managed.test.mjs` 和 `managed-retry.test.mjs`，304 项通过。容量与重启 1 项通过。独立记忆 60 项通过、2 项仅 Linux 执行。上述各项退出码均为 0。

- 正式 `npm run test:all` 的当前进程限制为 8 个可用逻辑处理器，未修改命令、超时或覆盖范围。静态检查通过，基础 18、服务端 3217、存储浏览器 9、服务端浏览器 5，共 3249 项通过，无失败、取消或跳过。所有子套件及总命令退出 0。
- 再次执行 `npm --prefix server/memory-runtime ci --ignore-scripts`，指定本地模型目录，单独执行 `npm run test:memory`，仍为 60 通过、2 个 Linux 条件跳过。使用现有的本机 Linux 镜像、禁网和只读挂载，执行 `node --test /verify/tests/memory-stdio.mjs`，11 项通过、零跳过，包含冻结后重启与进程退出前的写入隔离。安装与测试均退出 0。

## 五批合并后的本地向量复测

在同一台开发机上用固定的本地 E5 和真实 OB 重跑 [memory-hybrid-local.mjs](../../../server/tests/memory-hybrid-local.mjs) 三次。每次运行 `node --test server/tests/memory-hybrid-local.mjs`，含三条、3000 个估算单位的对照和 901 条近期消息的压力场景，两项均通过，退出 0。首轮后运行前述带模型的独立记忆与 Linux 检查，第二、三轮依次单独执行。保留首轮较高的延时。

| 轮次 | 20 条冷建索引 | 原检索 P95 | 语义 P95 | 混合中位数 | 混合 P95 | 压力场景词面回退 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 1275 ms | 604 ms | 273 ms | 183 ms | 1243 ms | 1808 ms |
| 2 | 1313 ms | 165 ms | 182 ms | 158 ms | 187 ms | 1818 ms |
| 3 | 1444 ms | 171 ms | 188 ms | 163 ms | 296 ms | 1814 ms |

- 每轮均使用同一组 40 个改写问题和 20 个无关问题，按最终上下文是否包含预期原文计。原检索 2/40，语义 31/40，混合 32/40（中期 15/20、长期 17/20）。预留的 20 个改写例从原检索 0/20 提高到混合 15/20。各方式每轮无关问题误入均为 0/20，常规请求没有超过 1.8 秒。压力场景保留原检索时限，表中为含结束处理的总耗时。
- 混合检索三轮未命中样本相同，按 `pairs` 从 0 开始编号。中期为 7、9、10、18、19，涉及眼镜遗失、番茄、露营、护照和比赛。长期为 21、22、39，涉及咖啡甜度、专业和宠物名字。未针对这些例句增加特例或降低阈值。结果仅描述合成样本，尚未验证目标主机吞吐、真机互通和真实角色对话的自然度。

## 整体审查索引

分支 `feature/memory-15` 以 `53d810d` 为最终比较基线。各行都是独立验收，不累加为测试总数。下表列出最后一次成功的结果，较早失败和定位记录见上文。未推送、发起 PR、改动部署或启用真实用户模型。

| 批次 | 主要入口 | 重点回归 | Windows 独立记忆通过数 | 全量通过数 |
| --- | --- | --- | ---: | ---: |
| 15A · 6af73a5 | [向量、融合与预算](../../MEMORY.md#本地语义和混合检索) | [资格、取消、降级与试算](../../../server/tests/memory-hybrid.test.mjs) | 53 | 3158 |
| 15B · 2f0d99c | [实体与纠正](../../MEMORY.md#人物事件和更正) | [证据、更正、同名与拆分](../../../server/tests/memory-facts.test.mjs) | 54 | 3182 |
| 15C · f092f6b | [摘要与关心](../../MEMORY.md#阶段摘要与自然关心) | [触发、重试、失效与去重](../../../server/tests/memory-stages.test.mjs) | 55 | 3210 |
| 15D · 9a3b4eb | [管理与历史重整](../../MEMORY.md#记忆管理与历史重整) | [资料与档案](../../../server/tests/memory-catalog.test.mjs) · [重整与撤销](../../../server/tests/memory-rebuild.test.mjs) | 57 | 3228 |
| 15E · 4be8d70 | [迁移、查询与模型](../../MEMORY.md#单角色迁移与高级查询) | [文件](../../../server/tests/memory-exchange.test.mjs) · [查询](../../../server/tests/memory-query.test.mjs) · [路由](../../../server/tests/memory-routing.test.mjs) | 60 | 3249 |

跨批次请复核 [手机实测](../../../server/tests/memory-live.mjs)、[恢复与清空](../../../server/tests/memory-recovery.test.mjs)和[记忆用量](../../../server/tests/token-bill.test.mjs)。关闭可选能力不撤回已提交给服务的内容。回退旧版本需一起恢复匹配的业务库、模型配置和 OB 备份，避免旧程序绕过新版本的更正和读取限制。

## 15R 首轮审查后的修正

08 首轮以 `53d810d..4be8d70` 核对五批提交，独立合成测试 100 项通过，另有 3 项 P1 和 7 项 P2 可复现，结论为暂缓。原五个提交保持不变。默认历史窗口和历史为零分别核对只读菜单、提取和日志的做法获认可。下列修正统一在独立分支完成，保留断言、时限和原有权限。

| 08 发现 | 修正及反例 | 新增回归 |
| --- | --- | --- |
| P1 重生复用 ID | 使用实际私聊重生和编辑接口。自动、主动、导出和临时更正引用均核对原消息及版本。缺失来源停用，感知事件另核对事件凭证。 | [证据](../../../server/tests/memory-facts.test.mjs) · [感知](../../../server/tests/sense-memory.test.mjs) |
| P1 同名误更正 | 发送给模型的参考仍限六条。按全角色有效身份核对主名和别名，写入前后复核。第七条、复合名称、未指名或执行途中新增的同名信息均可阻止免审。 | [人物](../../../server/tests/memory-facts.test.mjs) |
| P1 导入等待期间发生冲突 | 批准前排除本批自身，核对现有资料、历史版本、写入凭证和已撤销的授权记录。保留未授权状态，允许丢弃待审预览后重查。 | [迁移](../../../server/tests/memory-exchange.test.mjs) |
| P2 事件与结果不对应 | 只接受最近相关用户陈述中直接对应本事件的明确结果。覆盖同句另一任务、跨消息、疑问、否定和中英文正例。 | [事件](../../../server/tests/memory-stages.test.mjs) |
| P2 摘要进度停滞 | 逐页越过 410 条撤回内容，检查自动和手动两条路径，不重复请求。 | [进度](../../../server/tests/memory-stages.test.mjs) |
| P2 结束后仍关心 | 检查相隔 120 条、401 条和本轮新结果。在送出前发现新进展时使旧提示失效。 | [关心](../../../server/tests/memory-stages.test.mjs) |
| P2 表情变动导致锁无法解除 | 仅同一有效消息的表情及收藏变化同步已完成凭证。保留失效来源的解锁入口。回放时依据版本与消息同步，不持久化运行连接的触发器。 | [档案](../../../server/tests/memory-catalog.test.mjs) · [恢复](../../../server/tests/memory-recovery.test.mjs) |
| P2 关闭检索后仍有隐式关联 | 试算、实取和降级共用排序，置顶优先。禁用的通道不提供间接线索。覆盖未配置、不可用、关闭和零权重。 | [混合](../../../server/tests/memory-hybrid.test.mjs) |
| P2 未来条件触发旧记录 | 需要明确回顾意图。分别验证关系更正和直接编辑的旧版本，以及中文和英文时间条件。 | [版本](../../../server/tests/memory-facts.test.mjs) |
| P2 待审显示为遗忘 | 待审单独计数和显示，保留读取限制，不可批量归档或更改目录。 | [管理页](../../../server/tests/memory-live.mjs) |
| 旧档范围 | 只读及已转正原消息不进入七天关键词和向量检索，排除同轮复述。保留正常历史、手动保存及新回复尝试。 | [来源](../../../server/tests/memory-hybrid.test.mjs) · [转正](../../../server/tests/account-legacy-history.test.mjs) |

### 复现与回归记录

- 使用上述文件运行 `node --test`，新反例先失败（退出 1）再修复。私聊证据 3 项、事件凭证 1 项、表情锁定 1 项、身份 4 项和补充 2 项、导入 7 项、管理页 1 项、阶段 7 项、排序 8 项、旧版本 4 项、旧档范围 6 项。追加中英文同句与时间场景另复现 7 项。各组包含重复执行，不能相加。初次生成私聊夹具时漏了导入标记，直接删除被外键阻止，修正夹具后按真实版本变更或缺失来源映射复现。
- 逐项修复后，来源与感知联合 52 项、扩展身份与写入 116 项、导入 24 项、浏览器 2 项、排序与相关模块 124 项、中英文摘要与时间判定联合 124 项通过，退出均为 0。曾有一条肯定句“我已经取消了面试”被过度过滤，修正对“了”的匹配后复测通过。
- 旧档回归首次在沙箱内 130 项通过、9 项创建硬链接或符号链接时报 `EPERM`，退出 1。隔离目录中按原命令重跑 139 项全通过，退出 0。恢复补测首次直接用 SQLite `json_set` 写入，记录的 JSON 对象无法作为第 15 个 SQL 参数绑定，退出 1。改用正式 `saveMessages` 接口的文本参数，更新、备份、回放和重复回放均通过，退出 0。未修改通用恢复逻辑，不以此验证任意直接 SQL 写法。
- 变更集中在 [服务](../../../server/src/memory/service.ts)、[凭证与更正](../../../server/src/memory/facts.ts)、[写入](../../../server/src/memory/jobs.ts)、[元数据](../../../server/src/memory/schema.ts)、[原文](../../../server/src/memory/midterm.ts)、[来源](../../../server/src/memory/source-window.ts)、[摘要](../../../server/src/memory/stages.ts)、[排序](../../../server/src/memory/hybrid.ts)、[档案](../../../server/src/memory/catalog.ts)、[迁移](../../../server/src/memory/exchange.ts)、[英文指令](../../../server/src/prompts.ts)、[手机界面](../../../小手机.html)、上表所列专项测试及对应模块文档。

### 修正验收命令

沿用上文锁定环境和隔离合成数据，按顺序执行，任一步非零即停止。以下两条分别对应修正专项和关联回归。

```powershell
node --test server/tests/memory-facts.test.mjs server/tests/memory-catalog.test.mjs server/tests/memory-rebuild.test.mjs server/tests/memory-hybrid.test.mjs server/tests/memory-exchange.test.mjs server/tests/memory-stages.test.mjs server/tests/memory-query.test.mjs server/tests/midterm*.test.mjs server/tests/ob-role-writes.test.mjs server/tests/business-conversation.test.mjs server/tests/memory-recovery.test.mjs server/tests/sense-memory.test.mjs
node --test server/tests/midterm*.test.mjs server/tests/memory-*.test.mjs server/tests/chat-context.test.mjs server/tests/core-language.test.mjs server/tests/token-bill.test.mjs server/tests/ob-memory-center.test.mjs server/tests/account-legacy-history.test.mjs server/tests/account-data.test.mjs server/tests/business-recovery.test.mjs server/tests/managed.test.mjs server/tests/managed-retry.test.mjs server/tests/sense-memory.test.mjs server/tests/business-conversation.test.mjs server/tests/ob-role-writes.test.mjs
```

- 在 `53d810d` 基线上，根目录及服务端的 `npm ci`、浏览器安装和编译通过。专项 305 项、`npm run lint`、关联 464 项通过。897 条容量回归通过，重启后检索耗时分别为 903、788 毫秒。独立 `npm run test:memory` 通过 60 项，跳过 2 项 Linux 专用测试。各项退出 0。
- 本地 `npm run test:all` 限测试进程使用 8 个逻辑处理器，静态检查通过，基础 18、服务端 3289、存储浏览器 9、服务端浏览器 5，共 3321 项通过，零失败、取消或跳过。各组及总命令退出 0。新主线的验证另记。

## 主线更新后的复审范围

[PR #36](https://github.com/nnellir03-create/snow-phone/pull/36) 将主线推进到 `508b604594cb0854d8ec23ec8ae49db32b27fd36`。在独立本地分支 `review/memory-15-508b604` 上，以此为第一父提交，整合 `feature/memory-15` 末次修正 `d0468f679da81c0079b5e647f7d4060118765595`。保留六个原始提交。比较主线和集成版本时，差异范围仍为 48 个文件。对照两侧的零上下文差异，四个交集文件中的主线增删均保留，分别是 [API](../../API.md) 10 行、[记忆样式](../../../frontend/memory.css) 4 行、[服务入口](../../../server/src/core/app.ts) 1 行、[手机界面](../../../小手机.html) 213 行。没有向 GitHub 主线写入。

### 33 项功能核对表

| 批次 | 入口与核对范围 | 关键限制 |
| --- | --- | --- |
| 15A · 8 项 | 记忆设置中的本地模型状态、七天原文语义、长期语义、混合召回、合并去重、试算、自定权重、索引管理 | 中期向量仅本轮有效，长期按账号和角色隔离。检索共享 1.8 秒期限。 |
| 15B · 8 项 | 依据与版本中的人物别名、定向关系、时间线、重复合并、更正冲突、旧版本、可信度、手工编辑与拆分关系 | 可信度取决于可核对的证据，事件重要性另算。 |
| 15C · 7 项 | 阶段摘要、动态重要性、情绪变化、关系进展、事件与承诺、自然关心、自定义栏目与手动总结 | 摘要默认关闭并独立计量。关心只用于合适的当轮回复，未确认的结果保持未知。 |
| 15D · 7 项 | 管理页的历史重整、认知锁定、提取偏好、目录标签、文档分段、来源授权、手写与批量管理 | 引用资料保留外部来源。重整先核对预计请求与范围，每批独立确认。 |
| 15E · 3 项 | 单角色 Operit 文件迁移、只读高级筛选和续查、按任务选择文字模型 | 高级查询默认关闭。迁移批准前不可读取。全局模型选择按账号生效，不改变角色权限。 |

保持现有账号与角色隔离，没有新增独立世界线。复用 Operit Android 固定版本的文件结构、公开参数、分路计算、摘要增量和窗口划分规则，具体出处见[记忆模块](../../MEMORY.md)。未复制上游 Android 实现、提示词或测试正文。

### 主线兼容验证

- 再次执行两套锁文件安装、Chromium 安装、编译、305 项修正专项、静态检查、464 项关联和 897 条容量测试，各项退出 0。两次检索分别为 940、849 毫秒。
- `node --test --test-name-pattern="three characters, automatic batch|Phone model choices|Operit file preview|Catalog manages|History preview|Phase controls|Fact editor|hybrid ranking previews" server/tests/memory-live.mjs` 8 项通过，退出 0。检查了 19 张 390 × 844 合成界面截图，包含记忆主页、来源、摘要审核、关系、文档、迁移、排序和模型配置。早期样本的时间戳为 1 毫秒。
- 首次 `npm run test:memory` 59 项通过、1 项失败、2 项平台跳过，退出 1。旧回复标记测试在公共准备步骤等待记忆库入口 10 秒超时，尚未执行旧标记断言。未改动程序或放宽等待时间。按 `legacy reply flag` 连续独立复跑两次均通过，再按 `imported history stays|legacy reply flag` 复跑 3 项均通过。完整独立命令复跑 60 项通过、2 项仅 Linux 执行，均退出 0。首次等待超时未能稳定复现，原因未确定。
- 本地 `npm run test:all` 保持测试进程能使用 8 个逻辑处理器。静态检查通过，基础 18、服务端 3308、存储浏览器 9、服务端浏览器 5，共 3340 项，零失败、取消和跳过。各组与总命令均退出 0。

### 本地 E5 最终复测

可选依赖按锁定版本执行 `npm --prefix server/memory-runtime ci --ignore-scripts`，退出 0。设置仅用于合成回归的 `SNOW_PHONE_MEMORY_MODEL_DIR`。运行三次 `node --test server/tests/memory-hybrid-local.mjs`，各 2 项通过，退出 0。带模型的 `npm run test:memory` 60 项通过，另 2 项为 Linux 专项，退出 0。

| 轮次 | 冷建 20 条 | 原检索命中 | 语义命中 | 混合命中 | 混合中位数 / P95 | 901 条压力场景回退 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 1150 ms | 2/40 | 32/40 | 33/40 | 143 / 161 ms | 1803 ms |
| 2 | 1097 ms | 2/40 | 31/40 | 32/40 | 142 / 151 ms | 1807 ms |
| 3 | 1088 ms | 2/40 | 31/40 | 32/40 | 142 / 152 ms | 1805 ms |

- 三轮使用相同的 40 个改写问题和 20 个无关问题。混合检索的中期均为 15/20，长期分别为 18/20、17/20、17/20。预留例从 0/20 提升到 15/20，各方式无关问题误命中均为 0/20。每种模式每轮 60 次常规查询均无超时。七天 901 条压力场景触发原有期限回退，表中包含返回开销。
- 只有第 22 号样本（从 0 计，大学专业）在三轮间发生变化，第一轮命中、后两轮未命中。其余七条未命中与先前报告一致。未改变阈值、样本或预算。结果用于跨版本核对，不能代表所有私聊的命中率或部署主机的速度。

- 使用本机现有 Linux 镜像，禁网、只读挂载当前构建及测试文件，执行 `node --test /verify/tests/memory-stdio.mjs`。11 项通过，零跳过，退出 0。包含 Windows 条件跳过的进程冻结重启、进程退出前保持写入隔离两项。
- 本批未运行 GitHub CI、目标主机压测、付费文字模型、Android 真机或真实账号存档测试。没有启用用户侧模型或工具、迁移用户数据、推送、发起 PR 或部署。完整候选提交和审查结果在交接中单列。

## 15R3 第二轮审查后的修正

08 对 `3883fe4` 的复审发现两项阻断、六项中等问题和一项预算建议。本轮在主线 `508b604` 的同一集成分支上逐项复现。修正前的失败均为断言失败，进程退出 1。下列定向组互有重叠，各组修正后退出 0。

| 复审项 | 修正前的观察 | 修正与验证 |
| --- | --- | --- |
| P1 待审导入 | 新建同文手写记忆或文档，再更正、换版或删除，旧批次仍能授权。8 项中 6 项失败，浏览器仍显示授权按钮。 | `exchange.ts`、`catalog.ts` 与 `service.ts` 在同一事务按角色比对变动前后正文，只在冲突批次保留过期标记。手机提供撤销和重新预览。管理相关 35 项、手机 2 项通过，追加重开与跨角色对照后导入导出 26 项通过。 |
| P1 独立重存 | 新消息保存后反而失去召回。隔离 OB 对同文复用同一个 ID。初次 17 项中 16 项失败，包含真实 OB。 | `jobs.ts` 核实新手动保存的证据，`schema.ts` 用 `memory_detached_receipts` 隔离旧凭证，`facts.ts`、`catalog.ts`、`service.ts` 只使用未隔离的证据。未经确认、受保护或已更正的内容不能借重存恢复。模拟中断后原子回退，再重试只写入一次。 |
| P2 结果归属和关心 | 面试准备或面试提醒被当作面试本身。结果后接另一个问题时，本轮与下一份摘要仍携带等待提示。79 项中 18 项失败。 | `stages.ts` 核对中英文分句中的完整对象、条件和疑问。原话明确结果时，不沿用旧等待状态或采纳模型重复给出的等待提示。79 项通过。 |
| P2 撤销重整与摘要计费 | 仅改表情使已保留的更正失效，或让调度器重复发出相同摘要请求。9 项中 6 项失败。 | `schema.ts` 只同步实际保留的凭证。`memory_stage_revisions` 仅记录连续纯标记变化的版本范围。`source-window.ts` 和 `stages.ts` 在生成、审核和后续读取时检查原文和区间。覆盖调用中变化、正文变更、回放和单角色清空，141 项通过。 |
| P2 降级权重和 P3 引用预算 | 本地编码缺失或失败后，权重为零的关键词仍可能命中。工具纠正引用在试算中漏计 45 字节。66 项中 8 项失败。 | `service.ts`、`midterm.ts` 与手机试算共用权重和可纠正判断。试算用相同长度占位，不分配可用引用。覆盖无目录、无关目录、置顶、只读、锁定和临界预算，244 项通过。 |
| P2 未来问句 | 询问面试前要做什么时，直接编辑和更正连线都可能带出旧地址。8 组中 4 组失败。 | `facts.ts` 要求明确的过去版本查询意图，分别测试未来安排、普通陈述和明确询问过去。8 组通过。 |

### 额外验证

- 在新旧来源交替时，缺少映射的旧原文还可能经七天检索或派生任务被取用。调整 `midterm.ts`、`source-window.ts` 和待整理查询，依据原写入记录检查来源。首次联合复跑中，七天查询参数重复传入导致 21 项失败，退出 1。修正参数数量，同组 231 项与独立真实 OB 重存 1 项通过，退出 0。
- 补充普通与工具回复、直接保存和失败重试交叉检查。新凭证生效后，旧请求及纠正引用曾重新有效，4 项均失败。来源更换时更新当前角色可见版本，变更后 80 项通过。原有断言、时限、七天范围与共享预算均保留。
- 定向测试涉及 `memory-exchange.test.mjs`、`memory-live.mjs`、`memory-facts.test.mjs`、`memory-races.mjs`、`memory-rebuild.test.mjs`、`memory-recovery.test.mjs`、`memory-stages.test.mjs`、`memory-hybrid.test.mjs` 和 `memory-catalog.test.mjs`。新表按原恢复日志回放。启用记忆的每个连接都会创建只读临时视图。同步版本的触发器只在写入连接安装。未转换真实业务库。

### 首次联跑和补充检查

- 两套锁文件安装、Chromium 安装、编译、390 项专项、静态检查、549 项关联、容量测试和 Windows 独立记忆套件均退出 0。897 条合成账号两次召回用时 1366 和 1133 毫秒。独立记忆套件 62 项通过、2 项 Linux 专用跳过。
- 全量 `npm run test:all` 3424 项通过、1 项失败，退出 1。既有 `wake-budget.test.mjs` 的事件排除测试只执行 `enableMemory()`，此时只读查询所需的临时视图尚未创建。以 `node --test --test-name-pattern "correlated sources, replay" server/tests/wake-budget.test.mjs` 复现，退出 1。将只读视图移到启用记忆时创建，保留写入器独有的触发器。重新编译后原测试和恢复测试分别 1 项通过，退出 0。
- 加测“活动结束仍等通知”、同一轮只追问另一个话题的过去、认知档案批量校验和不同安排的改期。前 23 项中 15 项失败，另外 4 项中 2 项失败，退出 1。修正后合并 27 项通过。随即在 `memory-stages`、`memory-rebuild`、`memory-recovery`、`memory-catalog`、`memory-facts` 和 `wake-budget` 六个测试文件上运行 `node --test`，244 项通过，均退出 0。
- `profile()` 以 200 条来源为一组核对普通档案，含历史版本的条目仍按自己的 ID 单独核实。80 条普通偏好加上权限对照时，原实现执行 83 次来源范围检查，修正后该组不超过 3 次。400 条单来源合成偏好在原实现上一次约 3172 毫秒，正式修正后三次分别 205、216、193 毫秒。各轮后台负载不同，只用于观察重复查询的影响。

### 修正后重新验收

沿用本页的[环境和命令](#环境和命令)及[修正验收命令](#修正验收命令)，在专项中额外加入 `server/tests/wake-budget.test.mjs`。测试账号、私聊和文档都使用合成数据，文字模型全部模拟。先运行前置检查，通过后再进入后续各组，组间用例有重叠。

| 验证 | 观察结果 | 退出码 |
| --- | --- | --- |
| 两套 `npm ci`、Chromium 安装、服务端构建 | 均通过 | 0 |
| 修正专项、静态检查、关联回归 | 465 项、静态检查、576 项通过 | 0 |
| 897 条 OB 合成容量测试 | 1 项通过，重启后两次自动召回 930、735 毫秒 | 0 |
| `npm run test:memory` | Windows 62 项通过，2 项 Linux 条件跳过。旧标记、同文重存和待审冲突均通过 | 0 |
| `npm run test:all` | 静态检查通过，基础 18、服务端 3420、存储浏览器 9、服务端浏览器 5。合计 3452 项通过，零失败、取消和跳过。包含先前失败的唤醒事件检查 | 0 |

### 固定模型复测

同一版服务端和本地 OB，重装锁定的可选依赖，用固定的 multilingual-e5-small 量化权重按原命令连续复测三次。每次 2 项通过，退出 0。各轮使用相同的 40 个改写问题和 20 个无关问题，不合并计数。

| 轮次 | 冷建 20 条 | 原检索 | 纯语义 | 混合 | 中期 / 长期命中 | 混合中位数 / P95 | 901 条压力回退 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 1084 ms | 2/40 | 31/40 | 32/40 | 15/20、17/20 | 141 / 155 ms | 1807 ms |
| 2 | 1071 ms | 2/40 | 32/40 | 33/40 | 15/20、18/20 | 138 / 149 ms | 1804 ms |
| 3 | 1108 ms | 2/40 | 31/40 | 32/40 | 15/20、17/20 | 136 / 147 ms | 1804 ms |

每轮预留的 20 个改写样本中，原检索 0 个、纯语义和混合各 15 个命中。三种方式无关问题均为 0/20 误入，常规查询无超时。大学专业样本仍有波动。压力测试包含回退后的返回时间。不改变语义阈值、授权、预算和 1.8 秒查询时限。这些结果只反映开发机上的合成测试。

- 开启本地 E5 的 `npm run test:memory` 再次通过 62 项，2 项仅适用于 Linux，退出 0。首次在沙箱核对本机镜像版本因无法连 Docker 引擎退出 1。在获准的本机环境核对 Node 24.13.0，禁网、只读、非特权容器执行 `node --test /verify/tests/memory-stdio.mjs`，11 项全部通过，退出 0，包含上述两项进程测试。
- 当前候选只在独立开发库和合成环境完成验收。复审基线为 `508b604`，第二轮送审提交为 `3883fe4`。未推送或部署，未运行 GitHub CI、真实账号存档、真实文字服务、目标服务器压测或 Operit Android 真机互操作。新的 08 审查结论按最终提交单独交接。

## 15R4 第三轮审查后的修正

08 第三轮在 `8d43b18` 上独立运行 356 项通过，另外构造的操作中发现一个阻断、两个中等问题和一个早期版本已有的自动整理风险。以下均在同一条本地集成分支复现。定向用例组之间有重叠，断言失败退出 1，构建类型错误退出 2，表中通过项退出 0。

| 项目 | 修正前 | 修正后 |
| --- | --- | --- |
| P1 保存中断 | 人工中断任务完成、提交后返回异常和直接调度均能使旧请求重新通过。8 项中 6 项失败，旧工具实际可修改新来源。 | [写入器](../../../server/src/memory/jobs.ts)在一次业务事务内隔离旧凭证、保存新凭证、停用依赖该旧条目的阶段及完成任务。写入器提交后立即更新对应角色的版本。[服务](../../../server/src/memory/service.ts)和普通、工具回复共用此版本。失败重试、旧工具写入被拒和新来源再撤回 8 项通过，相关回归 253 项通过。 |
| P2 旧版本选错话题 | 查询面试旧地点时，“我们”也会带出体检的旧地址。计划回顾笔记也触发旧记录。直接编辑和更正关系两种方式共 19 组中 4 组失败。 | [事实检索](../../../server/src/memory/facts.ts)复用[七天分词](../../../server/src/memory/midterm-match.ts)过滤代词和普通字段，只在有明确意图的分句里选择匹配最具体的话题。修正英文词项集合的类型推断后，19 组通过。 |
| P2 分开发送的结果 | 分两条说“面试结束了”“我还在等通知”时，等待事件消失，错误完成状态也能通过。首组 47 项中 17 项失败。 | [阶段摘要](../../../server/src/memory/stages.ts)对结果核实和跨阶段更新采用同一判断。相邻用户消息可表明仍在等待。逗号接转折词时曾余 2 项失败，跳过空分句后 47 项通过。增加复数主语、中英文口语和无关等待对照，61 项中 11 项失败，修正后 61 项通过。 |
| 另查多人同类事件 | 只写“面试”的结果可能来自妹妹的面试。否认、转述或假设也可能被当成结果。合成输出、已有提醒与模型路由 30 项中 18 项失败。 | 更新[摘要指令](../../../server/src/prompts.ts)中的人物要求，按原话的主体、对象和条件核对。第一轮剩 1 项条件句失败，修正后 30 项通过，阶段、路由、语言与账单 172 项通过。 |
| 已有的同轮复述风险 | 用户撤回前一批原话，同轮角色回复仍能单独进入提取、复核和写入。18 项中 16 项失败。 | [原始来源](../../../server/src/memory/source-window.ts)按角色和轮次复核，覆盖排队前、模型处理、审核、重试和自动写入后的读取与导出。加上[用户轮次索引](../../../server/src/memory/schema.ts)。解除连接类型循环依赖后 18 项通过。其它角色、其它轮次、单独手动收藏作为对照。 |

### 修正和专项验证

- 在上述锁定环境中先构建，再用 `node --test --test-name-pattern` 分组运行 [memory-facts.test.mjs](../../../server/tests/memory-facts.test.mjs)、[memory-stages.test.mjs](../../../server/tests/memory-stages.test.mjs)、[memory-routing.test.mjs](../../../server/tests/memory-routing.test.mjs)。测试包括 `Receipt renewal invalidates`、`Historical recall needs`、`Separate activity`、`one person to another`、`echo of a restricted parent`、`cannot outlive the user statement`。
- 第一次联合运行 565 项通过，2 项失败，退出 1。自动整理把普通英文描述中的 “private” 当成拒记，另有只初始化数据库的唤醒测试缺少筛选函数。原记忆中心单项也复现 500，退出 1。两项原测试配合正反例共 28 项中 4 项失败。[自动整理的判定](../../../server/src/core/tool-selection.ts)区分普通形容词和保密要求，保留其它场景原有的严格过滤。按数据库连接初始化筛选函数，单独读取队列也可用。原断言未修改。修正后 28 项通过，再加上联合上下文和语言回归，619 项通过。
- 正式复验沿用[安装与验收](#环境和命令)及[修正验收命令](#修正验收命令)，专项增加 `wake-budget.test.mjs`、`joint-context.test.mjs`、`core-language.test.mjs`、`ob-center.test.mjs`、`memory-routing.test.mjs`。关联组增加 `joint-context.test.mjs` 和 `ob-center.test.mjs`。所有编译、合成行为测试和模型对照都在独立目录进行。

### 角色信件兼容性

- 首轮正式验收两套安装、浏览器安装、编译、649 项专项、静态检查、728 项关联、1 项容量及独立记忆均退出 0。897 条记忆重启后两次自动召回耗时 1086、931 毫秒。Windows 独立记忆 62 项通过、2 项 Linux 专用跳过。
- 首轮 `npm run test:all` 3563 项通过、3 项失败，退出 1。信件功能使用独立的最小数据库，只提供角色资料和记忆表。新增的同轮用户索引过早访问了该场景不存在的聊天表。原样运行 `node --test server/tests/role-letters.test.mjs`，2 项通过、3 项因 `no such table: main.messages` 失败。加上 [memory-recovery.test.mjs](../../../server/tests/memory-recovery.test.mjs) 和新的最小库回归，共 7 项中 4 项失败。两次均退出 1。
- 将同轮用户索引移到写入器的 `maintainEvidence` 初始化流程，信件库继续按原方式独立使用。重新编译并执行 `node --test server/tests/role-letters.test.mjs server/tests/memory-recovery.test.mjs`，7 项全部通过，退出 0。保持原断言和时限，正式专项与关联组各加入同一信件测试文件后重跑全部验收。

### 完整复验

| 验证 | 结果 | 退出码 |
| --- | --- | --- |
| 两套锁文件安装、浏览器安装、服务端构建 | 全部通过 | 0 |
| 修正专项、静态检查与关联回归 | 655 项通过，静态检查通过，734 项通过 | 0 |
| 897 条合成账号容量测试 | 1 项通过，重启后两次自动召回为 883 和 801 毫秒 | 0 |
| `npm run test:memory` | Windows 62 项通过，2 项 Linux 专用跳过 | 0 |
| `npm run test:all` | 基础 18、服务端 3535、存储浏览器 9、服务端浏览器 5，共 3567 项通过，零失败、取消和跳过。包含三个原信件用例和最小数据库回归 | 0 |

### 本地模型复验

以 `npm --prefix server/memory-runtime ci --ignore-scripts` 重新安装可选依赖，固定 multilingual-e5-small 的量化模型和 OB，连续执行三次 `node --test server/tests/memory-hybrid-local.mjs`。每次 2 项通过，安装及测试均退出 0。使用相同的 40 个改写和 20 个无关问题。

| 轮次 | 冷建 20 条 | 原检索 | 纯语义 | 混合 | 中期 / 长期命中 | 混合中位数 / P95 | 901 条压力回退 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 1228 ms | 2/40 | 31/40 | 32/40 | 15/20、17/20 | 139 / 148 ms | 1813 ms |
| 2 | 1095 ms | 2/40 | 32/40 | 33/40 | 15/20、18/20 | 139 / 151 ms | 1810 ms |
| 3 | 1032 ms | 2/40 | 31/40 | 32/40 | 15/20、17/20 | 137 / 153 ms | 1814 ms |

每轮 20 个预留改写样本中，原检索命中 0 个，纯语义和混合均命中 15 个。每轮三种方式的无关样本均为 0/20 误入，常规查询无超时。混合仍漏掉 7 至 8 个改写，不能直接推算日常对话中的命中率。压力测试保留 1.8 秒期限，表中包含降级后的返回耗时。

- 开启本地 E5 后运行 `npm run test:memory`，62 项通过、2 项 Linux 专用跳过，退出 0。核对本地镜像 Node 24.13.0 后，使用禁网、只读挂载的非特权容器执行 `node --test /verify/tests/memory-stdio.mjs`，11 项通过，零跳过，退出 0。包含前述 2 项进程用例。
- 第四轮以 `508b604` 为集成基线，前次送审提交 `8d43b18`。本地复验没有推送、发布或使用真实用户数据、在线文字服务。GitHub CI、部署主机资源、Operit Android 真机互操作均未验证。08 对本轮的结论与送审提交另存于独立交接记录。

## 15R5 与 #37 合并后的验证

15R4 通过后保留本地提交 `981b5e2`，核对 GitHub 发现 [#37](https://github.com/nnellir03-create/snow-phone/pull/37) 已将主线更新至 `51a2a522167edc9ff0ebf95c95dd202f64f28017`。前两次取回主线时分别遇到连接超时和重置，退出 1。独立库以 `git fetch --no-tags --depth=16 origin main` 取回对应提交，退出 0。以此为第一父提交建立 `review/memory-15-51a2a52`，第二父提交为 `981b5e2`，仅在本地验证。原有工作区和运行版本未切换。

- 共同基线 `508b604`。主线变更 14 个文件，记忆变更 50 个文件。两侧均涉及 `server/src/core/account-page.ts` 和 `小手机.html`。合并无冲突。先以 `git merge-tree --write-tree` 预检，再以 `git merge --no-commit --no-ff` 组装。核对树、双向文件清单、独有文件对象和重叠文件的逐行增删内容，一致。重叠文件的上游增删行数为 4、249，记忆侧为 18、652。最终补记本页和当前状态。
- 使用 15R4 全部复验命令，并在独立记忆套件后、全量验收前加跑 `node --test --test-concurrency=1 server/tests/account-browser.test.mjs server/tests/phone-interactions.test.mjs server/tests/private-wallet-transfer.test.mjs server/tests/business-cutover.test.mjs`。

| 集成复验 | 记录 | 退出码 |
| --- | --- | --- |
| 主项目及服务端依赖、锁定浏览器、编译、静态检查 | 全部通过 | 0 |
| 记忆专项与关联 | 分别 655、734 项通过 | 0 |
| 897 条合成记忆重启 | 1 项通过，自动召回 871、797 毫秒 | 0 |
| Windows 独立记忆 | 62 项通过，2 项 Linux 专用条件跳过 | 0 |
| 上游相关四个文件串行复验 | 64 项通过，零跳过 | 0 |
| `npm run test:all` | 基础 18、服务端 3542、存储浏览器 9、服务端浏览器 5，共 3574 项通过，零失败、取消、跳过 | 0 |

- 重装锁定的可选依赖，用相同的固定本地 E5 和 OB 连续三次复测，每次 2 项通过。40 个合成改写，原检索均命中 2 个，纯语义依次为 31、32、31，混合为 32、33、32。混合中期均为 15/20，长期分别为 17/20、18/20、17/20。每轮混合命中 15/20 个预留改写，20 个无关问题均无误入。混合 P95 为 153、147、150 毫秒。901 条压力回退耗时为 1815、1806、1802 毫秒。常规组无超时。
- 开启本地 E5 的独立记忆套件 62 项通过，2 项 Linux 专用跳过。在本机禁网、只读挂载、非特权的 Node 24.13.0 容器中运行 `node --test /verify/tests/memory-stdio.mjs`，11 项全部通过，含两项平台用例。上述各命令退出 0。
- 此版本仅保存在独立开发目录和审查副本，08 最终结论按提交另存交接记录。未推送、未部署、未运行 GitHub CI 或使用真实用户数据、在线文字模型及 Operit Android 真机。

## 15R6 第四轮审查后的修正

08 在固定候选 `857bb7a` 独立运行 502 项，退出 0。第三轮的四组原始反例关闭。扩大验证后发现 2 项 P1 和 3 组 P2，结论为 HOLD。以下均为 Windows 开发机的临时合成库、模拟文字模型和独立浏览器环境。沿用本页锁定版本。按次列出通过和失败数，不合并重复测试。

### 保密与用户编辑

- P1，中文不外传请求和英文长宾语、时间限定。在编译后的候选上用 `node --input-type=module -e` 和 [memoryFixture](../../../server/tests/memory-15-fixture.mjs) 探查。自动整理组 2 通过、3 失败，失败时 2 条进入队列，模拟已有凭证后召回、导出各 1 条。另测聊天直接写入，1 通过、3 失败，中文保密、英文限制分享也可直接写入。两组均退出 1。
- P1，通过实际 `saveMessages` 将拒绝记录的消息改成其他正文，原有角色复述随后可进入队列。表情、收藏、未变正文、事务回滚作为对照。先执行 `node --test server/tests/memory-privacy.test.mjs`，27 通过、51 失败，退出 1。
- [保密判断](../../../server/src/core/tool-selection.ts)按分句判断拒绝转述，区分英文形容词和保密请求。[任务](../../../server/src/memory/jobs.ts)与[聊天工具](../../../server/src/memory/role-tools.ts)在提供、建议、直接保存、后台任务及查验历史凭证时适用同一组限制。保留授权的遗忘、只读查询、独立手动保存和原文。受限来源不再允许生成新的更正动作。
- [标记](../../../server/src/memory/schema.ts)在[业务库初始化](../../../server/src/business/profile-repository.ts)随即生效。按角色和已有回复记录 ID，不存旧正文。编辑正文标记同轮旧回复，原样重生不解除。复用 ID 重生且新尝试和正文都改变时允许重新核对。事务回滚一起恢复。[证据窗口](../../../server/src/memory/source-window.ts)和[七天检索](../../../server/src/memory/midterm.ts)排除旧复述。清空、日志回放与只读信件库另测。对升级前已发生且没有标记的旧编辑无法追溯原文。
- 每次修正前后使用 `npm --prefix server run build` 编译。首组措辞 62 通过，随后 78 通过，合并原有关联组 610 通过，均退出 0。扩大中英文表述后，探查 6 通过、8 失败，加入恢复和正式回归后 86 通过、18 失败，两次退出 1。改正“特别”和普通课程的误判及漏识别，104 通过，退出 0。再加代词、缩写和“先别往外说”等，104 通过、10 失败，退出 1。修正后 [114 个保密与编辑案例](../../../server/tests/memory-privacy.test.mjs)随 646 项关联回归通过，退出 0。

### 旧版本与事件

- P2，[旧版选择](../../../server/src/memory/facts.ts)先识别查询，再按并列对象拆分时间范围。单一共用地址和各说各的地址分别处理。[事实测试](../../../server/tests/memory-facts.test.mjs)按 `--test-name-pattern="Only the topic requesting"` 跑两条更正路径。首组 18 通过、30 失败，退出 1。修正后 48 通过，退出 0。追加“面试之前的准备”、共享修饰和英文对照，48 通过、18 失败，退出 1。修正后 66 项随事实、保密和恢复组 293 项通过，退出 0。
- P2，[阶段摘要](../../../server/src/memory/stages.ts)核对下一条合格用户陈述，跳过角色插话和受限内容。消息数或输入字节截断时只在本地排除错误结论。单条后续消息不增加请求内容、游标、可引用来源或调用次数。迟到的澄清只可恢复有依据且此前已生效的未决事件。未经展示的草稿不会转正。上一份结果改变后拒绝基于它生成的在途摘要。
- P2，事件主体沿用同一句中的话题转移线索。后续第一人称和新句子重新确定主体。假设条件在同句内保留，区分“我的面试还没出结果。至于妹妹，面试通过了”和直接确认自己的结果。
- [事件测试](../../../server/tests/memory-stages.test.mjs)用 `--test-name-pattern="Decision evidence|Decision verification|scoped speaker"` 先得 27 通过、60 失败，退出 1。发现字节边界的填充超出单条来源上限，改用 13600 和 1110 字节的合成正文，3 项均按预期失败，退出 1。实现后 87 项和关联组 590 项通过，退出 0。
- 追加 `--test-name-pattern="Late outcome|unseen event"`，6 通过、4 失败，退出 1。一项请求正文与消息本身不匹配，修正合成输入后 7 通过、3 失败，退出 1。修正只有角色回复的批次、生成中澄清和未展示的草稿，10 项及阶段、保密、恢复、重整、事实、中期关联组 600 项通过，退出 0。

### 验收命令

沿用 15R4 和 15R5 的安装、编译、静态检查、容量、独立记忆、四组页面、全量和可选模型命令。专项显式加入 `server/tests/memory-privacy.test.mjs`，关联组的 `memory-*.test.mjs` 也会选中该文件。后台不使用线上数据或真实文字模型。

| 本轮验证 | 记录 | 退出码 |
| --- | --- | --- |
| 两套依赖、浏览器安装、服务端编译、静态检查 | 全部通过 | 0 |
| 专项和关联回归 | 932、1011 通过，零跳过 | 0 |
| 897 条合成记忆重启 | 1 项通过。首次页面 7069 毫秒，两次自动召回分别为 977、849 毫秒 | 0 |
| Windows 独立记忆 | 62 项通过，2 项 Linux 专用跳过 | 0 |
| 上游页面四组串行 | 64 项通过，零跳过 | 0 |
| 首次 `npm run test:all` | 18、3819、9、5 共 3851 通过，零失败、取消和跳过。B1 浏览器收尾有人为干预，单独复验如下 | 0 |

B1 用例限时 15 秒，但在该用例所在子进程等待超过三分钟时，其他四个浏览器测试子进程已经退出。核对本轮父子进程、启动时间和临时路径后，仅关闭本次 B1 启动的无头 Chromium 根进程。随即记录 B1 通过，耗时 216498 毫秒，隔离根目录由原脚本清理。没有修改浏览器用例、断言、超时、主项目配置或其他窗口进程。收尾停留的具体原因未确定。

- `node --test server/tests/b1-browser.mjs` 单项通过，约 518 毫秒，退出 0。随后执行 `node --test --test-concurrency=1 server/tests/b1-browser.mjs server/tests/b2-browser.mjs server/tests/core-browser.mjs server/tests/voice-browser.mjs server/tests/image-browser.mjs`，5 项通过。其中 B1 约 486 毫秒，均自然退出，退出 0。

### 停止复审与待定事项

2026-12-24 香港时间 19:53 依用户指示停止重复审查。08 的第四轮结论 HOLD 只针对 `857bb7a`。后续 15R6 修正在本地保留，没有送第五轮、推送或部署。采用停止前已完成的 932 项专项验证，退出 0，零失败、取消和跳过。上述已通过项目不重跑。第二次 `npm run test:all` 在服务端测试中主动中止，进程退出 1，未完成，不计入通过或产品失败。没有再启动 E5 或 Linux 验收。

| 分类 | 第四轮证据及本地处置 | 仍待决定 |
| --- | --- | --- |
| 实际功能阻塞 | 第四轮未列新的独立运行阻塞。并列查询旧地址、分批等待结果、多人及假设句三组 P2 在停止前已修正。66 个版本对照和 97 个阶段对照已纳入专项。 | 暂无仍可复现的功能阻塞。维持现状，出现新反例再单独定界。 |
| 安全或数据风险 | 两个 P1 是原候选的放行阻塞。明确拒绝外传时仍有两条消息入队，召回和导出各一条。编辑拒记原话后原回复也可从排除变为可提取。当前修正统一保密判断并标记失效回复，114 项保密及编辑用例通过。 | 新标记不能补足升级前缺失的原始证据。未发现真实账号受影响的证据，未读取或更改用户存档。旧档处置和是否接受本地结果由用户决定。 |
| 普通优化与验收环境 | B1 退出停留原因未定，单项和串行通过。上一候选 E5 三轮在 40 个合成改写中漏 7 至 8 个，20 个无关问题无误入。 | 可另行决定是否排查测试进程收尾或优化召回。均未自动立项。 |

待用户决定。保留证据和开发目录，不以本地修正代替 08 放行。

### 第四轮隐私阻塞定向复核

2026-12-24，08 以 `857bb7a8b808` 为基底，在独立临时目录还原保留的 15R6 修正版。修正包 SHA-256 一致，16 个文件与开发目录逐一匹配。复核后仅更新本记录和 `STATUS.md`。

使用 Node 24.13.0、npm 11.20.0、隔离合成数据库和模拟提取器。初次离线安装缺少缓存，改用已有本机 npm 缓存后，锁定依赖安装、编译、`memory-privacy.test.mjs`（114/114）及独立对照（20/20）均成功，退出码均为 0。

- P1-1 通过。9 组中英文保密表达均未进入自动整理、召回或导出，另有 2 组普通描述未被误拦。
- P1-2 通过。9 组消息接口对照确认，编辑原话后旧复述持续隔离，原样重新生成也保持隔离。表情、收藏、同文编辑行为符合预期，真正的新回复可独立核验。

本次仅针对两条 P1，未重跑 P2 或全量验收，未发起第五轮整体审查，结论不含发布批准。修正沿用 `51a2a52` 集成基线。复核期间远端已到 `59eaadd`，本次没有合入新的上游差异。

**旧档保持原样。** 新标记自启用修正版后记录。对于原文已经被编辑且缺失编辑前版本证据的旧档，无法恢复原拒记意图，也无法据此判定哪些旧复述曾被拒记。未读取真实用户档案，不自动扫描、补标、回填、删除或批量重整。

以下各为独立后续任务，均未启动。

- 调查 B1 浏览器测试退出偶发停留。
- 评估本地 E5 在同义改写上的漏召回。
- 在目标主机评估向量模型的 CPU、内存和并发开销。
- 使用合成数据验证与 Operit Android 真机的文件互操作。

### 与私聊工具纠错集成

独立分支 `integrate/memory-15r6` 基于 [#38](https://github.com/nnellir03-create/snow-phone/pull/38) 合并后的 `59eaadd`，合入修正版 `5e53756`。双方共同修改了 `docs/API.md`、`server/src/core/private-chat.ts`、`server/src/prompts.ts` 和 `小手机.html`。Git 自动合并，无文本冲突。补充本记录及当前状态前，分别从两个父提交核对合并差异，两组补丁标识均与从共同基线 `51a2a52` 计算的对应变更一致。

Windows 使用 Node 24.13.0、npm 11.20.0、锁定的 Chromium、隔离临时目录、合成数据和模拟模型。以下命令退出码均为 0。

- `npm ci --offline` 和 `npm --prefix server ci --offline` 按锁文件安装，`npm --prefix server run build` 编译通过。
- `node --test server/tests/combined-reply.test.mjs server/tests/tool-turns.test.mjs server/tests/round-trace.test.mjs server/tests/midterm-private-chat.test.mjs` 通过 88 项，覆盖私聊参数纠错、诊断、回复及中期记忆续轮。
- `node --test --test-name-pattern='^(chat composer persists a batch|Phone model choices route extraction)' server/tests/memory-live.mjs` 通过 2 项，覆盖流式私聊读回和记忆模型选择。

本地仅验证交叉影响，未重跑全量或发起复审。远端结果以 PR 的 CI 为准。沿用旧档保留决定，未访问真实存档。向量召回优化和测试环境问题留给独立任务。
