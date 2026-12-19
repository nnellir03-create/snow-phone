# F3-02 · Vercel AI SDK 单工具隔离试点

2026-12-17 · 交 07 独立审查 · 保持关闭

**结论**　已证明可以让 SDK 编排一个只读日历任务，并由原客户端发送三种协议。没有性能或费用证据支持全面替换。缩小工具清单与撤掉末轮定义本身就能节省字节，旧引擎也可采用这两个策略。建议维持隔离，不据此启用生产或扩展工具。

## 版本与范围

- 分支 codex/f3-02，基线 F2-07 6df0e0f23cae2e04494e8df7f818667687316435。实现候选 6ab41680e631d8d65e375d6414c67dfc7b233ece，报告另作本地提交。用 git diff 6df0e0f 6ab4168 复核。未合并、推送、部署或修改 UI、F2、正式数据、运行中的长测与 G2。
- 建立独立工作树后遇系统盘空间耗尽，初次系统 npm 脚本还选中了 Node 26.13.0，初装退出 1，未用于验收。仅删除本轮不完整依赖。先用同基线的本地独立副本开发，空间恢复后只将下列文件带回干净工作树，重新按锁文件安装和验收。未动其他工作树。Git 未配置作者，本地提交用 Codex <codex@localhost>，未写全局配置。
- 02A 改 server/package.json、server/package-lock.json。安装前查 npm 精确版本、tarball 类型声明和原锁摘要，安装后用 TypeScript 5.9.3 校验。ai 7.1.10 与 @ai-sdk/provider 4.0.42 精确固定，均 Apache-2.0。Node >=22，Zod ^3.25.76 或 ^4.1.8，沿用 4.6.7。新增 30 个锁条目（2 直接、28 间接），含 gateway 4.0.172、provider-utils 5.0.94、OIDC 和 CLI 相关包。锁中许可还有 MIT、ISC 及 json-schema 的 AFL-2.1 OR BSD-3-Clause。根锁未改。server 锁 SHA256 从 0DF81D227DC8C3C3B828CC200EFAE1B78AFA6D077DC699C656DE0C80DA76C489 到 0E0DAD667772BCCAE4719161745929F7C4F59B220F37024FDEBC317513DA55DB。
- 02B/C 新增 server/src/b1/sdk-calendar.ts，改 b1/tool-turns.ts、b1/native.ts、b1/client.ts、core/app.ts、core/private-chat.ts。适配和编排共用一个请求级模块。生产源码 +101/−8，依赖清单与锁 +341。02D/E 修改 server/tests/browser-tool-bridge.test.mjs，新增 server/tests/sdk-calendar.test.mjs，测试 +247/−9。共 10 文件 +689/−17。

## 执行契约

1. createCore 的 syntheticCalendarPilot 默认 false，仅隔离测试宿主显式注入 true 和模拟 transport，拒绝缺 transport、测试假桥、authority、daily 或 wake。正式启动入口没有启用参数。私聊必须已有工具连接且服务端绑定角色为 synthetic-f3-calendar，才延迟加载 SDK。其他角色保持原路径。日历未授权即拒绝，无自动降级。
2. 原 SQLite 快照、上下文、英文提示和记忆准备仍在分支前。使用一个请求专属 LanguageModelV4 和 generateText，maxRetries 为 0，telemetry 和输入输出记录均关。SDK 的内部占位消息不发送。模型对象固定使用 callModel，保留原 URL、参数、消息、图像、密钥脱敏、EndpointPolicy 和传输。测试只向本机模拟 HTTP 发送。无 SDK 模型字符串、默认网关、环境模型选择或重试。两条循环只选其一。
3. 第一步只允许 get_calendar_events，原 normalize 先验参和验 ID，多调用整批拒绝。SDK execute 经一次性标志和关联 ID 检查调用原桥。桥复核角色、权限与回执 schema，读前后及下一轮复核，取消沿用 AbortSignal。只有成功回执才能构造第二轮，撤掉全部工具，禁止第三轮。错误或撤权后不切回旧路径。HTTP 派发回调与原 aggregate 记账一次，缺失用量保持未知。
4. 原生 assistant 块保留在请求局部 history，续轮直接配对原 ID 和结果，SDK 内部键不回写为缺失的供应商 ID。OpenAI 的第二轮移除工具后曾丢 stream_options.include_usage，HTTP 对照发现后新增仅试点设置的 includeStreamUsage。旧路径不变。Gemini thoughtSignature、Anthropic thinking/signature 和工具结果 ID 按发往本地服务的请求体比较。
5. 上游 JSON 和 SSE 均由 callModel 完成，SDK doGenerate 接收单轮完整内容，doStream 明确禁用。原私聊桥仅允许 SSE，JSON 只在适配器层测。页面仍收工具事件和终态，不转发中间 JSON。F1 的 validateMemory 回调保留在执行边界。隔离开关排除正式 authority，因此带真实 MemoryService 的 SDK 联合运行未验证，F1 回归独立进行。

## 验收证据

