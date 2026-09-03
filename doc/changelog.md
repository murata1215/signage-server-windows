# Changelog

## 2026-09-03: git push 403 の解消（credential.helper 多重構成による誤認証）

- コミット `2d04f85` の push が `denied to tisa-devin` で 403 失敗。原因はリポジトリ権限では
  なく、credential.helper が system（manager/GCM）と repo（store）の多重構成になっており、
  push 権限のない `tisa-devin` で認証されていたこと（store 側には push 権限のある
  `murata1215` の PAT が既に保存済みだった）
- `git -c credential.helper= -c credential.helper=store push` でチェーンをリセットして push 成功。
  以後は素の `git push` で `murata1215` になるよう、リポジトリローカルの `credential.helper`
  を `store` 単独に固定（グローバル設定・他リポジトリの GCM 利用には影響なし）
- `scripts/sync-android-apk.log`（タスクスケジューラが15分間隔で追記し続けるため常に差分が
  出ていた）を `git rm --cached` で追跡解除（ローカルの実体は残存、`.gitignore` の
  `scripts/*.log` は今後の新規ログに適用される）
- push 後、`git log -p -S "Tisa1984" -- config.js` が空であることを確認し、ハードコードされて
  いた Oracle パスワードがリモート履歴に残っていないことを検証済み

## 2026-09-03: config.js の Oracle パスワードのハードコード削除（コミット前セキュリティ対応）

- `config.js` の `oracle.password` にフォールバックとして実パスワードがハードコードされていた
  ものを発見（`routes/sync.js` の MEBIUS 連携機能実装時に混入、下記参照）。git 履歴に残る前に
  デフォルト値を削除し、`process.env.MEBIUS_ORACLE_PASSWORD` の指定を必須化（未設定時は
  Oracle 同期機能が接続エラーとなる）
- `.gitignore` に `db/backups/`・`scripts/*.log`・`.devrelay-output-history/` を追加
  （運用生成物であり、リポジトリに含める意図のないもの）

## 2026-09-03（記録漏れの遡及ドキュメント化）: MEBIUS Oracle DB 連携 + company_code マルチテナント化 + Android dev/prod チャネル分離

以下は既に実装・稼働済みだったがドキュメント未整備だったため、このタイミングでまとめて記録する
（実装日時そのものは本エントリの日付と一致しない可能性がある）。

- **マルチテナント化**: 全テーブルに `company_code`（2桁）を追加し、会社単位でデータを分離。
  `db/init.js` で「DEFAULT '30' 付きで ADD COLUMN → NOT NULL 制約付きでテーブル再作成」の
  2段階マイグレーションを実施
- **MEBIUS Oracle DB 連携**（`lib/oracle.js` / `routes/sync.js` / `public/admin/sync.html`）:
  `oracledb` Thin モードで MEBIUS の部門・社員マスタを取得し、`POST /api/sync/mebius`
  （admin 限定）で `offices` / `users` へ UPSERT 同期する機能を追加
- **Android APK dev/prod チャネル分離**（詳細は MEMORY.md 参照）: `clients.is_dev` フラグ、
  `uploads/android/{dev,prod,backup}/` 構成、`routes/player.js` の
  `resolveAndroidChannelDir()`、`scripts/promote-to-prod.ps1` / `rollback-prod.ps1` を追加。
  `git push` 直後の未検証 APK が本番機に即配信される問題を解消

## 2026-09-02: YouTube タイプ追加 + version 未更新バグ修正 + クライアント error153 対応依頼

- `db/schema.sql` / `db/init.js`: contents.type の CHECK 制約に `youtube` を追加（マイグレーションは
  生きている contents テーブルを RENAME しない SQLite 公式12-step手順で実施。FK破壊なしを
  `PRAGMA foreign_key_check` + DDL文字列検証 + 前後件数一致で確認済み。バックアップは
  `db/backups/` に VACUUM INTO で自動生成）
- `routes/contents.js`: `type='youtube'` の CRUD 対応（URL は youtube.com/youtu.be/youtube-nocookie.com のみ許可）
- `routes/player.js`: `type='youtube'` は `duration_seconds=0` をそのまま配信（0=動画の長さ、クライアント側で解釈）。
  pdf/web/pdf_folder の既定秒数フォールバック挙動は不変
- `public/admin/contents.html` / `schedule.html`: YouTube タイプの作成・表示・秒数入力（0許容）に対応
- **バグ修正**: `routes/contents.js` の PUT/DELETE がコンテンツ変更時に `schedules.version` を
  更新しておらず、端末が古いプレイリストをキャッシュし続ける事故が発生（結合テストで全社共通
  スケジュールに投入した検証用 YouTube コンテンツが、削除後も稼働端末 dt-astbx5-01〜04 に残留・再生）。
  `bumpSchedulesForContent()` を追加し PUT/DELETE から呼び出すよう修正。DELETE は CASCADE で
  `schedule_contents` が消える前に呼ぶようトランザクション化。検証用ダミーデータ（tisa-android1個別
  スケジュール）で動作確認済み、稼働端末には触れていない
- 応急処置: global スケジュール（id=1）の version を手動 +1 し、混入していた幽霊プレイリストを解消
- `CLAUDE.md`: 「結合テストで global スケジュールにテストデータを入れない」運用ルールを追記
- クライアント側（signage-client-android）と DevRelay 経由で連携:
  YouTube error153（`file://` origin による IFrame API の origin 検証失敗）を報告し、
  `loadDataWithBaseURL` + `playerVars.origin` 明示による修正を依頼 → v1.83（version_code=83）で対応済み
  （コミット `b2b4c28`）。ライブ配信の強制送り上限（1時間）は v1.82 で実装済みと確認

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
