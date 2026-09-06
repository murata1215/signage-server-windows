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
-- company_code: 環境変数 SIGNAGE_DEFAULT_COMPANY_CODE（未設定時は '30'）。
--   init.js が __COMPANY_CODE__ プレースホルダを config.defaultCompanyCode に置換する
-- ※ password_hash はプレースホルダ。init.js で bcrypt ハッシュに置き換えられる
INSERT OR IGNORE INTO users (company_code, username, password_hash, display_name, role)
VALUES ('__COMPANY_CODE__', 'admin', '__BCRYPT_HASH_PLACEHOLDER__', 'システム管理者', 'admin');

-- 全社共通スケジュールの初期レコード
-- scope='global' のスケジュールは会社ごとに1件存在する
INSERT OR IGNORE INTO schedules (company_code, scope, client_id, play_start_time, play_end_time, is_active, version)
VALUES ('__COMPANY_CODE__', 'global', NULL, '07:00', '20:00', 1, 1);
