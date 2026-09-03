/**
 * @file routes/auth.js
 * @description 認証 API ルーター。
 * ログイン・ログアウト・現在のユーザー情報取得を提供する。
 *
 * エンドポイント:
 *   POST /api/auth/login  - ログイン（認証不要）
 *   POST /api/auth/logout - ログアウト（認証必要）
 *   GET  /api/auth/me     - 現在のユーザー情報（認証必要）
 */

const express = require('express');
const bcrypt = require('bcrypt');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

/**
 * POST /api/auth/login
 * ユーザー名とパスワードで認証し、セッションを開始する。
 *
 * リクエストボディ:
 *   { "username": "admin", "password": "admin" }
 *
 * 成功レスポンス (200):
 *   { "user": { id, username, display_name, role, office_id } }
 *
 * 失敗レスポンス (401):
 *   { "error": "ユーザー名またはパスワードが正しくありません" }
 */
router.post('/login', async (req, res) => {
  try {
    const { username, password } = req.body;

    // 入力値バリデーション
    if (!username || !password) {
      return res.status(400).json({ error: 'ユーザー名とパスワードは必須です' });
    }

    const db = req.app.locals.db;

    // ユーザー名でユーザーを検索
    const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);

    // ユーザーが存在しない場合
    if (!user) {
      return res.status(401).json({ error: 'ユーザー名またはパスワードが正しくありません' });
    }

    // パスワードを bcrypt で検証
    const isValid = await bcrypt.compare(password, user.password_hash);
    if (!isValid) {
      return res.status(401).json({ error: 'ユーザー名またはパスワードが正しくありません' });
    }

    // セッションにユーザー情報を保存（パスワードハッシュは含めない）
    // セッションに company_code を含めることで、以降の全 API で会社単位のデータ絞り込みに使用する
    const sessionUser = {
      id: user.id,
      company_code: user.company_code,
      username: user.username,
      display_name: user.display_name,
      role: user.role,
      office_id: user.office_id
    };
    req.session.user = sessionUser;

    res.json({ user: sessionUser });
  } catch (err) {
    console.error('ログインエラー:', err);
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

/**
 * POST /api/auth/logout
 * セッションを破棄してログアウトする。
 *
 * 成功レスポンス (200):
 *   { "status": "ok" }
 */
router.post('/logout', requireAuth, (req, res) => {
  req.session.destroy((err) => {
    if (err) {
      console.error('ログアウトエラー:', err);
      return res.status(500).json({ error: 'ログアウトに失敗しました' });
    }
    res.json({ status: 'ok' });
  });
});

/**
 * GET /api/auth/me
 * 現在ログインしているユーザーの情報を返す。
 *
 * 成功レスポンス (200):
 *   { "user": { id, username, display_name, role, office_id } }
 */
router.get('/me', requireAuth, (req, res) => {
  res.json({ user: req.session.user });
});

module.exports = router;
