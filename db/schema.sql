-- ============================================================
-- signage-server データベーススキーマ定義
-- ============================================================
-- デジタルサイネージ管理システムのテーブル定義。
-- SQLite3 で使用する。
-- ============================================================

-- WAL モードを有効化（同時読み込みのパフォーマンス向上）
PRAGMA journal_mode=WAL;

-- 外部キー制約を有効化
PRAGMA foreign_keys=ON;

-- ============================================================
-- offices テーブル: 拠点（営業所）情報
-- ============================================================
-- 企業の各拠点を管理する。端末やユーザーは拠点に所属する。
-- code は拠点を一意に識別する短いコード（例: NGY, TKY）。
CREATE TABLE IF NOT EXISTS offices (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT    NOT NULL,                          -- 拠点名（例: 名古屋営業所）
  code        TEXT    NOT NULL UNIQUE,                   -- 拠点コード（例: NGY）
  created_at  DATETIME DEFAULT CURRENT_TIMESTAMP        -- 作成日時
);

-- ============================================================
-- users テーブル: 管理ユーザー
-- ============================================================
-- 管理画面にログインするユーザー。3つのロールがある:
--   admin  : システム全体を管理（ユーザー管理・拠点管理を含む）
--   hq     : 本社権限。全社スケジュール・全端末を管理
--   branch : 拠点管理者。自拠点の端末・スケジュールのみ管理
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  username      TEXT    NOT NULL UNIQUE,                  -- ログインID
  password_hash TEXT    NOT NULL,                         -- bcrypt ハッシュ済みパスワード
  display_name  TEXT    NOT NULL,                         -- 表示名
  role          TEXT    NOT NULL CHECK(role IN ('admin', 'hq', 'branch')),  -- ロール
  office_id     INTEGER,                                  -- 所属拠点（branch の場合は必須）
  created_at    DATETIME DEFAULT CURRENT_TIMESTAMP,       -- 作成日時
  updated_at    DATETIME DEFAULT CURRENT_TIMESTAMP,       -- 更新日時
  FOREIGN KEY (office_id) REFERENCES offices(id) ON DELETE SET NULL
);

-- ============================================================
-- clients テーブル: クライアント端末（サイネージディスプレイ）
-- ============================================================
-- Electron クライアントが動作するディスプレイ端末。
-- client_key は UUID 形式で、Player API の認証に使用する。
CREATE TABLE IF NOT EXISTS clients (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT    NOT NULL,                         -- 端末名（例: 受付ディスプレイA）
  client_key    TEXT    NOT NULL UNIQUE,                  -- UUID（API 認証用キー）
  office_id     INTEGER NOT NULL,                         -- 所属拠点
  is_active     INTEGER DEFAULT 1,                        -- 有効/無効フラグ（1=有効, 0=無効）
  last_seen_at  DATETIME,                                 -- 最終通信日時（ハートビートで更新）
  screenshot_path TEXT,                                   -- 最新スクリーンショットのファイルパス
  created_at    DATETIME DEFAULT CURRENT_TIMESTAMP,       -- 作成日時
  FOREIGN KEY (office_id) REFERENCES offices(id) ON DELETE CASCADE
);

-- ============================================================
-- contents テーブル: 表示コンテンツ
-- ============================================================
-- サイネージに表示するコンテンツ。PDF またはWeb URL の2種類。
-- PDF の場合: file_path にサーバー上のファイルパスを格納
-- Web の場合: url にアクセス先の URL を格納
CREATE TABLE IF NOT EXISTS contents (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  name              TEXT    NOT NULL,                     -- コンテンツ名
  type              TEXT    NOT NULL CHECK(type IN ('pdf', 'web', 'pdf_folder')),  -- 種別（pdf_folder: SMB共有PDFフォルダ）
  url               TEXT,                                 -- Web コンテンツの URL
  file_path         TEXT,                                 -- PDF ファイルのサーバー上パス
  pdf_page_duration INTEGER,                              -- PDF 1ページあたりの表示秒数
  use_proxy         INTEGER DEFAULT 0,                    -- プロキシ使用フラグ（1=使用）
  proxy_url         TEXT,                                 -- プロキシ URL
  smb_path          TEXT,                                 -- SMB共有パス（UNC形式: \\host\share\path）
  smb_username      TEXT,                                 -- SMB認証ユーザー名
  smb_password      TEXT,                                 -- SMB認証パスワード（AES-256-CBC暗号化済み）
  first_page_only   INTEGER DEFAULT 1,                    -- 1=各PDFの1ページ目のみ表示, 0=全ページ表示
  created_at        DATETIME DEFAULT CURRENT_TIMESTAMP,   -- 作成日時
  updated_at        DATETIME DEFAULT CURRENT_TIMESTAMP    -- 更新日時
);

