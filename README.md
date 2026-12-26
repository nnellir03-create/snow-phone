# Snow Phone

本地角色互动应用。提供聊天、角色管理、日历、社交、阅读、音乐、模型配置和可选的角色长期记忆。

## 开源项目致谢

Snow Phone 的以下模块在开发中参考或接入了这些开源项目。感谢各项目作者和贡献者。

| 模块 | 开源项目 | 使用方式 |
| --- | --- | --- |
| 后端架构 | [ariaprism/Morrow](https://github.com/ariaprism/Morrow) | 参考其后端架构设计。 |
| 角色记忆 | [P0luz/Ombre-Brain](https://github.com/P0luz/Ombre-Brain) | 通过 stdio 外接记忆系统，记忆管理界面也参考了该项目的前端架构。 |
| 语音通话 | [Elisekaiu/companion-voice-runtime](https://github.com/Elisekaiu/companion-voice-runtime) | 参考其语音通话模块的后端架构。 |
| 音乐 | [Anko3o/Music-Mcp-Netease](https://github.com/Anko3o/Music-Mcp-Netease) | 参考其网易云音乐模块的后端架构。 |

## 本机启动

使用 Node.js 24.13.0、npm 11.20.0，在全新用户环境中执行以下命令。启动时编译 TypeScript，保留开发依赖。

```sh
npm ci --omit=optional
npm --prefix server ci
npm start
```

基础安装跳过可选音乐 CLI。网易云二维码登录和安全验证使用独立适配器，仍可从「听歌」进入账号页扫码，在官方客户端确认并按平台提示完成验证。平台可能限制登录或资源播放。不要随包分发第三方运行时、缓存、音频或账户信息。

仅在需要旧版本机播放控制或歌单回退时运行 `npm run music:install`。该命令用独立锁文件安装网易云 CLI 0.1.7。它仍引入已废弃的 `fluent-ffmpeg`、`node-domexception` 和 `wrench`。常规开发、浏览器测试和私人账号版均无需安装这套工具。

打开 [本机首页](http://127.0.0.1:8765/)。保持回环监听，不直接转发至公网。通过 Ctrl+C 停止。可用 SNOW_PHONE_MUSIC_PORT 指定其他空闲端口，须在 1024 至 65535 范围内且不能使用 8766。更换端口会改变浏览器存档的 Origin。

首次评估使用空白浏览器配置和本地合成角色。无需提供旧存档或密钥。模型功能需要在设置中手动配置全局供应商。启用前确认数据传输范围和费用，模型可能收到人设、对话、媒体及相关记忆。请保护本机配置目录、数据库和会话链接。不要将运行目录放进源码树。

## 存储方式

- 未指定 SNOW_PHONE_BUSINESS_ROOT 时，业务存档位于浏览器。清除站点数据前先导出并测试恢复。新启动不会自动将浏览器存档迁入 SQLite。
- SQLite 模式依赖已按 E3 发布流程建立的业务根和匹配代次。空目录无法直接启用该模式。当前评估包没有面向新用户的一键初始化工具。勿指向生产数据或手工伪造发布指针。
- 长期记忆需要 SQLite 模式、单独安装的 OB 3.6.14，以及服务端设置的 SNOW_PHONE_MEMORY_ROOT、SNOW_PHONE_OB_PYTHON、SNOW_PHONE_OB_SERVER。三者分别指向独立数据目录、Python 解释器和上游 stdio 服务入口。保持角色独立，禁止共享运行目录。未配置时仅使用基础功能。导入的历史记录默认受保护。
- 切换版本前停止写入，备份配置、业务数据库、历史、媒体和相应记忆根，验证恢复后再切换。不要仅恢复代码。

## 旧版升级

先备份业务根和配置，关闭旧进程和旧标签页。服务端优先读取 `SNOW_PHONE_*` 环境变量，兼容旧部署变量。新配置目录不存在时可继续打开已有旧版配置。保持业务根、媒体目录及角色记忆根不变，旧数据库文件和旧记忆归属标识仍可识别。同一代次同时存在新旧两个业务数据库时服务会拒绝加载，请核查备份后再启动。不要同时启动两个实例写入同一目录。

## 合成回归

按[工程验收规则](AGENTS.md#engineering-quality)，修复 Bug 后本地复跑复现用例和受影响的定向测试。代码变更合并前，最新提交必须通过 GitHub PR 完整 CI。合并提交通过 main CI 后，不自动重跑本地全量。仅在改动风险高、覆盖确有缺口或 CI 无法执行时，说明原因并补充必要检查。确需本地全量时才运行以下命令。

```sh
npm run test:browser:install
npm run test:all
```

需要验证记忆模块时，在独立测试目录设置上述 OB 解释器和服务入口后执行 `npm run test:memory`。禁止将真实数据放入夹具。

GitHub Actions 对 PR、合并队列、main 推送和手动运行执行检查，普通分支推送不重复跑。仅修改普通 `.md` 文档的 PR 校验差异和空白，覆盖根目录及各模块的文档。main 始终完整验收。原有 `quality` 检查汇总所有必需结果。

全量 CI 使用同一套锁文件、Node、npm 和 Playwright Chromium。用 `npm run test:ci -- browser` 复现静态、基础和两组浏览器检查。用 `npm run test:ci -- server-1` 至 `server-9` 分别复现九组服务端检查。每组构建服务端，分配普通测试文件，并行运行工具桥接和角色唤醒用例。未分类的新用例进入最后一组。不同进程使用独立的合成数据目录。

## 许可证和第三方内容

Copyright (C) 2026 Nellie

Snow Phone 自有程序代码采用 [GNU AGPL v3.0](LICENSE)（`AGPL-3.0-only`），按现状提供，不附带担保。修改本程序并将修改版提供给远程用户交互时，应按许可证第 13 条显著提供获取该版本对应源码的途径。[项目源码](https://github.com/nnellir03-create/snow-phone)

第三方组件及导入内容保留各自许可。参见 [阅读引擎声明](book-engine/NOTICE.txt)、[Foliate](book-engine/LICENSE.foliate)、[zip.js](book-engine/LICENSE.zipjs) 与 [语音组件](voice-runtime/LICENSE)。两套内置世界书 A Little Closer 和 Character Interaction Boundaries 保留在应用中，其原始来源和授权范围仍需核对，不随项目代码统一重新授权。用户角色卡、存档、记忆和账户数据不属于本项目代码许可范围。

## 私有配置和清理

服务端模型密钥明文保存在本机 SQLite 中。Windows 使用 %LOCALAPPDATA% 下的 Snow Phone/config，其他平台使用用户主目录下的 .local/share/snow-phone/config。限制为当前用户访问，备份时另行加密。session-links.txt 含临时设置链接，请勿转发、截图或纳入版本控制。网络字体会向外部服务请求资源。保持私有入口关闭，避免将本机服务直接暴露到互联网。

卸载前停止进程，备份并核对浏览器存档、配置和独立业务根。在供应商侧撤销不再使用的密钥，按需移除安装文件。卸载程序不会自动清除浏览器站点数据或外部数据库。只有在确认不再需要数据或已验证恢复后，才清除对应用户的副本。

两项顶层回归命令各自创建临时目录，成功退出后清理本次临时目录。中断或失败时可能保留诊断数据，先确认进程退出并核对本次路径再处理。不要上传临时目录或原始日志。
