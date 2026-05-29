/**
 * @file middleware/auth.js
 * @description セッション認証ミドルウェア。
 * 管理画面の API エンドポイントで使用し、ログイン済みかどうかを検証する。
 * セッションに user 情報が存在しない場合は 401 Unauthorized を返す。
 */

/**
 * セッション認証を要求するミドルウェア
 * req.session.user が存在しない場合、401 エラーを返す。
 *
 * @param {import('express').Request} req - Express リクエストオブジェクト
 * @param {import('express').Response} res - Express レスポンスオブジェクト
 * @param {import('express').NextFunction} next - 次のミドルウェア
 */
function requireAuth(req, res, next) {
  // セッションにユーザー情報がない場合は未認証
  if (!req.session || !req.session.user) {
    return res.status(401).json({ error: '認証が必要です' });
  }
  next();
}

module.exports = { requireAuth };
