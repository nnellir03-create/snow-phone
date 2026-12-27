# Snow Phone

## 当前版本

- 2026-12-27 香港时间 23:34:18，原账号站上线 [Wake 2.0](https://github.com/nnellir03-create/snow-phone/pull/53)，版本 `ui9-9831386390ed` 对应 [366c1bf](https://github.com/nnellir03-create/snow-phone/commit/366c1bfb5954437ef1ba820164ac03f6ba267872)。[支线 CI](https://github.com/nnellir03-create/snow-phone/actions/runs/52128968313) 12/12 通过，5,190 个运行文件及 44 项匿名 HTTPS 检查通过。
- 2026-12-27 香港时间 22:53:48，原账号站上线私聊记忆召回和「本轮记忆」窗口，保留梦境花园。发布版本 `ui9-8b076a5bf89a` 对应 [c268ecc](https://github.com/nnellir03-create/snow-phone/commit/c268ecc68559867a23c202331a82b1711d9a9657)，不含下方旧库编辑修复。
- 2026-12-27 香港时间 13:58:22，原账号站上线 [梦境花园](docs/DREAM_GARDEN.md) 及私聊调整 `ui9-de6a6fb1186c`，对应 [e4d016d](https://github.com/nnellir03-create/snow-phone/commit/e4d016d35968d8f70464e71aece5571e071176dc)。[支线 CI](https://github.com/nnellir03-create/snow-phone/actions/runs/52064980760) 12/12 通过。
- 2026-12-27 香港时间 12:09:27，原账号站切换至 `ui9-e11a98d3a589`，对应 [15eb527](https://github.com/nnellir03-create/snow-phone/commit/15eb527fcbc49e4b058fa5c634c73f437d87e8b7)。[支线 CI](https://github.com/nnellir03-create/snow-phone/actions/runs/52054200714) 12/12 通过。

### 此前版本

- 2026-12-27 香港时间 09:49:59，账号站原址运行 `ui9-0cbec201985e`，对应 [b1fe3e7](https://github.com/nnellir03-create/snow-phone/commit/b1fe3e7750df0eea6c62b12993e8fc954113c96b)。[支线 CI](https://github.com/nnellir03-create/snow-phone/actions/runs/52039634233) 12/12 通过。

- 2026-12-27 香港时间 09:21:28，原账号站已切换至 `ui9-1602931ad5f0`，对应 [68f7800](https://github.com/nnellir03-create/snow-phone/commit/68f7800c1354abfd3b31605fe769a06f9c3cc633)。[支线 CI](https://github.com/nnellir03-create/snow-phone/actions/runs/52036424884) 12/12，服务器隔离验收 22 项，匿名 HTTPS 38/38。

## 前次上线记录

- 2026-12-26 香港时间 23:32:13，账号站在原地址上线 `ui9-213495545019`。[PR #47](https://github.com/nnellir03-create/snow-phone/pull/47) 已合入 [main 0602bca](https://github.com/nnellir03-create/snow-phone/commit/0602bcaf5b8354dc301c8b33544ec48c75c132e8)。[PR CI](https://github.com/nnellir03-create/snow-phone/actions/runs/51967747273) 和 [main CI](https://github.com/nnellir03-create/snow-phone/actions/runs/51968138448) 各 12/12 通过。运行中 4,971 个文件与发布包一致，加密备份、账号服务、中继和 29 项匿名 HTTPS 检查通过。
- 已上线账号版私聊按完整轮数读取、已受理任务恢复、启动压缩和分批并行读取。购物和外卖刷新保留上一轮内容，聊天礼物卡片保留图片和名称，移除价格、订单入口及动作回执。配图并发上限为 2。模型输出截断时仅接收可验证完整且无动作的纯文字回复，不重放未知结果。
- [安卓感知助手 0.2.8](https://github.com/nnellir03-create/snow-phone/releases/tag/v0.2.8) 已发布。签名与 0.2.7 一致，下载回验通过，未做真机验证。默认安装移除 68 个包，旧音乐 CLI 已改为按需安装，独立锁仍包含 3 个上游弃用依赖。

## 最新进度

- 2026-12-27 支线 `fix/memory-owner-wake-53` 在 `366c1bf` 上同步[旧库连续编辑和单条重新授权](docs/MEMORY.md#编辑和重新授权旧库记忆)。授权文件丢失或主机清单暂时缩小时，草稿仍保持仅本地。部署状态以独立发布回执为准。
- 2026-12-27 在 [#52 记忆与花园集成版](https://github.com/nnellir03-create/snow-phone/pull/52) 上对齐[账号版自主唤醒](docs/WAKE_V2.md)。沿用拆分后的网页入口、会话续期、花园到访和本轮记忆。私聊可同轮排期，同角色同时到期的计划合并决策。默认保留固定模式，新配置无每日请求或 Token 限额。
- 2026-12-27，私聊记忆候选版已通过独立复审。[记忆支线](https://github.com/nnellir03-create/snow-phone/commit/f0a0aa845e0e2306deee1ec66eba254fcd60c5d3)和[支线 CI](https://github.com/nnellir03-create/snow-phone/actions/runs/52123072548) 已核对，12/12 通过。保留现网花园，加入分阶段召回统计、角色增量索引、普通记忆与资料独立匹配、离线语义后台补齐和独立的「本轮记忆」窗口。召回详情在窗口内默认收起。[本地验证](docs/archive/2026-12-27-recall.md)使用合成账号和模拟聊天模型，复审后定向回归 376/376，离线模型测试 2/2。最终集成 CI 与上线结果以发布回执为准。未验证真实聊天模型、真机和线上端到端时延。
- 2026-12-27 本地分支 `feature/dream-garden` 的[梦境花园](docs/DREAM_GARDEN.md)修正花种和邀请提示词、同毫秒便签漏显、定时会话到期和截断处理。基于 `9643d7a` 的 Docker 定向测试 251/251，独立会话兼容 1/1。11lab `ais-gemini-3.8-flash` 最终赠种和邀请各一次完成保存、读回及界面验收。[PR #51](https://github.com/nnellir03-create/snow-phone/pull/51) 已纳入线上社交与浮窗修复。首轮 CI 暴露的续期与旧盆回执夹具问题已在 Docker 复现，补齐新旧会话场景后定向 21/21。发布前以最新提交的 CI 和独立上线回执为准，真机未验。
- 2026-12-27，修正[私聊与系统浮层](docs/FRONTEND.md#私聊与社交交互)在低透明度下不透光和发送气泡出现白边的问题。新增多个透明度档位、跨应用面板及收件箱独立样式的浏览器回归。
- 2026-12-27，`improve/chat-social-1227` 基于 `e3d7457`。已在当前模块内接入[私聊与社交交互](docs/FRONTEND.md#私聊与社交交互)、[记忆依据](docs/MEMORY.md)和[日程上下文](docs/BACKEND_ARCHITECTURE.md#私聊与社交整合验证)。Docker 合成账号与模拟模型定向验证通过。独立审查后修复恢复私聊时的撤权与改名、首次打开论坛时的并发删除、编辑合并气泡时的贴纸丢失。Docker Node 24.13.0、npm 11.20.0、Playwright 1.58.2 和 Chromium r1208，定向回归 31/31，退出码 0。发布前未验证付费模型和真机，远程 CI 与部署以对应提交的验收记录为准。

## 此前的开发记录

- 私聊服务端分支 `work/ai-autonomy` 基于 `dae34bc`，已完成[授权原文与更正复核](docs/MEMORY.md#私聊原文与更正)、[查询目录、预读与回执保护](docs/ACCOUNT_AGENT_TOOLS.md#私聊的工具选择与拒查)。普通账号单次尝试最多一条语言模型请求。首批 Docker 合成定向组 1461/1461。补充[笔记与共读候选、只读和预读边界](docs/ACCOUNT_AGENT_TOOLS.md#笔记与共读的候选和预读)至 `30d67be`，本批定向组 295/295、兼容逻辑 7/7。尚未合入、发布或验证远程 CI 与真实模型。
- 2026-12-27 基于 `0602bca` 完成私聊参考图、带图拆泡、转账上下文、通讯录、记忆查看、收藏读回和日程错误提示的[审查与复验](docs/BACKEND_ARCHITECTURE.md#私聊与日程本地复验)。参考图发送前复核角色，查看召回时复核权限。发布以对应提交的 PR、main 检查和账号站验收记录为准。
- 前端窗口基于 `dae34bc` 在本地 `work/web-modules` 完成[双入口与应用模块拆分](docs/FRONTEND.md)。账号入口按白名单分组传输，独立版仍可直接打开，保存版本与角色切换由各自模块维护。未合并、未发布，真机性能和远程 CI 未验。
- 旧日志无法区分具体语言场景。三次 403 未调用上游，尚不能确认手机日程失败原因。真实模型的参考图接口兼容性和真机体验未验证。

## 下一轮优化交接

- 2026-12-27 起按 [AGENTS.md](AGENTS.md#engineering-quality) 在 Docker 中开发、测试并清理本次临时产物。发布分支从 GitHub 主线创建。先核对远端和未提交文件，本机私有快照、交接和恢复资料不推送。
- 优先量到用户真正能操作首页、看到角色第一条有效回复和看到配图的时间。分别记录启动、上游首包、输出完成、工具执行、保存读回和渲染。用合成大存档、弱网和模拟慢上游复现，分别比较普通私聊、工具送礼、外卖和批量配图。核对礼物盒样式、无价格和订单说明、刷新及重开保留内容。
- 既往单次诊断显示模型调用 1 次、执行工具 0 次、输出 4096 token 后截断，不能据此推断全部工具耗时。真实模型额度已用尽。真实上游、手机网络表现和普遍提速 20% 尚未验证。保留用户设置轮数、授权与调用预算，不自动补发付费请求。

## 历史版本

- 2026-12-26 发布前只读核对账号站为 `ui9-2647fde861e6`，4,947 个程序文件与上一发布包一致。候选基于 main `1407aed`，另对照账号发布支线 `c461693`。账号版普通私聊按完整轮数读取，独立版保留原窗口。见[最新交接](docs/PROJECT_HANDOFF.md)。

- 14 号窗口于 2026-12-24 香港时间 09:16 核验 [PR #33](https://github.com/nnellir03-create/snow-phone/pull/33) 合并后的 main `10214af`。当时账号站为 `ui9-2b4e641f3420`，本机与 Tailscale 为 `ui9-10214af1662b`。本次记忆升级在独立开发目录中进行，未部署。

## 历史进度（发布状态以页首为准）

- 2026-12-26　[架构精简专项](docs/AGENT_ACCEPTANCE.md#架构精简专项)整合至 `4253e85`，生产代码净减 234 行。定向 1,193/1,193。[原地删减](docs/AGENT_ACCEPTANCE.md#原地删减复验)至 `3995611` 再减 91 行，未发布。

- 2026-12-26　01 本地代码 `6521f8c` 完成[第四轮优化与复审](docs/AGENT_ACCEPTANCE.md#第四轮本地优化与五问复审)。保存期间延后主动联系，结束后重新核对到期任务。合并归档引用与记忆锁查询，复用连接内 SQLite 语句。整合版定向 989/989，网页普遍提速与代码总量缩减仍未达标，未发布。

- 2026-12-26　`a90a299` 增加 [HTTP 与 SQLite 运行日志](server/README.md#http-与-sqlite-运行日志)。账号网关和内部服务共用请求编号，断开连接与后续任务完成分开记录。已完成[本地复验](docs/AGENT_ACCEPTANCE.md#运行日志复验)，未部署。

- 2026-12-26　01 使用独立合成账号重新启动本地测试入口。换行暂存消息可单点操作。当前提示版本 `en-v24-scoped-phone`，已精简插件目录、聊天引用、记忆、主动消息、感知及手机分区刷新。三种协议合计 93 个本地样本的请求体减少 17.3%–25.2%。真实模型追加的 20 次里，19 次正常保存，1 次工具参数无效。两批额度已用完。修复后[离线复验 20/20](docs/AGENT_ACCEPTANCE.md#修复后的-20-轮复验)，远端模型未复测。见[对话实测与离线复验](docs/AGENT_ACCEPTANCE.md#对话实测与离线复验)。

- 01 在本地 `feature/architecture-01` 整合 02 角色、03 记忆、04 网页和 Android 0.2.7。账号网关接手已经受理的任务，最后一页关闭后不另开定时任务。重开后由原设备会话领取结果，无法安全归位的结果交给用户查看。网页提速 20% 尚未全面达标。未发布，真机与最新 PR CI 未验。见[逐项验收](docs/AGENT_ACCEPTANCE.md)。

- 记忆升级 15A 至 15E 依次通过本地验收。33 项功能的修正版 `5e53756` 已在 [#38](https://github.com/nnellir03-create/snow-phone/pull/38) 合并后的 `59eaadd` 主线上完成[本地集成验证](docs/archive/2026-12/MEMORY-15.md#与私聊工具纠错集成)，定向测试 90 项通过。08 已对 15R6 的[两项隐私阻塞](docs/archive/2026-12/MEMORY-15.md#第四轮隐私阻塞定向复核)完成一次独立定向复核，两项通过。未发布。已接入[本地语义与混合检索](docs/MEMORY.md#本地语义和混合检索)、[人物、事件和更正](docs/MEMORY.md#人物事件和更正)、[阶段摘要与关心](docs/MEMORY.md#阶段摘要与自然关心)、[管理与历史重整](docs/MEMORY.md#记忆管理与历史重整)、[单角色迁移及查询](docs/MEMORY.md#单角色迁移与高级查询)和[按任务选择文字模型](docs/MEMORY.md#按任务选择文字模型)。见[验证记录](docs/archive/2026-12/MEMORY-15.md)。
- 首次打开论坛并快速生成时，先等待默认帖保存，再读取最新状态并写入新帖。音乐分享重试测试显式等待页面初始化。见[浏览器回归](server/README.md#浏览器回归)。
- [私聊工具](docs/ACCOUNT_AGENT_TOOLS.md)已补充 Gemini 签名回传、只读能力问答和[逐轮诊断](docs/API.md#私聊工具诊断)。11lab 首轮 503 的具体原因仍待确认。

- [日历](docs/CALENDAR.md)已完成预检查、保存后确认、受限重试、日程日记生成工具、自主与手动补写、滑动翻阅。
- [设置与账单](docs/API.md)已恢复原设置页，右上角打开侧栏。Keys 管理、最近 30 条请求、主题和退出当前账号可用。
- [数据管理](docs/API.md#数据管理)已支持同一服务跨账号完整存档覆盖、清空角色交互历史及保留身份重置。
- [插件](docs/PLUGINS.md)支持公开 HTTPS MCP、在线工具包、ZIP 与部分 Operit .toolpkg。安装后按角色授权，私聊可自主调用，空闲联系和现实感知只开放无需外连的本地工具。
- [通知](docs/NOTIFICATIONS.md)支持本机选择私聊（含角色主动消息）和语音来电、声音、振动和预览。账号服务可在关页后发送已保存的新事件及到点日程。
- 第六批专项 66 项通过。本批本地全量 2,870 项通过，零跳过，浏览器组降低并行度后正常退出。私聊工具并行改动后另跑其新增 4 项及通知相关 66 项，均通过。已验证关页后七类通知及网关重启后的到点提醒，使用合成账号、本地推送接收端和 Chromium。第六批分支及 PR 检查通过，合并后独立检查先后遇到论坛及音乐分享测试失败。未跑付费模型、公网推送或真机锁屏验收。
- 接手时核对当前分支与新增工作区改动。继续开发前按任务查[模块索引](docs/MODULE_INDEX.md)。

## 未解决问题

- 旧档保持原样。缺少编辑前版本证据时，无法恢复原拒记意图，不批量补标或重整。B1 浏览器退出偶发停留、检索漏召回和目标环境验证已分别列为后续任务。
- 已移除设备预留入口。主题包导入留待后续。关页后生成新内容的云端模型任务尚未接入，需用户主动开启、独立后台 Key、每日请求次数与 Token 双限。
- 旧模型输出若没有角色标记且无法通过保留的账单确认归属，单角色清空会保留它。存档依赖同一服务的私有密钥，迁移主机见[部署说明](docs/DEPLOYMENT.md)。
- 旧 8 条额度没有逐笔回执，无法从新账单追溯。原始私聊请求未用真实模型复测。
- 合并首轮账号工具、通话联测各出现一次页面就绪超时，串行复测及限制为 4 个可用处理器的全量回归均通过。第五批最终全量中 B1 并行浏览器测试再次等待退出，单独关闭本次测试的无头 Chromium 后整套退出码为 0。浏览器组串行和限制为 2 个可用处理器的原命令各 5 项自然通过，等待原因待查。
