import type {
  AnalyticsRangeKey,
  DailyAnalyticsReport,
  MultiDayProfileAnalytics,
  ReviewCalendarDayCell,
  ReviewCalendarMonthData,
} from '../shared/types.ts';
import { getLocalDateKey, nowIso } from '../shared/utils.ts';
import type { MonitorDatabase } from '../storage/database.ts';
import { formatStoredNotePublishTime } from './diff-engine.ts';

/**
 * 统一判断某份每日汇总是否存在实质动静（用于小日历显示「有 / 无」）
 */
export function hasDailyReportActivity(report: DailyAnalyticsReport | null | undefined): boolean {
  if (!report) return false;
  if (typeof report.hasActivity === 'boolean') return report.hasActivity;
  const c = report.counts;
  const a = report.account;
  return (
    (c.totalActivityEvents || 0) > 0 ||
    (c.newNotes || 0) > 0 ||
    (c.updatedNotes || 0) > 0 ||
    (c.deletedNotes || 0) > 0 ||
    (c.newComments || 0) > 0 ||
    (c.deletedComments || 0) > 0 ||
    (c.likeChangeEvents || 0) > 0 ||
    (c.ipChanges || 0) > 0 ||
    (c.profileFieldChanges || 0) > 0 ||
    (a.followsNet || 0) !== 0 ||
    (a.fansNet || 0) !== 0 ||
    (a.interactionNet || 0) !== 0 ||
    (report.comparisonRecords?.length || 0) > 0
  );
}

function normalizeMonthKey(raw: string | undefined, fallbackTodayKey: string): string {
  const s = String(raw || '').trim();
  if (/^\d{4}-\d{2}$/.test(s)) return s;
  return fallbackTodayKey.slice(0, 7);
}

function shiftDateKey(baseDateKey: string, deltaDays: number): string {
  const [y, m, d] = baseDateKey.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, (d || 1) + deltaDays);
  return getLocalDateKey(dt);
}

/**
 * 构建指定月份的「每日汇总小日历」数据（合并已存入本地库的 daily_reports 与实时监控记录）
 */
export function buildMonthlyReviewCalendar(
  db: MonitorDatabase,
  userId: string | undefined,
  rawMonthKey?: string,
  todayKey = getLocalDateKey()
): ReviewCalendarMonthData {
  const monthKey = normalizeMonthKey(rawMonthKey, todayKey);
  const [year, month] = monthKey.split('-').map(Number);
  const daysInMonth = new Date(year, month, 0).getDate();
  const startDateKey = `${monthKey}-01`;
  const endDateKey = `${monthKey}-${String(daysInMonth).padStart(2, '0')}`;

  const savedReports = userId
    ? db.listDailyReportsInRange(startDateKey, endDateKey, userId)
    : [];
  const savedMap = new Map<string, DailyAnalyticsReport>();
  for (const rep of savedReports) {
    savedMap.set(rep.dateKey, rep);
  }

  const liveMap = userId
    ? db.getDateActivitySummaryInRange(startDateKey, endDateKey, userId)
    : new Map();

  const days: ReviewCalendarDayCell[] = [];
  let activeDays = 0;
  let quietDays = 0;
  let savedReportsCount = 0;

  for (let d = 1; d <= daysInMonth; d++) {
    const dateKey = `${monthKey}-${String(d).padStart(2, '0')}`;
    const saved = savedMap.get(dateKey) || null;
    const live = liveMap.get(dateKey);

    const hasSavedReport = Boolean(saved);
    if (hasSavedReport) savedReportsCount++;

    const liveActivityCount = live
      ? Math.max(
          live.activityEvents,
          live.comparisonCount,
          live.ipChanges + live.profileFieldChanges
        )
      : 0;
    const inFuture = dateKey > todayKey && !hasSavedReport && liveActivityCount === 0;
    const savedActivityCount = saved
      ? Math.max(
          saved.counts.totalActivityEvents || 0,
          saved.comparisonRecords?.length || 0,
          (saved.counts.newNotes || 0) +
            (saved.counts.updatedNotes || 0) +
            (saved.counts.deletedNotes || 0) +
            (saved.counts.newComments || 0) +
            (saved.counts.deletedComments || 0) +
            (saved.counts.ipChanges || 0) +
            (saved.counts.profileFieldChanges || 0)
        )
      : 0;

    const activityCount = inFuture ? 0 : Math.max(savedActivityCount, liveActivityCount);
    const hasActivity = !inFuture && (hasDailyReportActivity(saved) || liveActivityCount > 0);
    const isMonitored =
      !inFuture &&
      (hasSavedReport ||
        hasActivity ||
        Boolean(live && (live.patrolRuns > 0 || live.snapshotsCount > 0)));

    if (!inFuture) {
      if (hasActivity) activeDays++;
      else if (isMonitored) quietDays++;
    }

    let summaryHint = '';
    if (!inFuture) {
      if (hasActivity) {
        if (saved) {
          const parts: string[] = [];
          if (saved.counts.newNotes) parts.push(`新帖${saved.counts.newNotes}`);
          if (saved.counts.updatedNotes) parts.push(`改文${saved.counts.updatedNotes}`);
          if (saved.counts.deletedNotes) parts.push(`删帖${saved.counts.deletedNotes}`);
          if (saved.counts.newComments) parts.push(`新评${saved.counts.newComments}`);
          if (saved.counts.ipChanges) parts.push(`IP变${saved.counts.ipChanges}`);
          summaryHint = parts.length > 0 ? parts.join(' · ') : `${activityCount} 项动态`;
        } else {
          summaryHint = `${activityCount} 项动态`;
        }
      } else if (isMonitored) {
        summaryHint = '当日无动静';
      }
    }

    days.push({
      dateKey,
      day: d,
      inFuture,
      hasSavedReport,
      isMonitored,
      hasActivity,
      activityCount,
      summaryHint,
    });
  }

  return {
    monthKey,
    todayKey,
    days,
    summary: {
      activeDays,
      quietDays,
      savedReportsCount,
    },
  };
}

