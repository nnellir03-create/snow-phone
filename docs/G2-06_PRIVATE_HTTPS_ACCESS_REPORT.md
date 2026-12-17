# G2-06 私人 HTTPS 接入验收报告

2026-12-17 · 本机候选，提交 07 独立审查。**G2-07 暂缓**。未连接云端、未切换域名、未操作正式 Caddy、Ghost 或 Qwen。没有推送、PR 或合并。

## 1. 固定版本与恢复点

- G2-05 基线 033e084642e1f9afd2c697923c346c24df9b85ff。独立工作树 codex/g2-06-private。复核原验收报告、路线图、AGENTS.md、交接、架构和回归入口。原构建 0、全量 343/343、记忆 47/47、生命周期重跑 0。G2-04 R1 原冻结复验约 28 秒退出，G2-03 初始化由 deploy/start.py 调用 scripts/init-business.mjs。本轮沿用，未重跑冻结专项。
- 本地应用检查点 60dac4bcf9c5d465577986c20442c62dd7b2b25d，git archive SHA256 0cde2dd631f222f987a92fa695c5d6f1cdacc8c78b4f0a1f25292c5c4c77e951。OB 3.6.14 固定 115d831d979bf67efc7150f976e2cb34c333c935。部署配套文件单独提交本地审查，不可只取应用提交。合并若压缩历史须确保应用 Git 对象仍可获取，并重验构建锁。
- 本地 Linux amd64，Engine 29.9.2、Node 24.13.0、npm 11.20.0、Python 3.12.10。镜像 snowphone:60dac4b-g206，索引 sha256:3cb2972ffa7abcaca8026fd787a0081008d4c9f47c5d7390d8435264e7eab052。使用已核对摘要的 G2-04 ob.tar、应用归档、更新后 Dockerfile 和白名单入口文件。docker build --no-cache --platform linux/amd64 --progress plain -t snowphone:60dac4b-g206 (隔离构建目录)，退出 0。没有上传镜像。

## 2. 预审和实现

原 server/src/core/index.ts 监听 127.0.0.1:8765。server/src/b2/app.ts 使用 trustProxy:false、logger:false、默认 8192 字节、onRequest 调用 LocalAccess。server/src/security.ts 对已有模式核验回环、Host、Origin、Tailnet 身份和协议，内存会话绑定 Host，接口检查 Cookie 和写入 CSRF。设置页支持随机 Bearer 或同源 settings-session。core/app.ts 的旧音乐分流发生在 Fastify 外部，不能只给路由加认证。ai/core-client.js 原本只允许本机与 ts.net。G2-05 compose.yaml 为 none 网络，无发布端口，状态卷 /state，宿主无法通过自身回环访问容器。

1. server/src/core/private-proxy.ts、core/index.ts 启用专用 Unix 监听。默认分支未配时保留原本机行为，不存在私人远程入口。只配部分参数、模式冲突、域名非法或密钥不合规拒绝启动。独立目录与 E3 单写锁配套，严禁跨项目共用套接字目录。
2. core/app.ts 在路由前检查 Unix 对端、唯一 Host、唯一随机代理凭据、Origin 和禁用头，清除凭据后才进入 Fastify。拒绝旧接口。b2/app.ts、security.ts 保持原授权，私人模式签发 Secure、HttpOnly、SameSite=Strict、Path=/api/v1、3600 秒的 Host 限定 Cookie。模型设置按同源浏览器元数据建立会话，写入仍需 X-Snow-CSRF。重启或会话过期后浏览器可凭仍有效的 Basic 缓存重建会话，不保证重新弹密码框。ai/core-client.js 只在经认证响应中替换精确来源标记。
3. deploy/Caddyfile.example 先进行 Argon2id Basic Auth，移除 Authorization、Proxy-Authorization、Forwarded、X-Forwarded-* 及 Tailscale-*，覆盖 X-SP-Edge。浏览器 Basic 与应用 Bearer 不能共享 Authorization，私人入口用同源设置会话，不转发 Bearer。供应商由 SP 自行构建请求。SSE 关闭代理缓冲，未变更 core/private-chat.ts、browser-tool-bridge.ts、app-tool-policy.ts、业务、记忆及后台授权。
4. Dockerfile、deploy/build.py 固定新应用源。compose.private.yaml 与 deploy/private.env.example 只增加必填配置和两个挂载。deploy/health.mjs 通过相同受保护入口探测主页。测试见 deploy/private-{check.py,test.mjs,scope.mjs,live.mjs}。没有修改正式 UI、F1/F2/E3、OB、CORS 或现有断言。

## 3. 本机验证

本机日志在 D:/SnowPhone-G206-033e084，索引 results.txt。关键日志为 build.log、pair.log、browser-final.log、full.log、mem2.log、f2internal.log。所有请求为合成数据。无真实模型调用。相同覆盖不相加。

