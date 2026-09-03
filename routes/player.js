/**
 * @file routes/player.js
 * @description Player API ルーター。
 * Electron クライアント（sinagecli）が呼び出す API エンドポイントを提供する。
 * 認証はセッションではなく client_key（UUID）をクエリパラメータで送信する方式。
 *
 * エンドポイント:
 *   GET  /api/player/schedule         - マージ済みスケジュール取得
 *   GET  /api/player/content/:id/file - PDF ダウンロード
 *   POST /api/player/heartbeat        - ハートビート（last_seen_at 更新）
 *   POST /api/player/screenshot       - スクリーンショットアップロード
 *   GET  /api/player/proxy            - コンテンツプロキシ
 */

const express = require('express');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const config = require('../config');

const router = express.Router();

// スクリーンショット保存先ディレクトリ
const screenshotDir = path.join(config.uploadDir, 'screenshots');

// スクリーンショット用 multer ストレージ設定
// ファイル名は {client_id}.jpg で常に上書き（最新1枚のみ保持）
const screenshotStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    // ディレクトリが存在しない場合は自動作成
    if (!fs.existsSync(screenshotDir)) {
      fs.mkdirSync(screenshotDir, { recursive: true });
    }
    cb(null, screenshotDir);
  },
  filename: (req, file, cb) => {
    // client_id をファイル名に使用（認証済みの req.client から取得）
    cb(null, `${req.client.id}.jpg`);
  }
});

// スクリーンショット用 multer インスタンス
// JPEG/PNG のみ許可、最大 2MB
const screenshotUpload = multer({
  storage: screenshotStorage,
  fileFilter: (req, file, cb) => {
    const allowedTypes = ['image/jpeg', 'image/png', 'image/webp'];
    if (allowedTypes.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('JPEG / PNG / WebP 画像のみアップロード可能です'), false);
    }
  },
  limits: { fileSize: 2 * 1024 * 1024 } // 2MB
});

/**
 * client_key でクライアント端末を認証するミドルウェア
 * クエリパラメータ ?key={client_key} から端末を検索し、req.client に格納する。
 *
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
function authenticateClient(req, res, next) {
  const clientKey = req.query.key;

  if (!clientKey) {
    return res.status(401).json({ error: 'client_key が必要です' });
  }

  const db = req.app.locals.db;
  const client = db.prepare('SELECT * FROM clients WHERE client_key = ? AND is_active = 1').get(clientKey);

  if (!client) {
    return res.status(401).json({ error: '無効な client_key です' });
  }

  // 認証済みクライアント情報をリクエストに格納
  req.client = client;
  next();
}

// ============================================================
// 認証不要エンドポイント（authenticateClient の前に定義）
// ============================================================

/**
 * GET /api/player/unassigned-clients
 * 未割当クライアント一覧を返す（認証不要）。
 * Android 端末の初期設定画面で、未割当の端末を一覧表示して選択できるようにする。
 *
 * 「未割当」の定義: last_seen_at IS NULL かつ is_active = 1
 *   - 一度もハートビートを送っていない端末 = まだどの実機にも紐づいていない
 *   - 端末がハートビートを送り始めると自動的にリストから消える
 *
 * 認証なしの理由: 初期設定時はまだ client_key を持っていないため
 * セキュリティ: 社内ネットワーク限定前提 + 未割当のみ返す
 *
 * レスポンス (200):
 *   { "clients": [{ "id": 3, "name": "1F受付モニター", "client_key": "550e8400-..." }] }
 */
