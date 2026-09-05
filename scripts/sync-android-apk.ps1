# ============================================================
# sync-android-apk.ps1
# ============================================================
# GitHub repository kara Android APK to version.json wo
# downloads shite uploads/android/dev/ ni haichi suru script.
#
# dev/prod channel bunri (2026-09 tsuika):
#   Kono script wa dev/ channel no mi wo koushin suru.
#   prod/ ni wa isshin sawaranai - prod/ no koushin wa
#   promote-to-prod.ps1 (desktop no "hon-ban hanei" batch) de nomi okonau.
#
# Usage:
#   Manual: powershell -ExecutionPolicy Bypass -File scripts\sync-android-apk.ps1
#   Task Scheduler: 5min interval (08:00-23:00), task name "サイネージAndroidAPKの更新"
#
# Task Scheduler registration (パスは実際の配置場所に置き換えること):
#   schtasks /create /tn "SignageAndroidAPKSync" /tr "powershell -ExecutionPolicy Bypass -File <PROJECT_DIR>\scripts\sync-android-apk.ps1" /sc minute /mo 15 /ru SYSTEM
#
# 配信元の切り替え:
#   環境変数 ANDROID_APK_SOURCE_URL が設定されていればそちらを使用する。
#   未設定なら既定の GitHub リポジトリ（murata1215/signage-client-android）を使用する。
# ============================================================

# --- Config ---
$GITHUB_BASE = if ($env:ANDROID_APK_SOURCE_URL) { $env:ANDROID_APK_SOURCE_URL } else { "https://raw.githubusercontent.com/murata1215/signage-client-android/main/release" }
$VERSION_URL = "$GITHUB_BASE/version.json"
$APK_URL = "$GITHUB_BASE/signage-android-debug.apk"

$SCRIPT_DIR = Split-Path -Parent $MyInvocation.MyCommand.Path
$PROJECT_DIR = Split-Path -Parent $SCRIPT_DIR
$ANDROID_DIR = Join-Path $PROJECT_DIR "uploads\android\dev"
$LOCAL_VERSION_FILE = Join-Path $ANDROID_DIR "version.json"
$LOCAL_APK_FILE = Join-Path $ANDROID_DIR "signage-android.apk"

$timestamp = Get-Date -Format "yyyy-MM-dd HH:mm:ss"

# --- Create directory ---
if (!(Test-Path $ANDROID_DIR)) {
    New-Item -ItemType Directory -Path $ANDROID_DIR -Force | Out-Null
    Write-Host "[$timestamp] Created directory: $ANDROID_DIR"
}

# --- Fetch version.json from GitHub ---
try {
    $remoteVersionJson = Invoke-RestMethod -Uri $VERSION_URL -Method Get -TimeoutSec 30
} catch {
    Write-Host "[$timestamp] ERROR: Failed to fetch version.json from GitHub: $_"
    exit 1
}

$remoteVersionCode = $remoteVersionJson.version_code
$remoteVersionName = $remoteVersionJson.version_name
Write-Host "[$timestamp] GitHub version: code=$remoteVersionCode, name=$remoteVersionName"

# --- Compare with local version.json ---
$localVersionCode = 0
if (Test-Path $LOCAL_VERSION_FILE) {
    try {
        $localVersionJson = Get-Content $LOCAL_VERSION_FILE -Raw | ConvertFrom-Json
        $localVersionCode = $localVersionJson.version_code
        Write-Host "[$timestamp] Local version: code=$localVersionCode"
    } catch {
        Write-Host "[$timestamp] WARN: Failed to read local version.json, will re-download"
        $localVersionCode = 0
    }
}

# --- Skip if same version ---
if ($remoteVersionCode -eq $localVersionCode) {
    Write-Host "[$timestamp] No changes (version_code=$localVersionCode). Skipping."
    exit 0
}

# --- Download APK ---
Write-Host "[$timestamp] Update detected: $localVersionCode -> $remoteVersionCode ($remoteVersionName)"
Write-Host "[$timestamp] Downloading APK..."

try {
    $ProgressPreference = 'SilentlyContinue'
    Invoke-WebRequest -Uri $APK_URL -OutFile $LOCAL_APK_FILE -TimeoutSec 120
    $apkSize = (Get-Item $LOCAL_APK_FILE).Length
    $apkSizeMB = [math]::Round($apkSize / 1MB, 1)
    Write-Host "[$timestamp] APK downloaded: ${apkSizeMB}MB"
} catch {
    Write-Host "[$timestamp] ERROR: Failed to download APK: $_"
    exit 1
}

# --- Save version.json (BOM-free UTF-8) ---
# PowerShell 5.x Set-Content -Encoding UTF8 adds BOM which breaks Node.js JSON.parse.
# Use .NET WriteAllText with UTF8Encoding(false) to save without BOM.
try {
    $jsonText = $remoteVersionJson | ConvertTo-Json -Depth 10
    $utf8NoBom = New-Object System.Text.UTF8Encoding $false
    [System.IO.File]::WriteAllText($LOCAL_VERSION_FILE, $jsonText, $utf8NoBom)
    Write-Host "[$timestamp] version.json updated"
} catch {
    Write-Host "[$timestamp] ERROR: Failed to save version.json: $_"
    exit 1
}

Write-Host "[$timestamp] Sync complete: v$remoteVersionName (code=$remoteVersionCode)"
