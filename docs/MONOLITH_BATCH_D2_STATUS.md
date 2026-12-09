# D2 退役记录

独立 Gateway、进程间 AI 代理、浏览器 Gateway Client 和场景模型绑定已从正式运行路径移除。语言模型设置保存在后端 SQLite，Fastify 使用内部 LLM Client 直连供应商。旧 AI API 的退役响应及合成回归保留，语音与生图按后续批次分别迁移。
