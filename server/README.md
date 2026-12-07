# Snow Phone 本机 AI Gateway

阶段 2 实现。Gateway 仅监听 127.0.0.1，默认端口 8766。现有根目录 `npm start` 仍启动 8765 的小手机与音乐服务，并将本机的 `/api/v1/ai/*` 转发给 Gateway。浏览器现有应用仍走原有 AI 路径。

## 启动与测试

在根目录使用 Node 24。

```powershell
npm --prefix server ci
npm --prefix server run build
$env:SNOW_AI_BOOTSTRAP_TOKEN = node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('base64url'))"
npm --prefix server start
```

开发时可用 `npm --prefix server run dev`。要验证同源转发，在另一个本机终端运行原有的 `npm start`。可从 8766 直连健康检查，或经 8765 的 `/api/v1/ai/health` 检查转发。两进程可使用 `SNOW_AI_PORT` 选择同一个 Gateway 端口，变更主站端口时同时把 Gateway 的 `SNOW_AI_BRIDGE_ORIGIN` 设为主站精确地址，例如 `http://127.0.0.1:8767`。Tailscale 和 localhost 验证页不转发 AI API。

`npm --prefix server test` 构建并运行 Gateway、协议和独立 HTTP 转发测试。测试用合成上下文与本机桩。根目录 `npm test` 和 `npm run test:browser` 验证阶段 1。

## 会话与 API

除两个健康检查和会话创建外，均需会话 Cookie。POST 必须提供精确 `Origin`（实际使用的环回地址）和会话返回的 `X-Snow-CSRF`，会话创建用 `Authorization: Bearer <bootstrap-token>`。同一个来源的 POST/GET 可复用会话。Cookie 仅供本机 HTTP 使用，HttpOnly、SameSite=Strict，有效期一小时。GET 若提供 Origin 同样要匹配。响应和 SSE 首事件带服务端生成的请求 ID。

除 `GET /health` 外，以下路径均位于 `/api/v1/ai` 下。

|接口|输入及结果|
|---|---|
|GET /health|服务可用性，与模型是否可用分开。|
|POST /session|验证本机引导令牌，签发会话 Cookie，返回 `csrf`、`expiresIn`。无 JSON 请求体时省略 Content-Type。|
|GET /models|可见模型引用、类别、能力、默认模型和场景绑定。凭据值和上游地址只留服务端。|
|GET /models/:profileId/validate|本地检查已配置、启用、供应商能力、端点白名单及凭据引用。响应用 `configuration=valid` 标识，不访问供应商。|
|POST /models/:profileId/list|接受 `turnId`，调用模型枚举，成功标识 `listing=succeeded`。真实供应商附 `authorizeReal:true`。|
|POST /models/:profileId/test|接受 `turnId` 与 `operation`（text、image、tts、stt）。TTS 可带 `roleVoiceId`，STT 需要 `sample:{audio,mime}`；其余用固定合成提示。成功标识 `generation=succeeded`。真实供应商附 `authorizeReal:true`。|
|POST /text 和 /text/stream|接受 `scene,turnId,input,parameters?,authorizeReal?`。输入含 `current:{id?,text},history:[{id?,role,text}],persona?,app?,worldbook?`。首批场景名及输入见 fixture。|
|POST /voice/transcriptions|接受 `scene:'voice-transcription',turnId,audio,mime,authorizeReal?`。音频为标准 base64，支持 wav、webm、mpeg、ogg、mp4，原始上限 2 MiB。|
|POST /voice/speech|接受 `scene:'voice-speech',turnId,text,roleVoiceId?,authorizeReal?`，返回 base64 语音。角色 Voice ID 优先。|
|POST /images|接受 `scene:'image-generation',turnId,text,authorizeReal?`，当前 OpenAI 兼容合同接受一个 base64 PNG。|
|GET /requests/:requestId|只对创建请求的会话可见。包含场景、模型、turnId、请求构成估算、供应商实际 usage（若返回）、用量来源、时长、调用次数和终态。|
|POST /requests/:requestId/cancel|接受空 JSON `{}`，取消本会话运行中的请求，202 表示取消请求已接收。|

所有 turnId 为 UUID。真实调用需要服务端开启 `SNOW_AI_ALLOW_REAL=1`，并在该次生成或列表请求显式给出 `authorizeReal:true`。默认配置是 mock，无外网模型请求。指定场景模型缺失、禁用或不支持能力时直接返回错误。探针和业务请求均无自动重试。

