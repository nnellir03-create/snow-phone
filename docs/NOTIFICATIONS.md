# 通知与后台推送

## 在当前设备开启

1. 登录账号版，打开「设置」右上角菜单，选择「通知」。本机通知默认关闭。每台设备、每个浏览器分别设置。
2. 选择要接收的类型，打开「本机通知」，允许系统通知。首次默认勾选私聊和语音来电两项。私聊包含角色主动消息，取消全部勾选后只接收测试通知。开启后更改选项会自动保存。
3. 点「发送测试通知」，到系统通知中心确认。每台设备 30 秒可发一次。页面提示推送服务已接受请求时，仍需以设备实际收到为准。
4. 声音和振动默认开启，最终效果由系统决定。静音时振动也会暂停。内容预览默认关闭，开启后锁屏可能显示消息正文。

使用支持 [Web Push](https://developer.mozilla.org/en-US/docs/Web/API/Push_API) 的浏览器通过 HTTPS 访问。iPhone 和 iPad 需要 iOS 或 iPadOS 16.4 及以上，从 Safari 分享菜单「添加到主屏幕」，再从主屏幕图标打开并主动开启通知。详见 [WebKit 说明](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)。

## 哪些事件会推送

| 类型 | 触发条件 | 点通知打开 |
| --- | --- | --- |
| 私聊 | 角色的新回复、主动联系或习惯提醒。同一轮多气泡只提醒一次 | 角色聊天 |
| 语音来电 | 新的角色语音邀请，30 秒内有效 | 角色聊天 |

旧版本的其他事件仍保留协议兼容。打开新版通知页会同步两项选择。

服务运行时，关闭所有 Snow Phone 页面仍可收到其他设备等来源新保存的私聊和来电邀请。推送本身不发起模型请求，不读取本机模型 Key。所有页面都关闭时不会凭空生成主动消息、日记或来电。语音邀请仅作为通知显示，接听仍在网页内进行。详见[主动联系](ACCOUNT_AGENT_TOOLS.md)。

点击时优先返回已打开的页面。账号不匹配、通话或输入尚未完成时不会强行切换。测试通知会打开通知设置。

## 关闭、换机与排查

- 关闭「本机通知」会取消当前设备订阅并清除待发送通知，同一登录会话保留偏好。退出只解绑本设备。登录过期或重置密码后需重新开启。
- 订阅、偏好和待发通知不进入[完整存档](API.md#数据管理)。导入覆盖或重置会解除目标账号所有设备订阅。清空角色时清除此角色待发通知。
- 权限被拒后先到浏览器或系统设置中允许通知，再「重新检查」。提示订阅断开时点「重新连接」。[订阅变更事件](https://developer.mozilla.org/en-US/docs/Web/API/ServiceWorkerGlobalScope/pushsubscriptionchange_event)可用时后台脚本也会尝试续订。
- 手机需能连接浏览器推送服务，读取具体内容还需能访问 Snow Phone 私有入口。若仅推送通道可达，访问站点失败时只显示静音的 Snow Phone 提示。检查系统勿扰、通知权限和网络。系统限制后台活动或完全退出浏览器可能影响送达。

## 实现与验证

[账号网关](../server/src/core/account-gateway.ts)在原入口提供登录后的 `/snow-phone-push.js`，沿用认证、Origin 和出站策略。[客户端](../ai/core-client.js)调用 `POST /api/v1/business/notifications`，按会话、CSRF 和业务版本校验。设备订阅与待发队列在身份库中，首次开启从当前业务版本开始。

[推送队列](../server/src/core/notifications.ts)每 5 秒检查已订阅账号。[事件提取](../server/src/core/notification-events.ts)根据已提交的业务变更和当前日历计算提醒，重启后最多回看 15 分钟。进度与入队在同一事务中提交。临时失败最多重试 4 次，404 或 410 停用过期订阅。通常通知最长保留 1 小时，来电 30 秒，测试 2 分钟。

[发送器](../server/src/core/notification-push.ts)使用 Web Push 加密并签名，只向支持的浏览器推送端点发送一次性随机票据。[后台脚本](../server/src/core/notification-worker.ts)通过同源 `POST /api/accounts/push/receive` 领取。服务端复核会话、订阅、时效、偏好与原记录。重复、撤回、已删除或过期的内容不再返回。后台脚本不拦截网页请求，不缓存账号数据。密钥与依赖见[部署说明](DEPLOYMENT.md)。

回归覆盖[事件和时区](../server/tests/notification-events.test.mjs)、[发送与加密](../server/tests/notification-push.test.mjs)、[订阅与队列](../server/tests/notifications.test.mjs)、[关闭页面后的 Chromium](../server/tests/notification-worker.test.mjs)和[移动端设置](../server/tests/notification-ui.mjs)。测试使用合成账号和本地接收端。公网推送服务及各平台锁屏效果需在实际设备上另行验证。
