/**
 * @file routes/offices.js
 * @description 拠点管理 API ルーター。
 * admin ロールのみがアクセス可能。拠点（営業所）の CRUD 操作を提供する。
 * 全クエリは req.session.user.company_code で会社単位にフィルタリングされる。
 *
 * エンドポイント:
 *   GET    /api/offices      - 拠点一覧
 *   POST   /api/offices      - 拠点新規作成
 *   PUT    /api/offices/:id  - 拠点更新
 *   DELETE /api/offices/:id  - 拠点削除
 */

const express = require('express');
const { requireAuth } = require('../middleware/auth');
const { requireRole } = require('../middleware/rbac');

const router = express.Router();

// 全エンドポイントに認証を適用（GET は全ロール、POST/PUT/DELETE は admin のみ）
router.use(requireAuth);

/**
 * GET /api/offices
 * 拠点一覧を取得する。全ロールがアクセス可能（端末登録のドロップダウン等で使用）。
 */
router.get('/', (req, res) => {
  try {
    const db = req.app.locals.db;
    const cc = req.session.user.company_code;
    const offices = db.prepare('SELECT * FROM offices WHERE company_code = ? ORDER BY id').all(cc);
    res.json({ offices });
  } catch (err) {
    console.error('拠点一覧取得エラー:', err);
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

/**
 * POST /api/offices
 * 新しい拠点を作成する。admin のみ。
 */
router.post('/', requireRole('admin'), (req, res) => {
  try {
    const { name, code } = req.body;
    const cc = req.session.user.company_code;

    if (!name || !code) {
      return res.status(400).json({ error: 'name と code は必須です' });
    }

    const db = req.app.locals.db;

    // 拠点コードの重複チェック（同一会社内で）
    const existing = db.prepare('SELECT id FROM offices WHERE code = ? AND company_code = ?').get(code, cc);
    if (existing) {
      return res.status(409).json({ error: 'この拠点コードは既に使用されています' });
    }

    const result = db.prepare('INSERT INTO offices (company_code, name, code) VALUES (?, ?, ?)').run(cc, name, code);
    const office = db.prepare('SELECT * FROM offices WHERE id = ?').get(result.lastInsertRowid);
    res.status(201).json({ office });
  } catch (err) {
    console.error('拠点作成エラー:', err);
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

/**
 * PUT /api/offices/:id
 * 拠点情報を更新する。admin のみ。
 */
router.put('/:id', requireRole('admin'), (req, res) => {
  try {
    const { id } = req.params;
    const { name, code } = req.body;
    const cc = req.session.user.company_code;
    const db = req.app.locals.db;

    const existing = db.prepare('SELECT * FROM offices WHERE id = ? AND company_code = ?').get(id, cc);
    if (!existing) {
      return res.status(404).json({ error: '拠点が見つかりません' });
    }

    if (code && code !== existing.code) {
      const duplicate = db.prepare('SELECT id FROM offices WHERE code = ? AND id != ? AND company_code = ?').get(code, id, cc);
      if (duplicate) {
        return res.status(409).json({ error: 'この拠点コードは既に使用されています' });
      }
    }

    const newName = name || existing.name;
    const newCode = code || existing.code;

    db.prepare('UPDATE offices SET name = ?, code = ? WHERE id = ? AND company_code = ?').run(newName, newCode, id, cc);
    const office = db.prepare('SELECT * FROM offices WHERE id = ?').get(id);
    res.json({ office });
  } catch (err) {
    console.error('拠点更新エラー:', err);
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

/**
 * DELETE /api/offices/:id
 * 拠点を削除する。admin のみ。
 */
router.delete('/:id', requireRole('admin'), (req, res) => {
  try {
    const { id } = req.params;
    const cc = req.session.user.company_code;
    const db = req.app.locals.db;

    const existing = db.prepare('SELECT id FROM offices WHERE id = ? AND company_code = ?').get(id, cc);
    if (!existing) {
      return res.status(404).json({ error: '拠点が見つかりません' });
    }

    const clientCount = db.prepare('SELECT COUNT(*) as count FROM clients WHERE office_id = ? AND company_code = ?').get(id, cc);
    if (clientCount.count > 0) {
      return res.status(400).json({ error: 'この拠点に所属する端末が存在するため削除できません' });
    }

    // 拠点別スケジュール（scope='office'）が残っている場合も削除を拒否する。
    // schedules.office_id は ON DELETE CASCADE のため、ここでガードしないと
    // 拠点削除と同時に気付かないうちにスケジュールごと消えてしまう。
    const scheduleCount = db.prepare(
      "SELECT COUNT(*) as count FROM schedules WHERE scope = 'office' AND office_id = ? AND company_code = ?"
    ).get(id, cc);
    if (scheduleCount.count > 0) {
      return res.status(400).json({ error: 'この拠点には拠点別スケジュールが設定されているため削除できません' });
    }

    db.prepare('DELETE FROM offices WHERE id = ? AND company_code = ?').run(id, cc);
    res.json({ status: 'ok' });
  } catch (err) {
    console.error('拠点削除エラー:', err);
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

module.exports = router;
