# プロジェクト固有ルール

## ベースパス

- 全ルートは `config.basePath`（デフォルト: `/tsinternal/signage-server-windows`）をプレフィクスとして使用
- IIS ARR 経由で HTTPS アクセスする構成（kitei と同じパターン）
- フロントエンド JS は `window.location.pathname` から BASE_PATH を自動検出

## マルチテナント（company_code）

- 全テーブル（offices/users/clients/contents/schedules/schedule_contents/schedule_content_time_rules）に
  `company_code`（2桁、例: 05, 30）を持ち、これで会社単位にデータを分離する
- 既存 DB へのマイグレーションは `db/init.js` 内で「DEFAULT '30' で追加 → NOT NULL 制約付きで
  テーブル再作成」の2段階で実施済み（`ALTER TABLE ADD COLUMN` では NOT NULL 制約を後付けできないため）
- 新しいテーブル・エンドポイントを追加する際は、SELECT/INSERT/UPDATE/DELETE すべてに
  `company_code` の絞り込み・付与を忘れないこと（テナント越境防止）
- **未認証エンドポイントも例外ではない**（2026-09-06〜）: `GET /api/player/unassigned-clients`
  は端末セットアップ前で `client_key` を持たないため意図的に未認証だが、company_code
  フィルタが抜けていたため他社の未割当端末を巻き込む恐れがあった。未認証エンドポイントを
  新設する際は `config.defaultCompanyCode` で絞り込むこと
- **初期データ（`db/seed.sql`）の会社コードは `__COMPANY_CODE__` プレースホルダを使うこと**
  （2026-09-06〜）: `db/init.js` が `config.defaultCompanyCode`（`.env` の
  `SIGNAGE_DEFAULT_COMPANY_CODE`）で置換する。以前は `'30'` を直書きしていたため、
  お客様環境（会社コード `05` 等）で `db:init` すると初期 admin が自社の会社コードで
  作られず、ログイン後に自社データが一切見えない状態になっていた

## コンテンツタイプ

| type | 説明 |
|------|------|
| `web` | Web URL 表示 |
| `pdf` | PDF ファイル表示（サーバーにアップロード） |
| `pdf_folder` | SMB 共有フォルダ内の PDF をローテーション表示 |
| `youtube` | YouTube 動画埋め込み表示（url に視聴URL。youtube.com/youtu.be/youtube-nocookie.com のみ許可） |

## コンテンツ変更時の version 自動更新（2026-09-02 バグ修正）

- `routes/contents.js` の PUT `/:id` / DELETE `/:id` は、そのコンテンツを使用している
  スケジュール（global/client 問わず）の `schedules.version` を必ず +1 する
  （`bumpSchedulesForContent()`）。プレイヤー端末は version の変化でのみキャッシュを
  再取得するため、これを忘れるとコンテンツを更新・削除しても端末に反映されない
- DELETE は CASCADE で `schedule_contents` の関連行が消える**前**に version を上げる必要が
  あるため、`db.transaction()` でラップして呼び出し順序を保証している
- コンテンツ本体を直接 DB 操作（SQL直叩き等）で書き換えた場合は、上記の自動更新が
  働かないため、対象スケジュールの `version` を手動で +1 すること

## pdf_folder の暗号化

- SMB パスワードは AES-256-CBC で暗号化して DB 保存・API 配信
- 鍵: 環境変数 `SIGNAGE_ENCRYPTION_KEY` を SHA-256 ハッシュ化して 32 バイト鍵として使用
- IV: 暗号文の先頭 16 バイト（ランダム生成）
- 出力: Base64 エンコード（IV + 暗号文）
- Android 側で同じ鍵・方式で復号する

## pdf_folder の duration ロジック（仕様 3.4 節）

- `first_page_only=true`: `pdf_page_duration=null`、`duration_seconds=入力値`
- `first_page_only=false`: `pdf_page_duration=入力値`、`duration_seconds=入力値`

## Player API のプレイリスト構築（2026-09-06〜 共通関数化済み）

- 従来 `routes/player.js` の schedule エンドポイントは global と client の 2 箇所でほぼ同一の
  entry 組み立てロジックを重複させており、「新しいタイプやフィールドを追加する際は両方直す」
  運用だった（過去に片方だけ直して pdf_folder が client スコープで動かなかった実障害あり）。
  2026-09-06 に `appendScheduleContents(db, schedule, scopeName, playlist, ctx)` へ共通関数化し、
  global/office/client の3スコープすべてがこの1関数を通るようになった
- **新しいコンテンツタイプやフィールドを追加する際は `appendScheduleContents()` のみを修正すれば
  3スコープ全てに反映される**（もう複数箇所を直す必要はない）

