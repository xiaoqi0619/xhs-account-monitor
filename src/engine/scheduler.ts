/**
 * @module engine/scheduler
 * 分层监控调度中心（MonitorScheduler）：
 * 统一编排常态主页检查、定期全量笔记检查、变动触发高频监控、夜间（00:00–07:00）每小时低频巡检、
 * 本地检测云端在线自动待机防双端风控，以及云端远程浏览器的到点锁权与检查结束后弹窗衔接。
 */
import { XhsCollector } from '../collector/xhs-collector.ts';
import { NotificationHub } from '../notify/index.ts';
import type {
  AppConfig,
  CloudBrowserInputAction,
  CloudBrowserUploadFile,
  CollectMode,
  DailyAnalyticsReport,
  RuntimeStatus,
  SchedulerMode,
  WebQrInputAction,
  WebQrLoginState,
} from '../shared/types.ts';
import {
  extractUserIdFromProfileUrl,
  extractXhsImageKey,
  getLocalDateKey,
  getWebAuthPassword,
  getYesterdayDateKey,
  isHeadlessServerEnv,
  isInNightModeWindow,
  loadConfig,
  normalizePublicBaseUrl,
  nowIso,
  resolveDashboardBaseUrl,
} from '../shared/utils.ts';
import type { MonitorDatabase } from '../storage/database.ts';
import { appendEventLogFile } from '../storage/file-store.ts';
import { executeCloudSync } from '../storage/sync.ts';
import { refreshAllReviewAnalyticsSnapshots } from './analytics.ts';
import { processCollectResult } from './diff-engine.ts';
import {
  collectNoteIdsNeedingMidnightRefresh,
  runMidnightReconcileAndDailySummary,
} from './reconciler.ts';

/**
 * 夜间模式（00:00–07:00）下是否静默不发监控消息推送：
 * 仅在夜间模式开启、当前处于 00:00–07:00 时段、且用户关闭了「夜间模式消息推送」时返回 true；
 * 静默期间依然照常监控、升级全量、触发高频并完整写入本地库。
 */
export function shouldSuppressMonitorPushInNightMode(
  config: Pick<AppConfig, 'nightModeEnabled' | 'nightModePushEnabled'>,
  now: Date = new Date()
): boolean {
  return (
    config.nightModeEnabled !== false &&
    config.nightModePushEnabled === false &&
    isInNightModeWindow(now)
  );
}

/** 分层监控调度器：维护运行状态机、倒计时看门狗、云端探活与浏览器锁协调 */
export class MonitorScheduler {
  private config: AppConfig;
  private db: MonitorDatabase;
  private collector: XhsCollector;
  private notifier: NotificationHub;

  private mode: SchedulerMode = 'IDLE';
  private previousModeBeforeRun: 'NORMAL' | 'NIGHT' | 'BURST' = 'NORMAL';
  private burstRemaining = 0;
  private isRunningNow = false;
  private progressText = '等待启动...';
  private progressTextBeforeQr: string | null = null;
  private lastRunAt: string | null = null;
  private lastSuccessAt: string | null = null;
  private nextRunAt: string | null = null;
  private nextRunKind: CollectMode | null = null;
  private nextFullScanAtMs: number | null = null;
  private nextRunDelayMs: number | null = null;
  private recentChangedNoteIds: string[] = [];
  private lastError: string | null = null;
  private totalRuns = 0;
  private lastChangesCount = 0;

  private patrolTimer: ReturnType<typeof setTimeout> | null = null;
  private countdownWatchdogTimer: ReturnType<typeof setInterval> | null = null;
  private midnightTickTimer: ReturnType<typeof setInterval> | null = null;
  private cloudProbeTimer: ReturnType<typeof setInterval> | null = null;
  private cloudProbePromise: Promise<boolean> | null = null;
  private cloudOnline = false;
  private cloudCheckedAt: string | null = null;
  private cloudRemoteMode: string | null = null;
  private cloudStandbyOverridden = false;
  /** 本地巡检前最近一次自动拉取云端数据库的时间戳（用于 5 分钟冷却与接管首次必拉） */
  private lastPrePatrolPullAtMs = 0;
  private localInstanceId: string | null = null;
  private activeCollectAbort: AbortController | null = null;
  private pauseRequestedDuringRun = false;
  private reconcilingLock = false;
  private pendingTargetSwitch = false;

  constructor(db: MonitorDatabase, initialConfig?: AppConfig) {
    this.db = db;
    this.config = initialConfig || loadConfig();
    this.collector = new XhsCollector(this.config);
    this.notifier = new NotificationHub(this.config);
  }

  private getTargetUid(): string | null {
    return (
      extractUserIdFromProfileUrl(this.config.targetProfileUrl) ||
      this.db.getLatestProfile()?.userId ||
      null
    );
  }

  private isNightModeActive(now: Date = new Date()): boolean {
    return this.config.nightModeEnabled !== false && isInNightModeWindow(now);
  }

  private getQuietBaseMode(now: Date = new Date()): 'NORMAL' | 'NIGHT' {
    return this.isNightModeActive(now) ? 'NIGHT' : 'NORMAL';
  }

  getConfig(): AppConfig {
    return this.config;
  }

  setLocalInstanceId(id: string): void {
    this.localInstanceId = id;
  }

  private getRemoteCloudSyncUrl(): string {
    if (isHeadlessServerEnv()) return '';
    const base = normalizePublicBaseUrl(this.config.cloudSyncUrl);
    if (!base) return '';
    try {
      const u = new URL(base);
      const port = u.port || (u.protocol === 'https:' ? '443' : '80');
      if (
        (u.hostname === 'localhost' || u.hostname === '127.0.0.1') &&
        port === String(this.config.port || 3000)
      ) {
        return '';
      }
      return base;
    } catch {
      return '';
    }
  }

  private clearPatrolTimerAndCountdown(): void {
    if (this.patrolTimer) {
      clearTimeout(this.patrolTimer);
      this.patrolTimer = null;
    }
    this.nextRunAt = null;
    this.nextRunKind = null;
    this.nextRunDelayMs = null;
    this.nextFullScanAtMs = null;
  }

  private enterCloudStandbyMode(): void {
    this.clearPatrolTimerAndCountdown();
    this.lastPrePatrolPullAtMs = 0;
    this.mode = 'PAUSED_CLOUD_ONLINE';
    this.progressText = '检测到云端服务器在线运行，本地已停止自动监控与倒计时';
  }

