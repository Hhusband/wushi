---
name: wushi-maintain
description: 「吾师」课堂讨论助手的维护与发布标准流程：接手项目、修改代码、本地验证、同步文档、Git 提交、群晖 NAS 部署与回滚。凡是「吾师」的改功能、修 bug、调样式、部署上线、核对版本、排查线上问题，都用本技能执行。
whenToUse: 用户说「用 wushi-maintain 维护吾师」「改一下吾师」「部署吾师」「吾师上线了吗 / 线上和本地一致吗」「线上有问题帮我查一下」等任何涉及吾师（classroom-ai 项目、NAS 10.200.223.1:3003）的维护任务。
---

# 「吾师」维护与发布 Runbook

> 本文件是**唯一权威流程**（版本化在仓库里）。DSH 侧的技能只是入口，真正的步骤以本文件为准。
> 配合阅读：根目录 `AGENTS.md`（规则）、`PROJECT_STATUS.md`（当前基线 + 交接摘要 + Backlog）、`../吾师功能迭代记录.docx`（历史版本）、`../吾师-交接文档.md`（全景速览）。

## 0. 三种工作模式

| 用户意图 | 模式 | 做什么 |
|---|---|---|
| 「看看线上是不是最新」「核对一下是否一致」 | **只读核对** | 只跑 `./deploy/check.sh` + 汇报，不改任何文件 |
| 「改一下 / 加个功能 / 修个 bug」 | **修改开发** | 第 1–7 节；先本地跑通，等用户确认再上线 |
| 「部署吧 / 上线」 | **发布上线** | 第 8 节（含备份、生产冒烟、清理、回滚） |

判断不清时先问一句，不要默认部署。

## 1. 项目坐标（每次工作前确认）

- 代码目录：`~/Desktop/2025-2026 第二学期/智能体相关记录/rebuild with claude/classroom-ai`
- 技术栈：Next.js 16（App Router，standalone）+ 自定义 `server.ts` + Socket.IO + Prisma 7 + PostgreSQL 16 + Redis 7 + DeepSeek API；UI 是 Tailwind 4 + shadcn/ui。
- 本地：`npm run dev`（`tsx server.ts`，http://localhost:3000），本地库 `classroom_ai`（postgres@127.0.0.1:5432），redis 6379。
- 线上：群晖 NAS `http://10.200.223.1:3003`，项目目录 `/volume1/docker/classroom-ai`，容器 `classroom-ai-app-1` / `classroom-ai-db-1` / `classroom-ai-redis-1`（compose 编排，docker 需 sudo）。
- 部署脚本（本地 `deploy/`）：`check.sh` 三方核对、`deploy.sh`（`--dry-run` / `--sync` / 默认全量部署）、`backup-db.sh`、`backup-files.sh`；连接配置 `deploy/nas.env`（**已 gitignore，禁止提交**）。
- 教师访问码：线上 `teacher_access` 表；本地开发常用「张老师」= `TEACHER2024`。

## 2. 接手三步（每次必做）

```bash
cd <classroom-ai>
git log --oneline -5 && git status -s
```

1. 读 `PROJECT_STATUS.md` 顶部「最近一次会话交接摘要」+ Backlog（新会话 10 行内接手）。
2. 确认当前版本与本轮要动的东西（是否含 `prisma/schema.prisma` 变更）。
3. 如果用户处于只读交接期（明确说了），只分析不改动，包括不碰线上。

## 3. 需求澄清

- 需求模糊时只问 1–2 个关键问题（放哪、谁能看、要不要保留数据、什么时候上线）。
- 默认「先本地做出来给用户看，没问题再部署」；用户明确说「直接部署」才直接上线。
- 涉及已有行为变更（尤其课堂进行中的链路）先说清影响，避免上课时间重启。

## 4. 实现规范

