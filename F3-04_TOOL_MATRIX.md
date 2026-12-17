# F3-04 应用工具能力矩阵

2026-12-17 · 基线 bcf8698 · [实施方案](F3-04_PLAN.md) · 静态审计，未运行新兼容性测试

## 口径

桌面以小手机.html 的 apps（1986–2001）和 appScreen（10945）为准，共 14 个入口。通讯、日历、情侣空间、外卖、查手机、购物、钱包、备忘录、听歌、世界书、阅读、游戏大厅、X 论坛、玩具。通讯含消息、通讯录、朋友圈和我的。查手机内的模拟应用与同名真实业务分开。日程、日记、时钟、天气、花园等按实际子功能列出。

11 个稳定名称、9 个权限。下表按 8 个单用途工具、6 个被动目标、6 个音乐动作、15 个论坛动作展开为 35 行。**全部需要在线页面，没有一个可直接脱离浏览器作为当前 Agent 工具执行。** 服务端列表示可复用的业务基础。仅 get_calendar_events 通过默认关闭的 SDK 合成试点，其余目前走原工具循环。注册表示存在定义和处理器，未逐项证明上线就绪。

- 状态「旧」表示旧工具链已实现，「试」表示另有 SDK 隔离证据。R1 普通读、R2 受限读、R3 本地写或控制、R4 高影响写或产生额外费用。严格模式 R3/R4 要逐次确认，尚无正式确认 UI。所有权限均叠加当前 Char、会话、绑定页、授权版本和 behavior4。查手机另需通过用户选择的反查范围。
- 费用列只写工具本身额外模型调用。即使写「无」，私聊主请求和结果续轮仍有用量，网络、播放或存储也可能发生。无模型费用不等于无副作用。
- 「读」均可取消等待，重读不主动改变业务状态，结果可能随时间或版本变化。「写」均可在提交前尝试取消，提交后不保证回滚。严格模式有进程内角色与 turn 防重，未知结果不自动重放。所有工具有参数、回执关联和结果 schema 校验，最后一列前的说明区分已有证据与缺口。P2 仅指 F3-03 复验证据。
- 服务端列「页面」「设备」表示依赖页面状态或播放器。「生活」「社交」已有部分隔离投影或专用路由。「应用」「书库」表示有相关业务服务，当前具体工具仍由页面处理，未认定可直接替代。H 后数字为小手机.html 行号。批次对应方案的文件包，行内“拟、须、补”均待审核。

## 现有工具逐动作矩阵

