# ============================================================
# promote-to-prod.ps1
# ============================================================
# uploads/android/dev/ no APK/version.json wo uploads/android/prod/ e
# tegime de hanei suru script. Kore ga jikkou sareru made, prod
# channel (hon-ban ki) ni wa APK ga jido haishin sarenai.
#
# Jikkou hoho: desktop no "本番反映.lnk" wo double-click
#   -> promote-to-prod.bat -> kono script
#
# Anzen sochi:
#   - dev to prod ga douhan de areba kakunin nashi de shuuryou ("反映済みです")
#   - chigau baai wa 'y' nyuuryoku ga hitsuyou na kakunin prompt wo hyouji
#     (Enter dake / 'y' igai no nyuuryoku / Ctrl+C -> subete "中止しました" de
#      hanei sezu ni shuuryou)
#   - hanei mae ni genkou no prod APK / version.json wo backup/ e taihi
# ============================================================

$ErrorActionPreference = "Stop"

$SCRIPT_DIR = Split-Path -Parent $MyInvocation.MyCommand.Path
$PROJECT_DIR = Split-Path -Parent $SCRIPT_DIR
$ANDROID_DIR = Join-Path $PROJECT_DIR "uploads\android"
$DEV_DIR = Join-Path $ANDROID_DIR "dev"
$PROD_DIR = Join-Path $ANDROID_DIR "prod"
$BACKUP_DIR = Join-Path $ANDROID_DIR "backup"
$LOG_FILE = Join-Path $SCRIPT_DIR "promote-to-prod.log"

$DEV_VERSION_FILE = Join-Path $DEV_DIR "version.json"
$DEV_APK_FILE = Join-Path $DEV_DIR "signage-android.apk"
$PROD_VERSION_FILE = Join-Path $PROD_DIR "version.json"
$PROD_APK_FILE = Join-Path $PROD_DIR "signage-android.apk"

$timestamp = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
$executor = $env:USERNAME

function Write-Log($message) {
    Add-Content -Path $LOG_FILE -Value "[$timestamp] $message" -Encoding UTF8
}

if (!(Test-Path $BACKUP_DIR)) {
    New-Item -ItemType Directory -Path $BACKUP_DIR -Force | Out-Null
}

Write-Host "============================================================"
Write-Host " Android APK 本番反映"
Write-Host "============================================================"

# --- dev/version.json 読み込み ---
if (!(Test-Path $DEV_VERSION_FILE)) {
    Write-Host "ERROR: dev/version.json が見つかりません（$DEV_VERSION_FILE）"
    Write-Log "FAILED executor=$executor reason=dev/version.json not found"
    exit 1
}
if (!(Test-Path $DEV_APK_FILE)) {
    Write-Host "ERROR: dev/signage-android.apk が見つかりません（$DEV_APK_FILE）"
    Write-Log "FAILED executor=$executor reason=dev/signage-android.apk not found"
    exit 1
}
try {
    $devVersionJson = Get-Content $DEV_VERSION_FILE -Raw | ConvertFrom-Json
} catch {
    Write-Host "ERROR: dev/version.json の読み込みに失敗しました: $_"
    Write-Log "FAILED executor=$executor reason=dev/version.json parse error"
    exit 1
}
$devCode = $devVersionJson.version_code
$devName = $devVersionJson.version_name

# --- prod/version.json 読み込み（存在しない場合は初回反映として扱う） ---
$prodCode = $null
$prodName = "(なし)"
if (Test-Path $PROD_VERSION_FILE) {
    try {
        $prodVersionJson = Get-Content $PROD_VERSION_FILE -Raw | ConvertFrom-Json
        $prodCode = $prodVersionJson.version_code
        $prodName = $prodVersionJson.version_name
    } catch {
        Write-Host "WARN: prod/version.json の読み込みに失敗しました。初回反映として扱います。"
        $prodCode = $null
    }
}

# --- 差分表示 ---
Write-Host ""
Write-Host "本番 v$prodName($prodCode) -> v$devName($devCode) に反映します"
Write-Host ""

# --- 同一バージョンなら確認なしで終了 ---
if ($null -ne $prodCode -and $devCode -eq $prodCode) {
    Write-Host "反映済みです（本番・開発とも v$prodName / code=$prodCode）。何もしません。"
    Write-Log "SKIPPED executor=$executor old=$prodCode new=$devCode reason=already up to date"
    exit 0
}

# --- 確認プロンプト（'y' 入力必須。それ以外は全て中止） ---
$answer = Read-Host "この内容で本番に反映します。よろしいですか？ [y/N]"
if ($answer -ne "y") {
    Write-Host "中止しました。"
    Write-Log "CANCELLED executor=$executor old=$prodCode new=$devCode"
    exit 0
}

# --- 旧 prod を backup/ へ退避 ---
try {
    if (Test-Path $PROD_APK_FILE) {
        $backupApk = Join-Path $BACKUP_DIR "signage-android-v$prodCode.apk"
        Copy-Item -Path $PROD_APK_FILE -Destination $backupApk -Force
        Write-Host "旧 prod APK を退避しました: $backupApk"
    }
    if (Test-Path $PROD_VERSION_FILE) {
        $backupVersionJson = Join-Path $BACKUP_DIR "version-v$prodCode.json"
        Copy-Item -Path $PROD_VERSION_FILE -Destination $backupVersionJson -Force
        Write-Host "旧 prod version.json を退避しました: $backupVersionJson"
    }
} catch {
    Write-Host "ERROR: 旧 prod ファイルの退避に失敗しました: $_"
    Write-Log "FAILED executor=$executor old=$prodCode new=$devCode reason=backup error: $_"
    exit 1
}

# --- dev -> prod へ APK をコピー ---
try {
    if (!(Test-Path $PROD_DIR)) {
        New-Item -ItemType Directory -Path $PROD_DIR -Force | Out-Null
    }
    Copy-Item -Path $DEV_APK_FILE -Destination $PROD_APK_FILE -Force
    Write-Host "APK を反映しました: dev -> prod"
} catch {
    Write-Host "ERROR: APK のコピーに失敗しました: $_"
    Write-Log "FAILED executor=$executor old=$prodCode new=$devCode reason=apk copy error: $_"
    exit 1
}

# --- version.json を prod へ書き出し（BOM なし UTF-8） ---
# PowerShell 5.x Set-Content -Encoding UTF8 adds BOM which breaks Node.js JSON.parse.
# Use .NET WriteAllText with UTF8Encoding(false) to save without BOM
# (sync-android-apk.ps1 と同じ手法。BOM が付くと全端末の更新チェックが 500 になる既知の地雷)。
try {
    $jsonText = $devVersionJson | ConvertTo-Json -Depth 10
    $utf8NoBom = New-Object System.Text.UTF8Encoding $false
    [System.IO.File]::WriteAllText($PROD_VERSION_FILE, $jsonText, $utf8NoBom)
    Write-Host "version.json を反映しました: dev -> prod"
} catch {
    Write-Host "ERROR: version.json の書き出しに失敗しました: $_"
    Write-Log "FAILED executor=$executor old=$prodCode new=$devCode reason=version.json write error: $_"
    exit 1
}

Write-Log "SUCCESS executor=$executor old=$prodCode new=$devCode version_name=$devName"

Write-Host ""
Write-Host "============================================================"
Write-Host " 反映完了: v$devName (code=$devCode)"
Write-Host "============================================================"
Write-Host (Get-Content $PROD_VERSION_FILE -Raw)
Write-Host ""
Write-Host "本番機は次回の update/check アクセス時からこの内容を取得します。"
