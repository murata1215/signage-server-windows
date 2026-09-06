/**
 * @file routes/clients.js
 * @description 端末管理 API ルーター。
 * 全クエリは req.session.user.company_code で会社単位にフィルタリングされる。
 *
 * RBAC:
 *   admin/hq: 自社全拠点の端末を管理可能
 *   branch: 自拠点の端末のみ管理可能
 */

const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const config = require('../config');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

/**
 * 指定チャネルディレクトリ（dev/prod）の version.json を読み込み、
 * バージョン情報 + ファイル最終更新日時を返す。存在しない場合は null。
 * @param {string} dir
 * @returns {{ version_code: number, version_name: string, updated_at: string } | null}
 */
function readAndroidChannelInfo(dir) {
  const versionFile = path.join(dir, 'version.json');
  if (!fs.existsSync(versionFile)) return null;
  try {
    const data = JSON.parse(fs.readFileSync(versionFile, 'utf-8'));
    const stat = fs.statSync(versionFile);
    return {
      version_code: data.version_code,
      version_name: data.version_name,
      updated_at: stat.mtime.toISOString()
    };
  } catch (e) {
    return null;
  }
}

/**
 * GET /api/clients/android-channel-status
 * 管理画面上部の「Androidチャネル状況」パネル用データ。
 * dev/prod それぞれの version.json の内容と最終更新日時を返す。
 */
