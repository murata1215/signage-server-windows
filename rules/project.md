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

## Player API の global / client 二重構造

- `routes/player.js` の schedule エンドポイントでは global と client の 2 箇所で entry を組み立てる
- **新しいタイプやフィールドを追加する際は必ず両方のブロックを修正すること**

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
