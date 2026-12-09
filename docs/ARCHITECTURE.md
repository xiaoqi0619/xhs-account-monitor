# 系统架构与核心机制说明

## 1. 四态分层调度（含夜间模式）与评论者缓存策略

为降低对目标平台的无效请求频率、贴近正常真人浏览节奏，调度器（`src/engine/scheduler.ts`）与采集器（`src/collector/xhs-collector.ts`）采用 **四态分层检查**：

| 模式 | 默认间隔 | 采集范围 | 切换规则 |
| :--- | :--- | :--- | :--- |
| **轻量主页模式 (`PROFILE_LIGHT`)** | 随机 15–20 分钟 | 仅刷目标主页 1 页（监测名字/性别/签名/头像/IP、关注粉丝总赞藏、新帖、删帖、标题与点赞变动）；若发现某篇变动，当轮仅深入查变动帖；若总赞藏变了但各贴点赞未变则自动升级检查全部笔记 | 白天（07:00–24:00）常态默认模式 |
| **定期全部笔记 (`FULL_SCAN`)** | 随机 50–55 分钟 | 完整检查全部笔记详情、评论列表与编辑时间 | 白天到达定期全量时刻，或手动点击「检查全部笔记」 |
| **高频追踪模式 (`BURST_CHECK`)** | 随机 5–10 分钟 | 主页 + 变动帖 + 除变动帖外最新 N 篇（默认自动取现存总笔记数的一半向上取整，如 15 篇取 8 篇；自定义时不超过现存总笔记数） | 检测到监控范围内的有效变动时切入；连续 2 轮无新变动自动恢复白天常态或夜间模式 |
| **夜间模式 (`NIGHT_PROFILE`)** | 每 60 分钟（00:00–07:00） | 仅检查主页数据（0 篇详情，不执行白天定期全量）；若主页任何数据有变动，当轮立即升级检查全部笔记并切入高频追踪 | 每天 00:00 自动进入，07:00 自动切回白天监控；支持独立「夜间模式消息推送」开关（默认开启，关闭后仅存本地库不发推送） |

- **评论者小红书号防重查缓存**：每轮采集前，调度器从 SQLite 读取全量 `user_red_id_cache`（含已查询到的小红书号与已标记 `UNKNOWN` 的账号）传入采集器。本地已缓存的评论者绝不再访问其个人主页，仅对全新评论者按单轮上限补充查询并回写缓存。
- **短页面与 0→1 篇笔记防护**：针对作品数极少（0–1 篇）的账号主页，打开页面后主动等待作品列表接口、笔记卡片或空态提示完成渲染，并在总获赞非零且未收到作品接口时拒绝锁定 0 篇空基线；同时轻量模式下从 0 篇变为 1 篇时会自动进入详情页完成完整归档。
- **建档失败退避重试**：若首次建档遇到浏览器占用或网络抖动，调度器按 15 秒 / 60 秒退避重试，避免短间隔连续刷屏。

---

## 2. 多账号数据隔离机制

虽然系统每次专注监控当前配置的目标账号，但本地 SQLite 数据库支持无损切换并长期保留多个历史监控账号的独立存档：

- **全表按 `user_id` 分账**：`profile_snapshots`、`notes`、`events`、`comparison_records`、`time_reconciliations`、`daily_reports`（`(user_id, date_key)` 复合主键）、`patrol_runs`、`avatar_history`、`ip_history`、`profile_field_history` 全部按目标账号 `user_id` 隔离查询与统计，评论通过所属 `notes.user_id` 关联隔离。
- **按账号独立状态键**：`kv_meta` 中的建档完成时间（`baseline_completed_at:<uid>`）、上次全量时间（`last_full_audit_at:<uid>`）与上次汇总日期（`last_reconciled_date:<uid>`）均按账号独立存储。
- **切号无缝衔接**：切换目标链接时立即重置高频队列与前端缓存，新账号首采前严格归零展示；日后切回旧账号时自动恢复原有全部备份与建档状态，无需重复建档。

---

## 3. 每日汇总小日历 + 持久化复盘分析

`src/engine/reconciler.ts` 与 `src/engine/analytics.ts` 将本地备份与变动记录聚合为两大独立模块：

- **每日汇总（顶部「每日汇总」侧滑小日历弹窗 · 随巡检实时更新）**：
  - 每次检查主页或检查笔记完成后自动更新当日汇总存档（无需手动核对或定时推送）。
  - 月度小日历（`GET /api/daily-report/calendar?month=YYYY-MM`）直观标示每天 **「有 / 无」** 动静；下方账号快照卡片完整展示头像、名字、性别、签名、IP、关注、粉丝与获赞收藏，有变动时以 **`旧 → 新`** 箭头附带大概变化时间区间（`约 HH:mm~HH:mm`），无动静则展示当前快照。
  - **可交互 24 小时活动分布图**：每次变化都会按中位时刻归入对应小时柱子，点击任意小时柱子即可在下方即时筛选该区间的动态明细。
- **复盘分析（`GET /api/analytics/profile?range=7d|30d|all` + 持久化存档）**：
  - 自动从本地备份与变动记录提取并持久化存储于 SQLite `review_analytics_snapshots` 表（每轮巡检后自动刷新 7 天 / 30 天 / 全部三档快照，并随本地 ⇄ 云端双向同步一并合并），零额外抓取消耗即可呈现互动常客榜（TOP 12）、IP 城市足迹与高频互动作品。

