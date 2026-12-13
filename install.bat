@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0core\install.ps1"
if %ERRORLEVEL% NEQ 0 (
    echo.
    echo [ERROR] Installation failed.
    pause
)