|项目|证据与结果|
|---|---|
|T01–T06|PASS。真实 Caddy 2.11.9，未认证及错误密码 401，正确凭据建立会话，错误 Host 421，错误 Origin 403。伪造转发头或代理身份无法换取会话，直接套接字无密钥、错密钥和错误 Host 均 403。|
|T07–T09|PASS。无或错误 CSRF 403，无会话读设置 401。实测 /proc/net/tcp 和 tcp6 除测试 TLS 443 无监听，无 8765 或 OB 端口，未发布任何端口。|
|T10|PASS（合成）。两套合成 LocalAccess 双向拒绝对方会话，独立时钟超过 3600 秒后旧会话 401，可重建。TEST 卷以 prod 标记检查失败。不同密钥被拒绝。python deploy/private-check.py pair edge 退出 0。分别在 test 和模拟 prod 全新 tmpfs 执行，独立 Caddy 互换随机密码和代理凭据，双向返回 401 和 403。|
|T11|PASS（本地模拟 HTTPS）。普通聊天、流式记忆召回、三协议 SSE 工具乱序结果、重复与越权拒绝通过。未做公网超长连接。|
|T12|上传专项通过。合成 JPEG、WAV、8 MiB 以上图片、错误摘要、超 32 MiB 声明、未认证、暂存清理及设置超限 413。图片重启后按内容摘要检查文件仍存在。未验证真实解码。|
|T13|PASS。SP 退出重启后旧会话 401，重新建会话 200。|
|T14|已测服务输出不含合成 Basic、代理密钥、CSRF 和 Cookie，模拟模型请求未携带 Basic 或代理密钥。未穷尽系统日志、异常转储或全部供应商。|
|T15|PASS。原本机及 Tailnet 身份、Origin、分离会话用例通过。未接真实尾网。|
|T16|全量 343/343，记忆 47/47，F2 内部网络 130/130，均退出 0。完全离线浏览器差异单列。|

### 命令和异常

- python deploy/private-check.py edge 退出 0。使用真实 Caddy 二进制，临时自签证书、合成哈希、本地严格 SNI、禁用管理及自动签发。真实镜像同容器内模拟宿主套接字客户端，36 个 HTTP 状态断言，含预期的封存拒绝。非 root、只读、丢弃全部能力、断网、独立 tmpfs。另测 docker compose --env-file .env.example -f compose.yaml -f compose.private.yaml config --quiet 缺必填参数退出 1，合成参数退出 0。
- node deploy/private-live.mjs 和 node deploy/private-live.mjs tools 以现有 memory-live 与 browser-tool-bridge 用例为模板，仅在一次性容器内生成新测试，原断言保留。14/14（含 4 个原始 F207 对照）及 3/3，退出 0。首次单标签 localhost 被拒，改用只在容器内解析的 edge.test。工具首轮未指定 Fetch same-origin 导致 403，第二轮上个测试的连接池复用已关闭连接，最终显式设置请求模式并逐次关闭测试连接。未改服务保护。
- npm run test:all 在 Docker 内部网络执行，7+325+6+5，零跳过。首轮 C 盘耗尽、WSL 数据设备读取错误，重启中断退出 125。获准重启后，确认仅 Docker 发行版并冷启动 WSL，恢复引擎。未清空镜像、卷或重置发行版。
- npm run test:memory 首个容器在第二个浏览器用例长时间无输出，根因未知。新隔离容器 47/47 后停止旧容器，旧容器退出 137。没有据此判定 OOM。
- npm --prefix server run build 后执行 node --test server/tests/background.test.mjs server/tests/background-lifecycle.test.mjs server/tests/character-daily.test.mjs server/tests/character-wake.test.mjs server/tests/wake-budget.test.mjs。首次 127/130，包含 Chromium signal 11，原因未确定。断网复测 128/130。两个日程用例对应小手机.html 3559、3622 的 navigator.onLine 保护，断网 Chromium 实测 false。无外网出口的 Docker --internal 网络实测 true，相同 130 项全部通过。未改断言。SP 正式容器仍为 none 网络，浏览器与 SP 的网络状态相互独立。

## 4. 使用、恢复及风险

- 模板仅供隔离验证。Linux 每个环境使用独立项目、域名、Basic 用户密码及 Argon2id 哈希、随机生成的 32 字节十六进制代理密钥、卷和套接字目录。SP_EDGE_DIR 由 10001:10001 持有，0750，Caddy 必须有组遍历及套接字读写权限，禁止其他主体加入。SP_EDGE_FILE 为独立 0400 文件，由 UID 10001 可读。宿主 Caddy 从受保护环境读相同密钥 SP_EDGE_KEY 和独立 SP_EDGE_HASH，不能传给 Compose 或记录展开配置。SP_EDGE_SOCKET 为宿主绝对路径加 /app.sock。限制 Caddy 管理接口、自动保存、调试及请求头日志，按实际主机审核 strict_sni_host。泄露时立即停入口、轮换两类凭据、重启 SP 作废会话。
- 在空白隔离卷上按 G2-05 手册先离线 init，再 check。显式指定 SP_IMAGE=snowphone:60dac4b-g206，使用 docker compose -p 独立项目 --env-file 独立配置 -f compose.yaml -f compose.private.yaml up -d。仅在私有测试路径验证。宿主机套接字不可与数据卷或其他环境共用。回滚先恢复维护页、停止代理访问和应用、保全全卷，去掉覆盖配置后用 G2-05 固定镜像离线 check 再启动。禁止 down -v，禁止直接覆盖异常数据。
- **存档导入受阻**。2 MiB 合成请求抵达业务入口，但 server/src/core/app.ts 约 77 行在已发布代次拒绝 import，HTTP 500。只确认保护存在，未证明在线导入可用。沿用 E3 离线迁移，是否需要另设受控导入流程须单独裁定。
- 正式宿主 Caddy 跨挂载目录权限、真实环境凭据轮换、生产 TLS、外部供应商出口、F2 正式派发和真实云端负载均未签收。F2 关闭页面、恢复和去重为既有合成专项覆盖。G2-05 依赖告警仍待处置。保留 OB 上游 108 个跳过项、极端内核等待、断电和长期容量边界。无 G2-07 或合并授权。
