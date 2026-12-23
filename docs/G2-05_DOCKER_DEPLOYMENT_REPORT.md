# G2-05｜SP + OB 标准化 Docker 部署验收

2026-12-17 · 本机隔离候选，提交 07 审查。**建议在独立复验及用户批准后进入 G2-06。当前未放行代理接入或生产部署。**

## 1. 固定基线与检查点

已核对 G2-04 最终报告、交接、架构、路线图、AGENTS、回归入口和 G2-03。PR #3 合并后 SP 根包 1.0.0、server 0.1.0，固定 0ddb53c6e48e8fedbe6d46eebd4d73522e2aa8b8。P3 已统一 LF，memory-stdio.mjs SHA256 44101335D650262144605CBE7DB832F2123151257E972D3C1DFE2162B912A6ED，ob.ts 为 A4C3D29312B839365F2D2614C744C3F5BFE684C948CE3391F3A86A7CE40D5F09。上轮合并后全量 343/343，记忆 47/47，stdio 11/11，F2 单独复跑 130/130，冻结探针 20023 ms 超时、28028 ms 观察已退出。G2-03 的 scripts/init-business.mjs 及 server/tests/g203.test.mjs 保持原样。

独立工作树 codex/g2-05-docker，相邻上级目录 baseline.tar 为 Git 检查点，可向新目录解包。部署文件尚未提交，SP 归档 SHA256 db3e9a96ae0f5d4f1b86c3b2f64a3e3bb1f8bb5246ee0f5f354238cde8b31e8c。OB 取 P0luz/Ombre-Brain 的 3.6.14，115d831d979bf67efc7150f976e2cb34c333c935，归档 9c58d4022b8dc5bc38b54ff093430dbb0250076e785544d62e1e7516a30afba2。使用测试副本 Git 对象，无真实 Vault。未修改业务、原开发树、云服务器或域名。

## 2. 构建与运行

Docker Desktop Linux Engine 29.9.2，Compose 5.6.1，amd64 Debian 12，宿主 Linux Engine 16 逻辑 CPU、16695287808 字节内存。固定基础镜像摘要见 [Dockerfile](../Dockerfile)，Node 24.13.0、构建 npm 11.20.0、Python 3.12.10。两份 npm 锁文件、server TypeScript 编译和生产依赖裁剪，OB 独立 venv 用 pip --require-hashes 和 pip check。包含原前端、静态资源、可选 ncm-cli、运行脚本、OB 源码及 LICENSE、NOTICE.md。SP AGPL-3.0-only，OB MIT，分发须保留版权和许可文本、提供适用的对应源码并核对各依赖许可。本轮未外发镜像。

|镜像|本地 Docker image ID|大小|
|---|---|---|
|snowphone:0ddb53c-g205|sha256:c6110164977b57e0723397c4b9af66bce2bf0881aadca0f6ac1ffcd95b35b1b1|1486680682 B|
|snowphone:0ddb53c-g205-rebuild|sha256:14647bf339aaaa369e128a97dff00ed3bb454a712736f92bddd51b626186afd6|1486680788 B|

两次无缓存构建输入固定，输出摘要不同。可复现构建流程与功能，未达逐字节复现。后续迁移宜保存已验镜像及摘要，禁止复用标签覆盖旧版。Python 构建工具和 npm 安装工具的下载、构建时间及 provenance 仍可能影响结果。

[Compose](../compose.yaml) 单一服务，docker-init 为 PID 1。启动脚本锁定 /state 后 exec Node。Fastify 仅监听容器 127.0.0.1:8765，OB 经 /venv/bin/python -B -u /ob/src/server.py 走 stdio。无 OB 端口。network_mode none 阻断普通出入站，宿主机浏览器和 Caddy 当前也不能连接。原生 Linux host 网络可以让宿主代理访问回环，但扩大对宿主服务的可达范围且有端口冲突。bridge 端口映射不能直接访问容器回环，需另审入口设计。未放宽 Host、Origin、CSRF、Cookie 或代理信任，未启用 Tailscale 或模型供应商。后续仅在 G2-06 审查反向代理边界。