router.get('/unassigned-clients', (req, res) => {
  try {
    const db = req.app.locals.db;
    const clients = db.prepare(
      'SELECT id, name, client_key FROM clients WHERE last_seen_at IS NULL AND is_active = 1 ORDER BY id'
    ).all();
    res.json({ clients });
  } catch (err) {
    console.error('未割当クライアント一覧取得エラー:', err);
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

// すべてのエンドポイント（上記以外）に client_key 認証を適用
router.use(authenticateClient);

/**
 * GET /api/player/schedule?key={client_key}
 * 全社共通スケジュールと端末個別スケジュールをマージしたプレイリストを返す。
 *
 * マージ順序:
 *   1. global コンテンツ（display_order 順）
 *   2. client コンテンツ（display_order 順）
 *
 * レスポンス形式は Electron クライアントの fetchPlaylistFromServer() が期待する形式に厳密に準拠する。
 *
 * レスポンス (200):
 *   {
 *     version: 5,
 *     server_time: "09:11",
 *     play_start_time: "07:00",
 *     play_end_time: "20:00",
 *     playlist: [
 *       { id, scope, content_id, name, type, file_url?, url?, pdf_page_duration?, duration_seconds, time_rules?, display_order, use_proxy, proxy_url }
 *     ]
 *   }
 *
 * type と duration_seconds の関係:
 *   - 'pdf' / 'web' / 'pdf_folder' : duration_seconds が 0 の場合はスケジュールの
 *       default_duration（既定30秒）に置き換えて配信する。time_rules の秒数も同様。
 *   - 'youtube' : duration_seconds を 0 のまま配信する。0 は「動画の長さぶん再生」を
 *       意味し、クライアント側で解釈する。url には YouTube の視聴 URL をそのまま入れ、
 *       file_url は null になる。video_id の抽出はクライアント責務。
 */
router.get('/schedule', (req, res) => {
  try {
    const db = req.app.locals.db;
    const client = req.client;
    const clientKey = req.query.key;

    // client.company_code で会社単位にスケジュールを絞り込む
    const cc = client.company_code;

    // 全社共通スケジュールを取得（自社のみ）
    const globalSchedule = db.prepare(
      "SELECT * FROM schedules WHERE scope = 'global' AND is_active = 1 AND company_code = ?"
    ).get(cc);

    // 端末個別スケジュールを取得（自社のみ）
    const clientSchedule = db.prepare(
      "SELECT * FROM schedules WHERE scope = 'client' AND client_id = ? AND is_active = 1 AND company_code = ?"
    ).get(client.id, cc);

    // バージョン番号の算出: 両スケジュールのバージョンの合計
    // クライアントはこの値でキャッシュの有効性を判定する
    const version = (globalSchedule ? globalSchedule.version : 0) +
                    (clientSchedule ? clientSchedule.version : 0);

    // 再生時間帯の決定: 個別スケジュールがあればそちらを優先、なければ全社を使用
    const activeSchedule = clientSchedule || globalSchedule;
    const playStartTime = activeSchedule ? activeSchedule.play_start_time : '07:00';
    const playEndTime = activeSchedule ? activeSchedule.play_end_time : '20:00';

    // プレイリストを構築
    const playlist = [];

    // サーバーの現在時刻を "HH:MM" 形式で取得
    // クライアント端末の時計がずれている場合の補正基準として使用する
    const now = new Date();
    const serverTime = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');

    // サーバーの現在日付を "YYYY-MM-DD" 形式で取得
    // コンテンツの表示期間（valid_from / valid_to）フィルタリングに使用する
    const serverDate = now.getFullYear() + '-' +
      String(now.getMonth() + 1).padStart(2, '0') + '-' +
      String(now.getDate()).padStart(2, '0');

    // 時間帯別ルールを取得する prepared statement
    const timeRulesStmt = db.prepare(
      'SELECT time_start, time_end, duration_seconds FROM schedule_content_time_rules WHERE schedule_content_id = ? ORDER BY time_start'
    );

    // 全社共通コンテンツを追加
    if (globalSchedule) {
      // デフォルト秒数: スケジュールに設定されていればそれを使用、なければ30秒
      const globalDefaultDuration = globalSchedule.default_duration || 30;

      const globalContents = db.prepare(`
        SELECT sc.id, sc.content_id, sc.display_order, sc.duration_seconds,
               sc.valid_from, sc.valid_to,
               c.name, c.type, c.url, c.file_path, c.pdf_page_duration, c.use_proxy, c.proxy_url,
               c.smb_path, c.smb_username, c.smb_password, c.first_page_only
        FROM schedule_contents sc
        JOIN contents c ON sc.content_id = c.id
        WHERE sc.schedule_id = ?
        ORDER BY sc.display_order
      `).all(globalSchedule.id);

      for (const item of globalContents) {
        // 表示期間チェック: valid_from / valid_to が設定されている場合、
        // 今日の日付が範囲外ならプレイリストに含めない
        if (item.valid_from && serverDate < item.valid_from) continue;
        if (item.valid_to && serverDate > item.valid_to) continue;
        // このコンテンツの時間帯別ルールを取得
        const timeRules = timeRulesStmt.all(item.id);

        const entry = {
          id: item.id,
          scope: 'global',
          content_id: item.content_id,
          name: item.name,
          type: item.type,
          // youtube のみ 0 をそのまま配信する（0 = 動画の長さぶん再生。クライアント側で解釈）。
          // それ以外のタイプは従来どおり 0 → スケジュール既定秒数にフォールバック。
          duration_seconds: item.type === 'youtube'
            ? item.duration_seconds
            : (item.duration_seconds > 0 ? item.duration_seconds : globalDefaultDuration),
          display_order: item.display_order,
          use_proxy: item.use_proxy === 1,
          proxy_url: item.proxy_url
        };

        // 時間帯別ルールがあればクライアント側での判定用に付与する
        // クライアントは再生時に server_time を基準に現在時刻を算出し、
        // time_rules に該当すればその秒数を duration_seconds の代わりに使用する
        //
        // youtube 以外のタイプでルールの秒数が 0 の場合は、entry.duration_seconds と
        // 同じ扱い（= 既定秒数）になるよう配信時に丸める。0 のまま渡すとクライアントが
        // 0 秒表示と解釈してしまうため。youtube は 0 = 動画の長さなので素通しする。
        if (timeRules.length > 0) {
          entry.time_rules = item.type === 'youtube'
            ? timeRules
            : timeRules.map((r) => ({
                ...r,
                duration_seconds: r.duration_seconds > 0 ? r.duration_seconds : globalDefaultDuration
              }));
        }

        // タイプ別のフィールド設定
        if (item.type === 'pdf') {
          // PDF: file_url とページ表示秒数を設定
          entry.file_url = `${req.app.locals.basePath}/api/player/content/${item.content_id}/file?key=${clientKey}`;
          entry.pdf_page_duration = item.pdf_page_duration || config.defaults.pdfPageDuration;
        } else if (item.type === 'pdf_folder') {
          // PDFフォルダ（SMB共有）: SMB接続情報を配信
          entry.smb_path = item.smb_path;
          entry.smb_username = item.smb_username;
          entry.smb_password = item.smb_password;  // 暗号化されたまま配信
          entry.first_page_only = item.first_page_only === 1;
          // 仕様3.4節: first_page_only の値に応じて pdf_page_duration を設定
          // true（1ページ目のみ）: pdf_page_duration = null
          // false（全ページ）: pdf_page_duration = duration_seconds
          entry.pdf_page_duration = entry.first_page_only ? null : entry.duration_seconds;
          entry.url = null;
          entry.file_url = null;
          entry.use_proxy = false;
        } else if (item.type === 'youtube') {
          // YouTube: 視聴 URL をそのまま配信する。
          // video_id の抽出はクライアント側（extractYoutubeId）の責務。
          // use_proxy / proxy_url はコンテンツ設定のまま（上部で設定済み・変更しない）。
          entry.url = item.url;
          entry.file_url = null;
        } else {
          // Web: url をそのまま設定
          entry.url = item.url;
        }

        playlist.push(entry);
      }
    }

    // 端末個別コンテンツを追加
    if (clientSchedule) {
      // デフォルト秒数: 端末スケジュールに設定されていればそれを使用、なければ30秒
      const clientDefaultDuration = clientSchedule.default_duration || 30;

      const clientContents = db.prepare(`
        SELECT sc.id, sc.content_id, sc.display_order, sc.duration_seconds,
               sc.valid_from, sc.valid_to,
               c.name, c.type, c.url, c.file_path, c.pdf_page_duration, c.use_proxy, c.proxy_url,
               c.smb_path, c.smb_username, c.smb_password, c.first_page_only
        FROM schedule_contents sc
        JOIN contents c ON sc.content_id = c.id
        WHERE sc.schedule_id = ?
        ORDER BY sc.display_order
      `).all(clientSchedule.id);

      for (const item of clientContents) {
        // 表示期間チェック: valid_from / valid_to が設定されている場合、
        // 今日の日付が範囲外ならプレイリストに含めない
        if (item.valid_from && serverDate < item.valid_from) continue;
        if (item.valid_to && serverDate > item.valid_to) continue;
        // このコンテンツの時間帯別ルールを取得
        const timeRules = timeRulesStmt.all(item.id);

        const entry = {
          id: item.id,
          scope: 'client',
          content_id: item.content_id,
          name: item.name,
          type: item.type,
          // youtube のみ 0 をそのまま配信する（0 = 動画の長さぶん再生。クライアント側で解釈）。
          // それ以外のタイプは従来どおり 0 → スケジュール既定秒数にフォールバック。
          duration_seconds: item.type === 'youtube'
            ? item.duration_seconds
            : (item.duration_seconds > 0 ? item.duration_seconds : clientDefaultDuration),
          display_order: item.display_order,
          use_proxy: item.use_proxy === 1,
          proxy_url: item.proxy_url
        };

        // 時間帯別ルールがあればクライアント側での判定用に付与する
        // youtube 以外はルール秒数 0 を既定秒数に丸める（global ブロックと同じ扱い）
        if (timeRules.length > 0) {
          entry.time_rules = item.type === 'youtube'
            ? timeRules
            : timeRules.map((r) => ({
                ...r,
                duration_seconds: r.duration_seconds > 0 ? r.duration_seconds : clientDefaultDuration
              }));
        }

        // タイプ別のフィールド設定
        if (item.type === 'pdf') {
          // PDF: file_url とページ表示秒数を設定
          entry.file_url = `${req.app.locals.basePath}/api/player/content/${item.content_id}/file?key=${clientKey}`;
          entry.pdf_page_duration = item.pdf_page_duration || config.defaults.pdfPageDuration;
        } else if (item.type === 'pdf_folder') {
          // PDFフォルダ（SMB共有）: SMB接続情報を配信
          entry.smb_path = item.smb_path;
          entry.smb_username = item.smb_username;
          entry.smb_password = item.smb_password;  // 暗号化されたまま配信
          entry.first_page_only = item.first_page_only === 1;
          // 仕様3.4節: first_page_only の値に応じて pdf_page_duration を設定
          entry.pdf_page_duration = entry.first_page_only ? null : entry.duration_seconds;
          entry.url = null;
          entry.file_url = null;
          entry.use_proxy = false;
        } else if (item.type === 'youtube') {
          // YouTube: 視聴 URL をそのまま配信する（video_id 抽出はクライアント側）
          entry.url = item.url;
          entry.file_url = null;
        } else {
          // Web: url をそのまま設定
          entry.url = item.url;
        }

        playlist.push(entry);
      }
    }

    res.json({
      version,
      // サーバーのローカル時刻をクライアントに通知する
      // クライアントは自身の時計との差分を計算し、time_rules の判定に使用する
      server_time: serverTime,
      // サーバーの現在日付（参考情報。表示期間フィルタはサーバー側で実施済み）
      server_date: serverDate,
      play_start_time: playStartTime,
      play_end_time: playEndTime,
      playlist
    });
  } catch (err) {
    console.error('スケジュール取得エラー:', err);
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

/**
 * GET /api/player/content/:id/file?key={client_key}
 * PDF ファイルをダウンロードする。
 *
 * レスポンス: PDF バイナリデータ (application/pdf)
 */
router.get('/content/:id/file', (req, res) => {
  try {
    const { id } = req.params;
    const db = req.app.locals.db;

    // コンテンツを取得
    const content = db.prepare('SELECT * FROM contents WHERE id = ?').get(id);
    if (!content) {
      return res.status(404).json({ error: 'コンテンツが見つかりません' });
    }

    // PDF タイプでない場合
    if (content.type !== 'pdf' || !content.file_path) {
      return res.status(400).json({ error: 'このコンテンツは PDF ではありません' });
    }

    // ファイルが存在するか確認
    const filePath = path.join(config.uploadDir, content.file_path);
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'PDF ファイルが見つかりません' });
    }

    res.setHeader('Content-Type', 'application/pdf');
    res.sendFile(filePath);
  } catch (err) {
    console.error('PDF ダウンロードエラー:', err);
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

/**
 * POST /api/player/heartbeat?key={client_key}
 * クライアント端末のハートビートを受信し、last_seen_at を更新する。
 * ダッシュボードで端末の稼働状況を表示するために使用する。
 *
 * レスポンス (200):
 *   { "status": "ok" }
 */
router.post('/heartbeat', (req, res) => {
  try {
    const db = req.app.locals.db;
    const client = req.client;

    // last_seen_at を現在日時に更新
    db.prepare('UPDATE clients SET last_seen_at = CURRENT_TIMESTAMP WHERE id = ?').run(client.id);

    res.json({ status: 'ok' });
  } catch (err) {
    console.error('ハートビートエラー:', err);
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

/**
 * POST /api/player/screenshot?key={client_key}
 * クライアント端末の画面スクリーンショットを受信して保存する。
 * 5分ごとにクライアントから送信され、ダッシュボードのサムネイル表示に使用する。
 *
 * リクエスト: multipart/form-data（フィールド名: "screenshot"）
 *   - JPEG / PNG / WebP 画像（最大 2MB）
 *
 * レスポンス (200):
 *   { "status": "ok", "path": "screenshots/1.jpg" }
 */
router.post('/screenshot', screenshotUpload.single('screenshot'), (req, res) => {
  try {
    const db = req.app.locals.db;
    const client = req.client;

    if (!req.file) {
      return res.status(400).json({ error: 'スクリーンショット画像が必要です' });
    }

    // clients テーブルの screenshot_path を更新
    const relativePath = `screenshots/${client.id}.jpg`;
    db.prepare('UPDATE clients SET screenshot_path = ? WHERE id = ?').run(relativePath, client.id);

    res.json({ status: 'ok', path: relativePath });
  } catch (err) {
    console.error('スクリーンショット保存エラー:', err);
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

/**
 * GET /api/player/proxy?url={target_url}&key={client_key}
 * サーバーサイドプロキシ。指定された URL のコンテンツを取得して返す。
 * クライアント端末が直接アクセスできない URL（社内ネットワーク等）のコンテンツを中継する。
 *
 * レスポンス: プロキシ先の HTML/JSON など
 */
router.get('/proxy', async (req, res) => {
  try {
    const { url } = req.query;

    if (!url) {
      return res.status(400).json({ error: 'url パラメータが必要です' });
    }

    // URL の形式を検証（SSRF 対策として基本的なバリデーション）
    let targetUrl;
    try {
      targetUrl = new URL(url);
    } catch {
      return res.status(400).json({ error: '無効な URL 形式です' });
    }

    // HTTP/HTTPS のみ許可（SSRF 対策）
    if (!['http:', 'https:'].includes(targetUrl.protocol)) {
      return res.status(400).json({ error: 'HTTP/HTTPS のみ許可されています' });
    }

    // Node.js の fetch API でコンテンツを取得
    const response = await fetch(url);
    const contentType = response.headers.get('content-type') || 'text/html';
    const body = await response.text();

    res.setHeader('Content-Type', contentType);
    res.send(body);
  } catch (err) {
    console.error('プロキシエラー:', err);
    res.status(502).json({ error: 'プロキシ先への接続に失敗しました' });
  }
});

// ============================================================
// Android アプリ アップデート API（dev / prod チャネル分離）
// ============================================================
// uploads/android/ 配下を dev/prod の2チャネルに分離し、
// clients.is_dev の値のみでどちらのチャネルを配信するかを決定する
// （クエリパラメータでの上書きは不可）。
//
// ファイル配置構造:
//   uploads/android/
//   ├── dev/    version.json, signage-android.apk  ← sync-android-apk.ps1 が自動更新
//   ├── prod/   version.json, signage-android.apk  ← promote-to-prod.ps1 でのみ更新
//   └── (直下)  version.json, signage-android.apk  ← 旧来配置（移行期のフォールバック用）
//
// version.json の内容例:
//   { "version_code": 2, "version_name": "1.1", "force": false }
//
// 重要: check と download は必ずこの共通リゾルバ（resolveAndroidChannelDir）を
// 通すこと。check だけ dev、download が prod（またはその逆）に解決される実装
// ミスがあると、「新バージョンです」と告げて旧 APK を配ることになり、
// Android 側の versionCode <= currentVersion 判定が永久に false のままになる。
// 結果、60秒ごとに APK を DL＋インストール画面を出し続ける無限ループに陥り
// 本番機を壊しかねないため、両エンドポイントで解決結果を絶対に一致させること。

/** Android APK 関連ファイルの保存先ディレクトリ（旧来配置。フォールバック用） */
const androidDir = path.join(config.uploadDir, 'android');
/** dev チャネルディレクトリ */
const androidDevDir = path.join(androidDir, 'dev');
/** prod チャネルディレクトリ */
const androidProdDir = path.join(androidDir, 'prod');

/**
 * 指定ディレクトリに version.json と signage-android.apk が両方揃っているか判定する
 * @param {string} dir
 * @returns {boolean}
 */
function androidChannelDirReady(dir) {
  return fs.existsSync(path.join(dir, 'version.json')) &&
         fs.existsSync(path.join(dir, 'signage-android.apk'));
}

/**
 * クライアントの is_dev に応じて採用する Android アップデートチャネルのディレクトリを解決する。
 * check と download の両方が必ずこの関数を通すことで、両エンドポイントの解決結果を
 * 一致させる（無限アップデートループ防止のための最重要ポイント）。
 *
 * 選択ロジック:
 *   1. client.is_dev の値から希望チャネル（dev/prod）を決定
 *   2. 希望チャネルのディレクトリに version.json と APK が両方揃っていればそれを採用
 *   3. 揃っていなければ、もう一方のチャネルが揃っていればそちらにフォールバック
 *   4. どちらも揃っていなければ、旧来の uploads/android/ 直下にフォールバック
 *      （この場合の channel 表示は希望チャネル名をそのまま返す。無停止移行のための
 *       暫定フォールバックであり、通常運用では到達しない想定）
 *
 * @param {object} client - req.client（clients テーブルの行）
 * @returns {{ dir: string, channel: 'dev' | 'prod' }}
 */
function resolveAndroidChannelDir(client) {
  const preferredChannel = client.is_dev ? 'dev' : 'prod';
  const preferredDir = preferredChannel === 'dev' ? androidDevDir : androidProdDir;
  const otherChannel = preferredChannel === 'dev' ? 'prod' : 'dev';
  const otherDir = preferredChannel === 'dev' ? androidProdDir : androidDevDir;

  if (androidChannelDirReady(preferredDir)) {
    return { dir: preferredDir, channel: preferredChannel };
  }
  if (androidChannelDirReady(otherDir)) {
    return { dir: otherDir, channel: otherChannel };
  }
  // 旧来配置へのフォールバック（無停止移行のため）
  return { dir: androidDir, channel: preferredChannel };
}

/**
 * GET /api/player/update/check?key={client_key}
 * Android クライアントのアップデートチェック。
 * clients.is_dev に応じて dev/prod いずれかのチャネルの version.json を読み込んで返す。
 * Android 端末は定期的に（起動30秒後 + 1時間ごと）このエンドポイントを呼び出し、
 * version_code がアプリの versionCode より大きければ APK をダウンロードしてインストールする。
 *
 * レスポンス (200):
 *   {
 *     "version_code": 2,
 *     "version_name": "1.1",
 *     "url": "{BASE_PATH}/api/player/update/download?key={client_key}",
 *     "force": false,
 *     "channel": "dev" | "prod"
 *   }
 *
 * レスポンス (404):
 *   - version.json が存在しない場合（アップデートなし）
 */
router.get('/update/check', (req, res) => {
  try {
    const { dir, channel } = resolveAndroidChannelDir(req.client);
    const versionFilePath = path.join(dir, 'version.json');

    // version.json が存在しない場合はアップデートなし
    if (!fs.existsSync(versionFilePath)) {
      return res.status(404).json({ error: 'アップデート情報がありません' });
    }

    // version.json を読み込んでパース
    const versionData = JSON.parse(fs.readFileSync(versionFilePath, 'utf-8'));

    // APK ダウンロード URL を生成（ベースパス + client_key 付き）
    const basePath = req.app.locals.basePath;
    const clientKey = req.query.key;
    const downloadUrl = `${basePath}/api/player/update/download?key=${clientKey}`;

    res.json({
      version_code: versionData.version_code,
      version_name: versionData.version_name,
      url: downloadUrl,
      force: versionData.force || false,
      channel
    });
  } catch (err) {
    console.error('アップデートチェックエラー:', err);
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

/**
 * GET /api/player/update/download?key={client_key}
 * Android APK ファイルをダウンロードする。
 * clients.is_dev に応じて dev/prod いずれかのチャネルの signage-android.apk を送信する。
 * update/check と必ず同一のチャネル解決結果になる（resolveAndroidChannelDir 参照）。
 *
 * レスポンス: APK バイナリデータ (application/vnd.android.package-archive)
 *
 * レスポンス (404):
 *   - APK ファイルが存在しない場合
 */
router.get('/update/download', (req, res) => {
  try {
    const { dir } = resolveAndroidChannelDir(req.client);
    const apkFilePath = path.join(dir, 'signage-android.apk');

    // APK ファイルが存在しない場合
    if (!fs.existsSync(apkFilePath)) {
      return res.status(404).json({ error: 'APK ファイルが見つかりません' });
    }

    // APK ファイルを送信
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader('Content-Disposition', 'attachment; filename="signage-android.apk"');
    res.sendFile(path.resolve(apkFilePath));
  } catch (err) {
    console.error('APK ダウンロードエラー:', err);
    res.status(500).json({ error: 'サーバーエラー' });
  }
});

module.exports = router;
