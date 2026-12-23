# G2-05-R2｜WAL 损坏与配置恢复保护

2026-12-17 · 本地修复候选，等待 07 独立复验。未合并，G2-06 暂停。

## 证据与修复

固定 SP 0ddb53c6e48e8fedbe6d46eebd4d73522e2aa8b8、OB 3.6.14 115d831d979bf67efc7150f976e2cb34c333c935。R1 全部文件已与交付清单核对。实验仅在隔离工作树、临时合成项目和全新断网 tmpfs 内进行。

- 07 原探针复现（本地证据，未随仓库提供 `../../r2/red07.log`） 在旧镜像中创建 4152 字节 WAL，主库修订号为 0，已提交值为 17。仅翻转偏移 24 的一位。旧 check、init 均返回 0，serve HTTP 200，停机 WAL 消失，读回 0，退出 1。新专项先在旧镜像失败于 check 意外返回 0，见 redSuite.log（本地证据，未随仓库提供 `../../r2/redSuite.log`）。
- 旧入口只看长度和魔数。SQLite 忽略损坏的 WAL 后，主库完整性检查仍可成功。07 原探针最后直接对损坏现场开库并要求读取 17，不能作为安全拒绝的断言。修后使用同一损坏方式，要求三入口拒绝且不接触原件；只有合法对照才开库读回。
- [start.py](../deploy/start.py) 在卷锁内，先复制主库与 WAL，在 SQLite 开库前检查格式版本、页大小与主库一致性、校验字节序、头部两字校验、页号、盐值和当前帧累计校验。逐帧读取，以最后一个提交帧计数。支持完整未提交尾部以及可识别的 RESTART 旧代次残留。对不明确的中断、跨代序列保守拒绝。
- 若双份本机 SHM 头一致且自身校验有效，会额外检查 WAL 丢失或相同代次的已知提交被截去。SHM 缺失不妨碍恢复。格式参考 [SQLite WAL 文件格式](https://www.sqlite.org/fileformat2.html#walformat) 及 [SQLite WAL 索引](https://www.sqlite.org/walformat.html)。
- [check-config.mjs](../deploy/check-config.mjs) 在隔离副本检查结构后，对存在已提交帧的副本执行 PASSIVE checkpoint，要求 SQLite 看到并完成的提交边界与扫描结果相同，再演练配置读取与迁移。原库不会用于预检 checkpoint。
- 新增 [wal-test.py](../deploy/wal-test.py)。.env.example、build.py、accept.py、security.py 及操作文档切换 R2 标签。未修改 SP 或 OB 业务逻辑、锁文件、原 07 探针和回归断言。

## 候选与测试

python deploy/build.py <固定OB测试仓库> snowphone:0ddb53c-g205-r2，linux/amd64 无缓存，构建（本地证据，未随仓库提供 `../../r2/build.log`） 退出 0。镜像 sha256:aa9b7dc3b95cb7706cf5468145afea1a97c3b7c6376f7800e06a6c485cac31d6，1486692620 B。Node 24.13.0、npm 11.20.0、Python 3.12.10。镜像内两文件哈希（本地证据，未随仓库提供 `../../r2/runtime.sha256`） 与工作树一致。详见 [操作手册](G2-05_DOCKER_OPERATIONS.md) 及 退出码记录（本地证据，未随仓库提供 `../../r2/results.txt`）。

|场景|实测|退出码|
|---|---|---|
|WAL 专项（本地证据，未随仓库提供 `../../r2/wal.log`）|22/22。17 项异常各自执行 check、init、serve，51 次均拒绝，5 项合法恢复均读回 17|0|
|07 损坏主库与无关库|三个入口均拒绝，无关库仍 1 表，见 probe07.log 和 wrong07fixed.log|均 0|
|R1 配置专项（本地证据，未随仓库提供 `../../r2/config.log`）|22/22，包括 v1 和 v2 恢复|0|
|中断与上下文|refuse.py、security.py，原 E3 指针不变，15 类排除仍通过|均 0|
|冻结|freeze.cjs，20005 ms 超时，28011 ms 观察已退出|0|
|生命周期（本地证据，未随仓库提供 `../../r2/life.log`）|python deploy/accept.py snowphone:0ddb53c-g205-r2，独立项目、竞争写入、重建、更新回滚、异常重启与数据读回|0|
|完整回归（本地证据，未随仓库提供 `../../r2/all.log`）|npm run test:all，7+325+6+5=343，失败和跳过均 0|0|

拒绝时逐次比对配置目录文件清单、inode、mode、mtime_ns 和 SHA-256，覆盖主库、WAL、SHM 等现场，并监测 serve 端口。场景包括头部、首帧、后续帧、撕裂帧、整帧丢失、索引存在但 WAL 为空或缺失。正例为正常 WAL、多次提交、RESTART 后复用、含未提交写入的尾部及无 SHM 重建。check/init 均保持现场，serve 正常关闭后确认修订号 17，未提交的 18 和测试位置记录没有生效。

专项均使用操作手册的临时容器命令，替换探针挂载文件。完整回归使用同基线开发镜像及只读挂载部署候选，独立内部网络，无外网默认路由。未创建远端 CI。

~~~sh
docker run --rm --init --platform linux/amd64 --network g205-r2-ci --dns 127.0.0.1 --cpus 2 --memory 3g --memory-swap 3g --pids-limit 512 --shm-size 512m --mount "type=bind,src=$PWD,dst=/review,readonly" snowphone-g204:final sh -c 'cp -r /review/.gitignore /review/deploy /review/Dockerfile /review/compose.yaml /review/.dockerignore /review/.env.example . && npm run test:all'
~~~

## 限制

检验用于检测意外损坏，不能鉴别蓄意重算校验值的篡改。没有可信索引、备份或外部水位时，整份 WAL 或完整提交后缀已消失可能无法识别。异常尾部宁可阻断启动，不自动修复。保留完整卷，禁止用存在已知缺陷的 R1 在故障现场启动。未实测断电、长期负载、生产主机或内核不可中断等待，OB 上游 108 项跳过仍未验证。
