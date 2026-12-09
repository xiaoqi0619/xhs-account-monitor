#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# 小红书监控系统 · Ubuntu 24.04 LTS 一键云端部署脚本（systemd 托管）
# 特点：
# 1. 不改动系统已有 Node 版本（如 OpenClaw 等服务依赖的 Node），自动隔离安装 Node 24
# 2. 避开 Ubuntu 24.04 Snap Chromium 权限坑，使用国内镜像安装 Playwright 原生 Chromium
# 3. 自动检查端口冲突、生成 .env 公网访问密码，并配置 MemoryMax=1536M 保护 4G 服务器
# ==============================================================================

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
SERVICE_NAME="xhs-monitor"
ISOLATED_NODE_DIR="/opt/xhs-monitor-node"
BROWSERS_DIR="${APP_DIR}/.playwright-browsers"
RUN_USER="${SUDO_USER:-$(id -un)}"
RUN_GROUP="$(id -gn "${RUN_USER}")"

log() { echo -e "\033[1;34m[xhs-monitor]\033[0m $*"; }
ok()  { echo -e "\033[1;32m[OK]\033[0m $*"; }
warn(){ echo -e "\033[1;33m[WARN]\033[0m $*"; }
err() { echo -e "\033[1;31m[ERROR]\033[0m $*" >&2; }

if [[ "$(uname -s)" != "Linux" ]]; then
  err "本脚本仅适用于 Linux (Ubuntu/Debian) 云服务器。"
  exit 1
fi

if [[ "${EUID}" -eq 0 ]]; then
  SUDO=""
else
  if ! command -v sudo >/dev/null 2>&1; then
    err "未检测到 sudo，请使用 root 或具备 sudo 权限的账号运行。"
    exit 1
  fi
  SUDO="sudo"
fi

log "项目目录: ${APP_DIR}"
log "运行用户: ${RUN_USER}"

# 1. 确保基础工具与中文字体/时区
log "检查基础依赖、时区与中文字体..."
${SUDO} apt-get update -qq
${SUDO} apt-get install -y -qq curl ca-certificates xz-utils tzdata fonts-noto-cjk >/dev/null
if [[ "$(cat /etc/timezone 2>/dev/null || true)" != "Asia/Shanghai" ]]; then
  ${SUDO} timedatectl set-timezone Asia/Shanghai 2>/dev/null || true
fi

# 2. 准备 Node.js v24+（若系统 Node < 24，隔离安装至 /opt/xhs-monitor-node，不影响其他服务）
find_node24() {
  if [[ -x "${ISOLATED_NODE_DIR}/bin/node" ]]; then
    local v
    v="$("${ISOLATED_NODE_DIR}/bin/node" -p "Number(process.versions.node.split('.')[0])" 2>/dev/null || echo 0)"
    if [[ "${v}" -ge 24 ]]; then
      echo "${ISOLATED_NODE_DIR}/bin/node"
      return 0
    fi
  fi
  if command -v node >/dev/null 2>&1; then
    local v
    v="$(node -p "Number(process.versions.node.split('.')[0])" 2>/dev/null || echo 0)"
    if [[ "${v}" -ge 24 ]]; then
      command -v node
      return 0
    fi
  fi
  return 1
}

NODE_BIN=""
if NODE_BIN="$(find_node24)"; then
  ok "已检测到 Node.js >= 24: ${NODE_BIN} ($("${NODE_BIN}" -v))"
else
  ARCH_RAW="$(uname -m)"
  case "${ARCH_RAW}" in
    x86_64)  NODE_ARCH="x64" ;;
    aarch64) NODE_ARCH="arm64" ;;
    *)
      err "暂不支持的 CPU 架构: ${ARCH_RAW}"
      exit 1
      ;;
  esac

  log "系统未安装 Node.js 24+，正在隔离安装最新 Node v24 LTS 到 ${ISOLATED_NODE_DIR}（不会覆盖系统已有 Node）..."
  MIRROR_BASE="https://npmmirror.com/mirrors/node/latest-v24.x"
  TAR_NAME="$(curl -fsSL "${MIRROR_BASE}/SHASUMS256.txt" | grep -oE "node-v24\.[0-9]+\.[0-9]+-linux-${NODE_ARCH}\.tar\.xz" | head -n 1 || true)"
  if [[ -z "${TAR_NAME}" ]]; then
    MIRROR_BASE="https://nodejs.org/dist/latest-v24.x"
    TAR_NAME="$(curl -fsSL "${MIRROR_BASE}/SHASUMS256.txt" | grep -oE "node-v24\.[0-9]+\.[0-9]+-linux-${NODE_ARCH}\.tar\.xz" | head -n 1 || true)"
  fi
  if [[ -z "${TAR_NAME}" ]]; then
    err "无法获取 Node.js v24 下载地址，请检查服务器网络。"
    exit 1
  fi

  TMP_TAR="/tmp/${TAR_NAME}"
  curl -fL --progress-bar "${MIRROR_BASE}/${TAR_NAME}" -o "${TMP_TAR}"
  ${SUDO} rm -rf "${ISOLATED_NODE_DIR}"
  ${SUDO} mkdir -p "${ISOLATED_NODE_DIR}"
  ${SUDO} tar -xJf "${TMP_TAR}" -C "${ISOLATED_NODE_DIR}" --strip-components=1
  rm -f "${TMP_TAR}"
  NODE_BIN="${ISOLATED_NODE_DIR}/bin/node"
  ok "独立 Node.js 安装完成: ${NODE_BIN} ($("${NODE_BIN}" -v))"
