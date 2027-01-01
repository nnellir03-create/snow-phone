# 账号版自主唤醒

自主唤醒在账号运行时中执行，沿用 Fastify 账号网关、原站点和现有消息保存流程。固定间隔和自然节律独立开关，均需角色主动联系权限和带时间的有效对话。两者都关时不调度。仅开自然节律时，只有获准自主唤醒的角色参与。两者都开时，获准角色只走自然节律，其余角色按固定间隔判断。关闭固定间隔保留原分钟数。已启用自主唤醒的角色可独立获准调整节律和安排回访。关页运行还需要有效登录和匹配当前模型的已授权后台密钥。

## 头像下的心声

账号版沿用角色主动联系权限和固定间隔或自然节律开关。没有独立开关。头像下方的重点色气泡沿用“正在输入”的圆角和双圆点形状，气泡为 40 × 28 像素，位于头像中线右侧约 10 像素，内部三个白点水平居中并依次轻跳，关闭动效或要求减少动态效果时保持静止，连接点在上方。点击后气泡隐藏，展开宽度最多 226 像素的无边框重点色卡片，连接点位于卡片上沿偏右处。卡片向右下方偏移并浮在聊天文字上方，展开和更新时双方消息的颜色、透明度与位置均不变。直接点击卡片收起，气泡恢复。系统要求减少动态效果时不播放展开动画。首次收到完整有效的心声前不显示气泡或占位文字。关闭唤醒或撤销权限后隐藏。每个角色只保留最近一条心声和服务端更新时间，不加入聊天记录，也不写入私聊的 thought、perspective、wish。

普通唤醒、关页唤醒和获准的感知联系在原有决定里附带角色此刻没说出口的一句第一人称想法（`heart.first`），最多 100 字，省略动作和推理过程。兼容旧心声的 `third` 字段，仍校验合计长度，页面只显示想法和本地时间（`HH:mm`）。点聊天空白处收起卡片并保留三点入口。用户向该角色发送的私聊消息保存成功后，此前的心声卡片和三点一起消失。草稿、失败的发送、历史消息的衍生配图、通话记录及角色发来的主动消息或回复都不会清除心声。[轮询](../server/src/core/timed-work.ts)对照该角色已保存的发送记录，失效时只返回旧心声时间。刷新、重进聊天和延迟回包不会恢复旧心声。[新心声](../frontend/conversation.js)可以正常显示。沉默时可以原位更新。习惯打卡不参与。没有额外模型请求或场景 Token 上限。缺失、超长或格式错误的心声不覆盖上次内容，也不丢弃有效消息。前台收到完整结果后刷新，后台结果通过现有定时检查同步。

本地合成验收使用 Docker、Node 24.13.0、npm 11.20.0、Playwright 1.58.2 和 Chromium 1208。两份锁文件分别执行 npm ci，npm --prefix server run build 和改动文件 ESLint 均退出 0。node --test --test-concurrency=1 的唤醒回归 233 项、语言与工具 60 项、最终重测 wake-media、wake-sense-flow、wake-flow 共 30 项，均退出 0，无跳过。最初两个新增用例失败，修复后通过。语言与工具首轮有两次 Chromium 启动崩溃，隔离重跑通过。未验证远端 CI、真实模型与真机。

气泡样式复测沿用上述环境。node --test --test-concurrency=1 运行 wake-media、wake-flow、chat-message-browser 共 20 项通过，无跳过，退出 0。中途 Chromium 启动崩溃一次，重跑通过。ESLint 与 320 × 568 视口下的百字滚动检查均退出 0。

右移和加厚后单独重测 wake-media，首次 Chromium 启动失败一次，重跑 3 项全部通过，退出 0。

私聊上翻时，输入框右上方显示 38 × 28 像素的椭圆按钮，双下箭头缩至 16 像素，点击区域保持 49 × 36 像素，点击后回到最新消息并隐藏，保留草稿。该按钮不依赖唤醒权限。沿用上述 Docker 环境和命令，wake-media、wake-flow、chat-message-browser 共 21 项通过，退出 0，ESLint 和预览检查退出 0。

外观最终复测使用同一 Docker 环境和命令。21 项中 20 项通过，1 项 Chromium 启动崩溃，退出 1。按名称单独重跑关页唤醒用例通过，退出 0。ESLint 和手机预览通过，退出 0。

空心声回归使用同一 Docker 环境，wake-media 首次复现 1 项失败，退出 1。修复后 node --test --test-concurrency=1 运行 wake-media、wake-flow、wake-sense-flow、wake-model 共 64 项通过，无跳过，退出 0。改动文件 ESLint 退出 0。

