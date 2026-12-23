# 第二组隔离实施验收
检查点 codex/f3-04-group2-base 017a047，base.zip 已独立解压并校验。F-04 9e85a64，F-05/06 36aafac，桌面断言同步后候选 0521630bba2da6b74f29ed2097f96a273a5736e7，14 文件 +446 −47。

- 先修复情侣空间已有表单、日历和相伴天数的归属。只读写当前已接受空间的 anniversary，旧 date 保留原值，不做分配。验证双角色、持久化和备份恢复。read_relationship_date 要求 relationship.date.read，R2，缺失 null。未增加界面入口。自动审批拒绝后续两个旧预览过滤修改，原有角色日历预览和当日手机上下文仍可能展示本角色的纪念日，工具试点在服务端去除旧预览。需单独核对旧路径权限。
- create_calendar_event 要求 calendar.create，单次非重复，确认标题、角色、日期、时间、UTC 偏移。append_shared_note 要求 notes.append，固定角色、ID、版本和摘要，逐字保留原文再追加换行与指定文本。均 R3，独立宿主供给目标，逐次确认、提交前一次性许可、存档锁和版本检查、持久化 turn 清单（256 条后拒绝）、真实读回，失败不重放。默认关闭。仅合成浏览器存档，未接生产 UI、真实数据库或后台。
- local-evidence/F304/F-group2/，Node 24.13.0、npm 11.20.0、沿用双锁安装、锁定 Chromium。date-before.log 退出 1 复现旧全局日期泄露，date-after.log 退出 0。首次构建类型收窄已修。final-all.log 退出 1，桌面旧断言误将无归属日期计入乙，保留显式三天正例并增加未归属和甲的负例，card.log 通过。retry-all.log 在 B2c games 后无进展，确认进程归属后终止本轮浏览器测试子进程，退出 1，根因未定。
- 同候选 verified-exits.txt、verified-*.log 全部退出 0。B2c 单跑 6，构建，专项 443，关联 435，npm run test:all 1782（7+1764+6+5），隔离 OB 3.6.14 npm run test:memory 45。无远端 CI 或付费调用。回滚先关闭试点、核对存档效果、禁止重放，从检查点及对应备份恢复。旧代码仍使用未归属日期，禁止对已转换存档直接启用旧版。
