/**
 * @module storage/database
 * 基于 Node.js 原生 node:sqlite 的持久化存储层（MonitorDatabase）：
 * 管理目标账号快照、笔记/评论/版本记录、头像/IP/资料历史轨迹、变动对比、每日汇总与复盘存档表，
 * 提供多账号完全隔离查询与全表幂等去重合并导入/导出能力。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DB_FILE_PATH, ensureAllDirectories, PHOTOS_ROOT } from '../shared/paths.ts';
import type {
  AvatarHistoryItem,
  ComparisonRecord,
  DailyAnalyticsReport,
  IpHistoryItem,
  IpHistorySource,
  MonitorEvent,
  MultiDayProfileAnalytics,
  NoteRevisionItem,
  ProfileFieldHistoryItem,
  ProfileFieldKey,
  ProfileSnapshot,
  ReconciliationStatus,
  StoredCommentRow,
  StoredNoteRow,
  SyncDatabaseDump,
  SyncMergeStats,
  TimeReconciliationItem,
} from '../shared/types.ts';
import {
  dedupeXhsImageUrls,
  estimateDeletionWindow,
  extractXhsImageKey,
  formatDateTime,
  SYSTEM_EVENT_TYPES,
  getLocalDateKey,
  getLocalDayBoundsIso,
  normalizeIpLocation,
  normalizeProfileBio,
  normalizeProfileGender,
  normalizeProfileNickname,
  nowIso,
} from '../shared/utils.ts';

/**
 * SQLite 持久化数据库访问层：封装表结构迁移、单账号隔离查询、历史轨迹写入与双端幂等合并导入导出。
 */
export class MonitorDatabase {
  private db: DatabaseSync;

