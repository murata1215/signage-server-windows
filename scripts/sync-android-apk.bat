@echo off
powershell -ExecutionPolicy Bypass -File "%~dp0sync-android-apk.ps1" >> D:\tsinternal\signage-server-windows\scripts\sync-android-apk.log

pause
