# G2-06-R1 代理密钥权限复验

2026-12-17，限本机合成隔离，待 07 独立复验。没有合并、推送、云端变更或进入 G2-07。

原候选 059a21a890e5741099b0c446978af9e752c8b704。应用检查点 ce2aa65d8dc9e8e0cdab0b4ee7b36d2426706be7，源码归档 SHA256 07d00c04640eb508442f98915d23063793545393b7c2f88ee95beaa933fa83d8。Dockerfile 和 deploy/build.py 更新固定提交和摘要。OB 和依赖锁未改。

server/src/core/private-proxy.ts 在读取密钥及触碰旧套接字前要求常规文件、所有者与运行 UID 相同、权限位含特殊位严格等于 0400。deploy/private-test.mjs 与 private-live.mjs 改为生成 0400 合成文件。deploy/private-check.py 将新增 private-mode.mjs 纳入 edge。宿主挂载仍需独立密钥、正确 UID 及只读映射。不能以组读替代。旧 0600 配置需离线核验所有者与暴露情况，必要时轮换，拒绝自动修改真实文件。

## 验收记录

本机 D:/SnowPhone-G206-033e084/R1，命令退出码见 results.txt。旧镜像运行新增脚本在 0600 未拒绝处断言失败，退出 1，见上级 mode-before.log。Docker 29.9.2，Linux amd64，Node 24.13.0，npm 11.20.0，Python 3.12.10。

- docker build --no-cache --platform linux/amd64 --progress plain -t snowphone:ce2aa65-g206 build 退出 0，镜像索引 sha256:1933e98e4dcd142b8e019bd49a1891d1fee0cbe63de422bcdb209c3bc187486a。
- 新镜像断网 tmpfs 执行 07 原探针副本 mode07.mjs，仅 0400 接受，0600、0640、0660、0644 拒绝。owner.py 以 root 仅在临时内存文件系统准备异主文件，Node 以 10001 运行，0400 异主拒绝且套接字保留。均退出 0。
- python deploy/private-check.py edge 通过 0400 和 9 项非法权限，逐项检查原 Unix 套接字 inode 不变，真实 Caddy 回归通过。pair 双环境通过。两项退出 0。
- 同入口分别执行 tools、live、full、memory、f2，使用隔离开发镜像加载候选源码。工具桥 3/3、浏览器 14/14、完整 npm run test:all 343/343、npm run test:memory 47/47、F2 130/130，最终均退出 0，零跳过。完整与 F2 用无外网出口的内部网络，其余断网。
- 首次 memory 在 Chromium 和子进程启动后持续无用例输出。相同命令新容器通过后人工停止首容器，Docker 143、包装脚本 1，未报告 OOM，原因未定。见 memory.log 与 mem-repeat.log。F2 独立执行见 f2-run.log。

保留原报告边界，包括已发布 E3 在线导入拒绝、真实宿主机权限及云端未验。回滚时停用私人入口并保留卷，回到 G2-05 离线检查，禁止以放宽密钥权限恢复服务。
