# signage-server（Windows版）

デジタルサイネージ管理サーバー。Windows + Node.js + PM2 環境で動作する。

## 技術スタック

| 項目 | 技術 |
|------|------|
| ランタイム | Node.js 20+ |
| フレームワーク | Express.js 4.x |
| データベース | SQLite3（better-sqlite3、WAL モード） |
| 認証 | express-session + bcrypt |
| ファイルアップロード | multer |
| 暗号化 | AES-256-CBC（SMB パスワード暗号化） |
| プロセス管理 | PM2 |
| リバースプロキシ | IIS ARR（HTTPS 終端） |
| フロントエンド | バニラ HTML/CSS/JS（ビルドツール不要） |

## 前提条件

- Node.js v20 以上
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

## Android APK 自動更新

- `uploads/android/` に APK + version.json を配置
- `scripts/sync-android-apk.ps1` が GitHub から 15 分間隔で自動同期（タスクスケジューラ）
- Player API: `GET /api/player/update/check` + `GET /api/player/update/download`

## ディレクトリ構造

```
server.js              — Express エントリーポイント
config.js              — 設定値（ポート、DB パス、セッション）
ecosystem.config.js    — PM2 設定
web.config             — IIS ARR リバースプロキシ設定
lib/
  crypto.js            — AES-256-CBC 暗号化/復号
db/
  schema.sql           — テーブル定義（7 テーブル）
  seed.sql             — 初期データ
  init.js              — DB 初期化 + マイグレーション
  database.sqlite      — SQLite DB ファイル（.gitignore 対象）
routes/
  auth.js              — ログイン・ログアウト
  users.js             — ユーザー CRUD（admin のみ）
  offices.js           — 拠点 CRUD（admin のみ）
  clients.js           — 端末 CRUD（RBAC 付き）
  contents.js          — コンテンツ CRUD（PDF / Web / PDFフォルダ）
  schedules.js         — スケジュール管理
  player.js            — Player API（スケジュール・コンテンツ・ハートビート・APK更新）
middleware/
  auth.js              — セッション認証
  rbac.js              — ロールベースアクセス制御
public/admin/          — 管理画面 HTML/CSS/JS
uploads/               — PDF・スクリーンショット・Android APK 保存先
scripts/               — セットアップ・APK同期スクリプト
```

## 環境変数

| 変数 | デフォルト | 説明 |
|------|-----------|------|
| PORT | 3001 | サーバーポート |
| BASE_PATH | /tsinternal/signage-server-windows | URL ベースパス（IIS ARR 用） |
| NODE_ENV | development | 実行環境 |
| SESSION_SECRET | (内蔵値) | セッション暗号化キー（本番では必ず変更） |
| SIGNAGE_ENCRYPTION_KEY | (内蔵値) | SMB パスワード暗号化キー（AES-256-CBC） |

## Git リポジトリ

- **リポジトリ**: https://github.com/murata1215/signage-server
- **ブランチ**: `master`
- **デプロイ先**: `D:\tsinternal\signage-server-windows\`
