/**
 * @module web/server
 * 基于 Hono 的本地/云端 Web 控制台与 REST API 路由层（createWebApp）：
 * 提供概览/备份/对比/复盘分析接口、手动检查与暂停控制、云端网页扫码与 Cookie 同步、
 * 云端远程浏览器（含原生二进制 JPEG 帧直出与本地选图内存转发），以及双端无损合并同步接口。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import {
  buildMonthlyReviewCalendar,
  buildMultiDayProfileAnalytics,
  hasDailyReportActivity,
  refreshAllReviewAnalyticsSnapshots,
} from '../engine/analytics.ts';
import { runMidnightReconcileAndDailySummary } from '../engine/reconciler.ts';
import type { MonitorScheduler } from '../engine/scheduler.ts';
import { PHOTOS_ROOT, STORAGE_ROOT } from '../shared/paths.ts';
import type {
  AppConfig,
  CloudBrowserInputAction,
  CloudBrowserUploadFile,
  SyncDatabaseDump,
  SyncDirection,
  SyncProgressState,
  WebQrInputAction,
} from '../shared/types.ts';
import {
  extractUserIdFromProfileUrl,
  formatConciseFeedEvent,
  getLocalDateKey,
  getWebAuthPassword,
  getYesterdayDateKey,
  isAccountActivityEventType,
  isHeadlessServerEnv,
  nowIso,
  saveConfig,
} from '../shared/utils.ts';
import type { MonitorDatabase } from '../storage/database.ts';
import {
  executeCloudSync,
  extractSyncableConfig,
  listLocalSyncFiles,
  mergeSyncableConfig,
  readLocalSyncFile,
  type SyncableAppConfig,
  writeLocalSyncFile,
} from '../storage/sync.ts';
import {
  checkLoginRateLimit,
  clearLoginFailures,
  clearSessionCookieHeader,
  createSessionCookieHeader,
  createWebAuthMiddleware,
  recordLoginFailure,
  renderLoginPageHtml,
  verifyPlainPassword,
} from './auth.ts';
import { renderDashboardHtml } from './ui.ts';

function getMimeType(ext: string): string {
  switch (ext.toLowerCase()) {
    case '.webp':
      return 'image/webp';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.png':
      return 'image/png';
    case '.gif':
      return 'image/gif';
    default:
      return 'application/octet-stream';
  }
}

/**
 * 创建 Hono Web 控制台与 REST API 应用实例（支持传入隔离 storageRoot 供自动化测试使用）。
 */
