# G2-05-R1｜存量配置 SQLite 防覆盖复验

2026-12-17 · 修复候选通过本地验收，待 07 独立复验。原 G2-05 报告 T11 对配置数据库的结论由本报告补充。未合并，G2-06 暂停。

## 基线与范围

SP 0ddb53c6e48e8fedbe6d46eebd4d73522e2aa8b8、OB 3.6.14 115d831d979bf67efc7150f976e2cb34c333c935。原交付包 15 个文件已逐一校验 SHA-256。工作树 codex/g2-05-docker。只改部署入口和配套构建、模板、测试、文档，未更改 server、F1、F2、E3 或 OB。原包及 07 证据保留。下列日志位于工作树上一级 r1/。

## 失败与修复

07 两个原探针仅在断网空 tmpfs 运行。旧镜像 snowphone:0ddb53c-g205-rebuild 的检查只看文件存在、大小和链接。ConfigRepository 对 user_version=0 自动建表。损坏库 check/init/serve 为 0/0/1，探针断言退出 1。错库为 0/0/启动超过 5 秒，原表数 1 变 9。错库探针本身为观察脚本，旧版退出 0 不代表通过。见 red07.log、wrong07.log。新增测试在旧版首先因 check 返回 0 失败，见 redSuite.log。

1. deploy/start.py 已持有 /state 排他锁，先检查路径，再在独立 /tmp 目录复制主文件和非空 WAL。拒绝未解决的非空回滚日志及明显无效的 WAL 头，SHM 从副本 WAL 重建。对存量卷三个入口统一先验，失败先于 E3 检查及正式配置开库。空卷仍经原始 init 引导。
2. deploy/check-config.mjs 使用 Node 只读 SQLite 连接校验副本。要求完整性、外键、全部 schema 对象及定义、单例版本状态、激活授权与语音能力一致。v1 依据仓库 native-protocol.test.mjs 的原始建表 SQL，v2 依据同一构造器在独立文件生成的标准库。仅在副本上演练真实构造器、读取和迁移后复验，错误不输出配置值。原件的合法 v1 仅在正式 serve 时按既有语义迁移。
3. Dockerfile、.dockerignore、deploy/build.py 仅额外纳入检查模块，security.py 同步允许清单。默认标签统一为新候选，原有 .env 或环境变量需手工核实。详见 [操作手册](G2-05_DOCKER_OPERATIONS.md)。

## 最终镜像及结果

本机 Linux amd64，Node 24.13.0、npm 11.20.0、Python 3.12.10。python deploy/build.py <独立OB源码路径> snowphone:0ddb53c-g205-r1 无缓存构建退出 0。镜像 ID sha256:36e3457c4477e81eec7cd9361c6899bc7406e40bd94e13ad85e8bb42e58e2231，1486685783 B。镜像内 start.py 与 check-config.mjs 的 SHA-256 分别为 9965e7099ad182af75b96664c7d7f2265c29e54a7eba3389feb0c71168b4dbe4 和 eb038353159c9da7df062b66f580535690c912195888d88023ac71d08f8e4cfb，匹配工作树。

|验证|结果|退出码与证据|
|---|---|---|
|07 损坏库|check/init/serve 均 1，字节不变|0，probe07.log（本地证据，未随仓库提供 `../../r1/probe07.log`）|
|07 错库|三个入口均 1，原表数保持 1，原件不变|0，wrong07fixed.log（本地证据，未随仓库提供 `../../r1/wrong07fixed.log`）|
|deploy/config-test.py|22 个通过项，包含 17 个拒绝场景及 5 个正常检查点|0，config.log（本地证据，未随仓库提供 `../../r1/config.log`）|
|deploy/refuse.py 与 python deploy/security.py|E3 中断拒绝，15 类排除通过，构建上下文仅 5 个输入|均 0，refuse.log、security.log|
|python deploy/accept.py snowphone:0ddb53c-g205-r1|随机项目 g205-c56eda2742，单写者、范围、真实 OB、聊天、媒体、队列、重建更新回滚和 SP 崩溃后一次重启恢复健康|0，life.log（本地证据，未随仓库提供 `../../r1/life.log`）|
|deploy/freeze.cjs|20021 ms 拒绝，28026 ms 已退出|0，freeze.log|
|npm run test:all|7+325+6+5=343/343，失败 0，跳过 0|0，all.log（本地证据，未随仓库提供 `../../r1/all.log`）|

新增断言逐次比较目录文件名、inode、mtime_ns、权限与 SHA-256，覆盖损坏、无关、伪版本、缺表缺列、缺触发器、错误状态、外键、参数、能力、附加表、回滚日志和 WAL。有效 WAL 的 revision 17 及 v1 活动配置 revision 7 读回正确。开发探针首轮未预期正常 serve 生成 session-links.txt，因此清场断言失败。调整为保留该文件，仅清理 tmpfs 下明确列出的测试库文件，继续将会话文件纳入防改写比较。保留 test1.log、test2.log。

所有探针仅合成数据。07 探针使用操作手册中 config-test.py 同样的 docker run 参数，分别挂载原 probe07.py 和 wrong07.py。完整回归在同一固定 SHA 的开发测试镜像运行，测试仓库与部署入口分别验收，未新增远端 CI。实际命令如下，临时网络为内部隔离桥，无外网默认路由。

~~~sh
docker run --rm --init --platform linux/amd64 --network g205-r1-ci --dns 127.0.0.1 --cpus 2 --memory 3g --memory-swap 3g --pids-limit 512 --shm-size 512m --mount "type=bind,src=$PWD,dst=/review,readonly" snowphone-g204:final sh -c 'cp -r /review/.gitignore /review/deploy /review/Dockerfile /review/compose.yaml /review/.dockerignore /review/.env.example . && npm run test:all'
~~~

## 保留边界

严格匹配固定版本的 schema，未确认的历史变体可能被拒绝。结构身份无法证明同结构库属于哪个人。依赖同卷锁、可靠本地文件系统及足够的临时空间，不能阻止管理员绕过入口并发写入。WAL 可见性依赖 SQLite 恢复逻辑，不保证检测全部尾部损坏或断电场景。回退限停机保全现场和离线比对，旧版仍有已知错库风险。未验证 OB 上游 108 跳过项、真实云负载、长期运行和内核不可中断等待。未触碰私人数据、生产或域名。
