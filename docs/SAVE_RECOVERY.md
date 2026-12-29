# 账号版并发保存验证

问题复现基线为账号站 #58（`81893cd`，`ui9-e432b0dab2bf`），发布集成基线为 #59（`d272ed8`，`ui9-497556163852`）。历史账单可能显示生成成功但对应的到访记录缺失。旧账单没有保存原因，无法据此断定具体触发条件，也无法从计量数据还原原文。

## 复现与处理

| 路径 | 合成账号上的操作和结果 |
| --- | --- |
| [花园到访](DREAM_GARDEN.md#触发与保存) | 在生成期间保存另一条笔记或收到自动消息，旧代码会在本页停止提交，或因跨页版本过旧收到 409。现在等待在途保存，只提交已核验的目标花园。只有服务端明确返回未消费凭据的版本冲突时才允许重新核对并补交一次，不重复请求模型。目标改变、拒绝、撤权、过期或第二次冲突均停止。 |
| [每日照料](../server/tests/web-dream-garden.test.mjs) | 照料前同步版本。某个角色的花盆已变化时跳过该角色，后续角色仍能照料。整个流程不调用模型。旧情侣记录中已有的字符串 `date` 只能原值保留，不能新增或篡改。 |
| [双页备忘录](../server/tests/notes-concurrent.test.mjs) | 两个页面分别新建第一条笔记。原先缺少列表时，两个请求都成功但后一次会删除前一条。现在按编号合并，分别验证缺少列表、空列表和已有笔记，并核对 SQLite 结果。额外检查明确删除和同编号不同内容的冲突。 |
| [Token 账单](../server/tests/token-bill.test.mjs) | 服务端确认花园事务提交后即可标为已保存。只传固定原因码，区分冲突、权限、超时、数据、存储、取消和未知原因。写入发出后失联只查原回执，无法核实时保持待确认。回执缺失不会触发第二次写入。 |
| [普通私聊和留言](../server/tests/web-recover-chat.test.mjs) | [首次提交](../server/tests/private-save-source.test.mjs)也核对另一页改写的原消息、角色和留言目标。普通新回复遇到明确的版本拒绝，仅在账号、来源、角色、权限、会话和留言目标仍匹配时复用原回复一次。另一角色的并发消息及撤回不会被失败回滚覆盖。核实最新持久化记录后才能补报成功。 |
| [主动消息](../server/tests/agent-wake-actions.test.mjs)、[日记和日程](../server/tests/daily-flow.test.mjs)、[感知和打卡](../server/tests/sense-browser.test.mjs) | 实测同页无关保存与消息并发、撤权、合并打卡、随附便签与日程、原页重试和恢复通知。保留授权和来源检查。 |
| [自动换头像](../server/tests/avatar-concurrent.test.mjs) | 生成期间另存笔记不再丢失结果。本页或另页改写原消息、撤回、关闭开关、替换头像或变更角色资料时放弃旧结果。 |
| [购物外卖和笔记](../server/tests/shop-note-tools.test.mjs)、[日历和社交工具](../server/tests/tool-save-boundaries.test.mjs)、[其他工具回执](../server/tests/role-tool-receipt.test.mjs) | 真实页面验证下单、礼物、署名笔记、朋友圈和主题。用工具函数和事务回执测试日历、共享笔记追加、共读、情侣问答、收藏、花园动作、论坛、钱包和歌单。商品、授权或确认对象改变时保留原有拦截，不能自动重放消费、代发或用户确认操作。 |

## 本地验收

在独立 Docker 容器中使用 Node 24.13.0、npm 11.20.0、Playwright 1.58.2、Chromium 145.0.7632.6（build 1208）。安装使用 `npm ci`、`npm --prefix server ci` 和 `npx playwright install --with-deps chromium --only-shell`。构建使用 `npm --prefix server run build`。使用全新浏览器上下文、合成账号、SQLite 和本地替身，测试环境隔离外网。未连接真实模型，未使用真实账号存档或真机。

修复前的定向断言均以退出码 1 捕捉到缺陷。双页首条笔记 1 项失败，头像首轮 3 项失败，追加的两种来源改写均失败。花园、账单、私聊等分别覆盖故障复现与恢复后的读回。总控首次整合 78/79，一项跨角色照料超时，核对文件后确认测试副本尚未同步相应修复。同步后按原时限复测 33/33，退出 0。

实施窗口的主动消息与日常任务组首轮 85/91，退出 1。隔离副本缺少配套花园代码，补齐后六个失败用例均通过。合并打卡另复现一次保存被拒时后到的用餐记录丢失，现只恢复本批字段并保留新值。定向组 35/35，追加原会话校验后私聊复测 9/9，均退出 0。

本次修改涉及共用保存锁和回执，额外覆盖消费、代理操作、撤权及跨角色回滚。各组有交叉，计数不相加。本地定向验证没有运行全量套件，合并须通过项目要求的远端 CI。

总控在项目根目录运行以下命令，测试按运行当时的版本记录。后续追加的两项备忘录边界单独复测。

```sh
# 83/83，退出 0
node --test --test-reporter=spec --test-concurrency=1 server/tests/web-dream-garden.test.mjs server/tests/token-bill.test.mjs server/tests/avatar-concurrent.test.mjs server/tests/notes-concurrent.test.mjs server/tests/tool-save-boundaries.test.mjs server/tests/web-tool-receipts.test.mjs server/tests/shop-note-tools.test.mjs
# 96/96，退出 0
node --test --test-reporter=spec --test-concurrency=2 server/tests/web-recover-chat.test.mjs server/tests/wake-recovery.test.mjs server/tests/agent-wake-actions.test.mjs server/tests/daily-flow.test.mjs server/tests/sense-browser.test.mjs server/tests/account-idle-window.test.mjs tests/frontend-modules.test.cjs
# 5/5，退出 0
node --test --test-reporter=spec server/tests/notes-concurrent.test.mjs
# 185/185，退出 0
node --test --test-reporter=spec --test-concurrency=1 server/tests/role-tool-receipt.test.mjs server/tests/private-moments-refresh.test.mjs server/tests/web-manual-save.test.mjs server/tests/private-forum-refresh.test.mjs
# 合并打卡、消息来源和私聊补测 18/18，退出 0
node --test --test-reporter=spec --test-concurrency=2 --test-name-pattern="sense reply waits|idle replies recheck|a final private reply|undoing a private|rollback|eligible habit|mid-turn|saved action and a call note after unrelated" server/tests/agent-wake-actions.test.mjs server/tests/sense-browser.test.mjs server/tests/web-recover-chat.test.mjs tests/frontend-modules.test.cjs
# 账单、账号与消息交叉验证 32/32，退出 0
node --test --test-reporter=spec --test-concurrency=2 --test-name-pattern="persistence reports|abort during an already|account request history|mobile signup|persistence acknowledgements|only valid account task|note after unrelated save|inline-contact|retry-save|retry-schedule|sense reply waits|eligible habit|mid-turn|idle replies recheck|return.*own chat|detached contact|contact recovery|completed chat remains recoverable|page lost after the last byte|signed-in view|first signed-in" server/tests/token-bill.test.mjs server/tests/accounts.test.mjs server/tests/account-browser.test.mjs server/tests/agent-wake-actions.test.mjs server/tests/daily-flow.test.mjs server/tests/sense-browser.test.mjs server/tests/wake-recovery.test.mjs server/tests/task-continuation.test.mjs
# 构建和静态检查均退出 0
npm --prefix server run build
npm run lint
git diff --check
```

## 独立审查与补测

首轮独审退回五项。以下失败均在隔离账号中复现，失败命令退出 1。先前分组测试没有覆盖这些时序。

1. [普通私聊](../server/tests/private-save-source.test.mjs)真实返回的空表情字段会误关补交。用实际账号接口和本地模型替身注入一次 409，原先只发送 1 次保存。现在普通回复可补交一次，模型仍只调用 1 次。带实际表情或想法的回复不自动补交。
2. 首次写入前另一页修改原文、角色或桌面对象，原先 3 例均继续写入。带表情和想法的回复也复现了 2 例，改为在生成写入计划前核对最新来源。
3. [主动消息、感知和合并打卡](../server/tests/contact-source.test.mjs)在另页撤权或同角色消息改变后仍写入。含随附日记的 10 例中原有 7 例失败，3 个无关笔记对照通过。现按实际提交版本复核授权和来源。
4. 另页编辑或删除消息，本页再保存笔记，原先 4 例恢复均错误确认。现在在保存锁内核实已同步的持久化记录，不从旧页面草稿推断成功。
5. 备忘录初始列表为空或已有其他笔记时，同一新编号的不同正文仍能覆盖，2 例失败。扩展编号检查后 7 种合并场景通过。

总控另查出[后台消息](../server/tests/wake-service.test.mjs)已保存却因账单回报异常而误判失败。首轮 5 项断言失败。消息与账单分开处理后，账单异常不会使已落库的消息再发，消息写入失败也不会被后续账单异常掩盖。

```sh
# 后台任务、账单和备忘录 76/76，退出 0
node --test --test-concurrency=2 --test-reporter=spec server/tests/wake-service.test.mjs server/tests/account-jobs.test.mjs server/tests/notes-concurrent.test.mjs server/tests/token-bill.test.mjs
# 长历史、页面离开和媒体兼容 12/12，退出 0
node --test --test-reporter=spec --test-concurrency=1 server/tests/archived-chat-browser.test.mjs server/tests/web-chat-exit.test.mjs server/tests/web-chat-media-exit.test.mjs
# 五项退回修复后的消息、感知和日常任务组 117/117，退出 0
node --test --test-concurrency=2 --test-reporter=spec server/tests/private-save-source.test.mjs server/tests/contact-source.test.mjs server/tests/web-recover-chat.test.mjs server/tests/wake-recovery.test.mjs server/tests/daily-flow.test.mjs server/tests/sense-browser.test.mjs server/tests/agent-wake-actions.test.mjs tests/frontend-modules.test.cjs
# 复核共享保存锁上的花园、头像和备忘录 39/39，退出 0
node --test --test-concurrency=1 --test-reporter=spec --test-name-pattern="Garden recovery|Slow visit|stale document|late grant|cached page|Only a committed|daily dream|Two pages adding|Notes merge respects|Account avatar" server/tests/web-dream-garden.test.mjs server/tests/notes-concurrent.test.mjs server/tests/avatar-concurrent.test.mjs
```

复审用原脚本重跑首轮问题，11/11 通过，退出 0。复审又发现本页刚保存的角色头像、用户头像和照片使用内联数据，SQLite 中保存的是媒体引用。直接比较这两种表示会误拒绝正常私聊，也会影响主动消息、感知和打卡。两个 Chromium 页面还复现了头像内容改变但引用不变时漏检。现在用本页已确认的媒体及所属记录版本核对，未增加网络请求或持久化存储。

媒体初测 2/10，首次修正后 9/10，均退出 1。剩余一项使用了只接受主题色的 `background` 字段。保留该旧值被过滤的场景，另按真实的 `chatWallpaper` 字段测试。壁纸首次断言误以为服务端会返回媒体引用，退出 1。核对保存代码后按实际的内联存储格式逐字比对原图。新增浏览器夹具的三处 `document` 引用曾触发 ESLint，改为显式引用浏览器全局对象。

```sh
# 私聊、主动消息和感知来源 30/30，退出 0
node --test --test-concurrency=2 --test-reporter=spec server/tests/private-save-source.test.mjs server/tests/contact-source.test.mjs
# 相关模块兼容和长历史 121/121，退出 0
node --test --test-concurrency=2 --test-reporter=spec server/tests/web-recover-chat.test.mjs server/tests/wake-recovery.test.mjs server/tests/daily-flow.test.mjs server/tests/sense-browser.test.mjs server/tests/agent-wake-actions.test.mjs tests/frontend-modules.test.cjs server/tests/archived-chat-browser.test.mjs server/tests/web-chat-exit.test.mjs server/tests/web-chat-media-exit.test.mjs server/tests/avatar-concurrent.test.mjs
# 共享存储层最终版本的花园与备忘录 29/29，退出 0
node --test --test-reporter=spec --test-concurrency=1 --test-name-pattern="Garden recovery|Slow visit|Only a committed|daily dream|late grant|stale document|cached page|Two pages adding|Notes merge respects" server/tests/web-dream-garden.test.mjs server/tests/notes-concurrent.test.mjs
# 媒体与缓存串行复测 16/16，退出 0
node --test --test-concurrency=1 --test-reporter=spec --test-name-pattern="Private reply checks saved media|after a concurrent avatar|after a concurrent background|pinned original|reload and restore keep|snapshot reads overlap|tagged page starts" server/tests/private-save-source.test.mjs server/tests/contact-source.test.mjs server/tests/web-media-start.test.mjs
```

媒体用例并发验证时，实施窗口曾遇到一次 Chromium 启动崩溃。按原断言串行复测，媒体与缓存检查 16/16 通过，退出 0。总控复跑 `npm run lint` 及上面的 30 项来源测试均退出 0。最终核对 37 个实现和测试文件，工作树与 Docker 验收副本的 SHA-256 均一致。

独立审查通过。复审窗口在容器内另用 `node --input-type=module -` 运行合成账号脚本，最后 6/6 通过，退出 0。分别验证角色头像、用户头像、图片消息、旧主题值、真实聊天壁纸和无图对照，均只生成一次，核对了 SQLite 回复和账单。未发现新的阻塞问题。

## 与 #59 整合后的复测

[首次 PR 检查](https://github.com/nnellir03-create/snow-phone/actions/runs/52552471678)在来电、花园和留言板三组中共发现 5 项失败。Docker 里串行运行 `agent-contact-flow`、`board-vision`、`business-cutover` 三份测试，50/54 通过，退出 1。分别复现了两种来电中断和两种私聊保存失败。另在隔离测试副本里将页面处理轮询结果延后 160 毫秒，同角色和跨角色花园测试均在保存请求次数上失败，0/2，退出 1。

- 图片消息和上一轮操作回执可能带有值为 `undefined` 的对象字段。JSON 省略这些字段后，来源核对误判为内容变化，后续正常回复被拒。现在按 JSON 对象实际保留的字段核对，仍检查空值、布尔值、数组位置、权限和媒体所属记录的版本。
- [来电](../server/tests/agent-contact-flow.test.mjs)和[收藏](../server/tests/business-cutover.test.mjs)测试按原函数的参数名匹配，增加错误回调后探针失效。改为定位保存函数并保留完整签名。
- 花园测试原先在收到轮询响应头时释放模型回复，页面可能还未取得保存锁。这时首笔提交遇到版本冲突，触发一次安全补交。现在等锁内读取最新版本后再释放回复。保留原有请求数、模型次数、写入内容和时限断言。延迟轮询复测 2/2，退出 0。

```sh
# 留言、照片和私聊来源 25/25，退出 0
node --test --test-reporter=spec --test-concurrency=1 server/tests/board-vision.test.mjs server/tests/private-save-source.test.mjs
# 来电中断、收藏和花园恢复 18/18，退出 0
node --test --test-reporter=spec --test-concurrency=1 --test-name-pattern="interrupted|Garden recovery|A voice favorite" server/tests/agent-contact-flow.test.mjs server/tests/web-dream-garden.test.mjs server/tests/business-cutover.test.mjs
# 静态检查均退出 0
npm run lint
git diff --check
```
