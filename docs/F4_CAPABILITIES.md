# F4 本地能力矩阵

基线 63e42ae。以下是源码可达性，未读取线上配置或验证真实服务。正式启动条件见 server/src/core/index.ts、app.ts 与 production-host.ts。正式分离宿主要求独立传输及受管后台，严格合成试点另有互斥条件。不得将试点结果计为线上授权。

|批次|已有证据|边界与待核验项|
|---|---|---|
|01 工具发现|小手机.html 的 appToolGranted 与 appToolReads，app-tool-policy.ts 的 definitions、challenge 和 chatProjection，private-chat.ts 的 chooseTools 与 noToolsV1，browser-tool-bridge.ts 的 beforeRound 和 resolve|仅私聊流式连接按当前角色和有效授权提供候选。日历、日程、花园等可读范围取决于实际授权。花园养护、日历创建、笔记追加和指定角色读取有严格宿主限制。AgentTask 保留原试点范围。验证旧话题、指代与未授权目标。|
|02 约定|memory/service.ts 与 character-wake.ts 有记忆读取及唤醒|核验时间、更新、取消、完成和重复投递|
|03 日程|daily-input.ts 与 get_character_schedule|核验八时段解锁及两条聊天路径|
|04 事件|character-wake.ts 有日历版本检查，浏览器有花园和共读数据|核验来源、角色授权、撤权和去重|
|05 关系|private-chat.ts 与 prompts.ts 已有独立判断|核验跨轮保存和调用次数|
|06 音乐|sharedPlayback、chatProjection 和浏览器曲目版本|核验真实评论、分享与切歌互斥，页面关闭后无浏览器播放能力|
|07 多媒体|private-chat.ts 解析 voice 和 image，app.ts 注册独立服务|核验开关、费用与自动描述|
|08 防重|owner-host.ts、wake-context.ts 与 character-wake.ts|核验未选角色、后台独立任务和跨场景隔离|
|09 交接|[F3-09 联合验收](archive/f3/F3-09_JOINT_ACCEPTANCE.md) 记录隔离验收|核对 G2 登录、音乐、备份差异，仅准备本地交接|

## F4-06 自主音乐分享验收

3e7cf0d 已具备本批前台行为。小手机.html 的 sharedPlaybackContext、prepareMusicShare 和 saveMusicShare 复核邀请角色、权限、设置、播放状态、音轨对象与请求版本。评论来自歌曲接口，展示沿用现有长度限制。context.ts 的 parseMusicShare 校验歌曲和候选评论，private-chat.ts 仅在单次调用且授权仍有效时接收判断。切歌进入工具续轮后不分享。角色和歌曲组成消息键，避免重复保存。

沿用同一代码版本 npm run test:all 的 2221 项合成结果，包含 browser-tool-bridge.test.mjs 三协议 shares music comments 和评论候选校验。验证了自主切歌、跳过、引用与感想、过期结果丢弃。没有真实音乐登录或供应商验收。网页关闭后无浏览器播放器，后台消息任务不代替播放或评论分享。

## F4-08 规则、授权与防重验收

15dadee 的 prompts.ts 在私聊与 wakePromptV1 共用 sharedCharacterRulesV1。角色资料、历史、世界书和记忆仅供参考。wakeScope 对主账号未选角色保留 F2 路径，对其他模式缺失授权拒绝。owner-host.ts 的 lease 要求离线证明，production-host.ts 的许可要求零页面、角色在离线名单、配置及授权有效。两者均复核对应角色权限。日程、日记和记忆处理使用独立任务及各自开关。

character-wake.ts 在派发前占用 token，提交前复核 fingerprint 和票据。F4-02 待跟进在其他触发原因下不被消费。浏览器工具另由当前角色绑定和有效授权约束，F4-04 变化提示不产生写权限。已有 joint-context、character-wake、browser-tool-bridge 测试覆盖未选角色、活动租约、并发争用、撤权、跨页回执丢失与重启防重。复用同一运行代码的 2222 项全量通过记录。合成环境未证明线上离线许可配置，未验证真实多设备并发。
