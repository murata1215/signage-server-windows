/**
 * @file routes/schedules.js
 * @description スケジュール管理 API ルーター。
 * 全クエリは req.session.user.company_code で会社単位にフィルタリングされる。
 *
 * RBAC:
 *   全社スケジュール（global）: admin/hq のみ
 *   拠点別スケジュール（office）: admin/hq は全拠点、branch は自拠点のみ（2026-09-06〜）
 *   個別スケジュール（client）: admin/hq は全端末、branch は自拠点端末のみ
 */

const express = require('express');
const { requireAuth } = require('../middleware/auth');
const { requireRole } = require('../middleware/rbac');

const router = express.Router();
router.use(requireAuth);

/**
 * スケジュールとそのコンテンツ一覧をレスポンス用に整形する共通関数
 */
function formatScheduleResponse(db, schedule) {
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
    office_id: schedule.office_id,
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
 * company_code を含めて INSERT する。
 */
function updateScheduleContents(db, scheduleId, contents, companyCode) {
  db.prepare('DELETE FROM schedule_contents WHERE schedule_id = ?').run(scheduleId);

  const insertStmt = db.prepare(
    'INSERT INTO schedule_contents (company_code, schedule_id, content_id, display_order, duration_seconds, valid_from, valid_to) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  const insertRuleStmt = db.prepare(
    'INSERT INTO schedule_content_time_rules (company_code, schedule_content_id, time_start, time_end, duration_seconds) VALUES (?, ?, ?, ?, ?)'
  );

  for (const item of contents) {
    const validFrom = item.valid_from || null;
    const validTo = item.valid_to || null;
    const result = insertStmt.run(companyCode, scheduleId, item.content_id, item.display_order, item.duration_seconds, validFrom, validTo);
    const scId = result.lastInsertRowid;

    if (item.time_rules && Array.isArray(item.time_rules)) {
      for (const rule of item.time_rules) {
        insertRuleStmt.run(companyCode, scId, rule.time_start, rule.time_end, rule.duration_seconds);
      }
    }
  }
}

// ============================================================
// 全社スケジュール（global）
// ============================================================

/** GET /api/schedules/global — 全社共通スケジュール取得（自社のみ） */
router.get('/global', requireRole('admin', 'hq'), (req, res) => {
  try {
    const db = req.app.locals.db;
    const cc = req.session.user.company_code;

    const schedule = db.prepare("SELECT * FROM schedules WHERE scope = 'global' AND company_code = ?").get(cc);
    if (!schedule) {
      return res.status(404).json({ error: '全社スケジュールが見つかりません' });
    }

    res.json({ schedule: formatScheduleResponse(db, schedule) });
  } catch (err) {
    console.error('全社スケジュール取得エラー:', err);
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

/** PUT /api/schedules/global — 全社共通スケジュール更新（自社のみ） */
router.put('/global', requireRole('admin', 'hq'), (req, res) => {
  try {
    const { play_start_time, play_end_time, default_duration, is_active, contents } = req.body;
    const db = req.app.locals.db;
    const cc = req.session.user.company_code;

    const schedule = db.prepare("SELECT * FROM schedules WHERE scope = 'global' AND company_code = ?").get(cc);
    if (!schedule) {
      return res.status(404).json({ error: '全社スケジュールが見つかりません' });
    }

    const updateTransaction = db.transaction(() => {
      const newStartTime = play_start_time || schedule.play_start_time;
      const newEndTime = play_end_time || schedule.play_end_time;
      const newDefaultDuration = default_duration !== undefined ? parseInt(default_duration) : (schedule.default_duration || 30);
      const newActive = is_active !== undefined ? (is_active ? 1 : 0) : schedule.is_active;
      const newVersion = schedule.version + 1;

      db.prepare(`
        UPDATE schedules SET play_start_time = ?, play_end_time = ?, default_duration = ?, is_active = ?,
        version = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND company_code = ?
      `).run(newStartTime, newEndTime, newDefaultDuration, newActive, newVersion, schedule.id, cc);

      if (contents && Array.isArray(contents)) {
        updateScheduleContents(db, schedule.id, contents, cc);
      }
    });

    updateTransaction();

    const updated = db.prepare('SELECT * FROM schedules WHERE id = ?').get(schedule.id);
    res.json({ schedule: formatScheduleResponse(db, updated) });
  } catch (err) {
    console.error('全社スケジュール更新エラー:', err);
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

// ============================================================
// 拠点別スケジュール（office） — 2026-09-06〜
// ============================================================
// RBAC: admin/hq は全拠点、branch は自拠点のみ（他拠点は403）

/** GET /api/schedules/office/:officeId — 拠点別スケジュール取得（自社のみ） */
router.get('/office/:officeId', (req, res) => {
  try {
    const { officeId } = req.params;
    const user = req.session.user;
    const cc = user.company_code;
    const db = req.app.locals.db;

    const office = db.prepare('SELECT * FROM offices WHERE id = ? AND company_code = ?').get(officeId, cc);
    if (!office) {
      return res.status(404).json({ error: '拠点が見つかりません' });
    }
    if (user.role === 'branch' && Number(officeId) !== user.office_id) {
      return res.status(403).json({ error: '自拠点以外のスケジュールにはアクセスできません' });
    }

    const schedule = db.prepare(
      "SELECT * FROM schedules WHERE scope = 'office' AND office_id = ? AND company_code = ?"
    ).get(officeId, cc);

    if (!schedule) {
      return res.json({ schedule: null });
    }

    res.json({ schedule: formatScheduleResponse(db, schedule) });
  } catch (err) {
    console.error('拠点別スケジュール取得エラー:', err);
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

/** PUT /api/schedules/office/:officeId — 拠点別スケジュール更新（自社のみ） */
router.put('/office/:officeId', (req, res) => {
  try {
    const { officeId } = req.params;
    const { play_start_time, play_end_time, default_duration, is_active, contents } = req.body;
    const user = req.session.user;
    const cc = user.company_code;
    const db = req.app.locals.db;

    const office = db.prepare('SELECT * FROM offices WHERE id = ? AND company_code = ?').get(officeId, cc);
    if (!office) {
      return res.status(404).json({ error: '拠点が見つかりません' });
    }
    if (user.role === 'branch' && Number(officeId) !== user.office_id) {
      return res.status(403).json({ error: '自拠点以外のスケジュールは更新できません' });
    }

    const updateTransaction = db.transaction(() => {
      let schedule = db.prepare(
        "SELECT * FROM schedules WHERE scope = 'office' AND office_id = ? AND company_code = ?"
      ).get(officeId, cc);

      if (schedule) {
        const newStartTime = play_start_time || schedule.play_start_time;
        const newEndTime = play_end_time || schedule.play_end_time;
        const newDefaultDuration = default_duration !== undefined ? parseInt(default_duration) : (schedule.default_duration || 30);
        const newActive = is_active !== undefined ? (is_active ? 1 : 0) : schedule.is_active;
        const newVersion = schedule.version + 1;

        db.prepare(`
          UPDATE schedules SET play_start_time = ?, play_end_time = ?, default_duration = ?, is_active = ?,
          version = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND company_code = ?
        `).run(newStartTime, newEndTime, newDefaultDuration, newActive, newVersion, schedule.id, cc);
      } else {
        // 新規スケジュール作成（company_code を含める）
        const startTime = play_start_time || '07:00';
        const endTime = play_end_time || '20:00';
        const defDuration = default_duration !== undefined ? parseInt(default_duration) : 30;
        const active = is_active !== undefined ? (is_active ? 1 : 0) : 1;

        const result = db.prepare(
          `INSERT INTO schedules (company_code, scope, office_id, play_start_time, play_end_time, default_duration, is_active, version)
           VALUES (?, 'office', ?, ?, ?, ?, ?, 1)`
        ).run(cc, officeId, startTime, endTime, defDuration, active);

        schedule = { id: result.lastInsertRowid };
      }

      if (contents && Array.isArray(contents)) {
        updateScheduleContents(db, schedule.id, contents, cc);
      }

      return schedule.id;
    });

    const scheduleId = updateTransaction();
    const updated = db.prepare('SELECT * FROM schedules WHERE id = ?').get(scheduleId);
    res.json({ schedule: formatScheduleResponse(db, updated) });
  } catch (err) {
    console.error('拠点別スケジュール更新エラー:', err);
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

// ============================================================
// 端末個別スケジュール（client）
// ============================================================

/** GET /api/schedules/client/:clientId — 端末個別スケジュール取得（自社のみ） */
router.get('/client/:clientId', (req, res) => {
  try {
    const { clientId } = req.params;
    const user = req.session.user;
    const cc = user.company_code;
    const db = req.app.locals.db;

    const client = db.prepare('SELECT * FROM clients WHERE id = ? AND company_code = ?').get(clientId, cc);
    if (!client) {
      return res.status(404).json({ error: '端末が見つかりません' });
    }
    if (user.role === 'branch' && client.office_id !== user.office_id) {
      return res.status(403).json({ error: '自拠点以外の端末のスケジュールにはアクセスできません' });
    }

    const schedule = db.prepare(
      "SELECT * FROM schedules WHERE scope = 'client' AND client_id = ? AND company_code = ?"
    ).get(clientId, cc);

    if (!schedule) {
      return res.json({ schedule: null });
    }

    res.json({ schedule: formatScheduleResponse(db, schedule) });
  } catch (err) {
    console.error('端末個別スケジュール取得エラー:', err);
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

/** PUT /api/schedules/client/:clientId — 端末個別スケジュール更新（自社のみ） */
router.put('/client/:clientId', (req, res) => {
  try {
    const { clientId } = req.params;
    const { play_start_time, play_end_time, default_duration, is_active, contents } = req.body;
    const user = req.session.user;
    const cc = user.company_code;
    const db = req.app.locals.db;

    const client = db.prepare('SELECT * FROM clients WHERE id = ? AND company_code = ?').get(clientId, cc);
    if (!client) {
      return res.status(404).json({ error: '端末が見つかりません' });
    }
    if (user.role === 'branch' && client.office_id !== user.office_id) {
      return res.status(403).json({ error: '自拠点以外の端末のスケジュールは更新できません' });
    }

    const updateTransaction = db.transaction(() => {
      let schedule = db.prepare(
        "SELECT * FROM schedules WHERE scope = 'client' AND client_id = ? AND company_code = ?"
      ).get(clientId, cc);

      if (schedule) {
        const newStartTime = play_start_time || schedule.play_start_time;
        const newEndTime = play_end_time || schedule.play_end_time;
        const newDefaultDuration = default_duration !== undefined ? parseInt(default_duration) : (schedule.default_duration || 30);
        const newActive = is_active !== undefined ? (is_active ? 1 : 0) : schedule.is_active;
        const newVersion = schedule.version + 1;

        db.prepare(`
          UPDATE schedules SET play_start_time = ?, play_end_time = ?, default_duration = ?, is_active = ?,
          version = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND company_code = ?
        `).run(newStartTime, newEndTime, newDefaultDuration, newActive, newVersion, schedule.id, cc);
      } else {
        // 新規スケジュール作成（company_code を含める）
        const startTime = play_start_time || '07:00';
        const endTime = play_end_time || '20:00';
        const defDuration = default_duration !== undefined ? parseInt(default_duration) : 30;
        const active = is_active !== undefined ? (is_active ? 1 : 0) : 1;

        const result = db.prepare(
          `INSERT INTO schedules (company_code, scope, client_id, play_start_time, play_end_time, default_duration, is_active, version)
           VALUES (?, 'client', ?, ?, ?, ?, ?, 1)`
        ).run(cc, clientId, startTime, endTime, defDuration, active);

        schedule = { id: result.lastInsertRowid };
      }

      if (contents && Array.isArray(contents)) {
        updateScheduleContents(db, schedule.id, contents, cc);
      }

      return schedule.id;
    });

    const scheduleId = updateTransaction();
    const updated = db.prepare('SELECT * FROM schedules WHERE id = ?').get(scheduleId);
    res.json({ schedule: formatScheduleResponse(db, updated) });
  } catch (err) {
    console.error('端末個別スケジュール更新エラー:', err);
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

module.exports = router;
