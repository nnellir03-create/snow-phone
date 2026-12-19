# F4-09 本地交接

仅供本地验收。未连接生产、查询远端 Git、部署、合并或调真实付费接口。上线和 G2 合并分别等待后续授权。能力与边界见 [矩阵](F4_CAPABILITIES.md)。

## 版本与恢复

F3-09 与本地 main 为 01cfd0d。codex/backup-f4-start 为 63e42ae，额外包含 12 个 F2/F3 联调文件。F4 在 codex/f4 独立工作树开发。每批恢复分支名为 codex/backup-f4-NN-start，NN 为下表两位编号。01 至 08 均已获 07 明确 APPROVE。09 仅作本地交接，审查结论以 07 线程为准。

|批次|恢复点|签收版本|本地完整门禁|
|---|---|---|---|
|01 路由|63e42ae|83cbe79|2210|
|02 约定|83cbe79|a695626|2216|
|03 日程|a695626|d5cd2c9|2217|
|04 跨 App|d5cd2c9|707ccd9|2219|
|05 关系|707ccd9|3e7cf0d|2221|
|06 音乐|3e7cf0d|02a58ac|仅文档，沿用 2221|
|07 语音与图片|02a58ac|15dadee|2222|
|08 规则与防重|15dadee|6e828ce|仅文档，沿用 2222|
|09 交接|6e828ce|见本地交接提交|仅文档，沿用 2222 并补充专项|

初始及 09 备份均在独立目录解压 Git 归档并以独立索引比对，差异为零。恢复时从对应提交在空目录重建，按锁文件安装并验证。不要覆盖工作树。代码恢复点不包含配置库、授权服务、媒体、浏览器业务存档或 OB 数据。F4-02 在既有 wake_control JSON 中记录一个角色一个待跟进窗口，旧版本不理解 follow 字段。回退前冻结派发，核清未决请求、回执和预算台账，保留原快照。不得把未决提醒当普通空闲任务重放。不得将旧库覆盖更新的消息或支出。恢复需重新核对封印、授权版本及幂等状态，无法核实时保持暂停。

## G2 本地差异与上线前核对

仅比对本地缓存引用。origin/main c742ec7、origin/codex/g2-auto-scene 58fd3b6 和 origin/codex/g2-ob-f2-private 0589576 均是 6e828ce 祖先。历史包含不证明现网一致或全部分支整合完成。相对 0589576，deploy 下仅 owner-browser.mjs 有变，补充按角色选择日历读取的测试。核心 app、私聊、授权宿主和网页有差异，不能整包覆盖。

- 登录保护。Caddyfile.example 的 basic_auth、私有 Unix 代理 private-proxy.ts 与 G2 缓存一致。上线前逐项比较实际外层登录页、认证策略、私有入口、头过滤、Origin、会话与 CSRF。配置模板无法证明现网登录方式。保留原拒绝路径和私有访问边界。
- 音乐验证。challenge-site.mjs、netease-challenge.html 和 private-music.ts 相对 0589576 无差异。核对独立验证 Origin、消息来源与 nonce、音乐网关及 Cookie 隔离。保留现网登录验证与曲目版本检查。前台网页关闭后无法承接播放器动作。
- 备份。managed-snapshot.sh 相对 0589576 未变，清单包括 state、两个 Compose 文件、音乐网关 Compose 和 gate.mjs、冻结后的 background.json，排除会话链接文件及日志。上线前比对实际挂载、外部登录和验证服务、密钥独立保管、恢复证书指纹、定时任务及恢复清单。先完成离线恢复演练并核验回执，禁止无条件重启。现网备份可恢复性未知。

## 合成验收记录

Node 24.13.0，npm 11.20.0。npm ci --prefer-offline --no-audit 与 npm --prefix server ci --prefer-offline --no-audit、npm run test:browser:install 均退出 0。表中门禁指 npm run test:all 最终退出 0、无跳过。最后运行代码 15dadee 的静态检查通过，基础 7、服务端 2204、存储浏览器 6、服务端浏览器 5。02 和 03 曾分别发生本地 page.goto 7000ms 超时，退出 1，原用例复验及后续全量通过，未定因。04 首轮出现三协议重复日历读取断言失败，挂起的测试子进程被终止，退出 1，修复后专项 5/5 及全量通过。未调低门禁。

- npm run test:memory 起初缺 OB 环境变量，退出 1，9 通过、36 失败、2 跳过。指定独立测试解释器与 OB 服务入口后退出 0，45 通过、2 跳过。断网 Linux 运行 node --test --test-name-pattern 'Linux frozen|Linux escalation' server/tests/memory-stdio.mjs 退出 0，2/2。
- node deploy/challenge-site.test.mjs 隔离验证通过，node deploy/foreground-recovery.test.mjs 2/2，均退出 0。断网临时容器 bash /candidate/deploy/managed-snapshot.test.sh 使用模拟服务和临时密钥，校验、解密、清单及拒绝路径通过，退出 0。
- 断网 Linux 执行 node --test --test-concurrency=1 deploy/owner-control.test.mjs deploy/private-control.test.mjs server/tests/owner-budget.mjs 初次 59/62，退出 1。挂载根依赖和独立 /run 后复测 production-process.mjs 三项，2/3，退出 1。私有套接字启动与 SIGTERM 重启用例在 Windows 挂载下退出码为 null，复制相同源码与依赖到容器内部后单独复测 1/1，退出 0。最终在容器内部重新执行上述三文件串行套件，同轮 62/62，退出 0，无跳过。未改超时与断言。
- 无远端 CI 观察，未执行真实服务、手机、多设备或长时间验收。以上证据不能替代上线前现网比对。
