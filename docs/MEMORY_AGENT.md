# 账号记忆整理 Agent

## 开启与范围

在角色记忆设置中开启读取、自动整理、角色读取和写入授权，在高级设置开启扩展检索和「自动查证与维护」，保留结构化整理。新增开关 `organizerAgent` 默认关闭。按原策略关闭直接写入或开启审核时，增量提案交给用户审核。主模型的每轮自动召回另由 `automaticRecall` 控制。打开其中一项不会替另一项授权。

[账号时钟](../server/src/core/memory-pulse.ts)不保存设备密钥。网关每分钟扫描有有效会话的账号，空间默认每 5 分钟到期。[账号页面](../server/src/core/account-page.ts)在线并持有可用的整理模型密钥且获准时，[整理队列](../server/src/memory/jobs.ts)按空间领取符合条件的候选，满足 5 条后按角色每批最多 20 条处理。只有当前空间的自动批次可以追加检索。手选消息、历史重整、阶段摘要各自保留原有授权和审核规则。整理模型无法直接向私聊发送消息，也不会继承主模型的工具会话。

## 空间档案和整理状态

在「档案 → 角色眼中的我」查看当前绑定空间的 `user.md`。自动维护档案、自动查证与维护、档案锁分别保存。仅打开档案不会启用整理，也不会补处理旧消息。开启自动维护档案后，符合条件的事实和偏好可沿用来源校验追加。开启自动查证与维护后，自动批次才可把未锁定且预算内的当前档案交给整理模型。整理时没有开启查询、角色权限不足、档案过长或本轮拒查时，不发送这份文档。手选和历史重整不附加整篇档案。共享空间的档案面向获授权的成员，来源消息仍归原角色。

- 自动追加保留原文。明确列出的事实或偏好必须有本人原话依据。模型省略引用数组时，仅对整条消息与内容相符、可辨认的第一人称偏好做补充。明确空数组不补充。重复行不重复追加。
- 自动查证可对照原档案纠正、重排或只更新档案。允许写入且关闭「写入前审核」时，新自动批次可直接保存完整 Markdown，下一批读取更新后的版本。自动保存须保留旧行顺序，新增内容逐行匹配本批用户原话，可补句号或列表标记。单句简短偏好可独立保存，复合陈述不能仅凭偏好开头直接入档，事实和事件还须有本批对应实体。开启审核、旧内容缺失或改序、无依据、敏感变更和旧草稿重放仍需确认。保存前锁定、改版、切换空间或撤回来源会阻止旧草稿覆盖当前档案。手工修改仍使用独立的版本检查。
- [计划页](../frontend/memory-catalog.js)和[整理页](../frontend/memory-preview.js)使用同一个候选阈值。5 表示已满足最低要求，每个会话一次最多处理 20 条。已达门槛又分批失败的自动任务，原有来源完整、允许重试且退避到期后，可独立在下一次排期执行。未满门槛的新消息和手选消息不随它发送。预计检查时间由服务端空间时钟提供，设备离线时不保证准点执行。新批次记录实际提供的相关旧记忆数及档案处理结果，巡查数与提供数分别计算。
- [图谱比较](../server/src/memory/space-graph.ts)除最近话题外，还在本地检查本批较早候选提到的实体名，不扩大向量请求。整理可使用本空间已创建的目录和获准参考的旧记录目录，最多 32 条路径，受消息和参考预算限制。分类也可使用当前空间的空目录。

## Operit 功能对照