export function createWebApp(
  db: MonitorDatabase,
  scheduler: MonitorScheduler,
  options?: { storageRoot?: string }
): Hono {
  const app = new Hono();
  const instanceId = crypto.randomUUID();
  scheduler.setLocalInstanceId(instanceId);
  const storageRoot = options?.storageRoot || STORAGE_ROOT;
  const photosRoot = options?.storageRoot ? path.join(options.storageRoot, 'photos') : PHOTOS_ROOT;

  const applySyncedConfig = (partial: Partial<SyncableAppConfig>): AppConfig => {
    const cleanPartial = extractSyncableConfig(partial);
    if (options?.storageRoot) {
      const nextCfg: AppConfig = { ...scheduler.getConfig(), ...cleanPartial };
      scheduler.reloadConfig(nextCfg);
      return nextCfg;
    }
    const updated = saveConfig(cleanPartial);
    scheduler.reloadConfig(updated);
    return updated;
  };

  let syncState: SyncProgressState = {
    running: false,
    direction: null,
    message: '',
    updatedAt: nowIso(),
    lastResult: null,
  };

  // 可选公网密码鉴权中间件（未配置 WEB_PASSWORD 时零侵入自动放行）
  app.use('*', createWebAuthMiddleware(db));

  // 健康检查接口（不含敏感数据，供 Docker / 反向代理探活及本地端检测云端在线状态）
  app.get('/api/health', (c) => {
    return c.json({
      ok: true,
      status: 'up',
      instanceId,
      schedulerMode: scheduler.getStatus().mode,
      isHeadlessServer: isHeadlessServerEnv(),
      authEnabled: Boolean(getWebAuthPassword()),
      timestamp: new Date().toISOString(),
    });
  });

  // 控制台密码登录页与鉴权接口
  app.get('/login', (c) => {
    if (!getWebAuthPassword()) {
      return c.redirect('/', 302);
    }
    return c.html(renderLoginPageHtml());
  });

  app.post('/api/auth/login', async (c) => {
    const expected = getWebAuthPassword();
    if (!expected) {
      return c.json({ ok: true });
    }
    const rl = checkLoginRateLimit(c);
    if (rl.blocked) {
      return c.json(
        { ok: false, error: `密码错误次数过多，请 ${rl.retryMinutes} 分钟后再试` },
        429
      );
    }
    const body = (await c.req.json().catch(() => ({}))) as { password?: string };
    if (!verifyPlainPassword(body.password || '', expected)) {
      recordLoginFailure(c);
      return c.json({ ok: false, error: '访问密码错误' }, 401);
    }
    clearLoginFailures(c);
    c.header('Set-Cookie', createSessionCookieHeader(c, expected, db));
    return c.json({ ok: true });
  });

  app.post('/api/auth/logout', (c) => {
    c.header('Set-Cookie', clearSessionCookieHeader(c));
    return c.json({ ok: true });
  });

  // 首页可视化控制台
  app.get('/', (c) => {
    return c.html(renderDashboardHtml());
  });

  // 本地已备份的图片静态访问（即使小红书原帖已删除，本地控制台依旧可查看全部高清照片与头像）
  app.get('/photos/*', (c) => {
    const reqPath = c.req.path.replace(/^\/photos\/+/, '');
    const resolved = path.resolve(photosRoot, reqPath);
    if (!resolved.startsWith(path.resolve(photosRoot))) {
      return c.text('Forbidden', 403);
    }
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
      return c.text('Not Found', 404);
    }
    const buf = fs.readFileSync(resolved);
    const mime = getMimeType(path.extname(resolved));
    return new Response(buf, {
      status: 200,
      headers: {
        'Content-Type': mime,
        'Cache-Control': 'public, max-age=86400',
      },
    });
  });

  const getActiveUserId = (): string | undefined => {
    const cfg = scheduler.getConfig();
    const uidFromUrl = extractUserIdFromProfileUrl(cfg.targetProfileUrl);
    if (uidFromUrl) return uidFromUrl;
    return db.getLatestProfile()?.userId || undefined;
  };

  // 1. 综合状态概览 API
  app.get('/api/overview', (c) => {
    const status = scheduler.getStatus();
    const config = scheduler.getConfig();
    const activeUserId = getActiveUserId();
    const profile = activeUserId ? db.getLatestProfile(activeUserId) : null;
    const avatarHistory = activeUserId ? db.getAvatarHistory(activeUserId) : [];
    const ipHistory = activeUserId ? db.getIpHistory(activeUserId) : [];
    const profileFieldHistory = activeUserId ? db.getProfileFieldHistory(activeUserId) : [];
    const stats = activeUserId
      ? db.getArchiveStats(activeUserId)
      : {
          totalNotes: 0,
          activeNotes: 0,
          deletedNotes: 0,
          editedNotes: 0,
          baselineNotes: 0,
          totalComments: 0,
          activeComments: 0,
          deletedComments: 0,
          comparisonsCount: 0,
          reconciliationsCount: 0,
          ipHistoryCount: 0,
          ipChangeCount: 0,
          profileFieldHistoryCount: 0,
          profileFieldChangeCount: 0,
        };
    // 仅向概览「最新动态」输出被监控账号自身动态（自动排除系统提醒/首次备份/每日汇总/时间偏差），并附带精简文案
    const rawRecentEvents = activeUserId
      ? db.getRecentEvents(60, undefined, activeUserId, { excludeSystem: true })
      : [];
    const recentEvents = rawRecentEvents.map((ev) => {
      const concise = formatConciseFeedEvent(ev);
      return {
        ...ev,
        feedTitle: concise.title,
        feedBody: concise.body,
      };
    });
    return c.json({
      ok: true,
      storageRoot: STORAGE_ROOT,
      todayKey: getLocalDateKey(),
      yesterdayKey: getYesterdayDateKey(),
      status,
      config,
      profile,
      avatarHistory,
      ipHistory,
      profileFieldHistory,
      stats,
      recentEvents,
    });
  });

  // 1.5 IP 属地检测与本地变更历史 API
  app.get('/api/ip-history', (c) => {
    const userId = c.req.query('userId') || getActiveUserId() || undefined;
    const profile = userId ? db.getLatestProfile(userId) : null;
    const limit = Number(c.req.query('limit') || 100);
    const history = userId ? db.getIpHistory(userId, limit) : [];
    const latestProfileIp = userId ? db.getLatestIpRecord(userId, 'PROFILE') : null;
    const totalChanges = history.filter((item) => item.previousIp !== null).length;
    return c.json({
      ok: true,
      userId: userId || '',
      currentIp: latestProfileIp?.ipLocation || profile?.ipLocation || '',
      totalRecords: history.length,
      totalChanges,
      history,
    });
  });

  // 1.6 账号资料（名字 / 性别 / 个性签名）变更历史 API
  app.get('/api/profile-history', (c) => {
    const userId = c.req.query('userId') || getActiveUserId() || undefined;
    const profile = userId ? db.getLatestProfile(userId) : null;
    const rawField = (c.req.query('field') || '').toUpperCase();
    const field =
      rawField === 'NICKNAME' || rawField === 'GENDER' || rawField === 'BIO'
        ? rawField
        : undefined;
    const limit = Number(c.req.query('limit') || 100);
    const history = userId ? db.getProfileFieldHistory(userId, field, limit) : [];
    const totalChanges = history.filter((item) => item.oldValue !== null).length;
    return c.json({
      ok: true,
      userId: userId || '',
      current: {
        nickname: profile?.nickname || '',
        gender: profile?.gender || '',
        bio: profile?.desc || '',
      },
      totalRecords: history.length,
      totalChanges,
      history,
    });
  });

  // 2. 本地永久笔记存档列表 API（支持筛选 ALL / ACTIVE / DELETED / BASELINE）
  app.get('/api/notes', (c) => {
    const filter = c.req.query('filter') || 'ALL';
    const userId = getActiveUserId();
    let notes = userId ? db.getAllNotes(userId) : [];
    if (filter === 'DELETED') {
      notes = notes.filter((n) => n.status === 'DELETED' || n.status === 'SUSPECTED_DELETED');
    } else if (filter === 'EDITED') {
      notes = notes.filter((n) => Boolean(n.lastEditedTimeText) || n.editCount > 0);
    } else if (filter === 'ACTIVE') {
      notes = notes.filter((n) => n.status === 'ACTIVE');
    } else if (filter === 'BASELINE') {
      notes = notes.filter((n) => n.isBaseline);
    } else if (filter === 'NEW') {
      notes = notes.filter((n) => !n.isBaseline);
    }
    return c.json({ ok: true, notes });
  });

  // 单篇笔记详情与全部本地存档评论（含已删评论）及编辑历史
  app.get('/api/notes/:noteId', (c) => {
    const noteId = c.req.param('noteId');
    const note = db.getNote(noteId);
    if (!note) return c.json({ ok: false, error: '未找到该笔记本地存档' }, 404);
    const comments = db.getCommentsByNote(noteId);
    const revisions = db.getNoteRevisions(noteId);
    return c.json({ ok: true, note, comments, revisions });
  });

  // 3. 删改与新评本地时间对比记录 API
  app.get('/api/comparisons', (c) => {
    const compareType = c.req.query('type') || undefined;
    const dateKey = c.req.query('date') || undefined;
    const activeUserId = getActiveUserId();
    const records = activeUserId
      ? db.getComparisonRecords({
          userId: activeUserId,
          compareType: compareType === 'ALL' ? undefined : compareType,
          dateKey: dateKey || undefined,
          limit: 150,
        })
      : [];
    return c.json({ ok: true, records });
  });

  // 4. 每日汇总日历、单日详情与复盘分析 API
  app.get('/api/daily-report/calendar', (c) => {
    const monthKey = c.req.query('month') || undefined;
    const activeUserId = getActiveUserId();
    const calendar = buildMonthlyReviewCalendar(db, activeUserId, monthKey);
    return c.json({ ok: true, calendar });
  });

  app.get('/api/analytics/profile', (c) => {
    const rawRange = c.req.query('range') || '7d';
    const range: '7d' | '30d' | 'all' =
      rawRange === '30d' || rawRange === 'all' ? rawRange : '7d';
    const activeUserId = getActiveUserId();
    if (activeUserId) {
      const savedSnapshot = db.getReviewAnalyticsSnapshot(activeUserId, range);
      if (savedSnapshot) {
        const ownerRedId = String(db.getLatestProfile(activeUserId)?.redId || '').trim();
        const needsCommenterUpgrade =
          Array.isArray(savedSnapshot.topCommenters) &&
          savedSnapshot.topCommenters.some(
            (u) =>
              !u.lastNoteId ||
              !u.lastCommentId ||
              (u.userId && u.userId === activeUserId) ||
              (ownerRedId && u.userRedId && u.userRedId === ownerRedId)
          );
        if (!needsCommenterUpgrade) {
          return c.json({ ok: true, analytics: savedSnapshot });
        }
        // 兼容旧版存档：仅原地更新常客榜字段并剔除被监控人本人，保持原存档时间不变
        const refreshed = buildMultiDayProfileAnalytics(db, activeUserId, range);
        const upgraded = {
          ...savedSnapshot,
          topCommenters: refreshed.topCommenters,
        };
        db.saveReviewAnalyticsSnapshot(activeUserId, range, upgraded);
        return c.json({ ok: true, analytics: upgraded });
      }
    }
    // 仅在首次无存档时现场生成并落盘；之后仅在检查完成或云端同步有新数据时刷新更新时间
    const analytics = buildMultiDayProfileAnalytics(db, activeUserId, range);
    return c.json({ ok: true, analytics });
  });

  app.get('/api/daily-report', (c) => {
    const todayKey = getLocalDateKey();
    const dateKey = c.req.query('date') || todayKey;
    const activeUserId = getActiveUserId();

    let report = activeUserId ? db.getDailyReport(dateKey, activeUserId) : null;
    if (activeUserId && dateKey <= todayKey) {
      const needsSchemaUpgrade = Boolean(
        report &&
          (report.account.avatarEnd === undefined ||
            (Array.isArray(report.activityTimeline) &&
              report.activityTimeline.some(
                (item) =>
                  typeof item.activityHour !== 'number' || typeof item.timeWindowText !== 'string'
              )))
      );
      const shouldAutoBuild =
        dateKey === todayKey ||
        needsSchemaUpgrade ||
        (!report &&
          (db.countPatrolRunsForDate(dateKey, activeUserId) > 0 ||
            db.getEventsForDate(dateKey, activeUserId).length > 0 ||
            Boolean(db.getProfileDayBounds(activeUserId, dateKey).first)));
      if (shouldAutoBuild) {
        const computed = runMidnightReconcileAndDailySummary(db, scheduler.getConfig(), dateKey, {
          isNextDayVerified: Boolean(report?.isNextDayVerified),
        });
        report = computed.report;
      }
    }

    // 对已落盘的历史每日汇总也实时做一次精简文案规范与系统事件兜底过滤，确保历史日期展示同样利落完整
    const normalizedReport = report
      ? {
          ...report,
          activityTimeline: (report.activityTimeline || [])
            .filter((item) => isAccountActivityEventType(item.eventType))
            .map((item) => {
              const concise = formatConciseFeedEvent({
                eventType: item.eventType,
                title: item.title,
                body: item.body,
              });
              return {
                ...item,
                title: concise.title,
                body: concise.body,
              };
            }),
        }
      : null;

    return c.json({
      ok: true,
      dateKey,
      todayKey,
      hasActivity: hasDailyReportActivity(normalizedReport),
      report: normalizedReport,
    });
  });

  // 5. 控制台操作 API（立即巡视、暂停/恢复、打开浏览器扫码登录、保存配置、测试通知）
  app.post('/api/actions/run-now', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      fullScan?: boolean;
      force?: boolean;
      autoCountdownFallback?: boolean;
    };
    const isFull = Boolean(body.fullScan);
    const st = scheduler.getStatus();
    if (body.autoCountdownFallback) {
      if (
        st.mode === 'PAUSED_MANUAL' ||
        st.mode === 'PAUSED_CLOUD_ONLINE' ||
        st.mode === 'PAUSED_AUTH' ||
        st.mode === 'IDLE'
      ) {
        return c.json({ ok: false, message: '当前处于暂停或待机状态，已跳过自动触发' });
      }
      void scheduler.runOnce(isFull ? 'FULL_SCAN' : undefined, undefined, { isManual: false });
      return c.json({ ok: true, message: isFull ? '已开始检查全部笔记' : '已开始检查主页动态' });
    }
    if (st.cloudOnline && !st.cloudStandbyOverridden && !body.force) {
      return c.json({
        ok: false,
        requiresConfirm: true,
        message: '检测到云端服务器正在运行，请确认后再手动执行本地检查，避免两端同时访问触发风控',
      });
    }
    void scheduler.runOnce(isFull ? 'FULL_SCAN' : undefined, undefined, { isManual: true });
    return c.json({
      ok: true,
      message: isFull ? '已开始检查全部笔记' : '已开始检查主页动态',
    });
  });

  app.post('/api/actions/pause', (c) => {
    scheduler.pauseManual();
    return c.json({ ok: true, status: scheduler.getStatus() });
  });

  app.post('/api/actions/resume', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { overrideCloudStandby?: boolean };
    scheduler.resume({ overrideCloudStandby: Boolean(body.overrideCloudStandby) });
    return c.json({ ok: true, status: scheduler.getStatus() });
  });

  app.post('/api/actions/cloud-standby-reset', (c) => {
    scheduler.resetCloudStandbyOverride();
    return c.json({ ok: true, status: scheduler.getStatus() });
  });

  app.post('/api/actions/login', async (c) => {
    if (isHeadlessServerEnv()) {
      const res = await scheduler.startWebQrLogin();
      return c.json({ ...res, mode: 'web_qr' });
    }
    void scheduler.openInteractiveLogin();
    return c.json({
      ok: true,
      mode: 'desktop',
      message: '正在弹出 Chrome 浏览器，请在窗口中扫码登录小红书（登录完成后会自动保存会话）',
    });
  });

  app.post('/api/actions/login-qr/start', async (c) => {
    const res = await scheduler.startWebQrLogin();
    return c.json(res);
  });

  app.get('/api/actions/login-qr/status', (c) => {
    return c.json({ ok: true, state: scheduler.getWebQrLoginState() });
  });

  app.post('/api/actions/login-qr/mode', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { interactive?: boolean };
    const state = await scheduler.setWebQrInteractiveMode(Boolean(body.interactive));
    return c.json({ ok: true, state });
  });

  app.post('/api/actions/login-qr/input', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Partial<WebQrInputAction>;
    const rawType = String(body.type || '');
    let action: WebQrInputAction;
    if (rawType === 'click') {
      action = {
        type: 'click',
        x: Number((body as { x?: number }).x || 0),
        y: Number((body as { y?: number }).y || 0),
      };
    } else if (rawType === 'type') {
      action = {
        type: 'type',
        text: String((body as { text?: string }).text || ''),
      };
    } else if (rawType === 'key') {
      action = {
        type: 'key',
        key: String((body as { key?: string }).key || 'Enter') as Extract<
          WebQrInputAction,
          { type: 'key' }
        >['key'],
      };
    } else {
      action = { type: 'refresh' };
    }
    const res = await scheduler.dispatchWebQrInput(action);
    return c.json(res);
  });

  app.post('/api/actions/login-qr/cancel', async (c) => {
    await scheduler.cancelWebQrLogin();
    return c.json({ ok: true });
  });

  app.get('/api/actions/cookies/export', async (c) => {
    const res = await scheduler.exportSessionCookies();
    return c.json(res);
  });

  app.post('/api/actions/cookies/import', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { cookiesText?: string };
    const res = await scheduler.importSessionCookies(body.cookiesText || '');
    return c.json(res);
  });

  app.post('/api/actions/test-bark', async (c) => {
    const res = await scheduler.sendTestNotification();
    return c.json(res);
  });

  app.post('/api/actions/test-qq-mail', async (c) => {
    const res = await scheduler.sendTestQqMail();
    return c.json(res);
  });

  // 5.5 云端远程浏览器（复用监控小号登录态 + 倒计时锁 + 实时观看检查 + 本地选图「上传图片」）
  app.post('/api/cloud-browser/open', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { url?: string; target?: string };
    const res = await scheduler.openCloudBrowser(body.url, body.target);
    return c.json({ ...res, status: scheduler.getStatus() });
  });

  app.get('/api/cloud-browser/status', async (c) => {
    const data = await scheduler.getCloudBrowserStatus();
    return c.json({ ok: true, ...data });
  });

  app.get('/api/cloud-browser/frame', (c) => {
    const buf = scheduler.getLatestCloudBrowserFrameBuffer();
    if (!buf) {
      return c.body(null, 204);
    }
    return new Response(new Uint8Array(buf), {
      status: 200,
      headers: {
        'Content-Type': 'image/jpeg',
        'Cache-Control': 'no-store',
      },
    });
  });

  app.post('/api/cloud-browser/input', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Partial<CloudBrowserInputAction> & {
      x?: number;
      y?: number;
      deltaY?: number;
      text?: string;
      key?: string;
      url?: string;
    };
    const rawType = String(body.type || '');
    let action: CloudBrowserInputAction;
    if (rawType === 'click') {
      action = { type: 'click', x: Number(body.x || 0), y: Number(body.y || 0) };
    } else if (rawType === 'wheel') {
      action = {
        type: 'wheel',
        x: Number(body.x || 680),
        y: Number(body.y || 440),
        deltaY: Number(body.deltaY || 320),
      };
    } else if (rawType === 'type') {
      action = { type: 'type', text: String(body.text || '') };
    } else if (rawType === 'key') {
      const allowedKeys = new Set([
        'Backspace',
        'Enter',
        'Escape',
        'Tab',
        'ArrowLeft',
        'ArrowRight',
        'ArrowUp',
        'ArrowDown',
      ]);
      const k = allowedKeys.has(String(body.key || '')) ? String(body.key) : 'Enter';
      action = {
        type: 'key',
        key: k as Extract<CloudBrowserInputAction, { type: 'key' }>['key'],
      };
    } else if (rawType === 'navigate') {
      action = { type: 'navigate', url: String(body.url || '') };
    } else if (rawType === 'back') {
      action = { type: 'back' };
    } else {
      action = { type: 'refresh' };
    }
    const res = await scheduler.dispatchCloudBrowserInput(action);
    return c.json({ ...res, status: scheduler.getStatus() });
  });

  // 本地选图上传到云端小红书图文发布页：仅允许图片格式，单次最多 18 张、单张 ≤ 20MB、总计 ≤ 100MB，纯内存转发不在服务器落盘
  app.post('/api/cloud-browser/upload', async (c) => {
    const form = await c.req.parseBody({ all: true }).catch(() => null);
    if (!form) {
      return c.json({ ok: false, message: '无法解析上传表单，请重试' }, 400);
    }
    const rawEntries: unknown[] = [];
    for (const key of ['files', 'file']) {
      const val = form[key];
      if (Array.isArray(val)) rawEntries.push(...val);
      else if (val !== undefined) rawEntries.push(val);
    }
    const fileObjs = rawEntries.filter(
      (x): x is File => typeof x === 'object' && x !== null && typeof (x as File).arrayBuffer === 'function'
    );
    if (fileObjs.length === 0) {
      return c.json({ ok: false, message: '未收到要上传的图片' }, 400);
    }

    const MAX_FILES = 18;
    const MAX_FILE_BYTES = 20 * 1024 * 1024;
    const MAX_TOTAL_BYTES = 100 * 1024 * 1024;
    const allowedExtRe = /\.(jpe?g|png|webp|gif|bmp|heic)$/i;

    if (fileObjs.length > MAX_FILES) {
      return c.json({ ok: false, message: `单次最多上传 ${MAX_FILES} 张图片` }, 400);
    }

    // 先完成全部文件类型与大小预检，再读取二进制缓冲，避免超大请求无效占用服务器内存
    const validatedMeta: Array<{ file: File; safeName: string; mimeType: string }> = [];
    let declaredTotalBytes = 0;
    for (const f of fileObjs) {
      const safeName =
        path.basename(f.name || 'upload.jpg').replace(/[^\w.\-\u4e00-\u9fa5]/g, '_') || 'upload.jpg';
      const mime = String(f.type || '').toLowerCase();
      const isExplicitVideo = mime.startsWith('video/');
      const isImage = !isExplicitVideo && (mime.startsWith('image/') || allowedExtRe.test(safeName));
      if (!isImage) {
        return c.json({ ok: false, message: `不支持的文件类型：${safeName}（仅支持图片格式）` }, 400);
      }
      if (f.size > MAX_FILE_BYTES) {
        return c.json({ ok: false, message: `图片 ${safeName} 超过单张 20MB 上限` }, 400);
      }
      declaredTotalBytes += f.size;
      if (declaredTotalBytes > MAX_TOTAL_BYTES) {
        return c.json({ ok: false, message: '单次上传图片总大小不能超过 100MB，请分批上传' }, 400);
      }
      validatedMeta.push({
        file: f,
        safeName,
        mimeType: mime.startsWith('image/') ? mime : 'image/jpeg',
      });
    }

    const uploadFiles: CloudBrowserUploadFile[] = [];
    let actualTotalBytes = 0;
    for (const item of validatedMeta) {
      const buf = Buffer.from(await item.file.arrayBuffer());
      if (buf.length > MAX_FILE_BYTES) {
        return c.json({ ok: false, message: `图片 ${item.safeName} 超过单张 20MB 上限` }, 400);
      }
      actualTotalBytes += buf.length;
      if (actualTotalBytes > MAX_TOTAL_BYTES) {
        return c.json({ ok: false, message: '单次上传图片总大小不能超过 100MB，请分批上传' }, 400);
      }
      uploadFiles.push({
        name: item.safeName,
        mimeType: item.mimeType,
        buffer: buf,
      });
    }

    const res = await scheduler.uploadCloudBrowserFiles(uploadFiles);
    return c.json({ ...res, status: scheduler.getStatus() });
  });

  app.post('/api/cloud-browser/close', async (c) => {
    const state = await scheduler.closeCloudBrowser();
    return c.json({ ok: true, state });
  });

  // 6. 本地 ⇄ 云端无损合并同步接口（数据库全表 + 设置配置导出/合并 + 增量图片与报告文件传输）
  app.get('/api/sync/export', (c) => {
    return c.json({
      ok: true,
      dump: db.exportSyncDump(),
      files: listLocalSyncFiles(storageRoot),
      config: extractSyncableConfig(scheduler.getConfig()),
      configUpdatedAt: db.getMeta('config_updated_at'),
    });
  });

  app.post('/api/sync/merge', async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      dump?: SyncDatabaseDump;
      config?: Partial<SyncableAppConfig>;
      configUpdatedAt?: string | null;
      preferIncomingConfig?: boolean;
      refreshAnalytics?: boolean;
    } | null;
    if (!body?.dump || typeof body.dump !== 'object' || !body.dump.tables) {
      return c.json({ ok: false, error: '无效的同步数据包' }, 400);
    }
    const stats = db.mergeSyncDump(body.dump);
    if (body.config && typeof body.config === 'object') {
      const cfgMerge = mergeSyncableConfig({
        localConfig: scheduler.getConfig(),
        remoteConfig: body.config,
        localUpdatedAt: db.getMeta('config_updated_at'),
        remoteUpdatedAt: body.configUpdatedAt,
        preferIncoming: Boolean(body.preferIncomingConfig),
      });
      if (cfgMerge.changed) {
        applySyncedConfig(cfgMerge.merged);
        db.setMeta('config_updated_at', cfgMerge.effectiveUpdatedAt);
        stats.configSynced = true;
      }
    }
    const mergedDataChanged =
      stats.notesInserted +
        stats.notesUpdated +
        stats.commentsInserted +
        stats.commentsUpdated +
        stats.recordsAdded >
      0;
    if (body.refreshAnalytics && mergedDataChanged) {
      refreshAllReviewAnalyticsSnapshots(db, getActiveUserId());
    }
    return c.json({
      ok: true,
      stats,
      files: listLocalSyncFiles(storageRoot),
    });
  });

  app.get('/api/sync/file', (c) => {
    const relPath = c.req.query('path') || '';
    const buf = readLocalSyncFile(relPath, storageRoot);
    if (!buf) {
      return c.text('Not Found', 404);
    }
    return new Response(new Uint8Array(buf), {
      status: 200,
      headers: {
        'Content-Type': 'application/octet-stream',
        'Cache-Control': 'no-store',
      },
    });
  });

  app.post('/api/sync/file', async (c) => {
    const relPath = c.req.query('path') || '';
    const arrayBuf = await c.req.arrayBuffer();
    const res = writeLocalSyncFile(relPath, Buffer.from(arrayBuf), storageRoot);
    if (!res.ok) {
      return c.json({ ok: false, error: res.error || '文件写入失败' }, 400);
    }
    return c.json({ ok: true, size: res.size });
  });

  app.get('/api/actions/sync/status', (c) => {
    return c.json({ ok: true, state: syncState });
  });

  app.post('/api/actions/sync', async (c) => {
    if (syncState.running) {
      return c.json({ ok: false, message: '当前已有同步任务正在进行，请稍候', state: syncState });
    }
    const body = (await c.req.json().catch(() => ({}))) as {
      direction?: string;
      cloudSyncUrl?: string;
      cloudSyncPassword?: string;
    };
    const rawDir = String(body.direction || 'BOTH').toUpperCase();
    const direction: SyncDirection =
      rawDir === 'PUSH' || rawDir === 'PULL' ? rawDir : 'BOTH';

    const curCfg = scheduler.getConfig();
    const targetUrl = String(body.cloudSyncUrl ?? curCfg.cloudSyncUrl ?? '').trim();
    const targetPwd = String(body.cloudSyncPassword ?? curCfg.cloudSyncPassword ?? '').trim();

    if (!targetUrl) {
      return c.json({
        ok: false,
        message: '请先填写云端地址（例如 http://服务器IP:3000）',
      });
    }

    try {
      const parsedTarget = new URL(targetUrl);
      const targetPort = parsedTarget.port || (parsedTarget.protocol === 'https:' ? '443' : '80');
      const reqHost = String(c.req.header('host') || '').trim().toLowerCase();
      const targetHostWithPort = `${parsedTarget.hostname.toLowerCase()}:${targetPort}`;
      const targetHostNoDefaultPort = parsedTarget.host.toLowerCase();
      const isSelfLocal =
        (parsedTarget.hostname === 'localhost' || parsedTarget.hostname === '127.0.0.1') &&
        targetPort === String(curCfg.port || 3000);
      const isSelfReqHost =
        Boolean(reqHost) &&
        (reqHost === targetHostNoDefaultPort || reqHost === targetHostWithPort);
      if (isSelfLocal || isSelfReqHost) {
        return c.json({
          ok: false,
          message: '云端地址指向的是当前这台机器自身！请在本地电脑控制台中填写云服务器公网地址再点同步',
        });
      }
    } catch {
      return c.json({
        ok: false,
        message: '云端地址格式不正确，请以 http:// 或 https:// 开头',
      });
    }

    // 自动保存用户新填入的云端地址与密码（测试模式下跳过写 config.local.json）
    if (
      !options?.storageRoot &&
      (targetUrl !== curCfg.cloudSyncUrl || targetPwd !== curCfg.cloudSyncPassword)
    ) {
      const updated = saveConfig({
        cloudSyncUrl: targetUrl,
        cloudSyncPassword: targetPwd,
      });
      scheduler.reloadConfig(updated);
    }

    syncState = {
      running: true,
      direction,
      message: '正在准备合并同步...',
      updatedAt: nowIso(),
      lastResult: syncState.lastResult,
    };

    void (async () => {
      const result = await executeCloudSync(db, {
        remoteUrl: targetUrl,
        remotePassword: targetPwd,
        direction,
        localStorageRoot: storageRoot,
        localInstanceId: instanceId,
        localConfig: scheduler.getConfig(),
        applyLocalConfig: applySyncedConfig,
        onProgress: (msg) => {
          syncState = {
            ...syncState,
            running: true,
            message: msg,
            updatedAt: nowIso(),
          };
        },
      });
      syncState = {
        running: false,
        direction,
        message: result.message,
        updatedAt: nowIso(),
        lastResult: result,
      };
    })();

    return c.json({ ok: true, started: true, state: syncState });
  });

  app.post('/api/config', async (c) => {
    const partial = (await c.req.json()) as Record<string, unknown>;
    if (
      partial &&
      partial.burstExtraRecentNotes !== undefined &&
      partial.burstExtraRecentNotes !== null &&
      partial.burstExtraRecentNotes !== ''
    ) {
      const uid =
        extractUserIdFromProfileUrl(String(partial.targetProfileUrl || '')) || getActiveUserId();
      const activeCount = uid
        ? db.getAllNotes(uid).filter((n) => n.status !== 'DELETED').length
        : 0;
      const numVal = Math.max(0, Math.floor(Number(partial.burstExtraRecentNotes) || 0));
      partial.burstExtraRecentNotes = activeCount > 0 ? Math.min(numVal, activeCount) : numVal;
    }
    const updated = saveConfig(partial);
    db.setMeta('config_updated_at', nowIso());
    scheduler.reloadConfig(updated);
    return c.json({ ok: true, config: updated });
  });

  return app;
}
