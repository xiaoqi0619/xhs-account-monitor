/**
 * @module storage/sync
 * 本地 ⇄ 云端无损合并同步引擎：
 * 负责导出/智能合并可同步配置（自动隔离本机路径与端口）、全表幂等去重合并数据库，
 * 以及通过安全路径白名单并发增量传输缺失图文与报告文件。
 */
import fs from 'node:fs';
import path from 'node:path';
import { refreshAllReviewAnalyticsSnapshots } from '../engine/analytics.ts';
import { STORAGE_ROOT } from '../shared/paths.ts';
import type {
  AppConfig,
  SyncDatabaseDump,
  SyncDirection,
  SyncFileEntry,
  SyncMergeStats,
  SyncRunResult,
} from '../shared/types.ts';
import { extractUserIdFromProfileUrl, normalizePublicBaseUrl, nowIso } from '../shared/utils.ts';
import type { MonitorDatabase } from './database.ts';

const ALLOWED_ROOT_DIRS = ['photos', 'reports'] as const;
const MAX_SINGLE_SYNC_FILE_BYTES = 50 * 1024 * 1024; // 50MB single-file safety cap

/** 允许在本地与云端之间安全同步的配置项（严格排除本机路径、端口、公网地址、同步地址与无头标志） */
const SYNCABLE_CONFIG_KEYS = [
  'targetProfileUrl',
  'targetRemark',
  'barkKey',
  'barkServerUrl',
  'barkGroup',
  'qqMailUser',
  'qqMailAuthCode',
  'lightCheckMinMinutes',
  'lightCheckMaxMinutes',
  'fullScanMinMinutes',
  'fullScanMaxMinutes',
  'burstMinMinutes',
  'burstMaxMinutes',
  'burstQuietChecksToRecover',
  'burstExtraRecentNotes',
  'nightModeEnabled',
  'nightModePushEnabled',
  'notifyOnLikeChange',
  'likeChangeTriggersBurst',
] as const;

export type SyncableAppConfig = Pick<AppConfig, (typeof SYNCABLE_CONFIG_KEYS)[number]>;

/**
 * 提取允许在本地与云端之间安全同步的配置字段子集。
 */
export function extractSyncableConfig(config: Partial<AppConfig>): Partial<SyncableAppConfig> {
  const out: Partial<SyncableAppConfig> = {};
  for (const key of SYNCABLE_CONFIG_KEYS) {
    if (config[key] !== undefined) {
      (out as Record<string, unknown>)[key] = config[key];
    }
  }
  return out;
}

/**
 * 智能合并本地与远端配置：
 * - 空白远端绝不覆盖本地已填的监控目标或推送凭证；
 * - 双方都已配置时，以更新时间较新（configUpdatedAt 更大）的一方为准；
 * - 若较新一方某些推送字段为空而另一方已配置，自动保留非空值防误丢。
 */
