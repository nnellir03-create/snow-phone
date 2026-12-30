# 记忆中心账号版接入记录

开发基线为 `83e8b71`，与已发布的 `5d9b8e7` 同树。独立工作树分支为 `dev/memory-connect-4822`。未修改线上服务、真实账号、存档或站点数据。

[使用说明](MEMORY.md) · [接口](API.md)

| 功能 | 本轮处理与核验 |
| --- | --- |
| 角色权限 | 读取、自动整理、召回和主动写入保存在角色设置内。合成账号验证切角色和重新进入后的值，检查全局记录未改变。 |
| 记忆库 | 按最近更新时间倒序，箭头切换正倒序。筛选保留主题、目录和来源，普通搜索仍匹配标签。图谱沿用筛选结果。手写表单保留内容分类。 |
| 合并 | 手动合并与撤销各使用一次数据库事务。限制同空间手写记忆，拒绝锁定、受证据约束、已合并或过期条目。自动整理沿用独立多目标审核，展示可用版本与关联。 |
| 参考资料 | 档案负责管理。通过同名图谱节点和“灯塔”搜索分别核对编号与版本，引用页可以查找、重新定位，没有改版和编辑分块按钮。 |
| 版本冲突 | 标注、关系、修改手写条目、批量标签和移动携带预期版本。冲突页只读保留输入，复制后重新载入。旧客户端的可选参数仍兼容。 |
| 导入撤销 | 本版批准的批次保存条目状态。批准后修改标签、目录、新建关系分别验证整批拒绝。旧批次没有新增校验信息，沿用旧版检查。 |
| 原文与阶段摘要 | 阶段依据按角色、阶段和有效消息校验。详情页检查本地消息对象、修订、权限和原文变化，打开后的服务端复核间隔约 3 秒。断网或无法复核时收起内容。 |
| 索引 | 支持独立服务与复用配置，按当前指纹和历史留存分别统计已存向量。见下方本轮验证。 |

## 前一批接口验证

在临时 Docker 容器中使用 Node 24.13.0、npm 11.20.0、Playwright 1.58.2、Chromium headless shell 1208。新建浏览器上下文，使用本地网关和合成账号。两份锁文件安装、构建、定向 ESLint 和最终回归均退出 0。前期测试暴露了旧版本保存、未提供摘要依据、冲突提示、资料请求兼容和提案原文混入版本信息的问题。修复后最终 1047 项通过，0 失败，0 跳过。中文截图另跑 1 项通过，不计入回归总数。

```sh
npm ci
npm --prefix server ci
npm --prefix server run build
./node_modules/.bin/eslint frontend/memory-catalog.js frontend/memory-settings.js frontend/memory-preview.js server/tests/account-memory-connect.test.mjs server/tests/account-memory-bound.test.mjs server/tests/memory-exchange.test.mjs server/tests/memory-browse.test.mjs
node --test --test-concurrency=3 server/tests/account-memory-*.test.mjs server/tests/account-explicit-memory.test.mjs server/tests/memory-management.test.mjs server/tests/memory-account-recall.test.mjs server/tests/memory-browse.test.mjs server/tests/memory-catalog.test.mjs server/tests/memory-exchange.test.mjs server/tests/memory-facts.test.mjs server/tests/memory-hybrid.test.mjs server/tests/memory-space-hybrid.test.mjs server/tests/memory-space-evidence.test.mjs server/tests/memory-space-queue.test.mjs server/tests/memory-space-runtime.test.mjs server/tests/memory-spaces.test.mjs server/tests/memory-shared-graph.test.mjs server/tests/memory-stages.test.mjs server/tests/memory-settings-limits.test.mjs
```

## 磨砂界面接入

以审查稿 source-guard/memory.html（SHA-256 前缀 130B7C23857F）为样式和页面结构依据，复用账号认证、作用域及请求层。初次测试发现首页仍显示底栏。调整后首页保留返回私聊的按钮，进入记忆库后显示三项底栏。空间管理在头像区，批量选择在记忆库，参考资料管理只在档案。截图以合成账号走私聊入口生成，记录 17 个页面，其中五个主页面另有定稿对照。截图不覆盖所有数据分支。

沿用上述 Docker 版本，TMPDIR=/tmp。构建与上述 ESLint 命令（另含 account-memory-glass.test.mjs 和 account-memory-ui.test.mjs）均退出 0。三个账号界面文件使用 node --test --test-concurrency=2，7 项通过。上述定向回归使用 MEMORY_SHOTS=1，初跑 1047/1048，退出 1。memory-spaces.test.mjs 在 Chromium 新建页面阶段中断，未进入业务断言。node --test server/tests/memory-spaces.test.mjs 单独复跑 19/19，退出 0。同一组文件改用 --test-concurrency=2 后 1048/1048 通过，退出 0，未跳过用例。