  /**
   * 本地桌面端在真正抓取小红书前，若已配置云端地址且云端近期运行过（含云端 PAUSED_AUTH 后本地接管、
   * 首次启动或人工手动检查），先极速只读拉取一次云端数据库快照，避免拿多天前的过期本地快照对比误报。
   * 网络不可达或鉴权失败时静默跳过，绝不阻塞本地正常巡检。
   */
  private async pullCloudStateBeforeLocalPatrol(signal: AbortSignal): Promise<void> {
    if (isHeadlessServerEnv() || signal.aborted || this.pauseRequestedDuringRun) return;
    const cloudUrl = this.getRemoteCloudSyncUrl();
    if (!cloudUrl) return;

    const nowMs = Date.now();
    const cooldownMs = 5 * 60_000;
    if (this.lastPrePatrolPullAtMs > 0 && nowMs - this.lastPrePatrolPullAtMs < cooldownMs) {
      return;
    }
    // 若云端上次探活完全不可达且本机近期已成功跑过巡检，跳过多余拉取避免离线延迟
    const recentLocalSuccess =
      this.lastSuccessAt !== null && nowMs - new Date(this.lastSuccessAt).getTime() < 30 * 60_000;
    if (!this.cloudOnline && this.cloudRemoteMode === null && recentLocalSuccess) {
      return;
    }

    try {
      this.progressText = '正在先拉取云端最新数据，防止旧快照误报...';
      const syncRes = await executeCloudSync(this.db, {
        remoteUrl: cloudUrl,
        remotePassword: this.config.cloudSyncPassword,
        direction: 'PULL',
        localInstanceId: this.localInstanceId || undefined,
        dbOnly: true,
      });
      if (syncRes.ok) {
        this.lastPrePatrolPullAtMs = Date.now();
      }
    } catch {
      // 云端拉取失败不影响本地正常巡检
    }
  }

  private startLocalAutomation(delayMs = 1500): void {
    if (!this.config.targetProfileUrl) {
      this.mode = 'IDLE';
      this.progressText = '尚未填写监控目标链接';
      this.clearPatrolTimerAndCountdown();
      return;
    }
    this.mode = this.getQuietBaseMode();
    this.progressText = '准备就绪，即将开始检查...';
    const targetUid = this.getTargetUid();
    const lastFull = targetUid ? this.db.getMeta(`last_full_audit_at:${targetUid}`) : null;
    if (lastFull) {
      const elapsed = Date.now() - new Date(lastFull).getTime();
      const targetFullGap = this.randomRangeMinutesMs(
        this.config.fullScanMinMinutes,
        this.config.fullScanMaxMinutes
      );
      this.nextFullScanAtMs =
        elapsed >= targetFullGap ? Date.now() + delayMs : new Date(lastFull).getTime() + targetFullGap;
    } else {
      this.nextFullScanAtMs = this.computeNextFullScanMs();
    }
    this.scheduleNext(delayMs);
  }

  /**
   * 探测已配置的云端服务器是否正在线运行：
   * - 仅在本地桌面端且已配置有效 cloudSyncUrl 时运行；
   * - 检测到云端在线（且非手动暂停态）时，立即停止本地一切自动化倒计时与全量检查，避免两端同时访问小红书触发风控。
   */
  async probeCloudServerStatus(opts?: { initialStartup?: boolean }): Promise<boolean> {
    const cloudUrl = this.getRemoteCloudSyncUrl();
    if (!cloudUrl) {
      const wasOnline = this.cloudOnline;
      this.cloudOnline = false;
      this.cloudRemoteMode = null;
      this.cloudCheckedAt = null;
      this.cloudStandbyOverridden = false;
      if (opts?.initialStartup) {
        this.startLocalAutomation(1500);
      } else if (wasOnline && this.mode === 'PAUSED_CLOUD_ONLINE' && !this.isRunningNow) {
        this.startLocalAutomation(2000);
      }
      return false;
    }

    if (this.cloudProbePromise) {
      return this.cloudProbePromise;
    }
    const task = (async () => {
      let online = false;
      let remoteMode: string | null = null;
      try {
        const res = await fetch(`${cloudUrl}/api/health`, {
          signal: AbortSignal.timeout(3500),
        });
        if (res.ok) {
          const json = (await res.json().catch(() => ({}))) as {
            ok?: boolean;
            status?: string;
            instanceId?: string;
            schedulerMode?: string;
          };
          const isSelf = Boolean(
            this.localInstanceId && json.instanceId && json.instanceId === this.localInstanceId
          );
          if (!isSelf && json.ok === true && json.status === 'up') {
            remoteMode = typeof json.schedulerMode === 'string' ? json.schedulerMode : null;
            // 云端处于手动暂停、风控/登录失效挂起或未设目标时均未在执行监控，本地应放行接管
            online =
              remoteMode !== 'PAUSED_MANUAL' &&
              remoteMode !== 'PAUSED_AUTH' &&
              remoteMode !== 'IDLE';
          }
        }
      } catch {
        online = false;
      }

      this.cloudOnline = online;
      this.cloudRemoteMode = remoteMode;
      this.cloudCheckedAt = nowIso();

      if (online) {
        if (!this.cloudStandbyOverridden && !this.isRunningNow && this.mode !== 'PAUSED_MANUAL') {
          this.enterCloudStandbyMode();
        }
      } else {
        this.cloudStandbyOverridden = false;
        if (opts?.initialStartup) {
          this.startLocalAutomation(1500);
        } else if (this.mode === 'PAUSED_CLOUD_ONLINE' && !this.isRunningNow) {
          this.startLocalAutomation(2000);
        }
      }
      return online;
    })().finally(() => {
      this.cloudProbePromise = null;
    });
    this.cloudProbePromise = task;
    return task;
  }

