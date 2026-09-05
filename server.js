/**
 * @file server.js
 * @description Express.js サーバーのエントリーポイント。
 * デジタルサイネージ管理サーバーのメインプロセス。
 *
 * 起動方法:
 *   本番: npm start (node server.js)
 *   開発: npm run dev (node --watch server.js)
 *
 * 機能:
 *   - REST API（管理画面用 + Player API）
 *   - 静的ファイル配信（管理画面 HTML/CSS/JS）
 *   - セッション認証
 *   - PDF ファイルアップロード
 *   - IIS ARR リバースプロキシ対応（BASE_PATH プレフィクス）
 */

// .env ファイルを読み込み process.env に反映する（config.js より前に実行する必要がある）
// .env が存在しない環境（.env.example のみ配置された初期状態等）でもエラーにはならない
require('dotenv').config();

const express = require('express');
const session = require('express-session');
const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');
const config = require('./config');

// ============================================================
// ベースパス設定
// ============================================================
// IIS ARR 経由でアクセスする際の URL プレフィクス
// 例: '/tsinternal/signage-server-windows'
// これにより全ルートが BASE_PATH/admin/..., BASE_PATH/api/... となる
const BASE_PATH = config.basePath;

// ============================================================
// Express アプリケーション初期化
// ============================================================
const app = express();

// ベースパスを app.locals に格納（routes からアクセスできるようにする）
app.locals.basePath = BASE_PATH;

// IIS ARR 経由のプロキシヘッダーを信頼する
app.set('trust proxy', true);

// ============================================================
// uploads ディレクトリの自動作成
// ============================================================
// PDF ファイルの保存先ディレクトリが存在しない場合は作成する
if (!fs.existsSync(config.uploadDir)) {
  fs.mkdirSync(config.uploadDir, { recursive: true });
  console.log(`uploads ディレクトリ作成: ${config.uploadDir}`);
}

// ============================================================
// データベース接続
// ============================================================
// アプリケーション全体で共有する SQLite データベース接続
// better-sqlite3 は同期 API なのでコネクションプーリングは不要
const db = new Database(config.dbPath);

// WAL モードを有効化（読み込みパフォーマンス向上）
db.pragma('journal_mode = WAL');
// 外部キー制約を有効化
db.pragma('foreign_keys = ON');

// リクエストハンドラから DB にアクセスできるようにする
app.locals.db = db;

// ============================================================
// ミドルウェア設定
// ============================================================

// JSON リクエストボディのパース
app.use(express.json());

// URL エンコードされたフォームデータのパース
app.use(express.urlencoded({ extended: false }));

// セッション管理
app.use(session({
  secret: config.session.secret,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,                              // XSS 対策: JavaScript からのアクセスを禁止
    secure: false,                               // HTTP でも動作（本番で HTTPS の場合は true に）
    maxAge: config.session.maxAge,               // セッション有効期限: 24時間
    sameSite: 'lax'                              // CSRF 対策: 同一サイトからのリクエストのみ
  }
}));

// ============================================================
// 静的ファイル配信
// ============================================================
// 管理画面の HTML/CSS/JS ファイルを配信
// BASE_PATH/admin/ 以下で静的ファイルを提供する
app.use(`${BASE_PATH}/admin`, express.static(path.join(__dirname, 'public', 'admin')));

// ============================================================
// API ルーティング
// ============================================================
// 各ルートファイルを読み込んで BASE_PATH 付きでマウント

/** 認証 API: ログイン・ログアウト・現在のユーザー情報 */
const authRoutes = require('./routes/auth');
app.use(`${BASE_PATH}/api/auth`, authRoutes);

/** ユーザー管理 API: CRUD（admin のみ） */
const usersRoutes = require('./routes/users');
app.use(`${BASE_PATH}/api/users`, usersRoutes);

/** 拠点管理 API: CRUD（admin のみ） */
const officesRoutes = require('./routes/offices');
app.use(`${BASE_PATH}/api/offices`, officesRoutes);

/** 端末管理 API: CRUD（RBAC 付き） */
const clientsRoutes = require('./routes/clients');
app.use(`${BASE_PATH}/api/clients`, clientsRoutes);