/**
 * 构建「复盘分析」（近 7 天 / 近 30 天 / 全部）综合行为分析并持久化存档
 */
export function buildMultiDayProfileAnalytics(
  db: MonitorDatabase,
  userId: string | undefined,
  rawRange?: string,
  todayKey = getLocalDateKey()
): MultiDayProfileAnalytics {
  const range: AnalyticsRangeKey =
    rawRange === '30d' || rawRange === 'all' ? rawRange : '7d';
  const endDateKey = todayKey;
  const startDateKey =
    range === '7d'
      ? shiftDateKey(todayKey, -6)
      : range === '30d'
      ? shiftDateKey(todayKey, -29)
      : '2000-01-01';

  const hourlyActivity = new Array<number>(24).fill(0);
  if (!userId) {
    return {
      range,
      startDateKey,
      endDateKey,
      daysMonitored: 0,
      activeDays: 0,
      quietDays: 0,
      hourlyActivity,
      peakHoursText: '暂无数据',
      accountSummary: {
        followsNet: 0,
        fansNet: 0,
        interactionNet: 0,
        latestFollows: 0,
        latestFans: 0,
        latestInteraction: 0,
        latestIp: '',
      },
      contentHabits: {
        newNotes: 0,
        editedNotes: 0,
        deletedNotes: 0,
        newComments: 0,
        deletedComments: 0,
        ipChanges: 0,
        avatarChanges: 0,
        profileFieldChanges: 0,
      },
      topCommenters: [],
      ipFootprint: [],
      topActiveNotes: [],
    };
  }

  const events = db.getEventsInDateRange(startDateKey, endDateKey, userId);
  const dailySummaryMap = db.getDateActivitySummaryInRange(startDateKey, endDateKey, userId);
  const savedReports = db.listDailyReportsInRange(startDateKey, endDateKey, userId);

  const monitoredDateSet = new Set<string>();
  const activeDateSet = new Set<string>();

  for (const [dk, info] of dailySummaryMap.entries()) {
    if (info.patrolRuns > 0 || info.snapshotsCount > 0 || info.activityEvents > 0 || info.comparisonCount > 0) {
      monitoredDateSet.add(dk);
    }
    if (
      info.activityEvents > 0 ||
      info.comparisonCount > 0 ||
      info.ipChanges > 0 ||
      info.profileFieldChanges > 0
    ) {
      activeDateSet.add(dk);
    }
  }
  for (const rep of savedReports) {
    monitoredDateSet.add(rep.dateKey);
    if (hasDailyReportActivity(rep)) {
      activeDateSet.add(rep.dateKey);
    }
  }

  let newNotes = 0;
  let editedNotes = 0;
  let deletedNotes = 0;
  let newComments = 0;
  let deletedComments = 0;
  let ipChanges = 0;
  let avatarChanges = 0;
  let profileFieldChanges = 0;

  for (const ev of events) {
    if (ev.isActivity) {
      const h = new Date(ev.createdAt).getHours();
      if (h >= 0 && h < 24) hourlyActivity[h]++;
    }
    switch (ev.eventType) {
      case 'NEW_NOTE':
        newNotes++;
        break;
      case 'NOTE_UPDATED':
        editedNotes++;
        break;
      case 'NOTE_DELETED':
        deletedNotes++;
        break;
      case 'NEW_COMMENT':
        newComments++;
        break;
      case 'COMMENT_DELETED':
        deletedComments++;
        break;
      case 'IP_CHANGED':
        ipChanges++;
        break;
      case 'AVATAR_CHANGED':
        avatarChanges++;
        break;
      case 'NICKNAME_CHANGED':
      case 'GENDER_CHANGED':
      case 'BIO_CHANGED':
        profileFieldChanges++;
        break;
    }
  }

  const maxHour = Math.max(...hourlyActivity);
  const peakHoursText =
    maxHour > 0
      ? hourlyActivity
          .map((cnt, h) => ({ cnt, h }))
          .filter((x) => x.cnt === maxHour)
          .slice(0, 3)
          .map((x) => `${String(x.h).padStart(2, '0')}:00–${String(x.h).padStart(2, '0')}:59`)
          .join('、')
      : '暂无明显高峰时段';

  const bounds = db.getProfileBoundsInRange(userId, startDateKey, endDateKey);
  const latestProfile = db.getLatestProfile(userId);
  const pStart = bounds.first || latestProfile;
  const pEnd = bounds.last || latestProfile;

  const rangeStartOpt = range === 'all' ? undefined : startDateKey;
  const rangeEndOpt = range === 'all' ? undefined : endDateKey;
  const topCommenters = db.getTopCommentersForUser(userId, rangeStartOpt, rangeEndOpt, 12);
  const ipFootprint = db.getIpFootprintForUser(userId, rangeStartOpt, rangeEndOpt);
  const commentCountsMap = db.getCommentCountsByNoteInRange(userId, rangeStartOpt, rangeEndOpt);

  const allNotes = db.getAllNotes(userId);
  const topActiveNotes = allNotes
    .map((n) => {
      const commentsInRange = commentCountsMap.get(n.noteId) || 0;
      return {
        noteId: n.noteId,
        title: n.title || '（无标题）',
        status: n.status,
        publishTimeText: formatStoredNotePublishTime(n),
        likedRaw: n.likedRaw,
        commentRaw: n.commentRaw,
        editCount: n.editCount,
        commentsInRange,
        score: commentsInRange * 10 + n.editCount * 8 + n.likedNum * 0.05 + (n.status === 'DELETED' ? 6 : 0),
      };
    })
    .filter((x) => x.commentsInRange > 0 || x.editCount > 0 || x.status === 'DELETED' || x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 10)
    .map(({ score: _score, ...rest }) => rest);

  const daysMonitored = monitoredDateSet.size;
  const activeDays = activeDateSet.size;
  const quietDays = Math.max(0, daysMonitored - activeDays);
  const computedAt = nowIso();

  const result: MultiDayProfileAnalytics = {
    range,
    computedAt,
    startDateKey: range === 'all' ? Array.from(monitoredDateSet).sort()[0] || todayKey : startDateKey,
    endDateKey,
    daysMonitored,
    activeDays,
    quietDays,
    hourlyActivity,
    peakHoursText,
    accountSummary: {
      followsNet: (pEnd?.followsNum ?? 0) - (pStart?.followsNum ?? 0),
      fansNet: (pEnd?.fansNum ?? 0) - (pStart?.fansNum ?? 0),
      interactionNet: (pEnd?.interactionNum ?? 0) - (pStart?.interactionNum ?? 0),
      latestFollows: latestProfile?.followsNum ?? 0,
      latestFans: latestProfile?.fansNum ?? 0,
      latestInteraction: latestProfile?.interactionNum ?? 0,
      latestIp: latestProfile?.ipLocation || '',
    },
    contentHabits: {
      newNotes,
      editedNotes,
      deletedNotes,
      newComments,
      deletedComments,
      ipChanges,
      avatarChanges,
      profileFieldChanges,
    },
    topCommenters,
    ipFootprint,
    topActiveNotes,
  };

  // 将从本地备份与变动记录提取的复盘分析结果持久化存储进本地库
  db.saveReviewAnalyticsSnapshot(userId, range, result);
  return result;
}

/**
 * 批量刷新并持久化 7 天 / 30 天 / 全部 三个周期的复盘分析快照至本地库
 */
export function refreshAllReviewAnalyticsSnapshots(
  db: MonitorDatabase,
  userId: string | undefined
): void {
  if (!userId) return;
  buildMultiDayProfileAnalytics(db, userId, '7d');
  buildMultiDayProfileAnalytics(db, userId, '30d');
  buildMultiDayProfileAnalytics(db, userId, 'all');
}
