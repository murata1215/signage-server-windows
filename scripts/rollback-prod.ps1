# ============================================================
# rollback-prod.ps1
# ============================================================
# uploads/android/backup/ ni taihi sareta chokkin no APK/version.json
# wo mochiite, uploads/android/prod/ wo 1tsu mae no ban-suu ni modosu script.
#
# Zentei: promote-to-prod.ps1 jikkou ji ni ika ga backup/ ni hozon sareru
#   - signage-android-v{code}.apk   (rollback mae no APK)
#   - version-v{code}.json          (rollback mae no version.json)
# Kono script wa backup/ nai de mottomo saikin ni sakusei sareta
# signage-android-v{code}.apk (= chokkin no promote de taihi sareta,
# 1tsu mae no prod ban) wo saiken suru.
#
# Usage:
#   powershell -ExecutionPolicy Bypass -File scripts\rollback-prod.ps1
# ============================================================

$ErrorActionPreference = "Stop"

$SCRIPT_DIR = Split-Path -Parent $MyInvocation.MyCommand.Path
$PROJECT_DIR = Split-Path -Parent $SCRIPT_DIR
$ANDROID_DIR = Join-Path $PROJECT_DIR "uploads\android"
$PROD_DIR = Join-Path $ANDROID_DIR "prod"
$BACKUP_DIR = Join-Path $ANDROID_DIR "backup"
$LOG_FILE = Join-Path $SCRIPT_DIR "promote-to-prod.log"

$PROD_VERSION_FILE = Join-Path $PROD_DIR "version.json"
$PROD_APK_FILE = Join-Path $PROD_DIR "signage-android.apk"

$timestamp = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
$executor = $env:USERNAME

function Write-Log($message) {
    Add-Content -Path $LOG_FILE -Value "[$timestamp] $message" -Encoding UTF8
}

Write-Host "============================================================"
Write-Host " Android APK 本番ロールバック"
Write-Host "============================================================"

# --- 現在の prod バージョンを取得 ---
$currentCode = "(不明)"
if (Test-Path $PROD_VERSION_FILE) {
    try {
        $currentCode = (Get-Content $PROD_VERSION_FILE -Raw | ConvertFrom-Json).version_code
    } catch {
        $currentCode = "(不明)"
    }
}

# --- backup/ 内で最も新しく作成された signage-android-v{code}.apk を探す ---
if (!(Test-Path $BACKUP_DIR)) {
    Write-Host "ERROR: backup ディレクトリが見つかりません（$BACKUP_DIR）"
    exit 1
}

$backupApks = Get-ChildItem -Path $BACKUP_DIR -Filter "signage-android-v*.apk" |
    Sort-Object LastWriteTime -Descending

if ($backupApks.Count -eq 0) {
    Write-Host "ERROR: backup/ に APK のバックアップが見つかりません。ロールバックできません。"
    Write-Log "FAILED(rollback) executor=$executor reason=no backup apk found"
    exit 1
}

$targetBackupApk = $backupApks[0]
if ($targetBackupApk.Name -notmatch 'signage-android-v(\d+)\.apk') {
    Write-Host "ERROR: バックアップファイル名からバージョンを取得できません: $($targetBackupApk.Name)"
    exit 1
}
$targetCode = $matches[1]
$targetVersionFile = Join-Path $BACKUP_DIR "version-v$targetCode.json"

if (!(Test-Path $targetVersionFile)) {
    Write-Host "ERROR: 対応する version-v$targetCode.json が backup/ に見つかりません。ロールバックできません。"
    Write-Log "FAILED(rollback) executor=$executor reason=version-v$targetCode.json not found"
    exit 1
}

Write-Host ""
Write-Host "本番 v(code=$currentCode) -> v(code=$targetCode) にロールバックします"
Write-Host "  APK:         $($targetBackupApk.FullName)"
Write-Host "  version.json: $targetVersionFile"
Write-Host ""

$answer = Read-Host "この内容でロールバックします。よろしいですか？ [y/N]"
if ($answer -ne "y") {
    Write-Host "中止しました。"
    Write-Log "CANCELLED(rollback) executor=$executor old=$currentCode new=$targetCode"
    exit 0
}

try {
    Copy-Item -Path $targetBackupApk.FullName -Destination $PROD_APK_FILE -Force
    Copy-Item -Path $targetVersionFile -Destination $PROD_VERSION_FILE -Force
} catch {
    Write-Host "ERROR: ロールバック処理に失敗しました: $_"
    Write-Log "FAILED(rollback) executor=$executor old=$currentCode new=$targetCode reason=$_"
    exit 1
}

Write-Log "SUCCESS(rollback) executor=$executor old=$currentCode new=$targetCode"

Write-Host ""
Write-Host "============================================================"
Write-Host " ロールバック完了: code=$targetCode"
Write-Host "============================================================"
Write-Host (Get-Content $PROD_VERSION_FILE -Raw)
