# SnowPhone 本机隔离容器操作手册

仅用于本机合成数据。Docker Linux Engine、Compose v2 或更高、Git、Python 3.12，linux/amd64。运行命令前进入仓库根目录。不要在包含私人数据的环境中尝试验收脚本。此版不开放宿主访问，浏览器代理、Caddy、私域名和云端均不在本次操作内。

## 构建

准备可访问固定提交的本地 Git 仓库。SP 来源 https://github.com/nnellir03-create/snow-phone ，OB 来源 https://github.com/P0luz/Ombre-Brain 。使用不含私人 Vault 的 OB 测试仓库。下例的 OB 路径可替换。

~~~sh
python deploy/build.py ../OB-TEST-G2/source snowphone:0ddb53c-g205-r2
docker image inspect snowphone:0ddb53c-g205-r2 --format '{{.Id}}'
python deploy/security.py snowphone:0ddb53c-g205-r2
~~~

始终通过 build.py 生成最小构建上下文。不要直接把开发目录送给 Docker。固定 SP、OB 两个 Git 对象，按 LF 归档后在宿主和 Dockerfile 中验证 SHA-256。源码来自固定对象，部署文件来自当前待审查目录。归档格式不同也会拒绝，先复核 Git 版本、导出和摘要，不绕过校验。构建需要依赖仓库网络。运行无需外部服务。不要把私钥、代理授权或真实配置放进构建参数。

## 首次运行

.env.example 只有公开默认值，复制为未跟踪的 .env 或显式使用 --env-file。以下每次必须保持相同项目名和 SP_SCOPE。先检查 shell 中没有同名变量覆盖。示例项目只用空卷。用另一个名字启动会创建另一份状态。

~~~sh
docker compose --env-file .env.example -p snowphone-local config
docker compose --env-file .env.example -p snowphone-local run --rm -T app init
docker compose --env-file .env.example -p snowphone-local up -d --wait --wait-timeout 90
docker compose --env-file .env.example -p snowphone-local ps
docker compose --env-file .env.example -p snowphone-local exec -T app node deploy/health.mjs
docker compose --env-file .env.example -p snowphone-local stop
docker compose --env-file .env.example -p snowphone-local run --rm -T app check
~~~

服务固定 10001:10001，/state 要求 0700，同一文件系统必须可靠支持 flock、SQLite、重命名和硬链接。只用本地 Linux 卷，不跨机器共享活动卷。Compose 负责 init 进程和信号转发，Python 先锁定目录，子进程继承同一锁，最后 exec Node。不可绕过入口启动第二个写者。停机后再做维护。scope 只在 E3 和配置初始化成功后发布，缺少标记、范围不符、未知内容或恢复链错误均拒绝启动。保留现场，先做只读副本，再按 E3 恢复流程在空目标验证，禁止补写指针和锁。已损坏卷不应就地反复执行 init。

健康检查在容器内请求已装配 E3 的根页面，不调用模型。unhealthy 不会自动触发 Docker restart，进程退出才适用 unless-stopped。启动对完整代次做临时拷贝和增量回放，/tmp 的 512 MiB 仅适合本轮小库。大型库先评估峰值及恢复耗时，另配独立私有临时盘并审查，不能跳过检查。

## 停机备份、迁移、更新和回滚

1. 停服，确认没有同卷运行容器。记录 compose 项目名、SP_SCOPE、镜像 ID、部署文件和卷名。备份整个 state 卷，包含 scope、home（含配置 SQLite）、business（包括代次、历史、baseline、媒体、恢复媒体、任务及回执）、memory（含每角色配置、Vault 和租约文件）。不得仅复制主库。旧 session-links.txt 属于临时凭据，不转移也不打印。备份包含敏感配置，应离线加密并限制读取。
2. 示例在可信 Linux 主机以只读源卷制作本地离线包。先确认源卷确实存在，归档目录 0700，使用全新文件名。仅恢复本人校验过的包，保留 UID、权限与硬链接。不要在 Windows PowerShell 用文本重定向传递二进制 tar。

~~~sh
umask 077
docker volume inspect snowphone-local_state
docker run --rm --network none --read-only --entrypoint tar -v snowphone-local_state:/src:ro snowphone:0ddb53c-g205-r2 -C /src --exclude=session-links.txt -cf - . > state-new.tar
sha256sum state-new.tar
docker image save -o image-new.tar snowphone:0ddb53c-g205-r2
~~~

3. 在有授权的新主机导入镜像并核对 ID。只向同一环境范围、全新目标项目的空卷恢复。以下例子用同机另一项目演示命令。目标不存在时 Docker 按镜像 /state 权限创建卷。只从停机快照恢复，与已经活动的配置和数据保持隔离。

~~~sh
docker image load -i image-new.tar
docker compose --env-file .env.example -p snowphone-copy run --rm -T --entrypoint sh app -ec 'test -z "$(ls -A /state)" && tar -C /state -xf -' < state-new.tar
docker compose --env-file .env.example -p snowphone-copy run --rm -T app check
docker compose --env-file .env.example -p snowphone-copy up -d --wait
~~~

