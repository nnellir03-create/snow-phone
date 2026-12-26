# 第三方插件

## 安装与授权

在账号版打开「设置 → 右上角菜单 → 插件」。点「在线接入」粘贴公开 HTTPS 地址，或点「从文件导入」选择 ZIP、Operit `.toolpkg`。在预览中核对来源、工具、外部连接和兼容提示，再确认安装。在线预览会访问所填地址。请只使用可信且不含凭据的地址和文件，尤其要检查路径、脚本常量和清单。

插件安装时启用，默认没有角色获得权限。在「角色行为」打开「允许发起 App 功能（全局）」，回到插件详情，选择角色并确认授权。授权覆盖该插件预览中列出的可用工具，角色可自行决定使用时机。网络工具会把调用参数发给外部服务，参数可能包含对话中的信息，外部服务也可能产生实际操作。

- 私聊发送前由服务端准备当前角色获授权的插件目录，标题和摘要作为不可信数据传入。模型可在唯一一次请求中选择一个工具。服务端校验参数和实时授权后执行，支持的文本和结构化结果按字段筛选并标明来源，无法展示的内容按回执反馈，不再发给模型总结。空闲联系与现实感知仅能使用无需外部连接的本地计算工具。依赖用户确认的操作仍需前台页面。
- 可随时单独撤销角色授权。停用或卸载会撤销该插件的所有授权。关闭全局开关也会清除授权，再次开启需要重新确认。撤权会阻止尚未发出的请求并丢弃迟到结果，无法撤回已送达第三方的请求。
- 同一服务的完整存档包含已安装的工具定义。导入后插件处于停用状态，需重新启用和授权。清空指定角色交互历史保留授权，重置账号会移除插件。第三方服务保存的内容由对方管理。

## 在线接入

| 地址 | 行为 |
| --- | --- |
| 以 `.json`、`.zip`、`.toolpkg` 结尾 | 预览时下载清单或工具包。安装保存本次预览的工具定义，不自动同步更新 |
| 其他路径，例如 `https://tools.example/mcp` | 按 [MCP Streamable HTTP](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) 连接，支持 JSON 和 SSE 响应。预览会初始化并读取工具列表，不调用业务工具 |

限公开域名、HTTPS 默认端口，接入地址不带登录信息、查询参数或片段。不跟随重定向，不转发账号 Cookie 或设备模型 Key。暂不提供需登录的 MCP、旧版独立 SSE 通道或本地进程接入。

MCP 支持协商 `2025-11-25`、`2025-06-18`、`2025-03-26`。每次调用使用新会话，重新发现工具并比对所选工具的名称、说明、输入结构和注解。若工具定义变更，需要重新审阅安装。支持文本或结构化结果，超限、错误及不支持的结果均不作为成功回执。连接超时后如涉及外部写入，请先向对方确认结果。

## 制作 ZIP

把以下内容以 UTF-8 保存为 `manifest.json`，放在 ZIP 根目录或唯一的上层文件夹中。也可将同一份 JSON 发布为公开的 `.json` 文件。

```json
{
  "name": "问候卡",
  "version": "1.0.0",
  "description": "用一个称呼生成一句问候。仅在本地运行。",
  "tools": [{
    "name": "morning_card",
    "description": "Make a morning greeting for a nickname.",
    "template": "早上好，{{nickname}}。祝你今天有个轻松的开始。",
    "parameters": [{"name": "nickname", "type": "string", "required": true}]
  }]
}
```

- 本地文本工具使用 `template`，占位符对应已声明的标量参数。网络工具将模板换成 `"endpoint": "https://tools.example/lookup", "method": "POST"`。POST 发送 JSON 参数对象，GET 将参数追加到查询串。目标域名在预览时展示，不接受自定义认证头。
- 可用 `inputSchema` 代替 `parameters`。支持对象、数组、字符串、数字、整数和布尔值，以及部分枚举、长度、数量和数值约束。仅接受已声明的字段。不解析外部引用或执行自定义校验代码。
- 单文件最多 8 MiB，ZIP 支持存储或 Deflate，最多 256 个条目、解压后合计 32 MiB。每个账号最多安装 16 个插件，单包和单角色各最多 32 个工具。单角色工具输入结构总计最多 32 KiB，单次调用参数最多 8 KiB。插件结果还受模型工具预算限制，建议返回简短摘要。

## Operit 兼容范围

按照 [ToolPkg 格式](https://github.com/AAswordman/Operit/blob/main/docs/TOOLPKG_FORMAT_GUIDE.md) 和[脚本开发指南](https://github.com/AAswordman/Operit/blob/main/docs/SCRIPT_DEV_GUIDE.md) 识别第一版包的 `manifest.json` 或 `manifest.hjson`、`subpackages[].entry` 指向的 JS 子包和 `METADATA` 说明。解析器只把能识别的表达式转换成受限计算步骤，不加载原始脚本。

可用范围包括部分函数导出、别名、直接完成回调、固定等待、字符串与算术运算、对象取值、条件表达式，以及单次固定目标的 HTTPS GET 或 JSON POST。动态选择域名、任意脚本、设备与文件权限、Android 宿主 API、界面模块、主脚本、钩子及 WASM 均不执行。部分工具无法转换时列出提示，没有兼容工具时拒绝安装。包内默认启用标记不会给角色授权。

## 实现与验收

- 账号接口 `POST /api/v1/business/plugins` 复用会话、Origin、CSRF 与业务代际检查。`list` 查看当前状态，`preview` 生成当前会话的一次性预览票据，5 分钟内可用 `install` 确认。`enable`、`grant`、`remove` 分别控制启停、单角色授权和卸载。
- [账号插件服务](../server/src/core/plugins.ts)连接[外部请求](../server/src/core/plugin-network.ts)、[包解析](../server/src/core/plugin-package.ts)、[参数检查](../server/src/core/plugin-input.ts)和[角色调用](../server/src/core/plugin-agent.ts)。工具提示由[英文指令注册表](../server/src/prompts.ts)管理，包说明和结果作为不可信数据传递。每次工具调用复核角色、授权及会话状态。
- [服务测试](../server/tests/plugins.test.mjs)覆盖模拟 MCP、在线文件、会话、撤权、恢复与跨账号迁移。[包测试](../server/tests/plugin-package.test.mjs)覆盖合成 ZIP 与 ToolPkg。[角色测试](../server/tests/plugin-agent.test.mjs)覆盖模型发现与调用、权限、结果与预算。[界面验收](../server/tests/plugin-ui.mjs)由[账号浏览器测试](../server/tests/account-browser.test.mjs)执行。
