/**
 * @module collector/xhs-collector
 * Playwright 小红书采集与云端远程浏览器内核（XhsCollector）：
 * 1. 基于持久化 browser-profile 复用小白号登录态，结合 API 拦截与 DOM 兜底采集主页/详情/评论；
 * 2. 模拟真人变速滚轮浏览、乱序点帖与 AbortSignal 秒级中断，降低异地/高频风控；
 * 3. 提供云端网页扫码（含完整手动操作页）、Cookie 导入导出以及原生二进制 JPEG 推流的云端远程浏览器。
 */
import {
  chromium,
  type BrowserContext,
  type Cookie,
  type Page,
  type Response,
} from 'playwright-core';
import { BROWSER_PROFILE_DIR, ensureAllDirectories } from '../shared/paths.ts';
import type {
  AppConfig,
  CloudBrowserInputAction,
  CloudBrowserState,
  CloudBrowserUploadFile,
  CollectOptions,
  CollectResult,
  CommentSnapshot,
  NoteCommentsResult,
  NoteSnapshot,
  ProfileSnapshot,
  WebQrInputAction,
  WebQrLoginState,
} from '../shared/types.ts';
import {
  dedupeXhsImageUrls,
  extractIpFromRenderedTimeText,
  extractUserIdFromProfileUrl,
  extractXhsImageKey,
  isHeadlessServerEnv,
  normalizeIpLocation,
  normalizeProfileBio,
  normalizeProfileGender,
  normalizeProfileNickname,
  nowIso,
  parseXhsCount,
  resolveBurstExtraRecentNotes,
} from '../shared/utils.ts';

const sleep = (ms: number): Promise<void> =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));
const sleepAbortable = (ms: number, signal?: AbortSignal): Promise<void> => {
  if (!signal) return sleep(ms);
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
};
const randomBetween = (min: number, max: number) =>
  Math.floor(Math.random() * (max - min + 1)) + min;

/** 全局浏览器互斥锁，防止巡视与手动扫码登录同时争抢同一个持久化 Profile 目录 */
let browserBusy = false;

/**
 * 分层模式下的精准选帖逻辑：
 * - BASELINE / FULL_SCAN：检查主页全部笔记
 * - MIDNIGHT_RECONCILE：仅检查次日需复核的目标笔记
 * - NIGHT_PROFILE（夜间模式 00:00–07:00）：每小时只检查主页数据；若主页任何数据有变动（资料/IP/头像/关注粉丝赞藏/新帖/删帖/标题或点赞变动），立即升级检查全部笔记
 * - PROFILE_LIGHT：默认只刷主页 1 页（0 篇详情）；若主页发现新笔记或某篇标题/点赞变化，仅进变动帖；
 *   若总赞藏变化但各篇点赞均未变（疑似收藏变化），转入全部笔记检查
 * - BURST_CHECK：检查「变动帖 + 除开变动帖外最新 N 篇（默认取现存总笔记数的一半向上取整，自定义不超过现存总笔记数）」
 */
export function selectNotesToInspect(params: {
  mode: CollectOptions['mode'];
  catalogNotes: NoteSnapshot[];
  knownActiveNoteIds?: string[];
  knownNoteSnapshots?: Record<string, { title: string; likedNum: number }>;
  knownProfileInteractionNum?: number | null;
  currentProfileInteractionNum?: number;
  knownProfileSummary?: CollectOptions['knownProfileSummary'];
  currentProfile?: ProfileSnapshot | null;
  isFullCatalogScan?: boolean;
  priorityInspectNoteIds?: string[];
  burstExtraRecentNotesCount?: number | null;
}): { inspectIds: Set<string>; detectedChangedIds: string[]; escalatedToFull: boolean } {
  const {
    mode,
    catalogNotes,
    knownActiveNoteIds,
    knownNoteSnapshots,
    knownProfileInteractionNum,
    currentProfileInteractionNum,
    knownProfileSummary,
    currentProfile,
    isFullCatalogScan = true,
    priorityInspectNoteIds,
    burstExtraRecentNotesCount = null,
  } = params;

  const catalogIdSet = new Set(catalogNotes.map((n) => n.noteId));
  const changedIds = new Set<string>();
  const homepageDeltaNoteIds = new Set<string>();

  for (const id of priorityInspectNoteIds || []) {
    if (catalogIdSet.has(id)) changedIds.add(id);
  }

  if (knownNoteSnapshots) {
    for (const n of catalogNotes) {
      const prev = knownNoteSnapshots[n.noteId];
      if (!prev) {
        changedIds.add(n.noteId);
        homepageDeltaNoteIds.add(n.noteId);
        continue;
      }
      const titleChanged =
        Boolean(n.title) && Boolean(prev.title) && n.title.trim() !== prev.title.trim();
      const likeChanged = n.likedNum !== prev.likedNum;
      if (titleChanged || likeChanged) {
        changedIds.add(n.noteId);
        homepageDeltaNoteIds.add(n.noteId);
      }
    }
  }

  if (mode === 'BASELINE' || mode === 'FULL_SCAN') {
    return {
      inspectIds: new Set(catalogNotes.map((n) => n.noteId)),
      detectedChangedIds: Array.from(changedIds),
      escalatedToFull: false,
    };
  }

  if (mode === 'MIDNIGHT_RECONCILE') {
    if (priorityInspectNoteIds && priorityInspectNoteIds.length > 0) {
      return {
        inspectIds: new Set(priorityInspectNoteIds.filter((id) => catalogIdSet.has(id))),
        detectedChangedIds: Array.from(changedIds),
        escalatedToFull: false,
      };
    }
    return {
      inspectIds: new Set(catalogNotes.map((n) => n.noteId)),
      detectedChangedIds: Array.from(changedIds),
      escalatedToFull: false,
    };
  }

  if (mode === 'NIGHT_PROFILE') {
    const missingKnownNote =
      isFullCatalogScan &&
      Array.isArray(knownActiveNoteIds) &&
      knownActiveNoteIds.some((id) => !catalogIdSet.has(id));

    let profileDataChanged = false;
    if (knownProfileSummary && currentProfile) {
      const curNick = normalizeProfileNickname(currentProfile.nickname);
      const prevNick = normalizeProfileNickname(knownProfileSummary.nickname);
      const curGender = normalizeProfileGender(currentProfile.gender);
      const prevGender = normalizeProfileGender(knownProfileSummary.gender);
      const curBio = normalizeProfileBio(currentProfile.desc);
      const prevBio = normalizeProfileBio(knownProfileSummary.desc);
      const curIp = normalizeIpLocation(currentProfile.ipLocation);
      const prevIp = normalizeIpLocation(knownProfileSummary.ipLocation);
      const curAvKey = extractXhsImageKey(currentProfile.avatar);
      const prevAvKey = knownProfileSummary.avatarKey || '';

      if (
        (curNick && prevNick && curNick !== prevNick) ||
        (curGender && prevGender && curGender !== prevGender) ||
        curBio !== prevBio ||
        (curIp && prevIp && curIp !== prevIp) ||
        (curAvKey && prevAvKey && curAvKey !== prevAvKey) ||
        currentProfile.followsNum !== knownProfileSummary.followsNum ||
        currentProfile.fansNum !== knownProfileSummary.fansNum ||
        currentProfile.interactionNum !== knownProfileSummary.interactionNum
      ) {
        profileDataChanged = true;
      }
    } else if (
      knownProfileInteractionNum !== null &&
      knownProfileInteractionNum !== undefined &&
      currentProfileInteractionNum !== undefined &&
      currentProfileInteractionNum !== knownProfileInteractionNum
    ) {
      profileDataChanged = true;
    }

    if (homepageDeltaNoteIds.size > 0 || missingKnownNote || profileDataChanged) {
      return {
        inspectIds: new Set(catalogNotes.map((n) => n.noteId)),
        detectedChangedIds: Array.from(homepageDeltaNoteIds),
        escalatedToFull: true,
      };
    }

    return {
      inspectIds: new Set(),
      detectedChangedIds: [],
      escalatedToFull: false,
    };
  }

  if (mode === 'PROFILE_LIGHT') {
    const interactionChanged =
      knownProfileInteractionNum !== null &&
      knownProfileInteractionNum !== undefined &&
      currentProfileInteractionNum !== undefined &&
      currentProfileInteractionNum !== knownProfileInteractionNum;

    if (interactionChanged && changedIds.size === 0) {
      // 主页总赞藏变了但各卡片点赞都没变（可能是收藏数或隐藏变动），本轮自动升级检查全部笔记
      return {
        inspectIds: new Set(catalogNotes.map((n) => n.noteId)),
        detectedChangedIds: [],
        escalatedToFull: true,
      };
    }

    return {
      inspectIds: new Set(changedIds),
      detectedChangedIds: Array.from(changedIds),
      escalatedToFull: false,
    };
  }

  // BURST_CHECK：变动帖 + 除开变动帖外最新 N 篇（默认取现存总笔记数一半向上取整，自定义不超过现存总笔记数）
  const inspectIds = new Set<string>(changedIds);
  const extraLimit = resolveBurstExtraRecentNotes(burstExtraRecentNotesCount, catalogNotes.length);
  let addedExtra = 0;
  for (const n of catalogNotes) {
    if (addedExtra >= extraLimit) break;
    if (!inspectIds.has(n.noteId)) {
      inspectIds.add(n.noteId);
      addedExtra++;
    }
  }
  return {
    inspectIds,
    detectedChangedIds: Array.from(changedIds),
    escalatedToFull: false,
  };
}

/**
 * 为本轮待检查笔记生成更接近真人的访问顺序：
 * - 保留最前面 1–2 篇最新/置顶帖优先查看，其余老笔记每次随机打乱顺序（不修改原 catalogNotes 顺序）
 */
export function orderNotesForInspection<T extends { noteId: string }>(
  catalogNotes: T[],
  inspectIds: Set<string>,
  options?: { keepTopCount?: number; rng?: () => number }
): T[] {
  const selected = catalogNotes.filter((n) => inspectIds.has(n.noteId));
  if (selected.length <= 2) return selected;

  const defaultKeep = selected.length > 3 ? 2 : 1;
  const keepTop = Math.max(0, Math.min(options?.keepTopCount ?? defaultKeep, selected.length));
  const head = selected.slice(0, keepTop);
  const tail = selected.slice(keepTop);
  const rng = options?.rng || Math.random;

  for (let i = tail.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = tail[i];
    tail[i] = tail[j];
    tail[j] = tmp;
  }
  return [...head, ...tail];
}

/**
 * 校验本地缓存，只挑选本轮评论中「本地库完全没有小红书号（且未标记 UNKNOWN）」的新评论者
 */
export function selectNewCommentUsersForRedId(params: {
  noteComments: Map<string, NoteCommentsResult>;
  knownUserRedIds: Record<string, string>;
  enabled: boolean;
  maxPerRun: number;
}): Array<[string, string]> {
  if (!params.enabled || params.maxPerRun <= 0) return [];
  const pending = new Map<string, string>();
  for (const [, bundle] of params.noteComments) {
    for (const c of bundle.comments) {
      if (!c.userId) continue;
      if (c.userRedId) {
        params.knownUserRedIds[c.userId] = c.userRedId;
        continue;
      }
      // 本地库已有小红书号或已标记 UNKNOWN，绝不重复访问对方主页
      if (params.knownUserRedIds[c.userId]) continue;
      const prevTok = pending.get(c.userId) || '';
      pending.set(c.userId, c.userXsecToken || prevTok);
    }
  }
  return Array.from(pending.entries()).slice(0, params.maxPerRun);
}

