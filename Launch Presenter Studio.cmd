@echo off
setlocal
set "studioLauncher=%~dp0tools\launch.ps1"
cd /d "%SystemRoot%"
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%studioLauncher%"
set "studioExit=%errorlevel%"
if not "%studioExit%"=="0" pause
exit /b %studioExit%