HTTP 错误形状为 `{"error":{"code":"…","requestId":"…","status":422,"retryable":false}}`。SSE 通过 POST 与 fetch 消费，正常顺序为 start → delta（可多条）→ usage → done。断流且客户端仍连接时发送单一 error 终态。客户端断开即取消上游并记录状态。取消、429、超时或网络失败都可能发生在上游受理之后。即使错误提示允许手动重试，也不能据此推断未计费。运行期间按场景、操作及 turnId 防重，逐个重放会得到 409，流式与非流式文字共用此防重键。防重为单进程内存机制，重启丢失。请求摘要保留最近 500 条，请求防重最多 10000 个键，达到容量后拒绝新调用。限流默认最多同时执行 3 次。

## 配置与凭据

`SNOW_AI_CONFIG` 接受 JSON，包含 `profiles`、各类 `defaults` 和可选的 `bindings`（scene → profile ID）。旧字段 `id/label/api/model/models/voiceId` 可通过 `importLegacySettings` 加上供应商、类别、能力和凭据引用后导入。旧 Active ID 成为类别默认值，现有文本滑块可载入文本模型默认参数。示例仅展示真实配置的形状，套用之后仍需另行授权。

```json
{
  "profiles": [{
    "id": "primary-text",
    "kind": "text",
    "provider": "openai-compatible",
    "model": "replace-with-your-model-id",
    "api": "https://api.openai.com/v1",
    "credentialRef": "OPENAI",
    "capabilities": ["models", "text", "stream"],
    "parameters": ["temperature", "topP", "frequency", "presence"],
    "outputField": "max_completion_tokens",
    "streamUsage": true
  }],
  "defaults": {"text": "primary-text"},
  "bindings": {"desktop-note": "primary-text"}
}
```

上面引用由进程环境变量 `SNOW_AI_KEY_OPENAI` 提供。将准确的 HTTPS 基址填入逗号分隔的 `SNOW_AI_UPSTREAMS`。网关只连接白名单中的 HTTPS 基址，限制默认端口，检查公共 IPv4 DNS 结果并固定本次连接地址，拒绝重定向和私网。内网自托管端点暂不开放。ElevenLabs 使用 `elevenlabs` provider；STT 配置 Scribe model，TTS 独立配置合成 model 与默认 Voice ID，分别绑定到 `voice-transcription` 和 `voice-speech`。服务端以 API key 调用，两种适配器均没有在本阶段发起真实供应商请求。[OpenAI Chat Completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create) · [ElevenLabs API](https://elevenlabs.io/docs/api-reference/introduction)

`temperature/topP/frequency/presence` 保留数字 0，按模型声明映射；缺失值默认省略，供应商不支持的显式参数返回错误。 `tokens` 映射一个输出字段，并受到模型上下限约束；`history` 和 `callHistory` 为历史轮数，0 只发送当前输入。系统、人设、历史、世界书、记忆（目前为 0）、应用信息及当前输入在详情中分项。UTF-8 字节估算加固定消息开销用于保守预算，不能替代供应商 tokenizer 计费。实际 usage 缺失时明确标为估算或不可用。媒体用字节数上限，普通 JSON 请求体上限 3 MiB。首包超时对非流式请求指完整结果截止，流式另有空闲和总超时。配置、会话和统计均为内存，日志不保存请求正文或凭据。

## 核心模块

- `src/registry.ts` 解析模型、默认和绑定，兼容旧配置字段并映射参数。
- `src/context.ts` 定义 SceneRegistry、ContextBuilder、WorldbookSource 与后续扩展契约。由旧逻辑传已解析块，保留原书、条目和关键词筛选入口。
- `src/providers.ts` 定义 ProviderAdapter、mock、OpenAI Compatible 和 ElevenLabs；新增原生 Gemini、Anthropic 或图片提供商时，实现同一接口并声明能力。
- `src/upstream.ts` 提供 CredentialStore、上游策略和固定 IP 的 TLS 连接。
- `src/usage.ts` 维护请求摘要、防重、取消和并发。
- `src/security.ts`、`src/app.ts` 和 `src/index.ts` 负责会话、路由与单机生命周期。
