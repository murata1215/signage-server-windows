/**
 * @file routes/users.js
 * @description ユーザー管理 API ルーター。
 * admin ロールのみがアクセス可能。ユーザーの CRUD 操作を提供する。
 *
 * エンドポイント:
 *   GET    /api/users      - ユーザー一覧
 *   POST   /api/users      - ユーザー新規作成
 *   PUT    /api/users/:id  - ユーザー更新
 *   DELETE /api/users/:id  - ユーザー削除
 */

const express = require('express');
const bcrypt = require('bcrypt');
const { requireAuth } = require('../middleware/auth');
const { requireRole } = require('../middleware/rbac');

const router = express.Router();

// すべてのエンドポイントに認証 + admin ロール制限を適用
router.use(requireAuth, requireRole('admin'));

/**
 * GET /api/users
 * ユーザー一覧を取得する。パスワードハッシュは含まない。
 *
 * レスポンス (200):
 *   { "users": [{ id, username, display_name, role, office_id, created_at }] }
 */
router.get('/', (req, res) => {
  try {
    const db = req.app.locals.db;
    const users = db.prepare(
      'SELECT id, username, display_name, role, office_id, created_at FROM users ORDER BY id'
    ).all();
    res.json({ users });
  } catch (err) {
    console.error('ユーザー一覧取得エラー:', err);
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

/**
 * POST /api/users
 * 新しいユーザーを作成する。
 *
 * リクエストボディ:
 *   { username, password, display_name, role, office_id? }
 *
 * レスポンス (201):
 *   { "user": { id, username, display_name, role, office_id, created_at } }
 */
router.post('/', async (req, res) => {
  try {
    const { username, password, display_name, role, office_id } = req.body;

    // 入力値バリデーション
    if (!username || !password || !display_name || !role) {
      return res.status(400).json({ error: 'username, password, display_name, role は必須です' });
    }

    // ロールの妥当性チェック
    if (!['admin', 'hq', 'branch'].includes(role)) {
      return res.status(400).json({ error: 'role は admin, hq, branch のいずれかです' });
    }

    // branch ロールの場合、office_id は必須
    if (role === 'branch' && !office_id) {
      return res.status(400).json({ error: 'branch ロールの場合、office_id は必須です' });
    }

    const db = req.app.locals.db;

    // ユーザー名の重複チェック
    const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
    if (existing) {
      return res.status(409).json({ error: 'このユーザー名は既に使用されています' });
    }

    // パスワードを bcrypt でハッシュ化
    const passwordHash = await bcrypt.hash(password, 10);

    // ユーザーを挿入
    const result = db.prepare(
      'INSERT INTO users (username, password_hash, display_name, role, office_id) VALUES (?, ?, ?, ?, ?)'
    ).run(username, passwordHash, display_name, role, office_id || null);

    // 作成したユーザーを取得して返す
    const user = db.prepare(
      'SELECT id, username, display_name, role, office_id, created_at FROM users WHERE id = ?'
    ).get(result.lastInsertRowid);

    res.status(201).json({ user });
  } catch (err) {
    console.error('ユーザー作成エラー:', err);
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

/**
 * PUT /api/users/:id
 * 既存ユーザーの情報を更新する。パスワード変更も可能。
 *
 * リクエストボディ:
 *   { display_name?, role?, office_id?, password? }
 *
 * レスポンス (200):
 *   { "user": { id, username, display_name, role, office_id, created_at } }
 */
router.put('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { display_name, role, office_id, password } = req.body;

    const db = req.app.locals.db;

    // 対象ユーザーが存在するか確認
    const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    if (!existing) {
      return res.status(404).json({ error: 'ユーザーが見つかりません' });
    }

    // ロールが指定された場合の妥当性チェック
    if (role && !['admin', 'hq', 'branch'].includes(role)) {
      return res.status(400).json({ error: 'role は admin, hq, branch のいずれかです' });
    }

    // 更新する値を組み立て（指定されていないフィールドは既存値を使用）
    const newDisplayName = display_name || existing.display_name;
    const newRole = role || existing.role;
    const newOfficeId = office_id !== undefined ? (office_id || null) : existing.office_id;

    // パスワードが指定された場合はハッシュ化
    let newPasswordHash = existing.password_hash;
    if (password) {
      newPasswordHash = await bcrypt.hash(password, 10);
    }

    // ユーザーを更新
    db.prepare(
      'UPDATE users SET display_name = ?, role = ?, office_id = ?, password_hash = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
    ).run(newDisplayName, newRole, newOfficeId, newPasswordHash, id);

    // 更新後のユーザーを返す
    const user = db.prepare(
      'SELECT id, username, display_name, role, office_id, created_at FROM users WHERE id = ?'
    ).get(id);

    res.json({ user });
  } catch (err) {
    console.error('ユーザー更新エラー:', err);
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

/**
 * DELETE /api/users/:id
 * ユーザーを削除する。自分自身は削除できない。
 *
 * レスポンス (200):
 *   { "status": "ok" }
 */
router.delete('/:id', (req, res) => {
  try {
    const { id } = req.params;
    const db = req.app.locals.db;

    // 自分自身の削除を防止
    if (parseInt(id) === req.session.user.id) {
      return res.status(400).json({ error: '自分自身は削除できません' });
    }

    // 対象ユーザーが存在するか確認
    const existing = db.prepare('SELECT id FROM users WHERE id = ?').get(id);
    if (!existing) {
      return res.status(404).json({ error: 'ユーザーが見つかりません' });
    }

    db.prepare('DELETE FROM users WHERE id = ?').run(id);
    res.json({ status: 'ok' });
  } catch (err) {
    console.error('ユーザー削除エラー:', err);
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

module.exports = router;
