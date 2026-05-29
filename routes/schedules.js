/**
 * @file routes/schedules.js
 * @description スケジュール管理 API ルーター。
 * 全社共通スケジュールと端末個別スケジュールの取得・更新を提供する。
 *
 * RBAC:
 *   全社スケジュール（global）: admin/hq のみ
 *   個別スケジュール（client）: admin/hq は全端末、branch は自拠点端末のみ
 *
 * エンドポイント:
 *   GET /api/schedules/global              - 全社スケジュール取得
 *   PUT /api/schedules/global              - 全社スケジュール更新
 *   GET /api/schedules/client/:clientId    - 端末個別スケジュール取得
 *   PUT /api/schedules/client/:clientId    - 端末個別スケジュール更新
 */

const express = require('express');
const { requireAuth } = require('../middleware/auth');
const { requireRole } = require('../middleware/rbac');

const router = express.Router();

// すべてのエンドポイントに認証を適用
router.use(requireAuth);

/**
 * スケジュールとそのコンテンツ一覧をレスポンス用に整形する共通関数
 *
 * @param {Object} db - better-sqlite3 データベースインスタンス
 * @param {Object} schedule - schedules テーブルのレコード
 * @returns {Object} コンテンツ情報を含むスケジュールオブジェクト
 */
function formatScheduleResponse(db, schedule) {
  // スケジュールに紐づくコンテンツを取得（display_order 順）
  // 表示期間（valid_from / valid_to）も含めて取得
  const contents = db.prepare(`
    SELECT sc.id, sc.content_id, sc.display_order, sc.duration_seconds,
           sc.valid_from, sc.valid_to,
           c.name, c.type, c.url, c.file_path, c.pdf_page_duration, c.use_proxy, c.proxy_url,
           c.smb_path, c.smb_username, c.smb_password, c.first_page_only
    FROM schedule_contents sc
    JOIN contents c ON sc.content_id = c.id
    WHERE sc.schedule_id = ?
    ORDER BY sc.display_order
  `).all(schedule.id);

  // 各コンテンツに時間帯別表示秒数ルールを付与する
  // ルールがないコンテンツには空配列を設定
  const timeRulesStmt = db.prepare(
    'SELECT time_start, time_end, duration_seconds FROM schedule_content_time_rules WHERE schedule_content_id = ? ORDER BY time_start'
  );
  const contentsWithRules = contents.map(c => ({
    ...c,
    time_rules: timeRulesStmt.all(c.id)
  }));

  return {
    id: schedule.id,
    scope: schedule.scope,
    client_id: schedule.client_id,
    play_start_time: schedule.play_start_time,
    play_end_time: schedule.play_end_time,
    default_duration: schedule.default_duration || 30,
    is_active: schedule.is_active,
    version: schedule.version,
    updated_at: schedule.updated_at,
    contents: contentsWithRules
  };
}

/**
 * スケジュールのコンテンツを更新する共通関数（トランザクション内で実行）
 * 各コンテンツの time_rules（時間帯別表示秒数ルール）も同時に保存する。
 *
 * @param {Object} db - better-sqlite3 データベースインスタンス
 * @param {number} scheduleId - スケジュール ID
 * @param {Array} contents - コンテンツ配列
 *   [{ content_id, display_order, duration_seconds, valid_from?, valid_to?, time_rules?: [{ time_start, time_end, duration_seconds }] }]
 */
function updateScheduleContents(db, scheduleId, contents) {
  // 既存のコンテンツ関連を全削除（CASCADE で time_rules も自動削除される）
  db.prepare('DELETE FROM schedule_contents WHERE schedule_id = ?').run(scheduleId);

  // 新しいコンテンツ関連を挿入（表示期間 valid_from / valid_to も含む）
  const insertStmt = db.prepare(
    'INSERT INTO schedule_contents (schedule_id, content_id, display_order, duration_seconds, valid_from, valid_to) VALUES (?, ?, ?, ?, ?, ?)'
  );

  // 時間帯別ルールを挿入する prepared statement
  const insertRuleStmt = db.prepare(
    'INSERT INTO schedule_content_time_rules (schedule_content_id, time_start, time_end, duration_seconds) VALUES (?, ?, ?, ?)'
  );

  for (const item of contents) {
    // schedule_contents にコンテンツを挿入（表示期間は未設定なら null）
    const validFrom = item.valid_from || null;
    const validTo = item.valid_to || null;
    const result = insertStmt.run(scheduleId, item.content_id, item.display_order, item.duration_seconds, validFrom, validTo);
    const scId = result.lastInsertRowid;

    // 時間帯別ルールが指定されている場合は挿入
    if (item.time_rules && Array.isArray(item.time_rules)) {
      for (const rule of item.time_rules) {
        insertRuleStmt.run(scId, rule.time_start, rule.time_end, rule.duration_seconds);
      }
    }
  }
}

