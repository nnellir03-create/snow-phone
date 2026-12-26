function createPhoneLocalization(systemLocale) {
  // Invitations can request English wording even when the interface is Chinese.
  let dictionary;
  const systemEnglish={get(key){
    dictionary??=new Map(`
小手机|Little Phone

桌面|Home
主页|Home
首页|Home
通讯|Messages
消息|Messages
日历|Calendar
情侣空间|Together
开启 Now|Start Now
选择 Char|Choose Char
等待 Char 回复…|Waiting for Char…
已同意邀请|Accepted the invitation
概览|Overview
种花|Garden
亲密邀请|Invitations
我的收藏|User’s saved messages
Char 的收藏|Char’s saved messages
点按翻面查看评语|Tap to flip and read the comment
点按返回原消息|Tap to see the original message
Char 的评语|Char’s comment
上一条收藏|Previous saved message
下一条收藏|Next saved message
热度|Heat
已解锁成就|Achievements unlocked
成就|Achievements
种花|Garden
已解锁|Unlocked
完成一次语音通话|Complete a practice voice call
普通|Common
稀有|Rare
史诗|Epic
传说|Legendary
初次聊天|First conversation
第一次通话|First call
第一张图片|First photo
第一枚表情包|First sticker
第一次收藏|First saved message
第一次浇水|First watering
擦亮叶片|Clean leaves
扶正花枝|Steady stem
第一颗果实|First harvest
十次聊天互动|Ten conversations
图片小相册|Mini photo album
表情接力|Sticker streak
双方收藏|Saved by both
初次默契|First shared guess
相伴七天|Seven days together
果实满篮|Basket of harvests
相伴三十天|Thirty days together
相伴一百天|One hundred days together
编辑纪念日|Edit anniversary
情侣空间导航|Together navigation
猜猜我今天最想和你做什么？|Can you guess what I’d most like to do with you today?
可以发一张今天想和我分享的照片吗？|Could you send a photo you’d like to share with me today?
今天有什么小事让你开心？|What little thing made you happy today?
安静地散步|Go for a quiet walk
随便聊聊最近的小事|Talk about the little things lately
谜底|The answer
Char 收到你的回复了。|Char received your reply.
你的回答|Your answer
回复 Char|Reply to Char
外卖|Takeout
查手机|Peek
反查手机|Peek Back
仅允许 Char 查看通讯界面|Allow Char to view Communications only
仅允许 Char 查看一个 App|Allow Char to view one app only
允许 Char 查看全部手机界面|Allow Char to view the whole phone
选择允许查看的 App|Choose an app to allow
预览授权范围|Preview access
关闭授权|Revoke access
尚未授权|Access is off
请先选择一个 App。|Choose an app first.
暂无可预览的内容。|There is nothing to preview yet.
购物|Shopping
备忘录|Notes
钱包|Wallet
总余额|Total balance
User 卡|User card
钱包暂时无法更新。|Wallet could not be updated.
收入|Income
支出|Expenses
暂无收入|No income yet
暂无支出|No expenses yet
工资入账|Salary deposit
初始资金|Opening deposit
钱包余额不足，请检查订单金额。|Wallet balance is too low for this order.
钱包支付|Pay with wallet
新建笔记|New Note
编辑笔记|Edit Note
笔记标题|Note title
笔记正文|Note body
搜索笔记|Search notes
还没有笔记|No notes yet
没有匹配的笔记|No matching notes
收藏笔记|Star note
听歌|Music
世界书|Worldbook
阅读|Book
游戏大厅|Games
游戏|Games
角色语音配置|Character voice
角色主页|Character profile
角色设定|Character settings
角色菜单|Character menu
新增模型|Add model
编辑模型|Edit model
联系人|Contact
X 论坛|X Forum
玩具|Toys
设置|Settings
主导航|Main navigation
返回|Back
关闭|Close
取消|Cancel
保存|Save
恢复默认|Reset to default
删除|Delete
编辑|Edit
编辑图标|Edit icon
形状|Shape
圆角|Rounded
圆形|Circle
方形|Square
黑白样式|Icon appearance
白底黑线|Light
黑底白线|Dark
透明底黑线|Outline
桌面页|Home screen page
桌面分页|Home screen pages
桌面应用|Home screen apps
滑动切换桌面页|Swipe to change home screen pages
上一页|Previous page
下一页|Next page
新增桌面页|Add home screen page
相伴天数|Days together
在一起的日期|Together since
点 Our Days 设置纪念日|Tap Our Days to set your anniversary
最近消息|Recent messages
留言板|Message Board
让 Char 留一句话|Ask Char to leave a note
请 Char 留一句话|Ask Char to leave a note
正在写留言…|Writing a note…
还没有留言。|No notes yet.
已留下留言。|Note saved.
文字模型没有返回留言。|The text model did not return a note.
生成超时，请重试。|The request timed out. Try again.
打开通讯开始聊天|Open Messages to start a chat
发来一张图片|Sent a photo
请在通讯录创建一个角色。|Create a character in Contacts first.
暂无角色|No characters yet
暂无好友|No contacts yet
通讯录|Contacts
朋友圈|Moments
我的|Me
搜索消息|Search messages
搜索角色|Search characters
开始聊天|Start chatting
发消息|Message
更多聊天功能|More chat actions
输入消息|Message
输入消息…|Message…
发送|Send
正在回复…|Replying…
角色动态|Character activity
角色动态|Character activity
当前的想法|Current thoughts
怎么看你|How Char sees you
心愿|Wishes
日程|Schedule
日记|Diary
角色消息，按回车打开菜单|Character message. Press Enter for actions
播放语音|Play voice
消息操作|Message actions
表情回应|Reaction
重生|Regenerate
记忆|Memory
移出记忆|Remove memory
生图|Generate image
保存语音|Save voice
加入日历|Add to calendar
收藏到情侣空间|Save to Together
图片|Photo
拍摄|Camera
语音通话|Voice call
送礼|Gift
转账|Transfer
收藏|Saved
已收藏|Saved message
取消收藏|Unsave
同步手机内容|Refresh phone contents
同步中…|Refreshing…
发起游戏|Start a game
一起听歌|Listen together
商品推荐|Product recommendations
表情包|Stickers
位置|Location
文件|File
编辑文字|Edit message
自选 12 个常用表情|Choose 12 favorite emoji
用设备表情键盘输入 12 个不同的表情|Enter 12 different emoji with your keyboard
保存常用表情|Save favorite emoji
外观与排版|Appearance & layout
界面颜色|Accent color
字体大小|Text size
系统字体|System font
喝水|Water
三餐|Meals
步数|Steps
感知|Sense
今日步数|Today's steps
从手机健康应用复制今日步数，或用快捷指令导入。|Copy today's total from your health app, or import it with a shortcut.
快捷指令导入格式|Shortcut import format
用今天的日期和步数替换链接里的示例，再用本浏览器打开。|Replace the example date and count, then open the link in this browser.
中文字体|Chinese font
英文与数字|English and numbers
霞鹜新晰黑|LXGW Neo XiHei
站酷庆科黄油体|ZCOOL QingKe HuangYou
得意黑|Smiley Sans
系统黑体|System sans
当前字体|Selected
聊天背景|Chat wallpaper
语言偏好|Language preferences
系统语言|Interface language
角色回复语言|Character reply language
跟随 User|Follow User
默认白色|Default white
暖杏色|Warm apricot
浅紫色|Pale lavender
模型与连接|AI models
文字模型设定|Text model
语音模型设定|Voice model
生图模型设定|Image model
配置|Configure
通用与行为|General
通用设置|General settings
回复表现|Reply style
角色行为|Character behavior
管理|Manage
调整|Adjust
开关|Toggles
界面动画|Interface animations
开启页面与选项动画|Animate pages and expandable options
文字模型参数|Text model parameters
主动唤醒|Proactive wake-up
开启主动唤醒|Enable proactive wake-up
热梗辅助|Meme suggestions
拟真的短讯对话|Text-message style
RP 拆气泡|Split RP replies
唤起回忆|Memory recall
主动写入回忆|Memory formation
时间感知|Time awareness
自动生成角色日程|Generate character schedules
允许发起 App 功能|Allow proactive app use
天气功能|Weather
自主换头像|Change avatar autonomously
分享歌曲热评|Share popular song comments
AI 表情回应|AI reactions
语音与通话|Voice & Calls
语音自动播放|Play voice automatically
导入表情包|Import stickers
选择表情图片（可多选）|Choose sticker images
密钥配置|Credential profile
新配置|New profile
新增密钥|Add API key
配置名称|Profile name
API 地址|API URL
API 密钥|API key
模型|Model
选择或输入模型 ID|Select or enter a model ID
拉取模型|Fetch models
测试语音|Test voice
配置保存在本机，API 密钥在刷新前有效。|Profiles stay on this device. API keys are cleared when you reload.
主题强调色|Theme accent
当前强调色|Current accent
自定义颜色|Custom color
磨砂透明度|Glass opacity
界面透明度|Interface transparency
快速档位|Presets
精细调节|Fine adjustment
效果预览|Preview
字号预设|Text size presets
预设底色|Preset colors
预设背景|Background presets
上传自定义背景|Upload background
移除自定义背景|Remove background
钴蓝|Cobalt blue
炭黑|Charcoal
靛紫|Indigo
森绿|Forest green
珊瑚|Coral
添加角色|Add character
创建自定义角色|Create character
导入角色|Import character
导出角色|Export character
编辑角色|Edit character
创建步骤|Creation steps
上一步|Previous
下一步|Next
名字|Name
性别|Gender
头像|Avatar
昵称|Nickname
头像与昵称（选填）|Avatar and nickname (optional)
完整人物背景（BS）|Character backstory
与 User 的关系设定|Relationship with User
性格介绍|Personality
外卖口味与点评|Food preferences & reviews
爱吃（用顿号分隔）|Favorite foods (separated by 、)
不爱吃（用顿号分隔）|Disliked foods (separated by 、)
送达点评|Delivery review
按角色表现|In character
不点评|No review
未指定|Unspecified
女|Female
男|Male
非二元|Non-binary
其他|Other
Char 角色设定|Character settings
语音配置|Voice settings
朋友资料|Contact details
备注|Display note
保存备注|Save note
查找聊天内容|Search chat history
关键词|Keyword
没有匹配的聊天记录|No matching messages
角色权限|Char permissions
主动联系 User|Start chats
后台生成日程|Generate schedules in the background
后台写日记|Write diaries in the background
后台整理回忆与自主收藏消息|Organize memories and save messages as Char
后台整理回忆|Organize memories in the background
自主发朋友圈|Post to Moments
管理专属歌单|Manage playlists
允许查看 User 手机|View User’s phone
更换通讯主题|Change chat theme
以 User 身份发朋友圈|Post as User
以 User 身份回复朋友圈|Reply as User
查看备忘录|Read notes
查看购物|View shopping
查看外卖|View takeout
查看听歌|View music
User 设定|User profile
保存资料|Save profile
发布动态|New post
发表|Post
评论|Comment
写评论|Write a comment
公开|Public
仅自己|Only me
谁可以看|Audience
谁可以看 ·|Audience ·
提醒谁看|Mention contacts
通讯录暂无好友|No contacts to mention
换背景|Change background
点击设置背景墙|Set cover image
更换背景墙|Change cover image
刷新朋友圈|Refresh Moments
暂无动态|No posts yet
动态正文|Post text
这一刻的想法…|What’s on your mind?
AI 配图预览|Preview AI image
所在位置|Location
删除这条动态？|Delete this post?
该动态的点赞与评论也会删除。|Its likes and comments will also be removed.
纪念日|Anniversary
我们的纪念日|Our anniversary
新建日程|New event
保存日程|Save event
删除日程|Delete event
当天暂无安排|No events today
暂无后续安排|No upcoming events
上个月|Previous month
下个月|Next month
关联 Char|Linked character
循环|Repeat
从不循环|Never
每月循环|Monthly
每年循环|Yearly
有日程|Scheduled
无|None
一起使用的 Char|Character for Together
聊天收藏|Saved messages
选择聊天记录|Choose a message
我来收藏|Save as User
聊起来后就可以收藏。|Start chatting to save messages.
还没有收藏。|Nothing saved yet.
请 Char 出题|Ask Char for a quiz
查看原消息|View original message
选择要打开的 Char 手机|Choose a character’s phone
打开手机|Open phone
手机应用|Phone apps
返回手机|Back to phone
角色|Character
通讯录里还没有角色。|There are no characters in Contacts.
浏览记录|Browsing history
实时科技新闻|Live tech news
来源 · Hacker News|Source · Hacker News
聊天|Chat
暂无会话|No conversations
搜索网页|Search the web
聊天记录|Chat history
浏览器|Browser
短视频|Videos
相册|Photos
书架|Bookshelf
钱包|Wallet
暂无短视频|No videos yet
选视频|Choose video
批注对象|Annotation target
一句话|A sentence
一段剧情|A scene
填入原句或剧情摘要|Enter a quote or scene summary
生成批注|Generate annotation
逛店|Browse
订单|Orders
我的订单|My orders
订单详情|Order details
外卖导航|Takeout navigation
刷新店铺|Refresh shops
正在生成新店铺…|Generating shops…
请先在桌面设置中启用文字模型。|Enable a text model in Settings first.
今天想吃什么？|What are you craving?
附近商家|Nearby shops
搜索外卖|Search takeout
搜店铺、菜品或品类|Search shops, dishes or cuisines
没有找到匹配的商家|No matching shops
店铺名称|Shop name
保存店名|Save shop name
店铺菜单|Menu
送给哪位角色？|Who is this for?
支付方式|Payment method
自己支付|Pay myself
请角色代付|Ask Char to pay
同意代付|Agree to pay
拒绝代付|Decline
打包费|Packaging fee
配送费|Delivery fee
订单合计|Order total
继续逛店|Keep browsing
去结算|Checkout
购物车为空|Your cart is empty
准备商品|Preparing items
已发货|Shipped
配送中|In transit
已送达|Delivered
已支付|Paid
待角色代付|Awaiting Char’s payment
代付已拒绝|Payment declined
外卖订单|Takeout order
外卖已送达|Takeout delivered
查看订单|View order
查看订单详情|View order details
暂无订单|No orders yet
投喂记录|Meals sent
累计消费|Total spending
已支付订单总额|Total paid
下单次数|Orders placed
最常投喂的 Char|Most frequent recipient
投喂角色数|Recipients
订单送达后会计入投喂记录。|Delivered orders are counted here.
购物车|Cart
购物导航|Shopping navigation
搜索商品|Search products
搜索|Search
根据聊天刷新推荐|Refresh recommendations from chat
正在根据最近聊天推荐商品…|Finding products based on your recent chat…
清除搜索|Clear search
没有找到商品。|No products found.
商品详情|Product details
暂无配图|No image yet
生成配图|Generate image
重新生成配图|Regenerate image
生成中…|Generating…
正在生成商品配图…|Generating product image…
配图已更新。|Image updated.
加入购物车|Add to cart
购物车还没有商品。|Your cart is empty.
减少数量|Decrease quantity
增加数量|Increase quantity
全选|Select all
结账|Checkout
确认订单|Review order
邮寄信息|Shipping information
寄给|Ship to
邮寄地址|Shipping address
填写收件地址|Enter the delivery address
请填写邮寄地址。|Enter a delivery address.
订单明细|Order items
合计|Total
提交订单|Place order
消费统计|Spending
本月消费|This month
订单|Orders
查看全部订单|View all orders
购买偏好|Purchase preferences
下单后会按购买件数统计商品类别。|Categories are ranked by items purchased.
浏览历史|Recently viewed
打开商品详情后会记录在这里。|Products you open appear here.
还没有订单。|No orders yet.
购物已送达|Package delivered
配送进度|Delivery progress
家居|Home goods
文具|Stationery
服饰|Fashion
数码|Electronics
美妆|Beauty
食品|Food
运动|Sports
选一首歌|Choose a song
从搜索或歌单开始|Search or open a playlist
播放|Play
暂停|Pause
上一曲|Previous track
下一曲|Next track
播放进度|Playback progress
播放队列|Queue
播放队列为空。|The queue is empty.
搜索与歌单|Music library
音乐库|Library
已登录网易云|Signed in to NetEase
可在音乐库查看创建和收藏的歌单。|Find your playlists and saved collections in Library.
查看我的歌单|View my playlists
试试搜索|Try searching
邀请一起听|Invite
听歌导航|Music navigation
一起听|Listen together
结束一起听|End shared listening
已结束一起听|Shared listening ended
推荐|For you
歌单|Playlists
艺人|Artists
精选歌单|Featured playlists
热门艺人|Popular artists
精选推荐歌单|Featured playlists
全部歌单|All playlists
全部艺人|All artists
开始收听|Start listening
热歌榜|Top songs
大家都在听|Trending now
登录后为你推荐|Sign in for picks
为你定制的歌曲|Picked for you
最近播放|Recently played
查看红心歌曲|View liked songs
登录后同步红心|Sign in to sync
网易云歌单|NetEase playlists
登录后即可同步网易云歌单|Sign in to sync your NetEase playlists
登录网易云|Sign in to NetEase
扫码登录|Scan to sign in
首歌曲|songs
仅当前设备|On this device
单曲|Songs
暂无歌曲|No songs yet
暂无内容|Nothing here yet
暂无歌单|No playlists yet
热门单曲|Popular songs
播放全部|Play all
加载更多歌曲失败|Could not load more songs
下一首播放|Play next
加入播放队列|Add to queue
立即插播|Play now
已设为下一首|Playing next
已加入播放队列|Added to queue
音乐服务暂不可用。|Music service unavailable.
网易云授权已失效，请重新登录。|Your NetEase session expired. Please sign in again.
重新登录|Sign in again
请点底部用户图标扫码登录网易云。|Open your account below to sign in to NetEase by QR code.
歌曲或歌手|Song or artist
搜索歌曲或歌手|Search for a song or artist
单曲循环|Repeat one
全部循环|Repeat all
随机播放|Shuffle
歌词|Lyrics
暂无歌词|No lyrics available
热门评论|Top comments
正在载入热门评论…|Loading top comments…
暂无评论。|No comments yet.
暂无热门评论。|No top comments yet.
网易云账号|NetEase account
网易云扫码登录|Sign in to NetEase with QR
退出登录|Sign out
已登录网易云。|Signed in to NetEase.
未登录网易云。|Signed out of NetEase.
每日推荐|Daily Mix
我的网易云歌单|My NetEase playlists
我创建的|Created by me
我收藏的|Saved playlists
正在读取网易云歌单…|Loading NetEase playlists…
正在读取歌曲…|Loading tracks…
正在检查登录状态…|Checking sign-in status…
这张歌单暂无歌曲。|This playlist has no tracks.
重试歌单|Retry playlists
获取新二维码|Get a new QR code
开始安全验证|Start security check
关闭验证|Close security check
摇一摇|Shake
我的资料|My profile
查看演示|View demo
编辑日程|Edit event
标题|Title
日期|Date
时间（留空为全天）|Time (leave empty for all day)
全天|All day
输入密钥|Enter an API key
已在当前页面保存|Saved for this page session
暂时无法读取本地登录状态。|Could not read the local sign-in status.
暂时连不上网易云二维码接口，请重新获取。|Could not reach the NetEase QR sign-in service. Get a new code.
正在获取二维码…|Getting a QR code…
请用网易云音乐 App 扫码。|Scan the code with the NetEase Music app.
已扫码，请在网易云音乐 App 上确认。|Code scanned. Please confirm in the NetEase Music app.
二维码已过期，请重新扫码。|The QR code expired. Scan a new code.
网易云要求额外安全验证。完成后会继续这次扫码登录。|NetEase requires a security check. This sign-in will resume when you finish.
正在提交网易安全验证…|Submitting the NetEase security check…
网易安全验证|NetEase security check
正在获取网易云音源…|Loading NetEase audio…
正在获取网易云授权音源…|Loading authorized audio…
这首歌没有可播放音源。|This song has no playable audio source.
音源无法播放。|Could not play this audio.
浏览器拦截了自动播放，请再点一次播放。|Your browser blocked autoplay. Press Play again.
请先在设置中配置文字模型 API。|Set up a text model in Settings first.
这段聊天暂无文字内容可用于推荐。|This chat has no text to use for recommendations.
文字模型连接失败，请检查 API 配置。|Could not connect to the text model. Check the API settings.
应用入口已预留，当前为桌面布局演示。|This app is a placeholder.
暂无|None yet
参考图|Reference image
使用桌面设置中当前选中的语音 API 配置。|Uses the voice model selected in Settings.
朋友圈 ›|Moments ›
暂无收藏的记忆|No saved memories yet
勾选通讯录好友|Select contacts
开关已接入设置保存，行为由后续聊天服务执行。|Preferences are saved for use by the chat service.
先在通讯录创建一个角色。|Create a character in Contacts first.
请先到通讯录创建角色。|Create a character in Contacts first.
保存评价|Save review
今天的聊天里，哪一句是我们真的说过的？|Which line did we actually say in today’s chat?
银行卡 · 青屿生活银行|Bank card · Qingyu Bank
总资产|Total assets
银行卡余额|Card balance
储蓄账户|Savings account
钱包零钱|Wallet balance
近期 5 笔消费|Last 5 purchases
‹ 歌单|‹ Playlists
请运行本地服务后打开小手机，使用网易云账号功能。|Start the local server to manage your NetEase account.
请运行本地服务后打开小手机，使用网易云扫码与搜索。|Start the local server to use NetEase sign-in and search.
通讯录暂无 Char。|There are no characters in Contacts.
选择角色|Select character
的包裹已送达|package was delivered
已发送|Sent
语音|Voice
通话|Calls
视频|Video
新建|New
重试|Retry
继续|Continue
查看|View
清除|Clear
可见范围|Visibility
我喜欢的音乐|Liked songs
网易云喜欢的音乐|NetEase liked songs
网易云授权试听 · 以实际提供时长为准|NetEase preview · playback length may vary
最小化听歌|Minimize music
恢复听歌|Resume music
邀请 Char 听歌|Invite Char to listen
角色动态|Character activity
模型生成|Model generated
正在同步手机内容…|Syncing phone content…
已同步模型内容。|Model content synced.
暂无安排|No events
消息记录|Message history
纪念日记录|Anniversary log
创建角色|Create character
调整桌面卡片|Reorder desktop cards
打开商品详情|Open product details
刷新失败|Refresh failed
    `.trim().split('\n').map(line=>line.split('|')));
    return dictionary.get(key);
  }};
  const uiTranslations=new WeakMap();
  const preserveUiText='.bubble-text,.our-days-person b,.shop-product h3,.shop-product p,.takeout-card strong,.takeout-card p,.takeout-product h3,.takeout-product p,.desktop-board article p,.music-meta h2,.music-meta p,.music-lyric-window,.netease-comment,[data-role-name] b,[data-role-name] small,[data-keep-language]';
  function systemText(source){
    if(systemLocale()!=='en'||!/[\u3400-\u9fff]/.test(source))return source;
    const text=source.trim();
    let result=systemEnglish.get(text);
    if(!result){
      const patterns=[
        [/^第 (\d+) 页$/,m=>'Page '+m[1]],
        [/^调整(.+)位置，使用方向键$/,m=>'Reorder '+systemText(m[1])+' with the arrow keys'],
        [/^编辑 (.+) 图标$/,m=>'Edit '+systemText(m[1])+' icon'],
        [/^(.+) 的资料$/,m=>m[1]+'’s profile'],
        [/^(.+) 已加入一起听$/,m=>m[1]+' joined Listen Together'],
        [/^在一起的日期 · (.+)$/,m=>'Together since · '+m[1]],
        [/^相伴 (\d+) 天 · 与日历同步$/,m=>m[1]+' days together · Synced with Calendar'],
        [/^购物车，(\d+) 件商品$/,m=>'Cart, '+m[1]+' items'],
        [/^结账（(\d+)）$/,m=>'Checkout ('+m[1]+')'],
        [/^查看与 (.+) 的聊天$/,m=>'Open chat with '+m[1]],
        [/^(加购|查看|减少)(.+)$/,m=>({加购:'Add ',查看:'View ',减少:'Remove one '})[m[1]]+m[2].trim()],
        [/^已加入购物车：(.+)$/,m=>'Added to cart: '+m[1]],
        [/^已根据与 (.+) 的聊天更新推荐。$/,m=>'Recommendations updated from your chat with '+m[1]+'.'],
        [/^新增 (\d+) 家店铺。$/,m=>m[1]+' shops added.'],
        [/^下单 (.+) · 预计 (.+) 送达$/,m=>'Ordered '+m[1]+' · Expected '+m[2]],
        [/^收件人：(.+)$/,m=>'Recipient: '+m[1]],
        [/^剩余 (\d+) 分 (\d+) 秒$/,m=>m[1]+' min '+m[2]+' sec left'],
        [/^(\d+) 分钟$/,m=>m[1]+' min'],
        [/^(\d+) (件|首|单)$/,m=>m[1]+' '+({件:'items',首:'tracks',单:'orders'})[m[2]]],
        [/^(.+) · (\d+) 分钟 · 配送 (.+)$/,m=>m[1]+' · '+m[2]+' min · Delivery '+m[3]]
      ];
      for(const [pattern,format] of patterns){
        const match=text.match(pattern);
        if(match){result=format(match);break;}
      }
    }
    if(!result&&text.includes(' · ')){
      const pieces=text.split(' · ');
      const translated=pieces.map(systemText);
      if(translated.some((part,index)=>part!==pieces[index]))result=translated.join(' · ');
    }
    return result?source.replace(text,result):source;
  }
  function localizeTextNode(node){
    const parent=node.parentElement;
    if(!parent||parent.closest('script,style,textarea,'+preserveUiText))return;
    const text=node.nodeValue;
    if(!text?.trim())return;
    const record=uiTranslations.get(node);
    const original=record?.rendered===text?record.original:text;
    const rendered=systemText(original);
    uiTranslations.set(node,{original,rendered});
    if(rendered===text)return;
    if(parent.tagName==='OPTION'&&!parent.hasAttribute('value'))parent.value=parent.textContent;
    node.nodeValue=rendered;
  }
  function localizeAttributes(node){
    if(node.hasAttribute('data-archived-id'))return;
    const attrs=uiTranslations.get(node)||{};
    for(const key of ['aria-label','title','placeholder']){
      const value=node.getAttribute(key);
      if(value===null)continue;
      const original=attrs[key]?.rendered===value?attrs[key].original:value;
      const rendered=systemText(original);
      attrs[key]={original,rendered};
      if(rendered!==value)node.setAttribute(key,rendered);
    }
    uiTranslations.set(node,attrs);
  }
  function localizeUI(root){
    if(root.nodeType===Node.TEXT_NODE){localizeTextNode(root);return;}
    // Archive rows already render their own labels. The sender and quoted text stay verbatim.
    if(root.nodeType!==Node.ELEMENT_NODE||root.matches('[data-archived-id],.archive-block'))return;
    if(root.matches('[aria-label],[title],[placeholder]'))localizeAttributes(root);
    root.querySelectorAll('[aria-label],[title],[placeholder]').forEach(localizeAttributes);
    const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
    while(walker.nextNode())localizeTextNode(walker.currentNode);
  }
  // New markup is Chinese. Only English needs dynamic translation. On a switch back,
  // restore translated controls that survived the render (for example an open dialog).
  function translateChanges(changes){
    for(const change of changes){
      if(change.type==='characterData')localizeTextNode(change.target);
      else if(change.type==='attributes')localizeAttributes(change.target);
      else change.addedNodes.forEach(localizeUI);
    }
  }
  let observer,translating=false;
  function syncLanguage(){
    const english=systemLocale()==='en';
    if(!english&&!translating)return;
    observer?.disconnect();
    localizeUI(document.body);
    translating=english;
    if(english){
      observer??=new MutationObserver(translateChanges);
      observer.observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true,
        attributeFilter:['aria-label','title','placeholder']});
    }
  }
  return {systemEnglish,systemText,localizeUI,syncLanguage};
}
