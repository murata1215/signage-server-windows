# signage-server（Windows版）

デジタルサイネージ管理サーバー。Windows + Node.js + PM2 環境で動作する。

## 技術スタック

| 項目 | 技術 |
|------|------|
| ランタイム | Node.js 24 |
| フレームワーク | Express.js 4.x |
| データベース | SQLite3（better-sqlite3、WAL モード） |
| 認証 | express-session + bcrypt |
| ファイルアップロード | multer |
| 暗号化 | AES-256-CBC（SMB パスワード暗号化） |
| プロセス管理 | PM2 |
| リバースプロキシ | IIS ARR（HTTPS 終端） |
| フロントエンド | バニラ HTML/CSS/JS（ビルドツール不要） |

## 前提条件

- Node.js 24
- PM2（`npm install -g pm2`）
- Visual Studio Build Tools（better-sqlite3 のネイティブビルドに必要）

## 初期セットアップ

### 方法1: セットアップスクリプト（推奨）

PowerShell を管理者として実行:

```powershell
cd D:\tsinternal\signage-server-windows
.\scripts\setup.ps1
```

### 方法2: 手動セットアップ

```powershell
# 依存関係インストール
npm install

# データベース初期化
npm run db:init

# PM2 で起動
pm2 start ecosystem.config.js

# プロセスリスト保存
pm2 save
```

## 操作コマンド

| コマンド | 説明 |
|----------|------|
| `npm run dev` | 開発モード起動（--watch、ポート 3001） |
| `npm run pm2:start` | PM2 で本番起動 |
| `npm run pm2:stop` | PM2 停止 |
| `npm run pm2:restart` | PM2 再起動 |
| `npm run pm2:logs` | PM2 ログ確認 |
| `npm run db:init` | DB 初期化（何度実行しても安全） |
| `pm2 status` | プロセス状態確認 |

## Windows 起動時の自動起動

```powershell
# 管理者権限で実行
pm2-startup install
pm2 save
```

## 初期アカウント

| ユーザー名 | パスワード | ロール |
|-----------|-----------|--------|
| admin | admin | admin（全権限） |

※ 初回ログイン後にパスワードを変更してください。

## 管理画面

https://service.internal.atg.co.jp/tsinternal/signage-server-windows/admin/

## コンテンツタイプ

| タイプ | 説明 |
|--------|------|
| `web` | Web URL 表示 |
| `pdf` | PDF ファイル表示（サーバーにアップロード） |
| `pdf_folder` | SMB 共有フォルダ内の PDF をローテーション表示（Android 端末のみ） |
| `youtube` | YouTube 動画埋め込み表示（視聴URLを登録。0秒指定で動画の長さ分自動再生） |

スケジュール上の各コンテンツには表示期間（`valid_from` / `valid_to`）を設定でき、
期間外は自動的に配信対象から除外される。

## マルチテナント対応

全データは `company_code`（2桁の会社コード）でテナント分離されている。管理ユーザーは
自身の `company_code` に属するデータのみ操作可能（admin を除く）。

## MEBIUS Oracle DB 連携（マスタ自動同期）

管理画面（`/admin/sync.html`）から MEBIUS（社内基幹システム）の Oracle DB に接続し、
部門マスタ・社員マスタを `offices` / `users` テーブルへ同期できる（admin 限定、
`POST /api/sync/mebius`）。接続情報は環境変数 `MEBIUS_ORACLE_*` で設定する
（`oracledb` の Thin モードを使用するため Oracle Client のインストールは不要）。

## Android APK 自動更新（dev/prod チャネル分離）

- `uploads/android/{dev,prod,backup}/` の2チャネル構成。`clients.is_dev` フラグで
  端末ごとに配信チャネルを切り替える（開発機は dev、本番機は prod）
