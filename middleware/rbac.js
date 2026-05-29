/**
 * @file middleware/rbac.js
 * @description ロールベースアクセス制御（RBAC）ミドルウェア。
 * ユーザーのロールに基づいてアクセスを制限する。
 *
 * ロール定義:
 *   admin  - システム全体の管理権限（ユーザー管理・拠点管理を含む）
 *   hq     - 本社権限。全社スケジュール・全端末を管理
 *   branch - 拠点管理者。自拠点のリソースのみアクセス可能
 */

/**
 * 指定されたロールのいずれかを持つユーザーのみアクセスを許可するミドルウェア
 * requireAuth の後に使用すること（req.session.user が存在する前提）。
 *
 * @param {...string} roles - 許可するロール（'admin', 'hq', 'branch'）
 * @returns {import('express').RequestHandler} Express ミドルウェア関数
 *
 * @example
 * // admin のみアクセス可能
 * router.get('/api/users', requireAuth, requireRole('admin'), handler);
 *
 * @example
 * // admin と hq がアクセス可能
 * router.get('/api/schedules/global', requireAuth, requireRole('admin', 'hq'), handler);
 */
function requireRole(...roles) {
  return (req, res, next) => {
    // セッションのユーザー情報からロールを取得
    const userRole = req.session.user.role;

    // 指定されたロールに含まれているかチェック
    if (!roles.includes(userRole)) {
      return res.status(403).json({ error: 'アクセス権限がありません' });
    }
    next();
  };
}

module.exports = { requireRole };
