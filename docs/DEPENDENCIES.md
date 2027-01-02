# Snow Phone 依赖与分层

[模块索引](MODULE_INDEX.md) · [网页装配](FRONTEND.md) · [记忆规则](MEMORY.md) · [工具权限](ACCOUNT_AGENT_TOOLS.md)

## 从入口追踪一次请求

| 边界 | 入口与依赖 | 改动时关注 |
| --- | --- | --- |
| 页面装配 | [小手机.html](../小手机.html) 加载脚本，[start.js](../frontend/start.js) 将状态字段、路由和回调传给各工厂 | 私聊从 [private-reply.js](../frontend/private-reply.js) 追踪，保存从 [persistence.js](../frontend/persistence.js) 追踪。共享状态和回调也会形成依赖 |
| 客户端桥接 | [账号请求](../ai/core-client.js)、[SQLite 页面](../ai/sqlite-page.js)、[浏览器存储](../storage/legacy-store.js) | 区分账号数据与浏览器本地存档。保留原站点、账号和角色边界 |
| 进程与 HTTP | [core/index.ts](../server/src/core/index.ts) 选择启动方式，[core/app.ts](../server/src/core/app.ts) 装配服务、注册路由 | Fastify 单体继续使用回环端口 8765。认证、Origin、CSRF 与角色授权仍在原通路执行 |
| 业务与持久化 | [business/authority.ts](../server/src/business/authority.ts) 打开业务库，[profile-repository.ts](../server/src/business/profile-repository.ts) 管理业务资料，[b2/repository.ts](../server/src/b2/repository.ts) 管理配置 | 业务状态与模型配置各有入口。记忆材料仍使用原写入器、数据库连接和事务 |
| 模型与工具 | [b1/client.ts](../server/src/b1/client.ts) 调用模型，[tool-turns.ts](../server/src/b1/tool-turns.ts) 和 [private-decision.ts](../server/src/b1/private-decision.ts) 处理工具轮次和私聊决策 | 执行权限由原有策略决定。统计模块只汇总已发生的请求 |
| 记忆 | [service.ts](../server/src/memory/service.ts) 处理服务请求，[jobs.ts](../server/src/memory/jobs.ts) 负责提取与写入任务 | 从空间、来源和角色许可追踪到材料与事实，再看目录操作和审核 |

## 服务端依赖实测

以 #75 的 215 个 TypeScript 文件为基线。对编译后的本地静态 import 和再导出建图，互相可达的多文件组从 3 组、10 个文件降到 0 组。五轮拆分后共 257 个文件。运行时统计不含类型引用、动态加载、回调、数据库共享和前端全局脚本。

箭头表示左侧直接依赖右侧。以下是本次断开循环的位置，原模块仍转发已有导出。

| 原来的相互依赖 | 现在的依赖方向 |
| --- | --- |
| 工具轮次与私聊决策互相加载 | 两条执行路径 → [tool-metrics.ts](../server/src/b1/tool-metrics.ts)。决策只通过类型获取执行签名 |
| 空间设置从图谱模块取路径规则，图谱又经自动整理回到空间 | 空间、图谱、提案、任务 → [folder-path.ts](../server/src/memory/folder-path.ts) |
| 目录读取事实，事实又从目录加载材料和凭据 | [catalog.ts](../server/src/memory/catalog.ts) → [facts.ts](../server/src/memory/facts.ts) → [materials.ts](../server/src/memory/materials.ts)。目录与材料共用 [source-groups.ts](../server/src/memory/source-groups.ts) 按记录归组 |
| 提案调用维护审核，维护反向读取提案中的许可判断 | 提案、维护、任务和工具面板 → [lookup-policy.ts](../server/src/memory/lookup-policy.ts)。继续检查原话、当前空间和历史拒绝记录 |

## 记忆与工具选择的边界

第一轮后，记忆模块有 18 处直接引用 core。第二轮后为 0，且从记忆模块沿静态导入和再导出也无法间接到达 core。调用方向如下。

