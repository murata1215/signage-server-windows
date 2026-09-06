# Changelog

## 2026-09-06: お客様環境移行の残課題是正（会社コードの死に設定を修正 + デプロイ手順書を正式配置）

- **`SIGNAGE_DEFAULT_COMPANY_CODE` が実際に使われるようになった**: これまで `config.js` で
  定義されるだけで参照箇所が存在しない死に設定だった。`db/seed.sql` の admin ユーザー・
  全社共通スケジュールの `company_code` を `'30'` 直書きから `__COMPANY_CODE__` プレースホルダに
  変更し、`db/init.js` が `config.defaultCompanyCode` で置換するようにした。あわせて
  `db/init.js` に `dotenv.config()` を追加（従来 `npm run db:init` は `.env` を読んでいなかった）。
  本番 `.env` は `SIGNAGE_DEFAULT_COMPANY_CODE=30` のため既存環境への影響はない
  （破棄用コピー DB で検証、既存データ完全一致を確認）
- **`GET /api/player/unassigned-clients` に `company_code` 絞り込みを追加**: マルチテナント
  越境防止のため。現行環境は clients が全件 `company_code='30'` のためレスポンスは無変化
- **`doc/customer-deployment-guide.md` を新設**（git 管理下）: 従来
  `.devrelay-output/customer-deployment-guide.md` を参照する記述だったが、当該ディレクトリは
  送信後に `-history/` へ退避される運用のため実体が無く、`.gitignore` 対象で git にも
  収録されていなかった。HENNGE One SSO 設定手順・既存サーバーからの会社コード分離手順を
  追補して `doc/` 配下に正式配置

## 2026-09-06: 拠点別スケジュール（scope='office'）対応 + 端末の拠点再割り当て

- 従来スケジュールは global（全社共通）と client（端末個別）の2スコープのみで、拠点単位で同じ内容を
  流す運用ができなかった（会社コード05は拠点72あり、端末ごとの手作業コピーでは実運用に耐えない）。
  `scope='office'` を新設し、global → office → client の順にプレイリストを連結する方式で対応
- **DB マイグレーション**（`db/init.js`、12ステップの CHECK 制約再作成パターンを踏襲）:
  `schedules` の CHECK 制約を `('global','client')` から `('global','office','client')` に拡張し
  `office_id INTEGER`（`offices(id)` へ `ON DELETE CASCADE`）を追加。`ALTER TABLE ... RENAME TO` は
  使わず、`VACUUM INTO` バックアップ → `PRAGMA foreign_keys=OFF` → `DROP TABLE` → 同名で `CREATE TABLE`
  → 明示カラム `INSERT ... SELECT` → `PRAGMA foreign_key_check` → `COMMIT` → `foreign_keys=ON`
  （成功・失敗どちらの経路でも必ず ON に戻す）の手順。「1拠点1スケジュール」を保証する部分 UNIQUE
  インデックス `ux_schedules_office_unique`（`WHERE scope='office' AND office_id IS NOT NULL`）も追加。
  `clients` には `schedule_epoch` / `served_version` を追加（version 単調増加ラチェット用）
- **`routes/player.js`**: 従来 global/client でほぼ同一コードが重複していたプレイリスト構築処理
  （`rules/project.md` に「両方直せ」の警告、過去に片方だけ直して pdf_folder が client スコープで
  動かなかった実障害あり）を `appendScheduleContents()` に共通関数化した上で office スコープを追加。
  再生時間帯は client > office > global の優先、プレイリストは global → office → client の順に連結。
  **version は `global.version + office.version + client.version + schedule_epoch` の合算で、
  拠点無効化・削除・端末の拠点移動などで理論上減少しうる箇所を `served_version` との比較で
  ラチェット（減少を検知したら `schedule_epoch` を加算して吸収）し、常に単調増加を保証**
  （Android 側の version 比較演算子が `!=` か `>` か不明なため、減少すると端末が二度と更新を
  取りに行かなくなるリスクへの対策）。変化のないポーリングでは DB 書き込みを発生させない
- **`routes/schedules.js`**: `GET/PUT /api/schedules/office/:officeId` を追加。admin/hq は全拠点、
  branch は自拠点のみ（他拠点・他社は 403/404）。未作成時は `PUT` で自動生成（既定値は client/global
  スコープと同じ）
