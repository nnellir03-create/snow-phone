# 账号空间与独立版旧授权隔离

2026-12-29，dev/remove-e5，基线 8b7bc20，沿用[上一轮](2026-12-29-account-ob-scope.md)未提交工作。修改前保全索引、差异和未跟踪文件，在独立目录验证 78 个文件。开发树旁 obfix29c 保存前后副本差异、命令、合成日志和复测脚本。复审的七份探针均按原文件哈希核对。523 个服务端源码及测试文件与测试副本一致。

## 边界

- [写入器](../../server/src/memory/jobs.ts)在账号模式下对单行和批量旧授权均返回无授权。[目录](../../server/src/memory/catalog.ts)仅允许独立版通过旧 native 授权解除已有锁。账号锁定和解锁均须在当前角色的有效偏好列表中找到目标。共享同伴即使拥有内容完全匹配的旧授权，也不得解除来源角色的锁。来源角色可以正常解锁和撤销，保留锁时撤销仍保护该条目。
- [高级查询](../../server/src/memory/query.ts)保留当前材料来源，账号笔记不使用旧 local 授权推断来源。[写后快照](../../server/src/memory/service.ts)仅在独立版修复旧可见标记。另查标签、批量归档、工具修改、历史撤销和阶段校验，旧授权分支使用独立版适配器或已有账号分流。保留旧档存在提示、撤回与原文凭证的限制。未删除、改写或迁移旧授权。

## 验证

隔离 Docker snowphone-g204:final，默认用户、断网测试，使用合成账号、本地服务及新浏览器上下文。空卷首次准备权限不足，退出 1，未运行用例。修正本轮卷属主后，Node 24.13.0、npm 11.20.0，根与 server 分别 npm ci --ignore-scripts --no-audit --no-fund --fetch-retries=1 安装 84、106 包，退出 0。server 下 npm run build 退出 0。Playwright 1.58.2，Chromium 145.0.7632.6，修订 1208。

[新增四项回归](../../server/tests/memory-space-evidence.test.mjs)与本轮独立脚本组合执行以下命令。修复前 37/43，退出 1。两项独立失败分别确认误解锁后误归档、来源变成 legacy，另四项覆盖同伴和来源角色、查询与写后旧授权查询。修复后 43/43，退出 0。

```sh
node --import ./guard.mjs --test tests/independent.mjs tests/labels.mjs tests/memory-space-evidence.test.mjs
```

各组有重叠，不累加。脚本在隔离副本执行，完整命令见 obfix29c 同名脚本。

- sh /src/labels.sh 8/8、independent.sh 5/5、cross.sh 13/13，均退出 0。targeted.sh 覆盖交叉、账号、兼容与扩展，分别 42/42、246/246、157/157、772/772，退出 0，无跳过。
- versions.sh 3/4，退出 1。同 ID 版本、旧更正边和旧标记隔离均通过。原草稿探针要求中断授权与过期正文原样保留，实际取消中断授权、保留新鲜正文、清除过期正文。维持既有隐私期限和原断言。
- mobile.sh 10/10，退出 0，合成日记验证归档恢复。browser.sh 3/4，退出 1，[原浏览器测试](../../server/tests/account-browser.test.mjs)第 241 行日记数实际 0、预期 1，与上一轮一致，自动生成尚未通过。

未运行全量测试或 GitHub CI，未接触真实账号、站点或设置，未提交、推送、部署或迁移。