|应用|工具|状态|具体操作|读写及风险|角色权限|在线|服务端基础|额外模型费用|取消／幂等补充、结果验证及缺口|批次／H 行号|
|---|---|---|---|---|---|---|---|---|---|---|
|日历|`get_calendar_events`|旧＋试|范围查询，含首尾 ≤31 日，默认 5、最多 10 条|读 R2|`calendar.read`|是|生活|无|日期、数量、空态、截断。剔除无主及纪念日，保留周期逻辑|A／4232、4284|
|日历|`get_upcoming_events`|旧|未来 1–14 天含今天，默认 7 天，3/5 条|读 R2|`calendar.read`|是|生活|无|日期锚点、跨度、上限和空态。无可靠日期不能证明绝对范围|B1／4232、4285|
|通讯／角色日程|`get_character_schedule`|旧|当天已解锁时段的一条活动，缺失返回 unavailable|读 R1|`character.schedule.read`|是|生活|无|活动长度和状态。不返回未来片段，不补生成|B1／3491、4286|
|情侣空间／花园|`get_garden_status`|旧|读取共同植物种类、健康度、照料进度，不推进生长|读 R1|`garden.read`|是|社交|无|数值上限、saved_state 来源和空态。复核角色对|B1／4290|
|情侣空间／花园|`get_garden_tasks`|旧|按浏览器当日记录计算任务，不实际浇水|读 R1|`garden.read`|是|社交|无|目标、完成数、empty 等价于空数组。补重复任务检查|B1／6335、4297|
|备忘录|`read_notes`|旧|按标题或正文搜索，预览前两条或按索引、偏移读 80 字符|读 R2|`notes.read`|是|应用|无|数量及翻页。源为用户笔记集合，未见逐条角色过滤，需先明确共享范围|B2／4268、9073|
|购物／商城|`inspect_phone_app`|旧|app=shopping，当前角色最近最多 4 条订单状态，不返回地址和购物车|读 R2|`phone.inspect`|是|页面|无|另验 reversePeekAllows。现仅摘要或 unavailable，拟约束 app 子集并逐项校验|B2／5487–5516|
|外卖|`inspect_phone_app`|旧|app=takeout，当前角色最近最多 4 条订单状态，不代下单|读 R2|`phone.inspect`|是|页面|无|另验 reversePeekAllows。现仅摘要或 unavailable，拟约束 app 子集并逐项校验|B2／5487–5516|
|世界书|`inspect_phone_app`|旧|app=worldbook，当前角色可用的启用书数量，不返回条目正文|读 R2|`phone.inspect`|是|页面|无|另验 reversePeekAllows。现仅摘要或 unavailable，拟约束 app 子集并逐项校验|B2／5487–5516|
|查手机／模拟相册|`inspect_phone_app`|旧|app=peek，角色模拟手机存档存在性、照片和帖子数，不返回图片|读 R2|`phone.inspect`|是|页面|无|另验 reversePeekAllows。现仅摘要或 unavailable，拟约束 app 子集并逐项校验|B2／5487–5516|
|游戏大厅|`inspect_phone_app`|旧|app=games，仅报告游戏未实现，不能启动游戏|读 R2|`phone.inspect`|是|页面|无|另验 reversePeekAllows。现仅摘要或 unavailable，拟约束 app 子集并逐项校验|B2／5487–5516|
|玩具|`inspect_phone_app`|旧|app=toys，仅报告需要手动连接，不能连接或操作设备|读 R2|`phone.inspect`|是|页面|无|另验 reversePeekAllows。现仅摘要或 unavailable，拟约束 app 子集并逐项校验|B2／5487–5516|
|听歌|`manage_shared_music`|旧|list，返回共听队列与歌单各前 4 首摘要|读 R1|`music.control`|是|页面|无|检查索引、条数和共听角色|B2／8532–8616|
|听歌|`manage_shared_music`|旧|create，创建尚不存在的本地共听歌单|写 R3|`music.control`|是|应用|无|已存在不可重复建，核对名称、空歌单和版本|D1／8532–8616|
|听歌|`manage_shared_music`|旧|add，按队列下标或当前曲追加，最多 50 首|写 R3|`music.control`|是|应用|无|已有同名同歌手检查。P2 验证持久曲序，仍须稳定曲目标识|D1／8532–8616|
|听歌|`manage_shared_music`|旧|replace，用队列曲目替换指定歌单位置|写 R3|`music.control`|是|应用|无|下标会漂移，须绑定原曲、目标曲、歌单版本并读回|D1／8532–8616|
|听歌|`manage_shared_music`|旧|next，下一首，可能随机播放|写 R3|`music.control`|是|设备|无模型，可能取外部音源|非幂等。播放状态及曲目不等于已听到，未知不重放|D2／8532–8616|
|听歌|`manage_shared_music`|旧|previous，上一首|写 R3|`music.control`|是|设备|无模型，可能取外部音源|非幂等。核对同一播放会话、实际位置和播放状态|D2／8532–8616|
|阅读|`leave_reading_bubble`|旧|给当前角色共读书的保存位置写一条气泡|写 R3|`book.annotate`|是|书库|无|IndexedDB 以 char-bubble + turn 去重。P2 验证锚点和答案，需绑定书与进度版本|D1／10538–10575|
|钱包|`give_user_simulated_money`|旧|仅角色向用户赠送 1–100000 分模拟金额，可附留言|写 R4|`wallet.gift`|是|应用|无|角色与 turn 生成转账 ID，核对金额、账本与聊天消息一致。不可操作真实资金|E1／12248|
|X 论坛|`use_x_forum`|旧|browse，按标签或关键词浏览|读 R1|`forum.use`|是|社交|无|过滤、排序、最多 3 条摘要|B2／9351–9485、10008|
|X 论坛|`use_x_forum`|旧|thread，读主题及回复|读 R1|`forum.use`|是|社交|无|目标存在、回复归属|B2／9351–9485、10008|
|X 论坛|`use_x_forum`|旧|view_profile，查看论坛资料及帖子摘要|读 R1|`forum.use`|是|社交|无|作者范围、资料字段|B2／9351–9485、10008|
|X 论坛|`use_x_forum`|旧|inbox，查看对本角色帖子的回复|读 R1|`forum.use`|是|社交|无|父帖须属本角色|B2／9351–9485、10008|
|X 论坛|`use_x_forum`|旧|configure_feed，设置信息流偏好|写 R3|`forum.use`|是|社交|无|数量档位与国家白名单，读回偏好|D2／9351–9485、10008|
|X 论坛|`use_x_forum`|旧|like，点赞或取消|写 R3|`forum.use`|是|社交|无|核对本人目标边及 enabled|D2／9351–9485、10008|
|X 论坛|`use_x_forum`|旧|follow，关注或取消|写 R3|`forum.use`|是|社交|无|禁止自关注，核对目标作者及关系|D2／9351–9485、10008|
|X 论坛|`use_x_forum`|旧|publish，发布文字、投票、贴图或生成图|写 R4|`forum.use`|是|社交|按条件额外 Image|P2 已验文字帖 ID，投票及图片需分开验收|E1/E2／9351–9485、10008|
|X 论坛|`use_x_forum`|旧|reply，回复指定帖子或评论|写 R4|`forum.use`|是|社交|按条件额外 Image|父帖、作者、回复 ID 和内容摘要|E1/E2／9351–9485、10008|
|X 论坛|`use_x_forum`|旧|repost，转发或撤回转发|写 R4|`forum.use`|是|社交|无|核对原帖和角色转发关系|E1／9351–9485、10008|
|X 论坛|`use_x_forum`|旧|share，分享进本角色聊天|写 R4|`forum.use`|是|社交|无|核对来源帖和唯一聊天消息，两个存档域一致|E1／9351–9485、10008|
|X 论坛|`use_x_forum`|旧|vote，投票|写 R4|`forum.use`|是|社交|无|已有投票保护，核对选项和唯一投票|E1／9351–9485、10008|
|X 论坛|`use_x_forum`|旧|profile，修改本角色论坛资料|写 R4|`forum.use`|是|社交|无|昵称、简介、唯一账号。不允许编辑其他角色|E1／9351–9485、10008|
|X 论坛|`use_x_forum`|旧|delete_own，删除本人无子回复的帖子|写 R4|`forum.use`|是|社交|无|核对作者、子回复和删除后缺失。不自动补偿|E1／9351–9485、10008|
|X 论坛|`use_x_forum`|旧|refresh，生成并保存新信息流记录|写 R4|`forum.use`|是|社交|额外 LLM|核对请求次数、提交版本和新增记录，已计费失败不重发|E2／9351–9485、10008|