-- ============================================================
-- schedules テーブル: スケジュール定義
-- ============================================================
-- コンテンツの再生スケジュール。2つのスコープがある:
--   global : 全社共通スケジュール（1件のみ）
--   client : 端末個別スケジュール（端末ごとに1件）
-- version は変更のたびにインクリメントし、クライアントがキャッシュ更新を検知する。
CREATE TABLE IF NOT EXISTS schedules (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  scope           TEXT    NOT NULL CHECK(scope IN ('global', 'client')),  -- スコープ
  client_id       INTEGER,                                -- scope='client' の場合の対象端末
  play_start_time TEXT    NOT NULL,                       -- 再生開始時刻（例: "07:00"）
  play_end_time   TEXT    NOT NULL,                       -- 再生終了時刻（例: "20:00"）
  default_duration INTEGER DEFAULT 30,                    -- デフォルト表示秒数（再生時に各コンテンツに適用）
  is_active       INTEGER DEFAULT 1,                      -- 有効/無効フラグ
  version         INTEGER DEFAULT 1,                      -- 変更検知用バージョン番号
  updated_at      DATETIME DEFAULT CURRENT_TIMESTAMP,     -- 更新日時
  FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE
);

-- ============================================================
-- schedule_contents テーブル: スケジュールとコンテンツの関連（ピボット）
-- ============================================================
-- スケジュールに含まれるコンテンツの順序と表示時間を管理する。
-- display_order で表示順序を制御し、duration_seconds で表示時間を指定する。
CREATE TABLE IF NOT EXISTS schedule_contents (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  schedule_id      INTEGER NOT NULL,                      -- 所属スケジュール
  content_id       INTEGER NOT NULL,                      -- 表示するコンテンツ
  display_order    INTEGER NOT NULL,                      -- 表示順（1, 2, 3...）
  duration_seconds INTEGER NOT NULL,                      -- 表示時間（秒）
  valid_from       TEXT,                                  -- 表示開始日（YYYY-MM-DD 形式、NULL = 制限なし）
  valid_to         TEXT,                                  -- 表示終了日（YYYY-MM-DD 形式、NULL = 制限なし）
  FOREIGN KEY (schedule_id) REFERENCES schedules(id) ON DELETE CASCADE,
  FOREIGN KEY (content_id) REFERENCES contents(id) ON DELETE CASCADE
);

-- ============================================================
-- schedule_content_time_rules テーブル: 時間帯別表示秒数ルール
-- ============================================================
-- スケジュール内の各コンテンツに対して、特定の時間帯だけ表示秒数を
-- 変更するルールを設定できる。例えば:
--   - バス停情報を 17:30〜18:30 は 3600秒（1時間）表示しっぱなし
--   - ランチ情報を 11:30〜12:00 は 1800秒（30分）維持
-- ルールに該当しない時間帯は schedule_contents.duration_seconds を使用する。
-- 親の schedule_contents が削除されると CASCADE で自動削除される。
CREATE TABLE IF NOT EXISTS schedule_content_time_rules (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  schedule_content_id INTEGER NOT NULL,                   -- 対象の schedule_contents.id
  time_start          TEXT NOT NULL,                      -- 適用開始時刻（例: "17:30"）
  time_end            TEXT NOT NULL,                      -- 適用終了時刻（例: "18:30"）
  duration_seconds    INTEGER NOT NULL,                   -- この時間帯での表示秒数
  FOREIGN KEY (schedule_content_id) REFERENCES schedule_contents(id) ON DELETE CASCADE
);

-- ============================================================
-- インデックス定義
-- ============================================================
-- 頻繁に検索されるカラムにインデックスを作成してパフォーマンスを向上させる

-- clients テーブル: client_key での検索（Player API 認証時に使用）
CREATE INDEX IF NOT EXISTS idx_clients_client_key ON clients(client_key);

-- clients テーブル: office_id での絞り込み（branch ユーザーの自拠点フィルタ）
CREATE INDEX IF NOT EXISTS idx_clients_office_id ON clients(office_id);

-- schedules テーブル: scope + client_id での検索（スケジュール取得時）
CREATE INDEX IF NOT EXISTS idx_schedules_scope_client ON schedules(scope, client_id);

-- schedule_contents テーブル: schedule_id での検索（スケジュール詳細取得時）
CREATE INDEX IF NOT EXISTS idx_schedule_contents_schedule ON schedule_contents(schedule_id);

-- schedule_content_time_rules テーブル: schedule_content_id での検索（ルール取得時）
CREATE INDEX IF NOT EXISTS idx_time_rules_sc_id ON schedule_content_time_rules(schedule_content_id);

-- users テーブル: username での検索（ログイン時）
CREATE INDEX IF NOT EXISTS idx_users_username ON users(username);
