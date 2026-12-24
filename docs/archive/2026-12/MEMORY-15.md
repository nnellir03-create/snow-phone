# 记忆升级本地验证

开发基线为 GitHub main `10214af1662bcc0ac639fb685349624b45b0594d`。使用独立克隆 `feature/memory-15`，原工作区和运行版本未改动。仅使用合成对话、临时业务库和模拟文字服务，未接入用户存档或外部文字模型。下列结果为开发机观察值，GitHub CI 与部署另记。

## 环境和命令

Windows，Node 24.13.0，npm 11.20.0，Playwright 1.58.2 与 Chromium 1208，OB 3.6.14。首次沙箱内 npm 下载因 DNS 失败（退出 1）。在获准环境执行 `npm ci`、`npm --prefix server ci`、`npm run test:browser:install` 和 `npm --prefix server run build`，均退出 0。安装时使用已有缓存，关闭审计和募资提示。可选运行库单独锁定，`npm --prefix server/memory-runtime ci --ignore-scripts` 退出 0。

每批依次检查受影响模块、独立记忆套件与全量回归，计数按命令单列，各组可能重复。失败会阻止进入下一批。下列命令在项目根目录执行，Chromium、临时目录及 OB 均由隔离测试环境指定。

```powershell
npm --prefix server run build
node --test server/tests/midterm*.test.mjs server/tests/memory-*.test.mjs server/tests/chat-context.test.mjs server/tests/core-language.test.mjs server/tests/token-bill.test.mjs server/tests/ob-memory-center.test.mjs
node --test server/tests/memory-account-volume.mjs
npm run test:memory
npm run test:all
```

## 15A 本地检索

- 改动范围为 [运行库](../../../server/memory-runtime/encoder.mjs)及锁文件、[进程调度](../../../server/src/memory/encoder.ts)、[排名与索引](../../../server/src/memory/hybrid.ts)、OB 快照、记忆服务与设置、中期原文、记忆中心、导入菜单、合成测试和记忆文档。未改动 OB 持久化配置或历史原文。
- 基线独立记忆套件退出 1，49 通过、1 失败、2 项平台跳过。原始 `memory-live.mjs:715` 单测也因入口为 0 失败。修复本地旧回复的只读入口后，后续断言又与服务端补足历史的[现行合同](../../API.md#私聊历史引用和撤回)冲突。关闭历史时继续断言所有请求都没有原文，默认窗口逐项核对问答只在服务端历史出现，两种模式均核实浏览器输入、召回记录和实际提取请求不含导入原文。账号归档仍只能引用。
- 菜单两项退出 0，媒体硬链接在沙箱内被拒，获准环境中重跑菜单两项及归档与上下文 20 项均通过。混合排序测试发现缺省置顶字段的次序问题和编码中关闭权限的竞态，修复后排名与中期 48 项及 lint 均退出 0。
- `node --test server/tests/memory-hybrid-local.mjs` 使用固定权重、真实本地 E5 和 OB，预算为三条及 3000 个估算单位。首轮与其他重负载并行时混合检索 29/40，第 95 百分位约 1803 毫秒。改为并行准备本地查询向量与 OB 只读快照，保留同一 1.8 秒检索限制。错峰复测 2 项通过，退出 0。原检索 2/40，语义通道 31/40，混合 32/40（中期 15/20、长期 17/20），预留改写样本从 0/20 提升至 15/20。三组在 20 个无关问题均无命中。混合检索中位数 205 毫秒，第 95 百分位 262 毫秒，60 次常规查询无超时。901 条近期消息的压力场景在约 1813 毫秒完成词面回退。20 条长期记忆冷建索引约 1673 毫秒。单独加载后运行八条样本，进程常驻内存约 470 MiB。这些样本刻意采用改写，不能外推日常命中率。
- 记忆中心首次并行验证在等待页面时超过原有 10 秒上限，独立套件退出 1。原超时及断言未变，按测试名复测通过。最新受影响模块 136 项通过，897 条合成记忆的重启测试 1 项通过，均退出 0。Windows 条件跳过的两项 Linux 进程测试已在本机禁网、只读 Docker 容器中运行 `node --test /verify/tests/memory-stdio.mjs`，11 项全部通过，退出 0。
- 单独进程另测 16 条合成中长段落，模型冷加载 1301 毫秒，三次编码分别为 605、327 和 309 毫秒。进程常驻约 478 MiB，Node 的 `process.resourceUsage().maxRSS` 报告峰值 562 MiB。此为当前 CPU 主机的样本值。部署前应核对目标主机可用内存，尤其是多进程实例。
- 独立记忆 52 项通过、2 项 Linux 专用条件跳过，退出 0。复查发现重建和预览持有 OB 队列，合成阻塞编码测试中两项操作都未释放队列，测试退出 1。将编码移到队列外，复核权限、来源和快照后再使用结果。单项及混合检索、中期回归 61 项通过，退出 0。
- 首轮 `npm run test:all` 静态检查通过，3123 通过、3 失败，退出 1。合成唤醒、聊天取消导航、转账卡片三处均为 Chromium 打开本地页面超过 7 秒。在三个文件上用 `node --test --test-concurrency=1 --test-name-pattern` 依原测试名串行重跑，3 项均通过，退出 0。后续整套验收仅将本机测试父进程限定为 8 个逻辑处理器（PowerShell `ProcessorAffinity=21845`），沿用原脚本、全部用例和超时。
- 再次执行本地 E5 对照 2 项和关联回归 137 项，退出 0。原检索 2/40、语义 32/40、混合 33/40，预留样本 15/20，负例 0/20，混合中位数 144 毫秒、第 95 百分位 162 毫秒。两轮分数有波动。启用 E5 的独立记忆套件首次 48 通过、4 失败、2 条件跳过，退出 1。3 项 OB 初始化超时，1 项等待页面超时。保留模型和同一组参数，按名串行复测 4 项，随后 `npm run test:memory` 52 通过、2 条件跳过，两轮均退出 0。
- 未设置模型目录的标准 `npm run test:all` 重跑退出 0。静态检查通过，基础 18、服务端 3094、存储浏览器 9、服务端浏览器 5，共 3126 通过，零跳过、零失败。通过 15A 后进入 15B。