- [工具选择](../server/src/core/tool-selection.ts)与记忆共用 [privacy.ts](../server/src/policy/privacy.ts)。记忆专用入口 `declinesMemory` 处理历史拒绝、撤回和重新授权。多应用读取仍由 `declinesLookup` 分派。只有原先单独请求 memory 的调用改走专用入口。
- [topics.ts](../server/src/policy/topics.ts) 识别拒绝针对的应用，主题匹配本身不能授予权限。数据库来源、空间和角色检查仍由记忆模块执行。
- [role-profile.ts](../server/src/policy/role-profile.ts) 只投影角色字段并按预算截取请求内容。[sense-text.ts](../server/src/policy/sense-text.ts) 过滤坐标和生理读数。唤醒、定时任务与记忆写入共用相应规则。
- [场景上下文](../server/src/memory/scene-context.ts) 直接使用 [消息契约](../server/src/contracts.ts) 的 `messageParts`，避免为拆分气泡而加载业务聊天上下文及订单工具。原聊天入口继续转发该函数。
- [工具预读](../server/src/memory/role-tools.ts) 只声明所需的缓存方法，由调用方提供实现。预读前仍要验证角色、来源、预算和工具参数。

## 业务层与核心服务的边界

第三轮移除了 business 对 core 的 13 处运行时引用和 8 处纯类型引用。core 继续负责装配、实时授权、调度和工具执行。业务路由通过参数取得所需能力。以下入口可用于追踪一次调用。

| 场景 | 业务层负责 | 核心服务负责 |
| --- | --- | --- |
| 日程与唤醒 | [日程输入](../server/src/business/daily-input.ts)、[角色状态](../server/src/business/role-state.ts)和[唤醒上下文](../server/src/business/wake-context.ts)从当前账号读取状态。日程任务和唤醒信号分别使用[日程契约](../server/src/business/daily-contracts.ts)和[唤醒契约](../server/src/business/wake-contracts.ts) | [日程调度](../server/src/core/account-daily.ts)处理任务认领和重试，[唤醒策略](../server/src/core/wake-policy.ts)决定触发时机 |
| 日历与通知 | [时区换算](../server/src/business/calendar-clock.ts)供聊天火花、唤醒和通知共用。跳过夏令时缺失的分钟，重复时刻取第一次 | [通知事件](../server/src/core/notification-events.ts)选择投递窗口与事件 |
| 工具和回执 | [工具契约](../server/src/business/tool-contracts.ts)定义绑定引用、邀请和签名便笺参数。[页面路由](../server/src/business/page-routes.ts)在事务中核验[主动联系回执](../server/src/business/contact-receipt.ts)，提交后才消耗回执 | [工具策略](../server/src/core/app-tool-policy.ts)检查实时权限，[浏览器桥接](../server/src/core/browser-tool-bridge.ts)核验当前连接和具体操作 |
| 花园与订单 | [花园规则](../server/src/business/garden.ts)统一植物结构和照料积分。[订单价格判断](../server/src/policy/order-price.ts)只识别请求和历史拒绝 | [花园写入](../server/src/core/garden-write.ts)验证操作，[工具选择](../server/src/core/tool-selection.ts)仍受实时授权限制 |

原 core 下的 daily-input、wake-context 和 contact-receipt 保留转发入口。回执签发和验证共用同一个账号级存储，避免重复创建待处理回执。新增业务代码直接引用业务层定义。

## 模型调用与工具执行的边界

第四轮移除了 b1 指向 core 的 6 处运行时引用和 5 处纯类型引用。模型适配器依赖工具协议，工具协议不能反向加载模型适配器。两者都不直接读取业务库、记忆库或模型配置库。

| 环节 | 代码入口 | 责任 |
| --- | --- | --- |
| 装配与授权 | [私聊](../server/src/core/private-chat.ts)、[工具策略](../server/src/core/app-tool-policy.ts) | 取得当前角色可用工具，传入实时授权检查、调用预算、计费对象和派发函数 |
| 模型调用 | [协议适配](../server/src/b1/client.ts)、[工具轮次](../server/src/b1/tool-turns.ts)、[单次决策](../server/src/b1/private-decision.ts) | 处理模型请求、工具参数和轮次上限。计费使用序列化后的实际协议数据 |
| 工具目录与回执 | [调用契约](../server/src/tools/contracts.ts)、[应用目录](../server/src/tools/app-mcp.ts)、[回执判断](../server/src/tools/app-replies.ts) | 保持工具分组和调用 ID，按回执决定是否能展示成功回复。目录展开不授予权限 |
| 工作流 | [计划校验与执行](../server/src/tools/private-workflow.ts)、[读取缓存](../server/src/tools/workflow-reads.ts)、[工作流工具](../server/src/tools/workflow-tool.ts) | 检查步骤依赖、预算和参数，通过调用方提供的方法读取或执行 |
| 写入与恢复 | [进度记录](../server/src/core/private-workflow.ts)、[浏览器桥接](../server/src/core/browser-tool-bridge.ts) | 保留绑定、互斥锁、派发、确认与恢复。重启后不能凭未确认的写入继续执行 |