// ============================================================
// 全社スケジュール（global）
// ============================================================

/**
 * GET /api/schedules/global
 * 全社共通スケジュールを取得する。admin/hq のみアクセス可能。
 *
 * レスポンス (200):
 *   { "schedule": { id, scope, play_start_time, play_end_time, is_active, version, contents: [...] } }
 */
router.get('/global', requireRole('admin', 'hq'), (req, res) => {
  try {
    const db = req.app.locals.db;

    // scope='global' のスケジュールを取得（1件のみ存在する）
    const schedule = db.prepare("SELECT * FROM schedules WHERE scope = 'global'").get();

    if (!schedule) {
      return res.status(404).json({ error: '全社スケジュールが見つかりません' });
    }

    res.json({ schedule: formatScheduleResponse(db, schedule) });
  } catch (err) {
    console.error('全社スケジュール取得エラー:', err);
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

/**
 * PUT /api/schedules/global
 * 全社共通スケジュールを更新する。admin/hq のみ。
 * version を自動インクリメントし、クライアントがキャッシュ更新を検知できるようにする。
 *
 * リクエストボディ:
 *   {
 *     play_start_time: "07:00",
 *     play_end_time: "20:00",
 *     default_duration: 30,
 *     is_active: true,
 *     contents: [{ content_id, display_order, duration_seconds }]
 *   }
 *
 * レスポンス (200):
 *   { "schedule": { ..., version: (インクリメント済み) } }
 */
router.put('/global', requireRole('admin', 'hq'), (req, res) => {
  try {
    const { play_start_time, play_end_time, default_duration, is_active, contents } = req.body;

    const db = req.app.locals.db;

    // 全社スケジュールを取得
    const schedule = db.prepare("SELECT * FROM schedules WHERE scope = 'global'").get();
    if (!schedule) {
      return res.status(404).json({ error: '全社スケジュールが見つかりません' });
    }

    // トランザクションで更新（スケジュール本体 + コンテンツ関連の整合性を保つ）
    const updateTransaction = db.transaction(() => {
      // スケジュール本体を更新（version をインクリメント）
      const newStartTime = play_start_time || schedule.play_start_time;
      const newEndTime = play_end_time || schedule.play_end_time;
      // デフォルト表示秒数（未指定時は既存値を維持）
      const newDefaultDuration = default_duration !== undefined ? parseInt(default_duration) : (schedule.default_duration || 30);
      const newActive = is_active !== undefined ? (is_active ? 1 : 0) : schedule.is_active;
      const newVersion = schedule.version + 1;

      db.prepare(`
        UPDATE schedules SET play_start_time = ?, play_end_time = ?, default_duration = ?, is_active = ?,
        version = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?
      `).run(newStartTime, newEndTime, newDefaultDuration, newActive, newVersion, schedule.id);

      // コンテンツが指定されている場合は更新
      if (contents && Array.isArray(contents)) {
        updateScheduleContents(db, schedule.id, contents);
      }
    });

    updateTransaction();

    // 更新後のスケジュールを返す
    const updated = db.prepare('SELECT * FROM schedules WHERE id = ?').get(schedule.id);
    res.json({ schedule: formatScheduleResponse(db, updated) });
  } catch (err) {
    console.error('全社スケジュール更新エラー:', err);
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

// ============================================================
// 端末個別スケジュール（client）
// ============================================================

/**
 * GET /api/schedules/client/:clientId
 * 端末個別スケジュールを取得する。
 * branch ユーザーは自拠点の端末のみ取得可能。
 * スケジュールが存在しない場合は空のスケジュールを返す。
 *
 * レスポンス (200):
 *   { "schedule": { ... } }
 */
router.get('/client/:clientId', (req, res) => {
  try {
    const { clientId } = req.params;
    const user = req.session.user;
    const db = req.app.locals.db;

    // 端末が存在するか確認
    const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(clientId);
    if (!client) {
      return res.status(404).json({ error: '端末が見つかりません' });
    }

    // branch ユーザーは自拠点の端末のみアクセス可能
    if (user.role === 'branch' && client.office_id !== user.office_id) {
      return res.status(403).json({ error: '自拠点以外の端末のスケジュールにはアクセスできません' });
    }

    // 個別スケジュールを取得
    const schedule = db.prepare(
      "SELECT * FROM schedules WHERE scope = 'client' AND client_id = ?"
    ).get(clientId);

    if (!schedule) {
      // スケジュールが存在しない場合は null を返す
      return res.json({ schedule: null });
    }

    res.json({ schedule: formatScheduleResponse(db, schedule) });
  } catch (err) {
    console.error('端末個別スケジュール取得エラー:', err);
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

/**
 * PUT /api/schedules/client/:clientId
 * 端末個別スケジュールを更新する（存在しない場合は作成する）。
 * branch ユーザーは自拠点の端末のみ更新可能。
 *
 * リクエストボディ:
 *   {
 *     play_start_time: "07:00",
 *     play_end_time: "20:00",
 *     default_duration: 30,
 *     is_active: true,
 *     contents: [{ content_id, display_order, duration_seconds }]
 *   }
 */
router.put('/client/:clientId', (req, res) => {
  try {
    const { clientId } = req.params;
    const { play_start_time, play_end_time, default_duration, is_active, contents } = req.body;
    const user = req.session.user;
    const db = req.app.locals.db;

    // 端末が存在するか確認
    const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(clientId);
    if (!client) {
      return res.status(404).json({ error: '端末が見つかりません' });
    }

    // branch ユーザーは自拠点の端末のみ更新可能
    if (user.role === 'branch' && client.office_id !== user.office_id) {
      return res.status(403).json({ error: '自拠点以外の端末のスケジュールは更新できません' });
    }

    // トランザクションで更新
    const updateTransaction = db.transaction(() => {
      // 既存のスケジュールを検索
      let schedule = db.prepare(
        "SELECT * FROM schedules WHERE scope = 'client' AND client_id = ?"
      ).get(clientId);

      if (schedule) {
        // 既存スケジュールを更新（version をインクリメント）
        const newStartTime = play_start_time || schedule.play_start_time;
        const newEndTime = play_end_time || schedule.play_end_time;
        const newDefaultDuration = default_duration !== undefined ? parseInt(default_duration) : (schedule.default_duration || 30);
        const newActive = is_active !== undefined ? (is_active ? 1 : 0) : schedule.is_active;
        const newVersion = schedule.version + 1;

        db.prepare(`
          UPDATE schedules SET play_start_time = ?, play_end_time = ?, default_duration = ?, is_active = ?,
          version = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?
        `).run(newStartTime, newEndTime, newDefaultDuration, newActive, newVersion, schedule.id);
      } else {
        // 新規スケジュールを作成
        const startTime = play_start_time || '07:00';
        const endTime = play_end_time || '20:00';
        const defDuration = default_duration !== undefined ? parseInt(default_duration) : 30;
        const active = is_active !== undefined ? (is_active ? 1 : 0) : 1;

        const result = db.prepare(
          `INSERT INTO schedules (scope, client_id, play_start_time, play_end_time, default_duration, is_active, version)
           VALUES ('client', ?, ?, ?, ?, ?, 1)`
        ).run(clientId, startTime, endTime, defDuration, active);

        schedule = { id: result.lastInsertRowid };
      }

      // コンテンツが指定されている場合は更新
      if (contents && Array.isArray(contents)) {
        updateScheduleContents(db, schedule.id, contents);
      }

      return schedule.id;
    });

    const scheduleId = updateTransaction();

    // 更新後のスケジュールを返す
    const updated = db.prepare('SELECT * FROM schedules WHERE id = ?').get(scheduleId);
    res.json({ schedule: formatScheduleResponse(db, updated) });
  } catch (err) {
    console.error('端末個別スケジュール更新エラー:', err);
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

module.exports = router;