export function mergeSyncableConfig(params: {
  localConfig: AppConfig;
  remoteConfig?: Partial<SyncableAppConfig> | null;
  localUpdatedAt?: string | null;
  remoteUpdatedAt?: string | null;
  preferIncoming?: boolean;
}): { merged: Partial<SyncableAppConfig>; changed: boolean; effectiveUpdatedAt: string } {
  const { localConfig, remoteConfig, localUpdatedAt, remoteUpdatedAt, preferIncoming } = params;
  const localPart = extractSyncableConfig(localConfig);
  if (!remoteConfig || typeof remoteConfig !== 'object') {
    return {
      merged: localPart,
      changed: false,
      effectiveUpdatedAt: localUpdatedAt || nowIso(),
    };
  }
  const remotePart = extractSyncableConfig(remoteConfig);
  const localHasTarget = Boolean(String(localConfig.targetProfileUrl || '').trim());
  const remoteHasTarget = Boolean(String(remotePart.targetProfileUrl || '').trim());
  const localTs = String(localUpdatedAt || '');
  const remoteTs = String(remoteUpdatedAt || '');

  let remoteWins = Boolean(preferIncoming);
  if (!preferIncoming) {
    if (remoteHasTarget && !localHasTarget) {
      remoteWins = true;
    } else if (localHasTarget && !remoteHasTarget) {
      remoteWins = false;
    } else if (remoteTs && (!localTs || remoteTs > localTs)) {
      remoteWins = true;
    } else {
      remoteWins = false;
    }
  } else if (!remoteHasTarget && localHasTarget) {
    // 即使是显式推送，如果推送方完全没填目标链接，避免误把对方已有目标清空
    remoteWins = false;
  }

  const primary = remoteWins ? remotePart : localPart;
  const secondary = remoteWins ? localPart : remotePart;
  const merged: Partial<SyncableAppConfig> = { ...localPart };

  const nonEmptyPreserveKeys = new Set<string>([
    'targetProfileUrl',
    'targetRemark',
    'barkKey',
    'qqMailUser',
    'qqMailAuthCode',
  ]);

  for (const key of SYNCABLE_CONFIG_KEYS) {
    const pVal = primary[key];
    const sVal = secondary[key];
    if (nonEmptyPreserveKeys.has(key)) {
      const pStr = String(pVal ?? '').trim();
      const sStr = String(sVal ?? '').trim();
      (merged as Record<string, unknown>)[key] = pStr || sStr;
    } else if (pVal !== undefined) {
      (merged as Record<string, unknown>)[key] = pVal;
    } else if (sVal !== undefined) {
      (merged as Record<string, unknown>)[key] = sVal;
    }
  }

  let changed = false;
  for (const key of SYNCABLE_CONFIG_KEYS) {
    if (merged[key] !== localPart[key]) {
      changed = true;
      break;
    }
  }

  const effectiveUpdatedAt =
    remoteTs && (!localTs || remoteTs > localTs) ? remoteTs : localTs || nowIso();

  return { merged, changed, effectiveUpdatedAt };
}

/**
 * 校验并标准化同步文件相对路径（仅允许 photos/ 与 reports/，严格拦截路径穿越与隐藏文件）。
 */
