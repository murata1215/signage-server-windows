-- ============================================================
-- 初期データ投入（シードデータ）
-- ============================================================
-- 初回セットアップ時に実行する。
-- admin ユーザーを作成する（パスワードは db/init.js で bcrypt ハッシュ化）。
-- ※ このファイルの INSERT 文のパスワードはプレースホルダ。
--   実際のハッシュ値は init.js が動的に生成して置き換える。

-- 初期管理者ユーザー
-- ユーザー名: admin
-- パスワード: admin（初回ログイン後に変更を推奨）
-- ロール: admin（全権限）
-- ※ password_hash はプレースホルダ。init.js で bcrypt ハッシュに置き換えられる
INSERT OR IGNORE INTO users (username, password_hash, display_name, role)
VALUES ('admin', '__BCRYPT_HASH_PLACEHOLDER__', 'システム管理者', 'admin');

-- 全社共通スケジュールの初期レコード
-- scope='global' のスケジュールは1件のみ存在する
INSERT OR IGNORE INTO schedules (scope, client_id, play_start_time, play_end_time, is_active, version)
VALUES ('global', NULL, '07:00', '20:00', 1, 1);
