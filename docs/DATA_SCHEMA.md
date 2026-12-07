# 数据结构与迁移映射

以下为本地提交 `b46a81e` 的代码读写映射及目标逻辑 schema。服务器包中的 ID、版本和同步字段属于映射层。浏览器原始结构留作恢复输入。LS 指 `xiaoshouji-demo-v1`，IDB 指 `snow-phone-books` v1。

|领域|存储形状与入口（小手机.html）|建议目标与依赖|
|---|---|---|
|桌面、设置、User|LS `cards/appOrder/appIconStyles/desktopPageCount/desktopLayoutVersion/settings/user`。桌面拖动、设置表单、用户资料表单，见 3641–3909、9636、9732；模型配置为种类对应数组 + Active ID，贴纸与主题/朋友圈封面设置内联。|AccountProfile、Preferences（JSONB）、ProviderProfile、Media。语言、布局或阅读偏好按显式字段合并；密钥另行登记。|
|通讯、角色、记忆|LS `roles[]` 包含 persona、prompt、权限、头像/voiceId；`messages[]` 包含 role、author、text、时间、可选 id、kind、photo、reaction、remembered 等；2506–2518、3140–3385、8907、9102。|Role、Message、MessageAttachment；收藏标记与情侣收藏分开。角色引用用于权限、钱包事件、共读、世界书等。历史消息可能缺 id 或时间，以原始索引及源标识映射，保留旧顺序。|
|朋友圈|LS `posts[]`，id/author 可选、正文、照片、日期、visibility、audience、mentions、评论与回复、点赞；3585 起、8866–8895、9680 起。|Moment、MomentComment、MomentReaction、MomentAudience；边缘保留作者标识及旧字符串评论；依赖角色与资料，隐私筛选先于 AI。|
|论坛|LS `forum` 的 posts、following、likes、reposts、profile、people 等，帖子可指向 parent 与转发源；6820、7144–7425。|ForumActor、ForumPost、ForumInteraction、ForumFollow、ForumProfile；区分本地 User、通讯角色、内置用户、生成路人，保留旧引用与楼中楼。|
|日历和习惯|LS `events[]/date/habitCheckins`，日程关联角色或消息，习惯按本地日期，步数链接经 hash 导入；2745–3010、8848、9712。|CalendarEvent、HabitDay。保留 YYYY-MM-DD 与本地时间字符串、来源引用和时区语义；UTC instant 单独保存。|
|情侣空间与花园|LS `couples[roleId]` 含 plant、keepsakes、quiz 等，另有 togetherRoleId、coupleDesktopRoleId；3920–4303、4606。|CoupleSpace、CoupleKeepsake、Garden（初期聚合 JSONB）及 GardenEvent。引用角色、消息与媒体；周期任务使用确定性 ID。|
|钱包|LS `wallet.nextSalaryMonth/ledger[]`，账本条目 id/kind/cents/createdAt，余额推导；2630–2688。|Wallet、LedgerEntry，整数分，唯一业务幂等键，旧账不重算；卡片、订单与账本交易存储引用。保留本地月份和发薪规则。|
|外卖|LS `deliveryOrders[id]/deliveryNames/generatedDeliveryShops`，本地商家与生成结果，钱包扣款、状态和评论；4653–4987。|DeliveryShop、Order/OrderLine、OrderState、LedgerEntry 引用。保留商品价格快照与接受/取消、送达语义。|
|购物|LS `shopping` 包含 cart、orders、addresses、recommendations；6208–6490。|Cart、Order/OrderLine、Address、Recommendation；订单与角色、钱包、送达聊天卡片及赠礼关联，保留送达时间和已赠送标记。|
|备忘与桌面便签|LS `notes[]/note/desktopNotes`，兼容旧 note 字段，便签可来自聊天与生成；3054–3090、6591–6610、8756。|Note 与 DesktopNote；保留旧标量及条目，不把同文视为同一条。|
|查手机及反查|LS `inspectedPhones[roleId]` 缓存 context 摘要与模型内容；`inspectCards/inspectLikes/inspectSent/reelSaves/settings.reversePeek`。图片、新闻、运行状态、部分视频用 Map/内存；3744–3763、4999–5379、9606。|InspectSnapshot、InspectInteraction、MediaRef、授权配置。输入来自私聊及日历，禁止扩大角色可见范围；瞬态与模拟结果区分。|
|听歌|LS `musicImport[]/musicFloatPosition`；队列、播放器、音频文件对象与上游会话主要在内存；5535 起、5883–6179。Cookie 为服务端文件，外部账户资源归网易云。|MusicPreferences、ImportedTrackMetadata、ServerCredentialRef；原始外部账号重新授权。保留导入的元数据与合法 URL，Blob URL 不作为可恢复内容。|
|世界书|LS `worldbooks[]`，书有说明、启用、场景、角色、深度及预算；条目 id/name/content/enabled/mode/keywords；7525–7735。|Worldbook、WorldbookEntry、WorldbookScope；保留书/条目顺序、角色与原始开关，默认预设首次修订单独记录。|
|阅读|IDB 书籍记录 id/title/format/text/chapters/cover 与旧内联进度。独立 `progress:<id>` 内有 readingState（openedAt/anchor/progress/finished/charId/discussion），读时覆盖同书字段，删除时清理两条。LS `settings.bookReader` 与 `bookNotes` 单独存，后者来自查手机读书笔记入口；5175、7750–7837、7892–7899、8069、8188、9617。|Book、BookRevision、ReadingProgress、ReadingDiscussion、InspectBookNote、Media。保持正文原样和章节偏移、字符锚点（JS UTF-16 单位），旧书无独立记录时回退内联数据。悬空进度原样留档并报告。|
|Toys、游戏大厅、Memory|Toys 的 LS `settings.toysProtocol`、浏览器 GATT/历史/偏好会话，选择保存才写 remembered 消息；6663、6756–6787。游戏大厅为预留入口，未见专属持久化。Memory 目前依托消息 remembered 标记。|DevicePreference、现有 Message；设备连接不迁。外部 MemoryLink 带角色隔离和源引用，原始历史需单独选择导入。|

## 公共约束与运营表

- 所有用户数据以 accountId 分区，角色资源带 roleId。对父帖、订单、消息附件等以复合外键约束归属；索引优先覆盖会话时间与 ID、论坛父帖、共读书和锚点、到期任务及同步游标。实体有 UUID、revision、createdAt、updatedAt、deletedAt。旧 ID 作为有命名空间的映射，例如 `(accountId, sourceId, domain, legacyKey)`，跨设备同名 ID 先区分来源再判断身份。
- LegacySnapshot、ImportBatch、LegacyIdMap 记录来源、哈希、映射与审阅状态。未知字段以原始快照和实体 `legacyExtra` 保留。保留缺失与 null、枚举未知值、数组顺序、重复项及原始时间值。不可解析字段先进入隔离清单，禁止静默丢弃或改写快照。
- MediaObject 记录 accountId、sha256、字节数、MIME、存储引用、状态；同账户按内容去重，引用与各域实体关联。先验证内容再激活引用，资源删除检查引用与保留期。
- Device、MutationReceipt、SyncChange、OutboxJob、ProviderCredential、MemoryLink 用于授权、重放和运维。MemoryLink 记录 roleId、sourceType/sourceId、providerInstance 与归档状态，避免聊天删除后再次导入。金额为整分，大整数在线路层用十进制字符串，转回旧格式前验证安全整数。