  reloadConfig(newConfig: AppConfig): void {
    const oldUrl = this.config.targetProfileUrl;
    const oldUid = extractUserIdFromProfileUrl(oldUrl);
    const newUid = extractUserIdFromProfileUrl(newConfig.targetProfileUrl);
    const targetSwitched = oldUrl !== newConfig.targetProfileUrl && oldUid !== newUid;
    const intervalChanged =
      this.config.lightCheckMinMinutes !== newConfig.lightCheckMinMinutes ||
      this.config.lightCheckMaxMinutes !== newConfig.lightCheckMaxMinutes ||
      this.config.fullScanMinMinutes !== newConfig.fullScanMinMinutes ||
      this.config.fullScanMaxMinutes !== newConfig.fullScanMaxMinutes ||
      this.config.burstMinMinutes !== newConfig.burstMinMinutes ||
      this.config.burstMaxMinutes !== newConfig.burstMaxMinutes ||
      this.config.nightModeEnabled !== newConfig.nightModeEnabled;
    const oldCloudUrl = this.config.cloudSyncUrl;
    this.config = newConfig;
    this.collector.updateConfig(newConfig);
    this.notifier = new NotificationHub(newConfig);

    if (oldCloudUrl !== newConfig.cloudSyncUrl) {
      this.cloudStandbyOverridden = false;
      void this.probeCloudServerStatus();
    }

    if (!this.config.targetProfileUrl) {
      this.clearPatrolTimerAndCountdown();
      this.mode = 'IDLE';
      this.burstRemaining = 0;
      this.recentChangedNoteIds = [];
      this.nextFullScanAtMs = null;
      this.progressText = '尚未填写监控目标链接';
      return;
    }

    if (this.mode === 'PAUSED_CLOUD_ONLINE' || (this.cloudOnline && !this.cloudStandbyOverridden)) {
      if (targetSwitched) {
        this.burstRemaining = 0;
        this.recentChangedNoteIds = [];
        this.nextFullScanAtMs = null;
        this.lastError = null;
        this.lastChangesCount = 0;
      }
      if (!this.isRunningNow) {
        this.enterCloudStandbyMode();
      }
      return;
    }

    if (this.mode === 'IDLE') {
      this.start();
    } else if (targetSwitched) {
      // 切换监控目标账号：彻底清空上一个账号的调度高频状态与变更缓存，互不影响
      this.previousModeBeforeRun = this.getQuietBaseMode();
      this.burstRemaining = 0;
      this.recentChangedNoteIds = [];
      this.nextFullScanAtMs = null;
      this.lastError = null;
      this.lastChangesCount = 0;
      if (this.isRunningNow) {
        this.pendingTargetSwitch = true;
        this.progressText = '已切换目标账号，等待当前检查结束后立即开始新账号监控...';
      } else {
        this.mode = this.getQuietBaseMode();
        this.progressText = '已切换目标账号，即将开始采集...';
        this.scheduleNext(1500);
      }
    } else if (
      intervalChanged &&
      !this.isRunningNow &&
      (this.mode === 'NORMAL' || this.mode === 'NIGHT' || this.mode === 'BURST')
    ) {
      if (this.mode !== 'BURST') {
        this.mode = this.getQuietBaseMode();
      }
      this.nextFullScanAtMs = this.computeNextFullScanMs();
      this.scheduleNext();
    }
  }

  private randomRangeMinutesMs(minMinutes: number, maxMinutes: number): number {
    const lo = Math.max(1, Math.min(minMinutes, maxMinutes));
    const hi = Math.max(lo, maxMinutes);
    const minMs = Math.round(lo * 60_000);
    const maxMs = Math.round(hi * 60_000);
    const baseMs =
      maxMs > minMs ? minMs + Math.floor(Math.random() * (maxMs - minMs + 1)) : minMs;
    const jitterMs =
      Math.floor(Math.random() * Math.max(0, this.config.randomJitterSeconds)) * 1000;
    return baseMs + jitterMs;
  }

  private computeNextFullScanMs(): number {
    return (
      Date.now() +
      this.randomRangeMinutesMs(this.config.fullScanMinMinutes, this.config.fullScanMaxMinutes)
    );
  }

  start(): void {
    if (!this.midnightTickTimer) {
      // 每 20 秒检查一次是否到达每日自动汇总时间
      this.midnightTickTimer = setInterval(() => {
        void this.checkMidnightSummaryWindow();
      }, 20_000);
    }
    if (!this.countdownWatchdogTimer) {
      // 每 1 秒校准倒计时，防止电脑休眠/唤醒造成 setTimeout 偏移，确保时间一到立刻启动
      this.countdownWatchdogTimer = setInterval(() => {
        if (
          !this.isRunningNow &&
          this.nextRunAt &&
          (this.mode === 'NORMAL' || this.mode === 'NIGHT' || this.mode === 'BURST') &&
          Date.now() >= new Date(this.nextRunAt).getTime()
        ) {
          void this.runOnce(this.nextRunKind || undefined);
        }
      }, 1000);
    }

    if (!this.cloudProbeTimer && !isHeadlessServerEnv()) {
      // 每 30 秒后台复核一次云端在线状态：云端上线立即切本地待机，云端离线自动无缝兜底
      this.cloudProbeTimer = setInterval(() => {
        if (this.getRemoteCloudSyncUrl()) {
          void this.probeCloudServerStatus();
        }
      }, 30_000);
    }

    if (!this.config.targetProfileUrl) {
      this.mode = 'IDLE';
      this.progressText = '尚未填写监控目标链接';
      this.clearPatrolTimerAndCountdown();
      if (this.getRemoteCloudSyncUrl()) {
        void this.probeCloudServerStatus();
      }
      return;
    }

    // 本地桌面端且配置了云端地址：先探活云端服务器，在线则绝不启动首次/全量检查与一切自动倒计时
    if (this.getRemoteCloudSyncUrl()) {
      this.clearPatrolTimerAndCountdown();
      this.mode = 'PAUSED_CLOUD_ONLINE';
      this.progressText = '正在检测云端服务器运行状态...';
      void this.probeCloudServerStatus({ initialStartup: true });
      return;
    }

    this.startLocalAutomation(1500);
  }

  stop(): void {
    if (this.patrolTimer) {
      clearTimeout(this.patrolTimer);
      this.patrolTimer = null;
    }
    if (this.countdownWatchdogTimer) {
      clearInterval(this.countdownWatchdogTimer);
      this.countdownWatchdogTimer = null;
    }
    if (this.midnightTickTimer) {
      clearInterval(this.midnightTickTimer);
      this.midnightTickTimer = null;
    }
    if (this.cloudProbeTimer) {
      clearInterval(this.cloudProbeTimer);
      this.cloudProbeTimer = null;
    }
    if (this.activeCollectAbort) {
      this.activeCollectAbort.abort();
      this.activeCollectAbort = null;
    }
    this.collector.cancelWebQrLogin();
    void this.collector.closeCloudBrowser();
    this.nextRunAt = null;
    this.nextRunKind = null;
    this.nextRunDelayMs = null;
    this.nextFullScanAtMs = null;
  }

  pauseManual(): void {
    this.clearPatrolTimerAndCountdown();
    this.cloudStandbyOverridden = false;
    this.pauseRequestedDuringRun = this.isRunningNow;
    if (this.activeCollectAbort) {
      this.activeCollectAbort.abort();
    }
    if (this.cloudOnline) {
      this.mode = 'PAUSED_CLOUD_ONLINE';
      this.progressText = this.isRunningNow
        ? '正在停止当前检查，即将恢复云端在线待机...'
        : '检测到云端服务器在线运行，本地已停止自动监控与倒计时';
    } else {
      this.mode = 'PAUSED_MANUAL';
      this.progressText = this.isRunningNow ? '正在停止当前检查...' : '已暂停定时监控';
    }
  }

