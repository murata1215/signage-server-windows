<!-- DevRelay Agreement v6 -->
See `rules/devrelay.md` for DevRelay rules.
<!-- /DevRelay Agreement -->

---

## プロジェクト概要

デジタルサイネージ管理サーバー（Windows版）。Node.js + Express + SQLite + PM2 で動作。

## 技術スタック

| 項目 | 技術 |
|------|------|
| ランタイム | Node.js 24 |
| フレームワーク | Express.js 4.x |
| DB | SQLite3（better-sqlite3、WAL モード） |
| 認証 | express-session + bcrypt |
| プロセス管理 | PM2 |
| フロントエンド | バニラ HTML/CSS/JS |

## コマンド

- `npm run dev` — 開発サーバー（--watch、ポート 3001）
- `npm run db:init` — DB 初期化（何度実行しても安全）
- `npm run pm2:start` — PM2 本番起動
- `npm run pm2:stop` — PM2 停止
- `npm run pm2:logs` — ログ確認

## 環境変数（2026-09-05〜: `.env` / dotenv 経由。`.env.example` 参照）

サーバー起動時に `server.js` 先頭で `dotenv.config()` を実行し `.env` を読み込む
（`.env` は gitignore 対象。`.env.example` をコピーして作成する）。

| 変数 | デフォルト | 説明 |
|------|-----------|------|
| PORT | 3001 | サーバーポート |
| NODE_ENV | development | `production` かつ SESSION_SECRET 未設定/デフォルト値のままだと起動時に fail-fast で停止 |
| BASE_PATH | /tsinternal/signage-server-windows | URL ベースパス（IIS ARR 用）。管理画面 JS 側は URL から自動検出するため無関係 |
| SESSION_SECRET | (内蔵値、本番では必須) | セッション暗号化キー |
| SIGNAGE_ENCRYPTION_KEY | (内蔵値) | SMB パスワード暗号化キー（AES-256-CBC）。**Android クライアントと共有**のため単独変更不可（`lib/crypto.js` 参照） |
| SIGNAGE_DEFAULT_COMPANY_CODE | 30 | このサーバー（お客様）のデフォルト会社コード。`npm run db:init` が作成する初期 admin ユーザー・全社共通スケジュールの company_code、および `GET /api/player/unassigned-clients` の絞り込みに使用（2026-09-06〜。以前はどこからも参照されない死に設定だった）。`config/sync.json` の `companyCodes` と一致させること |
| MEBIUS_ORACLE_PASSWORD | (デフォルトなし) | MEBIUS Oracle 接続パスワード。接続先ホスト・対象会社コード・SELECT SQL は `config/sync.json`（`config/sync.example.json` がテンプレート、gitignore 対象）に分離。同ファイル未配置なら同期機能（`routes/sync.js`）は起動時にルートごとマウントされない |
| ANDROID_APK_SOURCE_URL | (未設定＝現行 GitHub) | Android APK OTA 配信元の上書き（`scripts/sync-android-apk.ps1`） |

## HENNGE One SAML SSO ログイン（2026-09-05〜）

既存の username/password ログイン（`routes/auth.js`、無変更）に加え、HENNGE One（Access Control）を
IdP とする SAML 2.0 SSO ログインを追加。接続情報は `config/sso.json`（`config/sso.example.json` が
テンプレート、gitignore 対象）に分離。**同ファイル未配置なら `config.sso.enabled=false` となり、
`server.js` は SSO ルート（`routes/sso.js`）自体をマウントしない**（`config/sync.json` +
`config.oracle.enabled` と同じパターン）。

- IdP から受け取る NameID は `05099999@sso.atg.co.jp` 形式（会社コード2桁＋社員コード6桁＝8桁固定）。
  `lib/saml.js` の `resolveUser()` がローカル部をそのまま `users.username` として突合する
- 自動プロビジョニングはしない。`users` に該当レコードが存在し、かつ `allowedCompanyCodes` に
  会社コードが含まれる場合のみログイン許可（HENNGE 側には同一社員コードが会社コード違いで
  別人として存在するため、`username + company_code` の複合条件が必須）
- 詳細な設計・地雷ポイントは `rules/project.md` の「HENNGE One SAML SSO」節を参照

## DB テーブル

