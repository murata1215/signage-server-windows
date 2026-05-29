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

## DB テーブル

| テーブル | 説明 |
|----------|------|
| offices | 拠点（営業所） |
| users | 管理ユーザー（admin/hq/branch） |
| clients | クライアント端末（UUID client_key 付き） |
| contents | 表示コンテンツ（PDF / Web URL / PDFフォルダ SMB） |
| schedules | スケジュール定義（global / client） |
| schedule_contents | スケジュール ↔ コンテンツ関連 |
| schedule_content_time_rules | 時間帯別表示秒数ルール |