  /** 页面关闭或重新打开时重置「恢复本地」红框覆盖态，立即停掉本地任务并回到云端绿框待机 */
  resetCloudStandbyOverride(): void {
    if (!this.cloudOnline && !this.cloudStandbyOverridden) return;
    this.cloudStandbyOverridden = false;
    this.clearPatrolTimerAndCountdown();
    if (this.isRunningNow) {
      this.pauseRequestedDuringRun = true;
      this.activeCollectAbort?.abort();
    }
    if (this.cloudOnline) {
      this.enterCloudStandbyMode();
    }
  }

  resume(opts?: { overrideCloudStandby?: boolean }): void {
    if (!this.config.targetProfileUrl) {
      this.mode = 'IDLE';
      return;
    }
    if (this.cloudOnline && !opts?.overrideCloudStandby) {
      this.enterCloudStandbyMode();
      return;
    }
    if (opts?.overrideCloudStandby && this.cloudOnline) {
      this.cloudStandbyOverridden = true;
    }
    this.mode = this.burstRemaining > 0 ? 'BURST' : this.getQuietBaseMode();
    this.lastError = null;
    this.progressText = '已恢复监控，即将开始检查...';
    this.scheduleNext(1000);
  }

  getStatus(): RuntimeStatus {
    const targetUid = this.getTargetUid();
    const isBaselineDone = this.db.isBaselineCompletedForUser(targetUid);
    return {
      mode: this.mode,
      previousModeBeforeRun: this.previousModeBeforeRun,
      burstRemaining: this.burstRemaining,
      isRunningNow: this.isRunningNow,
      progressText: this.progressText,
      isBaselineDone,
      baselineCompletedAt: this.db.getBaselineCompletedAt(targetUid),
      lastRunAt: this.lastRunAt,
      lastSuccessAt: this.lastSuccessAt,
      nextRunAt: this.nextRunAt,
      nextRunKind: this.nextRunKind,
      nextFullScanAt: this.nextFullScanAtMs ? new Date(this.nextFullScanAtMs).toISOString() : null,
      nextRunDelayMs: this.nextRunDelayMs,
      serverNow: nowIso(),
      lastError: this.lastError,
      totalRuns: this.totalRuns,
      lastChangesCount: this.lastChangesCount,
      isHeadlessServer: isHeadlessServerEnv(),
      authEnabled: Boolean(getWebAuthPassword()),
      cloudOnline: this.cloudOnline,
      cloudCheckedAt: this.cloudCheckedAt,
      cloudRemoteMode: this.cloudRemoteMode,
      cloudStandbyOverridden: this.cloudStandbyOverridden,
    };
  }

  async openInteractiveLogin(): Promise<{ ok: boolean; message: string }> {
    if (isHeadlessServerEnv()) {
      return this.startWebQrLogin();
    }
    const wasPausedAuth = this.mode === 'PAUSED_AUTH';
    const res = await this.collector.openLoginSession(5, (msg) => {
      this.progressText = msg;
    });
    if (res.ok && wasPausedAuth && this.config.targetProfileUrl) {
      this.resume();
    }
    return res;
  }

  async startWebQrLogin(): Promise<{ ok: boolean; message: string }> {
    const wasPausedAuth = this.mode === 'PAUSED_AUTH';
    if (this.progressTextBeforeQr === null && !this.progressText.includes('登录二维码')) {
      this.progressTextBeforeQr = this.progressText;
    }
    const res = await this.collector.startWebQrLogin(
      5,
      (msg) => {
        if (!this.isRunningNow) {
          this.progressText = msg;
        }
      },
      () => {
        if (wasPausedAuth && this.config.targetProfileUrl) {
          this.resume();
        }
      },
      (status, message) => {
        const prev = this.progressTextBeforeQr;
        this.progressTextBeforeQr = null;
        if (this.isRunningNow) return;
        if (status === 'LOGGED_IN') {
          this.progressText = message;
        } else if (prev && !prev.includes('登录二维码')) {
          this.progressText = prev;
        } else {
          this.progressText = this.config.targetProfileUrl
            ? '监控运行中，等待下次检查'
            : '尚未填写监控目标链接';
        }
      },
      wasPausedAuth
    );
    if (!res.ok) {
      this.progressTextBeforeQr = null;
    }
    return res;
  }

  getWebQrLoginState(): WebQrLoginState {
    return this.collector.getWebQrLoginState();
  }

  async setWebQrInteractiveMode(enabled: boolean): Promise<WebQrLoginState> {
    return this.collector.setWebQrInteractiveMode(enabled);
  }

  async dispatchWebQrInput(action: WebQrInputAction) {
    return this.collector.dispatchWebQrInput(action);
  }

  /** 强制取消网页扫码会话并等待浏览器彻底退出释锁 */
  async cancelWebQrLogin(): Promise<void> {
    await this.collector.cancelWebQrLoginAndWait();
    if (!this.isRunningNow && this.progressText.includes('登录二维码')) {
      const prev = this.progressTextBeforeQr;
      this.progressTextBeforeQr = null;
      this.progressText =
        prev && !prev.includes('登录二维码')
          ? prev
          : this.config.targetProfileUrl
          ? '监控运行中，等待下次检查'
          : '尚未填写监控目标链接';
    }
  }

  async exportSessionCookies() {
    return this.collector.exportSessionCookies();
  }

  async importSessionCookies(rawInput: string) {
    const wasPausedAuth = this.mode === 'PAUSED_AUTH';
    const res = await this.collector.importSessionCookies(rawInput);
    if (res.ok && res.loggedIn && wasPausedAuth && this.config.targetProfileUrl) {
      this.resume();
    }
    return res;
  }

  private isPatrolDueForLock(): boolean {
    if (this.isRunningNow) return true;
    if (
      this.nextRunAt &&
      (this.mode === 'NORMAL' || this.mode === 'NIGHT' || this.mode === 'BURST') &&
      Date.now() >= new Date(this.nextRunAt).getTime()
    ) {
      return true;
    }
    return false;
  }

  async openCloudBrowser(initialUrl?: string, target?: string) {
    const resolvedUrl =
      target === 'home'
        ? 'https://www.xiaohongshu.com/explore'
        : target === 'monitored'
        ? this.config.targetProfileUrl || 'https://www.xiaohongshu.com/explore'
        : initialUrl;
    return this.collector.openCloudBrowser(resolvedUrl, {
      isPatrolRunning: this.isRunningNow || this.isPatrolDueForLock(),
    });
  }

  async getCloudBrowserStatus() {
    const state = await this.collector.getCloudBrowserState({
      isPatrolRunning: this.isRunningNow,
      patrolProgressText: this.progressText,
      lockForDuePatrol: this.isPatrolDueForLock(),
    });
    return {
      state,
      status: this.getStatus(),
    };
  }

