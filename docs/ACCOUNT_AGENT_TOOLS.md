# 账号版角色工具与主动联系

账号版 `agent-fcdf55936f05` 于 2026-12-22 23:19（UTC+8）上线。程序来自 `ee6021f` 加本地已验收改动。手机网页和账号服务仍分开维护，安卓助手没有变更。

**最终结果**　`npm run test:all` 退出 0，2,753 项通过，0 失败、0 取消、0 跳过。世界书的一个用例曾在清理浏览器时停顿，相关 6 个用例单独复跑全部正常结束。详见文末。

## 用起来

- 打开角色资料里的「角色权限」。全局允许发起 App 功能后，已有角色可在「批量设置」一次开启日程、共同花园、共读和摘星径。其他权限按角色管理。没有替已有角色打开新的授权开关。关闭全局开关会撤销所有角色的 App 权限。
- 角色可以自己决定是否用工具。共读要有有效的书和位置，备忘录读取、追加以及代发等仍保留原有的目标选择和确认步骤。普通聊天无需输入工具名。模拟购物、外卖、赠款只在应用内生效。
- 在全局设置开启主动唤醒，设置间隔，给目标角色开启主动联系。需要一条带有效时间的对话记录、可用的当前设备模型配置，以及在线且可见的页面。角色可以选择暂不打扰。页面回到前台或恢复联网会检查到期任务。关页、锁屏期间没有常驻执行或系统来电。
- 角色可在私聊或主动联系时发起来电。收到邀请后可以接听或拒接，约 30 秒未接会结束。接听后使用原有通话面板，可主动开麦或打字。浏览器自动播放限制可能使来电无声。拒接或未接后，在用户再次发言前不再邀请。

## 八个应用逐项对照

下表按角色能发起的动作整理。用户本人管理账号、选择隐私内容、同意外部操作以及在游戏内做选择，仍由原有界面处理。表中的工具只在有权限、对象有效、场景符合时提供。

| 应用 | 角色可用的动作 | 生效条件与边界 |
| --- | --- | --- |
| 通讯 | 私聊贴表情、更换角色头像、语音或配图回复、邀请语音通话。关联的朋友圈可查看、以角色发布或代拟，另有聊天主题和模拟赠款 | 表情、头像、媒体各自受现有设置约束。代用户发布和回复需确认。接听、开麦、发送用户本人的消息由用户操作。来电为 SP 应用内邀请，不拨打运营商电话 |
| 情侣空间 | 查看纪念日、查看互动统计和成就数、发起每日提问、收藏当前消息。花园支持看状态与每日目标、种植、浇水、晒太阳、除尘、修剪、留言、收获、查看图鉴和补写收获评语 | 仅已接受的对应空间。纪念日走关联日历权限，收藏还要允许角色收藏。概览逐次确认。不能替用户答题、同意关系或改写已有评语 |
| 外卖 | 查询固定菜单和已保存的新增店铺、看含包装及配送的价格、赠餐、查询相关订单和评价、回应发给该角色的代付请求 | 按角色与本轮报价选择，模拟交易。代付回应只更新订单状态。不连接真实配送或支付 |
| 购物 | 浏览固定商品与本角色的已保存推荐、模拟送礼、查询相关订单、让自己寄出的在途礼物提前到达 | 查询返回当轮引用，校验商品、价格、订单归属及状态。不接管用户购物车或真实支付 |
| 备忘录 | 新建署名记录、读取和翻页、追加署名内容、搜索本角色署名记录、提议修订或收藏与取消收藏 | 读取、追加、修改和收藏需要当次确认。改写仅限本角色署名且用户未改动、没有追加内容的笔记。不删除用户笔记 |
| 听歌 | 搜歌、邀请共听、查看列表、上下首、创建共听歌单、加入或替换歌曲、分享歌曲、写私聊乐评、引用热评、申请标记喜欢 | 邀请须由用户加入。相关动作核对正在共听的曲目及可用评论。网易云喜欢须由用户当次确认并回查，未用真实账号验证 |
| 阅读 | 查共读进度、留下共读气泡、看当前进度范围内的近期讨论 | 进度和讨论逐次确认。仅同一角色与书籍，最多两条短问答。不给模型整本书，不替用户移动进度、导入或删除书籍 |
| 游戏 | 邀请摘星径并选策略、邀请酒局 | 用户接受后开局，不能代用户选招、伪造结果或更改分数。酒局内事件沿用独立的单轮规则，不能在局内调用其他应用。游戏大厅与独立酒局的展示仍按原版本处理 |

