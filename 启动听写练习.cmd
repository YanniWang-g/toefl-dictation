@echo off
setlocal
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-player.ps1"
if errorlevel 1 (
  echo.
  echo The TOEFL player could not start. Please send a screenshot of this window.
  pause
)