独立复审回归使用 Docker、Node 24.13.0、npm 11.20.0 和合成数据。第一轮用 node --test 复现 7 项失败（84 项中通过 77 项，退出 1），修复后这 7 项通过。第二轮复现历史顺序、超长轮次及旧测试配置缺少上界等 6 项失败。修复后用 node --test --test-name-pattern 在 character-wake、wake-context、wake-reliability 中复跑相关 12 项，全部通过，退出 0。

## 主动消息与私聊设置

固定间隔、自然节律和感知事件保留各自的授权与触发条件。账号页收到两项到期任务时分别发起感知和主动联系，先完成的先保存。账号页共用私聊的短讯风格、拆泡开关、最大回复条数、表情包目录、主动语音和配图设置。设置了读取轮数时，模型按私聊轮次读取上下文。未设置轮数时保留按保存顺序排列的最近 12 条候选消息。模型按顺序看到最近的对话和各条用户气泡，可以顺着原话题聊，也可以自然开启新话题。请求过长时仅裁剪出站副本，先舍弃可选背景，再按整轮移除较早的历史，保留触发信息。最近的拒绝记录仍在本地校验。文字请求沿用全局模型参数，移除场景独有的输出上限。未设置全局上限时，允许省略的协议不传上限，Anthropic 原生协议沿用客户端默认值。设有每日 Token 硬限额时，派发前按请求大小和全局输出上限、协议默认值或已配置的上下文窗口预留费用。无法确定上界或余额不足时暂停派发。生成图片和语音前、采用结果时及恢复草稿时复核来源权限。

前台收到模型选择的媒体后，先保存文字，再用当前角色音色或参考图生成。关闭相应开关或撤销权限后不再采用媒体。恢复未确认的主动消息时只恢复文字和有效的表情包，不自动重发付费请求。关页后台可发送文字，并可随同一次判断给桌面留言板留言。账号版独立留言不会向模型发送私聊原文，服务端在本地检查近期拒绝和隐私要求。依赖当前用户消息的操作仍需对应的私聊来源和授权。

情侣空间的亲密邀请由角色自行选题，选择邀请用户用文字或照片回答。当地时间 17:00 后，[页面定时检查](../server/src/core/timed-work.ts)会补齐当天尚未发起的邀请，不补往日。账号版和本地页自动补发及忙碌重试都核对该角色的主动联系权限，未授权时不会自动发起。账号版在[列出任务](../server/tests/account-timed-work.test.mjs)时检查角色授权，自动预约会记下来源，供[派发前](../server/tests/timed-app-events.test.mjs)和[离页恢复](../server/tests/web-recover-timed.test.mjs)再次核对。账号版在保存自动预约时遇到撤权，若尚未发出请求且伴侣、关系及当日预约仍一致，会恢复原邀请并保留最新花园。原本没有邀请时，明确写回仅含当天日期的空记录，避免 SQLite 合并时保留已撤销的预约。手动请求仍可重试已确认未发出的请求。中途撤权后不会因为等不到结果而自动重发已派发的请求。见[页面重试回归](../server/tests/timed-page-retry.test.mjs)。网页关闭时，[后台调度](../server/src/core/wake-worker.ts)仅对已接受且当前选中的伴侣运行，需有效的已授权后台密钥、后台唤醒和该角色的唤醒与主动联系授权，遵守静默时段和请求、Token 预算。邀请单独计费，前后台共用同一角色当天的派发记录。后台连接前失败可由前台补发，已派发的请求不重放。页面重新打开、伴侣切换、撤权和跨日均会触发有效性检查。历史原文和记忆遵循角色读取权限。

### 账号版独立留言

桌面留言写给用户。角色可以说出心里想让对方知道的话，分享让自己想起对方的事，或在确有依据时留一句叮嘱。当前活动只作背景。独立留言、私聊附言和定时留言共用这条[写作指令](../server/src/prompts.ts)。花园保留自由观察的写法。见[各入口测试](../server/tests/desktop-note-voice.test.mjs)。

[定时查询](../server/src/core/timed-work.ts)和[已授权后台](../server/src/core/wake-worker.ts)共用[留言判断](../server/src/core/independent-notes.ts)。前台根据任务调用 `POST /api/v1/b2/note-evaluate`，只提交任务类型、角色、日期和设备时区。服务端按唤醒设置中的时区重新核对日期，直接保存后返回业务版本。浏览器用该版本同步结果，离开页面不会恢复旧请求。

