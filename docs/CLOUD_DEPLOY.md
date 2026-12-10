# 云端服务器部署指南（24 小时后台挂机）

本系统同时保留 **Windows 本地双击运行** 与 **Linux 云服务器 24 小时挂机** 两种运行模式，共用同一套代码：
- **本地 Windows**：不配置 `.env`，双击 `启动监控系统.bat` 依然零密码直达 `http://localhost:3000` 并弹出本机 Chrome。
- **云端 Linux**：自动启用无头模式（Headless）、控制台访问密码保护（`WEB_PASSWORD`）、网页实时扫码与 Cookie 导出/导入同步、以及公网推送直达链接（`PUBLIC_URL`）。

---

## 服务器配置建议

- **最低配置**：`2 核 2G` 以上（推荐 `2 核 4G`，例如腾讯云轻量应用服务器 Ubuntu 24.04 LTS）
- **磁盘空间**：建议剩余 `>= 5GB`（用于依赖、无头 Chromium 及长期备份的图片库）
- **多服务共存**：一键安装脚本会将 Node.js 24 隔离安装至 `/opt/xhs-monitor-node`，**不会覆盖系统已有 Node 版本**，且 `systemd` 服务默认配置 `MemoryMax=1536M` 与 `KillMode=control-group`，可与 OpenClaw 或其他面板安全共存。

---

## 方案一（推荐）：Ubuntu 24.04 一键脚本部署

适合 **腾讯云轻量应用服务器 / 阿里云 / 任意 Ubuntu 22.04 & 24.04 云主机**。

### 第 1 步：放行云服务器防火墙端口

1. 登录你的云服务器控制台（例如腾讯云轻量应用服务器 → 进入实例详情 → 点击左侧 **「防火墙」**）。
2. 点击 **「添加规则」**：
   - 应用类型：`自定义`
   - 协议：`TCP`
   - 端口：`3000`（如端口已被其他服务占用，可改用 `3001`）
   - 策略：`允许`
   - 备注：`小红书监控系统`

### 第 2 步：登录服务器并拉取代码

点击云控制台右上角的 **「登录」**（Web 终端 / OrcaTerm），或用本地终端 `ssh ubuntu@<你的服务器公网IP>` 登录后执行：

```bash
git clone https://github.com/xiaoqi0619/xhs-account-monitor.git ~/xhs-account-monitor
cd ~/xhs-account-monitor
```

> **国内机房直连 GitHub 超时或报 `GnuTLS recv error (-110)` 时**，改用国内加速镜像秒下：
> ```bash
> git clone --depth=1 https://ghfast.top/https://github.com/xiaoqi0619/xhs-account-monitor.git ~/xhs-account-monitor
> cd ~/xhs-account-monitor
> ```
> 若为私有仓库，也可使用 SFTP 工具（如 FinalShell / WinSCP）直接上传项目目录到 `~/xhs-account-monitor`（无需上传 `node_modules/`）。

### 第 3 步：运行一键部署脚本

```bash
bash deploy/install-ubuntu.sh
```

脚本会自动完成以下全部工作（全程约 2–4 分钟）：
1. 安装中文字体与 `Asia/Shanghai` 时区；
2. 检测系统 Node 版本，若不足 `v24`，自动通过国内镜像隔离安装 Node 24 到 `/opt/xhs-monitor-node`；
3. 通过国内镜像安装项目依赖及适配的原生 Playwright Chromium（避开 Ubuntu 24.04 Snap Chromium 权限限制）；
4. 检查 `3000` 端口是否被占用，引导设置端口与 **控制台公网访问密码 (`WEB_PASSWORD`)**（留空则自动生成 12 位随机密码并写入 `.env`）；
5. 注册并启动 `systemd` 后台服务（开机自启 + 异常自动拉起 + 内存上限 1.5GB）。

部署完成后，终端会打印你的访问地址与随机密码，浏览器打开 `http://<你的服务器公网IP>:3000` 输入密码即可进入 Linear 控制台！

---

## 方案二：Docker Compose 通用部署

适合已安装 Docker 的任意 Linux 服务器：

```bash
# 1. 拉取代码并进入目录
git clone https://github.com/xiaoqi0619/xhs-account-monitor.git ~/xhs-account-monitor
cd ~/xhs-account-monitor

# 2. 创建私有环境变量文件
cp .env.example .env
nano .env
```

在 `.env` 中重点修改以下三项（其余保持默认即可）：

```env
PORT=3000
WEB_PASSWORD=请设置一个强密码
PUBLIC_URL=http://<你的服务器公网IP>:3000
```

保存后构建并后台启动：

```bash
docker compose up -d --build
```

查看运行日志与健康状态：

```bash
docker compose ps
docker compose logs -f
```

> 海外服务器构建时，可将 `docker-compose.yml` 中的 `APT_MIRROR: mirrors.aliyun.com` 改为空字符串 `""`。

---

## 云端小红书登录（双方式，无需桌面）

登录控制台后，支持两种方式为云服务器注入小红书空白号（小号）登录态：

### 方式 A：控制台直接「网页扫码」
1. 点击左下角 **「扫码登录」**（或在「设置 → 登录态同步」点击 **「网页扫码」**）。
2. 后台无头浏览器会自动抓取小红书实时登录二维码并显示在弹窗中。
3. 使用手机小红书（空白小号）扫描二维码并在手机确认即可自动保存登录态。