## 拠点別スケジュール（scope='office'、2026-09-06〜）

- `schedules.scope` は `'global' | 'office' | 'client'` の3値（CHECK制約）。`office_id` カラムで
  拠点に紐づく。1拠点1スケジュールを `ux_schedules_office_unique`（部分UNIQUEインデックス、
  `WHERE scope='office' AND office_id IS NOT NULL`）で DB レベル保証
- **プレイリストは global → office → client の順に連結**（置換ではなく積み増し）。
  **再生時間帯（play_start_time/play_end_time/default_duration）は client > office > global の
  優先順位**（`clientSchedule || officeSchedule || globalSchedule`）
- API: `GET/PUT /api/schedules/office/:officeId`（`routes/schedules.js`）。RBAC は admin/hq が
  全拠点、branch は自拠点のみ（他拠点403・他社/未存在404）。`PUT /api/clients/:id` が
  `office_id` を受理するようになった（端末の拠点再割り当て、admin/hq 限定、branch が送ると403）
- **version は絶対に減少させてはならない。** `clients.schedule_epoch` / `served_version` で
  ラチェットする: `version = global.version + office.version + client.version + schedule_epoch`
  を計算し、`served_version` より小さければ `schedule_epoch` を加算して吸収してから配信する
  （Android 側の version 比較演算子が `!=` か `>` か不明なため、減少すると端末が二度と
  更新を取りに行かなくなるリスクがある）。拠点無効化・削除・端末の拠点移動は全て減少しうる経路
  なので、これらを追加・変更する際は必ずこのラチェットを通すこと。変化のないポーリングでは
  DB 書き込みを発生させない設計（WAL 肥大化防止）
- `routes/offices.js` の `DELETE /:id` は `clients` の所属チェックに加え、`scope='office'` の
  スケジュール存在チェックも行う（`ON DELETE CASCADE` で気付かないうちにスケジュールごと
  消えるのを防止するため。両チェックとも 400 で拒否、端末チェックが先）

## SQLite マイグレーション注意点

- `ALTER TABLE RENAME TO` で親テーブルをリネームすると、子テーブルの FK 参照先が自動追従してリネーム後のテーブルを向く
- 親テーブルを再作成する場合は、**依存する子テーブルも一緒に再作成する**こと
- `db/init.js` の contents テーブルマイグレーションで実装済み

## Android APK 自動更新（dev/prod チャネル分離、2026-09-03〜）

- `uploads/android/{dev,prod,backup}/` にそれぞれ `version.json` + APK を配置する2チャネル方式
  （`git push` 直後の未検証APKが本番機に即配信されるのを防ぐため）
- `clients.is_dev`（1=dev, 0=prod）のみでチャネルを決定する。`routes/player.js` の
  `resolveAndroidChannelDir(client)` が `update/check` / `update/download` 共通で使用され、
  クエリパラメータ等での上書きは不可。選択チャネルに version.json + APK が両方揃っていない
  場合はもう一方 → 旧 `uploads/android/` 直下の順にフォールバック
- `is_dev` の変更は admin/hq ロール限定（`routes/clients.js`、branch は 403）
- `scripts/sync-android-apk.ps1` は `uploads/android/dev/` にのみ同期（GitHub から自動、15分間隔）
- `scripts/promote-to-prod.ps1`（`.bat` 経由）で dev → prod へ手動反映。反映前に旧 prod を
  `backup/` へ退避、差分がある場合は `y` 入力必須の確認プロンプトあり
- `scripts/rollback-prod.ps1` で `backup/` から1つ前の版数に復元可能
- **PowerShell の BOM 罠**: コンソールが CP932 のため、日本語を含む `.ps1` は UTF-8 **BOM 付き**
  必須（BOM なしだと Shift-JIS 誤読でパースエラー）。逆に `.bat` は日本語を書かず ASCII のみ、
  `version.json` 等のデータファイルは **BOM なし**必須（Node.js の `JSON.parse` が壊れるため）。
  この3者の BOM 要否は覚え間違えやすいので要注意（詳細は MEMORY.md 参照）

## MEBIUS Oracle DB 連携（マスタ同期、2026-09-03〜）

- `lib/oracle.js`: `oracledb` の Thin モード（Oracle Client インストール不要）で MEBIUS の
  部門マスタ・社員マスタから `fetchDepartments()` / `fetchEmployees()` を取得