- **Next.js 16 有破坏性变更**：动框架 API 前先查 `node_modules/next/dist/docs/`（AGENTS.md 强制）。
- 页面/组件都在 `src/app/**`、`src/components/**`；API 在 `src/app/api/**`；数据访问走 `src/repositories/**`；AI 逻辑在 `src/agents/**`、`src/prompts/**`。
- 鉴权：教师接口从 `Authorization: Bearer <token>` 取（`src/lib/auth.ts` 的 `extractToken/verifyToken`），教师端 token 存 `localStorage.teacher_token`；学生接口走 sessionId，不登录。
- 上传/文件：`src/lib/uploads.ts`（大小校验、HMAC 签名 URL、路径防护）；资料落盘 `/app/uploads/<currentLessonId>/`。
- 改 `prisma/schema.prisma` 时：先本地 `npx prisma db push --accept-data-loss` + `npx prisma generate`，并把版本号标注为**含数据库结构变更**（部署前必须备份）。
- 兼容历史数据：旧课堂/旧班级名（「一班」vs「1班」）已有 normalize 逻辑（`src/lib/utils.ts`），别退化。
- iOS Safari：按钮用原生 `<button>` + `WebkitAppearance/touchAction`，别只依赖 hover。

## 5. 本地验证（未验证不许上线）

```bash
npx tsc --noEmit
npm run build        # standalone 构建必须过
npm run dev          # 另开：localhost:3000
```

- 接口冒烟：用 curl 按真实响应形状写脚本（登录返回扁平 `{token,teacher}`；建课 `{lesson}`；启动课堂 `{currentLesson}`；学生加入 `{session,lesson,messages}`）。
- 建课坑：`lessonNumber` 必须是字符串；启动课堂必须同时传 `{lessonId, grade, className}`。
- 路径坑：dev 下带尾斜杠的 API 会 308，curl 用无尾斜杠 + 非空 id。
- 界面冒烟：Chrome 无头截图（`--headless=new --screenshot` / CDP `Emulation.setDeviceMetricsOverride` + `Page.captureScreenshot`），重点看教师仪表盘、学生竖屏 420px、横屏 900×420 左右分栏。
- 测试数据必须清理：结束课堂（会自动清 uploads）+ 删除测试 lesson/current_lesson/session。

## 6. 文档同步（改完就写，别拖）

1. `PROJECT_STATUS.md`：**先重写顶部交接摘要（≤10 行）**，再追加维护日志。
2. `../吾师功能迭代记录.docx`：新增一个 H1 版本章节（版本号 + 日期）+ H2 小节（改动/原因/验证/上线）+ 更新末尾部署环境表（线上版本、镜像回滚）。
   - 用 python-docx：锚定最后一个 Heading1「附：部署环境」，在它前面插入段落；表用 `tables[-1]` 增行。
3. `README.md`：技术文档更新 + 版本表加行（如 `| v1.6.7 | xxx（已部署上线） |`）。
4. 根目录 `README.md`（工作区级）：线上版本一行同步。

## 7. Git（上线前提交）

```bash
git add -A && git commit -m "feat|fix|docs: <一句话中文说明>"
git tag v<版本号>       # 如 v1.6.7；重建 tag 用 git tag -f
git push origin main && git push -f origin v<版本号>
```

- 提交前检查 `git status`，确认没有 `.env`、`deploy/nas.env`、`uploads/`、`backups/`、`access-codes.csv`、真实名单。
- 一个功能/一个 bug = 一次提交 + 一个 tag；文档改动单独 `docs:` 提交。

## 8. 发布上线（用户明确要求时）

```bash
./deploy/check.sh                  # 1. 先看三方是否本来就一致
./deploy/backup-db.sh              # 2. 任何部署前都备份（改 schema 必做）
./deploy/backup-files.sh           # 3.（可选）uploads/exports 备份
./deploy/deploy.sh --dry-run       # 4. 预演，确认文件差异
./deploy/deploy.sh                 # 5. 同步 + 构建 + 重启 + 健康检查（20-60s 中断）
./deploy/check.sh                  # 6. 三方一致 + 容器/HTTP 状态
```