### 方式 B：从本地 Windows 导出 Cookie 一键导入（最稳、最抗云端风控）
如果云服务器机房 IP 首次扫码触发平台滑块验证，推荐直接使用本地导出同步：
1. 在你**本地 Windows 电脑**启动本地控制台（`http://localhost:3000`），确认本地已完成过扫码登录。
2. 进入本地控制台 **「设置 → 通知与浏览器 → 登录态同步」**，点击 **「导出 Cookie」**（会自动下载 JSON 文件并复制到剪贴板）。
3. 打开**云端控制台**，进入 **「设置 → 登录态同步」**，点击 **「导入 Cookie」**，粘贴刚才复制的 JSON 内容并点击 **「导入并验证」**。
4. 看到提示登录态验证成功，即可在设置页填写目标主页链接并保存，立即开始 24 小时云端监控！

---

## 云端远程浏览器（复用小号浏览 / 评论 / 发帖 + 实时观看检查）

云端部署模式下，控制台左下角会自动显示 **「云端浏览器」** 入口（本地 Windows 桌面端自动隐藏），无需额外安装 VNC 或桌面软件：

- **空闲期自由操作**：直接复用云端已登录的监控小号持久化登录态，支持网页点击、滚轮下滑、中文输入发评论；快捷按钮支持直达 **「首页」** 与 **「发帖」**（直达小红书创作者图文发布页），进入图文发布页后自动解锁 **「上传图片」**（单次最多 18 张、单张 ≤ 20MB、总计 ≤ 100MB，纯内存转发不在云端留存，对外显示云服务器所在地 IP）。
- **提前 30 秒倒计时预警**：弹窗顶部常驻显示下次监控倒计时，并配有 **「检查全部笔记」** 与 **「立即检查」** 快捷入口；倒计时剩余 30 秒时自动变橙色提醒尽快发送未提交内容。
- **到点暂停操作 + 实时观看检查**：倒计时归零（或手动触发检查）瞬间立即锁定全部操作、平滑交还浏览器给检查任务（零抢锁），并在窗口中每秒推送实时检查画面；本轮检查结束后弹窗选择 **「回到首页」** 或 **「留在本页」** 继续浏览。

---

## 本地 ⇄ 云端一键无损合并同步（整合历史图文）

如果你之前已经在本地 Windows 跑了一段时间，想把本地历史笔记/已删帖原图和云端最新监控内容**整合到一起**（两边最终都保留完整并集），无需手动拷贝文件，直接在控制台一键合并即可：

1. **先确保云端代码已更新到最新版本**（若之前已部署，在云服务器执行）：
   ```bash
   cd ~/xhs-account-monitor && git pull && sudo systemctl restart xhs-monitor
   ```
2. 在**本地 Windows 控制台**进入 **「设置 → 云端数据同步」**：
   - **云端地址**：填 `http://<你的服务器公网IP>:3000`
   - **云端密码**：填云端 `.env` 中设置的 `WEB_PASSWORD`
3. 点击 **「双向合并」**（也可按需单独点 **「本地 → 云端」** 或 **「云端 → 本地」**）：
   - **设置配置自动同步**：一并同步监控目标链接与备注、Bark / QQ 邮箱推送配置、各模式监控频率、夜间模式与每日复盘开关（空白方绝不覆盖已配置方），省去云端重复设置；
   - **数据库全表无损合并**：保留双方所有笔记（含已删帖快照与编辑历史）、评论、IP/头像/资料历史、变动对比与每日复盘，按业务主键严格去重，重复点击也不会产生重复记录；
   - **图片与报告增量传输**：自动比对 `storage/photos/` 与 `storage/reports/` 文件清单，只上传/下载缺失的文件；
   - **安全隔离**：绝不覆盖任何一方的 Chrome 路径、端口、公网地址、`.env` 密码或小红书登录态。

---

## 日常运维与升级命令

### systemd 部署常用命令

```bash
# 查看运行状态与内存占用
sudo systemctl status xhs-monitor

# 实时查看监控日志
sudo journalctl -u xhs-monitor -f

# 修改 .env（如改密码/端口）后重启生效
nano ~/xhs-account-monitor/.env
sudo systemctl restart xhs-monitor

# 拉取最新代码并升级
cd ~/xhs-account-monitor
git pull
sudo systemctl restart xhs-monitor
```

### Docker Compose 常用命令

```bash
cd ~/xhs-account-monitor
git pull
docker compose up -d --build
docker compose logs -f --tail=100
```

### 安全提醒

- **务必设置强密码 (`WEB_PASSWORD`)**：公网裸 IP 随时可能被扫描器探测，建议设置 10 位以上字母+数字密码；接口与静态备份图片均受 HttpOnly 登录态保护，且自带每 IP 10 分钟内错 10 次自动锁定。
- **云端在线防风控自动待机**：本地填写好云端地址后，只要检测到云端服务器正在线运行，打开本地控制台将自动顶部小框提示 **「云端服务器在线运行中」**，自动跳过首次/全量笔记检查并停止本地一切自动化倒计时；若在本地手动点「检查全部笔记」或「立即检查」，会自动弹出防风控二次确认窗，防止两地同时访问小红书触发风控；想整合云端最新图文回本地时直接点「双向合并」或「云端 → 本地」即可。
- **切勿提交 `.env`**：`.env` 已被 `.gitignore` 忽略，包含你的公网密码与部署信息，请仅保存在服务器本地。
