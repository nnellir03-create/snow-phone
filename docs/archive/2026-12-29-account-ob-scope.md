# 账号同 ID 旧档隔离复测

2026-12-29，dev/remove-e5，8b7bc20 加既有 57 个未暂存和 20 个未跟踪文件。沿用[上一批](2026-12-29-account-ob.md)开发树。开始时另存索引、补丁和独立恢复副本，77 个文件逐字节比对通过。原审查与独立复验目录只读。

## 修复

- [目录及回执](../../server/src/memory/catalog.ts)和[管理视图](../../server/src/memory/service.ts)按角色、空间、任务类型与状态、实体归属核对凭证。偏好只显示来源角色的有效消息。旧历史回执不能隐藏同 ID 普通笔记，历史实体仍要核对计划、绑定、活动回执和整轮来源。真实历史丢失计划或绑定时拒绝展示。新建请求不能覆盖已撤回而不可见的条目。
- [时间线与关系](../../server/src/memory/facts.ts)不返回旧版本正文，旧回执不影响时间、证据、可信度。更正和重复标记取自当前空间可见端点，保留有效关系及拆分。独立版继续使用旧版本和旧边。
- [编辑和写入](../../server/src/memory/jobs.ts)、[历史撤销](../../server/src/memory/rebuild.ts)不接受无关回执授权、阻止撤销或确认重复保存。历史提取不按旧版本正文去重。[原文检查](../../server/src/memory/source-window.ts)保留旧凭证的限制，旧可见标记不能授权空间回执。没有删除、重写或迁移旧行。

## 验收

仅在隔离 Docker 合成副本执行。snowphone-g204:final，Node 24.13.0、npm 11.20.0，根和 server 分别 npm ci --ignore-scripts --no-audit --no-fund --fetch-retries=1 安装 84、106 包，退出 0。测试断网、取消全部容器能力，HOME 和 TMPDIR 为 /tmp，遮蔽 /lab/source，取消新旧 OB 配置。server 下 npm run build 退出 0。523 个服务端源码和测试文件与验证副本哈希一致。

[新增回归](../../server/tests/memory-space-evidence.test.mjs)共 14 项。首版夹具在三处复用消息 ID，触发唯一约束。改为每条消息独立 UUID 后在修复前副本重跑，35 项中 20 通过、15 断言失败，含复验报告五项。随后前台重复保存和不可见实体覆盖两项在修复前 28/30，未标记历史丢计划一项在加固前 30/31，均退出 1。最终聚焦组 38/38，退出 0。分组存在重叠，不累加。

- 原 cross.sh 13/13，退出 0。原 versions.sh 3/4，退出 1，两项新增版本和更正边用例均通过。原始草稿探针仍要求 pending 和过期 review 整行不变。实际中断授权已取消，新鲜正文保留，过期正文清空，遵守原隐私期限。
- 原 retest.sh 账号组 242/242、兼容组 157/157，分别退出 0。原 account-browser.test.mjs 第 241 行仍为日记 0 对 1，3 通过、1 失败，脚本退出 1。独立 mobile.sh 用新上下文和合成账号验证归档、清除、恢复等流程，10/10，退出 0。Playwright 1.58.2，Chromium 145.0.7632.6，修订 1208。手机补测不覆盖日记自动生成。
- 针对独立版、目录、历史、来源、图谱和阶段摘要追加下列测试。最终源码三次各 771/772，退出 1，每次均为不同用例在 Chromium 启动时 SIGSEGV，未进入页面断言。第三次启用容器 init 和 1 GiB 共享内存。保留这些参数并改用镜像默认非特权用户后，同一命令 772/772 通过，退出 0。未更改断言、超时或浏览器版本，崩溃根因未确定。

```sh
node --import ./guard.mjs --test tests/memory-space-evidence.test.mjs tests/cross.mjs tests/version-cross.mjs
node --test --test-concurrency=2 tests/memory-catalog.test.mjs tests/memory-exchange.test.mjs tests/memory-facts.test.mjs tests/memory-native.test.mjs tests/memory-privacy.test.mjs tests/memory-rebuild.test.mjs tests/memory-recovery.test.mjs tests/memory-shared-graph.test.mjs tests/memory-stages.test.mjs
```

复测命令、检查点、独立差异和合成日志存于开发树旁的 obfix29b 目录。cross.mjs、version-cross.mjs、vault-cross.mjs 和 mobile.mjs 放在隔离副本 server/tests，guard.mjs 和原探针 original.mjs 放 server。未运行全量套件、GitHub CI、真实服务或部署。未提交、推送或迁移。
