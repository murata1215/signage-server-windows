# ============================================================
# signage-server Windows版 初期セットアップスクリプト
# ============================================================
# Windows 環境でのセットアップを自動化する。
#
# 使用方法（PowerShell を管理者として実行）:
#   cd D:\tsinternal\signage-server-windows
#   .\scripts\setup.ps1
#
# 前提条件:
#   - Node.js がインストール済み（v20 以上推奨）
#   - PM2 がグローバルインストール済み（npm install -g pm2）
#   - Visual Studio Build Tools がインストール済み（better-sqlite3 のビルドに必要）
# ============================================================

Write-Host "=== signage-server Windows版 セットアップ開始 ===" -ForegroundColor Cyan

# 1. 作業ディレクトリに移動
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$projectDir = Split-Path -Parent $scriptDir
Set-Location $projectDir
Write-Host "作業ディレクトリ: $projectDir"

# 2. Node.js バージョン確認
Write-Host "`n--- Node.js バージョン確認 ---" -ForegroundColor Yellow
$nodeVersion = node --version
Write-Host "Node.js: $nodeVersion"
$npmVersion = npm --version
Write-Host "npm: $npmVersion"

# 3. npm install（依存関係インストール）
Write-Host "`n--- 依存関係のインストール ---" -ForegroundColor Yellow
npm install --production
if ($LASTEXITCODE -ne 0) {
    Write-Host "エラー: npm install に失敗しました" -ForegroundColor Red
    Write-Host "Visual Studio Build Tools がインストールされているか確認してください" -ForegroundColor Red
    exit 1
}
Write-Host "依存関係のインストール完了" -ForegroundColor Green

# 4. uploads ディレクトリ作成
Write-Host "`n--- uploads ディレクトリ作成 ---" -ForegroundColor Yellow
if (!(Test-Path "uploads")) {
    New-Item -ItemType Directory -Path "uploads" | Out-Null
    Write-Host "uploads/ ディレクトリ作成完了"
}
if (!(Test-Path "uploads\screenshots")) {
    New-Item -ItemType Directory -Path "uploads\screenshots" | Out-Null
    Write-Host "uploads/screenshots/ ディレクトリ作成完了"
}

# 5. データベース初期化
Write-Host "`n--- データベース初期化 ---" -ForegroundColor Yellow
npm run db:init
if ($LASTEXITCODE -ne 0) {
    Write-Host "エラー: データベース初期化に失敗しました" -ForegroundColor Red
    exit 1
}

# 6. PM2 で起動
Write-Host "`n--- PM2 でサーバー起動 ---" -ForegroundColor Yellow
pm2 start ecosystem.config.js
if ($LASTEXITCODE -ne 0) {
    Write-Host "エラー: PM2 起動に失敗しました" -ForegroundColor Red
    exit 1
}

# 7. PM2 プロセスリストを保存（再起動時の自動復旧用）
Write-Host "`n--- PM2 プロセスリスト保存 ---" -ForegroundColor Yellow
pm2 save

Write-Host "`n=== セットアップ完了 ===" -ForegroundColor Cyan
Write-Host ""
Write-Host "サーバー状態確認:"
Write-Host "  pm2 status"
Write-Host ""
Write-Host "ログ確認:"
Write-Host "  pm2 logs signage-server"
Write-Host ""
Write-Host "管理画面:"
Write-Host "  http://localhost:3000/admin/"
Write-Host ""
Write-Host "初期アカウント:"
Write-Host "  ユーザー名: admin"
Write-Host "  パスワード: admin"
Write-Host "  ※ 初回ログイン後にパスワードを変更してください"
Write-Host ""
Write-Host "Windows起動時の自動起動を設定するには:"
Write-Host "  pm2-startup install（管理者権限で実行）"
