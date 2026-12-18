# 第一组只读隔离验收
检查点 codex/f3-04-group1-base 5a207fd，git archive 独立恢复并校验 app.ts。候选 f809c53e864cd5b542f0bdc52c27deaa702f1f9d，6 文件 +96 −20。关闭宿主并退至检查点即可回滚，仍保留前两项。F-01/F-02 见 F3-04-F01-F02_IMPLEMENTATION.md。

F-03 read_shared_reading_position 只接受空参数，独立 book.position.read，R2。仅隔离宿主为指定角色按需提供已授权版本，禁止 book.annotate 替代。浏览器按当前共读书、进度行、角色、打开版本、锚点和删除标记复核，只读主键及进度，回传锚点和至多 64 码点章节。模型看不到书籍标识、正文和讨论，过滤旧预览。宿主须可信且及时更新 revision。未改 UI，测试宿主衔接原页与桥。三项均单工具、成功两次回环请求、零嵌套，普通聊天一次。真实设备与生产接线未验。

local-evidence/F304/F-group1/，Node 24.13.0、npm 11.20.0、锁定 Chromium。首轮 focus.log 和 second.log 为测试页书架函数不可见，third.log 为路由回调缺少 async，均退出 1。仅在隔离页面暴露原函数，fourth.log 通过。最终 final-exits.txt 和 final-*.log 均退出 0。构建、专项 378、关联 417、npm run test:all 1717（7+1699+6+5）、隔离 OB 3.6.14 npm run test:memory 45 全过。

## PR #9 对齐核实
GitHub 已合并 e80d0947d062652fe5d69b992358f5b5c7a11e12。F3 共同祖先 6df0e0f，尚未实际合并。git merge-tree 预演在 ai/core-client.js 自动整合，server/src/b1/client.ts 与 server/src/core/app.ts 冲突。独立 alignment 副本保留 agentBudget 预检和观察、单次 onDispatch(body.byteLength)，并保留 proxy、managed、managedClose、MemoryExtractor 托管预算和独占试点。双锁离线 npm ci 成功。初测 398，叠加本次六文件后构建、managed*.test.mjs 加资源和 SDK 404、浏览器只读 54 全过。仅为兼容验证，完整门禁和隔离记忆数字属于 F3 候选。后台与前台尚无共用并发准入证明，未开启后台执行。未改 main 和长测树，未推送、部署、付费调用。