- **避开上课时间**；正在上课时先提醒用户。
- 部署失败常见处置：
  - Docker Hub 429：NAS 上 `sudo docker pull node:22-alpine` 后重跑。
  - 容器内 0600 权限读不到：本地 `chmod 644` 新文件，`deploy.sh` 会在宿主机 `chmod 777 uploads exports`。
  - 运行容器仍是旧镜像：check.sh 会提示，属于正常（下次部署才切换）。
- 生产冒烟（必做）：教师登录 → 建课 → 启动课堂（弹窗可传资料）→ 学生加入 → 发言 → 发布下一轮 → 结束课堂 → 删测试数据。
- 回滚：
  ```bash
  sudo docker tag classroom-ai-app:rollback classroom-ai-app:latest
  cd /volume1/docker/classroom-ai && sudo docker compose up -d --force-recreate
  ```
  代码回滚：`git checkout -b rollback v<上个版本>`。

## 9. 汇报模板（给用户）

1. 改了什么（一句话 + 文件清单）
2. 怎么验证的（本地/生产、关键截图）
3. 是否上线（版本号、镜像时间、check.sh 结论）
4. 回滚怎么做
5. 有哪些注意事项/下一步

## 10. 常见坑（踩过，直接照做）

1. NAS rsync 不可用（Synology 改造版拒绝 --server），同步已改 tar over ssh；不要回退到 rsync。
2. macOS tar 会把 AppleDouble `._*` 带上去，已在 deploy.sh 用 `COPYFILE_DISABLE=1` + `--no-xattrs` + `--exclude='._*'` 处理。
3. `uploads/` 与 `exports/` 不参与同步（check/deploy 已排除），否则会误删线上资料。
4. DSM ACL 下容器内 chmod 静默失败 → uploads 必须由宿主机 sudo chmod 777（deploy.sh 已做）。
5. 课堂结束会清空资料（产品决策），别以为是丢数据。
6. `submissions.sessionId` 唯一 → 多轮提交用 `upsert`。
7. 旧课堂没有轮次：dashboard 会 `ensureFirstRound` 懒补建；学生 join 也兼容。
8. 自动提交门控：`allowSubmit=false` 时 AI 不得生成【讨论总结】，改了 prompt 别破坏这条。
9. 轮次小结曾漏「重点关注」，现为五段式（含表现优异/需要关注小组），别退化。
10. 教师仪表盘「生成简报」入口曾因重写丢失，现有回归，删按钮前先确认。
11. 仓库是 Public：任何密码、key、真实访问码文件都不能入库；回复里也不要打印。
12. 线上数据清理只能走 SQL（例：`sudo docker exec classroom-ai-db-1 psql -U postgres -d classroom_ai -c "..."`），执行前先确认是哪节课。
13. 学生端 5s / 教师端 10s 轮询 + Socket.IO 事件，改动实时性时两边都要看。
14. Git 本地历史曾被重写（清除误提交的访问码）；如需 `filter-branch` 先备份 `.git`。
15. 版本号规则：功能/修复递增 `v1.6.x`，部署后更新三处（README、docx、PROJECT_STATUS）。

## 11. 快速命令卡

```bash
# 只读核对
./deploy/check.sh

# 本地开发
npm run dev        # http://localhost:3000（教师 /teacher，学生 /student）

# 质量门
npx tsc --noEmit && npm run build

# 发布
./deploy/backup-db.sh && ./deploy/deploy.sh --dry-run && ./deploy/deploy.sh && ./deploy/check.sh

# 线上日志
ssh <nas> "printf '%s\n' <pwd> | sudo -S docker logs --tail 80 classroom-ai-app-1"

# 线上数据库
ssh <nas> "printf '%s\n' <pwd> | sudo -S docker exec classroom-ai-db-1 psql -U postgres -d classroom_ai -c 'SELECT ...'"
```

> 凭据一律从 `deploy/nas.env` 读取，任何输出/日志/回复都不打印明文密码或 key。