当前桌面角色需要全局唤醒、角色唤醒和主动联系权限。花园还需已接受的关系、梦境花园和花园读取授权。无需聊天记录、预约或自然唤醒命中。从角色授权起等待 15 分钟，首次检查落在静默时段时可延后。之后每类请求各自退避 2 小时，角色沉默时可选择在 2 至 24 小时后重新判断。已开始的尝试在唤醒库中留存时间，前后台和重启后共用。请求使用已配置的文字模型，遵守静默时段、角色静默、暂停状态和账号请求及 Token 预算。私聊可中断生成。前台等同轮邀请、习惯、感知和主动联系结束后再判断留言。后台先处理原有主动联系和邀请，再检查留言。留言不领取聊天机会，不写聊天记录，不发聊天通知。

[写入检查](../server/src/business/note-window.ts)按账号、角色和类型分别计算，花园每日最多一条，桌面每日最多两条。每次成功后该类冷却六小时，跨午夜仍有效。模型参考角色资料、当地时间、获准读取的当前日程、对应的花园状态和同类近七天内容，自行决定此时留言或保持沉默。未送达、重复、取消和失败均不计入成功次数，实际发出的请求仍可能计费。错过的时段只重新判断当下，不补发昨天的内容。照料、赠种和水母邀请无需附带便签。已保存的桌面计划按配置时区判断到点和过期，未配置时按设备时区判断。当天已有桌面留言时，旧计划入口不会再付费生成内容。服务端在建立事件和最终派发前均按角色与配置时区复核当天成功记录，删除留言不会恢复生成机会。已有成稿仍可按剩余额度、冷却和去重规则发布。

相关回归见[额度和重复](../server/tests/note-window.test.mjs)、[账号前台](../server/tests/web-independent-notes.test.mjs)及[关页后台](../server/tests/wake-service.test.mjs)。

### 本地复验

基线为账号站发布提交 `fb5800b` 的本机源码包。本次仅使用 Docker、合成账号、全新浏览器上下文和模拟上游。Node 24.13.0、npm 11.20.0、Playwright 1.58.2、Chromium 1208。根目录和 server 目录的 `npm ci --no-audit --no-fund`、`npm --prefix server run build` 与改动前端 ESLint 均退出 0。

旧实现定向检查 97 项中 7 项按预期失败，退出 1，覆盖场景专属输出上限。开发时 Chromium 临时目录不可写、一次浏览器启动崩溃和一次未命中自然唤醒定时任务分别复查。改用容器可写的临时目录，保持原断言和超时。已修正旧调用方缺失最近记录时的兼容处理及合成消息夹具。

以下三组分别通过 263、3、125 项，退出码均为 0，无跳过。最后一组覆盖整理后的提示选择和花园校验，与首组重叠。未执行 GitHub CI、部署或真实模型调用。

```sh
export TMPDIR=/tmp TEMP=/tmp TMP=/tmp
node --test --test-concurrency=1 server/tests/chat-context.test.mjs server/tests/wake-sense-flow.test.mjs server/tests/wake-context.test.mjs server/tests/wake-contact-grants.test.mjs server/tests/wake-model.test.mjs server/tests/wake-flow.test.mjs server/tests/wake-media.test.mjs server/tests/wake-recovery.test.mjs server/tests/board-vision.test.mjs server/tests/dream-garden.test.mjs server/tests/wake-gateway-flow.test.mjs server/tests/outreach-workflow.test.mjs server/tests/prompt-compact.test.mjs server/tests/web-chat-media-exit.test.mjs server/tests/web-recover-media.test.mjs server/tests/wake-reliability.test.mjs server/tests/wake-budget.test.mjs
node --test --test-name-pattern="pending (missing|due|unknown) note" tests/behavior-settings.cjs
node --test --test-concurrency=1 server/tests/dream-garden.test.mjs server/tests/wake-sense-flow.test.mjs server/tests/outreach-workflow.test.mjs server/tests/wake-contact-grants.test.mjs server/tests/wake-model.test.mjs
```

## 独立开关回归

2026-12-29 在 Docker 中使用 Node v24.13.0、npm 11.20.0、Playwright 1.58.2 和 Chromium r1208。两份锁分别执行 `npm ci --no-audit --no-fund`、`npm --prefix server ci --no-audit --no-fund`，退出 0。基线加上固定间隔关闭的浏览器用例后，`node --test --test-name-pattern=fixed= server/tests/wake-flow.test.mjs` 为 1/2，退出 1，关闭组未完成私聊排期。首次隔离环境缺少运行文件，断网也使 Chromium 离线。初轮 198/205，补齐运行文件并恢复浏览器联网状态，模型仍由本地夹具提供。

`npm --prefix server run build`、`node --test --test-concurrency=2 server/tests/wake-*.test.mjs` 均退出 0，209/209。滑块调整后，对 wake-ui、wake-flow、wake-gateway-flow、wake-contact-grants 四个测试文件执行同一测试命令，18/18，退出 0。两轮均无跳过。四个改动的前端文件通过 ESLint，退出 0。未验证 GitHub CI、真实模型和真机推送。

