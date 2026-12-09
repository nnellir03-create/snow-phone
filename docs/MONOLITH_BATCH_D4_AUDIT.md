# D4 语音及生图迁移前审计

仅记录 D3 期间的现状和后续待办，等待 D4.1 批准。

| 现有入口 | 源码路径及数据边界 |
| --- | --- |
| 三个模型设置入口 | 小手机.html 的 settings → 模型与连接。coreModelPage 是唯一视觉基准。语音和生图当前共用 modelPage、modelDetails 和 fetchModels，分别维护 voiceModel、imageModel 与各自 Active ID。配置元数据在主存档 settings，Key 在当前页面 sessionKeys Map，刷新失效。 |
| 目录与试听 | fetchModels 对语音/bearer 生图分别发各自列表请求，语音模型表单可测试音色。testRoleVoice 使用角色 Voice ID；请求由 requestVoice 统一发送到 text-to-speech，使用 xi-api-key 并返回音频 Blob。 |
| 聊天气泡及导出 | 播放和菜单保存 MP3 均走 voiceBlob。角色独立 Voice ID 优先，其次语音配置。按消息缓存音频，播放器清理 Object URL。MP3 通过浏览器下载。 |
| 语音通话 | openVoiceCall 使用 getUserMedia、MediaRecorder。录音 Blob 经 multipart 送 speech-to-text，正文经现有全局语言 voice-call-text 生成，splitSpeech 分段交 requestVoice，播放音频并将转写/回复写入聊天存档。麦克风及取消生命周期由浏览器控制。 |
| 通用生图 | generateAppImage 使用 imageModel 的地址、Bearer Key、模型调用 images/generations，要求合法 base64 图片。compactAppImage 按业务压缩。 |
| 聊天消息生图 | generateMessageImage 结合角色提示和消息文本，成功后写入原消息 photo 字段。 |
| 花园生图 | 花园收获日志配图单独生成并压缩为 600 尺寸，保存到花园记录；角色文字批注继续走全局语言模型。 |
| 查手机生图 | 照片动作按角色与照片引用键写入 inspected.images 内存 Map；查手机同步的正文与照片描述保存在业务档案。固定提示前缀现为中文，D4 只翻译系统指令，保留模型/用户提供的正文。 |
| 购物生图 | shopGenerateImage 生成商品缩略图，压缩为 360 尺寸并保存于购物图片映射。固定摄影指令目前是中文，D4 迁移为英文模板并保留商品资料原文。 |
| 论坛生图 | 论坛刷新按设置和概率生成首帖配图，压缩为 720 尺寸保存于帖子。D4 应保持启停条件和实际请求次数，单独测取消和失败不影响文本帖子。 |
| 朋友圈媒体 | 本次扫描发现本地上传、封面、已有图片渲染及引用。没有发现独立的朋友圈供应商生图调用；论坛生图与朋友圈文字刷新是不同入口。D4 用实际调用链作为范围。 |
| 其它媒体 | 角色头像、表情、书封面、选取相册、录音以及本地音乐按原存储边界工作。书架/进度在 IndexedDB；聊天图片、帖子等多数为业务 JSON 内 Data URL；录音、试听音频和本地播放 URL 多为内存。Toys Web Bluetooth 不属于媒体供应商迁移。 |

## 实施顺序与验收

1. 为语音与生图分别建立独立激活配置，复用 SQLite 基础设施及 ACL，明文服务端 Key 不进浏览器持久化、普通导出或日志。保留文字接口和 SQLite 全局文字快照。协议支持范围在批准的 D4.1 另定。
2. 复用文字模型页面的现有 UI 与三个入口。语音只加所需音色、参数和测试入口，生图只加所需图像字段及测试功能。用同一视口与主题对比文字页面前后，确保新增位置、卡片、激活、左滑、返回和保存交互一致。
3. 按音色试听、聊天播放/下载、通话 STT/TTS 分批接入内部媒体模块。保留角色 Voice ID 优先、分段播放、断开与取消、聊天写入和无配置提示。
4. 将共用图片调用及各调用点接入内部媒体模块。验证现有尺寸、引用、旧 Data URL 读取、存档导出、失败保留及刷新行为。固定模型操作说明改为英文，原始应用和用户资料保持原文。
5. 先用合成上游验证同源鉴权、出站、大小上限、取消、无隐式回退、请求次数与三类配置隔离，再由用户触发现有网页真实功能。保留网易云验证码独立 Origin、Tailscale 和设备连接。D4 不引入 Gateway、费用弹窗或应用层 Key 加密。