Node 24.13.0、npm 11.20.0（用锁定 Node 直接启动 npm-cli.js）、Playwright Chromium 145.0.7632.6 revision 1208，OB 3.6.14 独立临时目录。以下为本机结果，不代表远端 CI。安装命令均使用 --no-audit --no-fund。

|命令或阶段|退出码|结果|
|---|---:|---|
|npm ci、npm --prefix server ci、npm run test:browser:install|各 0|根 152 包，server 最终 82 包，使用锁定浏览器|
|npm --prefix server run build|0|V4 类型通过|
|node --test --test-name-pattern=F3 server/tests/browser-tool-bridge.test.mjs server/tests/sdk-calendar.test.mjs|0|27/27，零跳过，含下列负例|
|npm run test:all|0|静态分析通过，基础 7、服务端 326、存储浏览器 6、服务端浏览器 5，合计 344/344，零跳过。专项已包含其中|
|npm run test:memory|0|45/45，零跳过。另在中间副本串行跑四个 memory-*.mjs 测试文件，38/38，退出 0，不叠加计数|
|两独立进程分别设置 SNOW_F3_BENCH=legacy 或 sdk，执行 node --test server/tests/sdk-calendar.test.mjs|各 0|各 1 个基准任务，复测后清除该变量|

- HTTP 记录器实际接收请求，三协议 × JSON/SSE 均验证普通回答 1 请求 0 读取、日历 2 请求 1 读取，第二轮除工具清单外与旧请求相同。检查自定义 /custom/ 路径、缺失 usage、错配结果、第二轮再调工具、503 和超时。反向代理验证限路径拼接与本地转送，未连外部代理。
- Chromium 合成存档逐协议比较旧与新，均为 2 次传输、1 次页面回执、1 条完成消息，限制角色与日期，业务数据未改。另覆盖切角、撤权、取消、执行失败、错误回执 ID、拒绝、断流、异常输出、无工具回答、开关关闭、非试点角色、重复请求、越权工具、多调用与参数越界。
- 初次 HTTP 对照误将旧引擎也预期为末轮无工具，修正为分别断言旧有工具、新无工具，再比较其余字段，随后定位并修复上述 usage 差异。首轮完整门禁发现浏览器计时脚本 4 个 lint 错误，已改为显式 globalThis。D 盘初次运行的 E3 四项在 C 盘分别复跑 4/4。首次 npm run test:all 退出 1，基础 7/7、服务端 307/321、存储浏览器 6/6、服务端浏览器 5/5。14 项为断言失败，涉及 E3 页面句柄、日程同步、唤醒和预算，不能直接归因于超时。更换临时目录后另执行 node --test server/tests/business-cutover.test.mjs server/tests/character-daily.test.mjs server/tests/character-wake.test.mjs server/tests/wake-budget.test.mjs，退出 0，110/110。首次环境差异根因未确认，未修改这些模块。初次失败的合成临时目录按套件规则留在本机。 未修改既有超时、断言或门禁。

## 02E 成本对照

每列按旧 → SDK。每协议每引擎预热 1 次，30 次独立任务，SSE、本机 HTTP、合成工具回执，计时自调用引擎到返回最终文本，包含两次 HTTP。首次可见时间另用 Chromium 在点击后逐帧检测聊天线程出现完成文本，每格仅一次，包含界面和冷加载，不能与引擎耗时相减。

|协议|HTTP 次数|首轮 tools 字节|输入/输出 tokens|首次可见 ms|总耗时 p50 ms|p95 ms|
|---|---|---|---|---|---|---|
|OpenAI Compatible|2 → 2|1446 → 1011|14/6 → 14/6|61 → 105|5.72 → 6.58|11.92 → 12.14|
|Gemini Native|2 → 2|1431 → 1017|14/6 → 14/6|60 → 80|2.31 → 5.42|3.05 → 8.17|
|Anthropic Native|2 → 2|1388 → 982|14/6 → 14/6|52 → 56|3.05 → 4.54|5.40 → 6.92|

第二轮旧引擎再次携带定义，SDK 省略。tokens 为模拟供应商每轮固定 7/3 的聚合，用于检验记账，不能估算真实节费。两个独立 Node 进程从基准开始至三协议完成，RSS 增量 17,891,328 → 38,957,056 字节，heapUsed 增量 10,495,088 → 26,531,520 字节。包含 SDK 动态加载和运行时缓存，未强制 GC，非峰值或泄漏判定。并行测试、机器负载及固定执行顺序会影响延迟。

## 回滚与交接

关闭 syntheticCalendarPilot 或不传，下一次隔离宿主启动走旧引擎。先停止新任务并排空或取消在途工作，禁止自动回放，尤其不要把未知结果当未执行。已验证新旧各自进程内重复 attempt 返回 409，未证明跨重启持久去重。无需迁移、回写或修复存档。若撤除代码，在独立环境使用 F2-07 与其原锁文件。

交 07 重点复核请求局部原生历史、权限失效窗口、SDK 对工具异常的封装、供应链成本、试点隔离与统计口径。F2-08 合入后必须重查共享代码、b1/client 的派发和用量接口、F1 来源与绑定、托管预算预留与关停、core/app 和 index 启动注入，并重跑专项、全门禁与记忆回归。未授权全面替换或 F3-03。