## 本轮 Embedding 接入与验证

账号版沿用磨砂审查稿，复用事实提取与空间独立配置均通过现有出站策略。仅在显式保存独立配置时创建对应的 SQLite 连接表，按账号库和空间标识存放地址与配置 ID。设备密钥不写入该表、空间策略、错误详情或模型列表。拉取模型仅发送列表请求。维度按照服务商实际输出填写，生成时校验维度、有限值及归一化结果。

参考 [Operit 的维度统计](https://github.com/AAswordman/Operit/blob/5311d673a40ab013bec183b727b4ce69e79427b3/app/src/main/java/com/ai/assistance/operit/data/repository/MemoryRepository.kt#L1826-L1849)，核对了本地副本和 [LocalIndex](../server/src/memory/hybrid.ts)。本项目的 [memory_vectors](../server/src/memory/schema.ts) 主键为实体和分块序号。按权限筛选后检查实际 Float32 数据，按服务、模型、维度、内容与版本生成的指纹区分当前和历史。指纹不提供原模型名称，已覆盖、已删除、损坏及无权读取的数据不计入。统计不发起向量请求。

[服务与存储回归](../server/tests/memory-embedding.test.mjs)覆盖两空间切换、撤销批准、权限、损坏数据和实测长度。[账号浏览器回归](../server/tests/account-memory-embedding.test.mjs)使用全新上下文、临时账号和进程内供应商，验证两套不同的合成密钥、模型去重与过滤、拒绝回环 HTTP、上游认证失败、保存后重新拉取、重建和停用。截图中一条记忆和两段参考资料来自界面实际录入，重建后 3/3，停用后转入历史留存。

Docker 使用 Node 24.13.0、npm 11.20.0、Playwright 1.58.2 和 Chromium headless shell 1208，TMPDIR=/tmp。两份锁文件安装、浏览器安装、最终构建和 ESLint 均退出 0。最初两项后端测试因缺少独立保存方法和历史字段失败，浏览器因无服务来源选择器失败，均退出 1。首次构建遇到 TS7022，显式标注存储返回类型后通过。设备路由组曾 49/51，两个用例发现额外凭据。空间用例曾 1/2，确认共用地址会互相覆盖。改为按当前空间及有效绑定匹配独立凭据后，以下最终定向回归 219/219，退出 0，失败、取消和跳过均为 0。未与上一批计数相加。

```sh
npm ci
npm --prefix server ci
npx playwright install --with-deps --only-shell chromium
npm --prefix server run build
./node_modules/.bin/eslint frontend/memory-catalog.js frontend/memory-preview.js frontend/memory-settings.js server/tests/*memory-embedding.test.mjs
MEMORY_SHOTS=1 node --test --test-concurrency=2 server/tests/*memory-embedding.test.mjs server/tests/account-memory-glass.test.mjs server/tests/memory-spaces.test.mjs server/tests/memory-space-hybrid.test.mjs server/tests/memory-entity-analysis.test.mjs server/tests/memory-routing.test.mjs server/tests/memory-unified.test.mjs server/tests/web-settings-start.test.mjs server/tests/accounts.test.mjs server/tests/account-runtime-log.test.mjs server/tests/b2.test.mjs server/tests/memory-hybrid.test.mjs server/tests/memory-settings-limits.test.mjs server/tests/account-memory-ui.test.mjs server/tests/account-memory-bound.test.mjs server/tests/account-memory-connect.test.mjs
```

未调用真实外部服务，未使用真实账号或站点数据，未提交、发布或迁移。未运行全量本地套件或 GitHub CI，合并前仍须按项目规则通过 PR 检查。


## 账号版定稿复核

以只读定稿 SHA-256 `130B7C23857F8683032108A93DDA1F8C3A0039DF78A21A42D90C631B55560793` 为准。编辑前留存索引、差异和未跟踪文件，在独立目录恢复后逐一比对 31 个文件。前面各节为较早批次的验证记录。

- 11 组问题覆盖原话重复保存与撤回、筛选、目录、工具授权、历史重整、最近读取、列表批量、归档、加号、写入审批和阶段摘要。只防止新增重复，不合并用户已有数据。读取回执按当前权限解析，缺少当时的诊断时明确说明。
- 26 组差异按定稿调整空间、设置、向量、试算、目录、关系、标注、整理、档案与私聊入口。复核另 10 组相近页面。四项行为只作用于当前私聊角色，资料管理仅在档案。按账号能力和真实内容显示，不复制样稿中的角色、数据或诊断。
- 多目标提案用本地提取器生成两条候选，再经实际引用提议合并。核对版本和两份依据，批准后用新上下文读到一条结果。手动合并另测撤销。
- 本地交付的 memory-restoration.html 以原验收分类列出 48 项状态、差异及未覆盖范围。48 张定稿截图与 109 个账号版截图位置均经 Chromium 解码，390 像素宽度切换复核通过。截图供人工比较，未做逐像素一致性断言。

### 验证记录

使用本轮独立 Docker 容器，TMPDIR=/tmp，Node 24.13.0、npm 11.20.0、Playwright 1.58.2、Chromium headless shell 1208。仅使用合成账号、全新浏览器上下文和本地服务。因权限、写入事务、历史数据与密钥处理涉及多个模块，扩展定向回归。以下安装、最终构建、静态检查、复现和回归命令均退出 0。最终回归通过 1,242 项，失败、取消、跳过均为 0，未叠加前轮数量。

```sh
npm ci
npm --prefix server ci
npx playwright install --with-deps --only-shell chromium
npm --prefix server run build
./node_modules/.bin/eslint frontend/memory-preview.js frontend/memory-catalog.js frontend/memory-settings.js frontend/memory-account.js frontend/memory-network.js server/tests/account-memory-restoration.test.mjs server/tests/account-memory-ui.test.mjs server/tests/account-memory-bound.test.mjs server/tests/account-memory-embedding.test.mjs server/tests/account-memory-glass.test.mjs server/tests/memory-browse.test.mjs
node --test --test-name-pattern="space link reversal|Account panel pages" server/tests/account-memory-restoration.test.mjs server/tests/memory-browse.test.mjs
node --test --test-name-pattern="Replacing an import file" server/tests/memory-browse.test.mjs
MEMORY_SHOTS=1 node --test --test-concurrency=2 server/tests/*memory-embedding.test.mjs server/tests/account-memory-glass.test.mjs server/tests/memory-spaces.test.mjs server/tests/memory-space-hybrid.test.mjs server/tests/memory-entity-analysis.test.mjs server/tests/memory-routing.test.mjs server/tests/memory-unified.test.mjs server/tests/web-settings-start.test.mjs server/tests/accounts.test.mjs server/tests/account-runtime-log.test.mjs server/tests/b2.test.mjs server/tests/memory-hybrid.test.mjs server/tests/memory-settings-limits.test.mjs server/tests/account-memory-ui.test.mjs server/tests/account-memory-bound.test.mjs server/tests/account-memory-connect.test.mjs server/tests/account-memory-restoration.test.mjs server/tests/memory-account-recall.test.mjs server/tests/memory-browse.test.mjs server/tests/memory-completion.test.mjs server/tests/memory-exchange.test.mjs server/tests/memory-facts.test.mjs server/tests/memory-management.test.mjs server/tests/memory-privacy.test.mjs server/tests/memory-shared-graph.test.mjs server/tests/memory-space-evidence.test.mjs server/tests/memory-stages.test.mjs server/tests/account-memory-read.test.mjs server/tests/account-memory-consent.test.mjs server/tests/account-explicit-memory.test.mjs
```

首次浏览器运行缺依赖，安装后重跑。中间构建曾报 TS2339，修正类型收窄后通过。重复保存及主题筛选最初两项均失败，界面测试先发现缺少加号菜单，随后 13/14 暴露重置控件重复。关系反向及审批两项、工具读取及历史标识两项也各自先失败再通过。扩展回归初次 200/205，修正折叠状态、策略选择与合并列表后 205/205。更换导入文件初测仍有两个旧预览节点，修复后 1/1。上述断言失败退出 1，修复后各组退出 0。

另在容器项目根目录对交付脚本依次运行 `RUN=<脚本名> node <脚本名>.mjs`，各退出 0。脚本为 pages、autoPair、queue、review、inbox、actual、receipt2、duplicate、writes、graph、extras、liveReceipt、supplement、linked。checks.json 记录 102 个场景，含重复准备步骤。对照页检查 `node check-report.cjs` 退出 0。

尚未实测真实供应商、完整真实模型聊天、长期自动更新、定时关心触发、真机双指及跨设备同步。合成轮次已核对气泡关联和无记录状态。历史统计仅能覆盖仍存的向量。未运行全量本地套件或 GitHub CI，未提交、发布或迁移，合并前仍需通过最新 PR 的必需检查。


## 独立复查后的定向修订

在相同工作树重新保存索引、暂存与未暂存补丁、未跟踪文件和文件快照。独立目录恢复的 34 个文件及索引哈希均一致。只读定稿哈希与上节相同。

- 图谱按实际可读节点限定管理关系的计数、列表和创建端点。只在该范围展示两端都可见的关联，详情页仍按单条授权范围显示。内置类型翻译为当前界面语言，编辑时保留原始类型值。
- 批量操作按选择数禁用，普通列表保留加号。移动和替换标签使用弹层，保留版本校验。归档列表恢复条目间距，空选不可恢复。
- 工具面板使用后端会话计数和检索预算。待审工具写入显示当前角色、刷新和空态。最近一次读取使用回执时间和获准的统计，未新增查询或正文日志。
- 逐项核对目录和标签、偏好、试算、资料原文、档案开关和历史进度。多会话历史重整在预览、启动和继续时检查实际文字模型配置及上游授权。预览不调用模型。未配置时禁用执行并说明原因。

本轮在临时 Docker 容器中使用 Node 24.13.0、npm 11.20.0、Playwright 1.58.2、Chromium headless shell 1208 和 TMPDIR=/tmp。两份锁文件安装、浏览器安装、构建、定向 ESLint 与最终测试均退出 0。涉及检索授权、会话预算和历史执行，按相关模块扩展验证。最终定向回归通过 436 项，失败、跳过及取消均为 0。以下命令在项目根执行。

```bash
npm ci --no-audit --no-fund
npm --prefix server ci --no-audit --no-fund
npx playwright install --with-deps --only-shell chromium
npm --prefix server run build
./node_modules/.bin/eslint frontend/memory-{preview,account,settings,catalog,network}.js server/tests/{account-memory-restoration,memory-browse,memory-completion}.test.mjs
node --test --test-concurrency=2 --test-name-pattern="Account stale proposals|selected history separates|account graph link|reviewed menu|account tool usage" server/tests/account-memory-restoration.test.mjs server/tests/memory-browse.test.mjs server/tests/memory-completion.test.mjs
node --test --test-concurrency=2 server/tests/account-memory-restoration.test.mjs server/tests/memory-browse.test.mjs server/tests/memory-completion.test.mjs server/tests/account-memory-glass.test.mjs server/tests/account-memory-ui.test.mjs server/tests/account-memory-bound.test.mjs server/tests/account-memory-connect.test.mjs server/tests/account-memory-embedding.test.mjs server/tests/memory-routing.test.mjs server/tests/memory-space-hybrid.test.mjs server/tests/memory-space-evidence.test.mjs server/tests/memory-privacy.test.mjs server/tests/memory-shared-graph.test.mjs server/tests/memory-account-recall.test.mjs
```

复现记录如下。

- 原独立脚本 `RUN=scope node scope.mjs` 首次退出 0，但逐条断言仅 2/4 通过。筛选后混入另一端，空选移动可点。两个新增浏览器用例首次退出 1，0/2 通过，复现空选移动和单选合并可点。
- 额度及可用性断言首次均读到缺失字段，退出 1。补接口后，无配置实测发现默认模型回退仍可能虚报可执行，单项退出 1。修正历史任务的配置快照检查后，五项重点测试均通过。
- 中间测试夹具曾缺少可用的原生消息，定位器曾匹配后台节点、多条复选框或在列表加载前计数。改用合成原生消息，限定可见弹层并等待列表加载。没有放宽断言或超时。


最后一轮在容器项目根执行 `RUN=<脚本名> node <脚本名>.mjs`，16 个脚本退出码均为 0。复跑上节 14 个脚本的 102 个场景，另有原独立脚本 scope 的 4 项和 extraScope 的 7 项，共 113/113 通过，含重复准备步骤。scope 与验收原件哈希一致。review 在内存库配置已批准的合成模型并使用本地提取器，queue 使用无配置账号额外核对执行禁用。未改动验收原件和原报告。

新对照页 memory-reviewed.html 前 12 项对应本次反馈，其余项目复用前轮说明并更新实拍。运行 `node check-report.cjs` 退出 0，检查 48 个定稿图、122 个实拍位置和 390 像素宽度下的页面切换。未比对逐像素一致性。未进行真实模型调用、真实账号或真机验证、全量本地回归或 GitHub CI。未提交、上线或迁移。