fi

NODE_DIR="$(dirname "${NODE_BIN}")"
NPM_BIN="${NODE_DIR}/npm"

# 3. 安装项目依赖（优先国内源）
log "正在安装项目依赖 (npmmirror 国内镜像)..."
cd "${APP_DIR}"
PATH="${NODE_DIR}:${PATH}" "${NPM_BIN}" install --omit=dev --registry=https://registry.npmmirror.com

# 4. 安装无头浏览器（避开 Ubuntu 24.04 Snap Chromium 限制，优先探测原生 Chrome，否则安装 Playwright Chromium）
CHROME_PATH=""
USE_PLAYWRIGHT_BROWSERS=""
for cand in /usr/bin/google-chrome-stable /usr/bin/google-chrome /usr/bin/chromium; do
  if [[ -x "${cand}" ]] && ! head -c 200 "${cand}" 2>/dev/null | grep -qi "snap"; then
    CHROME_PATH="${cand}"
    break
  fi
done

if [[ -n "${CHROME_PATH}" ]]; then
  ok "已检测到原生 Chrome/Chromium: ${CHROME_PATH}"
else
  log "正在通过国内镜像下载 Playwright 匹配版 Chromium 至 ${BROWSERS_DIR}..."
  mkdir -p "${BROWSERS_DIR}"
  PLAYWRIGHT_BROWSERS_PATH="${BROWSERS_DIR}" \
  PLAYWRIGHT_DOWNLOAD_HOST="https://npmmirror.com/mirrors/playwright" \
    "${NODE_BIN}" "${APP_DIR}/node_modules/playwright-core/cli.js" install chromium

  log "正在安装 Chromium 所需系统运行库..."
  ${SUDO} env PATH="${NODE_DIR}:${PATH}" PLAYWRIGHT_BROWSERS_PATH="${BROWSERS_DIR}" \
    "${NODE_BIN}" "${APP_DIR}/node_modules/playwright-core/cli.js" install-deps chromium >/dev/null
  USE_PLAYWRIGHT_BROWSERS="${BROWSERS_DIR}"
  ok "Playwright Chromium 安装完成。"
fi

# 5. 生成或读取 .env 配置
ENV_FILE="${APP_DIR}/.env"
if [[ -f "${ENV_FILE}" ]]; then
  ok "检测到已有 ${ENV_FILE}，保留现有配置。"
  PORT="$(grep -E '^PORT=' "${ENV_FILE}" | tail -n 1 | cut -d= -f2- | tr -d '[:space:]' || echo 3000)"
  WEB_PASSWORD="$(grep -E '^WEB_PASSWORD=' "${ENV_FILE}" | tail -n 1 | cut -d= -f2- || true)"
  PUBLIC_URL="$(grep -E '^PUBLIC_URL=' "${ENV_FILE}" | tail -n 1 | cut -d= -f2- || true)"
  if [[ -n "${USE_PLAYWRIGHT_BROWSERS}" ]] && ! grep -q '^PLAYWRIGHT_BROWSERS_PATH=' "${ENV_FILE}"; then
    echo "PLAYWRIGHT_BROWSERS_PATH=${USE_PLAYWRIGHT_BROWSERS}" >> "${ENV_FILE}"
  fi
