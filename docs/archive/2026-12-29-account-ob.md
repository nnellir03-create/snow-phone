# 账号记忆与旧库边界验收

2026-12-29，dev/remove-e5，8b7bc20 加本地工作区。未提交、推送、部署或迁移。

## 变更与边界

- [草稿和回执回归](../../server/tests/account-legacy-boundary.test.mjs)覆盖重开 writer、只读、同设置、首次改设置和领取、跨角色和空间、观测满 24 小时、已采纳记录和旧提案禁用。重启取消 pending 的执行资格，未到期正文随原期限清理。停机期间没有后台清理，重开只读不写库。
- [四项旧夹具](../../server/tests/account-memory-read.test.mjs)用内存 SQLite、账号 writer 和禁止访问 manager 的哨兵。旧凭证不贡献当前条目数量，单独放入一条有效空间材料核对摘要。旧目录查询、启动探测和同 ID 旧来源干扰已隔离。新前台保存带空间绑定。旧无绑定回执无法为已撤回原文授权，也不提供列表来源和时间。未重写存量行。保留历史来源、撤回、更正和旧授权判断。
- [整账号转移](../../server/tests/account-vault.test.mjs)使用 Fastify 注入和合成目录，实际导出、清除、导入，核对活动和归档角色、错误账号、未注册目录、同级文件、所有者及软硬链接。不能无损转移时返回 HTTP 400，保留原代。旧库同级 config.yaml、writer.sqlite3 或索引存在时也会拒绝，未扩大格式白名单。显式全账号重置仍会删除整个旧档。没有验证真实旧库。
- [账号构建](../DEPLOYMENT.md#账号开发镜像)使用独立 Dockerfile 和内存探针。保留独立版原配置、共用模块和 Python。未启动线上入口、未提供真实凭据。未验证真实 OB 子进程或监督进程全链路。

## 复现与结果

仅在 Docker 隔离副本执行。snowphone-g204:final，Node 24.13.0，npm 11.20.0，Playwright 1.58.2，Chromium 145.0.7632.6，修订 1208。根和 server 分别运行 npm ci --ignore-scripts --no-audit --no-fund --fetch-retries=1，84 和 106 包，退出 0。测试断网、无额外能力，清空新旧 OB 环境变量并遮蔽 /lab/source。以下测试命令在 server 运行。

- 修复前初组 0/7，两个草稿正文误清、一个旧目录读取、四个夹具触发旧 getter。归档 1/6，未注册、附属文件、错误标记导出及两种链接下覆盖式导入未被拦截。构建选择 0/1，缺账号配方。追加同 ID 原文、发现查询、来源和时间、前台绑定回归分批出现 3/4、4/5、5/6、5/7，均退出 1。
- npm run build 退出 0。账号哨兵在旧适配器或管理器方法调用时退出 86。首轮两组分别 214/214 和 157/157，退出 0，均无跳过。加强实际重开 writer 后单跑 account-legacy-boundary 和 account-memory-read 共 11/11，退出 0。
- 期间其他工作调整了 tool-selection.ts、account-memory-consent.test.mjs 和对应文档。本批没有修改这些文件。重新取样后 523 个 server/src 和 server/tests 文件与开发树哈希一致，下面两组分别 228/228 和 157/157，均退出 0，无跳过。镜像构建和原探针对应此前的快照。追加验证首次安装因 npm 缓存路径无权限退出 243，改用临时缓存安装成功。容器默认临时目录不可写导致账号组 221 通过、7 项 mkdtemp 失败，浏览器单测同样初始化失败，均退出 1。改用 /tmp 后重新执行，浏览器仍复现下述日记断言。
- 原审查 probe.mjs 只读复制后原样重跑 1/2，退出 1。同 ID 检查通过。要求未过期 pending 保持原状态且过期 review 仍保留正文的全行相等断言与重启失效和隐私期限冲突。实际三条依次为 cancelled 保留正文、cancelled 正文为空、review 保留正文。
- docker build -f deploy/Dockerfile.account . 和断网只读容器内 node deploy/account-probe.mjs 均退出 0。核对 UID 21091、账号入口、Python 3.12.10，未打包 /ob、/venv、旧 Python 适配脚本或独立探针。
- node --test --test-concurrency=1 tests/account-browser.test.mjs 退出 1，3 通过、1 失败。首次进入和重载的存储不写入检查通过。第 241 行日记期望 1 实得 0，重跑及 Asia/Shanghai 时区一致。基线首次 tmpfs 无写权限，编译退出 2，改为独立可写 tmpfs 后用修复前源码复现同一断言。后续浏览器归档步骤未验证，接口往返另已通过。未运行全量套件或 GitHub CI。

```sh
node --import ./guard.mjs --test --test-concurrency=2 tests/account-build.test.mjs tests/account-vault.test.mjs tests/account-data.test.mjs tests/account-memory-read.test.mjs tests/account-legacy-boundary.test.mjs tests/memory-space-*.test.mjs tests/memory-entity-analysis.test.mjs tests/account-memory-consent.test.mjs tests/account-explicit-memory.test.mjs tests/account-memory-dialogue.test.mjs
node --test --test-concurrency=2 tests/sense-memory.test.mjs tests/memory-management.test.mjs tests/memory-retry-batches.test.mjs tests/accounts.test.mjs tests/memory-spaces.test.mjs tests/memory-browse.test.mjs tests/memory-routing.test.mjs tests/memory-unified.test.mjs
```

guard.mjs 是原审查哨兵的本地只读副本。独立差异、检查点、日志和 retest.sh 留在开发树旁的 obfix29 目录。未修改 CI 工作流。
