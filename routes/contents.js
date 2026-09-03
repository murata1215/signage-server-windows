/**
 * @file routes/contents.js
 * @description コンテンツ管理 API ルーター。
 * PDF ファイルアップロード・Web URL 登録などのコンテンツ CRUD を提供する。
 * 認証済みユーザー（admin/hq/branch）がアクセス可能。
 *
 * エンドポイント:
 *   GET    /api/contents          - コンテンツ一覧
 *   POST   /api/contents          - コンテンツ新規作成（PDF アップロード / Web URL 登録）
 *   PUT    /api/contents/:id      - コンテンツ更新
 *   DELETE /api/contents/:id      - コンテンツ削除
 *   GET    /api/contents/:id/file - PDF ファイルダウンロード
 */

const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { requireAuth } = require('../middleware/auth');
const config = require('../config');
const { encrypt } = require('../lib/crypto');

const router = express.Router();

// すべてのエンドポイントに認証を適用
router.use(requireAuth);

// ============================================================
// multer 設定: PDF アップロード用
// ============================================================

/**
 * multer ストレージ設定
 * ファイル名を「{timestamp}-{originalname}」にリネームして保存する。
 * content ID はDB挿入後に確定するので、後でリネームする。
 */
const storage = multer.diskStorage({
  /** アップロード先ディレクトリ */
  destination: (req, file, cb) => {
    cb(null, config.uploadDir);
  },
  /** ファイル名: タイムスタンプ + オリジナルファイル名 */
  filename: (req, file, cb) => {
    const timestamp = Date.now();
    // ファイル名に日本語が含まれる場合を考慮して Buffer でデコード
    const originalName = Buffer.from(file.originalname, 'latin1').toString('utf8');
    cb(null, `${timestamp}-${originalName}`);
  }
});

/**
 * ファイルフィルタ: PDF ファイルのみ許可
 * MIME タイプと拡張子の両方で検証する。
 */
const fileFilter = (req, file, cb) => {
  const isPdfMime = file.mimetype === 'application/pdf';
  const isPdfExt = path.extname(file.originalname).toLowerCase() === '.pdf';

  if (isPdfMime && isPdfExt) {
    cb(null, true);
  } else {
    cb(new Error('PDF ファイルのみアップロード可能です'), false);
  }
};

/** multer インスタンス: 最大 50MB の PDF ファイル1つ */
const upload = multer({
  storage,
  fileFilter,
  limits: { fileSize: 50 * 1024 * 1024 }  // 50MB
});

/**
 * 指定したコンテンツを利用しているスケジュール（global / client 問わず）の
 * version をすべて +1 する。
 *
 * 背景（2026-09-02 バグ修正）:
 *   プレイヤー端末は GET /api/player/schedule の version（global.version + client.version）で
 *   キャッシュの有効性を判定する。これまで PUT/DELETE ではコンテンツ本体（contents テーブル）
 *   のみを更新し、schedules.version を上げていなかったため、コンテンツの URL変更や削除を
 *   行っても端末側が「更新なし」と誤判定し、古いプレイリストをキャッシュのまま再生し続ける
 *   事故が発生した（YouTube 検証データ削除後も端末に残留した事例）。
 *   このヘルパーを PUT/DELETE の両方から呼び出すことで、コンテンツ変更が確実に端末へ
 *   配信される version 変化として伝播するようにする。
 *
 * @param {import('better-sqlite3').Database} db - DB接続
 * @param {number|string} contentId - 対象コンテンツID
 * @param {string} companyCode - 会社コード（自社以外のスケジュールを誤って更新しないための絞り込み）
 * @returns {number} version を更新したスケジュール件数
 */
function bumpSchedulesForContent(db, contentId, companyCode) {
  const result = db.prepare(`
    UPDATE schedules SET version = version + 1, updated_at = CURRENT_TIMESTAMP
    WHERE company_code = ?
      AND id IN (SELECT schedule_id FROM schedule_contents WHERE content_id = ?)
  `).run(companyCode, contentId);
  return result.changes;
}