4. 更新时先在隔离副本验证相同数据格式，保留旧镜像并给新镜像唯一标签。停服后更新 SP_IMAGE，保持项目和 scope 不变，执行 check 和 up -d --force-recreate --wait。回滚时重复同样过程改回旧镜像。若发生不兼容迁移，保全故障现场，在另一个空卷恢复匹配快照，核对新增数据后另行审批切换。禁止 down -v、删除原卷、跨环境恢复或自动重发未决任务。
5. 未来规划 /opt/snowphone/{app,ob,private-data,config,backups,logs} 各自使用 test 与 prod 子目录，独立主机账户或访问控制、密钥和会话。数据根分别为 /opt/snowphone/private-data/test 与 /opt/snowphone/private-data/prod。项目 snowphone-test / snowphone-prod，SP_SCOPE=test / prod。此处仅为路径规划，当前 Compose 仅用项目命名卷，未在云端配置挂载。

## 复核

~~~sh
python deploy/accept.py snowphone:0ddb53c-g205-r2
docker run --rm --network none --read-only --tmpfs /state:rw,mode=0700,uid=10001,gid=10001 --tmpfs /tmp:rw,mode=1777 -e SP_SCOPE=local --entrypoint python -v "$PWD/deploy/refuse.py:/refuse.py:ro" snowphone:0ddb53c-g205-r2 /refuse.py
docker run --rm --init --network none --read-only --tmpfs /tmp:rw,nosuid,nodev,noexec,size=512m --cap-drop ALL --cpus 2 --memory 3g --memory-swap 3g --entrypoint node -v "$PWD/deploy/freeze.cjs:/freeze.cjs:ro" snowphone:0ddb53c-g205-r2 /freeze.cjs
~~~

accept.py 自动生成随机本机项目，在专属合成卷执行故障注入。正常结束移除测试容器，保留合成卷和模拟更新标签供审查。完整回归在同基线带开发依赖和 Chromium 的隔离测试镜像中执行 npm run test:all。正式运行镜像不带 Playwright 测试工具。

## G2-05-R1 配置库保护

已存在的项目先核对 SP_IMAGE。旧 .env 或 shell 变量可能仍指向旧镜像。使用 snowphone:0ddb53c-g205-r2 并在停机后执行 check。已有 v1 卷先做完整备份，确认检查通过后再启动，serve 会按原有逻辑迁移。离线 init/check 只在私有副本上演练迁移。切勿直接在原配置库上运行可写构造器来判断库类型。

应用持有卷锁后，仅复制 language-model.sqlite3 和非空 WAL 至 /tmp 的独立临时目录，不复制可重建的 SHM 索引。非空回滚日志、未知版本、结构不匹配、状态异常、缺失约束或恢复演练失败均拒绝。拒绝时停服，保留整个卷及伴随文件，在隔离副本中检查备份和版本，禁止删除日志文件、手改 user_version 或用空库覆盖。仅支持本固定版本生成的完整 v2 结构和仓库原生 v1 迁移路径。无法确认的历史变体先离线审查。

以下测试会在专用空 tmpfs 内反复建立合成配置库。不要挂载持久数据，不能通过 Docker 管理权限绕过正常启动入口处理真实卷。

~~~sh
docker run --pull=never --rm --init --network none --read-only --cap-drop ALL --tmpfs /tmp:rw,nosuid,nodev,noexec,size=512m --tmpfs /state:rw,uid=10001,gid=10001,mode=0700,size=128m -e SP_SCOPE=test --mount "type=bind,src=$PWD/deploy/config-test.py,dst=/probe.py,readonly" --entrypoint python snowphone:0ddb53c-g205-r2 /probe.py
~~~


## G2-05-R2 WAL 恢复保护

使用 snowphone:0ddb53c-g205-r2。入口在读取配置快照前验证 WAL 头、页大小及当前代次的帧校验链，并在临时副本上核对 SQLite 可见的最后提交帧。非空 WAL 不能因主库单独可读就丢弃。异常时停止重启，保留主库、-wal、-shm、-journal 及整个卷，制作停机副本再分析。不要先用 SQLite 客户端打开原件，禁止删 WAL、截断或覆盖主库。无法确认的残帧可能需要人工恢复。

单独运行 WAL 防覆盖专项时仅允许全新 tmpfs。脚本会在该临时目录内反复建立合成数据。

~~~sh
docker run --pull=never --rm --init --network none --read-only --cap-drop ALL --tmpfs /tmp:rw,nosuid,nodev,noexec,size=512m --tmpfs /state:rw,uid=10001,gid=10001,mode=0700,size=128m -e SP_SCOPE=test --mount "type=bind,src=$PWD/deploy/wal-test.py,dst=/probe.py,readonly" --entrypoint python snowphone:0ddb53c-g205-r2 /probe.py
~~~
