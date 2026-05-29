/**
 * @file routes/clients.js
 * @description 端末管理 API ルーター。
 * クライアント端末（サイネージディスプレイ）の CRUD 操作を提供する。
 *
 * RBAC:
 *   admin/hq: 全拠点の端末を管理可能
 *   branch: 自拠点の端末のみ管理可能
 *
 * エンドポイント:
 *   GET    /api/clients      - 端末一覧
 *   POST   /api/clients      - 端末新規作成
 *   PUT    /api/clients/:id  - 端末更新
 *   DELETE /api/clients/:id  - 端末削除
 */

const express = require('express');
const crypto = require('crypto');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

// すべてのエンドポイントに認証を適用
router.use(requireAuth);

/**
 * GET /api/clients
 * 端末一覧を取得する。
 * branch ユーザーは自拠点の端末のみ取得可能。
 *
 * レスポンス (200):
 *   { "clients": [{ id, name, client_key, office_id, is_active, last_seen_at, created_at }] }
 */
router.get('/', (req, res) => {
  try {
    const db = req.app.locals.db;
    const user = req.session.user;

    let clients;
    if (user.role === 'branch') {
      // branch ユーザーは自拠点の端末のみ取得
      clients = db.prepare(
        'SELECT * FROM clients WHERE office_id = ? ORDER BY id'
      ).all(user.office_id);
    } else {
      // admin/hq は全端末を取得
      clients = db.prepare('SELECT * FROM clients ORDER BY id').all();
    }

    res.json({ clients });
  } catch (err) {
    console.error('端末一覧取得エラー:', err);
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

/**
 * POST /api/clients
 * 新しい端末を作成する。client_key は UUID で自動生成される。
 * branch ユーザーは自拠点の端末のみ作成可能。
 *
 * リクエストボディ:
 *   { name, office_id, is_active? }
 *
 * レスポンス (201):
 *   { "client": { id, name, client_key, office_id, is_active, last_seen_at, created_at } }
 */
router.post('/', (req, res) => {
  try {
    const { name, office_id, is_active } = req.body;
    const user = req.session.user;

    // 入力値バリデーション
    if (!name || !office_id) {
      return res.status(400).json({ error: 'name と office_id は必須です' });
    }

    // branch ユーザーは自拠点の端末のみ作成可能
    if (user.role === 'branch' && parseInt(office_id) !== user.office_id) {
      return res.status(403).json({ error: '自拠点以外の端末は作成できません' });
    }

    const db = req.app.locals.db;

    // office_id の存在チェック
    const office = db.prepare('SELECT id FROM offices WHERE id = ?').get(office_id);
    if (!office) {
      return res.status(400).json({ error: '指定された拠点が存在しません' });
    }

    // UUID を自動生成（client_key として使用）
    const clientKey = crypto.randomUUID();

    // 端末を挿入
    const activeFlag = is_active !== undefined ? (is_active ? 1 : 0) : 1;
    const result = db.prepare(
      'INSERT INTO clients (name, client_key, office_id, is_active) VALUES (?, ?, ?, ?)'
    ).run(name, clientKey, office_id, activeFlag);

    // 作成した端末を取得して返す
    const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(result.lastInsertRowid);
    res.status(201).json({ client });
  } catch (err) {
    console.error('端末作成エラー:', err);
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

/**
 * PUT /api/clients/:id
 * 端末情報を更新する。client_key は変更不可。
 * branch ユーザーは自拠点の端末のみ更新可能。
 *
 * リクエストボディ:
 *   { name?, is_active? }
 *
 * レスポンス (200):
 *   { "client": { id, name, client_key, office_id, is_active, last_seen_at, created_at } }
 */
router.put('/:id', (req, res) => {
  try {
    const { id } = req.params;
    const { name, is_active } = req.body;
    const user = req.session.user;

    const db = req.app.locals.db;

    // 対象端末が存在するか確認
    const existing = db.prepare('SELECT * FROM clients WHERE id = ?').get(id);
    if (!existing) {
      return res.status(404).json({ error: '端末が見つかりません' });
    }

    // branch ユーザーは自拠点の端末のみ更新可能
    if (user.role === 'branch' && existing.office_id !== user.office_id) {
      return res.status(403).json({ error: '自拠点以外の端末は更新できません' });
    }

    // 更新する値を組み立て
    const newName = name || existing.name;
    const newActive = is_active !== undefined ? (is_active ? 1 : 0) : existing.is_active;

    db.prepare(
      'UPDATE clients SET name = ?, is_active = ? WHERE id = ?'
    ).run(newName, newActive, id);

    // 更新後の端末を返す
    const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(id);
    res.json({ client });
  } catch (err) {
    console.error('端末更新エラー:', err);
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

/**
 * DELETE /api/clients/:id
 * 端末を削除する。関連するスケジュールも CASCADE で削除される。
 * branch ユーザーは自拠点の端末のみ削除可能。
 *
 * レスポンス (200):
 *   { "status": "ok" }
 */
router.delete('/:id', (req, res) => {
  try {
    const { id } = req.params;
    const user = req.session.user;

    const db = req.app.locals.db;

    // 対象端末が存在するか確認
    const existing = db.prepare('SELECT * FROM clients WHERE id = ?').get(id);
    if (!existing) {
      return res.status(404).json({ error: '端末が見つかりません' });
    }

    // branch ユーザーは自拠点の端末のみ削除可能
    if (user.role === 'branch' && existing.office_id !== user.office_id) {
      return res.status(403).json({ error: '自拠点以外の端末は削除できません' });
    }

    db.prepare('DELETE FROM clients WHERE id = ?').run(id);
    res.json({ status: 'ok' });
  } catch (err) {
    console.error('端末削除エラー:', err);
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

module.exports = router;
