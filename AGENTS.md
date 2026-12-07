<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

---

# 「吾师」项目 AI 维护规则（AGENTS.md）

> 本文件供 Antigravity、Claude Code、Codex 等 AI 编码助手在打开本仓库时**自动加载**，用于跨对话无缝接力，避免每次新开对话重复解释项目背景。

## 1. 产品定位与称呼
- **产品名称**：一律称呼为**「吾师」**（不要称 "Classroom AI"）。
- **核心场景**：面向小学课堂的 AI 讨论助手（语文 / 数学 / 科学 / 道法）。教师建课与启动课堂 → 学生分组用手机加入 → AI 扮演学科导师引导讨论 → 教师实时查看各组进度、AI 简报与分轮小结 → 课堂结束自动生成课堂评价并导出 Excel。
- **沟通语言**：所有面向用户的回复、注释与文档默认使用**简体中文**。

## 2. 跨对话接力协议（必读）
1. **每次新对话开始时**：先阅读根目录 [`PROJECT_STATUS.md`](./PROJECT_STATUS.md) 的**顶部「最近一次会话交接摘要」+ Backlog**（10 行以内就能接手），再按需查看「当前线上基线」与「近期维护日志」，确认当前版本、最近改动、已知限制与待办，再动手修改。
2. **每次功能修改或 Bug 修复完成后**：
   - **重写** [`PROJECT_STATUS.md`](./PROJECT_STATUS.md) 顶部「最近一次会话交接摘要」（≤10 行，必须包含：做了什么、改了哪些文件、验证结果、是否已上线、下一步）并追加「近期维护日志」。
   - 如涉及功能/版本迭代，同步更新上级目录的 `../吾师功能迭代记录.docx` 与本仓库 `README.md` 版本表。
   - 若发版上线，建议打 Git tag（如 `v1.6.7`）。
3. **只读交接期检查**：若用户明确告知当前处于同事接手/只读交接期，严禁修改任何代码、配置、数据库、文件或线上部署。

## 3. 技术栈与目录地图
- **核心技术栈**：Next.js 16（App Router，`output: "standalone"`）+ 自定义 `server.ts`、React 19、Socket.IO、Prisma 7（PostgreSQL 16）、Redis 7、Tailwind CSS 4 + shadcn/ui、exceljs、jose（JWT）、DeepSeek API（通过 `openai` SDK 调用）。
- **目录结构**：
  - `src/app/`：页面与 API 路由（`teacher/`、`student/`、`api/`）
  - `src/agents/`：学生 / 教师 / 报告 Agent 逻辑
  - `src/prompts/`：各学科与场景 Prompt 模板
  - `src/services/`：AI 讨论管理、LLM 客户端、Excel 导出等业务服务
  - `src/repositories/`：Prisma 数据访问层
  - `src/lib/`：认证（JWT）、常量、Prisma/Redis、Socket.IO 封装
  - `src/components/`、`src/hooks/`、`src/types/`：前端组件、Hooks 与类型定义
  - `prisma/`：数据库模型（`schema.prisma`）
  - `deploy/`：群晖 NAS 核对、备份与部署脚本（详见 `deploy/README.md`）
  - `docker/`：`Dockerfile`、`entrypoint.sh`
  - `tools/`：访问码生成等运维脚本

## 4. 安全与仓库红线（Public 仓库）
- **严禁提交敏感信息**：本仓库当前为 **Public**，严禁将任何密码、API Key、`.env`、`deploy/nas.env`、真实教师名单与访问码（`access-codes.csv`、`吾师已注册人员.csv`）写入代码、文档、日志或 Git 提交记录。
- **回复与日志脱敏**：严禁在对话回复、脚本输出或日志中打印明文密码、SSH 凭据、数据库密码或 API Key。

## 5. 本地开发与 NAS 部署红线
- **本地开发**：`npm run dev`（`tsx server.ts`，默认 `http://localhost:3000`），代码检查 `npm run lint` / `npm run build`。
- **线上部署环境**：校内群晖 NAS（`docker compose` 编排 app + PostgreSQL + Redis，详见 `deploy/README.md`）。
- **部署前必做检查**：
  1. **避开上课时间**：部署会重建容器，约有 20–60 秒不可用。
  2. **先核对一致性**：`./deploy/check.sh`（核对本地代码 = NAS 源码 = 运行容器）。
  3. **改 `prisma/schema.prisma` 前必须先备份数据库**：容器启动时执行 `prisma db push --accept-data-loss`，变更表结构前务必先运行 `./deploy/backup-db.sh`。
  4. **先预览再部署**：`./deploy/deploy.sh --dry-run` 确认差异无误后再执行 `./deploy/deploy.sh`。
  5. **数据卷保护**：线上 `.env`、`uploads/`、`exports/` 不参与同步，切勿误删或覆盖。
- **标准维护流程**：执行完整修改与上线时，按需加载项目内技能 `.agents/skills/wushi-maintain/SKILL.md`。

## 6. 上下文与接力（会话记忆管理）

**核心原则：聊天记录不是存储，结论必须落盘。** 对话上下文会被压缩成摘要，压缩后细节（临时 ID、中间调试结论、具体数字）不可依赖；能跨会话活下去的只有仓库里的文件。

### 6.1 新会话怎么开场

新对话第一句建议固定为：

> 先读 `AGENTS.md`、`PROJECT_STATUS.md` 顶部交接摘要 + Backlog、`git log -5`，然后按 `wushi-maintain` 技能流程处理：<需求>

不要依赖上一轮对话的记忆，也不要在新会话里重复解释项目背景——那正是这些文件存在的意义。

### 6.2 会话粒度与收尾

- **一个功能 / 一个 Bug = 一个会话**。大改完成、验证通过、文档同步后就收尾，新需求开新会话；避免一个会话连续做多个大功能（越做越慢、细节越压越少）。
- 每次收尾**必做**：重写 `PROJECT_STATUS.md` 顶部「最近一次会话交接摘要」→ 更新 `README.md` 版本表 / `../吾师功能迭代记录.docx`（涉及迭代时）→ `git commit` + 打 tag → 需要时部署。
- 交接摘要必须能独立读懂：做了什么、改了哪些文件、验证到什么程度、是否已上线、下一步是什么。

### 6.3 压缩时机

- 上下文变重时可以主动要求压缩（`/compact` 或让 AI 压缩历史）。**最佳时机是一个完整任务收尾之后**，这样压掉的是已完成细节，正在做的任务仍留在上下文里。
- 压缩前先把关键结论写进 `PROJECT_STATUS.md` / 迭代记录，避免“压完就忘”。
- 恢复细节可以用 `decompress` / 检索历史，但不要把它当常规手段。

### 6.4 什么必须写进文件（而不是留在聊天里）

- 线上版本号、镜像时间、commit / tag、部署结果；
- 新的业务决策与技术取舍（写进迭代记录或 `PROJECT_STATUS.md` 维护日志）；
- 踩过的坑与规避办法（写进 `AGENTS.md` 或 `../吾师-交接文档.md` 第 6.5 节）；
- 未完成的待办与下一步（写进 `PROJECT_STATUS.md` Backlog）。

### 6.5 长期维护的推荐节奏

日常需求 → 单会话完成并收尾；每周/每阶段 → 过一遍 Backlog 与「近期维护日志」，清理已完成项；每次上线 → 更新迭代记录、打 tag、确认 `./deploy/check.sh` 三方一致。
