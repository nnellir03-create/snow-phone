# F3-04 最终工具能力矩阵

隔离合成验收范围为 18 个名称、42 个动作、16 项独立权限。每行均要求在线前台身份和按角色授权。执行列仅指实际完成业务操作的位置。所有 SDK 试点默认关闭，不承诺正式环境可用。

所有读取可取消、无主动业务写入。写入逐次确认，提交前取消，提交后按业务状态核验，不承诺撤回已完成效果。进程内角色与 turn 防重，持久化保护按业务存档分别实现，结果不明时禁止重放。额外请求列不含主模型和结果续轮。所有动作均有三协议 JSON/SSE 隔离合约验证，实际桥使用 SSE。

|应用|工具|动作与限制|风险|角色权限|执行|额外请求|结果校验和范围|批次|
|---|---|---|---|---|---|---|---|---|
|日历|`get_calendar_events`|范围查询，含首尾 ≤31 日，默认 5、最多 10 条|读 R2|`calendar.read`|页面或服务端隔离日历|无|日期、数量、空态、截断。剔除无主及纪念日，保留周期逻辑|B1/C|
|日历|`get_upcoming_events`|未来 1–14 天含今天，默认 7 天，3/5 条|读 R2|`calendar.read`|页面|无|校验日期范围、时区、条数、空态|B1|
|通讯／角色日程|`get_character_schedule`|当天已解锁时段的一条活动，缺失返回 unavailable|读 R1|`character.schedule.read`|页面|无|活动长度和状态。不返回未来片段，不补生成|B1|
|情侣空间／花园|`get_garden_status`|读取共同植物种类、健康度、照料进度，不推进生长|读 R1|`garden.read`|页面|无|数值上限、saved_state 来源和空态。复核角色对|B1|
|情侣空间／花园|`get_garden_tasks`|按浏览器当日记录计算任务，不实际浇水|读 R1|`garden.read`|页面|无|排除重复任务和矛盾空态|B1|
|备忘录|`read_notes`|按标题或正文搜索，预览前两条或按索引、偏移读 80 字符|读 R2|`notes.read`|页面|无|逐角色、逐条、按版本白名单，普通环境不提供|B2d|
|购物／商城|`inspect_phone_app`|app=shopping，当前角色最近最多 4 条订单状态，不返回地址和购物车|读 R2|`phone.inspect`|页面|无|按反查授权限制到指定应用，校验摘要与空态|B2c|
|外卖|`inspect_phone_app`|app=takeout，当前角色最近最多 4 条订单状态，不代下单|读 R2|`phone.inspect`|页面|无|按反查授权限制到指定应用，校验摘要与空态|B2c|
|世界书|`inspect_phone_app`|app=worldbook，当前角色可用的启用书数量，不返回条目正文|读 R2|`phone.inspect`|页面|无|按反查授权限制到指定应用，校验摘要与空态|B2c|
|查手机／模拟相册|`inspect_phone_app`|app=peek，角色模拟手机存档存在性、照片和帖子数，不返回图片|读 R2|`phone.inspect`|页面|无|按反查授权限制到指定应用，校验摘要与空态|B2c|
|游戏大厅|`inspect_phone_app`|app=games，仅报告游戏未实现，不能启动游戏|读 R2|`phone.inspect`|页面|无|按反查授权限制到指定应用，校验摘要与空态|B2c|
|玩具|`inspect_phone_app`|app=toys，仅报告需要手动连接，不能连接或操作设备|读 R2|`phone.inspect`|页面|无|按反查授权限制到指定应用，校验摘要与空态|B2c|
|听歌|`manage_shared_music`|list，返回共听队列与歌单各前 4 首摘要|读 R1|`music.control`|页面|无|检查索引、条数和共听角色|B2a|
|听歌|`manage_shared_music`|create，创建尚不存在的本地共听歌单|写 R3|`music.control`|页面|无|确认新歌单、版本和空队列|D1|
|听歌|`manage_shared_music`|add，按队列下标或当前曲追加，最多 50 首|写 R3|`music.control`|页面|无|核对曲序和曲目标识，拒绝重复|D1|
|听歌|`manage_shared_music`|replace，用队列曲目替换指定歌单位置|写 R3|`music.control`|页面|无|核对原曲、替换位置和目标曲|D1|
|听歌|`manage_shared_music`|next，模拟下一首|写 R3|`music.control`|服务端模拟播放器|无|核对播放状态和目标位置，不接真实设备|D2|
|听歌|`manage_shared_music`|previous，模拟上一首|写 R3|`music.control`|服务端模拟播放器|无|以 turn 防重，验证位置与版本|D2|
|阅读|`leave_reading_bubble`|给当前角色共读书的保存位置写一条气泡|写 R3|`book.annotate`|页面|无|按书籍、进度和 turn 读回气泡|D1|
|钱包|`give_user_simulated_money`|仅角色向用户赠送 1–100000 分模拟金额，可附留言|写 R4|`wallet.gift`|页面|无|角色与 turn 生成转账 ID，核对金额、账本与聊天消息一致。不可操作真实资金|E1|
|X 论坛|`use_x_forum`|browse，按标签或关键词浏览|读 R1|`forum.use`|页面|无|过滤、排序、最多 3 条摘要|B2b|
|X 论坛|`use_x_forum`|thread，读主题及回复|读 R1|`forum.use`|页面|无|目标存在、回复归属|B2b|
|X 论坛|`use_x_forum`|view_profile，查看论坛资料及帖子摘要|读 R1|`forum.use`|页面|无|作者范围、资料字段|B2b|
|X 论坛|`use_x_forum`|inbox，查看对本角色帖子的回复|读 R1|`forum.use`|页面|无|父帖须属本角色|B2b|
|X 论坛|`use_x_forum`|configure_feed，设置信息流偏好|写 R3|`forum.use`|页面|无|数量档位与国家白名单，读回偏好|D2|
|X 论坛|`use_x_forum`|like，点赞或取消|写 R3|`forum.use`|页面|无|核对本人目标边及 enabled|D2|
|X 论坛|`use_x_forum`|follow，关注或取消|写 R3|`forum.use`|页面|无|禁止自关注，核对目标作者及关系|D2|
|X 论坛|`use_x_forum`|publish，文字及可选配图|写 R4|`forum.use`|页面|0 或 1 图像|核对本人帖子、UUID 及操作记录|E1/E2|
|X 论坛|`use_x_forum`|reply，可见顶层帖文字回复及可选配图|写 R4|`forum.use`|页面|0 或 1 图像|核对回复、父帖与作者|E1/E2|
|X 论坛|`use_x_forum`|repost，转发或撤回转发|写 R4|`forum.use`|页面|无|核对原帖和角色转发关系|E1|
|X 论坛|`use_x_forum`|share，分享进本角色聊天|写 R4|`forum.use`|页面|无|核对来源帖和唯一聊天消息，两个存档域一致|E1|
|X 论坛|`use_x_forum`|vote，投票|写 R4|`forum.use`|页面|无|已有投票保护，核对选项和唯一投票|E1|
|X 论坛|`use_x_forum`|profile，修改本角色论坛资料|写 R4|`forum.use`|页面|无|昵称、简介、唯一账号。不允许编辑其他角色|E1|
|X 论坛|`use_x_forum`|delete_own，删除本人无子回复的帖子|写 R4|`forum.use`|页面|无|拒绝已有互动、投票、子回复或分享引用|E1|
|X 论坛|`use_x_forum`|refresh，生成一条信息流记录|写 R4|`forum.use`|页面|1 文字|核对请求次数、提交版本和新增记录，已计费失败不重发|E2|
|角色日记|read_character_diary|读取获准日期的本人日记，最多 160 码点|读 R2|diary.read|页面|无|缺失返回空，不生成或补写|F-01|
|朋友圈|read_visible_moments|最近三条可见文字，每条最多 80 码点|读 R2|moments.read|页面|无|先过滤后截取，无评论、媒体、ID、受众和总数|F-02|
|阅读|read_shared_reading_position|当前共读章节和锚点|读 R2|book.position.read|页面|无|复核书籍、绑定、打开版本、进度和删除|F-03|
|情侣空间|read_relationship_date|当前已接受空间显式设置的纪念日|读 R2|relationship.date.read|页面|无|未设置为空，不认领全局日期，阻断旧预览|F-04|
|日历|create_calendar_event|新建本角色一条非重复事件|写 R3|calendar.create|页面|无|确认本地日期、时间、偏移，按稳定 ID 读回|F-05|
|备忘录|append_shared_note|仅向指定共享版本追加一段|写 R3|notes.append|页面|无|核对目标、摘要、原文、新版本和追加内容|F-06|
|花园|tend_shared_plant|执行当前角色当前植物本时段所需的一项照料|写 R3|garden.care|页面|普通 0，选配文字 1|确认空间、植物周期、时段和任务，核对日志、奖励、健康与留言|F-07|

## 未扩权的现有功能

私聊负责发起请求和最终回复，不授予代发、拨号、录音、资料编辑和权限管理。时钟、天气沿用现有上下文。桌面便签、健康卡片、邀请、收藏、成就、真实相册、购买、资金划转、外部音乐账号、设备接入、系统设置和记忆管理没有获得新工具权限。论坛不代用户发帖。查手机不读取图片、正文或世界书原文。花园不播种、收获、清除或替用户打卡。完整界面盘点与业务基础见[原审计矩阵](F3-04_TOOL_MATRIX.md)，当前验收范围以本表为准。