  getLatestCloudBrowserFrameBuffer(): Buffer | null {
    return this.collector.getLatestCloudBrowserFrameBuffer();
  }

  async dispatchCloudBrowserInput(action: CloudBrowserInputAction) {
    if (this.isPatrolDueForLock()) {
      const state = await this.collector.getCloudBrowserState({
        isPatrolRunning: this.isRunningNow,
        patrolProgressText: this.progressText,
        lockForDuePatrol: true,
      });
      return {
        ok: false,
        lockedForPatrol: true,
        message: '定时监控已开始检查，暂不可操作，检查结束后将弹窗提示',
        state,
      };
    }
    return this.collector.dispatchCloudBrowserInput(action);
  }

  async uploadCloudBrowserFiles(files: CloudBrowserUploadFile[]) {
    if (this.isPatrolDueForLock()) {
      const state = await this.collector.getCloudBrowserState({
        isPatrolRunning: this.isRunningNow,
        patrolProgressText: this.progressText,
        lockForDuePatrol: true,
      });
      return {
        ok: false,
        lockedForPatrol: true,
        message: '定时监控正在检查中，请待本轮结束后再上传',
        state,
      };
    }
    return this.collector.uploadCloudBrowserFiles(files);
  }

  async closeCloudBrowser() {
    return this.collector.closeCloudBrowser();
  }

  async sendTestNotification(): Promise<{ ok: boolean; errors: string[] }> {
    const baseUrl = resolveDashboardBaseUrl(this.config);
    return this.notifier.sendBarkPayload({
      title: '【小红书监控系统】Bark 推送连通成功',
      body: `当前时间：${new Date().toLocaleString('zh-CN')}，删帖对比与每日汇总通知已就绪！`,
      level: 'timeSensitive',
      url: `${baseUrl}/`,
    });
  }

  async sendTestQqMail(): Promise<{ ok: boolean; errors: string[] }> {
    const baseUrl = resolveDashboardBaseUrl(this.config);
    return this.notifier.sendQqMailPayload({
      title: '【小红书监控系统】QQ 邮箱推送连通成功',
      body: `当前时间：${new Date().toLocaleString('zh-CN')}，后续监控变动、删帖对比与每日汇总将同步发送到你的 QQ 邮箱！`,
      level: 'timeSensitive',
      url: `${baseUrl}/`,
    });
  }

  private scheduleNext(overrideMs?: number): void {
    if (this.patrolTimer) {
      clearTimeout(this.patrolTimer);
      this.patrolTimer = null;
    }
    if (
      this.mode === 'PAUSED_MANUAL' ||
      this.mode === 'PAUSED_AUTH' ||
      this.mode === 'PAUSED_CLOUD_ONLINE' ||
      this.mode === 'IDLE'
    ) {
      this.nextRunAt = null;
      this.nextRunKind = null;
      this.nextRunDelayMs = null;
      return;
    }

    const targetUid =
      extractUserIdFromProfileUrl(this.config.targetProfileUrl) ||
      this.db.getLatestProfile()?.userId ||
      null;
    const needBaseline = !this.db.isBaselineCompletedForUser(targetUid);

    let delayMs: number;
    let kind: CollectMode;

    if (overrideMs !== undefined) {
      delayMs = overrideMs;
      if (needBaseline) {
        kind = 'BASELINE';
      } else if (this.mode === 'BURST') {
        kind = 'BURST_CHECK';
      } else {
        this.mode = this.getQuietBaseMode();
        kind = this.mode === 'NIGHT' ? 'NIGHT_PROFILE' : 'PROFILE_LIGHT';
      }
    } else if (needBaseline) {
      delayMs = 1500;
      kind = 'BASELINE';
    } else if (this.mode === 'BURST') {
      delayMs = this.randomRangeMinutesMs(this.config.burstMinMinutes, this.config.burstMaxMinutes);
      kind = 'BURST_CHECK';
    } else {
      const now = new Date();
      const nowMs = now.getTime();
      this.mode = this.getQuietBaseMode(now);

      if (this.mode === 'NIGHT') {
        // 夜间模式（00:00–07:00）：每小时只检查主页数据；若跨过早 07:00 则在 07:01–07:04 平滑恢复白天监控
        const jitterMs =
          Math.floor(Math.random() * Math.max(0, this.config.randomJitterSeconds)) * 1000;
        const oneHourDelayMs = 60 * 60_000 + jitterMs;
        const sevenAm = new Date(now);
        sevenAm.setHours(7, 0, 0, 0);
        const sevenAmMs = sevenAm.getTime();
        if (sevenAmMs > nowMs && nowMs + oneHourDelayMs >= sevenAmMs) {
          const wakeJitterMs = (60 + Math.floor(Math.random() * 180)) * 1000;
          delayMs = Math.max(2000, sevenAmMs - nowMs + wakeJitterMs);
          kind = 'PROFILE_LIGHT';
        } else {
          delayMs = oneHourDelayMs;
          kind = 'NIGHT_PROFILE';
        }
      } else {
        if (!this.nextFullScanAtMs) {
          this.nextFullScanAtMs = this.computeNextFullScanMs();
        }
        const lightDelayMs = this.randomRangeMinutesMs(
          this.config.lightCheckMinMinutes,
          this.config.lightCheckMaxMinutes
        );
        const lightTargetMs = nowMs + lightDelayMs;
        // 若下一次计划时间已进入 00:00–07:00 夜间时段，自动转为夜间主页监控，不再安排白天全量扫
        if (this.isNightModeActive(new Date(lightTargetMs))) {
          delayMs = lightDelayMs;
          kind = 'NIGHT_PROFILE';
        } else if (this.nextFullScanAtMs <= lightTargetMs + 120_000) {
          // 若距离下一次全量检查已到点或不足 2 分钟，直接安排全量全部笔记检查，避免连跑两轮
          delayMs = Math.max(2000, this.nextFullScanAtMs - nowMs);
          kind = this.isNightModeActive(new Date(nowMs + delayMs)) ? 'NIGHT_PROFILE' : 'FULL_SCAN';
        } else {
          delayMs = lightDelayMs;
          kind = 'PROFILE_LIGHT';
        }
      }
    }

    this.nextRunKind = kind;
    this.nextRunDelayMs = delayMs;
    this.nextRunAt = new Date(Date.now() + delayMs).toISOString();
    this.patrolTimer = setTimeout(() => {
      void this.runOnce(kind);
    }, delayMs);
  }