### 触发方式

- 私聊收到消息后，角色自行判断要打开哪些包。一次可选最多四个包，例如先读共读位置，再根据回执写署名备忘录。无需说工具名。已展开的包在同一会话同一角色内复用。
- 用户没发新消息时，空闲联系与现实感知检查支持时间、感知、日历、角色日程、花园状态与任务查询、来电邀请。空闲联系还可发出酒局邀请。读取范围按当前角色权限收窄。最近一条有效私聊文本来自用户且用户没有拒绝时，在已允许的应用范围内，角色还可选择新建一条署名备忘录或照料当前到期植物。其他依赖私聊的动作继续在对话时提供。
- 选择来电只表示邀请。每次都需要有效消息和保存成功。收到用户拒绝时会收窄候选，拒接或未接后等待用户再次发言。未接电话记录、接听通话和最终送达是不同阶段。
- 全局的应用工具开关管理日程、购物、共读等应用权限。私聊表情、应用内通话与酒局邀请属于独立的通信交互。开启主动联系仍需全局唤醒与角色主动联系两个开关。原角色授权记录未被改写，既有授权在对应应用内能使用的动作有所增加，尤其是情侣空间、订单和备忘录，详见上表。

## 统计口径

原来登记过的 55 行含同名操作变体，按名称去重是 29 个应用工具。先前账号版 18 项未进入授权候选，另有 `read_notes` 在工具桥过滤。修复后合成账号在具备全部权限和必要上下文时可枚举全部 29 项。可枚举、实际发给模型、模型选择、执行成功及刷新回读是五个不同的验收点。

这次在原 29 个应用工具基础上补充 22 个浏览器工具，共 51 个。加上语音来电、私聊表情、角色头像、酒局邀请 4 个，以及 9 个角色记忆工具，得到 20 个包内的 64 个工具名。内置工具为 `get_local_time`、`get_user_status`、`select_voice_reply`、`select_image_reply`。合计 **68 个跨场景业务工具名**。目录入口 `use_package` 单列。旧统计的 42 个是 29 个应用、9 个记忆和 4 个内置，现新增 26 个。这个数字不能用来推算单次模型请求的工具数或已完成的操作数。

| 应用包 | 工具名 |
| --- | --- |
| 通讯 `communication` | `react_to_message`、`change_character_avatar` |
| 语音来电 `calls` | `start_voice_call` |
| 游戏 `game` | `invite_star_trail`、`invite_amber` |
| 情侣空间 `relationship` | `read_relationship_date`、`couple_question`、`keep_message`、`get_couple_overview` |
| 花园 `garden` | `tend_shared_plant`、`manage_shared_garden`、`get_garden_status`、`get_garden_tasks`、`read_garden_journal`、`comment_garden_harvest` |
| 外卖 `meals` | `place_takeout_order`、`browse_takeout`、`read_takeout_orders`、`send_takeout_gift`、`respond_takeout_proxy` |
| 购物 `presents` | `place_shopping_order`、`browse_shopping`、`read_shopping_orders`、`send_shopping_gift`、`expedite_shopping_gift` |
| 备忘录 `notes` | `create_signed_note`、`append_shared_note`、`read_notes`、`search_signed_notes`、`edit_signed_note`、`set_signed_note_star` |
| 听歌 `music` | `search_shared_music`、`manage_shared_music`、`listen_invite`、`song_share`、`song_comment`、`song_like`、`share_music_comment` |
| 共读 `reading` | `read_shared_reading_position`、`leave_reading_bubble`、`read_shared_discussion` |
| 朋友圈 `moments` | `publish_character_moment`、`draft_user_moment`、`draft_user_reply`、`read_visible_moments` |
| 日历 `calendar` | `create_calendar_event`、`get_calendar_events`、`get_upcoming_events` |
| 日程 `activity` | `get_character_schedule` |
| 打卡 `habits` | `read_daily_checkins` |
| 钱包 `wallet` | `give_user_simulated_money` |
| 主题 `theme` | `change_chat_theme` |
| 应用摘要 `phone` | `inspect_phone_app` |
| 日记 `diary` | `read_character_diary` |
| 论坛 `forum` | `use_x_forum` |
| 记忆 `memory` | `recall_character_memory`、`breathe_character_memory`、`explore_memory_network`、`read_character_letters`、`remember_character_memory`、`update_character_memory`、`anchor_character_memory`、`forget_character_memory`、`write_character_letter` |

