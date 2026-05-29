# Changelog

## 2026-05-27: pdf_folder バグ修正 + 編集UI改善

- `routes/player.js`: 端末個別スケジュール（client scope）に pdf_folder 処理が未実装だった問題を修正（smb_path 等が null で返っていた）
- `public/admin/contents.html`: 編集モーダルに SMB フィールド（パス・ユーザー名・パスワード・1ページ目のみ）を追加
- `db/init.js`: マイグレーション改善 — contents テーブル再作成時に schedule_contents / schedule_content_time_rules も一緒に再作成（FK 参照先が壊れる問題を防止）
- DB FK 修復: schedule_contents → contents_old、schedule_content_time_rules → schedule_contents_broken の壊れた FK を修正済み

## 2026-05-27: SMB PDFフォルダ表示機能（pdf_folder タイプ）追加

- `lib/crypto.js` 新規作成: AES-256-CBC 暗号化/復号ユーティリティ
- `db/schema.sql`: contents テーブルに `smb_path`, `smb_username`, `smb_password`, `first_page_only` カラム追加
- `db/init.js`: マイグレーション追加（4カラム追加 + type CHECK 制約をテーブル再作成で更新）
- `routes/contents.js`: pdf_folder タイプの CRUD 対応（パスワード暗号化保存）
- `routes/player.js`: スケジュール API に SMB フィールド追加 + duration ロジック（仕様3.4節）
- `routes/schedules.js`: SELECT クエリに SMB フィールド追加
- `public/admin/contents.html`: pdf_folder タイプの作成・表示対応
- `public/admin/css/admin.css`: badge-pdf_folder スタイル追加

## 2026-05-25: GitHub APK 自動同期スクリプト追加

- `scripts/sync-android-apk.ps1` を作成
  - GitHub `murata1215/signage-client-android` の `release/` からAPKとversion.jsonを自動ダウンロード
  - version_code を比較し、変更がある場合のみダウンロード
  - タスクスケジューラで15分間隔の定期実行を推奨

## 2026-05-25: Android APK アップデートAPI追加

- `routes/player.js` に2つのエンドポイントを追加:
  - `GET /api/player/update/check` — version.json を読んでバージョン情報を返す
  - `GET /api/player/update/download` — APK ファイルをバイナリ送信
- `uploads/android/` ディレクトリにAPKとversion.jsonを手動配置する方式
- 認証は既存の client_key 方式を使用
- pm2 save 実施済み

## 2026-05-17: 新バージョン反映（表示期間 valid_from/valid_to 対応）

- 新ソース（doc/signage-server-new）から db/schema.sql, db/init.js, routes/player.js, routes/schedules.js, schedule.html を更新
- `schedule_contents` テーブルに `valid_from` / `valid_to` カラム追加（表示期間制限機能）
- Player API で日付フィルタリング + `server_date` レスポンス追加
- スケジュール管理画面に表示期間設定UI追加
- DBマイグレーション実行済み（既存DBにカラム自動追加）

## 2026-05-17: IIS ARR リバースプロキシ + ベースパス対応

- `web.config` を作成（IIS ARR ルール: `/tsinternal/signage-server-windows/` → `localhost:3001`）
- `config.js` に `basePath` 設定追加
- `server.js` 全ルートに BASE_PATH プレフィクス適用
- `public/admin/js/api.js` で BASE_PATH 自動検出、API URL に自動付与
- `public/admin/js/auth.js` リダイレクト URL をベースパス対応
- 全 HTML ファイルの CSS/JS/ナビリンクを相対パスに変更
- `routes/player.js` の file_url にベースパス付与
- IIS ARR 経由（http://localhost/tsinternal/signage-server-windows/admin/）で動作確認済み

## 2026-05-17: 初期構築

- Linux版 signage-server を Windows + PM2 環境に移植
- アプリケーションコード（server.js, routes, middleware, db, public/admin）をそのまま使用
- PM2 設定（ecosystem.config.js）を新規作成（fork モード、ポート 3001）
- Windows用セットアップスクリプト（scripts/setup.ps1）を作成
- npm install + DB初期化 + PM2起動を確認済み