| テーブル | 説明 |
|----------|------|
| offices | 拠点（営業所） |
| users | 管理ユーザー（admin/hq/branch） |
| clients | クライアント端末（UUID client_key 付き） |
| contents | 表示コンテンツ（PDF / Web URL / PDFフォルダ SMB / YouTube） |
| schedules | スケジュール定義（global / office / client。office は 2026-09-06〜） |
| schedule_contents | スケジュール ↔ コンテンツ関連 |
| schedule_content_time_rules | 時間帯別表示秒数ルール |

## ダッシュボード再生状態・スクリーンショット表示（2026-09-06〜）

`clients` に4カラム追加: `playback_state`（TEXT、JSON をそのまま保存・未検証）/
`playback_updated_at` / `apk_version`（一覧表示用に列へ転記） / `screenshot_updated_at`（撮影時刻）。

- **ハートビート契約**: `POST {BASE_PATH}/api/player/heartbeat?key={client_key}` は JSON ボディを
  任意項目として受理する（`apk_version` / `content_name` / `content_type` / `screen_index` /
  `screen_total` / `pdf_page` / `pdf_total` / `schedule_version` / `webview_version` /
  `proxy_state` / `crash_count` 等）。**空ボディ POST（Content-Type なし）は必ず 200 で受理し、
  `last_seen_at` のみ更新する後方互換を維持すること**（現行 Android クライアントは空ボディ送信）。
  サーバーは中身を検証しない（クライアント側の項目追加でサーバー改修が不要な設計）。
  `public/admin/index.html` の `parsePlaybackState()` / `renderPlaybackCell()` が表示側で吸収する
- **スクリーンショット配信の権限**: `GET {BASE_PATH}/api/screenshots/:clientId`
  （`server.js`）は `routes/clients.js` の一覧絞り込みと同条件（`company_code` 一致 +
  `role==='branch'` なら `office_id` 一致）を必ず適用する。権限不足・未存在ともに `404`
  （存在の有無を漏らさないため `403` は使わない）。新しいスクリーンショット関連 API を追加する際は
  同じスコープ検証を必ず踏襲すること（マルチテナント越境防止）
- **画面種別ごとの制約**: YouTube はスクリーンショット取得が原理的に不可能
  （`WebView.draw()` はソフトウェア描画パスのため video フレームが乗らない）。
  ダッシュボードは `playback_state.content_type === 'youtube'` の場合「動画は取得不可」、
  それ以外の未受信は「未受信」とプレースホルダを出し分ける（一律「No Image」にしない）
- **スクリーンショットのキャッシュ**: `screenshot_updated_at` をキャッシュバスターに使うこと
  （`Date.now()` は `Cache-Control: max-age=30` を無効化してしまう）。10分以上古い画像は
  半透明＋警告色で表示し、停止端末の古い画面を「現在の画面」と誤読させない
- multer の `diskStorage` は宛先ファイル名が `{client_id}.jpg` 固定（常に上書き）のため、
  アップロード拒否時（サイズ超過・不正フィールド名等）に multer が宛先ファイルを削除すると
  **直前まで正常だったスクリーンショットが消える**副作用がある。ルート単位のエラーハンドラで
  JSON `400` を返すのみで、この上書き挙動自体は現状未対策（Android 側が2MB制限を守る前提）

## 結合テスト時の注意（重要）

**全社共通スケジュール（scope='global'）へのテストデータ投入は禁止。**
global スケジュールは全稼働端末に即時配信されるため、検証用コンテンツを一時登録すると
稼働中の全端末に混入し、実機で誤表示・エラーが発生する（2026-09-02 の YouTube 検証で実際に発生）。

**この禁止は拠点別スケジュール（scope='office'、2026-09-06〜）にも拡張する。特に稼働5台が
全て所属する `office_id=77` のスケジュールは、実質 global と同じ危険度**（office_id=77 に
スケジュールを作成・変更すると稼働5台全てに即時配信される）。

検証には以下のいずれかを使う:
- 長期オフラインの検証専用端末 `tisa-android1`（client_id=1）の個別スケジュール
- `is_active=0` のスケジュール
- 稼働端末が所属しない拠点（`office_id != 77`）の拠点別スケジュール
- 別ポートの一時サーバー（本番 DB のコピーを使う場合は VACUUM INTO でバックアップしてから作業）

なお、コンテンツの `PUT` / `DELETE`（`routes/contents.js`）は該当スケジュールの `version` を
自動的に +1 する（2026-09-02 修正）。プレイヤー端末は version の変化でのみキャッシュを再取得するため、
コンテンツ本体を直接 DB 操作で書き換えた場合は、対象スケジュールの `version` を手動で +1 しないと
端末に反映されない点に注意。