## 实现与边界

1. `app-mcp.ts` 按应用提供进程内 MCP 工具服务。客户端完成 `initialize` 和 `notifications/initialized`，在按需展开时获取 `tools/list`，以 `tools/call` 调用现有执行器。没有新增对外服务地址，未接入任意第三方插件。文字供应商仍使用原有三种模型 API。
2. 模型首轮得到可用包简介、内置能力和同一登录会话同一角色已展开的工具。可用 `use_package` 同时展开多个包。服务端最多保留 256 个会话与角色组合，只缓存包名，定义、授权、目标与拒绝条件每轮重新核对。执行器沿用原有角色绑定、有效期、确认、写入防重和结果校验。模型的最终文本不能伪造来电。
3. 账号版可额外使用两轮发现，最多两轮业务调用和一轮总结，受累计 6 次工具调用、模型配置与时间预算限制。某轮没有工具调用即结束。独立部署与酒局的调用策略不变。
4. 浏览器启动、可见时每分钟、恢复联网和返回前台时检查。空闲和感知触发均能使用授权时间、现实感知、来电和最多五个只读应用工具（日历范围、近期日程、角色当前活动、花园状态、花园任务）。两者都先暂存角色提出的笔记或花园照料，最多一项。只有决定发送后才会交给浏览器与消息一起保存。明确跳过不会写入这两项。依赖交互确认或私聊来源的写入仍走私聊。已有花园自动照料、动态生成等独立机制保持原样。
5. 空闲联系使用最后一条时间有效的用户或角色消息去重。明确 skip 后等一个完整间隔再判断，已确认未发出的请求释放占位，已发出但结果未知继续按原 24 小时去重。旧窗口只检查最近一次到期机会。超出 32,000 字节时按整条省略较早历史，角色必需资料与最后一条合计仍超限则跳过。没有改写存档。
6. 来电只在当前页面可接听、实际工具已选择、文字保存成功后显示。麦克风不会在响铃或接听时自动开启。通话记录保存发起方、接听结果和事件标识。

## 验收

仅使用合成账号和本地模拟服务。在独立目录使用 Node 24.13.0、npm 11.20.0、Playwright 1.58.2 与锁定 Chromium 1208。根目录及 server 分别执行 `npm ci --offline` 均退出 0。本地回归未连接真实供应商，未查真实账号，未重跑远端 CI。
7. 主动发来的备忘录回执有效期 60 秒，绑定临时会话、角色、原始笔记和主动消息 ID。撤权再开启会使旧回执失效。页面批量保存时精确核对笔记和关联消息，提交成功后回执失效。花园只在当前照料窗口内向模型提供唯一可选任务，客户端再次检查植物、时段、是否已经照料过以及存档版本。
部署后若仍未收到主动消息，先核对当前设备文字模型、全局唤醒、角色主动联系、间隔、页面是否在线可见、最近对话的时间以及角色是否正忙。上游请求已经发出但响应不明或本次保存失败的情况仍可能进入去重期。主动判断有模型调用开销，角色可以决定不发送。没有对任何真实用户的未送达原因作出推断。

### 复现与独立验证