- `routes/sync.js`: `POST /api/sync/mebius`（admin 限定）で Oracle マスタ → `offices`/`users`
  へ UPSERT 同期。office code = company_code + 部門コード、username = company_code + 社員コード。
  admin/hq ロールのユーザーは上書き対象から保護、新規ユーザーの初期パスワードは username と同一
  （bcrypt ハッシュ化）
- 接続情報は `config.oracle`（`MEBIUS_ORACLE_*` 環境変数）。**password にハードコードの
  デフォルト値を絶対に持たせないこと**（2026-09-03 に実パスワードのフォールバックが
  混入しコミット前に発覚・削除した経緯あり）。環境変数未設定時は接続エラーとする

## HENNGE One SAML SSO ログイン（2026-09-05〜）

`@node-saml/node-saml` を passport なしで直接使用（`getAuthorizeUrlAsync()` /
`validatePostResponseAsync()` の2メソッドで完結）。既存の `routes/auth.js` /
`middleware/auth.js` / `middleware/rbac.js` は無変更。`routes/sso.js` が
`req.session.user` を作る第2の経路を足すだけ。

構成: `config/sso.json`（gitignore、`config/sso.example.json` がテンプレート）→
`config.js` の `loadSsoConfig()` → `config.sso.enabled` → `server.js` が
`${BASE_PATH}/api/auth/sso` に `routes/sso.js` を条件付きマウント。
未配置なら `/api/auth/sso/status` が 404 になり `login.html` が SSO ボタンを非表示にする。

**実装上の地雷（変更時に必ず守ること）:**

1. **`GET /sso/login` では `req.session` に一切書き込まない。**
   ACS（`POST /sso/acs`）は IdP からのクロスサイト POST であり、`express-session` の
   Cookie は `sameSite:'lax'` のため POST では送信されない。ここで
   `req.session.samlRequestId` 等を書いても ACS 側では読めず必ず失敗する。
   InResponseTo の検証（リプレイ・CSRF 対策）は node-saml 既定のインメモリ
   `cacheProvider` に完全委任する設計とすること（`lib/saml.js` の
   `validateInResponseTo: ValidateInResponseTo.always` を緩めない）。
   PM2 再起動でキャッシュは消えるが、再起動直後の進行中ログインが1回失敗するだけ。
2. **`session.cookie.secure` を `true` にしない。**
   IIS ARR が `X-Forwarded-Proto: https` を必ず付ける保証がなく、`true` にすると
   Cookie が発行されずログイン不能になる（`server.js` の session 設定は既存のまま）。
3. **`sso.sp.acsUrl` / `sso.sp.issuer` は `config/sso.json` の固定値を使い、
   `req.protocol` / `req.headers.host` から動的に組み立てない。**
   node-saml が Assertion の `Destination` をこの値と照合するため、IIS ARR 経由で
   1 文字でも異なる値になると検証失敗する。
4. **`express.urlencoded` の body サイズ上限は `limit:'2mb'`（`server.js`）。**
   既定 100kb だと SAMLResponse（Base64 で数十〜百数十 KB）を受け切れず ACS が失敗する。
5. **`req.session.user` のキー構成を変えない。**
   `routes/auth.js` の `sessionUser`（`id`/`company_code`/`username`/`display_name`/
   `role`/`office_id`）と `routes/sso.js` の `req.session.user` は 1 バイトも違わない
   形にすること。全 API がこの形に依存してテナント絞り込みしている
   （マルチテナント節参照）。
6. **NameID → users 突合は必ず `username + company_code` の複合条件（`lib/saml.js`
   の `resolveUser()`）。**
   HENNGE テナントには同一社員コード（例 `097010`）が会社コード違い（`05`/`30`/`88`）
   で**別人**として登録されている。`username` 単独の SELECT では他社の同一社員コード
   ユーザーが誤ってログインできる余地が生まれる。`allowedCompanyCodes` によるガードも
   必須項目とし（`config.js` 側で空配列は起動時に警告して SSO 自体を無効化）、二重に防御する。
7. **自動プロビジョニングはしない。** `users` に存在しない NameID は
   `sso_error=not_registered` で `login.html` に差し戻すだけで、レコードを新規作成しない。
8. **ACS 成功時は必ず `req.session.regenerate()` でセッション ID を再生成してから
   `req.session.user` を書く**（セッション固定化対策）。
9. **RelayState / `?next=` は `${basePath}/` 始まりのみ許可するホワイトリスト検証
   （`isSafeRelayState()`）を通す。** オープンリダイレクト対策。
10. **IdP-Initiated SSO は使わない（要件で不要と確定済み）。**
    そのため `validateInResponseTo: ValidateInResponseTo.always` を緩める変更は
    実質的な CSRF / リプレイ対策の無効化になるため行わないこと。