---

## 4. 「首次全量备份 + 次日 0 点时间核对 + 本地时间锁定」

小红书网页端的时间展示遵循以下阶梯规则：

| 发布后阶段 | 小红书页面展示格式 | 本系统应对策略 |
| :--- | :--- | :--- |
| **发布当天（Day 0）** | `刚刚`、`15分钟前`、`3小时前` | 先记录 `first_seen_at`（当天本地首次捕获时间）、底层时间戳及页面相对时间文本。 |
| **次日跨 0 点后（Day 1）** | **`昨天 21:36`**（或 `编辑于 昨天 22:10`） | **黄金精确窗口**。每天 `00:02` 自动重访昨日相关笔记与评论，抓取精确到分钟的时间，永久回写锁定到 `verified_publish_ms` / `verified_time_text`（以及编辑后的 `last_edited_at_ms` / `last_edited_time_text`），并与当天本地记录时间对照，偏差超过阈值（默认 40 分钟）时在折叠核对表中标黄提醒。 |
| **超过 2 天后（Day 2+）** | `11-23` 或 `2025-10-08`（不再显示 `HH:mm`） | 页面时分消失，但本地 SQLite 已永久锁定精确时间。后续即使老笔记被删除、被编辑或出现新评论，系统仍能调出精确的原始时间进行对比。 |

---

## 5. 删除时间推算与本地归档流水

每次巡视确认某篇笔记或某条评论存活时，都会刷新其 `last_seen_at`（最后确认存活时间）。当在 `detected_at` 确认其删除/不可见时：

- **最早可能删除时刻**：`T_start = last_seen_at`
- **最晚确认删除时刻**：`T_end = detected_at`
- **大概删除中位时间**：`T_mid = (T_start + T_end) / 2`
- **误差半径**：`± (T_end - T_start) / 2`（轻量主页期约 `±7.5–10 分钟`，高频追踪期约 `±2.5–5 分钟`）
- **存活总时长**：`T_mid - 笔记原始发布时间`

所有变动证据同步持久化到以下位置：
1. SQLite 数据库 `storage/database/monitor.db`（共 16 张表：`notes`、`note_revisions`、`note_metric_points`、`comments`、`user_red_id_cache`、`profile_snapshots`、`comparison_records`、`ip_history`、`profile_field_history`、`avatar_history`、`time_reconciliations`、`daily_reports`、`review_analytics_snapshots`、`events`、`patrol_runs`、`kv_meta`）
2. 本地图片备份 `storage/photos/{avatars,notes,comments}/` 及每篇笔记的 `笔记图文信息备份.json`
3. JSONL 流水日志 `storage/logs/{events,comparisons,ip-changes,profile-changes}-YYYY-MM-DD.jsonl`
4. 每日复盘报告 `storage/reports/daily-report-YYYY-MM-DD.{md,json}`

---

## 6. 云端 24 小时运行、公网鉴权与双向无损合并同步

- **本地 / 云端双模自适应**：无 `.env` 且运行于 Windows 桌面时自动保持零密码本地模式（双击即开本机 Chrome）；在 Linux 无桌面服务器或设置 `XHS_CLOUD_MODE=1` 时自动启用 Headless、容器/Linux Chromium 启动参数及网页扫码 / Cookie 导入导出弹窗。
- **可选公网访问密码锁（`src/web/auth.ts`）**：配置 `WEB_PASSWORD` 后自动启用 HMAC-SHA256 30 天 HttpOnly 会话 Cookie 与单 IP 错密限流（10 分钟内错 10 次锁定）；自动识别 HTTPS 反代附加 `Secure`，纯 HTTP IPv4 访问同样免障碍可用，并开放 `/api/health` 无敏感探活接口。
- **本地 ⇄ 云端双向无损合并同步（`src/storage/sync.ts`）**：
  - 通过标准 HTTP 接口（`/api/sync/export`、`/api/sync/merge`、`/api/sync/file`）复用云端现有端口与 `WEB_PASSWORD` 登录态。
  - **事务级 16 表幂等合并**：在 SQLite `BEGIN IMMEDIATE` 事务中按主键与语义唯一键合并双方数据（共有笔记保留更早 `first_seen_at`、已锁定精确时间、最新互动与删除状态，并对图片 URL 按核心图片键自动去重防误报改文；严格隔离 `web_auth_*` 私有盐值），多次重复同步零重复行。
  - **增量文件传输**：仅扫描并并发补齐双方缺失或有变更的 `storage/photos/` 与 `storage/reports/` 文件（严格路径防越权校验），绝不覆盖任何一方的 `.env` 与小红书登录态。

---

## 7. 多通道通知分发

`src/notify/index.ts` 的 `NotificationHub` 统一管理已启用的推送通道并按顺序分发提醒（通知链接自动适配 `PUBLIC_URL` 或本地 `http://localhost:3000`）：
- **Bark (`src/notify/bark.ts`)**：通过 HTTP JSON 接口向 iOS 设备推送实时通知与控制台跳转链接。
- **QQ 邮箱 (`src/notify/qq-mail.ts`)**：基于 Node.js 原生 `node:tls` 直连 `smtp.qq.com:465`（SMTPS + `AUTH LOGIN`），零第三方依赖发送 UTF-8 HTML 通知邮件。