| 检查 | 观察结果 |
| --- | --- |
| 改造前的合成账号对照 | 比较 29 项应用工具时，差异用例 19 项失败、2 个正对照通过。旧版专项的 146 项通过不代表账号版已接入。 |
| 角色工具 | 开包与未激活拦截 2 项先失败。三协议连续开包、同包撤权、跨话题、拒绝、主动来电发送与跳过等纳入 `server/tests/mcp-package.test.mjs`。 |
| 唤醒 | 首次复现 4 项失败、1 项并发保护通过。后续补测超长历史、通知及撤回、旧档时间与缺失标识。 |
| 核心专项 | `node --test server/tests/{outreach-apps,wake-reliability,account-jobs,accounts,amber-model,sense-chat,time-awareness-tool,sense-memory,account-reopen,sense-browser,mcp-package}.test.mjs`（按文件展开）退出 0，104 项通过。 |
| 通话 | `node --test server/tests/agent-call.test.mjs server/tests/agent-contact-flow.test.mjs` 退出 0，2 项通过。覆盖私聊、恢复联网后的空闲请求、文字先保存、接听、拒接、未接、忙线、重复事件、拒接后不再连拨和刷新回读。 |
| 浏览器补充验证 | 独立临时脚本 `node --test flow3.mjs` 与 `node --test reading3.mjs` 在三种模拟协议下各 3 项通过，退出 0。网页用合成账号先查询日历或读取共读章节及位置，再创建署名笔记，核对工具回执与刷新后唯一记录。首次共读夹具在沙箱中无法写入书籍，换到允许本地测试文件操作的环境通过。`node --test reuse3.mjs` 检查同会话下一轮直接看到已展开的工具且不重复写入，退出 0，3 项通过。临时脚本不随产品提交。 |
| 主动唤醒到来电 | 独立脚本 `node --test chain3.mjs` 退出 0，三种协议共 3 项通过。Chromium 页面恢复联网后在没有新消息的情况下触发到期检查，模拟模型展开花园与通话包，读取已授权植物，收到结果后请求来电。文字保存完成后才响铃，拒接记录可回读。 |
| 旧用例单独复跑 | `node --test --test-name-pattern="F304E1 R1 user vote openai-compatible before\|B2c browser openai-compatible worldbook wrong-scope\|shares music comments" server/tests/browser-tool-bridge.test.mjs` 5 项通过，退出 0。 |

以上检查与完整套件存在交集，不能累加。网页联测覆盖合成场景的执行、落盘及回读。真实模型选择率、锁屏通知与线上账号体验未验证。

### 完整回归的原始结果

- 初次 `npm run test:all` 退出 1。新增浏览器测试中 50 处页面全局变量未显式声明，已改用 `globalThis`，复跑 `npm run lint` 退出 0。旧版共听测试停滞，结束对应测试子进程后，服务器测试只完成 1,352 项（通过 1,351，1 个中断文件）。基础、存储浏览器和服务端浏览器分别通过 14、6、5 项。
- 第二次 `npm run test:all` 退出 1。静态检查通过。服务器通过 2,693/2,696，基础、存储浏览器和服务端浏览器分别通过 14、6、5 项，共 2,718/2,721，0 取消、0 跳过。世界书和论坛投票各有一次浏览器清理停顿，分别关闭对应测试浏览器后继续，相关独立用例再次通过。失败的三项分别为论坛回复初始化本地连接失败、旧版关页唤醒和聊天导航的页面载入超时。
- 在 server 下执行 `node --test --test-concurrency=1 --test-name-pattern="F304E1 browser openai-compatible reply|backend runs after Chromium closes and original page reloads one private message|PRIVATE chat navigation messages" tests/browser-tool-bridge.test.mjs tests/character-wake.test.mjs tests/navigation-chat.test.mjs`，3 项独立复测全过，退出 0。未更改断言、超时或跳过条件。

- 第三次在启动进程上限定 6 个逻辑处理器后，以原命令 `npm run test:all` 退出 0，共 2,721 项全部通过。静态分析通过，基础 14、服务端 2,696、存储浏览器 6、服务端浏览器 5。这是扩充八应用动作前的基线。

### 八个应用扩充后的验证