else
  DEFAULT_PORT="3000"
  if ss -tln 2>/dev/null | grep -qE ":3000[[:space:]]"; then
    warn "检测到 3000 端口已被其他服务占用，默认改用 3001 端口。"
    DEFAULT_PORT="3001"
  fi

  DETECTED_IP="$(curl -fsSL --max-time 3 https://ifconfig.me 2>/dev/null || curl -fsSL --max-time 3 https://api.ip.sb/ip 2>/dev/null || true)"
  DETECTED_IP="$(echo "${DETECTED_IP}" | tr -d '[:space:]')"

  if [[ -t 0 ]]; then
    read -r -p "请输入控制台端口 [默认 ${DEFAULT_PORT}]: " INPUT_PORT
    PORT="${INPUT_PORT:-${DEFAULT_PORT}}"
    read -r -p "请设置控制台公网访问密码 [留空自动随机生成 12 位密码]: " INPUT_PASS
    WEB_PASSWORD="${INPUT_PASS:-}"
  else
    PORT="${PORT:-${DEFAULT_PORT}}"
    WEB_PASSWORD="${WEB_PASSWORD:-}"
  fi

  if [[ -z "${WEB_PASSWORD}" ]]; then
    WEB_PASSWORD="$(head -c 24 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 12)"
    ok "已自动生成控制台访问密码（请妥善保存）: ${WEB_PASSWORD}"
  fi

  if [[ -n "${DETECTED_IP}" ]]; then
    PUBLIC_URL="http://${DETECTED_IP}:${PORT}"
  else
    PUBLIC_URL=""
  fi

  cat > "${ENV_FILE}" <<EOF
HOST=0.0.0.0
PORT=${PORT}
WEB_PASSWORD=${WEB_PASSWORD}
PUBLIC_URL=${PUBLIC_URL}
TZ=Asia/Shanghai
XHS_CLOUD_MODE=1
CHROME_EXECUTABLE_PATH=${CHROME_PATH}
PLAYWRIGHT_BROWSERS_PATH=${USE_PLAYWRIGHT_BROWSERS}
EOF
  chmod 600 "${ENV_FILE}"
  ok "已生成私有环境配置 ${ENV_FILE} (权限 600)"
fi

# 修正目录归属，确保非 root 用户运行正常
${SUDO} chown -R "${RUN_USER}:${RUN_GROUP}" "${APP_DIR}/config" "${APP_DIR}/storage" "${ENV_FILE}"
if [[ -d "${BROWSERS_DIR}" ]]; then
  ${SUDO} chown -R "${RUN_USER}:${RUN_GROUP}" "${BROWSERS_DIR}"
fi

# 6. 配置并启动 systemd 守护服务
SERVICE_FILE="/etc/systemd/system/${SERVICE_NAME}.service"
log "正在注册 systemd 服务 ${SERVICE_FILE}..."
${SUDO} tee "${SERVICE_FILE}" >/dev/null <<EOF
[Unit]
Description=XHS Account Monitor Service
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=${RUN_USER}
Group=${RUN_GROUP}
WorkingDirectory=${APP_DIR}
Environment=PATH=${NODE_DIR}:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
Environment=TZ=Asia/Shanghai
EnvironmentFile=${ENV_FILE}
ExecStart=${NODE_BIN} ${APP_DIR}/src/main.ts --no-open
Restart=always
RestartSec=10
KillMode=control-group
MemoryMax=1536M
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target
EOF

${SUDO} systemctl daemon-reload
${SUDO} systemctl enable "${SERVICE_NAME}" >/dev/null
${SUDO} systemctl restart "${SERVICE_NAME}"

# 7. 探活校验
log "等待服务启动并进行健康检查..."
HEALTHY=0
for _ in $(seq 1 15); do
  if curl -fsS "http://127.0.0.1:${PORT}/api/health" >/dev/null 2>&1; then
    HEALTHY=1
    break
  fi
  sleep 1
done

echo ""
echo "=================================================================="
if [[ "${HEALTHY}" -eq 1 ]]; then
  ok "小红书监控系统部署成功并已 24 小时后台运行！"
else
  warn "服务已启动但 15 秒内未响应健康检查，请执行下方日志命令排查："
  echo "  sudo journalctl -u ${SERVICE_NAME} -n 50 --no-pager"
fi
echo "------------------------------------------------------------------"
echo "  控制台地址 : ${PUBLIC_URL:-http://你的服务器公网IP:${PORT}}"
echo "  访问密码   : ${WEB_PASSWORD:-(已在 .env 中配置)}"
echo "  配置文件   : ${ENV_FILE}"
echo "------------------------------------------------------------------"
echo "  【重要】请确认在云服务器控制台「防火墙」中已放行 TCP 端口: ${PORT}"
echo "  【运维命令】"
echo "    查看状态: sudo systemctl status ${SERVICE_NAME}"
echo "    查看日志: sudo journalctl -u ${SERVICE_NAME} -f"
echo "    重启服务: sudo systemctl restart ${SERVICE_NAME}"
echo "    停止服务: sudo systemctl stop ${SERVICE_NAME}"
echo "=================================================================="