[应用格式校验](../server/src/app-schemas.ts)供工具与业务双方使用，包含日程、花园和短文本规则。[共用异常类型](../server/src/direct-failure.ts)仍从 b1/client 导出，以便原调用方继续通过同一个构造函数识别错误。旧 core 工具入口保留转发，新代码可直接使用 tools 下的实现。

## B2 配置、设备和用量

第五轮移除了 b2 指向 core 的 5 处静态引用和指向 memory 的 1 处引用。设置入口调用 B1 的两处引用保留，用于模型列表、探测与试用。单独打开配置库不会加载设置路由或模型客户端。

| 行为 | 实现与边界 |
| --- | --- |
| 配置读取与试用 | [配置仓库](../server/src/b2/repository.ts)管理原 SQLite 连接与事务。[设置入口](../server/src/b2/app.ts)负责请求检查和调用 B1。[模型契约](../server/src/model-contracts.ts)提供协议列表、轮次计量字段、文本估算和向量服务标识，记忆与设置按同一算法识别服务 |
| 设备和媒体 | [设备密钥](../server/src/b2/device-keys.ts)、[语音配置](../server/src/b2/voice-repository.ts)、[图像配置](../server/src/b2/image-repository.ts)由 B2 管理。请求与出站检查仍在 [voice.ts](../server/src/core/voice.ts) 和 [image.ts](../server/src/core/image.ts) |
| 定位 | [定位接口](../server/src/core/location.ts)验证访问权与请求，[位置服务](../server/src/b2/location-service.ts)管理设备位置时效、城市和删除范围。[location.ts](../server/src/b2/location.ts)只用于私有路径选择 |
| 用量 | [账单接口](../server/src/core/token-bill.ts)解析请求头并通过 registerTokenBill 注册鉴权路由。[计量与存储](../server/src/b2/token-bill.ts)按原规则记录计数和回执。角色名通过回调取得，账单不打开业务库 |

## 与 core 的目录依赖

文件级无环仍允许不同文件跨目录互相调用。下表按编译结果中跨目录的静态引用语句计数，含再导出。

| 目录 | core 引用该目录 | 该目录引用 core | 主要反向依赖 |
| --- | ---: | ---: | --- |
| business | 49 | 0 | 已移除直接和间接静态依赖 |
| memory | 10 | 0 | 已移除直接和间接静态依赖 |
| policy | 10 | 0 | 项目内只依赖同目录规则 |
| b1 | 24 | 0 | 通过接口接收预算、计费与任务控制 |
| tools | 17 | 0 | 工具协议、工作流和回执判断 |
| b2 | 13 | 0 | 设备密钥、语音、图像、位置和用量 |

表中各层均无返回 core 的静态路径。以上计数包含旧入口的再导出，只表示文件引用，不表示请求次数。

## 回归检查

在已按双锁文件安装依赖的 Docker 项目根目录执行以下命令。

```sh
npm --prefix server run build
node --test server/tests/runtime-dependencies.test.mjs
```

[依赖测试](../server/tests/runtime-dependencies.test.mjs) 以源码清单定位编译产物，忽略增量构建遗留的旧文件。它检查文件循环，以及 memory、business、b1、b2 和 tools 到 core 的完整静态路径。另检查 b1 和 tools 不依赖 business、memory 或 b2，tools 不反向依赖 b1，policy 只引用本目录。B2 不依赖 business、memory 或 tools，仅设置入口可直接导入 B1，配置仓库也不能间接加载设置入口或 B1。TypeScript 源码检查覆盖上述六层的直接类型导入。[现有 CI 分组](../scripts/quality-plan.mjs) 自动收集服务端测试。权限、内容和写入行为仍由业务回归覆盖。