对照版本为 [Operit 051facf](https://github.com/AAswordman/Operit/tree/051facf0226d2e57fbea53ee8c1d45754d57feaa)。沿用账号版已有的权限、审批和可恢复操作。

| 功能 | Operit 参考 | 本项目实现和验证 |
| --- | --- | --- |
| 调度、候选和重试 | [自动调度](https://github.com/AAswordman/Operit/blob/051facf0226d2e57fbea53ee8c1d45754d57feaa/app/src/main/java/com/ai/assistance/operit/api/chat/library/MemoryAutoSaveScheduler.kt) | [队列与共用时钟](../server/tests/memory-space-queue.test.mjs)、[账号页面领取](../server/tests/account-memory-agent-browser.test.mjs) |
| 整理、分类、更新和合并 | [记忆分析](https://github.com/AAswordman/Operit/blob/051facf0226d2e57fbea53ee8c1d45754d57feaa/app/src/main/java/com/ai/assistance/operit/api/chat/library/MemoryLibrary.kt) | [整理任务](../server/src/memory/jobs.ts)、[关系与分类测试](../server/tests/memory-shared-graph.test.mjs) |
| 空间档案 | [档案读写](https://github.com/AAswordman/Operit/blob/051facf0226d2e57fbea53ee8c1d45754d57feaa/app/src/main/java/com/ai/assistance/operit/data/preferences/MemorySpaceProfileDocumentRepository.kt) | [空间、档案和版本](../server/src/memory/spaces.ts)、[档案审核测试](../server/tests/memory-browse.test.mjs)。自动整理按写入策略保存，不迁移旧档案 |
| 搜索、图谱、资料分块、索引和交换 | [空间仓库](https://github.com/AAswordman/Operit/blob/051facf0226d2e57fbea53ee8c1d45754d57feaa/app/src/main/java/com/ai/assistance/operit/data/repository/MemoryRepository.kt) | [管理检索](../server/src/memory/space-search.ts)、[索引](../server/tests/memory-vector-batch.test.mjs)、[文档](../server/src/memory/catalog.ts)、[导入导出](../server/tests/memory-exchange.test.mjs)。沿用归档和撤销 |
| 历史重整与高级查询 | [历史窗口](https://github.com/AAswordman/Operit/blob/051facf0226d2e57fbea53ee8c1d45754d57feaa/app/src/main/java/com/ai/assistance/operit/api/chat/library/ChatMemoryRebuildManager.kt)、[查询工具](https://github.com/AAswordman/Operit/blob/051facf0226d2e57fbea53ee8c1d45754d57feaa/app/src/main/java/com/ai/assistance/operit/core/tools/defaultTool/standard/MemoryQueryToolExecutor.kt) | [分批重整](../server/tests/memory-rebuild.test.mjs)、[授权查询](../server/tests/memory-query.test.mjs)。仅按用户选择重整，不扫描旧存档 |

## 增量查证

1. 队列核对来源版本、有效回复、当前空间、设备权限和拒记范围。按现有策略构建背景和初始关联记录。自动查证时，若有背景且预算足够，`recent` 按时间顺序列出最近至多 10 条可用消息的位置，`m1` 对应首条候选，`b1` 对应首条背景。整理模型逐条核对候选，可把有证据的共同经历、情绪支持或已确认决定提炼为主要事件。背景用于理解双方互动，不能作为独立写入凭证。拒绝查库时不追加检索。开启查证后，每批沿本角色、当前空间的游标巡查最多 6 条未锁定的旧提取记录，仅将与当批主题或已命中实体有关的记录纳入比较。
2. [整理模型](../server/src/prompts.ts)可直接返回空对象结束，提交完整结构化提案，或返回 `{"lookup":"Cedar"}`。短语须从用户原文或已授权的相关摘录连续引用。模型不能指定其他角色、空间、文档、任意查询语法或记录 ID。追加查找使用[本地排序和版本校验](../server/src/memory/space-graph.ts)，返回新增条数，保留先前的引用编号。模型可根据结果决定是否再查一次。
3. 每次执行最多 3 个语言请求，共用 30 秒、20,000 字节的 JSON 数据预算和至多 2,000 个输出 token，受全局配置的更小上限约束。系统指令另计。关联摘录合计至多 15 条，受角色预算限制。输入较长时提前停止提供查找选项。每次请求单独按原计费及托管授权路径核算。新查找不调用云端向量服务。无依据、重复、跨范围或超限请求均不提交部分结果。
4. 初始关联、追加查找和写入前都按[主模型的来源规则](../server/src/memory/automatic.ts)检查旧提取记录，缺少有效写入回执或任务来源凭证时不发送正文。发送前和采纳结果前重查配置、授权代次、来源及引用版本。原文纠正仅在目标唯一、谓词一致、证据明确等既有条件下自动更新。关系、合并、敏感身份及已完成、已取消或已变化的状态进入审核。关闭检索、关闭结构化或用户拒绝查库时，仍先检查原始提案的敏感变更，批次照常记录提案与写入数。没有比较权限时禁止引用旧记录或建立连线。推断保存在独立分类，不能当作普通事实召回。不能仅凭日期经过认定约定已完成。
5. 批次复用[统一入库](../server/src/memory/catalog.ts)。同文、同标题、同分类、同标签且满足复用条件的唯一初版事实或偏好只增加独立回执。更正和合并将前版归档并递增版本。批准前再次检查原件，锁定或变更后的原件不能被旧提案覆盖。拒绝及重复操作不会重新执行已决定的批次。

## 核对增量回执

[整理记录](../server/src/memory/service.ts)按任务 ID 提供 `batch`。新批次的 `candidates`、`background` 分别是提取候选和背景消息数。旧批次没有这两项时不补算。`proposed` 是实体提案数，`links` 是关系提案数，`written` 是本批提交的实体写入数（含更新），`reused` 是同文复用数，`lookups` 是模型发起的追加查询次数，`examined` 是本批巡查的旧记录数。待审、拒绝与空提案不会记为已写入。主模型的「本轮记忆」另按实际发送的回复尝试核对。

在锁定工具链的 Docker 容器中运行 `npm --prefix server run build`，再运行 `node --test server/tests/memory-organizer-agent.test.mjs`。[合成用例](../server/tests/memory-organizer-agent.test.mjs)使用本地模拟响应，覆盖追加查证、额度、撤权、审核、并发写入、跨期更正和合并。真实供应商能否按证据正确归纳仍需另行验证。

## 没有新对话时

同一空间时钟到期时，先处理达到门槛的增量任务。不足 5 条（含零条）时，[独立检查](../server/src/memory/maintenance.ts)每次取最多 20 条尚未检查的记录版本，按角色和空间保存指纹。仅处理允许直接写入、已授权读写与查证、且未拒查的角色。没有在线设备或有效整理配置时暂停。检查不把未达门槛的消息发给模型。

两条独立手写记忆或两条有有效回执的旧提取记录的正文、分类、目录和标签一致，且没有锁定、额外结构标注、关联或隐私限制时，才会把这两条的标题、正文、版本和分类交给整理模型判断。每周期至多一对，最多 128 个输出 token，受角色字节预算和全局配置约束。未变化的已处理版本不会重复调用。预算不足的笔记会记录所需字节数，调高预算后可继续检查。检查记录和任务租约保存在账号库的 memory_maintenance 表中。开启失败重试时，暂时失败的工作等待 60 秒租约过期，累计最多 3 次。详见[跨周期及拒查测试](../server/tests/memory-independent-maintenance.test.mjs)。

合并建议出现在「记忆整理 → 待审工具写入」。批准时复核权限、空间、版本和关联，复用可撤销的手写合并。原文归档，拒绝则保留两条。两条旧提取结果只提议标记重复关系，批准后保留两个实体及各自来源。核对和批准时均重查原始凭证。无新增消息时不凭相似标题推断事实变化。新证据到达后由增量路径处理。

## 隔离演示

在安装了锁定工具链的 Linux Docker 环境中，工作目录为项目副本。按顺序执行以下命令。依赖装好后可断开容器外网。无需个人账号或外部服务密钥。

```sh
node -v
npm -v
npm ci --no-audit --no-fund
npm --prefix server ci --no-audit --no-fund
npx playwright install --with-deps chromium
npm --prefix server run build
SNOW_MEMORY_EVIDENCE=/tmp/verified46 node --test server/tests/account-memory-agent-browser.test.mjs
```

工具版本为 Node 24.13.0、npm 11.20.0、Playwright 1.58.2 和 Chromium 1208。[浏览器演示](../server/tests/account-memory-agent-browser.test.mjs)使用独立合成账号、真实 Chromium 和本地模拟供应商。模拟设备联网标志和到期时间，通过实际页面领取任务。测试先保存 5 轮私聊，再确认整理模型查证并写入，下一轮使用零历史窗口。核对 evidence.json 中的 provider 字段、回复 ID、尝试 ID 及来源，再对照 turn.png、reopened.png 与 regenerated.png。无关话题、拒查、隐私和其他角色的回执应为空。多次追加命中由增量专项测试核对，浏览器演示中的第一次查库为空。

## 每轮向量检索

自动召回把「靠向量发现新记忆」和「为已有候选排序」分开处理。仅靠向量入围仍须有足够的相似度和区分度。向量没有明确胜出项时，符合上下文的同主题经历、标题或正文与标签共同命中的记录、多词命中及完整标题匹配，可保留本地分数。正相似度参与综合排序，零相似度不抹去本地得分。单个词碰巧重叠不保证入选。详见[自动召回测试](../server/tests/account-turn-vector.test.mjs)。

每轮召回与每轮命中分开统计。已授权的普通私聊不因询问功能或订单价格而跳过，明确拒查、隐私、来源和容量限制仍有效。旧回执的 `disabled` 仅表示当轮未执行，无法据此判断当前开关。新回执区分 `skipped`、`privacy`、`no_match` 和预算等原因。

在记忆中心 → 角色行为 → 查询与写入规则中，先确认允许读取、唤起回忆、扩展记忆检索和私聊每轮召回。「每轮向量检索」默认智能，保留原来的每轮召回授权和混合检索设置。

- 关闭后，自动召回和同轮角色补查都不发送向量查询。词面、标签和已启用的关系图谱仍可用。识别到本轮明确要求只在本地查找时，同样限制向量外发。该限制不改变聊天模型的发送设置，也不修改记忆库手动搜索或后台整理权限。明确翻译、转述的成对引语或对先前指令的否认只用于判断说话人的真实意图。它们不能解除历史拒查，原文仍按原样发给聊天模型。自然语言识别可能漏掉少见说法。需要确保私聊检索不调用向量服务时，请选择关闭。
- 智能会跳过强匹配，弱匹配、无词面命中或有歧义时可补查。始终会尝试每次符合条件的查询。寒暄、隐私、拒查、拒记和预算不足等情形仍可能跳过。用户明确排除的对象不应通过图谱补回。
- 私聊自动召回沿用 [Operit 式混合评分](../server/src/memory/space-search.ts)。同分候选涉及多人、多个年份、不同星期或同类物件时，不因缺少限定词或使用疑问句就清空整组。系统按已启用的关键词、标签、语义和关联权重排序，应用相关性阈值，再按本轮条数和预算选入原文。明确指定的人物和时间条件、冲突关系、来源及权限检查仍然生效。召回的原文可能只提供背景，排名第一不代表已证实某项事实。[私聊回执测试](../server/tests/account-turn-auto.test.mjs)核对实际发送的原文和条数。
- 只有允许当前设备和提供方在该空间使用向量服务、有就绪索引且语义权重有效时，才会把本轮查询发给已配置的嵌入服务，可能计费。自动检索不重建索引、不批量上传记忆、不追加语言模型请求。未设置混合权重时，每轮召回使用语义权重 10。显式保存为零或禁用混合检索会停用自动向量查询。原管理查询的权重不变。
- 单独的「仅限」或「只限」通常按隐私要求跳过。仅对短英文物件名，在已授权的私聊中唯一命中完整原文、且原文有明确的物品放入、悬挂或固定证据时，允许本地只读匹配。不向量扩展、不开放补查或记录权限。人名、受众限制、保密声明、历史拒查或多个匹配仍拦截。
- 向量超时或服务不可用时回退本地。撤权或来源版本失效会阻止发送相关内容。每轮召回与主动查询共用条数和字节额度。整理授权独立。
- 在角色回复上打开「本轮记忆」，对照各通道命中、实际采用、向量查询或跳过原因及耗时。同一条可能被多路命中。只有实际发给聊天模型、仍可复核的记忆才显示正文。回执按回复和尝试关联，旧回执缺失的统计不会补算。

Docker 构建后用以下命令复验。第一条用 Chromium 对照请求与回执，第二条为模拟向量链路，第三条使用测试环境另备的离线 E5 编码器和预计算库向量。后者只在隔离测试环境使用，产品不携带模型。固定集含千条合成记忆，聊天模型为本地替身，耗时不含真实网络。详见[评测脚本](../server/tests/memory-vector-blind.mjs)。

```sh
SNOW_VECTOR_EVIDENCE=/tmp/vector-final node --test server/tests/account-vector-receipt.test.mjs
node server/tests/memory-vector-blind.mjs
BLIND_E5_ROOT=/tmp/semantic-parent BLIND_VECTORS=/tmp/blind46/e5.json node server/tests/memory-vector-blind.mjs
```