## 一轮需要几次模型请求

| 场景 | 调用次数 | 在哪里完成 |
|---|---:|---|
| 读设置、检查时间、授权、勿扰、去重、自然概率未命中 | 0 | 本地代码和 SQLite |
| 普通私聊，角色同时安排一次未来回访 | 1 | 原私聊回复附带可选控制，排期不额外计次 |
| 回访到期，同一角色有多条可合并计划、日历或提醒 | 1 | 先汇总，再由一次决策决定是否联系、生成文字并可调整后续计划 |
| 模型决定静默 | 1 | 已完成判断，不再请求一轮解释 |
| 确认消息、重新打开页面、恢复已受理的纯文字结果 | 0 | 校验已有结果和业务版本，写入或读回 |
| 停机、停用或勿扰时错过自设计划 | 0 | 保留事实，下一次正常运行附带告知，不另起请求 |

这里统计发往文字模型的请求。网页与本机服务器之间的定时查询、业务读取和保存另外计算。私聊与未来回访发生在不同的时间。不同角色各用自己的权限和上下文，习惯打卡等已有独立发送约定按原规则执行。

## 通路图

```mermaid
flowchart TD
  A["✓ W6 角色授权、会话、有效对话"] --> B{"自然节律和角色授权均开启？"}
  B -->|否| C{"固定间隔已开启？"}
  C -->|是| Fixed["按分钟间隔判断"]
  C -->|否| Z
  B -->|是| D["✓ W4 读取已授权来源"]
  D --> E["✓ W1 本地演算自然概率"]
  D --> F["✓ W3 自设计划、日历、提醒、感知"]
  G["✓ W2 角色节律和来源控制"] --> E
  G -->|仅控制外部来源| F
  E -->|未命中| Z["结束 · 0 次模型请求"]
  E -->|命中| H{"✓ W7 到期时和当前均可执行？"}
  F --> H
  H -->|否| I["丢弃自然机会，精确事件留记录"]
  I -->|自设计划| P["下次正常运行告知，确认已展示项"]
  H -->|是| J["同类请求去重、复核授权"]
  J -->|确定未发出| I
  J -->|允许发送| K["✓ W5 一次模型决策"]
  K -->|可选调整| G
  K -->|静默| L["记录结果，不请求第二轮"]
  K -->|生成文字| M{"复核会话、来源与权限"}
  M -->|仍有效| N["前台按原流程保存，关页后台保存纯文字"]
  M -->|已失效| X["丢弃结果，不重放"]
  N --> O["✓ W8 页面恢复、重启、去重读回"]
```

## 聊天火花与主动联系