function normalizeUrl(u: unknown): string {
  const s = String(u || '').trim();
  if (!s) return '';
  if (s.startsWith('//')) return `https:${s}`;
  if (s.startsWith('http://')) return s.replace(/^http:\/\//i, 'https://');
  return s;
}

function parseTimestampMs(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  // 秒级时间戳转毫秒
  return n < 10_000_000_000 ? Math.round(n * 1000) : Math.round(n);
}

function parseApiCommentItem(
  raw: Record<string, unknown>,
  fallbackNoteId: string,
  parentId: string | null = null
): { root: CommentSnapshot | null; subs: CommentSnapshot[] } {
  const commentId = String(raw.id || raw.comment_id || '').trim();
  if (!commentId) return { root: null, subs: [] };

  const noteId = String(raw.note_id || fallbackNoteId || '').trim();
  const userInfo = (raw.user_info || raw.userInfo || {}) as Record<string, unknown>;
  const targetComment = (raw.target_comment || raw.targetComment || {}) as Record<string, unknown>;
  const targetUser = (targetComment.user_info || targetComment.userInfo || {}) as Record<
    string,
    unknown
  >;

  const picturesRaw = Array.isArray(raw.pictures) ? raw.pictures : [];
  const pictureUrls: string[] = [];
  for (const p of picturesRaw) {
    if (p && typeof p === 'object') {
      const po = p as Record<string, unknown>;
      const u = normalizeUrl(
        po.url_default ||
          po.urlDefault ||
          (Array.isArray(po.info_list) && (po.info_list[0] as Record<string, unknown>)?.url) ||
          po.url
      );
      if (u) pictureUrls.push(u);
    }
  }

  const root: CommentSnapshot = {
    commentId,
    noteId,
    parentId,
    userId: String(userInfo.user_id || userInfo.userId || ''),
    userRedId: String(userInfo.red_id || userInfo.redId || ''),
    userXsecToken: String(userInfo.xsec_token || userInfo.xsecToken || ''),
    nickname: String(userInfo.nickname || '小红书用户'),
    userAvatar: normalizeUrl(userInfo.image || userInfo.avatar || ''),
    targetUserId: String(targetUser.user_id || targetUser.userId || ''),
    targetRedId: String(targetUser.red_id || targetUser.redId || ''),
    targetNickname: String(targetUser.nickname || ''),
    content: String(raw.content || '').trim(),
    pictureUrls,
    createdAt: parseTimestampMs(raw.create_time ?? raw.createTime ?? raw.time),
    renderedTimeText: '',
    ipLocation: normalizeIpLocation(raw.ip_location || raw.ipLocation || ''),
    likeCountRaw: parseXhsCount(raw.like_count ?? raw.likeCount ?? 0).raw,
  };

  const subs: CommentSnapshot[] = [];
  const rawSubs = Array.isArray(raw.sub_comments)
    ? raw.sub_comments
    : Array.isArray(raw.subComments)
    ? raw.subComments
    : [];
  for (const sub of rawSubs) {
    if (sub && typeof sub === 'object') {
      const parsedSub = parseApiCommentItem(sub as Record<string, unknown>, noteId, commentId);
      if (parsedSub.root) subs.push(parsedSub.root);
    }
  }

  return { root, subs };
}

export function parseImportedCookiesInput(rawInput: string): Cookie[] {
  const text = String(rawInput || '').trim();
  if (!text) return [];

  const normalizeSameSite = (v: unknown): 'Strict' | 'Lax' | 'None' => {
    const s = String(v || '').toLowerCase();
    if (s === 'strict') return 'Strict';
    if (s === 'none' || s === 'no_restriction') return 'None';
    return 'Lax';
  };

  const isXhsDomain = (domain: string): boolean => {
    const d = domain.toLowerCase().replace(/^\./, '');
    return (
      d === 'xiaohongshu.com' ||
      d.endsWith('.xiaohongshu.com') ||
      d === 'xhscdn.com' ||
      d.endsWith('.xhscdn.com')
    );
  };

  const toPlaywrightCookie = (raw: Record<string, unknown>): Cookie | null => {
    const name = String(raw.name || '').trim();
    const value = String(raw.value ?? '');
    if (!name) return null;
    const rawDomain = String(raw.domain || '.xiaohongshu.com').trim();
    if (!isXhsDomain(rawDomain)) return null;
    const domain = rawDomain.startsWith('.') || rawDomain.includes('.') ? rawDomain : '.xiaohongshu.com';
    const pathVal = String(raw.path || '/').trim() || '/';
    const expRaw = raw.expires ?? raw.expirationDate;
    const expires =
      typeof expRaw === 'number' && Number.isFinite(expRaw) && expRaw > 0
        ? Math.floor(expRaw)
        : -1;
    return {
      name,
      value,
      domain,
      path: pathVal,
      expires,
      httpOnly: Boolean(raw.httpOnly),
      secure: Boolean(raw.secure),
      sameSite: normalizeSameSite(raw.sameSite),
    };
  };

  // 1. 尝试解析 JSON（兼容本系统导出格式、Playwright storageState、Cookie-Editor 数组）
  if (text.startsWith('{') || text.startsWith('[')) {
    try {
      const parsed = JSON.parse(text) as unknown;
      let list: unknown[] = [];
      if (Array.isArray(parsed)) {
        list = parsed;
      } else if (parsed && typeof parsed === 'object') {
        const obj = parsed as Record<string, unknown>;
        if (Array.isArray(obj.cookies)) {
          list = obj.cookies;
        } else if (
          obj.storageState &&
          typeof obj.storageState === 'object' &&
          Array.isArray((obj.storageState as Record<string, unknown>).cookies)
        ) {
          list = (obj.storageState as Record<string, unknown>).cookies as unknown[];
        }
      }
      const out: Cookie[] = [];
      for (const item of list) {
        if (item && typeof item === 'object') {
          const c = toPlaywrightCookie(item as Record<string, unknown>);
          if (c) out.push(c);
        }
      }
      if (out.length > 0) return out;
    } catch {
      // fallback to Cookie header parsing
    }
  }

  // 2. 兼容直接粘贴浏览器请求头中的 Cookie 字符串（如 a1=...; web_session=...）
  const headerClean = text.replace(/^cookie\s*:\s*/i, '').trim();
  const out: Cookie[] = [];
  for (const part of headerClean.split(';')) {
    const seg = part.trim();
    const eq = seg.indexOf('=');
    if (eq <= 0) continue;
    const name = seg.slice(0, eq).trim();
    const value = seg.slice(eq + 1).trim();
    if (!name || /[\s\r\n]/.test(name)) continue;
    out.push({
      name,
      value,
      domain: '.xiaohongshu.com',
      path: '/',
      expires: -1,
      httpOnly: false,
      secure: true,
      sameSite: 'Lax',
    });
  }
  return out;
}

const DEFAULT_CLOUD_BROWSER_URL = 'https://www.xiaohongshu.com/explore';
const CLOUD_BROWSER_INACTIVITY_MS = 3 * 60_000; // 3 分钟无页面轮询自动释放云端浏览器内存
const WEB_QR_INACTIVITY_MS = 30_000; // 网页扫码超过 30 秒无前端轮询心跳自动销毁，杜绝孤儿锁

/**
 * 校验并清洗云端浏览器目标地址，严格放行 http/https 协议，拦截 javascript:/file: 等非法协议。
 */
export function sanitizeCloudBrowserUrl(raw?: string): string {
  const s = String(raw || '').trim();
  if (!s) return DEFAULT_CLOUD_BROWSER_URL;
  const hasExplicitScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(s);
  if (hasExplicitScheme && !/^https?:\/\//i.test(s)) {
    return DEFAULT_CLOUD_BROWSER_URL;
  }
  try {
    const u = new URL(hasExplicitScheme ? s : `https://${s}`);
    if ((u.protocol !== 'http:' && u.protocol !== 'https:') || !u.hostname.includes('.')) {
      return DEFAULT_CLOUD_BROWSER_URL;
    }
    return u.toString();
  } catch {
    return DEFAULT_CLOUD_BROWSER_URL;
  }
}

/**
 * 判断当前云端浏览器页面是否已进入小红书创作者图文发布页（用于安全解锁「上传图片」按钮）。
 * 明确排除 `?target=video` 视频发布页，避免在上传视频标签页误解锁图片上传按钮。
 */
export function isCloudBrowserPublishPageUrl(rawUrl?: string): boolean {
  try {
    const u = new URL(String(rawUrl || ''));
    const host = u.hostname.toLowerCase();
    const pathname = u.pathname.toLowerCase();
    const target = (u.searchParams.get('target') || '').toLowerCase();
    if (target === 'video') return false;
    return (
      host === 'creator.xiaohongshu.com' &&
      (pathname.includes('/publish') || pathname.includes('/new/note-manager'))
    );
  } catch {
    return false;
  }
}

/**
 * 判断文件上传框（`<input type="file">`）的 `accept` 属性是否明确支持图片上传：
 * - 含 `image/*` 或常见图片扩展名（jpg/jpeg/png/webp/gif/bmp/heic）返回 true；
 * - 仅含视频类型或视频扩展名（mp4/mov/flv/mkv 等）返回 false，避免误命中「上传视频」输入框；
 * - `accept` 为空时返回 false（由页面查找逻辑在确认无视频输入框时再做安全兜底）。
 */
export function isImageUploadAcceptAttr(acceptAttr: string): boolean {
  const lower = String(acceptAttr || '').trim().toLowerCase();
  if (!lower) return false;
  return /(?:image\/|\.(?:jpe?g|png|webp|gif|bmp|heic)\b)/i.test(lower);
}

/** 判断 `accept` 属性是否为纯视频上传框（用于排除视频标签页下的无 `accept` 兜底） */
function isVideoOnlyUploadAcceptAttr(acceptAttr: string): boolean {
  const lower = String(acceptAttr || '').trim().toLowerCase();
  if (!lower || isImageUploadAcceptAttr(lower)) return false;
  return /(?:video\/|\.(?:mp4|mov|flv|f4v|mkv|avi|rm|rmvb|m4v|mpg|mpeg|ts)\b)/i.test(lower);
}

/** 小红书浏览器采集器与云端交互会话管理器（单实例独占持久化 browser-profile 锁） */
export class XhsCollector {
  private config: AppConfig;
  private qrCancelRequested = false;
  private qrContext: BrowserContext | null = null;
  private activeQrPage: Page | null = null;
  private qrAbortController: AbortController | null = null;
  private qrRunPromise: Promise<void> | null = null;
  private webQrOwnsLock = false;
  private lastWebQrPollAt = 0;
  private webQrInactivityTimer: ReturnType<typeof setInterval> | null = null;
  private qrInteractiveMode = false;
  private qrActionLock = false;
  private qrDeadlineMs = 0;
  private webQrState: WebQrLoginState = {
    active: false,
    status: 'IDLE',
    message: '',
    qrImageDataUrl: null,
    fullImageDataUrl: null,
    viewportWidth: 1366,
    viewportHeight: 880,
    interactiveMode: false,
    updatedAt: nowIso(),
  };

  // 云端交互浏览器（复用监控小号登录态）与巡检实时围观推流状态
  private cloudBrowserContext: BrowserContext | null = null;
  private cloudBrowserPage: Page | null = null;
  private cloudBrowserOwnsLock = false;
  private cloudBrowserOpenPromise: Promise<void> | null = null;
  private cloudBrowserYieldRequested = false;
  private cloudBrowserOpenRequested = false;
  private cloudBrowserResumeAfterPatrol = false;
  private cloudBrowserActionLock = false;
  private cloudBrowserShotInFlight = false;
  private cloudBrowserLastShotAt = 0;
  private cloudBrowserLastUrl = DEFAULT_CLOUD_BROWSER_URL;
  private lastCloudBrowserPollAt = 0;
  private cloudBrowserInactivityTimer: ReturnType<typeof setInterval> | null = null;
  private cloudBrowserState: CloudBrowserState = {
    active: false,
    mode: 'CLOSED',
    interactiveAllowed: false,
    currentUrl: DEFAULT_CLOUD_BROWSER_URL,
    message: '',
    frameSeq: 0,
    viewportWidth: 1366,
    viewportHeight: 880,
    canUploadPost: false,
    updatedAt: nowIso(),
  };

  private cloudBrowserFrameBuf: Buffer | null = null;
  private activeCollectPage: Page | null = null;
  private livePatrolFrameBuf: Buffer | null = null;
  private livePatrolFrameSeq = 0;
  private livePatrolFrameUrl = '';
  private livePatrolLastShotAt = 0;
  private livePatrolShotInFlight = false;

  constructor(config: AppConfig) {
    this.config = config;
  }

  updateConfig(config: AppConfig): void {
    this.config = config;
  }

  getWebQrLoginState(): WebQrLoginState {
    if (this.webQrState.active || this.webQrOwnsLock) {
      this.lastWebQrPollAt = Date.now();
    }
    return { ...this.webQrState };
  }

  private clearWebQrInactivityTimer(): void {
    if (this.webQrInactivityTimer) {
      clearInterval(this.webQrInactivityTimer);
      this.webQrInactivityTimer = null;
    }
  }

  private isWebQrStale(): boolean {
    return this.lastWebQrPollAt > 0 && Date.now() - this.lastWebQrPollAt > WEB_QR_INACTIVITY_MS;
  }

  /** 启动网页扫码心跳检测定时器：前端关闭/刷新页面超过 30 秒无轮询时自动强停并释放浏览器锁 */
  private ensureWebQrInactivityTimer(): void {
    if (this.webQrInactivityTimer) return;
    this.webQrInactivityTimer = setInterval(() => {
      if ((this.webQrOwnsLock || this.qrRunPromise) && this.isWebQrStale()) {
        this.cancelWebQrLogin();
      }
    }, 5_000);
  }

  /**
   * 立即取消当前网页扫码登录会话：
   * 中断等待睡眠并直接关闭底层 Playwright 上下文，避免卡在 45 秒页面加载中长期占用 browserBusy。
   */
  cancelWebQrLogin(): void {
    this.qrCancelRequested = true;
    this.clearWebQrInactivityTimer();
    if (this.qrAbortController && !this.qrAbortController.signal.aborted) {
      this.qrAbortController.abort();
    }
    const ctxToClose = this.qrContext;
    this.qrContext = null;
    this.activeQrPage = null;
    if (ctxToClose) {
      void ctxToClose.close().catch(() => {});
    }
    if (this.webQrState.active || this.webQrOwnsLock) {
      this.webQrState = {
        ...this.webQrState,
        active: false,
        status: 'CANCELLED',
        message: '已取消网页扫码登录',
        qrImageDataUrl: null,
        fullImageDataUrl: null,
        interactiveMode: false,
        updatedAt: nowIso(),
      };
    }
  }

  /**
   * 强制取消网页扫码会话并等待底层无头浏览器完全退出与释放 browserBusy 锁。
   */
  async cancelWebQrLoginAndWait(timeoutMs = 8_000): Promise<void> {
    this.cancelWebQrLogin();
    const pending = this.qrRunPromise;
    if (pending) {
      await Promise.race([pending.catch(() => {}), sleep(timeoutMs)]);
    }
  }

  /**
   * 在导入/导出 Cookie 或切入其他交互会话前，自动释放残留的网页扫码或云端浏览器锁，避免误报占用。
   */
  private async releaseIdleInteractiveLocks(): Promise<void> {
    if (this.webQrOwnsLock || this.qrRunPromise) {
      await this.cancelWebQrLoginAndWait();
    }
    if (this.cloudBrowserOwnsLock || this.cloudBrowserOpenPromise) {
      await this.closeCloudBrowser();
    }
  }

  private clearCloudBrowserInactivityTimer(): void {
    if (this.cloudBrowserInactivityTimer) {
      clearInterval(this.cloudBrowserInactivityTimer);
      this.cloudBrowserInactivityTimer = null;
    }
  }

  private ensureCloudBrowserInactivityTimer(): void {
    if (this.cloudBrowserInactivityTimer) return;
    this.cloudBrowserInactivityTimer = setInterval(() => {
      if (
        this.cloudBrowserContext &&
        this.lastCloudBrowserPollAt > 0 &&
        Date.now() - this.lastCloudBrowserPollAt > CLOUD_BROWSER_INACTIVITY_MS
      ) {
        void this.closeCloudBrowser();
      }
    }, 30_000);
  }

  /**
   * 在当前页面及子框架中精准定位小红书图文发布页的图片上传 `<input type="file">`：
   * 1. 优先命中 `accept` 明确支持图片的输入框；
   * 2. 若页面未检测到纯视频上传框，再兜底允许无 `accept` 属性的文件输入框；
   * 3. 严格忽略纯视频上传框，确保停留在「上传视频」标签页时不会误解锁「上传图片」按钮。
   */
  private async findImageFileInputOnPage(page: Page): Promise<ReturnType<Page['locator']> | null> {
    try {
      const frames = [page.mainFrame(), ...page.frames().filter((f) => f !== page.mainFrame())];
      for (const frame of frames) {
        const accepts = await frame
          .evaluate(() =>
            Array.from(document.querySelectorAll('input[type="file"]')).map(
              (el) => el.getAttribute('accept') || ''
            )
          )
          .catch(() => [] as string[]);
        if (accepts.length === 0) continue;

        // 第一轮：优先命中明确接受图片格式的上传框
        for (let i = 0; i < accepts.length; i++) {
          if (isImageUploadAcceptAttr(accepts[i])) {
            return frame.locator('input[type="file"]').nth(i);
          }
        }

        // 第二轮兜底：仅当当前帧不存在纯视频上传框时，才允许未声明 accept 的上传框
        const hasVideoOnlyInput = accepts.some((a) => isVideoOnlyUploadAcceptAttr(a));
        if (!hasVideoOnlyInput) {
          const emptyIdx = accepts.findIndex((a) => !a.trim());
          if (emptyIdx >= 0) {
            return frame.locator('input[type="file"]').nth(emptyIdx);
          }
        }
      }
      return null;
    } catch {
      return null;
    }
  }

  /** 检测当前页面是否存在可用的图片上传入口（供 `canUploadPost` 状态位判断） */
  private async detectImageFileInputOnPage(page: Page): Promise<boolean> {
    return Boolean(await this.findImageFileInputOnPage(page));
  }

  getLatestCloudBrowserFrameBuffer(): Buffer | null {
    if (this.activeCollectPage && this.livePatrolFrameBuf) {
      return this.livePatrolFrameBuf;
    }
    return this.cloudBrowserFrameBuf || this.livePatrolFrameBuf;
  }

  private getEffectiveFrameSeq(preferredSeq: number): number {
    return this.getLatestCloudBrowserFrameBuffer() ? preferredSeq : 0;
  }

  private async captureCloudBrowserFrame(
    page: Page,
    quality = 52,
    forceSeqBump = false
  ): Promise<void> {
    if (this.cloudBrowserShotInFlight) return;
    this.cloudBrowserShotInFlight = true;
    try {
      if (page.isClosed()) return;
      const buf = await page.screenshot({ type: 'jpeg', quality });
      const curUrl = page.url();
      const canUploadPost =
        isCloudBrowserPublishPageUrl(curUrl) && (await this.detectImageFileInputOnPage(page));
      if (curUrl && /^https?:\/\//i.test(curUrl)) {
        this.cloudBrowserLastUrl = curUrl;
      }
      this.cloudBrowserLastShotAt = Date.now();
      const frameChanged =
        forceSeqBump ||
        !this.cloudBrowserFrameBuf ||
        this.cloudBrowserState.frameSeq === 0 ||
        !buf.equals(this.cloudBrowserFrameBuf);
      if (frameChanged) {
        this.cloudBrowserFrameBuf = buf;
      }
      const nextSeq = frameChanged
        ? Math.max(this.cloudBrowserState.frameSeq, this.livePatrolFrameSeq) + 1
        : this.cloudBrowserState.frameSeq;
      this.cloudBrowserState = {
        ...this.cloudBrowserState,
        currentUrl: curUrl || this.cloudBrowserLastUrl,
        frameSeq: nextSeq,
        canUploadPost,
        updatedAt: nowIso(),
      };
    } catch {
      // 页面跳转或关闭瞬间忽略单帧失败
    } finally {
      this.cloudBrowserShotInFlight = false;
    }
  }

  private async captureLivePatrolFrameIfDue(): Promise<void> {
    const page = this.activeCollectPage;
    if (!page || this.livePatrolShotInFlight) return;
    if (Date.now() - this.livePatrolLastShotAt < 650) return;
    this.livePatrolShotInFlight = true;
    try {
      if (page.isClosed()) return;
      const buf = await page.screenshot({ type: 'jpeg', quality: 48 });
      const curUrl = page.url();
      const changed = !this.livePatrolFrameBuf || !buf.equals(this.livePatrolFrameBuf);
      if (changed) {
        this.livePatrolFrameBuf = buf;
        this.livePatrolFrameSeq = Math.max(this.livePatrolFrameSeq, this.cloudBrowserState.frameSeq) + 1;
      }
      this.livePatrolFrameUrl = curUrl || this.livePatrolFrameUrl;
      this.livePatrolLastShotAt = Date.now();
    } catch {
      // 巡检切页/关闭期间绝不影响主采集任务
    } finally {
      this.livePatrolShotInFlight = false;
    }
  }

  private async releaseInteractiveCloudBrowserContext(): Promise<void> {
    const ctx = this.cloudBrowserContext;
    this.cloudBrowserContext = null;
    this.cloudBrowserPage = null;
    if (ctx) {
      await ctx.close().catch(() => {});
    }
    if (this.cloudBrowserOwnsLock) {
      this.cloudBrowserOwnsLock = false;
      browserBusy = false;
    }
  }

  /**
   * 定时监控到点或手动检查启动前调用：立即锁定并平滑关闭交互浏览器，把持久化 Profile 锁安全交还给 collect()
   */
  async yieldCloudBrowserForPatrol(): Promise<void> {
    if (this.qrRunPromise && (this.qrCancelRequested || this.isWebQrStale())) {
      await this.cancelWebQrLoginAndWait();
    }
    this.cloudBrowserYieldRequested = true;
    const wasOpen =
      this.cloudBrowserOpenRequested ||
      Boolean(this.cloudBrowserContext) ||
      Boolean(this.cloudBrowserOpenPromise);
    if (wasOpen) {
      this.cloudBrowserResumeAfterPatrol = true;
      this.cloudBrowserState = {
        ...this.cloudBrowserState,
        active: true,
        mode: 'SPECTATE_PATROL',
        interactiveAllowed: false,
        frameSeq: this.getEffectiveFrameSeq(
          Math.max(this.cloudBrowserState.frameSeq, this.livePatrolFrameSeq)
        ),
        message: '正在自动检查，结束后弹出页面选择',
        canUploadPost: false,
        updatedAt: nowIso(),
      };
    }
    if (this.cloudBrowserOpenPromise) {
      await this.cloudBrowserOpenPromise.catch(() => {});
    }
    await this.releaseInteractiveCloudBrowserContext();
  }

  /**
   * 监控巡检结束后调用：若用户仍保持云端浏览器窗口打开，进入选择态弹窗询问「回到首页」还是「留在被监控小红书主页」
   */
  restoreCloudBrowserAfterPatrolIfNeeded(): void {
    const shouldPrompt =
      this.cloudBrowserResumeAfterPatrol &&
      this.cloudBrowserOpenRequested &&
      this.lastCloudBrowserPollAt > 0 &&
      Date.now() - this.lastCloudBrowserPollAt < 25_000;
    this.cloudBrowserResumeAfterPatrol = false;
    if (shouldPrompt) {
      const seq = this.getEffectiveFrameSeq(
        Math.max(this.cloudBrowserState.frameSeq, this.livePatrolFrameSeq)
      );
      this.cloudBrowserState = {
        ...this.cloudBrowserState,
        active: true,
        mode: 'POST_PATROL_CHOICE',
        interactiveAllowed: false,
        currentUrl: this.config.targetProfileUrl || this.cloudBrowserLastUrl,
        frameSeq: seq,
        message: '检查已完成，请选择回到首页或留在本页',
        canUploadPost: false,
        updatedAt: nowIso(),
      };
    }
  }

  /**
   * 打开云端远程交互浏览器（若此时正在自动检查，自动切入实时观看状态并在检查结束后弹窗选择去向）
   */
  async openCloudBrowser(
    initialUrl?: string,
    opts?: { isPatrolRunning?: boolean }
  ): Promise<{ ok: boolean; message: string; state: CloudBrowserState }> {
    this.lastCloudBrowserPollAt = Date.now();
    this.cloudBrowserOpenRequested = true;
    const targetUrl = sanitizeCloudBrowserUrl(initialUrl || this.cloudBrowserLastUrl);
    this.cloudBrowserLastUrl = targetUrl;

    if (opts?.isPatrolRunning || this.activeCollectPage) {
      this.cloudBrowserResumeAfterPatrol = true;
      await this.captureLivePatrolFrameIfDue();
      this.cloudBrowserState = {
        ...this.cloudBrowserState,
        active: true,
        mode: 'SPECTATE_PATROL',
        interactiveAllowed: false,
        currentUrl: this.livePatrolFrameUrl || this.cloudBrowserState.currentUrl,
        frameSeq: this.getEffectiveFrameSeq(
          this.livePatrolFrameSeq || this.cloudBrowserState.frameSeq
        ),
        message: '正在自动检查，结束后弹出页面选择',
        canUploadPost: false,
        updatedAt: nowIso(),
      };
      return {
        ok: true,
        message: this.cloudBrowserState.message,
        state: { ...this.cloudBrowserState },
      };
    }

    if (this.cloudBrowserPage && this.cloudBrowserContext && this.cloudBrowserState.mode === 'INTERACTIVE') {
      if (initialUrl && this.cloudBrowserPage.url() !== targetUrl) {
        await this.cloudBrowserPage
          .goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 })
          .catch(() => {});
      }
      await this.cloudBrowserPage
        .evaluate(() => {
          window.scrollTo(0, 0);
          document.documentElement.scrollTop = 0;
          if (document.body) document.body.scrollTop = 0;
        })
        .catch(() => {});
      await this.captureCloudBrowserFrame(this.cloudBrowserPage, 52, true);
      return {
        ok: true,
        message: '云端浏览器已就绪',
        state: { ...this.cloudBrowserState },
      };
    }

    if (this.cloudBrowserOpenPromise) {
      await this.cloudBrowserOpenPromise.catch(() => {});
      return {
        ok: this.cloudBrowserState.mode === 'INTERACTIVE' || this.cloudBrowserState.mode === 'SPECTATE_PATROL',
        message: this.cloudBrowserState.message || '云端浏览器启动中...',
        state: { ...this.cloudBrowserState },
      };
    }

    // 若此时有残留的网页扫码会话占着浏览器锁，自动取消并等待释锁后再打开云端浏览器
    if (this.webQrOwnsLock || this.qrRunPromise) {
      await this.cancelWebQrLoginAndWait();
    }

    if (browserBusy) {
      this.cloudBrowserState = {
        ...this.cloudBrowserState,
        active: true,
        mode: 'ERROR',
        interactiveAllowed: false,
        message: '当前浏览器正在执行其他任务（如网页扫码登录），请稍候几秒再试',
        updatedAt: nowIso(),
      };
      return {
        ok: false,
        message: this.cloudBrowserState.message,
        state: { ...this.cloudBrowserState },
      };
    }

    this.cloudBrowserYieldRequested = false;
    browserBusy = true;
    this.cloudBrowserOwnsLock = true;
    this.cloudBrowserState = {
      ...this.cloudBrowserState,
      active: true,
      mode: 'STARTING',
      interactiveAllowed: false,
      currentUrl: targetUrl,
      frameSeq: this.getEffectiveFrameSeq(this.cloudBrowserState.frameSeq),
      message: '正在打开目标页面，请稍候...',
      canUploadPost: false,
      updatedAt: nowIso(),
    };

    const startTask = (async () => {
      try {
        const context = await this.launchContext(false, true);
        if (this.cloudBrowserYieldRequested || !this.cloudBrowserOpenRequested) {
          await context.close().catch(() => {});
          if (this.cloudBrowserOwnsLock) {
            this.cloudBrowserOwnsLock = false;
            browserBusy = false;
          }
          return;
        }
        this.cloudBrowserContext = context;
        const bindTabLifecycle = (tab: Page) => {
          tab.on('close', () => {
            if (this.cloudBrowserPage === tab && this.cloudBrowserContext) {
              const alive = this.cloudBrowserContext.pages().filter((p) => !p.isClosed());
              this.cloudBrowserPage = alive[alive.length - 1] || null;
            }
          });
        };
        context.on('page', (newPage) => {
          bindTabLifecycle(newPage);
          this.cloudBrowserPage = newPage;
          void newPage.bringToFront().catch(() => {});
          void newPage
            .waitForLoadState('domcontentloaded', { timeout: 15_000 })
            .then(() => {
              if (this.cloudBrowserPage === newPage) {
                return this.captureCloudBrowserFrame(newPage);
              }
            })
            .catch(() => {});
        });

        const page = context.pages()[0] || (await context.newPage());
        bindTabLifecycle(page);
        this.cloudBrowserPage = page;
        await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 35_000 });
        await sleep(1000);
        await page
          .evaluate(() => {
            window.scrollTo(0, 0);
            document.documentElement.scrollTop = 0;
            if (document.body) document.body.scrollTop = 0;
          })
          .catch(() => {});

        if (this.cloudBrowserYieldRequested || !this.cloudBrowserOpenRequested) {
          await this.releaseInteractiveCloudBrowserContext();
          return;
        }

        this.ensureCloudBrowserInactivityTimer();
        this.cloudBrowserState = {
          ...this.cloudBrowserState,
          active: true,
          mode: 'INTERACTIVE',
          interactiveAllowed: true,
          currentUrl: page.url() || targetUrl,
          message: '云端浏览器已就绪',
          updatedAt: nowIso(),
        };
        await this.captureCloudBrowserFrame(page, 52, true);
      } catch (err) {
        await this.releaseInteractiveCloudBrowserContext();
        if (!this.cloudBrowserYieldRequested && this.cloudBrowserOpenRequested) {
          this.cloudBrowserState = {
            ...this.cloudBrowserState,
            active: true,
            mode: 'ERROR',
            interactiveAllowed: false,
            message: `启动云端浏览器失败：${err instanceof Error ? err.message : String(err)}`,
            updatedAt: nowIso(),
          };
        }
      }
    })().finally(() => {
      this.cloudBrowserOpenPromise = null;
    });

    this.cloudBrowserOpenPromise = startTask;
    await startTask;
    return {
      ok: this.cloudBrowserState.mode === 'INTERACTIVE' || this.cloudBrowserState.mode === 'SPECTATE_PATROL',
      message: this.cloudBrowserState.message,
      state: { ...this.cloudBrowserState },
    };
  }

  async getCloudBrowserState(opts?: {
    isPatrolRunning?: boolean;
    patrolProgressText?: string;
    lockForDuePatrol?: boolean;
  }): Promise<CloudBrowserState> {
    this.lastCloudBrowserPollAt = Date.now();

    if (opts?.isPatrolRunning || this.activeCollectPage) {
      if (this.cloudBrowserOpenRequested) {
        this.cloudBrowserResumeAfterPatrol = true;
      }
      await this.captureLivePatrolFrameIfDue();
      return {
        ...this.cloudBrowserState,
        active: this.cloudBrowserOpenRequested || Boolean(this.activeCollectPage),
        mode: 'SPECTATE_PATROL',
        interactiveAllowed: false,
        currentUrl: this.livePatrolFrameUrl || this.cloudBrowserState.currentUrl,
        frameSeq: this.getEffectiveFrameSeq(
          this.livePatrolFrameSeq || this.cloudBrowserState.frameSeq
        ),
        message: opts?.patrolProgressText
          ? `正在自动检查：${opts.patrolProgressText}`
          : '正在自动检查，结束后弹出页面选择',
        canUploadPost: false,
        updatedAt: nowIso(),
      };
    }

    if (
      this.cloudBrowserState.mode === 'INTERACTIVE' &&
      this.cloudBrowserPage &&
      !this.cloudBrowserActionLock &&
      Date.now() - this.cloudBrowserLastShotAt >= 1500
    ) {
      await this.captureCloudBrowserFrame(this.cloudBrowserPage);
    }

    const effectiveSeq = this.getEffectiveFrameSeq(this.cloudBrowserState.frameSeq);
    if (opts?.lockForDuePatrol && this.cloudBrowserState.mode === 'INTERACTIVE') {
      return {
        ...this.cloudBrowserState,
        frameSeq: effectiveSeq,
        interactiveAllowed: false,
        message: '即将开始检查，暂不可操作',
        updatedAt: nowIso(),
      };
    }

    return { ...this.cloudBrowserState, frameSeq: effectiveSeq };
  }

  /**
   * 远程页面公共交互内核（供「云端浏览器」与「完整扫码登录交互页」复用，零外部接口变化）
   */
  private async applyRemotePageInteraction(
    page: Page,
    action: CloudBrowserInputAction | WebQrInputAction,
    opts?: { reloadOnRefresh?: boolean; useKeystrokeType?: boolean }
  ): Promise<void> {
    const vp = page.viewportSize() || { width: 1366, height: 880 };
    if (action.type === 'click') {
      const x = Math.max(2, Math.min(vp.width - 2, Math.round(Number(action.x) || 0)));
      const y = Math.max(2, Math.min(vp.height - 2, Math.round(Number(action.y) || 0)));
      await page.mouse.move(x, y);
      await page.mouse.click(x, y);
      await sleep(150);
    } else if (action.type === 'wheel') {
      const x = Math.max(2, Math.min(vp.width - 2, Math.round(Number(action.x) || 0)));
      const y = Math.max(2, Math.min(vp.height - 2, Math.round(Number(action.y) || 0)));
      const dy = Math.max(-2400, Math.min(2400, Math.round(Number(action.deltaY) || 0)));
      await page.mouse.move(x, y);
      await page.mouse.wheel(0, dy);
      await sleep(75);
    } else if (action.type === 'type') {
      const text = String(action.text || '');
      if (text) {
        if (opts?.useKeystrokeType) {
          await page.keyboard.type(text.slice(0, 200), { delay: 40 });
        } else {
          // insertText 完整支持中文字符、标点与表情输入
          await page.keyboard.insertText(text);
        }
        await sleep(90);
      }
    } else if (action.type === 'key') {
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
      if (allowedKeys.has(action.key)) {
        await page.keyboard.press(action.key);
        await sleep(90);
      }
    } else if (action.type === 'navigate') {
      const safeUrl = sanitizeCloudBrowserUrl(action.url);
      await page.goto(safeUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      await sleep(320);
    } else if (action.type === 'back') {
      await page.goBack({ waitUntil: 'domcontentloaded', timeout: 15_000 }).catch(() => {});
      await sleep(200);
    } else if (action.type === 'refresh' && opts?.reloadOnRefresh) {
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => {});
      await sleep(350);
    }
  }

  async dispatchCloudBrowserInput(
    action: CloudBrowserInputAction
  ): Promise<{ ok: boolean; message?: string; state: CloudBrowserState }> {
    this.lastCloudBrowserPollAt = Date.now();
    if (
      !this.cloudBrowserPage ||
      this.cloudBrowserPage.isClosed() ||
      this.cloudBrowserState.mode !== 'INTERACTIVE' ||
      !this.cloudBrowserState.interactiveAllowed
    ) {
      return {
        ok: false,
        message: '当前正在检查或页面未就绪，暂不可操作',
        state: { ...this.cloudBrowserState },
      };
    }
    if (this.cloudBrowserActionLock) {
      return { ok: false, message: '上一条操作执行中，请稍候', state: { ...this.cloudBrowserState } };
    }

    this.cloudBrowserActionLock = true;
    try {
      const page = this.cloudBrowserPage;
      await page.bringToFront().catch(() => {});
      await this.applyRemotePageInteraction(page, action, { reloadOnRefresh: true });

      // 若后台轮询截图刚好在拍，短暂等待其完成，确保本次操作返回最新操作后的画面
      for (let w = 0; w < 6 && this.cloudBrowserShotInFlight; w++) {
        await sleep(60);
      }
      if (this.cloudBrowserPage && !this.cloudBrowserPage.isClosed()) {
        await this.captureCloudBrowserFrame(this.cloudBrowserPage);
      }
      return { ok: true, state: { ...this.cloudBrowserState } };
    } catch (err) {
      return {
        ok: false,
        message: `操作失败：${err instanceof Error ? err.message : String(err)}`,
        state: { ...this.cloudBrowserState },
      };
    } finally {
      this.cloudBrowserActionLock = false;
    }
  }

  /**
   * 将前端选中的本地图片通过内存直传至小红书图文发布页的文件上传框（全程不写入云服务器磁盘）。
   */
  async uploadCloudBrowserFiles(
    files: CloudBrowserUploadFile[]
  ): Promise<{ ok: boolean; message: string; uploadedCount?: number; state: CloudBrowserState }> {
    this.lastCloudBrowserPollAt = Date.now();
    if (
      !this.cloudBrowserPage ||
      this.cloudBrowserPage.isClosed() ||
      this.cloudBrowserState.mode !== 'INTERACTIVE' ||
      !this.cloudBrowserState.interactiveAllowed
    ) {
      return {
        ok: false,
        message: '当前正在检查或页面未就绪，暂不可上传',
        state: { ...this.cloudBrowserState },
      };
    }
    if (!files || files.length === 0) {
      return { ok: false, message: '请选择要上传的图片', state: { ...this.cloudBrowserState } };
    }
    if (this.cloudBrowserActionLock) {
      return { ok: false, message: '浏览器正忙，请稍候重试', state: { ...this.cloudBrowserState } };
    }

    this.cloudBrowserActionLock = true;
    try {
      const page = this.cloudBrowserPage;
      if (!isCloudBrowserPublishPageUrl(page.url())) {
        return {
          ok: false,
          message: '请先点击「发帖」进入图文发布页后再上传图片',
          state: { ...this.cloudBrowserState },
        };
      }
      const targetInput = await this.findImageFileInputOnPage(page);
      if (!targetInput) {
        return {
          ok: false,
          message: '当前页面未检测到图片上传入口，请先点击「发帖」并确认处于上传图文页后再试',
          state: { ...this.cloudBrowserState },
        };
      }

      const allowMultiple = await targetInput
        .evaluate((el) => Boolean((el as HTMLInputElement).multiple))
        .catch(() => false);
      const payload = (allowMultiple ? files : [files[0]]).map((f) => ({
        name: f.name,
        mimeType: f.mimeType,
        buffer: f.buffer,
      }));
      await targetInput.setInputFiles(payload);
      await sleep(950);
      await this.captureCloudBrowserFrame(page, 52, true);

      const noteMsg =
        !allowMultiple && files.length > 1
          ? `当前上传框仅支持单图，已先上传第 1 张（${payload[0].name}），可再次上传其余图片`
          : `已上传 ${payload.length} 张图片到页面，请在画面中继续编辑标题/正文并发布`;
      return {
        ok: true,
        message: noteMsg,
        uploadedCount: payload.length,
        state: { ...this.cloudBrowserState },
      };
    } catch (err) {
      return {
        ok: false,
        message: `上传失败：${err instanceof Error ? err.message : String(err)}`,
        state: { ...this.cloudBrowserState },
      };
    } finally {
      this.cloudBrowserActionLock = false;
    }
  }

  async closeCloudBrowser(): Promise<CloudBrowserState> {
    this.cloudBrowserOpenRequested = false;
    this.cloudBrowserResumeAfterPatrol = false;
    this.cloudBrowserYieldRequested = true;
    this.clearCloudBrowserInactivityTimer();
    if (this.cloudBrowserOpenPromise) {
      await this.cloudBrowserOpenPromise.catch(() => {});
    }
    await this.releaseInteractiveCloudBrowserContext();
    this.cloudBrowserFrameBuf = null;
    this.cloudBrowserState = {
      active: false,
      mode: 'CLOSED',
      interactiveAllowed: false,
      currentUrl: this.cloudBrowserLastUrl,
      message: '已关闭云端浏览器',
      frameSeq: 0,
      viewportWidth: 1366,
      viewportHeight: 880,
      canUploadPost: false,
      updatedAt: nowIso(),
    };
    return { ...this.cloudBrowserState };
  }

  private async launchContext(forceHeaded = false, forceHeadless = false): Promise<BrowserContext> {
    ensureAllDirectories();
    const useHeadless = forceHeadless
      ? true
      : isHeadlessServerEnv()
      ? true
      : forceHeaded
      ? false
      : Boolean(this.config.headless);
    const launchArgs = [
      '--disable-blink-features=AutomationControlled',
      '--no-default-browser-check',
      '--no-first-run',
      '--window-size=1366,880',
    ];
    if (process.platform === 'linux') {
      launchArgs.push(
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu'
      );
    }
    if (useHeadless) {
      launchArgs.unshift('--headless=new');
    }

    const executablePath = (this.config.chromeExecutablePath || '').trim() || undefined;
    const context = await chromium.launchPersistentContext(BROWSER_PROFILE_DIR, {
      ...(executablePath ? { executablePath } : {}),
      headless: useHeadless,
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36',
      viewport: { width: 1366, height: 880 },
      locale: 'zh-CN',
      timezoneId: 'Asia/Shanghai',
      args: launchArgs,
    });

    await context.addInitScript(() => {
      Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
      const w = window as unknown as Record<string, any>;
      if (!w.chrome) {
        w.chrome = { runtime: {} };
      }
    });

    return context;
  }

  private async checkPageLoggedIn(page: Page): Promise<{ loggedIn: boolean; nickname: string }> {
    try {
      return await page.evaluate(() => {
        const unwrap = (v: any): any => {
          if (!v || typeof v !== 'object') return v;
          if ('_rawValue' in v) return v._rawValue;
          if ('_value' in v) return v._value;
          return v;
        };
        const w = window as unknown as Record<string, any>;
        const userState = unwrap(w.__INITIAL_STATE__?.user) || {};
        const loggedInFlag = unwrap(userState.loggedIn);
        const info = unwrap(userState.userInfo) || {};
        const hasRealIdentity = Boolean(info && info.redId && !info.guest);
        const loginModal = document.querySelector('.login-container, .login-modal');
        const sideProfileLink = document.querySelector(
          '.user.side-bar-component, a[href*="/user/profile/"] .channel'
        );
        return {
          loggedIn:
            (loggedInFlag === true || (hasRealIdentity && Boolean(sideProfileLink))) &&
            !loginModal,
          nickname: String(info?.nickname || ''),
        };
      });
    } catch {
      return { loggedIn: false, nickname: '' };
    }
  }

  private async captureLoginQrDataUrl(page: Page): Promise<string | null> {
    const selectors = [
      '.login-container',
      '.login-modal',
      '.qrcode-img',
      '[class*="qrcode"]',
    ];
    for (const sel of selectors) {
      try {
        const loc = page.locator(sel).first();
        if (await loc.isVisible({ timeout: 600 })) {
          const box = await loc.boundingBox();
          if (box && box.width >= 120 && box.height >= 120) {
            const buf = await loc.screenshot({ type: 'png' });
            return `data:image/png;base64,${buf.toString('base64')}`;
          }
        }
      } catch {
        // try next selector
      }
    }
    try {
      const buf = await page.screenshot({
        type: 'png',
        clip: { x: 240, y: 110, width: 880, height: 640 },
      });
      return `data:image/png;base64,${buf.toString('base64')}`;
    } catch {
      return null;
    }
  }

  private async captureFullLoginPageDataUrl(page: Page): Promise<string | null> {
    try {
      const buf = await page.screenshot({
        type: 'jpeg',
        quality: 78,
      });
      return `data:image/jpeg;base64,${buf.toString('base64')}`;
    } catch {
      return null;
    }
  }

  async setWebQrInteractiveMode(enabled: boolean): Promise<WebQrLoginState> {
    this.lastWebQrPollAt = Date.now();
    this.qrInteractiveMode = Boolean(enabled);
    this.webQrState = {
      ...this.webQrState,
      interactiveMode: this.qrInteractiveMode,
      updatedAt: nowIso(),
    };
    if (this.qrInteractiveMode && this.activeQrPage && !this.qrActionLock) {
      this.qrActionLock = true;
      try {
        this.qrDeadlineMs = Math.max(this.qrDeadlineMs, Date.now() + 2 * 60_000);
        const fullShot = await this.captureFullLoginPageDataUrl(this.activeQrPage);
        if (fullShot) {
          this.webQrState = {
            ...this.webQrState,
            fullImageDataUrl: fullShot,
            updatedAt: nowIso(),
          };
        }
      } finally {
        this.qrActionLock = false;
      }
    }
    return this.getWebQrLoginState();
  }

  async dispatchWebQrInput(action: WebQrInputAction): Promise<{
    ok: boolean;
    message?: string;
    inputFocused?: boolean;
    state: WebQrLoginState;
  }> {
    this.lastWebQrPollAt = Date.now();
    if (!this.webQrState.active || !this.activeQrPage) {
      return {
        ok: false,
        message: '当前没有活跃的网页登录会话，请先点击获取二维码',
        state: this.getWebQrLoginState(),
      };
    }
    if (this.qrActionLock) {
      return {
        ok: false,
        message: '正在处理上一次操作，请稍候',
        state: this.getWebQrLoginState(),
      };
    }

    this.qrActionLock = true;
    const page = this.activeQrPage;
    let inputFocused = false;
    try {
      this.qrDeadlineMs = Math.max(this.qrDeadlineMs, Date.now() + 2 * 60_000);
      await this.applyRemotePageInteraction(page, action, {
        reloadOnRefresh: false,
        useKeystrokeType: true,
      });
      if (action.type === 'click') {
        inputFocused = await page
          .evaluate(() => {
            const el = document.activeElement as HTMLElement | null;
            if (!el) return false;
            const tag = el.tagName;
            return tag === 'INPUT' || tag === 'TEXTAREA' || el.isContentEditable;
          })
          .catch(() => false);
      }

      const fullShot = await this.captureFullLoginPageDataUrl(page);
      const qrShot = this.qrInteractiveMode
        ? this.webQrState.qrImageDataUrl
        : await this.captureLoginQrDataUrl(page);
      this.webQrState = {
        ...this.webQrState,
        fullImageDataUrl: fullShot || this.webQrState.fullImageDataUrl,
        qrImageDataUrl: qrShot || this.webQrState.qrImageDataUrl,
        updatedAt: nowIso(),
      };

      return {
        ok: true,
        inputFocused,
        state: this.getWebQrLoginState(),
      };
    } catch (err) {
      return {
        ok: false,
        message: `页面交互失败：${err instanceof Error ? err.message : String(err)}`,
        state: this.getWebQrLoginState(),
      };
    } finally {
      this.qrActionLock = false;
    }
  }

  private async clearXhsCookies(context: BrowserContext): Promise<void> {
    try {
      const state = await context.storageState();
      const keep = (state.cookies || []).filter((c) => {
        const d = (c.domain || '').toLowerCase();
        return !d.includes('xiaohongshu.com') && !d.includes('xhscdn.com');
      });
      await context.clearCookies();
      if (keep.length > 0) {
        await context.addCookies(keep);
      }
    } catch {
      await context.clearCookies().catch(() => {});
    }
  }

  /**
   * 云端无头网页二维码扫码登录：在无桌面 Linux 服务器上截取小红书登录二维码推送至 Web 控制台扫码。
   * 支持取消秒级关闭底层浏览器与 30 秒无心跳自动回收，彻底杜绝退出后锁残留。
   */
  async startWebQrLogin(
    maxWaitMinutes = 3,
    onProgress?: (msg: string) => void,
    onSuccess?: (nickname: string) => void,
    onFinish?: (status: WebQrLoginState['status'], message: string) => void,
    forceRelogin = false
  ): Promise<{ ok: boolean; message: string }> {
    if (this.webQrState.active && !this.qrCancelRequested) {
      this.lastWebQrPollAt = Date.now();
      return { ok: true, message: '网页扫码会话已在运行中' };
    }
    // 若上一轮扫码正处于取消收尾阶段或已失联超时，先等待其完全关闭并释放锁
    if (this.qrRunPromise && (this.qrCancelRequested || this.isWebQrStale())) {
      await this.cancelWebQrLoginAndWait();
    }
    const needCloseCloudBrowser = browserBusy && this.cloudBrowserOwnsLock;
    if (browserBusy && !needCloseCloudBrowser) {
      return { ok: false, message: '当前浏览器正在执行采集任务，请稍候几秒再试' };
    }

    browserBusy = true;
    this.webQrOwnsLock = true;
    if (needCloseCloudBrowser) {
      // 锁的所有权无缝移交给本次网页扫码会话，避免 closeCloudBrowser() 中途提前把 browserBusy 置为 false
      this.cloudBrowserOwnsLock = false;
    }
    this.qrCancelRequested = false;
    this.qrInteractiveMode = false;
    this.qrActionLock = false;
    this.lastWebQrPollAt = Date.now();
    const abortCtrl = new AbortController();
    this.qrAbortController = abortCtrl;
    this.qrDeadlineMs = Date.now() + maxWaitMinutes * 60_000;
    this.ensureWebQrInactivityTimer();
    this.webQrState = {
      active: true,
      status: 'STARTING',
      message: '正在启动无头浏览器获取小红书登录二维码...',
      qrImageDataUrl: null,
      fullImageDataUrl: null,
      viewportWidth: 1366,
      viewportHeight: 880,
      interactiveMode: false,
      updatedAt: nowIso(),
    };

    let qrTask: Promise<void> | null = null;
    qrTask = (async () => {
      let context: BrowserContext | null = null;
      let loggedInNickname: string | null = null;
      try {
        if (needCloseCloudBrowser) {
          await this.closeCloudBrowser();
        }
        if (this.qrCancelRequested) return;
        onProgress?.('正在启动无头浏览器获取登录二维码...');
        context = await this.launchContext(false, true);
        if (this.qrCancelRequested) {
          await context.close().catch(() => {});
          context = null;
          return;
        }
        this.qrContext = context;
        if (forceRelogin) {
          // 触发风控/登录失效后重登：先清空旧的小红书 Cookie，避免 /explore 假已登录导致直接跳过扫码
          await this.clearXhsCookies(context);
        }
        if (this.qrCancelRequested) return;
        const page = context.pages()[0] || (await context.newPage());
        this.activeQrPage = page;
        await page.goto('https://www.xiaohongshu.com/explore', {
          waitUntil: 'domcontentloaded',
          timeout: 45_000,
        });
        await sleepAbortable(2200, abortCtrl.signal);
        if (this.qrCancelRequested) return;

        const initialCheck = forceRelogin
          ? { loggedIn: false, nickname: '' }
          : await this.checkPageLoggedIn(page);
        if (this.qrCancelRequested) return;
        if (initialCheck.loggedIn) {
          this.webQrState = {
            active: false,
            status: 'LOGGED_IN',
            message: `当前会话已登录${initialCheck.nickname ? `（${initialCheck.nickname}）` : ''}，无需重复扫码`,
            qrImageDataUrl: null,
            nickname: initialCheck.nickname,
            updatedAt: nowIso(),
          };
          onProgress?.(this.webQrState.message);
          loggedInNickname = initialCheck.nickname;
          return;
        }

        // 若登录弹窗尚未自动弹出，尝试点击页面上的「登录」按钮唤出二维码
        try {
          const modalVisible = await page
            .locator('.login-container, .login-modal')
            .first()
            .isVisible({ timeout: 1000 });
          if (!modalVisible && !this.qrCancelRequested) {
            const loginBtn = page
              .locator('.login-btn, .side-bar-component button:has-text("登录"), button:has-text("登录")')
              .first();
            if (await loginBtn.isVisible({ timeout: 1500 })) {
              await loginBtn.click().catch(() => {});
              await sleepAbortable(1600, abortCtrl.signal);
            }
          }
        } catch {
          // ignore
        }
        if (this.qrCancelRequested) return;

        const firstQr = await this.captureLoginQrDataUrl(page);
        const firstFull = await this.captureFullLoginPageDataUrl(page);
        if (this.qrCancelRequested) return;
        this.webQrState = {
          active: true,
          status: 'WAITING_SCAN',
          message: '请使用小红书空白号（小号）扫描下方二维码完成登录',
          qrImageDataUrl: firstQr,
          fullImageDataUrl: firstFull,
          viewportWidth: 1366,
          viewportHeight: 880,
          interactiveMode: this.qrInteractiveMode,
          updatedAt: nowIso(),
        };
        onProgress?.(this.webQrState.message);

        this.qrDeadlineMs = Date.now() + maxWaitMinutes * 60_000;
        let lastShotAt = Date.now();

        while (Date.now() < this.qrDeadlineMs && !this.qrCancelRequested) {
          await sleepAbortable(1500, abortCtrl.signal);
          if (this.qrCancelRequested) break;
          if (this.isWebQrStale()) {
            this.qrCancelRequested = true;
            break;
          }
          if (this.qrActionLock) continue;

          const check = await this.checkPageLoggedIn(page);
          if (this.qrCancelRequested) break;
          if (check.loggedIn) {
            await sleepAbortable(1500, abortCtrl.signal);
            this.webQrState = {
              active: false,
              status: 'LOGGED_IN',
              message: `扫码登录成功${check.nickname ? `（${check.nickname}）` : ''}，登录态已保存！`,
              qrImageDataUrl: null,
              fullImageDataUrl: null,
              interactiveMode: false,
              nickname: check.nickname,
              updatedAt: nowIso(),
            };
            onProgress?.(this.webQrState.message);
            loggedInNickname = check.nickname;
            return;
          }

          if (this.qrInteractiveMode) {
            const nextFull = await this.captureFullLoginPageDataUrl(page);
            if (nextFull && !this.qrCancelRequested) {
              this.webQrState = {
                ...this.webQrState,
                fullImageDataUrl: nextFull,
                interactiveMode: true,
                updatedAt: nowIso(),
              };
            }
            lastShotAt = Date.now();
            continue;
          }

          const gate = await this.checkAuthOrCaptchaGate(page);
          if (this.qrCancelRequested) break;
          if (gate.blocked && gate.reason?.includes('滑块')) {
            const shot = await this.captureLoginQrDataUrl(page);
            if (!this.qrCancelRequested) {
              this.webQrState = {
                ...this.webQrState,
                active: true,
                status: 'WAITING_SCAN',
                message: '检测到安全验证，请点击「网页手动操作」完成验证或改用导入 Cookie',
                qrImageDataUrl: shot || this.webQrState.qrImageDataUrl,
                updatedAt: nowIso(),
              };
            }
            lastShotAt = Date.now();
            continue;
          }

          if (Date.now() - lastShotAt >= 6000) {
            try {
              const expired = await page.evaluate(() => {
                const modalTxt =
                  document.querySelector('.login-container, .login-modal')?.textContent || '';
                if (modalTxt.includes('已过期') || modalTxt.includes('失效')) {
                  const refreshBtn = document.querySelector(
                    '.login-container .refresh, .login-modal .refresh, [class*="qrcode"] [class*="refresh"]'
                  ) as HTMLElement | null;
                  refreshBtn?.click();
                  return true;
                }
                return false;
              });
              if (expired) await sleepAbortable(1200, abortCtrl.signal);
            } catch {
              // ignore
            }
            if (this.qrCancelRequested) break;
            const nextQr = await this.captureLoginQrDataUrl(page);
            if (nextQr && !this.qrCancelRequested) {
              this.webQrState = {
                ...this.webQrState,
                qrImageDataUrl: nextQr,
                updatedAt: nowIso(),
              };
            }
            lastShotAt = Date.now();
          }
        }

        if (this.qrCancelRequested) {
          this.webQrState = {
            active: false,
            status: 'CANCELLED',
            message: '已取消网页扫码登录',
            qrImageDataUrl: null,
            fullImageDataUrl: null,
            interactiveMode: false,
            updatedAt: nowIso(),
          };
        } else {
          this.webQrState = {
            active: false,
            status: 'FAILED',
            message: '二维码等待超时，请重新点击获取二维码或改用导入 Cookie',
            qrImageDataUrl: null,
            fullImageDataUrl: null,
            interactiveMode: false,
            updatedAt: nowIso(),
          };
        }
      } catch (err) {
        if (this.qrCancelRequested) {
          this.webQrState = {
            active: false,
            status: 'CANCELLED',
            message: '已取消网页扫码登录',
            qrImageDataUrl: null,
            fullImageDataUrl: null,
            interactiveMode: false,
            updatedAt: nowIso(),
          };
        } else {
          this.webQrState = {
            active: false,
            status: 'FAILED',
            message: `获取登录二维码失败：${err instanceof Error ? err.message : String(err)}`,
            qrImageDataUrl: null,
            fullImageDataUrl: null,
            interactiveMode: false,
            updatedAt: nowIso(),
          };
        }
      } finally {
        this.clearWebQrInactivityTimer();
        this.activeQrPage = null;
        this.qrInteractiveMode = false;
        this.qrActionLock = false;
        if (this.qrAbortController === abortCtrl) {
          this.qrAbortController = null;
        }
        const ctxToClose = this.qrContext || context;
        this.qrContext = null;
        if (ctxToClose) {
          await ctxToClose.close().catch(() => {});
        }
        if (this.webQrOwnsLock) {
          this.webQrOwnsLock = false;
          browserBusy = false;
        }
        if (this.qrRunPromise === qrTask) {
          this.qrRunPromise = null;
        }
        // 严格等待浏览器关闭落盘并释放 browserBusy 后再触发 resume 回调，避免抢锁冲突
        if (loggedInNickname !== null) {
          onSuccess?.(loggedInNickname);
        }
        onFinish?.(this.webQrState.status, this.webQrState.message);
      }
    })();

    this.qrRunPromise = qrTask;
    return { ok: true, message: '已开始获取小红书登录二维码，请稍候 3–5 秒...' };
  }

  /**
   * 导出当前本地 browser-profile 中的小红书登录态 Cookie（用于本地登录后一键迁移到云服务器）
   */
  async exportSessionCookies(): Promise<{
    ok: boolean;
    message?: string;
    cookieCount?: number;
    exportedAt?: string;
    cookies?: Cookie[];
  }> {
    await this.releaseIdleInteractiveLocks();
    if (browserBusy) {
      return { ok: false, message: '当前浏览器正在执行任务，请稍候再试' };
    }
    browserBusy = true;
    let context: BrowserContext | null = null;
    try {
      context = await this.launchContext(false, true);
      const state = await context.storageState();
      const xhsCookies = (state.cookies || []).filter((c) => {
        const d = (c.domain || '').toLowerCase();
        return d.includes('xiaohongshu.com') || d.includes('xhscdn.com');
      });
      if (xhsCookies.length === 0) {
        return {
          ok: false,
          message: '当前尚未检测到小红书登录 Cookie，请先完成一次扫码登录',
        };
      }
      return {
        ok: true,
        cookieCount: xhsCookies.length,
        exportedAt: nowIso(),
        cookies: xhsCookies,
      };
    } catch (err) {
      return {
        ok: false,
        message: `导出 Cookie 失败：${err instanceof Error ? err.message : String(err)}`,
      };
    } finally {
      if (context) {
        await context.close().catch(() => {});
      }
      browserBusy = false;
    }
  }

  /**
   * 导入小红书登录态 Cookie 到当前环境 storage/browser-profile 并立即验证登录态
   */
  async importSessionCookies(rawInput: string): Promise<{
    ok: boolean;
    loggedIn?: boolean;
    nickname?: string;
    cookieCount?: number;
    message: string;
  }> {
    const cookies = parseImportedCookiesInput(rawInput);
    if (cookies.length === 0) {
      return {
        ok: false,
        message: '未能解析到有效的小红书 Cookie，请粘贴本系统导出的 JSON 或浏览器 Cookie 字符串',
      };
    }
    await this.releaseIdleInteractiveLocks();
    if (browserBusy) {
      return { ok: false, message: '当前浏览器正在执行任务，请稍候再试' };
    }
    browserBusy = true;
    let context: BrowserContext | null = null;
    try {
      context = await this.launchContext(false, true);
      // 先清空旧的失效/风控残留小红书 Cookie，再写入新导入的干净登录态
      await this.clearXhsCookies(context);
      await context.addCookies(cookies);
      const page = context.pages()[0] || (await context.newPage());
      await page.goto('https://www.xiaohongshu.com/explore', {
        waitUntil: 'domcontentloaded',
        timeout: 35_000,
      });
      await sleep(2200);
      const check = await this.checkPageLoggedIn(page);
      return {
        ok: true,
        loggedIn: check.loggedIn,
        nickname: check.nickname,
        cookieCount: cookies.length,
        message: check.loggedIn
          ? `已成功导入 ${cookies.length} 条 Cookie 并验证登录有效${check.nickname ? `（${check.nickname}）` : ''}！`
          : `已写入 ${cookies.length} 条 Cookie，但页面暂未识别为已登录（可能 Cookie 已过期或需先在本地刷新）`,
      };
    } catch (err) {
      return {
        ok: false,
        message: `导入 Cookie 失败：${err instanceof Error ? err.message : String(err)}`,
      };
    } finally {
      if (context) {
        await context.close().catch(() => {});
      }
      browserBusy = false;
    }
  }

  /**
   * 打开可视化浏览器供用户扫码登录小红书，不主动破解任何验证码，人工完成后自动落盘登录态
   */
  async openLoginSession(
    maxWaitMinutes = 5,
    onProgress?: (msg: string) => void
  ): Promise<{ ok: boolean; message: string }> {
    await this.releaseIdleInteractiveLocks();
    if (browserBusy) {
      return { ok: false, message: '当前浏览器正在执行采集任务，请稍候再试' };
    }
    browserBusy = true;
    let context: BrowserContext | null = null;

    try {
      onProgress?.('正在启动 Chrome 浏览器打开小红书登录页...');
      context = await this.launchContext(true);
      const page = context.pages()[0] || (await context.newPage());
      const targetUrl = this.config.targetProfileUrl || 'https://www.xiaohongshu.com/explore';
      await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 45_000 });

      onProgress?.(
        '请在弹出的 Chrome 窗口中扫码登录小红书；登录成功后请直接关闭该浏览器窗口即可完成保存...'
      );

      const deadline = Date.now() + maxWaitMinutes * 60_000;
      let loggedInDetected = false;
      let notifiedSuccess = false;

      while (Date.now() < deadline) {
        if (context.pages().length === 0 || page.isClosed()) {
          break;
        }
        try {
          const check = await page.evaluate(() => {
            const unwrap = (v: any): any => {
              if (!v || typeof v !== 'object') return v;
              if ('_rawValue' in v) return v._rawValue;
              if ('_value' in v) return v._value;
              return v;
            };
            const w = window as unknown as Record<string, any>;
            const userState = unwrap(w.__INITIAL_STATE__?.user) || {};
            const loggedInFlag = unwrap(userState.loggedIn);
            const info = unwrap(userState.userInfo) || {};
            const hasRealIdentity = Boolean(info && info.redId && !info.guest);
            const loginModal = document.querySelector('.login-container, .login-modal');
            const sideProfileLink = document.querySelector(
              '.user.side-bar-component, a[href*="/user/profile/"] .channel'
            );
            return {
              loggedIn:
                (loggedInFlag === true || (hasRealIdentity && Boolean(sideProfileLink))) &&
                !loginModal,
              nickname: String(info?.nickname || ''),
            };
          });

          if (check.loggedIn) {
            loggedInDetected = true;
            if (!notifiedSuccess) {
              notifiedSuccess = true;
              onProgress?.(
                `已检测到账号${check.nickname ? `「${check.nickname}」` : ''}登录成功！现在可以直接关闭弹出的浏览器窗口以保存会话。`
              );
            }
          }
        } catch {
          // 页面跳转期间忽略单次检测异常
        }
        await sleep(1500);
      }

      await context.close().catch(() => {});
      context = null;
      return {
        ok: true,
        message: loggedInDetected
          ? '登录状态已成功保存至本地 storage/browser-profile'
          : '浏览器已关闭，当前会话缓存已保存',
      };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      };
    } finally {
      if (context) {
        await context.close().catch(() => {});
      }
      browserBusy = false;
    }
  }

  /**
   * 核心采集方法：
   * - BASELINE（首次运行）：全量下拉加载目标主页所有历史笔记 + 逐篇进入详情抓取高清多图、正文、全量评论与回复
   * - PATROL（常规/高频巡视）：主页巡检 + 新增/变动/近期前 N 篇详情与评论检查 + 消失笔记精准验删
   * - FULL_AUDIT（全量对账）：全量下拉全部笔记目录 + 校验删帖与旧帖新评
   * - MIDNIGHT_RECONCILE（次日0点复核）：专门刷新前一天发布的笔记与活跃评论，提取「昨天 HH:mm」精确时间
   */
  async collect(options: CollectOptions): Promise<CollectResult> {
    if (!this.config.targetProfileUrl) {
      return { status: 'ERROR', reason: '尚未配置目标小红书主页链接 (targetProfileUrl)' };
    }
    if (options.signal?.aborted) {
      return { status: 'ABORTED', reason: '已手动停止当前检查' };
    }
    if (browserBusy) {
      return { status: 'ERROR', reason: '浏览器正在被占用（可能正在扫码登录或上一轮未结束）' };
    }

    browserBusy = true;
    let context: BrowserContext | null = null;
    const onAbort = () => {
      if (context) {
        const ctxToClose = context;
        context = null;
        void ctxToClose.close().catch(() => {});
      }
    };
    options.signal?.addEventListener('abort', onAbort, { once: true });

    try {
      options.onProgress?.(`正在启动浏览器（模式：${options.mode}）...`);
      context = await this.launchContext(false);
      if (options.signal?.aborted) {
        return { status: 'ABORTED', reason: '已手动停止当前检查' };
      }
      const page = context.pages()[0] || (await context.newPage());
      this.activeCollectPage = page;

      // 网络拦截缓存池（严格限定仅收集被监控目标账号本人的笔记）
      const expectedTargetUid = extractUserIdFromProfileUrl(this.config.targetProfileUrl);
      let catalogPhaseFinished = false;
      const apiNotesMap = new Map<string, NoteSnapshot>();
      const apiNoteDetailMap = new Map<string, Partial<NoteSnapshot>>();
      const apiCommentsByNote = new Map<string, Map<string, CommentSnapshot>>();
      const rootCommentHasMoreMap = new Map<string, boolean>();
      const unexpandedSubCommentRootsByNote = new Map<string, Set<string>>();
      let userPostedHasMore = true;
      let userPostedResponseSeen = false;

      const ensureCommentBucket = (noteId: string): Map<string, CommentSnapshot> => {
        let bucket = apiCommentsByNote.get(noteId);
        if (!bucket) {
          bucket = new Map();
          apiCommentsByNote.set(noteId, bucket);
        }
        return bucket;
      };

      const onResponse = async (res: Response) => {
        const url = res.url();
        if (!url.includes('/api/sns/web/')) return;
        if (res.status() !== 200) return;

        try {
          if (url.includes('/api/sns/web/v1/user_posted')) {
            // 主页目录扫描阶段结束后（如后续进入评论者主页提取小红书号时），绝不拦截保存他人笔记！
            if (catalogPhaseFinished) return;
            if (expectedTargetUid) {
              try {
                const uObj = new URL(url);
                const reqUid = uObj.searchParams.get('user_id') || '';
                if (reqUid && reqUid !== expectedTargetUid) return;
              } catch {
                // ignore
              }
            }

            const json = (await res.json()) as {
              success?: boolean;
              data?: { has_more?: boolean; notes?: Array<Record<string, any>> };
            };
            if (json?.data) {
              userPostedResponseSeen = true;
              if (typeof json.data.has_more === 'boolean') {
                userPostedHasMore = json.data.has_more;
              }
              for (const item of json.data.notes || []) {
                const authorUid = String(item.user?.user_id || item.user?.userId || '').trim();
                if (expectedTargetUid && authorUid && authorUid !== expectedTargetUid) {
                  continue;
                }
                const noteId = String(item.note_id || item.id || '').trim();
                if (!noteId) continue;
                const liked = parseXhsCount(item.interact_info?.liked_count ?? 0);
                const coverUrl = normalizeUrl(
                  item.cover?.url_default ||
                    item.cover?.info_list?.[0]?.url ||
                    item.cover?.url ||
                    ''
                );
                const prev = apiNotesMap.get(noteId);
                apiNotesMap.set(noteId, {
                  noteId,
                  xsecToken: String(item.xsec_token || prev?.xsecToken || ''),
                  title: String(item.display_title || item.title || prev?.title || '').trim(),
                  desc: prev?.desc || '',
                  noteType: String(item.type || prev?.noteType || 'normal'),
                  publishedAt: prev?.publishedAt ?? parseTimestampMs(item.time),
                  updatedAt: prev?.updatedAt ?? parseTimestampMs(item.last_update_time),
                  renderedTimeText: prev?.renderedTimeText || '',
                  ipLocation: prev?.ipLocation || '',
                  likedRaw: liked.raw,
                  likedNum: liked.num,
                  collectedRaw: prev?.collectedRaw || '0',
                  collectedNum: prev?.collectedNum || 0,
                  commentRaw: prev?.commentRaw || '0',
                  commentNum: prev?.commentNum || 0,
                  coverUrl: coverUrl || prev?.coverUrl || '',
                  imageUrls: prev?.imageUrls || (coverUrl ? [coverUrl] : []),
                  detailLoaded: prev?.detailLoaded || false,
                });
              }
            }
          } else if (url.includes('/api/sns/web/v1/feed')) {
            const json = (await res.json()) as {
              data?: { items?: Array<{ id?: string; note_card?: Record<string, any> }> };
            };
            for (const item of json?.data?.items || []) {
              const card = item.note_card;
              const noteId = String(card?.note_id || item.id || '').trim();
              if (!noteId || !card) continue;

              const liked = parseXhsCount(card.interact_info?.liked_count ?? 0);
              const collected = parseXhsCount(card.interact_info?.collected_count ?? 0);
              const commentCnt = parseXhsCount(card.interact_info?.comment_count ?? 0);

              const imgs: string[] = [];
              for (const img of card.image_list || []) {
                const u = normalizeUrl(
                  img.url_default || img.info_list?.[0]?.url || img.url || ''
                );
                if (u) imgs.push(u);
              }

              apiNoteDetailMap.set(noteId, {
                noteId,
                title: String(card.title || '').trim(),
                desc: String(card.desc || '').trim(),
                noteType: String(card.type || 'normal'),
                publishedAt: parseTimestampMs(card.time),
                updatedAt: parseTimestampMs(card.last_update_time),
                ipLocation: normalizeIpLocation(card.ip_location || card.ipLocation || ''),
                likedRaw: liked.raw,
                likedNum: liked.num,
                collectedRaw: collected.raw,
                collectedNum: collected.num,
                commentRaw: commentCnt.raw,
                commentNum: commentCnt.num,
                coverUrl: imgs[0] || '',
                imageUrls: imgs,
                detailLoaded: true,
              });
            }
          } else if (
            url.includes('/api/sns/web/v2/comment/page') ||
            url.includes('/api/sns/web/v2/comment/sub/page')
          ) {
            const uObj = new URL(url);
            const queryNoteId = uObj.searchParams.get('note_id') || '';
            const queryRootId = uObj.searchParams.get('root_comment_id') || null;
            const json = (await res.json()) as {
              data?: { has_more?: boolean; comments?: Array<Record<string, unknown>> };
            };
            if (url.includes('/api/sns/web/v2/comment/page') && queryNoteId) {
              rootCommentHasMoreMap.set(queryNoteId, Boolean(json?.data?.has_more));
            }
            if (
              url.includes('/api/sns/web/v2/comment/sub/page') &&
              queryNoteId &&
              queryRootId &&
              json?.data?.has_more === false
            ) {
              unexpandedSubCommentRootsByNote.get(queryNoteId)?.delete(queryRootId);
            }
            for (const rawC of json?.data?.comments || []) {
              const isSubPage = url.includes('/sub/page');
              const parsed = parseApiCommentItem(
                rawC,
                queryNoteId,
                isSubPage ? queryRootId : null
              );
              if (parsed.root && parsed.root.noteId) {
                const bucket = ensureCommentBucket(parsed.root.noteId);
                bucket.set(parsed.root.commentId, parsed.root);
                for (const sub of parsed.subs) {
                  bucket.set(sub.commentId, sub);
                }
                if (!isSubPage) {
                  const subCount = parseXhsCount(
                    rawC.sub_comment_count ?? rawC.subCommentCount ?? 0
                  ).num;
                  const subHasMore =
                    Boolean(rawC.sub_comment_has_more ?? rawC.subCommentHasMore) ||
                    subCount > parsed.subs.length;
                  if (subHasMore) {
                    let pendingSet = unexpandedSubCommentRootsByNote.get(parsed.root.noteId);
                    if (!pendingSet) {
                      pendingSet = new Set();
                      unexpandedSubCommentRootsByNote.set(parsed.root.noteId, pendingSet);
                    }
                    pendingSet.add(parsed.root.commentId);
                  }
                }
              }
            }
          }
        } catch {
          // 忽略非 JSON 或局部解析错误
        }
      };

      page.on('response', onResponse);

      // 1. 访问目标用户个人主页
      options.onProgress?.('正在打开目标小红书主页...');
      await page.goto(this.config.targetProfileUrl, {
        waitUntil: 'domcontentloaded',
        timeout: 45_000,
      });
      await sleepAbortable(randomBetween(2200, 3400), options.signal);
      if (options.signal?.aborted) {
        return { status: 'ABORTED', reason: '已手动停止当前检查' };
      }

      // 等待首屏作品接口或 DOM 笔记卡片/空态渲染完成（解决仅 1 篇笔记或网络略慢时误判为 0 篇的问题）
      let domExplicitEmpty = false;
      for (let waitRound = 0; waitRound < 12; waitRound++) {
        if (options.signal?.aborted) {
          return { status: 'ABORTED', reason: '已手动停止当前检查' };
        }
        if (apiNotesMap.size > 0 || userPostedResponseSeen) break;
        const pageState = await page.evaluate(() => {
          const cardsCount = document.querySelectorAll('section.note-item').length;
          const emptyTxt =
            document.querySelector('.empty-container, .no-data, [class*="empty"]')?.textContent ||
            '';
          const bodyTxt = document.body?.innerText || '';
          const isExplicitEmpty =
            /还没有发布|暂无笔记|暂未发布|还没有笔记/.test(emptyTxt) ||
            /TA\s*还没有发布笔记|还没有发布过笔记/.test(bodyTxt);
          return { cardsCount, isExplicitEmpty };
        });
        if (pageState.cardsCount > 0) break;
        if (pageState.isExplicitEmpty) {
          domExplicitEmpty = true;
          break;
        }
        await sleepAbortable(400, options.signal);
      }
      if (options.signal?.aborted) {
        return { status: 'ABORTED', reason: '已手动停止当前检查' };
      }

      // 2. 检测是否遇到登录弹窗或安全验证拦截（绝不自动绕过验证码，立即挂起通知人工处理）
      const authGate = await this.checkAuthOrCaptchaGate(page);
      if (authGate.blocked) {
        return {
          status: 'NEEDS_AUTH_OR_VERIFY',
          reason: authGate.reason,
        };
      }

      // 3. 提取账号主页资料与首屏笔记
      const initialProfileAndNotes = await this.extractProfileAndInitialNotes(page);
      if (!initialProfileAndNotes.profile || !initialProfileAndNotes.profile.userId) {
        const fallbackId = extractUserIdFromProfileUrl(this.config.targetProfileUrl);
        if (!fallbackId) {
          return {
            status: 'NEEDS_AUTH_OR_VERIFY',
            reason: '未能解析到目标账号资料，可能登录态已失效或触发访问限制，请扫码登录后重试',
          };
        }
      }

      for (const n of initialProfileAndNotes.notes) {
        if (!apiNotesMap.has(n.noteId)) {
          apiNotesMap.set(n.noteId, n);
        } else {
          const existing = apiNotesMap.get(n.noteId)!;
          if (!existing.xsecToken && n.xsecToken) existing.xsecToken = n.xsecToken;
          if (!existing.title && n.title) existing.title = n.title;
          if (!existing.coverUrl && n.coverUrl) existing.coverUrl = n.coverUrl;
        }
      }
      if (typeof initialProfileAndNotes.hasMore === 'boolean') {
        userPostedHasMore = initialProfileAndNotes.hasMore;
      }

      // 4. 下拉加载作品目录：真实鼠标滚轮变速无序下滑 + 偶尔回滑，完整加载账号全部笔记！
      const needFullScroll = !(
        options.mode === 'MIDNIGHT_RECONCILE' && Boolean(options.priorityInspectNoteIds?.length)
      );
      const maxScrollSteps = needFullScroll ? 180 : 6;
      let unchangedRounds = 0;
      let prevCount = apiNotesMap.size;
      const profileMouseAnchor = await this.moveMouseIntoArea(page, null, options.signal);

      for (let step = 0; step < maxScrollSteps; step++) {
        if (options.signal?.aborted) {
          return { status: 'ABORTED', reason: '已手动停止当前检查' };
        }
        if (!userPostedHasMore && step >= 1) break;

        const scrollBefore = await page
          .evaluate(() => ({ y: window.scrollY, vh: window.innerHeight || 820 }))
          .catch(() => ({ y: 0, vh: 820 }));
        const targetStepPx = Math.max(
          320,
          Math.floor(scrollBefore.vh * (0.48 + Math.random() * 0.52))
        );
        await this.humanWheelScroll(page, {
          totalDeltaY: targetStepPx,
          signal: options.signal,
          allowBackScroll: step >= 1,
          anchor: profileMouseAnchor,
        });
        if (options.signal?.aborted) {
          return { status: 'ABORTED', reason: '已手动停止当前检查' };
        }

        // 若个别页面未响应顶层 wheel，兜底补一次随机幅度滚动确保能顺利到达底部
        const scrollAfterY = await page.evaluate(() => window.scrollY).catch(() => scrollBefore.y);
        if (scrollAfterY <= scrollBefore.y + 20) {
          const fallbackPx = Math.max(300, Math.floor(scrollBefore.vh * (0.55 + Math.random() * 0.35)));
          await page
            .evaluate((dy: number) => {
              window.scrollBy({ top: dy, behavior: 'smooth' });
            }, fallbackPx)
            .catch(() => {});
        }

        const pauseMs =
          Math.random() < 0.16 ? randomBetween(1900, 2900) : randomBetween(850, 1750);
        await sleepAbortable(pauseMs, options.signal);
        if (options.signal?.aborted) {
          return { status: 'ABORTED', reason: '已手动停止当前检查' };
        }

        // 同步扫描 DOM 中的笔记卡片补充 xsecToken 与基础信息
        const domCards = await this.extractVisibleNoteCardsFromDom(page);
        for (const c of domCards) {
          const prev = apiNotesMap.get(c.noteId);
          if (!prev) {
            apiNotesMap.set(c.noteId, c);
          } else {
            if (!prev.xsecToken && c.xsecToken) prev.xsecToken = c.xsecToken;
            if (!prev.title && c.title) prev.title = c.title;
            if (!prev.coverUrl && c.coverUrl) prev.coverUrl = c.coverUrl;
          }
        }

        const reachedBottom = await page.evaluate(() => {
          const endEl = document.querySelector('.feeds-end, .no-more, [class*="end-container"]');
          const atBottom =
            window.innerHeight + window.scrollY >= document.body.scrollHeight - 120;
          return Boolean(endEl) || atBottom;
        });

        if (apiNotesMap.size === prevCount) {
          unchangedRounds++;
        } else {
          unchangedRounds = 0;
          prevCount = apiNotesMap.size;
          options.onProgress?.(`已加载主页笔记 ${apiNotesMap.size} 篇...`);
        }

        if (
          (userPostedResponseSeen && !userPostedHasMore) ||
          (apiNotesMap.size > 0 && reachedBottom && unchangedRounds >= 2) ||
          (domExplicitEmpty && unchangedRounds >= 1) ||
          unchangedRounds >= 4
        ) {
          break;
        }
      }

      const isFullCatalogScan = userPostedResponseSeen
        ? !userPostedHasMore || (needFullScroll && unchangedRounds >= 2)
        : domExplicitEmpty || (apiNotesMap.size > 0 && needFullScroll && unchangedRounds >= 2);

      // 防护：首次建档时如果既没收到作品列表接口、又没见到空态提示、且账号已有赞藏却抓到 0 篇，视为页面未加载完，稍后重试而非锁定空基线
      if (
        options.mode === 'BASELINE' &&
        apiNotesMap.size === 0 &&
        !userPostedResponseSeen &&
        !domExplicitEmpty &&
        (initialProfileAndNotes.profile?.interactionNum || 0) > 0
      ) {
        return {
          status: 'ERROR',
          reason: '主页作品列表未加载完成（获赞数非零但未抓到笔记），稍后将自动重试首次备份',
        };
      }

      // 锁定目标账号本人的主页作品集合，后续访问任何评论者主页都不会污染此列表
      catalogPhaseFinished = true;
      const catalogNotes = Array.from(apiNotesMap.values());
      const targetNoteIdSet = new Set(catalogNotes.map((n) => n.noteId));

      // 5. 按分层规则选出本轮需要进详情页检查的笔记列表
      const selection = selectNotesToInspect({
        mode: options.mode,
        catalogNotes,
        knownActiveNoteIds: options.knownActiveNoteIds,
        knownNoteSnapshots: options.knownNoteSnapshots,
        knownProfileInteractionNum: options.knownProfileInteractionNum,
        currentProfileInteractionNum: initialProfileAndNotes.profile?.interactionNum,
        knownProfileSummary: options.knownProfileSummary,
        currentProfile: initialProfileAndNotes.profile,
        isFullCatalogScan,
        priorityInspectNoteIds: options.priorityInspectNoteIds,
        burstExtraRecentNotesCount:
          options.burstExtraRecentNotesCount !== undefined
            ? options.burstExtraRecentNotesCount
            : this.config.burstExtraRecentNotes,
      });
      const inspectIds = selection.inspectIds;

      // 6. 逐篇访问选中的笔记详情（保留最新 1–2 篇在前，其余老笔记随机打乱顺序，避免每次死板顺序扫帖）
      const noteComments = new Map<string, NoteCommentsResult>();
      const confirmedUnavailableNoteIds: string[] = [];
      const orderedNotesToInspect = orderNotesForInspection(catalogNotes, inspectIds);
      let idx = 0;
      const totalToInspect = orderedNotesToInspect.length;

      if (totalToInspect === 0) {
        options.onProgress?.(
          options.mode === 'NIGHT_PROFILE'
            ? '夜间模式主页无变动，本轮仅检查主页数据完成'
            : '主页无新变动，本轮仅检查主页 1 页完成'
        );
      } else if (options.mode === 'NIGHT_PROFILE' && selection.escalatedToFull) {
        options.onProgress?.(
          `夜间模式检测到主页数据变动，自动升级检查全部 ${totalToInspect} 篇笔记...`
        );
      }

      for (const note of orderedNotesToInspect) {
        if (options.signal?.aborted) {
          return { status: 'ABORTED', reason: '已手动停止当前检查' };
        }
        idx++;
        options.onProgress?.(
          `正在检查笔记 (${idx}/${totalToInspect})：《${note.title || note.noteId}》`
        );

        const detailRes = await this.inspectSingleNote(
          page,
          note,
          apiNoteDetailMap,
          apiCommentsByNote,
          rootCommentHasMoreMap,
          unexpandedSubCommentRootsByNote,
          options.mode === 'BASELINE' ||
            options.mode === 'FULL_SCAN' ||
            options.mode === 'MIDNIGHT_RECONCILE' ||
            selection.escalatedToFull,
          options.signal
        );

        if (detailRes.aborted || options.signal?.aborted) {
          return { status: 'ABORTED', reason: '已手动停止当前检查' };
        }

        if (detailRes.authBlocked) {
          return {
            status: 'NEEDS_AUTH_OR_VERIFY',
            reason: detailRes.reason || '访问笔记详情时触发登录或安全验证，请人工确认后继续',
          };
        }

        if (detailRes.unavailable) {
          confirmedUnavailableNoteIds.push(note.noteId);
          continue;
        }

        if (detailRes.updatedNote) {
          apiNotesMap.set(note.noteId, detailRes.updatedNote);
        }
        if (detailRes.commentsResult) {
          noteComments.set(note.noteId, detailRes.commentsResult);
        }

        if (idx < totalToInspect) {
          await sleepAbortable(randomBetween(2600, 4800), options.signal);
          if (options.signal?.aborted) {
            return { status: 'ABORTED', reason: '已手动停止当前检查' };
          }
        }
      }

      // 深度采集目标笔记结束后立即卸载网络响应监听器，彻底隔离后续访问评论者主页只读小红书号的操作
      page.off('response', onResponse);

      // 7. 先用本地库 user_red_id_cache 全量校验：已有小红书号（含 UNKNOWN）绝不再进对方主页，仅对全新评论者按需查询
      const cachedRedIds: Record<string, string> = { ...(options.knownUserRedIds || {}) };
      const resolvedUserRedIds: Record<string, string> = {};
      const authorProfile = initialProfileAndNotes.profile;
      if (authorProfile?.userId && authorProfile.redId) {
        cachedRedIds[authorProfile.userId] = authorProfile.redId;
        resolvedUserRedIds[authorProfile.userId] = authorProfile.redId;
      }

      const usersToQuery = selectNewCommentUsersForRedId({
        noteComments,
        knownUserRedIds: cachedRedIds,
        enabled: this.config.fetchCommentUserRedId !== false,
        maxPerRun: this.config.maxCommentUserQueriesPerRun ?? 5,
      });

      for (let i = 0; i < usersToQuery.length; i++) {
        if (options.signal?.aborted) {
          return { status: 'ABORTED', reason: '已手动停止当前检查' };
        }
        const [uid, tok] = usersToQuery[i];
        options.onProgress?.(
          `正在补充新评论者的小红书号 (${i + 1}/${usersToQuery.length})...`
        );
        const redRes = await this.fetchCommentUserRedId(page, uid, tok, options.signal);
        if (options.signal?.aborted) {
          return { status: 'ABORTED', reason: '已手动停止当前检查' };
        }
        if (redRes.authBlocked) break;
        if (redRes.redId) {
          cachedRedIds[uid] = redRes.redId;
          resolvedUserRedIds[uid] = redRes.redId;
        } else if (redRes.notFound) {
          cachedRedIds[uid] = 'UNKNOWN';
          resolvedUserRedIds[uid] = 'UNKNOWN';
        }
        if (i < usersToQuery.length - 1) {
          await sleepAbortable(randomBetween(2000, 3600), options.signal);
        }
      }

      // 将本地缓存与本轮新查到的小红书号统一回填到本轮抓取的评论快照中
      for (const [, bundle] of noteComments) {
        for (const c of bundle.comments) {
          if (c.userId && cachedRedIds[c.userId] && cachedRedIds[c.userId] !== 'UNKNOWN') {
            c.userRedId = cachedRedIds[c.userId];
          }
          if (
            c.targetUserId &&
            cachedRedIds[c.targetUserId] &&
            cachedRedIds[c.targetUserId] !== 'UNKNOWN'
          ) {
            c.targetRedId = cachedRedIds[c.targetUserId];
          }
        }
      }

      // 8. 针对主页目录中消失的本地已知存活笔记，逐一核验是否确实已被删除/隐藏
      if (options.mode !== 'BASELINE' && options.knownActiveNoteIds?.length) {
        const missingIds = options.knownActiveNoteIds.filter((id) => !apiNotesMap.has(id));
        for (const missingId of missingIds) {
          if (options.signal?.aborted) {
            return { status: 'ABORTED', reason: '已手动停止当前检查' };
          }
          options.onProgress?.(`正在核验消失笔记状态 (${missingId})...`);
          const check = await this.verifyMissingNoteUnavailable(page, missingId, options.signal);
          if (options.signal?.aborted) {
            return { status: 'ABORTED', reason: '已手动停止当前检查' };
          }
          if (check === 'UNAVAILABLE') {
            confirmedUnavailableNoteIds.push(missingId);
          }
          await sleepAbortable(randomBetween(1800, 3200), options.signal);
        }
      }

      if (options.signal?.aborted) {
        return { status: 'ABORTED', reason: '已手动停止当前检查' };
      }

      const finalNotes = catalogNotes
        .map((n) => apiNotesMap.get(n.noteId) || n)
        .filter(
          (n) => targetNoteIdSet.has(n.noteId) && !confirmedUnavailableNoteIds.includes(n.noteId)
        );

      return {
        status: 'OK',
        isFullCatalogScan,
        escalatedToFull: selection.escalatedToFull,
        profile: initialProfileAndNotes.profile!,
        notes: finalNotes,
        confirmedUnavailableNoteIds,
        noteComments,
        resolvedUserRedIds,
      };
    } catch (err) {
      if (options.signal?.aborted) {
        return { status: 'ABORTED', reason: '已手动停止当前检查' };
      }
      return {
        status: 'ERROR',
        reason: err instanceof Error ? err.message : String(err),
      };
    } finally {
      options.signal?.removeEventListener('abort', onAbort);
      if (this.cloudBrowserResumeAfterPatrol && this.cloudBrowserOpenRequested && this.livePatrolFrameBuf) {
        // 巡检结束保留最后一帧画面，避免弹出页面选择或跳转期间黑屏/裂图
        this.cloudBrowserFrameBuf = this.livePatrolFrameBuf;
        this.cloudBrowserState = {
          ...this.cloudBrowserState,
          frameSeq: Math.max(this.cloudBrowserState.frameSeq, this.livePatrolFrameSeq),
        };
      }
      this.activeCollectPage = null;
      this.livePatrolFrameBuf = null;
      this.livePatrolFrameUrl = '';
      if (context) {
        await context.close().catch(() => {});
      }
      browserBusy = false;
    }
  }

  private async checkAuthOrCaptchaGate(
    page: Page
  ): Promise<{ blocked: boolean; reason?: string }> {
    const url = page.url();
    if (url.includes('/website-login/captcha') || url.includes('/captcha')) {
      return {
        blocked: true,
        reason: '检测到小红书安全滑块/验证码页面，系统遵循安全规范不自动破解，请打开扫码登录窗口人工完成后恢复',
      };
    }

    const domCheck = await page.evaluate(() => {
      const bodyText = document.body?.innerText || '';
      if (
        bodyText.includes('请完成下方验证后继续') ||
        bodyText.includes('安全限制') ||
        bodyText.includes('访问频次异常')
      ) {
        return { blocked: true, reason: '页面提示访问受限或需要完成人工安全验证' };
      }
      const userNameEl = document.querySelector('.user-name, .user-nickname');
      const loginModal = document.querySelector('.login-container, .login-modal');
      if (loginModal && !userNameEl) {
        return { blocked: true, reason: '检测到小红书登录拦截弹窗，请先扫码登录账号' };
      }
      return { blocked: false };
    });

    return domCheck;
  }

  private async extractProfileAndInitialNotes(page: Page): Promise<{
    profile: ProfileSnapshot | null;
    notes: NoteSnapshot[];
    hasMore?: boolean;
  }> {
    const raw = await page.evaluate((profileUrl: string) => {
      const unwrap = (v: any): any => {
        if (!v || typeof v !== 'object') return v;
        if ('_rawValue' in v) return v._rawValue;
        if ('_value' in v) return v._value;
        return v;
      };

      const w = window as unknown as Record<string, any>;
      const state = w.__INITIAL_STATE__ || {};
      const userState = unwrap(state.user) || {};
      const pageData = unwrap(userState.userPageData) || {};
      const basicInfo = unwrap(pageData.basicInfo) || {};
      const interactions = unwrap(pageData.interactions) || [];

      const urlMatch = profileUrl.match(/\/user\/profile\/([a-zA-Z0-9]+)/);
      const fallbackUid = urlMatch ? urlMatch[1] : '';

      let followsRaw = '0';
      let fansRaw = '0';
      let interactionRaw = '0';

      if (Array.isArray(interactions)) {
        for (const item of interactions) {
          const t = item?.type;
          const cnt = String(item?.count ?? '0');
          if (t === 'follows') followsRaw = cnt;
          else if (t === 'fans') fansRaw = cnt;
          else if (t === 'interaction') interactionRaw = cnt;
        }
      }

      // DOM 兜底读取主页资料
      const domNickname =
        document.querySelector('.user-name')?.textContent?.trim() || '';
      const domRedId =
        document
          .querySelector('.user-redId')
          ?.textContent?.replace(/小红书号[：:\s]*/g, '')
          .trim() || '';
      let domIp =
        document
          .querySelector('.user-IP, [class*="user-IP"], [class*="ip-location"]')
          ?.textContent?.replace(/IP\s*属地[：:\s]*/gi, '')
          .trim() || '';
      if (!domIp) {
        const infoText =
          document.querySelector('.user-info, .info-part, .basic-info')?.textContent || '';
        const ipMatch = infoText.match(/IP\s*属地[：:\s]*([^\s|·\n]+)/i);
        if (ipMatch && ipMatch[1]) {
          domIp = ipMatch[1].trim();
        }
      }
      const domDesc =
        document.querySelector('.user-desc')?.textContent?.trim() || '';
      const domAvatar =
        (document.querySelector('.avatar-wrapper img, .user-image') as HTMLImageElement | null)
          ?.src || '';

      // 提取性别：优先检查 DOM 性别图标与 userPageData.tags（最明确），其次回退 basicInfo.gender
      let domGender = '';
      const genderNodes = Array.from(
        document.querySelectorAll('.user-tags .gender, .user-tags svg use, .user-tags img, [class*="gender"]')
      );
      for (const el of genderNodes) {
        const ref = (
          (el.getAttribute('xlink:href') || '') +
          ' ' +
          (el.getAttribute('href') || '') +
          ' ' +
          (el.getAttribute('src') || '') +
          ' ' +
          (el.getAttribute('class') || '') +
          ' ' +
          (el.textContent || '')
        ).toLowerCase();
        if (ref.includes('female') || ref.includes('女')) {
          domGender = '女';
          break;
        }
        if (ref.includes('male') || ref.includes('男')) {
          domGender = '男';
          break;
        }
      }

      let tagGender = '';
      const tags = unwrap(pageData.tags) || unwrap(basicInfo.tags) || [];
      if (Array.isArray(tags)) {
        for (const t of tags) {
          const iconStr = String(t?.icon || '').toLowerCase();
          const nameStr = String(t?.name || '').trim().toLowerCase();
          if (iconStr.includes('female') || nameStr === '女' || nameStr === 'female') {
            tagGender = '女';
            break;
          }
          if (iconStr.includes('male') || nameStr === '男' || nameStr === 'male') {
            tagGender = '男';
            break;
          }
        }
      }

      if (followsRaw === '0' && fansRaw === '0') {
        const dataItems = Array.from(document.querySelectorAll('.user-interactions > div'));
        for (const el of dataItems) {
          const txt = el.textContent || '';
          const countEl = el.querySelector('.count')?.textContent?.trim() || '0';
          if (txt.includes('关注')) followsRaw = countEl;
          else if (txt.includes('粉丝')) fansRaw = countEl;
          else if (txt.includes('获赞')) interactionRaw = countEl;
        }
      }

      // 提取 __INITIAL_STATE__.user.notes 中的首屏笔记
      const rawNotesRoot = unwrap(userState.notes);
      const flatStateNotes: any[] = Array.isArray(rawNotesRoot)
        ? rawNotesRoot.flatMap((g: any) => (Array.isArray(unwrap(g)) ? unwrap(g) : [unwrap(g)]))
        : [];

      const extractedNotes: Array<{
        noteId: string;
        xsecToken: string;
        title: string;
        noteType: string;
        coverUrl: string;
        likedRaw: string;
      }> = [];

      for (const entry of flatStateNotes) {
        const card = entry?.noteCard || entry;
        const id = String(entry?.id || card?.noteId || card?.note_id || '').trim();
        if (!id) continue;
        extractedNotes.push({
          noteId: id,
          xsecToken: String(entry?.xsecToken || card?.xsecToken || card?.xsec_token || ''),
          title: String(card?.displayTitle || card?.display_title || card?.title || '').trim(),
          noteType: String(card?.type || 'normal'),
          coverUrl: String(
            card?.cover?.urlDefault ||
              card?.cover?.url_default ||
              card?.cover?.infoList?.[0]?.url ||
              ''
          ),
          likedRaw: String(
            card?.interactInfo?.likedCount ?? card?.interact_info?.liked_count ?? '0'
          ),
        });
      }

      return {
        userId: String(basicInfo.userId || basicInfo.user_id || fallbackUid || ''),
        redId: String(basicInfo.redId || basicInfo.red_id || domRedId || ''),
        nickname: String(basicInfo.nickname || domNickname || '未知用户'),
        gender: domGender || tagGender || (basicInfo.gender ?? ''),
        avatar: String(basicInfo.imageb || basicInfo.images || domAvatar || ''),
        desc:
          basicInfo.desc !== undefined && basicInfo.desc !== null
            ? String(basicInfo.desc)
            : domDesc,
        ipLocation: String(basicInfo.ipLocation || basicInfo.ip_location || domIp || ''),
        followsRaw,
        fansRaw,
        interactionRaw,
        extractedNotes,
      };
    }, this.config.targetProfileUrl);

    const domCards = await this.extractVisibleNoteCardsFromDom(page);
    const mergedMap = new Map<string, NoteSnapshot>();

    for (const item of raw.extractedNotes) {
      const liked = parseXhsCount(item.likedRaw);
      const cover = normalizeUrl(item.coverUrl);
      mergedMap.set(item.noteId, {
        noteId: item.noteId,
        xsecToken: item.xsecToken,
        title: item.title,
        desc: '',
        noteType: item.noteType,
        publishedAt: null,
        updatedAt: null,
        renderedTimeText: '',
        ipLocation: '',
        likedRaw: liked.raw,
        likedNum: liked.num,
        collectedRaw: '0',
        collectedNum: 0,
        commentRaw: '0',
        commentNum: 0,
        coverUrl: cover,
        imageUrls: cover ? [cover] : [],
        detailLoaded: false,
      });
    }

    for (const dc of domCards) {
      const existing = mergedMap.get(dc.noteId);
      if (!existing) {
        mergedMap.set(dc.noteId, dc);
      } else {
        if (!existing.xsecToken && dc.xsecToken) existing.xsecToken = dc.xsecToken;
        if (!existing.title && dc.title) existing.title = dc.title;
        if (!existing.coverUrl && dc.coverUrl) existing.coverUrl = dc.coverUrl;
      }
    }

    const follows = parseXhsCount(raw.followsRaw);
    const fans = parseXhsCount(raw.fansRaw);
    const inter = parseXhsCount(raw.interactionRaw);

    const profile: ProfileSnapshot | null = raw.userId
      ? {
          userId: raw.userId,
          redId: raw.redId,
          nickname: normalizeProfileNickname(raw.nickname) || '未知用户',
          gender: normalizeProfileGender(raw.gender),
          avatar: normalizeUrl(raw.avatar),
          desc: normalizeProfileBio(raw.desc),
          ipLocation: normalizeIpLocation(raw.ipLocation),
          followsRaw: follows.raw,
          followsNum: follows.num,
          fansRaw: fans.raw,
          fansNum: fans.num,
          interactionRaw: inter.raw,
          interactionNum: inter.num,
        }
      : null;

    return {
      profile,
      notes: Array.from(mergedMap.values()),
    };
  }

  private async extractVisibleNoteCardsFromDom(page: Page): Promise<NoteSnapshot[]> {
    const rawCards = await page.evaluate(() => {
      const items = Array.from(document.querySelectorAll('section.note-item'));
      const out: Array<{
        noteId: string;
        xsecToken: string;
        title: string;
        coverUrl: string;
        likedRaw: string;
        isVideo: boolean;
      }> = [];

      for (const sec of items) {
        const anchors = Array.from(sec.querySelectorAll('a[href]')) as HTMLAnchorElement[];
        let noteId = '';
        let xsecToken = '';

        for (const a of anchors) {
          const href = a.getAttribute('href') || '';
          const m = href.match(/\/(?:explore|user\/profile\/[^/]+)\/([a-zA-Z0-9]{16,32})/);
          if (m) {
            noteId = m[1];
            const qIdx = href.indexOf('?');
            if (qIdx >= 0) {
              const sp = new URLSearchParams(href.slice(qIdx + 1));
              xsecToken = sp.get('xsec_token') || xsecToken;
            }
          }
        }
        if (!noteId) continue;

        const title = sec.querySelector('.title span, .title')?.textContent?.trim() || '';
        const imgEl = sec.querySelector('img') as HTMLImageElement | null;
        const coverUrl = imgEl?.src || '';
        const likedRaw = sec.querySelector('.like-wrapper .count')?.textContent?.trim() || '0';
        const isVideo = Boolean(sec.querySelector('.play-icon'));

        out.push({ noteId, xsecToken, title, coverUrl, likedRaw, isVideo });
      }
      return out;
    });

    return rawCards.map((c) => {
      const liked = parseXhsCount(c.likedRaw);
      const cover = normalizeUrl(c.coverUrl);
      return {
        noteId: c.noteId,
        xsecToken: c.xsecToken,
        title: c.title,
        desc: '',
        noteType: c.isVideo ? 'video' : 'normal',
        publishedAt: null,
        updatedAt: null,
        renderedTimeText: '',
        ipLocation: '',
        likedRaw: liked.raw,
        likedNum: liked.num,
        collectedRaw: '0',
        collectedNum: 0,
        commentRaw: '0',
        commentNum: 0,
        coverUrl: cover,
        imageUrls: cover ? [cover] : [],
        detailLoaded: false,
      };
    });
  }

  private async moveMouseIntoArea(
    page: Page,
    area?: { x: number; y: number; width: number; height: number } | null,
    signal?: AbortSignal
  ): Promise<{ x: number; y: number } | null> {
    if (signal?.aborted) return null;
    try {
      const vp = page.viewportSize() || { width: 1366, height: 860 };
      const box = area && area.width >= 40 && area.height >= 40
        ? area
        : {
            x: Math.floor(vp.width * 0.28),
            y: Math.floor(vp.height * 0.26),
            width: Math.floor(vp.width * 0.44),
            height: Math.floor(vp.height * 0.46),
          };
      const targetX = Math.max(
        10,
        Math.min(vp.width - 10, Math.round(box.x + box.width * (0.22 + Math.random() * 0.56)))
      );
      const targetY = Math.max(
        10,
        Math.min(vp.height - 10, Math.round(box.y + box.height * (0.22 + Math.random() * 0.56)))
      );
      await page.mouse.move(targetX, targetY, { steps: randomBetween(5, 12) });
      return { x: targetX, y: targetY };
    } catch {
      return null;
    }
  }

  /**
   * 模拟真人滚轮变速无序下滑（支持偶尔回滚微看、分次滚轮脉冲与鼠标微移），全过程支持 AbortSignal 秒停
   */
  private async humanWheelScroll(
    page: Page,
    params: {
      totalDeltaY: number;
      signal?: AbortSignal;
      allowBackScroll?: boolean;
      anchor?: { x: number; y: number } | null;
    }
  ): Promise<void> {
    const { totalDeltaY, signal, allowBackScroll = false, anchor } = params;
    if (signal?.aborted) return;

    try {
      // 偶尔先轻微向上回滚一点（模拟真人看图/看评论时往回扫两眼），再继续向下浏览
      if (allowBackScroll && Math.random() < 0.22) {
        const backTotal = randomBetween(110, 260);
        const backTicks = randomBetween(1, 2);
        let backRemain = backTotal;
        for (let i = 0; i < backTicks; i++) {
          if (signal?.aborted) return;
          const tick =
            i === backTicks - 1
              ? backRemain
              : Math.max(40, Math.round(backRemain * (0.4 + Math.random() * 0.35)));
          backRemain -= tick;
          await page.mouse.wheel(0, -tick);
          await sleepAbortable(randomBetween(60, 150), signal);
        }
        await sleepAbortable(randomBetween(320, 780), signal);
        if (signal?.aborted) return;
      }

      // 将总下滑幅度拆成 2–5 次不均匀的真实滚轮脉冲
      const ticks = randomBetween(2, 5);
      let remaining = Math.max(80, Math.round(totalDeltaY));
      for (let i = 0; i < ticks; i++) {
        if (signal?.aborted) return;
        const chunk =
          i === ticks - 1
            ? remaining
            : Math.max(
                45,
                Math.min(
                  remaining - (ticks - 1 - i) * 35,
                  Math.round((remaining / (ticks - i)) * (0.65 + Math.random() * 0.7))
                )
              );
        remaining -= chunk;
        await page.mouse.wheel(0, chunk);
        if (anchor && Math.random() < 0.32) {
          const jitterX = Math.max(10, anchor.x + randomBetween(-22, 22));
          const jitterY = Math.max(10, anchor.y + randomBetween(-16, 16));
          await page.mouse.move(jitterX, jitterY, { steps: randomBetween(2, 4) }).catch(() => {});
        }
        await sleepAbortable(randomBetween(55, 185), signal);
      }
    } catch {
      // 页面在中断停止时关闭会抛出异常，由外层 signal.aborted 统一接管
    }
  }

  private async getNoteScrollerArea(
    page: Page
  ): Promise<{ x: number; y: number; width: number; height: number } | null> {
    try {
      const box = await page
        .locator('.note-scroller, .interaction-container')
        .first()
        .boundingBox({ timeout: 800 });
      if (box && box.width >= 60 && box.height >= 80) {
        return box;
      }
      return null;
    } catch {
      return null;
    }
  }

  /**
   * 笔记详情页轻度拟人只读浏览：自然移动鼠标、多图笔记略作停顿、正文/评论区小幅无序滚轮阅读（绝不执行任何点赞/收藏/评论操作）
   */
  private async performHumanNoteReading(
    page: Page,
    imageCount: number,
    signal?: AbortSignal
  ): Promise<{ x: number; y: number } | null> {
    if (signal?.aborted) return null;
    try {
      const vp = page.viewportSize() || { width: 1366, height: 860 };
      // 1. 先把鼠标自然移到图文预览区域，多图笔记稍作停留
      const mediaBox = await page
        .locator('.media-container, .swiper-wrapper, .note-slider')
        .first()
        .boundingBox({ timeout: 600 })
        .catch(() => null);
      await this.moveMouseIntoArea(
        page,
        mediaBox || {
          x: Math.floor(vp.width * 0.16),
          y: Math.floor(vp.height * 0.2),
          width: Math.floor(vp.width * 0.34),
          height: Math.floor(vp.height * 0.56),
        },
        signal
      );
      if (signal?.aborted) return null;
      if (imageCount >= 2) {
        await sleepAbortable(randomBetween(650, 1450), signal);
        if (signal?.aborted) return null;
      } else {
        await sleepAbortable(randomBetween(260, 620), signal);
        if (signal?.aborted) return null;
      }

      // 2. 将鼠标移到右侧正文与评论滚动区，轻度无序下滑浏览（偶尔回滚）
      const scrollerArea = await this.getNoteScrollerArea(page);
      const scrollerAnchor = await this.moveMouseIntoArea(page, scrollerArea, signal);
      if (signal?.aborted) return scrollerAnchor;

      const lightScrollRounds = Math.random() < 0.45 ? 2 : 1;
      for (let r = 0; r < lightScrollRounds; r++) {
        if (signal?.aborted) return scrollerAnchor;
        await this.humanWheelScroll(page, {
          totalDeltaY: randomBetween(160, 380),
          signal,
          allowBackScroll: r >= 1,
          anchor: scrollerAnchor,
        });
        await sleepAbortable(randomBetween(380, 920), signal);
      }
      return scrollerAnchor;
    } catch {
      return null;
    }
  }

  private async inspectSingleNote(
    page: Page,
    baseNote: NoteSnapshot,
    apiNoteDetailMap: Map<string, Partial<NoteSnapshot>>,
    apiCommentsByNote: Map<string, Map<string, CommentSnapshot>>,
    rootCommentHasMoreMap: Map<string, boolean>,
    unexpandedSubCommentRootsByNote: Map<string, Set<string>>,
    deepScrollAllComments: boolean,
    signal?: AbortSignal
  ): Promise<{
    aborted?: boolean;
    authBlocked?: boolean;
    unavailable?: boolean;
    reason?: string;
    updatedNote?: NoteSnapshot;
    commentsResult?: NoteCommentsResult;
  }> {
    if (signal?.aborted) return { aborted: true };
    const tokenPart = baseNote.xsecToken
      ? `?xsec_token=${encodeURIComponent(baseNote.xsecToken)}&xsec_source=pc_user`
      : '';
    const detailUrl = `https://www.xiaohongshu.com/explore/${baseNote.noteId}${tokenPart}`;

    await page.goto(detailUrl, { waitUntil: 'domcontentloaded', timeout: 35_000 });
    await sleepAbortable(randomBetween(1500, 2500), signal);
    if (signal?.aborted) return { aborted: true };

    const gate = await this.checkAuthOrCaptchaGate(page);
    if (signal?.aborted) return { aborted: true };
    if (gate.blocked) {
      return { authBlocked: true, reason: gate.reason };
    }

    // 检查是否已删除或不可见
    const curUrl = page.url();
    if (curUrl.includes('/404')) {
      return { unavailable: true };
    }

    const domDetail = await page.evaluate((noteId: string) => {
      const unwrap = (v: any): any => {
        if (!v || typeof v !== 'object') return v;
        if ('_rawValue' in v) return v._rawValue;
        if ('_value' in v) return v._value;
        return v;
      };

      const bodyTxt = document.body?.innerText || '';
      if (
        bodyTxt.includes('当前笔记暂时无法浏览') ||
        bodyTxt.includes('笔记不见了') ||
        bodyTxt.includes('该内容已删除')
      ) {
        return { unavailable: true };
      }

      const w = window as unknown as Record<string, any>;
      const noteMap = unwrap(w.__INITIAL_STATE__?.note?.noteDetailMap) || {};
      const detailEntry = unwrap(noteMap[noteId]) || {};
      const stateNote = unwrap(detailEntry.note) || {};

      const domTitle =
        document.querySelector('#detail-title, .note-content .title')?.textContent?.trim() || '';
      const domDesc =
        document.querySelector('#detail-desc, .note-content .desc')?.textContent?.trim() || '';
      const domDateText =
        document
          .querySelector('.bottom-container .date, .note-content .date')
          ?.textContent?.replace(/\s+/g, ' ')
          .trim() || '';
      const domNoteIp =
        document
          .querySelector('.bottom-container .ip, .note-content .ip, [class*="ip-location"]')
          ?.textContent?.replace(/IP\s*属地[：:\s]*/gi, '')
          .trim() || '';

      const domLike =
        document
          .querySelector('.interact-container .like-wrapper .count')
          ?.textContent?.trim() || '';
      const domCollect =
        document
          .querySelector('.interact-container .collect-wrapper .count')
          ?.textContent?.trim() || '';
      const domComment =
        document
          .querySelector('.interact-container .chat-wrapper .count')
          ?.textContent?.trim() || '';

      const stateImgs: string[] = [];
      for (const img of stateNote.imageList || []) {
        const u = img?.urlDefault || img?.url_default || img?.infoList?.[0]?.url || img?.url || '';
        if (u) stateImgs.push(String(u));
      }
      if (stateImgs.length === 0) {
        const slideImgs = Array.from(
          document.querySelectorAll('.swiper-slide:not(.swiper-slide-duplicate) img, .media-container img')
        ) as HTMLImageElement[];
        for (const el of slideImgs) {
          if (el.src) stateImgs.push(el.src);
        }
      }

      return {
        unavailable: false,
        title: String(stateNote.title || domTitle || '').trim(),
        desc: String(stateNote.desc || domDesc || '').trim(),
        noteType: String(stateNote.type || ''),
        time: stateNote.time ?? null,
        lastUpdateTime: stateNote.lastUpdateTime ?? stateNote.last_update_time ?? null,
        ipLocation: String(stateNote.ipLocation || stateNote.ip_location || domNoteIp || ''),
        renderedTimeText: domDateText,
        likedRaw: String(stateNote.interactInfo?.likedCount ?? domLike ?? ''),
        collectedRaw: String(stateNote.interactInfo?.collectedCount ?? domCollect ?? ''),
        commentRaw: String(stateNote.interactInfo?.commentCount ?? domComment ?? ''),
        imageUrls: stateImgs,
      };
    }, baseNote.noteId);

    if (domDetail.unavailable) {
      return { unavailable: true };
    }
    if (signal?.aborted) return { aborted: true };

    // 进笔记详情页后的轻度拟人阅读（鼠标移入图文区 + 多图稍作停顿 + 正文/评论区小幅无序滚轮浏览）
    const scrollerAnchor = await this.performHumanNoteReading(
      page,
      (domDetail.imageUrls || []).length,
      signal
    );
    if (signal?.aborted) return { aborted: true };

    // 用真实滚轮变速无序滚动评论区并展开「展开 X 条回复」子评论
    const maxCommentScrolls = deepScrollAllComments ? 35 : 8;
    for (let s = 0; s < maxCommentScrolls; s++) {
      if (signal?.aborted) return { aborted: true };
      const topBefore = await page
        .evaluate(() => {
          const scroller =
            (document.querySelector('.note-scroller, .interaction-container') as HTMLElement | null) ||
            document.scrollingElement ||
            document.documentElement;
          return scroller.scrollTop;
        })
        .catch(() => 0);

      await this.humanWheelScroll(page, {
        totalDeltaY: randomBetween(420, 860),
        signal,
        allowBackScroll: s >= 1,
        anchor: scrollerAnchor,
      });
      if (signal?.aborted) return { aborted: true };

      const scrollState = await page.evaluate((prevTop: number) => {
        const scroller =
          (document.querySelector('.note-scroller, .interaction-container') as HTMLElement | null) ||
          document.scrollingElement ||
          document.documentElement;
        if (scroller.scrollTop <= prevTop + 15) {
          scroller.scrollTop += Math.floor(460 + Math.random() * 360);
        }

        // 自动点击可见的「展开更多回复 / 展开折叠评论」按钮（每次最多点 3 个，避免过快；严禁点击「收起」）
        const showMoreBtns = Array.from(
          document.querySelectorAll('.show-more, [class*="show-more"], [class*="fold"]')
        ) as HTMLElement[];
        const isExpandText = (txt: string) => {
          if (!txt || txt.includes('收起')) return false;
          return (
            (txt.includes('展开') &&
              (txt.includes('回复') || txt.includes('评论') || txt.includes('更多') || txt.includes('条'))) ||
            txt.includes('查看折叠') ||
            txt.includes('被折叠')
          );
        };
        const expandableBtns = showMoreBtns.filter((btn) => isExpandText((btn.textContent || '').trim()));
        let clicked = 0;
        for (const btn of expandableBtns) {
          btn.click();
          clicked++;
          if (clicked >= 3) break;
        }
        const remainingExpandBtns = Math.max(0, expandableBtns.length - clicked);

        const endMarker = document.querySelector('.end-container, .no-comments-text');
        return { clicked, remainingExpandBtns, hasEndMarker: Boolean(endMarker) };
      }, topBefore);

      await sleepAbortable(randomBetween(680, 1420), signal);
      if (signal?.aborted) return { aborted: true };

      const apiHasMore = rootCommentHasMoreMap.get(baseNote.noteId);
      if (scrollState.hasEndMarker && scrollState.clicked === 0 && scrollState.remainingExpandBtns === 0) break;
      if (apiHasMore === false && scrollState.clicked === 0 && scrollState.remainingExpandBtns === 0 && s >= 1) break;
    }

    // 从 DOM 补充每条评论的页面渲染时间文本（如「昨天 21:40」/「12分钟前」）与主页链接中的 xsec_token
    const domComments = await page.evaluate((noteId: string) => {
      const items = Array.from(document.querySelectorAll('.comment-item'));
      const list: Array<{
        commentId: string;
        parentId: string | null;
        userId: string;
        userXsecToken: string;
        nickname: string;
        userAvatar: string;
        content: string;
        renderedTimeText: string;
        ipLocation: string;
        likeCountRaw: string;
      }> = [];

      for (const el of items) {
        const rawId = el.getAttribute('id') || '';
        const commentId = rawId.replace(/^comment-/, '').trim();
        if (!commentId) continue;

        const isSub = el.classList.contains('comment-item-sub');
        let parentId: string | null = null;
        if (isSub) {
          const parentContainer = el.closest('.parent-comment');
          const rootEl = parentContainer?.querySelector('.comment-item:not(.comment-item-sub)');
          if (rootEl) {
            parentId = (rootEl.getAttribute('id') || '').replace(/^comment-/, '').trim() || null;
          }
        }

        let userId = '';
        let userXsecToken = '';
        const userAnchor = el.querySelector(
          '.avatar a[href*="/user/profile/"], .author a[href*="/user/profile/"]'
        ) as HTMLAnchorElement | null;
        if (userAnchor) {
          const href = userAnchor.getAttribute('href') || '';
          const m = href.match(/\/user\/profile\/([a-zA-Z0-9]+)/);
          if (m) userId = m[1];
          const qIdx = href.indexOf('?');
          if (qIdx >= 0) {
            const sp = new URLSearchParams(href.slice(qIdx + 1));
            userXsecToken = sp.get('xsec_token') || '';
          }
        }

        const nickname = el.querySelector('.author .name, .name')?.textContent?.trim() || '用户';
        const avatarEl = el.querySelector('.avatar img') as HTMLImageElement | null;
        const content = el.querySelector('.content, .note-text')?.textContent?.trim() || '';
        const dateSpans = Array.from(el.querySelectorAll('.date span'));
        const renderedTimeText =
          dateSpans[0]?.textContent?.trim() ||
          el.querySelector('.date')?.textContent?.trim() ||
          '';
        const ipLocation = dateSpans[1]?.textContent?.trim() || '';
        const likeCountRaw = el.querySelector('.like .count')?.textContent?.trim() || '0';

        list.push({
          commentId,
          parentId,
          userId,
          userXsecToken,
          nickname,
          userAvatar: avatarEl?.src || '',
          content,
          renderedTimeText,
          ipLocation,
          likeCountRaw,
        });
      }

      const hasEndMarker = Boolean(
        document.querySelector('.end-container, .no-comments-text, .no-comments')
      );
      const unexpandedFoldButtons = Array.from(
        document.querySelectorAll('.show-more, [class*="show-more"], [class*="fold"]')
      ).filter((el) => {
        const txt = (el.textContent || '').trim();
        if (!txt || txt.includes('收起')) return false;
        return (
          (txt.includes('展开') &&
            (txt.includes('回复') || txt.includes('评论') || txt.includes('更多') || txt.includes('条'))) ||
          txt.includes('查看折叠') ||
          txt.includes('被折叠')
        );
      }).length;
      return { noteId, list, hasEndMarker, unexpandedFoldButtons };
    }, baseNote.noteId);

    // 合并网络 API 拦截评论与 DOM 渲染时间文本
    const bucket = apiCommentsByNote.get(baseNote.noteId) || new Map<string, CommentSnapshot>();
    for (const dc of domComments.list) {
      const normalizedDomIp = normalizeIpLocation(
        dc.ipLocation || extractIpFromRenderedTimeText(dc.renderedTimeText)
      );
      const existing = bucket.get(dc.commentId);
      if (existing) {
        if (dc.renderedTimeText) existing.renderedTimeText = dc.renderedTimeText;
        if (!existing.ipLocation && normalizedDomIp) existing.ipLocation = normalizedDomIp;
        if (!existing.userId && dc.userId) existing.userId = dc.userId;
        if (!existing.userXsecToken && dc.userXsecToken) existing.userXsecToken = dc.userXsecToken;
      } else {
        bucket.set(dc.commentId, {
          commentId: dc.commentId,
          noteId: baseNote.noteId,
          parentId: dc.parentId,
          userId: dc.userId,
          userXsecToken: dc.userXsecToken,
          nickname: dc.nickname,
          userAvatar: normalizeUrl(dc.userAvatar),
          targetNickname: '',
          content: dc.content,
          pictureUrls: [],
          createdAt: null,
          renderedTimeText: dc.renderedTimeText,
          ipLocation: normalizedDomIp,
          likeCountRaw: parseXhsCount(dc.likeCountRaw).raw,
        });
      }
    }

    const apiDetail = apiNoteDetailMap.get(baseNote.noteId);
    const liked = parseXhsCount(apiDetail?.likedRaw ?? domDetail.likedRaw ?? baseNote.likedRaw);
    const collected = parseXhsCount(
      apiDetail?.collectedRaw ?? domDetail.collectedRaw ?? baseNote.collectedRaw
    );
    const commentCnt = parseXhsCount(
      apiDetail?.commentRaw ?? domDetail.commentRaw ?? baseNote.commentRaw
    );

    const mergedImages = dedupeXhsImageUrls([
      ...(apiDetail?.imageUrls || []),
      ...(domDetail.imageUrls || []).map(normalizeUrl),
      baseNote.coverUrl,
    ]);

    const updatedNote: NoteSnapshot = {
      noteId: baseNote.noteId,
      xsecToken: baseNote.xsecToken,
      title: apiDetail?.title || domDetail.title || baseNote.title,
      desc: apiDetail?.desc ?? domDetail.desc ?? baseNote.desc,
      noteType: apiDetail?.noteType || domDetail.noteType || baseNote.noteType || 'normal',
      publishedAt: apiDetail?.publishedAt ?? parseTimestampMs(domDetail.time) ?? baseNote.publishedAt,
      updatedAt:
        apiDetail?.updatedAt ?? parseTimestampMs(domDetail.lastUpdateTime) ?? baseNote.updatedAt,
      renderedTimeText: domDetail.renderedTimeText || baseNote.renderedTimeText,
      ipLocation: normalizeIpLocation(
        apiDetail?.ipLocation ||
          domDetail.ipLocation ||
          extractIpFromRenderedTimeText(domDetail.renderedTimeText || '') ||
          baseNote.ipLocation
      ),
      likedRaw: liked.raw,
      likedNum: liked.num,
      collectedRaw: collected.raw,
      collectedNum: collected.num,
      commentRaw: commentCnt.raw,
      commentNum: commentCnt.num,
      coverUrl: mergedImages[0] || baseNote.coverUrl,
      imageUrls: mergedImages,
      detailLoaded: true,
    };

    const apiRootHasMore = rootCommentHasMoreMap.get(baseNote.noteId);
    const pendingSubRoots = unexpandedSubCommentRootsByNote.get(baseNote.noteId)?.size || 0;
    const hasUnexpandedFolded = domComments.unexpandedFoldButtons > 0 || pendingSubRoots > 0;
    const rootReachedEnd =
      updatedNote.commentNum === 0 ||
      domComments.hasEndMarker ||
      apiRootHasMore === false ||
      bucket.size >= updatedNote.commentNum;
    const isComplete =
      updatedNote.commentNum === 0 ||
      (rootReachedEnd && !hasUnexpandedFolded);

    return {
      updatedNote,
      commentsResult: {
        noteId: baseNote.noteId,
        comments: Array.from(bucket.values()),
        isComplete,
      },
    };
  }

  private async fetchCommentUserRedId(
    page: Page,
    userId: string,
    xsecToken?: string,
    signal?: AbortSignal
  ): Promise<{ redId?: string; authBlocked?: boolean; notFound?: boolean }> {
    if (signal?.aborted) return {};
    try {
      const query = xsecToken
        ? `?xsec_token=${encodeURIComponent(xsecToken)}&xsec_source=pc_comment`
        : '';
      await page.goto(`https://www.xiaohongshu.com/user/profile/${userId}${query}`, {
        waitUntil: 'domcontentloaded',
        timeout: 20_000,
      });
      await sleepAbortable(randomBetween(900, 1400), signal);
      if (signal?.aborted) return {};

      const gate = await this.checkAuthOrCaptchaGate(page);
      if (gate.blocked) {
        return { authBlocked: true };
      }
      if (page.url().includes('/404')) {
        return { notFound: true };
      }

      const info = await page.evaluate(() => {
        const unwrap = (v: any): any => {
          if (!v || typeof v !== 'object') return v;
          if ('_rawValue' in v) return v._rawValue;
          if ('_value' in v) return v._value;
          return v;
        };
        const w = window as unknown as Record<string, any>;
        const basicInfo = unwrap(unwrap(w.__INITIAL_STATE__?.user)?.userPageData)?.basicInfo || {};
        const stateRedId = String(basicInfo.redId || basicInfo.red_id || '').trim();
        const domRedId =
          document
            .querySelector('.user-redId')
            ?.textContent?.replace(/小红书号[：:\s]*/g, '')
            .trim() || '';
        const bodyTxt = document.body?.innerText || '';
        const deactivated = bodyTxt.includes('该用户已注销') || bodyTxt.includes('账号已注销');
        return {
          redId: stateRedId || domRedId,
          deactivated,
        };
      });

      if (info.redId) {
        return { redId: info.redId };
      }
      if (info.deactivated) {
        return { notFound: true };
      }
      return {};
    } catch {
      return {};
    }
  }

  private async verifyMissingNoteUnavailable(
    page: Page,
    noteId: string,
    signal?: AbortSignal
  ): Promise<'UNAVAILABLE' | 'ALIVE' | 'UNKNOWN'> {
    if (signal?.aborted) return 'UNKNOWN';
    try {
      await page.goto(`https://www.xiaohongshu.com/explore/${noteId}`, {
        waitUntil: 'domcontentloaded',
        timeout: 20_000,
      });
      await sleepAbortable(1200, signal);
      if (signal?.aborted) return 'UNKNOWN';
      if (page.url().includes('/404')) return 'UNAVAILABLE';
      const unavailable = await page.evaluate(() => {
        const txt = document.body?.innerText || '';
        return (
          txt.includes('当前笔记暂时无法浏览') ||
          txt.includes('笔记不见了') ||
          txt.includes('该内容已删除') ||
          txt.includes('暂时无法浏览')
        );
      });
      return unavailable ? 'UNAVAILABLE' : 'ALIVE';
    } catch {
      return 'UNKNOWN';
    }
  }
}