项目独立命名卷挂载 /state。home/.local/share/snow-phone/config 持久化配置，business 保留完整 E3 发布根、代次、history、baseline、媒体、恢复媒体和 F2 SQLite 状态，memory 保留 OB 角色目录与写锁。scope 区分 local/test/prod。卷根 0700，配置库 0600，10001:10001。init 仅空卷首次创建，发布标记缺失或不匹配时拒绝，check 和 serve 复用原 E3 校验。目录 flock 负责配合该入口的实例互斥，不能防范拥有 Docker 管理权限者绕过入口。运行根只读，cap_drop ALL，未挂 Docker Socket。进程日志由 local 轮转，OB 目录内 runtime.log 仍需长期容量治理。环境和 /opt/snowphone 路径规划、迁移、回滚见 [操作手册](G2-05_DOCKER_OPERATIONS.md)。

## 3. 执行证据

日志保存在工作树同级 logs/，命令参数和每步退出码见 life2.log（本地证据，未随仓库提供 `../../logs/life2.log`） 和 results.txt（本地证据，未随仓库提供 `../../logs/results.txt`）。专项覆盖有重叠，不能将编号与独立测试条数相加。所有请求仅使用合成数据，无实际收费请求。

|场景|结论|实测证据|
|---|---|---|
|T01 固定构建|PASS|docker build --no-cache --platform linux/amd64 --progress plain -t snowphone:0ddb53c-g205 context，python deploy/build.py OB测试仓库路径 snowphone:0ddb53c-g205-rebuild，均 0。build.log、rebuild.log|
|T02 空卷|PASS|Compose run --rm -T app init 和 up -d --wait 成功。代次 eba3f66d-5d71-4093-97f3-49b29e95348f|
|T03 OB|PASS|实际适配器 health、hold、list、search，两个独立 Python 子进程|
|T04 数据|PASS|ProfileService、conversations、媒体对象与引用、配置 revision 1、OB 记忆在多轮恢复后核对成功|
|T05 隔离|PASS|alpha 聊天不能从 beta 读取，两个 Vault 分别只读回各自记录，跨 scope 启动拒绝|
|T06 F2 持久化|PASS，合成队列|BackgroundQueue 合成 handler 入队，停机重开后执行 1 次，重复 tick 和后续重开均为 0。正式 index.ts 没有注入 daily、wake 或 backgroundDispatch，未启用正式 F2 自动派发|
|T07 停止|PASS|docker top 观察到 Node 和 OB，stop 后退出 0，OOMKilled=false，后续同卷可重新取得写锁|
|T08 重启|PASS|restart 后同一容器 ID，停机读回全部合成断言|
|T09 重建|PASS|down 后 up，新 ID，同代次，配置、媒体、记忆与任务状态一致|
|T10 更新回滚|PASS，模拟|仅改变镜像标签元数据生成独立更新镜像，再切回原镜像，两次容器 ID 均变化。另以第二次真实构建镜像验证新卷恢复，不涵盖跨 schema 回退|
|T11 防覆盖|PASS|已有卷 init 返回 existing；竞争启动退出 1，scope 错配退出 1。refuse.py 在空 tmpfs 验证未初始化 serve 拒绝、switch.pending 导致 init/serve 均退出 1，原指针摘要不变，探针退出 0|
|T12 异常|PASS|只对专属测试容器的 Node 主进程发送 SIGKILL，RestartCount=1、healthy，之后再次读回数据成功|
|T13 冻结|PASS|deploy/freeze.cjs 用原断言，仅适配镜像路径，20015 ms 请求拒绝，28019 ms 检查已退出，无 SIGCONT 干预，退出 0|
|T14 权限|PASS|UID/GID、目录及数据库权限实测正确，根文件系统只读|
|T15 上下文与镜像|PASS，限定检查|python deploy/security.py 退出 0。15 类标记路径全部排除，scratch COPY 只收到两归档和两个脚本。检查镜像历史、元数据、运行目录常见敏感文件与空 state。不是任意密钥检测或完整供应链审计|
|T16 外部入口|PASS|docker port 为空，仅 lo，异常 Host、外部 Origin、无认证设置请求依次 403、403、401，无 Docker socket|
|T17 无 Qwen|PASS|核心健康，配置快照 tts/stt 均 null。启动日志声明未提供本地 ASR。无语音服务实测、无 UI 改动|
|T18 健康与资源|PASS，短测|容器内 GET / 返回 200 并含 E3 启动标记，15 秒周期、5 秒超时、3 次失败。下表为本机结果|
|T19 完整回归|PASS|同 SHA 的 snowphone-g204:final 开发测试镜像内复制新增部署文件，内部隔离桥，npm run test:all，7+325+6+5=343/343，0 跳过，退出 0。运行镜像不带浏览器开发套件|