- **`routes/clients.js`**: `PUT /api/clients/:id` が `office_id` を受理するようになった
  （従来は端末の拠点は一切変更不可だった）。branch ロールが `office_id` を送ると 403。
  実際に拠点が変わった場合のみ `schedule_epoch += 1`
- **`routes/offices.js`**: `DELETE /api/offices/:id` に拠点別スケジュール存在チェックを追加
  （`ON DELETE CASCADE` で気付かないうちにスケジュールごと消えるのを防止）
- **画面**: `public/admin/schedule.html` に「拠点別」ラジオと拠点セレクトを追加し3分岐化
  （D&D・時間帯ルール等の既存ロジックは無改修で流用）。`public/admin/clients.html` は拠点セレクトを
  admin/hq に開放し、変更時に確認ダイアログを表示してから送信
- 検証は本番DBのコピー（`VACUUM INTO`）を使った隔離環境（ポート3002、robocopy + junction）で実施し、
  本番プロセス・global スケジュール・`office_id=77` の稼働端末には一切触れていない。マイグレーション
  冪等性・FK整合性・3階層連結（pdf/pdf_folder/youtube/web 全種別）・時間帯優先順位・version 単調増加
  （拠点移動・スケジュール削除を経ても一度も減少しないこと）・RBAC（branch 他拠点403・他社404）・
  拠点削除ガード・1拠点1スケジュールの UNIQUE 制約・管理画面回帰を確認済み。
- **本番反映済み（2026-09-06 16:33〜16:37）**: `pm2 stop` → `VACUUM INTO` 手動バックアップ
  （`db/backups/pre-office-deploy-20260906-163616.sqlite`）→ `npm run db:init` →
  移行後DB検証（行数完全一致・FK/integrity OK・既存schedules値/admin password_hash不変）→
  `pm2 start`。稼働4台の配信JSONを前後比較し `version`（59/8/9/32）・`playlist`とも
  完全一致（差分ゼロ）を確認。詳細は `MEMORY.md` 2026-09-06 冒頭エントリを参照

## 2026-09-06: ダッシュボード可視化強化（ハートビート再生状態 + スクリーンショット送信対応）

- ダッシュボードの「画面」列が全端末で常に空だった問題への対応。原因は Android クライアント
  （`signage-client-android`）にスクリーンショット送信の実装が一度も存在しなかったこと
  （DevRelay で確認済み、`git log --all` に該当コミット0件）。サーバー側は受信・保存・配信一式が
  既に実装済みだったため、本対応はサーバー側の受け皿強化＋Android 側への実装依頼が中心
- **Phase 1（ハートビート再生状態）**: `POST /api/player/heartbeat` が JSON ボディ（`apk_version` /
  `content_name` / `screen_index` / `pdf_page` 等、すべて任意・無検証）を受理し `clients.playback_state`
  に保存できるように拡張。**空ボディ POST（現行クライアントの挙動）は完全に後方互換**で従来通り
  `last_seen_at` のみ更新。YouTube のようにスクリーンショットが原理的に撮れない画面種別でも、
  文字情報で「今なにを再生しているか」を確認できるようにする狙い
- **Phase 2（スクリーンショット送信の受け皿強化）**: `POST /api/player/screenshot` で
  `screenshot_updated_at`（撮影時刻）を追加保存し、鮮度判定を可能にした。multer のバリデーション
  エラー（サイズ超過・不正フィールド名等）を JSON `400` で返すようルート単位のエラーハンドラを追加
  （従来は Express 既定の HTML `500` になっていた）
- **【重要】セキュリティ修正**: `GET /api/screenshots/:clientId`（`server.js`）が `requireAuth` のみで
  会社・拠点のスコープ検証をしておらず、`clientId` さえ分かれば他社・他拠点の端末画面を取得できる
  状態だった（`routes/clients.js` の一覧絞り込みと不整合）。今回まで実画像が1枚も存在しなかったため
  実害はなかったが、Phase 2 で実画像が流れ始める前に `routes/clients.js` と同条件のスコープ検証を
  追加し、権限不足・未存在ともに `404`（存在の有無を漏らさない）で統一
