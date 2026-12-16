/**
 * @module scripts/self-test
 * 全链路 14 大核心场景自动化自检脚本：
 * 覆盖首次全量备份、新发/改文/删帖/删评、折叠老评论防误报、多账号隔离、云端密码鉴权、
 * 双端无损合并同步、夜间模式、每日汇总与复盘分析、云端在线本地待机，以及云端浏览器全套状态机。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import {
  isCloudBrowserPublishPageUrl,
  isImageUploadAcceptAttr,
  orderNotesForInspection,
  parseImportedCookiesInput,
  sanitizeCloudBrowserUrl,
  selectNewCommentUsersForRedId,
  selectNotesToInspect,
  XhsCollector,
} from '../src/collector/xhs-collector.ts';
import {
  buildMonthlyReviewCalendar,
  buildMultiDayProfileAnalytics,
  refreshAllReviewAnalyticsSnapshots,
} from '../src/engine/analytics.ts';
import { processCollectResult } from '../src/engine/diff-engine.ts';
import { runMidnightReconcileAndDailySummary } from '../src/engine/reconciler.ts';
import {
  MonitorScheduler,
  shouldSuppressMonitorPushInNightMode,
} from '../src/engine/scheduler.ts';
import { NotificationHub } from '../src/notify/index.ts';
import { buildQqMailMimeMessage, QqMailNotifier } from '../src/notify/qq-mail.ts';
import { LOGS_DIR, NOTE_PHOTOS_DIR, REPORTS_DIR } from '../src/shared/paths.ts';
import type { AppConfig, CollectResult } from '../src/shared/types.ts';
import {
  DEFAULT_CONFIG,
  detectChromePath,
  extractXhsImageKey,
  formatConciseFeedEvent,
  isAccountActivityEventType,
  isInNightModeWindow,
  normalizeQqMailAddress,
  normalizeQqMailAuthCode,
  resolveBurstExtraRecentNotes,
  resolveDashboardBaseUrl,
} from '../src/shared/utils.ts';
import { MonitorDatabase } from '../src/storage/database.ts';
import { executeCloudSync, normalizeSyncRelPath } from '../src/storage/sync.ts';
import { createWebApp } from '../src/web/server.ts';

async function runSelfTest(): Promise<void> {
  console.log('==============================================================');
  console.log('  开始执行小红书监控系统全链路自动化自检');
  console.log('==============================================================');

  const db = new MonitorDatabase(':memory:');
  let scheduler: MonitorScheduler | null = null;
  const testConfig: AppConfig = {
    ...DEFAULT_CONFIG,
    targetProfileUrl: 'https://www.xiaohongshu.com/user/profile/test_uid_001',
    barkKey: '',
    qqMailUser: '',
    qqMailAuthCode: '',
    timeDiffReviewThresholdMinutes: 40,
  };

  const cleanupPaths = [
    path.join(NOTE_PHOTOS_DIR, 'selftest_old_note'),
    path.join(NOTE_PHOTOS_DIR, 'selftest_day1_note'),
    path.join(NOTE_PHOTOS_DIR, 'selftest_new_note'),
    path.join(LOGS_DIR, 'events-2099-05-01.jsonl'),
    path.join(LOGS_DIR, 'events-2099-05-02.jsonl'),
    path.join(LOGS_DIR, 'comparisons-2099-05-01.jsonl'),
    path.join(LOGS_DIR, 'comparisons-2099-05-02.jsonl'),
    path.join(LOGS_DIR, 'ip-changes-2099-05-01.jsonl'),
    path.join(LOGS_DIR, 'ip-changes-2099-05-02.jsonl'),
    path.join(LOGS_DIR, 'profile-changes-2099-05-01.jsonl'),
    path.join(LOGS_DIR, 'profile-changes-2099-05-02.jsonl'),
    path.join(REPORTS_DIR, 'daily-report-2099-05-01.md'),
    path.join(REPORTS_DIR, 'daily-report-2099-05-01.json'),
  ];

  try {
    // ------------------------------------------------------------------
    // 测试 1：首次运行全量保存账号现有全部内容（含超过2天的老笔记、评论、照片备份）
    // ------------------------------------------------------------------
    const baselineTimeIso = new Date(2099, 4, 1, 14, 0, 0).toISOString(); // 2099-05-01 14:00:00
    const oldNotePublishMs = new Date(2099, 3, 20, 19, 35, 0).getTime(); // 11天前的老笔记（前端仅显示 04-20，无时分）
    const sameDayBaselineNoteMs = new Date(2099, 4, 1, 13, 40, 0).getTime();

    const baselineCollect: CollectResult = {
      status: 'OK',
      isFullCatalogScan: true,
      profile: {
        userId: 'test_uid_001',
        redId: 'xhs_test_888',
        nickname: '测试监控博主',
        gender: '女',
        avatar: 'https://example.com/avatar.webp',
        desc: '还没有简介',
        ipLocation: 'IP属地：上海',
        followsRaw: '120',
        followsNum: 120,
        fansRaw: '3500',
        fansNum: 3500,
        interactionRaw: '12000',
        interactionNum: 12000,
      },
      notes: [
        {
          noteId: 'selftest_old_note',
          xsecToken: 'tok1',
          title: '十天前的存量老笔记',
          desc: '这是首次运行全量归档保存的老笔记正文',
          noteType: 'normal',
          publishedAt: oldNotePublishMs,
          updatedAt: oldNotePublishMs,
          renderedTimeText: '04-20 上海', // 超过2天小红书页面不再显示具体 HH:mm
          ipLocation: '上海',
          likedRaw: '88',
          likedNum: 88,
          collectedRaw: '20',
          collectedNum: 20,
          commentRaw: '1',
          commentNum: 1,
          coverUrl: 'https://example.com/old_1.webp',
          imageUrls: ['https://example.com/old_1.webp', 'https://example.com/old_2.webp'],
          detailLoaded: true,
        },
        {
          noteId: 'selftest_day1_note',
          xsecToken: 'tok2',
          title: '首次运行当天刚发的笔记',
          desc: '当天下午发的动态',
          noteType: 'normal',
          publishedAt: null, // 模拟仅拿到相对时间「20分钟前」
          updatedAt: null,
          renderedTimeText: '20分钟前',
          ipLocation: '上海',
          likedRaw: '12',
          likedNum: 12,
          collectedRaw: '3',
          collectedNum: 3,
          commentRaw: '1',
          commentNum: 1,
          coverUrl: 'https://example.com/d1.webp',
          imageUrls: ['https://example.com/d1.webp'],
          detailLoaded: true,
        },
      ],
      noteComments: new Map([
        [
          'selftest_old_note',
          {
            noteId: 'selftest_old_note',
            isComplete: true,
            comments: [
              {
                commentId: 'c_old_1',
                noteId: 'selftest_old_note',
                parentId: null,
                userId: 'u_fan_1',
                nickname: '老粉丝A',
                userAvatar: '',
                targetNickname: '',
                content: '存量历史评论内容',
                createdAt: oldNotePublishMs + 600_000,
                renderedTimeText: '04-20',
                ipLocation: '北京',
                likeCountRaw: '5',
              },
            ],
          },
        ],
        [
          'selftest_day1_note',
          {
            noteId: 'selftest_day1_note',
            isComplete: true,
            comments: [
              {
                commentId: 'c_day1_1',
                noteId: 'selftest_day1_note',
                parentId: null,
                userId: 'u_fan_2',
                nickname: '路人B',
                userAvatar: '',
                targetNickname: '',
                content: '沙发评论！',
                createdAt: sameDayBaselineNoteMs + 300_000,
                renderedTimeText: '15分钟前',
                ipLocation: '广东',
                likeCountRaw: '1',
              },
            ],
          },
        ],
      ]),
    };

    const res1 = await processCollectResult(baselineCollect, db, testConfig, {
      skipMediaDownload: true,
      overrideNowIso: baselineTimeIso,
    });
    assert.equal(res1.isBaselineRun, true, '第1次运行应识别为首次全量存档');
    assert.equal(db.getArchiveStats().totalNotes, 2, '应全量保存2篇存量笔记');
    assert.equal(db.getArchiveStats().totalComments, 2, '应全量保存2条存量评论');
    assert.equal(db.getLatestIpRecord('test_uid_001', 'PROFILE')?.ipLocation, '上海', '首次建档应清洗前缀并保存初始IP基线');
    assert.equal(db.getLatestProfileFieldRecord('test_uid_001', 'NICKNAME')?.newValue, '测试监控博主');
    assert.equal(db.getLatestProfileFieldRecord('test_uid_001', 'GENDER')?.newValue, '女');
    assert.equal(db.getLatestProfileFieldRecord('test_uid_001', 'BIO')?.newValue, '', '默认「还没有简介」应归一化为空白个性签名基线');
    assert.equal(res1.events[0]?.eventType, 'BASELINE_READY', '应生成首次建档完成事件');
    console.log('✓ [通过] 1. 首次运行全量保存存量笔记、图文备份与全部历史评论');

    // ------------------------------------------------------------------
    // 测试 2：监控期间新发笔记 + 在超过2天的老笔记下出现新评论（对比本地笔记存档时间）
    // ------------------------------------------------------------------
    const patrol2TimeIso = new Date(2099, 4, 1, 21, 50, 0).toISOString(); // 2099-05-01 21:50:00
    const patrol2Collect: CollectResult = {
      status: 'OK',
      isFullCatalogScan: true,
      profile: {
        ...baselineCollect.profile!,
        nickname: '测试博主改名版',
        gender: '男',
        desc: '记录日常美食与减脂',
        avatar: 'https://sns-avatar-qc.xhscdn.com/avatar/new_avatar_key_002?imageView2/2/w/540',
        ipLocation: '广东',
        fansRaw: '3505',
        fansNum: 3505,
      },
      notes: [
        {
          noteId: 'selftest_new_note',
          xsecToken: 'tok3',
          title: '晚间新发夜宵打卡',
          desc: '好好吃的一顿夜宵',
          noteType: 'normal',
          publishedAt: null, // 当天仅显示「14分钟前」（实际 21:36 发布，待次日0点精确复核！）
          updatedAt: null,
          renderedTimeText: '14分钟前',
          ipLocation: '上海',
          likedRaw: '3',
          likedNum: 3,
          collectedRaw: '0',
          collectedNum: 0,
          commentRaw: '1',
          commentNum: 1,
          coverUrl: 'https://sns-webpic-qc.xhscdn.com/20990501/aaa/1040g_same_cover_id!nc_n_webp_mw_1',
          imageUrls: [
            'https://sns-webpic-qc.xhscdn.com/20990501/bbb/1040g_same_cover_id!nd_dft_wlteh_webp_3',
            'https://sns-webpic-qc.xhscdn.com/20990501/aaa/1040g_same_cover_id!nc_n_webp_mw_1',
          ],
          detailLoaded: true,
        },
        ...baselineCollect.notes!,
      ],
      noteComments: new Map([
        [
          'selftest_old_note',
          {
            noteId: 'selftest_old_note',
            isComplete: true,
            comments: [
              ...baselineCollect.noteComments!.get('selftest_old_note')!.comments,
              {
                commentId: 'c_new_on_old',
                noteId: 'selftest_old_note',
                parentId: null,
                userId: 'u_fan_3',
                userRedId: 'xhs_arch_99',
                nickname: '考古网友C',
                userAvatar: '',
                targetNickname: '',
                content: '十天后来考古评论啦！',
                createdAt: null,
                renderedTimeText: '5分钟前',
                ipLocation: '浙江',
                likeCountRaw: '0',
              },
            ],
          },
        ],
      ]),
    };

    const res2 = await processCollectResult(patrol2Collect, db, testConfig, {
      skipMediaDownload: true,
      overrideNowIso: patrol2TimeIso,
    });
    assert.equal(res2.isBaselineRun, false);
    const newCommentComp = res2.comparisons.find((c) => c.compareType === 'COMMENT_APPEARED');
    assert.ok(newCommentComp, '老笔记下出现新评论时必须生成 COMMENT_APPEARED 时间对比记录');
    assert.equal(
      newCommentComp.authorNickname,
      '考古网友C（xhs_arch_99）',
      '评论者名称后必须用括号附带小红书号'
    );
    assert.ok(
      newCommentComp.notePublishTime.includes('2099-04-20 19:35:00'),
      '即使老笔记已超过2天不再显示时分，对比记录仍必须调出本地锁定的精确发布时间'
    );
    const avatarComp = res2.comparisons.find((c) => c.compareType === 'AVATAR_CHANGED');
    assert.ok(avatarComp, '更换头像时必须生成 AVATAR_CHANGED 存档对比记录');
    assert.equal(db.getAvatarHistory('test_uid_001').length, 2, '本地头像历史库应同时保留旧头像与新头像共2条记录');
    const ipComp = res2.comparisons.find((c) => c.compareType === 'IP_CHANGED');
    assert.ok(ipComp, 'IP属地变更时必须生成 IP_CHANGED 存档对比记录');
    const ipHist2 = db.getIpHistory('test_uid_001');
    assert.equal(ipHist2.length, 2, '本地IP历史库应保留上海->广东共2条轨迹记录');
    assert.equal(ipHist2[0]?.previousIp, '上海', '最新IP记录应保存原IP属地');
    assert.equal(ipHist2[0]?.ipLocation, '广东', '最新IP记录应保存变更后IP属地');
    assert.ok(ipHist2[0]?.estimatedChangeWindow, 'IP变更记录应附带推算变更区间');
    assert.ok(
      fs.existsSync(path.join(LOGS_DIR, 'ip-changes-2099-05-01.jsonl')),
      'IP属地变更应同步追加到本地 ip-changes 日志文件'
    );
    assert.ok(
      res2.comparisons.find((c) => c.compareType === 'NICKNAME_CHANGED'),
      '名字变更时必须生成 NICKNAME_CHANGED 对比记录'
    );
    assert.ok(
      res2.comparisons.find((c) => c.compareType === 'GENDER_CHANGED'),
      '性别变更时必须生成 GENDER_CHANGED 对比记录'
    );
    const bioComp = res2.comparisons.find((c) => c.compareType === 'BIO_CHANGED');
    assert.ok(bioComp && bioComp.localSavedContent === '（空白）', '个性签名从空白变为有内容时必须记录 BIO_CHANGED');
    assert.ok(
      fs.existsSync(path.join(LOGS_DIR, 'profile-changes-2099-05-01.jsonl')),
      '资料变更应同步追加到本地 profile-changes 日志文件'
    );
    console.log('✓ [通过] 2. 新发笔记、头像/IP/名字/性别/签名变更存档 & 老笔记新评时间对比');

    // ------------------------------------------------------------------
    // 测试 3：删除笔记与删除评论检测（推算删除笔记的大概时间区间 + 保留本地备份）
    // ------------------------------------------------------------------
    const patrol3TimeIso = new Date(2099, 4, 1, 22, 20, 0).toISOString(); // 30分钟后巡检发现删帖与删评
    const patrol3Collect: CollectResult = {
      status: 'OK',
      isFullCatalogScan: true,
      profile: {
        ...patrol2Collect.profile!,
        // 模拟清空个性签名后页面恢复默认「还没有简介」
        desc: '还没有简介',
      },
      // selftest_day1_note 被删除！同时模拟老笔记在异地编辑后留下精确编辑时间与新IP「北京」
      notes: patrol2Collect
        .notes!.filter((n) => n.noteId !== 'selftest_day1_note')
        .map((n) =>
          n.noteId === 'selftest_old_note'
            ? {
                ...n,
                desc: '这是首次运行全量归档保存的老笔记正文（已补充编辑内容）',
                updatedAt: new Date(2099, 4, 1, 22, 15, 18).getTime(),
                ipLocation: '',
                renderedTimeText: '编辑于 22:15 北京',
              }
            : n
        ),
      confirmedUnavailableNoteIds: ['selftest_day1_note'],
      noteComments: new Map([
        [
          'selftest_old_note',
          {
            noteId: 'selftest_old_note',
            isComplete: true,
            // 老粉丝A的评论 c_old_1 被删除，仅剩 c_new_on_old
            comments: patrol2Collect
              .noteComments!.get('selftest_old_note')!
              .comments.filter((c) => c.commentId !== 'c_old_1'),
          },
        ],
      ]),
    };

    const res3 = await processCollectResult(patrol3Collect, db, testConfig, {
      skipMediaDownload: true,
      overrideNowIso: patrol3TimeIso,
    });

    const delNoteComp = res3.comparisons.find((c) => c.compareType === 'NOTE_DELETED');
    const delCommComp = res3.comparisons.find((c) => c.compareType === 'COMMENT_DELETED');
    assert.ok(delNoteComp, '必须生成删除笔记对比记录');
    assert.ok(
      delNoteComp.estimatedActionTimeText.includes('22:05:00') &&
        delNoteComp.estimatedActionTimeText.includes('误差 ±15 分钟'),
      `必须准确推算删除笔记的大概时间区间，实际为: ${delNoteComp.estimatedActionTimeText}`
    );
    assert.ok(delCommComp, '必须生成删除评论对比记录');
    const deletedStoredNote = db.getNote('selftest_day1_note');
    assert.equal(deletedStoredNote?.status, 'DELETED', '本地数据库中被删笔记应永久保留且标记为 DELETED');
    const noteIpComp = res3.comparisons.find(
      (c) => c.compareType === 'IP_CHANGED' && c.noteId === 'selftest_old_note'
    );
    assert.ok(noteIpComp, '老笔记编辑后 IP 属地由上海变为北京时必须记录 NOTE 级 IP_CHANGED');
    assert.equal(
      db.getLatestIpRecord('test_uid_001', 'PROFILE')?.ipLocation,
      '广东',
      '笔记级 IP 变动不应覆盖账号主页 IP 属地基线'
    );
    assert.equal(db.getIpHistory('test_uid_001').length, 3, '本地 IP 历史库应同时保存主页变更与笔记IP变更共3条记录');
    const editedStoredNote = db.getNote('selftest_old_note')!;
    assert.equal(
      editedStoredNote.lastEditedTimeText,
      '2099-05-01 22:15:18',
      '笔记编辑后必须将精确编辑时间永久记录到本地 notes 表'
    );
    const oldNoteRevisions = db.getNoteRevisions('selftest_old_note');
    assert.equal(oldNoteRevisions.length, 1, '编辑记录表 note_revisions 应保存 1 条带编辑时间的版本记录');
    assert.equal(
      oldNoteRevisions[0]?.editedTimeText,
      '2099-05-01 22:15:18',
      'note_revisions 必须记录精确编辑时间'
    );
    const editComp = res3.comparisons.find(
      (c) => c.compareType === 'NOTE_EDITED' && c.noteId === 'selftest_old_note'
    );
    assert.ok(
      editComp && editComp.estimatedActionTimeText.includes('2099-05-01 22:15:18'),
      'NOTE_EDITED 对比记录必须包含平台留下的编辑时间'
    );
    const clearBioComp = res3.comparisons.find((c) => c.compareType === 'BIO_CHANGED');
    assert.ok(
      clearBioComp && clearBioComp.newContentIfEdited === '（空白）',
      '清空个性签名恢复默认占位时必须记录由原签名变为空白'
    );
    console.log('✓ [通过] 3. 删除笔记、删除评论、笔记编辑时间、签名清空与笔记IP属地变更检测');

    // ------------------------------------------------------------------
    // 测试 4：次日 0 点（00:02）跨零点抓取「昨天 HH:mm」具体时间并与当天记录时间对照汇总
    // ------------------------------------------------------------------
    const midnightTimeIso = new Date(2099, 4, 2, 0, 2, 0).toISOString(); // 次日 2099-05-02 00:02:00
    const midnightCollect: CollectResult = {
      status: 'OK',
      isFullCatalogScan: false,
      profile: patrol3Collect.profile,
      notes: [
        {
          ...patrol2Collect.notes![0], // selftest_new_note
          // 跨过0点后，小红书前端显现出前一天发布的具体时间「昨天 21:36」！
          renderedTimeText: '昨天 21:36 上海',
        },
        patrol3Collect.notes![1], // selftest_old_note（延续第3轮编辑后的北京IP状态）
      ],
      noteComments: new Map([
        [
          'selftest_old_note',
          {
            noteId: 'selftest_old_note',
            isComplete: true,
            comments: [
              {
                ...patrol2Collect.noteComments!.get('selftest_old_note')!.comments[1], // c_new_on_old
                // 跨过0点后，评论也显现出具体时间「昨天 21:45」！
                renderedTimeText: '昨天 21:45',
              },
            ],
          },
        ],
      ]),
    };

    await processCollectResult(midnightCollect, db, testConfig, {
      skipMediaDownload: true,
      overrideNowIso: midnightTimeIso,
    });

    const { report } = runMidnightReconcileAndDailySummary(
      db,
      testConfig,
      '2099-05-01',
      {
        isNextDayVerified: true,
        overrideCheckNowIso: midnightTimeIso,
      }
    );

    const verifiedNewNote = db.getNote('selftest_new_note')!;
    assert.equal(
      verifiedNewNote.verifiedTimeText,
      '2099-05-01 21:36:00',
      '次日0点必须将「昨天 21:36」永久锁入本地笔记表，防止2天后前端隐藏时分'
    );

    const noteRec = report.timeReconciliations.find(
      (r) => r.itemType === 'NOTE' && r.targetId === 'selftest_new_note'
    );
    assert.ok(noteRec, '次日0点报告必须包含昨日新发笔记的时间对照项');
    assert.equal(noteRec.captureDelayMinutes, 14, '当天 21:50 捕获 vs 实际 21:36 发布，延迟应精确为 14 分钟');
    assert.equal(noteRec.status, 'MATCHED', '14分钟在40分钟阈值内应判定为 MATCHED');

    const deletedBeforeMidnightRec = report.timeReconciliations.find(
      (r) => r.itemType === 'NOTE' && r.targetId === 'selftest_day1_note'
    );
    assert.equal(
      deletedBeforeMidnightRec?.status,
      'DELETED_BEFORE_MIDNIGHT',
      '0点前已删笔记应在次日汇总中清晰标注 0点前已删除'
    );
    assert.ok((report.counts.ipChanges || 0) >= 2, '次日汇总报告应统计当日 IP 属地变更次数');
    assert.equal(report.account.ipLocationStart, '上海', '次日汇总报告应记录当日初始 IP 属地');
    assert.equal(report.account.ipLocationEnd, '广东', '次日汇总报告应记录当日结束 IP 属地');
    console.log('✓ [通过] 4. 次日0点「昨天 HH:mm」精确时间永久锁定 & 与当天本地记录时间对照汇总');

    // ------------------------------------------------------------------
    // 测试 5：Web 控制台 API 路由连通性校验
    // ------------------------------------------------------------------
    scheduler = new MonitorScheduler(db, testConfig);
    const app = createWebApp(db, scheduler);

    const rOverview = await app.request('/api/overview');
    assert.equal(rOverview.status, 200);
    const rIp = await app.request('/api/ip-history');
    assert.equal(rIp.status, 200);
    const ipApiJson = (await rIp.json()) as {
      ok: boolean;
      currentIp: string;
      totalChanges: number;
      history: unknown[];
    };
    assert.equal(ipApiJson.ok, true);
    assert.equal(ipApiJson.currentIp, '广东');
    assert.equal(ipApiJson.totalChanges, 2);
    assert.equal(ipApiJson.history.length, 3);
    const rComp = await app.request('/api/comparisons?type=IP_CHANGED');
    assert.equal(rComp.status, 200);
    const compIpJson = (await rComp.json()) as { ok: boolean; records: unknown[] };
    assert.equal(compIpJson.records.length, 2);
    const rReport = await app.request('/api/daily-report?date=2099-05-01');
    assert.equal(rReport.status, 200);
    const rEditedNotes = await app.request('/api/notes?filter=EDITED');
    assert.equal(rEditedNotes.status, 200);
    const editedNotesJson = (await rEditedNotes.json()) as {
      ok: boolean;
      notes: Array<{ noteId: string; lastEditedTimeText: string }>;
    };
    assert.equal(editedNotesJson.notes.length, 1, 'EDITED 筛选应精准返回 1 篇已编辑笔记');
    assert.equal(editedNotesJson.notes[0]?.lastEditedTimeText, '2099-05-01 22:15:18');
    const rNoteDetail = await app.request('/api/notes/selftest_old_note');
    assert.equal(rNoteDetail.status, 200);
    const noteDetailJson = (await rNoteDetail.json()) as {
      ok: boolean;
      revisions: Array<{ editedTimeText: string }>;
    };
    assert.equal(noteDetailJson.revisions.length, 1, '单篇笔记详情接口应返回编辑历史 revisions');
    assert.equal(noteDetailJson.revisions[0]?.editedTimeText, '2099-05-01 22:15:18');
    const rProfileHist = await app.request('/api/profile-history');
    assert.equal(rProfileHist.status, 200);
    const profHistJson = (await rProfileHist.json()) as {
      ok: boolean;
      totalChanges: number;
      current: { nickname: string; gender: string; bio: string };
      history: unknown[];
    };
    assert.equal(profHistJson.ok, true);
    assert.equal(profHistJson.current.nickname, '测试博主改名版');
    assert.equal(profHistJson.current.gender, '男');
    assert.equal(profHistJson.current.bio, '');
    assert.equal(profHistJson.totalChanges, 4, '应累计记录 1次改名 + 1次改性别 + 2次改签名 = 4次资料变更');
    const rHtml = await app.request('/');
    assert.equal(rHtml.status, 200);
    const htmlBody = await rHtml.text();
    assert.ok(htmlBody.includes('ipHistoryTbody'), 'Web 控制台页面应包含 IP 属地历史存档表');
    assert.ok(htmlBody.includes('profileHistoryTbody'), 'Web 控制台页面应包含资料变更历史存档表');
    assert.ok(htmlBody.includes('nextRunCard') && htmlBody.includes('cdTimer'), 'Web 控制台应包含独立的下次监控倒计时模块');
    assert.ok(htmlBody.includes('每日汇总') && htmlBody.includes('openDailySummaryDrawer'), '顶部按钮应为「每日汇总」并打开侧滑小日历抽屉');
    assert.ok(htmlBody.includes('检查全部笔记') && htmlBody.includes('fullScanBtn'), '顶部应包含「检查全部笔记」按钮');
    assert.ok(
      htmlBody.includes('cfg_lightCheckMinMinutes') &&
        htmlBody.includes('cfg_fullScanMinMinutes') &&
        htmlBody.includes('cfg_burstExtraRecentNotes') &&
        htmlBody.includes('cfg_nightModeEnabled') &&
        htmlBody.includes('cfg_nightModePushEnabled') &&
        htmlBody.includes('dailySummaryDrawer') &&
        htmlBody.includes('dailyProfileCard') &&
        htmlBody.includes('dailyHourlyBars') &&
        htmlBody.includes('selectDailyHour') &&
        htmlBody.includes('dailyActivityTimeline') &&
        htmlBody.includes('reviewCalendarGrid') &&
        htmlBody.includes('profileSavedMetaPill') &&
        htmlBody.includes('profileTopCommentersTbody') &&
        htmlBody.includes('resetBurstExtraAutoBtn') &&
        htmlBody.includes('togglePasswordVisibility') &&
        htmlBody.includes('password-eye-btn') &&
        htmlBody.includes('NIGHT_PROFILE') &&
        htmlBody.includes('cfg_qqMailUser') &&
        htmlBody.includes('cfg_qqMailAuthCode') &&
        htmlBody.includes('cfg_publicBaseUrl') &&
        htmlBody.includes('cloudSyncSection') &&
        htmlBody.includes('cloudOnlineStrip') &&
        htmlBody.includes('cloudOnlineText') &&
        htmlBody.includes('cloudRestoreLocalBtn') &&
        htmlBody.includes('cloudExportCookieBtn') &&
        htmlBody.includes('restoreLocalFromCloudStandby') &&
        htmlBody.includes('/api/actions/cloud-standby-reset') &&
        htmlBody.includes('autoCountdownFallback') &&
        htmlBody.includes('停止检查') &&
        htmlBody.includes('PAUSED_CLOUD_ONLINE') &&
        htmlBody.includes('requiresConfirm') &&
        htmlBody.includes('cfg_cloudSyncUrl') &&
        htmlBody.includes('cfg_cloudSyncPassword') &&
        htmlBody.includes('syncBothBtn') &&
        htmlBody.includes('runCloudSync') &&
        htmlBody.includes('cloudLoginModal') &&
        htmlBody.includes('openCloudBrowserBtn') &&
        htmlBody.includes('cloudBrowserModal') &&
        htmlBody.includes('cbCountdownPill') &&
        htmlBody.includes('cbBanner') &&
        htmlBody.includes('cbUploadBtn') &&
        htmlBody.includes('cbSpectateBadge') &&
        htmlBody.includes('/api/cloud-browser/upload') &&
        htmlBody.includes('openFullLoginViewBtn') &&
        htmlBody.includes('qrFullInteractiveView') &&
        htmlBody.includes('remoteKeyboardInput') &&
        htmlBody.includes('handleRemoteScreenClick') &&
        htmlBody.includes('exportCookies') &&
        htmlBody.includes('importCookies') &&
        htmlBody.includes('logoutBtn') &&
        htmlBody.includes('testQqMail') &&
        htmlBody.includes('floatingTip'),
      '设置页与控制台应开放三态分层区间、新版每日汇总（资料箭头变化+可点击24h活动分布图）、持久化复盘分析、QQ 邮箱通知与云端同步'
    );
    assert.ok(
      !htmlBody.includes('review-sub-daily') && !htmlBody.includes('review-sub-profile') && !htmlBody.includes('多日画像'),
      '复盘分析页应已移除每日复盘子标签并将多日画像直接命名为复盘分析'
    );
    assert.ok(
      htmlBody.includes('<span>数据变化</span>') &&
        !htmlBody.includes('dailyDigestBox') &&
        !htmlBody.includes('reconcileDetails') &&
        !htmlBody.includes('recalcOnlineBtn') &&
        !htmlBody.includes('profileHourlyBars') &&
        !htmlBody.includes('profileAnalyticsKpis') &&
        !htmlBody.includes('midnightMetaPill') &&
        !htmlBody.includes('足迹与资料轨迹') &&
        !htmlBody.includes('作息规律') &&
        !htmlBody.includes('00:02') &&
        !htmlBody.includes('cfg_nextDaySummaryTime') &&
        !htmlBody.includes('cfg_pushDailyReportToBark'),
      '每日汇总、复盘分析与设置页应已彻底整合数据变化面板并移除核对时间、文字总结、作息规律、00:02 标识与相关配置项'
    );
    assert.ok(!htmlBody.includes('cfg_qqMailTo'), '设置页应已完全移除收件邮箱选项');
    assert.ok(
      !htmlBody.includes('cfg_enableWindowsToast') && !htmlBody.includes('testWindowsToast'),
      '设置页应已完全移除 Windows 桌面弹窗配置'
    );
    assert.ok(
      !htmlBody.includes('cfg_fetchCommentUserRedId'),
      '设置页应已移除新评论者查小红书号选项'
    );
    assert.ok(
      !htmlBody.includes('cfg_timeDiffReviewThresholdMinutes'),
      '设置页应已移除时间提醒阈值选项'
    );
    assert.ok(
      !htmlBody.includes('pushDailyReportBtn') && !htmlBody.includes('cfg_skipPushQuietDailyReport'),
      '已移除手动推送复盘按钮与冗余的无动静二级开关'
    );
    assert.equal(DEFAULT_CONFIG.nightModePushEnabled, true, '夜间模式消息推送应默认开启');
    assert.equal(DEFAULT_CONFIG.fetchCommentUserRedId, true, '新评论者查小红书号应保持默认开启');
    assert.equal(DEFAULT_CONFIG.timeDiffReviewThresholdMinutes, 40, '时间提醒阈值应保持默认 40 分钟');
    assert.ok(!htmlBody.includes('cfg_maxNotesInspectPerRun'), '设置页应已删除单次监控笔记篇数限制');
    assert.ok(!htmlBody.includes('全量对账'), '页面不应再残留生涩词「全量对账」');
    assert.ok(htmlBody.includes('value="IP_CHANGED"'), 'Web 控制台筛选器应支持筛选 IP_CHANGED');
    assert.ok(htmlBody.includes('value="NICKNAME_CHANGED"'), 'Web 控制台筛选器应支持筛选 NICKNAME_CHANGED');
    assert.ok(htmlBody.includes('value="GENDER_CHANGED"'), 'Web 控制台筛选器应支持筛选 GENDER_CHANGED');
    assert.ok(htmlBody.includes('value="BIO_CHANGED"'), 'Web 控制台筛选器应支持筛选 BIO_CHANGED');
    assert.ok(
      htmlBody.includes('/api/cloud-browser/frame?seq=') &&
        htmlBody.includes('syncServerClockOffset') &&
        htmlBody.includes('loadCloudBrowserFrame') &&
        htmlBody.includes('cbPostPatrolDialog') &&
        htmlBody.includes('cbRunNowBtn') &&
        htmlBody.includes('cbFullScanBtn') &&
        htmlBody.includes('confirmInfoTip') &&
        htmlBody.includes('cloudOnlineTip') &&
        htmlBody.includes('openCommenterLatestInArchive') &&
        htmlBody.includes("choosePostPatrolDestination('home')") &&
        htmlBody.includes("choosePostPatrolDestination('monitored')"),
      '云端浏览器应包含立即检查/检查全部笔记按钮、二进制 Blob 安全帧加载、去向弹窗与弹窗小图标详注，常客榜支持直达留言'
    );
    const scriptMatch = htmlBody.match(/<script>([\s\S]*?)<\/script>/);
    assert.ok(scriptMatch && scriptMatch[1], 'Web 控制台应包含内联前端脚本');
    new vm.Script(scriptMatch[1]);

    // 5.5 概览「最新动态」过滤系统提醒 & 精简文案幂等性校验
    assert.equal(isAccountActivityEventType('SYSTEM_ALERT'), false);
    assert.equal(isAccountActivityEventType('BASELINE_READY'), false);
    assert.equal(isAccountActivityEventType('DAILY_REPORT'), false);
    assert.equal(isAccountActivityEventType('TIME_REVIEW_ALERT'), false);
    assert.equal(isAccountActivityEventType('NEW_COMMENT'), true);
    db.insertEvent({
      userId: 'test_uid_001',
      eventType: 'SYSTEM_ALERT',
      title: '【系统提醒】登录态已失效',
      body: '请重新扫码登录小红书账号',
      level: 'critical',
      shouldPush: true,
      triggersBurst: false,
      isActivity: false,
      createdAt: new Date(2099, 4, 2, 1, 0, 0).toISOString(),
    });
    const rOverviewFiltered = await app.request('/api/overview');
    const ovFiltered = (await rOverviewFiltered.json()) as {
      recentEvents: Array<{ eventType: string; feedTitle?: string; feedBody?: string }>;
    };
    assert.ok(ovFiltered.recentEvents.length > 0, '概览最新动态应包含被监控账号的真实动态');
    assert.equal(
      ovFiltered.recentEvents.some((e) => !isAccountActivityEventType(e.eventType)),
      false,
      '概览最新动态绝不能包含 SYSTEM_ALERT / BASELINE_READY / DAILY_REPORT / TIME_REVIEW_ALERT 系统提醒'
    );
    for (const ev of ovFiltered.recentEvents) {
      assert.ok(
        ev.feedTitle && !/^【[^】]+】/.test(ev.feedTitle),
        `精简标题不应再带冗余【】前缀，实际为: ${ev.feedTitle}`
      );
    }
    const idempotentSamples = [
      {
        eventType: 'FOLLOWS_CHANGED' as const,
        title: '【关注变动】momo',
        body: '关注数变化：46 -> 51 (+5)（约 14:10）',
        beforeSnapshot: { followsNum: 46, follows: '46' },
        afterSnapshot: { followsNum: 51, follows: '51' },
      },
      {
        eventType: 'IP_CHANGED' as const,
        title: '【笔记IP属地变更】momo：上海 → 浙江',
        body: '笔记《西湖徒步》IP 属地由【上海】变更为【浙江】',
        beforeSnapshot: { ipLocation: '上海', source: 'NOTE', noteTitle: '西湖徒步' },
        afterSnapshot: { ipLocation: '浙江', source: 'NOTE', noteTitle: '西湖徒步' },
      },
      {
        eventType: 'BIO_CHANGED' as const,
        title: '【个性签名变更】momo',
        body: '账号签名已变更为：记录日常穿搭',
        beforeSnapshot: { field: 'BIO', value: '旧签名' },
        afterSnapshot: { field: 'BIO', value: '记录日常穿搭' },
      },
      {
        eventType: 'NEW_NOTE' as const,
        title: '【新发笔记】momo：《探店日记》',
        body: '发布时间：今天 12:00 | 正文：一家宝藏咖啡店',
        afterSnapshot: { title: '探店日记', desc: '一家宝藏咖啡店', localPhotoPaths: ['a.jpg', 'b.jpg'] },
      },
      {
        eventType: 'NOTE_DELETED' as const,
        title: '【删除笔记】momo：《探店日记》',
        body: '检测到笔记已被删除',
        beforeSnapshot: { title: '探店日记', localPhotoPaths: ['a.jpg', 'b.jpg'] },
      },
      {
        eventType: 'NEW_COMMENT' as const,
        title: '【新增评论】《探店日记》-小陈 (123456)',
        body: '在笔记下出现新评论 | 评论内容：请问地址在哪？',
        afterSnapshot: { nickname: '小陈 (123456)', content: '请问地址在哪？' },
      },
      {
        eventType: 'COMMENT_DELETED' as const,
        title: '【删除评论】《探店日记》-小陈 (123456)',
        body: '原评论内容：「请问地址在哪？」',
        beforeSnapshot: { nickname: '小陈 (123456)', content: '请问地址在哪？' },
      },
    ];
    for (const sample of idempotentSamples) {
      const first = formatConciseFeedEvent(sample);
      const second = formatConciseFeedEvent({
        eventType: sample.eventType,
        title: first.title,
        body: first.body,
      });
      assert.deepEqual(second, first, `formatConciseFeedEvent(${sample.eventType}) 应满足幂等性`);
    }
    console.log('✓ [通过] 5. 本地可视化 Web 控制台（Linear 风格脚本语法校验）与 REST API 校验通过');

    // ------------------------------------------------------------------
    // 测试 6：三态分层选帖规则 & 评论者小红书号本地缓存防重查校验
    // ------------------------------------------------------------------
    const mockCatalog = Array.from({ length: 8 }, (_, idx) => ({
      noteId: `n_${idx + 1}`,
      xsecToken: '',
      title: `笔记 ${idx + 1}`,
      desc: '',
      noteType: 'normal',
      publishedAt: null,
      updatedAt: null,
      renderedTimeText: '',
      ipLocation: '',
      likedRaw: '10',
      likedNum: 10,
      collectedRaw: '0',
      collectedNum: 0,
      commentRaw: '0',
      commentNum: 0,
      coverUrl: '',
      imageUrls: [],
      detailLoaded: false,
    }));
    const knownSnaps: Record<string, { title: string; likedNum: number }> = {};
    for (const n of mockCatalog) knownSnaps[n.noteId] = { title: n.title, likedNum: n.likedNum };

    // 6.1 轻量主页无变动 -> 0 篇进详情
    const lightQuiet = selectNotesToInspect({
      mode: 'PROFILE_LIGHT',
      catalogNotes: mockCatalog,
      knownNoteSnapshots: knownSnaps,
      knownProfileInteractionNum: 100,
      currentProfileInteractionNum: 100,
    });
    assert.equal(lightQuiet.inspectIds.size, 0, '轻量主页模式无变化时应只刷主页 1 页（0 篇进详情）');

    // 6.2 轻量主页仅 n_6 点赞变化 -> 仅进 n_6
    const changedCatalog = mockCatalog.map((n) =>
      n.noteId === 'n_6' ? { ...n, likedNum: 11, likedRaw: '11' } : n
    );
    const lightOneChanged = selectNotesToInspect({
      mode: 'PROFILE_LIGHT',
      catalogNotes: changedCatalog,
      knownNoteSnapshots: knownSnaps,
      knownProfileInteractionNum: 100,
      currentProfileInteractionNum: 101,
    });
    assert.deepEqual(
      Array.from(lightOneChanged.inspectIds),
      ['n_6'],
      '轻量主页发现单篇变动时，当轮应仅深入检查该变动帖'
    );

    // 6.3 轻量主页总赞藏变了但各卡片点赞没变（疑似收藏变化）-> 自动升级全部笔记
    const lightHiddenChange = selectNotesToInspect({
      mode: 'PROFILE_LIGHT',
      catalogNotes: mockCatalog,
      knownNoteSnapshots: knownSnaps,
      knownProfileInteractionNum: 100,
      currentProfileInteractionNum: 102,
    });
    assert.equal(lightHiddenChange.escalatedToFull, true);
    assert.equal(lightHiddenChange.inspectIds.size, 8, '总赞藏变了但单帖点赞未变时应升级检查全部笔记');

    // 6.4 定期全量 FULL_SCAN -> 全部 8 篇
    const fullScanSel = selectNotesToInspect({
      mode: 'FULL_SCAN',
      catalogNotes: mockCatalog,
      knownNoteSnapshots: knownSnaps,
    });
    assert.equal(fullScanSel.inspectIds.size, 8, 'FULL_SCAN 应检查全部笔记');

    // 6.4b 全量乱序访问校验：保留最新 2 篇在前，其余老笔记随机打乱且不修改原 catalog 顺序、不丢不重
    const originalIdsBeforeShuffle = mockCatalog.map((n) => n.noteId);
    const orderedFull = orderNotesForInspection(mockCatalog, fullScanSel.inspectIds, {
      rng: () => 0,
    });
    assert.deepEqual(
      mockCatalog.map((n) => n.noteId),
      originalIdsBeforeShuffle,
      'orderNotesForInspection 绝不能修改原 catalogNotes 数组顺序'
    );
    assert.deepEqual(
      orderedFull.slice(0, 2).map((n) => n.noteId),
      ['n_1', 'n_2'],
      '全量乱序应优先保留最新前 2 篇笔记'
    );
    assert.deepEqual(
      orderedFull.map((n) => n.noteId).sort(),
      [...originalIdsBeforeShuffle].sort(),
      '乱序后的待检列表必须与原集合完全一致，不丢不重'
    );
    assert.notDeepEqual(
      orderedFull.slice(2).map((n) => n.noteId),
      ['n_3', 'n_4', 'n_5', 'n_6', 'n_7', 'n_8'],
      '非最新老笔记应被打乱顺序，不再死板顺序访问'
    );

    // 6.5 高频 BURST_CHECK：变动帖 n_6 + 除变动帖外最新 4 篇 (n_1..n_4) = 5 篇
    const burstSel = selectNotesToInspect({
      mode: 'BURST_CHECK',
      catalogNotes: mockCatalog,
      knownNoteSnapshots: knownSnaps,
      priorityInspectNoteIds: ['n_6'],
      burstExtraRecentNotesCount: 4,
    });
    assert.deepEqual(
      Array.from(burstSel.inspectIds).sort(),
      ['n_1', 'n_2', 'n_3', 'n_4', 'n_6'],
      '高频模式应精准检查「变动帖 + 除变动帖外最新 4 篇」'
    );

    // 6.6 评论者小红书号缓存防重查校验
    db.upsertUserRedId('u_cached_ok', 'red_cached_888');
    db.upsertUserRedId('u_cached_unknown', 'UNKNOWN');
    const allCachedMap = db.getAllCachedUserRedIds();
    assert.equal(allCachedMap['u_cached_ok'], 'red_cached_888');
    assert.equal(allCachedMap['u_cached_unknown'], 'UNKNOWN');

    const mockNoteComments = new Map([
      [
        'n_1',
        {
          noteId: 'n_1',
          isComplete: true,
          comments: [
            {
              commentId: 'cm1',
              noteId: 'n_1',
              parentId: null,
              userId: 'u_cached_ok',
              nickname: '老用户A',
              userAvatar: '',
              targetNickname: '',
              content: 'hello',
              createdAt: null,
              renderedTimeText: '',
              ipLocation: '',
              likeCountRaw: '0',
            },
            {
              commentId: 'cm2',
              noteId: 'n_1',
              parentId: null,
              userId: 'u_cached_unknown',
              nickname: '注销用户B',
              userAvatar: '',
              targetNickname: '',
              content: 'hi',
              createdAt: null,
              renderedTimeText: '',
              ipLocation: '',
              likeCountRaw: '0',
            },
            {
              commentId: 'cm3',
              noteId: 'n_1',
              parentId: null,
              userId: 'u_brand_new',
              userXsecToken: 'tok_new',
              nickname: '新评论者C',
              userAvatar: '',
              targetNickname: '',
              content: 'new',
              createdAt: null,
              renderedTimeText: '',
              ipLocation: '',
              likeCountRaw: '0',
            },
          ],
        },
      ],
    ]);

    const pendingNewUsers = selectNewCommentUsersForRedId({
      noteComments: mockNoteComments,
      knownUserRedIds: { ...allCachedMap },
      enabled: true,
      maxPerRun: 5,
    });
    assert.deepEqual(
      pendingNewUsers,
      [['u_brand_new', 'tok_new']],
      '已有小红书号和已标记 UNKNOWN 的评论者绝不重复查询，仅查全新评论者'
    );
    const pendingDisabled = selectNewCommentUsersForRedId({
      noteComments: mockNoteComments,
      knownUserRedIds: { ...allCachedMap },
      enabled: false,
      maxPerRun: 5,
    });
    assert.equal(pendingDisabled.length, 0, '关闭开关时应跳过全部评论者主页查询');

    // 6.7 QQ 邮箱通知通道配置校验、MIME 构建与 NotificationHub 路由校验
    assert.equal(normalizeQqMailAddress('12345678'), '12345678@qq.com', '纯 QQ 号应自动补全 @qq.com');
    assert.equal(normalizeQqMailAuthCode('abcd efgh ijkl mnop'), 'abcdefghijklmnop', '授权码应自动去除空格');
    const mailOff = new QqMailNotifier({ user: '', authCode: '' });
    const mailOn = new QqMailNotifier({ user: '12345678', authCode: 'abcd efgh ijkl mnop' });
    assert.equal(mailOff.isConfigured(), false, '未填 QQ 邮箱与授权码时不应激活');
    assert.equal(mailOn.isConfigured(), true, '填写 QQ 号与授权码后通道应激活');
    const mimeMsg = buildQqMailMimeMessage({
      from: '12345678@qq.com',
      to: '12345678@qq.com',
      payload: {
        title: '【新发笔记】测试提醒',
        body: '发现新笔记\n第二行内容',
        level: 'timeSensitive',
        url: 'http://localhost:3000/#note-1',
      },
    });
    assert.ok(mimeMsg.includes('Subject: =?UTF-8?B?'), '邮件主题应采用 UTF-8 Base64 编码');
    assert.ok(mimeMsg.includes('Content-Type: text/html; charset=UTF-8'), '邮件正文应为 UTF-8 HTML');
    const [, rawB64Body] = mimeMsg.split('\r\n\r\n');
    const decodedHtml = Buffer.from((rawB64Body || '').replace(/\r\n/g, ''), 'base64').toString('utf8');
    assert.ok(
      decodedHtml.includes('【新发笔记】测试提醒') && decodedHtml.includes('http://localhost:3000/#note-1'),
      'Base64 解码后的 HTML 正文应完整保留中文标题与跳转链接'
    );
    const hubNone = new NotificationHub({ ...testConfig, barkKey: '', qqMailUser: '', qqMailAuthCode: '' });
    const hubQqOnly = new NotificationHub({
      ...testConfig,
      barkKey: '',
      qqMailUser: '12345678@qq.com',
      qqMailAuthCode: 'abcdefghijklmnop',
    });
    assert.equal(hubNone.hasActiveChannel(), false, 'Bark 与 QQ 邮箱均未配置时不应有活跃通道');
    assert.equal(hubQqOnly.hasActiveChannel(), true, '仅配置 QQ 邮箱时应可独立触发通知');
    const rTestMailOff = await app.request('/api/actions/test-qq-mail', { method: 'POST' });
    assert.equal(rTestMailOff.status, 200);
    const testMailOffJson = (await rTestMailOff.json()) as { ok: boolean };
    assert.equal(testMailOffJson.ok, false, '未配置 QQ 邮箱时测试邮件接口应返回 ok=false');
    console.log('✓ [通过] 6. 三态分层选帖、评论者缓存防重查与 QQ 邮箱 SMTPS 通知通道校验');

    // ------------------------------------------------------------------
    // 测试 7：切换监控目标账号后全维度完全隔离 & 0->1 篇笔记详情抓取校验
    // ------------------------------------------------------------------
    // 7.1 0 篇历史笔记 -> 发现第 1 篇笔记时，轻量模式必须进详情页抓取
    const zeroToOneSel = selectNotesToInspect({
      mode: 'PROFILE_LIGHT',
      catalogNotes: [mockCatalog[0]],
      knownNoteSnapshots: {},
      knownProfileInteractionNum: 0,
      currentProfileInteractionNum: 10,
    });
    assert.deepEqual(
      Array.from(zeroToOneSel.inspectIds),
      ['n_1'],
      '历史 0 篇笔记变为 1 篇笔记时，轻量主页模式必须进入该笔记详情页'
    );

    // 7.2 切换到全新账号 test_uid_002（尚未首次采集前）-> 统计、动态、备份、汇总必须全部归零，不继承账号 A
    const cfgUserB: AppConfig = {
      ...testConfig,
      targetProfileUrl: 'https://www.xiaohongshu.com/user/profile/test_uid_002',
    };
    scheduler.reloadConfig(cfgUserB);
    scheduler.pauseManual(); // 防止测试中触发后台计时器

    const rOvEmptyB = await app.request('/api/overview');
    const ovEmptyB = (await rOvEmptyB.json()) as {
      profile: unknown;
      stats: { totalNotes: number; totalComments: number; comparisonsCount: number };
      recentEvents: unknown[];
      ipHistory: unknown[];
      avatarHistory: unknown[];
      profileFieldHistory: unknown[];
    };
    assert.equal(ovEmptyB.profile, null, '切到未采集过的新账号时 profile 应为 null，不残留旧账号');
    assert.equal(ovEmptyB.stats.totalNotes, 0, '新账号笔记数应为 0，不继承旧账号');
    assert.equal(ovEmptyB.stats.totalComments, 0, '新账号评论数应为 0，不继承旧账号');
    assert.equal(ovEmptyB.stats.comparisonsCount, 0, '新账号对比记录数应为 0');
    assert.equal(ovEmptyB.recentEvents.length, 0, '新账号动态列表应为空，不继承旧账号动态');
    assert.equal(ovEmptyB.ipHistory.length, 0);
    assert.equal(ovEmptyB.avatarHistory.length, 0);
    assert.equal(ovEmptyB.profileFieldHistory.length, 0);

    const rNotesEmptyB = await app.request('/api/notes');
    const notesEmptyB = (await rNotesEmptyB.json()) as { notes: unknown[] };
    assert.equal(notesEmptyB.notes.length, 0, '新账号本地备份列表应为空');

    const rCompEmptyB = await app.request('/api/comparisons');
    const compEmptyB = (await rCompEmptyB.json()) as { records: unknown[] };
    assert.equal(compEmptyB.records.length, 0, '新账号变动对比列表应为空');

    const rRepEmptyB = await app.request('/api/daily-report?date=2099-05-01');
    const repEmptyB = (await rRepEmptyB.json()) as { report: unknown; hasActivity: boolean };
    assert.equal(repEmptyB.report, null, '新账号不应继承旧账号的每日汇总报告');
    assert.equal(repEmptyB.hasActivity, false, '新账号不应继承旧账号的每日动静状态');

    // 7.3 新账号 test_uid_002 完成首次备份（1 篇笔记、0 条评论）-> 统计与列表严格为 1 篇笔记 0 评论，建档文案不带旧账号评论数
    const userBBaselineIso = new Date(2099, 4, 2, 10, 0, 0).toISOString();
    const userBRes = await processCollectResult(
      {
        status: 'OK',
        isFullCatalogScan: true,
        profile: {
          userId: 'test_uid_002',
          redId: 'xhs_user_b',
          nickname: '单笔记账号B',
          gender: '男',
          avatar: 'https://example.com/avatar_b.webp',
          desc: '只有一篇笔记',
          ipLocation: '江苏',
          followsRaw: '10',
          followsNum: 10,
          fansRaw: '20',
          fansNum: 20,
          interactionRaw: '38',
          interactionNum: 38,
        },
        notes: [
          {
            noteId: 'selftest_userb_only_note',
            xsecToken: 'tok_b1',
            title: '账号B的唯一一篇笔记',
            desc: '正文内容',
            noteType: 'normal',
            publishedAt: new Date(2099, 4, 1, 12, 0, 0).getTime(),
            updatedAt: new Date(2099, 4, 1, 12, 0, 0).getTime(),
            renderedTimeText: '昨天 12:00 江苏',
            ipLocation: '江苏',
            likedRaw: '38',
            likedNum: 38,
            collectedRaw: '5',
            collectedNum: 5,
            commentRaw: '0',
            commentNum: 0,
            coverUrl: 'https://example.com/b1.webp',
            imageUrls: ['https://example.com/b1.webp'],
            detailLoaded: true,
          },
        ],
        noteComments: new Map(),
      },
      db,
      cfgUserB,
      { skipMediaDownload: true, overrideNowIso: userBBaselineIso }
    );
    assert.equal(userBRes.isBaselineRun, true);
    assert.ok(
      userBRes.events[0]?.body.includes('1 篇笔记') &&
        userBRes.events[0]?.body.includes('0 条历史评论'),
      `账号 B 首次建档文案应准确报告自身 1 篇笔记 0 条评论，实际为: ${userBRes.events[0]?.body}`
    );

    const rOvB = await app.request('/api/overview');
    const ovB = (await rOvB.json()) as {
      profile: { userId: string };
      stats: { totalNotes: number; totalComments: number };
      recentEvents: Array<{ userId?: string }>;
    };
    assert.equal(ovB.profile.userId, 'test_uid_002');
    assert.equal(ovB.stats.totalNotes, 1, '账号 B 笔记数应严格为 1');
    assert.equal(ovB.stats.totalComments, 0, '账号 B 评论数应严格为 0');
    assert.equal(ovB.recentEvents.length, 0, '账号 B 刚建档时，概览最新动态应过滤 BASELINE_READY 系统提醒，保持 0 条且不混入账号 A');
    assert.equal(
      db.getRecentEvents(10, undefined, 'test_uid_002').length,
      1,
      '数据库底层仍应保留账号 B 的 1 条首次备份系统记录供推送/日志追溯'
    );

    // 7.4 切回账号 A（test_uid_001）-> 仍记得已完成首次建档，且数据与日报完整保留互不串台
    scheduler.reloadConfig(testConfig);
    scheduler.pauseManual();
    assert.equal(
      db.isBaselineCompletedForUser('test_uid_001'),
      true,
      '切回原账号 A 后仍应记得已完成首次建档，不应重复建档'
    );
    const rOvBackA = await app.request('/api/overview');
    const ovBackA = (await rOvBackA.json()) as {
      profile: { userId: string };
      stats: { totalNotes: number; totalComments: number };
      recentEvents: Array<{ userId?: string }>;
    };
    assert.equal(ovBackA.profile.userId, 'test_uid_001');
    assert.equal(ovBackA.stats.totalNotes, 3, '切回账号 A 应准确恢复其全部 3 篇笔记统计');
    assert.equal(ovBackA.stats.totalComments, 3, '切回账号 A 应准确恢复其全部 3 条评论统计');
    assert.ok(
      ovBackA.recentEvents.every((e) => e.userId === 'test_uid_001'),
      '切回账号 A 后动态列表绝不能混入账号 B 的动态'
    );
    const rRepBackA = await app.request('/api/daily-report?date=2099-05-01');
    const repBackA = (await rRepBackA.json()) as { report: { account: { userId: string } } | null };
    assert.equal(repBackA.report?.account.userId, 'test_uid_001', '账号 A 的历史日报应完整保留');
    console.log('✓ [通过] 7. 多账号切换全维度数据隔离、切回免重建档 & 0→1 篇笔记详情抓取校验');

    // ------------------------------------------------------------------
    // 测试 8：云端模式（Cookie 解析、公网直达链接、纯 HTTP 密码鉴权、健康检查）
    // ------------------------------------------------------------------
    // 8.1 Cookie 多格式解析 + 域名白名单过滤
    const parsedFromExport = parseImportedCookiesInput(
      JSON.stringify({
        exportedAt: '2099-05-01T00:00:00.000Z',
        cookies: [
          { name: 'web_session', value: 'sess_123', domain: '.xiaohongshu.com', path: '/' },
          { name: 'other_site', value: 'leak', domain: '.example.com', path: '/' },
        ],
      })
    );
    assert.equal(parsedFromExport.length, 1, '导出 JSON 解析必须自动过滤非小红书域名 Cookie');
    assert.equal(parsedFromExport[0]?.name, 'web_session');

    const parsedFromArray = parseImportedCookiesInput(
      JSON.stringify([
        { name: 'a1', value: 'a1_val', domain: '.xiaohongshu.com', sameSite: 'no_restriction' },
        { name: 'webId', value: 'wid_val', domain: '.xhscdn.com', expirationDate: 1999999999 },
      ])
    );
    assert.equal(parsedFromArray.length, 2, '应兼容 Cookie-Editor 数组格式及 xhscdn 域名');
    assert.equal(parsedFromArray[0]?.sameSite, 'None');

    const parsedFromHeader = parseImportedCookiesInput('Cookie: web_session=abc; a1=def; gid=ghi');
    assert.equal(parsedFromHeader.length, 3, '应兼容浏览器请求头 Cookie: 字符串格式');
    assert.equal(parsedFromHeader[0]?.domain, '.xiaohongshu.com');

    // 8.2 公网直达地址与跨平台浏览器路径探测
    const prevPubEnv = process.env.PUBLIC_URL;
    const prevPwdEnv = process.env.WEB_PASSWORD;
    try {
      delete process.env.PUBLIC_URL;
      assert.equal(
        resolveDashboardBaseUrl({ port: 3000, publicBaseUrl: '' }),
        'http://localhost:3000'
      );
      assert.equal(
        resolveDashboardBaseUrl({ port: 3000, publicBaseUrl: 'http://198.51.100.10:3000///' }),
        'http://198.51.100.10:3000'
      );
      process.env.PUBLIC_URL = 'https://xhs.example.com/';
      assert.equal(
        resolveDashboardBaseUrl({ port: 3000, publicBaseUrl: 'http://198.51.100.10:3000' }),
        'https://xhs.example.com'
      );
      assert.equal(typeof detectChromePath(), 'string');

      // 8.3 公网访问密码锁（纯 HTTP IPv4 兼容 + HTTPS 自动加 Secure + /api/health 放行）
      process.env.WEB_PASSWORD = 'test-cloud-secret-99';

      const rHealth = await app.request('/api/health');
      assert.equal(rHealth.status, 200, '健康检查接口即使开启密码锁也必须放行');
      const healthJson = (await rHealth.json()) as { ok: boolean; authEnabled: boolean };
      assert.equal(healthJson.ok, true);
      assert.equal(healthJson.authEnabled, true);

      const rUnauthApi = await app.request('/api/overview');
      assert.equal(rUnauthApi.status, 401, '未登录访问 API 必须返回 401');

      const rUnauthPage = await app.request('/');
      assert.equal(rUnauthPage.status, 302, '未登录访问首页必须 302 跳转至 /login');
      assert.equal(rUnauthPage.headers.get('location'), '/login');

      const rLoginPage = await app.request('/login');
      assert.equal(rLoginPage.status, 200);
      const loginHtml = await rLoginPage.text();
      assert.ok(loginHtml.includes('togglePwdBtn'), '公网密码登录页应包含小眼睛密码显示切换按钮');
      const loginScript = loginHtml.match(/<script>([\s\S]*?)<\/script>/);
      assert.ok(loginScript && loginScript[1], '登录页应包含内联提交脚本');
      new vm.Script(loginScript[1]);

      const rWrongPwd = await app.request('http://198.51.100.10:3000/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'wrong-password' }),
      });
      assert.equal(rWrongPwd.status, 401, '错误密码必须返回 401');

      const rHttpLogin = await app.request('http://198.51.100.10:3000/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'test-cloud-secret-99' }),
      });
      assert.equal(rHttpLogin.status, 200, '正确密码应登录成功');
      const httpSetCookie = rHttpLogin.headers.get('set-cookie') || '';
      assert.ok(httpSetCookie.includes('HttpOnly'), '会话 Cookie 必须开启 HttpOnly');
      assert.ok(
        !httpSetCookie.includes('Secure'),
        '纯 HTTP IPv4 访问时不能带 Secure 标记，否则浏览器会丢弃登录态'
      );

      const rHttpsLogin = await app.request('http://198.51.100.10:3000/api/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-forwarded-proto': 'https',
        },
        body: JSON.stringify({ password: 'test-cloud-secret-99' }),
      });
      assert.equal(rHttpsLogin.status, 200);
      const httpsSetCookie = rHttpsLogin.headers.get('set-cookie') || '';
      assert.ok(httpsSetCookie.includes('Secure'), 'HTTPS 反代访问时应自动附加 Secure 标记');

      const cookiePair = httpSetCookie.split(';')[0] || '';
      const rAuthedApi = await app.request('http://198.51.100.10:3000/api/overview', {
        headers: { Cookie: cookiePair },
      });
      assert.equal(rAuthedApi.status, 200, '携带有效登录 Cookie 访问 /api/overview 必须返回 200');
      const authedOv = (await rAuthedApi.json()) as { status: { authEnabled?: boolean } };
      assert.equal(authedOv.status.authEnabled, true);

      const rLogout = await app.request('http://198.51.100.10:3000/api/auth/logout', {
        method: 'POST',
        headers: { Cookie: cookiePair },
      });
      assert.equal(rLogout.status, 200);
      assert.ok((rLogout.headers.get('set-cookie') || '').includes('Max-Age=0'));

      // 8.4 网页扫码完整交互模式切换与无活跃会话防崩溃校验
      const rQrMode = await app.request('http://198.51.100.10:3000/api/actions/login-qr/mode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookiePair },
        body: JSON.stringify({ interactive: true }),
      });
      assert.equal(rQrMode.status, 200);
      const qrModeJson = (await rQrMode.json()) as { ok: boolean; state: { interactiveMode?: boolean } };
      assert.equal(qrModeJson.ok, true);
      assert.equal(qrModeJson.state.interactiveMode, true);

      const rQrInputIdle = await app.request('http://198.51.100.10:3000/api/actions/login-qr/input', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookiePair },
        body: JSON.stringify({ type: 'click', x: 500, y: 400 }),
      });
      assert.equal(rQrInputIdle.status, 200);
      const qrInputIdleJson = (await rQrInputIdle.json()) as { ok: boolean };
      assert.equal(qrInputIdleJson.ok, false, '无活跃扫码会话时转发点击应优雅返回 false');
    } finally {
      if (prevPubEnv === undefined) delete process.env.PUBLIC_URL;
      else process.env.PUBLIC_URL = prevPubEnv;
      if (prevPwdEnv === undefined) delete process.env.WEB_PASSWORD;
      else process.env.WEB_PASSWORD = prevPwdEnv;
    }
    console.log('✓ [通过] 8. 云端模式（Cookie 多格式解析、公网链接、纯 HTTP/HTTPS 密码鉴权与健康检查）');

    // ------------------------------------------------------------------
    // 测试 9：本地 ⇄ 云端一键无损合并同步（真实 HTTP + 密码鉴权 + 增量图文文件 + 严格幂等）
    // ------------------------------------------------------------------
    // 9.1 路径安全防越权校验
    assert.equal(normalizeSyncRelPath('../config/config.local.json'), null);
    assert.equal(normalizeSyncRelPath('database/monitor.db'), null);
    assert.equal(normalizeSyncRelPath('photos/notes/n1/img_1.webp'), 'photos/notes/n1/img_1.webp');
    assert.equal(normalizeSyncRelPath('reports/daily-report-2099-05-01.md'), 'reports/daily-report-2099-05-01.md');

    const tmpSyncBase = fs.mkdtempSync(path.join(os.tmpdir(), 'xhs-sync-test-'));
    const localSyncStorage = path.join(tmpSyncBase, 'local-storage');
    const cloudSyncStorage = path.join(tmpSyncBase, 'cloud-storage');
    const localSyncDb = new MonitorDatabase(':memory:');
    const cloudSyncDb = new MonitorDatabase(':memory:');
    const cloudSyncScheduler = new MonitorScheduler(cloudSyncDb, {
      ...testConfig,
      targetProfileUrl: '',
      targetRemark: '',
      barkKey: '',
      qqMailUser: '',
      qqMailAuthCode: '',
      port: 3001,
      publicBaseUrl: 'http://198.51.100.10:3001',
      chromeExecutablePath: '/usr/bin/google-chrome-stable',
      headless: true,
    });
    let localSyncCfg: AppConfig = {
      ...testConfig,
      targetProfileUrl: 'https://www.xiaohongshu.com/user/profile/sync_uid_001',
      targetRemark: '本地备注名',
      barkKey: 'sync_bark_key_12345',
      qqMailUser: '88888@qq.com',
      qqMailAuthCode: 'abcdefghijklmnop',
      nightModePushEnabled: false,
      chromeExecutablePath: 'C:\\Windows\\chrome.exe',
      headless: false,
    };
    const prevSyncPwd = process.env.WEB_PASSWORD;
    let cloudServer: ReturnType<typeof serve> | null = null;

    try {
      process.env.WEB_PASSWORD = 'sync-test-password-888';

      // 构造本地独有数据：1篇已删老帖 + 本地图片 + 1篇共有帖(早期时间+锁定时间+旧赞10) + 本地 IP
      localSyncDb.setMeta('web_auth_salt', 'local-private-salt-must-not-leak');
      localSyncDb.setMeta('baseline_completed:sync_uid_001', '1');
      const localDumpCheck = localSyncDb.exportSyncDump();
      assert.ok(
        !localDumpCheck.tables.kv_meta.some((m) => String(m.key || '').startsWith('web_auth_')),
        '导出数据包绝不能包含 web_auth_salt 私有盐值'
      );

      await processCollectResult(
        {
          status: 'OK',
          isFullCatalogScan: true,
          profile: {
            userId: 'sync_uid_001',
            redId: 'sync_red_1',
            nickname: '同步测试博主',
            gender: '女',
            avatar: 'https://example.com/sync_av.webp',
            desc: '初始签名',
            ipLocation: '上海',
            followsRaw: '10',
            followsNum: 10,
            fansRaw: '100',
            fansNum: 100,
            interactionRaw: '200',
            interactionNum: 200,
          },
          notes: [
            {
              noteId: 'sync_note_local_deleted',
              xsecToken: 'tok_del',
              title: '本地抢救的已删笔记',
              desc: '只在本地保存了原文和原图',
              noteType: 'normal',
              publishedAt: new Date(2099, 5, 1, 10, 0, 0).getTime(),
              updatedAt: new Date(2099, 5, 1, 10, 0, 0).getTime(),
              renderedTimeText: '2099-06-01 10:00',
              ipLocation: '上海',
              likedRaw: '5',
              likedNum: 5,
              collectedRaw: '2',
              collectedNum: 2,
              commentRaw: '0',
              commentNum: 0,
              coverUrl: 'https://example.com/del.webp',
              imageUrls: ['https://example.com/del.webp'],
              detailLoaded: true,
            },
            {
              noteId: 'sync_note_shared',
              xsecToken: 'tok_shared',
              title: '双方共有的老笔记',
              desc: '共有正文',
              noteType: 'normal',
              publishedAt: new Date(2099, 5, 1, 12, 0, 0).getTime(),
              updatedAt: new Date(2099, 5, 1, 12, 0, 0).getTime(),
              renderedTimeText: '昨天 12:00',
              ipLocation: '上海',
              likedRaw: '10',
              likedNum: 10,
              collectedRaw: '3',
              collectedNum: 3,
              commentRaw: '0',
              commentNum: 0,
              coverUrl: 'https://example.com/s1.webp',
              imageUrls: ['https://example.com/s1.webp'],
              detailLoaded: true,
            },
          ],
          noteComments: new Map(),
        },
        localSyncDb,
        { ...testConfig, targetProfileUrl: 'https://www.xiaohongshu.com/user/profile/sync_uid_001' },
        { skipMediaDownload: true, overrideNowIso: '2099-06-01T14:00:00.000Z' }
      );
      const localDelNote = localSyncDb.getNote('sync_note_local_deleted')!;
      localSyncDb.upsertNote({
        ...localDelNote,
        status: 'DELETED',
        deletedDetectedAt: '2099-06-01T15:00:00.000Z',
        estimatedDeletedAt: '2099-06-01T14:30:00.000Z',
        estimatedDeleteWindow: '2099-06-01 14:00 ~ 15:00',
      });
      const localSharedNote = localSyncDb.getNote('sync_note_shared')!;
      localSyncDb.upsertNote({
        ...localSharedNote,
        imageUrls: ['https://sns-webpic-qc.xhscdn.com/209906010100/aaa/shared_same_key!nd_dft_wlteh_webp_3'],
        verifiedPublishMs: new Date(2099, 5, 1, 12, 0, 0).getTime(),
        verifiedTimeText: '2099-06-01 12:00:00',
        localPhotoPaths: ['/photos/notes/sync_note_shared/img_1.webp'],
      });
      refreshAllReviewAnalyticsSnapshots(localSyncDb, 'sync_uid_001');

      // 写入本地测试图片与图文备份 JSON
      const localDelDir = path.join(localSyncStorage, 'photos', 'notes', 'sync_note_local_deleted');
      fs.mkdirSync(localDelDir, { recursive: true });
      fs.writeFileSync(path.join(localDelDir, 'img_1.webp'), Buffer.from('LOCAL-DELETED-IMG-BYTES'));
      fs.writeFileSync(path.join(localDelDir, '笔记图文信息备份.json'), JSON.stringify({ noteId: 'sync_note_local_deleted' }));

      // 构造云端独有数据：1篇云端新帖 + 云端图片 + 共有帖的新互动数99与第2张图
      await processCollectResult(
        {
          status: 'OK',
          isFullCatalogScan: true,
          profile: {
            userId: 'sync_uid_001',
            redId: 'sync_red_1',
            nickname: '同步测试博主',
            gender: '女',
            avatar: 'https://example.com/sync_av.webp',
            desc: '初始签名',
            ipLocation: '北京',
            followsRaw: '11',
            followsNum: 11,
            fansRaw: '120',
            fansNum: 120,
            interactionRaw: '350',
            interactionNum: 350,
          },
          notes: [
            {
              noteId: 'sync_note_shared',
              xsecToken: 'tok_shared_new',
              title: '双方共有的老笔记',
              desc: '共有正文',
              noteType: 'normal',
              publishedAt: new Date(2099, 5, 1, 12, 0, 0).getTime(),
              updatedAt: new Date(2099, 5, 2, 10, 0, 0).getTime(),
              renderedTimeText: '06-01',
              ipLocation: '北京',
              likedRaw: '99',
              likedNum: 99,
              collectedRaw: '20',
              collectedNum: 20,
              commentRaw: '1',
              commentNum: 1,
              coverUrl: 'https://sns-webpic-qc.xhscdn.com/209906020900/bbb/shared_same_key!nd_dft_wlteh_webp_3',
              imageUrls: [
                'https://sns-webpic-qc.xhscdn.com/209906020900/bbb/shared_same_key!nd_dft_wlteh_webp_3',
                'https://sns-webpic-qc.xhscdn.com/209906020900/ccc/shared_img_2!nd_dft_wlteh_webp_3',
              ],
              detailLoaded: true,
            },
            {
              noteId: 'sync_note_cloud_new',
              xsecToken: 'tok_cloud',
              title: '云端新捕获的笔记',
              desc: '关机期间云端抓到的',
              noteType: 'normal',
              publishedAt: new Date(2099, 5, 2, 9, 0, 0).getTime(),
              updatedAt: new Date(2099, 5, 2, 9, 0, 0).getTime(),
              renderedTimeText: '刚刚',
              ipLocation: '北京',
              likedRaw: '12',
              likedNum: 12,
              collectedRaw: '4',
              collectedNum: 4,
              commentRaw: '0',
              commentNum: 0,
              coverUrl: 'https://example.com/c1.webp',
              imageUrls: ['https://example.com/c1.webp'],
              detailLoaded: true,
            },
          ],
          noteComments: new Map(),
        },
        cloudSyncDb,
        { ...testConfig, targetProfileUrl: 'https://www.xiaohongshu.com/user/profile/sync_uid_001' },
        { skipMediaDownload: true, overrideNowIso: '2099-06-02T09:30:00.000Z' }
      );
      cloudSyncDb.mergeSyncDump({
        schemaVersion: 1,
        exportedAt: '2099-06-02T09:31:00.000Z',
        tables: {
          ...cloudSyncDb.exportSyncDump().tables,
          notes: [
            {
              ...cloudSyncDb.exportSyncDump().tables.notes.find((n) => n.note_id === 'sync_note_shared')!,
              local_photo_paths_json: JSON.stringify(['/photos/notes/sync_note_shared/img_2.webp']),
            },
          ],
        },
      });
      const cloudNewDir = path.join(cloudSyncStorage, 'photos', 'notes', 'sync_note_cloud_new');
      fs.mkdirSync(cloudNewDir, { recursive: true });
      fs.writeFileSync(path.join(cloudNewDir, 'img_1.webp'), Buffer.from('CLOUD-NEW-IMG-BYTES'));

      // 启动真实 HTTP 云端测试服务（随机空闲端口）
      const cloudApp = createWebApp(cloudSyncDb, cloudSyncScheduler, {
        storageRoot: cloudSyncStorage,
      });
      const cloudPort = await new Promise<number>((resolve) => {
        cloudServer = serve(
          { fetch: cloudApp.fetch, hostname: '127.0.0.1', port: 0 },
          (info) => resolve(info.port)
        );
      });
      const remoteUrl = `http://127.0.0.1:${cloudPort}`;

      // 9.2 密码错误必须被清晰拦截
      const badSync = await executeCloudSync(localSyncDb, {
        remoteUrl,
        remotePassword: 'wrong-password',
        direction: 'BOTH',
        localStorageRoot: localSyncStorage,
      });
      assert.equal(badSync.ok, false, '错误密码同步必须被拒绝');

      // 9.3 首次双向无损合并同步（含配置一并同步 + 隔离本机浏览器路径/端口/公网地址）
      const sync1 = await executeCloudSync(localSyncDb, {
        remoteUrl,
        remotePassword: 'sync-test-password-888',
        direction: 'BOTH',
        localStorageRoot: localSyncStorage,
        localConfig: localSyncCfg,
        applyLocalConfig: (partial) => {
          localSyncCfg = { ...localSyncCfg, ...partial };
          return localSyncCfg;
        },
      });
      assert.equal(sync1.ok, true, `首次双向合并同步应成功，实际错误: ${sync1.message}`);
      assert.equal(sync1.filesDownloaded, 1, '应从云端增量下载 1 个缺失图片');
      assert.equal(sync1.filesUploaded, 2, '应向云端增量上传 2 个本地缺失文件');
      assert.equal(sync1.pushed?.configSynced, true, '首次同步应将本地配置一并推送至空白云端');

      // 校验云端自动继承监控目标/推送/开关配置，同时严格保留 Linux 路径、端口与公网地址
      const cloudSyncedCfg = cloudSyncScheduler.getConfig();
      assert.equal(
        cloudSyncedCfg.targetProfileUrl,
        'https://www.xiaohongshu.com/user/profile/sync_uid_001',
        '云端应自动同步本地目标链接'
      );
      assert.equal(cloudSyncedCfg.targetRemark, '本地备注名');
      assert.equal(cloudSyncedCfg.barkKey, 'sync_bark_key_12345');
      assert.equal(cloudSyncedCfg.qqMailUser, '88888@qq.com');
      assert.equal(cloudSyncedCfg.qqMailAuthCode, 'abcdefghijklmnop');
      assert.equal(cloudSyncedCfg.nightModePushEnabled, false);
      assert.equal(cloudSyncedCfg.chromeExecutablePath, '/usr/bin/google-chrome-stable', '绝不能用 Windows 路径覆盖 Linux 云端 Chrome 路径');
      assert.equal(cloudSyncedCfg.headless, true, '绝不能把云端 headless 覆盖为 false');
      assert.equal(cloudSyncedCfg.port, 3001, '绝不能覆盖云端监听端口');
      assert.equal(cloudSyncedCfg.publicBaseUrl, 'http://198.51.100.10:3001', '绝不能覆盖云端外部访问地址');
      assert.equal(localSyncCfg.targetProfileUrl, 'https://www.xiaohongshu.com/user/profile/sync_uid_001', '空白云端绝不能清空本地目标链接');
      assert.equal(localSyncCfg.chromeExecutablePath, 'C:\\Windows\\chrome.exe', '本地 Chrome 路径必须保持不变');
      cloudSyncScheduler.pauseManual();

      // 校验双方均拥有全部 3 篇笔记与完整合并后的共有笔记属性
      assert.equal(localSyncDb.getAllNotes('sync_uid_001').length, 3, '本地应拥有合并后的全部 3 篇笔记');
      assert.equal(cloudSyncDb.getAllNotes('sync_uid_001').length, 3, '云端应拥有合并后的全部 3 篇笔记');
      assert.equal(cloudSyncDb.getNote('sync_note_local_deleted')?.status, 'DELETED', '云端应完整保留本地已删帖状态');

      const mergedLocalShared = localSyncDb.getNote('sync_note_shared')!;
      const mergedCloudShared = cloudSyncDb.getNote('sync_note_shared')!;
      for (const shared of [mergedLocalShared, mergedCloudShared]) {
        assert.equal(shared.verifiedTimeText, '2099-06-01 12:00:00', '共有帖必须保留本地已锁定的精确发布时间');
        assert.equal(shared.likedNum, 99, '共有帖必须合并云端最新点赞数 99');
        assert.equal(shared.firstSeenAt, '2099-06-01T14:00:00.000Z', '共有帖必须保留更早的首次发现时间');
        assert.deepEqual(
          [...shared.localPhotoPaths].sort(),
          ['/photos/notes/sync_note_shared/img_1.webp', '/photos/notes/sync_note_shared/img_2.webp'],
          '共有帖图片路径必须取双方并集'
        );
        assert.equal(
          shared.imageUrls.length,
          2,
          '共有帖在本地与云端带不同临时签名 URL 时必须按图片核心 key 去重（1张共有同图 + 1张云端第2图 = 2张，绝不膨胀为3张）'
        );
      }
      assert.ok(
        cloudSyncDb.getReviewAnalyticsSnapshot('sync_uid_001', 'all'),
        '复盘分析快照应随双向同步一并同步到云端'
      );

      // 校验双方硬盘上的图片字节完全一致
      assert.equal(
        fs.readFileSync(path.join(localSyncStorage, 'photos', 'notes', 'sync_note_cloud_new', 'img_1.webp'), 'utf-8'),
        'CLOUD-NEW-IMG-BYTES'
      );
      assert.equal(
        fs.readFileSync(path.join(cloudSyncStorage, 'photos', 'notes', 'sync_note_local_deleted', 'img_1.webp'), 'utf-8'),
        'LOCAL-DELETED-IMG-BYTES'
      );

      // 9.4 再次执行双向合并：严格幂等（0 新增、0 更新、0 重复文件传输、配置已一致）
      const sync2 = await executeCloudSync(localSyncDb, {
        remoteUrl,
        remotePassword: 'sync-test-password-888',
        direction: 'BOTH',
        localStorageRoot: localSyncStorage,
        localConfig: localSyncCfg,
        applyLocalConfig: (partial) => {
          localSyncCfg = { ...localSyncCfg, ...partial };
          return localSyncCfg;
        },
      });
      assert.equal(sync2.ok, true);
      assert.equal(sync2.filesDownloaded, 0, '二次同步不应重复下载已有文件');
      assert.equal(sync2.filesUploaded, 0, '二次同步不应重复上传已有文件');
      assert.ok(!sync2.pulled?.configSynced && !sync2.pushed?.configSynced, '二次同步配置已一致不应重复写入');
      assert.equal(sync2.pulled?.notesInserted, 0);
      assert.equal(sync2.pulled?.notesUpdated, 0);
      assert.equal(sync2.pulled?.recordsAdded, 0);
      assert.equal(sync2.pushed?.notesInserted, 0);
      assert.equal(sync2.pushed?.notesUpdated, 0);
      assert.equal(sync2.pushed?.recordsAdded, 0);

      // 9.5 防止在云端服务器控制台误填自己公网地址造成「自己同步自己」
      const remoteHealth = (await (await fetch(`${remoteUrl}/api/health`)).json()) as {
        instanceId?: string;
      };
      assert.ok(remoteHealth.instanceId, '/api/health 必须返回唯一 instanceId 以拦截自同步');
      const selfSyncRes = await executeCloudSync(cloudSyncDb, {
        remoteUrl,
        remotePassword: 'sync-test-password-888',
        direction: 'BOTH',
        localStorageRoot: cloudSyncStorage,
        localInstanceId: remoteHealth.instanceId,
      });
      assert.equal(selfSyncRes.ok, false, '当远端 instanceId 与本机相同时必须拒绝自同步');
      assert.ok(selfSyncRes.message.includes('自身'), '拒绝自同步提示应明确告知请在本地电脑执行同步');

      // 9.6 同步乱序防退化 + 过期旧快照误报计数事件自动自愈回归测试
      const staleUid = 'sync_uid_stale_regression';
      const mkSnap = (follows: number) => ({
        userId: staleUid,
        redId: 'stale999',
        nickname: '时间序测试号',
        gender: '男',
        avatar: '',
        desc: '',
        ipLocation: '浙江',
        followsRaw: String(follows),
        followsNum: follows,
        fansRaw: '27',
        fansNum: 27,
        interactionRaw: '100',
        interactionNum: 100,
      });
      // 本地：停留在 06-10（关注 51），06-16 20:27 接管时未同步直接抓到 53 误报 51->53
      localSyncDb.insertProfileSnapshot(mkSnap(51), null, '2099-06-10T02:00:00.000Z');
      localSyncDb.insertProfileSnapshot(mkSnap(53), null, '2099-06-16T12:27:35.000Z');
      localSyncDb.insertEvent({
        userId: staleUid,
        eventType: 'FOLLOWS_CHANGED',
        title: '【关注变动】时间序测试号',
        body: '关注数变化：51 -> 53 (+2)（约 20:27）',
        level: 'active',
        shouldPush: true,
        triggersBurst: true,
        isActivity: true,
        beforeSnapshot: { follows: '51', followsNum: 51 },
        afterSnapshot: { follows: '53', followsNum: 53 },
        createdAt: '2099-06-16T12:27:35.000Z',
      });

      // 云端：06-13 真实发生 51->52 与 52->53，且 06-16 20:05 已是 53
      cloudSyncDb.insertProfileSnapshot(mkSnap(51), null, '2099-06-13T01:17:00.000Z');
      cloudSyncDb.insertProfileSnapshot(mkSnap(52), null, '2099-06-13T01:35:00.000Z');
      cloudSyncDb.insertEvent({
        userId: staleUid,
        eventType: 'FOLLOWS_CHANGED',
        title: '【关注变动】时间序测试号',
        body: '关注数变化：51 -> 52 (+1)（约 09:17~09:35）',
        level: 'active',
        shouldPush: true,
        triggersBurst: true,
        isActivity: true,
        beforeSnapshot: { follows: '51', followsNum: 51 },
        afterSnapshot: { follows: '52', followsNum: 52 },
        createdAt: '2099-06-13T01:35:00.000Z',
      });
      cloudSyncDb.insertProfileSnapshot(mkSnap(53), null, '2099-06-13T08:13:00.000Z');
      cloudSyncDb.insertEvent({
        userId: staleUid,
        eventType: 'FOLLOWS_CHANGED',
        title: '【关注变动】时间序测试号',
        body: '关注数变化：52 -> 53 (+1)（约 15:53~16:13）',
        level: 'active',
        shouldPush: true,
        triggersBurst: true,
        isActivity: true,
        beforeSnapshot: { follows: '52', followsNum: 52 },
        afterSnapshot: { follows: '53', followsNum: 53 },
        createdAt: '2099-06-13T08:13:00.000Z',
      });
      cloudSyncDb.insertProfileSnapshot(mkSnap(53), null, '2099-06-16T12:05:00.000Z');
      // 故意追加一条更早的历史旧快照到云端以制造 id 乱序（06-11 的 51 拿到更大 id）
      cloudSyncDb.insertProfileSnapshot(mkSnap(51), null, '2099-06-11T04:00:00.000Z');
      assert.equal(
        cloudSyncDb.getLatestProfile(staleUid)?.followsNum,
        53,
        'getLatestProfile 必须严格按 captured_at 倒序，绝不能因同步追加旧快照而退回到 51'
      );

      const sync3 = await executeCloudSync(localSyncDb, {
        remoteUrl,
        remotePassword: 'sync-test-password-888',
        direction: 'BOTH',
        localStorageRoot: localSyncStorage,
        dbOnly: true,
      });
      assert.equal(sync3.ok, true);
      for (const sideDb of [localSyncDb, cloudSyncDb]) {
        assert.equal(
          sideDb.getLatestProfile(staleUid)?.followsNum,
          53,
          '双端同步后 getLatestProfile 必须保持最新采集时刻的 53'
        );
        const evs = sideDb.getRecentEvents(20, undefined, staleUid, { excludeSystem: true });
        assert.equal(
          evs.length,
          2,
          '合并后必须自动清理 06-16 20:27 过期快照误报的 51->53，且完整保留 06-13 的 2 条真实关注变动'
        );
        assert.equal(
          evs[0]?.createdAt,
          '2099-06-13T08:13:00.000Z',
          'getRecentEvents 必须按 created_at 倒序返回（先 16:13 再 09:35）'
        );
        assert.equal(evs[1]?.createdAt, '2099-06-13T01:35:00.000Z');
      }
    } finally {
      if (prevSyncPwd === undefined) delete process.env.WEB_PASSWORD;
      else process.env.WEB_PASSWORD = prevSyncPwd;
      if (cloudServer) {
        await new Promise<void>((resolve) => cloudServer!.close(() => resolve()));
      }
      cloudSyncScheduler.stop();
      localSyncDb.close();
      cloudSyncDb.close();
      fs.rmSync(tmpSyncBase, { recursive: true, force: true });
    }
    console.log('✓ [通过] 9. 本地 ⇄ 云端一键无损合并同步（真实 HTTP 鉴权、全表去重、增量图文与二次幂等校验）');

    // ------------------------------------------------------------------
    // 测试 10：夜间模式（00:00–07:00）主页监控与变动升级全量 + 高频额外篇数自动一半与上限约束
    // ------------------------------------------------------------------
    // 10.1 高频额外检查最新篇数动态一半与上限约束
    assert.equal(resolveBurstExtraRecentNotes(null, 15), 8, '15 篇现存笔记默认一半应向上取整为 8 篇');
    assert.equal(resolveBurstExtraRecentNotes(null, 14), 7, '14 篇现存笔记默认一半应为 7 篇');
    assert.equal(resolveBurstExtraRecentNotes(null, 1), 1, '1 篇现存笔记默认一半应为 1 篇');
    assert.equal(resolveBurstExtraRecentNotes(null, 0), 0, '0 篇现存笔记应为 0 篇');
    assert.equal(resolveBurstExtraRecentNotes(5, 15), 5, '手动设为 5 篇（未超总篇数）应按 5 篇执行');
    assert.equal(resolveBurstExtraRecentNotes(25, 15), 15, '手动设为 25 篇不能超过现存 15 篇总笔记');
    assert.equal(resolveBurstExtraRecentNotes(0, 15), 0, '手动设为 0 篇应允许为 0');

    const mock15Notes = Array.from({ length: 15 }, (_, idx) => ({
      noteId: `nm_${idx + 1}`,
      xsecToken: '',
      title: `夜间测试笔记 ${idx + 1}`,
      desc: '',
      noteType: 'normal',
      publishedAt: null,
      updatedAt: null,
      renderedTimeText: '',
      ipLocation: '',
      likedRaw: '10',
      likedNum: 10,
      collectedRaw: '0',
      collectedNum: 0,
      commentRaw: '0',
      commentNum: 0,
      coverUrl: '',
      imageUrls: [],
      detailLoaded: false,
    }));
    const known15Snaps: Record<string, { title: string; likedNum: number }> = {};
    for (const n of mock15Notes) {
      known15Snaps[n.noteId] = { title: n.title, likedNum: n.likedNum };
    }

    // 高频模式默认 null（15 篇 -> 额外 8 篇）+ 1 篇变动帖（nm_12）= 共检查 9 篇
    const burstAutoHalfSel = selectNotesToInspect({
      mode: 'BURST_CHECK',
      catalogNotes: mock15Notes,
      knownNoteSnapshots: known15Snaps,
      priorityInspectNoteIds: ['nm_12'],
      burstExtraRecentNotesCount: null,
    });
    assert.equal(
      burstAutoHalfSel.inspectIds.size,
      9,
      '15 篇现存笔记默认自动一半为 8 篇，加 1 篇变动帖 nm_12 应共查 9 篇'
    );
    assert.ok(burstAutoHalfSel.inspectIds.has('nm_12'));
    assert.ok(burstAutoHalfSel.inspectIds.has('nm_8'));
    assert.ok(!burstAutoHalfSel.inspectIds.has('nm_9'));

    // 高频模式手动超限（99 篇 > 15 篇）应自动封顶为全部 15 篇
    const burstClampedSel = selectNotesToInspect({
      mode: 'BURST_CHECK',
      catalogNotes: mock15Notes,
      knownNoteSnapshots: known15Snaps,
      burstExtraRecentNotesCount: 99,
    });
    assert.equal(burstClampedSel.inspectIds.size, 15, '高频额外篇数上限不能超过现存总笔记数 15');

    // 10.2 夜间模式时间窗（00:00–07:00）
    assert.equal(isInNightModeWindow(new Date(2099, 5, 1, 0, 0, 0)), true, '00:00 属于夜间模式');
    assert.equal(isInNightModeWindow(new Date(2099, 5, 1, 3, 30, 0)), true, '03:30 属于夜间模式');
    assert.equal(isInNightModeWindow(new Date(2099, 5, 1, 6, 59, 59)), true, '06:59 属于夜间模式');
    assert.equal(isInNightModeWindow(new Date(2099, 5, 1, 7, 0, 0)), false, '07:00 已退出夜间模式');
    assert.equal(isInNightModeWindow(new Date(2099, 5, 1, 23, 59, 59)), false, '23:59 不属于夜间模式');

    // 10.3 夜间模式选帖：主页无任何变动 -> 0 篇详情；主页任意数据变动 -> 自动升级检查全部 15 篇
    const baseNightProfile = {
      userId: 'night_u1',
      redId: 'night_r1',
      nickname: '夜间博主',
      gender: '女',
      avatar: 'https://example.com/night_av.webp',
      desc: '晚安',
      ipLocation: '上海',
      followsRaw: '20',
      followsNum: 20,
      fansRaw: '100',
      fansNum: 100,
      interactionRaw: '500',
      interactionNum: 500,
    };
    const baseNightKnownSummary = {
      nickname: '夜间博主',
      gender: '女',
      desc: '晚安',
      avatarKey: extractXhsImageKey(baseNightProfile.avatar),
      ipLocation: '上海',
      followsNum: 20,
      fansNum: 100,
      interactionNum: 500,
    };

    const nightQuietSel = selectNotesToInspect({
      mode: 'NIGHT_PROFILE',
      catalogNotes: mock15Notes,
      knownActiveNoteIds: mock15Notes.map((n) => n.noteId),
      knownNoteSnapshots: known15Snaps,
      knownProfileSummary: baseNightKnownSummary,
      currentProfile: baseNightProfile,
      isFullCatalogScan: true,
    });
    assert.equal(nightQuietSel.inspectIds.size, 0, '夜间模式主页无变动时必须 0 篇详情，仅查主页');
    assert.equal(nightQuietSel.escalatedToFull, false);

    // 夜间主页粉丝数变动（100 -> 101）-> 立即升级检查全部 15 篇笔记
    const nightFansChangedSel = selectNotesToInspect({
      mode: 'NIGHT_PROFILE',
      catalogNotes: mock15Notes,
      knownActiveNoteIds: mock15Notes.map((n) => n.noteId),
      knownNoteSnapshots: known15Snaps,
      knownProfileSummary: baseNightKnownSummary,
      currentProfile: { ...baseNightProfile, fansNum: 101, fansRaw: '101' },
      isFullCatalogScan: true,
    });
    assert.equal(nightFansChangedSel.inspectIds.size, 15, '夜间主页数据变动必须自动升级检查全部笔记');
    assert.equal(nightFansChangedSel.escalatedToFull, true);

    // 夜间主页缺失 1 篇已知笔记（疑似删帖）-> 立即升级检查全部剩余笔记
    const nightDeletedSel = selectNotesToInspect({
      mode: 'NIGHT_PROFILE',
      catalogNotes: mock15Notes.slice(1),
      knownActiveNoteIds: mock15Notes.map((n) => n.noteId),
      knownNoteSnapshots: known15Snaps,
      knownProfileSummary: baseNightKnownSummary,
      currentProfile: baseNightProfile,
      isFullCatalogScan: true,
    });
    assert.equal(nightDeletedSel.inspectIds.size, 14, '夜间主页发现少帖必须升级检查全部剩余笔记');
    assert.equal(nightDeletedSel.escalatedToFull, true);

    console.log('✓ [通过] 10. 夜间模式（00:00–07:00）主页监控与变动升级全量 & 高频动态一半上限校验');

    // ------------------------------------------------------------------
    // 测试 11：完整复盘版（日历有/无动静、本地库存储、多日画像与每日复盘推送接口）
    // ------------------------------------------------------------------
    // 11.1 复盘日历：2099-05-01 有动静（且已存 daily_reports），2099-05-02 模拟仅巡检无动静 -> 应准确标出「有 / 无」
    db.recordPatrolRun({
      userId: 'test_uid_001',
      runType: 'PROFILE_LIGHT',
      status: 'OK',
      notesScanned: 2,
      commentsScanned: 0,
      eventsCount: 0,
      startedAt: '2099-05-02T09:00:00.000Z',
    });
    const quietDayRes = runMidnightReconcileAndDailySummary(db, testConfig, '2099-05-02', {
      isNextDayVerified: false,
      overrideCheckNowIso: '2099-05-02T23:55:00.000Z',
    });
    assert.equal(quietDayRes.report.hasActivity, false, '无事件巡检日应标记为无动静');
    assert.ok(db.getDailyReport('2099-05-02', 'test_uid_001'), '无动静当日复盘也应存入本地库');

    const calData = buildMonthlyReviewCalendar(db, 'test_uid_001', '2099-05', '2099-05-10');
    const day1Cell = calData.days.find((d) => d.dateKey === '2099-05-01')!;
    const day2Cell = calData.days.find((d) => d.dateKey === '2099-05-02')!;
    const futureCell = calData.days.find((d) => d.dateKey === '2099-05-15')!;
    assert.equal(day1Cell.hasActivity, true, '2099-05-01 日历格必须显示「有」动静');
    assert.equal(day1Cell.hasSavedReport, true, '2099-05-01 必须标记已存入本地库');
    assert.equal(day2Cell.hasActivity, false, '2099-05-02 日历格必须显示「无」动静');
    assert.equal(day2Cell.isMonitored, true, '2099-05-02 必须识别为已监控日');
    assert.equal(futureCell.inFuture, true, '未来日期必须标记 inFuture');

    // 11.2 每日汇总资料变化箭头字段 + 大概变化时间区间与 24h 活动分布图严格一一对应（且绝不再发每日汇总推送）
    assert.equal(report.account.nicknameStart, '测试监控博主', '每日汇总应保留原名字用于箭头对比');
    assert.equal(report.account.nicknameEnd, '测试博主改名版', '每日汇总应展示更新后名字');
    assert.ok(report.account.nicknameChangeWindow?.includes('约 '), '改名变化应标注大概时间区间');
    assert.equal(report.account.avatarChanged, true, '换头像应标记 avatarChanged=true');
    assert.ok(report.account.avatarStart && report.account.avatarEnd && report.account.avatarStart !== report.account.avatarEnd, '换头像应同时返回新旧头像用于箭头对比');
    assert.equal(report.account.ipLocationStart, '上海');
    assert.equal(report.account.ipLocationEnd, '广东');
    assert.ok(report.account.ipChangeWindow?.includes('约 '), 'IP 变化应标注大概时间区间');
    assert.equal(report.account.followsNet, 0, '未变动的关注数净变化应为 0');
    assert.equal(report.account.fansNet, 5, '粉丝数变动应准确记录净变化 +5');
    assert.ok(report.account.fansChangeWindow?.includes('约 '), '粉丝变化应标注大概时间区间');
    assert.ok(Array.isArray(report.activityTimeline) && report.activityTimeline.length > 0, '有动静日必须产出带时间区间的活动明细');
    assert.ok(
      report.activityTimeline!.every((ev) => typeof ev.activityHour === 'number' && ev.activityHour >= 0 && ev.activityHour <= 23 && Boolean(ev.timeWindowText)),
      '每条动态必须带 activityHour 与大概变化时间区间 timeWindowText'
    );
    const sumHourly = report.hourlyActivity.reduce((a, b) => a + b, 0);
    assert.equal(sumHourly, report.activityTimeline!.length, '24 小时活动分布图总计必须与区间动态明细条数严格一致');
    const firstActiveH = report.hourlyActivity.findIndex((c) => c > 0);
    const lastActiveH = report.hourlyActivity.length - 1 - [...report.hourlyActivity].reverse().findIndex((c) => c > 0);
    assert.ok(firstActiveH >= 0 && lastActiveH > firstActiveH, '测试日应存在跨多小时活动分布');
    assert.equal(
      report.peakHoursText,
      `${String(firstActiveH).padStart(2, '0')}:00-${String(lastActiveH).padStart(2, '0')}:59`,
      '活动分布图时段范围应覆盖最早活跃小时到最晚活跃小时'
    );
    assert.equal(quietDayRes.report.peakHoursText, '无动静', '无动静日时段范围应显示无动静');
    assert.equal(quietDayRes.report.account.nicknameEnd, '测试博主改名版', '无动静日也应默认展示当前账号资料');
    assert.equal(quietDayRes.report.account.followsNet, 0, '无动静日净变化应为 0（不画箭头）');

    // 确认每日汇总已不再产生任何 DAILY_REPORT 推送事件
    const dailyEvBefore = db
      .getRecentEvents(100, 'DAILY_REPORT', 'test_uid_001')
      .length;
    runMidnightReconcileAndDailySummary(db, testConfig, '2099-05-01', {
      isNextDayVerified: true,
      overrideCheckNowIso: '2099-05-02T00:02:00.000Z',
    });
    assert.equal(
      db.getRecentEvents(100, 'DAILY_REPORT', 'test_uid_001').length,
      dailyEvBefore,
      '每日汇总静默更新不应再生成任何每日推送事件'
    );

    // 夜间模式消息推送开关校验
    const nightDt = new Date(2099, 5, 1, 2, 30, 0);
    const dayDt = new Date(2099, 5, 1, 10, 0, 0);
    assert.equal(
      shouldSuppressMonitorPushInNightMode({ nightModeEnabled: true, nightModePushEnabled: true }, nightDt),
      false,
      '夜间模式消息推送默认开启时，夜间变动应正常推送'
    );
    assert.equal(
      shouldSuppressMonitorPushInNightMode({ nightModeEnabled: true, nightModePushEnabled: false }, nightDt),
      true,
      '关闭夜间模式消息推送后，00:00–07:00 应静默不发推送'
    );
    assert.equal(
      shouldSuppressMonitorPushInNightMode({ nightModeEnabled: true, nightModePushEnabled: false }, dayDt),
      false,
      '关闭夜间模式消息推送不影响白天 07:00–24:00 正常推送'
    );
    assert.equal(
      shouldSuppressMonitorPushInNightMode({ nightModeEnabled: false, nightModePushEnabled: false }, nightDt),
      false,
      '夜间模式本身关闭时不受夜间静默开关影响'
    );

    const rCalApi = await app.request('/api/daily-report/calendar?month=2099-05');
    assert.equal(rCalApi.status, 200);
    const calApiJson = (await rCalApi.json()) as {
      ok: boolean;
      calendar: { monthKey: string; days: Array<{ dateKey: string; hasActivity: boolean }> };
    };
    assert.equal(calApiJson.ok, true);
    assert.equal(calApiJson.calendar.monthKey, '2099-05');
    assert.equal(
      calApiJson.calendar.days.find((d) => d.dateKey === '2099-05-01')?.hasActivity,
      true
    );

    // 11.3 复盘分析提取与本地库持久化存储（互动常客榜排除本人+最近互动定位 + 数据变化 + 高频作品）
    // 插入一条被监控人本人的回复评论，校验常客榜必须排除本人，且外部评论者必须带最近一次互动的 lastNoteId / lastCommentId
    db.upsertComment({
      commentId: 'c_owner_self_reply',
      noteId: 'selftest_old_note',
      parentId: 'c_new_on_old',
      userId: 'test_uid_001',
      userRedId: 'red_001',
      userXsecToken: '',
      nickname: '测试博主改名版',
      userAvatar: '',
      targetUserId: 'u_fan_3',
      targetRedId: 'xhs_arch_99',
      targetNickname: '考古网友C',
      content: '谢谢考古！',
      pictureUrls: [],
      localPhotoPaths: [],
      createdAt: new Date(2099, 4, 2, 10, 0, 0).getTime(),
      firstRenderedTimeText: '10分钟前',
      latestRenderedTimeText: '10分钟前',
      verifiedCreatedMs: new Date(2099, 4, 2, 10, 0, 0).getTime(),
      verifiedTimeText: '2099-05-02 10:00:00',
      ipLocation: '广东',
      likeCountRaw: '0',
      status: 'ACTIVE',
      isBaseline: false,
      firstSeenAt: '2099-05-02T02:05:00.000Z',
      firstSeenDateKey: '2099-05-02',
      lastSeenAt: '2099-05-02T02:05:00.000Z',
      deletedDetectedAt: null,
      estimatedDeleteWindow: null,
    });
    const profileAnalytics = buildMultiDayProfileAnalytics(db, 'test_uid_001', 'all', '2099-05-10');
    assert.ok(profileAnalytics.daysMonitored >= 2, '复盘分析应统计全部已监控天数');
    assert.ok(profileAnalytics.activeDays >= 1, '复盘分析应统计有动静天数');
    assert.ok(profileAnalytics.topCommenters.length >= 1, '复盘分析应聚合出互动常客榜');
    assert.ok(
      !profileAnalytics.topCommenters.some(
        (u) => u.userId === 'test_uid_001' || u.userRedId === 'red_001'
      ),
      '互动常客榜必须排除被监控人本人'
    );
    assert.ok(
      profileAnalytics.topCommenters.every((u) => Boolean(u.lastNoteId) && Boolean(u.lastCommentId)),
      '互动常客榜每位评论者必须携带最近一次互动的 lastNoteId 与 lastCommentId 以支持点击直达留言'
    );
    assert.ok(profileAnalytics.ipFootprint.length >= 2, '复盘分析应汇总历史 IP 城市足迹');
    assert.ok(profileAnalytics.topActiveNotes.length >= 1, '复盘分析应汇总高频互动作品');
    const savedAllSnapshot = db.getReviewAnalyticsSnapshot('test_uid_001', 'all');
    assert.ok(savedAllSnapshot && savedAllSnapshot.computedAt, '复盘分析结果必须持久化存储到 review_analytics_snapshots 表');
    assert.equal(savedAllSnapshot.activeDays, profileAnalytics.activeDays);

    const rProfileApi = await app.request('/api/analytics/profile?range=all');
    assert.equal(rProfileApi.status, 200);
    const profileApiJson = (await rProfileApi.json()) as {
      ok: boolean;
      analytics: { computedAt?: string; topCommenters: unknown[]; ipFootprint: unknown[] };
    };
    assert.equal(profileApiJson.ok, true);
    assert.equal(
      profileApiJson.analytics.computedAt,
      savedAllSnapshot.computedAt,
      '打开已有存档的复盘分析页时必须直接读取本地存档，绝不能刷新已存档时间'
    );
    assert.ok(profileApiJson.analytics.topCommenters.length >= 1);

    // 首次无存档的 7d 周期：第 1 次读取生成并存档，第 2 次读取必须严格保持同一已存档时间不变
    const rProfile7dFirst = await app.request('/api/analytics/profile?range=7d');
    assert.equal(rProfile7dFirst.status, 200);
    const profile7dFirst = (await rProfile7dFirst.json()) as {
      ok: boolean;
      analytics: { computedAt?: string };
    };
    assert.ok(profile7dFirst.analytics.computedAt, '首次无存档时应自动生成并持久化 computedAt');
    await new Promise((resolve) => setTimeout(resolve, 15));
    const rProfile7dSecond = await app.request('/api/analytics/profile?range=7d');
    assert.equal(rProfile7dSecond.status, 200);
    const profile7dSecond = (await rProfile7dSecond.json()) as {
      ok: boolean;
      analytics: { computedAt?: string };
    };
    assert.equal(
      profile7dSecond.analytics.computedAt,
      profile7dFirst.analytics.computedAt,
      '重复打开复盘分析页（未巡检且未同步）绝不能改动已存档时间'
    );

    // 顺手清理测试生成的 2099-05-02 日报文件
    cleanupPaths.push(
      path.join(REPORTS_DIR, 'daily-report-2099-05-02.md'),
      path.join(REPORTS_DIR, 'daily-report-2099-05-02.json')
    );

    console.log('✓ [通过] 11. 每日汇总日历 + 复盘分析持久化存储 & 00:02 推送规则校验');

    // ------------------------------------------------------------------
    // 测试 12：防误报改文回归测试（CDN 签名 URL 去重 + 历史早年编辑静默回填 vs 真实新编辑）
    // ------------------------------------------------------------------
    const editDb = new MonitorDatabase(':memory:');
    try {
      const editCfg: AppConfig = {
        ...testConfig,
        targetProfileUrl: 'https://www.xiaohongshu.com/user/profile/edit_uid_001',
      };
      const editProfile = {
        userId: 'edit_uid_001',
        redId: 'edit_red_1',
        nickname: '防误报测试号',
        gender: '女',
        avatar: 'https://sns-avatar-qc.xhscdn.com/avatar/edit_av_1.jpg',
        desc: '签名',
        ipLocation: '上海',
        followsRaw: '10',
        followsNum: 10,
        fansRaw: '20',
        fansNum: 20,
        interactionRaw: '30',
        interactionNum: 30,
      };
      const tBaseline = new Date(2099, 6, 10, 10, 0, 0).toISOString();
      await processCollectResult(
        {
          status: 'OK',
          isFullCatalogScan: true,
          profile: editProfile,
          notes: [
            {
              noteId: 'edit_n1',
              xsecToken: 'tok_e1',
              title: '普通日常',
              desc: '原文内容\r\n第二行',
              noteType: 'normal',
              publishedAt: new Date(2099, 5, 1, 12, 0, 0).getTime(),
              updatedAt: null, // 首次建档时详情未拿到历史编辑时间
              renderedTimeText: '2099-06-01',
              ipLocation: '上海',
              likedRaw: '5',
              likedNum: 5,
              collectedRaw: '1',
              collectedNum: 1,
              commentRaw: '0',
              commentNum: 0,
              coverUrl: 'https://sns-webpic-qc.xhscdn.com/209907100100/sig1/same_img_key_1!nd_dft_wlteh_webp_3',
              imageUrls: [
                'https://sns-webpic-qc.xhscdn.com/209907100100/sig1/same_img_key_1!nd_dft_wlteh_webp_3',
              ],
              detailLoaded: true,
            },
          ],
          noteComments: new Map(),
        },
        editDb,
        editCfg,
        { skipMediaDownload: true, overrideNowIso: tBaseline }
      );

      // 模拟旧库曾因同步被写入两条不同签名的同图 URL（制造真实线上误报现场）
      const polluted = editDb.getNote('edit_n1')!;
      editDb.upsertNote({
        ...polluted,
        imageUrls: [
          'https://sns-webpic-qc.xhscdn.com/209907100100/sig1/same_img_key_1!nd_dft_wlteh_webp_3',
          'https://sns-webpic-qc.xhscdn.com/209907100230/sig2/same_img_key_1!nd_dft_wlteh_webp_3',
        ],
      });

      // 12.1 下一轮巡检：正文仅换行符差异 + 图片仅换了第 3 套 CDN 签名 + 首次读出建档前早年的历史编辑时间（2099-06-20）
      const tPatrolNoEdit = new Date(2099, 6, 10, 11, 0, 0).toISOString();
      const historicalEditMs = new Date(2099, 5, 20, 15, 30, 0).getTime();
      const noFalseEditRes = await processCollectResult(
        {
          status: 'OK',
          isFullCatalogScan: true,
          profile: editProfile,
          notes: [
            {
              noteId: 'edit_n1',
              xsecToken: 'tok_e1',
              title: '普通日常',
              desc: '原文内容\n第二行 ',
              noteType: 'normal',
              publishedAt: new Date(2099, 5, 1, 12, 0, 0).getTime(),
              updatedAt: historicalEditMs,
              renderedTimeText: '编辑于 2099-06-20 上海',
              ipLocation: '上海',
              likedRaw: '5',
              likedNum: 5,
              collectedRaw: '1',
              collectedNum: 1,
              commentRaw: '0',
              commentNum: 0,
              coverUrl: 'https://sns-webpic-qc.xhscdn.com/209907101100/sig3/same_img_key_1!nd_dft_wlteh_webp_3',
              imageUrls: [
                'https://sns-webpic-qc.xhscdn.com/209907101100/sig3/same_img_key_1!nd_dft_wlteh_webp_3',
              ],
              detailLoaded: true,
            },
          ],
          noteComments: new Map(),
        },
        editDb,
        editCfg,
        { skipMediaDownload: true, overrideNowIso: tPatrolNoEdit }
      );
      assert.equal(
        noFalseEditRes.events.filter((e) => e.eventType === 'NOTE_UPDATED').length,
        0,
        '同图 CDN 签名变化与建档前历史编辑时间回填绝不能误报改文'
      );
      assert.equal(
        noFalseEditRes.comparisons.filter((c) => c.compareType === 'NOTE_EDITED').length,
        0,
        '同图 CDN 签名变化与建档前历史编辑时间回填绝不能写入 NOTE_EDITED 对比记录'
      );
      const afterBackfill = editDb.getNote('edit_n1')!;
      assert.equal(
        afterBackfill.lastEditedTimeText,
        '2099-06-20 15:30:00',
        '建档前历史编辑时间应静默补全到 notes.lastEditedTimeText'
      );
      assert.equal(afterBackfill.editCount, 0, '静默回填历史编辑时间不应增加监控期编辑次数');

      // 12.2 真正发生新编辑（平台返回新的精确编辑时间 2099-07-10 11:42:08 + 正文修改）-> 必须准确记录
      const tPatrolRealEdit = new Date(2099, 6, 10, 12, 0, 0).toISOString();
      const realEditMs = new Date(2099, 6, 10, 11, 42, 8).getTime();
      const realEditRes = await processCollectResult(
        {
          status: 'OK',
          isFullCatalogScan: true,
          profile: editProfile,
          notes: [
            {
              noteId: 'edit_n1',
              xsecToken: 'tok_e1',
              title: '普通日常',
              desc: '原文内容\n第二行（已补充新想法）',
              noteType: 'normal',
              publishedAt: new Date(2099, 5, 1, 12, 0, 0).getTime(),
              updatedAt: realEditMs,
              renderedTimeText: '编辑于 11:42 上海',
              ipLocation: '上海',
              likedRaw: '5',
              likedNum: 5,
              collectedRaw: '1',
              collectedNum: 1,
              commentRaw: '0',
              commentNum: 0,
              coverUrl: 'https://sns-webpic-qc.xhscdn.com/209907101200/sig4/same_img_key_1!nd_dft_wlteh_webp_3',
              imageUrls: [
                'https://sns-webpic-qc.xhscdn.com/209907101200/sig4/same_img_key_1!nd_dft_wlteh_webp_3',
              ],
              detailLoaded: true,
            },
          ],
          noteComments: new Map(),
        },
        editDb,
        editCfg,
        { skipMediaDownload: true, overrideNowIso: tPatrolRealEdit }
      );
      assert.equal(
        realEditRes.events.filter((e) => e.eventType === 'NOTE_UPDATED').length,
        1,
        '真实编辑必须准确触发 1 条 NOTE_UPDATED 事件'
      );
      const realEditComp = realEditRes.comparisons.find((c) => c.compareType === 'NOTE_EDITED');
      assert.ok(
        realEditComp && realEditComp.estimatedActionTimeText.includes('2099-07-10 11:42:08'),
        '真实编辑对比记录必须附带小红书平台留下的准确编辑时间'
      );
      assert.equal(editDb.getNote('edit_n1')?.lastEditedTimeText, '2099-07-10 11:42:08');
      assert.equal(editDb.getNoteRevisions('edit_n1').length, 1);

      // 12.3 历史已入库的 CDN 同图误报改文动态/对比/版本记录自愈清除，且不伤及真实编辑记录
      const fakeChangedAt = '2099-07-10T04:05:00.000Z';
      const fakeDump = editDb.exportSyncDump();
      editDb.mergeSyncDump({
        ...fakeDump,
        tables: {
          ...fakeDump.tables,
          note_revisions: [
            {
              note_id: 'edit_n1',
              old_title: '普通日常',
              new_title: '普通日常',
              old_desc: '原文内容\n第二行',
              new_desc: '原文内容\n第二行',
              old_images_json: JSON.stringify([
                'https://sns-webpic-qc.xhscdn.com/209907100100/sigA/same_img_key_1!nd_dft_wlteh_webp_3',
                'https://sns-webpic-qc.xhscdn.com/209907100300/sigB/same_img_key_1!nd_dft_wlteh_webp_3',
              ]),
              new_images_json: JSON.stringify([
                'https://sns-webpic-qc.xhscdn.com/209907100405/sigC/same_img_key_1!nd_dft_wlteh_webp_3',
              ]),
              edited_at_ms: new Date(fakeChangedAt).getTime(),
              edited_time_text: '约 2099-07-10 12:05:00（修改区间：假误报）',
              rendered_time_text: '06-01',
              estimated_edit_window: '约 2099-07-10 12:05:00',
              changed_at: fakeChangedAt,
            },
          ],
          events: [
            {
              user_id: 'edit_uid_001',
              event_type: 'NOTE_UPDATED',
              title: '【修改笔记】防误报测试号：《普通日常》',
              body: '假误报动态',
              note_id: 'edit_n1',
              comment_id: null,
              level: 'timeSensitive',
              should_push: 1,
              triggers_burst: 1,
              is_activity: 1,
              before_json: null,
              after_json: null,
              pushed_at: null,
              push_error: null,
              date_key: '2099-07-10',
              created_at: fakeChangedAt,
            },
          ],
          comparison_records: [
            {
              user_id: 'edit_uid_001',
              date_key: '2099-07-10',
              compare_type: 'NOTE_EDITED',
              note_id: 'edit_n1',
              comment_id: null,
              note_title: '普通日常',
              author_nickname: '防误报测试号',
              local_saved_content: '原存档',
              new_content_if_edited: '修改后',
              local_photo_paths_json: '[]',
              note_publish_time: '2099-06-01 12:00:00',
              comment_publish_time: null,
              first_captured_time: '2099-07-10 10:00:00',
              last_seen_alive_time: null,
              detected_change_time: '2099-07-10 12:05:00',
              estimated_action_time_text: '约 2099-07-10 12:05:00',
              survival_minutes: null,
              summary_text: '假误报对比',
              created_at: '2099-07-10 12:05:00',
            },
          ],
        },
      });
      assert.equal(
        editDb.getNoteRevisions('edit_n1').length,
        1,
        '同图 CDN 签名误报的历史 revision 必须被自动清除，真实编辑 revision 必须保留'
      );
      assert.equal(
        editDb.getRecentEvents(50, undefined, 'edit_uid_001').filter((e) => e.eventType === 'NOTE_UPDATED').length,
        1,
        '同图 CDN 签名误报的 NOTE_UPDATED 动态必须被自动清除，仅保留 1 条真实修改动态'
      );
      assert.equal(
        editDb.getComparisonRecords({ userId: 'edit_uid_001', compareType: 'NOTE_EDITED' }).length,
        1,
        '同图 CDN 签名误报的 NOTE_EDITED 对比记录必须被自动清除，仅保留 1 条真实改文对比'
      );

      // 12.4 折叠老评论防误报回归（建档前折叠老评首次露头静默补录 + 折叠漏返不误报删评 + 真实删评照常精准检出）
      const foldedNoteBase = {
        noteId: 'edit_n1',
        xsecToken: 'tok_e1',
        title: '普通日常',
        desc: '原文内容\n第二行（已补充新想法）',
        noteType: 'normal',
        publishedAt: new Date(2099, 5, 1, 12, 0, 0).getTime(),
        updatedAt: realEditMs,
        renderedTimeText: '编辑于 11:42 上海',
        ipLocation: '上海',
        likedRaw: '5',
        likedNum: 5,
        collectedRaw: '1',
        collectedNum: 1,
        commentRaw: '3',
        commentNum: 3,
        coverUrl: 'https://sns-webpic-qc.xhscdn.com/209907101200/sig4/same_img_key_1!nd_dft_wlteh_webp_3',
        imageUrls: [
          'https://sns-webpic-qc.xhscdn.com/209907101200/sig4/same_img_key_1!nd_dft_wlteh_webp_3',
        ],
        detailLoaded: true,
      };
      // 先同步两条建档前就存在的历史折叠老评论（发表于 2099-06-05，远早于 2099-07-10 建档时间）
      const tFold1 = new Date(2099, 6, 10, 12, 30, 0).toISOString();
      const foldBackfillRes = await processCollectResult(
        {
          status: 'OK',
          isFullCatalogScan: true,
          profile: editProfile,
          notes: [foldedNoteBase],
          noteComments: new Map([
            [
              'edit_n1',
              {
                noteId: 'edit_n1',
                isComplete: true,
                comments: [
                  {
                    commentId: 'c_folded_old_1',
                    noteId: 'edit_n1',
                    parentId: null,
                    userId: 'u_f1',
                    nickname: '折叠老评A',
                    userAvatar: '',
                    targetNickname: '',
                    content: '很久以前的折叠评论1',
                    createdAt: new Date(2099, 5, 5, 10, 0, 0).getTime(),
                    renderedTimeText: '06-05',
                    ipLocation: '上海',
                    likeCountRaw: '0',
                  },
                  {
                    commentId: 'c_folded_old_2',
                    noteId: 'edit_n1',
                    parentId: null,
                    userId: 'u_f2',
                    nickname: '折叠老评B',
                    userAvatar: '',
                    targetNickname: '',
                    content: '很久以前的折叠评论2',
                    createdAt: new Date(2099, 5, 6, 11, 0, 0).getTime(),
                    renderedTimeText: '06-06',
                    ipLocation: '广东',
                    likeCountRaw: '0',
                  },
                ],
              },
            ],
          ]),
        },
        editDb,
        editCfg,
        { skipMediaDownload: true, overrideNowIso: tFold1 }
      );
      assert.equal(
        foldBackfillRes.events.filter((e) => e.eventType === 'NEW_COMMENT').length,
        0,
        '建档前就存在的折叠老评论首次被抓到时必须静默补录，绝不误报新增评论'
      );
      assert.equal(editDb.getCommentsByNote('edit_n1').length, 2, '静默补录的折叠老评论应正常入库保存');

      // 下一轮：平台总评论数依然是 3（未减少），但网页端又把 c_folded_old_2 折叠藏起来只返回 1 条 -> 绝不能误报删评
      const tFold2 = new Date(2099, 6, 10, 13, 0, 0).toISOString();
      const foldOmitRes = await processCollectResult(
        {
          status: 'OK',
          isFullCatalogScan: true,
          profile: editProfile,
          notes: [foldedNoteBase],
          noteComments: new Map([
            [
              'edit_n1',
              {
                noteId: 'edit_n1',
                isComplete: true,
                comments: [
                  {
                    commentId: 'c_folded_old_1',
                    noteId: 'edit_n1',
                    parentId: null,
                    userId: 'u_f1',
                    nickname: '折叠老评A',
                    userAvatar: '',
                    targetNickname: '',
                    content: '很久以前的折叠评论1',
                    createdAt: new Date(2099, 5, 5, 10, 0, 0).getTime(),
                    renderedTimeText: '06-05',
                    ipLocation: '上海',
                    likeCountRaw: '0',
                  },
                ],
              },
            ],
          ]),
        },
        editDb,
        editCfg,
        { skipMediaDownload: true, overrideNowIso: tFold2 }
      );
      assert.equal(
        foldOmitRes.events.filter((e) => e.eventType === 'COMMENT_DELETED').length,
        0,
        '平台总评论数未减少且存在缺口时，被折叠未返回的旧评论绝不能误报为删除评论'
      );
      assert.equal(
        editDb.getComment('c_folded_old_2')?.status,
        'ACTIVE',
        '被折叠临时未返回的旧评论必须保持 ACTIVE'
      );

      // 再下一轮：平台总评论数从 3 真正降到 2，且 c_folded_old_2 仍消失 -> 必须精准检出真实删评
      const tFold3 = new Date(2099, 6, 10, 13, 30, 0).toISOString();
      const realDelWithFoldedRes = await processCollectResult(
        {
          status: 'OK',
          isFullCatalogScan: true,
          profile: editProfile,
          notes: [{ ...foldedNoteBase, commentRaw: '2', commentNum: 2 }],
          noteComments: new Map([
            [
              'edit_n1',
              {
                noteId: 'edit_n1',
                isComplete: true,
                comments: [
                  {
                    commentId: 'c_folded_old_1',
                    noteId: 'edit_n1',
                    parentId: null,
                    userId: 'u_f1',
                    nickname: '折叠老评A',
                    userAvatar: '',
                    targetNickname: '',
                    content: '很久以前的折叠评论1',
                    createdAt: new Date(2099, 5, 5, 10, 0, 0).getTime(),
                    renderedTimeText: '06-05',
                    ipLocation: '上海',
                    likeCountRaw: '0',
                  },
                ],
              },
            ],
          ]),
        },
        editDb,
        editCfg,
        { skipMediaDownload: true, overrideNowIso: tFold3 }
      );
      assert.equal(
        realDelWithFoldedRes.events.filter((e) => e.eventType === 'COMMENT_DELETED').length,
        1,
        '即使帖子另有一条永久折叠评论，当总评论数真实下降时仍必须精准检测真实删除评论'
      );
      assert.equal(editDb.getComment('c_folded_old_2')?.status, 'DELETED');
    } finally {
      editDb.close();
      cleanupPaths.push(
        path.join(LOGS_DIR, 'events-2099-07-10.jsonl'),
        path.join(LOGS_DIR, 'comparisons-2099-07-10.jsonl')
      );
    }
    console.log('✓ [通过] 12. 防误报回归测试（同图改文去重 + 历史编辑回填 + 折叠老评论防误报新增与删评）');

    // ------------------------------------------------------------------
    // 测试 13：云端在线时本地自动待机（不启动全量检查、停止一切自动倒计时、手动检查防风控二次确认、云端下线自动兜底）
    // ------------------------------------------------------------------
    const remoteDb13 = new MonitorDatabase(':memory:');
    const localDb13 = new MonitorDatabase(':memory:');
    const localOnlyDb13 = new MonitorDatabase(':memory:');
    const remoteScheduler13 = new MonitorScheduler(remoteDb13, {
      ...testConfig,
      port: 3002,
      headless: true,
    });
    let remoteServer13: ReturnType<typeof serve> | null = null;
    let mockAuthServer13: ReturnType<typeof serve> | null = null;
    let localScheduler13: MonitorScheduler | null = null;
    let localOnlyScheduler13: MonitorScheduler | null = null;
    try {
      // 让远端调度器进入正常监控态并停掉其测试期内部定时器，避免测试过程中真正拉起浏览器
      remoteScheduler13.start();
      remoteScheduler13.stop();
      const remoteApp13 = createWebApp(remoteDb13, remoteScheduler13);
      const remotePort13 = await new Promise<number>((resolve) => {
        remoteServer13 = serve(
          { fetch: remoteApp13.fetch, hostname: '127.0.0.1', port: 0 },
          (info) => resolve(info.port)
        );
      });
      const remoteUrl13 = `http://127.0.0.1:${remotePort13}`;

      // 13.1 远端 /api/health 应包含 instanceId 与 schedulerMode
      const rHealth13 = await fetch(`${remoteUrl13}/api/health`);
      assert.equal(rHealth13.status, 200);
      const healthJson13 = (await rHealth13.json()) as {
        ok: boolean;
        status: string;
        instanceId?: string;
        schedulerMode?: string;
      };
      assert.equal(healthJson13.ok, true);
      assert.equal(healthJson13.status, 'up');
      assert.ok(healthJson13.instanceId, '/api/health 应暴露 instanceId');
      assert.ok(healthJson13.schedulerMode, '/api/health 应暴露 schedulerMode');

      // 13.2 本地配置了云端地址且云端在线：start() 后进入 PAUSED_CLOUD_ONLINE，零倒计时、不触发自动全量检查
      localScheduler13 = new MonitorScheduler(localDb13, {
        ...testConfig,
        cloudSyncUrl: remoteUrl13,
      });
      const localApp13 = createWebApp(localDb13, localScheduler13);
      localScheduler13.start();
      const probedOnline = await localScheduler13.probeCloudServerStatus({ initialStartup: true });
      assert.equal(probedOnline, true, '远端在线时探活必须返回 true');

      const stOnline = localScheduler13.getStatus();
      assert.equal(stOnline.cloudOnline, true, 'cloudOnline 应为 true');
      assert.equal(stOnline.mode, 'PAUSED_CLOUD_ONLINE', '云端在线时本地必须自动切入 PAUSED_CLOUD_ONLINE 待机态');
      assert.equal(stOnline.nextRunAt, null, '云端在线时必须停止本地一切自动化倒计时（nextRunAt 必须为 null）');
      assert.equal(stOnline.nextRunDelayMs, null, '云端在线时 nextRunDelayMs 必须为 null');
      assert.equal(stOnline.nextFullScanAt, null, '云端在线时 nextFullScanAt 必须为 null');

      // 13.3 自动/非手动 runOnce 必须被拦截，绝不自动启动全量检查
      const blockedAuto = await localScheduler13.runOnce('FULL_SCAN');
      assert.equal(blockedAuto.ok, false, '云端在线待机态下非手动 runOnce 必须被拦截');

      // 13.4 手动 POST /api/actions/run-now 未传 force 时必须返回 requiresConfirm=true 触发前端弹窗提醒
      const rGuardFull = await localApp13.request('/api/actions/run-now', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fullScan: true }),
      });
      assert.equal(rGuardFull.status, 200);
      const guardJson = (await rGuardFull.json()) as { ok: boolean; requiresConfirm?: boolean; message?: string };
      assert.equal(guardJson.ok, false, '云端在线未确认 force 时手动全量检查不得直接放行');
      assert.equal(guardJson.requiresConfirm, true, '必须返回 requiresConfirm=true 以便前端弹出风控确认窗');

      // 13.5 未传 overrideCloudStandby 的 resume 必须保持云端待机
      const rResumeNoOverride = await localApp13.request('/api/actions/resume', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(rResumeNoOverride.status, 200);
      assert.equal(
        localScheduler13.getStatus().mode,
        'PAUSED_CLOUD_ONLINE',
        '未显式确认 overrideCloudStandby 时不应破坏云端待机态'
      );

      // 13.5b 点击「恢复本地」进入红框覆盖态 -> 手动点暂停立即恢复绿框待机且绝不重跑
      const rOverride = await localApp13.request('/api/actions/resume', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ overrideCloudStandby: true }),
      });
      assert.equal(rOverride.status, 200);
      assert.equal(localScheduler13.getStatus().cloudStandbyOverridden, true, '恢复本地后 cloudStandbyOverridden 应为 true（红框）');
      assert.notEqual(localScheduler13.getStatus().mode, 'PAUSED_CLOUD_ONLINE');

      const rPauseBackGreen = await localApp13.request('/api/actions/pause', { method: 'POST' });
      assert.equal(rPauseBackGreen.status, 200);
      const stAfterPauseGreen = localScheduler13.getStatus();
      assert.equal(stAfterPauseGreen.cloudStandbyOverridden, false, '手动暂停后必须退出红框覆盖态恢复绿框');
      assert.equal(stAfterPauseGreen.mode, 'PAUSED_CLOUD_ONLINE', '云端在线时点暂停必须回到 PAUSED_CLOUD_ONLINE 绿框待机');
      assert.equal(stAfterPauseGreen.nextRunAt, null, '手动暂停后倒计时必须清空');

      // 13.5c 再次「恢复本地」进入红框 -> 模拟关闭页面触发 /api/actions/cloud-standby-reset 自动恢复绿框待机
      await localApp13.request('/api/actions/resume', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ overrideCloudStandby: true }),
      });
      assert.equal(localScheduler13.getStatus().cloudStandbyOverridden, true);
      const rResetOnClose = await localApp13.request('/api/actions/cloud-standby-reset', { method: 'POST' });
      assert.equal(rResetOnClose.status, 200);
      assert.equal(localScheduler13.getStatus().cloudStandbyOverridden, false, '关闭页面重置接口必须立即恢复绿框待机');
      assert.equal(localScheduler13.getStatus().mode, 'PAUSED_CLOUD_ONLINE');
      assert.equal(localScheduler13.getStatus().nextRunAt, null);

      // 13.5d 倒计时保底触发（autoCountdownFallback）在暂停/待机态下绝不能唤醒任务
      const rFallbackBlocked = await localApp13.request('/api/actions/run-now', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fullScan: true, autoCountdownFallback: true }),
      });
      const fallbackJson = (await rFallbackBlocked.json()) as { ok: boolean };
      assert.equal(fallbackJson.ok, false, '待机态下倒计时保底触发必须被彻底拦截');

      // 13.5e 采集器收到 AbortSignal 时应立即返回 ABORTED 且不启动浏览器
      const abortedCtrl = new AbortController();
      abortedCtrl.abort();
      const abortCollector = new XhsCollector(testConfig);
      const abortRes = await abortCollector.collect({
        mode: 'FULL_SCAN',
        signal: abortedCtrl.signal,
      });
      assert.equal(abortRes.status, 'ABORTED', '收到停止信号时采集器必须立即返回 ABORTED');

      // 13.6 云端手动暂停后，探活识别为未在运行，本地无缝自动接管恢复倒计时
      remoteScheduler13.pauseManual();
      const probedAfterRemotePause = await localScheduler13.probeCloudServerStatus();
      assert.equal(probedAfterRemotePause, false, '云端处于 PAUSED_MANUAL 时探活应视为云端未运行');
      const stRecovered = localScheduler13.getStatus();
      assert.equal(stRecovered.cloudOnline, false);
      assert.notEqual(stRecovered.mode, 'PAUSED_CLOUD_ONLINE', '云端暂停后本地应自动退出待机态');
      assert.ok(stRecovered.nextRunAt !== null, '云端暂停后本地应自动恢复监控倒计时');

      // 13.6b 云端触发风控/登录失效挂起（PAUSED_AUTH）或未配置目标（IDLE）时，本地必须放行，绝不能错判为云端在运行
      let mockCloudMode13: string = 'PAUSED_AUTH';
      const mockAuthApp13 = new Hono();
      mockAuthApp13.get('/api/health', (c) =>
        c.json({
          ok: true,
          status: 'up',
          instanceId: 'mock-cloud-auth-paused',
          schedulerMode: mockCloudMode13,
        })
      );
      const mockAuthPort13 = await new Promise<number>((resolve) => {
        mockAuthServer13 = serve(
          { fetch: mockAuthApp13.fetch, hostname: '127.0.0.1', port: 0 },
          (info) => resolve(info.port)
        );
      });
      const mockAuthUrl13 = `http://127.0.0.1:${mockAuthPort13}`;
      localScheduler13.reloadConfig({ ...testConfig, cloudSyncUrl: mockAuthUrl13 });
      const probedAuthPaused = await localScheduler13.probeCloudServerStatus();
      assert.equal(probedAuthPaused, false, '云端因风控/登录失效处于 PAUSED_AUTH 时绝不能锁死本地端');
      const stAfterAuthPaused = localScheduler13.getStatus();
      assert.equal(stAfterAuthPaused.cloudOnline, false);
      assert.equal(stAfterAuthPaused.cloudRemoteMode, 'PAUSED_AUTH', '应保留云端 PAUSED_AUTH 状态供前端弹出提醒与导出 Cookie');
      assert.notEqual(stAfterAuthPaused.mode, 'PAUSED_CLOUD_ONLINE', '云端风控停机时本地必须放行接管');

      mockCloudMode13 = 'IDLE';
      const probedRemoteIdle = await localScheduler13.probeCloudServerStatus();
      assert.equal(probedRemoteIdle, false, '云端处于 IDLE（未配置目标）时不应锁死本地端');

      mockCloudMode13 = 'NORMAL';
      const probedBackNormal = await localScheduler13.probeCloudServerStatus();
      assert.equal(probedBackNormal, true, '云端重新登录恢复 NORMAL 后本地应自动切回云端待机');
      assert.equal(localScheduler13.getStatus().mode, 'PAUSED_CLOUD_ONLINE');

      // 13.7 纯本地用户（未配置 cloudSyncUrl）完全不受任何影响，且手动暂停后绝不重跑
      localOnlyScheduler13 = new MonitorScheduler(localOnlyDb13, {
        ...testConfig,
        cloudSyncUrl: '',
      });
      localOnlyScheduler13.start();
      const stLocalOnly = localOnlyScheduler13.getStatus();
      assert.equal(stLocalOnly.cloudOnline, false);
      assert.notEqual(stLocalOnly.mode, 'PAUSED_CLOUD_ONLINE');
      assert.ok(stLocalOnly.nextRunAt !== null, '纯本地用户启动后应立即进入正常本地监控倒计时');
      localOnlyScheduler13.pauseManual();
      assert.equal(localOnlyScheduler13.getStatus().mode, 'PAUSED_MANUAL');
      assert.equal(localOnlyScheduler13.getStatus().nextRunAt, null);
      const blockedPausedRun = await localOnlyScheduler13.runOnce('PROFILE_LIGHT');
      assert.equal(blockedPausedRun.ok, false, 'PAUSED_MANUAL 状态下自动 runOnce 必须被拦截，绝不能重启检查');
    } finally {
      localScheduler13?.stop();
      localOnlyScheduler13?.stop();
      remoteScheduler13.stop();
      if (remoteServer13) {
        await new Promise<void>((resolve) => remoteServer13!.close(() => resolve()));
      }
      if (mockAuthServer13) {
        await new Promise<void>((resolve) => mockAuthServer13!.close(() => resolve()));
      }
      localDb13.close();
      localOnlyDb13.close();
      remoteDb13.close();
    }
    console.log('✓ [通过] 13. 云端在线本地自动待机（停倒计时、禁自动全量、手动弹窗二次确认、云端下线无缝兜底）');

    // ------------------------------------------------------------------
    // 测试 14：云端远程浏览器（安全 URL 过滤、API 鉴权、文件上传校验、巡检到点严格锁死）
    // ------------------------------------------------------------------
    assert.equal(
      sanitizeCloudBrowserUrl('javascript:alert(1)'),
      'https://www.xiaohongshu.com/explore',
      '非法 javascript: 协议必须被拦截回落到安全默认页'
    );
    assert.equal(
      sanitizeCloudBrowserUrl('file:///etc/passwd'),
      'https://www.xiaohongshu.com/explore',
      '非法 file:// 本地路径协议必须被拦截'
    );
    assert.equal(
      sanitizeCloudBrowserUrl('creator.xiaohongshu.com/publish/publish'),
      'https://creator.xiaohongshu.com/publish/publish',
      '无协议前缀的合法域名应自动补全 https://'
    );
    assert.equal(
      isCloudBrowserPublishPageUrl('https://creator.xiaohongshu.com/publish/publish?target=image'),
      true,
      '创作者图文发布页应识别为可上传图片页面'
    );
    assert.equal(
      isCloudBrowserPublishPageUrl('https://creator.xiaohongshu.com/publish/publish?target=video'),
      false,
      '创作者视频发布页不应解锁「上传图片」按钮'
    );
    assert.equal(
      isCloudBrowserPublishPageUrl('https://creator.xiaohongshu.com/login'),
      false,
      '创作者登录页尚未进入图文发布页，不应解锁「上传图片」按钮'
    );
    assert.equal(
      isCloudBrowserPublishPageUrl('https://www.xiaohongshu.com/explore'),
      false,
      '首页不应解锁「上传图片」按钮'
    );

    // 14.0.5 图片上传框 accept 识别：严格放行图片输入框、拦截纯视频输入框
    assert.equal(
      isImageUploadAcceptAttr('.jpg,.jpeg,.png,.webp'),
      true,
      '常见图片扩展名 accept 应识别为图片上传框'
    );
    assert.equal(isImageUploadAcceptAttr('image/*'), true, 'image/* 应识别为图片上传框');
    assert.equal(
      isImageUploadAcceptAttr('.mp4,.mov,.flv,.f4v,.mkv'),
      false,
      '纯视频扩展名 accept 不应识别为图片上传框'
    );
    assert.equal(
      isImageUploadAcceptAttr('video/mp4,video/quicktime'),
      false,
      '纯视频 MIME accept 不应识别为图片上传框'
    );
    assert.equal(isImageUploadAcceptAttr(''), false, '空 accept 不应直接判定为图片上传框');

    const rCbStatus = await app.request('/api/cloud-browser/status');
    assert.equal(rCbStatus.status, 200);
    const cbStatusJson = (await rCbStatus.json()) as {
      ok: boolean;
      state: { mode: string; interactiveAllowed: boolean; frameSeq: number };
      status: { mode: string };
    };
    assert.equal(cbStatusJson.ok, true);
    assert.equal(cbStatusJson.state.mode, 'CLOSED');
    assert.equal(cbStatusJson.state.interactiveAllowed, false);
    assert.equal(cbStatusJson.state.frameSeq, 0);

    // 未打开云端浏览器时二进制帧接口应返回 204 无内容
    const rCbFrameClosed = await app.request('/api/cloud-browser/frame?seq=0');
    assert.equal(rCbFrameClosed.status, 204, '未开启云端浏览器时二进制帧路由应返回 204');

    // 未打开云端浏览器时发送输入应安全拒绝
    const rCbInputClosed = await app.request('/api/cloud-browser/input', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'click', x: 100, y: 100 }),
    });
    assert.equal(rCbInputClosed.status, 200);
    const cbInputClosedJson = (await rCbInputClosed.json()) as { ok: boolean };
    assert.equal(cbInputClosedJson.ok, false, '未启动云端浏览器时输入请求必须返回 ok=false');

    // 文件上传安全校验：拒绝非法可执行扩展名与视频文件、校验单次 100MB 总上限，合法图片在未打开状态时优雅返回 ok=false
    const badForm = new FormData();
    badForm.append('files', new File([Buffer.from('MZ')], 'malware.exe', { type: 'application/octet-stream' }));
    const rBadUpload = await app.request('/api/cloud-browser/upload', {
      method: 'POST',
      body: badForm,
    });
    assert.equal(rBadUpload.status, 400, '非法文件类型上传必须被 400 拒绝');

    const videoForm = new FormData();
    videoForm.append('files', new File([Buffer.from('FAKEVIDEO')], 'clip.mp4', { type: 'video/mp4' }));
    const rVideoUpload = await app.request('/api/cloud-browser/upload', {
      method: 'POST',
      body: videoForm,
    });
    assert.equal(rVideoUpload.status, 400, '视频文件上传必须被 400 拒绝（仅支持上传图片）');

    const overTotalForm = new FormData();
    const chunk18Mb = Buffer.alloc(18 * 1024 * 1024);
    for (let i = 1; i <= 6; i++) {
      overTotalForm.append('files', new File([chunk18Mb], `img-${i}.jpg`, { type: 'image/jpeg' }));
    }
    const rOverTotalUpload = await app.request('/api/cloud-browser/upload', {
      method: 'POST',
      body: overTotalForm,
    });
    assert.equal(rOverTotalUpload.status, 400, '单次总计超过 100MB 的多图上传必须被 400 拦截');

    const imgForm = new FormData();
    imgForm.append('files', new File([Buffer.from('FAKEPNG')], 'photo.png', { type: 'image/png' }));
    const rImgClosed = await app.request('/api/cloud-browser/upload', {
      method: 'POST',
      body: imgForm,
    });
    assert.equal(rImgClosed.status, 200);
    const imgClosedJson = (await rImgClosed.json()) as { ok: boolean };
    assert.equal(imgClosedJson.ok, false, '未开启云端浏览器时上传图片应优雅返回 ok=false');

    // 校验前端页面按钮文案、直达图文发布页链接与纯图片 accept 属性
    const rUiHtml = await app.request('/');
    assert.equal(rUiHtml.status, 200);
    const uiHtml = await rUiHtml.text();
    assert.ok(uiHtml.includes('>首页</button>'), '云端浏览器工具栏应显示「首页」按钮');
    assert.ok(uiHtml.includes('>发帖</button>'), '云端浏览器工具栏应显示「发帖」按钮');
    assert.ok(uiHtml.includes('>上传图片</button>'), '云端浏览器工具栏应显示「上传图片」按钮');
    assert.ok(uiHtml.includes('>上滚</button>'), '云端浏览器底栏应保留手机端「上滚」按钮');
    assert.ok(uiHtml.includes('>下滚</button>'), '云端浏览器底栏应保留手机端「下滚」按钮');
    assert.ok(
      uiHtml.indexOf('>发帖</button>') < uiHtml.indexOf('>上传图片</button>'),
      '「发帖」按钮应位于「上传图片」左侧'
    );
    assert.ok(
      uiHtml.indexOf('>回车</button>') < uiHtml.indexOf('>上滚</button>') &&
        uiHtml.indexOf('>上滚</button>') < uiHtml.indexOf('>下滚</button>'),
      '「上滚」「下滚」按钮应位于「回车」右侧'
    );
    assert.ok(
      uiHtml.includes('https://creator.xiaohongshu.com/publish/publish?target=image'),
      '「发帖」按钮应直达小红书创作者图文发布页'
    );
    assert.ok(uiHtml.includes('accept="image/*"'), '文件选择器应仅允许选择图片');
    assert.ok(!uiHtml.includes('发现首页'), '界面不应残留旧文案「发现首页」');
    assert.ok(!uiHtml.includes('去发帖'), '界面不应残留旧文案「去发帖」');
    assert.ok(!uiHtml.includes('上传图片发帖'), '界面不应残留旧文案「上传图片发帖」');
    assert.ok(!uiHtml.includes('video/mp4'), '前端图片选择器不应残留视频类型');
    assert.ok(!uiHtml.includes('定时监控已接管'), '前端不应残留旧文案「定时监控已接管」');

    const rCbClose = await app.request('/api/cloud-browser/close', { method: 'POST' });
    assert.equal(rCbClose.status, 200);
    const cbCloseJson = (await rCbClose.json()) as { ok: boolean; state: { mode: string } };
    assert.equal(cbCloseJson.ok, true);
    assert.equal(cbCloseJson.state.mode, 'CLOSED');

    // 14.2 巡检围观结束后的状态机验证：无帧缓存绝不返回非零 frameSeq，并正确切入 POST_PATROL_CHOICE 弹窗态
    const testCollector14 = new XhsCollector(testConfig);
    const spectateRes = await testCollector14.openCloudBrowser(undefined, { isPatrolRunning: true });
    assert.equal(spectateRes.ok, true);
    assert.equal(spectateRes.state.mode, 'SPECTATE_PATROL');
    assert.equal(spectateRes.state.frameSeq, 0, '巡检尚无真实截图缓存时 frameSeq 必须为 0，避免前端请求 204 裂图');
    testCollector14.restoreCloudBrowserAfterPatrolIfNeeded();
    const postChoiceState = await testCollector14.getCloudBrowserState({ isPatrolRunning: false });
    assert.equal(
      postChoiceState.mode,
      'POST_PATROL_CHOICE',
      '巡检结束后仍保持窗口打开时应进入 POST_PATROL_CHOICE 弹窗询问回到首页或留在本页'
    );
    assert.equal(
      postChoiceState.currentUrl,
      testConfig.targetProfileUrl,
      'POST_PATROL_CHOICE 状态的当前目标页应指向被监控小红书主页'
    );
    assert.equal(postChoiceState.frameSeq, 0, '无帧缓存时 POST_PATROL_CHOICE 的 frameSeq 必须为 0');
    const closedAfterChoice = await testCollector14.closeCloudBrowser();
    assert.equal(closedAfterChoice.mode, 'CLOSED');

    // 14.3 掉线重登锁防死锁回归：网页扫码卡在页面加载时，取消应秒级关闭上下文，直接导入 Cookie 应自动让锁不再误报占用
    const rQrCancelIdle = await app.request('/api/actions/login-qr/cancel', { method: 'POST' });
    assert.equal(rQrCancelIdle.status, 200, '空闲态调用取消扫码接口应幂等返回 200');
    assert.ok(uiHtml.includes('cancelWebQrSessionOnServer()'), '前端切去导入 Cookie 与关窗应主动取消扫码任务');
    assert.ok(uiHtml.includes("navigator.sendBeacon('/api/actions/login-qr/cancel')"), '页面关闭/刷新应通过 sendBeacon 释放扫码锁');

    let qrContextClosedCount = 0;
    let launchCallCount = 0;
    const collectorWithMockLaunch = testCollector14 as unknown as {
      launchContext: () => Promise<unknown>;
    };
    collectorWithMockLaunch.launchContext = async () => {
      launchCallCount += 1;
      const isQrCall = launchCallCount === 1 || launchCallCount === 2;
      let rejectPendingGoto: ((err: Error) => void) | null = null;
      const fakePage = {
        goto: () => {
          if (isQrCall) {
            return new Promise<void>((_resolve, reject) => {
              rejectPendingGoto = reject;
            });
          }
          return Promise.resolve();
        },
        evaluate: async () => ({ loggedIn: true, nickname: '导入验证账号' }),
        isClosed: () => false,
      };
      return {
        pages: () => [fakePage],
        newPage: async () => fakePage,
        storageState: async () => ({ cookies: [] }),
        clearCookies: async () => {},
        addCookies: async () => {},
        close: async () => {
          if (isQrCall) qrContextClosedCount += 1;
          if (rejectPendingGoto) {
            const rej = rejectPendingGoto;
            rejectPendingGoto = null;
            rej(new Error('Target page, context or browser has been closed'));
          }
        },
      };
    };

    // 场景 A：扫码卡在 page.goto 时调用 cancelWebQrLoginAndWait 应在 1 秒内立即打断并释放锁
    const qrStart1 = await testCollector14.startWebQrLogin(5);
    assert.equal(qrStart1.ok, true);
    await new Promise((r) => setTimeout(r, 30));
    const cancelStartedAt = Date.now();
    await testCollector14.cancelWebQrLoginAndWait();
    assert.ok(Date.now() - cancelStartedAt < 2000, '取消卡住的扫码会话必须秒级关闭上下文，不能傻等 45 秒');
    assert.equal(testCollector14.getWebQrLoginState().active, false);
    assert.equal(testCollector14.getWebQrLoginState().status, 'CANCELLED');
    assert.ok(qrContextClosedCount >= 1, '取消扫码时必须主动关闭底层 Playwright context');

    // 场景 B：模拟掉线点击「重新扫码登录」后直接切去「导入 Cookie」，应自动取消后台扫码并成功导入
    const qrStart2 = await testCollector14.startWebQrLogin(5);
    assert.equal(qrStart2.ok, true);
    await new Promise((r) => setTimeout(r, 30));
    const importRes = await testCollector14.importSessionCookies(
      JSON.stringify([
        { name: 'a1', value: 'demo_a1_val', domain: '.xiaohongshu.com', path: '/' },
        { name: 'web_session', value: 'demo_sess', domain: '.xiaohongshu.com', path: '/' },
      ])
    );
    assert.equal(importRes.ok, true, `导入 Cookie 不应被后台扫码锁阻塞，实际返回: ${importRes.message}`);
    assert.equal(importRes.loggedIn, true, '自动让出扫码锁后应顺利完成 Cookie 写入与登录态验证');
    assert.equal(testCollector14.getWebQrLoginState().active, false, '导入完成后网页扫码会话应已彻底停止');

    console.log('✓ [通过] 14. 云端远程浏览器与扫码防死锁（安全过滤、多图上传校验、巡检后去向与扫码秒停让锁）');

    console.log('==============================================================');
    console.log('  全部 14 大核心测试场景 100% 通过！');
    console.log('==============================================================');
  } finally {
    scheduler?.stop();
    db.close();
    for (const p of cleanupPaths) {
      if (fs.existsSync(p)) {
        fs.rmSync(p, { recursive: true, force: true });
      }
    }
  }
}

runSelfTest().catch((err) => {
  console.error('[自检失败]', err);
  process.exit(1);
});