router.get('/android-channel-status', (req, res) => {
  try {
    const androidDir = path.join(config.uploadDir, 'android');
    res.json({
      dev: readAndroidChannelInfo(path.join(androidDir, 'dev')),
      prod: readAndroidChannelInfo(path.join(androidDir, 'prod'))
    });
  } catch (err) {
    console.error('Android チャネル状況取得エラー:', err);
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

/** GET /api/clients — 端末一覧（自社のみ） */
router.get('/', (req, res) => {
  try {
    const db = req.app.locals.db;
    const user = req.session.user;
    const cc = user.company_code;

    let clients;
    if (user.role === 'branch') {
      clients = db.prepare(
        'SELECT * FROM clients WHERE office_id = ? AND company_code = ? ORDER BY id'
      ).all(user.office_id, cc);
    } else {
      clients = db.prepare('SELECT * FROM clients WHERE company_code = ? ORDER BY id').all(cc);
    }

    res.json({ clients });
  } catch (err) {
    console.error('端末一覧取得エラー:', err);
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

/** POST /api/clients — 端末新規作成（自社に追加） */
router.post('/', (req, res) => {
  try {
    const { name, office_id, is_active, is_dev } = req.body;
    const user = req.session.user;
    const cc = user.company_code;

    if (!name) {
      return res.status(400).json({ error: 'name は必須です' });
    }
    if (office_id && user.role === 'branch' && parseInt(office_id) !== user.office_id) {
      return res.status(403).json({ error: '自拠点以外の端末は作成できません' });
    }
    // is_dev（Android アップデートチャネル）の変更は admin/hq ロール限定。
    // branch ロールが is_dev を指定してきても無視する（本番機への誤配信防止）。
    if (is_dev !== undefined && user.role === 'branch') {
      return res.status(403).json({ error: 'チャネル設定は admin/hq のみ変更できます' });
    }

    const db = req.app.locals.db;

    // office_id が指定された場合のみ存在チェック
    if (office_id) {
      const office = db.prepare('SELECT id FROM offices WHERE id = ? AND company_code = ?').get(office_id, cc);
      if (!office) {
        return res.status(400).json({ error: '指定された拠点が存在しません' });
      }
    }

    const clientKey = crypto.randomUUID();
    const activeFlag = is_active !== undefined ? (is_active ? 1 : 0) : 1;
    const devFlag = is_dev !== undefined ? (is_dev ? 1 : 0) : 0;
    const result = db.prepare(
      'INSERT INTO clients (company_code, name, client_key, office_id, is_active, is_dev) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(cc, name, clientKey, office_id || null, activeFlag, devFlag);

    const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(result.lastInsertRowid);
    res.status(201).json({ client });
  } catch (err) {
    console.error('端末作成エラー:', err);
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

/** PUT /api/clients/:id — 端末更新（自社のみ） */
router.put('/:id', (req, res) => {
  try {
    const { id } = req.params;
    const { name, is_active, is_dev, office_id } = req.body;
    const user = req.session.user;
    const cc = user.company_code;
    const db = req.app.locals.db;

    const existing = db.prepare('SELECT * FROM clients WHERE id = ? AND company_code = ?').get(id, cc);
    if (!existing) {
      return res.status(404).json({ error: '端末が見つかりません' });
    }
    if (user.role === 'branch' && existing.office_id !== user.office_id) {
      return res.status(403).json({ error: '自拠点以外の端末は更新できません' });
    }
    // is_dev（Android アップデートチャネル）の変更は admin/hq ロール限定。
    // branch ユーザーの誤操作で本番ディスプレイに未検証コードが飛ぶことを防ぐ。
    if (is_dev !== undefined && user.role === 'branch') {
      return res.status(403).json({ error: 'チャネル設定は admin/hq のみ変更できます' });
    }
    // 端末の拠点再割り当て（2026-09-06〜）は admin/hq ロール限定。
    // branch が自拠点から他拠点へ端末を持ち出せると運用が管理不能になるため。
    if (office_id !== undefined && user.role === 'branch') {
      return res.status(403).json({ error: '拠点の変更は admin/hq のみ行えます' });
    }

    let newOfficeId = existing.office_id;
    if (office_id !== undefined) {
      if (office_id === null) {
        return res.status(400).json({ error: '拠点を未割当にすることはできません' });
      }
      const office = db.prepare('SELECT id FROM offices WHERE id = ? AND company_code = ?').get(office_id, cc);
      if (!office) {
        return res.status(400).json({ error: '指定された拠点が存在しません' });
      }
      newOfficeId = parseInt(office_id, 10);
    }

    const newName = name || existing.name;
    const newActive = is_active !== undefined ? (is_active ? 1 : 0) : existing.is_active;
    const newDev = is_dev !== undefined ? (is_dev ? 1 : 0) : existing.is_dev;
    const officeChanged = newOfficeId !== existing.office_id;

    const updateTransaction = db.transaction(() => {
      db.prepare('UPDATE clients SET name = ?, is_active = ?, is_dev = ?, office_id = ? WHERE id = ? AND company_code = ?')
        .run(newName, newActive, newDev, newOfficeId, id, cc);
      // 拠点を移動した場合、移動先の拠点スケジュールの version が移動元より低いと
      // player.js の version 合計が減少し得るため、schedule_epoch を +1 して吸収する
      // （player.js のラチェットが served_version との比較で最終的な単調増加を保証する）。
      if (officeChanged) {
        db.prepare('UPDATE clients SET schedule_epoch = schedule_epoch + 1 WHERE id = ?').run(id);
      }
    });
    updateTransaction();

    const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(id);
    res.json({ client });
  } catch (err) {
    console.error('端末更新エラー:', err);
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

/** DELETE /api/clients/:id — 端末削除（自社のみ） */
router.delete('/:id', (req, res) => {
  try {
    const { id } = req.params;
    const user = req.session.user;
    const cc = user.company_code;
    const db = req.app.locals.db;

    const existing = db.prepare('SELECT * FROM clients WHERE id = ? AND company_code = ?').get(id, cc);
    if (!existing) {
      return res.status(404).json({ error: '端末が見つかりません' });
    }
    if (user.role === 'branch' && existing.office_id !== user.office_id) {
      return res.status(403).json({ error: '自拠点以外の端末は削除できません' });
    }

    db.prepare('DELETE FROM clients WHERE id = ? AND company_code = ?').run(id, cc);
    res.json({ status: 'ok' });
  } catch (err) {
    console.error('端末削除エラー:', err);
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

/** PUT /api/clients/:id/unassign — 割当解除（last_seen_at を NULL にリセット） */
router.put('/:id/unassign', (req, res) => {
  try {
    const { id } = req.params;
    const cc = req.session.user.company_code;
    const db = req.app.locals.db;

    const existing = db.prepare('SELECT * FROM clients WHERE id = ? AND company_code = ?').get(id, cc);
    if (!existing) {
      return res.status(404).json({ error: '端末が見つかりません' });
    }

    // last_seen_at を NULL にリセット → 未割当状態に戻す
    db.prepare('UPDATE clients SET last_seen_at = NULL WHERE id = ? AND company_code = ?').run(id, cc);
    const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(id);
    res.json({ status: 'ok', client });
  } catch (err) {
    console.error('割当解除エラー:', err);
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

module.exports = router;
