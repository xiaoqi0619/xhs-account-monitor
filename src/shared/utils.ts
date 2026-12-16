/**
 * @module shared/utils
 * 全项目通用工具模块：
 * 提供 .env 加载、本地配置读写与归一化、小红书时间/数字/IP/资料清洗、
 * CDN 图片资源 Key 提取与高清去重，以及区间时间估算等纯函数。
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  ensureAllDirectories,
  EXAMPLE_CONFIG_PATH,
  LOCAL_CONFIG_PATH,
  PROJECT_ROOT,
} from './paths.ts';
import type { AppConfig, EventType, MonitorEvent } from './types.ts';

let dotEnvLoaded = false;

/**
 * 轻量加载项目根目录 .env（零第三方依赖；已有系统环境变量优先，不覆盖）
 */
export function loadDotEnvOnce(envFilePath = path.join(PROJECT_ROOT, '.env')): void {
  if (dotEnvLoaded) return;
  dotEnvLoaded = true;
  if (!fs.existsSync(envFilePath)) return;
  try {
    const raw = fs.readFileSync(envFilePath, 'utf-8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
      if (process.env[key] !== undefined && process.env[key] !== '') continue;
      let val = trimmed.slice(eqIdx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      process.env[key] = val;
    }
  } catch {
    // ignore malformed .env
  }
}

/**
 * 判断当前是否运行在无桌面云端环境（显式设置 XHS_CLOUD_MODE 或无 DISPLAY 的 Linux）。
 */
export function isHeadlessServerEnv(): boolean {
  if (process.env.XHS_CLOUD_MODE === '1' || process.env.XHS_CLOUD_MODE === 'true') {
    return true;
  }
  return (
    process.platform === 'linux' &&
    !process.env.DISPLAY &&
    !process.env.WAYLAND_DISPLAY
  );
}

/**
 * 读取控制台公网访问密码（支持 WEB_PASSWORD 与 XHS_ACCESS_PASSWORD 环境变量）。
 */
export function getWebAuthPassword(): string {
  loadDotEnvOnce();
  return String(process.env.WEB_PASSWORD || process.env.XHS_ACCESS_PASSWORD || '').trim();
}

/**
 * 规范化外部访问地址（校验 http/https 协议并去除尾部斜杠）。
 */
export function normalizePublicBaseUrl(raw: string | undefined): string {
  const s = String(raw || '').trim();
  if (!s || s.includes('在此填入')) return '';
  if (!/^https?:\/\//i.test(s)) return '';
  return s.replace(/\/+$/, '');
}

/**
 * 解析高频额外检查最新篇数：
 * - null / undefined：默认取现存总笔记数的一半（向上取整，如 15 篇 -> 8 篇）
 * - 指定数字：按用户配置执行，但绝不超过现存总笔记数
 */
export function resolveBurstExtraRecentNotes(
  configured: number | null | undefined,
  activeNoteCount: number
): number {
  const safeTotal = Math.max(0, Math.floor(Number(activeNoteCount) || 0));
  if (safeTotal === 0) return 0;
  if (configured === null || configured === undefined || !Number.isFinite(Number(configured))) {
    return Math.ceil(safeTotal / 2);
  }
  const custom = Math.max(0, Math.floor(Number(configured)));
  return Math.min(custom, safeTotal);
}

/**
 * 判断指定时刻是否处于夜间模式时段（本地时间 00:00 – 07:00，不含 07:00）
 */
export function isInNightModeWindow(date: Date = new Date()): boolean {
  const hour = date.getHours();
  return hour >= 0 && hour < 7;
}

function normalizeBurstExtraConfigValue(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  return Math.max(0, Math.floor(n));
}

/**
 * 解析通知消息中使用的控制台访问基地址（优先环境变量 PUBLIC_URL，其次配置项，最后回落 localhost）。
 */
export function resolveDashboardBaseUrl(config: Pick<AppConfig, 'port' | 'publicBaseUrl'>): string {
  const envPublic = normalizePublicBaseUrl(process.env.PUBLIC_URL);
  if (envPublic) return envPublic;
  const cfgPublic = normalizePublicBaseUrl(config.publicBaseUrl);
  if (cfgPublic) return cfgPublic;
  return `http://localhost:${config.port || 3000}`;
}

/**
 * 自动探测本机可用的 Chrome / Edge / Chromium 可执行文件路径。
 */
export function detectChromePath(): string {
  const envChrome = String(process.env.CHROME_EXECUTABLE_PATH || '').trim();
  if (envChrome && fs.existsSync(envChrome)) {
    return envChrome;
  }
  if (process.platform === 'linux' && String(process.env.PLAYWRIGHT_BROWSERS_PATH || '').trim()) {
    return '';
  }

  let candidates: string[] = [];
  if (process.platform === 'win32') {
    candidates = [
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      process.env.LOCALAPPDATA
        ? `${process.env.LOCALAPPDATA}\\Google\\Chrome\\Application\\chrome.exe`
        : '',
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    ].filter(Boolean);
  } else if (process.platform === 'darwin') {
    candidates = [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    ];
  } else {
    candidates = [
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/snap/bin/chromium',
    ];
  }

  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return process.platform === 'win32'
    ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
    : '';
}

export const DEFAULT_CONFIG: AppConfig = {
  targetProfileUrl: '',
  targetRemark: '',
  barkKey: '',
  barkServerUrl: 'https://api.day.app',
  barkGroup: '小红书监控',
  qqMailUser: '',
  qqMailAuthCode: '',
  lightCheckMinMinutes: 15,
  lightCheckMaxMinutes: 20,
  fullScanMinMinutes: 50,
  fullScanMaxMinutes: 55,
  burstMinMinutes: 5,
  burstMaxMinutes: 10,
  burstQuietChecksToRecover: 2,
  burstExtraRecentNotes: null,
  nightModeEnabled: true,
  nightModePushEnabled: true,
  fetchCommentUserRedId: true,
  maxCommentUserQueriesPerRun: 5,
  randomJitterSeconds: 20,
  notifyOnLikeChange: true,
  likeChangeTriggersBurst: true,
  timeDiffReviewThresholdMinutes: 40,
  port: 3000,
  publicBaseUrl: '',
  cloudSyncUrl: '',
  cloudSyncPassword: '',
  chromeExecutablePath: detectChromePath(),
  headless: true,
};

/**
 * 解析 Bark 输入：支持直接粘贴 22 位 Key、完整推送 URL 或整行 curl 命令。
 */
export function normalizeBarkInput(
  rawKeyOrUrl: string,
  defaultServer = 'https://api.day.app'
): { serverUrl: string; deviceKey: string } {
  const trimmed = (rawKeyOrUrl || '').trim();
  if (!trimmed || trimmed.includes('在此填入')) {
    return { serverUrl: defaultServer.replace(/\/+$/, ''), deviceKey: '' };
  }

  // 兼容用户直接粘贴整行 curl 命令（如：curl -X GET "https://api.day.app/xxx/..."）
  const urlInTextMatch = trimmed.match(/https?:\/\/[^\s"'<>]+/i);
  const candidate = urlInTextMatch ? urlInTextMatch[0] : trimmed;

  if (/^https?:\/\//i.test(candidate)) {
    try {
      const u = new URL(candidate);
      const segments = u.pathname.split('/').filter(Boolean);
      const keySeg = segments[0] || '';
      if (/^(YOUR_KEY|YOUR_BARK_KEY|KEY|push|register)$/i.test(keySeg)) {
        return { serverUrl: `${u.protocol}//${u.host}`, deviceKey: '' };
      }
      return {
        serverUrl: `${u.protocol}//${u.host}`,
        deviceKey: keySeg,
      };
    } catch {
      return { serverUrl: defaultServer.replace(/\/+$/, ''), deviceKey: '' };
    }
  }

  if (/^(YOUR_KEY|YOUR_BARK_KEY)$/i.test(trimmed)) {
    return { serverUrl: defaultServer.replace(/\/+$/, ''), deviceKey: '' };
  }

  return {
    serverUrl: (defaultServer || 'https://api.day.app').replace(/\/+$/, ''),
    deviceKey: trimmed.replace(/^\/+|\/+$/g, ''),
  };
}

/**
 * 生成简洁的大概变化时间区间文本（如「约 04:05~04:20」）与中位时刻（用于归入 24 小时活动分布图）
 */
export function formatApproximateTimeWindow(
  prevIso: string | null | undefined,
  curIso: string
): { windowShort: string; windowLabel: string; midpointIso: string; activityHour: number } {
  const curDt = new Date(curIso);
  const curValid = !Number.isNaN(curDt.getTime());
  const curMs = curValid ? curDt.getTime() : Date.now();
  const fmtHM = (d: Date) =>
    `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

  if (prevIso) {
    const prevDt = new Date(prevIso);
    if (!Number.isNaN(prevDt.getTime()) && prevDt.getTime() <= curMs) {
      const spanMs = curMs - prevDt.getTime();
      const midMs = Math.round((prevDt.getTime() + curMs) / 2);
      const midDt = new Date(midMs);
      const sameDay = getLocalDateKey(prevDt) === getLocalDateKey(curDt);
      // 跨天或超过 12 小时未巡检时，直接标注当前捕获区间以防落入错误日期
      if (spanMs <= 12 * 3600_000) {
        const startStr = sameDay ? fmtHM(prevDt) : `${getLocalDateKey(prevDt).slice(5)} ${fmtHM(prevDt)}`;
        const endStr = fmtHM(curDt);
        const windowShort = startStr === endStr ? endStr : `${startStr}~${endStr}`;
        const hourDt = getLocalDateKey(midDt) === getLocalDateKey(curDt) ? midDt : curDt;
        return {
          windowShort,
          windowLabel: `约 ${windowShort}`,
          midpointIso: midDt.toISOString(),
          activityHour: hourDt.getHours(),
        };
      }
    }
  }

  const fallbackHM = fmtHM(curValid ? curDt : new Date(curMs));
  return {
    windowShort: fallbackHM,
    windowLabel: `约 ${fallbackHM}`,
    midpointIso: new Date(curMs).toISOString(),
    activityHour: (curValid ? curDt : new Date(curMs)).getHours(),
  };
}

/**
 * 规范化 QQ 邮箱输入：填入纯 QQ 号时自动补全 @qq.com。
 */
export function normalizeQqMailAddress(raw: string | undefined): string {
  const cleaned = String(raw || '').trim();
  if (!cleaned || cleaned.includes('在此填入')) return '';
  if (/^\d{5,13}$/.test(cleaned)) return `${cleaned}@qq.com`;
  return cleaned;
}

/**
 * 清洗 QQ 邮箱 16 位 SMTP 授权码中的空白字符。
 */
export function normalizeQqMailAuthCode(raw: string | undefined): string {
  const cleaned = String(raw || '')
    .replace(/\s+/g, '')
    .trim();
  if (!cleaned || cleaned.includes('在此填入')) return '';
  return cleaned;
}

/**
 * 读取并校验 config/config.local.json，缺失时自动生成默认配置，并叠加环境变量覆盖。
 */
export function loadConfig(): AppConfig {
  loadDotEnvOnce();
  ensureAllDirectories();
  const applyEnvOverrides = (cfg: AppConfig): AppConfig => {
    const out = { ...cfg };
    const envPort = Number(process.env.PORT);
    if (Number.isInteger(envPort) && envPort >= 1 && envPort <= 65535) {
      out.port = envPort;
    }
    const envPub = normalizePublicBaseUrl(process.env.PUBLIC_URL);
    if (envPub) {
      out.publicBaseUrl = envPub;
    } else {
      out.publicBaseUrl = normalizePublicBaseUrl(out.publicBaseUrl);
    }
    const envChrome = String(process.env.CHROME_EXECUTABLE_PATH || '').trim();
    if (envChrome) {
      out.chromeExecutablePath = envChrome;
    }
    if (!out.chromeExecutablePath || !fs.existsSync(out.chromeExecutablePath)) {
      out.chromeExecutablePath = detectChromePath();
    }
    if (isHeadlessServerEnv()) {
      out.headless = true;
    }
    return out;
  };
  if (!fs.existsSync(LOCAL_CONFIG_PATH)) {
    const initCfg = applyEnvOverrides({ ...DEFAULT_CONFIG });
    fs.writeFileSync(LOCAL_CONFIG_PATH, JSON.stringify(initCfg, null, 2), 'utf-8');
    if (!fs.existsSync(EXAMPLE_CONFIG_PATH)) {
      fs.writeFileSync(EXAMPLE_CONFIG_PATH, JSON.stringify(DEFAULT_CONFIG, null, 2), 'utf-8');
    }
    return initCfg;
  }
  try {
    const raw = JSON.parse(fs.readFileSync(LOCAL_CONFIG_PATH, 'utf-8')) as Record<string, unknown>;
    const cleanRaw: Partial<AppConfig> = {};
    for (const key of Object.keys(DEFAULT_CONFIG) as Array<keyof AppConfig>) {
      if (raw[key] !== undefined) {
        (cleanRaw as Record<string, unknown>)[key] = raw[key];
      }
    }
    const merged: AppConfig = {
      ...DEFAULT_CONFIG,
      ...cleanRaw,
    };
    merged.lightCheckMinMinutes = Math.max(1, Number(merged.lightCheckMinMinutes) || 15);
    merged.lightCheckMaxMinutes = Math.max(
      merged.lightCheckMinMinutes,
      Number(merged.lightCheckMaxMinutes) || Math.max(merged.lightCheckMinMinutes, 20)
    );
    merged.fullScanMinMinutes = Math.max(5, Number(merged.fullScanMinMinutes) || 50);
    merged.fullScanMaxMinutes = Math.max(
      merged.fullScanMinMinutes,
      Number(merged.fullScanMaxMinutes) || Math.max(merged.fullScanMinMinutes, 55)
    );
    merged.burstMinMinutes = Math.max(1, Number(merged.burstMinMinutes) || 5);
    merged.burstMaxMinutes = Math.max(
      merged.burstMinMinutes,
      Number(merged.burstMaxMinutes) || Math.max(merged.burstMinMinutes, 10)
    );
    merged.burstQuietChecksToRecover = Math.max(1, Number(merged.burstQuietChecksToRecover) || 2);
    // 兼容旧版配置：若旧配置文件从未配置过 nightModeEnabled 且沿用旧默认值 4，自动平滑升级为 null（自动取现存笔记一半）
    const isLegacyUntouchedBurstExtra =
      raw.nightModeEnabled === undefined && Number(raw.burstExtraRecentNotes) === 4;
    merged.burstExtraRecentNotes = isLegacyUntouchedBurstExtra
      ? null
      : normalizeBurstExtraConfigValue(merged.burstExtraRecentNotes);
    merged.nightModeEnabled = raw.nightModeEnabled !== undefined ? Boolean(raw.nightModeEnabled) : true;
    merged.nightModePushEnabled =
      raw.nightModePushEnabled !== undefined ? Boolean(raw.nightModePushEnabled) : true;
    merged.fetchCommentUserRedId = true;
    merged.qqMailUser = normalizeQqMailAddress(merged.qqMailUser);
    merged.qqMailAuthCode = normalizeQqMailAuthCode(merged.qqMailAuthCode);
    merged.cloudSyncUrl = normalizePublicBaseUrl(merged.cloudSyncUrl);
    merged.cloudSyncPassword = String(merged.cloudSyncPassword || '').trim();
    merged.maxCommentUserQueriesPerRun = Math.max(
      0,
      Math.min(30, Number(merged.maxCommentUserQueriesPerRun ?? 5))
    );
    if (merged.targetProfileUrl.includes('在此填入')) {
      merged.targetProfileUrl = '';
    }
    const parsedBark = normalizeBarkInput(merged.barkKey, merged.barkServerUrl);
    merged.barkKey = parsedBark.deviceKey;
    merged.barkServerUrl = parsedBark.serverUrl;
    return applyEnvOverrides(merged);
  } catch {
    return applyEnvOverrides({ ...DEFAULT_CONFIG });
  }
}

/**
 * 合并并持久化保存部分或全部配置到 config/config.local.json，自动执行安全范围裁剪。
 */
export function saveConfig(partial: Partial<AppConfig>): AppConfig {
  const current = loadConfig();
  const next: AppConfig = {
    ...current,
    ...partial,
  };
  const parsedBark = normalizeBarkInput(next.barkKey, next.barkServerUrl);
  next.barkKey = parsedBark.deviceKey;
  next.barkServerUrl = parsedBark.serverUrl;
  next.lightCheckMinMinutes = Math.max(1, Number(next.lightCheckMinMinutes) || 15);
  next.lightCheckMaxMinutes = Math.max(
    next.lightCheckMinMinutes,
    Number(next.lightCheckMaxMinutes) || next.lightCheckMinMinutes
  );
  next.fullScanMinMinutes = Math.max(5, Number(next.fullScanMinMinutes) || 50);
  next.fullScanMaxMinutes = Math.max(
    next.fullScanMinMinutes,
    Number(next.fullScanMaxMinutes) || next.fullScanMinMinutes
  );
  next.burstMinMinutes = Math.max(1, Number(next.burstMinMinutes) || 5);
  next.burstMaxMinutes = Math.max(
    next.burstMinMinutes,
    Number(next.burstMaxMinutes) || next.burstMinMinutes
  );
  next.burstQuietChecksToRecover = Math.max(1, Number(next.burstQuietChecksToRecover) || 2);
  next.burstExtraRecentNotes = normalizeBurstExtraConfigValue(next.burstExtraRecentNotes);
  next.nightModeEnabled = next.nightModeEnabled !== false;
  next.nightModePushEnabled = next.nightModePushEnabled !== false;
  next.fetchCommentUserRedId = true;
  next.qqMailUser = normalizeQqMailAddress(next.qqMailUser);
  next.qqMailAuthCode = normalizeQqMailAuthCode(next.qqMailAuthCode);
  next.maxCommentUserQueriesPerRun = Math.max(
    0,
    Math.min(30, Number(next.maxCommentUserQueriesPerRun ?? 5))
  );
  next.timeDiffReviewThresholdMinutes = Math.max(
    5,
    Number(next.timeDiffReviewThresholdMinutes) || 40
  );
  next.publicBaseUrl = normalizePublicBaseUrl(next.publicBaseUrl);
  next.cloudSyncUrl = normalizePublicBaseUrl(next.cloudSyncUrl);
  next.cloudSyncPassword = String(next.cloudSyncPassword || '').trim();
  if (isHeadlessServerEnv()) {
    next.headless = true;
  }

  ensureAllDirectories();
  fs.writeFileSync(LOCAL_CONFIG_PATH, JSON.stringify(next, null, 2), 'utf-8');
  return next;
}

/**
 * 从小红书个人主页链接中提取目标用户 ID（/user/profile/<uid>）。
 */
export function extractUserIdFromProfileUrl(profileUrl: string): string | null {
  if (!profileUrl) return null;
  const match = profileUrl.match(/\/user\/profile\/([a-zA-Z0-9_-]+)/);
  return match ? match[1] : null;
}

/**
 * 将小红书展示的互动数字文本（如「1.2万」「3.4w」「赞」）解析为原始文本与精确整数。
 */
export function parseXhsCount(val: unknown): { raw: string; num: number } {
  if (val === null || val === undefined) return { raw: '0', num: 0 };
  if (typeof val === 'number' && Number.isFinite(val)) {
    const n = Math.max(0, Math.round(val));
    return { raw: String(n), num: n };
  }
  const s = String(val).trim();
  if (!s || /^(赞|点赞|收藏|评论|分享|抢首评|-)$/.test(s)) {
    return { raw: '0', num: 0 };
  }
  const clean = s.replace(/,/g, '').replace(/\+/g, '');
  const wanMatch = clean.match(/^(\d+(?:\.\d+)?)\s*[wW万]$/);
  if (wanMatch) {
    return { raw: s, num: Math.round(parseFloat(wanMatch[1]) * 10_000) };
  }
  const yiMatch = clean.match(/^(\d+(?:\.\d+)?)\s*亿$/);
  if (yiMatch) {
    return { raw: s, num: Math.round(parseFloat(yiMatch[1]) * 100_000_000) };
  }
  const numVal = Number(clean);
  if (Number.isFinite(numVal)) {
    const rounded = Math.max(0, Math.round(numVal));
    return { raw: String(rounded), num: rounded };
  }
  return { raw: s, num: 0 };
}

/**
 * 解析小红书页面展示的日期时间文本
 * 重点适配跨过0点后展示的「昨天 HH:mm」、「今天 HH:mm」、「前天 HH:mm」、「MM-DD HH:mm」、「X分钟前/小时前/天前」
 */
export function parseXhsRenderedTimeText(
  rawText: string,
  referenceNowMs = Date.now()
): {
  parsedMs: number | null;
  hasExactClock: boolean;
  isEditedText: boolean;
  cleanTimeText: string;
} {
  const raw = String(rawText || '').replace(/\s+/g, ' ').trim();
  if (!raw) {
    return { parsedMs: null, hasExactClock: false, isEditedText: false, cleanTimeText: '' };
  }
  const isEditedText = raw.includes('编辑于') || raw.includes('修改于');
  // 去掉尾部可能携带的 IP 属地文本（如 "昨天 21:36 广东" 或 "11-24 上海"）
  const withoutEdited = raw.replace(/^(编辑于|修改于)\s*/, '').trim();
  const ref = new Date(referenceNowMs);

  // 1. 匹配：刚刚
  if (/^刚刚(?:\s|$)/.test(withoutEdited)) {
    return {
      parsedMs: referenceNowMs,
      hasExactClock: false,
      isEditedText,
      cleanTimeText: `${isEditedText ? '编辑于 ' : ''}刚刚`,
    };
  }

  // 2. 匹配：昨天 21:36 / 今天 09:15 / 前天 18:02
  const relDayMatch = withoutEdited.match(/(今天|昨天|前天)\s*(\d{1,2}):(\d{2})/);
  if (relDayMatch) {
    const word = relDayMatch[1];
    const hh = Number(relDayMatch[2]);
    const mm = Number(relDayMatch[3]);
    const dayOffset = word === '今天' ? 0 : word === '昨天' ? -1 : -2;
    const d = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() + dayOffset, hh, mm, 0, 0);
    return {
      parsedMs: d.getTime(),
      hasExactClock: true,
      isEditedText,
      cleanTimeText: `${isEditedText ? '编辑于 ' : ''}${word} ${String(hh).padStart(2, '0')}:${String(
        mm
      ).padStart(2, '0')}`,
    };
  }

  // 3. 匹配：2026-11-25 21:36 或 2026-11-25
  const fullDateMatch = withoutEdited.match(/(\d{4})-(\d{1,2})-(\d{1,2})(?:\s+(\d{1,2}):(\d{2}))?/);
  if (fullDateMatch) {
    const y = Number(fullDateMatch[1]);
    const mo = Number(fullDateMatch[2]) - 1;
    const da = Number(fullDateMatch[3]);
    const hasClock = Boolean(fullDateMatch[4] && fullDateMatch[5]);
    const hh = fullDateMatch[4] ? Number(fullDateMatch[4]) : 0;
    const mm = fullDateMatch[5] ? Number(fullDateMatch[5]) : 0;
    const d = new Date(y, mo, da, hh, mm, 0, 0);
    return {
      parsedMs: d.getTime(),
      hasExactClock: hasClock,
      isEditedText,
      cleanTimeText: `${isEditedText ? '编辑于 ' : ''}${fullDateMatch[0]}`,
    };
  }

  // 4. 匹配：11-25 21:36 或 11-25（注意过了两天后小红书只显示 MM-DD 无时分）
  const mdMatch = withoutEdited.match(/(?:^|\s)(\d{1,2})-(\d{1,2})(?:\s+(\d{1,2}):(\d{2}))?/);
  if (mdMatch) {
    const mo = Number(mdMatch[1]) - 1;
    const da = Number(mdMatch[2]);
    const hasClock = Boolean(mdMatch[3] && mdMatch[4]);
    const hh = mdMatch[3] ? Number(mdMatch[3]) : 0;
    const mm = mdMatch[4] ? Number(mdMatch[4]) : 0;
    let y = ref.getFullYear();
    const candidate = new Date(y, mo, da, hh, mm, 0, 0);
    if (candidate.getTime() > referenceNowMs + 86400_000 * 2) {
      y -= 1;
    }
    const d = new Date(y, mo, da, hh, mm, 0, 0);
    return {
      parsedMs: d.getTime(),
      hasExactClock: hasClock,
      isEditedText,
      cleanTimeText: `${isEditedText ? '编辑于 ' : ''}${mdMatch[0].trim()}`,
    };
  }

  // 5. 匹配：X分钟前 / X小时前 / X天前
  const minAgo = withoutEdited.match(/(\d+)\s*分钟前/);
  if (minAgo) {
    return {
      parsedMs: referenceNowMs - Number(minAgo[1]) * 60_000,
      hasExactClock: false,
      isEditedText,
      cleanTimeText: `${isEditedText ? '编辑于 ' : ''}${minAgo[1]}分钟前`,
    };
  }
  const hourAgo = withoutEdited.match(/(\d+)\s*小时前/);
  if (hourAgo) {
    return {
      parsedMs: referenceNowMs - Number(hourAgo[1]) * 3600_000,
      hasExactClock: false,
      isEditedText,
      cleanTimeText: `${isEditedText ? '编辑于 ' : ''}${hourAgo[1]}小时前`,
    };
  }
  const dayAgo = withoutEdited.match(/(\d+)\s*天前/);
  if (dayAgo) {
    return {
      parsedMs: referenceNowMs - Number(dayAgo[1]) * 86400_000,
      hasExactClock: false,
      isEditedText,
      cleanTimeText: `${isEditedText ? '编辑于 ' : ''}${dayAgo[1]}天前`,
    };
  }

  return { parsedMs: null, hasExactClock: false, isEditedText, cleanTimeText: withoutEdited };
}

export function formatDateTime(tsOrIso?: number | string | Date | null): string {
  if (tsOrIso === null || tsOrIso === undefined || tsOrIso === '') return '未知时间';
  const d = tsOrIso instanceof Date ? tsOrIso : new Date(tsOrIso);
  if (Number.isNaN(d.getTime())) return '未知时间';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function formatDurationMinutes(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined || !Number.isFinite(minutes)) return '未知时长';
  const abs = Math.abs(Math.round(minutes));
  if (abs < 60) return `${abs}分钟`;
  const days = Math.floor(abs / 1440);
  const hours = Math.floor((abs % 1440) / 60);
  const mins = abs % 60;
  if (days > 0) {
    return `${days}天${hours > 0 ? `${hours}小时` : ''}${mins > 0 ? `${mins}分` : ''}`;
  }
  return `${hours}小时${mins > 0 ? `${mins}分` : ''}`;
}

/**
 * 根据最后一次确认存活时间与本次发现消失时间，推算删除的大概时间与区间
 */
export function estimateDeletionWindow(
  lastSeenIso: string,
  detectedIso: string
): {
  midpointIso: string;
  windowText: string;
  halfSpanMinutes: number;
} {
  const t1 = new Date(lastSeenIso).getTime();
  const t2 = new Date(detectedIso).getTime();
  if (Number.isNaN(t1) || Number.isNaN(t2) || t2 <= t1) {
    return {
      midpointIso: detectedIso,
      windowText: `约 ${formatDateTime(detectedIso)}`,
      halfSpanMinutes: 0,
    };
  }
  const midMs = Math.round((t1 + t2) / 2);
  const halfSpanMinutes = Math.max(1, Math.round((t2 - t1) / 120_000));
  const midIso = new Date(midMs).toISOString();
  const sameDay = getLocalDateKey(t1) === getLocalDateKey(t2);
  const endDisplay = sameDay ? formatDateTime(t2).slice(11) : formatDateTime(t2);
  const windowText = `约 ${formatDateTime(midMs)}（删除区间：${formatDateTime(
    t1
  )} ~ ${endDisplay}，误差 ±${halfSpanMinutes} 分钟）`;
  return { midpointIso: midIso, windowText, halfSpanMinutes };
}

export function getLocalDateKey(tsOrIso?: number | string | Date | null): string {
  const d = tsOrIso ? (tsOrIso instanceof Date ? tsOrIso : new Date(tsOrIso)) : new Date();
  const valid = Number.isNaN(d.getTime()) ? new Date() : d;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${valid.getFullYear()}-${pad(valid.getMonth() + 1)}-${pad(valid.getDate())}`;
}

export function getYesterdayDateKey(now = new Date()): string {
  const y = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 12, 0, 0);
  return getLocalDateKey(y);
}

export function getLocalDayBoundsIso(dateKey: string): {
  startIso: string;
  endIso: string;
  startMs: number;
  endMs: number;
} {
  const m = dateKey.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const now = new Date();
  const year = m ? Number(m[1]) : now.getFullYear();
  const monthIdx = m ? Number(m[2]) - 1 : now.getMonth();
  const day = m ? Number(m[3]) : now.getDate();

  const start = new Date(year, monthIdx, day, 0, 0, 0, 0);
  const end = new Date(year, monthIdx, day, 23, 59, 59, 999);
  return {
    startIso: start.toISOString(),
    endIso: end.toISOString(),
    startMs: start.getTime(),
    endMs: end.getTime(),
  };
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function formatDiffDelta(
  oldNum: number,
  newNum: number,
  oldRaw: string,
  newRaw: string
): string {
  const diff = newNum - oldNum;
  if (diff > 0) return `${oldRaw} -> ${newRaw} (+${diff})`;
  if (diff < 0) return `${oldRaw} -> ${newRaw} (${diff})`;
  return `${oldRaw} -> ${newRaw}`;
}

export function formatSignedInt(n: number): string {
  return n > 0 ? `+${n}` : String(n);
}

export function truncateText(text: string, maxLen = 100): string {
  const normalized = (text || '').replace(/\s+/g, ' ').trim();
  if (!normalized) return '（无文字内容）';
  return normalized.length > maxLen ? `${normalized.slice(0, maxLen)}…` : normalized;
}

/**
 * 提取小红书图片 CDN URL 的唯一资源标识（忽略动态时间戳签名与 !nd_dft / !nc_n_webp_mw_1 等尺寸后缀）
 * 用于防止主页缩略封面与详情页高清首图重复保存两次，以及精准识别头像更换
 */
export function extractXhsImageKey(rawUrl: string): string {
  const s = String(rawUrl || '').trim();
  if (!s) return '';
  const withoutQuery = s.split('?')[0].split('#')[0];
  const withoutStyle = withoutQuery.split('!')[0];
  const parts = withoutStyle.split('/').filter(Boolean);
  return parts[parts.length - 1] || withoutStyle;
}

function scoreXhsImageQuality(url: string): number {
  if (url.includes('!nd_dft_')) return 30;
  if (!url.includes('!nc_n_') && !url.includes('!nd_prv_')) return 20;
  return 10;
}

/**
 * 按小红书底层图片资源 Key 去重，且同一张图优先保留详情页高清大图 URL（丢弃低清卡片封面缩略图）
 */
export function dedupeXhsImageUrls(urls: Array<string | undefined | null>): string[] {
  const valid = urls
    .map((u) => String(u || '').trim())
    .filter((u) => /^https?:\/\//i.test(u));

  const bestByKey = new Map<string, string>();
  const orderedKeys: string[] = [];

  for (const url of valid) {
    const key = extractXhsImageKey(url) || url;
    const prev = bestByKey.get(key);
    if (!prev) {
      orderedKeys.push(key);
      bestByKey.set(key, url);
    } else if (scoreXhsImageQuality(url) > scoreXhsImageQuality(prev)) {
      bestByKey.set(key, url);
    }
  }

  return orderedKeys.map((k) => bestByKey.get(k)!);
}

/**
 * 将评论者名称与小红书号格式化为「名称（小红书号）」
 */
export function formatNicknameWithRedId(nickname: string, redId?: string | null): string {
  const cleanName = (nickname || '未知用户').trim();
  const cleanRedId = (redId || '').trim();
  if (!cleanRedId || cleanRedId === 'UNKNOWN') {
    return cleanName;
  }
  if (cleanName.includes(`（${cleanRedId}）`) || cleanName.includes(`(${cleanRedId})`)) {
    return cleanName;
  }
  return `${cleanName}（${cleanRedId}）`;
}

/**
 * 清洗小红书 IP 属地文本（去除「IP属地：」「属地：」等前缀与多余空白）
 */
export function normalizeIpLocation(raw: unknown): string {
  const s = String(raw || '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:IP\s*属地|IP归属地|属地|IP)[：:\s]+/i, '')
    .trim();
  if (!s || /^(-|无|未知)$/.test(s)) return '';
  return s;
}

/**
 * 从小红书页面展示的时间文本尾部兜底提取 IP 属地（如「昨天 21:36 广东」「04-20 上海」「编辑于 6天前 浙江」）
 */
export function extractIpFromRenderedTimeText(rawText?: string | null): string {
  const raw = String(rawText || '').replace(/\s+/g, ' ').trim();
  if (!raw) return '';
  const withoutEdited = raw.replace(/^(编辑于|修改于)\s*/, '').trim();
  const patterns = [
    /^刚刚(?:\s+(.+))?$/,
    /^(?:今天|昨天|前天)\s*\d{1,2}:\d{2}(?:\s+(.+))?$/,
    /^\d{4}-\d{1,2}-\d{1,2}(?:\s+\d{1,2}:\d{2})?(?:\s+(.+))?$/,
    /^\d{1,2}-\d{1,2}(?:\s+\d{1,2}:\d{2})?(?:\s+(.+))?$/,
    /^\d{1,2}:\d{2}(?:\s+(.+))?$/,
    /^\d+\s*(?:分钟前|小时前|天前)(?:\s+(.+))?$/,
  ];
  for (const re of patterns) {
    const m = withoutEdited.match(re);
    if (m && m[1]) {
      const candidate = normalizeIpLocation(m[1]);
      if (candidate && !/^[\d:\-\s]+$/.test(candidate) && candidate.length <= 24) {
        return candidate;
      }
    }
  }
  return '';
}

/**
 * 清洗账号名字
 */
export function normalizeProfileNickname(raw: unknown): string {
  return String(raw || '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * 清洗小红书性别字段：统一为「男」「女」或空字符串（未设置/隐藏）
 */
export function normalizeProfileGender(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  if (raw === 1 || raw === '1') return '女';
  if (raw === 0 || raw === '0') return '男';
  const s = String(raw).trim().toLowerCase();
  if (!s || s === '2' || s === 'unknown' || s === '未知' || s === '保密' || s === '未设置' || s === '-') {
    return '';
  }
  if (s.includes('female') || s === '女' || s === 'f') return '女';
  if (s.includes('male') || s === '男' || s === 'm') return '男';
  return '';
}

const DEFAULT_EMPTY_BIO_RE =
  /^(?:还没有简介|暂时还没有简介|暂无简介|还没有填写简介|这个人很懒[，,\s]*什么都没留下|ta还没有简介)$/i;

/**
 * 清洗个性签名：小红书未设置签名时页面常展示「还没有简介」，统一归一化为空白字符串 ""
 */
export function normalizeProfileBio(raw: unknown): string {
  const s = String(raw || '')
    .replace(/\r\n/g, '\n')
    .trim();
  if (!s || DEFAULT_EMPTY_BIO_RE.test(s)) return '';
  return s;
}

/**
 * 非被监控账号本体的系统通知类事件类型：
 * 仅保留在事件库与推送日志中，绝不出现在概览「最新动态」和每日汇总活动流里。
 */
export const SYSTEM_EVENT_TYPES: readonly EventType[] = [
  'BASELINE_READY',
  'DAILY_REPORT',
  'TIME_REVIEW_ALERT',
  'SYSTEM_ALERT',
] as const;

const SYSTEM_EVENT_TYPE_SET = new Set<string>(SYSTEM_EVENT_TYPES);

/**
 * 判断事件是否属于被监控账号自身动态（排除首次备份/每日汇总/时间偏差/系统提醒）。
 */
export function isAccountActivityEventType(eventType: EventType | string): boolean {
  return !SYSTEM_EVENT_TYPE_SET.has(String(eventType || ''));
}

function stripEventBracketPrefix(raw: string): string {
  return String(raw || '')
    .replace(/^【[^】]+】\s*/, '')
    .trim();
}

function extractBookTitleInner(raw: string): string {
  const m = String(raw || '').match(/《([^》]+)》/);
  return m ? m[1].trim() : '';
}

function stripRedIdSuffix(raw: string): string {
  return String(raw || '')
    .replace(/\s*[（(]\s*[A-Za-z0-9_.\-]{4,32}\s*[）)]\s*$/, '')
    .trim();
}

function normalizeFeedTextInline(raw: string): string {
  return String(raw || '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s*->\s*/g, ' → ')
    .trim();
}

function formatNumericTransitionText(
  beforeNum: unknown,
  afterNum: unknown,
  beforeRaw: unknown,
  afterRaw: unknown
): string | null {
  const bNum = Number(beforeNum);
  const aNum = Number(afterNum);
  if (!Number.isFinite(bNum) || !Number.isFinite(aNum)) return null;
  const bDisp = String(beforeRaw ?? bNum).trim() || String(bNum);
  const aDisp = String(afterRaw ?? aNum).trim() || String(aNum);
  const diff = aNum - bNum;
  return `${bDisp} → ${aDisp} (${formatSignedInt(diff)})`;
}

/**
 * 将事件转换为面向概览「最新动态」与每日汇总时间线的精简版文案：
 * - 去除与左侧标签重复的「【xxx】」前缀及冗余时间戳；
 * - 只保留核心变化要点，完整前后对照与明细引导至「变动记录」查看；
 * - 同时兼容带结构化快照的新事件与仅含文本的旧库历史记录，且多次调用幂等。
 */
export function formatConciseFeedEvent(
  ev: Pick<MonitorEvent, 'eventType' | 'title' | 'body' | 'beforeSnapshot' | 'afterSnapshot'>
): { title: string; body: string } {
  const before = (ev.beforeSnapshot || {}) as Record<string, unknown>;
  const after = (ev.afterSnapshot || {}) as Record<string, unknown>;
  const rawTitle = String(ev.title || '').trim();
  const rawBody = String(ev.body || '').trim();
  const bookTitle = extractBookTitleInner(rawTitle) || extractBookTitleInner(rawBody);
  const cleanInlineBody = normalizeFeedTextInline(rawBody);
  const stripTrailingApprox = (s: string) => s.replace(/[（(]约\s*[^）)]+[）)]\s*$/, '').trim();

  switch (ev.eventType) {
    case 'FOLLOWS_CHANGED': {
      const trans = formatNumericTransitionText(
        before.followsNum,
        after.followsNum,
        before.follows,
        after.follows
      );
      if (trans) return { title: `关注数 ${trans}`, body: '' };
      const fallback = stripTrailingApprox(cleanInlineBody.replace(/^关注数(?:变化)?[：:]\s*/, ''));
      return {
        title: fallback ? `关注数 ${fallback}` : stripEventBracketPrefix(rawTitle) || '关注数变动',
        body: '',
      };
    }

    case 'FANS_CHANGED': {
      const trans = formatNumericTransitionText(
        before.fansNum,
        after.fansNum,
        before.fans,
        after.fans
      );
      if (trans) return { title: `粉丝数 ${trans}`, body: '' };
      const fallback = stripTrailingApprox(cleanInlineBody.replace(/^粉丝数(?:变化)?[：:]\s*/, ''));
      return {
        title: fallback ? `粉丝数 ${fallback}` : stripEventBracketPrefix(rawTitle) || '粉丝数变动',
        body: '',
      };
    }

    case 'INTERACTION_CHANGED': {
      const trans = formatNumericTransitionText(
        before.interactionNum,
        after.interactionNum,
        before.interaction,
        after.interaction
      );
      if (trans) return { title: `总获赞与收藏 ${trans}`, body: '' };
      const fallback = stripTrailingApprox(
        cleanInlineBody.replace(/^总获赞与收藏[：:]?\s*/, '')
      );
      return {
        title: fallback
          ? `总获赞与收藏 ${fallback}`
          : stripEventBracketPrefix(rawTitle) || '总获赞与收藏变动',
        body: '',
      };
    }

    case 'NOTE_LIKE_CHANGED': {
      const title = bookTitle ? `《${bookTitle}》` : stripEventBracketPrefix(rawTitle) || '作品互动变化';
      const body = stripTrailingApprox(cleanInlineBody).replace(/\s*\|\s*/g, ' · ');
      return { title, body };
    }

    case 'AVATAR_CHANGED':
      return {
        title: '更换了新头像',
        body: '新旧头像已存档，详情见变动记录',
      };

    case 'IP_CHANGED': {
      const isNoteIp =
        after.source === 'NOTE' ||
        before.source === 'NOTE' ||
        Boolean(bookTitle) ||
        rawTitle.includes('笔记IP') ||
        rawTitle.includes('笔记 IP') ||
        rawBody.startsWith('笔记《');
      const oldIp = String(before.ipLocation || '').trim();
      const newIp = String(after.ipLocation || '').trim();
      let ipTrans = oldIp && newIp ? `${oldIp} → ${newIp}` : '';
      if (!ipTrans) {
        const m =
          rawTitle.match(/([\u4e00-\u9fa5A-Za-z0-9]+)\s*(?:→|->)\s*([\u4e00-\u9fa5A-Za-z0-9]+)/) ||
          rawBody.match(/由【([^】]+)】变更为【([^】]+)】/) ||
          rawBody.match(/([\u4e00-\u9fa5A-Za-z0-9]+)\s*(?:→|->)\s*([\u4e00-\u9fa5A-Za-z0-9]+)/);
        if (m) ipTrans = `${m[1]} → ${m[2]}`;
      }
      const noteName = String(after.noteTitle || before.noteTitle || bookTitle || '').trim();
      if (isNoteIp) {
        return {
          title: noteName
            ? `《${truncateText(noteName, 26)}》IP：${ipTrans || '已变更'}`
            : `笔记 IP：${ipTrans || '已变更'}`,
          body: '详情见变动记录',
        };
      }
      return {
        title: `主页 IP：${ipTrans || stripEventBracketPrefix(rawTitle) || '已变更'}`,
        body: '详情见变动记录',
      };
    }

    case 'NICKNAME_CHANGED': {
      const oldVal = String(before.value ?? '').trim();
      const newVal = String(after.value ?? '').trim();
      if (oldVal || newVal) {
        return {
          title: `名字：${oldVal || '（未知）'} → ${newVal || '（未知）'}`,
          body: '详情见变动记录',
        };
      }
      const m = rawTitle.match(/[：:]\s*(.+?\s*(?:→|->)\s*.+)$/);
      return {
        title: m ? `名字：${normalizeFeedTextInline(m[1])}` : stripEventBracketPrefix(rawTitle),
        body: '详情见变动记录',
      };
    }

    case 'GENDER_CHANGED': {
      const oldVal = String(before.value ?? '').trim();
      const newVal = String(after.value ?? '').trim();
      if (oldVal || newVal) {
        return {
          title: `性别：${oldVal || '（未设置）'} → ${newVal || '（未设置）'}`,
          body: '详情见变动记录',
        };
      }
      const m = rawTitle.match(/[：:]\s*(.+?\s*(?:→|->)\s*.+)$/);
      return {
        title: m ? `性别：${normalizeFeedTextInline(m[1])}` : stripEventBracketPrefix(rawTitle),
        body: '详情见变动记录',
      };
    }

    case 'BIO_CHANGED': {
      const hasNewField = Object.prototype.hasOwnProperty.call(after, 'value');
      const newVal = normalizeFeedTextInline(String(after.value ?? ''));
      if (hasNewField) {
        if (!newVal) {
          return { title: '清空了个性签名', body: '原签名已存档，详情见变动记录' };
        }
        return {
          title: '修改了个性签名',
          body: `新签名：${truncateText(newVal, 48)}（前后对比见变动记录）`,
        };
      }
      if (rawBody.startsWith('新签名：')) {
        return {
          title: '修改了个性签名',
          body: rawBody,
        };
      }
      const bioMatch = rawBody.match(/变更为[：:「【]?([^」】]+)/);
      if (bioMatch && bioMatch[1].trim()) {
        return {
          title: '修改了个性签名',
          body: `新签名：${truncateText(normalizeFeedTextInline(bioMatch[1]), 48)}（前后对比见变动记录）`,
        };
      }
      return {
        title: rawTitle.includes('清空') ? '清空了个性签名' : '修改了个性签名',
        body: '前后对比见变动记录',
      };
    }

    case 'NEW_NOTE': {
      const noteTitle = String(after.title || bookTitle || '').trim();
      const title = noteTitle ? `《${noteTitle}》` : stripEventBracketPrefix(rawTitle) || '发布新笔记';
      if (
        !Object.prototype.hasOwnProperty.call(after, 'title') &&
        (rawBody.startsWith('已备份 ') || rawBody.startsWith('已存档本地备份'))
      ) {
        return { title, body: rawBody };
      }
      const photoCnt = Array.isArray(after.localPhotoPaths) ? after.localPhotoPaths.length : 0;
      const desc = normalizeFeedTextInline(String(after.desc || ''));
      const parts: string[] = [photoCnt > 0 ? `已备份 ${photoCnt} 张原图` : '已存档本地备份'];
      if (desc && desc !== noteTitle) {
        parts.push(truncateText(desc, 44));
      }
      return { title, body: parts.join(' · ') };
    }

    case 'NOTE_UPDATED': {
      const noteTitle = String(after.title || bookTitle || '').trim();
      const title = noteTitle ? `《${noteTitle}》` : stripEventBracketPrefix(rawTitle) || '笔记已编辑';
      const unchangedText = rawBody.includes('文字未变');
      return {
        title,
        body: unchangedText
          ? '检测到重新编辑（文字未变，详情见变动记录）'
          : '编辑了标题或正文，前后对比见变动记录',
      };
    }

    case 'NOTE_DELETED': {
      const noteTitle = String(before.title || bookTitle || '').trim();
      const title = noteTitle ? `《${noteTitle}》` : stripEventBracketPrefix(rawTitle) || '笔记已删除';
      if (!Object.prototype.hasOwnProperty.call(before, 'title') && rawBody.startsWith('已删除或设为私密（')) {
        return { title, body: rawBody };
      }
      const photoCnt = Array.isArray(before.localPhotoPaths) ? before.localPhotoPaths.length : 0;
      return {
        title,
        body:
          photoCnt > 0
            ? `已删除或设为私密（已留存正文与 ${photoCnt} 张原图，详情见变动记录）`
            : '已删除或设为私密（已留存本地备份，详情见变动记录）',
      };
    }

    case 'NOTE_SUSPECTED': {
      const noteTitle = bookTitle || stripEventBracketPrefix(rawTitle);
      return {
        title: noteTitle ? (noteTitle.startsWith('《') ? noteTitle : `《${noteTitle}》`) : '笔记暂未显示',
        body: '主页暂未显示，下轮将再次确认',
      };
    }

    case 'NOTE_RESTORED': {
      const noteTitle = bookTitle || stripEventBracketPrefix(rawTitle);
      return {
        title: noteTitle ? (noteTitle.startsWith('《') ? noteTitle : `《${noteTitle}》`) : '笔记恢复显示',
        body: '此前消失的笔记已重新恢复显示',
      };
    }

    case 'NEW_COMMENT': {
      const rawAuthorFromTitle = rawTitle.includes('》-')
        ? rawTitle.slice(rawTitle.indexOf('》-') + 2).trim()
        : rawTitle.includes(' · ')
        ? rawTitle.slice(rawTitle.indexOf(' · ') + 3).trim()
        : '';
      const author = stripRedIdSuffix(String(after.nickname || rawAuthorFromTitle || ''));
      let content = normalizeFeedTextInline(String(after.content || ''));
      if (!content) {
        const cm = rawBody.match(/(?:评论内容[：:]\s*|「)([^」|\n]+)/);
        if (cm) content = normalizeFeedTextInline(cm[1]);
      }
      const title = `${bookTitle ? `《${bookTitle}》` : '作品新评论'}${author ? ` · ${author}` : ''}`;
      const body = content
        ? `「${truncateText(content, 56)}」`
        : '收到一条新评论，详情见变动记录';
      return { title, body };
    }

    case 'COMMENT_DELETED': {
      const rawAuthorFromTitle = rawTitle.includes('》-')
        ? rawTitle.slice(rawTitle.indexOf('》-') + 2).trim()
        : rawTitle.includes(' · ')
        ? rawTitle.slice(rawTitle.indexOf(' · ') + 3).trim()
        : '';
      const author = stripRedIdSuffix(String(before.nickname || rawAuthorFromTitle || ''));
      let content = normalizeFeedTextInline(String(before.content || ''));
      if (!content) {
        const cm = rawBody.match(/(?:原评论内容[：:]\s*「?|已删评论[：:]\s*「)([^」|\n]+)/);
        if (cm) content = normalizeFeedTextInline(cm[1]);
      }
      const title = `${bookTitle ? `《${bookTitle}》` : '评论已删除'}${author ? ` · ${author}` : ''}`;
      const body = content
        ? `已删评论：「${truncateText(content, 48)}」（详情见变动记录）`
        : '一条评论已被删除，详情见变动记录';
      return { title, body };
    }

    default:
      return {
        title: stripEventBracketPrefix(rawTitle) || rawTitle,
        body: truncateText(cleanInlineBody, 72),
      };
  }
}
