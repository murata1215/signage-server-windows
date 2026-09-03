@echo off
REM ============================================================
REM promote-to-prod.bat
REM ============================================================
REM Desktop no shortcut kara double-click de jikkou sareru interactive
REM script. sync-android-apk.bat to chigai, kakunin prompt (Read-Host)
REM wo user ni misenakereba naranai tame, stdout wo log file ni
REM redirect SHINAI (log kirokuppuku jitai wa promote-to-prod.ps1
REM nai no Write-Log de okonau).
REM
REM Note: kono .bat file wa ASCII bunji nomi de kousei suru koto.
REM Nihongo message wa subete promote-to-prod.ps1 (BOM tsuki UTF-8)
REM gawa de hyouji suru. cmd.exe wa BOM nashi UTF-8 no .bat wo CP932
REM to shite yomu tame, mojibake dake denaku hankaku kigou no
REM byte retsu ga guuzen icchi shi parse error wo okosu osore ga aru.
REM ============================================================
powershell -ExecutionPolicy Bypass -NoProfile -File "%~dp0promote-to-prod.ps1"
echo.
pause