export function normalizeSyncRelPath(rawRelPath: string): string | null {
  const cleaned = String(rawRelPath || '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .trim();
  if (!cleaned || cleaned.includes('\0')) return null;
  const parts = cleaned.split('/');
  if (parts.length < 2) return null;
  if (!ALLOWED_ROOT_DIRS.includes(parts[0] as (typeof ALLOWED_ROOT_DIRS)[number])) {
    return null;
  }
  for (const seg of parts) {
    if (!seg || seg === '.' || seg === '..') return null;
  }
  if (parts[parts.length - 1] === '.gitkeep') return null;
  return parts.join('/');
}

function resolveSafeSyncDiskPath(relPath: string, storageRoot = STORAGE_ROOT): string | null {
  const normalized = normalizeSyncRelPath(relPath);
  if (!normalized) return null;
  const topDir = normalized.split('/')[0]!;
  const allowedBase = path.resolve(storageRoot, topDir);
  const target = path.resolve(storageRoot, normalized);
  if (target === allowedBase || !target.startsWith(`${allowedBase}${path.sep}`)) {
    return null;
  }
  return target;
}

/**
 * 递归扫描本地 storage/photos 与 storage/reports 下可同步文件清单及其字节大小。
 */
export function listLocalSyncFiles(storageRoot = STORAGE_ROOT): SyncFileEntry[] {
  const entries: SyncFileEntry[] = [];

  const walk = (absDir: string, relPrefix: string): void => {
    if (!fs.existsSync(absDir)) return;
    let items: fs.Dirent[] = [];
    try {
      items = fs.readdirSync(absDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const item of items) {
      if (item.name === '.gitkeep' || item.name.startsWith('.')) continue;
      const absChild = path.join(absDir, item.name);
      const relChild = `${relPrefix}/${item.name}`;
      if (item.isDirectory()) {
        walk(absChild, relChild);
      } else if (item.isFile()) {
        try {
          const stat = fs.statSync(absChild);
          if (stat.size > 0 && stat.size <= MAX_SINGLE_SYNC_FILE_BYTES) {
            entries.push({ relPath: relChild, size: stat.size });
          }
        } catch {
          // ignore unreadable file
        }
      }
    }
  };

  for (const dirName of ALLOWED_ROOT_DIRS) {
    walk(path.join(storageRoot, dirName), dirName);
  }
  entries.sort((a, b) => a.relPath.localeCompare(b.relPath));
  return entries;
}

/**
 * 按安全白名单路径读取单个本地同步文件字节内容，越权或超限返回 null。
 */
export function readLocalSyncFile(relPath: string, storageRoot = STORAGE_ROOT): Buffer | null {
  const diskPath = resolveSafeSyncDiskPath(relPath, storageRoot);
  if (!diskPath || !fs.existsSync(diskPath)) return null;
  const stat = fs.statSync(diskPath);
  if (!stat.isFile() || stat.size > MAX_SINGLE_SYNC_FILE_BYTES) return null;
  return fs.readFileSync(diskPath);
}

/**
 * 按安全白名单路径写入同步文件（单文件上限 50MB），自动创建父目录。
 */
export function writeLocalSyncFile(
  relPath: string,
  data: Buffer,
  storageRoot = STORAGE_ROOT
): { ok: boolean; error?: string; size?: number } {
  if (data.byteLength > MAX_SINGLE_SYNC_FILE_BYTES) {
    return { ok: false, error: '单个同步文件超过 50MB 上限' };
  }
  const diskPath = resolveSafeSyncDiskPath(relPath, storageRoot);
  if (!diskPath) {
    return { ok: false, error: '非法的同步文件路径' };
  }
  fs.mkdirSync(path.dirname(diskPath), { recursive: true });
  fs.writeFileSync(diskPath, data);
  return { ok: true, size: data.byteLength };
}

async function runWithConcurrency<T>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<void>
): Promise<void> {
  if (items.length === 0) return;
  let cursor = 0;
  const limit = Math.max(1, Math.min(concurrency, items.length));
  const workers = Array.from({ length: limit }, async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= items.length) return;
      await worker(items[idx]!, idx);
    }
  });
  await Promise.all(workers);
}

function diffMissingFiles(source: SyncFileEntry[], target: SyncFileEntry[]): SyncFileEntry[] {
  const targetMap = new Map<string, number>();
  for (const f of target) {
    targetMap.set(f.relPath, f.size);
  }
  return source.filter((f) => {
    const existingSize = targetMap.get(f.relPath);
    if (existingSize === undefined) return true;
    // 同一路径如目标为空或大小不同（例如笔记图文备份 JSON 更新了），补同步更新
    return existingSize !== f.size;
  });
}

function formatMergeStatsShort(label: string, s: SyncMergeStats): string {
  const parts: string[] = [];
  if (s.configSynced) parts.push('配置已同步');
  if (s.notesInserted > 0) parts.push(`新增笔记 ${s.notesInserted}`);
  if (s.notesUpdated > 0) parts.push(`更新笔记 ${s.notesUpdated}`);
  if (s.commentsInserted > 0) parts.push(`新增评论 ${s.commentsInserted}`);
  if (s.commentsUpdated > 0) parts.push(`更新评论 ${s.commentsUpdated}`);
  if (s.recordsAdded > 0) parts.push(`新增记录 ${s.recordsAdded}`);
  return parts.length > 0 ? `${label}（${parts.join('、')}）` : `${label}（数据与配置已一致）`;
}