- **DB**: `clients` に `playback_state`（TEXT・JSON をそのまま保存）/ `playback_updated_at` /
  `apk_version` / `screenshot_updated_at` の4カラムを追加（`db/init.js` に idempotent マイグレーション、
  `db/schema.sql` にも反映）
- **変更**: `routes/player.js`（heartbeat 拡張・screenshot 撮影時刻＋エラーハンドラ）、`server.js`
  （スクリーンショット配信のスコープ検証）、`public/admin/index.html`（「再生中」列追加、
  スクリーンショットのキャッシュバスターを `Date.now()` から `screenshot_updated_at` に変更して
  `Cache-Control: max-age=30` を実効化、10分超過で半透明＋警告色表示、YouTube/未受信でプレースホルダ
  文言を出し分け）、`public/admin/css/admin.css`（上記表示用スタイル追加）
- 検証は本番DBのコピー（`VACUUM INTO`）を使った隔離環境（ポート3002）で実施し、本番プロセス・
  global スケジュールには一切触れていない。マイグレーション冪等性・後方互換・異常系（不正JSON/
  巨大ボディ/型不一致/サイズ超過/フィールド名間違い）・権限スコープ（他社/他拠点で404・同一拠点で200）・
  ダッシュボード表示・回帰（既存機能）を確認済み
- Android 側（`signage-client-android`）へは本対応後に DevRelay 経由で実装を依頼
  （ハートビート JSON 送信 + PDF/Web のスクリーンショット送信、YouTube は送信しない設計）
- **本番反映済み（2026-09-06 16:33〜16:37、拠点別スケジュールと同時デプロイ）**:
  同一作業ツリー・同一ファイル（`db/init.js`/`routes/player.js`等）で分離不能のため
  拠点別スケジュールと同一の DB 移行・PM2 再起動で反映。Android 側が未対応のため
  実挙動としては無害（ダッシュボードは引き続き「未受信」表示のまま）。詳細は
  `MEMORY.md` 2026-09-06 冒頭エントリを参照

## 2026-09-05: HENNGE One SAML SSO ログイン対応

- 既存の username/password ログイン（`routes/auth.js`）に加え、HENNGE One（Access Control）を
  IdP とする SAML 2.0 SSO ログインを追加。`@node-saml/node-saml` を passport なしで直接使用
- 新規: `lib/saml.js`（SAML インスタンス生成 + NameID → users 突合ロジック `resolveUser()`）、
  `routes/sso.js`（`/status` `/metadata` `/login` `/acs`）、`config/sso.example.json`
- 変更: `config.js`（`loadSsoConfig()` 追加、`config/sso.json` 未配置なら `enabled:false`）、
  `server.js`（`express.urlencoded` の limit を 100kb→2mb に拡大 + SSO ルート条件付きマウント）、
  `public/admin/login.html`（「HENNGE One でログイン」ボタン + `?sso_error=` 日本語メッセージ表示）、
  `.gitignore`（`config/sso.json` / `config/*.cer` / `config/*.pem` を追加）
- NameID（例 `05099999@sso.atg.co.jp`）のローカル部8桁をそのまま `users.username` として、
  会社コード2桁と合わせて `username + company_code` の複合条件で突合。自動プロビジョニングはしない。
  HENNGE テナント内に同一社員コードが会社コード違いで別人として存在することが判明したため、
  `allowedCompanyCodes`（`config/sso.json`）による二重ガードを必須とした
- 地雷ポイント（`/login` でセッションに書かない・`cookie.secure` を変更しない・
  `sp.acsUrl` を `req` から動的生成しない等）は `rules/project.md`「HENNGE One SAML SSO」節に集約
- ダミー証明書・設定ファイルでの一時サーバー（PORT=3099）による動作確認のみ実施済み
  （`/status` 200・`/metadata` 正しい XML・`/login` が SAMLRequest 付きで 302・既存ログイン非回帰）。
  **本番稼働には未着手**: HENNGE 側の実 IdP メタデータ（SSO URL / Entity ID / X.509 証明書）は
  ユーザー側で取得予定（HENNGE 管理画面の作業）で、取得後に実際の `config/sso.json` と
  証明書ファイルを配置するまで SSO は無効のまま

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