/** コンテンツ管理 API: CRUD + PDF アップロード */
const contentsRoutes = require('./routes/contents');
app.use(`${BASE_PATH}/api/contents`, contentsRoutes);

/** スケジュール管理 API: 全社共通 + 端末個別 */
const schedulesRoutes = require('./routes/schedules');
app.use(`${BASE_PATH}/api/schedules`, schedulesRoutes);

/** Player API: Electron クライアント向け（スケジュール取得・コンテンツDL・ハートビート） */
const playerRoutes = require('./routes/player');
app.use(`${BASE_PATH}/api/player`, playerRoutes);

/**
 * マスタ連携 API: MEBIUS Oracle DB からの同期（admin のみ）
 * config/sync.json が未配置（= config.oracle.enabled === false）の環境では
 * ルート自体をマウントしない。oracledb は optionalDependencies のため、
 * 未インストールの環境でも require('./routes/sync') はエラーにならない
 * （lib/oracle.js が oracledb の require を実行時まで遅延させているため）。
 */
if (config.oracle.enabled) {
  const syncRoutes = require('./routes/sync');
  app.use(`${BASE_PATH}/api/sync`, syncRoutes);
  console.log('マスタ連携 API: 有効（config/sync.json を検出）');
} else {
  console.log('マスタ連携 API: 無効（config/sync.json 未配置のためルート未マウント）');
}

/**
 * スクリーンショット配信 API（管理画面用）
 * GET {BASE_PATH}/api/screenshots/:clientId
 * セッション認証で保護。ダッシュボードのサムネイル表示に使用する。
 */
const { requireAuth } = require('./middleware/auth');
app.get(`${BASE_PATH}/api/screenshots/:clientId`, requireAuth, (req, res) => {
  const { clientId } = req.params;
  // パストラバーサル対策: clientId が数値であることを検証
  if (!/^\d+$/.test(clientId)) {
    return res.status(400).json({ error: '無効な端末IDです' });
  }
  const filePath = path.join(config.uploadDir, 'screenshots', `${clientId}.jpg`);
  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ error: 'スクリーンショットがありません' });
  }
  // キャッシュを短くして最新画像を取得しやすくする
  res.setHeader('Cache-Control', 'max-age=30');
  res.setHeader('Content-Type', 'image/jpeg');
  res.sendFile(filePath);
});

// ============================================================
// 管理画面のルートリダイレクト
// ============================================================
// {BASE_PATH}/ にアクセスした場合、admin/ にリダイレクト
app.get(`${BASE_PATH}/`, (req, res) => {
  res.redirect(`${BASE_PATH}/admin/`);
});

// {BASE_PATH}/admin（末尾スラッシュなし）の場合、末尾スラッシュ付きにリダイレクト
app.get(`${BASE_PATH}/admin`, (req, res) => {
  res.redirect(`${BASE_PATH}/admin/`);
});

// ルートパスへのアクセスも管理画面にリダイレクト（直接 localhost:3001/ でアクセスした場合）
app.get('/', (req, res) => {
  res.redirect(`${BASE_PATH}/admin/`);
});

// ============================================================
// エラーハンドリング
// ============================================================

// 404 Not Found ハンドラ
app.use((req, res) => {
  res.status(404).json({ error: 'Not Found' });
});

// グローバルエラーハンドラ
// Express のエラーハンドラは引数4つが必要（eslint 対策で _next を明示）
app.use((err, req, res, _next) => {
  console.error('サーバーエラー:', err);
  res.status(500).json({ error: 'Internal Server Error' });
});

// ============================================================
// サーバー起動
// ============================================================
app.listen(config.port, () => {
  console.log(`サイネージ管理サーバー起動: http://localhost:${config.port}`);
  console.log(`管理画面: http://localhost:${config.port}${BASE_PATH}/admin/`);
  console.log(`ベースパス: ${BASE_PATH}`);
  console.log(`環境: ${process.env.NODE_ENV || 'development'}`);
});

// ============================================================
// プロセス終了時のクリーンアップ
// ============================================================
// データベース接続を安全に閉じる
process.on('SIGINT', () => {
  console.log('\nサーバー停止中...');
  db.close();
  process.exit(0);
});

process.on('SIGTERM', () => {
  console.log('サーバー停止中...');
  db.close();
  process.exit(0);
});