- 在 server 下执行 `node --test --test-concurrency=2 tests/account-package-policy.test.mjs tests/account-tools.test.mjs tests/agent-call.test.mjs tests/agent-contact-flow.test.mjs tests/mcp-package.test.mjs tests/shop-note-tools.test.mjs tests/music-chat-tools.test.mjs tests/couple-reading-tools.test.mjs tests/outreach-apps.test.mjs tests/wake-reliability.test.mjs tests/sense-browser.test.mjs`，48 项通过，退出 0。另运行 `node --test server/tests/couple-reading-tools.test.mjs server/tests/couple-reading-flow.test.mjs`，4 项通过，退出 0。
- `node --test server/tests/account-tool-boundaries.test.mjs` 初次复现 3 项失败、2 项通过。修复旧入口忽略历史拒绝消费、笔记合法续页被当成重复操作后，扩充为 6 项全部通过。另有账号工具、订单、私聊活动记录 8 项、浏览器工具桥专项 20 项通过。拒绝规则覆盖当前角色本轮可见历史，普通查询不会成为长期拒绝。
- 空闲邀约忽略拒绝、直接在最终 JSON 里写反应字段绕过工具选择，各用 1 个失败用例复现。修复后执行 `node --test --test-name-pattern="Idle contact cannot|account chat and idle" server/tests/agent-contact-flow.test.mjs server/tests/mcp-package.test.mjs`，2 项通过。共听卡片记录未更新的测试首跑 1 失败、1 通过，修复后 `node --test server/tests/music-chat-tools.test.mjs` 2 项通过。上述复测以及 `npm --prefix server run build`、`npm run lint` 均退出 0。
- 独立目录运行临时脚本 `node ../catalogue9.mjs` 核对全授权模拟角色的 29 个原有及 51 个新版应用定义，逐一展开 20 个包，核对工具名、包归属和参数结构。记忆和 4 个内置能力仅按名称核对归类。退出 0。
- 在验收副本下执行临时脚本 `node --test --test-concurrency=1 ../comm3.mjs ../chain3.mjs ../flow3.mjs ../reading3.mjs ../reuse3.mjs`，OpenAI 兼容、Anthropic 原生、Gemini 原生三种模型协议各 5 项，15 项通过，0 跳过，退出 0。覆盖表情回应后发酒局邀请、主动查询花园后发出来电、查询日历或共读位置后新建署名备忘录、同会话复用已展开工具。网页读写真实的本地合成存档，模型由固定脚本模拟。

- 临时脚本 `node --test --test-concurrency=1 ../purchases6.mjs` 与 `node --test --test-concurrency=1 ../trail3.mjs` 分别通过 6 项和 3 项，退出 0。三个协议下，普通私聊没有提应用名，角色先取当轮菜单或商品报价，再使用返回的引用提交一次模拟订单，刷新后只留一笔。摘星径同样通过游戏包发出邀请，明确接受后验证进入游戏。
- 根据共读浏览器夹具改出的听歌脚本以 `node --input-type=module` 运行，两个进程均退出 0。三协议各验证共听邀请、歌曲卡、原创乐评、引用热评、标记喜欢，共 15 项通过，0 跳过。前四项逐一检查刷新后只出现一条，喜欢使用模拟接口并核对只写入一次。

### 主动操作与最终回归

