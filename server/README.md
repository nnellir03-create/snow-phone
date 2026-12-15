参阅[项目说明](../README.md)中的安装步骤、运行模式及许可范围。

# Snow Phone Fastify 核心

在仓库根目录用 Node 24.13.0 和 npm 11.20.0 安装两份锁文件依赖并运行 `npm start`。正式服务监听 `127.0.0.1:8765`。用受保护配置目录的 `session-links.txt` 中的完整链接为对应浏览器建立同源会话。接口读取服务端 SQLite 的激活模型配置，再通过内部客户端直接请求 OpenAI Compatible 供应商。

| 路径 | 用途 |
| --- | --- |
| `/model-settings/` | 配置管理和手动模型诊断 |
| `/api/v1/b2/session` | 建立或恢复浏览器会话 |
| `/api/v1/b2/settings` | 列表、配置编辑、删除与激活 |
| `/api/v1/b2/probe` | 当前配置的列表、非流式和 SSE 诊断 |
| `/api/v1/b2/private-chat` | 私聊生成 |
| `/api/v1/b2/language/:scene` | 业务场景语言生成 |
| `/api/v1/ai/*` | 已退役的接口，返回 410 |

B1 的低层协议用例保留在测试中。正常启动由 Fastify 核心提供全部正式文字接口。回归运行 `npm run test:all`。部署、数据保护和回滚见 [D2 实施及验证](../docs/MONOLITH_BATCH_D2_STATUS.md)。
