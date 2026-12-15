# Snow Phone B2 全局 API 配置验收

B2 的工程实现使用隔离 Fastify 入口。生产小手机、8765、8766、旧 Gateway、浏览器旧凭据库、真实业务存档及 C 批次均保持原状。**用户已用 SQLite 保存并激活的配置完成真实非流式及 SSE 生成。**

## 启动和设置

从项目根目录使用 Node 24.13.0 与 npm 11.20.0：

```powershell
npm --prefix server ci
npm --prefix server run b2
```

默认入口 [http://127.0.0.1:8772/](http://127.0.0.1:8772/)。使用启动终端输出的**完整临时链接**初始化会话。普通刷新可恢复该会话；清空浏览器配置或重启服务后用完整链接重新登录。配置不依赖浏览器缓存。端口冲突可用 `npm --prefix server run b2 -- 8773`。

1. 输入 API Base URL，点「批准上游地址」并核对规范化后的实际目标。批准阶段校验 DNS，未发起模型请求。撤销地址批准会停用该地址的激活配置。
2. 输入名称、API Key、协议、Model ID 与可选参数，保存后选择「激活」。输入框遮挡 Key，配置编辑和读取永远不回显 Key。同一规范化地址编辑可留空保留原 Key，改变地址须重新输入并批准。
3. 「拉取模型」用当前已保存的激活配置查询模型，候选出现在 Model ID 输入框，仍可随时手输。拉取失败不会影响编辑与生成。删除激活配置后，所有生成操作都停用，直到手动激活另一个配置。
4. 如需真实联调，先通过一次确认执行「测试生成」，收到有效回复后用同一 revision 再次确认「测试 SSE」。请保留两次脱敏诊断中的模式、请求 ID、目标、模型、状态、耗时与回复。两次都必须收到实际模型输出。

链路为设置页 → 隔离 Fastify → SQLite 激活配置快照 → 直接调用 B1 `callModel` → 已批准 HTTPS 模型供应商。生成请求只含模式、revision 和一次性授权。设置保存可含 Key，业务请求无 URL、Key、协议或模型覆写字段。B1 调用 URL、OpenAI Compatible payload 基本形状和解析保持原逻辑，B2 只追加显式设置的受支持参数。模型列表用同一 TLS 传输。无 Registry、HTTP 转发、默认供应商或自动付费。

## 配置数据库

默认 Windows 路径 `%LOCALAPPDATA%\Snow Phone\config\language-model.sqlite3`。该目录由启动器收紧 ACL 到当前运行用户、SYSTEM 与 Administrators；已存在的同名数据库及 SQLite sidecar 文件也检查链接并限制权限。POSIX 目录 0700、文件 0600。SQLite 由锁定 Node 的 `node:sqlite` 提供，Windows 不需构建原生 npm 模块。

| 表 | 字段及约束 |
|---|---|
| `approved_llm_upstreams` | `canonical_base_url` 主键、`approved_at`、`revoked_at`。 |
| `language_model_configs` | `id`、`label`、上游地址外键 `base_url`、明文 `api_key`、`protocol`、`model_id`、`parameters_json`、`created_at`、`updated_at`、`key_updated_at`。空 Key、空模型及非支持协议受 SQL 约束。 |
| `language_model_state` | 单行 `id=1`、可空配置外键 `active_config_id`、非负 `revision`。激活检查批准状态，删除激活项与清空指针在同一事务。 |

`user_version=1`，未知版本拒绝打开；`foreign_keys=ON`，WAL，busy timeout 1000 ms。写入以 `BEGIN IMMEDIATE` 比较并推进 revision，激活快照以单 SQL 读取。配置库不在网站静态目录、仓库或普通存档范围。数据和 WAL 含明文 Key，完整备份视同凭据；只保留当前字段值，SQLite 旧页/独立备份不承诺物理擦除。无 AES 或主密钥。

环回 Host、精确 Origin、本机会话、CSRF 和不可信代理头检查在服务端执行。B2 Cookie 路径与旧应用分离；cookie 不含供应商 Key。批准时与每次生产连接均检查公网 DNS，坚持 B1 HTTPS/TLS、固定公网 IP 与无重定向。每个真实操作通过手动确认获取 60 秒、绑定会话/模式/revision 的一次性授权；内容固定为 `Reply with OK.` 或模型列表查询。服务器在出站前消耗授权，旧 revision 零出站，已开始的调用持有原快照。取消、首包与总超时沿用 B1 客户端和隔离处理。服务端不记录请求或响应正文。

## 检查点、修改范围与回滚

- B2 前源代码检查点 `b2-before-1796657486852` 已在独立目录恢复并比对 69 条文件和 Git 状态。
- 新增 `server/src/b2/` 的仓库、Fastify 模块和入口，`server/b2/` 网页，以及 `server/tests/b2.test.mjs`、`server/tests/b2-browser.mjs`。修改 `server/src/b1/client.ts` 以接受可选全局生成参数与提供模型列表，`server/src/security.ts` 允许独立 Cookie 路径，`server/package.json` 和 ESLint 纳入新入口和门禁，`.gitignore` 排除配置库及 sidecar。
- 回滚停 B2 进程即可，B1 和旧生产启动方式保持原状。不要删除配置库。若需回滚源文件，先用上述检查点在独立目录恢复。数据库恢复应用 SQLite 一致性备份 API 或停写并完成 WAL 检查点后在独立受限目录恢复。不得把运行中的主库单独复制成备份。测试检查恢复库的版本、完整性和活动配置。

## 实际验收结果

固定 Node 24.13.0、npm 11.20.0 和锁定 Chromium 下，隔离目录 `npm run test:all` **31 项通过、五道门禁及总退出码均为 0**（根测试 6、服务端 21、存档浏览器 1、服务端浏览器 3）。B1 的 4 项合同与浏览器用例包含在内。首次完整运行捕获 Fastify 请求 ID 工厂的类型错误，修正后全量通过。Windows CLI 首次运行捕获 PowerShell 模块环境差异；改用 Windows ACL API 后，用临时数据目录验证独立启动、数据库创建和重启，页面两次返回 HTTP 200。Node 24.13.0 的 `node:sqlite` 会打印实验模块提示。

合成集成测试覆盖两套配置切换、目标与参数、旧 Key 隔离、列表失败后继续生成、过期配置拒绝、授权防重、删除激活项、重新打开数据库及 SQLite 在线快照恢复。Chromium 隔离浏览器覆盖增、改、激活、删除、列表、JSON/SSE 测试、刷新和新浏览器上下文，以及 Key 未写入 localStorage、sessionStorage 或 IndexedDB。未在现有的真实浏览器配置中导入、清理或覆盖数据。

### 用户手动联调

| 模式 | 请求 ID | Revision | 方法与目标 | 模型 | 本地 / 上游 HTTP | 耗时 | 结果 |
|---|---|---:|---|---|---|---:|---|
| JSON | `已脱敏` | 11 | `POST https://<provider-host>/v1/chat/completions` | `<configured-model>` | 200 / 200 | 1821 ms | 实际回复 `OK` |
| SSE | `已脱敏` | 11 | `POST https://<provider-host>/v1/chat/completions` | `<configured-model>` | 200 / 200 | 1794 ms | 实际回复 `OK` |
| 模型列表 | `已脱敏` | 7 | `GET https://<provider-host>/v1/models` | `<configured-model>` | 502 / 401 | 568 ms | `upstream_authentication_failed` |

列表失败发生在较早的 revision 7，未在 revision 11 复测。用户手填 Model ID 后完成了两种生成模式。以上为用户手动提交的诊断记录。此次记录更新未重新运行自动化门禁或 CI，也未发起额外模型请求。
