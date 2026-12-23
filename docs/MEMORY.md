# 记忆

- 读写和召回从[记忆服务](../server/src/memory/service.ts)定位，整理与调度从[任务](../server/src/memory/jobs.ts)定位。重启恢复看[重启测试](../server/tests/memory-restart.mjs)。
- 先核对账号、角色、已有授权和待处理消息。记忆内容保留原文。涉及模型输入时查[模型规则](MODEL_RULES.md)，涉及工具选择时查 [Agent](ACCOUNT_AGENT_TOOLS.md)。
- 记忆整理的模型请求按 memory-organize 记入[账单](API.md)。账单清理与记忆清理分开。后续清空角色历史须保留共享内容中其他角色的数据。
