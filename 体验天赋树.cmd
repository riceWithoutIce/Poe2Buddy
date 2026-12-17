@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start-tree-viewer.ps1" %*
if errorlevel 1 (
  echo.
  echo Startup failed. See the error above.
  pause
)