  /**
   * 执行单轮巡视（自动判定是否属于首次运行全量存档 BASELINE / 定期全量对账 FULL_AUDIT / 常规巡视 PATROL）
   */
  async runOnce(
    forceMode?: CollectMode,
    priorityNoteIds?: string[],
    opts?: { isManual?: boolean }
  ): Promise<{
    ok: boolean;
    message: string;
  }> {
    if (this.isRunningNow) {
      return { ok: false, message: '正在检查中，请稍候' };
    }
    if (!this.config.targetProfileUrl) {
      return { ok: false, message: '请先在设置中填写目标小红书主页链接' };
    }
    if (!opts?.isManual && this.mode === 'PAUSED_MANUAL') {
      this.clearPatrolTimerAndCountdown();
      return { ok: false, message: '当前处于手动暂停状态，已跳过自动检查' };
    }
    if (
      !opts?.isManual &&
      (this.mode === 'PAUSED_CLOUD_ONLINE' || (this.cloudOnline && !this.cloudStandbyOverridden))
    ) {
      this.enterCloudStandbyMode();
      return { ok: false, message: '云端服务器正在运行，已跳过本地自动检查' };
    }

    const startedFromCloudStandby =
      this.mode === 'PAUSED_CLOUD_ONLINE' || (this.cloudOnline && !this.cloudStandbyOverridden);

    if (this.patrolTimer) {
      clearTimeout(this.patrolTimer);
      this.patrolTimer = null;
    }

    const startedAt = nowIso();
    this.isRunningNow = true;
    this.pauseRequestedDuringRun = false;
    const collectAbort = new AbortController();
    this.activeCollectAbort = collectAbort;
    this.lastRunAt = startedAt;
    this.nextRunAt = null;
    this.nextRunKind = null;
    this.nextRunDelayMs = null;
    if (this.mode === 'BURST' || this.mode === 'NORMAL' || this.mode === 'NIGHT') {
      this.previousModeBeforeRun = this.mode;
    }
    this.mode = 'RUNNING';

    try {
      // 若用户当前正开着云端交互浏览器，先平滑交还浏览器锁并切为观看检查态，避免与检查任务抢锁
      await this.collector.yieldCloudBrowserForPatrol();
      // 本地桌面端接管云端（如云端掉线 PAUSED_AUTH）或手动巡检前，先自动拉取云端最新库防止拿旧快照误报
      await this.pullCloudStateBeforeLocalPatrol(collectAbort.signal);
      if (collectAbort.signal.aborted || this.pauseRequestedDuringRun) {
        this.clearPatrolTimerAndCountdown();
        if (this.cloudOnline && !this.cloudStandbyOverridden) {
          this.enterCloudStandbyMode();
          return { ok: false, message: '已手动停止检查，恢复云端在线待机' };
        }
        this.mode = 'PAUSED_MANUAL';
        this.progressText = '已手动停止检查并暂停监控';
        return { ok: false, message: this.progressText };
      }

      const targetUid =
        extractUserIdFromProfileUrl(this.config.targetProfileUrl) ||
        this.db.getLatestProfile()?.userId ||
        null;
      const isFirstRun = !this.db.isBaselineCompletedForUser(targetUid);

      const collectMode: CollectMode =
        forceMode ||
        (isFirstRun
          ? 'BASELINE'
          : this.previousModeBeforeRun === 'BURST'
          ? 'BURST_CHECK'
          : this.isNightModeActive()
          ? 'NIGHT_PROFILE'
          : 'PROFILE_LIGHT');

      const storedActiveNotes = targetUid
        ? this.db.getAllNotes(targetUid).filter((n) => n.status !== 'DELETED')
        : [];
      const knownNotes = storedActiveNotes.map((n) => n.noteId);
      const knownNoteSnapshots: Record<string, { title: string; likedNum: number }> = {};
      for (const n of storedActiveNotes) {
        knownNoteSnapshots[n.noteId] = { title: n.title, likedNum: n.likedNum };
      }

      const suspectedIds = storedActiveNotes
        .filter((n) => n.status === 'SUSPECTED_DELETED')
        .map((n) => n.noteId);

      // 若本地已有笔记缺失详情元信息（如之前仅抓到主页卡片），自动优先补抓详情与评论
      const incompleteDetailIds = storedActiveNotes
        .filter((n) => !n.verifiedTimeText && !n.firstRenderedTimeText && n.publishedAt === null)
        .map((n) => n.noteId);

      const latestProf = targetUid ? this.db.getLatestProfile(targetUid) : null;
      const latestAvatar = targetUid ? this.db.getLatestAvatarRecord(targetUid) : null;
      const knownProfileSummary = latestProf
        ? {
            nickname: latestProf.nickname,
            gender: latestProf.gender,
            desc: latestProf.desc,
            avatarKey: latestAvatar?.avatarKey || extractXhsImageKey(latestProf.avatar),
            ipLocation: latestProf.ipLocation,
            followsNum: latestProf.followsNum,
            fansNum: latestProf.fansNum,
            interactionNum: latestProf.interactionNum,
          }
        : null;

      const mergedPriorityIds = Array.from(
        new Set([
          ...(priorityNoteIds || []),
          ...suspectedIds,
          ...incompleteDetailIds,
          ...(collectMode === 'BURST_CHECK' ? this.recentChangedNoteIds : []),
        ])
      );

      this.progressText =
        collectMode === 'BASELINE'
          ? '首次备份：正在保存全部笔记、图片与评论...'
          : collectMode === 'FULL_SCAN'
          ? '正在检查全部笔记详情与评论...'
          : collectMode === 'BURST_CHECK'
          ? '高频监控：正在检查主页、变动帖与最新笔记...'
          : collectMode === 'NIGHT_PROFILE'
          ? '夜间模式：正在检查主页数据...'
          : collectMode === 'MIDNIGHT_RECONCILE'
          ? '正在核对昨天发布内容的精确时间...'
          : '正在检查主页动态...';

      const collectRes = await this.collector.collect({
        mode: collectMode,
        knownActiveNoteIds: knownNotes,
        knownNoteSnapshots,
        knownProfileInteractionNum: latestProf ? latestProf.interactionNum : null,
        knownProfileSummary,
        priorityInspectNoteIds: mergedPriorityIds,
        burstExtraRecentNotesCount: this.config.burstExtraRecentNotes,
        knownUserRedIds: this.db.getAllCachedUserRedIds(),
        signal: collectAbort.signal,
        onProgress: (msg) => {
          if (!collectAbort.signal.aborted && !this.pauseRequestedDuringRun) {
            this.progressText = msg;
          }
        },
      });

      if (
        collectRes.status === 'ABORTED' ||
        collectAbort.signal.aborted ||
        this.pauseRequestedDuringRun
      ) {
        this.clearPatrolTimerAndCountdown();
        if (this.cloudOnline && !this.cloudStandbyOverridden) {
          this.enterCloudStandbyMode();
          return { ok: false, message: '已手动停止检查，恢复云端在线待机' };
        }
        this.mode = 'PAUSED_MANUAL';
        this.progressText = '已手动停止检查并暂停监控';
        return { ok: false, message: this.progressText };
      }

      if (collectRes.status === 'NEEDS_AUTH_OR_VERIFY') {
        this.clearPatrolTimerAndCountdown();
        this.mode = 'PAUSED_AUTH';
        this.lastError = collectRes.reason || '需要扫码登录或完成人工安全验证';
        this.progressText = `已暂停（需重新登录）：${this.lastError}`;

        this.db.recordPatrolRun({
          userId: targetUid || '',
          runType: collectMode,
          status: 'NEEDS_AUTH',
          notesScanned: 0,
          commentsScanned: 0,
          eventsCount: 1,
          errorMsg: this.lastError,
          startedAt,
        });

        const alertEv = this.db.insertEvent({
          userId: targetUid || '',
          eventType: 'SYSTEM_ALERT',
          title: '【需重新登录】小红书监控已自动暂停',
          body: this.lastError,
          level: 'critical',
          shouldPush: true,
          triggersBurst: false,
          isActivity: false,
          createdAt: nowIso(),
        });
        appendEventLogFile(getLocalDateKey(), alertEv as unknown as Record<string, unknown>);
        if (!shouldSuppressMonitorPushInNightMode(this.config)) {
          await this.notifier.notifyEvents([alertEv], this.db);
        }
        return { ok: false, message: this.lastError };
      }

      if (collectRes.status !== 'OK') {
        this.lastError = collectRes.reason || '采集异常';
        this.db.recordPatrolRun({
          userId: targetUid || '',
          runType: collectMode,
          status: 'ERROR',
          notesScanned: 0,
          commentsScanned: 0,
          eventsCount: 0,
          errorMsg: this.lastError,
          startedAt,
        });
        if (startedFromCloudStandby || (this.cloudOnline && !this.cloudStandbyOverridden)) {
          this.clearPatrolTimerAndCountdown();
          this.mode = 'PAUSED_CLOUD_ONLINE';
          this.progressText = `手动检查异常（云端在线，本地继续待机）：${this.lastError}`;
          return { ok: false, message: this.lastError };
        }
        this.mode = this.previousModeBeforeRun;
        this.progressText = `本轮检查出错，下轮将自动重试：${this.lastError}`;
        const retryDelayMs =
          collectMode === 'BASELINE'
            ? this.lastError.includes('占用')
              ? 15_000
              : 60_000
            : undefined;
        this.scheduleNext(retryDelayMs);
        return { ok: false, message: this.lastError };
      }

      // 执行全量存档或删改/评论对比
      this.progressText = '正在保存照片并对比本地历史存档数据...';
      const summary = await processCollectResult(collectRes, this.db, this.config);
      const resolvedUid = collectRes.profile?.userId || targetUid || '';

      if (collectMode === 'BASELINE' || collectMode === 'FULL_SCAN' || collectRes.escalatedToFull) {
        if (resolvedUid) {
          this.db.setMeta(`last_full_audit_at:${resolvedUid}`, nowIso());
        }
        this.nextFullScanAtMs = this.computeNextFullScanMs();
      }

      if (!shouldSuppressMonitorPushInNightMode(this.config)) {
        await this.notifier.notifyEvents(summary.events, this.db);
      }

      this.totalRuns++;
      this.lastSuccessAt = nowIso();
      this.lastError = null;
      this.lastChangesCount = summary.events.length;

      this.db.recordPatrolRun({
        userId: resolvedUid,
        runType: collectMode,
        status: 'OK',
        notesScanned: summary.notesProcessed,
        commentsScanned: summary.commentsProcessed,
        eventsCount: summary.events.length,
        startedAt,
      });

      // 每次检查主页或笔记完成后，立即同步更新当日「每日汇总」与「复盘分析」本地存档
      runMidnightReconcileAndDailySummary(this.db, this.config, getLocalDateKey(), {
        isNextDayVerified: false,
      });
      refreshAllReviewAnalyticsSnapshots(this.db, resolvedUid);

      // 分层调度：发现有效变动（或夜间主页数据变动并已升级全量检查）切入高频追踪，连续 N 轮无新动静恢复常态/夜间模式
      const burstEvents = summary.events.filter((e) => e.triggersBurst);
      const nightDataChanged =
        collectMode === 'NIGHT_PROFILE' &&
        (Boolean(collectRes.escalatedToFull) || summary.events.some((e) => e.isActivity));
      if (burstEvents.length > 0 || nightDataChanged) {
        const hitNoteIds = (burstEvents.length > 0 ? burstEvents : summary.events)
          .map((e) => e.noteId)
          .filter(
            (id): id is string =>
              typeof id === 'string' &&
              id.length > 0 &&
              !id.startsWith('ip_') &&
              !id.startsWith('avatar_') &&
              !id.startsWith('profile_')
          );
        this.recentChangedNoteIds = Array.from(
          new Set([...hitNoteIds, ...this.recentChangedNoteIds])
        ).slice(0, 12);
        this.mode = 'BURST';
        this.burstRemaining = this.config.burstQuietChecksToRecover;
      } else if (this.previousModeBeforeRun === 'BURST') {
        this.burstRemaining = Math.max(0, this.burstRemaining - 1);
        if (this.burstRemaining > 0) {
          this.mode = 'BURST';
        } else {
          this.mode = this.getQuietBaseMode();
          this.recentChangedNoteIds = [];
          if (this.mode === 'NORMAL' && (!this.nextFullScanAtMs || this.nextFullScanAtMs < Date.now())) {
            this.nextFullScanAtMs = this.computeNextFullScanMs();
          }
        }
      } else {
        this.mode = this.getQuietBaseMode();
      }

      const modeDesc =
        collectMode === 'FULL_SCAN'
          ? '全部笔记检查'
          : collectMode === 'BURST_CHECK'
          ? `高频监控（剩余 ${this.burstRemaining} 轮）`
          : collectMode === 'NIGHT_PROFILE'
          ? collectRes.escalatedToFull
            ? '夜间变动全量检查'
            : '夜间主页监控'
          : '主页检查';
      this.progressText = summary.isBaselineRun
        ? `首次备份完成：共保存 ${summary.notesProcessed} 篇笔记、${summary.commentsProcessed} 条评论`
        : `${modeDesc}完成（发现 ${summary.events.length} 项变动）`;

      if (this.pauseRequestedDuringRun || (this.mode as SchedulerMode) === 'PAUSED_MANUAL') {
        this.clearPatrolTimerAndCountdown();
        if (this.cloudOnline && !this.cloudStandbyOverridden) {
          this.enterCloudStandbyMode();
          return { ok: true, message: '已停止后续监控，恢复云端在线待机' };
        }
        this.mode = 'PAUSED_MANUAL';
        this.progressText = '已暂停定时监控';
        return { ok: true, message: this.progressText };
      }

      if (startedFromCloudStandby || (this.cloudOnline && !this.cloudStandbyOverridden)) {
        this.clearPatrolTimerAndCountdown();
        this.mode = 'PAUSED_CLOUD_ONLINE';
        this.progressText = summary.isBaselineRun
          ? `首次备份完成（共 ${summary.notesProcessed} 篇笔记）· 云端在线，本地继续保持待机`
          : `${modeDesc}完成（发现 ${summary.events.length} 项变动）· 云端在线，本地继续保持待机`;
        return { ok: true, message: this.progressText };
      }

      this.scheduleNext();
      return { ok: true, message: this.progressText };
    } catch (err) {
      if (
        collectAbort.signal.aborted ||
        this.pauseRequestedDuringRun ||
        (this.mode as SchedulerMode) === 'PAUSED_MANUAL'
      ) {
        this.clearPatrolTimerAndCountdown();
        if (this.cloudOnline && !this.cloudStandbyOverridden) {
          this.enterCloudStandbyMode();
          return { ok: false, message: '已手动停止检查，恢复云端在线待机' };
        }
        this.mode = 'PAUSED_MANUAL';
        this.progressText = '已手动停止检查并暂停监控';
        return { ok: false, message: this.progressText };
      }
      const msg = err instanceof Error ? err.message : String(err);
      this.lastError = msg;
      if (startedFromCloudStandby || (this.cloudOnline && !this.cloudStandbyOverridden)) {
        this.clearPatrolTimerAndCountdown();
        this.mode = 'PAUSED_CLOUD_ONLINE';
        this.progressText = `手动检查出错：${msg}`;
        return { ok: false, message: msg };
      }
      this.mode = this.previousModeBeforeRun;
      this.progressText = `运行出错：${msg}`;
      const needBase = !this.db.isBaselineCompletedForUser(this.getTargetUid());
      this.scheduleNext(needBase ? 60_000 : undefined);
      return { ok: false, message: msg };
    } finally {
      this.activeCollectAbort = null;
      this.isRunningNow = false;
      const wasManuallyStopped =
        this.pauseRequestedDuringRun || (this.mode as SchedulerMode) === 'PAUSED_MANUAL';
      this.pauseRequestedDuringRun = false;
      if (
        this.pendingTargetSwitch &&
        this.config.targetProfileUrl &&
        !wasManuallyStopped &&
        !(this.cloudOnline && !this.cloudStandbyOverridden)
      ) {
        this.pendingTargetSwitch = false;
        this.mode = this.getQuietBaseMode();
        this.scheduleNext(1500);
      } else {
        this.pendingTargetSwitch = false;
      }
      // 巡检结束后若用户仍保持云端浏览器开启，自动重新拉起交互浏览器恢复可操作态
      this.collector.restoreCloudBrowserAfterPatrolIfNeeded();
    }
  }