## 其他现有界面、子功能和候选能力

没有独立工具的项目，其工具取消、幂等和结果验证均不适用，不能据原页面的表现认定可供 Agent 调用。表中“页”指浏览器在线，“设备”包含浏览器运行时。拟议的英文标识及权限均未注册，只作后续逐项评审候选。无拟新增项的行不改对应文件。

|应用或功能|当前状态及操作|权限边界|执行依赖|额外模型费用|取消、防重与验证|拟议能力、读写风险或保留边界|代码位置或候选修改入口|
|---|---|---|---|---|---|---|---|
|通讯／私聊、消息|主流程，非工具。角色回复、引用、媒体和头像等独立输出|会话及角色绑定，媒体另有开关|页＋会话|主 LLM。语音或图片另计|有取消与 attempt 防重，核对终态气泡。不证明业务完成|A 仅接执行结果，不增 send_message 或代发权限|private-chat.ts、conversation-routes.ts、H4692/4824|
|通讯／通讯录、我的、角色资料|页面与档案接口，非工具|仅原档案权限|页＋档案|读取无|无工具回执|保留绑定来源，不开放角色编辑或权限修改|profile-routes.ts、H4141/4424/10963|
|通讯／语音通话|原通话、录音和消息链路，非工具|独立通话与媒体授权|设备＋会话|可能 STT、LLM、TTS|无工具回执|不新增拨打、录音或后台监听|voice.ts、conversation-routes.ts、H11831|
|通讯／朋友圈、角色动态|页面发布、评论、刷新。反查预览有可见动态|现有可见性不等于工具授权|页＋社交|刷新、评论生成或图片可能额外请求|已有社交存档，未验工具防重|候选 R2 read_visible_moments，拟 moments.read，先核对可见性。不代用户发布|social-routes.ts、social-repository.ts、H5269–5305/5519|
|日历／事件编辑|已有用户事件录入，Char 仅能查询|calendar.read 不含写|页＋生活|无|已有版本化业务写，无工具回执|候选 R3 create_calendar_event，拟 calendar.create，需目标日期和稳定事件 ID。不批量编辑|life-routes.ts、life-repository.ts、H2969/3003|
|角色日程／日记|现有日程与日记生成、日记查看。无日记工具|日程授权不覆盖日记|页＋生活|读取无。重新生成会调用模型|日记按角色和日管理，无工具回执|候选 R2 read_character_diary，拟 diary.read，只读本角色已可见日期，不触发生成|life-repository.ts、H3522–3544。character-daily.ts 只读核对|
|备忘录／新增笔记|页面编辑，现有工具只读|notes.read 不含写|页＋应用|无|无角色工具写凭证|候选 R3 append_shared_note，拟 notes.append，先明确共享集合、记录 ID 和版本。不改原文|apps-repository.ts、H9073|
|桌面／便签卡片|desktop-note 与备忘录分域，卡片预览|不继承 notes.read|页＋生活|仅预览无|无工具回执|不自动暴露桌面便签或规划记录|life-import.ts、H3340|
|桌面／时钟|桌面显示及私聊单次时间采样。未见独立闹钟应用|时间感知设置|页面采样＋服务端校验|无|有采样一致性和时差校验|沿用上下文，不添加虚构闹钟、定时任务或重复时间工具|private-chat.ts 55–80、H2820/2832/3322|
|天气|按角色开关注入天气上下文，非工具|原天气与位置偏好|页＋WeatherService|无额外 LLM。可能天气网络请求|可取消等待。共享缓存不等于取消底层加载|只用合成天气，复用上下文，不取新定位、不重复查询|weather.ts 39–66、H5560/5646|
|桌面／喝水、三餐、步数|本地记录和聊天摘要，非工具|既有上下文设置，非写授权|页＋生活|摘要无。原唤醒链独立|无工具回执|保留现状，不接手环，不写打卡或触发 F2|H3012/3148–3272、life-import.ts|
|情侣空间／纪念日、邀请、收藏、成就|现有页面，花园以外未注册专用工具|garden.read 不覆盖这些记录|页＋生活／社交|邀请回复可能生成|无工具回执|候选 R2 read_relationship_date，拟 relationship.date.read，限已绑定双方。不发邀请|H6223/6799/6843/6933、life-repository.ts|
|花园／照料与记录|用户操作会改变植物、进度，另有花园生成|garden.read 不含写|页＋社交|照料关联记录需排查 LLM|无工具写回执|候选 R3 tend_shared_plant，拟 garden.care。逐次确认、当日目标与记录去重，生成副作用未拆清前暂缓|H6305/6348/6416/6493–6518、social-repository.ts|
|查手机／模拟浏览器、短视频、聊天、相册、备忘录、书架、钱包|模拟子应用。peek 只返回保存标记及照片、帖子数|phone.inspect ＋反查范围，不含内容读取|页面。部分媒体有书库服务|同步生成可能调用语言或图片模型|无独立内容工具回执|相册只验证数量。不扫描设备、不返回图片、模拟私聊或凭据，不加同步工具|H7352/7423/7482/7521/7546/7580|
|聊天图片／论坛选图／情侣图片|媒体展示、选择或关联，未见独立系统相册入口|沿用原媒体授权|设备＋书库|生图可能额外 Image|无相册工具回执|不访问系统相册、不上传新媒体|H6600/9595/9630/12317、library-routes.ts|
|听歌／音源、评论、外部账号|页面控制、评论分享及独立网络功能|music.control 不授予账号控制|设备＋原音源接口|可能联网。评论判断沿用聊天路径|播放取消不保证回滚|仅验证本地模拟音源，不登录或更改外部账号|H8473/8573、private-chat.ts|
|阅读／正文、进度、书签|共读位置上下文及书库服务，现有工具只写气泡|book.annotate 不自动授权正文|页＋书库|纯进度读取无|存在阅读版本与位置，未验独立工具|候选 R2 read_shared_reading_position，拟 book.position.read。已有上下文够用时不注册|H10538/10542、library-routes.ts|
|世界书／原文|场景选择和注入，反查只返回数量|现有绑定与场景限制|页＋应用|注入计入主请求输入|无独立正文工具回执|保留原文及选择逻辑，不开放全文搜索或编辑|H10079/10227、apps-repository.ts|
|购物／商城、外卖／交易|商品推荐、下单、订单、模拟钱包扣款。现有工具只读状态|phone.inspect 不含购买或扣款|页＋应用|推荐、商店刷新和图片可能额外请求|原业务有 operationId、版本。未验工具事务|只验状态读取。不开放结算、地址、购物车、自动购买或配送变更|H7245/7315/8963/9049、apps-routes.ts|
|钱包／余额与账本|反查预览可含余额。有工资与消费业务|wallet.gift 不授予查余额或扣款|页＋应用|读取无|原赠礼已验，其他无工具回执|不新增账本、发薪、余额查询或转出工具|H2845–2918/5519、apps-routes.ts|
|游戏大厅／玩具|前者桌面预留，后者已有手动控制页面|仅允许已有被动摘要|页面／设备|摘要无。其他流程不纳入|无动作工具回执|不新建游戏、连接或控制外部设备|H5514/9230/10945|
|设置／个性化、权限、模型和记忆|用户管理和 F1 独立链路，非普通应用工具|原配置与记忆授权|页面＋配置／记忆服务|F1 抽取可能另有调用|有独立校验，非通用写回执|保持控制面隔离，不让模型修改授权、配置、记忆或审计|H11157、b2/repository.ts、memory/service.ts|

