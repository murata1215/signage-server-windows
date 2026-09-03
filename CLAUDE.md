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

## 環境変数

| 変数 | デフォルト | 説明 |
|------|-----------|------|
| PORT | 3001 | サーバーポート |
| BASE_PATH | /tsinternal/signage-server-windows | URL ベースパス（IIS ARR 用） |
| SESSION_SECRET | (内蔵値) | セッション暗号化キー |
| SIGNAGE_ENCRYPTION_KEY | (内蔵値) | SMB パスワード暗号化キー（AES-256-CBC） |
| MEBIUS_ORACLE_HOST/PORT/SERVICE/USER/PASSWORD | (PASSWORDのみデフォルトなし) | MEBIUS Oracle DB 連携用（`routes/sync.js`）。PASSWORD は 2026-09-03 にハードコード値を削除済み。未設定時は同期機能が使用不可 |

## DB テーブル

| テーブル | 説明 |
|----------|------|
| offices | 拠点（営業所） |
| users | 管理ユーザー（admin/hq/branch） |
| clients | クライアント端末（UUID client_key 付き） |
| contents | 表示コンテンツ（PDF / Web URL / PDFフォルダ SMB / YouTube） |
| schedules | スケジュール定義（global / client） |
| schedule_contents | スケジュール ↔ コンテンツ関連 |
| schedule_content_time_rules | 時間帯別表示秒数ルール |

## 結合テスト時の注意（重要）

**全社共通スケジュール（scope='global'）へのテストデータ投入は禁止。**
global スケジュールは全稼働端末に即時配信されるため、検証用コンテンツを一時登録すると
稼働中の全端末に混入し、実機で誤表示・エラーが発生する（2026-09-02 の YouTube 検証で実際に発生）。

検証には以下のいずれかを使う:
- 長期オフラインの検証専用端末 `tisa-android1`（client_id=1）の個別スケジュール
- `is_active=0` のスケジュール
- 別ポートの一時サーバー（本番 DB のコピーを使う場合は VACUUM INTO でバックアップしてから作業）

なお、コンテンツの `PUT` / `DELETE`（`routes/contents.js`）は該当スケジュールの `version` を
自動的に +1 する（2026-09-02 修正）。プレイヤー端末は version の変化でのみキャッシュを再取得するため、
コンテンツ本体を直接 DB 操作で書き換えた場合は、対象スケジュールの `version` を手動で +1 しないと
端末に反映されない点に注意。
