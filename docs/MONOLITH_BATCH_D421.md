# D4.2.1 本地 Qwen3-ASR 验收记录

## 部署与调用链

- 现有部署在 `D:\SST`，模型目录为 `models\Qwen3-ASR-1.7B`。推理入口使用 Python 3.12、PyTorch 和 `Qwen3ASRModel.from_pretrained`。服务层为 FastAPI / Uvicorn。实际 GPU/CPU 设备未核验。
- 启动入口为 `D:\SST\启动-API服务.bat`，执行部署自带 Python 的 `app\server_openai.py`。运行中的 `/health` 报告模型已载入、本机绑定 `127.0.0.1:8000`、已开启 Bearer 鉴权。
- 小手机语音模型表单选择 **OpenAI Compatible STT**，Base URL 填 `http://127.0.0.1:8000/v1`，Model ID 填 `qwen3-asr-1.7b`。当前实例转写须填部署的 Key。无鉴权实例的配置可以留空。
- `GET /v1/models` 返回 OpenAI 目录。 `POST /v1/audio/transcriptions` 接收 multipart `file`、`model` 和可选 `language`，返回 JSON `text`。省略语言时由模型自动识别。现有服务是非流式文件转写。部署虽然接受 `model` 字段，实际固定使用已载入模型，因此 Snow Phone 拒绝其他 Model ID。
- 同源语音设置可上传短音频测试草稿配置。保存并激活后，现有通话统一走 `/api/v1/b2/voice/stt`，固定当前 STT 配置快照。识别后的语言回复和语音播放沿用全局 LLM 与 TTS。全项目扫描发现正式 STT 业务入口为通话。

## 安全与存储

- 本地协议仅允许 STT 访问字面地址 `http://127.0.0.1:8000` 的目录与转写端点，保留会话和 CSRF 校验。拒绝任意内网地址和重定向，无自动重试或供应商回退。手机仍通过 Fastify 同源请求。
- 使用现有 `voice_configs` / `voice_state`，迁移只扩充协议约束并保留已有配置、活动指针和 revision。TTS 与 STT 分别激活。读取 API 只有 `hasKey`。地址或协议变化时不会复用旧 Key。
- Snow Phone 限制音频为 10 MiB，校验 MIME 和文件头，取消时中止请求并忽略迟到响应。部署端用 soundfile 解码，需要时调用其自带 FFmpeg。Snow Phone 直接上传原编码。

## 实际验证

以下为隔离 Fastify 调用现有真实 Qwen3-ASR 的测量，测试语音由本机系统朗读合成。各项本地及上游均为 HTTP 200。

| 样本 | STT 耗时 | Fastify 请求总耗时 | 实际转写 |
| --- | ---: | ---: | --- |
| 英文 WAV | 1533 ms | 1540 ms | Hello. This is a local speech recognition test. |
| 中文 WAV | 1267 ms | 1270 ms | 你好，这是一段本地语音识别测试。 |
| 中英混合 WAV | 1387 ms | 1390 ms | 你好，Hello Queen。今天测试本地语音识别。 |
| 英文 WebM / Opus | 1470 ms | — | Hello. This is a local speech recognition test. |
| 英文 MP3 | 1418 ms | — | Hello. This is a local speech recognition test. |
| 英文 M4A | 1352 ms | — | Hello. This is a local speech recognition test. |

混合样本把 Qwen 识别成 Queen，记录保留原始模型输出。实际模型列表经过隔离 Fastify 返回 HTTP 200。浏览器合成测试通过新增、上传、转写结果显示、保存和激活，确认原有 TTS 仍为激活状态。

Node 24.13.0、npm 11.20.0 本地执行 `npm run test:all` 总退出 0。lint 0，根测试 6/6 退出 0，服务端 22/22 退出 0，存档浏览器 1/1 退出 0，服务端浏览器 5/5 退出 0。CI 未运行。

## 待验收

手机麦克风、Tailscale 实机、生产配置重启后的恢复、真人多语种、冷启动、静音和完整 STT → LLM → TTS 通话仍待验证。本轮真实请求限本地 Qwen3-ASR，未触发付费 LLM 或 TTS。桌面测量不含真实录音及手机上传耗时。

## 文件与回滚

- `server/src/core/voice-repository.ts` 扩充协议和持久化约束。
- `server/src/core/voice.ts` 增加受限传输、模型目录、转写和草稿试用。
- `小手机.html` 复用语音设置表单。
- `server/tests/voice.test.mjs`、`server/tests/voice-browser.mjs` 覆盖配置、地址约束、协议、转写及切换。
- 本地忽略目录 `private-backups/d421-before` 保存 HEAD、暂存差异及 25 个已有工作树变更路径。独立解包后逐文件校验恢复内容。该目录的 `screenshots` 含表单及激活列表截图，使用合成配置。
- 业务回滚可直接重新激活原 ElevenLabs STT。代码回滚时从检查点恢复本批次修改文件并重新构建。回到旧版前先移除本地 STT 配置或切回旧 STT，避免旧运行时把该协议当作 ElevenLabs。