账号版普通新私聊按当前账号、角色和原始用户消息核验[火花事实](API.md#聊天火花)。历史重生不注入后来的火花状态。[主动联系](../server/src/core/account-jobs.ts)仅在原有唤醒获准后，在当次上下文预算内附上本角色的 `chatSpark`，由角色自行决定是否提及。没有额外定时器、模型调用或固定提醒文案。

开启时间感知、火花仍在且今天尚未续上时，从 22 点开始提供距次日的剩余分钟数，最后半小时附加 `lastHalfHour`。若主动联系的本地日期和时分与火花时区不一致、当天已聊或关闭时间感知，则省略这些时间信息。原有自然和固定唤醒、静默与勿扰、后台授权、并发及预算规则继续生效。见[晚间边界与静默决策回归](../server/tests/chat-spark.test.mjs)。

## 执行规则

- [自然节律](../server/src/core/wake-policy.ts) 的基础率为每小时 1.5。短期恢复、快慢随机波动和来源影响共同决定当前速率，默认范围每小时 0.15 到 8。一次评估的概率为 `1 - exp(-rate × elapsedHours)`。低频使用 0.25 倍速率和 90 分钟最小间隔，静默使自然机会为零。自定义档保存完整参数，控制到期恢复正常档。中断超过两分钟不追算。确认未发出的请求不会产生新冷却。
- [业务来源](../server/src/business/wake-input.ts) 提供近期互动、连续未回复、花园待办和已确认关心回执。日程模块对明确活动提供数值，含混或缺失时保持中性。角色自述意愿范围为 0.5–1.5。来源系数 1 表示原影响，0 移除该影响，最高 2。自然静默不阻断精确事件。
- 自设回访保存绝对时刻和原备注。当前实现接受 1 分钟到 365 天的延迟，最多 32 条待执行计划。日历沿用原表单，无新增开关。关联角色的标题以「提醒：」「提醒我：」「[提醒]」或英文 `Reminder:` 开头时按提醒处理，兼容已有 `reminder: true` 或 `kind: "reminder"`。仅改变分类不会让同一次事件重发。日历唤醒本身不携带原始标题、备注或用户通知内容。感知仍需配对、授权和前台事件通路。
- [时钟](../server/src/core/timed-work.ts) 列表不领取计划。[实际执行](../server/src/core/account-jobs.ts) 检查到期时刻及当前授权、来源与勿扰。两分钟为轮询迟到容差。确定未发出的自设计划保留为错过，已发出但结果不明时不重试。模型可以在下一次正常运行读到错过的计划、备注和延迟。默认合并提供所有记录。长上下文优先当前触发和近期对话，仅确认实际送入成功决策的记录，余下的留待后续正常运行。
- [角色控制](../server/src/core/wake-model.ts) 采用同轮读取。当前控制和最近三次运行结果分开投影，未增加第二轮查询模型的工具。关闭时间感知时只给相对时间。角色看不到内部随机量和计算阈值。私聊由 `finish_private_reply` 附加一条可选控制，主动和独立感知可在普通发送或静默决策中附加一条。无控制授权时普通私聊省略相关指令。可独立验证的正常回复可以保留，错误的可选时长不落库。越权、敏感数据和混合写入仍被拒绝。
- [后台调度](../server/src/core/wake-worker.ts) 每 30 秒检查一次，网页最近活动后的 75 秒内优先交给前台。已获准发出的后台请求不会仅因重新打开页面而丢弃，权限撤销仍会阻止保存。恢复页面复用原定时查询的业务版本，合并可验证的新增主动消息和留言。若当天邀请仅保留日期，恢复时也可合并后台生成的邀请或失败状态。已有预约或本地邀请修改仍受冲突保护。见[休眠恢复回归](../server/tests/web-recover-timed.test.mjs)。通知沿用[原推送通路](NOTIFICATIONS.md)。
- [离页恢复](../frontend/task-recovery.js) 按原账号、角色、业务版本、结果和权限复核已受理的纯文字消息。并行的闲时请求若实际使用感知，还要复核感知授权。来自同一角色和同一业务版本的闲时与感知消息可在同一恢复页面按任一顺序送达，前提是期间只有第一条消息的确认写入。混合操作或其他并发修改仍走原有任务查看与冲突处理。角色主动消息恢复送达后，保留对应头像心声。

### 生成完成后的保存

- [前台唤醒和感知](../frontend/account-contact.js)等当前页面已开始的保存结束，再核对用户、角色、权限、会话和近期消息。唤醒、感知、合并打卡和附带日程或日记在提交前还会按事务使用的最新版本核对来源。[另一页撤权或同一会话出现新消息](../server/tests/contact-source.test.mjs)会阻止过期结果落库，无关笔记仍可保留。[合并打卡](../frontend/habits.js)遇到保存失败时保留等待回执期间新增的打卡。
- [普通私聊](../frontend/persistence.js)从[首次提交](../server/tests/private-save-source.test.mjs)开始核对原会话、用户、角色、开关、权限和消息。仅在服务端明确返回 `409 business_generation_conflict` 且来源仍一致时补交一次原气泡及有效的附带留言。若同一角色的独立留言抢先写入，且原会话、权限、原消息反应和心声仍与生成前一致，普通回复可保留本轮气泡、合法表情反应和新心声，舍弃本轮可选的附带留言。没有附带留言的回复也会执行相同核验。其他心声或表情冲突、重新生成、工具操作、撤回和未确认的请求不自动补交。保存没有确认时先核对回执，重新请求模型可能再次计费。
- 上传头像或聊天图片后，页面可能仍持有图片内容，账号库已保存媒体引用。[账号存储桥接](../ai/sqlite-page.js)只在打开页面和本页提交得到确认时，在内存中记录媒体引用、本页对应值及所属记录版本。另一页替换同一位置的图片时，即使引用相同，也会按记录版本阻止旧回复写入。校验复用已读的账号记录，不下载历史图片，不增加本地持久化。聊天壁纸按原图内容核对，主题色不参与消息来源核对。
- [恢复已完成的任务](../frontend/task-recovery.js)时，在保存锁内核对当前业务版本下的持久化记录，只有原文及回复与当前消息匹配才补报保存成功。校验覆盖[私聊和附带留言](../server/tests/web-recover-chat.test.mjs)、[主动唤醒](../server/tests/wake-recovery.test.mjs)、[感知与打卡](../server/tests/sense-browser.test.mjs)及[日程和日记](../server/tests/daily-flow.test.mjs)。

## 接口与存储

账号版的 `toggle0` 控制固定间隔。首次手动切换时，页面提交 `splitFixed`，服务端按修改前的开关状态保留旧自然节律的有效授权。已关闭旧总开关的账号不会因升级或开启固定间隔而自动恢复自然节律。明确保存自然节律设置后，该配置独立生效。首次读取不回写设置。

设置入口为「设置 → 通用设置 → 主动唤醒 → 自然节律与角色权限」。在角色资料的「角色权限 → 自主唤醒与记录」可查看节律、历史与计划，取消未到期计划。撤销安排权限前确认清除该角色的待执行和未告知计划。记录区刷新保留未保存表单。

[同源接口](../server/src/core/wake-service.ts) `POST /api/v1/b2/wake-v2` 沿用登录、Origin、CSRF 和账号隔离。空对象读取设置，`role` 读取指定角色。写入 `settings` 或密钥带回 `revision`，写入角色 `grants` 带回 `roleRevision`。旧快照冲突返回 `wake_changed`，页面重新读取供核对。取消操作只接受指定角色的待执行 ID。接口不允许替角色新建控制。

页面没有每日请求或 Token 限额选项，新配置默认不设上述限制。后端兼容已有部署显式设置的 `dailyRequests` 和 `dailyTokens`，省略时保留原值，单项 `null` 代表无该项限制。最终发送检查通过时才记账，收到有效用量后按总量与分项之和的较大值校正。未知用量保守保留。现有部署策略暂停主动决策时不会向普通私聊返回限额错误。

后台只可新授权共用当前文字模型 API Key。已有独立密钥原地保留，页面只显示旧授权状态，不提供输入或选择。有效的旧授权可继续运行。关闭后台或总开关后，再次启用后台须主动授权共用。用户也可直接移除旧密钥。勾选授权后保存才会向当前获准的文字模型发出一次简短测试，测试和关页运行都可能计费。测试只发送固定探测文本。验证失败、配置版本变化或会话失效均不替换原密钥。共用模式保存授权时的加密副本，更改设备密钥后需重新授权。授权失败不会切换到其他密钥。后台返回认证失败、无权限、需付费或找不到模型与接口时，设置显示最近错误及时间并暂停关页运行，重新验证后恢复。关闭运行保留密钥，勾选移除并关闭关页运行可删除副本。

首次显式保存才创建 `wake-v2.sqlite3`。重生防重标志与控制变更在同一数据库事务内提交，单角色清空不影响其他角色。后台密钥加密绑定账号路径、配置、地址、协议和模型，省略保留，空串删除，绝不回显。跨账号存档不转移授权、计划、密钥和用量。私有恢复材料见[部署说明](DEPLOYMENT.md)。

## 与记忆和花园版本的集成

基于 [PR #52 的 c268ecc](https://github.com/nnellir03-create/snow-phone/commit/c268ecc68559867a23c202331a82b1711d9a9657)。复用[网页装配](../frontend/start.js)、[设置与角色记录](../frontend/preferences.js)、[定时检查](../frontend/timed-work.js)和[结果恢复](../frontend/task-recovery.js)。保留现有入口、会话续期和消息保存锁。

- 普通私聊在同一轮内可使用已授权的引用、反应、命名表情包和排期。只读请求及重复查询不附带排期信息。排期时长错误时单独验证可见回复。
- 梦境花园已启用且允许读取时，尚未完成的当日共同照料目标可以影响自然节律。读状态不会启动到访、照料或额外调用模型。保留旧花盆的原时段规则。

## 本地验收

- [x] W1–W3　[节律、控制、精确计划](../server/tests/wake-policy.test.mjs)及[停用窗口](../server/tests/wake-contact-grants.test.mjs)
- [x] W4　[来源和去重](../server/tests/wake-input.test.mjs)、[日历表单至聊天](../server/tests/wake-calendar-flow.test.mjs)、[真实合成设备配对与合并](../server/tests/wake-sense-flow.test.mjs)
- [x] W5　[三协议、授权、取消与回复容错](../server/tests/wake-model.test.mjs)、[长上下文和请求计数](../server/tests/wake-context.test.mjs)
- [x] W6　[设置、并发保存、到期展示与草稿保护](../server/tests/wake-ui.test.mjs)
- [x] W7　[领取、发送边界、勿扰、重启及用量](../server/tests/wake-service.test.mjs)
- [x] W8　[浏览器前后台](../server/tests/wake-flow.test.mjs)、[关闭或冻结后恢复与双页面首次启动](../server/tests/wake-recovery.test.mjs)、[真实网关与零连接自动调度](../server/tests/wake-gateway-flow.test.mjs)

### 对齐 #52 后的验证

Docker 隔离环境使用 Node 24.13.0、npm 11.20.0、Playwright 1.58.2 和 Chromium r1208。源码只读，使用空的依赖卷和编译卷、合成账号与本地模型。挂载点和卷权限调整后，按下节两份锁文件的安装命令执行，安装、TypeScript 构建和 ESLint 均退出 0。

- 服务端组 558/558、私聊工具组 284/284、入口与存储组 33/33，均退出 0。补测先重现只读历史、重复查询、错误排期与表情包共存、梦境花园待办遗漏，再验证修复。
- 浏览器与前端组 127/131，退出 1。四个失败均为 Chromium 启动时的 SIGSEGV。原用例在新容器单独重跑 3/4，退出 1。余下的聊天恢复用例随完整恢复文件、网关及唤醒通路复跑 38/38，退出 0。所有失败用例均已通过，断言和超时不变。两个前端测试组有重复。
- [首轮 PR 检查](https://github.com/nnellir03-create/snow-phone/actions/runs/52127912412)中，服务端第 4 组的定时器夹具缺少后台消息订阅接口。Docker 原样复现 0/1，退出 1。补齐夹具后原用例 1/1，相关定向组 26/26，ESLint 及测试均退出 0。三个时序均断言只绑定一次，恢复消息只刷新对应聊天，不引入额外轮询。

```sh
node --test --test-concurrency=2 --test-reporter=spec \
  server/tests/wake-agent.test.mjs server/tests/wake-budget.test.mjs server/tests/wake-contact-grants.test.mjs \
  server/tests/wake-context.test.mjs server/tests/wake-gateway-flow.test.mjs server/tests/wake-input.test.mjs \
  server/tests/wake-policy.test.mjs server/tests/wake-reliability.test.mjs server/tests/wake-sense-flow.test.mjs \
  server/tests/wake-service.test.mjs server/tests/account-timed-work.test.mjs server/tests/account-jobs.test.mjs \
  server/tests/account-task-sessions.test.mjs server/tests/timed-app-events.test.mjs server/tests/sense-chat.test.mjs \
  server/tests/sense-memory.test.mjs server/tests/sense-device.test.mjs server/tests/memory-privacy.test.mjs \
  server/tests/dream-garden.test.mjs server/tests/turn-recall.test.mjs server/tests/turn-recall-details.test.mjs \
  server/tests/recall-pipeline.test.mjs server/tests/outreach-single.test.mjs server/tests/outreach-apps.test.mjs \
  server/tests/outreach-workflow.test.mjs server/tests/core-language.test.mjs server/tests/prompt-compact.test.mjs \
  server/tests/notification-events.test.mjs server/tests/time-awareness-tool.test.mjs server/tests/task-recovery-lease.test.mjs
node --test --test-reporter=spec \
  server/tests/wake-model.test.mjs server/tests/combined-reply.test.mjs server/tests/app-snapshot.test.mjs
node --test --test-concurrency=1 --test-reporter=spec \
  tests/account-settings.test.cjs tests/desktop-startup.test.cjs tests/persistence.test.cjs \
  tests/storage-compat.test.cjs tests/dream-garden.test.cjs tests/music-entry.test.cjs
node --test --test-concurrency=1 --test-reporter=spec \
  tests/frontend-modules.test.cjs server/tests/wake-ui.test.mjs server/tests/wake-flow.test.mjs \
  server/tests/wake-calendar-flow.test.mjs server/tests/wake-recovery.test.mjs server/tests/web-recover-chat.test.mjs \
  server/tests/web-manual-save.test.mjs server/tests/web-timed-session.test.mjs server/tests/web-dream-garden.test.mjs \
  server/tests/role-chat-recovery.test.mjs
node --test --test-concurrency=1 --test-reporter=spec \
  server/tests/web-recover-chat.test.mjs server/tests/wake-flow.test.mjs server/tests/wake-calendar-flow.test.mjs \
  server/tests/wake-recovery.test.mjs server/tests/wake-ui.test.mjs server/tests/task-gateway-chat.test.mjs
node --test --test-reporter=spec --test-name-pattern="delayed opening check" server/tests/account-idle-window.test.mjs
node --test --test-concurrency=1 --test-reporter=spec \
  server/tests/account-idle-window.test.mjs server/tests/timed-page-retry.test.mjs \
  server/tests/web-timed-session.test.mjs server/tests/wake-recovery.test.mjs
```

### 对齐前的独立分支

在 Docker 29.9.2 的隔离容器中使用 Node 24.13.0、npm 11.20.0、Playwright 1.58.2、Chromium 145.0.7632.6。使用合成账号、全新浏览器上下文和本地模拟模型。两份锁文件安装、TypeScript 构建和 ESLint 均退出 0。以下命令在容器内项目根目录执行。

```sh
npm ci --no-audit --no-fund --prefer-offline --fetch-retries=1
npm --prefix server ci --no-audit --no-fund --prefer-offline --fetch-retries=1
npm --prefix server run build
npm run lint
node --test --test-reporter=spec server/tests/account-browser.test.mjs
node --test --test-concurrency=2 --test-reporter=spec \
  server/tests/wake-*.test.mjs server/tests/account-data.test.mjs server/tests/accounts.test.mjs \
  server/tests/account-reopen.test.mjs server/tests/account-timed-work.test.mjs server/tests/account-idle-window.test.mjs \
  server/tests/account-jobs.test.mjs server/tests/account-task-sessions.test.mjs server/tests/agent-runtime.test.mjs \
  server/tests/outreach-single.test.mjs server/tests/outreach-apps.test.mjs server/tests/outreach-workflow.test.mjs \
  server/tests/sense-chat.test.mjs server/tests/sense-memory.test.mjs server/tests/sense-device.test.mjs \
  server/tests/memory-privacy.test.mjs server/tests/combined-reply.test.mjs server/tests/core-language.test.mjs \
  server/tests/prompt-compact.test.mjs server/tests/notification-events.test.mjs server/tests/task-gateway-chat.test.mjs \
  server/tests/role-chat-recovery.test.mjs server/tests/time-awareness-tool.test.mjs server/tests/task-recovery-lease.test.mjs \
  server/tests/web-chat-exit.test.mjs server/tests/web-recover-chat.test.mjs server/tests/agent-page-lifetime.test.mjs \
  server/tests/web-media-start.test.mjs server/tests/web-manual-save.test.mjs server/tests/timed-app-events.test.mjs \
  server/tests/business-apps.test.mjs server/tests/business-profiles.test.mjs
```

对齐前共验证 47 个文件的 747 个不同用例。账号浏览器组 10/10 通过，退出 0。其余 46 个文件并行执行为 736/737，退出 1。唯一失败发生在 Chromium 启动阶段（SIGSEGV），尚未进入页面断言。用同一构建单独执行 `node --test --test-reporter=spec server/tests/task-gateway-chat.test.mjs`，包括该用例在内的 6/6 均通过，退出 0。未改断言或超时，未将重复执行计入总数。

复审先重现断点再修复。同一角色的三条计划同时到期，原实现连续轮询会发出三次模型请求。修复后连续轮询三次，只发出一次请求，保留三条备注，只写入一条消息。日历表单生成的事件标识也已通过实际领取和消息读回验证。

早期运行中出现过浏览器启动异常。禁用容器网络使浏览器处于离线状态，相关任务未执行（728/736）。常规网络下的一次并行运行遇到两个 Chromium 进程崩溃（734/736），原用例单独重跑 8/8 通过。串行复跑（735/736）另行暴露双页面首次建立会话时的 403。已用专门用例复现，并在支持 Web Locks 的浏览器中按账号串行建立会话。恢复组 7/7 通过。上述失败轮次退出 1，独立复测退出 0。最终验收使用常规 Docker 网络模式，模型与账号传输仍用本地夹具。

本地验证未使用真实供应商、真机锁屏或公网推送，未重复运行全量本地回归。远端 CI 以对应 PR 最新提交的检查为准。未合并或部署。

### B 主动投递

前台、离页恢复和后台用首泡 ID 作为 deliveryId，同次主动消息按顺序原子追加，共用 SQLite ordinal。单条旧记录沿用原语义。

### D 唤醒交接

前台首次在线优先 75 秒，持续轮询同一角色同一次评估的等待期不再延长。后台仅在已有授权下接手，最多并发两名角色。最近评估和派发单独记录时间与类别。

### E 账号邀请空态

账号空态只显示邀请历史，保留自动补发、实际邀请、处理中和错误状态。本地版仍保留原按钮。

前台每分钟检查，连续在线不会延长首次 75 秒优先期。同一角色收到待办后有 15 秒领取时间，两端各最多并发两个角色。前台连接在派发前明确失败时，已获授权的后台可接手原机会，不受新页面优先期阻挡。再次校验角色、授权、来源、模型绑定、预算和时效。精确机会迟到超过 120 秒不派发。前台交还记录仅保留在当前进程，重启不重放。

已派发后连接或响应正文中断记为结果未知，不自动重试。完整返回的无效内容、保存失败与主动沉默分别记录。多泡整轮共用一次派发和降频，删除首泡后剩余气泡仍算一轮。邀请始终是独立卡片。账号页在当地 17 点后仍可按原授权补发当天邀请，前台沿用本机文字模型设置。