  /**
   * 次日0点自动检测（如跨过 00:00 到达 00:02 时）：
   * 先对前一天所有笔记与评论重新抓取页面刷新出的「昨天 HH:mm」精确时间，再与当天本地记录时间做逐条对照并汇总！
   */
  private async checkMidnightSummaryWindow(): Promise<void> {
    if (this.reconcilingLock || this.isRunningNow) return;
    if (
      this.mode === 'PAUSED_MANUAL' ||
      this.mode === 'PAUSED_AUTH' ||
      this.mode === 'PAUSED_CLOUD_ONLINE' ||
      this.mode === 'IDLE'
    ) {
      return;
    }

    const now = new Date();
    const curHHMM = `${String(now.getHours()).padStart(2, '0')}:${String(
      now.getMinutes()
    ).padStart(2, '0')}`;
    if (curHHMM < '00:02') return;

    const targetUid = this.getTargetUid();
    if (!targetUid) return;

    const yesterdayKey = getYesterdayDateKey(now);
    const lastReconciled = this.db.getMeta(`last_reconciled_date:${targetUid}`);
    if (lastReconciled === yesterdayKey) return;

    // 检查昨天是否有该目标账号的监控记录（首次监控当天没有昨天记录则跳过空跑，直接标记）
    const hasYesterdayData =
      this.db.countPatrolRunsForDate(yesterdayKey, targetUid) > 0 ||
      this.db.getNotesByFirstSeenDate(yesterdayKey, true, targetUid).length > 0 ||
      this.db.getCommentsByFirstSeenDate(yesterdayKey, true, targetUid).length > 0 ||
      this.db.getEventsForDate(yesterdayKey, targetUid).length > 0;

    if (!hasYesterdayData) {
      this.db.setMeta(`last_reconciled_date:${targetUid}`, yesterdayKey);
      return;
    }

    await this.triggerReconcileForDate(yesterdayKey, true);
  }

