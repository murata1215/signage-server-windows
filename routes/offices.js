/**
 * @file routes/offices.js
 * @description 拠点管理 API ルーター。
 * admin ロールのみがアクセス可能。拠点（営業所）の CRUD 操作を提供する。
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

// すべてのエンドポイントに認証 + admin ロール制限を適用
router.use(requireAuth, requireRole('admin'));

/**
 * GET /api/offices
 * 拠点一覧を取得する。
 *
 * レスポンス (200):
 *   { "offices": [{ id, name, code, created_at }] }
 */
router.get('/', (req, res) => {
  try {
    const db = req.app.locals.db;
    const offices = db.prepare('SELECT * FROM offices ORDER BY id').all();
    res.json({ offices });
  } catch (err) {
    console.error('拠点一覧取得エラー:', err);
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

/**
 * POST /api/offices
 * 新しい拠点を作成する。
 *
 * リクエストボディ:
 *   { name, code }
 *
 * レスポンス (201):
 *   { "office": { id, name, code, created_at } }
 */
router.post('/', (req, res) => {
  try {
    const { name, code } = req.body;

    // 入力値バリデーション
    if (!name || !code) {
      return res.status(400).json({ error: 'name と code は必須です' });
    }

    const db = req.app.locals.db;

    // 拠点コードの重複チェック
    const existing = db.prepare('SELECT id FROM offices WHERE code = ?').get(code);
    if (existing) {
      return res.status(409).json({ error: 'この拠点コードは既に使用されています' });
    }

    // 拠点を挿入
    const result = db.prepare('INSERT INTO offices (name, code) VALUES (?, ?)').run(name, code);

    // 作成した拠点を取得して返す
    const office = db.prepare('SELECT * FROM offices WHERE id = ?').get(result.lastInsertRowid);
    res.status(201).json({ office });
  } catch (err) {
    console.error('拠点作成エラー:', err);
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

/**
 * PUT /api/offices/:id
 * 拠点情報を更新する。
 *
 * リクエストボディ:
 *   { name?, code? }
 *
 * レスポンス (200):
 *   { "office": { id, name, code, created_at } }
 */
router.put('/:id', (req, res) => {
  try {
    const { id } = req.params;
    const { name, code } = req.body;

    const db = req.app.locals.db;

    // 対象拠点が存在するか確認
    const existing = db.prepare('SELECT * FROM offices WHERE id = ?').get(id);
    if (!existing) {
      return res.status(404).json({ error: '拠点が見つかりません' });
    }

    // code が変更される場合、重複チェック
    if (code && code !== existing.code) {
      const duplicate = db.prepare('SELECT id FROM offices WHERE code = ? AND id != ?').get(code, id);
      if (duplicate) {
        return res.status(409).json({ error: 'この拠点コードは既に使用されています' });
      }
    }

    // 更新する値を組み立て
    const newName = name || existing.name;
    const newCode = code || existing.code;

    db.prepare('UPDATE offices SET name = ?, code = ? WHERE id = ?').run(newName, newCode, id);

    // 更新後の拠点を返す
    const office = db.prepare('SELECT * FROM offices WHERE id = ?').get(id);
    res.json({ office });
  } catch (err) {
    console.error('拠点更新エラー:', err);
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

/**
 * DELETE /api/offices/:id
 * 拠点を削除する。関連する端末・ユーザーがある場合は削除できない。
 *
 * レスポンス (200):
 *   { "status": "ok" }
 */
router.delete('/:id', (req, res) => {
  try {
    const { id } = req.params;
    const db = req.app.locals.db;

    // 対象拠点が存在するか確認
    const existing = db.prepare('SELECT id FROM offices WHERE id = ?').get(id);
    if (!existing) {
      return res.status(404).json({ error: '拠点が見つかりません' });
    }

    // 関連する端末が存在するか確認（CASCADE 削除されるが、意図しない削除を防ぐ）
    const clientCount = db.prepare('SELECT COUNT(*) as count FROM clients WHERE office_id = ?').get(id);
    if (clientCount.count > 0) {
      return res.status(400).json({ error: 'この拠点に所属する端末が存在するため削除できません' });
    }

    db.prepare('DELETE FROM offices WHERE id = ?').run(id);
    res.json({ status: 'ok' });
  } catch (err) {
    console.error('拠点削除エラー:', err);
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

module.exports = router;