interface CloudSyncOptions {
  remoteUrl: string;
  remotePassword?: string;
  direction: SyncDirection;
  localStorageRoot?: string;
  localInstanceId?: string;
  localConfig?: AppConfig;
  applyLocalConfig?: (partial: Partial<SyncableAppConfig>) => AppConfig;
  /** 仅同步数据库快照与记录、跳过图片与报告文件传输（供本地接管前极速校准快照使用） */
  dbOnly?: boolean;
  onProgress?: (msg: string) => void;
}

/**
 * 执行一次完整的本地 ⇄ 云端同步流程（支持 BOTH 双向合并、PUSH 本地推云端、PULL 云端拉本地）。
 */
export async function executeCloudSync(
  db: MonitorDatabase,
  options: CloudSyncOptions
): Promise<SyncRunResult> {
  const startedAt = Date.now();
  const baseUrl = normalizePublicBaseUrl(options.remoteUrl);
  const storageRoot = options.localStorageRoot || STORAGE_ROOT;
  const emit = (msg: string): void => {
    options.onProgress?.(msg);
  };

  if (!baseUrl) {
    return {
      ok: false,
      direction: options.direction,
      message: '请先填写有效的云端地址（例如 http://服务器IP:3000）',
      filesDownloaded: 0,
      filesUploaded: 0,
      durationMs: Date.now() - startedAt,
      finishedAt: nowIso(),
    };
  }

  let cookieHeader = '';
  const buildHeaders = (extra?: Record<string, string>): Record<string, string> => ({
    ...(cookieHeader ? { Cookie: cookieHeader } : {}),
    ...(extra || {}),
  });

  try {
    // 1. 连通性探测与登录鉴权
    emit('正在连接云端控制台...');
    let healthRes: Response;
    try {
      healthRes = await fetch(`${baseUrl}/api/health`, {
        signal: AbortSignal.timeout(12_000),
      });
    } catch {
      return {
        ok: false,
        direction: options.direction,
        message: '无法连接云端地址，请检查服务器 IP、端口以及云防火墙是否已放行',
        filesDownloaded: 0,
        filesUploaded: 0,
        durationMs: Date.now() - startedAt,
        finishedAt: nowIso(),
      };
    }

    if (!healthRes.ok) {
      return {
        ok: false,
        direction: options.direction,
        message: `云端服务响应异常（HTTP ${healthRes.status}），请确认云端监控服务正在运行`,
        filesDownloaded: 0,
        filesUploaded: 0,
        durationMs: Date.now() - startedAt,
        finishedAt: nowIso(),
      };
    }

    const healthJson = (await healthRes.json().catch(() => ({}))) as {
      ok?: boolean;
      instanceId?: string;
      authEnabled?: boolean;
    };

    if (
      options.localInstanceId &&
      healthJson.instanceId &&
      healthJson.instanceId === options.localInstanceId
    ) {
      return {
        ok: false,
        direction: options.direction,
        message: '云端地址指向的是当前这台服务器自身！请在本地电脑控制台中填写云服务器公网地址再点同步',
        filesDownloaded: 0,
        filesUploaded: 0,
        durationMs: Date.now() - startedAt,
        finishedAt: nowIso(),
      };
    }

    if (healthJson.authEnabled) {
      const pwd = String(options.remotePassword || '').trim();
      if (!pwd) {
        return {
          ok: false,
          direction: options.direction,
          message: '云端已开启访问密码保护，请先填写云端访问密码',
          filesDownloaded: 0,
          filesUploaded: 0,
          durationMs: Date.now() - startedAt,
          finishedAt: nowIso(),
        };
      }
      emit('正在验证云端访问密码...');
      const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: pwd }),
        signal: AbortSignal.timeout(12_000),
      });
      if (!loginRes.ok) {
        const errBody = (await loginRes.json().catch(() => ({}))) as { error?: string };
        return {
          ok: false,
          direction: options.direction,
          message: errBody.error || `云端鉴权失败（HTTP ${loginRes.status}）`,
          filesDownloaded: 0,
          filesUploaded: 0,
          durationMs: Date.now() - startedAt,
          finishedAt: nowIso(),
        };
      }
      const setCookie = loginRes.headers.get('set-cookie') || '';
      cookieHeader = setCookie.split(';')[0]?.trim() || '';
    }

    let pulledStats: SyncMergeStats | undefined;
    let pushedStats: SyncMergeStats | undefined;
    let filesDownloaded = 0;
    let filesUploaded = 0;
    let currentLocalConfig = options.localConfig;

    // 2. PULL（云端 → 本地）
    if (options.direction === 'PULL' || options.direction === 'BOTH') {
      emit('正在拉取云端数据库、配置与文件清单...');
      const expRes = await fetch(`${baseUrl}/api/sync/export`, {
        headers: buildHeaders(),
        signal: AbortSignal.timeout(60_000),
      });
      if (expRes.status === 404) {
        return {
          ok: false,
          direction: options.direction,
          message: '云端服务尚未升级到支持同步的版本，请在云服务器执行 git pull 并重启 xhs-monitor',
          filesDownloaded: 0,
          filesUploaded: 0,
          durationMs: Date.now() - startedAt,
          finishedAt: nowIso(),
        };
      }
      if (!expRes.ok) {
        return {
          ok: false,
          direction: options.direction,
          message: `拉取云端数据失败（HTTP ${expRes.status}）`,
          filesDownloaded: 0,
          filesUploaded: 0,
          durationMs: Date.now() - startedAt,
          finishedAt: nowIso(),
        };
      }

      const expJson = (await expRes.json()) as {
        ok: boolean;
        dump: SyncDatabaseDump;
        files: SyncFileEntry[];
        config?: Partial<SyncableAppConfig>;
        configUpdatedAt?: string | null;
      };

      emit('正在无损合并云端数据库与配置到本地...');
      pulledStats = db.mergeSyncDump(expJson.dump);

      if (currentLocalConfig && expJson.config && options.applyLocalConfig) {
        const localCfgTs = db.getMeta('config_updated_at');
        const cfgMerge = mergeSyncableConfig({
          localConfig: currentLocalConfig,
          remoteConfig: expJson.config,
          localUpdatedAt: localCfgTs,
          remoteUpdatedAt: expJson.configUpdatedAt,
          preferIncoming: options.direction === 'PULL',
        });
        if (cfgMerge.changed) {
          currentLocalConfig = options.applyLocalConfig(cfgMerge.merged);
          db.setMeta('config_updated_at', cfgMerge.effectiveUpdatedAt);
          pulledStats.configSynced = true;
        }
      }

      const pullHasDataChanges =
        pulledStats.notesInserted +
          pulledStats.notesUpdated +
          pulledStats.commentsInserted +
          pulledStats.commentsUpdated +
          pulledStats.recordsAdded >
        0;
      if (pullHasDataChanges) {
        const syncUid =
          extractUserIdFromProfileUrl(currentLocalConfig?.targetProfileUrl || '') ||
          db.getLatestProfile()?.userId ||
          undefined;
        refreshAllReviewAnalyticsSnapshots(db, syncUid);
      }

      if (!options.dbOnly) {
        const localFiles = listLocalSyncFiles(storageRoot);
        const toDownload = diffMissingFiles(expJson.files || [], localFiles);
        if (toDownload.length > 0) {
          let doneCount = 0;
          await runWithConcurrency(toDownload, 4, async (entry) => {
            const fileRes = await fetch(
              `${baseUrl}/api/sync/file?path=${encodeURIComponent(entry.relPath)}`,
              {
                headers: buildHeaders(),
                signal: AbortSignal.timeout(30_000),
              }
            );
            if (fileRes.ok) {
              const buf = Buffer.from(await fileRes.arrayBuffer());
              const w = writeLocalSyncFile(entry.relPath, buf, storageRoot);
              if (w.ok) filesDownloaded++;
            }
            doneCount++;
            emit(`正在拉取云端缺失图片与文件 (${doneCount}/${toDownload.length})...`);
          });
        }
      }
    }

    // 3. PUSH（本地 → 云端）
    if (options.direction === 'PUSH' || options.direction === 'BOTH') {
      emit('正在打包本地数据库与配置并推送合并至云端...');
      const localDump = db.exportSyncDump();
      const localSyncableCfg = currentLocalConfig
        ? extractSyncableConfig(currentLocalConfig)
        : undefined;
      const localCfgUpdatedAt = db.getMeta('config_updated_at') || nowIso();
      const mergeRes = await fetch(`${baseUrl}/api/sync/merge`, {
        method: 'POST',
        headers: buildHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          dump: localDump,
          config: localSyncableCfg,
          configUpdatedAt: localCfgUpdatedAt,
          preferIncomingConfig: options.direction === 'PUSH',
          refreshAnalytics: options.direction === 'PUSH',
        }),
        signal: AbortSignal.timeout(60_000),
      });
      if (mergeRes.status === 404) {
        return {
          ok: false,
          direction: options.direction,
          message: '云端服务尚未升级到支持同步的版本，请在云服务器执行 git pull 并重启 xhs-monitor',
          pulled: pulledStats,
          filesDownloaded,
          filesUploaded: 0,
          durationMs: Date.now() - startedAt,
          finishedAt: nowIso(),
        };
      }
      if (!mergeRes.ok) {
        return {
          ok: false,
          direction: options.direction,
          message: `推送合并到云端失败（HTTP ${mergeRes.status}）`,
          pulled: pulledStats,
          filesDownloaded,
          filesUploaded: 0,
          durationMs: Date.now() - startedAt,
          finishedAt: nowIso(),
        };
      }

      const mergeJson = (await mergeRes.json()) as {
        ok: boolean;
        stats: SyncMergeStats;
        files: SyncFileEntry[];
      };
      pushedStats = mergeJson.stats;

      if (!options.dbOnly) {
        const localFiles = listLocalSyncFiles(storageRoot);
        const toUpload = diffMissingFiles(localFiles, mergeJson.files || []);
        if (toUpload.length > 0) {
          let doneCount = 0;
          await runWithConcurrency(toUpload, 4, async (entry) => {
            const buf = readLocalSyncFile(entry.relPath, storageRoot);
            if (buf) {
              const upRes = await fetch(
                `${baseUrl}/api/sync/file?path=${encodeURIComponent(entry.relPath)}`,
                {
                  method: 'POST',
                  headers: buildHeaders({ 'Content-Type': 'application/octet-stream' }),
                  body: new Uint8Array(buf),
                  signal: AbortSignal.timeout(30_000),
                }
              );
              if (upRes.ok) filesUploaded++;
            }
            doneCount++;
            emit(`正在上传本地缺失图片与文件到云端 (${doneCount}/${toUpload.length})...`);
          });
        }
      }
    }

    const summaryParts: string[] = [];
    if (pulledStats) summaryParts.push(formatMergeStatsShort('拉取合并', pulledStats));
    if (pushedStats) summaryParts.push(formatMergeStatsShort('推送合并', pushedStats));
    if (filesDownloaded > 0) summaryParts.push(`下载文件 ${filesDownloaded} 个`);
    if (filesUploaded > 0) summaryParts.push(`上传文件 ${filesUploaded} 个`);

    return {
      ok: true,
      direction: options.direction,
      message: `同步完成：${summaryParts.join('；')}`,
      pulled: pulledStats,
      pushed: pushedStats,
      filesDownloaded,
      filesUploaded,
      durationMs: Date.now() - startedAt,
      finishedAt: nowIso(),
    };
  } catch (err) {
    return {
      ok: false,
      direction: options.direction,
      message: `同步过程发生异常：${err instanceof Error ? err.message : String(err)}`,
      filesDownloaded: 0,
      filesUploaded: 0,
      durationMs: Date.now() - startedAt,
      finishedAt: nowIso(),
    };
  }
}