  /**
   * 静默补齐昨日笔记/评论的「昨天 HH:mm」精确时间并刷新指定日期的每日汇总存档
   */
  async triggerReconcileForDate(
    targetDateKey: string,
    refreshOnlineFirst = true
  ): Promise<{ ok: boolean; report?: DailyAnalyticsReport; message: string }> {
    if (this.reconcilingLock) {
      return { ok: false, message: '正在更新每日汇总，请稍候' };
    }
    this.reconcilingLock = true;

    try {
      const targetUid = this.getTargetUid() || undefined;
      const needRefreshIds = collectNoteIdsNeedingMidnightRefresh(
        this.db,
        targetDateKey,
        targetUid
      );
      if (
        refreshOnlineFirst &&
        this.config.targetProfileUrl &&
        needRefreshIds.length > 0 &&
        !this.isRunningNow
      ) {
        this.progressText = `静默补齐昨日 ${needRefreshIds.length} 篇相关笔记的精确时间...`;
        const runRes = await this.runOnce('MIDNIGHT_RECONCILE', needRefreshIds);
        if (!runRes.ok) {
          // 补抓失败（如遇风控、网络超时或手动停止）时不提前写入 last_reconciled_date，待恢复后再补核
          return {
            ok: false,
            message: runRes.message || `${targetDateKey} 精确时间补齐未完成，将稍后重试`,
          };
        }
      }

      const isNextDay = getLocalDateKey() > targetDateKey;
      const { report } = runMidnightReconcileAndDailySummary(
        this.db,
        this.config,
        targetDateKey,
        { isNextDayVerified: isNextDay }
      );
      return {
        ok: true,
        report,
        message: `${targetDateKey} 每日汇总已更新`,
      };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      };
    } finally {
      this.reconcilingLock = false;
    }
  }
}
