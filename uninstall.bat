@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0core\uninstall.ps1"
if %ERRORLEVEL% NEQ 0 (
    echo.
    echo [ERROR] Uninstallation failed.
    pause
)
