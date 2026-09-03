/**
 * @file routes/users.js
 * @description ユーザー管理 API ルーター。
 * admin ロールのみがアクセス可能。ユーザーの CRUD 操作を提供する。
 * 全クエリは req.session.user.company_code で会社単位にフィルタリングされる。
 */

const express = require('express');
const bcrypt = require('bcrypt');
const { requireAuth } = require('../middleware/auth');
const { requireRole } = require('../middleware/rbac');

const router = express.Router();

router.use(requireAuth, requireRole('admin'));

/** GET /api/users — ユーザー一覧（自社のみ） */
router.get('/', (req, res) => {
  try {
    const db = req.app.locals.db;
    const cc = req.session.user.company_code;
    const users = db.prepare(
      'SELECT id, company_code, username, display_name, role, office_id, created_at FROM users WHERE company_code = ? ORDER BY id'
    ).all(cc);
    res.json({ users });
  } catch (err) {
    console.error('ユーザー一覧取得エラー:', err);
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

/** POST /api/users — ユーザー新規作成（自社に追加） */
router.post('/', async (req, res) => {
  try {
    const { username, password, display_name, role, office_id } = req.body;
    const cc = req.session.user.company_code;

    if (!username || !password || !display_name || !role) {
      return res.status(400).json({ error: 'username, password, display_name, role は必須です' });
    }
    if (!['admin', 'hq', 'branch'].includes(role)) {
      return res.status(400).json({ error: 'role は admin, hq, branch のいずれかです' });
    }
    if (role === 'branch' && !office_id) {
      return res.status(400).json({ error: 'branch ロールの場合、office_id は必須です' });
    }

    const db = req.app.locals.db;

    // ユーザー名の重複チェック（全社横断でユニーク）
    const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
    if (existing) {
      return res.status(409).json({ error: 'このユーザー名は既に使用されています' });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const result = db.prepare(
      'INSERT INTO users (company_code, username, password_hash, display_name, role, office_id) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(cc, username, passwordHash, display_name, role, office_id || null);

    const user = db.prepare(
      'SELECT id, company_code, username, display_name, role, office_id, created_at FROM users WHERE id = ?'
    ).get(result.lastInsertRowid);

    res.status(201).json({ user });
  } catch (err) {
    console.error('ユーザー作成エラー:', err);
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

/** PUT /api/users/:id — ユーザー更新（自社のみ） */
router.put('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { display_name, role, office_id, password } = req.body;
    const cc = req.session.user.company_code;
    const db = req.app.locals.db;

    const existing = db.prepare('SELECT * FROM users WHERE id = ? AND company_code = ?').get(id, cc);
    if (!existing) {
      return res.status(404).json({ error: 'ユーザーが見つかりません' });
    }

    if (role && !['admin', 'hq', 'branch'].includes(role)) {
      return res.status(400).json({ error: 'role は admin, hq, branch のいずれかです' });
    }

    const newDisplayName = display_name || existing.display_name;
    const newRole = role || existing.role;
    const newOfficeId = office_id !== undefined ? (office_id || null) : existing.office_id;
    let newPasswordHash = existing.password_hash;
    if (password) {
      newPasswordHash = await bcrypt.hash(password, 10);
    }

    db.prepare(
      'UPDATE users SET display_name = ?, role = ?, office_id = ?, password_hash = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND company_code = ?'
    ).run(newDisplayName, newRole, newOfficeId, newPasswordHash, id, cc);

    const user = db.prepare(
      'SELECT id, company_code, username, display_name, role, office_id, created_at FROM users WHERE id = ?'
    ).get(id);
    res.json({ user });
  } catch (err) {
    console.error('ユーザー更新エラー:', err);
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

/** DELETE /api/users/:id — ユーザー削除（自社のみ、自分自身は不可） */
router.delete('/:id', (req, res) => {
  try {
    const { id } = req.params;
    const cc = req.session.user.company_code;
    const db = req.app.locals.db;

    if (parseInt(id) === req.session.user.id) {
      return res.status(400).json({ error: '自分自身は削除できません' });
    }

    const existing = db.prepare('SELECT id FROM users WHERE id = ? AND company_code = ?').get(id, cc);
    if (!existing) {
      return res.status(404).json({ error: 'ユーザーが見つかりません' });
    }

    db.prepare('DELETE FROM users WHERE id = ? AND company_code = ?').run(id, cc);
    res.json({ status: 'ok' });
  } catch (err) {
    console.error('ユーザー削除エラー:', err);
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

module.exports = router;