## 文件与证据索引

路径相对仓库。共用文件按批次见 [实施方案](F3-04_PLAN.md)。所有候选工具先复核原能力能否满足，再申请独立权限、描述、参数和结果合同。不自动生成新工具。

|标记|可复核位置|约束|
|---|---|---|
|策略与桥|server/src/core/app-tool-policy.ts 16–158、browser-tool-bridge.ts、app-tool-guard.ts、app-tool-audit.ts。ai/core-client.js 100–129。H4267–4356|一处注册，服务端逐次判定。浏览器状态必须保持绑定及版本有效|
|SDK|server/src/b1/sdk-calendar.ts 8–88、tool-turns.ts、native.ts。server/src/core/private-chat.ts 230–253|现有单日历写死了工具名。不能只修改名称就启用其余工具|
|生活|server/src/business/life-routes.ts、life-repository.ts 61–80|角色视图可含无主数据，必须再次按工具合同裁剪。不开放 all 视图|
|社交|server/src/business/social-routes.ts 52–63、social-repository.ts 243 起。H4339、9351|花园、论坛的专用路径保留在途操作校验。朋友圈不能借 forum.use 授权|
|应用|server/src/business/apps-routes.ts、apps-repository.ts|通用 remaining-apps 读写是登录用户能力，不能直接传给模型|
|会话／档案|server/src/business/conversation-routes.ts、conversation-repository.ts、profile-routes.ts|消息和通话不可跨角色拼接|
|书库|server/src/business/library-routes.ts、library-repository.ts。H10538–10575|区分当前书、已保存位置和 IndexedDB，避免双写|
|其他|server/src/core/weather.ts、voice.ts、image.ts、private-chat.ts。server/src/prompts.ts|保留独立能力开关、全局配置和语言合同|
|复验证据|F3-02_IMPLEMENTATION.md、F3-03_IMPLEMENTATION.md 末节、server/tests/browser-tool-bridge.test.mjs、app-tool-guard.test.mjs、sdk-calendar.test.mjs|既有证据限定于原候选和合成环境。本轮无新增通过声明|