/**
 * GET /api/contents
 * コンテンツ一覧を取得する。
 *
 * レスポンス (200):
 *   { "contents": [{ id, name, type, url, file_path, pdf_page_duration, use_proxy, proxy_url, created_at, updated_at }] }
 */
router.get('/', (req, res) => {
  try {
    const db = req.app.locals.db;
    const cc = req.session.user.company_code;
    const contents = db.prepare('SELECT * FROM contents WHERE company_code = ? ORDER BY id DESC').all(cc);
    res.json({ contents });
  } catch (err) {
    console.error('コンテンツ一覧取得エラー:', err);
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

/**
 * POST /api/contents
 * 新しいコンテンツを作成する。
 * type='pdf' の場合はファイルアップロード（multipart）、type='web' / 'youtube' の場合は URL を登録する。
 *
 * リクエスト（multipart/form-data）:
 *   name: コンテンツ名（必須）
 *   type: 'pdf' | 'web' | 'pdf_folder' | 'youtube'（必須）
 *   file: PDF ファイル（type='pdf' の場合に必須）
 *   url: Web URL（type='web' の場合に必須） / YouTube 視聴 URL（type='youtube' の場合に必須）
 *   pdf_page_duration: PDF ページ表示秒数（任意）
 *   use_proxy: プロキシ使用フラグ（任意）
 *   proxy_url: プロキシ URL（任意）
 *
 * レスポンス (201):
 *   { "content": { ... } }
 */
router.post('/', upload.single('file'), (req, res) => {
  try {
    const { name, type, url, pdf_page_duration, use_proxy, proxy_url } = req.body;

    // 入力値バリデーション
    if (!name || !type) {
      return res.status(400).json({ error: 'name と type は必須です' });
    }

    if (!['pdf', 'web', 'pdf_folder', 'youtube'].includes(type)) {
      return res.status(400).json({ error: 'type は pdf, web, pdf_folder, youtube のいずれかです' });
    }

    // type='pdf' の場合、ファイルが必須
    if (type === 'pdf' && !req.file) {
      return res.status(400).json({ error: 'PDF ファイルが必要です' });
    }

    // type='web' の場合、URL が必須
    if (type === 'web' && !url) {
      return res.status(400).json({ error: 'Web URL が必要です' });
    }

    // type='youtube' の場合、YouTube の視聴 URL が必須
    // video_id の抽出はクライアント側（extractYoutubeId）の責務なので、
    // サーバーではホスト名の緩い検証のみ行う。
    // watch?v= / youtu.be/ / embed/ / live/ / shorts/ いずれの形式も通す。
    if (type === 'youtube') {
      if (!url) {
        return res.status(400).json({ error: 'YouTube URL が必要です' });
      }
      let parsed;
      try {
        parsed = new URL(url);
      } catch {
        return res.status(400).json({ error: '無効な URL 形式です' });
      }
      if (!['http:', 'https:'].includes(parsed.protocol)) {
        return res.status(400).json({ error: 'YouTube URL は http/https で指定してください' });
      }
      const host = parsed.hostname.toLowerCase();
      const allowedHosts = ['youtube.com', 'youtu.be', 'youtube-nocookie.com'];
      const isYoutubeHost = allowedHosts.some((h) => host === h || host.endsWith('.' + h));
      if (!isYoutubeHost) {
        return res.status(400).json({ error: 'YouTube のURL（youtube.com / youtu.be / youtube-nocookie.com）を指定してください' });
      }
    }

    // type='pdf_folder' の場合、SMB 接続情報が必須
    if (type === 'pdf_folder') {
      const { smb_path, smb_username, smb_password } = req.body;
      if (!smb_path || !smb_username || !smb_password) {
        return res.status(400).json({ error: 'pdf_folder タイプには smb_path, smb_username, smb_password が必須です' });
      }
      // UNC パス形式チェック（\\ で始まること）
      if (!smb_path.startsWith('\\\\') && !smb_path.startsWith('//')) {
        return res.status(400).json({ error: 'smb_path は UNC パス形式（\\\\host\\share\\path）で指定してください' });
      }
    }

    const db = req.app.locals.db;

    // コンテンツを挿入
    const filePath = req.file ? req.file.filename : null;
    const pageDuration = pdf_page_duration ? parseInt(pdf_page_duration) : null;
    const proxyFlag = use_proxy ? 1 : 0;

    // pdf_folder タイプの場合は SMB 情報も保存（パスワードは暗号化）
    const smbPath = req.body.smb_path || null;
    const smbUsername = req.body.smb_username || null;
    const smbPassword = req.body.smb_password ? encrypt(req.body.smb_password) : null;
    const firstPageOnly = req.body.first_page_only !== undefined
      ? (req.body.first_page_only === true || req.body.first_page_only === 'true' || req.body.first_page_only === '1' ? 1 : 0)
      : 1;

    const cc = req.session.user.company_code;
    const result = db.prepare(
      `INSERT INTO contents (company_code, name, type, url, file_path, pdf_page_duration, use_proxy, proxy_url, smb_path, smb_username, smb_password, first_page_only)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(cc, name, type, url || null, filePath, pageDuration, proxyFlag, proxy_url || null, smbPath, smbUsername, smbPassword, firstPageOnly);

    // 作成したコンテンツを取得して返す
    const content = db.prepare('SELECT * FROM contents WHERE id = ?').get(result.lastInsertRowid);
    res.status(201).json({ content });
  } catch (err) {
    console.error('コンテンツ作成エラー:', err);
    // アップロードされたファイルがある場合はクリーンアップ
    if (req.file) {
      const filePath = path.join(config.uploadDir, req.file.filename);
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    }
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

/**
 * PUT /api/contents/:id
 * コンテンツ情報を更新する。PDF ファイルの差し替えは不可（削除して再登録する）。
 *
 * リクエストボディ:
 *   { name?, url?, pdf_page_duration?, use_proxy?, proxy_url? }
 *
 * レスポンス (200):
 *   { "content": { ... } }
 */
router.put('/:id', (req, res) => {
  try {
    const { id } = req.params;
    const { name, url, pdf_page_duration, use_proxy, proxy_url, smb_path, smb_username, smb_password, first_page_only } = req.body;

    const db = req.app.locals.db;
    const cc = req.session.user.company_code;

    // 対象コンテンツが存在するか確認（自社のみ）
    const existing = db.prepare('SELECT * FROM contents WHERE id = ? AND company_code = ?').get(id, cc);
    if (!existing) {
      return res.status(404).json({ error: 'コンテンツが見つかりません' });
    }

    // 更新する値を組み立て
    const newName = name || existing.name;
    // Web コンテンツの場合のみ URL を更新可能（指定があれば更新、なければ既存値維持）
    const newUrl = url !== undefined ? (url || null) : existing.url;
    const newPageDuration = pdf_page_duration !== undefined ? parseInt(pdf_page_duration) : existing.pdf_page_duration;
    const newUseProxy = use_proxy !== undefined ? (use_proxy ? 1 : 0) : existing.use_proxy;
    const newProxyUrl = proxy_url !== undefined ? (proxy_url || null) : existing.proxy_url;

    // SMB フィールドの更新（pdf_folder タイプ用）
    const newSmbPath = smb_path !== undefined ? (smb_path || null) : existing.smb_path;
    const newSmbUsername = smb_username !== undefined ? (smb_username || null) : existing.smb_username;
    // パスワードは指定された場合のみ暗号化して更新（空文字の場合は既存値維持）
    const newSmbPassword = smb_password ? encrypt(smb_password) : existing.smb_password;
    const newFirstPageOnly = first_page_only !== undefined
      ? (first_page_only === true || first_page_only === 'true' || first_page_only === '1' || first_page_only === 1 ? 1 : 0)
      : existing.first_page_only;

    db.prepare(
      `UPDATE contents SET name = ?, url = ?, pdf_page_duration = ?, use_proxy = ?, proxy_url = ?,
       smb_path = ?, smb_username = ?, smb_password = ?, first_page_only = ?,
       updated_at = CURRENT_TIMESTAMP WHERE id = ? AND company_code = ?`
    ).run(newName, newUrl, newPageDuration, newUseProxy, newProxyUrl,
          newSmbPath, newSmbUsername, newSmbPassword, newFirstPageOnly, id, cc);

    // このコンテンツを使用しているスケジュールの version を +1 し、
    // URL 変更等が確実にプレイヤー端末へ配信されるようにする（2026-09-02 バグ修正）
    bumpSchedulesForContent(db, id, cc);

    // 更新後のコンテンツを返す
    const content = db.prepare('SELECT * FROM contents WHERE id = ?').get(id);
    res.json({ content });
  } catch (err) {
    console.error('コンテンツ更新エラー:', err);
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

/**
 * DELETE /api/contents/:id
 * コンテンツを削除する。PDF ファイルがある場合はファイルシステムからも削除する。
 *
 * レスポンス (200):
 *   { "status": "ok" }
 */
router.delete('/:id', (req, res) => {
  try {
    const { id } = req.params;
    const db = req.app.locals.db;
    const cc = req.session.user.company_code;

    // 対象コンテンツが存在するか確認（自社のみ）
    const existing = db.prepare('SELECT * FROM contents WHERE id = ? AND company_code = ?').get(id, cc);
    if (!existing) {
      return res.status(404).json({ error: 'コンテンツが見つかりません' });
    }

    // PDF ファイルがある場合はファイルシステムから削除
    if (existing.file_path) {
      const filePath = path.join(config.uploadDir, existing.file_path);
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    }

    // コンテンツ削除とスケジュール version 更新を1トランザクションにまとめる。
    // schedule_contents は contents への FK が ON DELETE CASCADE（db/schema.sql）のため、
    // 先に DELETE してしまうと「このコンテンツを使っていたスケジュール」を辿れなくなる。
    // そのため version の付け替えは必ず DELETE の前に行う（2026-09-02 バグ修正）。
    const deleteTransaction = db.transaction(() => {
      bumpSchedulesForContent(db, id, cc);
      db.prepare('DELETE FROM contents WHERE id = ? AND company_code = ?').run(id, cc);
    });
    deleteTransaction();

    res.json({ status: 'ok' });
  } catch (err) {
    console.error('コンテンツ削除エラー:', err);
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

/**
 * GET /api/contents/:id/file
 * PDF ファイルをダウンロードする。
 *
 * レスポンス: PDF バイナリデータ (application/pdf)
 */
router.get('/:id/file', (req, res) => {
  try {
    const { id } = req.params;
    const db = req.app.locals.db;

    // コンテンツを取得
    const content = db.prepare('SELECT * FROM contents WHERE id = ?').get(id);
    if (!content) {
      return res.status(404).json({ error: 'コンテンツが見つかりません' });
    }

    // PDF タイプでない、またはファイルパスがない場合
    if (content.type !== 'pdf' || !content.file_path) {
      return res.status(400).json({ error: 'このコンテンツは PDF ファイルではありません' });
    }

    // ファイルが存在するか確認
    const filePath = path.join(config.uploadDir, content.file_path);
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'PDF ファイルが見つかりません' });
    }

    // PDF ファイルを送信
    res.setHeader('Content-Type', 'application/pdf');
    res.sendFile(filePath);
  } catch (err) {
    console.error('PDF ダウンロードエラー:', err);
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

// ============================================================
// multer エラーハンドリング
// ============================================================
// ファイルサイズ超過やフォーマットエラーをキャッチ
router.use((err, req, res, _next) => {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ error: 'ファイルサイズが大きすぎます（最大 50MB）' });
    }
    return res.status(400).json({ error: `アップロードエラー: ${err.message}` });
  }
  if (err.message === 'PDF ファイルのみアップロード可能です') {
    return res.status(400).json({ error: err.message });
  }
  console.error('コンテンツルーターエラー:', err);
  res.status(500).json({ error: 'サーバーエラー' });
});

module.exports = router;
