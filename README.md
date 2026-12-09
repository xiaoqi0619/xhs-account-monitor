# 小红书监控系统 · XHS Account Monitor

> **用一个空白小号，无需关注对方、不留任何互动痕迹，悄无声息 24 小时掌握目标小红书账号的全部动态。**

[![Platform](https://img.shields.io/badge/Platform-Windows%2010%2F11%20%7C%20Linux%20Server-5e6ad2)](#快速开始windows-本地一步到位)
[![Node](https://img.shields.io/badge/Node.js-v24%2B-3fb950)](https://nodejs.org/zh-cn/download)
[![License](https://img.shields.io/badge/License-MIT-9a9fa8)](./LICENSE)

**XHS Account Monitor** 是一套面向个人使用的轻量级小红书账号静默监控与本地存档系统。项目基于 **Node.js v24 原生能力**（内置 `node:sqlite` 数据库与原生 TypeScript 运行，核心仅 3 个依赖包，无需装数据库），配套 **Linear 极简风格 Web 控制台**，同时支持 **Windows 本地双击即用** 与 **Linux 云服务器 24 小时挂机**（macOS 暂未实机验证）。

---

## 核心亮点

### 1. 空白小号免关注 · 悄无声息静默监控
- 只需准备一个**空白小号（小白号）**扫码登录，独立会话保存在本地 `storage/browser-profile/`，与日常大号完全隔离。
- **全程无需关注目标账号**，也绝不执行点赞、收藏、评论、私信等任何写入操作——纯只读静默巡检，不留访问与互动痕迹。

### 2. 原图原文永久留档 · 删帖改文无所遁形
- **首次运行全量备份**：自动存档目标现有全部笔记、高清原图、历史头像、正文及全部评论与子回复，并利用次日 0 点小红书显示「昨天 HH:mm」的窗口永久锁定精确发布时间（破解 2 天后页面不再显示具体时分的痛点）。
- **全方位变动对比**：对方一旦删帖、删评或编辑正文，本地仍完整保留原图与改文前后红绿 Diff 对照，并自动推算大概删除时间区间与存活时长；账号的 **IP 属地、头像、名字、性别、个性签名** 变更同样自动留痕。

### 3. 拟人分层巡检 + 夜间模式，更低风控
- **四态分层节奏**：平时只刷主页 1 页监测全盘变动，发现动静才深入详情并自动切入高频追踪（高频检查篇数自动跟随现存笔记一半），定期全量兜底，并缓存已查过的评论者小红书号避免重复访问对方主页。
- **夜间模式（00:00–07:00）**：凌晨自动降频为每小时仅查主页，有变动立刻升级全量检查并触发高频；支持独立关闭夜间消息推送，安心睡觉且数据零遗漏。

### 4. 每日汇总小日历 + 持久化复盘分析
- **每日汇总（侧滑小日历弹窗 · 随检查实时更新）**：每次检查主页或笔记完成后自动更新。点击顶部 **「每日汇总」** 打开极简小日历（每日直标 **「有 / 无」**），选中任意日期即展示账号头像、名字、性别、签名、IP、关注/粉丝/总赞藏快照——有变化时直接以 **「旧 → 新」** 箭头标注并附带大概变化时间区间，无动静时默认展示当前数据；点击 **24 小时活动分布图** 任意柱子即可在下方精准筛选该小时区间的动态。
- **复盘分析（自动提取并持久化存档）**：零额外抓取消耗，自动从本地备份与变动记录提取并持久化存档近 7 天 / 近 30 天 / 全部周期的**评论区互动常客榜、IP 城市足迹与高频互动作品**（同步时一并跨端合并）。

### 5. 本地双击即用 + 云端 24h 挂机 + 一键双向同步
- **本地与云端双模无缝切换**：Windows 下双击脚本零密码直达控制台；云服务器部署自动启用公网密码锁、无头浏览器、网页实时扫码与本地 Cookie 一键导入，关机也能 24 小时持续监控。
- **本地 ⇄ 云端一键无损合并 + 云端在线防风控待机**：内置增量同步引擎，在设置页点一下 **「双向合并」** 即可把本地历史图文与云端最新记录无损整合为完整并集（图片与报告仅增量补齐，绝不覆盖登录态与密码）；本地端检测到云端服务器在线运行时会自动显示在线提示框、停止本地一切自动化倒计时与全量检查，并在手动触发检查前弹窗提醒，避免两端同号同时运行触发风控。

### 6. 多账号独立隔离 + Bark / QQ 邮箱双通道提醒
- 支持随时切换监控目标，全库按账号严格分账存储、互不串台，切回旧账号无损续接。
- 内置 **Bark（iOS 即时推送）** 与 **QQ 邮箱（原生 SMTPS，零第三方依赖）** 双通道提醒，可同时开启或单独使用。

---

## 界面预览

### 概览与实时倒计时（常态监控 / 删帖自动切入高频追踪）

![概览页 - 正常监控与独立倒计时](docs/images/overview1.png)

![概览页 - 删帖触发高频监控与已删标记](docs/images/overview3.png)

### 变动记录与本地备份（删帖区间推算、编辑历史与原图永久留存）

![变动记录 - 删帖时间区间推算与原文原图留存](docs/images/comparisons3.png)

![本地备份 - 原帖删除后仍永久保留卡片与删除区间](docs/images/archive1.png)

![作品详情抽屉 - 已删提示、编辑前后对比与评论存档](docs/images/note-detail1.png)

### 系统设置（分层频率、夜间模式、云端同步与双通道推送）

![设置页 - 监控目标、分层间隔与双通道推送](docs/images/settings.png)

<details>
<summary>展开查看更多页面截图（动态流 / 新评与改文对比 / 本地备份常规态 / 资料记录 / 正常态详情）</summary>

#### 概览动态流
![概览页 - 动态事件明细流](docs/images/overview2.png)

#### 变动记录 · 新评论与改文 Diff 对照
![变动记录 - 新评论发布时间对比](docs/images/comparisons1.png)

![变动记录 - 评论配图与改文前后红绿 Diff 对照](docs/images/comparisons2.png)

#### 本地备份 · 全部作品与资料记录
![本地备份 - 全部作品网格视图](docs/images/archive.png)

![本地备份 - 名字、性别与个性签名资料记录](docs/images/archive-profile.png)

#### 作品详情抽屉（正常态）
![作品详情抽屉 - 正常态详情、编辑历史与评论区存档](docs/images/note-detail.png)

</details>

---

## 快速开始（Windows 本地一步到位）

> **环境要求**：**Windows 10 / 11** · **Node.js `v24+`**（必须 v24 及以上）· 本机已安装 **Google Chrome** 或 Windows 自带 **Microsoft Edge**（自动复用本机浏览器，无需额外下载浏览器内核）。

### 第 1 步：安装 Node.js v24 LTS

1. 打开 Node.js 官方下载页：https://nodejs.org/zh-cn/download
2. 参照下图红框操作：右上角版本选择 **`v24.x (LTS)`**，点击下方 **`Windows 安装程序(.msi)`** 下载并一路点击 **Next** 完成安装。

![Node.js v24 LTS 下载指引](docs/images/node.js.png)

3. 按 `Win + R` 输入 `cmd` 回车，运行以下命令确认看到 `v24.x.x` 即就绪：
   ```bash
   node -v
   ```

### 第 2 步：下载项目并安装依赖

1. 点击本仓库右上角绿色 **`Code`** → **`Download ZIP`** 解压到任意目录（例如 `D:\xhs-account-monitor`），或执行 `git clone`。
2. 打开项目根目录，在文件资源管理器顶部**地址栏**直接输入 `cmd` 回车，运行依赖安装：
   ```bash
   npm install
   ```
   > **国内网络加速**：若上面安装较慢，使用国内镜像源几十秒即可完成：
   > ```bash
   > npm install --registry=https://registry.npmmirror.com
   > ```
   > *注：项目直接复用本机 Chrome / Edge，**不需要**执行 `npx playwright install`。*

### 第 3 步：用空白小号扫码登录小红书

1. 双击根目录下的 **`扫码登录小红书.bat`**（或在命令行运行 `npm run login`）。
2. 在弹出的浏览器窗口中用你的**空白小号**扫码登录（**无需关注目标账号**）。
3. 提示登录成功后关闭浏览器窗口即可，登录态会自动独立保存在 `storage/browser-profile/`。

### 第 4 步：启动监控并配置目标与提醒

1. 双击根目录下的 **`启动监控系统.bat`**（或运行 `npm start`），保持黑色运行窗口开启，浏览器会自动打开控制台 **`http://localhost:3000`**。
2. 点击左侧 **「设置」** 按需填写：
   - **主页链接（必填）**：在网页版小红书打开目标主页，复制浏览器地址栏完整链接粘贴。
   - **Bark 推送（选填，iOS 推荐）**：粘贴 Bark「服务器」页测试链接或 22 位 Key，点 **「测试推送」** 验证。
   - **QQ 邮箱通知（选填，全平台通用）**：填 QQ 号或 QQ 邮箱 + 16 位 SMTP 授权码（在 QQ 邮箱网页版「设置 → 账户」开启 `POP3/SMTP` 获取，非 QQ 密码），点 **「测试邮件」** 验证。
3. 点击右下角 **「保存设置」**，系统将立即自动完成首次全量建档并进入静默监控。

<details>
<summary>本地部署常见问题排查（点击展开）</summary>

- **输入 `node -v` 提示“不是内部或外部命令”**：安装完 Node.js 后需要**重新打开**一个新的 `cmd` 窗口；若仍无效，重跑 `.msi` 安装包并确认勾选 `Add to PATH`。
- **提示端口 `3000` 被占用**：说明监控系统已在后台运行，直接访问 `http://localhost:3000` 即可。
- **提示找不到 Chrome**：进入设置页最下方的 **「Chrome 路径」**，手动填入本机 `chrome.exe` 或 `msedge.exe` 路径并保存。

</details>

---

## 云端 24 小时挂机与双向同步

希望电脑关机后继续 24 小时监控时，可将同一套代码部署到 **Ubuntu 24.04 / Debian Linux 云服务器**（推荐 2 核 2G 及以上，与已有服务安全共存）：

1. **放行端口**：在云服务器控制台防火墙放行 `TCP 3000`。
2. **一键部署**：登录服务器拉取代码后执行一键脚本（自动隔离准备 Node 24、无头 Chromium、生成公网访问密码并注册 `systemd` 后台守护）：
   ```bash
   git clone https://github.com/xiaoqi0619/xhs-account-monitor.git ~/xhs-account-monitor
   cd ~/xhs-account-monitor
   bash deploy/install-ubuntu.sh
   ```
   > 也支持 **Docker Compose**：复制 `.env.example` 为 `.env` 填好密码后执行 `docker compose up -d --build`。
3. **云端登录与数据合并**：浏览器访问 `http://<服务器公网IP>:3000` 输密码进入控制台，可直接 **「网页扫码」** 或从本地 **「导出 Cookie」** 一键导入；在本地设置页填入云端地址与密码点击 **「双向合并」**，即可把本地历史图文无损整合到云端。

> 防火墙配置、国内机房 Git 加速拉取、Cookie 同步与日常运维命令请查看完整指南：**[docs/CLOUD_DEPLOY.md](docs/CLOUD_DEPLOY.md)**。

---

## 项目结构与常用命令

```text
xhs-account-monitor/
├── config/                 # 配置模板（config.local.json 私有配置已被 .gitignore 忽略）
├── deploy/                 # Ubuntu 24.04 一键部署脚本 (install-ubuntu.sh)
├── docs/                   # 架构说明 (ARCHITECTURE.md)、云端指南 (CLOUD_DEPLOY.md) 与效果图
├── scripts/                # 扫码登录、手动复盘与 12 场景全链路自动化自检 (self-test.ts)
├── src/
│   ├── collector/          # Playwright 采集器（API 拦截 + SSR + DOM + 网页扫码/Cookie 同步）
│   ├── engine/             # 对比引擎、四态分层调度（含夜间模式）、每日汇总与持久化复盘分析
│   ├── notify/             # Bark 与原生 QQ 邮箱 SMTPS 双通道通知分发
│   ├── storage/            # node:sqlite 16 表隔离持久化、图文归档与本地⇄云端无损合并同步
│   ├── web/                # Hono Web API、可选公网密码锁与 Linear 风格控制台
│   └── main.ts             # 本地/云端自适应主入口
├── storage/                # 运行时数据目录（数据库、高清原图、日志、日报与登录态，均已忽略）
├── Dockerfile              # Linux 容器镜像
├── docker-compose.yml      # Docker Compose 编排配置
├── 启动监控系统.bat         # Windows 双击一键启动
└── 扫码登录小红书.bat       # Windows 双击一键扫码登录
```

| 命令 | 说明 |
| :--- | :--- |
| `npm start` | 启动监控调度器与 Web 控制台（`http://localhost:3000`） |
| `npm run login` | 弹出独立浏览器窗口扫码登录小红书小号 |
| `npm run reconcile` | 手动触发昨日内容的精确时间核对与每日复盘 |
| `npm test` | 运行离线全链路自动化自检（12 大核心场景） |
| `npm run typecheck` | 运行 TypeScript 严格类型检查 |

> 想了解四态调度细节、次日 0 点时间锁定原理、删除时间推算公式与 16 表合并同步机制，请参阅 **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**。

---

## 开源安全与问题反馈

- **隐私严格隔离**：`.gitignore` 已自动排除 `config/config.local.json`、`.env`、`node_modules/` 以及 `storage/` 下的全部真实数据库、原图、日志、日报与浏览器登录态；二次开发或上传仓库前请确认这些文件未被纳入提交。
- **合规使用**：本项目仅供个人学习与研究使用，请保持合理的监控频率并遵守目标平台服务条款。
- **问题反馈与建议**：如果你在使用过程中遇到任何 Bug、页面适配问题或有新的功能想法，欢迎在 GitHub **Issues** 中积极留言反馈（附上报错截图或复现步骤更佳），看到后会尽快排查修复！

## License

[MIT](./LICENSE)