python deploy/accept.py 首轮退出 1，故障注入按 comm=node 未找到显示为 MainThread 的进程，未发信号。改为匹配实际 node 和 server/dist/core/index.js 两项 argv，增加配置与范围校验。在新项目 g205-590768830a 完整运行退出 0，保留 life.log、life2.log。无业务修订或断言降级。命令细节见操作手册。完整套件初次和最终复跑均 343/343（all.log、all-final.log）。最终复跑命令如下，工作树为本轮仅含 Git 基线与交付文件的独立目录。

~~~sh
docker run --rm --init --platform linux/amd64 --network g205-ci --dns 127.0.0.1 --cpus 2 --memory 3g --memory-swap 3g --pids-limit 512 --shm-size 512m --mount "type=bind,src=$PWD,dst=/review,readonly" snowphone-g204:final sh -c 'cp -r /review/deploy /review/Dockerfile /review/compose.yaml /review/.dockerignore /review/.env.example . && npm run test:all'
~~~

g205-ci 为临时 internal bridge，gateway_mode_ipv4=isolated。另做同机停机只读卷复制及 tar 去除旧 session-links.txt 后向空卷恢复，两种方式均通过 G2-03 check 和 probe.mjs check，退出 0，见 migration.log、tar.log。未实际跨云。

## 4. 资源与风险

|观测|本机结果与口径|
|---|---|
|无缓存构建|SP 构建 RUN 的 cgroup memory.peak 1415036928 B，OB 安装 875782144 B。二次为 1386881024、856911872 B。阶段可能并发，未测整个 BuildKit 守护进程峰值，不按简单相加推算云端|
|空白 SP|docker stats 60.69 MiB，CPU 0.01%，容器峰值 93921280 B|
|启动后 SP + 一个预热 OB|137 MiB，采样 CPU 0.00%，容器峰值 172388352 B。离线双角色探针记录两个 OB PID|
|F2|合成任务两次 tick 用户/系统 CPU 1299/385 µs，所在离线进程容器截至当时峰值 31961088 B，并非 F2 独占或生产模型预算|
|du -sk|主库 552 KiB，历史 20，baseline 460，媒体和恢复媒体各 16，home 112，memory 9348。可能共享硬链接，不直接累加|

沿用 G2-04 验证过的每容器 2 CPU、3 GiB、无额外 swap，基于三角色约 462 MiB、含浏览器记忆约 777 MiB 的短测保留余量。目标 4 GB 主机仍需预留系统和 Caddy 资源，本机未复现共享 CPU、宿主换页或 50 GB 磁盘压力。512 MiB tmpfs 会计入内存，E3 启动回放大库可能耗尽临时空间。长期数据增长、冷启动和备份窗口需实测。后续优先在独立构建机产出镜像。

OB 上游 108 个跳过项、内核不可中断等待、长期生产负载、断电恢复均 UNVERIFIED。确认退出前持续持锁。无真实端点、付费模型、云端容量、私人数据迁移或生产放行结论。G2-06 必须另行批准。