  constructor(dbFilePath = DB_FILE_PATH) {
    if (dbFilePath !== ':memory:') {
      ensureAllDirectories();
    }
    this.db = new DatabaseSync(dbFilePath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS kv_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS profile_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL,
        red_id TEXT NOT NULL,
        nickname TEXT NOT NULL,
        gender TEXT NOT NULL DEFAULT '',
        avatar TEXT NOT NULL,
        local_avatar_path TEXT,
        desc TEXT NOT NULL,
        ip_location TEXT NOT NULL,
        follows_raw TEXT NOT NULL,
        follows_num INTEGER NOT NULL,
        fans_raw TEXT NOT NULL,
        fans_num INTEGER NOT NULL,
        interaction_raw TEXT NOT NULL,
        interaction_num INTEGER NOT NULL,
        date_key TEXT NOT NULL,
        captured_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_profile_date ON profile_snapshots(user_id, date_key, captured_at);

      CREATE TABLE IF NOT EXISTS notes (
        note_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        xsec_token TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL DEFAULT '',
        desc TEXT NOT NULL DEFAULT '',
        note_type TEXT NOT NULL DEFAULT 'normal',
        published_at INTEGER,
        updated_at INTEGER,
        last_edited_at_ms INTEGER,
        last_edited_time_text TEXT NOT NULL DEFAULT '',
        edit_count INTEGER NOT NULL DEFAULT 0,
        first_rendered_time_text TEXT NOT NULL DEFAULT '',
        latest_rendered_time_text TEXT NOT NULL DEFAULT '',
        verified_publish_ms INTEGER,
        verified_time_text TEXT NOT NULL DEFAULT '',
        ip_location TEXT NOT NULL DEFAULT '',
        liked_raw TEXT NOT NULL DEFAULT '0',
        liked_num INTEGER NOT NULL DEFAULT 0,
        collected_raw TEXT NOT NULL DEFAULT '0',
        collected_num INTEGER NOT NULL DEFAULT 0,
        comment_raw TEXT NOT NULL DEFAULT '0',
        comment_num INTEGER NOT NULL DEFAULT 0,
        cover_url TEXT NOT NULL DEFAULT '',
        image_urls_json TEXT NOT NULL DEFAULT '[]',
        local_photo_paths_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'ACTIVE',
        missing_streak INTEGER NOT NULL DEFAULT 0,
        is_baseline INTEGER NOT NULL DEFAULT 0,
        first_seen_at TEXT NOT NULL,
        first_seen_date_key TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        deleted_detected_at TEXT,
        estimated_deleted_at TEXT,
        estimated_delete_window TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_notes_user_status ON notes(user_id, status);
      CREATE INDEX IF NOT EXISTS idx_notes_first_date ON notes(first_seen_date_key);

      CREATE TABLE IF NOT EXISTS note_metric_points (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        note_id TEXT NOT NULL,
        date_key TEXT NOT NULL,
        liked_num INTEGER NOT NULL,
        collected_num INTEGER NOT NULL,
        comment_num INTEGER NOT NULL,
        captured_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_note_metrics_date ON note_metric_points(date_key, note_id);

      CREATE TABLE IF NOT EXISTS note_revisions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        note_id TEXT NOT NULL,
        old_title TEXT NOT NULL,
        new_title TEXT NOT NULL,
        old_desc TEXT NOT NULL,
        new_desc TEXT NOT NULL,
        old_images_json TEXT NOT NULL,
        new_images_json TEXT NOT NULL,
        edited_at_ms INTEGER,
        edited_time_text TEXT NOT NULL DEFAULT '',
        rendered_time_text TEXT NOT NULL DEFAULT '',
        estimated_edit_window TEXT,
        changed_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_note_revisions_note ON note_revisions(note_id, id DESC);

      CREATE TABLE IF NOT EXISTS comments (
        comment_id TEXT PRIMARY KEY,
        note_id TEXT NOT NULL,
        parent_id TEXT,
        user_id TEXT NOT NULL DEFAULT '',
        user_red_id TEXT NOT NULL DEFAULT '',
        user_xsec_token TEXT NOT NULL DEFAULT '',
        nickname TEXT NOT NULL DEFAULT '',
        user_avatar TEXT NOT NULL DEFAULT '',
        target_user_id TEXT NOT NULL DEFAULT '',
        target_red_id TEXT NOT NULL DEFAULT '',
        target_nickname TEXT NOT NULL DEFAULT '',
        content TEXT NOT NULL DEFAULT '',
        picture_urls_json TEXT NOT NULL DEFAULT '[]',
        local_photo_paths_json TEXT NOT NULL DEFAULT '[]',
        created_at INTEGER,
        first_rendered_time_text TEXT NOT NULL DEFAULT '',
        latest_rendered_time_text TEXT NOT NULL DEFAULT '',
        verified_created_ms INTEGER,
        verified_time_text TEXT NOT NULL DEFAULT '',
        ip_location TEXT NOT NULL DEFAULT '',
        like_count_raw TEXT NOT NULL DEFAULT '0',
        status TEXT NOT NULL DEFAULT 'ACTIVE',
        is_baseline INTEGER NOT NULL DEFAULT 0,
        first_seen_at TEXT NOT NULL,
        first_seen_date_key TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        deleted_detected_at TEXT,
        estimated_delete_window TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_comments_note ON comments(note_id, status);
      CREATE INDEX IF NOT EXISTS idx_comments_first_date ON comments(first_seen_date_key);

      CREATE TABLE IF NOT EXISTS user_red_id_cache (
        user_id TEXT PRIMARY KEY,
        red_id TEXT NOT NULL,
        nickname TEXT NOT NULL DEFAULT '',
        xsec_token TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS avatar_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL,
        avatar_key TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        remote_url TEXT NOT NULL,
        local_path TEXT NOT NULL,
        captured_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_avatar_history_user ON avatar_history(user_id, id DESC);

      CREATE TABLE IF NOT EXISTS ip_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL,
        ip_location TEXT NOT NULL,
        previous_ip TEXT,
        source TEXT NOT NULL DEFAULT 'PROFILE',
        note_id TEXT,
        estimated_change_window TEXT,
        date_key TEXT NOT NULL DEFAULT '',
        captured_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ip_history_user ON ip_history(user_id, id DESC);
      CREATE INDEX IF NOT EXISTS idx_ip_history_date ON ip_history(date_key, id DESC);

      CREATE TABLE IF NOT EXISTS profile_field_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL,
        field TEXT NOT NULL,
        old_value TEXT,
        new_value TEXT NOT NULL,
        estimated_change_window TEXT,
        date_key TEXT NOT NULL DEFAULT '',
        captured_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_profile_field_history_user ON profile_field_history(user_id, field, id DESC);
      CREATE INDEX IF NOT EXISTS idx_profile_field_history_date ON profile_field_history(date_key, id DESC);

      CREATE TABLE IF NOT EXISTS events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL DEFAULT '',
        event_type TEXT NOT NULL,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        note_id TEXT,
        comment_id TEXT,
        level TEXT NOT NULL DEFAULT 'active',
        should_push INTEGER NOT NULL DEFAULT 0,
        triggers_burst INTEGER NOT NULL DEFAULT 0,
        is_activity INTEGER NOT NULL DEFAULT 1,
        before_json TEXT,
        after_json TEXT,
        pushed INTEGER NOT NULL DEFAULT 0,
        push_error TEXT,
        date_key TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_events_date ON events(date_key, created_at DESC);

      CREATE TABLE IF NOT EXISTS comparison_records (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL DEFAULT '',
        date_key TEXT NOT NULL,
        compare_type TEXT NOT NULL,
        note_id TEXT NOT NULL,
        comment_id TEXT,
        note_title TEXT NOT NULL,
        author_nickname TEXT NOT NULL,
        local_saved_content TEXT NOT NULL,
        new_content_if_edited TEXT,
        local_photo_paths_json TEXT NOT NULL DEFAULT '[]',
        note_publish_time TEXT NOT NULL,
        comment_publish_time TEXT,
        first_captured_time TEXT NOT NULL,
        last_seen_alive_time TEXT,
        detected_change_time TEXT NOT NULL,
        estimated_action_time_text TEXT NOT NULL,
        survival_minutes INTEGER,
        summary_text TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_comparisons_date ON comparison_records(date_key, id DESC);

      CREATE TABLE IF NOT EXISTS time_reconciliations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL DEFAULT '',
        target_date_key TEXT NOT NULL,
        item_type TEXT NOT NULL,
        target_id TEXT NOT NULL,
        note_id TEXT NOT NULL,
        title_or_excerpt TEXT NOT NULL,
        author_nickname TEXT NOT NULL,
        local_recorded_at TEXT NOT NULL,
        same_day_platform_time_text TEXT NOT NULL,
        same_day_estimated_ms INTEGER,
        next_day_verified_time_text TEXT NOT NULL,
        verified_platform_ms INTEGER,
        capture_delay_minutes INTEGER,
        estimate_error_minutes INTEGER,
        diff_minutes INTEGER,
        status TEXT NOT NULL,
        anomaly_reason TEXT NOT NULL DEFAULT '',
        review_note TEXT NOT NULL DEFAULT '',
        checked_at TEXT NOT NULL,
        reviewed_at TEXT,
        UNIQUE(target_date_key, item_type, target_id)
      );
      CREATE INDEX IF NOT EXISTS idx_reconcile_date ON time_reconciliations(target_date_key, status);

      CREATE TABLE IF NOT EXISTS daily_reports (
        user_id TEXT NOT NULL DEFAULT '',
        date_key TEXT NOT NULL,
        generated_at TEXT NOT NULL,
        is_next_day_verified INTEGER NOT NULL DEFAULT 1,
        markdown_path TEXT NOT NULL,
        report_json TEXT NOT NULL,
        PRIMARY KEY (user_id, date_key)
      );

      CREATE TABLE IF NOT EXISTS review_analytics_snapshots (
        user_id TEXT NOT NULL DEFAULT '',
        range_key TEXT NOT NULL,
        computed_at TEXT NOT NULL,
        snapshot_json TEXT NOT NULL,
        PRIMARY KEY (user_id, range_key)
      );

      CREATE TABLE IF NOT EXISTS patrol_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL DEFAULT '',
        run_type TEXT NOT NULL,
        status TEXT NOT NULL,
        notes_scanned INTEGER NOT NULL DEFAULT 0,
        comments_scanned INTEGER NOT NULL DEFAULT 0,
        events_count INTEGER NOT NULL DEFAULT 0,
        error_msg TEXT,
        date_key TEXT NOT NULL,
        started_at TEXT NOT NULL,
        finished_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_patrol_date ON patrol_runs(date_key);
    `);

    // 兼容升级已有数据库：为旧版 profile_snapshots 表平滑补充 gender 字段，并清洗默认空白签名占位词
    const profCols = new Set(
      (this.db.prepare('PRAGMA table_info(profile_snapshots)').all() as Array<{ name: string }>).map(
        (c) => c.name
      )
    );
    if (!profCols.has('gender')) {
      this.db.exec("ALTER TABLE profile_snapshots ADD COLUMN gender TEXT NOT NULL DEFAULT '';");
    }
    this.db.exec(
      "UPDATE profile_snapshots SET desc = '' WHERE TRIM(desc) IN ('还没有简介', '暂时还没有简介', '暂无简介', '还没有填写简介', '这个人很懒，什么都没留下');"
    );

    // 自愈修复：清洗历史上因跨端合并导致的同图不同 CDN 签名重复 URL，防止后续巡检误报改文
    try {
      const noteImgRows = this.db
        .prepare("SELECT note_id, image_urls_json FROM notes WHERE image_urls_json != '[]'")
        .all() as Array<{ note_id: string; image_urls_json: string }>;
      const fixImgStmt = this.db.prepare('UPDATE notes SET image_urls_json = ? WHERE note_id = ?');
      for (const nr of noteImgRows) {
        try {
          const parsed = JSON.parse(nr.image_urls_json);
          if (Array.isArray(parsed) && parsed.length > 1) {
            const deduped = dedupeXhsImageUrls(parsed);
            if (deduped.length !== parsed.length) {
              fixImgStmt.run(JSON.stringify(deduped), nr.note_id);
            }
          }
        } catch {
          // ignore malformed row
        }
      }
    } catch {
      // ignore
    }

    // 兼容升级已有数据库：为旧版 notes 表平滑补充笔记编辑时间字段，并自动回填历史已编辑笔记的精确编辑时间
    const noteCols = new Set(
      (this.db.prepare('PRAGMA table_info(notes)').all() as Array<{ name: string }>).map(
        (c) => c.name
      )
    );
    const addNoteCol = (col: string, def: string) => {
      if (!noteCols.has(col)) {
        this.db.exec(`ALTER TABLE notes ADD COLUMN ${col} ${def};`);
      }
    };
    addNoteCol('last_edited_at_ms', 'INTEGER');
    addNoteCol('last_edited_time_text', "TEXT NOT NULL DEFAULT ''");
    addNoteCol('edit_count', 'INTEGER NOT NULL DEFAULT 0');

    // 兼容升级已有数据库：为旧版 note_revisions 表平滑补充平台编辑时间与变更区间字段
    const revCols = new Set(
      (this.db.prepare('PRAGMA table_info(note_revisions)').all() as Array<{ name: string }>).map(
        (c) => c.name
      )
    );
    const addRevCol = (col: string, def: string) => {
      if (!revCols.has(col)) {
        this.db.exec(`ALTER TABLE note_revisions ADD COLUMN ${col} ${def};`);
      }
    };
    addRevCol('edited_at_ms', 'INTEGER');
    addRevCol('edited_time_text', "TEXT NOT NULL DEFAULT ''");
    addRevCol('rendered_time_text', "TEXT NOT NULL DEFAULT ''");
    addRevCol('estimated_edit_window', 'TEXT');
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_note_revisions_note ON note_revisions(note_id, id DESC);');

    // 回填本地库中已存在、且平台明确带有编辑时间（updated_at 晚于 published_at >= 5秒 或页面标注「编辑于」）的笔记
    const editedBackfillRows = this.db
      .prepare(
        `SELECT note_id, published_at, updated_at, latest_rendered_time_text, edit_count
         FROM notes
         WHERE (last_edited_time_text = '' OR last_edited_time_text IS NULL)
           AND (
             (updated_at IS NOT NULL AND published_at IS NOT NULL AND (updated_at - published_at) >= 5000)
             OR latest_rendered_time_text LIKE '编辑于%'
             OR latest_rendered_time_text LIKE '修改于%'
           )`
      )
      .all() as Array<{
      note_id: string;
      published_at: number | null;
      updated_at: number | null;
      latest_rendered_time_text: string;
      edit_count: number;
    }>;
    for (const r of editedBackfillRows) {
      const hasExactUpd =
        r.updated_at !== null &&
        (r.published_at === null || Number(r.updated_at) - Number(r.published_at) >= 5000);
      const editMs = hasExactUpd ? Number(r.updated_at) : null;
      const editText = editMs
        ? formatDateTime(editMs)
        : String(r.latest_rendered_time_text || '').trim();
      if (editText) {
        this.db
          .prepare(
            `UPDATE notes
             SET last_edited_at_ms = COALESCE(last_edited_at_ms, ?),
                 last_edited_time_text = ?,
                 edit_count = CASE WHEN edit_count < 1 THEN 1 ELSE edit_count END
             WHERE note_id = ?`
          )
          .run(editMs, editText, String(r.note_id));
      }
    }

    // 兼容升级已有数据库：为旧版 comments 表平滑补充小红书号字段并自动回填已知账号小红书号
    const commentCols = new Set(
      (this.db.prepare('PRAGMA table_info(comments)').all() as Array<{ name: string }>).map(
        (c) => c.name
      )
    );
    const addCommentCol = (col: string, def: string) => {
      if (!commentCols.has(col)) {
        this.db.exec(`ALTER TABLE comments ADD COLUMN ${col} ${def};`);
      }
    };
    addCommentCol('user_red_id', "TEXT NOT NULL DEFAULT ''");
    addCommentCol('user_xsec_token', "TEXT NOT NULL DEFAULT ''");
    addCommentCol('target_user_id', "TEXT NOT NULL DEFAULT ''");
    addCommentCol('target_red_id', "TEXT NOT NULL DEFAULT ''");

    // 将历史已抓取的主页账号小红书号同步至缓存表并回填到已有评论（例如作者本人的评论）
    this.db.exec(`
      INSERT OR IGNORE INTO user_red_id_cache (user_id, red_id, nickname, xsec_token, updated_at)
      SELECT user_id, red_id, nickname, '', captured_at
      FROM profile_snapshots
      WHERE user_id != '' AND red_id != ''
      ORDER BY id DESC;

      UPDATE comments
      SET user_red_id = (
        SELECT c.red_id FROM user_red_id_cache c
        WHERE c.user_id = comments.user_id AND c.red_id != '' AND c.red_id != 'UNKNOWN'
      )
      WHERE user_id != '' AND (user_red_id = '' OR user_red_id IS NULL)
        AND EXISTS (
          SELECT 1 FROM user_red_id_cache c
          WHERE c.user_id = comments.user_id AND c.red_id != '' AND c.red_id != 'UNKNOWN'
        );
    `);

    // 若已有历史 profile_snapshots 且 avatar_history 为空，自动将当前已保存的头像迁移为第1条头像基线
    const avatarCnt = (
      this.db.prepare('SELECT COUNT(*) AS cnt FROM avatar_history').get() as { cnt: number }
    ).cnt;
    if (avatarCnt === 0) {
      const firstProf = this.db
        .prepare(
          "SELECT user_id, avatar, local_avatar_path, captured_at FROM profile_snapshots WHERE user_id != '' AND local_avatar_path IS NOT NULL AND local_avatar_path != '' ORDER BY id ASC LIMIT 1"
        )
        .get() as
        | { user_id: string; avatar: string; local_avatar_path: string; captured_at: string }
        | undefined;
      if (firstProf) {
        const relDisk = String(firstProf.local_avatar_path).replace(/^\/photos\/+/, '');
        const diskFile = path.join(PHOTOS_ROOT, relDisk);
        let sha = 'initial';
        if (fs.existsSync(diskFile)) {
          sha = crypto.createHash('sha256').update(fs.readFileSync(diskFile)).digest('hex').slice(0, 12);
        }
        this.insertAvatarRecord({
          userId: String(firstProf.user_id),
          avatarKey: extractXhsImageKey(String(firstProf.avatar)),
          sha256: sha,
          remoteUrl: String(firstProf.avatar),
          localPath: String(firstProf.local_avatar_path),
          capturedAt: String(firstProf.captured_at),
        });
      }
    }

    // 兼容升级已有数据库：为旧版 ip_history 表平滑补充来源、关联笔记、变更区间与日期索引字段
    const ipCols = new Set(
      (this.db.prepare('PRAGMA table_info(ip_history)').all() as Array<{ name: string }>).map(
        (c) => c.name
      )
    );
    const addIpCol = (col: string, def: string) => {
      if (!ipCols.has(col)) {
        this.db.exec(`ALTER TABLE ip_history ADD COLUMN ${col} ${def};`);
      }
    };
    addIpCol('source', "TEXT NOT NULL DEFAULT 'PROFILE'");
    addIpCol('note_id', 'TEXT');
    addIpCol('estimated_change_window', 'TEXT');
    addIpCol('date_key', "TEXT NOT NULL DEFAULT ''");
    this.db.exec('CREATE INDEX IF NOT EXISTS idx_ip_history_date ON ip_history(date_key, id DESC);');

    const missingDateIpRows = this.db
      .prepare("SELECT id, captured_at FROM ip_history WHERE date_key = '' OR date_key IS NULL")
      .all() as Array<{ id: number; captured_at: string }>;
    for (const r of missingDateIpRows) {
      this.db
        .prepare('UPDATE ip_history SET date_key = ? WHERE id = ?')
        .run(getLocalDateKey(String(r.captured_at)), Number(r.id));
    }

    // 若已有历史 profile_snapshots 且 ip_history 为空，自动按时间顺序回填已知 IP 属地基线与变更轨迹
    const ipCnt = (
      this.db.prepare('SELECT COUNT(*) AS cnt FROM ip_history').get() as { cnt: number }
    ).cnt;
    if (ipCnt === 0) {
      const profRows = this.db
        .prepare(
          "SELECT user_id, ip_location, captured_at FROM profile_snapshots WHERE user_id != '' AND ip_location != '' ORDER BY id ASC"
        )
        .all() as Array<{ user_id: string; ip_location: string; captured_at: string }>;
      const lastStateByUser = new Map<string, { ip: string; capturedAt: string }>();
      for (const r of profRows) {
        const uid = String(r.user_id);
        const ip = normalizeIpLocation(r.ip_location);
        if (!ip) continue;
        const capturedAt = String(r.captured_at);
        const prev = lastStateByUser.get(uid);
        if (!prev || prev.ip !== ip) {
          const estWin = prev
            ? estimateDeletionWindow(prev.capturedAt, capturedAt).windowText.replace(
                '删除区间',
                '变更区间'
              )
            : null;
          this.insertIpRecord({
            userId: uid,
            ipLocation: ip,
            previousIp: prev ? prev.ip : null,
            source: 'PROFILE',
            noteId: null,
            estimatedChangeWindow: estWin,
            dateKey: getLocalDateKey(capturedAt),
            capturedAt,
          });
        }
        lastStateByUser.set(uid, { ip, capturedAt });
      }
    }

    // 若已有历史 profile_snapshots 且 profile_field_history 为空，自动按时间顺序回填名字、个性签名（默认空白）及已知性别基线
    const pfCnt = (
      this.db.prepare('SELECT COUNT(*) AS cnt FROM profile_field_history').get() as { cnt: number }
    ).cnt;
    if (pfCnt === 0) {
      const snapRows = this.db
        .prepare(
          "SELECT user_id, nickname, gender, desc, captured_at FROM profile_snapshots WHERE user_id != '' ORDER BY id ASC"
        )
        .all() as Array<{
        user_id: string;
        nickname: string;
        gender: string;
        desc: string;
        captured_at: string;
      }>;
      const lastFieldState = new Map<string, { val: string; capturedAt: string }>();
      for (const r of snapRows) {
        const uid = String(r.user_id);
        const capturedAt = String(r.captured_at);
        const entries: Array<{ field: ProfileFieldKey; val: string; skipIfEmpty: boolean }> = [
          { field: 'NICKNAME', val: normalizeProfileNickname(r.nickname), skipIfEmpty: true },
          { field: 'GENDER', val: normalizeProfileGender(r.gender), skipIfEmpty: true },
          { field: 'BIO', val: normalizeProfileBio(r.desc), skipIfEmpty: false },
        ];
        for (const e of entries) {
          if (e.skipIfEmpty && !e.val) continue;
          const mapKey = `${uid}::${e.field}`;
          const prev = lastFieldState.get(mapKey);
          if (!prev || prev.val !== e.val) {
            const estWin = prev
              ? estimateDeletionWindow(prev.capturedAt, capturedAt).windowText.replace(
                  '删除区间',
                  '变更区间'
                )
              : null;
            this.insertProfileFieldRecord({
              userId: uid,
              field: e.field,
              oldValue: prev ? prev.val : null,
              newValue: e.val,
              estimatedChangeWindow: estWin,
              dateKey: getLocalDateKey(capturedAt),
              capturedAt,
            });
          }
          lastFieldState.set(mapKey, { val: e.val, capturedAt });
        }
      }
    }

    // 兼容升级已有数据库：为多账号隔离平滑补充 user_id 字段并自动归属历史记录（不丢失任何历史数据）
    const ensureUserIdCol = (table: string) => {
      const cols = new Set(
        (this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map(
          (c) => c.name
        )
      );
      if (!cols.has('user_id')) {
        this.db.exec(`ALTER TABLE ${table} ADD COLUMN user_id TEXT NOT NULL DEFAULT '';`);
      }
    };
    ensureUserIdCol('events');
    ensureUserIdCol('comparison_records');
    ensureUserIdCol('time_reconciliations');
    ensureUserIdCol('patrol_runs');
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_events_user ON events(user_id, id DESC);
      CREATE INDEX IF NOT EXISTS idx_events_user_created ON events(user_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_profile_snapshots_user_captured ON profile_snapshots(user_id, captured_at DESC);
      CREATE INDEX IF NOT EXISTS idx_comparisons_user ON comparison_records(user_id, id DESC);
      CREATE INDEX IF NOT EXISTS idx_reconcile_user_date ON time_reconciliations(user_id, target_date_key, status);
      CREATE INDEX IF NOT EXISTS idx_patrol_user_date ON patrol_runs(user_id, date_key);
    `);

    // 兼容升级 daily_reports 表为按 (user_id, date_key) 复合主键隔离
    const dailyCols = new Set(
      (this.db.prepare('PRAGMA table_info(daily_reports)').all() as Array<{ name: string }>).map(
        (c) => c.name
      )
    );
    if (!dailyCols.has('user_id')) {
      const oldReports = this.db
        .prepare(
          'SELECT date_key, generated_at, is_next_day_verified, markdown_path, report_json FROM daily_reports'
        )
        .all() as Array<{
        date_key: string;
        generated_at: string;
        is_next_day_verified: number;
        markdown_path: string;
        report_json: string;
      }>;
      this.db.exec(`
        DROP TABLE daily_reports;
        CREATE TABLE daily_reports (
          user_id TEXT NOT NULL DEFAULT '',
          date_key TEXT NOT NULL,
          generated_at TEXT NOT NULL,
          is_next_day_verified INTEGER NOT NULL DEFAULT 1,
          markdown_path TEXT NOT NULL,
          report_json TEXT NOT NULL,
          PRIMARY KEY (user_id, date_key)
        );
      `);
      for (const r of oldReports) {
        let uid = '';
        try {
          const parsed = JSON.parse(String(r.report_json)) as DailyAnalyticsReport;
          uid = parsed?.account?.userId || '';
        } catch {
          // ignore
        }
        this.db
          .prepare(
            `INSERT OR REPLACE INTO daily_reports (user_id, date_key, generated_at, is_next_day_verified, markdown_path, report_json)
             VALUES (?, ?, ?, ?, ?, ?)`
          )
          .run(
            uid,
            String(r.date_key),
            String(r.generated_at),
            Number(r.is_next_day_verified || 0),
            String(r.markdown_path || ''),
            String(r.report_json)
          );
      }
    }

    // 为历史空 user_id 的 events / comparison_records / time_reconciliations / patrol_runs 自动归属原所属账号
    const inferUserId = (noteId: string | null, atIso: string): string => {
      if (noteId) {
        const noteRow = this.db
          .prepare('SELECT user_id FROM notes WHERE note_id = ?')
          .get(noteId) as { user_id: string } | undefined;
        if (noteRow?.user_id) return String(noteRow.user_id);
        const synMatch = noteId.match(/^(?:ip|avatar|profile_(?:nickname|gender|bio))_([a-zA-Z0-9_-]+)$/);
        if (synMatch?.[1]) return synMatch[1];
      }
      const beforeSnap = this.db
        .prepare(
          "SELECT user_id FROM profile_snapshots WHERE user_id != '' AND captured_at <= ? ORDER BY captured_at DESC, id DESC LIMIT 1"
        )
        .get(atIso) as { user_id: string } | undefined;
      if (beforeSnap?.user_id) return String(beforeSnap.user_id);
      const firstSnap = this.db
        .prepare("SELECT user_id FROM profile_snapshots WHERE user_id != '' ORDER BY id ASC LIMIT 1")
        .get() as { user_id: string } | undefined;
      return firstSnap?.user_id ? String(firstSnap.user_id) : '';
    };

    const legacyEvents = this.db
      .prepare("SELECT id, note_id, created_at FROM events WHERE user_id = '' OR user_id IS NULL")
      .all() as Array<{ id: number; note_id: string | null; created_at: string }>;
    for (const ev of legacyEvents) {
      const uid = inferUserId(ev.note_id ? String(ev.note_id) : null, String(ev.created_at));
      if (uid) {
        this.db.prepare('UPDATE events SET user_id = ? WHERE id = ?').run(uid, Number(ev.id));
      }
    }

    const legacyComps = this.db
      .prepare(
        "SELECT id, note_id, created_at FROM comparison_records WHERE user_id = '' OR user_id IS NULL"
      )
      .all() as Array<{ id: number; note_id: string | null; created_at: string }>;
    for (const cp of legacyComps) {
      const uid = inferUserId(cp.note_id ? String(cp.note_id) : null, String(cp.created_at));
      if (uid) {
        this.db
          .prepare('UPDATE comparison_records SET user_id = ? WHERE id = ?')
          .run(uid, Number(cp.id));
      }
    }

    const legacyRecs = this.db
      .prepare(
        "SELECT id, note_id, local_recorded_at FROM time_reconciliations WHERE user_id = '' OR user_id IS NULL"
      )
      .all() as Array<{ id: number; note_id: string | null; local_recorded_at: string }>;
    for (const rc of legacyRecs) {
      const uid = inferUserId(
        rc.note_id ? String(rc.note_id) : null,
        String(rc.local_recorded_at)
      );
      if (uid) {
        this.db
          .prepare('UPDATE time_reconciliations SET user_id = ? WHERE id = ?')
          .run(uid, Number(rc.id));
      }
    }

    const legacyPatrols = this.db
      .prepare("SELECT id, finished_at FROM patrol_runs WHERE user_id = '' OR user_id IS NULL")
      .all() as Array<{ id: number; finished_at: string }>;
    for (const pr of legacyPatrols) {
      const uid = inferUserId(null, String(pr.finished_at));
      if (uid) {
        this.db.prepare('UPDATE patrol_runs SET user_id = ? WHERE id = ?').run(uid, Number(pr.id));
      }
    }

    // 按账号回填独立建档标记 baseline_completed_at:<userId>，防止切回旧账号时误重跑首次建档
    const baselineNoteUsers = this.db
      .prepare(
        "SELECT user_id, MIN(first_seen_at) AS first_at FROM notes WHERE user_id != '' AND is_baseline = 1 GROUP BY user_id"
      )
      .all() as Array<{ user_id: string; first_at: string }>;
    for (const row of baselineNoteUsers) {
      const uid = String(row.user_id);
      if (!this.getMeta(`baseline_completed_at:${uid}`)) {
        this.setMeta(`baseline_completed_at:${uid}`, String(row.first_at || nowIso()));
      }
    }
    const legacyBaseUid = this.getMeta('baseline_user_id');
    if (legacyBaseUid && !this.getMeta(`baseline_completed_at:${legacyBaseUid}`)) {
      this.setMeta(
        `baseline_completed_at:${legacyBaseUid}`,
        this.getMeta('baseline_completed_at') || nowIso()
      );
    }

    // 自愈清理历史上因同图 CDN 临时签名 URL 膨胀产生的误报改文动态、对比记录与版本快照
    try {
      this.cleanupFalseCdnEditRecords();
    } catch {
      // ignore
    }

    // 自愈清理因双端未先同步、拿过期旧快照对比产生的关注/粉丝/赞藏误报事件
    try {
      this.cleanupStaleSyncMetricEvents();
    } catch {
      // ignore
    }
  }

  /**
   * 精准清理历史上因同图 CDN 临时签名 URL 膨胀造成的误报改文记录（仅清理标题与正文完全一致且去重图片完全相同的假版本），
   * 同步清理配套的 NOTE_UPDATED 动态、NOTE_EDITED 对比记录、恢复笔记编辑字段并失效受影响的日报与复盘快照。
   */
  private cleanupFalseCdnEditRecords(): number {
    const normText = (s: unknown): string => String(s || '').replace(/\r\n/g, '\n').trim();
    const parseStrArr = (raw: unknown): string[] => {
      try {
        const arr = JSON.parse(String(raw || '[]'));
        return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string') : [];
      } catch {
        return [];
      }
    };
    const buildDetectedTimeCandidates = (isoStr: string): string[] => {
      const out = new Set<string>([isoStr]);
      const d = new Date(isoStr);
      if (!Number.isNaN(d.getTime())) {
        out.add(formatDateTime(d));
        const p = (n: number) => String(n).padStart(2, '0');
        out.add(
          `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`
        );
        const cst = new Date(d.getTime() + 8 * 3600_000);
        out.add(
          `${cst.getUTCFullYear()}-${p(cst.getUTCMonth() + 1)}-${p(cst.getUTCDate())} ${p(cst.getUTCHours())}:${p(cst.getUTCMinutes())}:${p(cst.getUTCSeconds())}`
        );
      }
      return [...out];
    };

    const revs = this.db
      .prepare(
        'SELECT id, note_id, old_title, new_title, old_desc, new_desc, old_images_json, new_images_json, changed_at FROM note_revisions ORDER BY id ASC'
      )
      .all() as Array<{
      id: number;
      note_id: string;
      old_title: string;
      new_title: string;
      old_desc: string;
      new_desc: string;
      old_images_json: string;
      new_images_json: string;
      changed_at: string;
    }>;

    const falseRevs = revs.filter((r) => {
      if (normText(r.old_title) !== normText(r.new_title)) return false;
      if (normText(r.old_desc) !== normText(r.new_desc)) return false;
      const oldImgs = parseStrArr(r.old_images_json);
      const newImgs = parseStrArr(r.new_images_json);
      if (oldImgs.length === 0 || newImgs.length === 0 || oldImgs.length === newImgs.length) {
        return false;
      }
      const oldKeys = dedupeXhsImageUrls(oldImgs)
        .map((u) => extractXhsImageKey(u))
        .sort();
      const newKeys = dedupeXhsImageUrls(newImgs)
        .map((u) => extractXhsImageKey(u))
        .sort();
      return oldKeys.length === newKeys.length && oldKeys.every((k, i) => k === newKeys[i]);
    });

    if (falseRevs.length === 0) return 0;

    const affectedNoteIds = new Set<string>();
    const affectedUserDates = new Set<string>();
    const affectedUsers = new Set<string>();

    this.db.exec('BEGIN IMMEDIATE');
    try {
      const delRevStmt = this.db.prepare('DELETE FROM note_revisions WHERE id = ?');
      const selEvStmt = this.db.prepare(
        "SELECT id, user_id, date_key FROM events WHERE event_type = 'NOTE_UPDATED' AND note_id = ? AND created_at = ?"
      );
      const delEvStmt = this.db.prepare('DELETE FROM events WHERE id = ?');
      const selCompStmt = this.db.prepare(
        "SELECT id, user_id, date_key, detected_change_time, created_at FROM comparison_records WHERE compare_type = 'NOTE_EDITED' AND note_id = ?"
      );
      const delCompStmt = this.db.prepare('DELETE FROM comparison_records WHERE id = ?');

      for (const r of falseRevs) {
        delRevStmt.run(r.id);
        affectedNoteIds.add(r.note_id);

        const evRows = selEvStmt.all(r.note_id, r.changed_at) as Array<{
          id: number;
          user_id: string;
          date_key: string;
        }>;
        for (const ev of evRows) {
          delEvStmt.run(ev.id);
          if (ev.user_id) {
            affectedUsers.add(ev.user_id);
            if (ev.date_key) affectedUserDates.add(`${ev.user_id}|${ev.date_key}`);
          }
        }

        const timeCandidates = new Set(buildDetectedTimeCandidates(r.changed_at));
        const compRows = selCompStmt.all(r.note_id) as Array<{
          id: number;
          user_id: string;
          date_key: string;
          detected_change_time: string;
          created_at: string;
        }>;
        for (const cp of compRows) {
          if (timeCandidates.has(cp.detected_change_time) || timeCandidates.has(cp.created_at)) {
            delCompStmt.run(cp.id);
            if (cp.user_id) {
              affectedUsers.add(cp.user_id);
              if (cp.date_key) affectedUserDates.add(`${cp.user_id}|${cp.date_key}`);
            }
          }
        }
      }

      const selNoteStmt = this.db.prepare(
        'SELECT user_id, published_at, updated_at FROM notes WHERE note_id = ?'
      );
      const selLatestRevStmt = this.db.prepare(
        'SELECT edited_at_ms, edited_time_text FROM note_revisions WHERE note_id = ? ORDER BY changed_at DESC, id DESC'
      );
      const updNoteStmt = this.db.prepare(
        'UPDATE notes SET last_edited_at_ms = ?, last_edited_time_text = ?, edit_count = ? WHERE note_id = ?'
      );

      for (const noteId of affectedNoteIds) {
        const noteRow = selNoteStmt.get(noteId) as
          | { user_id: string; published_at: number | null; updated_at: number | null }
          | undefined;
        if (!noteRow) continue;
        if (noteRow.user_id) affectedUsers.add(noteRow.user_id);

        const remaining = selLatestRevStmt.all(noteId) as Array<{
          edited_at_ms: number | null;
          edited_time_text: string;
        }>;
        if (remaining.length > 0) {
          updNoteStmt.run(
            remaining[0].edited_at_ms,
            remaining[0].edited_time_text || '',
            remaining.length,
            noteId
          );
        } else if (
          noteRow.updated_at &&
          noteRow.published_at &&
          noteRow.updated_at > noteRow.published_at + 60_000
        ) {
          updNoteStmt.run(noteRow.updated_at, formatDateTime(noteRow.updated_at), 0, noteId);
        } else {
          updNoteStmt.run(null, '', 0, noteId);
        }
      }

      const delDailyStmt = this.db.prepare(
        'DELETE FROM daily_reports WHERE user_id = ? AND date_key = ?'
      );
      for (const key of affectedUserDates) {
        const [uid, dk] = key.split('|');
        if (uid && dk) delDailyStmt.run(uid, dk);
      }

      const delSnapStmt = this.db.prepare(
        'DELETE FROM review_analytics_snapshots WHERE user_id = ?'
      );
      for (const uid of affectedUsers) {
        delSnapStmt.run(uid);
      }

      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    return falseRevs.length;
  }

  /**
   * 精准清理因双端长期未同步、本地（或旧端）拿过期快照对比产生的误报计数变动事件
   * （例如云端已在 12-13 记录 51→52→53，本地 12-16 接管前未同步仍拿 12-10 的 51 对比误报 51→53）：
   * 仅当严格位于该事件发生时间之前最近一条按时间排序的 profile_snapshot 数值已等于事件的 after 值时，
   * 才判定为过期快照误报并删除，同时失效受影响日期的每日汇总与复盘分析快照以便自动重算。
   */
  cleanupStaleSyncMetricEvents(): number {
    const rows = this.db
      .prepare(
        `SELECT id, user_id, event_type, date_key, created_at, before_json, after_json, body
         FROM events
         WHERE event_type IN ('FOLLOWS_CHANGED', 'FANS_CHANGED', 'INTERACTION_CHANGED')
         ORDER BY created_at ASC, id ASC`
      )
      .all() as Array<{
      id: number;
      user_id: string;
      event_type: string;
      date_key: string;
      created_at: string;
      before_json: string | null;
      after_json: string | null;
      body: string;
    }>;

    if (rows.length === 0) return 0;

    const prevSnapStmt = this.db.prepare(
      `SELECT follows_num, fans_num, interaction_num, captured_at
       FROM profile_snapshots
       WHERE user_id = ? AND captured_at < ?
       ORDER BY captured_at DESC, id DESC
       LIMIT 1`
    );

    const parseJsonSafe = (raw: string | null): Record<string, unknown> => {
      if (!raw) return {};
      try {
        const obj = JSON.parse(raw);
        return obj && typeof obj === 'object' ? (obj as Record<string, unknown>) : {};
      } catch {
        return {};
      }
    };

    const parseMetricPair = (
      ev: (typeof rows)[number]
    ): { col: 'follows_num' | 'fans_num' | 'interaction_num'; beforeVal: number; afterVal: number } | null => {
      const beforeObj = parseJsonSafe(ev.before_json);
      const afterObj = parseJsonSafe(ev.after_json);
      let col: 'follows_num' | 'fans_num' | 'interaction_num';
      let rawBefore: unknown;
      let rawAfter: unknown;
      if (ev.event_type === 'FOLLOWS_CHANGED') {
        col = 'follows_num';
        rawBefore = beforeObj.followsNum ?? beforeObj.follows;
        rawAfter = afterObj.followsNum ?? afterObj.follows;
      } else if (ev.event_type === 'FANS_CHANGED') {
        col = 'fans_num';
        rawBefore = beforeObj.fansNum ?? beforeObj.fans;
        rawAfter = afterObj.fansNum ?? afterObj.fans;
      } else {
        col = 'interaction_num';
        rawBefore = beforeObj.interactionNum ?? beforeObj.interaction;
        rawAfter = afterObj.interactionNum ?? afterObj.interaction;
      }
      let beforeVal =
        rawBefore !== undefined && rawBefore !== null && String(rawBefore).trim() !== ''
          ? Number(rawBefore)
          : NaN;
      let afterVal =
        rawAfter !== undefined && rawAfter !== null && String(rawAfter).trim() !== ''
          ? Number(rawAfter)
          : NaN;
      if (!Number.isFinite(beforeVal) || !Number.isFinite(afterVal)) {
        const m = String(ev.body || '').match(/(\d+)\s*(?:->|→)\s*(\d+)/);
        if (m) {
          beforeVal = Number(m[1]);
          afterVal = Number(m[2]);
        }
      }
      if (!Number.isFinite(beforeVal) || !Number.isFinite(afterVal) || beforeVal === afterVal) {
        return null;
      }
      return { col, beforeVal, afterVal };
    };

    const staleIds: number[] = [];
    const affectedUsers = new Set<string>();
    const affectedUserDates = new Set<string>();

    for (const ev of rows) {
      if (!ev.user_id || !ev.created_at) continue;
      const pair = parseMetricPair(ev);
      if (!pair) continue;
      const prev = prevSnapStmt.get(ev.user_id, ev.created_at) as
        | { follows_num: number; fans_num: number; interaction_num: number; captured_at: string }
        | undefined;
      if (!prev) continue;
      const prevVal = Number(prev[pair.col]);
      if (Number.isFinite(prevVal) && prevVal === pair.afterVal) {
        staleIds.push(ev.id);
        affectedUsers.add(ev.user_id);
        if (ev.date_key) {
          affectedUserDates.add(`${ev.user_id}|${ev.date_key}`);
        }
      }
    }

    if (staleIds.length === 0) return 0;

    this.db.exec('BEGIN IMMEDIATE');
    try {
      const delEvStmt = this.db.prepare('DELETE FROM events WHERE id = ?');
      for (const id of staleIds) {
        delEvStmt.run(id);
      }

      const delDailyStmt = this.db.prepare(
        'DELETE FROM daily_reports WHERE user_id = ? AND date_key = ?'
      );
      for (const key of affectedUserDates) {
        const [uid, dk] = key.split('|');
        if (uid && dk) delDailyStmt.run(uid, dk);
      }

      const delSnapStmt = this.db.prepare(
        'DELETE FROM review_analytics_snapshots WHERE user_id = ?'
      );
      for (const uid of affectedUsers) {
        delSnapStmt.run(uid);
      }

      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    return staleIds.length;
  }

  close(): void {
    this.db.close();
  }

  // ==================== KV Meta ====================
  getMeta(key: string): string | null {
    const row = this.db
      .prepare('SELECT value FROM kv_meta WHERE key = ?')
      .get(key) as { value: string } | undefined;
    return row ? row.value : null;
  }

  setMeta(key: string, value: string): void {
    this.db
      .prepare(
        `INSERT INTO kv_meta (key, value, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run(key, value, nowIso());
  }

  isBaselineCompletedForUser(userId: string | null): boolean {
    if (!userId) return false;
    return (
      Boolean(this.getMeta(`baseline_completed_at:${userId}`)) ||
      this.getMeta('baseline_user_id') === userId
    );
  }

  getBaselineCompletedAt(userId: string | null): string | null {
    if (!userId) return null;
    const perUser = this.getMeta(`baseline_completed_at:${userId}`);
    if (perUser) return perUser;
    if (this.getMeta('baseline_user_id') === userId) {
      return this.getMeta('baseline_completed_at');
    }
    return null;
  }

  markBaselineCompleted(userId: string, atIso = nowIso()): void {
    this.setMeta(`baseline_completed_at:${userId}`, atIso);
    this.setMeta('baseline_user_id', userId);
    this.setMeta('baseline_completed_at', atIso);
  }

  // ==================== Profile & Avatar History ====================
  insertAvatarRecord(item: AvatarHistoryItem): AvatarHistoryItem {
    const res = this.db
      .prepare(
        `INSERT INTO avatar_history (user_id, avatar_key, sha256, remote_url, local_path, captured_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        item.userId,
        item.avatarKey,
        item.sha256,
        item.remoteUrl,
        item.localPath,
        item.capturedAt
      );
    return { ...item, id: Number(res.lastInsertRowid) };
  }

  getLatestAvatarRecord(userId: string): AvatarHistoryItem | null {
    if (!userId) return null;
    const row = this.db
      .prepare('SELECT * FROM avatar_history WHERE user_id = ? ORDER BY captured_at DESC, id DESC LIMIT 1')
      .get(userId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: Number(row.id),
      userId: String(row.user_id),
      avatarKey: String(row.avatar_key || ''),
      sha256: String(row.sha256 || ''),
      remoteUrl: String(row.remote_url || ''),
      localPath: String(row.local_path || ''),
      capturedAt: String(row.captured_at),
    };
  }

  getAvatarHistory(userId?: string): AvatarHistoryItem[] {
    const rows = (userId
      ? this.db
          .prepare('SELECT * FROM avatar_history WHERE user_id = ? ORDER BY captured_at DESC, id DESC LIMIT 50')
          .all(userId)
      : this.db
          .prepare('SELECT * FROM avatar_history ORDER BY captured_at DESC, id DESC LIMIT 50')
          .all()) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: Number(row.id),
      userId: String(row.user_id),
      avatarKey: String(row.avatar_key || ''),
      sha256: String(row.sha256 || ''),
      remoteUrl: String(row.remote_url || ''),
      localPath: String(row.local_path || ''),
      capturedAt: String(row.captured_at),
    }));
  }

  private mapIpHistoryRow(row: Record<string, unknown>): IpHistoryItem {
    return {
      id: Number(row.id),
      userId: String(row.user_id),
      ipLocation: String(row.ip_location),
      previousIp: row.previous_ip ? String(row.previous_ip) : null,
      source: (String(row.source || 'PROFILE') === 'NOTE' ? 'NOTE' : 'PROFILE') as IpHistorySource,
      noteId: row.note_id ? String(row.note_id) : null,
      estimatedChangeWindow: row.estimated_change_window
        ? String(row.estimated_change_window)
        : null,
      dateKey: row.date_key ? String(row.date_key) : getLocalDateKey(String(row.captured_at)),
      capturedAt: String(row.captured_at),
    };
  }

  insertIpRecord(item: IpHistoryItem): IpHistoryItem {
    const source: IpHistorySource = item.source || 'PROFILE';
    const noteId = item.noteId ?? null;
    const estimatedChangeWindow = item.estimatedChangeWindow ?? null;
    const dateKey = item.dateKey || getLocalDateKey(item.capturedAt);
    const res = this.db
      .prepare(
        `INSERT INTO ip_history (
           user_id, ip_location, previous_ip, source, note_id, estimated_change_window, date_key, captured_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        item.userId,
        item.ipLocation,
        item.previousIp,
        source,
        noteId,
        estimatedChangeWindow,
        dateKey,
        item.capturedAt
      );
    return {
      ...item,
      id: Number(res.lastInsertRowid),
      source,
      noteId,
      estimatedChangeWindow,
      dateKey,
    };
  }

  getLatestIpRecord(userId: string, source: IpHistorySource = 'PROFILE'): IpHistoryItem | null {
    if (!userId) return null;
    const row = this.db
      .prepare(
        'SELECT * FROM ip_history WHERE user_id = ? AND source = ? ORDER BY captured_at DESC, id DESC LIMIT 1'
      )
      .get(userId, source) as Record<string, unknown> | undefined;
    if (!row) return null;
    return this.mapIpHistoryRow(row);
  }

  getIpHistory(userId?: string, limit = 100): IpHistoryItem[] {
    const safeLimit = Math.max(1, Math.min(500, Number(limit) || 100));
    const rows = (userId
      ? this.db
          .prepare('SELECT * FROM ip_history WHERE user_id = ? ORDER BY captured_at DESC, id DESC LIMIT ?')
          .all(userId, safeLimit)
      : this.db
          .prepare('SELECT * FROM ip_history ORDER BY captured_at DESC, id DESC LIMIT ?')
          .all(safeLimit)) as Array<Record<string, unknown>>;
    return rows.map((row) => this.mapIpHistoryRow(row));
  }

  getIpChangesForDate(dateKey: string, userId?: string): IpHistoryItem[] {
    const rows = (userId
      ? this.db
          .prepare(
            'SELECT * FROM ip_history WHERE date_key = ? AND user_id = ? AND previous_ip IS NOT NULL ORDER BY captured_at ASC, id ASC'
          )
          .all(dateKey, userId)
      : this.db
          .prepare(
            'SELECT * FROM ip_history WHERE date_key = ? AND previous_ip IS NOT NULL ORDER BY captured_at ASC, id ASC'
          )
          .all(dateKey)) as Array<Record<string, unknown>>;
    return rows.map((row) => this.mapIpHistoryRow(row));
  }

  private mapProfileFieldHistoryRow(row: Record<string, unknown>): ProfileFieldHistoryItem {
    return {
      id: Number(row.id),
      userId: String(row.user_id),
      field: String(row.field) as ProfileFieldKey,
      oldValue: row.old_value !== null && row.old_value !== undefined ? String(row.old_value) : null,
      newValue: String(row.new_value ?? ''),
      estimatedChangeWindow: row.estimated_change_window
        ? String(row.estimated_change_window)
        : null,
      dateKey: row.date_key ? String(row.date_key) : getLocalDateKey(String(row.captured_at)),
      capturedAt: String(row.captured_at),
    };
  }

  insertProfileFieldRecord(item: ProfileFieldHistoryItem): ProfileFieldHistoryItem {
    const estimatedChangeWindow = item.estimatedChangeWindow ?? null;
    const dateKey = item.dateKey || getLocalDateKey(item.capturedAt);
    const res = this.db
      .prepare(
        `INSERT INTO profile_field_history (
           user_id, field, old_value, new_value, estimated_change_window, date_key, captured_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        item.userId,
        item.field,
        item.oldValue,
        item.newValue,
        estimatedChangeWindow,
        dateKey,
        item.capturedAt
      );
    return {
      ...item,
      id: Number(res.lastInsertRowid),
      estimatedChangeWindow,
      dateKey,
    };
  }

  getLatestProfileFieldRecord(
    userId: string,
    field: ProfileFieldKey
  ): ProfileFieldHistoryItem | null {
    if (!userId) return null;
    const row = this.db
      .prepare(
        'SELECT * FROM profile_field_history WHERE user_id = ? AND field = ? ORDER BY captured_at DESC, id DESC LIMIT 1'
      )
      .get(userId, field) as Record<string, unknown> | undefined;
    return row ? this.mapProfileFieldHistoryRow(row) : null;
  }

  getProfileFieldHistory(
    userId?: string,
    field?: ProfileFieldKey,
    limit = 100
  ): ProfileFieldHistoryItem[] {
    const safeLimit = Math.max(1, Math.min(500, Number(limit) || 100));
    const conds: string[] = [];
    const params: Array<string | number> = [];
    if (userId) {
      conds.push('user_id = ?');
      params.push(userId);
    }
    if (field) {
      conds.push('field = ?');
      params.push(field);
    }
    const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
    params.push(safeLimit);
    const rows = this.db
      .prepare(`SELECT * FROM profile_field_history ${where} ORDER BY captured_at DESC, id DESC LIMIT ?`)
      .all(...params) as Array<Record<string, unknown>>;
    return rows.map((row) => this.mapProfileFieldHistoryRow(row));
  }

  getProfileFieldChangesForDate(dateKey: string, userId?: string): ProfileFieldHistoryItem[] {
    const rows = (userId
      ? this.db
          .prepare(
            'SELECT * FROM profile_field_history WHERE date_key = ? AND user_id = ? AND old_value IS NOT NULL ORDER BY captured_at ASC, id ASC'
          )
          .all(dateKey, userId)
      : this.db
          .prepare(
            'SELECT * FROM profile_field_history WHERE date_key = ? AND old_value IS NOT NULL ORDER BY captured_at ASC, id ASC'
          )
          .all(dateKey)) as Array<Record<string, unknown>>;
    return rows.map((row) => this.mapProfileFieldHistoryRow(row));
  }

  /** 读取目标账号按采集时间最新的主页快照（严格按 captured_at 倒序，免疫双端同步追加造成的 id 乱序） */
  getLatestProfile(userId?: string): (ProfileSnapshot & { localAvatarPath: string | null; capturedAt: string }) | null {
    const sql = userId
      ? 'SELECT * FROM profile_snapshots WHERE user_id = ? ORDER BY captured_at DESC, id DESC LIMIT 1'
      : 'SELECT * FROM profile_snapshots ORDER BY captured_at DESC, id DESC LIMIT 1';
    const row = (userId
      ? this.db.prepare(sql).get(userId)
      : this.db.prepare(sql).get()) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      userId: String(row.user_id),
      redId: String(row.red_id),
      nickname: String(row.nickname),
      gender: String(row.gender || ''),
      avatar: String(row.avatar),
      localAvatarPath: row.local_avatar_path ? String(row.local_avatar_path) : null,
      desc: normalizeProfileBio(row.desc),
      ipLocation: String(row.ip_location),
      followsRaw: String(row.follows_raw),
      followsNum: Number(row.follows_num),
      fansRaw: String(row.fans_raw),
      fansNum: Number(row.fans_num),
      interactionRaw: String(row.interaction_raw),
      interactionNum: Number(row.interaction_num),
      capturedAt: String(row.captured_at),
    };
  }

  insertProfileSnapshot(
    p: ProfileSnapshot,
    localAvatarPath: string | null,
    capturedAt = nowIso()
  ): void {
    const dateKey = getLocalDateKey(capturedAt);
    this.db
      .prepare(
        `INSERT INTO profile_snapshots (
          user_id, red_id, nickname, gender, avatar, local_avatar_path, desc, ip_location,
          follows_raw, follows_num, fans_raw, fans_num, interaction_raw, interaction_num,
          date_key, captured_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        p.userId,
        p.redId,
        p.nickname,
        p.gender || '',
        p.avatar,
        localAvatarPath,
        normalizeProfileBio(p.desc),
        p.ipLocation,
        p.followsRaw,
        p.followsNum,
        p.fansRaw,
        p.fansNum,
        p.interactionRaw,
        p.interactionNum,
        dateKey,
        capturedAt
      );
  }

  getProfileDayBounds(userId: string, dateKey: string): {
    first: (ProfileSnapshot & { localAvatarPath: string | null }) | null;
    last: (ProfileSnapshot & { localAvatarPath: string | null }) | null;
  } {
    const firstRow = this.db
      .prepare(
        'SELECT * FROM profile_snapshots WHERE user_id = ? AND date_key = ? ORDER BY captured_at ASC, id ASC LIMIT 1'
      )
      .get(userId, dateKey) as Record<string, unknown> | undefined;
    const lastRow = this.db
      .prepare(
        'SELECT * FROM profile_snapshots WHERE user_id = ? AND date_key = ? ORDER BY captured_at DESC, id DESC LIMIT 1'
      )
      .get(userId, dateKey) as Record<string, unknown> | undefined;

    const mapRow = (
      r?: Record<string, unknown>
    ): (ProfileSnapshot & { localAvatarPath: string | null }) | null =>
      r
        ? {
            userId: String(r.user_id),
            redId: String(r.red_id),
            nickname: String(r.nickname),
            gender: String(r.gender || ''),
            avatar: String(r.avatar),
            localAvatarPath: r.local_avatar_path ? String(r.local_avatar_path) : null,
            desc: normalizeProfileBio(r.desc),
            ipLocation: String(r.ip_location),
            followsRaw: String(r.follows_raw),
            followsNum: Number(r.follows_num),
            fansRaw: String(r.fans_raw),
            fansNum: Number(r.fans_num),
            interactionRaw: String(r.interaction_raw),
            interactionNum: Number(r.interaction_num),
          }
        : null;

    if (!firstRow) {
      const latestBefore = this.db
        .prepare(
          'SELECT * FROM profile_snapshots WHERE user_id = ? AND date_key <= ? ORDER BY captured_at DESC, id DESC LIMIT 1'
        )
        .get(userId, dateKey) as Record<string, unknown> | undefined;
      const mapped = mapRow(latestBefore);
      return { first: mapped, last: mapped };
    }

    // 尝试取前一天最后一条作为起始基线，使当日净增更准确
    const prevDayLast = this.db
      .prepare(
        'SELECT * FROM profile_snapshots WHERE user_id = ? AND date_key < ? ORDER BY captured_at DESC, id DESC LIMIT 1'
      )
      .get(userId, dateKey) as Record<string, unknown> | undefined;

    return {
      first: mapRow(prevDayLast || firstRow),
      last: mapRow(lastRow),
    };
  }

  // ==================== Notes ====================
  private mapNoteRow(r: Record<string, unknown>): StoredNoteRow {
    return {
      noteId: String(r.note_id),
      userId: String(r.user_id),
      xsecToken: String(r.xsec_token || ''),
      title: String(r.title || ''),
      desc: String(r.desc || ''),
      noteType: String(r.note_type || 'normal'),
      publishedAt: r.published_at !== null && r.published_at !== undefined ? Number(r.published_at) : null,
      updatedAt: r.updated_at !== null && r.updated_at !== undefined ? Number(r.updated_at) : null,
      lastEditedAtMs:
        r.last_edited_at_ms !== null && r.last_edited_at_ms !== undefined
          ? Number(r.last_edited_at_ms)
          : null,
      lastEditedTimeText: String(r.last_edited_time_text || ''),
      editCount: Number(r.edit_count || 0),
      firstRenderedTimeText: String(r.first_rendered_time_text || ''),
      latestRenderedTimeText: String(r.latest_rendered_time_text || ''),
      verifiedPublishMs:
        r.verified_publish_ms !== null && r.verified_publish_ms !== undefined
          ? Number(r.verified_publish_ms)
          : null,
      verifiedTimeText: String(r.verified_time_text || ''),
      ipLocation: String(r.ip_location || ''),
      likedRaw: String(r.liked_raw || '0'),
      likedNum: Number(r.liked_num || 0),
      collectedRaw: String(r.collected_raw || '0'),
      collectedNum: Number(r.collected_num || 0),
      commentRaw: String(r.comment_raw || '0'),
      commentNum: Number(r.comment_num || 0),
      coverUrl: String(r.cover_url || ''),
      imageUrls: JSON.parse(String(r.image_urls_json || '[]')),
      localPhotoPaths: JSON.parse(String(r.local_photo_paths_json || '[]')),
      status: String(r.status || 'ACTIVE') as StoredNoteRow['status'],
      missingStreak: Number(r.missing_streak || 0),
      isBaseline: Number(r.is_baseline || 0) === 1,
      firstSeenAt: String(r.first_seen_at),
      firstSeenDateKey: String(r.first_seen_date_key),
      lastSeenAt: String(r.last_seen_at),
      deletedDetectedAt: r.deleted_detected_at ? String(r.deleted_detected_at) : null,
      estimatedDeletedAt: r.estimated_deleted_at ? String(r.estimated_deleted_at) : null,
      estimatedDeleteWindow: r.estimated_delete_window ? String(r.estimated_delete_window) : null,
    };
  }

  getNote(noteId: string): StoredNoteRow | null {
    const row = this.db
      .prepare('SELECT * FROM notes WHERE note_id = ?')
      .get(noteId) as Record<string, unknown> | undefined;
    return row ? this.mapNoteRow(row) : null;
  }

  getAllNotes(userId?: string): StoredNoteRow[] {
    const rows = (userId
      ? this.db
          .prepare('SELECT * FROM notes WHERE user_id = ? ORDER BY COALESCE(verified_publish_ms, published_at, 0) DESC, first_seen_at DESC')
          .all(userId)
      : this.db
          .prepare('SELECT * FROM notes ORDER BY COALESCE(verified_publish_ms, published_at, 0) DESC, first_seen_at DESC')
          .all()) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapNoteRow(r));
  }

  getNotesByFirstSeenDate(
    dateKey: string,
    includeBaseline = false,
    userId?: string
  ): StoredNoteRow[] {
    const conds = ['first_seen_date_key = ?'];
    const params: Array<string | number> = [dateKey];
    if (!includeBaseline) conds.push('is_baseline = 0');
    if (userId) {
      conds.push('user_id = ?');
      params.push(userId);
    }
    const rows = this.db
      .prepare(`SELECT * FROM notes WHERE ${conds.join(' AND ')} ORDER BY first_seen_at ASC`)
      .all(...params) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapNoteRow(r));
  }

  upsertNote(note: StoredNoteRow): void {
    this.db
      .prepare(
        `INSERT INTO notes (
          note_id, user_id, xsec_token, title, desc, note_type,
          published_at, updated_at, last_edited_at_ms, last_edited_time_text, edit_count,
          first_rendered_time_text, latest_rendered_time_text,
          verified_publish_ms, verified_time_text, ip_location,
          liked_raw, liked_num, collected_raw, collected_num, comment_raw, comment_num,
          cover_url, image_urls_json, local_photo_paths_json,
          status, missing_streak, is_baseline,
          first_seen_at, first_seen_date_key, last_seen_at,
          deleted_detected_at, estimated_deleted_at, estimated_delete_window
        ) VALUES (
          ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?,
          ?, ?, ?,
          ?, ?, ?, ?, ?, ?,
          ?, ?, ?,
          ?, ?, ?,
          ?, ?, ?,
          ?, ?, ?
        )
        ON CONFLICT(note_id) DO UPDATE SET
          xsec_token = CASE WHEN excluded.xsec_token != '' THEN excluded.xsec_token ELSE notes.xsec_token END,
          title = excluded.title,
          desc = excluded.desc,
          note_type = excluded.note_type,
          published_at = COALESCE(excluded.published_at, notes.published_at),
          updated_at = COALESCE(excluded.updated_at, notes.updated_at),
          last_edited_at_ms = COALESCE(excluded.last_edited_at_ms, notes.last_edited_at_ms),
          last_edited_time_text = CASE WHEN excluded.last_edited_time_text != '' THEN excluded.last_edited_time_text ELSE notes.last_edited_time_text END,
          edit_count = MAX(excluded.edit_count, notes.edit_count),
          latest_rendered_time_text = CASE WHEN excluded.latest_rendered_time_text != '' THEN excluded.latest_rendered_time_text ELSE notes.latest_rendered_time_text END,
          verified_publish_ms = COALESCE(excluded.verified_publish_ms, notes.verified_publish_ms),
          verified_time_text = CASE WHEN excluded.verified_time_text != '' THEN excluded.verified_time_text ELSE notes.verified_time_text END,
          ip_location = CASE WHEN excluded.ip_location != '' THEN excluded.ip_location ELSE notes.ip_location END,
          liked_raw = excluded.liked_raw,
          liked_num = excluded.liked_num,
          collected_raw = excluded.collected_raw,
          collected_num = excluded.collected_num,
          comment_raw = excluded.comment_raw,
          comment_num = excluded.comment_num,
          cover_url = CASE WHEN excluded.cover_url != '' THEN excluded.cover_url ELSE notes.cover_url END,
          image_urls_json = excluded.image_urls_json,
          local_photo_paths_json = excluded.local_photo_paths_json,
          status = excluded.status,
          missing_streak = excluded.missing_streak,
          last_seen_at = excluded.last_seen_at,
          deleted_detected_at = excluded.deleted_detected_at,
          estimated_deleted_at = excluded.estimated_deleted_at,
          estimated_delete_window = excluded.estimated_delete_window`
      )
      .run(
        note.noteId,
        note.userId,
        note.xsecToken,
        note.title,
        note.desc,
        note.noteType,
        note.publishedAt,
        note.updatedAt,
        note.lastEditedAtMs,
        note.lastEditedTimeText,
        note.editCount,
        note.firstRenderedTimeText,
        note.latestRenderedTimeText,
        note.verifiedPublishMs,
        note.verifiedTimeText,
        note.ipLocation,
        note.likedRaw,
        note.likedNum,
        note.collectedRaw,
        note.collectedNum,
        note.commentRaw,
        note.commentNum,
        note.coverUrl,
        JSON.stringify(note.imageUrls),
        JSON.stringify(note.localPhotoPaths),
        note.status,
        note.missingStreak,
        note.isBaseline ? 1 : 0,
        note.firstSeenAt,
        note.firstSeenDateKey,
        note.lastSeenAt,
        note.deletedDetectedAt,
        note.estimatedDeletedAt,
        note.estimatedDeleteWindow
      );
  }

  recordNoteMetricPoint(
    noteId: string,
    likedNum: number,
    collectedNum: number,
    commentNum: number,
    capturedAt = nowIso()
  ): void {
    this.db
      .prepare(
        `INSERT INTO note_metric_points (note_id, date_key, liked_num, collected_num, comment_num, captured_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(noteId, getLocalDateKey(capturedAt), likedNum, collectedNum, commentNum, capturedAt);
  }

  getNoteMetricDeltaForDate(
    noteId: string,
    dateKey: string
  ): { likedDelta: number; collectedDelta: number } {
    const first = this.db
      .prepare(
        'SELECT liked_num, collected_num FROM note_metric_points WHERE note_id = ? AND date_key <= ? ORDER BY CASE WHEN date_key < ? THEN 0 ELSE 1 END ASC, captured_at DESC, id DESC LIMIT 1'
      )
      .get(noteId, dateKey, dateKey) as { liked_num: number; collected_num: number } | undefined;
    const firstInDay = this.db
      .prepare(
        'SELECT liked_num, collected_num FROM note_metric_points WHERE note_id = ? AND date_key = ? ORDER BY captured_at ASC, id ASC LIMIT 1'
      )
      .get(noteId, dateKey) as { liked_num: number; collected_num: number } | undefined;
    const lastInDay = this.db
      .prepare(
        'SELECT liked_num, collected_num FROM note_metric_points WHERE note_id = ? AND date_key = ? ORDER BY captured_at DESC, id DESC LIMIT 1'
      )
      .get(noteId, dateKey) as { liked_num: number; collected_num: number } | undefined;

    const baseline = first || firstInDay;
    if (!baseline || !lastInDay) return { likedDelta: 0, collectedDelta: 0 };
    return {
      likedDelta: lastInDay.liked_num - baseline.liked_num,
      collectedDelta: lastInDay.collected_num - baseline.collected_num,
    };
  }

  insertNoteRevision(params: {
    noteId: string;
    oldTitle: string;
    newTitle: string;
    oldDesc: string;
    newDesc: string;
    oldImages: string[];
    newImages: string[];
    editedAtMs?: number | null;
    editedTimeText?: string;
    renderedTimeText?: string;
    estimatedEditWindow?: string | null;
    changedAt: string;
  }): NoteRevisionItem {
    const editedAtMs = params.editedAtMs ?? null;
    const editedTimeText = params.editedTimeText || '';
    const renderedTimeText = params.renderedTimeText || '';
    const estimatedEditWindow = params.estimatedEditWindow ?? null;
    const res = this.db
      .prepare(
        `INSERT INTO note_revisions (
          note_id, old_title, new_title, old_desc, new_desc, old_images_json, new_images_json,
          edited_at_ms, edited_time_text, rendered_time_text, estimated_edit_window, changed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        params.noteId,
        params.oldTitle,
        params.newTitle,
        params.oldDesc,
        params.newDesc,
        JSON.stringify(params.oldImages),
        JSON.stringify(params.newImages),
        editedAtMs,
        editedTimeText,
        renderedTimeText,
        estimatedEditWindow,
        params.changedAt
      );
    return {
      id: Number(res.lastInsertRowid),
      noteId: params.noteId,
      oldTitle: params.oldTitle,
      newTitle: params.newTitle,
      oldDesc: params.oldDesc,
      newDesc: params.newDesc,
      oldImages: params.oldImages,
      newImages: params.newImages,
      editedAtMs,
      editedTimeText,
      renderedTimeText,
      estimatedEditWindow,
      changedAt: params.changedAt,
    };
  }

  getNoteRevisions(noteId: string): NoteRevisionItem[] {
    const rows = this.db
      .prepare('SELECT * FROM note_revisions WHERE note_id = ? ORDER BY changed_at DESC, id DESC LIMIT 50')
      .all(noteId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: Number(r.id),
      noteId: String(r.note_id),
      oldTitle: String(r.old_title || ''),
      newTitle: String(r.new_title || ''),
      oldDesc: String(r.old_desc || ''),
      newDesc: String(r.new_desc || ''),
      oldImages: JSON.parse(String(r.old_images_json || '[]')),
      newImages: JSON.parse(String(r.new_images_json || '[]')),
      editedAtMs:
        r.edited_at_ms !== null && r.edited_at_ms !== undefined ? Number(r.edited_at_ms) : null,
      editedTimeText: String(r.edited_time_text || ''),
      renderedTimeText: String(r.rendered_time_text || ''),
      estimatedEditWindow: r.estimated_edit_window ? String(r.estimated_edit_window) : null,
      changedAt: String(r.changed_at),
    }));
  }

  updateLatestRevisionEditTime(
    noteId: string,
    editedAtMs: number,
    editedTimeText: string,
    renderedTimeText: string
  ): void {
    const latest = this.db
      .prepare('SELECT id FROM note_revisions WHERE note_id = ? ORDER BY changed_at DESC, id DESC LIMIT 1')
      .get(noteId) as { id: number } | undefined;
    if (!latest) return;
    this.db
      .prepare(
        `UPDATE note_revisions
         SET edited_at_ms = ?,
             edited_time_text = ?,
             rendered_time_text = CASE WHEN ? != '' THEN ? ELSE rendered_time_text END
         WHERE id = ?`
      )
      .run(editedAtMs, editedTimeText, renderedTimeText, renderedTimeText, Number(latest.id));
  }

  getEditedNoteIdsForDate(dateKey: string, userId?: string): string[] {
    const { startIso, endIso } = getLocalDayBoundsIso(dateKey);
    const rows = (userId
      ? this.db
          .prepare(
            `SELECT DISTINCT r.note_id
             FROM note_revisions r
             INNER JOIN notes n ON r.note_id = n.note_id
             WHERE r.changed_at >= ? AND r.changed_at <= ? AND n.user_id = ?`
          )
          .all(startIso, endIso, userId)
      : this.db
          .prepare(
            `SELECT DISTINCT note_id FROM note_revisions
             WHERE changed_at >= ? AND changed_at <= ?`
          )
          .all(startIso, endIso)) as Array<{ note_id: string }>;
    return rows.map((r) => String(r.note_id));
  }

  // ==================== Comments & User RedId Cache ====================
  upsertUserRedId(userId: string, redId: string, nickname = '', xsecToken = ''): string[] {
    const uid = (userId || '').trim();
    const rid = (redId || '').trim();
    if (!uid || !rid) return [];

    this.db
      .prepare(
        `INSERT INTO user_red_id_cache (user_id, red_id, nickname, xsec_token, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           red_id = CASE WHEN excluded.red_id != 'UNKNOWN' THEN excluded.red_id ELSE user_red_id_cache.red_id END,
           nickname = CASE WHEN excluded.nickname != '' THEN excluded.nickname ELSE user_red_id_cache.nickname END,
           xsec_token = CASE WHEN excluded.xsec_token != '' THEN excluded.xsec_token ELSE user_red_id_cache.xsec_token END,
           updated_at = excluded.updated_at`
      )
      .run(uid, rid, nickname, xsecToken, nowIso());

    if (rid === 'UNKNOWN') return [];

    // 找出将被补齐小红书号的所属笔记 ID，便于同步刷新本地 JSON 备份文件
    const affectedNotes = (
      this.db
        .prepare(
          `SELECT DISTINCT note_id FROM comments
           WHERE (user_id = ? AND (user_red_id = '' OR user_red_id IS NULL))
              OR (target_user_id = ? AND (target_red_id = '' OR target_red_id IS NULL))`
        )
        .all(uid, uid) as Array<{ note_id: string }>
    ).map((r) => String(r.note_id));

    this.db
      .prepare(`UPDATE comments SET user_red_id = ? WHERE user_id = ?`)
      .run(rid, uid);
    this.db
      .prepare(`UPDATE comments SET target_red_id = ? WHERE target_user_id = ?`)
      .run(rid, uid);

    return affectedNotes;
  }

  getCachedRedId(userId: string): string {
    if (!userId) return '';
    const row = this.db
      .prepare('SELECT red_id FROM user_red_id_cache WHERE user_id = ?')
      .get(userId) as { red_id: string } | undefined;
    if (!row || row.red_id === 'UNKNOWN') return '';
    return String(row.red_id);
  }

  /**
   * 导出本地库全部已知用户的 userId -> redId 映射（包含已标记为 UNKNOWN 的用户），
   * 供采集器启动前全量校验，确保已有记录绝不重复访问对方主页
   */
  getAllCachedUserRedIds(): Record<string, string> {
    const map: Record<string, string> = {};
    const cacheRows = this.db
      .prepare("SELECT user_id, red_id FROM user_red_id_cache WHERE user_id != '' AND red_id != ''")
      .all() as Array<{ user_id: string; red_id: string }>;
    for (const r of cacheRows) {
      map[String(r.user_id)] = String(r.red_id);
    }
    const commentRows = this.db
      .prepare(
        "SELECT DISTINCT user_id, user_red_id FROM comments WHERE user_id != '' AND user_red_id != ''"
      )
      .all() as Array<{ user_id: string; user_red_id: string }>;
    for (const r of commentRows) {
      const uid = String(r.user_id);
      if (!map[uid] || map[uid] === 'UNKNOWN') {
        map[uid] = String(r.user_red_id);
      }
    }
    return map;
  }

  private mapCommentRow(r: Record<string, unknown>): StoredCommentRow {
    return {
      commentId: String(r.comment_id),
      noteId: String(r.note_id),
      parentId: r.parent_id ? String(r.parent_id) : null,
      userId: String(r.user_id || ''),
      userRedId: String(r.user_red_id || ''),
      userXsecToken: String(r.user_xsec_token || ''),
      nickname: String(r.nickname || ''),
      userAvatar: String(r.user_avatar || ''),
      targetUserId: String(r.target_user_id || ''),
      targetRedId: String(r.target_red_id || ''),
      targetNickname: String(r.target_nickname || ''),
      content: String(r.content || ''),
      pictureUrls: JSON.parse(String(r.picture_urls_json || '[]')),
      localPhotoPaths: JSON.parse(String(r.local_photo_paths_json || '[]')),
      createdAt: r.created_at !== null && r.created_at !== undefined ? Number(r.created_at) : null,
      firstRenderedTimeText: String(r.first_rendered_time_text || ''),
      latestRenderedTimeText: String(r.latest_rendered_time_text || ''),
      verifiedCreatedMs:
        r.verified_created_ms !== null && r.verified_created_ms !== undefined
          ? Number(r.verified_created_ms)
          : null,
      verifiedTimeText: String(r.verified_time_text || ''),
      ipLocation: String(r.ip_location || ''),
      likeCountRaw: String(r.like_count_raw || '0'),
      status: String(r.status || 'ACTIVE') as StoredCommentRow['status'],
      isBaseline: Number(r.is_baseline || 0) === 1,
      firstSeenAt: String(r.first_seen_at),
      firstSeenDateKey: String(r.first_seen_date_key),
      lastSeenAt: String(r.last_seen_at),
      deletedDetectedAt: r.deleted_detected_at ? String(r.deleted_detected_at) : null,
      estimatedDeleteWindow: r.estimated_delete_window ? String(r.estimated_delete_window) : null,
    };
  }

  getCommentsByNote(noteId: string): StoredCommentRow[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM comments WHERE note_id = ? ORDER BY COALESCE(verified_created_ms, created_at, 0) ASC, first_seen_at ASC'
      )
      .all(noteId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapCommentRow(r));
  }

  getComment(commentId: string): StoredCommentRow | null {
    const row = this.db
      .prepare('SELECT * FROM comments WHERE comment_id = ?')
      .get(commentId) as Record<string, unknown> | undefined;
    return row ? this.mapCommentRow(row) : null;
  }

  getCommentsByFirstSeenDate(
    dateKey: string,
    includeBaseline = false,
    userId?: string
  ): StoredCommentRow[] {
    const conds = ['c.first_seen_date_key = ?'];
    const params: Array<string | number> = [dateKey];
    if (!includeBaseline) conds.push('c.is_baseline = 0');
    const join = userId ? 'INNER JOIN notes n ON c.note_id = n.note_id' : '';
    if (userId) {
      conds.push('n.user_id = ?');
      params.push(userId);
    }
    const rows = this.db
      .prepare(
        `SELECT c.* FROM comments c ${join} WHERE ${conds.join(' AND ')} ORDER BY c.first_seen_at ASC`
      )
      .all(...params) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapCommentRow(r));
  }

  upsertComment(c: StoredCommentRow): void {
    this.db
      .prepare(
        `INSERT INTO comments (
          comment_id, note_id, parent_id,
          user_id, user_red_id, user_xsec_token, nickname, user_avatar,
          target_user_id, target_red_id, target_nickname,
          content, picture_urls_json, local_photo_paths_json,
          created_at, first_rendered_time_text, latest_rendered_time_text,
          verified_created_ms, verified_time_text, ip_location, like_count_raw,
          status, is_baseline, first_seen_at, first_seen_date_key, last_seen_at,
          deleted_detected_at, estimated_delete_window
        ) VALUES (
          ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?,
          ?, ?, ?,
          ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?
        )
        ON CONFLICT(comment_id) DO UPDATE SET
          user_id = CASE WHEN excluded.user_id != '' THEN excluded.user_id ELSE comments.user_id END,
          user_red_id = CASE WHEN excluded.user_red_id != '' THEN excluded.user_red_id ELSE comments.user_red_id END,
          user_xsec_token = CASE WHEN excluded.user_xsec_token != '' THEN excluded.user_xsec_token ELSE comments.user_xsec_token END,
          nickname = CASE WHEN excluded.nickname != '' THEN excluded.nickname ELSE comments.nickname END,
          target_user_id = CASE WHEN excluded.target_user_id != '' THEN excluded.target_user_id ELSE comments.target_user_id END,
          target_red_id = CASE WHEN excluded.target_red_id != '' THEN excluded.target_red_id ELSE comments.target_red_id END,
          content = CASE WHEN excluded.content != '' THEN excluded.content ELSE comments.content END,
          picture_urls_json = excluded.picture_urls_json,
          local_photo_paths_json = excluded.local_photo_paths_json,
          created_at = COALESCE(excluded.created_at, comments.created_at),
          latest_rendered_time_text = CASE WHEN excluded.latest_rendered_time_text != '' THEN excluded.latest_rendered_time_text ELSE comments.latest_rendered_time_text END,
          verified_created_ms = COALESCE(excluded.verified_created_ms, comments.verified_created_ms),
          verified_time_text = CASE WHEN excluded.verified_time_text != '' THEN excluded.verified_time_text ELSE comments.verified_time_text END,
          ip_location = CASE WHEN excluded.ip_location != '' THEN excluded.ip_location ELSE comments.ip_location END,
          like_count_raw = excluded.like_count_raw,
          status = excluded.status,
          last_seen_at = excluded.last_seen_at,
          deleted_detected_at = excluded.deleted_detected_at,
          estimated_delete_window = excluded.estimated_delete_window`
      )
      .run(
        c.commentId,
        c.noteId,
        c.parentId,
        c.userId,
        c.userRedId,
        c.userXsecToken,
        c.nickname,
        c.userAvatar,
        c.targetUserId,
        c.targetRedId,
        c.targetNickname,
        c.content,
        JSON.stringify(c.pictureUrls),
        JSON.stringify(c.localPhotoPaths),
        c.createdAt,
        c.firstRenderedTimeText,
        c.latestRenderedTimeText,
        c.verifiedCreatedMs,
        c.verifiedTimeText,
        c.ipLocation,
        c.likeCountRaw,
        c.status,
        c.isBaseline ? 1 : 0,
        c.firstSeenAt,
        c.firstSeenDateKey,
        c.lastSeenAt,
        c.deletedDetectedAt,
        c.estimatedDeleteWindow
      );
  }

  // ==================== Events ====================
  insertEvent(ev: MonitorEvent): MonitorEvent {
    const dateKey = getLocalDateKey(ev.createdAt);
    const userId = ev.userId || '';
    const res = this.db
      .prepare(
        `INSERT INTO events (
          user_id, event_type, title, body, note_id, comment_id,
          level, should_push, triggers_burst, is_activity,
          before_json, after_json, date_key, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        userId,
        ev.eventType,
        ev.title,
        ev.body,
        ev.noteId || null,
        ev.commentId || null,
        ev.level,
        ev.shouldPush ? 1 : 0,
        ev.triggersBurst ? 1 : 0,
        ev.isActivity ? 1 : 0,
        ev.beforeSnapshot ? JSON.stringify(ev.beforeSnapshot) : null,
        ev.afterSnapshot ? JSON.stringify(ev.afterSnapshot) : null,
        dateKey,
        ev.createdAt
      );
    return { ...ev, userId, id: Number(res.lastInsertRowid) };
  }

  updateEventPushStatus(eventId: number, pushed: boolean, pushError?: string): void {
    this.db
      .prepare('UPDATE events SET pushed = ?, push_error = ? WHERE id = ?')
      .run(pushed ? 1 : 0, pushError || null, eventId);
  }

  getRecentEvents(
    limit = 80,
    dateKey?: string,
    userId?: string,
    options?: { excludeSystem?: boolean }
  ): MonitorEvent[] {
    const conds: string[] = [];
    const params: Array<string | number> = [];
    if (userId) {
      conds.push('user_id = ?');
      params.push(userId);
    }
    if (dateKey) {
      conds.push('date_key = ?');
      params.push(dateKey);
    }
    if (options?.excludeSystem && SYSTEM_EVENT_TYPES.length > 0) {
      const placeholders = SYSTEM_EVENT_TYPES.map(() => '?').join(', ');
      conds.push(`event_type NOT IN (${placeholders})`);
      params.push(...SYSTEM_EVENT_TYPES);
    }
    const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
    params.push(limit);
    const rows = this.db
      .prepare(`SELECT * FROM events ${where} ORDER BY created_at DESC, id DESC LIMIT ?`)
      .all(...params) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: Number(r.id),
      userId: String(r.user_id || ''),
      eventType: String(r.event_type) as MonitorEvent['eventType'],
      title: String(r.title),
      body: String(r.body),
      noteId: r.note_id ? String(r.note_id) : undefined,
      commentId: r.comment_id ? String(r.comment_id) : undefined,
      level: String(r.level) as MonitorEvent['level'],
      shouldPush: Number(r.should_push) === 1,
      triggersBurst: Number(r.triggers_burst) === 1,
      isActivity: Number(r.is_activity) === 1,
      beforeSnapshot: r.before_json ? JSON.parse(String(r.before_json)) : undefined,
      afterSnapshot: r.after_json ? JSON.parse(String(r.after_json)) : undefined,
      pushed: Number(r.pushed) === 1,
      pushError: r.push_error ? String(r.push_error) : undefined,
      createdAt: String(r.created_at),
    }));
  }

  getEventsForDate(dateKey: string, userId?: string): MonitorEvent[] {
    const { startIso, endIso } = getLocalDayBoundsIso(dateKey);
    const rows = (userId
      ? this.db
          .prepare(
            'SELECT * FROM events WHERE user_id = ? AND (date_key = ? OR (created_at >= ? AND created_at <= ?)) ORDER BY created_at ASC, id ASC'
          )
          .all(userId, dateKey, startIso, endIso)
      : this.db
          .prepare(
            'SELECT * FROM events WHERE date_key = ? OR (created_at >= ? AND created_at <= ?) ORDER BY created_at ASC, id ASC'
          )
          .all(dateKey, startIso, endIso)) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: Number(r.id),
      userId: String(r.user_id || ''),
      eventType: String(r.event_type) as MonitorEvent['eventType'],
      title: String(r.title),
      body: String(r.body),
      noteId: r.note_id ? String(r.note_id) : undefined,
      commentId: r.comment_id ? String(r.comment_id) : undefined,
      level: String(r.level) as MonitorEvent['level'],
      shouldPush: Number(r.should_push) === 1,
      triggersBurst: Number(r.triggers_burst) === 1,
      isActivity: Number(r.is_activity) === 1,
      beforeSnapshot: r.before_json ? JSON.parse(String(r.before_json)) : undefined,
      afterSnapshot: r.after_json ? JSON.parse(String(r.after_json)) : undefined,
      createdAt: String(r.created_at),
    }));
  }

  // ==================== Comparison Records ====================
  insertComparisonRecord(rec: ComparisonRecord): ComparisonRecord {
    const userId = rec.userId || '';
    const res = this.db
      .prepare(
        `INSERT INTO comparison_records (
          user_id, date_key, compare_type, note_id, comment_id, note_title, author_nickname,
          local_saved_content, new_content_if_edited, local_photo_paths_json,
          note_publish_time, comment_publish_time, first_captured_time,
          last_seen_alive_time, detected_change_time, estimated_action_time_text,
          survival_minutes, summary_text, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        userId,
        rec.dateKey,
        rec.compareType,
        rec.noteId,
        rec.commentId,
        rec.noteTitle,
        rec.authorNickname,
        rec.localSavedContent,
        rec.newContentIfEdited,
        JSON.stringify(rec.localPhotoPaths || []),
        rec.notePublishTime,
        rec.commentPublishTime,
        rec.firstCapturedTime,
        rec.lastSeenAliveTime,
        rec.detectedChangeTime,
        rec.estimatedActionTimeText,
        rec.survivalMinutes,
        rec.summaryText,
        rec.detectedChangeTime || nowIso()
      );
    return { ...rec, userId, id: Number(res.lastInsertRowid) };
  }

  getComparisonRecords(opts?: {
    userId?: string;
    dateKey?: string;
    compareType?: string;
    limit?: number;
  }): ComparisonRecord[] {
    const conds: string[] = [];
    const params: Array<string | number> = [];
    if (opts?.userId) {
      conds.push('user_id = ?');
      params.push(opts.userId);
    }
    if (opts?.dateKey) {
      conds.push('date_key = ?');
      params.push(opts.dateKey);
    }
    if (opts?.compareType) {
      conds.push('compare_type = ?');
      params.push(opts.compareType);
    }
    const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
    const limit = opts?.limit || 100;
    params.push(limit);

    const rows = this.db
      .prepare(`SELECT * FROM comparison_records ${where} ORDER BY detected_change_time DESC, id DESC LIMIT ?`)
      .all(...params) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: Number(r.id),
      userId: String(r.user_id || ''),
      dateKey: String(r.date_key),
      compareType: String(r.compare_type) as ComparisonRecord['compareType'],
      noteId: String(r.note_id),
      commentId: r.comment_id ? String(r.comment_id) : null,
      noteTitle: String(r.note_title),
      authorNickname: String(r.author_nickname),
      localSavedContent: String(r.local_saved_content),
      newContentIfEdited: r.new_content_if_edited ? String(r.new_content_if_edited) : null,
      localPhotoPaths: JSON.parse(String(r.local_photo_paths_json || '[]')),
      notePublishTime: String(r.note_publish_time),
      commentPublishTime: r.comment_publish_time ? String(r.comment_publish_time) : null,
      firstCapturedTime: String(r.first_captured_time),
      lastSeenAliveTime: r.last_seen_alive_time ? String(r.last_seen_alive_time) : null,
      detectedChangeTime: String(r.detected_change_time),
      estimatedActionTimeText: String(r.estimated_action_time_text),
      survivalMinutes:
        r.survival_minutes !== null && r.survival_minutes !== undefined
          ? Number(r.survival_minutes)
          : null,
      summaryText: String(r.summary_text),
    }));
  }

  // ==================== Time Reconciliations ====================
  upsertTimeReconciliation(item: TimeReconciliationItem): void {
    const userId = item.userId || '';
    this.db
      .prepare(
        `INSERT INTO time_reconciliations (
          user_id, target_date_key, item_type, target_id, note_id, title_or_excerpt, author_nickname,
          local_recorded_at, same_day_platform_time_text, same_day_estimated_ms,
          next_day_verified_time_text, verified_platform_ms,
          capture_delay_minutes, estimate_error_minutes, diff_minutes,
          status, anomaly_reason, review_note, checked_at, reviewed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(target_date_key, item_type, target_id) DO UPDATE SET
          user_id = CASE WHEN excluded.user_id != '' THEN excluded.user_id ELSE time_reconciliations.user_id END,
          title_or_excerpt = excluded.title_or_excerpt,
          next_day_verified_time_text = excluded.next_day_verified_time_text,
          verified_platform_ms = excluded.verified_platform_ms,
          capture_delay_minutes = excluded.capture_delay_minutes,
          estimate_error_minutes = excluded.estimate_error_minutes,
          diff_minutes = excluded.diff_minutes,
          status = CASE WHEN time_reconciliations.status = 'REVIEWED_OK' THEN 'REVIEWED_OK' ELSE excluded.status END,
          anomaly_reason = excluded.anomaly_reason,
          checked_at = excluded.checked_at`
      )
      .run(
        userId,
        item.targetDateKey,
        item.itemType,
        item.targetId,
        item.noteId,
        item.titleOrExcerpt,
        item.authorNickname,
        item.localRecordedAt,
        item.sameDayPlatformTimeText,
        item.sameDayEstimatedMs,
        item.nextDayVerifiedTimeText,
        item.verifiedPlatformMs,
        item.captureDelayMinutes,
        item.estimateErrorMinutes,
        item.diffMinutes,
        item.status,
        item.anomalyReason,
        item.reviewNote,
        item.checkedAt,
        item.reviewedAt
      );
  }

  getTimeReconciliations(dateKey?: string, userId?: string): TimeReconciliationItem[] {
    const conds: string[] = [];
    const params: Array<string | number> = [];
    if (userId) {
      conds.push('user_id = ?');
      params.push(userId);
    }
    if (dateKey) {
      conds.push('target_date_key = ?');
      params.push(dateKey);
    }
    const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
    const orderAndLimit = dateKey ? 'ORDER BY local_recorded_at ASC' : 'ORDER BY id DESC LIMIT 120';
    const rows = this.db
      .prepare(`SELECT * FROM time_reconciliations ${where} ${orderAndLimit}`)
      .all(...params) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: Number(r.id),
      userId: String(r.user_id || ''),
      targetDateKey: String(r.target_date_key),
      itemType: String(r.item_type) as 'NOTE' | 'COMMENT',
      targetId: String(r.target_id),
      noteId: String(r.note_id),
      titleOrExcerpt: String(r.title_or_excerpt),
      authorNickname: String(r.author_nickname),
      localRecordedAt: String(r.local_recorded_at),
      sameDayPlatformTimeText: String(r.same_day_platform_time_text),
      sameDayEstimatedMs:
        r.same_day_estimated_ms !== null && r.same_day_estimated_ms !== undefined
          ? Number(r.same_day_estimated_ms)
          : null,
      nextDayVerifiedTimeText: String(r.next_day_verified_time_text),
      verifiedPlatformMs:
        r.verified_platform_ms !== null && r.verified_platform_ms !== undefined
          ? Number(r.verified_platform_ms)
          : null,
      captureDelayMinutes:
        r.capture_delay_minutes !== null && r.capture_delay_minutes !== undefined
          ? Number(r.capture_delay_minutes)
          : null,
      estimateErrorMinutes:
        r.estimate_error_minutes !== null && r.estimate_error_minutes !== undefined
          ? Number(r.estimate_error_minutes)
          : null,
      diffMinutes:
        r.diff_minutes !== null && r.diff_minutes !== undefined ? Number(r.diff_minutes) : null,
      status: String(r.status) as ReconciliationStatus,
      anomalyReason: String(r.anomaly_reason || ''),
      reviewNote: String(r.review_note || ''),
      checkedAt: String(r.checked_at),
      reviewedAt: r.reviewed_at ? String(r.reviewed_at) : null,
    }));
  }

  // ==================== Daily Reports & Patrol Runs ====================
  saveDailyReport(report: DailyAnalyticsReport): void {
    const userId = report.account?.userId || '';
    this.db
      .prepare(
        `INSERT INTO daily_reports (user_id, date_key, generated_at, is_next_day_verified, markdown_path, report_json)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, date_key) DO UPDATE SET
           generated_at = excluded.generated_at,
           is_next_day_verified = excluded.is_next_day_verified,
           markdown_path = excluded.markdown_path,
           report_json = excluded.report_json`
      )
      .run(
        userId,
        report.dateKey,
        report.generatedAt,
        report.isNextDayVerified ? 1 : 0,
        report.markdownReportPath,
        JSON.stringify(report)
      );
  }

  getDailyReport(dateKey: string, userId?: string): DailyAnalyticsReport | null {
    const row = (userId
      ? this.db
          .prepare('SELECT report_json FROM daily_reports WHERE user_id = ? AND date_key = ?')
          .get(userId, dateKey)
      : this.db
          .prepare(
            'SELECT report_json FROM daily_reports WHERE date_key = ? ORDER BY generated_at DESC LIMIT 1'
          )
          .get(dateKey)) as { report_json: string } | undefined;
    return row ? (JSON.parse(row.report_json) as DailyAnalyticsReport) : null;
  }

  listDailyReportsInRange(
    startDateKey: string,
    endDateKey: string,
    userId?: string
  ): DailyAnalyticsReport[] {
    const rows = (userId
      ? this.db
          .prepare(
            'SELECT report_json FROM daily_reports WHERE user_id = ? AND date_key >= ? AND date_key <= ? ORDER BY date_key ASC'
          )
          .all(userId, startDateKey, endDateKey)
      : this.db
          .prepare(
            'SELECT report_json FROM daily_reports WHERE date_key >= ? AND date_key <= ? ORDER BY date_key ASC'
          )
          .all(startDateKey, endDateKey)) as Array<{ report_json: string }>;
    const out: DailyAnalyticsReport[] = [];
    for (const r of rows) {
      try {
        out.push(JSON.parse(r.report_json) as DailyAnalyticsReport);
      } catch {
        // ignore corrupted row
      }
    }
    return out;
  }

  getDateActivitySummaryInRange(
    startDateKey: string,
    endDateKey: string,
    userId?: string
  ): Map<
    string,
    {
      patrolRuns: number;
      snapshotsCount: number;
      activityEvents: number;
      comparisonCount: number;
      ipChanges: number;
      profileFieldChanges: number;
    }
  > {
    const map = new Map<
      string,
      {
        patrolRuns: number;
        snapshotsCount: number;
        activityEvents: number;
        comparisonCount: number;
        ipChanges: number;
        profileFieldChanges: number;
      }
    >();
    const ensure = (dk: string) => {
      let cur = map.get(dk);
      if (!cur) {
        cur = {
          patrolRuns: 0,
          snapshotsCount: 0,
          activityEvents: 0,
          comparisonCount: 0,
          ipChanges: 0,
          profileFieldChanges: 0,
        };
        map.set(dk, cur);
      }
      return cur;
    };

    const runGroup = (sqlWithUid: string, sqlAll: string) =>
      (userId
        ? this.db.prepare(sqlWithUid).all(userId, startDateKey, endDateKey)
        : this.db.prepare(sqlAll).all(startDateKey, endDateKey)) as Array<{
        date_key: string;
        cnt: number;
      }>;

    for (const r of runGroup(
      "SELECT date_key, COUNT(*) AS cnt FROM patrol_runs WHERE user_id = ? AND date_key >= ? AND date_key <= ? AND status = 'OK' GROUP BY date_key",
      "SELECT date_key, COUNT(*) AS cnt FROM patrol_runs WHERE date_key >= ? AND date_key <= ? AND status = 'OK' GROUP BY date_key"
    )) {
      ensure(String(r.date_key)).patrolRuns = Number(r.cnt || 0);
    }

    for (const r of runGroup(
      'SELECT date_key, COUNT(*) AS cnt FROM profile_snapshots WHERE user_id = ? AND date_key >= ? AND date_key <= ? GROUP BY date_key',
      'SELECT date_key, COUNT(*) AS cnt FROM profile_snapshots WHERE date_key >= ? AND date_key <= ? GROUP BY date_key'
    )) {
      ensure(String(r.date_key)).snapshotsCount = Number(r.cnt || 0);
    }

    for (const r of runGroup(
      "SELECT date_key, COUNT(*) AS cnt FROM events WHERE user_id = ? AND date_key >= ? AND date_key <= ? AND (is_activity = 1 OR event_type IN ('FOLLOWS_CHANGED', 'FANS_CHANGED', 'INTERACTION_CHANGED', 'NOTE_LIKE_CHANGED')) GROUP BY date_key",
      "SELECT date_key, COUNT(*) AS cnt FROM events WHERE date_key >= ? AND date_key <= ? AND (is_activity = 1 OR event_type IN ('FOLLOWS_CHANGED', 'FANS_CHANGED', 'INTERACTION_CHANGED', 'NOTE_LIKE_CHANGED')) GROUP BY date_key"
    )) {
      ensure(String(r.date_key)).activityEvents = Number(r.cnt || 0);
    }

    for (const r of runGroup(
      'SELECT date_key, COUNT(*) AS cnt FROM comparison_records WHERE user_id = ? AND date_key >= ? AND date_key <= ? GROUP BY date_key',
      'SELECT date_key, COUNT(*) AS cnt FROM comparison_records WHERE date_key >= ? AND date_key <= ? GROUP BY date_key'
    )) {
      ensure(String(r.date_key)).comparisonCount = Number(r.cnt || 0);
    }

    for (const r of runGroup(
      'SELECT date_key, COUNT(*) AS cnt FROM ip_history WHERE user_id = ? AND date_key >= ? AND date_key <= ? AND previous_ip IS NOT NULL GROUP BY date_key',
      'SELECT date_key, COUNT(*) AS cnt FROM ip_history WHERE date_key >= ? AND date_key <= ? AND previous_ip IS NOT NULL GROUP BY date_key'
    )) {
      ensure(String(r.date_key)).ipChanges = Number(r.cnt || 0);
    }

    for (const r of runGroup(
      'SELECT date_key, COUNT(*) AS cnt FROM profile_field_history WHERE user_id = ? AND date_key >= ? AND date_key <= ? AND old_value IS NOT NULL GROUP BY date_key',
      'SELECT date_key, COUNT(*) AS cnt FROM profile_field_history WHERE date_key >= ? AND date_key <= ? AND old_value IS NOT NULL GROUP BY date_key'
    )) {
      ensure(String(r.date_key)).profileFieldChanges = Number(r.cnt || 0);
    }

    return map;
  }

  getEventsInDateRange(
    startDateKey: string,
    endDateKey: string,
    userId?: string
  ): MonitorEvent[] {
    const rows = (userId
      ? this.db
          .prepare(
            'SELECT * FROM events WHERE user_id = ? AND date_key >= ? AND date_key <= ? ORDER BY created_at ASC, id ASC'
          )
          .all(userId, startDateKey, endDateKey)
      : this.db
          .prepare(
            'SELECT * FROM events WHERE date_key >= ? AND date_key <= ? ORDER BY created_at ASC, id ASC'
          )
          .all(startDateKey, endDateKey)) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: Number(r.id),
      userId: String(r.user_id || ''),
      eventType: String(r.event_type) as MonitorEvent['eventType'],
      title: String(r.title),
      body: String(r.body),
      noteId: r.note_id ? String(r.note_id) : undefined,
      commentId: r.comment_id ? String(r.comment_id) : undefined,
      level: String(r.level) as MonitorEvent['level'],
      shouldPush: Number(r.should_push) === 1,
      triggersBurst: Number(r.triggers_burst) === 1,
      isActivity: Number(r.is_activity) === 1,
      createdAt: String(r.created_at),
    }));
  }

  getProfileBoundsInRange(
    userId: string,
    startDateKey: string,
    endDateKey: string
  ): {
    first: (ProfileSnapshot & { capturedAt: string }) | null;
    last: (ProfileSnapshot & { capturedAt: string }) | null;
  } {
    const first = this.db
      .prepare(
        'SELECT * FROM profile_snapshots WHERE user_id = ? AND date_key >= ? AND date_key <= ? ORDER BY captured_at ASC, id ASC LIMIT 1'
      )
      .get(userId, startDateKey, endDateKey) as Record<string, unknown> | undefined;
    const last = this.db
      .prepare(
        'SELECT * FROM profile_snapshots WHERE user_id = ? AND date_key >= ? AND date_key <= ? ORDER BY captured_at DESC, id DESC LIMIT 1'
      )
      .get(userId, startDateKey, endDateKey) as Record<string, unknown> | undefined;
    const mapRow = (row: Record<string, unknown> | undefined) =>
      row
        ? {
            userId: String(row.user_id),
            redId: String(row.red_id),
            nickname: String(row.nickname),
            gender: String(row.gender || ''),
            avatar: String(row.avatar),
            desc: normalizeProfileBio(row.desc),
            ipLocation: String(row.ip_location),
            followsRaw: String(row.follows_raw),
            followsNum: Number(row.follows_num),
            fansRaw: String(row.fans_raw),
            fansNum: Number(row.fans_num),
            interactionRaw: String(row.interaction_raw),
            interactionNum: Number(row.interaction_num),
            capturedAt: String(row.captured_at),
          }
        : null;
    return { first: mapRow(first), last: mapRow(last) };
  }

  /**
   * 统计指定被监控账号在时间范围内的互动常客榜：
   * - 按 userId / redId 精确排除被监控人本人评论（不按昵称排除，避免误杀同名网友）；
   * - 按评论真实发布时间（verified_created_ms -> created_at -> first_seen_at）取最近一次互动及对应 noteId/commentId，支持点击直达留言。
   */
  getTopCommentersForUser(
    userId: string,
    startDateKey?: string,
    endDateKey?: string,
    limit = 12
  ): Array<{
    userId: string;
    nickname: string;
    userRedId: string;
    ipLocation: string;
    commentCount: number;
    activeCount: number;
    deletedCount: number;
    lastCommentAt: string;
    lastNoteId: string;
    lastCommentId: string;
  }> {
    const safeLimit = Math.max(1, Math.min(50, limit));
    const hasRange = Boolean(startDateKey && endDateKey);
    const ownerRedId = String(this.getLatestProfile(userId)?.redId || '').trim();
    const sql = hasRange
      ? `SELECT
           c.comment_id,
           c.note_id,
           c.user_id,
           c.user_red_id,
           c.nickname,
           c.ip_location,
           c.status,
           c.verified_created_ms,
           c.created_at,
           c.first_seen_at
         FROM comments c
         INNER JOIN notes n ON n.note_id = c.note_id
         WHERE n.user_id = ?
           AND c.first_seen_date_key >= ?
           AND c.first_seen_date_key <= ?`
      : `SELECT
           c.comment_id,
           c.note_id,
           c.user_id,
           c.user_red_id,
           c.nickname,
           c.ip_location,
           c.status,
           c.verified_created_ms,
           c.created_at,
           c.first_seen_at
         FROM comments c
         INNER JOIN notes n ON n.note_id = c.note_id
         WHERE n.user_id = ?`;

    const rows = (hasRange
      ? this.db.prepare(sql).all(userId, startDateKey!, endDateKey!)
      : this.db.prepare(sql).all(userId)) as Array<Record<string, unknown>>;

    interface Bucket {
      userId: string;
      nickname: string;
      userRedId: string;
      ipLocation: string;
      commentCount: number;
      activeCount: number;
      deletedCount: number;
      lastCommentMs: number;
      lastSeenIso: string;
      lastCommentAt: string;
      lastNoteId: string;
      lastCommentId: string;
    }

    const buckets = new Map<string, Bucket>();
    for (const r of rows) {
      const rowUserId = String(r.user_id || '').trim();
      const rowRedId = String(r.user_red_id || '').trim();
      const rowNick = String(r.nickname || '').trim() || '匿名用户';

      // 精确排除被监控账号本人的评论或回复
      if (rowUserId && rowUserId === userId) continue;
      if (ownerRedId && rowRedId && rowRedId === ownerRedId) continue;

      const groupKey = rowUserId || rowRedId || rowNick;
      const verifiedMs = Number(r.verified_created_ms || 0);
      const createdMs = Number(r.created_at || 0);
      const firstSeenIso = String(r.first_seen_at || '');
      const firstSeenMs = Date.parse(firstSeenIso) || 0;
      const effectiveMs =
        verifiedMs > 0 ? verifiedMs : createdMs > 0 ? createdMs : firstSeenMs;
      const effectiveIso = effectiveMs > 0 ? new Date(effectiveMs).toISOString() : firstSeenIso;
      const isDeleted = String(r.status || '') === 'DELETED';
      const rowIp = String(r.ip_location || '').trim();
      const rowNoteId = String(r.note_id || '').trim();
      const rowCommentId = String(r.comment_id || '').trim();

      let b = buckets.get(groupKey);
      if (!b) {
        b = {
          userId: rowUserId,
          nickname: rowNick,
          userRedId: rowRedId,
          ipLocation: rowIp,
          commentCount: 0,
          activeCount: 0,
          deletedCount: 0,
          lastCommentMs: -1,
          lastSeenIso: '',
          lastCommentAt: effectiveIso,
          lastNoteId: rowNoteId,
          lastCommentId: rowCommentId,
        };
        buckets.set(groupKey, b);
      }

      b.commentCount++;
      if (isDeleted) b.deletedCount++;
      else b.activeCount++;

      if (!b.userId && rowUserId) b.userId = rowUserId;
      if (!b.userRedId && rowRedId) b.userRedId = rowRedId;
      if (!b.ipLocation && rowIp) b.ipLocation = rowIp;

      const isNewer =
        effectiveMs > b.lastCommentMs ||
        (effectiveMs === b.lastCommentMs && firstSeenIso > b.lastSeenIso);
      if (isNewer) {
        b.lastCommentMs = effectiveMs;
        b.lastSeenIso = firstSeenIso;
        b.lastCommentAt = effectiveIso;
        b.lastNoteId = rowNoteId;
        b.lastCommentId = rowCommentId;
        if (rowNick && rowNick !== '匿名用户') b.nickname = rowNick;
        if (rowRedId) b.userRedId = rowRedId;
        if (rowIp) b.ipLocation = rowIp;
      }
    }

    return Array.from(buckets.values())
      .sort((a, b) => {
        if (b.commentCount !== a.commentCount) return b.commentCount - a.commentCount;
        return b.lastCommentMs - a.lastCommentMs;
      })
      .slice(0, safeLimit)
      .map((b) => ({
        userId: b.userId,
        nickname: b.nickname,
        userRedId: b.userRedId,
        ipLocation: b.ipLocation,
        commentCount: b.commentCount,
        activeCount: b.activeCount,
        deletedCount: b.deletedCount,
        lastCommentAt: b.lastCommentAt,
        lastNoteId: b.lastNoteId,
        lastCommentId: b.lastCommentId,
      }));
  }

  getIpFootprintForUser(
    userId: string,
    startDateKey?: string,
    endDateKey?: string
  ): Array<{ ipLocation: string; count: number; lastSeenAt: string }> {
    const hasRange = Boolean(startDateKey && endDateKey);
    const rows = (hasRange
      ? this.db
          .prepare(
            `SELECT ip_location, COUNT(*) AS cnt, MAX(captured_at) AS last_seen
             FROM ip_history
             WHERE user_id = ? AND date_key >= ? AND date_key <= ? AND ip_location != ''
             GROUP BY ip_location
             ORDER BY cnt DESC, last_seen DESC`
          )
          .all(userId, startDateKey!, endDateKey!)
      : this.db
          .prepare(
            `SELECT ip_location, COUNT(*) AS cnt, MAX(captured_at) AS last_seen
             FROM ip_history
             WHERE user_id = ? AND ip_location != ''
             GROUP BY ip_location
             ORDER BY cnt DESC, last_seen DESC`
          )
          .all(userId)) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      ipLocation: String(r.ip_location || ''),
      count: Number(r.cnt || 0),
      lastSeenAt: String(r.last_seen || ''),
    }));
  }

  getCommentCountsByNoteInRange(
    userId: string,
    startDateKey?: string,
    endDateKey?: string
  ): Map<string, number> {
    const hasRange = Boolean(startDateKey && endDateKey);
    const rows = (hasRange
      ? this.db
          .prepare(
            `SELECT c.note_id, COUNT(*) AS cnt
             FROM comments c
             INNER JOIN notes n ON n.note_id = c.note_id
             WHERE n.user_id = ? AND c.first_seen_date_key >= ? AND c.first_seen_date_key <= ?
             GROUP BY c.note_id`
          )
          .all(userId, startDateKey!, endDateKey!)
      : this.db
          .prepare(
            `SELECT c.note_id, COUNT(*) AS cnt
             FROM comments c
             INNER JOIN notes n ON n.note_id = c.note_id
             WHERE n.user_id = ?
             GROUP BY c.note_id`
          )
          .all(userId)) as Array<{ note_id: string; cnt: number }>;
    const map = new Map<string, number>();
    for (const r of rows) {
      map.set(String(r.note_id), Number(r.cnt || 0));
    }
    return map;
  }

  saveReviewAnalyticsSnapshot(
    userId: string,
    rangeKey: string,
    snapshot: MultiDayProfileAnalytics
  ): void {
    if (!userId || !rangeKey) return;
    const computedAt = snapshot.computedAt || nowIso();
    this.db
      .prepare(
        `INSERT INTO review_analytics_snapshots (user_id, range_key, computed_at, snapshot_json)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id, range_key) DO UPDATE SET
           computed_at = excluded.computed_at,
           snapshot_json = excluded.snapshot_json`
      )
      .run(userId, rangeKey, computedAt, JSON.stringify({ ...snapshot, computedAt }));
  }

  getReviewAnalyticsSnapshot(
    userId: string,
    rangeKey: string
  ): MultiDayProfileAnalytics | null {
    if (!userId || !rangeKey) return null;
    const row = this.db
      .prepare(
        'SELECT snapshot_json FROM review_analytics_snapshots WHERE user_id = ? AND range_key = ?'
      )
      .get(userId, rangeKey) as { snapshot_json: string } | undefined;
    if (!row) return null;
    try {
      return JSON.parse(row.snapshot_json) as MultiDayProfileAnalytics;
    } catch {
      return null;
    }
  }

  recordPatrolRun(params: {
    userId?: string;
    runType: string;
    status: string;
    notesScanned: number;
    commentsScanned: number;
    eventsCount: number;
    errorMsg?: string;
    startedAt: string;
    finishedAt?: string;
  }): void {
    const finishedAt = params.finishedAt || nowIso();
    this.db
      .prepare(
        `INSERT INTO patrol_runs (
          user_id, run_type, status, notes_scanned, comments_scanned, events_count, error_msg, date_key, started_at, finished_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        params.userId || '',
        params.runType,
        params.status,
        params.notesScanned,
        params.commentsScanned,
        params.eventsCount,
        params.errorMsg || null,
        getLocalDateKey(params.startedAt),
        params.startedAt,
        finishedAt
      );
  }

  countPatrolRunsForDate(dateKey: string, userId?: string): number {
    const row = (userId
      ? this.db
          .prepare(
            "SELECT COUNT(*) AS cnt FROM patrol_runs WHERE user_id = ? AND date_key = ? AND status = 'OK'"
          )
          .get(userId, dateKey)
      : this.db
          .prepare("SELECT COUNT(*) AS cnt FROM patrol_runs WHERE date_key = ? AND status = 'OK'")
          .get(dateKey)) as { cnt: number } | undefined;
    return row ? Number(row.cnt) : 0;
  }

  getArchiveStats(userId?: string): {
    totalNotes: number;
    activeNotes: number;
    deletedNotes: number;
    editedNotes: number;
    baselineNotes: number;
    totalComments: number;
    activeComments: number;
    deletedComments: number;
    comparisonsCount: number;
    reconciliationsCount: number;
    ipHistoryCount: number;
    ipChangeCount: number;
    profileFieldHistoryCount: number;
    profileFieldChangeCount: number;
  } {
    const nRow = (userId
      ? this.db
          .prepare(
            `SELECT
              COUNT(*) AS total,
              SUM(CASE WHEN status = 'ACTIVE' THEN 1 ELSE 0 END) AS active,
              SUM(CASE WHEN status = 'DELETED' THEN 1 ELSE 0 END) AS deleted,
              SUM(CASE WHEN last_edited_time_text != '' OR edit_count > 0 THEN 1 ELSE 0 END) AS edited,
              SUM(CASE WHEN is_baseline = 1 THEN 1 ELSE 0 END) AS baseline
             FROM notes WHERE user_id = ?`
          )
          .get(userId)
      : this.db
          .prepare(
            `SELECT
              COUNT(*) AS total,
              SUM(CASE WHEN status = 'ACTIVE' THEN 1 ELSE 0 END) AS active,
              SUM(CASE WHEN status = 'DELETED' THEN 1 ELSE 0 END) AS deleted,
              SUM(CASE WHEN last_edited_time_text != '' OR edit_count > 0 THEN 1 ELSE 0 END) AS edited,
              SUM(CASE WHEN is_baseline = 1 THEN 1 ELSE 0 END) AS baseline
             FROM notes`
          )
          .get()) as Record<string, number>;
    const cRow = (userId
      ? this.db
          .prepare(
            `SELECT
              COUNT(*) AS total,
              SUM(CASE WHEN c.status = 'ACTIVE' THEN 1 ELSE 0 END) AS active,
              SUM(CASE WHEN c.status = 'DELETED' THEN 1 ELSE 0 END) AS deleted
             FROM comments c
             INNER JOIN notes n ON c.note_id = n.note_id
             WHERE n.user_id = ?`
          )
          .get(userId)
      : this.db
          .prepare(
            `SELECT
              COUNT(*) AS total,
              SUM(CASE WHEN status = 'ACTIVE' THEN 1 ELSE 0 END) AS active,
              SUM(CASE WHEN status = 'DELETED' THEN 1 ELSE 0 END) AS deleted
             FROM comments`
          )
          .get()) as Record<string, number>;
    const compRow = (userId
      ? this.db
          .prepare('SELECT COUNT(*) AS cnt FROM comparison_records WHERE user_id = ?')
          .get(userId)
      : this.db.prepare('SELECT COUNT(*) AS cnt FROM comparison_records').get()) as { cnt: number };
    const recRow = (userId
      ? this.db
          .prepare('SELECT COUNT(*) AS cnt FROM time_reconciliations WHERE user_id = ?')
          .get(userId)
      : this.db.prepare('SELECT COUNT(*) AS cnt FROM time_reconciliations').get()) as {
      cnt: number;
    };
    const ipRow = (userId
      ? this.db
          .prepare(
            `SELECT
              COUNT(*) AS total,
              SUM(CASE WHEN previous_ip IS NOT NULL THEN 1 ELSE 0 END) AS changes
             FROM ip_history WHERE user_id = ?`
          )
          .get(userId)
      : this.db
          .prepare(
            `SELECT
              COUNT(*) AS total,
              SUM(CASE WHEN previous_ip IS NOT NULL THEN 1 ELSE 0 END) AS changes
             FROM ip_history`
          )
          .get()) as Record<string, number>;
    const pfRow = (userId
      ? this.db
          .prepare(
            `SELECT
              COUNT(*) AS total,
              SUM(CASE WHEN old_value IS NOT NULL THEN 1 ELSE 0 END) AS changes
             FROM profile_field_history WHERE user_id = ?`
          )
          .get(userId)
      : this.db
          .prepare(
            `SELECT
              COUNT(*) AS total,
              SUM(CASE WHEN old_value IS NOT NULL THEN 1 ELSE 0 END) AS changes
             FROM profile_field_history`
          )
          .get()) as Record<string, number>;

    return {
      totalNotes: Number(nRow?.total || 0),
      activeNotes: Number(nRow?.active || 0),
      deletedNotes: Number(nRow?.deleted || 0),
      editedNotes: Number(nRow?.edited || 0),
      baselineNotes: Number(nRow?.baseline || 0),
      totalComments: Number(cRow?.total || 0),
      activeComments: Number(cRow?.active || 0),
      deletedComments: Number(cRow?.deleted || 0),
      comparisonsCount: Number(compRow?.cnt || 0),
      reconciliationsCount: Number(recRow?.cnt || 0),
      ipHistoryCount: Number(ipRow?.total || 0),
      ipChangeCount: Number(ipRow?.changes || 0),
      profileFieldHistoryCount: Number(pfRow?.total || 0),
      profileFieldChangeCount: Number(pfRow?.changes || 0),
    };
  }

  // ==================== 本地 ⇄ 云端无损合并同步 ====================

  exportSyncDump(): SyncDatabaseDump {
    const pickAll = (sql: string): Array<Record<string, unknown>> =>
      (this.db.prepare(sql).all() as Array<Record<string, unknown>>).map((row) => ({ ...row }));

    return {
      schemaVersion: 1,
      exportedAt: nowIso(),
      tables: {
        kv_meta: pickAll(
          "SELECT key, value, updated_at FROM kv_meta WHERE key NOT LIKE 'web_auth_%' AND key != 'config_updated_at'"
        ),
        profile_snapshots: pickAll(
          `SELECT user_id, red_id, nickname, gender, avatar, local_avatar_path, desc, ip_location,
                  follows_raw, follows_num, fans_raw, fans_num, interaction_raw, interaction_num,
                  date_key, captured_at
           FROM profile_snapshots ORDER BY captured_at ASC, id ASC`
        ),
        notes: pickAll('SELECT * FROM notes'),
        note_metric_points: pickAll(
          `SELECT note_id, date_key, liked_num, collected_num, comment_num, captured_at
           FROM note_metric_points ORDER BY captured_at ASC, id ASC`
        ),
        note_revisions: pickAll(
          `SELECT note_id, old_title, new_title, old_desc, new_desc, old_images_json, new_images_json,
                  edited_at_ms, edited_time_text, rendered_time_text, estimated_edit_window, changed_at
           FROM note_revisions ORDER BY changed_at ASC, id ASC`
        ),
        comments: pickAll('SELECT * FROM comments'),
        user_red_id_cache: pickAll('SELECT * FROM user_red_id_cache'),
        avatar_history: pickAll(
          `SELECT user_id, avatar_key, sha256, remote_url, local_path, captured_at
           FROM avatar_history ORDER BY captured_at ASC, id ASC`
        ),
        ip_history: pickAll(
          `SELECT user_id, ip_location, previous_ip, source, note_id, estimated_change_window, date_key, captured_at
           FROM ip_history ORDER BY captured_at ASC, id ASC`
        ),
        profile_field_history: pickAll(
          `SELECT user_id, field, old_value, new_value, estimated_change_window, date_key, captured_at
           FROM profile_field_history ORDER BY captured_at ASC, id ASC`
        ),
        events: pickAll(
          `SELECT user_id, event_type, title, body, note_id, comment_id, level, should_push,
                  triggers_burst, is_activity, before_json, after_json, pushed, push_error, date_key, created_at
           FROM events ORDER BY created_at ASC, id ASC`
        ),
        comparison_records: pickAll(
          `SELECT user_id, date_key, compare_type, note_id, comment_id, note_title, author_nickname,
                  local_saved_content, new_content_if_edited, local_photo_paths_json, note_publish_time,
                  comment_publish_time, first_captured_time, last_seen_alive_time, detected_change_time,
                  estimated_action_time_text, survival_minutes, summary_text, created_at
           FROM comparison_records ORDER BY detected_change_time ASC, id ASC`
        ),
        time_reconciliations: pickAll(
          `SELECT user_id, target_date_key, item_type, target_id, note_id, title_or_excerpt,
                  author_nickname, local_recorded_at, same_day_platform_time_text, same_day_estimated_ms,
                  next_day_verified_time_text, verified_platform_ms, capture_delay_minutes,
                  estimate_error_minutes, diff_minutes, status, anomaly_reason, review_note,
                  checked_at, reviewed_at
           FROM time_reconciliations ORDER BY id ASC`
        ),
        daily_reports: pickAll('SELECT * FROM daily_reports'),
        review_analytics_snapshots: pickAll('SELECT * FROM review_analytics_snapshots'),
        patrol_runs: pickAll(
          `SELECT user_id, run_type, status, notes_scanned, comments_scanned, events_count,
                  error_msg, date_key, started_at, finished_at
           FROM patrol_runs ORDER BY started_at ASC, id ASC`
        ),
      },
    };
  }

  mergeSyncDump(dump: SyncDatabaseDump): SyncMergeStats {
    const stats: SyncMergeStats = {
      notesInserted: 0,
      notesUpdated: 0,
      commentsInserted: 0,
      commentsUpdated: 0,
      recordsAdded: 0,
    };
    const tables = dump?.tables;
    if (!tables || typeof tables !== 'object') return stats;

    const asStr = (v: unknown, fallback = ''): string =>
      v === null || v === undefined ? fallback : String(v);
    const asNullStr = (v: unknown): string | null =>
      v === null || v === undefined ? null : String(v);
    const asInt = (v: unknown, fallback = 0): number => {
      const n = Number(v);
      return Number.isFinite(n) ? Math.trunc(n) : fallback;
    };
    const asNullInt = (v: unknown): number | null => {
      if (v === null || v === undefined || v === '') return null;
      const n = Number(v);
      return Number.isFinite(n) ? Math.trunc(n) : null;
    };
    const mergeStringArrayJson = (aJson: string, bJson: string): string => {
      const parse = (s: string): string[] => {
        try {
          const arr = JSON.parse(s);
          return Array.isArray(arr) ? arr.map((x) => String(x || '')).filter(Boolean) : [];
        } catch {
          return [];
        }
      };
      const merged = Array.from(new Set([...parse(aJson), ...parse(bJson)]));
      return JSON.stringify(merged);
    };
    const mergeXhsImageUrlsJson = (aJson: string, bJson: string): string => {
      const parse = (s: string): string[] => {
        try {
          const arr = JSON.parse(s);
          return Array.isArray(arr) ? arr.map((x) => String(x || '')).filter(Boolean) : [];
        } catch {
          return [];
        }
      };
      return JSON.stringify(dedupeXhsImageUrls([...parse(aJson), ...parse(bJson)]));
    };
    const pickEarlierIso = (a: string, b: string): string => {
      if (!a) return b;
      if (!b) return a;
      return a <= b ? a : b;
    };
    const pickLaterIso = (a: string, b: string): string => {
      if (!a) return b;
      if (!b) return a;
      return a >= b ? a : b;
    };

    this.db.exec('BEGIN IMMEDIATE');
    try {
      // 1. kv_meta（跳过安全私钥 web_auth_session_salt）
      if (Array.isArray(tables.kv_meta)) {
        const getMetaStmt = this.db.prepare('SELECT value, updated_at FROM kv_meta WHERE key = ?');
        const upsertMetaStmt = this.db.prepare(
          `INSERT INTO kv_meta (key, value, updated_at) VALUES (?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
        );
        for (const r of tables.kv_meta) {
          const key = asStr(r.key);
          if (!key || key.startsWith('web_auth_') || key === 'config_updated_at') continue;
          const incVal = asStr(r.value);
          const incAt = asStr(r.updated_at, nowIso());
          const existing = getMetaStmt.get(key) as { value: string; updated_at: string } | undefined;
          if (!existing) {
            upsertMetaStmt.run(key, incVal, incAt);
            stats.recordsAdded++;
          } else if (key.startsWith('baseline_completed:')) {
            if (existing.value !== '1' && incVal === '1') {
              upsertMetaStmt.run(key, '1', pickLaterIso(existing.updated_at, incAt));
            }
          } else if (incAt > existing.updated_at && incVal !== existing.value) {
            upsertMetaStmt.run(key, incVal, incAt);
          }
        }
      }

      // 2. notes（按 note_id 智能无损合并）
      if (Array.isArray(tables.notes)) {
        const getNoteStmt = this.db.prepare('SELECT * FROM notes WHERE note_id = ?');
        const insertNoteStmt = this.db.prepare(`
          INSERT INTO notes (
            note_id, user_id, xsec_token, title, desc, note_type,
            published_at, updated_at, last_edited_at_ms, last_edited_time_text, edit_count,
            first_rendered_time_text, latest_rendered_time_text,
            verified_publish_ms, verified_time_text, ip_location,
            liked_raw, liked_num, collected_raw, collected_num, comment_raw, comment_num,
            cover_url, image_urls_json, local_photo_paths_json,
            status, missing_streak, is_baseline,
            first_seen_at, first_seen_date_key, last_seen_at,
            deleted_detected_at, estimated_deleted_at, estimated_delete_window
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        const updateNoteStmt = this.db.prepare(`
          UPDATE notes SET
            user_id = ?, xsec_token = ?, title = ?, desc = ?, note_type = ?,
            published_at = ?, updated_at = ?, last_edited_at_ms = ?, last_edited_time_text = ?, edit_count = ?,
            first_rendered_time_text = ?, latest_rendered_time_text = ?,
            verified_publish_ms = ?, verified_time_text = ?, ip_location = ?,
            liked_raw = ?, liked_num = ?, collected_raw = ?, collected_num = ?, comment_raw = ?, comment_num = ?,
            cover_url = ?, image_urls_json = ?, local_photo_paths_json = ?,
            status = ?, missing_streak = ?, is_baseline = ?,
            first_seen_at = ?, first_seen_date_key = ?, last_seen_at = ?,
            deleted_detected_at = ?, estimated_deleted_at = ?, estimated_delete_window = ?
          WHERE note_id = ?
        `);

        for (const r of tables.notes) {
          const noteId = asStr(r.note_id);
          if (!noteId) continue;
          const ex = getNoteStmt.get(noteId) as Record<string, unknown> | undefined;
          if (!ex) {
            insertNoteStmt.run(
              noteId,
              asStr(r.user_id),
              asStr(r.xsec_token),
              asStr(r.title),
              asStr(r.desc),
              asStr(r.note_type, 'normal'),
              asNullInt(r.published_at),
              asNullInt(r.updated_at),
              asNullInt(r.last_edited_at_ms),
              asStr(r.last_edited_time_text),
              asInt(r.edit_count),
              asStr(r.first_rendered_time_text),
              asStr(r.latest_rendered_time_text),
              asNullInt(r.verified_publish_ms),
              asStr(r.verified_time_text),
              asStr(r.ip_location),
              asStr(r.liked_raw, '0'),
              asInt(r.liked_num),
              asStr(r.collected_raw, '0'),
              asInt(r.collected_num),
              asStr(r.comment_raw, '0'),
              asInt(r.comment_num),
              asStr(r.cover_url),
              asStr(r.image_urls_json, '[]'),
              asStr(r.local_photo_paths_json, '[]'),
              asStr(r.status, 'ACTIVE'),
              asInt(r.missing_streak),
              asInt(r.is_baseline),
              asStr(r.first_seen_at, nowIso()),
              asStr(r.first_seen_date_key, getLocalDateKey()),
              asStr(r.last_seen_at, nowIso()),
              asNullStr(r.deleted_detected_at),
              asNullStr(r.estimated_deleted_at),
              asNullStr(r.estimated_delete_window)
            );
            stats.notesInserted++;
            continue;
          }

          const exLastSeen = asStr(ex.last_seen_at);
          const incLastSeen = asStr(r.last_seen_at);
          const incIsNewer = incLastSeen > exLastSeen;
          const exFirstSeen = asStr(ex.first_seen_at);
          const incFirstSeen = asStr(r.first_seen_at);
          const incIsEarlier = Boolean(incFirstSeen) && (!exFirstSeen || incFirstSeen < exFirstSeen);

          const exStatus = asStr(ex.status, 'ACTIVE');
          const incStatus = asStr(r.status, 'ACTIVE');
          const exDelAt = asNullStr(ex.deleted_detected_at);
          const incDelAt = asNullStr(r.deleted_detected_at);

          let mergedStatus = incIsNewer ? incStatus : exStatus;
          let mergedDelAt = exDelAt;
          let mergedEstDelAt = asNullStr(ex.estimated_deleted_at);
          let mergedDelWin = asNullStr(ex.estimated_delete_window);

          if (incStatus === 'DELETED' && exStatus !== 'DELETED') {
            if (!exLastSeen || (incDelAt && incDelAt >= exLastSeen)) {
              mergedStatus = 'DELETED';
              mergedDelAt = incDelAt;
              mergedEstDelAt = asNullStr(r.estimated_deleted_at);
              mergedDelWin = asNullStr(r.estimated_delete_window);
            }
          } else if (exStatus === 'DELETED' && incStatus !== 'DELETED') {
            if (incLastSeen && exDelAt && incLastSeen > exDelAt) {
              mergedStatus = incStatus;
              mergedDelAt = null;
              mergedEstDelAt = null;
              mergedDelWin = null;
            } else {
              mergedStatus = 'DELETED';
            }
          } else if (exStatus === 'DELETED' && incStatus === 'DELETED') {
            mergedStatus = 'DELETED';
            if (incDelAt && (!exDelAt || incDelAt < exDelAt)) {
              mergedDelAt = incDelAt;
              mergedEstDelAt = asNullStr(r.estimated_deleted_at) || mergedEstDelAt;
              mergedDelWin = asNullStr(r.estimated_delete_window) || mergedDelWin;
            } else {
              mergedDelWin = mergedDelWin || asNullStr(r.estimated_delete_window);
              mergedEstDelAt = mergedEstDelAt || asNullStr(r.estimated_deleted_at);
            }
          }

          const exEditMs = asNullInt(ex.last_edited_at_ms);
          const incEditMs = asNullInt(r.last_edited_at_ms);
          const useIncEdit =
            (incEditMs !== null && (exEditMs === null || incEditMs > exEditMs)) ||
            (!asStr(ex.last_edited_time_text) && Boolean(asStr(r.last_edited_time_text)));

          const merged = {
            user_id: asStr(ex.user_id) || asStr(r.user_id),
            xsec_token: incIsNewer ? asStr(r.xsec_token) || asStr(ex.xsec_token) : asStr(ex.xsec_token) || asStr(r.xsec_token),
            title: incIsNewer ? asStr(r.title) || asStr(ex.title) : asStr(ex.title) || asStr(r.title),
            desc: incIsNewer ? (asStr(r.desc) || asStr(ex.desc)) : (asStr(ex.desc) || asStr(r.desc)),
            note_type: asStr(ex.note_type) || asStr(r.note_type, 'normal'),
            published_at: asNullInt(ex.published_at) ?? asNullInt(r.published_at),
            updated_at:
              asNullInt(r.updated_at) !== null &&
              (asNullInt(ex.updated_at) === null || (asNullInt(r.updated_at) as number) > (asNullInt(ex.updated_at) as number))
                ? asNullInt(r.updated_at)
                : asNullInt(ex.updated_at),
            last_edited_at_ms: useIncEdit ? incEditMs : exEditMs,
            last_edited_time_text: useIncEdit
              ? asStr(r.last_edited_time_text) || asStr(ex.last_edited_time_text)
              : asStr(ex.last_edited_time_text) || asStr(r.last_edited_time_text),
            edit_count: Math.max(asInt(ex.edit_count), asInt(r.edit_count)),
            first_rendered_time_text: incIsEarlier
              ? asStr(r.first_rendered_time_text) || asStr(ex.first_rendered_time_text)
              : asStr(ex.first_rendered_time_text) || asStr(r.first_rendered_time_text),
            latest_rendered_time_text: incIsNewer
              ? asStr(r.latest_rendered_time_text) || asStr(ex.latest_rendered_time_text)
              : asStr(ex.latest_rendered_time_text) || asStr(r.latest_rendered_time_text),
            verified_publish_ms: asNullInt(ex.verified_publish_ms) ?? asNullInt(r.verified_publish_ms),
            verified_time_text: asStr(ex.verified_time_text) || asStr(r.verified_time_text),
            ip_location: incIsNewer ? asStr(r.ip_location) || asStr(ex.ip_location) : asStr(ex.ip_location) || asStr(r.ip_location),
            liked_raw: incIsNewer ? asStr(r.liked_raw, '0') : asStr(ex.liked_raw, '0'),
            liked_num: incIsNewer ? asInt(r.liked_num) : asInt(ex.liked_num),
            collected_raw: incIsNewer ? asStr(r.collected_raw, '0') : asStr(ex.collected_raw, '0'),
            collected_num: incIsNewer ? asInt(r.collected_num) : asInt(ex.collected_num),
            comment_raw: incIsNewer ? asStr(r.comment_raw, '0') : asStr(ex.comment_raw, '0'),
            comment_num: incIsNewer ? asInt(r.comment_num) : asInt(ex.comment_num),
            cover_url: incIsNewer ? asStr(r.cover_url) || asStr(ex.cover_url) : asStr(ex.cover_url) || asStr(r.cover_url),
            image_urls_json: mergeXhsImageUrlsJson(asStr(ex.image_urls_json, '[]'), asStr(r.image_urls_json, '[]')),
            local_photo_paths_json: mergeStringArrayJson(
              asStr(ex.local_photo_paths_json, '[]'),
              asStr(r.local_photo_paths_json, '[]')
            ),
            status: mergedStatus,
            missing_streak: mergedStatus === 'ACTIVE' ? 0 : Math.max(asInt(ex.missing_streak), asInt(r.missing_streak)),
            is_baseline: Math.min(asInt(ex.is_baseline), asInt(r.is_baseline)),
            first_seen_at: pickEarlierIso(exFirstSeen, incFirstSeen),
            first_seen_date_key: incIsEarlier
              ? asStr(r.first_seen_date_key) || asStr(ex.first_seen_date_key)
              : asStr(ex.first_seen_date_key) || asStr(r.first_seen_date_key),
            last_seen_at: pickLaterIso(exLastSeen, incLastSeen),
            deleted_detected_at: mergedDelAt,
            estimated_deleted_at: mergedEstDelAt,
            estimated_delete_window: mergedDelWin,
          };

          const changed =
            merged.title !== asStr(ex.title) ||
            merged.desc !== asStr(ex.desc) ||
            merged.verified_time_text !== asStr(ex.verified_time_text) ||
            merged.last_edited_time_text !== asStr(ex.last_edited_time_text) ||
            merged.edit_count !== asInt(ex.edit_count) ||
            merged.liked_num !== asInt(ex.liked_num) ||
            merged.collected_num !== asInt(ex.collected_num) ||
            merged.comment_num !== asInt(ex.comment_num) ||
            merged.local_photo_paths_json !== asStr(ex.local_photo_paths_json, '[]') ||
            merged.image_urls_json !== asStr(ex.image_urls_json, '[]') ||
            merged.status !== asStr(ex.status, 'ACTIVE') ||
            merged.first_seen_at !== exFirstSeen ||
            merged.last_seen_at !== exLastSeen ||
            merged.deleted_detected_at !== exDelAt ||
            merged.ip_location !== asStr(ex.ip_location) ||
            merged.is_baseline !== asInt(ex.is_baseline);

          if (changed) {
            updateNoteStmt.run(
              merged.user_id,
              merged.xsec_token,
              merged.title,
              merged.desc,
              merged.note_type,
              merged.published_at,
              merged.updated_at,
              merged.last_edited_at_ms,
              merged.last_edited_time_text,
              merged.edit_count,
              merged.first_rendered_time_text,
              merged.latest_rendered_time_text,
              merged.verified_publish_ms,
              merged.verified_time_text,
              merged.ip_location,
              merged.liked_raw,
              merged.liked_num,
              merged.collected_raw,
              merged.collected_num,
              merged.comment_raw,
              merged.comment_num,
              merged.cover_url,
              merged.image_urls_json,
              merged.local_photo_paths_json,
              merged.status,
              merged.missing_streak,
              merged.is_baseline,
              merged.first_seen_at,
              merged.first_seen_date_key,
              merged.last_seen_at,
              merged.deleted_detected_at,
              merged.estimated_deleted_at,
              merged.estimated_delete_window,
              noteId
            );
            stats.notesUpdated++;
          }
        }
      }

      // 3. comments（按 comment_id 智能无损合并）
      if (Array.isArray(tables.comments)) {
        const getCommStmt = this.db.prepare('SELECT * FROM comments WHERE comment_id = ?');
        const insertCommStmt = this.db.prepare(`
          INSERT INTO comments (
            comment_id, note_id, parent_id, user_id, user_red_id, user_xsec_token,
            nickname, user_avatar, target_user_id, target_red_id, target_nickname,
            content, picture_urls_json, local_photo_paths_json, created_at,
            first_rendered_time_text, latest_rendered_time_text,
            verified_created_ms, verified_time_text, ip_location, like_count_raw,
            status, is_baseline, first_seen_at, first_seen_date_key, last_seen_at,
            deleted_detected_at, estimated_delete_window
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        const updateCommStmt = this.db.prepare(`
          UPDATE comments SET
            user_red_id = ?, user_xsec_token = ?, nickname = ?, user_avatar = ?,
            target_red_id = ?, target_nickname = ?, content = ?,
            picture_urls_json = ?, local_photo_paths_json = ?, created_at = ?,
            first_rendered_time_text = ?, latest_rendered_time_text = ?,
            verified_created_ms = ?, verified_time_text = ?, ip_location = ?, like_count_raw = ?,
            status = ?, is_baseline = ?, first_seen_at = ?, first_seen_date_key = ?, last_seen_at = ?,
            deleted_detected_at = ?, estimated_delete_window = ?
          WHERE comment_id = ?
        `);

        for (const r of tables.comments) {
          const commentId = asStr(r.comment_id);
          if (!commentId) continue;
          const ex = getCommStmt.get(commentId) as Record<string, unknown> | undefined;
          if (!ex) {
            insertCommStmt.run(
              commentId,
              asStr(r.note_id),
              asNullStr(r.parent_id),
              asStr(r.user_id),
              asStr(r.user_red_id),
              asStr(r.user_xsec_token),
              asStr(r.nickname),
              asStr(r.user_avatar),
              asStr(r.target_user_id),
              asStr(r.target_red_id),
              asStr(r.target_nickname),
              asStr(r.content),
              asStr(r.picture_urls_json, '[]'),
              asStr(r.local_photo_paths_json, '[]'),
              asNullInt(r.created_at),
              asStr(r.first_rendered_time_text),
              asStr(r.latest_rendered_time_text),
              asNullInt(r.verified_created_ms),
              asStr(r.verified_time_text),
              asStr(r.ip_location),
              asStr(r.like_count_raw, '0'),
              asStr(r.status, 'ACTIVE'),
              asInt(r.is_baseline),
              asStr(r.first_seen_at, nowIso()),
              asStr(r.first_seen_date_key, getLocalDateKey()),
              asStr(r.last_seen_at, nowIso()),
              asNullStr(r.deleted_detected_at),
              asNullStr(r.estimated_delete_window)
            );
            stats.commentsInserted++;
            continue;
          }

          const exLastSeen = asStr(ex.last_seen_at);
          const incLastSeen = asStr(r.last_seen_at);
          const incIsNewer = incLastSeen > exLastSeen;
          const exFirstSeen = asStr(ex.first_seen_at);
          const incFirstSeen = asStr(r.first_seen_at);
          const incIsEarlier = Boolean(incFirstSeen) && (!exFirstSeen || incFirstSeen < exFirstSeen);
          const exStatus = asStr(ex.status, 'ACTIVE');
          const incStatus = asStr(r.status, 'ACTIVE');
          const exDelAt = asNullStr(ex.deleted_detected_at);
          const incDelAt = asNullStr(r.deleted_detected_at);

          let mergedStatus = incIsNewer ? incStatus : exStatus;
          let mergedDelAt = exDelAt;
          let mergedDelWin = asNullStr(ex.estimated_delete_window);

          if (incStatus === 'DELETED' && exStatus !== 'DELETED') {
            if (!exLastSeen || (incDelAt && incDelAt >= exLastSeen)) {
              mergedStatus = 'DELETED';
              mergedDelAt = incDelAt;
              mergedDelWin = asNullStr(r.estimated_delete_window);
            }
          } else if (exStatus === 'DELETED' && incStatus !== 'DELETED') {
            if (incLastSeen && exDelAt && incLastSeen > exDelAt) {
              mergedStatus = incStatus;
              mergedDelAt = null;
              mergedDelWin = null;
            } else {
              mergedStatus = 'DELETED';
            }
          } else if (exStatus === 'DELETED' && incStatus === 'DELETED') {
            mergedStatus = 'DELETED';
            if (incDelAt && (!exDelAt || incDelAt < exDelAt)) {
              mergedDelAt = incDelAt;
              mergedDelWin = asNullStr(r.estimated_delete_window) || mergedDelWin;
            } else {
              mergedDelWin = mergedDelWin || asNullStr(r.estimated_delete_window);
            }
          }

          const merged = {
            user_red_id: asStr(ex.user_red_id) || asStr(r.user_red_id),
            user_xsec_token: asStr(ex.user_xsec_token) || asStr(r.user_xsec_token),
            nickname: incIsNewer ? asStr(r.nickname) || asStr(ex.nickname) : asStr(ex.nickname) || asStr(r.nickname),
            user_avatar: incIsNewer ? asStr(r.user_avatar) || asStr(ex.user_avatar) : asStr(ex.user_avatar) || asStr(r.user_avatar),
            target_red_id: asStr(ex.target_red_id) || asStr(r.target_red_id),
            target_nickname: asStr(ex.target_nickname) || asStr(r.target_nickname),
            content: asStr(ex.content) || asStr(r.content),
            picture_urls_json: mergeXhsImageUrlsJson(asStr(ex.picture_urls_json, '[]'), asStr(r.picture_urls_json, '[]')),
            local_photo_paths_json: mergeStringArrayJson(
              asStr(ex.local_photo_paths_json, '[]'),
              asStr(r.local_photo_paths_json, '[]')
            ),
            created_at: asNullInt(ex.created_at) ?? asNullInt(r.created_at),
            first_rendered_time_text: incIsEarlier
              ? asStr(r.first_rendered_time_text) || asStr(ex.first_rendered_time_text)
              : asStr(ex.first_rendered_time_text) || asStr(r.first_rendered_time_text),
            latest_rendered_time_text: incIsNewer
              ? asStr(r.latest_rendered_time_text) || asStr(ex.latest_rendered_time_text)
              : asStr(ex.latest_rendered_time_text) || asStr(r.latest_rendered_time_text),
            verified_created_ms: asNullInt(ex.verified_created_ms) ?? asNullInt(r.verified_created_ms),
            verified_time_text: asStr(ex.verified_time_text) || asStr(r.verified_time_text),
            ip_location: asStr(ex.ip_location) || asStr(r.ip_location),
            like_count_raw: incIsNewer ? asStr(r.like_count_raw, '0') : asStr(ex.like_count_raw, '0'),
            status: mergedStatus,
            is_baseline: Math.min(asInt(ex.is_baseline), asInt(r.is_baseline)),
            first_seen_at: pickEarlierIso(exFirstSeen, incFirstSeen),
            first_seen_date_key: incIsEarlier
              ? asStr(r.first_seen_date_key) || asStr(ex.first_seen_date_key)
              : asStr(ex.first_seen_date_key) || asStr(r.first_seen_date_key),
            last_seen_at: pickLaterIso(exLastSeen, incLastSeen),
            deleted_detected_at: mergedDelAt,
            estimated_delete_window: mergedDelWin,
          };

          const changed =
            merged.user_red_id !== asStr(ex.user_red_id) ||
            merged.verified_time_text !== asStr(ex.verified_time_text) ||
            merged.local_photo_paths_json !== asStr(ex.local_photo_paths_json, '[]') ||
            merged.picture_urls_json !== asStr(ex.picture_urls_json, '[]') ||
            merged.status !== exStatus ||
            merged.first_seen_at !== exFirstSeen ||
            merged.last_seen_at !== exLastSeen ||
            merged.deleted_detected_at !== exDelAt ||
            merged.like_count_raw !== asStr(ex.like_count_raw, '0') ||
            merged.is_baseline !== asInt(ex.is_baseline);

          if (changed) {
            updateCommStmt.run(
              merged.user_red_id,
              merged.user_xsec_token,
              merged.nickname,
              merged.user_avatar,
              merged.target_red_id,
              merged.target_nickname,
              merged.content,
              merged.picture_urls_json,
              merged.local_photo_paths_json,
              merged.created_at,
              merged.first_rendered_time_text,
              merged.latest_rendered_time_text,
              merged.verified_created_ms,
              merged.verified_time_text,
              merged.ip_location,
              merged.like_count_raw,
              merged.status,
              merged.is_baseline,
              merged.first_seen_at,
              merged.first_seen_date_key,
              merged.last_seen_at,
              merged.deleted_detected_at,
              merged.estimated_delete_window,
              commentId
            );
            stats.commentsUpdated++;
          }
        }
      }

      // 4. user_red_id_cache
      if (Array.isArray(tables.user_red_id_cache)) {
        const getStmt = this.db.prepare(
          'SELECT red_id, updated_at FROM user_red_id_cache WHERE user_id = ?'
        );
        const upsertStmt = this.db.prepare(`
          INSERT INTO user_red_id_cache (user_id, red_id, nickname, xsec_token, updated_at)
          VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(user_id) DO UPDATE SET
            red_id = excluded.red_id,
            nickname = excluded.nickname,
            xsec_token = excluded.xsec_token,
            updated_at = excluded.updated_at
        `);
        for (const r of tables.user_red_id_cache) {
          const uid = asStr(r.user_id);
          const redId = asStr(r.red_id);
          if (!uid || !redId) continue;
          const ex = getStmt.get(uid) as { red_id: string; updated_at: string } | undefined;
          const incAt = asStr(r.updated_at, nowIso());
          if (!ex) {
            upsertStmt.run(uid, redId, asStr(r.nickname), asStr(r.xsec_token), incAt);
            stats.recordsAdded++;
          } else {
            const exReal = Boolean(ex.red_id && ex.red_id !== 'UNKNOWN');
            const incReal = Boolean(redId && redId !== 'UNKNOWN');
            if ((!exReal && incReal) || (exReal === incReal && incAt > ex.updated_at && redId !== ex.red_id)) {
              upsertStmt.run(uid, redId, asStr(r.nickname), asStr(r.xsec_token), incAt);
            }
          }
        }
      }

      // 5. daily_reports
      if (Array.isArray(tables.daily_reports)) {
        const getStmt = this.db.prepare(
          'SELECT generated_at, is_next_day_verified FROM daily_reports WHERE user_id = ? AND date_key = ?'
        );
        const upsertStmt = this.db.prepare(`
          INSERT INTO daily_reports (user_id, date_key, generated_at, is_next_day_verified, markdown_path, report_json)
          VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(user_id, date_key) DO UPDATE SET
            generated_at = excluded.generated_at,
            is_next_day_verified = excluded.is_next_day_verified,
            markdown_path = excluded.markdown_path,
            report_json = excluded.report_json
        `);
        for (const r of tables.daily_reports) {
          const uid = asStr(r.user_id);
          const dk = asStr(r.date_key);
          if (!dk) continue;
          const ex = getStmt.get(uid, dk) as
            | { generated_at: string; is_next_day_verified: number }
            | undefined;
          const incAt = asStr(r.generated_at, nowIso());
          const incVer = asInt(r.is_next_day_verified);
          if (!ex) {
            upsertStmt.run(uid, dk, incAt, incVer, asStr(r.markdown_path), asStr(r.report_json, '{}'));
            stats.recordsAdded++;
          } else if (
            (incVer > ex.is_next_day_verified) ||
            (incVer === ex.is_next_day_verified && incAt > ex.generated_at)
          ) {
            upsertStmt.run(uid, dk, incAt, incVer, asStr(r.markdown_path), asStr(r.report_json, '{}'));
          }
        }
      }

      // 5.5 review_analytics_snapshots
      if (Array.isArray(tables.review_analytics_snapshots)) {
        const getStmt = this.db.prepare(
          'SELECT computed_at FROM review_analytics_snapshots WHERE user_id = ? AND range_key = ?'
        );
        const upsertStmt = this.db.prepare(`
          INSERT INTO review_analytics_snapshots (user_id, range_key, computed_at, snapshot_json)
          VALUES (?, ?, ?, ?)
          ON CONFLICT(user_id, range_key) DO UPDATE SET
            computed_at = excluded.computed_at,
            snapshot_json = excluded.snapshot_json
        `);
        for (const r of tables.review_analytics_snapshots) {
          const uid = asStr(r.user_id);
          const rk = asStr(r.range_key);
          if (!uid || !rk) continue;
          const ex = getStmt.get(uid, rk) as { computed_at: string } | undefined;
          const incAt = asStr(r.computed_at, nowIso());
          if (!ex) {
            upsertStmt.run(uid, rk, incAt, asStr(r.snapshot_json, '{}'));
            stats.recordsAdded++;
          } else if (incAt > ex.computed_at) {
            upsertStmt.run(uid, rk, incAt, asStr(r.snapshot_json, '{}'));
          }
        }
      }

      // 6. time_reconciliations
      if (Array.isArray(tables.time_reconciliations)) {
        const getStmt = this.db.prepare(
          'SELECT checked_at, reviewed_at FROM time_reconciliations WHERE target_date_key = ? AND item_type = ? AND target_id = ?'
        );
        const upsertStmt = this.db.prepare(`
          INSERT INTO time_reconciliations (
            user_id, target_date_key, item_type, target_id, note_id, title_or_excerpt,
            author_nickname, local_recorded_at, same_day_platform_time_text, same_day_estimated_ms,
            next_day_verified_time_text, verified_platform_ms, capture_delay_minutes,
            estimate_error_minutes, diff_minutes, status, anomaly_reason, review_note,
            checked_at, reviewed_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(target_date_key, item_type, target_id) DO UPDATE SET
            user_id = excluded.user_id,
            next_day_verified_time_text = excluded.next_day_verified_time_text,
            verified_platform_ms = excluded.verified_platform_ms,
            capture_delay_minutes = excluded.capture_delay_minutes,
            estimate_error_minutes = excluded.estimate_error_minutes,
            diff_minutes = excluded.diff_minutes,
            status = excluded.status,
            anomaly_reason = excluded.anomaly_reason,
            review_note = excluded.review_note,
            checked_at = excluded.checked_at,
            reviewed_at = excluded.reviewed_at
        `);
        for (const r of tables.time_reconciliations) {
          const dk = asStr(r.target_date_key);
          const it = asStr(r.item_type);
          const tid = asStr(r.target_id);
          if (!dk || !it || !tid) continue;
          const ex = getStmt.get(dk, it, tid) as
            | { checked_at: string; reviewed_at: string | null }
            | undefined;
          const incChecked = asStr(r.checked_at, nowIso());
          const incReviewed = asNullStr(r.reviewed_at);
          if (
            !ex ||
            (!ex.reviewed_at && Boolean(incReviewed)) ||
            (Boolean(ex.reviewed_at) === Boolean(incReviewed) && incChecked > ex.checked_at)
          ) {
            upsertStmt.run(
              asStr(r.user_id),
              dk,
              it,
              tid,
              asStr(r.note_id),
              asStr(r.title_or_excerpt),
              asStr(r.author_nickname),
              asStr(r.local_recorded_at),
              asStr(r.same_day_platform_time_text),
              asNullInt(r.same_day_estimated_ms),
              asStr(r.next_day_verified_time_text),
              asNullInt(r.verified_platform_ms),
              asNullInt(r.capture_delay_minutes),
              asNullInt(r.estimate_error_minutes),
              asNullInt(r.diff_minutes),
              asStr(r.status),
              asStr(r.anomaly_reason),
              asStr(r.review_note),
              incChecked,
              incReviewed
            );
            if (!ex) stats.recordsAdded++;
          }
        }
      }

      // 7. 语义去重追加表（利用现有行集合实现严格幂等合并）
      const mergeAppendTable = (
        rows: unknown,
        existingSql: string,
        keyOf: (row: Record<string, unknown>) => string,
        insertSql: string,
        paramsOf: (row: Record<string, unknown>) => Array<string | number | null>
      ): void => {
        if (!Array.isArray(rows) || rows.length === 0) return;
        const seen = new Set<string>();
        for (const ex of this.db.prepare(existingSql).all() as Array<Record<string, unknown>>) {
          seen.add(keyOf(ex));
        }
        const stmt = this.db.prepare(insertSql);
        for (const item of rows) {
          if (!item || typeof item !== 'object') continue;
          const rec = item as Record<string, unknown>;
          const k = keyOf(rec);
          if (!k || seen.has(k)) continue;
          stmt.run(...paramsOf(rec));
          seen.add(k);
          stats.recordsAdded++;
        }
      };

      mergeAppendTable(
        tables.profile_snapshots,
        'SELECT user_id, captured_at FROM profile_snapshots',
        (r) => `${asStr(r.user_id)}|${asStr(r.captured_at)}`,
        `INSERT INTO profile_snapshots (
          user_id, red_id, nickname, gender, avatar, local_avatar_path, desc, ip_location,
          follows_raw, follows_num, fans_raw, fans_num, interaction_raw, interaction_num,
          date_key, captured_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        (r) => [
          asStr(r.user_id),
          asStr(r.red_id),
          asStr(r.nickname),
          asStr(r.gender),
          asStr(r.avatar),
          asNullStr(r.local_avatar_path),
          asStr(r.desc),
          asStr(r.ip_location),
          asStr(r.follows_raw, '0'),
          asInt(r.follows_num),
          asStr(r.fans_raw, '0'),
          asInt(r.fans_num),
          asStr(r.interaction_raw, '0'),
          asInt(r.interaction_num),
          asStr(r.date_key, getLocalDateKey()),
          asStr(r.captured_at, nowIso()),
        ]
      );

      mergeAppendTable(
        tables.note_metric_points,
        'SELECT note_id, captured_at FROM note_metric_points',
        (r) => `${asStr(r.note_id)}|${asStr(r.captured_at)}`,
        `INSERT INTO note_metric_points (note_id, date_key, liked_num, collected_num, comment_num, captured_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        (r) => [
          asStr(r.note_id),
          asStr(r.date_key, getLocalDateKey()),
          asInt(r.liked_num),
          asInt(r.collected_num),
          asInt(r.comment_num),
          asStr(r.captured_at, nowIso()),
        ]
      );

      mergeAppendTable(
        tables.note_revisions,
        'SELECT note_id, changed_at, old_title, new_title, old_desc, new_desc FROM note_revisions',
        (r) =>
          `${asStr(r.note_id)}|${asStr(r.changed_at)}|${asStr(r.old_title)}|${asStr(r.new_title)}|${asStr(r.old_desc)}|${asStr(r.new_desc)}`,
        `INSERT INTO note_revisions (
          note_id, old_title, new_title, old_desc, new_desc, old_images_json, new_images_json,
          edited_at_ms, edited_time_text, rendered_time_text, estimated_edit_window, changed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        (r) => [
          asStr(r.note_id),
          asStr(r.old_title),
          asStr(r.new_title),
          asStr(r.old_desc),
          asStr(r.new_desc),
          asStr(r.old_images_json, '[]'),
          asStr(r.new_images_json, '[]'),
          asNullInt(r.edited_at_ms),
          asStr(r.edited_time_text),
          asStr(r.rendered_time_text),
          asNullStr(r.estimated_edit_window),
          asStr(r.changed_at, nowIso()),
        ]
      );

      mergeAppendTable(
        tables.avatar_history,
        'SELECT user_id, sha256, local_path FROM avatar_history',
        (r) => `${asStr(r.user_id)}|${asStr(r.sha256)}|${asStr(r.local_path)}`,
        `INSERT INTO avatar_history (user_id, avatar_key, sha256, remote_url, local_path, captured_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        (r) => [
          asStr(r.user_id),
          asStr(r.avatar_key),
          asStr(r.sha256),
          asStr(r.remote_url),
          asStr(r.local_path),
          asStr(r.captured_at, nowIso()),
        ]
      );

      mergeAppendTable(
        tables.ip_history,
        'SELECT user_id, source, note_id, ip_location, previous_ip, captured_at FROM ip_history',
        (r) =>
          `${asStr(r.user_id)}|${asStr(r.source)}|${asStr(r.note_id)}|${asStr(r.ip_location)}|${asStr(r.previous_ip)}|${asStr(r.captured_at)}`,
        `INSERT INTO ip_history (user_id, ip_location, previous_ip, source, note_id, estimated_change_window, date_key, captured_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        (r) => [
          asStr(r.user_id),
          asStr(r.ip_location),
          asNullStr(r.previous_ip),
          asStr(r.source, 'PROFILE'),
          asNullStr(r.note_id),
          asNullStr(r.estimated_change_window),
          asStr(r.date_key, getLocalDateKey()),
          asStr(r.captured_at, nowIso()),
        ]
      );

      mergeAppendTable(
        tables.profile_field_history,
        'SELECT user_id, field, old_value, new_value, captured_at FROM profile_field_history',
        (r) =>
          `${asStr(r.user_id)}|${asStr(r.field)}|${asStr(r.old_value)}|${asStr(r.new_value)}|${asStr(r.captured_at)}`,
        `INSERT INTO profile_field_history (user_id, field, old_value, new_value, estimated_change_window, date_key, captured_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        (r) => [
          asStr(r.user_id),
          asStr(r.field),
          asNullStr(r.old_value),
          asStr(r.new_value),
          asNullStr(r.estimated_change_window),
          asStr(r.date_key, getLocalDateKey()),
          asStr(r.captured_at, nowIso()),
        ]
      );

      mergeAppendTable(
        tables.events,
        'SELECT user_id, event_type, note_id, comment_id, created_at, title FROM events',
        (r) =>
          `${asStr(r.user_id)}|${asStr(r.event_type)}|${asStr(r.note_id)}|${asStr(r.comment_id)}|${asStr(r.created_at)}|${asStr(r.title)}`,
        `INSERT INTO events (
          user_id, event_type, title, body, note_id, comment_id, level, should_push,
          triggers_burst, is_activity, before_json, after_json, pushed, push_error, date_key, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        (r) => [
          asStr(r.user_id),
          asStr(r.event_type),
          asStr(r.title),
          asStr(r.body),
          asNullStr(r.note_id),
          asNullStr(r.comment_id),
          asStr(r.level, 'active'),
          asInt(r.should_push),
          asInt(r.triggers_burst),
          asInt(r.is_activity, 1),
          asNullStr(r.before_json),
          asNullStr(r.after_json),
          asInt(r.pushed),
          asNullStr(r.push_error),
          asStr(r.date_key, getLocalDateKey()),
          asStr(r.created_at, nowIso()),
        ]
      );

      mergeAppendTable(
        tables.comparison_records,
        'SELECT user_id, compare_type, note_id, comment_id, detected_change_time, summary_text FROM comparison_records',
        (r) =>
          `${asStr(r.user_id)}|${asStr(r.compare_type)}|${asStr(r.note_id)}|${asStr(r.comment_id)}|${asStr(r.detected_change_time)}|${asStr(r.summary_text)}`,
        `INSERT INTO comparison_records (
          user_id, date_key, compare_type, note_id, comment_id, note_title, author_nickname,
          local_saved_content, new_content_if_edited, local_photo_paths_json, note_publish_time,
          comment_publish_time, first_captured_time, last_seen_alive_time, detected_change_time,
          estimated_action_time_text, survival_minutes, summary_text, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        (r) => [
          asStr(r.user_id),
          asStr(r.date_key, getLocalDateKey()),
          asStr(r.compare_type),
          asStr(r.note_id),
          asNullStr(r.comment_id),
          asStr(r.note_title),
          asStr(r.author_nickname),
          asStr(r.local_saved_content),
          asNullStr(r.new_content_if_edited),
          asStr(r.local_photo_paths_json, '[]'),
          asStr(r.note_publish_time),
          asNullStr(r.comment_publish_time),
          asStr(r.first_captured_time),
          asNullStr(r.last_seen_alive_time),
          asStr(r.detected_change_time),
          asStr(r.estimated_action_time_text),
          asNullInt(r.survival_minutes),
          asStr(r.summary_text),
          asStr(r.created_at, nowIso()),
        ]
      );

      mergeAppendTable(
        tables.patrol_runs,
        'SELECT user_id, run_type, started_at FROM patrol_runs',
        (r) => `${asStr(r.user_id)}|${asStr(r.run_type)}|${asStr(r.started_at)}`,
        `INSERT INTO patrol_runs (
          user_id, run_type, status, notes_scanned, comments_scanned, events_count,
          error_msg, date_key, started_at, finished_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        (r) => [
          asStr(r.user_id),
          asStr(r.run_type),
          asStr(r.status, 'OK'),
          asInt(r.notes_scanned),
          asInt(r.comments_scanned),
          asInt(r.events_count),
          asNullStr(r.error_msg),
          asStr(r.date_key, getLocalDateKey()),
          asStr(r.started_at, nowIso()),
          asStr(r.finished_at, nowIso()),
        ]
      );

      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    // 合并后顺手清理来自旧端同步的同图 CDN 签名误报改文记录与过期旧快照误报计数事件，防止死灰复燃
    try {
      this.cleanupFalseCdnEditRecords();
    } catch {
      // ignore
    }
    try {
      this.cleanupStaleSyncMetricEvents();
    } catch {
      // ignore
    }

    return stats;
  }
}
