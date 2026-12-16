/**
 * @module web/ui
 * 零前端构建依赖的单文件 Web 控制台视图生成器（renderDashboardHtml）：
 * 输出 Linear 风格深/浅双色主题控制台页面，集成概览倒计时、变动记录、复盘分析、本地备份、
 * 设置面板、每日汇总小日历抽屉、云端扫码与云端远程浏览器交互界面。
 */

/**
 * 渲染完整 Web 控制台 HTML 文档（含内联 CSS 样式与原生前端脚本）。
 */
export function renderDashboardHtml(): string {
  return `<!DOCTYPE html>
<html lang="zh-CN" data-theme="dark">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>XHS Monitor</title>
  <style>
    :root,
    [data-theme="dark"] {
      --bg-canvas: #08090a;
      --bg-sidebar: #0d0e11;
      --bg-surface: #111216;
      --bg-elevated: #17191f;
      --bg-hover: rgba(255, 255, 255, 0.045);
      --bg-active: rgba(255, 255, 255, 0.075);
      --bg-subtle: rgba(255, 255, 255, 0.03);
      --border: rgba(255, 255, 255, 0.08);
      --border-strong: rgba(255, 255, 255, 0.14);
      --text-primary: #f7f8f8;
      --text-secondary: #9a9fa8;
      --text-muted: #62666f;
      --accent: #5e6ad2;
      --accent-hover: #6f7bf0;
      --accent-soft: rgba(94, 106, 210, 0.16);
      --accent-border: rgba(94, 106, 210, 0.4);
      --ok: #3fb950;
      --ok-soft: rgba(63, 185, 80, 0.14);
      --warn: #e5a93c;
      --warn-soft: rgba(229, 169, 60, 0.14);
      --danger: #e5484d;
      --danger-soft: rgba(229, 72, 77, 0.14);
      --glass: rgba(8, 9, 10, 0.78);
      --shadow-sm: 0 1px 2px rgba(0, 0, 0, 0.45);
      --shadow-lg: 0 20px 60px rgba(0, 0, 0, 0.65), 0 0 0 1px rgba(255, 255, 255, 0.08);
      --specular: inset 0 1px 0 rgba(255, 255, 255, 0.045);
      --diff-del-bg: rgba(229, 72, 77, 0.09);
      --diff-add-bg: rgba(63, 185, 80, 0.09);
      color-scheme: dark;
    }

    [data-theme="light"] {
      --bg-canvas: #fafafa;
      --bg-sidebar: #f4f5f7;
      --bg-surface: #ffffff;
      --bg-elevated: #ffffff;
      --bg-hover: rgba(15, 23, 42, 0.04);
      --bg-active: rgba(15, 23, 42, 0.07);
      --bg-subtle: rgba(15, 23, 42, 0.025);
      --border: rgba(15, 23, 42, 0.09);
      --border-strong: rgba(15, 23, 42, 0.16);
      --text-primary: #111318;
      --text-secondary: #5c626e;
      --text-muted: #8b919d;
      --accent: #5e6ad2;
      --accent-hover: #4e5bc4;
      --accent-soft: rgba(94, 106, 210, 0.11);
      --accent-border: rgba(94, 106, 210, 0.32);
      --ok: #1f8a4c;
      --ok-soft: rgba(31, 138, 76, 0.11);
      --warn: #b87309;
      --warn-soft: rgba(184, 115, 9, 0.12);
      --danger: #d13438;
      --danger-soft: rgba(209, 52, 56, 0.11);
      --glass: rgba(250, 250, 250, 0.82);
      --shadow-sm: 0 1px 2px rgba(15, 23, 42, 0.05);
      --shadow-lg: 0 18px 50px rgba(15, 23, 42, 0.16), 0 0 0 1px rgba(15, 23, 42, 0.08);
      --specular: inset 0 1px 0 rgba(255, 255, 255, 0.7);
      --diff-del-bg: rgba(209, 52, 56, 0.07);
      --diff-add-bg: rgba(31, 138, 76, 0.07);
      color-scheme: light;
    }

    * { box-sizing: border-box; }

    html, body {
      margin: 0;
      padding: 0;
      height: 100%;
      background: var(--bg-canvas);
      color: var(--text-primary);
      font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
      font-size: 13px;
      line-height: 1.45;
      -webkit-font-smoothing: antialiased;
      text-rendering: optimizeLegibility;
    }

    .mono {
      font-family: ui-monospace, "SF Mono", "JetBrains Mono", Menlo, Consolas, monospace;
      font-variant-numeric: tabular-nums;
    }

    .num { font-variant-numeric: tabular-nums; }
    .hidden { display: none !important; }

    /* Focus Accessibility */
    :focus-visible {
      outline: 2px solid var(--accent);
      outline-offset: 2px;
    }

    /* Scrollbar */
    ::-webkit-scrollbar { width: 6px; height: 6px; }
    ::-webkit-scrollbar-track { background: transparent; }
    ::-webkit-scrollbar-thumb { background: var(--border-strong); border-radius: 99px; }

    /* App Shell */
    .shell {
      display: grid;
      grid-template-columns: 232px minmax(0, 1fr);
      min-height: 100vh;
    }

    /* Sidebar */
    .sidebar {
      position: sticky;
      top: 0;
      height: 100vh;
      background: var(--bg-sidebar);
      border-right: 1px solid var(--border);
      display: flex;
      flex-direction: column;
      padding: 12px 10px;
      gap: 10px;
      user-select: none;
    }

    .workspace-btn {
      display: flex;
      align-items: center;
      gap: 10px;
      width: 100%;
      padding: 8px;
      border-radius: 8px;
      border: 1px solid transparent;
      background: transparent;
      color: var(--text-primary);
      cursor: pointer;
      text-align: left;
      transition: background 0.14s, border-color 0.14s;
    }
    .workspace-btn:hover {
      background: var(--bg-hover);
      border-color: var(--border);
    }

    .ws-avatar-wrap {
      position: relative;
      width: 30px;
      height: 30px;
      flex-shrink: 0;
    }
    .ws-avatar {
      width: 30px;
      height: 30px;
      border-radius: 50%;
      object-fit: cover;
      background: var(--bg-elevated);
      border: 1px solid var(--border-strong);
      display: flex;
      align-items: center;
      justify-content: center;
      font-weight: 600;
      font-size: 12px;
      color: var(--text-secondary);
      overflow: hidden;
    }
    .ws-avatar img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .ws-status-dot {
      position: absolute;
      right: -1px;
      bottom: -1px;
      width: 9px;
      height: 9px;
      border-radius: 50%;
      border: 2px solid var(--bg-sidebar);
      background: var(--text-muted);
    }
    .ws-status-dot.ok { background: var(--ok); }
    .ws-status-dot.warn { background: var(--warn); }
    .ws-status-dot.danger { background: var(--danger); }
    .ws-status-dot.running { background: var(--accent); animation: pulseDot 1.3s infinite; }

    @keyframes pulseDot {
      0%, 100% { transform: scale(1); opacity: 1; }
      50% { transform: scale(1.25); opacity: 0.65; }
    }

    .ws-info { min-width: 0; flex: 1; }
    .ws-name {
      font-size: 13px;
      font-weight: 600;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      letter-spacing: -0.01em;
    }
    .ws-sub {
      font-size: 11px;
      color: var(--text-muted);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .nav-group {
      display: flex;
      flex-direction: column;
      gap: 2px;
      flex: 1;
    }

    .nav-item {
      display: flex;
      align-items: center;
      gap: 9px;
      width: 100%;
      padding: 7px 9px;
      border-radius: 7px;
      border: 1px solid transparent;
      background: transparent;
      color: var(--text-secondary);
      font-size: 13px;
      font-weight: 500;
      cursor: pointer;
      text-align: left;
      transition: background 0.12s, color 0.12s, border-color 0.12s;
    }
    .nav-item:hover {
      background: var(--bg-hover);
      color: var(--text-primary);
    }
    .nav-item.active {
      background: var(--bg-active);
      color: var(--text-primary);
      border-color: var(--border);
      box-shadow: var(--specular);
    }
    .nav-item svg {
      width: 15px;
      height: 15px;
      flex-shrink: 0;
      opacity: 0.78;
    }
    .nav-item.active svg { opacity: 1; color: var(--accent); }
    .nav-label { flex: 1; }
    .nav-count {
      font-size: 11px;
      padding: 1px 6px;
      border-radius: 99px;
      background: var(--bg-subtle);
      border: 1px solid var(--border);
      color: var(--text-secondary);
    }
    .nav-kbd {
      font-size: 10px;
      color: var(--text-muted);
      opacity: 0;
      transition: opacity 0.15s;
    }
    .nav-item:hover .nav-kbd { opacity: 0.9; }

    /* Sidebar Footer：状态栏与主题/退出图标齐平同行，下方「云端浏览器」「扫码登录」严格同宽居中对齐 */
    .sidebar-footer {
      border-top: 1px solid var(--border);
      padding-top: 10px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .footer-status-row {
      display: flex;
      align-items: center;
      gap: 6px;
      width: 100%;
    }

    .runtime-pill {
      display: flex;
      align-items: center;
      gap: 6px;
      flex: 1;
      min-width: 0;
      height: 28px;
      padding: 0 9px;
      border-radius: 6px;
      background: var(--bg-subtle);
      border: 1px solid var(--border);
      font-size: 11.5px;
      color: var(--text-secondary);
    }
    .runtime-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      flex-shrink: 0;
      background: var(--text-muted);
    }
    .runtime-dot.ok { background: var(--ok); }
    .runtime-dot.warn { background: var(--warn); }
    .runtime-dot.danger { background: var(--danger); }
    .runtime-dot.running { background: var(--accent); animation: pulseDot 1.2s infinite; }
    .runtime-meta {
      min-width: 0;
      flex: 1;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .footer-actions {
      display: flex;
      flex-direction: column;
      gap: 6px;
      width: 100%;
    }
    .footer-actions .btn {
      width: 100%;
    }

    /* Main Workspace */
    .workspace-main {
      display: flex;
      flex-direction: column;
      min-width: 0;
    }

    /* Sticky Topbar */
    .topbar {
      position: sticky;
      top: 0;
      z-index: 20;
      height: 52px;
      padding: 0 24px;
      background: var(--glass);
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
      border-bottom: 1px solid var(--border);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }

    .topbar-left {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
    }
    .page-title {
      font-size: 14px;
      font-weight: 600;
      letter-spacing: -0.01em;
      white-space: nowrap;
    }
    .topbar-actions {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-shrink: 0;
    }

    .progress-rail {
      height: 2px;
      width: 100%;
      background: transparent;
      overflow: hidden;
      position: sticky;
      top: 52px;
      z-index: 19;
    }
    .progress-rail.active::after {
      content: "";
      display: block;
      height: 100%;
      width: 35%;
      background: linear-gradient(90deg, transparent, var(--accent), transparent);
      animation: linearSlide 1.3s ease-in-out infinite;
    }
    @keyframes linearSlide {
      0% { transform: translateX(-100%); }
      100% { transform: translateX(380%); }
    }

    /* Buttons */
    button, .btn {
      font-family: inherit;
    }
    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      height: 28px;
      padding: 0 10px;
      border-radius: 6px;
      border: 1px solid var(--border);
      background: var(--bg-surface);
      color: var(--text-primary);
      font-size: 12.5px;
      font-weight: 500;
      cursor: pointer;
      white-space: nowrap;
      box-shadow: var(--specular);
      transition: background 0.12s, border-color 0.12s, opacity 0.12s, transform 0.08s;
    }
    .btn:hover:not(:disabled) {
      background: var(--bg-elevated);
      border-color: var(--border-strong);
    }
    .btn:active:not(:disabled) { transform: translateY(0.5px); }
    .btn:disabled { opacity: 0.48; cursor: not-allowed; }
    .btn svg { width: 13.5px; height: 13.5px; flex-shrink: 0; }

    .btn-primary {
      background: var(--accent);
      border-color: rgba(255, 255, 255, 0.14);
      color: #ffffff;
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.22), 0 1px 2px rgba(0, 0, 0, 0.35);
    }
    .btn-primary:hover:not(:disabled) {
      background: var(--accent-hover);
      border-color: rgba(255, 255, 255, 0.22);
    }

    .btn-ghost {
      background: transparent;
      border-color: transparent;
      color: var(--text-secondary);
      box-shadow: none;
    }
    .btn-ghost:hover:not(:disabled) {
      background: var(--bg-hover);
      color: var(--text-primary);
      border-color: transparent;
    }

    .btn-danger {
      background: var(--danger-soft);
      border-color: rgba(229, 72, 77, 0.35);
      color: var(--danger);
    }
    .btn-danger:hover:not(:disabled) {
      background: var(--danger);
      color: #ffffff;
      border-color: var(--danger);
    }

    .btn-icon {
      width: 28px;
      padding: 0;
      flex-shrink: 0;
    }

    /* Info Tooltip Icon + Global Floating Tooltip Portal */
    .info-tip {
      position: relative;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 16px;
      height: 16px;
      border-radius: 50%;
      color: var(--text-muted);
      cursor: help;
      flex-shrink: 0;
      transition: color 0.12s, background 0.12s;
    }
    .info-tip:hover { color: var(--text-primary); background: var(--bg-hover); }
    .info-tip svg { width: 13px; height: 13px; }
    .floating-tip {
      position: fixed;
      left: 0;
      top: 0;
      max-width: 280px;
      padding: 7px 10px;
      border-radius: 7px;
      background: var(--bg-elevated);
      border: 1px solid var(--border-strong);
      color: var(--text-primary);
      font-size: 11.5px;
      font-weight: 400;
      line-height: 1.5;
      white-space: normal;
      word-break: break-word;
      box-shadow: var(--shadow-lg);
      pointer-events: none;
      opacity: 0;
      visibility: hidden;
      z-index: 200;
      transition: opacity 0.12s ease;
    }
    .floating-tip.visible {
      opacity: 1;
      visibility: visible;
    }

    /* Alert Strip (only shown on PAUSED_AUTH or ERROR) */
    .alert-strip {
      margin: 0 0 16px;
      padding: 10px 14px;
      border-radius: 8px;
      background: var(--danger-soft);
      border: 1px solid rgba(229, 72, 77, 0.32);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      font-size: 12.5px;
    }
    .alert-strip-text {
      display: flex;
      align-items: center;
      gap: 8px;
      color: var(--text-primary);
      min-width: 0;
    }
    .alert-strip-text svg { color: var(--danger); width: 15px; height: 15px; flex-shrink: 0; }

    /* Cloud Online Standby Box (only shown on local desktop when cloud server is online) */
    .cloud-strip {
      margin: 0 0 16px;
      padding: 10px 14px;
      border-radius: 8px;
      background: var(--ok-soft);
      border: 1px solid rgba(63, 185, 80, 0.32);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      font-size: 12.5px;
      flex-wrap: wrap;
    }
    .cloud-strip-text {
      display: flex;
      align-items: center;
      gap: 8px;
      color: var(--text-primary);
      min-width: 0;
    }
    .cloud-strip-dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: var(--ok);
      box-shadow: 0 0 0 3px rgba(63, 185, 80, 0.22);
      flex-shrink: 0;
    }
    .cloud-strip.is-danger {
      background: var(--danger-soft);
      border-color: rgba(229, 72, 77, 0.36);
    }
    .cloud-strip.is-danger .cloud-strip-dot {
      background: var(--danger);
      box-shadow: 0 0 0 3px rgba(229, 72, 77, 0.24);
    }
    .cloud-strip.is-warn {
      background: var(--warn-soft);
      border-color: rgba(229, 169, 60, 0.36);
    }
    .cloud-strip.is-warn .cloud-strip-dot {
      background: var(--warn);
      box-shadow: 0 0 0 3px rgba(229, 169, 60, 0.24);
    }
    .cloud-strip-actions {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-shrink: 0;
    }

    /* Content Canvas */
    .content {
      padding: 20px 24px 40px;
      max-width: 1280px;
      width: 100%;
    }

    /* Surface Panel */
    .panel {
      background: var(--bg-surface);
      border: 1px solid var(--border);
      border-radius: 10px;
      box-shadow: var(--specular);
      overflow: hidden;
    }

    /* Toolbar Row inside View */
    .view-toolbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
      margin-bottom: 14px;
    }

    /* Segmented Control */
    .segmented {
      display: inline-flex;
      align-items: center;
      gap: 2px;
      padding: 3px;
      border-radius: 8px;
      background: var(--bg-surface);
      border: 1px solid var(--border);
      flex-wrap: wrap;
    }
    .seg-btn {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      height: 24px;
      padding: 0 9px;
      border: none;
      border-radius: 5px;
      background: transparent;
      color: var(--text-secondary);
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      transition: background 0.12s, color 0.12s;
    }
    .seg-btn:hover { color: var(--text-primary); background: var(--bg-hover); }
    .seg-btn.active {
      background: var(--bg-active);
      color: var(--text-primary);
      box-shadow: var(--specular);
    }
    .seg-count {
      font-size: 10.5px;
      color: var(--text-muted);
    }

    /* Badges & Status Pills */
    .pill {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      height: 20px;
      padding: 0 7px;
      border-radius: 99px;
      font-size: 11px;
      font-weight: 500;
      border: 1px solid var(--border);
      background: var(--bg-subtle);
      color: var(--text-secondary);
      white-space: nowrap;
    }
    .pill-dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: currentColor;
    }
    .pill.ok { color: var(--ok); background: var(--ok-soft); border-color: rgba(63, 185, 80, 0.28); }
    .pill.warn { color: var(--warn); background: var(--warn-soft); border-color: rgba(229, 169, 60, 0.3); }
    .pill.danger { color: var(--danger); background: var(--danger-soft); border-color: rgba(229, 72, 77, 0.3); }
    .pill.accent { color: var(--accent); background: var(--accent-soft); border-color: var(--accent-border); }

    /* KPI Strip (Overview) */
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      background: var(--bg-surface);
      border: 1px solid var(--border);
      border-radius: 10px;
      overflow: hidden;
      margin-bottom: 18px;
      box-shadow: var(--specular);
    }
    .kpi-cell {
      padding: 16px 18px;
      border-right: 1px solid var(--border);
      background: transparent;
      border-top: none;
      border-bottom: none;
      border-left: none;
      text-align: left;
      color: inherit;
      cursor: pointer;
      display: flex;
      flex-direction: column;
      gap: 6px;
      transition: background 0.14s;
    }
    .kpi-cell:last-child { border-right: none; }
    .kpi-cell:hover { background: var(--bg-hover); }
    .kpi-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 12px;
      color: var(--text-secondary);
    }
    .kpi-val {
      font-size: 24px;
      font-weight: 600;
      letter-spacing: -0.025em;
      line-height: 1.15;
    }
    .kpi-sub {
      font-size: 11.5px;
      color: var(--text-muted);
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }

    /* Profile Strip inside Overview */
    .profile-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      padding: 14px 18px;
      background: var(--bg-surface);
      border: 1px solid var(--border);
      border-radius: 10px;
      margin-bottom: 14px;
      flex-wrap: wrap;
      box-shadow: var(--specular);
    }
    .profile-left {
      display: flex;
      align-items: center;
      gap: 12px;
      min-width: 0;
    }
    .profile-avatar {
      width: 40px;
      height: 40px;
      border-radius: 50%;
      object-fit: cover;
      border: 1px solid var(--border-strong);
      cursor: zoom-in;
      background: var(--bg-elevated);
      flex-shrink: 0;
    }
    .profile-title-row {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .profile-name { font-size: 14px; font-weight: 600; letter-spacing: -0.01em; }
    .profile-metrics {
      display: flex;
      align-items: center;
      gap: 18px;
      flex-wrap: wrap;
    }
    .metric-chip {
      display: flex;
      flex-direction: column;
      align-items: flex-end;
    }
    .metric-chip-val { font-size: 14px; font-weight: 600; }
    .metric-chip-lbl { font-size: 11px; color: var(--text-muted); }

    /* Standalone Next Monitor Countdown Card */
    .countdown-card {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      padding: 13px 18px;
      background: var(--bg-surface);
      border: 1px solid var(--border);
      border-radius: 10px;
      margin-bottom: 14px;
      box-shadow: var(--specular);
      flex-wrap: wrap;
    }
    .countdown-card.running {
      border-color: var(--accent-border);
      background: linear-gradient(90deg, var(--accent-soft), var(--bg-surface) 45%);
    }
    .countdown-left {
      display: flex;
      align-items: center;
      gap: 11px;
      min-width: 0;
      flex: 1;
    }
    .countdown-title-row {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .countdown-label {
      font-size: 13px;
      font-weight: 600;
      color: var(--text-primary);
    }
    .countdown-clock {
      font-size: 12px;
      padding: 1px 7px;
      border-radius: 5px;
      background: var(--bg-subtle);
      border: 1px solid var(--border);
      color: var(--text-secondary);
    }
    .countdown-sub {
      font-size: 12px;
      color: var(--text-muted);
      margin-top: 2px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .countdown-right {
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 6px;
      flex-shrink: 0;
    }
    .countdown-timer {
      font-size: 22px;
      font-weight: 600;
      letter-spacing: -0.02em;
      line-height: 1;
      color: var(--text-primary);
    }
    .countdown-timer.accent { color: var(--accent); }
    .countdown-timer.muted { color: var(--text-muted); font-size: 16px; }
    .countdown-bar-track {
      width: 148px;
      height: 3px;
      border-radius: 99px;
      background: var(--border);
      overflow: hidden;
      position: relative;
    }
    .countdown-bar-fill {
      height: 100%;
      border-radius: 99px;
      background: var(--accent);
      transition: width 0.5s linear;
    }
    .countdown-bar-fill.indeterminate {
      width: 40% !important;
      animation: linearSlide 1.3s ease-in-out infinite;
    }

    /* Linear Dense List (Events Feed) */
    .list-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 10px 16px;
      border-bottom: 1px solid var(--border);
      background: var(--bg-subtle);
      font-size: 12px;
      font-weight: 600;
      color: var(--text-secondary);
    }

    /* 最新动态 / 当日动态列表：允许自然换行完整显示文案，不再单行省略截断 */
    .event-row {
      display: grid;
      grid-template-columns: 14px 86px minmax(0, 1fr) auto;
      align-items: start;
      gap: 10px 12px;
      padding: 11px 16px;
      border-bottom: 1px solid var(--border);
      transition: background 0.12s;
    }
    .event-row:last-child { border-bottom: none; }
    .event-row:hover { background: var(--bg-hover); }
    .event-row.clickable { cursor: pointer; }
    .event-row > .pill { justify-self: start; }
    .event-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      justify-self: center;
      margin-top: 6px;
    }
    .event-dot.danger { background: var(--danger); }
    .event-dot.warn { background: var(--warn); }
    .event-dot.accent { background: var(--accent); }
    .event-dot.ok { background: var(--ok); }
    .event-main { min-width: 0; }
    .event-title {
      font-size: 13px;
      font-weight: 500;
      color: var(--text-primary);
      line-height: 1.45;
      word-break: break-word;
    }
    .event-body {
      font-size: 12px;
      color: var(--text-secondary);
      line-height: 1.45;
      word-break: break-word;
      margin-top: 3px;
    }
    .event-time {
      font-size: 11.5px;
      color: var(--text-muted);
      text-align: right;
      white-space: nowrap;
      margin-top: 2px;
    }

    /* Comparison Cards */
    .comp-list {
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .comp-card {
      background: var(--bg-surface);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 14px 16px;
      box-shadow: var(--specular);
      transition: border-color 0.14s;
    }
    .comp-card:hover { border-color: var(--border-strong); }
    .comp-card.danger { border-left: 3px solid var(--danger); }
    .comp-card.warn { border-left: 3px solid var(--warn); }
    .comp-card.accent { border-left: 3px solid var(--accent); }
    .comp-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
    }
    .comp-title-group {
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
    }
    .comp-title {
      font-size: 13.5px;
      font-weight: 600;
      color: var(--text-primary);
    }
    .comp-meta {
      display: flex;
      flex-wrap: wrap;
      gap: 16px;
      margin-top: 10px;
      padding-top: 10px;
      border-top: 1px solid var(--border);
      font-size: 12px;
      color: var(--text-secondary);
    }
    .comp-meta strong { color: var(--text-primary); font-weight: 500; }
    .comp-highlight { color: var(--warn); font-weight: 500; }
    .comp-card.danger .comp-highlight { color: var(--danger); }

    .diff-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
      gap: 8px;
      margin-top: 10px;
    }
    .diff-box {
      padding: 10px 12px;
      border-radius: 7px;
      border: 1px solid var(--border);
      background: var(--bg-subtle);
      font-size: 12.5px;
      white-space: pre-wrap;
      word-break: break-word;
      margin: 10px 0 0;
      font-family: inherit;
    }
    .diff-grid .diff-box { margin-top: 0; }
    .diff-box.before { background: var(--diff-del-bg); border-color: rgba(229, 72, 77, 0.22); }
    .diff-box.after { background: var(--diff-add-bg); border-color: rgba(63, 185, 80, 0.22); }

    .ip-transition {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      margin-top: 10px;
      padding: 8px 12px;
      border-radius: 7px;
      background: var(--bg-subtle);
      border: 1px solid var(--border);
      font-size: 13px;
    }
    .ip-arrow { color: var(--text-muted); }

    .thumb-row {
      display: flex;
      gap: 8px;
      flex-wrap: wrap;
      margin-top: 10px;
    }
    .thumb-img {
      width: 64px;
      height: 64px;
      border-radius: 6px;
      object-fit: cover;
      border: 1px solid var(--border);
      cursor: zoom-in;
      transition: transform 0.14s, border-color 0.14s;
    }
    .thumb-img:hover { transform: scale(1.04); border-color: var(--border-strong); }

    /* Linear Data Tables */
    .data-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 12.5px;
    }
    .data-table th {
      text-align: left;
      padding: 9px 14px;
      font-size: 11px;
      font-weight: 600;
      color: var(--text-muted);
      text-transform: uppercase;
      letter-spacing: 0.03em;
      background: var(--bg-subtle);
      border-bottom: 1px solid var(--border);
      white-space: nowrap;
    }
    .data-table td {
      padding: 11px 14px;
      border-bottom: 1px solid var(--border);
      vertical-align: middle;
    }
    .data-table tr:last-child td { border-bottom: none; }
    .data-table tbody tr:hover { background: var(--bg-hover); }

    /* Daily Report Summary Strip */
    .report-kpi-row {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
      gap: 10px;
      margin-bottom: 14px;
    }
    .mini-stat {
      background: var(--bg-surface);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 12px 14px;
      box-shadow: var(--specular);
    }
    .mini-stat-lbl { font-size: 11px; color: var(--text-muted); }
    .mini-stat-val { font-size: 18px; font-weight: 600; margin-top: 3px; }

    /* Archive Notes Grid */
    .search-wrap {
      position: relative;
      display: flex;
      align-items: center;
    }
    .search-wrap svg {
      position: absolute;
      left: 9px;
      width: 13.5px;
      height: 13.5px;
      color: var(--text-muted);
      pointer-events: none;
    }
    .search-input {
      height: 28px;
      width: 220px;
      padding: 0 28px 0 28px;
      border-radius: 6px;
      border: 1px solid var(--border);
      background: var(--bg-surface);
      color: var(--text-primary);
      font-size: 12.5px;
      transition: border-color 0.14s, width 0.18s;
    }
    .search-input:focus {
      border-color: var(--accent);
      outline: none;
      width: 260px;
    }
    .search-kbd {
      position: absolute;
      right: 7px;
      font-size: 10px;
      color: var(--text-muted);
      padding: 0 4px;
      border: 1px solid var(--border);
      border-radius: 4px;
      pointer-events: none;
    }

    .notes-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(min(256px, 100%), 1fr));
      gap: 14px;
    }
    .note-card {
      background: var(--bg-surface);
      border: 1px solid var(--border);
      border-radius: 10px;
      overflow: hidden;
      display: flex;
      flex-direction: column;
      cursor: pointer;
      box-shadow: var(--specular);
      transition: border-color 0.15s, transform 0.15s;
    }
    .note-card:hover {
      border-color: var(--border-strong);
      transform: translateY(-1px);
    }
    .note-card.deleted { border-color: rgba(229, 72, 77, 0.45); }
    .note-cover-wrap {
      position: relative;
      height: 176px;
      background: var(--bg-elevated);
      overflow: hidden;
    }
    .note-cover {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
      transition: transform 0.25s ease;
    }
    .note-card:hover .note-cover { transform: scale(1.025); }
    .note-cover-empty {
      height: 100%;
      display: flex;
      align-items: center;
      justify-content: center;
      color: var(--text-muted);
      font-size: 12px;
    }
    .note-cover-badges {
      position: absolute;
      top: 8px;
      left: 8px;
      right: 8px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 6px;
    }
    .photo-count-chip {
      font-size: 11px;
      padding: 2px 7px;
      border-radius: 99px;
      background: rgba(8, 9, 10, 0.72);
      backdrop-filter: blur(6px);
      color: #f7f8f8;
      border: 1px solid rgba(255, 255, 255, 0.12);
    }
    .note-body {
      padding: 12px 13px;
      display: flex;
      flex-direction: column;
      gap: 7px;
      flex: 1;
    }
    .note-title {
      font-size: 13px;
      font-weight: 600;
      line-height: 1.4;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }
    .note-meta {
      font-size: 11.5px;
      color: var(--text-muted);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      margin-top: auto;
      padding-top: 6px;
      border-top: 1px solid var(--border);
    }

    /* Avatar Archive Grid */
    .avatar-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(170px, 1fr));
      gap: 12px;
    }
    .avatar-card {
      background: var(--bg-surface);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 16px 12px;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 10px;
      box-shadow: var(--specular);
    }
    .avatar-card img {
      width: 72px;
      height: 72px;
      border-radius: 50%;
      object-fit: cover;
      border: 1px solid var(--border-strong);
      cursor: zoom-in;
    }

    /* Linear Settings List */
    .settings-wrap {
      width: 100%;
      display: flex;
      flex-direction: column;
      gap: 18px;
    }
    .settings-input-row {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .settings-input-row .input {
      flex: 1;
      min-width: 0;
    }
    .settings-input-row .btn {
      height: 32px;
      flex-shrink: 0;
    }
    .settings-section-title {
      font-size: 12px;
      font-weight: 600;
      color: var(--text-secondary);
      margin: 0 0 8px 2px;
    }
    .settings-row {
      display: grid;
      grid-template-columns: 220px minmax(0, 1fr);
      align-items: center;
      gap: 16px;
      padding: 12px 16px;
      border-bottom: 1px solid var(--border);
    }
    .settings-row:last-child { border-bottom: none; }
    .settings-label {
      display: flex;
      align-items: center;
      gap: 6px;
      font-size: 13px;
      font-weight: 500;
      color: var(--text-primary);
    }

    .input, .select {
      width: 100%;
      height: 32px;
      padding: 0 10px;
      border-radius: 6px;
      border: 1px solid var(--border);
      background: var(--bg-canvas);
      color: var(--text-primary);
      font-family: inherit;
      font-size: 12.5px;
      transition: border-color 0.14s, background 0.14s;
    }
    .input:hover, .select:hover { border-color: var(--border-strong); }
    .input:focus, .select:focus { border-color: var(--accent); outline: none; }
    .password-wrap {
      position: relative;
      display: flex;
      align-items: center;
      width: 100%;
    }
    .password-wrap .input { padding-right: 34px; }
    .password-eye-btn {
      position: absolute;
      right: 4px;
      top: 50%;
      transform: translateY(-50%);
      width: 26px;
      height: 26px;
      border: none;
      border-radius: 5px;
      background: transparent;
      color: var(--text-muted);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      padding: 0;
      transition: color 0.14s, background 0.14s;
    }
    .password-eye-btn:hover { color: var(--text-primary); background: var(--bg-hover); }
    .password-eye-btn svg { width: 15px; height: 15px; }

    /* Review Analytics & Daily Summary Mini-Calendar Drawer */
    .review-stack {
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .review-two-col {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 14px;
    }
    .mini-cal-card {
      background: var(--bg-subtle);
      border: 1px solid var(--border);
      border-radius: 10px;
      overflow: hidden;
    }
    .mini-cal-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 8px 12px;
      border-bottom: 1px solid var(--border);
      font-size: 11.5px;
      color: var(--text-muted);
    }
    .cal-weekdays {
      display: grid;
      grid-template-columns: repeat(7, minmax(0, 1fr));
      gap: 4px;
      padding: 8px 10px 2px;
    }
    .cal-weekday {
      text-align: center;
      font-size: 10.5px;
      color: var(--text-muted);
      padding: 2px 0;
    }
    .review-cal-grid {
      display: grid;
      grid-template-columns: repeat(7, minmax(0, 1fr));
      gap: 4px;
      padding: 4px 10px 10px;
    }
    .review-cal-blank {
      min-height: 44px;
    }
    .review-cal-cell {
      min-height: 44px;
      padding: 5px 6px;
      border-radius: 7px;
      border: 1px solid var(--border);
      background: var(--bg-surface);
      color: var(--text-primary);
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      align-items: center;
      cursor: pointer;
      font-family: inherit;
      transition: border-color 0.14s, background 0.14s;
    }
    .review-cal-cell:hover {
      border-color: var(--border-strong);
      background: var(--bg-hover);
    }
    .review-cal-cell.has-activity {
      border-color: rgba(63, 185, 80, 0.36);
      background: rgba(63, 185, 80, 0.07);
    }
    .review-cal-cell.is-today {
      box-shadow: inset 0 0 0 1px var(--accent-border);
    }
    .review-cal-cell.is-selected {
      border-color: var(--accent) !important;
      background: var(--accent-soft) !important;
    }
    .review-cal-cell.is-future {
      opacity: 0.34;
      cursor: default;
      pointer-events: none;
    }
    .cal-day-head {
      font-size: 11.5px;
      font-weight: 600;
      line-height: 1;
    }
    .cal-day-foot {
      display: flex;
      align-items: center;
      justify-content: center;
      margin-top: 4px;
    }
    .cal-tag-has {
      font-size: 10.5px;
      font-weight: 600;
      color: var(--ok);
      display: inline-flex;
      align-items: center;
      gap: 3px;
    }
    .cal-tag-has::before {
      content: "";
      width: 5px;
      height: 5px;
      border-radius: 50%;
      background: var(--ok);
    }
    .cal-tag-none {
      font-size: 10.5px;
      color: var(--text-muted);
    }
    .daily-day-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
      padding-bottom: 10px;
      border-bottom: 1px solid var(--border);
    }
    .drawer-panel-wide {
      width: min(760px, 100vw);
    }
    .daily-profile-card {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 26px minmax(0, 1fr);
      align-items: stretch;
      background: var(--bg-surface);
      border: 1px solid var(--border);
      border-radius: 10px;
      box-shadow: var(--specular);
      overflow: hidden;
    }
    .daily-split-pane {
      padding: 14px 16px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      gap: 12px;
      min-width: 0;
    }
    .daily-split-pane.is-updated {
      background: linear-gradient(135deg, var(--accent-soft), transparent 72%);
    }
    .daily-split-pane.is-empty {
      background: var(--bg-subtle);
      min-height: 112px;
    }
    .daily-split-sep {
      display: flex;
      align-items: center;
      justify-content: center;
      border-left: 1px solid var(--border);
      border-right: 1px solid var(--border);
      background: var(--bg-subtle);
      color: var(--text-muted);
      opacity: 0.45;
    }
    .daily-split-sep.is-active {
      color: var(--accent);
      background: var(--accent-soft);
      opacity: 1;
    }
    .daily-pane-head {
      display: flex;
      align-items: center;
      gap: 11px;
      min-width: 0;
    }
    .daily-pane-avatar {
      width: 38px;
      height: 38px;
      border-radius: 50%;
      object-fit: cover;
      border: 1px solid var(--border-strong);
      cursor: zoom-in;
      background: var(--bg-elevated);
      flex-shrink: 0;
    }
    .daily-pane-avatar.is-changed {
      border-color: var(--accent);
      box-shadow: 0 0 0 2px var(--accent-soft);
    }
    .daily-pane-tags {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
      margin-top: 4px;
    }
    .daily-win-tag {
      font-size: 10.5px;
      color: var(--text-muted);
      line-height: 1.25;
    }
    .daily-bio-line {
      font-size: 11.5px;
      color: var(--text-secondary);
      margin-top: 5px;
      word-break: break-word;
    }
    .daily-bio-line.is-changed {
      color: var(--text-primary);
    }
    .daily-pane-metrics {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 10px;
      padding-top: 10px;
      border-top: 1px solid var(--border);
    }
    .daily-pane-metric {
      display: flex;
      flex-direction: column;
      gap: 2px;
      min-width: 0;
    }
    .daily-pane-val {
      display: inline-flex;
      align-items: baseline;
      gap: 4px;
      font-size: 14px;
      font-weight: 600;
      color: var(--text-primary);
      line-height: 1.2;
    }
    .daily-delta-up {
      font-size: 11px;
      font-weight: 600;
      color: var(--ok);
    }
    .daily-delta-down {
      font-size: 11px;
      font-weight: 600;
      color: var(--danger);
    }
    .daily-pane-lbl {
      font-size: 11px;
      color: var(--text-muted);
    }
    .hourly-bars {
      display: grid;
      grid-template-columns: repeat(24, minmax(0, 1fr));
      gap: 4px;
      align-items: end;
      height: 98px;
      padding: 14px 16px 10px;
    }
    .drawer-hourly-bars {
      height: 82px;
      padding: 10px 10px 8px;
    }
    .hourly-col {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: flex-end;
      gap: 5px;
      height: 100%;
      min-width: 0;
    }
    .hourly-col-btn {
      border: none;
      background: transparent;
      padding: 2px 1px;
      border-radius: 5px;
      cursor: pointer;
      font-family: inherit;
      transition: background 0.12s;
    }
    .hourly-col-btn:hover {
      background: var(--bg-hover);
    }
    .hourly-col-btn.is-selected {
      background: var(--accent-soft);
      box-shadow: inset 0 0 0 1px var(--accent-border);
    }
    .hourly-col-btn.is-selected .hourly-bar {
      background: var(--accent);
    }
    .hourly-col-btn.is-selected .hourly-lbl {
      color: var(--accent);
      font-weight: 600;
    }
    .hourly-bar {
      width: 100%;
      min-height: 3px;
      border-radius: 3px 3px 1px 1px;
      background: var(--border-strong);
      transition: background 0.14s, opacity 0.14s;
    }
    .hourly-bar.active {
      background: var(--accent);
    }
    .hourly-lbl {
      font-size: 10px;
      color: var(--text-muted);
      line-height: 1;
    }
    .daily-ev-win {
      font-size: 11px;
      color: var(--accent);
      white-space: nowrap;
      text-align: right;
    }
    .footprint-tags {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      padding: 14px 16px;
    }
    .habit-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 8px;
      padding: 0 16px 14px;
    }
    .habit-item {
      padding: 8px 10px;
      border-radius: 7px;
      border: 1px solid var(--border);
      background: var(--bg-subtle);
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 12px;
    }
    .range-pair {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
      align-items: center;
      gap: 8px;
    }
    .range-sep { color: var(--text-muted); font-size: 12px; }

    /* Empty State (Onboarding / No Data) */
    .empty-state {
      padding: 48px 24px;
      text-align: center;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 10px;
      color: var(--text-secondary);
    }
    .empty-icon {
      width: 38px;
      height: 38px;
      border-radius: 10px;
      background: var(--bg-subtle);
      border: 1px solid var(--border);
      display: flex;
      align-items: center;
      justify-content: center;
      color: var(--text-muted);
    }
    .empty-title { font-size: 14px; font-weight: 600; color: var(--text-primary); }
    .empty-actions { display: flex; gap: 8px; margin-top: 6px; flex-wrap: wrap; justify-content: center; }

    /* Slide-over Drawers */
    .drawer-mask {
      position: fixed;
      inset: 0;
      background: rgba(0, 0, 0, 0.56);
      backdrop-filter: blur(3px);
      z-index: 78;
      display: flex;
      justify-content: flex-end;
    }
    .drawer-mask.drawer-top {
      z-index: 84;
    }
    .drawer-panel {
      width: min(680px, 100vw);
      height: 100vh;
      background: var(--bg-surface);
      border-left: 1px solid var(--border-strong);
      display: flex;
      flex-direction: column;
      box-shadow: var(--shadow-lg);
      animation: slideInRight 0.18s ease-out;
    }
    @keyframes slideInRight {
      from { transform: translateX(24px); opacity: 0.6; }
      to { transform: translateX(0); opacity: 1; }
    }
    .drawer-header {
      padding: 14px 20px;
      border-bottom: 1px solid var(--border);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    .drawer-body {
      padding: 18px 20px 32px;
      overflow-y: auto;
      flex: 1;
      display: flex;
      flex-direction: column;
      gap: 16px;
    }
    /* 防止侧滑抽屉内含 overflow:hidden 的子卡片（月历/账号对比卡/柱状图）被弹性压缩截断 */
    .drawer-body > * {
      flex-shrink: 0;
    }
    .drawer-meta-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
      gap: 8px;
    }
    .drawer-meta-item {
      padding: 9px 11px;
      border-radius: 7px;
      background: var(--bg-subtle);
      border: 1px solid var(--border);
    }
    .drawer-meta-lbl { font-size: 11px; color: var(--text-muted); }
    .drawer-meta-val { font-size: 12.5px; font-weight: 500; margin-top: 2px; word-break: break-all; }

    .comment-item {
      padding: 10px 0;
      border-bottom: 1px solid var(--border);
      display: flex;
      flex-direction: column;
      gap: 5px;
      transition: background 0.25s ease, box-shadow 0.25s ease;
    }
    .comment-item:last-child { border-bottom: none; }
    .comment-item.is-highlight {
      margin: 0 -8px;
      padding: 10px 8px;
      border-radius: 7px;
      background: var(--accent-soft);
      box-shadow: inset 0 0 0 1px var(--accent-border);
    }
    .comment-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
    }

    /* Confirm Modal */
    .dialog-mask {
      position: fixed;
      inset: 0;
      background: rgba(0, 0, 0, 0.62);
      backdrop-filter: blur(4px);
      z-index: 95;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
    }
    .dialog-box {
      width: min(440px, 100%);
      background: var(--bg-elevated);
      border: 1px solid var(--border-strong);
      border-radius: 12px;
      padding: 18px 20px;
      box-shadow: var(--shadow-lg);
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .dialog-title { font-size: 14.5px; font-weight: 600; }
    .dialog-head-row { display: flex; align-items: center; gap: 6px; min-width: 0; }
    .dialog-desc { font-size: 12.5px; color: var(--text-secondary); line-height: 1.55; }
    .dialog-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 4px; }
    .cloud-dialog-box { width: min(480px, 100%); transition: width 0.16s ease; }
    .cloud-dialog-box.is-full-view {
      width: min(1040px, 96vw, calc((100vh - 220px) * 1366 / 880 + 40px));
      min-width: min(620px, 96vw);
      max-height: 94vh;
      overflow-y: auto;
    }
    .qr-stage {
      min-height: 240px;
      border-radius: 10px;
      border: 1px solid var(--border);
      background: var(--bg-subtle);
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 10px;
      padding: 14px;
      text-align: center;
    }
    .qr-stage img {
      max-width: 100%;
      max-height: 290px;
      border-radius: 8px;
      border: 1px solid var(--border);
      background: #fff;
      object-fit: contain;
    }
    .remote-screen-wrap {
      position: relative;
      width: 100%;
      aspect-ratio: 1366 / 880;
      flex-shrink: 0;
      border-radius: 9px;
      border: 1px solid var(--border-strong);
      background: #0d0e11;
      overflow: hidden;
      display: flex;
      align-items: center;
      justify-content: center;
      user-select: none;
    }
    .remote-screen-img {
      width: 100%;
      height: 100%;
      object-fit: contain;
      display: block;
      cursor: crosshair;
      touch-action: manipulation;
    }
    .remote-click-dot {
      position: absolute;
      width: 18px;
      height: 18px;
      margin: -9px 0 0 -9px;
      border-radius: 50%;
      border: 2px solid var(--accent);
      background: rgba(94, 106, 210, 0.28);
      pointer-events: none;
      animation: remoteClickPulse 0.45s ease-out forwards;
    }
    @keyframes remoteClickPulse {
      from { transform: scale(0.5); opacity: 1; }
      to { transform: scale(1.65); opacity: 0; }
    }
    .remote-kbd-bar {
      display: flex;
      gap: 6px;
      align-items: center;
      flex-wrap: nowrap;
    }
    .remote-kbd-bar .input { flex: 1; min-width: 140px; }
    .remote-kbd-actions,
    .cb-kbd-actions {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-shrink: 0;
    }
    .cb-dialog-box {
      width: min(1366px, 96vw, calc((100vh - 184px) * 1366 / 880 + 32px));
      min-width: min(640px, 96vw);
      max-height: 96vh;
      padding: 12px 16px;
      overflow-y: auto;
      gap: 8px;
    }
    /* 云端浏览器头部：宽屏单行排布、关闭按钮居右；窄屏自动两行网格，第二行操作按钮铺满对齐 */
    .cb-header {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: nowrap;
    }
    .cb-header-title {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
      min-width: 0;
    }
    .cb-header-actions {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      flex-shrink: 0;
    }
    .cb-close-btn {
      margin-left: auto;
      flex-shrink: 0;
    }
    .cb-hdr-btn {
      height: 26px;
      padding: 0 9px;
      font-size: 12px;
    }
    .cb-banner {
      padding: 8px 12px;
      border-radius: 7px;
      font-size: 12px;
      line-height: 1.45;
      display: flex;
      align-items: center;
      gap: 8px;
      border: 1px solid var(--border);
      background: var(--bg-subtle);
      color: var(--text-primary);
    }
    .cb-banner.is-warn {
      background: var(--warn-soft);
      border-color: rgba(229, 169, 60, 0.42);
      color: var(--warn);
      font-weight: 500;
    }
    .cb-banner.is-spectate {
      background: var(--accent-soft);
      border-color: var(--accent-border);
      color: var(--text-primary);
      font-weight: 500;
    }
    /* 云端浏览器工具栏：左侧导航按钮（后退/刷新/首页），右侧发帖组（发帖/上传图片） */
    .cb-toolbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      flex-wrap: wrap;
    }
    .cb-toolbar-left,
    .cb-toolbar-right {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .remote-screen-wrap.is-locked .remote-screen-img {
      cursor: not-allowed;
    }
    .cb-spectate-badge {
      position: absolute;
      top: 10px;
      left: 10px;
      z-index: 4;
      pointer-events: none;
    }
    .cookie-textarea {
      width: 100%;
      min-height: 150px;
      padding: 10px 11px;
      border-radius: 7px;
      border: 1px solid var(--border);
      background: var(--bg-subtle);
      color: var(--text-primary);
      font-family: ui-monospace, "SF Mono", "JetBrains Mono", Menlo, Consolas, monospace;
      font-size: 11.5px;
      line-height: 1.5;
      resize: vertical;
      outline: none;
    }
    .cookie-textarea:focus { border-color: var(--accent); }

    /* Lightbox */
    .lightbox-mask {
      position: fixed;
      inset: 0;
      background: rgba(5, 6, 8, 0.9);
      backdrop-filter: blur(8px);
      z-index: 100;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 28px;
    }
    .lightbox-img {
      max-width: 90vw;
      max-height: 86vh;
      border-radius: 8px;
      border: 1px solid rgba(255, 255, 255, 0.14);
      box-shadow: 0 24px 80px rgba(0, 0, 0, 0.75);
      object-fit: contain;
    }
    .lightbox-bar {
      position: fixed;
      top: 16px;
      right: 20px;
      display: flex;
      gap: 8px;
      align-items: center;
    }
    .lightbox-nav {
      position: fixed;
      top: 50%;
      transform: translateY(-50%);
      width: 38px;
      height: 38px;
      border-radius: 50%;
      background: rgba(255, 255, 255, 0.1);
      border: 1px solid rgba(255, 255, 255, 0.18);
      color: #fff;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .lightbox-nav:hover { background: rgba(255, 255, 255, 0.2); }
    .lightbox-prev { left: 20px; }
    .lightbox-next { right: 20px; }

    /* Toast Stack */
    .toast-stack {
      position: fixed;
      right: 20px;
      bottom: 20px;
      z-index: 110;
      display: flex;
      flex-direction: column;
      gap: 8px;
      pointer-events: none;
    }
    .toast {
      pointer-events: auto;
      display: flex;
      align-items: center;
      gap: 9px;
      max-width: 380px;
      padding: 10px 13px;
      border-radius: 8px;
      background: var(--bg-elevated);
      border: 1px solid var(--border-strong);
      color: var(--text-primary);
      font-size: 12.5px;
      box-shadow: var(--shadow-lg);
      animation: toastIn 0.18s ease-out;
    }
    @keyframes toastIn {
      from { transform: translateY(10px); opacity: 0; }
      to { transform: translateY(0); opacity: 1; }
    }
    .toast-dot { width: 7px; height: 7px; border-radius: 50%; flex-shrink: 0; background: var(--accent); }
    .toast.ok .toast-dot { background: var(--ok); }
    .toast.danger .toast-dot { background: var(--danger); }
    .toast.warn .toast-dot { background: var(--warn); }

    @media (max-width: 960px) {
      .shell {
        grid-template-columns: minmax(0, 1fr);
        grid-template-rows: auto minmax(0, 1fr);
      }
      .sidebar {
        position: static;
        height: auto;
        padding: 12px 14px;
        border-right: none;
        border-bottom: 1px solid var(--border);
      }
      .workspace-btn {
        padding: 6px 2px;
      }
      .nav-group {
        flex: 0 0 auto;
        flex-direction: row;
        align-items: center;
        gap: 2px;
        overflow-x: auto;
        scrollbar-width: none;
      }
      .nav-group::-webkit-scrollbar { display: none; }
      .nav-item {
        width: auto;
        flex-shrink: 0;
        white-space: nowrap;
        padding: 6px 6px;
        gap: 5px;
        font-size: 12.5px;
      }
      .nav-kbd { display: none; }
      /* 窄屏下「云端浏览器」与「扫码登录」等宽并排，与顶部状态行及下方卡片左右齐平 */
      .footer-actions {
        flex-direction: row;
        gap: 8px;
      }
      .footer-actions .btn {
        flex: 1;
        width: auto;
      }
      .metric-chip { align-items: flex-start; }
      .topbar {
        height: auto;
        min-height: 48px;
        padding: 8px 14px;
        flex-wrap: wrap;
      }
      .topbar-actions { flex-wrap: wrap; flex-shrink: 1; min-width: 0; max-width: 100%; }
      .content { padding: 14px 14px 32px; }
      .search-wrap { flex: 1; min-width: 150px; max-width: 100%; }
      .search-input,
      .search-input:focus { width: 100%; }
      .kpi-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .kpi-cell { border-bottom: 1px solid var(--border); }
      .kpi-cell:nth-child(2n) { border-right: none; }
      .kpi-cell:nth-last-child(-n+2) { border-bottom: none; }
      .event-row { grid-template-columns: 14px 82px minmax(0, 1fr) auto; gap: 8px 10px; padding: 10px 14px; }
      .settings-row { grid-template-columns: 1fr; gap: 6px; }
      .review-two-col { grid-template-columns: 1fr; }
      .review-cal-cell { min-height: 40px; padding: 4px; }
      .daily-profile-card { grid-template-columns: 1fr; }
      .daily-split-sep { height: 24px; border-left: none; border-right: none; border-top: 1px solid var(--border); border-bottom: 1px solid var(--border); }
      .daily-split-sep svg { transform: rotate(90deg); }
    }

    /* 手机端 / 极窄窗口适配：统一修复侧滑抽屉、多列表格卡片化、弹窗与底部操作条对齐 */
    @media (max-width: 640px) {
      .dialog-mask { padding: 8px; }
      .dialog-box { padding: 14px 16px; }
      .cb-dialog-box,
      .cloud-dialog-box.is-full-view {
        width: 100%;
        min-width: 0;
        max-height: 96vh;
        padding: 10px 12px;
        gap: 8px;
      }
      .cb-header {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        align-items: center;
        gap: 6px 8px;
      }
      .cb-header-title {
        grid-column: 1;
        grid-row: 1;
        gap: 5px;
      }
      .cb-close-btn {
        grid-column: 2;
        grid-row: 1;
        margin-left: 0;
      }
      .cb-header-actions {
        grid-column: 1 / -1;
        grid-row: 2;
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 6px;
        width: 100%;
      }
      .cb-header-actions .cb-hdr-btn { width: 100%; }
      .cb-toolbar .btn { padding: 0 8px; font-size: 12px; }
      /* 云端浏览器与网页手动登录底栏：移动端输入框独占一行，按钮均分满宽不掉孤行 */
      .remote-kbd-bar {
        flex-direction: column;
        align-items: stretch;
        gap: 6px;
      }
      .remote-kbd-bar .input {
        flex: none;
        height: 32px;
        width: 100%;
        min-width: 0;
      }
      .remote-kbd-actions {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 6px;
        width: 100%;
      }
      .remote-kbd-actions .btn {
        width: 100%;
        padding: 0 6px;
        font-size: 12px;
      }
      .cb-kbd-actions {
        display: grid;
        grid-template-columns: repeat(5, minmax(0, 1fr));
        gap: 5px;
        width: 100%;
      }
      .cb-kbd-actions .btn {
        width: 100%;
        padding: 0 4px;
        font-size: 12px;
      }

      /* 侧滑抽屉与详情元信息网格：紧凑内边距 + 奇数末项铺满防折行 */
      .drawer-header { padding: 12px 14px; }
      .drawer-body { padding: 14px 14px 28px; gap: 12px; }
      .drawer-meta-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .drawer-meta-item:last-child:nth-child(odd) { grid-column: 1 / -1; }
      .daily-split-pane { padding: 12px 14px; }

      /* 本地备份：头像网格双列对称、资料当前概览固定两列避免 320px 溢出 */
      .avatar-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
      .report-kpi-row { grid-template-columns: repeat(2, minmax(0, 1fr)); }

      /* 复盘分析「数据变化」小卡改为上下两行排布，彻底消除标签与数值挤压错位 */
      .habit-grid { padding: 0 12px 12px; gap: 8px; }
      /* 手机端最新动态 / 当日动态采用上下两行卡片，首行展示标签与时间，次行全宽完整显示内容 */
      .event-row {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px 8px;
        padding: 11px 12px;
      }
      .event-dot { margin-top: 0; }
      .event-time,
      .daily-ev-win {
        margin-left: auto;
        margin-top: 0;
        font-size: 11px;
        text-align: right;
      }
      .event-main {
        flex: 1 0 100%;
        order: 4;
      }
      .habit-item {
        flex-direction: column;
        align-items: flex-start;
        justify-content: center;
        gap: 4px;
        padding: 9px 10px;
      }
      .habit-item > span { font-size: 11px; line-height: 1.25; }
      .habit-item > strong { font-size: 14px; line-height: 1.2; white-space: nowrap; }

      /* 多列数据表移动端卡片化：消除 360px 窄屏下的竖排单字塔与横向溢出 */
      .mobile-history-table thead,
      .mobile-notes-table thead,
      .mobile-commenters-table thead { display: none; }
      .mobile-history-table,
      .mobile-history-table tbody,
      .mobile-notes-table,
      .mobile-notes-table tbody,
      .mobile-commenters-table,
      .mobile-commenters-table tbody { display: block; width: 100%; }

      /* IP 属地记录 & 资料变更记录（5 列转三行紧凑卡片） */
      .mobile-history-table tbody tr {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px 8px;
        padding: 11px 12px;
        border-bottom: 1px solid var(--border);
      }
      .mobile-history-table tbody tr:last-child { border-bottom: none; }
      .mobile-history-table tbody td { display: block; padding: 0; border: none; }
      .mobile-history-table tbody td[colspan] { flex: 1 0 100%; padding: 24px 8px; }
      .mobile-history-table tbody td:nth-child(1) { order: 1; }
      .mobile-history-table tbody td:nth-child(2) { order: 2; }
      .mobile-history-table tbody td:nth-child(4) { order: 3; margin-left: auto; font-size: 11px; white-space: nowrap; }
      .mobile-history-table tbody td:nth-child(3) { order: 4; flex: 1 0 100%; font-size: 12.5px; line-height: 1.5; }
      .mobile-history-table tbody td:nth-child(5) {
        order: 5;
        flex: 1 0 100%;
        font-size: 11.5px;
        color: var(--text-muted);
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        flex-wrap: wrap;
      }

      /* 复盘分析「高频互动作品」（5 列转标题行 + 指标行） */
      .mobile-notes-table tbody tr {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px 12px;
        padding: 11px 12px;
        border-bottom: 1px solid var(--border);
      }
      .mobile-notes-table tbody tr:last-child { border-bottom: none; }
      .mobile-notes-table tbody td { display: block; padding: 0; border: none; }
      .mobile-notes-table tbody td[colspan] { flex: 1 0 100%; padding: 24px 8px; }
      .mobile-notes-table tbody td:nth-child(1) { order: 1; flex: 1 0 100%; min-width: 0; }
      .mobile-notes-table tbody td:nth-child(2) { order: 2; }
      .mobile-notes-table tbody td:nth-child(3) { order: 3; font-size: 11.5px; color: var(--text-secondary); }
      .mobile-notes-table tbody td:nth-child(4) { order: 4; font-size: 11.5px; color: var(--text-secondary); }
      .mobile-notes-table tbody td:nth-child(5) { order: 5; font-size: 11.5px; color: var(--text-secondary); }
      .mobile-notes-table tbody td:nth-child(3)::before { content: "赞 "; color: var(--text-muted); }
      .mobile-notes-table tbody td:nth-child(4)::before { content: "评 "; color: var(--text-muted); }
      .mobile-notes-table tbody td:nth-child(5)::before { content: "编 "; color: var(--text-muted); }

      /* 复盘分析「互动常客榜」（4 列转 2×2 整齐网格） */
      .mobile-commenters-table tbody tr {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        align-items: center;
        gap: 4px 10px;
        padding: 10px 12px;
        border-bottom: 1px solid var(--border);
      }
      .mobile-commenters-table tbody tr:last-child { border-bottom: none; }
      .mobile-commenters-table tbody td { display: block; padding: 0; border: none; }
      .mobile-commenters-table tbody td[colspan] { grid-column: 1 / -1; padding: 24px 8px; }
      .mobile-commenters-table tbody td:nth-child(1) { grid-column: 1; grid-row: 1; min-width: 0; }
      .mobile-commenters-table tbody td:nth-child(3) { grid-column: 2; grid-row: 1; text-align: right; white-space: nowrap; }
      .mobile-commenters-table tbody td:nth-child(3)::after { content: " 次"; font-size: 11px; font-weight: 400; color: var(--text-muted); }
      .mobile-commenters-table tbody td:nth-child(2) { grid-column: 1; grid-row: 2; font-size: 11.5px; color: var(--text-muted); }
      .mobile-commenters-table tbody td:nth-child(2)::before { content: "IP "; }
      .mobile-commenters-table tbody td:nth-child(4) { grid-column: 2; grid-row: 2; text-align: right; font-size: 11px; white-space: nowrap; }
    }

    @media (max-width: 480px) {
      .nav-item { padding: 5px 7px; gap: 5px; font-size: 12px; }
      .nav-item svg { width: 13.5px; height: 13.5px; }
      .topbar-actions { width: 100%; justify-content: space-between; gap: 6px; }
      .topbar-actions .btn { padding: 0 8px; font-size: 12px; }
      .cloud-strip-actions { width: 100%; }
      .cloud-strip-actions .btn { flex: 1; justify-content: center; }
      .countdown-right { width: 100%; align-items: flex-start; }
      .countdown-bar-track { width: 100%; }
      .cb-toolbar { gap: 4px; }
      .cb-toolbar-left,
      .cb-toolbar-right { gap: 4px; }
      .cb-toolbar .btn { padding: 0 7px; font-size: 11.5px; }
    }
  </style>
</head>
<body>
  <div class="shell">
    <!-- Left Sidebar -->
    <aside class="sidebar" aria-label="主导航">
      <button type="button" class="workspace-btn" onclick="switchTab('overview')" aria-label="返回概览">
        <div class="ws-avatar-wrap">
          <div class="ws-avatar" id="wsAvatar">X</div>
          <span class="ws-status-dot" id="wsStatusDot"></span>
        </div>
        <div class="ws-info">
          <div class="ws-name" id="wsName">XHS Monitor</div>
          <div class="ws-sub mono" id="wsSub">未配置目标</div>
        </div>
      </button>

      <nav class="nav-group">
        <button type="button" class="nav-item active" data-tab="overview" onclick="switchTab('overview')">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/></svg>
          <span class="nav-label">概览</span>
          <span class="nav-kbd mono">1</span>
        </button>

        <button type="button" class="nav-item" data-tab="comparisons" onclick="switchTab('comparisons')">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M16 3h5v5"/><path d="M8 21H3v-5"/><path d="M21 3l-7 7"/><path d="M3 21l7-7"/></svg>
          <span class="nav-label">变动记录</span>
          <span class="nav-count mono hidden" id="navCompBadge">0</span>
          <span class="nav-kbd mono">2</span>
        </button>

        <button type="button" class="nav-item" data-tab="midnight" onclick="switchTab('midnight')">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
          <span class="nav-label">复盘分析</span>
          <span class="nav-kbd mono">3</span>
        </button>

        <button type="button" class="nav-item" data-tab="archive" onclick="switchTab('archive')">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8v13H3V8"/><path d="M1 3h22v5H1z"/><path d="M10 12h4"/></svg>
          <span class="nav-label">本地备份</span>
          <span class="nav-count mono hidden" id="navArchiveBadge">0</span>
          <span class="nav-kbd mono">4</span>
        </button>

        <button type="button" class="nav-item" data-tab="settings" onclick="switchTab('settings')">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09c-.66 0-1.25.4-1.51 1z"/></svg>
          <span class="nav-label">设置</span>
          <span class="nav-kbd mono">5</span>
        </button>
      </nav>

      <div class="sidebar-footer">
        <div class="footer-status-row">
          <div class="runtime-pill" id="runtimePill" title="">
            <span class="runtime-dot" id="runtimeDot"></span>
            <span class="runtime-meta" id="runtimeText">连接中</span>
            <span class="mono" style="font-size:11px;color:var(--text-muted);" id="nextRunShort">-</span>
          </div>
          <button type="button" class="btn btn-icon" id="themeToggleBtn" onclick="toggleTheme()" aria-label="切换明暗主题" title="切换明暗主题">
            <svg id="themeIcon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>
          </button>
          <button type="button" class="btn btn-icon hidden" id="logoutBtn" onclick="logoutDashboard()" aria-label="退出登录" title="退出登录">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>
          </button>
        </div>
        <div class="footer-actions">
          <button type="button" class="btn hidden" id="openCloudBrowserBtn" onclick="openCloudBrowserModal()">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>
            云端浏览器
          </button>
          <button type="button" class="btn" onclick="openLogin()">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><path d="M14 14h3v3h-3zM20 14v3h-3M14 20h6"/></svg>
            扫码登录
          </button>
        </div>
      </div>
    </aside>

    <!-- Main Content Shell -->
    <div class="workspace-main">
      <header class="topbar">
        <div class="topbar-left">
          <span class="page-title" id="topbarTitle">概览</span>
          <span class="pill hidden" id="topbarModePill"></span>
          <span class="info-tip hidden" id="topbarInfoTip" tabindex="0" aria-label="说明" data-tip="">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>
          </span>
        </div>
        <div class="topbar-actions">
          <button type="button" class="btn btn-ghost" id="pauseResumeBtn" onclick="togglePause()">暂停</button>
          <button type="button" class="btn" id="todaySummaryBtn" onclick="openDailySummaryDrawer()">每日汇总</button>
          <button type="button" class="btn" id="fullScanBtn" onclick="runFullScan()">检查全部笔记</button>
          <button type="button" class="btn btn-primary" id="runNowBtn" onclick="runNow()">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="6 4 20 12 6 20 6 4"/></svg>
            立即检查
          </button>
        </div>
      </header>

      <div class="progress-rail" id="progressRail"></div>

      <main class="content">
        <!-- High-priority Alert Strip (only shown on PAUSED_AUTH) -->
        <div class="alert-strip hidden" id="authAlertStrip" role="alert">
          <div class="alert-strip-text">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
            <span id="authAlertText">需要登录或安全验证</span>
          </div>
          <button type="button" class="btn btn-danger" onclick="openLogin()">重新扫码登录</button>
        </div>

        <!-- Cloud Online Standby Box (only shown on local desktop when cloud server is running) -->
        <div class="cloud-strip hidden" id="cloudOnlineStrip" role="status">
          <div class="cloud-strip-text">
            <span class="cloud-strip-dot"></span>
            <span id="cloudOnlineText">云端运行中 · 本地已待机</span>
            <span class="info-tip" id="cloudOnlineTip" tabindex="0" aria-label="说明" data-tip="检测到云端服务器正在运行，已自动停止本地定时监控与倒计时，避免两端同时访问小红书触发风控">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>
            </span>
          </div>
          <div class="cloud-strip-actions">
            <button type="button" class="btn hidden" id="cloudExportCookieBtn" style="height:26px;font-size:12px;" onclick="exportCookies()">导出 Cookie</button>
            <button type="button" class="btn" id="cloudRestoreLocalBtn" style="height:26px;font-size:12px;" onclick="restoreLocalFromCloudStandby()">恢复本地</button>
            <button type="button" class="btn" style="height:26px;font-size:12px;" onclick="switchTab('settings')">云端同步</button>
          </div>
        </div>

        <!-- TAB 1: OVERVIEW -->
        <section id="tab-overview">
          <!-- Onboarding Empty State (only visible when targetProfileUrl is not configured) -->
          <div id="onboardingPanel" class="panel hidden" style="margin-bottom:16px;">
            <div class="empty-state">
              <div class="empty-icon">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="10"/><path d="M12 8v8M8 12h8"/></svg>
              </div>
              <div class="empty-title">配置目标账号开始监控</div>
              <div class="empty-actions">
                <button type="button" class="btn" onclick="openLogin()">1. 扫码登录小红书</button>
                <button type="button" class="btn btn-primary" onclick="switchTab('settings')">2. 填写主页链接</button>
              </div>
            </div>
          </div>

          <!-- Compact Profile Pulse Bar -->
          <div id="profileBar" class="profile-bar hidden">
            <div class="profile-left">
              <img id="ovAvatarImg" class="profile-avatar" src="" alt="账号头像" onclick="openSingleLightbox(this.src)" />
              <div style="min-width:0;">
                <div class="profile-title-row">
                  <span class="profile-name" id="ovNickname">-</span>
                  <span class="pill hidden" id="ovGenderPill"></span>
                  <span class="mono" style="font-size:11.5px;color:var(--text-muted);" id="ovRedId"></span>
                  <button type="button" class="pill ok" id="ovIpPill" style="cursor:pointer;" onclick="openArchiveSub('ip')"></button>
                  <button type="button" class="pill" id="ovAvatarPill" style="cursor:pointer;" onclick="openArchiveSub('avatars')"></button>
                  <button type="button" class="pill warn hidden" id="ovProfileChangePill" style="cursor:pointer;" onclick="openArchiveSub('profile')"></button>
                </div>
                <div style="font-size:12px;color:var(--text-secondary);margin-top:2px;" id="ovBioLine" class="hidden"></div>
                <div style="font-size:12px;color:var(--text-muted);margin-top:2px;" id="ovProgressLine"></div>
              </div>
            </div>
            <div class="profile-metrics">
              <div class="metric-chip">
                <span class="metric-chip-val num" id="ovFollows">0</span>
                <span class="metric-chip-lbl">关注</span>
              </div>
              <div class="metric-chip">
                <span class="metric-chip-val num" id="ovFans">0</span>
                <span class="metric-chip-lbl">粉丝</span>
              </div>
              <div class="metric-chip">
                <span class="metric-chip-val num" id="ovInteraction">0</span>
                <span class="metric-chip-lbl">获赞收藏</span>
              </div>
            </div>
          </div>

          <!-- Standalone Next Monitor Countdown Card -->
          <div id="nextRunCard" class="countdown-card">
            <div class="countdown-left">
              <span class="runtime-dot" id="cdDot"></span>
              <div style="min-width:0;">
                <div class="countdown-title-row">
                  <span class="countdown-label" id="cdLabel">下次监控</span>
                  <span class="mono countdown-clock" id="cdExactTime">--:--:--</span>
                  <span class="pill mono hidden" id="cdNextFullPill"></span>
                </div>
                <div class="countdown-sub" id="cdStatusLine">准备中...</div>
              </div>
            </div>
            <div class="countdown-right">
              <div class="countdown-timer mono" id="cdTimer">--:--</div>
              <div class="countdown-bar-track" aria-hidden="true">
                <div class="countdown-bar-fill" id="cdBarFill" style="width:0%;"></div>
              </div>
            </div>
          </div>

          <!-- 4-Column Linear KPI Strip -->
          <div class="kpi-grid">
            <button type="button" class="kpi-cell" onclick="openArchiveSub('notes')">
              <div class="kpi-head">
                <span>笔记备份</span>
                <span class="pill hidden" id="kpiDeletedNotesPill"></span>
              </div>
              <div class="kpi-val num" id="statNotes">0</div>
              <div class="kpi-sub" id="statNotesSub">已有 0</div>
            </button>

            <button type="button" class="kpi-cell" onclick="openArchiveSub('notes')">
              <div class="kpi-head">
                <span>评论备份</span>
                <span class="pill hidden" id="kpiDeletedCommsPill"></span>
              </div>
              <div class="kpi-val num" id="statComments">0</div>
              <div class="kpi-sub" id="statCommentsSub">正常 0</div>
            </button>

            <button type="button" class="kpi-cell" onclick="switchTab('comparisons')">
              <div class="kpi-head">
                <span>变动记录</span>
                <span class="pill hidden" id="kpiRecPill"></span>
              </div>
              <div class="kpi-val num" id="statComparisons">0</div>
              <div class="kpi-sub" id="statRecSub">改文 0 · 删帖 0</div>
            </button>

            <button type="button" class="kpi-cell" onclick="openArchiveSub('ip')">
              <div class="kpi-head">
                <span>当前 IP 属地</span>
                <span class="pill hidden" id="kpiIpChangePill"></span>
              </div>
              <div class="kpi-val" id="statCurrentIp" style="font-size:20px;">-</div>
              <div class="kpi-sub" id="statIpSub">本地记录 0 条</div>
            </button>
          </div>

          <!-- Live Activity Stream -->
          <div class="panel">
            <div class="list-header">
              <span>最新动态</span>
              <div style="display:flex;align-items:center;gap:8px;">
                <button type="button" class="btn btn-ghost" style="height:22px;padding:0 6px;font-size:11.5px;" onclick="switchTab('comparisons')">查看变动记录</button>
                <span class="mono" style="font-weight:400;color:var(--text-muted);" id="eventsCountLabel">0</span>
              </div>
            </div>
            <div id="eventsList"></div>
          </div>
        </section>

        <!-- TAB 2: COMPARISONS -->
        <section id="tab-comparisons" class="hidden">
          <div class="view-toolbar">
            <div class="segmented" id="compFilterSeg" role="tablist" aria-label="对比类型筛选">
              <button type="button" class="seg-btn active" value="ALL" onclick="setCompFilter('ALL', this)">全部</button>
              <button type="button" class="seg-btn" value="NOTE_DELETED" onclick="setCompFilter('NOTE_DELETED', this)">删帖</button>
              <button type="button" class="seg-btn" value="COMMENT_APPEARED" onclick="setCompFilter('COMMENT_APPEARED', this)">新评</button>
              <button type="button" class="seg-btn" value="COMMENT_DELETED" onclick="setCompFilter('COMMENT_DELETED', this)">删评</button>
              <button type="button" class="seg-btn" value="NOTE_EDITED" onclick="setCompFilter('NOTE_EDITED', this)">改文</button>
              <button type="button" class="seg-btn" value="AVATAR_CHANGED" onclick="setCompFilter('AVATAR_CHANGED', this)">头像</button>
              <button type="button" class="seg-btn" value="IP_CHANGED" onclick="setCompFilter('IP_CHANGED', this)">IP 变更</button>
              <button type="button" class="seg-btn" value="NICKNAME_CHANGED" onclick="setCompFilter('NICKNAME_CHANGED', this)">改名</button>
              <button type="button" class="seg-btn" value="GENDER_CHANGED" onclick="setCompFilter('GENDER_CHANGED', this)">性别</button>
              <button type="button" class="seg-btn" value="BIO_CHANGED" onclick="setCompFilter('BIO_CHANGED', this)">签名</button>
            </div>
          </div>
          <div id="comparisonsList" class="comp-list"></div>
        </section>

        <!-- TAB 3: REVIEW ANALYTICS (Extracted from Local Archive & Comparisons, Persisted in DB) -->
        <section id="tab-midnight" class="hidden">
          <div class="view-toolbar">
            <div class="segmented" id="profileRangeSeg" role="tablist" aria-label="复盘周期">
              <button type="button" class="seg-btn active" data-prange="7d" onclick="setProfileRange('7d', this)">近 7 天</button>
              <button type="button" class="seg-btn" data-prange="30d" onclick="setProfileRange('30d', this)">近 30 天</button>
              <button type="button" class="seg-btn" data-prange="all" onclick="setProfileRange('all', this)">全部</button>
            </div>
            <span class="pill accent mono hidden" id="profileSavedMetaPill"></span>
          </div>

          <div class="review-stack">
            <div class="review-two-col">
              <div class="panel">
                <div class="list-header">
                  <span>互动常客榜</span>
                  <span class="mono" style="font-weight:400;color:var(--text-muted);" id="profileCommentersCount">0</span>
                </div>
                <div style="overflow-x:auto;">
                  <table class="data-table mobile-commenters-table">
                    <thead>
                      <tr>
                        <th>评论者</th>
                        <th style="width:80px;">IP</th>
                        <th style="width:68px;">次数</th>
                        <th style="width:128px;">最近互动</th>
                      </tr>
                    </thead>
                    <tbody id="profileTopCommentersTbody"></tbody>
                  </table>
                </div>
              </div>

              <div class="panel">
                <div class="list-header">
                  <span>数据变化</span>
                  <span class="mono" style="font-weight:400;color:var(--text-muted);" id="profileIpCount">0</span>
                </div>
                <div id="profileIpFootprint" class="footprint-tags"></div>
                <div id="profileHabitsGrid" class="habit-grid"></div>
              </div>
            </div>

            <div class="panel">
              <div class="list-header">
                <span>高频互动作品</span>
                <span class="mono" style="font-weight:400;color:var(--text-muted);" id="profileTopNotesCount">0</span>
              </div>
              <div style="overflow-x:auto;">
                <table class="data-table mobile-notes-table">
                  <thead>
                    <tr>
                      <th>作品</th>
                      <th style="width:84px;">状态</th>
                      <th style="width:78px;">点赞</th>
                      <th style="width:78px;">期内评论</th>
                      <th style="width:78px;">编辑次数</th>
                    </tr>
                  </thead>
                  <tbody id="profileTopNotesTbody"></tbody>
                </table>
              </div>
            </div>
          </div>
        </section>

        <!-- TAB 4: LOCAL ARCHIVE -->
        <section id="tab-archive" class="hidden">
          <div class="view-toolbar">
            <div class="segmented" role="tablist" aria-label="备份分类">
              <button type="button" class="seg-btn active" data-sub="notes" onclick="openArchiveSub('notes')">
                全部作品 <span class="seg-count mono" id="subCountNotes">0</span>
              </button>
              <button type="button" class="seg-btn" data-sub="ip" onclick="openArchiveSub('ip')">
                IP 记录 <span class="seg-count mono" id="subCountIp">0</span>
              </button>
              <button type="button" class="seg-btn" data-sub="avatars" onclick="openArchiveSub('avatars')">
                头像记录 <span class="seg-count mono" id="subCountAvatars">0</span>
              </button>
              <button type="button" class="seg-btn" data-sub="profile" onclick="openArchiveSub('profile')">
                资料记录 <span class="seg-count mono" id="subCountProfile">0</span>
              </button>
            </div>

            <div id="archiveNotesControls" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <div class="segmented" aria-label="笔记筛选">
                <button type="button" class="seg-btn active" data-nfilter="ALL" onclick="setNoteFilter('ALL', this)">全部</button>
                <button type="button" class="seg-btn" data-nfilter="DELETED" onclick="setNoteFilter('DELETED', this)">已删</button>
                <button type="button" class="seg-btn" data-nfilter="EDITED" onclick="setNoteFilter('EDITED', this)">已编辑</button>
                <button type="button" class="seg-btn" data-nfilter="BASELINE" onclick="setNoteFilter('BASELINE', this)">已有作品</button>
                <button type="button" class="seg-btn" data-nfilter="NEW" onclick="setNoteFilter('NEW', this)">新发</button>
              </div>
              <div class="search-wrap">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/></svg>
                <input id="archiveSearchInput" class="search-input" type="search" placeholder="搜索作品..." aria-label="搜索备份作品" oninput="renderArchiveNotesGrid()" />
                <span class="search-kbd mono">/</span>
              </div>
            </div>
          </div>

          <!-- Sub-view A: Notes Grid -->
          <div id="archive-sub-notes">
            <div id="archiveNotesGrid" class="notes-grid"></div>
          </div>

          <!-- Sub-view B: IP History Table -->
          <div id="archive-sub-ip" class="hidden">
            <div class="panel">
              <div class="list-header">
                <span>IP 属地记录</span>
                <span class="pill" id="ipHistorySummaryBadge">当前：-</span>
              </div>
              <div style="overflow-x:auto;">
                <table class="data-table mobile-history-table">
                  <thead>
                    <tr>
                      <th style="width:104px;">状态</th>
                      <th style="width:92px;">来源</th>
                      <th style="width:200px;">属地</th>
                      <th style="width:160px;">记录时间</th>
                      <th>大概时间</th>
                    </tr>
                  </thead>
                  <tbody id="ipHistoryTbody"></tbody>
                </table>
              </div>
            </div>
          </div>

          <!-- Sub-view C: Avatar Archive -->
          <div id="archive-sub-avatars" class="hidden">
            <div id="avatarHistoryGrid" class="avatar-grid"></div>
          </div>

          <!-- Sub-view D: Profile Field History (Name / Gender / Bio) -->
          <div id="archive-sub-profile" class="hidden">
            <div class="report-kpi-row" id="profileCurrentStrip">
              <div class="mini-stat">
                <div class="mini-stat-lbl">当前名字</div>
                <div class="mini-stat-val" style="font-size:15px;" id="pfCurNickname">-</div>
              </div>
              <div class="mini-stat">
                <div class="mini-stat-lbl">当前性别</div>
                <div class="mini-stat-val" style="font-size:15px;" id="pfCurGender">未设置</div>
              </div>
              <div class="mini-stat" style="grid-column:span 2;">
                <div class="mini-stat-lbl">当前个性签名</div>
                <div class="mini-stat-val" style="font-size:13.5px;font-weight:500;" id="pfCurBio">（空白）</div>
              </div>
            </div>
            <div class="panel">
              <div class="list-header">
                <span>资料变更记录</span>
                <span class="pill" id="profileHistorySummaryBadge">0</span>
              </div>
              <div style="overflow-x:auto;">
                <table class="data-table mobile-history-table">
                  <thead>
                    <tr>
                      <th style="width:92px;">项目</th>
                      <th style="width:96px;">状态</th>
                      <th>内容</th>
                      <th style="width:160px;">记录时间</th>
                      <th style="width:240px;">大概时间</th>
                    </tr>
                  </thead>
                  <tbody id="profileHistoryTbody"></tbody>
                </table>
              </div>
            </div>
          </div>
        </section>

        <!-- TAB 5: SETTINGS -->
        <section id="tab-settings" class="hidden">
          <div class="settings-wrap">
            <div>
              <h2 class="settings-section-title">监控目标</h2>
              <div class="panel">
                <div class="settings-row">
                  <label class="settings-label" for="cfg_targetProfileUrl">
                    <span>主页链接</span>
                    <span class="info-tip" tabindex="0" data-tip="填入小红书个人主页完整链接，首次保存会自动备份全部笔记">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>
                    </span>
                  </label>
                  <input id="cfg_targetProfileUrl" class="input mono" placeholder="https://www.xiaohongshu.com/user/profile/..." />
                </div>
                <div class="settings-row">
                  <label class="settings-label" for="cfg_targetRemark">备注名</label>
                  <input id="cfg_targetRemark" class="input" placeholder="留空使用账号昵称" />
                </div>
              </div>
            </div>

            <div>
              <h2 class="settings-section-title">监控策略</h2>
              <div class="panel">
                <div class="settings-row">
                  <label class="settings-label" for="cfg_lightCheckMinMinutes">
                    <span>主页检查间隔（分钟）</span>
                    <span class="info-tip" tabindex="0" data-tip="平时仅刷目标主页 1 页，发现变动帖时当轮只进变动帖查详情">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>
                    </span>
                  </label>
                  <div class="range-pair">
                    <input id="cfg_lightCheckMinMinutes" type="number" min="1" class="input mono" aria-label="主页检查最小间隔" />
                    <span class="range-sep">~</span>
                    <input id="cfg_lightCheckMaxMinutes" type="number" min="1" class="input mono" aria-label="主页检查最大间隔" />
                  </div>
                </div>
                <div class="settings-row">
                  <label class="settings-label" for="cfg_fullScanMinMinutes">
                    <span>全部笔记间隔（分钟）</span>
                    <span class="info-tip" tabindex="0" data-tip="定期完整检查全部笔记的详情、评论与编辑时间">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>
                    </span>
                  </label>
                  <div class="range-pair">
                    <input id="cfg_fullScanMinMinutes" type="number" min="5" class="input mono" aria-label="全部笔记最小间隔" />
                    <span class="range-sep">~</span>
                    <input id="cfg_fullScanMaxMinutes" type="number" min="5" class="input mono" aria-label="全部笔记最大间隔" />
                  </div>
                </div>
                <div class="settings-row">
                  <label class="settings-label" for="cfg_burstMinMinutes">
                    <span>高频监控间隔（分钟）</span>
                    <span class="info-tip" tabindex="0" data-tip="发现监控范围内变动后切换为此随机间隔">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>
                    </span>
                  </label>
                  <div class="range-pair">
                    <input id="cfg_burstMinMinutes" type="number" min="1" class="input mono" aria-label="高频监控最小间隔" />
                    <span class="range-sep">~</span>
                    <input id="cfg_burstMaxMinutes" type="number" min="1" class="input mono" aria-label="高频监控最大间隔" />
                  </div>
                </div>
                <div class="settings-row">
                  <label class="settings-label" for="cfg_burstQuietChecksToRecover">
                    <span>高频恢复轮数</span>
                    <span class="info-tip" tabindex="0" data-tip="连续无新变动达到该轮数后自动恢复常态">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>
                    </span>
                  </label>
                  <input id="cfg_burstQuietChecksToRecover" type="number" min="1" max="10" class="input mono" />
                </div>
                <div class="settings-row">
                  <label class="settings-label" for="cfg_burstExtraRecentNotes">
                    <span>高频检查最新篇数</span>
                    <span class="info-tip" tabindex="0" data-tip="留空默认自动取现存总笔记数的一半（向上取整，如 15 篇取 8 篇），随总笔记数自动变化；手动填写则按指定篇数执行，且不能超过现存总笔记数">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>
                    </span>
                  </label>
                  <div class="settings-input-row">
                    <input id="cfg_burstExtraRecentNotes" type="number" min="0" class="input mono" placeholder="自动（现存笔记的一半）" oninput="onBurstExtraInput()" onblur="clampBurstExtraInput(true)" />
                    <button type="button" class="btn btn-ghost hidden" id="resetBurstExtraAutoBtn" onclick="resetBurstExtraAuto()" title="恢复自动取现存笔记的一半">自动</button>
                  </div>
                </div>
                <div class="settings-row">
                  <label class="settings-label" for="cfg_nightModeEnabled">
                    <span>夜间模式（00:00–07:00）</span>
                    <span class="info-tip" tabindex="0" data-tip="0 点到早 7 点每小时仅检查主页数据；若主页数据有变动，自动检查全部笔记并触发高频监控">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>
                    </span>
                  </label>
                  <select id="cfg_nightModeEnabled" class="select">
                    <option value="true">开启（每小时主页监控）</option>
                    <option value="false">关闭</option>
                  </select>
                </div>
                <div class="settings-row">
                  <label class="settings-label" for="cfg_nightModePushEnabled">
                    <span>夜间模式消息推送</span>
                    <span class="info-tip" tabindex="0" data-tip="默认开启；关闭后 00:00–07:00 期间发现变动仍会完整检查、触发高频并存入本地库，但不发送推送打扰">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>
                    </span>
                  </label>
                  <select id="cfg_nightModePushEnabled" class="select">
                    <option value="true">开启</option>
                    <option value="false">关闭（仅存本地库不推送）</option>
                  </select>
                </div>
                <div class="settings-row">
                  <label class="settings-label" for="cfg_likeChangeTriggersBurst">点赞变化触发高频</label>
                  <select id="cfg_likeChangeTriggersBurst" class="select">
                    <option value="true">开启</option>
                    <option value="false">关闭</option>
                  </select>
                </div>
              </div>
            </div>

            <div>
              <h2 class="settings-section-title">通知与浏览器</h2>
              <div class="panel">
                <div class="settings-row">
                  <label class="settings-label" for="cfg_barkKey">
                    <span>手机推送（Bark）</span>
                    <span class="info-tip" tabindex="0" data-tip="粘贴 Bark「服务器」页测试链接或 22 位 Key">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>
                    </span>
                  </label>
                  <div class="settings-input-row">
                    <input id="cfg_barkKey" class="input mono" placeholder="https://api.day.app/..." />
                    <button type="button" class="btn" id="testBarkBtn" onclick="testBark()">测试推送</button>
                  </div>
                </div>
                <div class="settings-row">
                  <label class="settings-label" for="cfg_qqMailUser">
                    <span>QQ 邮箱通知</span>
                    <span class="info-tip" tabindex="0" data-tip="填 QQ 号或完整 QQ 邮箱，与下方 16 位授权码同时填写后自动向该邮箱发送提示">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>
                    </span>
                  </label>
                  <div class="settings-input-row">
                    <input id="cfg_qqMailUser" class="input mono" placeholder="QQ 号或 QQ 邮箱（如 123456@qq.com）" />
                    <button type="button" class="btn" id="testQqMailBtn" onclick="testQqMail()">测试邮件</button>
                  </div>
                </div>
                <div class="settings-row">
                  <label class="settings-label" for="cfg_qqMailAuthCode">
                    <span>QQ 邮箱授权码</span>
                    <span class="info-tip" tabindex="0" data-tip="在 QQ 邮箱网页版「设置 → 账户」开启 POP3/SMTP 后生成的 16 位授权码，非 QQ 密码">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>
                    </span>
                  </label>
                  <div class="password-wrap">
                    <input id="cfg_qqMailAuthCode" type="password" autocomplete="off" class="input mono" placeholder="16 位 SMTP 授权码" />
                    <button type="button" class="password-eye-btn" onclick="togglePasswordVisibility('cfg_qqMailAuthCode', this)" aria-label="显示密码" aria-pressed="false" title="显示密码">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
                    </button>
                  </div>
                </div>
                <div class="settings-row">
                  <label class="settings-label" for="cfg_publicBaseUrl">
                    <span>外部访问地址</span>
                    <span class="info-tip" tabindex="0" data-tip="云端部署时选填（如 http://服务器IP:3000），Bark 与 QQ 邮箱通知中的直达链接将使用此地址；本地运行留空即可">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>
                    </span>
                  </label>
                  <input id="cfg_publicBaseUrl" class="input mono" placeholder="云端选填，如 http://服务器IP:3000" />
                </div>
                <div class="settings-row">
                  <span class="settings-label">
                    <span>账号登录</span>
                    <span class="info-tip" tabindex="0" data-tip="云服务器无桌面时可直接网页扫码，或在本地电脑扫码后导出 Cookie 粘贴到云端">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>
                    </span>
                  </span>
                  <div style="display:flex;gap:8px;flex-wrap:wrap;">
                    <button type="button" class="btn" onclick="openCloudLoginModal('qr', true)">网页扫码</button>
                    <button type="button" class="btn" id="exportCookieBtn" onclick="exportCookies()">导出 Cookie</button>
                    <button type="button" class="btn" onclick="openCloudLoginModal('cookie')">导入 Cookie</button>
                  </div>
                </div>
                <div class="settings-row">
                  <label class="settings-label" for="cfg_headless">浏览器窗口</label>
                  <select id="cfg_headless" class="select">
                    <option value="true">后台隐藏运行</option>
                    <option value="false">显示浏览器窗口</option>
                  </select>
                </div>
                <div class="settings-row">
                  <label class="settings-label" for="cfg_chromeExecutablePath">Chrome 路径</label>
                  <input id="cfg_chromeExecutablePath" class="input mono" />
                </div>
              </div>
            </div>

            <div id="cloudSyncSection">
              <h2 class="settings-section-title">云端数据同步</h2>
              <div class="panel">
                <div class="settings-row">
                  <label class="settings-label" for="cfg_cloudSyncUrl">
                    <span>云端地址</span>
                    <span class="info-tip" tabindex="0" data-tip="填写云端控制台地址（如 http://服务器IP:3000）；同步会一并整合双方历史图文、数据库记录及监控目标/推送/频率配置（自动隔离本机浏览器路径、端口与密码）">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>
                    </span>
                  </label>
                  <input id="cfg_cloudSyncUrl" class="input mono" placeholder="http://服务器IP:3000" />
                </div>
                <div class="settings-row">
                  <label class="settings-label" for="cfg_cloudSyncPassword">
                    <span>云端密码</span>
                    <span class="info-tip" tabindex="0" data-tip="云端 .env 中配置的 WEB_PASSWORD；若云端未设置密码则留空">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>
                    </span>
                  </label>
                  <div class="password-wrap">
                    <input id="cfg_cloudSyncPassword" type="password" autocomplete="off" class="input mono" placeholder="云端访问密码（未设可留空）" />
                    <button type="button" class="password-eye-btn" onclick="togglePasswordVisibility('cfg_cloudSyncPassword', this)" aria-label="显示密码" aria-pressed="false" title="显示密码">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
                    </button>
                  </div>
                </div>
                <div class="settings-row">
                  <span class="settings-label">
                    <span>一键合并同步</span>
                    <span class="info-tip" tabindex="0" data-tip="双向合并会自动把本地的目标链接、推送、频率配置与历史图文整合到云端，同时拉回云端新数据；空白一方绝不会覆盖已配置的一方">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>
                    </span>
                  </span>
                  <div style="display:flex;flex-direction:column;gap:8px;">
                    <div style="display:flex;gap:8px;flex-wrap:wrap;">
                      <button type="button" class="btn btn-primary" id="syncBothBtn" onclick="runCloudSync('BOTH')">双向合并</button>
                      <button type="button" class="btn" id="syncPushBtn" onclick="runCloudSync('PUSH')">本地 → 云端</button>
                      <button type="button" class="btn" id="syncPullBtn" onclick="runCloudSync('PULL')">云端 → 本地</button>
                    </div>
                    <div id="syncStatusLine" class="hidden" style="font-size:12px;color:var(--text-secondary);"></div>
                  </div>
                </div>
              </div>
            </div>

            <div style="display:flex;justify-content:flex-end;gap:8px;">
              <button type="button" class="btn btn-primary" id="saveSettingsBtn" onclick="handleSaveSettingsClick()">保存设置</button>
            </div>
          </div>
        </section>
      </main>
    </div>
  </div>

  <!-- Slide-Over Daily Summary Mini-Calendar Drawer -->
  <div id="dailySummaryDrawer" class="drawer-mask hidden" role="dialog" aria-modal="true" aria-label="每日汇总" onclick="if(event.target===this)closeDailySummaryDrawer()">
    <div class="drawer-panel drawer-panel-wide">
      <div class="drawer-header">
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;min-width:0;">
          <div style="font-size:14px;font-weight:600;">每日汇总</div>
          <div style="display:inline-flex;align-items:center;gap:4px;">
            <button type="button" class="btn btn-ghost btn-icon" style="width:24px;height:24px;" onclick="stepCalendarMonth(-1)" aria-label="上个月" title="上个月">‹</button>
            <span class="mono" id="calMonthLabel" style="font-size:12.5px;min-width:66px;text-align:center;">-</span>
            <button type="button" class="btn btn-ghost btn-icon" style="width:24px;height:24px;" onclick="stepCalendarMonth(1)" aria-label="下个月" title="下个月">›</button>
          </div>
          <button type="button" class="btn btn-ghost" style="height:24px;font-size:11.5px;" onclick="jumpCalendarToday()">今天</button>
        </div>
        <button type="button" class="btn btn-ghost btn-icon" onclick="closeDailySummaryDrawer()" aria-label="关闭每日汇总">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
        </button>
      </div>
      <div class="drawer-body">
        <div class="mini-cal-card">
          <div class="mini-cal-bar">
            <span>按日查看</span>
            <span class="mono" id="calMonthSummary">-</span>
          </div>
          <div class="cal-weekdays">
            <div class="cal-weekday">一</div>
            <div class="cal-weekday">二</div>
            <div class="cal-weekday">三</div>
            <div class="cal-weekday">四</div>
            <div class="cal-weekday">五</div>
            <div class="cal-weekday">六</div>
            <div class="cal-weekday">日</div>
          </div>
          <div id="reviewCalendarGrid" class="review-cal-grid"></div>
        </div>

        <div class="daily-day-head">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <span class="mono" style="font-size:14.5px;font-weight:600;" id="dailyDetailDateTitle">-</span>
            <span class="pill" id="dailyDetailStatusPill">-</span>
          </div>
          <span class="mono" style="font-size:11.5px;color:var(--text-muted);" id="dailyUpdatedAtHint"></span>
        </div>

        <div id="dailyProfileCard" class="daily-profile-card"></div>

        <div class="panel">
          <div class="list-header">
            <span>24 小时活动分布</span>
            <div style="display:flex;align-items:center;gap:6px;">
              <button type="button" class="btn btn-ghost hidden" id="dailyClearHourBtn" style="height:22px;padding:0 8px;font-size:11px;" onclick="selectDailyHour(null)">查看全天</button>
              <span class="pill mono" id="dailyPeakHourPill">-</span>
            </div>
          </div>
          <div id="dailyHourlyBars" class="hourly-bars drawer-hourly-bars"></div>
        </div>

        <div class="panel">
          <div class="list-header">
            <span id="dailyTimelineTitle">当日动态</span>
            <span class="mono" style="font-weight:400;color:var(--text-muted);" id="dailyTimelineCount">0</span>
          </div>
          <div id="dailyActivityTimeline" class="event-list"></div>
        </div>
      </div>
    </div>
  </div>

  <!-- Slide-Over Note Detail Drawer -->
  <div id="noteDrawer" class="drawer-mask drawer-top hidden" role="dialog" aria-modal="true" aria-label="作品存档详情" onclick="if(event.target===this)closeDrawer()">
    <div class="drawer-panel">
      <div class="drawer-header">
        <div style="min-width:0;">
          <div style="font-size:14px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" id="drawerTitle">作品详情</div>
        </div>
        <button type="button" class="btn btn-ghost btn-icon" onclick="closeDrawer()" aria-label="关闭详情">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
        </button>
      </div>
      <div class="drawer-body" id="drawerBody"></div>
    </div>
  </div>

  <!-- Confirmation Dialog for High-Impact Changes -->
  <div id="confirmDialog" class="dialog-mask hidden" role="dialog" aria-modal="true" aria-labelledby="confirmTitle" onclick="if(event.target===this)closeConfirm(false)">
    <div class="dialog-box">
      <div class="dialog-head-row">
        <div class="dialog-title" id="confirmTitle">确认变更</div>
        <span class="info-tip hidden" id="confirmInfoTip" tabindex="0" aria-label="详细说明" data-tip="">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>
        </span>
      </div>
      <div class="dialog-desc" id="confirmDesc"></div>
      <div class="dialog-actions">
        <button type="button" class="btn" onclick="closeConfirm(false)">取消</button>
        <button type="button" class="btn btn-danger" id="confirmOkBtn" onclick="closeConfirm(true)">确认执行</button>
      </div>
    </div>
  </div>

  <!-- Cloud Web QR Login & Cookie Sync Modal -->
  <div id="cloudLoginModal" class="dialog-mask hidden" role="dialog" aria-modal="true" aria-labelledby="cloudLoginTitle" onclick="if(event.target===this)closeCloudLoginModal()">
    <div id="cloudLoginDialogBox" class="dialog-box cloud-dialog-box">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;">
        <div class="dialog-head-row">
          <div class="dialog-title" id="cloudLoginTitle">小红书登录</div>
          <span class="info-tip" tabindex="0" aria-label="登录说明" data-tip="建议使用小红书小白号扫码；如遇异地验证可切换「网页手动操作」点击页面并输入验证码；也可从本地导出 Cookie 粘贴导入">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>
          </span>
        </div>
        <button type="button" class="btn btn-ghost btn-icon" onclick="closeCloudLoginModal()" aria-label="关闭登录窗口">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
        </button>
      </div>
      <div class="segmented" id="cloudLoginTabs">
        <button type="button" class="seg-btn active" data-cltab="qr" onclick="switchCloudLoginTab('qr')">网页扫码</button>
        <button type="button" class="seg-btn" data-cltab="cookie" onclick="switchCloudLoginTab('cookie')">导入 Cookie</button>
      </div>
      <div id="cloudLoginQrPane" style="display:flex;flex-direction:column;gap:12px;">
        <div id="qrCompactView" style="display:flex;flex-direction:column;gap:12px;">
          <div class="qr-stage">
            <img id="qrPreviewImg" class="hidden" src="" alt="小红书登录二维码" />
            <div id="qrStatusText" style="font-size:12.5px;color:var(--text-secondary);line-height:1.5;">点击「获取二维码」开始登录</div>
          </div>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
            <button type="button" class="btn" id="openFullLoginViewBtn" onclick="toggleFullLoginView(true)">网页手动操作</button>
            <div style="display:flex;gap:8px;">
              <button type="button" class="btn" onclick="closeCloudLoginModal()">取消</button>
              <button type="button" class="btn btn-primary" id="startQrBtn" onclick="startWebQrLogin()">获取二维码</button>
            </div>
          </div>
        </div>
        <div id="qrFullInteractiveView" class="hidden" style="display:flex;flex-direction:column;gap:10px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
            <span id="fullLoginStatusText" style="font-size:12px;color:var(--text-secondary);"></span>
            <div style="display:flex;gap:6px;">
              <button type="button" class="btn" onclick="sendRemoteRefresh()">刷新画面</button>
              <button type="button" class="btn" onclick="toggleFullLoginView(false)">返回扫码</button>
            </div>
          </div>
          <div class="remote-screen-wrap" id="remoteScreenWrap">
            <img id="fullLoginPreviewImg" class="remote-screen-img hidden" src="" alt="完整登录页画面" draggable="false" ondragstart="return false;" onclick="handleRemoteScreenClick(event)" />
            <div id="fullLoginLoadingText" style="font-size:12.5px;color:var(--text-muted);">正在加载页面...</div>
            <span id="remoteClickDot" class="remote-click-dot hidden"></span>
          </div>
          <div class="remote-kbd-bar">
            <input id="remoteKeyboardInput" type="text" autocomplete="off" class="input mono" aria-label="远程键盘输入" placeholder="输入验证码或文字，回车发送" onkeydown="handleRemoteKbdKeydown(event)" />
            <div class="remote-kbd-actions">
              <button type="button" class="btn btn-primary" id="remoteSendTextBtn" onclick="sendRemoteTypedText()">发送</button>
              <button type="button" class="btn" onclick="sendRemoteKey('Backspace')">退格</button>
              <button type="button" class="btn" onclick="sendRemoteKey('Enter')">回车</button>
            </div>
          </div>
        </div>
      </div>
      <div id="cloudLoginCookiePane" class="hidden" style="display:flex;flex-direction:column;gap:12px;">
        <textarea id="cookieImportInput" class="cookie-textarea" aria-label="Cookie 内容" placeholder="粘贴 Cookie 内容"></textarea>
        <div class="dialog-actions">
          <button type="button" class="btn" onclick="closeCloudLoginModal()">取消</button>
          <button type="button" class="btn btn-primary" id="importCookieBtn" onclick="importCookies()">导入</button>
        </div>
      </div>
    </div>
  </div>

  <!-- Cloud Interactive Remote Browser Modal (only shown in cloud deployment) -->
  <div id="cloudBrowserModal" class="dialog-mask hidden" role="dialog" aria-modal="true" aria-labelledby="cbTitle" onclick="if(event.target===this)closeCloudBrowserModal()">
    <div class="dialog-box cb-dialog-box">
      <div class="cb-header">
        <div class="cb-header-title">
          <span class="dialog-title" id="cbTitle">云端浏览器</span>
          <span class="info-tip" tabindex="0" aria-label="使用说明" data-tip="复用监控小号登录态浏览、评论与发帖；定时检查前 30 秒预警，检查期间自动切为仅观看，结束后弹窗选择回到首页或留在本页；点击「发帖」进入图文发布页后自动解锁「上传图片」（单张 ≤ 20MB，单次总计 ≤ 100MB，仅内存转发不在云端留存）">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>
          </span>
          <span class="pill" id="cbModePill">连接中</span>
          <span class="pill mono" id="cbCountdownPill">距下次监控 --:--</span>
        </div>
        <div class="cb-header-actions">
          <button type="button" class="btn cb-hdr-btn" id="cbFullScanBtn" onclick="runFullScan()">检查全部笔记</button>
          <button type="button" class="btn btn-primary cb-hdr-btn" id="cbRunNowBtn" onclick="runNow()">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="6 4 20 12 6 20 6 4"/></svg>
            立即检查
          </button>
        </div>
        <button type="button" class="btn btn-ghost btn-icon cb-close-btn" onclick="closeCloudBrowserModal()" aria-label="关闭云端浏览器">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
        </button>
      </div>

      <div id="cbBanner" class="cb-banner hidden" role="status"></div>

      <div class="cb-toolbar">
        <div class="cb-toolbar-left">
          <button type="button" class="btn cb-ctl" onclick="cbSendAction({ type: 'back' })">后退</button>
          <button type="button" class="btn cb-ctl" onclick="cbSendAction({ type: 'refresh' })">刷新</button>
          <button type="button" class="btn cb-ctl" onclick="cbNavigate('https://www.xiaohongshu.com/explore')">首页</button>
        </div>
        <div class="cb-toolbar-right">
          <button type="button" class="btn cb-ctl" onclick="cbNavigate('https://creator.xiaohongshu.com/publish/publish?target=image')">发帖</button>
          <input id="cbFileInput" type="file" class="hidden" accept="image/*" multiple onchange="handleCbFileUpload(event)" />
          <button type="button" class="btn cb-upload-btn" id="cbUploadBtn" disabled title="点击「发帖」进入图文发布页后可用" onclick="triggerCbFilePicker()">上传图片</button>
        </div>
      </div>

      <div class="remote-screen-wrap" id="cbScreenWrap" onwheel="handleCbScreenWheel(event)">
        <span id="cbSpectateBadge" class="pill accent cb-spectate-badge hidden"><span class="pill-dot"></span>正在自动检查 · 暂不可操作</span>
        <img id="cbPreviewImg" class="remote-screen-img hidden" alt="云端小红书实时画面" draggable="false" ondragstart="return false;" onclick="handleCbScreenClick(event)" />
        <div id="cbLoadingText" style="font-size:12.5px;color:var(--text-muted);">正在连接...</div>
        <span id="cbClickDot" class="remote-click-dot hidden"></span>
      </div>

      <div class="remote-kbd-bar cb-kbd-bar">
        <input id="cbKeyboardInput" type="text" autocomplete="off" class="input cb-ctl" aria-label="云端浏览器输入" placeholder="输入文字，回车发送" onkeydown="handleCbKbdKeydown(event)" />
        <div class="cb-kbd-actions">
          <button type="button" class="btn btn-primary cb-ctl" onclick="cbSendTypedText()">发送</button>
          <button type="button" class="btn cb-ctl" onclick="cbSendAction({ type: 'key', key: 'Backspace' })">退格</button>
          <button type="button" class="btn cb-ctl" onclick="cbSendAction({ type: 'key', key: 'Enter' })">回车</button>
          <button type="button" class="btn cb-ctl" onclick="cbScrollStep(-480)">上滚</button>
          <button type="button" class="btn cb-ctl" onclick="cbScrollStep(480)">下滚</button>
        </div>
      </div>
    </div>
  </div>

  <!-- Post-Patrol Destination Prompt Modal -->
  <div id="cbPostPatrolDialog" class="dialog-mask hidden" style="z-index:98;" role="dialog" aria-modal="true" aria-labelledby="cbPostPatrolTitle">
    <div class="dialog-box">
      <div class="dialog-head-row">
        <div class="dialog-title" id="cbPostPatrolTitle">检查已完成</div>
        <span class="info-tip" tabindex="0" aria-label="说明" data-tip="「回到首页」打开小红书首页；「留在本页」打开被监控账号主页并回到页头">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>
        </span>
      </div>
      <div class="dialog-desc" id="cbPostPatrolDesc">选择继续浏览的页面</div>
      <div class="dialog-actions">
        <button type="button" class="btn btn-ghost" onclick="closeCloudBrowserModal()">关闭</button>
        <button type="button" class="btn" id="cbGoHomeBtn" onclick="choosePostPatrolDestination('home')">回到首页</button>
        <button type="button" class="btn btn-primary" id="cbStayMonitoredBtn" onclick="choosePostPatrolDestination('monitored')">留在本页</button>
      </div>
    </div>
  </div>

  <!-- Full-screen Lightbox -->
  <div id="lightbox" class="lightbox-mask hidden" role="dialog" aria-modal="true" aria-label="图片预览" onclick="if(event.target===this)closeLightbox()">
    <div class="lightbox-bar">
      <span class="pill mono" id="lightboxCounter" style="background:rgba(17,18,22,0.85);color:#fff;"></span>
      <a id="lightboxOpenRaw" class="btn" href="#" target="_blank" style="text-decoration:none;">原图 ↗</a>
      <button type="button" class="btn btn-icon" onclick="closeLightbox()" aria-label="关闭预览">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
      </button>
    </div>
    <button type="button" class="lightbox-nav lightbox-prev hidden" id="lightboxPrev" onclick="stepLightbox(-1)" aria-label="上一张">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="15 18 9 12 15 6"/></svg>
    </button>
    <img id="lightboxImg" class="lightbox-img" src="" alt="原图预览" />
    <button type="button" class="lightbox-nav lightbox-next hidden" id="lightboxNext" onclick="stepLightbox(1)" aria-label="下一张">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 18 15 12 9 6"/></svg>
    </button>
  </div>

  <!-- Toast Stack -->
  <div id="toastStack" class="toast-stack" aria-live="polite"></div>

  <!-- Global Floating Tooltip (avoids panel/table overflow clipping) -->
  <div id="floatingTip" class="floating-tip" role="tooltip"></div>

  <script>
    let currentState = null;
    let activeTab = 'overview';
    let activeCompFilter = 'ALL';
    let activeArchiveSub = 'notes';
    let activeProfileRange = '7d';
    let selectedReviewDate = '';
    let calendarMonthKey = '';
    let selectedDailyHour = null;
    let cachedDailyReport = null;
    let activeNoteFilter = 'ALL';
    let cachedNotes = [];
    let lightboxImages = [];
    let cloudLoginPollTimer = null;
    let cloudLoginTab = 'qr';
    let qrFullViewActive = false;
    let qrViewportW = 1366;
    let qrViewportH = 880;
    let qrSessionActive = false;
    let qrStartRequestPending = false;
    let cloudSyncPollTimer = null;
    let lightboxIndex = 0;
    let lightboxRegistry = {};
    let lightboxGroupSeq = 0;
    let pendingConfirmResolve = null;

    function registerLightboxGroup(urls) {
      const key = 'lb_' + (++lightboxGroupSeq);
      lightboxRegistry[key] = urls || [];
      return key;
    }

    function openLightboxGroup(key, idx) {
      const urls = lightboxRegistry[key];
      if (urls && urls.length) openLightbox(urls, idx);
    }

    const TAB_META = {
      overview: { title: '概览', tip: '' },
      comparisons: { title: '变动记录', tip: '记录删帖、改文、新评论、删评论、换头像、IP 及资料变动的大概时间与前后内容' },
      midnight: { title: '复盘分析', tip: '从本地备份与变动记录自动提取并持久化存档，每次检查主页或笔记后自动更新' },
      archive: { title: '本地备份', tip: '所有笔记图片、评论、头像、IP 与资料记录均保存在本地，原帖删除后仍可随时查看' },
      settings: { title: '设置', tip: '' }
    };

    const EVENT_LABELS = {
      BASELINE_READY: ['首次备份', 'ok'],
      NEW_NOTE: ['新发笔记', 'accent'],
      NOTE_UPDATED: ['修改笔记', 'warn'],
      NOTE_SUSPECTED: ['疑似隐藏', 'warn'],
      NOTE_DELETED: ['删除笔记', 'danger'],
      NOTE_RESTORED: ['恢复显示', 'ok'],
      NOTE_LIKE_CHANGED: ['赞藏变动', 'accent'],
      NEW_COMMENT: ['新增评论', 'accent'],
      COMMENT_DELETED: ['删除评论', 'danger'],
      AVATAR_CHANGED: ['更换头像', 'warn'],
      IP_CHANGED: ['IP 变更', 'warn'],
      NICKNAME_CHANGED: ['名字变更', 'warn'],
      GENDER_CHANGED: ['性别变更', 'warn'],
      BIO_CHANGED: ['签名变更', 'warn'],
      FOLLOWS_CHANGED: ['关注变动', 'accent'],
      FANS_CHANGED: ['粉丝变动', 'accent'],
      INTERACTION_CHANGED: ['赞藏变动', 'accent'],
      DAILY_REPORT: ['每日汇总', 'ok'],
      TIME_REVIEW_ALERT: ['时间偏差', 'warn'],
      SYSTEM_ALERT: ['系统提醒', 'danger']
    };

    const MODE_LABELS = {
      IDLE: ['未设置目标', ''],
      NORMAL: ['正常监控', 'ok'],
      NIGHT: ['夜间模式', 'accent'],
      BURST: ['高频监控', 'warn'],
      RUNNING: ['检查中', 'accent'],
      PAUSED_MANUAL: ['已暂停', 'danger'],
      PAUSED_AUTH: ['需要登录', 'danger'],
      PAUSED_CLOUD_ONLINE: ['云端在线', 'ok']
    };

    let serverClockOffsetMs = 0;
    let serverClockCalibrated = false;
    let lastAutoTriggeredTarget = '';
    let lastActiveTargetUid = '';
    let lastSeenDataVersion = '';
    const CLOUD_OVERRIDE_SESSION_KEY = 'xhs-cloud-local-override-active';
    let hasCheckedInitialCloudOverride = false;
    let cbOpen = false;
    let cbOpening = false;
    let cbPollTimer = null;
    let cbState = null;
    let cbLastRenderedSeq = 0;
    let cbStateGen = 0;
    let cbFrameBlobUrl = '';
    let cbFrameFetchSeq = 0;
    let cbChoosingDestination = false;
    let cbWheelAccumY = 0;
    let cbWheelFlushTimer = null;
    let cbWheelLastPos = { x: 683, y: 440 };
    let cbActionBusy = false;
    let cbPendingAction = null;

    function syncServerClockOffset(serverNowIso, reqStartedAt, allowDriftAdjust) {
      if (!serverNowIso) return;
      const srvMs = Date.parse(serverNowIso);
      if (isNaN(srvMs)) return;
      const nowMs = Date.now();
      const localRefMs = reqStartedAt && nowMs >= reqStartedAt
        ? reqStartedAt + Math.round((nowMs - reqStartedAt) / 2)
        : nowMs;
      const nextOffset = srvMs - localRefMs;
      if (!serverClockCalibrated || (allowDriftAdjust && Math.abs(nextOffset - serverClockOffsetMs) > 5000)) {
        serverClockOffsetMs = nextOffset;
        serverClockCalibrated = true;
      }
    }

    function fmtClockHMS(iso) {
      if (!iso) return '--:--:--';
      const d = new Date(iso);
      if (isNaN(d.getTime())) return '--:--:--';
      const p = function(n) { return String(n).padStart(2, '0'); };
      return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
    }

    function fmtCountdown(ms) {
      const totalSec = Math.max(0, Math.ceil(ms / 1000));
      const h = Math.floor(totalSec / 3600);
      const m = Math.floor((totalSec % 3600) / 60);
      const s = totalSec % 60;
      const p = function(n) { return String(n).padStart(2, '0'); };
      return h > 0 ? (h + ':' + p(m) + ':' + p(s)) : (p(m) + ':' + p(s));
    }

    function tickCountdown() {
      const card = document.getElementById('nextRunCard');
      const dot = document.getElementById('cdDot');
      const lbl = document.getElementById('cdLabel');
      const exactEl = document.getElementById('cdExactTime');
      const subEl = document.getElementById('cdStatusLine');
      const timerEl = document.getElementById('cdTimer');
      const barEl = document.getElementById('cdBarFill');
      const sideShort = document.getElementById('nextRunShort');
      if (!currentState || !currentState.status || !card) return;
      if (cbOpen) updateCloudBrowserCountdownUi();

      const st = currentState.status;
      const cfg = currentState.config || {};
      const mInfo = MODE_LABELS[st.mode] || [st.mode, ''];

      if (st.isRunningNow) {
        card.classList.add('running');
        dot.className = 'runtime-dot running';
        lbl.textContent = '正在监控';
        exactEl.textContent = '检查全部笔记';
        subEl.textContent = st.progressText || '正在检查账号资料与全部笔记...';
        timerEl.textContent = '运行中';
        timerEl.className = 'countdown-timer mono accent';
        barEl.className = 'countdown-bar-fill indeterminate';
        if (sideShort) sideShort.textContent = '运行中';
        return;
      }

      card.classList.remove('running');
      barEl.className = 'countdown-bar-fill';
      const nextFullPill = document.getElementById('cdNextFullPill');

      if (st.mode === 'PAUSED_CLOUD_ONLINE') {
        dot.className = 'runtime-dot ok';
        lbl.textContent = '云端服务器在线';
        exactEl.textContent = '本地已待机';
        subEl.textContent = st.progressText || '云端正在运行，本地定时检查已暂停';
        timerEl.textContent = '云端运行中';
        timerEl.className = 'countdown-timer mono muted';
        barEl.style.width = '0%';
        if (nextFullPill) nextFullPill.classList.add('hidden');
        if (sideShort) sideShort.textContent = '待机';
        return;
      }

      if (st.mode === 'PAUSED_MANUAL' || st.mode === 'PAUSED_AUTH' || st.mode === 'IDLE' || !st.nextRunAt) {
        dot.className = 'runtime-dot ' + (mInfo[1] || '');
        lbl.textContent = '下次监控';
        exactEl.textContent = st.mode === 'IDLE' ? '未设置目标' : (st.mode === 'PAUSED_AUTH' ? '需要重新登录' : '已暂停');
        subEl.textContent = st.progressText || '';
        timerEl.textContent = '--:--';
        timerEl.className = 'countdown-timer mono muted';
        barEl.style.width = '0%';
        if (nextFullPill) nextFullPill.classList.add('hidden');
        if (sideShort) sideShort.textContent = st.mode === 'IDLE' ? '-' : '暂停';
        return;
      }

      const targetMs = new Date(st.nextRunAt).getTime();
      const nowSynced = Date.now() + serverClockOffsetMs;
      const remainMs = targetMs - nowSynced;
      const fallbackDelayMs =
        (st.mode === 'BURST'
          ? (cfg.burstMinMinutes || 5)
          : st.mode === 'NIGHT'
          ? 60
          : (cfg.lightCheckMinMinutes || 15)) * 60000;
      const totalMs = Math.max(1000, st.nextRunDelayMs || fallbackDelayMs);

      const kindLabelMap = {
        BASELINE: '首次备份',
        PROFILE_LIGHT: '下次主页检查',
        NIGHT_PROFILE: '夜间主页监控',
        FULL_SCAN: '下次全部笔记',
        BURST_CHECK: '下次高频监控',
        MIDNIGHT_RECONCILE: '时间补全'
      };
      dot.className = 'runtime-dot ' + (mInfo[1] || 'ok');
      lbl.textContent = (st.nextRunKind && kindLabelMap[st.nextRunKind]) || (st.mode === 'BURST' ? '下次高频监控' : (st.mode === 'NIGHT' ? '夜间主页监控' : '下次监控'));
      exactEl.textContent = fmtClockHMS(st.nextRunAt);

      if (nextFullPill) {
        if (st.nextRunKind === 'PROFILE_LIGHT' && st.nextFullScanAt) {
          nextFullPill.textContent = '全部 ' + fmtClockHMS(st.nextFullScanAt).slice(0, 5);
          nextFullPill.classList.remove('hidden');
        } else {
          nextFullPill.classList.add('hidden');
        }
      }

      if (remainMs <= 0) {
        subEl.textContent = '倒计时结束，正在自动开始监控...';
        timerEl.textContent = '00:00';
        timerEl.className = 'countdown-timer mono accent';
        barEl.style.width = '100%';
        if (sideShort) sideShort.textContent = '00:00';

        // 时间一到：前端立即刷新并在超过 1.5 秒仍未启动时主动触发保底运行
        if (
          remainMs <= -1500 &&
          lastAutoTriggeredTarget !== st.nextRunAt &&
          !(st.mode && st.mode.startsWith('PAUSED'))
        ) {
          lastAutoTriggeredTarget = st.nextRunAt;
          fetch('/api/actions/run-now', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ fullScan: st.nextRunKind === 'FULL_SCAN', autoCountdownFallback: true })
          }).then(function() { setTimeout(loadOverview, 400); }).catch(function() {});
        } else {
          loadOverview();
        }
        return;
      }

      const text = fmtCountdown(remainMs);
      const pct = Math.max(0, Math.min(100, ((totalMs - remainMs) / totalMs) * 100));
      subEl.textContent = st.progressText || '倒计时结束后自动开始';
      timerEl.textContent = text;
      timerEl.className = 'countdown-timer mono';
      barEl.style.width = pct.toFixed(1) + '%';
      if (sideShort) sideShort.textContent = text;
    }

    function esc(s) {
      return String(s ?? '').replace(/[&<>"']/g, function(m) {
        return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m];
      });
    }

    function fmtTime(iso) {
      if (!iso) return '-';
      const d = new Date(iso);
      if (isNaN(d.getTime())) return String(iso);
      const p = function(n) { return String(n).padStart(2, '0'); };
      return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
    }

    function showToast(message, type) {
      const stack = document.getElementById('toastStack');
      const el = document.createElement('div');
      el.className = 'toast ' + (type || '');
      el.innerHTML = '<span class="toast-dot"></span><span>' + esc(message) + '</span>';
      stack.appendChild(el);
      setTimeout(function() {
        el.style.opacity = '0';
        el.style.transform = 'translateY(6px)';
        el.style.transition = 'opacity 0.2s, transform 0.2s';
        setTimeout(function() { el.remove(); }, 220);
      }, 3400);
    }

    function askConfirm(title, desc, okLabel, tip) {
      document.getElementById('confirmTitle').textContent = title;
      document.getElementById('confirmDesc').textContent = desc;
      document.getElementById('confirmOkBtn').textContent = okLabel || '确认';
      const tipEl = document.getElementById('confirmInfoTip');
      if (tipEl) {
        if (tip) {
          tipEl.setAttribute('data-tip', tip);
          tipEl.classList.remove('hidden');
        } else {
          tipEl.setAttribute('data-tip', '');
          tipEl.classList.add('hidden');
        }
      }
      document.getElementById('confirmDialog').classList.remove('hidden');
      return new Promise(function(resolve) { pendingConfirmResolve = resolve; });
    }

    function closeConfirm(result) {
      document.getElementById('confirmDialog').classList.add('hidden');
      if (pendingConfirmResolve) {
        const fn = pendingConfirmResolve;
        pendingConfirmResolve = null;
        fn(Boolean(result));
      }
    }

    function initTheme() {
      const saved = localStorage.getItem('xhs-monitor-theme') || 'dark';
      applyTheme(saved);
    }

    function applyTheme(theme) {
      const t = theme === 'light' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', t);
      localStorage.setItem('xhs-monitor-theme', t);
      const icon = document.getElementById('themeIcon');
      if (icon) {
        icon.innerHTML = t === 'dark'
          ? '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>'
          : '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>';
      }
    }

    function toggleTheme() {
      const cur = document.documentElement.getAttribute('data-theme') || 'dark';
      applyTheme(cur === 'dark' ? 'light' : 'dark');
    }

    function switchTab(name) {
      activeTab = name;
      document.querySelectorAll('section[id^="tab-"]').forEach(function(el) {
        el.classList.add('hidden');
      });
      const target = document.getElementById('tab-' + name);
      if (target) target.classList.remove('hidden');

      document.querySelectorAll('.nav-item').forEach(function(btn) {
        btn.classList.toggle('active', btn.dataset.tab === name);
      });

      const meta = TAB_META[name] || { title: name, tip: '' };
      document.getElementById('topbarTitle').textContent = meta.title;
      const tipEl = document.getElementById('topbarInfoTip');
      if (meta.tip) {
        tipEl.setAttribute('data-tip', meta.tip);
        tipEl.classList.remove('hidden');
      } else {
        tipEl.classList.add('hidden');
      }

      if (name === 'comparisons') loadComparisons();
      if (name === 'midnight') loadProfileAnalytics();
      if (name === 'archive') {
        if (activeArchiveSub === 'notes') loadArchiveNotes();
        else renderArchiveSideViews();
      }
    }

    function openDailySummaryDrawer(dateKeyOpt) {
      closeDrawer();
      const todayKey = getFallbackTodayKey();
      const target = dateKeyOpt || selectedReviewDate || todayKey;
      selectedReviewDate = target;
      calendarMonthKey = target.slice(0, 7);
      selectedDailyHour = null;
      document.getElementById('dailySummaryDrawer').classList.remove('hidden');
      loadReviewCalendar();
      loadDailyReport(target);
    }

    function closeDailySummaryDrawer() {
      document.getElementById('dailySummaryDrawer').classList.add('hidden');
    }

    function setProfileRange(range, btn) {
      activeProfileRange = range;
      document.querySelectorAll('#profileRangeSeg .seg-btn').forEach(function(b) {
        b.classList.toggle('active', b === btn);
      });
      loadProfileAnalytics();
    }

    function openArchiveSub(sub) {
      activeArchiveSub = sub;
      if (activeTab !== 'archive') {
        switchTab('archive');
      }
      document.querySelectorAll('[data-sub]').forEach(function(b) {
        b.classList.toggle('active', b.dataset.sub === sub);
      });
      document.getElementById('archive-sub-notes').classList.toggle('hidden', sub !== 'notes');
      document.getElementById('archive-sub-ip').classList.toggle('hidden', sub !== 'ip');
      document.getElementById('archive-sub-avatars').classList.toggle('hidden', sub !== 'avatars');
      document.getElementById('archive-sub-profile').classList.toggle('hidden', sub !== 'profile');
      document.getElementById('archiveNotesControls').classList.toggle('hidden', sub !== 'notes');

      if (sub === 'notes') loadArchiveNotes();
      else renderArchiveSideViews();
    }

    function setCompFilter(val, btn) {
      activeCompFilter = val;
      document.querySelectorAll('#compFilterSeg .seg-btn').forEach(function(b) {
        b.classList.toggle('active', b === btn);
      });
      loadComparisons();
    }

    /**
     * 从最新动态或每日汇总点击资料类变更时，自动切到「变动记录」并选中对应筛选标签查看前后详情。
     */
    function openComparisonByType(compType) {
      closeDailySummaryDrawer();
      const targetVal = compType || 'ALL';
      const targetBtn =
        document.querySelector('#compFilterSeg .seg-btn[value="' + targetVal + '"]') ||
        document.querySelector('#compFilterSeg .seg-btn[value="ALL"]');
      activeCompFilter = targetBtn ? (targetBtn.getAttribute('value') || 'ALL') : 'ALL';
      document.querySelectorAll('#compFilterSeg .seg-btn').forEach(function(b) {
        b.classList.toggle('active', b === targetBtn);
      });
      if (activeTab !== 'comparisons') {
        switchTab('comparisons');
      } else {
        loadComparisons();
      }
    }

    /**
     * 将事件时间戳格式化为本地日期键（YYYY-MM-DD），用于点击跳转每日汇总时自动选中对应日期。
     */
    function getEventDateKey(iso) {
      if (!iso) return '';
      const d = new Date(iso);
      if (isNaN(d.getTime())) {
        const m = String(iso).match(/^(\\d{4}-\\d{2}-\\d{2})/);
        return m ? m[1] : '';
      }
      const p = function(n) { return String(n).padStart(2, '0'); };
      return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
    }

    /**
     * 从最新动态（或每日汇总）点击笔记/评论/赞藏类动态时，
     * 跳转到「本地备份 → 笔记存档」，若有具体笔记 ID 则同时打开对应存档详情并定位高亮评论。
     */
    async function openFeedEventInArchive(noteId, commentId) {
      closeDailySummaryDrawer();
      if (noteId && activeNoteFilter !== 'ALL') {
        activeNoteFilter = 'ALL';
        document.querySelectorAll('[data-nfilter]').forEach(function(b) {
          b.classList.toggle('active', b.getAttribute('data-nfilter') === 'ALL');
        });
      }
      openArchiveSub('notes');
      if (noteId) {
        await openNoteDetail(noteId, commentId || undefined);
      }
    }

    const FEED_SYSTEM_EVENT_TYPES = {
      BASELINE_READY: true,
      DAILY_REPORT: true,
      TIME_REVIEW_ALERT: true,
      SYSTEM_ALERT: true
    };

    /** 概览「最新动态」中点击跳转到「本地备份」的事件类型（作品 / 评论 / 赞藏类） */
    const FEED_ARCHIVE_EVENT_TYPES = {
      NEW_NOTE: true,
      NOTE_UPDATED: true,
      NOTE_DELETED: true,
      NOTE_SUSPECTED: true,
      NOTE_RESTORED: true,
      NOTE_LIKE_CHANGED: true,
      INTERACTION_CHANGED: true,
      NEW_COMMENT: true,
      COMMENT_DELETED: true
    };

    /** 概览「最新动态」中点击跳转到「每日汇总」的事件类型（关注 / 粉丝 / IP / 头像 / 资料类） */
    const FEED_DAILY_EVENT_TYPES = {
      FOLLOWS_CHANGED: true,
      FANS_CHANGED: true,
      IP_CHANGED: true,
      AVATAR_CHANGED: true,
      NICKNAME_CHANGED: true,
      GENDER_CHANGED: true,
      BIO_CHANGED: true
    };

    const EVENT_TO_COMP_FILTER = {
      AVATAR_CHANGED: 'AVATAR_CHANGED',
      IP_CHANGED: 'IP_CHANGED',
      NICKNAME_CHANGED: 'NICKNAME_CHANGED',
      GENDER_CHANGED: 'GENDER_CHANGED',
      BIO_CHANGED: 'BIO_CHANGED',
      NOTE_DELETED: 'NOTE_DELETED',
      NOTE_UPDATED: 'NOTE_EDITED',
      NEW_COMMENT: 'COMMENT_APPEARED',
      COMMENT_DELETED: 'COMMENT_DELETED'
    };

    /**
     * 渲染单条动态行（概览「最新动态」与「每日汇总 → 当日动态」共用）：
     * - 概览「最新动态」（sourceContext === 'overview'）：
     *   笔记/评论/赞藏类动态点击跳转「本地备份」（有具体作品时自动打开该作品详情并高亮评论）；
     *   关注/粉丝/IP/头像/资料类动态点击打开「每日汇总」并自动定位至该动态所在日期。
     * - 每日汇总「当日动态」（sourceContext === 'daily'）：
     *   笔记/评论类有作品 ID 时直接顶层弹出作品详情，总赞藏跳转本地备份，资料/IP/头像类跳转「变动记录」查看前后对比。
     */
    function buildEventRowHtml(ev, timeHtml, sourceContext) {
      const ctx = sourceContext || 'overview';
      const info = EVENT_LABELS[ev.eventType] || [ev.eventType, 'accent'];
      const hasRealNoteId = Boolean(
        ev.noteId &&
        !String(ev.noteId).startsWith('ip_') &&
        !String(ev.noteId).startsWith('avatar_') &&
        !String(ev.noteId).startsWith('profile_')
      );
      let clickAttr = ' class="event-row"';
      if (ctx === 'overview') {
        if (FEED_ARCHIVE_EVENT_TYPES[ev.eventType]) {
          const nid = hasRealNoteId ? esc(ev.noteId) : '';
          const cid = hasRealNoteId && ev.commentId ? esc(ev.commentId) : '';
          clickAttr = ' class="event-row clickable" title="点击跳转到本地备份查看" onclick="openFeedEventInArchive(\\'' + nid + '\\', \\'' + cid + '\\')"';
        } else if (FEED_DAILY_EVENT_TYPES[ev.eventType]) {
          const dKey = getEventDateKey(ev.createdAt);
          clickAttr = ' class="event-row clickable" title="点击跳转到每日汇总查看" onclick="openDailySummaryDrawer(\\'' + esc(dKey) + '\\')"';
        } else if (hasRealNoteId) {
          const focusCid = ev.commentId ? ", \\'" + esc(ev.commentId) + "\\'" : '';
          clickAttr = ' class="event-row clickable" title="点击跳转到本地备份查看" onclick="openFeedEventInArchive(\\'' + esc(ev.noteId) + '\\'' + (focusCid ? focusCid : ", \\'\\'") + ')"';
        }
      } else {
        if (FEED_ARCHIVE_EVENT_TYPES[ev.eventType]) {
          if (hasRealNoteId) {
            const focusCid = ev.commentId ? ", \\'" + esc(ev.commentId) + "\\'" : '';
            clickAttr = ' class="event-row clickable" title="点击查看作品存档详情" onclick="openNoteDetail(\\'' + esc(ev.noteId) + '\\'' + focusCid + ')"';
          } else {
            clickAttr = ' class="event-row clickable" title="点击跳转到本地备份查看" onclick="openFeedEventInArchive(\\'\\', \\'\\')"';
          }
        } else if (EVENT_TO_COMP_FILTER[ev.eventType]) {
          clickAttr = ' class="event-row clickable" title="点击跳转到变动记录查看对比" onclick="openComparisonByType(\\'' + esc(EVENT_TO_COMP_FILTER[ev.eventType]) + '\\')"';
        }
      }
      const titleText = ev.feedTitle || ev.title || '';
      const bodyText = ev.feedBody !== undefined ? ev.feedBody : (ev.body || '');
      return '<div' + clickAttr + '>' +
        '<span class="event-dot ' + info[1] + '"></span>' +
        '<span class="pill ' + info[1] + '">' + esc(info[0]) + '</span>' +
        '<div class="event-main">' +
          '<div class="event-title">' + esc(titleText) + '</div>' +
          (bodyText ? '<div class="event-body">' + esc(bodyText) + '</div>' : '') +
        '</div>' +
        timeHtml +
      '</div>';
    }

    function setNoteFilter(val, btn) {
      activeNoteFilter = val;
      document.querySelectorAll('[data-nfilter]').forEach(function(b) {
        b.classList.toggle('active', b === btn);
      });
      loadArchiveNotes();
    }

    async function loadOverview() {
      try {
        const reqStartedAt = Date.now();
        const resp = await fetch('/api/overview');
        if (resp.status === 401) {
          location.replace('/login');
          return;
        }
        const res = await resp.json();
        if (!res.ok) return;
        currentState = res;
        const st = res.status;
        const logoutBtn = document.getElementById('logoutBtn');
        if (logoutBtn) logoutBtn.classList.toggle('hidden', !st.authEnabled);
        const cloudSyncSec = document.getElementById('cloudSyncSection');
        if (cloudSyncSec) cloudSyncSec.classList.toggle('hidden', Boolean(st.isHeadlessServer));
        const cbOpenBtn = document.getElementById('openCloudBrowserBtn');
        if (cbOpenBtn) cbOpenBtn.classList.toggle('hidden', !st.isHeadlessServer);
        if (st && st.serverNow) {
          syncServerClockOffset(st.serverNow, reqStartedAt, true);
        }
        const prof = res.profile;
        const cfg = res.config || {};
        const stats = res.stats || {};
        const ipHist = res.ipHistory || [];
        const avHist = res.avatarHistory || [];
        const pfHist = res.profileFieldHistory || [];

        // Mode & Progress
        const mInfo = MODE_LABELS[st.mode] || [st.mode, ''];
        const modePill = document.getElementById('topbarModePill');
        modePill.textContent = mInfo[0];
        modePill.className = 'pill ' + mInfo[1];

        document.getElementById('progressRail').classList.toggle('active', Boolean(st.isRunningNow));
        document.getElementById('runNowBtn').disabled = Boolean(st.isRunningNow);
        const fullBtn = document.getElementById('fullScanBtn');
        if (fullBtn) fullBtn.disabled = Boolean(st.isRunningNow);

        const dotCls = st.isRunningNow ? 'running' : (mInfo[1] === 'accent' ? 'running' : mInfo[1]);
        document.getElementById('wsStatusDot').className = 'ws-status-dot ' + dotCls;
        document.getElementById('runtimeDot').className = 'runtime-dot ' + dotCls;
        document.getElementById('runtimeText').textContent = mInfo[0];
        document.getElementById('runtimePill').title = (st.progressText || '') + (st.nextRunAt ? ' | 下次监控：' + fmtTime(st.nextRunAt) : '');
        tickCountdown();

        const pauseBtn = document.getElementById('pauseResumeBtn');
        if (st.isRunningNow) {
          pauseBtn.textContent = '停止检查';
          pauseBtn.className = 'btn btn-danger';
        } else if (st.mode === 'PAUSED_CLOUD_ONLINE') {
          // 云端在线待机态下，顶部隐藏冗余的「恢复本地」，统一收口到提示条内「云端同步」旁
          pauseBtn.className = 'btn btn-ghost hidden';
        } else if (st.cloudOnline && st.cloudStandbyOverridden) {
          pauseBtn.textContent = '暂停';
          pauseBtn.className = 'btn btn-ghost';
        } else {
          pauseBtn.textContent = st.mode && st.mode.startsWith('PAUSED') ? '继续' : '暂停';
          pauseBtn.className = 'btn btn-ghost';
        }

        // 关闭页面重开后自动将红框「恢复本地」状态重置回绿框云端待机
        if (!hasCheckedInitialCloudOverride) {
          hasCheckedInitialCloudOverride = true;
          let hasSessionOverride = false;
          try { hasSessionOverride = sessionStorage.getItem(CLOUD_OVERRIDE_SESSION_KEY) === '1'; } catch (e) {}
          if (st.cloudOnline && st.cloudStandbyOverridden && !hasSessionOverride) {
            fetch('/api/actions/cloud-standby-reset', { method: 'POST' })
              .then(function() { setTimeout(loadOverview, 150); })
              .catch(function() {});
          }
        }
        if (!st.cloudStandbyOverridden) {
          try { sessionStorage.removeItem(CLOUD_OVERRIDE_SESSION_KEY); } catch (e) {}
        }

        // Auth Alert Strip
        const authStrip = document.getElementById('authAlertStrip');
        if (st.mode === 'PAUSED_AUTH') {
          document.getElementById('authAlertText').textContent = st.lastError || '需要重新扫码登录或完成人工安全验证';
          authStrip.classList.remove('hidden');
        } else {
          authStrip.classList.add('hidden');
        }

        // Cloud Online Standby Box (Green = standby, Red = user clicked「恢复本地」, Amber = cloud PAUSED_AUTH)
        const cloudStrip = document.getElementById('cloudOnlineStrip');
        const cloudText = document.getElementById('cloudOnlineText');
        const cloudTip = document.getElementById('cloudOnlineTip');
        const cloudRestoreBtn = document.getElementById('cloudRestoreLocalBtn');
        const cloudExportBtn = document.getElementById('cloudExportCookieBtn');
        if (cloudStrip) {
          if (st.cloudOnline && !st.isHeadlessServer) {
            const isOverridden = Boolean(st.cloudStandbyOverridden);
            cloudStrip.classList.remove('is-warn');
            cloudStrip.classList.toggle('is-danger', isOverridden);
            if (cloudRestoreBtn) {
              cloudRestoreBtn.classList.toggle('hidden', isOverridden);
            }
            if (cloudExportBtn) {
              cloudExportBtn.classList.add('hidden');
            }
            if (cloudText) {
              cloudText.textContent = isOverridden
                ? '云端运行中 · 已临时恢复本地'
                : '云端运行中 · 本地已待机';
            }
            if (cloudTip) {
              cloudTip.setAttribute(
                'data-tip',
                isOverridden
                  ? '两端同时自动检查存在异地风控与重复推送风险；点击「暂停」或关闭页面重开后会自动恢复绿色待机'
                  : '检测到云端服务器正在运行，已自动停止本地定时监控与倒计时，避免两端同时访问小红书触发风控'
              );
            }
            cloudStrip.classList.remove('hidden');
          } else if (!st.cloudOnline && st.cloudRemoteMode === 'PAUSED_AUTH' && !st.isHeadlessServer) {
            cloudStrip.classList.remove('is-danger');
            cloudStrip.classList.add('is-warn');
            if (cloudRestoreBtn) cloudRestoreBtn.classList.add('hidden');
            if (cloudExportBtn) cloudExportBtn.classList.remove('hidden');
            if (cloudText) {
              cloudText.textContent = '云端登录失效 · 本地已自动接管';
            }
            if (cloudTip) {
              cloudTip.setAttribute(
                'data-tip',
                '云端服务器因风控或登录过期已暂停，本地已自动继续监控；也可点击右侧「导出 Cookie」复制到云端恢复登录'
              );
            }
            cloudStrip.classList.remove('hidden');
          } else {
            cloudStrip.classList.remove('is-danger', 'is-warn');
            cloudStrip.classList.add('hidden');
          }
        }

        // Onboarding vs Active Profile
        const hasTarget = Boolean(cfg.targetProfileUrl);
        document.getElementById('onboardingPanel').classList.toggle('hidden', hasTarget);
        document.getElementById('profileBar').classList.toggle('hidden', !prof);

        if (prof) {
          const displayName = cfg.targetRemark ? (prof.nickname + ' · ' + cfg.targetRemark) : prof.nickname;
          const avatarSrc = prof.localAvatarPath || prof.avatar || '';
          document.getElementById('wsName').textContent = displayName;
          document.getElementById('wsSub').textContent = (prof.redId ? 'ID ' + prof.redId : '') + (prof.ipLocation ? ' · ' + prof.ipLocation : '');
          const wsAv = document.getElementById('wsAvatar');
          wsAv.innerHTML = avatarSrc
            ? '<img src="' + esc(avatarSrc) + '" alt="" />'
            : esc((prof.nickname || 'X').slice(0, 1));

          document.getElementById('ovNickname').textContent = displayName;
          const genderPill = document.getElementById('ovGenderPill');
          if (prof.gender) {
            genderPill.textContent = prof.gender;
            genderPill.classList.remove('hidden');
          } else {
            genderPill.classList.add('hidden');
          }
          document.getElementById('ovRedId').textContent = prof.redId || '';
          const bioLine = document.getElementById('ovBioLine');
          if (prof.desc) {
            bioLine.textContent = prof.desc;
            bioLine.classList.remove('hidden');
          } else {
            bioLine.classList.add('hidden');
          }
          document.getElementById('ovProgressLine').textContent = st.progressText || '';
          const pfChangeCnt = pfHist.filter(function(x) { return x.oldValue !== null && x.oldValue !== undefined; }).length;
          const pfPill = document.getElementById('ovProfileChangePill');
          if (pfChangeCnt > 0) {
            pfPill.textContent = '资料变更 ' + pfChangeCnt;
            pfPill.classList.remove('hidden');
          } else {
            pfPill.classList.add('hidden');
          }
          const ovImg = document.getElementById('ovAvatarImg');
          if (avatarSrc) {
            ovImg.src = avatarSrc;
            ovImg.classList.remove('hidden');
          } else {
            ovImg.classList.add('hidden');
          }

          const ipChangeCnt = ipHist.filter(function(x) { return Boolean(x.previousIp); }).length;
          const curIp = prof.ipLocation || (ipHist[0] && ipHist[0].ipLocation) || '';
          const ovIpPill = document.getElementById('ovIpPill');
          if (curIp) {
            ovIpPill.innerHTML = '<span class="pill-dot"></span>IP ' + esc(curIp) + (ipChangeCnt > 0 ? ' · ' + ipChangeCnt + ' 变更' : '');
            ovIpPill.className = 'pill ' + (ipChangeCnt > 0 ? 'warn' : 'ok');
            ovIpPill.classList.remove('hidden');
          } else {
            ovIpPill.classList.add('hidden');
          }

          const ovAvPill = document.getElementById('ovAvatarPill');
          if (avHist.length > 0) {
            ovAvPill.textContent = '头像 ' + avHist.length;
            ovAvPill.classList.remove('hidden');
          } else {
            ovAvPill.classList.add('hidden');
          }

          document.getElementById('ovFollows').textContent = prof.followsRaw || '0';
          document.getElementById('ovFans').textContent = prof.fansRaw || '0';
          document.getElementById('ovInteraction').textContent = prof.interactionRaw || '0';
        } else {
          document.getElementById('wsAvatar').textContent = 'X';
          document.getElementById('wsName').textContent = hasTarget ? '等待首次备份' : 'XHS Monitor';
          document.getElementById('wsSub').textContent = hasTarget ? mInfo[0] : '未配置目标';
        }

        const cfgUidMatch = String(cfg.targetProfileUrl || '').match(/\\/user\\/profile\\/([a-zA-Z0-9_-]+)/);
        const curTargetUid = (cfgUidMatch && cfgUidMatch[1]) || (prof && prof.userId) || '';
        const targetSwitched = Boolean(lastActiveTargetUid && curTargetUid && lastActiveTargetUid !== curTargetUid);
        const curDataVersion =
          (st.totalRuns || 0) + '|' +
          (st.lastSuccessAt || '') + '|' +
          (stats.totalNotes || 0) + '|' +
          (stats.totalComments || 0) + '|' +
          (stats.comparisonsCount || 0) + '|' +
          (stats.reconciliationsCount || 0);
        const dataUpdated = Boolean(lastSeenDataVersion && lastSeenDataVersion !== curDataVersion);
        lastSeenDataVersion = curDataVersion;
        if (targetSwitched || dataUpdated) {
          if (targetSwitched) {
            cachedNotes = [];
            lastAutoTriggeredTarget = '';
          }
          if (activeTab === 'comparisons') loadComparisons();
          if (activeTab === 'midnight') loadProfileAnalytics();
          const dailyDr = document.getElementById('dailySummaryDrawer');
          if (dailyDr && !dailyDr.classList.contains('hidden')) {
            loadReviewCalendar();
            loadDailyReport();
          }
          if (activeTab === 'archive' && activeArchiveSub === 'notes') loadArchiveNotes();
        }
        if (curTargetUid) lastActiveTargetUid = curTargetUid;

        // KPI Strip & Sidebar Badges
        document.getElementById('statNotes').textContent = String(stats.totalNotes || 0);
        document.getElementById('statNotesSub').textContent = '已有 ' + (stats.baselineNotes || 0) + ' · 正常 ' + (stats.activeNotes || 0);
        const delNPill = document.getElementById('kpiDeletedNotesPill');
        if (stats.deletedNotes > 0) {
          delNPill.textContent = '已删 ' + stats.deletedNotes;
          delNPill.className = 'pill danger';
        } else {
          delNPill.classList.add('hidden');
        }

        document.getElementById('statComments').textContent = String(stats.totalComments || 0);
        document.getElementById('statCommentsSub').textContent = '正常 ' + (stats.activeComments || 0);
        const delCPill = document.getElementById('kpiDeletedCommsPill');
        if (stats.deletedComments > 0) {
          delCPill.textContent = '已删 ' + stats.deletedComments;
          delCPill.className = 'pill danger';
        } else {
          delCPill.classList.add('hidden');
        }

        document.getElementById('statComparisons').textContent = String(stats.comparisonsCount || 0);
        document.getElementById('statRecSub').textContent = '改文 ' + (stats.editedNotes || 0) + ' · 删帖 ' + (stats.deletedNotes || 0);

        const curIpVal = (prof && prof.ipLocation) || (ipHist[0] && ipHist[0].ipLocation) || '-';
        const ipChanges = stats.ipChangeCount || ipHist.filter(function(x) { return Boolean(x.previousIp); }).length;
        document.getElementById('statCurrentIp').textContent = curIpVal;
        document.getElementById('statIpSub').textContent = '本地记录 ' + (stats.ipHistoryCount || ipHist.length) + ' 条';
        const ipChPill = document.getElementById('kpiIpChangePill');
        if (ipChanges > 0) {
          ipChPill.textContent = ipChanges + ' 次变更';
          ipChPill.className = 'pill warn';
        } else {
          ipChPill.classList.add('hidden');
        }

        const navComp = document.getElementById('navCompBadge');
        navComp.textContent = String(stats.comparisonsCount || 0);
        navComp.classList.toggle('hidden', !stats.comparisonsCount);

        const navArch = document.getElementById('navArchiveBadge');
        navArch.textContent = String(stats.totalNotes || 0);
        navArch.classList.toggle('hidden', !stats.totalNotes);

        document.getElementById('subCountNotes').textContent = String(stats.totalNotes || 0);
        document.getElementById('subCountIp').textContent = String(ipHist.length);
        document.getElementById('subCountAvatars').textContent = String(avHist.length);
        document.getElementById('subCountProfile').textContent = String(pfHist.length);

        // Events Feed（仅展示被监控账号自身动态，自动过滤系统提醒类事件）
        const events = (res.recentEvents || []).filter(function(ev) {
          return ev && !FEED_SYSTEM_EVENT_TYPES[ev.eventType];
        });
        document.getElementById('eventsCountLabel').textContent = String(events.length);
        const listEl = document.getElementById('eventsList');
        if (events.length === 0) {
          listEl.innerHTML = '<div class="empty-state" style="padding:32px;"><div style="font-size:12.5px;color:var(--text-muted);">暂无账号动态</div></div>';
        } else {
          listEl.innerHTML = events.map(function(ev) {
            return buildEventRowHtml(
              ev,
              '<span class="event-time mono">' + esc(fmtTime(ev.createdAt)) + '</span>',
              'overview'
            );
          }).join('');
        }

        // Keep IP / Avatar sub-views synced
        renderArchiveSideViews();

        // Populate settings form once
        const urlEl = document.getElementById('cfg_targetProfileUrl');
        if (urlEl && !urlEl.dataset.loaded) {
          urlEl.value = cfg.targetProfileUrl || '';
          document.getElementById('cfg_targetRemark').value = cfg.targetRemark || '';
          document.getElementById('cfg_lightCheckMinMinutes').value = cfg.lightCheckMinMinutes ?? 15;
          document.getElementById('cfg_lightCheckMaxMinutes').value = cfg.lightCheckMaxMinutes ?? 20;
          document.getElementById('cfg_fullScanMinMinutes').value = cfg.fullScanMinMinutes ?? 50;
          document.getElementById('cfg_fullScanMaxMinutes').value = cfg.fullScanMaxMinutes ?? 55;
          document.getElementById('cfg_burstMinMinutes').value = cfg.burstMinMinutes ?? 5;
          document.getElementById('cfg_burstMaxMinutes').value = cfg.burstMaxMinutes ?? 10;
          document.getElementById('cfg_burstQuietChecksToRecover').value = cfg.burstQuietChecksToRecover ?? 2;
          document.getElementById('cfg_burstExtraRecentNotes').value =
            cfg.burstExtraRecentNotes === null || cfg.burstExtraRecentNotes === undefined
              ? ''
              : String(cfg.burstExtraRecentNotes);
          document.getElementById('cfg_nightModeEnabled').value = String(cfg.nightModeEnabled !== false);
          document.getElementById('cfg_nightModePushEnabled').value = String(cfg.nightModePushEnabled !== false);
          document.getElementById('cfg_likeChangeTriggersBurst').value = String(cfg.likeChangeTriggersBurst !== false);
          document.getElementById('cfg_barkKey').value = cfg.barkKey || '';
          document.getElementById('cfg_qqMailUser').value = cfg.qqMailUser || '';
          document.getElementById('cfg_qqMailAuthCode').value = cfg.qqMailAuthCode || '';
          document.getElementById('cfg_publicBaseUrl').value = cfg.publicBaseUrl || '';
          document.getElementById('cfg_cloudSyncUrl').value = cfg.cloudSyncUrl || '';
          document.getElementById('cfg_cloudSyncPassword').value = cfg.cloudSyncPassword || '';
          document.getElementById('cfg_chromeExecutablePath').value = cfg.chromeExecutablePath || '';
          document.getElementById('cfg_headless').value = String(cfg.headless !== false);
          urlEl.dataset.loaded = '1';
        }
        syncBurstExtraUi();
      } catch (e) {
        // ignore transient polling error
      }
    }

    function renderArchiveSideViews() {
      if (!currentState) return;
      const ipHist = currentState.ipHistory || [];
      const avHist = currentState.avatarHistory || [];
      const prof = currentState.profile;

      const ipChangeCnt = ipHist.filter(function(x) { return Boolean(x.previousIp); }).length;
      const curIp = (prof && prof.ipLocation) || (ipHist[0] && ipHist[0].ipLocation) || '-';
      const sumBadge = document.getElementById('ipHistorySummaryBadge');
      if (sumBadge) {
        sumBadge.textContent = '当前 ' + curIp + (ipChangeCnt > 0 ? ' · 变更 ' + ipChangeCnt + ' 次' : '');
        sumBadge.className = 'pill ' + (ipChangeCnt > 0 ? 'warn' : 'ok');
      }

      const ipTbody = document.getElementById('ipHistoryTbody');
      if (ipTbody) {
        if (ipHist.length === 0) {
          ipTbody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:var(--text-muted);padding:28px;">暂无 IP 属地记录</td></tr>';
        } else {
          ipTbody.innerHTML = ipHist.map(function(item, idx) {
            const isChange = Boolean(item.previousIp);
            const statusPill = isChange
              ? '<span class="pill warn"><span class="pill-dot"></span>变更</span>'
              : (idx === 0 ? '<span class="pill ok"><span class="pill-dot"></span>当前</span>' : '<span class="pill">初始</span>');
            const srcPill = item.source === 'NOTE'
              ? '<span class="pill accent">笔记</span>'
              : '<span class="pill">主页</span>';
            const ipCell = isChange
              ? '<span style="color:var(--text-muted);">' + esc(item.previousIp) + '</span> <span style="color:var(--text-muted);margin:0 4px;">→</span> <strong>' + esc(item.ipLocation) + '</strong>'
              : '<strong>' + esc(item.ipLocation) + '</strong>';
            const noteLink = item.noteId
              ? ' <button type="button" class="btn btn-ghost" style="height:22px;padding:0 6px;font-size:11px;" onclick="openNoteDetail(\\'' + esc(item.noteId) + '\\')">查看笔记</button>'
              : '';
            const winText = item.estimatedChangeWindow ? esc(item.estimatedChangeWindow) : '-';
            return '<tr>' +
              '<td>' + statusPill + '</td>' +
              '<td>' + srcPill + '</td>' +
              '<td>' + ipCell + '</td>' +
              '<td class="mono" style="color:var(--text-secondary);">' + esc(fmtTime(item.capturedAt)) + '</td>' +
              '<td style="color:var(--text-secondary);">' + winText + noteLink + '</td>' +
            '</tr>';
          }).join('');
        }
      }

      const avGrid = document.getElementById('avatarHistoryGrid');
      if (avGrid) {
        if (avHist.length === 0) {
          avGrid.innerHTML = '<div class="panel" style="grid-column:1/-1;"><div class="empty-state" style="padding:32px;"><div style="font-size:12.5px;color:var(--text-muted);">暂无已归档头像</div></div></div>';
        } else {
          avGrid.innerHTML = avHist.map(function(av, idx) {
            const tag = idx === 0 ? '<span class="pill ok">当前</span>' : '<span class="pill">历史</span>';
            return '<div class="avatar-card">' +
              '<img src="' + esc(av.localPath) + '" alt="历史头像" onclick="openSingleLightbox(\\'' + esc(av.localPath) + '\\')" />' +
              tag +
              '<div class="mono" style="font-size:11px;color:var(--text-muted);">' + esc(fmtTime(av.capturedAt)) + '</div>' +
            '</div>';
          }).join('');
        }
      }

      const pfHist = currentState.profileFieldHistory || [];
      const pfChangeCnt = pfHist.filter(function(x) { return x.oldValue !== null && x.oldValue !== undefined; }).length;
      const pfCurName = document.getElementById('pfCurNickname');
      const pfCurGender = document.getElementById('pfCurGender');
      const pfCurBio = document.getElementById('pfCurBio');
      if (pfCurName) pfCurName.textContent = (prof && prof.nickname) || '-';
      if (pfCurGender) pfCurGender.textContent = (prof && prof.gender) || '未设置';
      if (pfCurBio) {
        pfCurBio.textContent = (prof && prof.desc) ? prof.desc : '（空白）';
        pfCurBio.style.color = (prof && prof.desc) ? 'var(--text-primary)' : 'var(--text-muted)';
      }
      const pfBadge = document.getElementById('profileHistorySummaryBadge');
      if (pfBadge) {
        pfBadge.textContent = pfChangeCnt > 0 ? ('变更 ' + pfChangeCnt + ' 次') : (pfHist.length + ' 条记录');
        pfBadge.className = 'pill ' + (pfChangeCnt > 0 ? 'warn' : 'ok');
      }
      const pfTbody = document.getElementById('profileHistoryTbody');
      if (pfTbody) {
        if (pfHist.length === 0) {
          pfTbody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:var(--text-muted);padding:28px;">暂无资料记录</td></tr>';
        } else {
          const fMeta = {
            NICKNAME: ['名字', 'accent', '（未知）'],
            GENDER: ['性别', 'ok', '（未设置）'],
            BIO: ['签名', 'warn', '（空白）']
          };
          pfTbody.innerHTML = pfHist.map(function(item) {
            const fm = fMeta[item.field] || [item.field, '', '（空白）'];
            const isChange = item.oldValue !== null && item.oldValue !== undefined;
            const oldText = item.oldValue ? item.oldValue : fm[2];
            const newText = item.newValue ? item.newValue : fm[2];
            const valHtml = isChange
              ? '<span style="color:var(--text-muted);">' + esc(oldText) + '</span> <span style="color:var(--text-muted);margin:0 4px;">→</span> <strong>' + esc(newText) + '</strong>'
              : '<span style="color:' + (item.newValue ? 'var(--text-primary)' : 'var(--text-muted)') + ';">' + esc(newText) + '</span>';
            const statusPill = isChange
              ? '<span class="pill warn"><span class="pill-dot"></span>变更</span>'
              : '<span class="pill">初始</span>';
            return '<tr>' +
              '<td><span class="pill ' + fm[1] + '">' + esc(fm[0]) + '</span></td>' +
              '<td>' + statusPill + '</td>' +
              '<td style="word-break:break-word;">' + valHtml + '</td>' +
              '<td class="mono" style="color:var(--text-secondary);">' + esc(fmtTime(item.capturedAt)) + '</td>' +
              '<td style="color:var(--text-secondary);">' + esc(item.estimatedChangeWindow || '-') + '</td>' +
            '</tr>';
          }).join('');
        }
      }
    }

    async function loadComparisons() {
      const res = await fetch('/api/comparisons?type=' + encodeURIComponent(activeCompFilter)).then(function(r) { return r.json(); });
      const box = document.getElementById('comparisonsList');
      const records = res.records || [];
      if (records.length === 0) {
        box.innerHTML = '<div class="panel"><div class="empty-state"><div class="empty-title">暂无变动对比记录</div></div></div>';
        return;
      }

      const labelMap = {
        NOTE_DELETED: ['删帖', 'danger'],
        COMMENT_APPEARED: ['新评', 'accent'],
        COMMENT_DELETED: ['删评', 'danger'],
        NOTE_EDITED: ['改文', 'warn'],
        AVATAR_CHANGED: ['换头像', 'warn'],
        IP_CHANGED: ['IP 变更', 'warn'],
        NICKNAME_CHANGED: ['改名', 'warn'],
        GENDER_CHANGED: ['性别变更', 'warn'],
        BIO_CHANGED: ['签名变更', 'warn']
      };

      box.innerHTML = records.map(function(r) {
        const meta = labelMap[r.compareType] || [r.compareType, 'accent'];
        const isInlineTransition =
          r.compareType === 'IP_CHANGED' ||
          r.compareType === 'NICKNAME_CHANGED' ||
          r.compareType === 'GENDER_CHANGED';
        const isBio = r.compareType === 'BIO_CHANGED';
        const isAvatar = r.compareType === 'AVATAR_CHANGED';
        const isEdit = r.compareType === 'NOTE_EDITED';
        const hasRealNote =
          r.noteId &&
          !String(r.noteId).startsWith('ip_') &&
          !String(r.noteId).startsWith('avatar_') &&
          !String(r.noteId).startsWith('profile_');

        let bodyHtml = '';
        if (isInlineTransition) {
          bodyHtml = '<div class="ip-transition">' +
            '<span style="color:var(--text-secondary);">' + esc(r.localSavedContent) + '</span>' +
            '<span class="ip-arrow">→</span>' +
            '<strong>' + esc(r.newContentIfEdited || '-') + '</strong>' +
          '</div>';
        } else if (isAvatar) {
          const imgs = r.localPhotoPaths || [];
          const avKey = registerLightboxGroup(imgs);
          bodyHtml = '<div class="thumb-row" style="align-items:center;">' +
            imgs.map(function(p, idx) {
              return (idx === 1 ? '<span class="ip-arrow" style="font-size:16px;">→</span>' : '') +
                '<img class="thumb-img" style="border-radius:50%;" src="' + esc(p) + '" alt="头像对比" onclick="openLightboxGroup(\\'' + avKey + '\\',' + idx + ')" />';
            }).join('') +
          '</div>';
        } else if ((isEdit || isBio) && r.newContentIfEdited) {
          bodyHtml = '<div class="diff-grid">' +
            '<pre class="diff-box before">' + esc(r.localSavedContent) + '</pre>' +
            '<pre class="diff-box after">' + esc(r.newContentIfEdited) + '</pre>' +
          '</div>';
        } else {
          bodyHtml = '<pre class="diff-box">' + esc(r.localSavedContent) + '</pre>';
        }

        const photoKey = !isAvatar && (r.localPhotoPaths || []).length ? registerLightboxGroup(r.localPhotoPaths) : '';
        const photosHtml = photoKey
          ? '<div class="thumb-row">' + r.localPhotoPaths.map(function(p, idx) {
              return '<img class="thumb-img" src="' + esc(p) + '" alt="归档图片" onclick="openLightboxGroup(\\'' + photoKey + '\\',' + idx + ')" />';
            }).join('') + '</div>'
          : '';

        const timeLabel = isInlineTransition || isBio ? '原记录时间' : isAvatar ? '旧头像存档' : '笔记时间';

        return '<div class="comp-card ' + meta[1] + '">' +
          '<div class="comp-top">' +
            '<div class="comp-title-group">' +
              '<span class="pill ' + meta[1] + '"><span class="pill-dot"></span>' + esc(meta[0]) + '</span>' +
              '<span class="comp-title">' + esc(r.noteTitle) + '</span>' +
            '</div>' +
            '<div style="display:flex;align-items:center;gap:8px;">' +
              (hasRealNote ? '<button type="button" class="btn btn-ghost" style="height:24px;font-size:11.5px;" onclick="openNoteDetail(\\'' + esc(r.noteId) + '\\')">查看作品</button>' : '') +
              '<span class="mono" style="font-size:11.5px;color:var(--text-muted);">' + esc(r.detectedChangeTime) + '</span>' +
            '</div>' +
          '</div>' +
          '<div class="comp-meta">' +
            '<span>' + timeLabel + '：<strong>' + esc(r.notePublishTime) + '</strong></span>' +
            (r.commentPublishTime ? '<span>评论（@' + esc(r.authorNickname) + '）：<strong>' + esc(r.commentPublishTime) + '</strong></span>' : '') +
            '<span class="comp-highlight">' + esc(r.estimatedActionTimeText) + '</span>' +
          '</div>' +
          bodyHtml +
          photosHtml +
        '</div>';
      }).join('');
    }

    function fmtSigned(n) {
      const v = Number(n || 0);
      return v > 0 ? ('+' + v) : String(v);
    }

    function getFallbackTodayKey() {
      const d = new Date();
      const p = function(n) { return String(n).padStart(2, '0'); };
      return (currentState && currentState.todayKey) || (d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()));
    }

    function renderHourlyBarsHtml(hourlyArr, selectedHour) {
      const arr = Array.isArray(hourlyArr) && hourlyArr.length === 24 ? hourlyArr : new Array(24).fill(0);
      const maxVal = Math.max(1, Math.max.apply(null, arr));
      const selHour = typeof selectedHour === 'number' ? selectedHour : null;
      return arr.map(function(cnt, h) {
        const pct = cnt > 0 ? Math.max(14, Math.round((cnt / maxVal) * 100)) : 5;
        const hh = String(h).padStart(2, '0');
        const showLbl = h % 3 === 0 || h === 23 || selHour === h;
        const tip = hh + ':00–' + hh + ':59 · ' + cnt + ' 起动态（点击筛选）';
        const selCls = selHour === h ? ' is-selected' : '';
        return '<button type="button" class="hourly-col hourly-col-btn' + selCls + '" title="' + esc(tip) + '" aria-pressed="' + (selHour === h ? 'true' : 'false') + '" onclick="selectDailyHour(' + h + ')">' +
          '<div class="hourly-bar ' + (cnt > 0 ? 'active' : '') + '" style="height:' + pct + '%;"></div>' +
          '<span class="hourly-lbl mono">' + (showLbl ? hh : '') + '</span>' +
        '</button>';
      }).join('');
    }

    async function loadReviewCalendar() {
      const todayKey = getFallbackTodayKey();
      if (!calendarMonthKey) calendarMonthKey = todayKey.slice(0, 7);
      if (!selectedReviewDate) selectedReviewDate = todayKey;
      const res = await fetch('/api/daily-report/calendar?month=' + encodeURIComponent(calendarMonthKey)).then(function(r) { return r.json(); });
      if (!res || !res.ok || !res.calendar) return;
      renderReviewCalendar(res.calendar);
    }

    function renderReviewCalendar(cal) {
      calendarMonthKey = cal.monthKey;
      const lbl = document.getElementById('calMonthLabel');
      if (lbl) lbl.textContent = cal.monthKey;
      const sumEl = document.getElementById('calMonthSummary');
      if (sumEl && cal.summary) {
        sumEl.textContent = '有动静 ' + cal.summary.activeDays + ' 天 · 无动静 ' + cal.summary.quietDays + ' 天';
      }

      const grid = document.getElementById('reviewCalendarGrid');
      if (!grid) return;
      const parts = cal.monthKey.split('-');
      const firstDayJs = new Date(Number(parts[0]), Number(parts[1]) - 1, 1).getDay();
      const leadingBlanks = (firstDayJs + 6) % 7; // Monday = 0

      let html = '';
      for (let i = 0; i < leadingBlanks; i++) {
        html += '<div class="review-cal-blank"></div>';
      }
      html += (cal.days || []).map(function(cell) {
        const cls = [
          'review-cal-cell',
          cell.hasActivity ? 'has-activity' : '',
          cell.dateKey === cal.todayKey ? 'is-today' : '',
          cell.dateKey === selectedReviewDate ? 'is-selected' : '',
          cell.inFuture ? 'is-future' : ''
        ].filter(Boolean).join(' ');
        const tagHtml = cell.inFuture
          ? '<span class="cal-tag-none">-</span>'
          : (cell.hasActivity
            ? '<span class="cal-tag-has">有</span>'
            : '<span class="cal-tag-none">无</span>');
        const tipTitle = cell.summaryHint ? (' title="' + esc(cell.dateKey + ' · ' + cell.summaryHint) + '"') : (' title="' + esc(cell.dateKey) + '"');
        return '<button type="button" class="' + cls + '"' + tipTitle + ' onclick="selectReviewDate(\\'' + esc(cell.dateKey) + '\\')">' +
          '<div class="cal-day-head"><span class="mono">' + cell.day + '</span></div>' +
          '<div class="cal-day-foot">' + tagHtml + '</div>' +
        '</button>';
      }).join('');
      grid.innerHTML = html;
    }

    function stepCalendarMonth(delta) {
      const base = calendarMonthKey || getFallbackTodayKey().slice(0, 7);
      const parts = base.split('-');
      const dt = new Date(Number(parts[0]), Number(parts[1]) - 1 + delta, 1);
      calendarMonthKey = dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0');
      loadReviewCalendar();
    }

    function jumpCalendarToday() {
      const todayKey = getFallbackTodayKey();
      calendarMonthKey = todayKey.slice(0, 7);
      selectedReviewDate = todayKey;
      selectedDailyHour = null;
      loadReviewCalendar();
      loadDailyReport(todayKey);
    }

    function selectReviewDate(dateKey) {
      selectedReviewDate = dateKey;
      selectedDailyHour = null;
      loadReviewCalendar();
      loadDailyReport(dateKey);
    }

    function selectDailyHour(hour) {
      if (hour === null || hour === undefined || selectedDailyHour === hour) {
        selectedDailyHour = null;
      } else {
        selectedDailyHour = Number(hour);
      }
      renderDailyActivitySection();
    }

    function renderDailyProfileCard(rep) {
      const card = document.getElementById('dailyProfileCard');
      if (!card) return;
      const fallbackProf = (currentState && currentState.profile) || null;
      const a = (rep && rep.account) || null;

      if (!a && !fallbackProf) {
        card.innerHTML = '<div class="daily-split-pane" style="grid-column:1/-1;text-align:center;color:var(--text-muted);font-size:12.5px;">暂无账号数据</div>';
        return;
      }

      const avEnd = (a && a.avatarEnd) || (fallbackProf && (fallbackProf.localAvatarPath || fallbackProf.avatar)) || '';
      const avStart = (a && a.avatarStart) || avEnd;
      const avChanged = Boolean(a && a.avatarChanged && avStart && avEnd && avStart !== avEnd);
      const avWin = (a && a.avatarChangeWindow) || '';

      const nickEnd = (a && (a.nicknameEnd || a.nickname)) || (fallbackProf && fallbackProf.nickname) || '-';
      const nickStart = (a && a.nicknameStart) || nickEnd;
      const nickChanged = Boolean(a && nickStart && nickEnd && nickStart !== nickEnd);
      const nickWin = (a && a.nicknameChangeWindow) || '';
      const redId = (a && a.redId) || (fallbackProf && fallbackProf.redId) || '';

      const genderEnd = a && a.genderEnd !== undefined ? a.genderEnd : ((fallbackProf && fallbackProf.gender) || '');
      const genderStart = a && a.genderStart !== undefined ? a.genderStart : genderEnd;
      const genderChanged = Boolean(a && genderStart !== genderEnd);
      const genderWin = (a && a.genderChangeWindow) || '';

      const ipEnd = (a && a.ipLocationEnd) || (a && a.ipLocationStart) || (fallbackProf && fallbackProf.ipLocation) || '';
      const ipStart = (a && a.ipLocationStart) || ipEnd;
      const ipChanged = Boolean(a && ((a.ipChangeEvents || 0) > 0 || (ipStart && ipEnd && ipStart !== ipEnd)));
      const ipWin = (a && a.ipChangeWindow) || '';

      const bioEnd = a && a.bioEnd !== undefined ? a.bioEnd : ((fallbackProf && fallbackProf.desc) || '');
      const bioStart = a && a.bioStart !== undefined ? a.bioStart : bioEnd;
      const bioChanged = Boolean(a && bioStart !== bioEnd);
      const bioWin = (a && a.bioChangeWindow) || '';

      const fStart = Number(a ? a.followsStart : (fallbackProf ? fallbackProf.followsNum : 0)) || 0;
      const fEnd = Number(a ? a.followsEnd : (fallbackProf ? fallbackProf.followsNum : 0)) || 0;
      const fanStart = Number(a ? a.fansStart : (fallbackProf ? fallbackProf.fansNum : 0)) || 0;
      const fanEnd = Number(a ? a.fansEnd : (fallbackProf ? fallbackProf.fansNum : 0)) || 0;
      const iStart = Number(a ? a.interactionStart : (fallbackProf ? fallbackProf.interactionNum : 0)) || 0;
      const iEnd = Number(a ? a.interactionEnd : (fallbackProf ? fallbackProf.interactionNum : 0)) || 0;

      const fDiff = fEnd - fStart;
      const fanDiff = fanEnd - fanStart;
      const iDiff = iEnd - iStart;

      const hasProfileUpdate = avChanged || nickChanged || genderChanged || ipChanged || bioChanged || fDiff !== 0 || fanDiff !== 0 || iDiff !== 0;

      const renderPane = function(opts) {
        const avHtml = opts.avatar
          ? '<img class="daily-pane-avatar' + (opts.avatarChanged ? ' is-changed' : '') + '" src="' + esc(opts.avatar) + '" alt="账号头像" onclick="openSingleLightbox(\\'' + esc(opts.avatar) + '\\')" />'
          : '';
        const nameStyle = opts.nickChanged ? ' style="color:var(--accent);"' : '';
        const tags = [];
        if (opts.gender || opts.genderChanged) {
          tags.push('<span class="pill' + (opts.genderChanged ? ' warn' : '') + '">' + esc(opts.gender || '未设') + '</span>');
        }
        if (opts.ip) {
          tags.push('<span class="pill ' + (opts.ipChanged ? 'warn' : 'ok') + '"><span class="pill-dot"></span>IP ' + esc(opts.ip) + '</span>');
        }
        const profileWins = [opts.avWin, opts.nickWin, opts.genderWin, opts.ipWin, opts.bioWin].filter(Boolean);
        const bioText = opts.bioChanged ? (opts.bio || '（空白）') : opts.bio;
        const bioHtml = bioText
          ? '<div class="daily-bio-line' + (opts.bioChanged ? ' is-changed' : '') + '">' + esc(bioText) + '</div>'
          : '';
        const winRowHtml = profileWins.length > 0
          ? '<div class="daily-win-tag mono" style="margin-top:4px;">' + esc(profileWins[0]) + '</div>'
          : '';

        const renderMetric = function(label, val, diff, win) {
          const deltaHtml = diff
            ? '<span class="' + (diff > 0 ? 'daily-delta-up' : 'daily-delta-down') + ' mono">' + esc(fmtSigned(diff)) + '</span>'
            : '';
          return '<div class="daily-pane-metric">' +
            '<div class="daily-pane-val num"><span>' + esc(val) + '</span>' + deltaHtml + '</div>' +
            '<div class="daily-pane-lbl">' + esc(label) + '</div>' +
            (diff && win ? '<div class="daily-win-tag mono">' + esc(win) + '</div>' : '') +
          '</div>';
        };

        return '<div class="daily-split-pane' + (opts.isUpdatedPane ? ' is-updated' : '') + '">' +
          '<div>' +
            '<div class="daily-pane-head">' +
              avHtml +
              '<div style="min-width:0;flex:1;">' +
                '<div class="profile-title-row">' +
                  '<span class="profile-name"' + nameStyle + '>' + esc(opts.nickname) + '</span>' +
                  (redId ? '<span class="mono" style="font-size:11px;color:var(--text-muted);">' + esc(redId) + '</span>' : '') +
                '</div>' +
                (tags.length ? '<div class="daily-pane-tags">' + tags.join('') + '</div>' : '') +
              '</div>' +
            '</div>' +
            bioHtml +
            winRowHtml +
          '</div>' +
          '<div class="daily-pane-metrics">' +
            renderMetric('关注', opts.follows, opts.followsDiff, opts.followsWin) +
            renderMetric('粉丝', opts.fans, opts.fansDiff, opts.fansWin) +
            renderMetric('获赞与收藏', opts.interaction, opts.interactionDiff, opts.interactionWin) +
          '</div>' +
        '</div>';
      };

      const leftPaneHtml = renderPane({
        isUpdatedPane: false,
        avatar: avStart,
        avatarChanged: false,
        nickname: nickStart,
        nickChanged: false,
        gender: genderStart,
        genderChanged: false,
        ip: ipStart,
        ipChanged: false,
        bio: bioStart,
        bioChanged: false,
        follows: fStart,
        followsDiff: 0,
        fans: fanStart,
        fansDiff: 0,
        interaction: iStart,
        interactionDiff: 0
      });

      const sepHtml = '<div class="daily-split-sep' + (hasProfileUpdate ? ' is-active' : '') + '" aria-hidden="true">' +
        '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="13 6 19 12 13 18"/></svg>' +
      '</div>';

      const rightPaneHtml = hasProfileUpdate
        ? renderPane({
            isUpdatedPane: true,
            avatar: avEnd,
            avatarChanged: avChanged,
            avWin: avChanged ? avWin : '',
            nickname: nickEnd,
            nickChanged: nickChanged,
            nickWin: nickChanged ? nickWin : '',
            gender: genderEnd,
            genderChanged: genderChanged,
            genderWin: genderChanged ? genderWin : '',
            ip: ipEnd,
            ipChanged: ipChanged,
            ipWin: ipChanged ? ipWin : '',
            bio: bioEnd,
            bioChanged: bioChanged,
            bioWin: bioChanged ? bioWin : '',
            follows: fEnd,
            followsDiff: fDiff,
            followsWin: a && a.followsChangeWindow,
            fans: fanEnd,
            fansDiff: fanDiff,
            fansWin: a && a.fansChangeWindow,
            interaction: iEnd,
            interactionDiff: iDiff,
            interactionWin: a && a.interactionChangeWindow
          })
        : '<div class="daily-split-pane is-empty"></div>';

      card.innerHTML = leftPaneHtml + sepHtml + rightPaneHtml;
    }

    function computeDailyActiveSpanText(hourlyArr) {
      let firstH = -1;
      let lastH = -1;
      for (let h = 0; h < 24; h++) {
        if ((hourlyArr[h] || 0) > 0) {
          if (firstH === -1) firstH = h;
          lastH = h;
        }
      }
      if (firstH === -1) return '无动静';
      return String(firstH).padStart(2, '0') + ':00-' + String(lastH).padStart(2, '0') + ':59';
    }

    function renderDailyActivitySection() {
      const rep = cachedDailyReport;
      const hourly = (rep && rep.hourlyActivity) || new Array(24).fill(0);
      const allTimeline = (rep && rep.activityTimeline) || [];

      const barsEl = document.getElementById('dailyHourlyBars');
      if (barsEl) {
        barsEl.innerHTML = renderHourlyBarsHtml(hourly, selectedDailyHour);
      }

      const clearBtn = document.getElementById('dailyClearHourBtn');
      const peakPill = document.getElementById('dailyPeakHourPill');
      const titleEl = document.getElementById('dailyTimelineTitle');

      const hasSelected = typeof selectedDailyHour === 'number';
      if (clearBtn) clearBtn.classList.toggle('hidden', !hasSelected);
      if (hasSelected) {
        const hh = String(selectedDailyHour).padStart(2, '0');
        const rangeLabel = hh + ':00–' + hh + ':59';
        if (peakPill) peakPill.textContent = '已选 ' + rangeLabel;
        if (titleEl) titleEl.textContent = rangeLabel + ' 区间动态';
      } else {
        if (peakPill) peakPill.textContent = computeDailyActiveSpanText(hourly);
        if (titleEl) titleEl.textContent = '当日动态';
      }

      const filtered = hasSelected
        ? allTimeline.filter(function(ev) {
            const h = typeof ev.activityHour === 'number' ? ev.activityHour : new Date(ev.createdAt).getHours();
            return h === selectedDailyHour;
          })
        : allTimeline;

      const cntEl = document.getElementById('dailyTimelineCount');
      if (cntEl) cntEl.textContent = String(filtered.length);

      const tlEl = document.getElementById('dailyActivityTimeline');
      if (!tlEl) return;
      if (filtered.length === 0) {
        tlEl.innerHTML = '<div class="empty-state" style="padding:24px;"><div style="font-size:12.5px;color:var(--text-muted);">' +
          (hasSelected ? '该时段无动态' : '当日无动静') + '</div></div>';
        return;
      }

      tlEl.innerHTML = filtered.map(function(ev) {
        const winText = ev.timeWindowText || ('约 ' + fmtTime(ev.createdAt).slice(11));
        return buildEventRowHtml(
          ev,
          '<span class="daily-ev-win mono">' + esc(winText) + '</span>',
          'daily'
        );
      }).join('');
    }

    async function loadDailyReport(dateKeyOverride) {
      const targetDate = dateKeyOverride || selectedReviewDate || getFallbackTodayKey();
      selectedReviewDate = targetDate;
      if (!calendarMonthKey) calendarMonthKey = targetDate.slice(0, 7);

      const res = await fetch('/api/daily-report?date=' + encodeURIComponent(targetDate)).then(function(r) { return r.json(); });
      if (!res || !res.ok) return;

      const rep = res.report;
      cachedDailyReport = rep || null;
      const hasAct = Boolean(res.hasActivity);

      const titleEl = document.getElementById('dailyDetailDateTitle');
      if (titleEl) titleEl.textContent = res.dateKey || targetDate;

      const statusPill = document.getElementById('dailyDetailStatusPill');
      if (statusPill) {
        statusPill.textContent = hasAct ? '有动静' : '无动静';
        statusPill.className = 'pill ' + (hasAct ? 'ok' : '');
      }

      const updEl = document.getElementById('dailyUpdatedAtHint');
      if (updEl) {
        updEl.textContent = rep && rep.generatedAt ? ('更新于 ' + fmtTime(rep.generatedAt).slice(11)) : '';
      }

      renderDailyProfileCard(rep);
      renderDailyActivitySection();
    }

    async function loadProfileAnalytics() {
      const res = await fetch('/api/analytics/profile?range=' + encodeURIComponent(activeProfileRange)).then(function(r) { return r.json(); });
      if (!res || !res.ok || !res.analytics) return;
      const a = res.analytics;
      const acc = a.accountSummary || {};
      const hab = a.contentHabits || {};

      const savedPill = document.getElementById('profileSavedMetaPill');
      if (savedPill) {
        if (a.computedAt) {
          savedPill.textContent = '更新于 ' + fmtTime(a.computedAt).slice(5);
          savedPill.classList.remove('hidden');
        } else {
          savedPill.classList.add('hidden');
        }
      }

      // 互动常客榜（已排除被监控人本人；点击跳转至本地备份中该评论者最近一次留言）
      const comms = a.topCommenters || [];
      document.getElementById('profileCommentersCount').textContent = String(comms.length);
      const commTbody = document.getElementById('profileTopCommentersTbody');
      if (comms.length === 0) {
        commTbody.innerHTML = '<tr><td colspan="4" style="text-align:center;color:var(--text-muted);padding:26px;">期内暂无互动评论记录</td></tr>';
      } else {
        commTbody.innerHTML = comms.map(function(u) {
          const clickAttr = u.lastNoteId
            ? ' style="cursor:pointer;" title="点击查看最近一条留言" onclick="openCommenterLatestInArchive(\\'' + esc(u.lastNoteId) + '\\', \\'' + esc(u.lastCommentId || '') + '\\')"'
            : '';
          return '<tr' + clickAttr + '>' +
            '<td><div style="font-weight:500;">' + esc(u.nickname) + '</div>' +
            (u.userRedId ? '<div class="mono" style="font-size:11px;color:var(--text-muted);">ID ' + esc(u.userRedId) + '</div>' : '') + '</td>' +
            '<td style="color:var(--text-secondary);">' + esc(u.ipLocation || '-') + '</td>' +
            '<td class="mono"><strong>' + u.commentCount + '</strong>' + (u.deletedCount > 0 ? '<span style="color:var(--danger);font-size:11px;"> (-' + u.deletedCount + ')</span>' : '') + '</td>' +
            '<td class="mono" style="font-size:11.5px;color:var(--text-muted);">' + esc(fmtTime(u.lastCommentAt)) + '</td>' +
          '</tr>';
        }).join('');
      }

      // 数据变化（IP 足迹 + 周期净变 + 内容与资料变化）
      const ips = a.ipFootprint || [];
      document.getElementById('profileIpCount').textContent = ips.length + ' 地';
      const ipWrap = document.getElementById('profileIpFootprint');
      ipWrap.innerHTML = ips.length === 0
        ? '<span style="font-size:12px;color:var(--text-muted);">暂无 IP 足迹记录</span>'
        : ips.map(function(x, idx) {
            return '<span class="pill ' + (idx === 0 ? 'accent' : '') + '">' + esc(x.ipLocation) + ' <strong class="mono">' + x.count + '</strong></span>';
          }).join('');

      document.getElementById('profileHabitsGrid').innerHTML =
        '<div class="habit-item"><span style="color:var(--text-secondary);">活跃 / 监控天数</span><strong class="mono">' + (a.activeDays || 0) + ' / ' + (a.daysMonitored || 0) + '</strong></div>' +
        '<div class="habit-item"><span style="color:var(--text-secondary);">粉丝变化</span><strong class="mono">' + esc(fmtSigned(acc.fansNet)) + '</strong></div>' +
        '<div class="habit-item"><span style="color:var(--text-secondary);">获赞收藏变化</span><strong class="mono">' + esc(fmtSigned(acc.interactionNet)) + '</strong></div>' +
        '<div class="habit-item"><span style="color:var(--text-secondary);">新发 / 改文 / 删帖</span><strong class="mono">' + (hab.newNotes || 0) + ' / ' + (hab.editedNotes || 0) + ' / ' + (hab.deletedNotes || 0) + '</strong></div>' +
        '<div class="habit-item"><span style="color:var(--text-secondary);">IP 属地变更</span><strong class="mono">' + (hab.ipChanges || 0) + ' 次</strong></div>' +
        '<div class="habit-item"><span style="color:var(--text-secondary);">更换头像</span><strong class="mono">' + (hab.avatarChanges || 0) + ' 次</strong></div>' +
        '<div class="habit-item"><span style="color:var(--text-secondary);">资料改名/签名</span><strong class="mono">' + (hab.profileFieldChanges || 0) + ' 次</strong></div>' +
        '<div class="habit-item"><span style="color:var(--text-secondary);">新增 / 删除评论</span><strong class="mono">' + (hab.newComments || 0) + ' / ' + (hab.deletedComments || 0) + '</strong></div>';

      // 高频互动作品
      const notes = a.topActiveNotes || [];
      document.getElementById('profileTopNotesCount').textContent = String(notes.length);
      const notesTbody = document.getElementById('profileTopNotesTbody');
      if (notes.length === 0) {
        notesTbody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:var(--text-muted);padding:26px;">暂无作品记录</td></tr>';
      } else {
        notesTbody.innerHTML = notes.map(function(n) {
          const stPill = n.status === 'DELETED' ? '<span class="pill danger">已删</span>' : '<span class="pill ok">正常</span>';
          return '<tr style="cursor:pointer;" onclick="openNoteDetail(\\'' + esc(n.noteId) + '\\')">' +
            '<td><div style="font-weight:500;">' + esc(n.title) + '</div><div class="mono" style="font-size:11px;color:var(--text-muted);">' + esc(n.publishTimeText) + '</div></td>' +
            '<td>' + stPill + '</td>' +
            '<td class="mono">' + esc(n.likedRaw) + '</td>' +
            '<td class="mono">' + (n.commentsInRange || 0) + '</td>' +
            '<td class="mono">' + (n.editCount || 0) + '</td>' +
          '</tr>';
        }).join('');
      }
    }

    async function loadArchiveNotes() {
      const res = await fetch('/api/notes?filter=' + encodeURIComponent(activeNoteFilter)).then(function(r) { return r.json(); });
      cachedNotes = res.notes || [];
      renderArchiveNotesGrid();
    }

    function renderArchiveNotesGrid() {
      const grid = document.getElementById('archiveNotesGrid');
      const kw = (document.getElementById('archiveSearchInput').value || '').trim().toLowerCase();
      const notes = kw
        ? cachedNotes.filter(function(n) {
            return (n.title || '').toLowerCase().includes(kw) ||
              (n.desc || '').toLowerCase().includes(kw) ||
              (n.noteId || '').toLowerCase().includes(kw) ||
              (n.ipLocation || '').toLowerCase().includes(kw);
          })
        : cachedNotes;

      if (notes.length === 0) {
        grid.innerHTML = '<div class="panel" style="grid-column:1/-1;"><div class="empty-state"><div class="empty-title">无匹配作品</div></div></div>';
        return;
      }

      grid.innerHTML = notes.map(function(n) {
        const cover = (n.localPhotoPaths && n.localPhotoPaths[0]) || n.coverUrl || '';
        const isDel = n.status === 'DELETED';
        const isSusp = n.status === 'SUSPECTED_DELETED';
        const isEdited = Boolean(n.lastEditedTimeText) || n.editCount > 0;
        const pubTime = n.verifiedTimeText || n.latestRenderedTimeText || fmtTime(n.firstSeenAt);
        const photoCnt = (n.localPhotoPaths || []).length;
        const badges = [];
        if (isDel) badges.push('<span class="pill danger" style="backdrop-filter:blur(6px);">已删</span>');
        else if (isSusp) badges.push('<span class="pill warn" style="backdrop-filter:blur(6px);">疑似隐藏</span>');
        if (isEdited) badges.push('<span class="pill warn" style="backdrop-filter:blur(6px);">已编辑</span>');
        if (!isDel && !isSusp && !n.isBaseline) badges.push('<span class="pill accent" style="backdrop-filter:blur(6px);">新帖</span>');
        const statusChip = badges.join(' ');

        return '<article class="note-card ' + (isDel ? 'deleted' : '') + '" tabindex="0" onclick="openNoteDetail(\\'' + esc(n.noteId) + '\\')" onkeydown="if(event.key===\\'Enter\\')openNoteDetail(\\'' + esc(n.noteId) + '\\')">' +
          '<div class="note-cover-wrap">' +
            (cover ? '<img class="note-cover" loading="lazy" src="' + esc(cover) + '" alt="" />' : '<div class="note-cover-empty">无封面</div>') +
            '<div class="note-cover-badges">' +
              '<span style="display:flex;gap:4px;flex-wrap:wrap;">' + statusChip + '</span>' +
              (photoCnt > 0 ? '<span class="photo-count-chip mono">' + photoCnt + ' 图</span>' : '') +
            '</div>' +
          '</div>' +
          '<div class="note-body">' +
            '<div class="note-title">' + esc(n.title || '（无标题）') + '</div>' +
            (isEdited ? '<div class="mono" style="font-size:11px;color:var(--warn);">编辑于 ' + esc(n.lastEditedTimeText) + '</div>' : '') +
            (isDel && n.estimatedDeleteWindow ? '<div style="font-size:11.5px;color:var(--danger);">' + esc(n.estimatedDeleteWindow) + '</div>' : '') +
            '<div class="note-meta">' +
              '<span class="mono" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + esc(pubTime) + (n.ipLocation ? ' · ' + esc(n.ipLocation) : '') + '</span>' +
              '<span class="mono" style="flex-shrink:0;">♥ ' + esc(n.likedRaw) + ' · 💬 ' + esc(n.commentRaw) + '</span>' +
            '</div>' +
          '</div>' +
        '</article>';
      }).join('');
    }

    async function openCommenterLatestInArchive(noteId, commentId) {
      if (!noteId) return;
      openArchiveSub('notes');
      await openNoteDetail(noteId, commentId);
    }

    async function openNoteDetail(noteId, focusCommentId) {
      const res = await fetch('/api/notes/' + encodeURIComponent(noteId)).then(function(r) { return r.json(); });
      if (!res.ok) return showToast(res.error || '未找到存档', 'danger');
      const n = res.note;
      const comments = res.comments || [];
      const revisions = res.revisions || [];
      const photos = n.localPhotoPaths || [];

      document.getElementById('drawerTitle').textContent = n.title || '（无标题）';
      const notePhotoKey = photos.length ? registerLightboxGroup(photos) : '';
      const photosHtml = notePhotoKey
        ? '<div class="thumb-row">' + photos.map(function(p, idx) {
            return '<img class="thumb-img" style="width:96px;height:96px;" src="' + esc(p) + '" alt="作品图片" onclick="openLightboxGroup(\\'' + notePhotoKey + '\\',' + idx + ')" />';
          }).join('') + '</div>'
        : '';

      const commsHtml = comments.length
        ? comments.map(function(c) {
            const cTime = c.verifiedTimeText || c.latestRenderedTimeText || fmtTime(c.firstSeenAt);
            const authorLabel = c.userRedId && !String(c.nickname).includes(c.userRedId)
              ? (c.nickname + ' (' + c.userRedId + ')')
              : c.nickname;
            const targetLabel = c.targetNickname
              ? (c.targetRedId && !String(c.targetNickname).includes(c.targetRedId)
                  ? (c.targetNickname + ' (' + c.targetRedId + ')')
                  : c.targetNickname)
              : '';
            const cPhotoKey = (c.localPhotoPaths || []).length ? registerLightboxGroup(c.localPhotoPaths) : '';
            const cPhotos = cPhotoKey
              ? '<div class="thumb-row">' + c.localPhotoPaths.map(function(p, idx) {
                  return '<img class="thumb-img" style="width:52px;height:52px;" src="' + esc(p) + '" alt="评论配图" onclick="openLightboxGroup(\\'' + cPhotoKey + '\\',' + idx + ')" />';
                }).join('') + '</div>'
              : '';
            const isTargetComment = Boolean(focusCommentId && c.commentId === focusCommentId);
            return '<div class="comment-item' + (isTargetComment ? ' is-highlight' : '') + '" data-comment-id="' + esc(c.commentId) + '">' +
              '<div class="comment-head">' +
                '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">' +
                  '<strong style="font-size:12.5px;">' + esc(authorLabel) + '</strong>' +
                  (c.ipLocation ? '<span class="pill">' + esc(c.ipLocation) + '</span>' : '') +
                  (c.status === 'DELETED' ? '<span class="pill danger">已删</span>' : '') +
                '</div>' +
                '<span class="mono" style="font-size:11px;color:var(--text-muted);">' + esc(cTime) + '</span>' +
              '</div>' +
              '<div style="font-size:12.5px;color:var(--text-secondary);">' + (targetLabel ? '<span style="color:var(--text-muted);">回复 @' + esc(targetLabel) + ' </span>' : '') + esc(c.content) + '</div>' +
              (c.status === 'DELETED' && c.estimatedDeleteWindow ? '<div style="font-size:11.5px;color:var(--danger);">' + esc(c.estimatedDeleteWindow) + '</div>' : '') +
              cPhotos +
            '</div>';
          }).join('')
        : '<div style="color:var(--text-muted);font-size:12.5px;padding:12px 0;">暂无评论</div>';

      const revisionsHtml = revisions.length
        ? '<div>' +
            '<div style="display:flex;align-items:center;justify-content:space-between;padding-bottom:8px;border-bottom:1px solid var(--border);font-size:12px;font-weight:600;color:var(--text-secondary);">' +
              '<span>编辑记录</span><span class="mono">' + revisions.length + '</span>' +
            '</div>' +
            revisions.map(function(rev) {
              const editAtLabel = rev.editedTimeText || rev.estimatedEditWindow || fmtTime(rev.changedAt);
              const textChanged = rev.oldTitle !== rev.newTitle || rev.oldDesc !== rev.newDesc;
              return '<div class="comment-item">' +
                '<div class="comment-head">' +
                  '<span class="pill warn"><span class="pill-dot"></span>编辑于 ' + esc(editAtLabel) + '</span>' +
                  '<span class="mono" style="font-size:11px;color:var(--text-muted);">记录于 ' + esc(fmtTime(rev.changedAt)) + '</span>' +
                '</div>' +
                (textChanged
                  ? '<div class="diff-grid">' +
                      '<pre class="diff-box before">' + esc((rev.oldTitle ? rev.oldTitle + '\\n' : '') + rev.oldDesc) + '</pre>' +
                      '<pre class="diff-box after">' + esc((rev.newTitle ? rev.newTitle + '\\n' : '') + rev.newDesc) + '</pre>' +
                    '</div>'
                  : '<div style="font-size:12px;color:var(--text-muted);">正文未变（配图、封面或标签更新）</div>') +
              '</div>';
            }).join('') +
          '</div>'
        : '';

      document.getElementById('drawerBody').innerHTML =
        (n.status === 'DELETED' ? '<div class="pill danger" style="align-self:flex-start;"><span class="pill-dot"></span>已删除 · ' + esc(n.estimatedDeleteWindow || '本地已保留') + '</div>' : '') +
        '<div class="drawer-meta-grid">' +
          '<div class="drawer-meta-item" style="cursor:pointer;" onclick="copyText(\\'' + esc(n.noteId) + '\\')" title="点击复制 ID"><div class="drawer-meta-lbl">笔记 ID</div><div class="drawer-meta-val mono">' + esc(n.noteId) + '</div></div>' +
          '<div class="drawer-meta-item"><div class="drawer-meta-lbl">发布时间</div><div class="drawer-meta-val mono">' + esc(n.verifiedTimeText || n.firstRenderedTimeText || '-') + '</div></div>' +
          (n.lastEditedTimeText ? '<div class="drawer-meta-item"><div class="drawer-meta-lbl">最后编辑</div><div class="drawer-meta-val mono" style="color:var(--warn);">' + esc(n.lastEditedTimeText) + '</div></div>' : '') +
          '<div class="drawer-meta-item"><div class="drawer-meta-lbl">IP 属地</div><div class="drawer-meta-val">' + esc(n.ipLocation || '-') + '</div></div>' +
          '<div class="drawer-meta-item"><div class="drawer-meta-lbl">互动</div><div class="drawer-meta-val mono">♥ ' + esc(n.likedRaw) + ' · ★ ' + esc(n.collectedRaw) + ' · 💬 ' + esc(n.commentRaw) + '</div></div>' +
        '</div>' +
        '<pre class="diff-box" style="margin-top:0;">' + esc(n.desc || '（无正文）') + '</pre>' +
        photosHtml +
        revisionsHtml +
        '<div>' +
          '<div style="display:flex;align-items:center;justify-content:space-between;padding-bottom:8px;border-bottom:1px solid var(--border);font-size:12px;font-weight:600;color:var(--text-secondary);">' +
            '<span>评论存档</span><span class="mono">' + comments.length + '</span>' +
          '</div>' +
          commsHtml +
        '</div>';

      document.getElementById('noteDrawer').classList.remove('hidden');
      if (focusCommentId) {
        setTimeout(function() {
          const items = document.querySelectorAll('#drawerBody .comment-item[data-comment-id]');
          for (let i = 0; i < items.length; i++) {
            if (items[i].getAttribute('data-comment-id') === focusCommentId) {
              items[i].scrollIntoView({ behavior: 'smooth', block: 'center' });
              const targetEl = items[i];
              setTimeout(function() { targetEl.classList.remove('is-highlight'); }, 3000);
              break;
            }
          }
        }, 80);
      }
    }

    function closeDrawer() {
      document.getElementById('noteDrawer').classList.add('hidden');
    }

    function copyText(text, customToast) {
      const done = function() {
        showToast(customToast || ('已复制 ' + text), 'ok');
      };
      const fallbackCopy = function() {
        try {
          const ta = document.createElement('textarea');
          ta.value = text;
          ta.setAttribute('readonly', '');
          ta.style.position = 'fixed';
          ta.style.left = '-9999px';
          ta.style.top = '0';
          document.body.appendChild(ta);
          ta.select();
          const ok = document.execCommand('copy');
          document.body.removeChild(ta);
          if (ok) done();
          return ok;
        } catch (e) {
          return false;
        }
      };
      if (navigator.clipboard && navigator.clipboard.writeText && window.isSecureContext) {
        navigator.clipboard.writeText(text).then(done).catch(fallbackCopy);
      } else {
        fallbackCopy();
      }
    }

    function openSingleLightbox(url) {
      if (!url) return;
      openLightbox([url], 0);
    }

    function openLightbox(urls, idx) {
      if (!urls || urls.length === 0) return;
      lightboxImages = urls;
      lightboxIndex = Math.max(0, Math.min(idx || 0, urls.length - 1));
      renderLightbox();
      document.getElementById('lightbox').classList.remove('hidden');
    }

    function renderLightbox() {
      const url = lightboxImages[lightboxIndex];
      document.getElementById('lightboxImg').src = url;
      document.getElementById('lightboxOpenRaw').href = url;
      const multi = lightboxImages.length > 1;
      document.getElementById('lightboxPrev').classList.toggle('hidden', !multi);
      document.getElementById('lightboxNext').classList.toggle('hidden', !multi);
      const cnt = document.getElementById('lightboxCounter');
      cnt.textContent = (lightboxIndex + 1) + ' / ' + lightboxImages.length;
      cnt.classList.toggle('hidden', !multi);
    }

    function stepLightbox(delta) {
      if (lightboxImages.length <= 1) return;
      lightboxIndex = (lightboxIndex + delta + lightboxImages.length) % lightboxImages.length;
      renderLightbox();
    }

    function closeLightbox() {
      document.getElementById('lightbox').classList.add('hidden');
    }

    async function runNow() {
      const isCloudOnline = Boolean(currentState && currentState.status && currentState.status.cloudOnline);
      if (isCloudOnline) {
        const confirmed = await askConfirm(
          '云端正在运行',
          '仍要在本地执行立即检查吗？',
          '仍然检查',
          '云端当前在线运行，本地同时检查可能导致两端同时访问小红书，存在异地风控或登录失效风险'
        );
        if (!confirmed) return;
      }
      const res = await fetch('/api/actions/run-now', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force: isCloudOnline })
      }).then(function(r) { return r.json(); });
      if (res && res.requiresConfirm) {
        const confirmed2 = await askConfirm(
          '云端正在运行',
          '仍要在本地执行立即检查吗？',
          '仍然检查',
          res.message || '云端当前在线运行，两端同时访问小红书容易触发异地风控或登录失效'
        );
        if (!confirmed2) return;
        const forced = await fetch('/api/actions/run-now', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ force: true })
        }).then(function(r) { return r.json(); });
        showToast(forced.message || '已开始检查主页动态', forced.ok === false ? 'warn' : 'ok');
        setTimeout(loadOverview, 500);
        if (cbOpen) setTimeout(pollCloudBrowserStatus, 350);
        return;
      }
      showToast(res.message || '已开始检查主页动态', res.ok === false ? 'warn' : 'ok');
      setTimeout(loadOverview, 500);
      if (cbOpen) setTimeout(pollCloudBrowserStatus, 350);
    }

    async function runFullScan() {
      const isCloudOnline = Boolean(currentState && currentState.status && currentState.status.cloudOnline);
      if (isCloudOnline) {
        const confirmed = await askConfirm(
          '云端正在运行',
          '仍要在本地检查全部笔记吗？',
          '仍然检查',
          '云端当前在线运行，本地同时检查全部笔记会导致两端同时访问小红书，容易触发异地风控或登录失效'
        );
        if (!confirmed) return;
      }
      const res = await fetch('/api/actions/run-now', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fullScan: true, force: isCloudOnline })
      }).then(function(r) { return r.json(); });
      if (res && res.requiresConfirm) {
        const confirmed2 = await askConfirm(
          '云端正在运行',
          '仍要在本地检查全部笔记吗？',
          '仍然检查',
          res.message || '云端当前在线运行，两端同时访问小红书容易触发异地风控或登录失效'
        );
        if (!confirmed2) return;
        const forced = await fetch('/api/actions/run-now', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fullScan: true, force: true })
        }).then(function(r) { return r.json(); });
        showToast(forced.message || '已开始检查全部笔记', forced.ok === false ? 'warn' : 'ok');
        setTimeout(loadOverview, 500);
        if (cbOpen) setTimeout(pollCloudBrowserStatus, 350);
        return;
      }
      showToast(res.message || '已开始检查全部笔记', res.ok === false ? 'warn' : 'ok');
      setTimeout(loadOverview, 500);
      if (cbOpen) setTimeout(pollCloudBrowserStatus, 350);
    }

    async function restoreLocalFromCloudStandby() {
      const confirmed = await askConfirm(
        '云端正在运行',
        '确定临时恢复本地定时监控吗？',
        '仍然恢复',
        '恢复后两端同时自动检查存在异地风控与重复推送风险；顶部状态条将变为红色提醒，点击「暂停」或关闭页面重开后会自动恢复绿色待机'
      );
      if (!confirmed) return;
      try { sessionStorage.setItem(CLOUD_OVERRIDE_SESSION_KEY, '1'); } catch (e) {}
      await fetch('/api/actions/resume', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ overrideCloudStandby: true })
      });
      showToast('已临时恢复本地监控', 'warn');
      loadOverview();
    }

    async function togglePause() {
      const st = (currentState && currentState.status) || {};
      // 正在执行检查时，点击按钮一律立即中断当前浏览器检查并暂停/恢复云端待机
      if (st.isRunningNow) {
        try { sessionStorage.removeItem(CLOUD_OVERRIDE_SESSION_KEY); } catch (e) {}
        await fetch('/api/actions/pause', { method: 'POST' });
        showToast(st.cloudOnline ? '正在停止当前检查并恢复云端绿框待机...' : '正在停止当前检查并暂停监控...', 'warn');
        loadOverview();
        setTimeout(loadOverview, 500);
        return;
      }
      const isPaused = Boolean(st.mode && st.mode.startsWith('PAUSED'));
      const isCloudOnline = Boolean(st.cloudOnline);
      if (isPaused && isCloudOnline) {
        await restoreLocalFromCloudStandby();
        return;
      }
      if (!isPaused) {
        try { sessionStorage.removeItem(CLOUD_OVERRIDE_SESSION_KEY); } catch (e) {}
      }
      await fetch(isPaused ? '/api/actions/resume' : '/api/actions/pause', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      });
      showToast(
        isPaused
          ? '已继续定时监控'
          : (isCloudOnline ? '已暂停本地监控，恢复云端绿框待机' : '已暂停定时监控'),
        isPaused ? 'ok' : 'warn'
      );
      loadOverview();
    }

    function stopCloudBrowserPolling() {
      if (cbPollTimer) {
        clearTimeout(cbPollTimer);
        cbPollTimer = null;
      }
      if (cbWheelFlushTimer) {
        clearTimeout(cbWheelFlushTimer);
        cbWheelFlushTimer = null;
      }
      cbWheelAccumY = 0;
    }

    function scheduleNextCloudBrowserPoll() {
      if (cbPollTimer) {
        clearTimeout(cbPollTimer);
        cbPollTimer = null;
      }
      if (!cbOpen) return;
      const st = (currentState && currentState.status) || {};
      const isFastMode = Boolean(
        cbOpening ||
          st.isRunningNow ||
          (cbState && (cbState.mode === 'SPECTATE_PATROL' || cbState.mode === 'STARTING'))
      );
      cbPollTimer = setTimeout(pollCloudBrowserStatus, isFastMode ? 800 : 1800);
    }

    async function cbFetchJson(url, opts) {
      const resp = await fetch(url, opts);
      if (resp.status === 401) {
        location.replace('/login');
        return null;
      }
      return resp.json();
    }

    function isCloudBrowserLockedNow() {
      const st = (currentState && currentState.status) || {};
      if (st.isRunningNow) return true;
      if (cbState && (cbState.mode === 'SPECTATE_PATROL' || cbState.mode === 'POST_PATROL_CHOICE')) return true;
      if (
        st.nextRunAt &&
        (st.mode === 'NORMAL' || st.mode === 'NIGHT' || st.mode === 'BURST')
      ) {
        const remainMs = new Date(st.nextRunAt).getTime() - (Date.now() + serverClockOffsetMs);
        if (remainMs <= 0) return true;
      }
      return false;
    }

    function releaseCbFrameBlob() {
      cbFrameFetchSeq = 0;
      if (cbFrameBlobUrl) {
        URL.revokeObjectURL(cbFrameBlobUrl);
        cbFrameBlobUrl = '';
      }
    }

    async function loadCloudBrowserFrame(targetSeq) {
      if (!targetSeq || !cbOpen) return;
      cbFrameFetchSeq = targetSeq;
      try {
        const resp = await fetch('/api/cloud-browser/frame?seq=' + targetSeq, { cache: 'no-store' });
        if (resp.status === 401) {
          location.replace('/login');
          return;
        }
        if (!resp.ok || resp.status === 204) {
          if (cbLastRenderedSeq === targetSeq) cbLastRenderedSeq = 0;
          return;
        }
        const blob = await resp.blob();
        if (!cbOpen || cbFrameFetchSeq !== targetSeq || !blob || blob.size === 0) {
          if (cbLastRenderedSeq === targetSeq && (!blob || blob.size === 0)) cbLastRenderedSeq = 0;
          return;
        }
        const nextUrl = URL.createObjectURL(blob);
        const img = document.getElementById('cbPreviewImg');
        const loading = document.getElementById('cbLoadingText');
        if (!img) {
          URL.revokeObjectURL(nextUrl);
          return;
        }
        const prevUrl = cbFrameBlobUrl;
        img.onload = function() {
          if (prevUrl && prevUrl !== nextUrl) {
            URL.revokeObjectURL(prevUrl);
          }
          if (!cbOpen) return;
          img.classList.remove('hidden');
          if (loading) loading.classList.add('hidden');
        };
        img.onerror = function() {
          URL.revokeObjectURL(nextUrl);
          if (cbFrameBlobUrl === nextUrl) cbFrameBlobUrl = prevUrl;
          if (cbLastRenderedSeq === targetSeq) cbLastRenderedSeq = 0;
        };
        cbFrameBlobUrl = nextUrl;
        img.src = nextUrl;
      } catch (e) {
        if (cbLastRenderedSeq === targetSeq) cbLastRenderedSeq = 0;
      }
    }

    function updateCloudBrowserCountdownUi() {
      const modal = document.getElementById('cloudBrowserModal');
      if (!modal || modal.classList.contains('hidden')) return;
      const st = (currentState && currentState.status) || {};
      const modePill = document.getElementById('cbModePill');
      const cdPill = document.getElementById('cbCountdownPill');
      const banner = document.getElementById('cbBanner');
      const screenWrap = document.getElementById('cbScreenWrap');
      const spectateBadge = document.getElementById('cbSpectateBadge');
      const uploadBtn = document.getElementById('cbUploadBtn');

      const hasScheduledCountdown = Boolean(
        !st.isRunningNow &&
          st.nextRunAt &&
          (st.mode === 'NORMAL' || st.mode === 'NIGHT' || st.mode === 'BURST')
      );
      const remainMs = hasScheduledCountdown
        ? new Date(st.nextRunAt).getTime() - (Date.now() + serverClockOffsetMs)
        : null;
      const isDueOrRunning = Boolean(
        st.isRunningNow ||
          (cbState && cbState.mode === 'SPECTATE_PATROL') ||
          (remainMs !== null && remainMs <= 0)
      );
      const isWarn30s = Boolean(!isDueOrRunning && remainMs !== null && remainMs > 0 && remainMs <= 30000);

      if (cdPill) {
        if (st.isRunningNow || (cbState && cbState.mode === 'SPECTATE_PATROL')) {
          cdPill.textContent = '检查中';
          cdPill.className = 'pill accent mono';
        } else if (remainMs !== null && remainMs <= 0) {
          cdPill.textContent = '距下次监控 00:00';
          cdPill.className = 'pill danger mono';
        } else if (remainMs !== null) {
          cdPill.textContent = '距下次监控 ' + fmtCountdown(remainMs);
          cdPill.className = isWarn30s ? 'pill warn mono' : 'pill mono';
        } else {
          cdPill.textContent = st.mode && st.mode.startsWith('PAUSED') ? '已暂停' : '空闲中';
          cdPill.className = 'pill mono';
        }
      }

      const cbFullBtn = document.getElementById('cbFullScanBtn');
      const cbRunBtn = document.getElementById('cbRunNowBtn');
      if (cbFullBtn) cbFullBtn.disabled = Boolean(isDueOrRunning);
      if (cbRunBtn) cbRunBtn.disabled = Boolean(isDueOrRunning);

      if (modePill) {
        if (isDueOrRunning) {
          modePill.textContent = '观看检查中';
          modePill.className = 'pill accent';
        } else if (cbState && cbState.mode === 'POST_PATROL_CHOICE') {
          modePill.textContent = '检查完成';
          modePill.className = 'pill ok';
        } else if (cbState && cbState.mode === 'STARTING') {
          modePill.textContent = '加载中';
          modePill.className = 'pill accent';
        } else if (cbState && cbState.mode === 'ERROR') {
          modePill.textContent = '暂不可用';
          modePill.className = 'pill danger';
        } else if (isWarn30s) {
          modePill.textContent = '即将检查';
          modePill.className = 'pill warn';
        } else if (cbState && cbState.mode === 'INTERACTIVE') {
          modePill.textContent = '可操作';
          modePill.className = 'pill ok';
        } else {
          modePill.textContent = '连接中';
          modePill.className = 'pill';
        }
      }

      if (banner) {
        if (isDueOrRunning) {
          const prog = st.progressText ? ' · ' + st.progressText : '';
          banner.textContent = '正在自动检查' + prog;
          banner.className = 'cb-banner is-spectate';
        } else if (cbState && cbState.mode === 'POST_PATROL_CHOICE') {
          banner.textContent = '检查已完成，请在弹窗中选择去向';
          banner.className = 'cb-banner is-spectate';
        } else if (cbState && cbState.mode === 'STARTING' && cbFrameBlobUrl) {
          banner.textContent = cbState.message || '正在打开页面...';
          banner.className = 'cb-banner is-spectate';
        } else if (isWarn30s) {
          const secLeft = Math.max(1, Math.ceil(remainMs / 1000));
          banner.textContent = secLeft + ' 秒后开始自动检查，即将暂停操作';
          banner.className = 'cb-banner is-warn';
        } else if (cbState && cbState.mode === 'ERROR') {
          banner.textContent = cbState.message || '启动云端浏览器失败';
          banner.className = 'cb-banner is-warn';
        } else {
          banner.className = 'cb-banner hidden';
        }
      }

      const postPatrolDlg = document.getElementById('cbPostPatrolDialog');
      if (postPatrolDlg) {
        const shouldShowChoice = Boolean(
          cbOpen &&
            !isDueOrRunning &&
            !cbChoosingDestination &&
            cbState &&
            cbState.mode === 'POST_PATROL_CHOICE'
        );
        if (shouldShowChoice) {
          const descEl = document.getElementById('cbPostPatrolDesc');
          const profName = currentState && currentState.profile && currentState.profile.nickname;
          if (descEl) {
            descEl.textContent = profName
              ? '选择回到首页或留在「' + profName + '」主页'
              : '选择继续浏览的页面';
          }
          postPatrolDlg.classList.remove('hidden');
        } else {
          postPatrolDlg.classList.add('hidden');
        }
      }

      const canInteract = Boolean(
        !isDueOrRunning &&
          cbState &&
          cbState.mode === 'INTERACTIVE' &&
          cbState.interactiveAllowed
      );

      if (screenWrap) screenWrap.classList.toggle('is-locked', !canInteract);
      if (spectateBadge) spectateBadge.classList.toggle('hidden', !isDueOrRunning);

      document.querySelectorAll('#cloudBrowserModal .cb-ctl').forEach(function(el) {
        el.disabled = !canInteract;
      });
      if (uploadBtn) {
        const readyForUpload = Boolean(canInteract && cbState && cbState.canUploadPost);
        uploadBtn.disabled = !readyForUpload;
        uploadBtn.classList.toggle('btn-primary', readyForUpload);
        uploadBtn.title = readyForUpload
          ? '选择本地图片上传（单张 ≤ 20MB，总计 ≤ 100MB）'
          : '点击「发帖」进入图文发布页后可用';
      }
    }

    function getContainedImgRect(img, fallbackW, fallbackH) {
      const rect = img.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      const nw = img.naturalWidth || fallbackW || 1366;
      const nh = img.naturalHeight || fallbackH || 880;
      const boxRatio = rect.width / rect.height;
      const imgRatio = nw / nh;
      let renderW = rect.width;
      let renderH = rect.height;
      let offsetX = 0;
      let offsetY = 0;
      if (boxRatio > imgRatio) {
        renderH = rect.height;
        renderW = renderH * imgRatio;
        offsetX = (rect.width - renderW) / 2;
      } else {
        renderW = rect.width;
        renderH = renderW / imgRatio;
        offsetY = (rect.height - renderH) / 2;
      }
      return {
        left: rect.left + offsetX,
        top: rect.top + offsetY,
        width: renderW,
        height: renderH
      };
    }

    function renderCloudBrowserState(state, statusObj) {
      if (state) cbState = state;
      if (statusObj) {
        if (!currentState) currentState = { status: statusObj };
        else currentState.status = statusObj;
        if (statusObj.serverNow) {
          // 仅在首次尚未校准时钟时初始化，避免慢响应/滚轮交互导致顶部倒计时来回跳动
          syncServerClockOffset(statusObj.serverNow, 0, false);
        }
      }

      const img = document.getElementById('cbPreviewImg');
      const loading = document.getElementById('cbLoadingText');
      if (cbState && cbState.frameSeq > 0 && img) {
        if (cbState.frameSeq !== cbLastRenderedSeq) {
          cbLastRenderedSeq = cbState.frameSeq;
          void loadCloudBrowserFrame(cbState.frameSeq);
        }
      } else if (loading && !cbFrameBlobUrl) {
        loading.textContent = (cbState && cbState.message) || '正在连接...';
        loading.classList.remove('hidden');
        if (img) img.classList.add('hidden');
      }

      updateCloudBrowserCountdownUi();
    }

    async function choosePostPatrolDestination(target) {
      if (!cbOpen || cbChoosingDestination) return;
      cbChoosingDestination = true;
      cbOpening = true;
      cbStateGen += 1;
      const promptEl = document.getElementById('cbPostPatrolDialog');
      if (promptEl) promptEl.classList.add('hidden');
      const targetLabel = target === 'monitored' ? '被监控小红书主页' : '小红书首页';
      cbState = Object.assign({}, cbState || {}, {
        active: true,
        mode: 'STARTING',
        interactiveAllowed: false,
        message: '正在打开' + targetLabel + '，请稍候...',
        canUploadPost: false
      });
      updateCloudBrowserCountdownUi();
      scheduleNextCloudBrowserPoll();
      try {
        const res = await cbFetchJson('/api/cloud-browser/open', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ target: target })
        });
        cbOpening = false;
        cbChoosingDestination = false;
        if (!cbOpen) return;
        if (res) {
          renderCloudBrowserState(res.state, res.status);
          if (!res.ok && res.message) {
            showToast(res.message, 'warn');
          }
        }
      } catch (e) {
        cbOpening = false;
        cbChoosingDestination = false;
        if (cbOpen) showToast('打开' + targetLabel + '失败，请重试', 'danger');
      }
    }

    async function pollCloudBrowserStatus() {
      cbPollTimer = null;
      if (!cbOpen) return;
      if (cbActionBusy || cbWheelFlushTimer) {
        scheduleNextCloudBrowserPoll();
        return;
      }
      const gen = cbStateGen;
      try {
        const res = await cbFetchJson('/api/cloud-browser/status');
        if (!cbOpen || cbActionBusy || gen !== cbStateGen) return;
        if (!res || !res.ok) return;
        // 打开/跳转启动阶段忽略尚未切换过来的旧 CLOSED / POST_PATROL_CHOICE 状态，防止覆盖 STARTING
        if (cbOpening && res.state && (res.state.mode === 'CLOSED' || res.state.mode === 'POST_PATROL_CHOICE')) return;
        renderCloudBrowserState(res.state, res.status);
      } catch (e) {
        // ignore transient poll error
      } finally {
        if (cbOpen) scheduleNextCloudBrowserPoll();
      }
    }

    async function openCloudBrowserModal() {
      cbOpen = true;
      cbOpening = true;
      cbChoosingDestination = false;
      cbPendingAction = null;
      cbLastRenderedSeq = 0;
      cbStateGen += 1;
      releaseCbFrameBlob();
      cbState = {
        active: true,
        mode: 'STARTING',
        interactiveAllowed: false,
        currentUrl: 'https://www.xiaohongshu.com/explore',
        message: '正在连接...',
        frameSeq: 0,
        viewportWidth: 1366,
        viewportHeight: 880,
        canUploadPost: false
      };
      const prevImg = document.getElementById('cbPreviewImg');
      if (prevImg) {
        prevImg.onload = null;
        prevImg.onerror = null;
        prevImg.removeAttribute('src');
        prevImg.classList.add('hidden');
      }
      const promptEl = document.getElementById('cbPostPatrolDialog');
      if (promptEl) promptEl.classList.add('hidden');
      document.getElementById('cloudBrowserModal').classList.remove('hidden');
      renderCloudBrowserState(cbState, currentState && currentState.status);
      stopCloudBrowserPolling();
      scheduleNextCloudBrowserPoll();
      try {
        const res = await cbFetchJson('/api/cloud-browser/open', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({})
        });
        cbOpening = false;
        if (!cbOpen) return;
        if (res) {
          renderCloudBrowserState(res.state, res.status);
          if (!res.ok && res.message) {
            showToast(res.message, 'warn');
          }
        }
      } catch (e) {
        cbOpening = false;
        if (cbOpen) showToast('无法打开云端浏览器，请重试', 'danger');
      }
    }

    async function closeCloudBrowserModal() {
      cbOpen = false;
      cbOpening = false;
      cbChoosingDestination = false;
      cbPendingAction = null;
      cbLastRenderedSeq = 0;
      cbStateGen += 1;
      stopCloudBrowserPolling();
      releaseCbFrameBlob();
      const prevImg = document.getElementById('cbPreviewImg');
      if (prevImg) {
        prevImg.onload = null;
        prevImg.onerror = null;
        prevImg.removeAttribute('src');
        prevImg.classList.add('hidden');
      }
      const promptEl = document.getElementById('cbPostPatrolDialog');
      if (promptEl) promptEl.classList.add('hidden');
      document.getElementById('cloudBrowserModal').classList.add('hidden');
      cbState = null;
      await fetch('/api/cloud-browser/close', { method: 'POST' }).catch(function() {});
    }

    async function cbSendAction(action) {
      if (!cbOpen || isCloudBrowserLockedNow()) return;
      if (cbActionBusy) {
        // 连续滚轮合并累加，其他操作保留最新一条，前一条结束后立刻补发
        if (action.type === 'wheel' && cbPendingAction && cbPendingAction.type === 'wheel') {
          cbPendingAction = {
            type: 'wheel',
            x: action.x,
            y: action.y,
            deltaY: Math.max(-2400, Math.min(2400, cbPendingAction.deltaY + action.deltaY))
          };
        } else {
          cbPendingAction = action;
        }
        return;
      }
      cbActionBusy = true;
      cbStateGen += 1;
      try {
        const res = await cbFetchJson('/api/cloud-browser/input', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(action)
        });
        if (res) {
          renderCloudBrowserState(res.state, res.status);
          if (!res.ok && res.message) {
            showToast(res.message, res.lockedForPatrol ? 'warn' : 'danger');
          }
        }
      } catch (e) {
        showToast('云端操作发送失败', 'danger');
      } finally {
        cbActionBusy = false;
        const nextAct = cbPendingAction;
        cbPendingAction = null;
        if (nextAct && cbOpen && !isCloudBrowserLockedNow()) {
          void cbSendAction(nextAct);
        }
      }
    }

    function handleCbScreenClick(e) {
      if (!cbOpen || isCloudBrowserLockedNow()) return;
      if (!cbState || cbState.mode !== 'INTERACTIVE' || !cbState.interactiveAllowed) return;
      const img = document.getElementById('cbPreviewImg');
      const wrap = document.getElementById('cbScreenWrap');
      if (!img || !wrap || img.classList.contains('hidden')) return;
      const vw = (cbState && cbState.viewportWidth) || 1366;
      const vh = (cbState && cbState.viewportHeight) || 880;
      const r = getContainedImgRect(img, vw, vh);
      if (!r || !r.width || !r.height) return;
      // 忽略点在左右/上下黑边留白上的点击
      if (e.clientX < r.left || e.clientX > r.left + r.width || e.clientY < r.top || e.clientY > r.top + r.height) {
        return;
      }
      const relX = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
      const relY = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
      const vx = Math.round(relX * vw);
      const vy = Math.round(relY * vh);

      const dot = document.getElementById('cbClickDot');
      if (dot) {
        const wrapRect = wrap.getBoundingClientRect();
        dot.style.left = Math.round(e.clientX - wrapRect.left) + 'px';
        dot.style.top = Math.round(e.clientY - wrapRect.top) + 'px';
        dot.classList.remove('hidden');
        dot.style.animation = 'none';
        void dot.offsetWidth;
        dot.style.animation = '';
        setTimeout(function() { dot.classList.add('hidden'); }, 450);
      }
      cbSendAction({ type: 'click', x: vx, y: vy });
    }

    function handleCbScreenWheel(e) {
      if (!cbOpen) return;
      e.preventDefault();
      if (isCloudBrowserLockedNow()) return;
      if (!cbState || cbState.mode !== 'INTERACTIVE' || !cbState.interactiveAllowed) return;
      const img = document.getElementById('cbPreviewImg');
      const vw = (cbState && cbState.viewportWidth) || 1366;
      const vh = (cbState && cbState.viewportHeight) || 880;
      const r = img ? getContainedImgRect(img, vw, vh) : null;
      cbWheelLastPos = {
        x: r && r.width ? Math.round(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * vw) : Math.round(vw * 0.5),
        y: r && r.height ? Math.round(Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)) * vh) : Math.round(vh * 0.5)
      };
      const step = Math.round((e.deltaY || 120) * 1.4);
      cbWheelAccumY = Math.max(-2400, Math.min(2400, cbWheelAccumY + step));
      if (!cbWheelFlushTimer) {
        cbWheelFlushTimer = setTimeout(function() {
          cbWheelFlushTimer = null;
          const dy = cbWheelAccumY;
          cbWheelAccumY = 0;
          if (!dy || !cbOpen || isCloudBrowserLockedNow()) return;
          cbSendAction({ type: 'wheel', x: cbWheelLastPos.x, y: cbWheelLastPos.y, deltaY: dy });
        }, 75);
      }
    }

    /**
     * 供手机端等无滚轮场景点击「上滚 / 下滚」按钮使用：
     * 将滚轮焦点落在视口横向 66%、纵向 50% 位置，既能滚动首页/主页/发帖页主区域，也能滚动笔记弹窗右侧评论区。
     */
    function cbScrollStep(deltaY) {
      const vw = (cbState && cbState.viewportWidth) || 1366;
      const vh = (cbState && cbState.viewportHeight) || 880;
      cbSendAction({
        type: 'wheel',
        x: Math.round(vw * 0.66),
        y: Math.round(vh * 0.5),
        deltaY: deltaY
      });
    }

    function cbNavigate(url) {
      cbSendAction({ type: 'navigate', url: url });
    }

    async function cbSendTypedText() {
      const input = document.getElementById('cbKeyboardInput');
      const text = input ? input.value : '';
      if (!text) return;
      if (isCloudBrowserLockedNow()) {
        showToast('正在检查中，请待本轮结束后再发送', 'warn');
        return;
      }
      input.value = '';
      await cbSendAction({ type: 'type', text: text });
    }

    function handleCbKbdKeydown(e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        cbSendTypedText();
      }
    }

    function triggerCbFilePicker() {
      if (isCloudBrowserLockedNow() || cbActionBusy || !cbState || !cbState.canUploadPost) return;
      const picker = document.getElementById('cbFileInput');
      if (picker) {
        picker.value = '';
        picker.click();
      }
    }

    /**
     * 处理云端浏览器「上传图片」本地选图事件：
     * 在前端先完成图片格式、18 张数量、单张 20MB 与单次总计 100MB 预检，避免超大选择浪费云端上行带宽。
     */
    async function handleCbFileUpload(e) {
      const files = e.target && e.target.files ? Array.from(e.target.files) : [];
      if (e.target) e.target.value = '';
      if (files.length === 0) return;
      if (isCloudBrowserLockedNow()) {
        showToast('正在检查中，暂不可上传图片', 'warn');
        return;
      }

      const MAX_FILES = 18;
      const MAX_FILE_BYTES = 20 * 1024 * 1024;
      const MAX_TOTAL_BYTES = 100 * 1024 * 1024;
      const imageExtRe = /\.(jpe?g|png|webp|gif|bmp|heic)$/i;

      if (files.length > MAX_FILES) {
        showToast('单次最多上传 18 张图片', 'warn');
        return;
      }
      let totalBytes = 0;
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        const mime = (f.type || '').toLowerCase();
        const isImage = !mime.startsWith('video/') && (mime.startsWith('image/') || imageExtRe.test(f.name || ''));
        if (!isImage) {
          showToast('仅支持上传图片格式：' + (f.name || '所选文件'), 'warn');
          return;
        }
        if (f.size > MAX_FILE_BYTES) {
          showToast('图片「' + (f.name || '未命名') + '」超过单张 20MB 上限', 'warn');
          return;
        }
        totalBytes += f.size;
      }
      if (totalBytes > MAX_TOTAL_BYTES) {
        const totalMb = (totalBytes / (1024 * 1024)).toFixed(1);
        showToast('本次共 ' + totalMb + 'MB，超过单次 100MB 上限，请分批上传', 'warn');
        return;
      }

      cbActionBusy = true;
      cbStateGen += 1;
      updateCloudBrowserCountdownUi();
      showToast('正在上传 ' + files.length + ' 张图片...', 'ok');
      try {
        const fd = new FormData();
        files.forEach(function(f) { fd.append('files', f); });
        const res = await cbFetchJson('/api/cloud-browser/upload', {
          method: 'POST',
          body: fd
        });
        if (res) {
          renderCloudBrowserState(res.state, res.status);
          showToast(res.message || (res.ok ? '上传成功' : '上传失败'), res.ok ? 'ok' : 'warn');
        }
      } catch (err) {
        showToast('上传图片失败，请重试', 'danger');
      } finally {
        cbActionBusy = false;
        updateCloudBrowserCountdownUi();
      }
    }

    async function openLogin() {
      if (currentState && currentState.status && currentState.status.isHeadlessServer) {
        openCloudLoginModal('qr', true);
        return;
      }
      const res = await fetch('/api/actions/login', { method: 'POST' }).then(function(r) { return r.json(); });
      if (res.mode === 'web_qr') {
        openCloudLoginModal('qr', false);
        startWebQrPolling();
        return;
      }
      showToast(res.message || '正在打开登录窗口', res.ok === false ? 'danger' : 'ok');
      loadOverview();
    }

    function applyFullLoginViewUi(enabled) {
      qrFullViewActive = Boolean(enabled);
      const box = document.getElementById('cloudLoginDialogBox');
      const compact = document.getElementById('qrCompactView');
      const fullView = document.getElementById('qrFullInteractiveView');
      if (box) box.classList.toggle('is-full-view', qrFullViewActive && cloudLoginTab === 'qr');
      if (compact) compact.classList.toggle('hidden', qrFullViewActive);
      if (fullView) fullView.classList.toggle('hidden', !qrFullViewActive);
    }

    async function toggleFullLoginView(enabled) {
      applyFullLoginViewUi(enabled);
      if (enabled && !qrSessionActive) {
        await startWebQrLogin();
      }
      try {
        const res = await fetch('/api/actions/login-qr/mode', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ interactive: Boolean(enabled) })
        }).then(function(r) { return r.json(); });
        if (res && res.ok && res.state) {
          renderWebQrState(res.state);
        }
      } catch (e) {
        // ignore
      }
    }

    function openCloudLoginModal(tab, autoStartQr) {
      applyFullLoginViewUi(false);
      document.getElementById('cloudLoginModal').classList.remove('hidden');
      switchCloudLoginTab(tab || 'qr');
      if ((tab || 'qr') === 'qr' && autoStartQr) {
        startWebQrLogin();
      }
    }

    /**
     * 主动停止扫码状态轮询并通知后端立刻关闭扫码无头浏览器，防止切换 Cookie 或关窗时残留占锁。
     */
    function cancelWebQrSessionOnServer() {
      stopWebQrPolling();
      qrSessionActive = false;
      const btn = document.getElementById('startQrBtn');
      if (btn) {
        btn.disabled = false;
        btn.textContent = '获取二维码';
      }
      fetch('/api/actions/login-qr/cancel', { method: 'POST' }).catch(function() {});
    }

    function switchCloudLoginTab(tab) {
      cloudLoginTab = tab === 'cookie' ? 'cookie' : 'qr';
      if (cloudLoginTab !== 'qr') {
        applyFullLoginViewUi(false);
        if (cloudLoginPollTimer || qrSessionActive || qrStartRequestPending) {
          cancelWebQrSessionOnServer();
        }
      }
      document.querySelectorAll('#cloudLoginTabs .seg-btn').forEach(function(b) {
        b.classList.toggle('active', b.getAttribute('data-cltab') === cloudLoginTab);
      });
      document.getElementById('cloudLoginQrPane').classList.toggle('hidden', cloudLoginTab !== 'qr');
      document.getElementById('cloudLoginCookiePane').classList.toggle('hidden', cloudLoginTab !== 'cookie');
    }

    function stopWebQrPolling() {
      if (cloudLoginPollTimer) {
        clearInterval(cloudLoginPollTimer);
        cloudLoginPollTimer = null;
      }
    }

    function closeCloudLoginModal() {
      applyFullLoginViewUi(false);
      document.getElementById('cloudLoginModal').classList.add('hidden');
      // 无论本地轮询是否已就绪都向后端发一次幂等取消，彻底杜绝请求竞态造成的孤儿锁
      cancelWebQrSessionOnServer();
    }

    function renderWebQrState(st) {
      if (!st) return;
      qrSessionActive = Boolean(st.active);
      if (st.viewportWidth) qrViewportW = st.viewportWidth;
      if (st.viewportHeight) qrViewportH = st.viewportHeight;

      const img = document.getElementById('qrPreviewImg');
      const txt = document.getElementById('qrStatusText');
      const btn = document.getElementById('startQrBtn');
      const fullImg = document.getElementById('fullLoginPreviewImg');
      const fullLoading = document.getElementById('fullLoginLoadingText');
      const fullTxt = document.getElementById('fullLoginStatusText');

      if (txt) txt.textContent = st.message || '';
      if (fullTxt && st.message) fullTxt.textContent = st.message;
      if (img) {
        if (st.qrImageDataUrl) {
          img.src = st.qrImageDataUrl;
          img.classList.remove('hidden');
        } else {
          img.classList.add('hidden');
        }
      }
      if (fullImg) {
        if (st.fullImageDataUrl) {
          fullImg.src = st.fullImageDataUrl;
          fullImg.classList.remove('hidden');
          if (fullLoading) fullLoading.classList.add('hidden');
        } else {
          fullImg.classList.add('hidden');
          if (fullLoading) {
            fullLoading.textContent = st.active ? '正在加载完整登录页面...' : (st.message || '会话未启动');
            fullLoading.classList.remove('hidden');
          }
        }
      }
      if (btn) {
        btn.disabled = Boolean(st.active);
        btn.textContent = st.active ? '等待扫码...' : (st.qrImageDataUrl ? '刷新二维码' : '获取二维码');
      }
      if (st.status === 'LOGGED_IN') {
        stopWebQrPolling();
        qrSessionActive = false;
        showToast(st.message || '小红书登录成功', 'ok');
        setTimeout(function() {
          applyFullLoginViewUi(false);
          document.getElementById('cloudLoginModal').classList.add('hidden');
          loadOverview();
        }, 700);
      } else if (!st.active && (st.status === 'FAILED' || st.status === 'CANCELLED')) {
        stopWebQrPolling();
        qrSessionActive = false;
      }
    }

    async function dispatchRemoteLoginInput(payload) {
      try {
        const res = await fetch('/api/actions/login-qr/input', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        }).then(function(r) { return r.json(); });
        if (res && res.state) {
          renderWebQrState(res.state);
        }
        if (res && res.ok && res.inputFocused) {
          const kbd = document.getElementById('remoteKeyboardInput');
          if (kbd) kbd.focus();
        } else if (res && !res.ok && res.message) {
          showToast(res.message, 'warn');
        }
      } catch (e) {
        showToast('页面操作发送失败，请重试', 'danger');
      }
    }

    function handleRemoteScreenClick(e) {
      const img = document.getElementById('fullLoginPreviewImg');
      const wrap = document.getElementById('remoteScreenWrap');
      if (!img || !wrap) return;
      const r = getContainedImgRect(img, qrViewportW, qrViewportH);
      if (!r || !r.width || !r.height) return;
      if (e.clientX < r.left || e.clientX > r.left + r.width || e.clientY < r.top || e.clientY > r.top + r.height) {
        return;
      }
      const relX = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
      const relY = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
      const x = Math.round(relX * qrViewportW);
      const y = Math.round(relY * qrViewportH);

      const dot = document.getElementById('remoteClickDot');
      if (dot) {
        const wrapRect = wrap.getBoundingClientRect();
        dot.style.left = Math.round(e.clientX - wrapRect.left) + 'px';
        dot.style.top = Math.round(e.clientY - wrapRect.top) + 'px';
        dot.classList.remove('hidden');
        dot.style.animation = 'none';
        void dot.offsetWidth;
        dot.style.animation = '';
      }
      dispatchRemoteLoginInput({ type: 'click', x: x, y: y });
    }

    async function sendRemoteTypedText() {
      const kbd = document.getElementById('remoteKeyboardInput');
      const text = (kbd && kbd.value) || '';
      if (!text) return;
      const btn = document.getElementById('remoteSendTextBtn');
      if (btn) btn.disabled = true;
      try {
        await dispatchRemoteLoginInput({ type: 'type', text: text });
        if (kbd) kbd.value = '';
      } finally {
        if (btn) btn.disabled = false;
      }
    }

    function handleRemoteKbdKeydown(e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        const kbd = document.getElementById('remoteKeyboardInput');
        if (kbd && kbd.value) {
          sendRemoteTypedText();
        } else {
          sendRemoteKey('Enter');
        }
      }
    }

    function sendRemoteKey(key) {
      dispatchRemoteLoginInput({ type: 'key', key: key });
    }

    function sendRemoteRefresh() {
      dispatchRemoteLoginInput({ type: 'refresh' });
    }

    async function pollWebQrStatus() {
      try {
        const res = await fetch('/api/actions/login-qr/status').then(function(r) { return r.json(); });
        if (res && res.ok && res.state) {
          renderWebQrState(res.state);
        }
      } catch (e) {
        // ignore transient error
      }
    }

    function startWebQrPolling() {
      stopWebQrPolling();
      pollWebQrStatus();
      cloudLoginPollTimer = setInterval(pollWebQrStatus, 1800);
    }

    async function startWebQrLogin() {
      const btn = document.getElementById('startQrBtn');
      const txt = document.getElementById('qrStatusText');
      if (btn) {
        btn.disabled = true;
        btn.textContent = '获取中...';
      }
      if (txt) txt.textContent = '正在后台打开小红书登录页获取二维码，请稍候...';
      qrStartRequestPending = true;
      try {
        const res = await fetch('/api/actions/login-qr/start', { method: 'POST' }).then(function(r) { return r.json(); });
        const modalEl = document.getElementById('cloudLoginModal');
        // 若接口返回前用户已关闭登录弹窗或切去了「导入 Cookie」，立即补发取消避免后台空转占锁
        if (!modalEl || modalEl.classList.contains('hidden') || cloudLoginTab !== 'qr') {
          if (res && res.ok) cancelWebQrSessionOnServer();
          return;
        }
        if (!res.ok) {
          showToast(res.message || '获取二维码失败', 'danger');
          if (btn) {
            btn.disabled = false;
            btn.textContent = '获取二维码';
          }
          if (txt) txt.textContent = res.message || '获取二维码失败';
          return;
        }
        startWebQrPolling();
      } catch (e) {
        if (btn) {
          btn.disabled = false;
          btn.textContent = '获取二维码';
        }
        showToast('请求失败，请重试', 'danger');
      } finally {
        qrStartRequestPending = false;
      }
    }

    async function exportCookies() {
      const btn = document.getElementById('exportCookieBtn');
      const stripBtn = document.getElementById('cloudExportCookieBtn');
      if (btn) btn.disabled = true;
      if (stripBtn) stripBtn.disabled = true;
      try {
        const res = await fetch('/api/actions/cookies/export').then(function(r) { return r.json(); });
        if (!res.ok || !res.cookies) {
          showToast(res.message || '导出 Cookie 失败', 'danger');
          return;
        }
        const jsonText = JSON.stringify({ exportedAt: res.exportedAt, cookies: res.cookies }, null, 2);
        const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        const d = new Date();
        const pad = function(n) { return String(n).padStart(2, '0'); };
        a.href = url;
        a.download = 'xhs-cookies-' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '.json';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(function() { URL.revokeObjectURL(url); }, 1000);
        copyText(jsonText, '已下载并复制 ' + (res.cookieCount || res.cookies.length) + ' 条 Cookie');
      } finally {
        if (btn) btn.disabled = false;
        if (stripBtn) stripBtn.disabled = false;
      }
    }

    async function importCookies() {
      const inputEl = document.getElementById('cookieImportInput');
      const raw = (inputEl && inputEl.value || '').trim();
      if (!raw) {
        showToast('请先粘贴 Cookie 内容', 'warn');
        return;
      }
      const btn = document.getElementById('importCookieBtn');
      if (btn) {
        btn.disabled = true;
        btn.textContent = '验证中...';
      }
      try {
        const res = await fetch('/api/actions/cookies/import', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ cookiesText: raw })
        }).then(function(r) { return r.json(); });
        showToast(res.message || (res.ok ? 'Cookie 已导入' : '导入失败'), res.ok ? (res.loggedIn ? 'ok' : 'warn') : 'danger');
        if (res.ok && res.loggedIn) {
          if (inputEl) inputEl.value = '';
          closeCloudLoginModal();
          loadOverview();
        }
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.textContent = '导入';
        }
      }
    }

    async function logoutDashboard() {
      await fetch('/api/auth/logout', { method: 'POST' }).catch(function() {});
      location.replace('/login');
    }

    function setSyncButtonsDisabled(disabled) {
      ['syncBothBtn', 'syncPushBtn', 'syncPullBtn'].forEach(function(id) {
        const el = document.getElementById(id);
        if (el) el.disabled = disabled;
      });
    }

    function stopCloudSyncPolling() {
      if (cloudSyncPollTimer) {
        clearInterval(cloudSyncPollTimer);
        cloudSyncPollTimer = null;
      }
    }

    async function pollCloudSyncStatus() {
      try {
        const res = await fetch('/api/actions/sync/status').then(function(r) { return r.json(); });
        if (!res || !res.ok || !res.state) return;
        const st = res.state;
        const line = document.getElementById('syncStatusLine');
        if (line && st.message) {
          line.textContent = st.message;
          line.classList.remove('hidden');
        }
        if (!st.running) {
          stopCloudSyncPolling();
          setSyncButtonsDisabled(false);
          const ok = Boolean(st.lastResult && st.lastResult.ok);
          if (line) {
            line.style.color = ok ? 'var(--ok)' : 'var(--danger)';
          }
          showToast(st.message || (ok ? '同步完成' : '同步失败'), ok ? 'ok' : 'danger');
          if (ok) {
            cachedNotes = [];
            const urlEl = document.getElementById('cfg_targetProfileUrl');
            if (urlEl) delete urlEl.dataset.loaded;
            loadOverview();
            if (activeTab === 'archive') loadArchiveNotes();
            if (activeTab === 'comparisons') loadComparisons();
            if (activeTab === 'midnight') loadProfileAnalytics();
            const dailyDr = document.getElementById('dailySummaryDrawer');
            if (dailyDr && !dailyDr.classList.contains('hidden')) {
              loadReviewCalendar();
              loadDailyReport();
            }
          }
        }
      } catch (e) {
        // ignore transient poll error
      }
    }

    async function runCloudSync(direction) {
      const urlEl = document.getElementById('cfg_cloudSyncUrl');
      const pwdEl = document.getElementById('cfg_cloudSyncPassword');
      const cloudSyncUrl = (urlEl && urlEl.value || '').trim();
      const cloudSyncPassword = (pwdEl && pwdEl.value || '').trim();
      if (!cloudSyncUrl) {
        showToast('请先填写云端地址（如 http://服务器IP:3000）', 'warn');
        if (urlEl) urlEl.focus();
        return;
      }
      setSyncButtonsDisabled(true);
      const line = document.getElementById('syncStatusLine');
      if (line) {
        line.style.color = 'var(--text-secondary)';
        line.textContent = '正在连接云端并准备同步...';
        line.classList.remove('hidden');
      }
      try {
        const res = await fetch('/api/actions/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ direction, cloudSyncUrl, cloudSyncPassword })
        }).then(function(r) { return r.json(); });
        if (!res.ok) {
          setSyncButtonsDisabled(false);
          if (line) {
            line.style.color = 'var(--danger)';
            line.textContent = res.message || '同步启动失败';
          }
          showToast(res.message || '同步启动失败', 'danger');
          return;
        }
        stopCloudSyncPolling();
        pollCloudSyncStatus();
        cloudSyncPollTimer = setInterval(pollCloudSyncStatus, 900);
      } catch (e) {
        setSyncButtonsDisabled(false);
        showToast('同步请求失败，请重试', 'danger');
      }
    }

    const EYE_OPEN_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
    const EYE_OFF_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';

    function togglePasswordVisibility(inputId, btn) {
      const el = document.getElementById(inputId);
      if (!el || !btn) return;
      const showing = el.type === 'text';
      el.type = showing ? 'password' : 'text';
      btn.innerHTML = showing ? EYE_OPEN_SVG : EYE_OFF_SVG;
      btn.setAttribute('aria-pressed', showing ? 'false' : 'true');
      btn.setAttribute('aria-label', showing ? '显示密码' : '隐藏密码');
      btn.title = showing ? '显示密码' : '隐藏密码';
    }

    function getActiveNotesCountForSettings() {
      const st = currentState && currentState.stats;
      return st && typeof st.activeNotes === 'number' ? Math.max(0, st.activeNotes) : 0;
    }

    function syncBurstExtraUi() {
      const el = document.getElementById('cfg_burstExtraRecentNotes');
      const resetBtn = document.getElementById('resetBurstExtraAutoBtn');
      if (!el) return;
      const activeCnt = getActiveNotesCountForSettings();
      const autoHalf = activeCnt > 0 ? Math.ceil(activeCnt / 2) : 0;
      if (activeCnt > 0) {
        el.max = String(activeCnt);
        el.placeholder = '自动：' + autoHalf + ' 篇（现存 ' + activeCnt + ' 篇的一半）';
      } else {
        el.removeAttribute('max');
        el.placeholder = '自动（现存笔记的一半）';
      }
      if (resetBtn) {
        resetBtn.classList.toggle('hidden', el.value.trim() === '');
      }
    }

    function onBurstExtraInput() {
      syncBurstExtraUi();
    }

    function clampBurstExtraInput(notify) {
      const el = document.getElementById('cfg_burstExtraRecentNotes');
      if (!el) return null;
      const raw = el.value.trim();
      if (raw === '') {
        syncBurstExtraUi();
        return null;
      }
      let num = Math.max(0, Math.floor(Number(raw) || 0));
      const activeCnt = getActiveNotesCountForSettings();
      if (activeCnt > 0 && num > activeCnt) {
        num = activeCnt;
        if (notify) showToast('不能超过现存总笔记数（' + activeCnt + ' 篇），已自动调整', 'warn');
      }
      el.value = String(num);
      syncBurstExtraUi();
      return num;
    }

    function resetBurstExtraAuto() {
      const el = document.getElementById('cfg_burstExtraRecentNotes');
      if (!el) return;
      el.value = '';
      syncBurstExtraUi();
    }

    async function handleSaveSettingsClick() {
      const nextUrl = document.getElementById('cfg_targetProfileUrl').value.trim();
      const prevUrl = (currentState && currentState.config && currentState.config.targetProfileUrl) || '';
      const extractUid = function(u) {
        const m = String(u || '').match(/\\/user\\/profile\\/([a-zA-Z0-9_-]+)/);
        return m ? m[1] : '';
      };
      if (prevUrl && nextUrl && extractUid(prevUrl) && extractUid(nextUrl) && extractUid(prevUrl) !== extractUid(nextUrl)) {
        const confirmed = await askConfirm(
          '切换监控目标',
          '确定切换监控目标账号吗？',
          '确认切换',
          '切换后会完整保留原账号的本地备份，并立即对新目标重新备份全部笔记、图片与评论'
        );
        if (!confirmed) return;
      }
      await saveSettings();
    }

    async function saveSettings() {
      const btn = document.getElementById('saveSettingsBtn');
      btn.disabled = true;
      try {
        const payload = {
          targetProfileUrl: document.getElementById('cfg_targetProfileUrl').value.trim(),
          targetRemark: document.getElementById('cfg_targetRemark').value.trim(),
          lightCheckMinMinutes: Number(document.getElementById('cfg_lightCheckMinMinutes').value),
          lightCheckMaxMinutes: Number(document.getElementById('cfg_lightCheckMaxMinutes').value),
          fullScanMinMinutes: Number(document.getElementById('cfg_fullScanMinMinutes').value),
          fullScanMaxMinutes: Number(document.getElementById('cfg_fullScanMaxMinutes').value),
          burstMinMinutes: Number(document.getElementById('cfg_burstMinMinutes').value),
          burstMaxMinutes: Number(document.getElementById('cfg_burstMaxMinutes').value),
          burstQuietChecksToRecover: Number(document.getElementById('cfg_burstQuietChecksToRecover').value),
          burstExtraRecentNotes: clampBurstExtraInput(true),
          nightModeEnabled: document.getElementById('cfg_nightModeEnabled').value === 'true',
          nightModePushEnabled: document.getElementById('cfg_nightModePushEnabled').value === 'true',
          likeChangeTriggersBurst: document.getElementById('cfg_likeChangeTriggersBurst').value === 'true',
          barkKey: document.getElementById('cfg_barkKey').value.trim(),
          qqMailUser: document.getElementById('cfg_qqMailUser').value.trim(),
          qqMailAuthCode: document.getElementById('cfg_qqMailAuthCode').value.trim(),
          publicBaseUrl: document.getElementById('cfg_publicBaseUrl').value.trim(),
          cloudSyncUrl: document.getElementById('cfg_cloudSyncUrl').value.trim(),
          cloudSyncPassword: document.getElementById('cfg_cloudSyncPassword').value.trim(),
          chromeExecutablePath: document.getElementById('cfg_chromeExecutablePath').value.trim(),
          headless: document.getElementById('cfg_headless').value === 'true'
        };
        const res = await fetch('/api/config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        }).then(function(r) { return r.json(); });
        if (res.ok) {
          cachedNotes = [];
          lastAutoTriggeredTarget = '';
          showToast('配置已保存', 'ok');
          loadOverview();
        } else {
          showToast('保存失败', 'danger');
        }
      } finally {
        btn.disabled = false;
      }
    }

    async function testBark() {
      const btn = document.getElementById('testBarkBtn');
      btn.disabled = true;
      try {
        const currentBarkInput = document.getElementById('cfg_barkKey').value.trim();
        if (currentBarkInput) {
          const cfgRes = await fetch('/api/config', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ barkKey: currentBarkInput })
          }).then(function(r) { return r.json(); });
          if (cfgRes.ok && cfgRes.config) {
            document.getElementById('cfg_barkKey').value = cfgRes.config.barkKey || '';
          }
        }
        const res = await fetch('/api/actions/test-bark', { method: 'POST' }).then(function(r) { return r.json(); });
        showToast(res.ok ? 'Bark 测试推送成功' : '推送失败：' + (res.errors || []).join('; '), res.ok ? 'ok' : 'danger');
      } finally {
        btn.disabled = false;
      }
    }

    async function testQqMail() {
      const btn = document.getElementById('testQqMailBtn');
      btn.disabled = true;
      try {
        const qqMailUser = document.getElementById('cfg_qqMailUser').value.trim();
        const qqMailAuthCode = document.getElementById('cfg_qqMailAuthCode').value.trim();
        if (!qqMailUser || !qqMailAuthCode) {
          showToast('请先填写 QQ 邮箱地址与 16 位授权码', 'warn');
          return;
        }
        const cfgRes = await fetch('/api/config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ qqMailUser, qqMailAuthCode })
        }).then(function(r) { return r.json(); });
        if (cfgRes.ok && cfgRes.config) {
          document.getElementById('cfg_qqMailUser').value = cfgRes.config.qqMailUser || '';
          document.getElementById('cfg_qqMailAuthCode').value = cfgRes.config.qqMailAuthCode || '';
        }
        const res = await fetch('/api/actions/test-qq-mail', { method: 'POST' }).then(function(r) { return r.json(); });
        showToast(res.ok ? 'QQ 邮箱测试邮件已发送' : '发送失败：' + (res.errors || []).join('; '), res.ok ? 'ok' : 'danger');
      } finally {
        btn.disabled = false;
      }
    }

    // Floating Tooltip Portal (immune to .panel overflow:hidden and viewport edges)
    let activeTipEl = null;
    function showFloatingTip(el) {
      const box = document.getElementById('floatingTip');
      const text = el && el.getAttribute('data-tip');
      if (!box || !text) return hideFloatingTip();
      activeTipEl = el;
      box.textContent = text;
      box.style.left = '-9999px';
      box.style.top = '-9999px';
      box.classList.add('visible');
      const rect = el.getBoundingClientRect();
      const bw = box.offsetWidth || 220;
      const bh = box.offsetHeight || 36;
      const pad = 12;
      let left = rect.left + rect.width / 2 - bw / 2;
      if (left < pad) left = pad;
      if (left + bw > window.innerWidth - pad) left = Math.max(pad, window.innerWidth - pad - bw);
      let top = rect.bottom + 8;
      if (top + bh > window.innerHeight - pad) {
        top = Math.max(pad, rect.top - bh - 8);
      }
      box.style.left = Math.round(left) + 'px';
      box.style.top = Math.round(top) + 'px';
    }
    function hideFloatingTip() {
      activeTipEl = null;
      const box = document.getElementById('floatingTip');
      if (box) box.classList.remove('visible');
    }
    document.addEventListener('mouseover', function(e) {
      const tip = e.target && e.target.closest ? e.target.closest('.info-tip') : null;
      if (tip) showFloatingTip(tip);
    });
    document.addEventListener('mouseout', function(e) {
      if (!activeTipEl) return;
      const related = e.relatedTarget;
      if (!related || !activeTipEl.contains(related)) {
        const nextTip = related && related.closest ? related.closest('.info-tip') : null;
        if (nextTip) showFloatingTip(nextTip);
        else hideFloatingTip();
      }
    });
    document.addEventListener('focusin', function(e) {
      const tip = e.target && e.target.closest ? e.target.closest('.info-tip') : null;
      if (tip) showFloatingTip(tip);
    });
    document.addEventListener('focusout', function(e) {
      if (activeTipEl && e.target === activeTipEl) hideFloatingTip();
    });
    window.addEventListener('scroll', hideFloatingTip, true);
    window.addEventListener('resize', hideFloatingTip);

    // Global Keyboard Shortcuts (Linear style)
    document.addEventListener('keydown', function(e) {
      const tag = (e.target && e.target.tagName) || '';
      const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

      if (e.key === 'Escape') {
        if (!document.getElementById('lightbox').classList.contains('hidden')) return closeLightbox();
        if (!document.getElementById('confirmDialog').classList.contains('hidden')) return closeConfirm(false);
        if (!document.getElementById('cbPostPatrolDialog').classList.contains('hidden')) return closeCloudBrowserModal();
        if (!document.getElementById('cloudBrowserModal').classList.contains('hidden')) return closeCloudBrowserModal();
        if (!document.getElementById('cloudLoginModal').classList.contains('hidden')) return closeCloudLoginModal();
        if (!document.getElementById('noteDrawer').classList.contains('hidden')) return closeDrawer();
        if (!document.getElementById('dailySummaryDrawer').classList.contains('hidden')) return closeDailySummaryDrawer();
        return;
      }
      if (!document.getElementById('lightbox').classList.contains('hidden')) {
        if (e.key === 'ArrowLeft') stepLightbox(-1);
        if (e.key === 'ArrowRight') stepLightbox(1);
        return;
      }
      if (isTyping || e.metaKey || e.ctrlKey || e.altKey) return;
      const hasModalOpen =
        !document.getElementById('cbPostPatrolDialog').classList.contains('hidden') ||
        !document.getElementById('cloudBrowserModal').classList.contains('hidden') ||
        !document.getElementById('cloudLoginModal').classList.contains('hidden') ||
        !document.getElementById('confirmDialog').classList.contains('hidden');
      if (hasModalOpen) return;

      if (e.key === '1') switchTab('overview');
      else if (e.key === '2') switchTab('comparisons');
      else if (e.key === '3') switchTab('midnight');
      else if (e.key === '4') switchTab('archive');
      else if (e.key === '5') switchTab('settings');
      else if (e.key === '/' && activeTab === 'archive' && activeArchiveSub === 'notes') {
        e.preventDefault();
        document.getElementById('archiveSearchInput').focus();
      }
    });

    function handleInitialHash() {
      const h = location.hash || '';
      if (h === '#daily') {
        openDailySummaryDrawer();
      } else if (h.startsWith('#note-') && h.length > 6) {
        openNoteDetail(h.slice(6));
      }
    }

    window.addEventListener('pagehide', function() {
      if (cbOpen && navigator.sendBeacon) {
        navigator.sendBeacon('/api/cloud-browser/close');
      }
      if ((qrSessionActive || qrStartRequestPending) && navigator.sendBeacon) {
        navigator.sendBeacon('/api/actions/login-qr/cancel');
      }
      const st = currentState && currentState.status;
      if (st && st.cloudOnline && st.cloudStandbyOverridden) {
        try { sessionStorage.removeItem(CLOUD_OVERRIDE_SESSION_KEY); } catch (e) {}
        if (navigator.sendBeacon) {
          navigator.sendBeacon('/api/actions/cloud-standby-reset');
        }
      }
    });

    initTheme();
    loadOverview();
    handleInitialHash();
    setInterval(loadOverview, 4000);
    setInterval(tickCountdown, 1000);
  </script>
</body>
</html>`;
}