- `scripts/sync-android-apk.ps1` が GitHub から 15 分間隔で `dev/` に自動同期（タスクスケジューラ）
- `scripts/promote-to-prod.ps1`（またはデスクトップの「本番反映」ショートカット）で
  dev → prod へ手動反映。反映前に旧 prod を `backup/` へ自動退避
- `scripts/rollback-prod.ps1` で `backup/` から直前の版数に復元可能
- Player API: `GET /api/player/update/check` + `GET /api/player/update/download`
  （レスポンスに配信元チャネル `channel: "dev"|"prod"` を含む）

## ディレクトリ構造

```
server.js              — Express エントリーポイント
config.js              — 設定値（ポート、DB パス、セッション）
ecosystem.config.js    — PM2 設定
web.config             — IIS ARR リバースプロキシ設定
lib/
  crypto.js            — AES-256-CBC 暗号化/復号
  oracle.js            — MEBIUS Oracle DB 接続・マスタ取得ユーティリティ
db/
  schema.sql           — テーブル定義（7 テーブル）
  seed.sql             — 初期データ
  init.js              — DB 初期化 + マイグレーション
  database.sqlite      — SQLite DB ファイル（.gitignore 対象）
  backups/             — VACUUM INTO によるスナップショット（.gitignore 対象）
routes/
  auth.js              — ログイン・ログアウト
  users.js             — ユーザー CRUD（admin のみ）
  offices.js           — 拠点 CRUD（admin のみ）
  clients.js           — 端末 CRUD（RBAC 付き、Android dev/prod チャネル設定含む）
  contents.js          — コンテンツ CRUD（PDF / Web / PDFフォルダ / YouTube）
  schedules.js         — スケジュール管理
  player.js            — Player API（スケジュール・コンテンツ・ハートビート・APK更新）
  sync.js              — MEBIUS Oracle DB マスタ同期（admin のみ）
middleware/
  auth.js              — セッション認証
  rbac.js              — ロールベースアクセス制御
public/admin/          — 管理画面 HTML/CSS/JS（sync.html: Oracle同期画面）
uploads/               — PDF・スクリーンショット・Android APK 保存先（android/{dev,prod,backup}）
scripts/               — セットアップ・APK同期・本番反映（promote-to-prod）・ロールバックスクリプト
```

## 環境変数

| 変数 | デフォルト | 説明 |
|------|-----------|------|
| PORT | 3001 | サーバーポート |
| BASE_PATH | /tsinternal/signage-server-windows | URL ベースパス（IIS ARR 用） |
| NODE_ENV | development | 実行環境 |
| SESSION_SECRET | (内蔵値) | セッション暗号化キー（本番では必ず変更） |
| SIGNAGE_ENCRYPTION_KEY | (内蔵値) | SMB パスワード暗号化キー（AES-256-CBC） |
| SIGNAGE_DEFAULT_COMPANY_CODE | 30 | このサーバーのデフォルト会社コード。`npm run db:init` が作成する初期 admin ユーザー・全社共通スケジュールの company_code、および `GET /api/player/unassigned-clients` の絞り込みに使用（2026-09-06〜）。`config/sync.json` の `companyCodes` と一致させること |
| MEBIUS_ORACLE_PASSWORD | （デフォルトなし） | MEBIUS Oracle DB 接続パスワード。接続先ホスト・対象会社コード・SELECT SQL は `config/sync.json`（`.gitignore` 対象、`config/sync.example.json` がテンプレート）に分離 |

詳細は `.env.example` を参照（`.env` は dotenv 経由で読み込まれる、`.gitignore` 対象）。

## お客様環境へのデプロイ

自社サーバーとは別会社コードのお客様環境へ本リポジトリをデプロイする場合は
`doc/customer-deployment-guide.md` の手順に従うこと。

## Git リポジトリ

- **リポジトリ**: https://github.com/murata1215/signage-server
- **ブランチ**: `master`
- **デプロイ先**: `D:\tsinternal\signage-server-windows\`