- 第四次 `npm run test:all` 退出 1。静态检查、基础 14 项和存储浏览器 6 项通过。服务器 2,710/2,714 通过，4 项旧版听歌断言失败。原因是新加的网易云喜欢确认也拦住了原有独立版流程。已限定为新账号版工具调用前的确认，独立版沿用原授权。最后的服务器浏览器阶段在增补主动笔记文件期间启动，TypeScript 尚未找到回执模块，构建退出 2，未运行。该次结果仅供故障追溯。
- 主动联系首次用两个用例确认角色看不到署名新建和当期照料。补齐后在 server 下执行 `node --test --test-concurrency=2 --test-name-pattern="PRIVATE music|Only a live proactive|A care proposal|Account idle|Account .*sense|Account .*contact" tests/character-wake.test.mjs tests/outreach-apps.test.mjs tests/sense-browser.test.mjs`，21 项通过，退出 0。
- 主动笔记保存初测暴露花园已开启时，保存事务内再次开启读取事务导致 500。单独用 `node --test server/tests/contact-receipt.test.mjs` 复现，4 通过、1 失败。修复后在事务内只核对已授权应用的版本，并验证改写、过期、重放、撤权、跨会话和写入回滚。花园首次联测遇到每日任务额外奖励导致照料积分多 1。最终用已完成每日任务的合成花园固定这一条件，仍要求增加 1 分，并核对只有一次实际照料记录。
- `node --test --test-concurrency=2 server/tests/agent-wake-actions.test.mjs server/tests/outreach-apps.test.mjs server/tests/contact-receipt.test.mjs server/tests/agent-contact-flow.test.mjs server/tests/sense-browser.test.mjs` 退出 0，32 项通过。含三协议的 6 项前台空闲联系，不发新消息，角色选择署名笔记或当期照料，再邀请来电。刷新后对照同一主动消息、笔记签名和植物状态。单独运行 `node --test --test-name-pattern="An idle skip" server/tests/mcp-package.test.mjs`，1 项通过，确认决定跳过时不发放笔记回执。最终 `npm --prefix server run build` 和 `npm run lint` 各退出 0。
- 八应用与主动写入联调完成后再次执行临时脚本 `node --test --test-concurrency=1 ../comm3.mjs ../chain3.mjs ../flow3.mjs ../reading3.mjs ../reuse3.mjs ../purchases6.mjs ../trail3.mjs ../sense12.mjs`，36/36 通过，0 失败、0 取消、0 跳过，退出 0。包含前文 24 个私聊及空闲场景和 12 个感知触发场景。感知场景分别验证三种协议在决定发送、决定跳过、撤权和中断时的服务端回执。手机尺寸合成页面另验证一次批量开启日常工具及来电面板。
- 第五次 `npm run test:all` 退出 1。静态检查、基础 14、存储浏览器 6、服务端浏览器 5 通过。服务器 2,721/2,728 通过，原 4 项听歌回归均通过。7 个旧版感知重试用例在请求模型前退出，原因是未启用主动写入时也索取了仅回执需要的会话信息。保留请求认证，仅为启用 MCP 主动操作的请求解析回执所需会话。修复后 `npm --prefix server run build` 和 `node --test server/tests/sense-chat.test.mjs ../sense12.mjs` 退出 0，后者 27/27 通过，0 取消，0 跳过。此后无代码变更。
- 最终 `npm run test:all` 退出 0。启动进程使用 6 个逻辑处理器，未改动套件断言、超时、覆盖范围或跳过条件。静态分析通过。基础 14、服务端构建与集成 2,728、存储浏览器 6、服务端浏览器 5，合计 2,753 项通过，0 失败、0 取消、0 跳过、0 待办。
- 本次全量中的 `B2c browser openai-compatible worldbook closed` 在清理测试浏览器时停留约 110 秒，核对父进程、启动时间和空闲状态后仅关闭对应的无界面测试实例，原套件随后通过。在 server 下另执行 `node --test --test-concurrency=1 --test-name-pattern="B2c browser openai-compatible worldbook" tests/browser-tool-bridge.test.mjs`，退出 0，6/6 通过，全部自然结束，其中 closed 用例约 1 秒。浏览器清理偶发停顿的根因仍未确定。

上述回归数字来自同版本隔离副本。本次未修改 GitHub Actions 或重跑远端 CI。后续核验请分别记录可见候选、模型选择、执行回执、实际保存和刷新回读，不要直接把某个入口的数量当作功能总数。

## 正式站发布复核

2026-12-22 15:19:29 UTC 完成切换。正式容器内 162 个程序文件与验收包一致。原账号数据卷和音乐服务保留，发布前已校验加密备份，并保留旧程序与停用的回退容器。发布时 GitHub 尚未包含本轮修改。

- 正式机断网容器使用合成账号和模拟模型，通过按需展开应用包、空闲联系、查询花园、署名备忘录与主动消息一起保存、应用内来电邀请、主动跳过和撤权检查。用合成存档按旧版、新版、旧版、新版四步交替读写，SQLite 完整性与外键检查通过。
- 切换后从外网执行 24 项匿名 HTTPS 检查，登录页面与受保护接口符合预期。未以真实账号调用模型，也未验证特定设备的实际收信。页面加载约 5 秒后首次检查，前台联网时每分钟检查，回到前台和恢复联网也会检查。角色按用户设置的间隔和上下文决定是否联系。关页、锁屏时没有常驻后台唤醒。
