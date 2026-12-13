# Antigravity Context HUD - uninstall.ps1
$ErrorActionPreference = "Stop"

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$isJa = [System.Globalization.CultureInfo]::CurrentUICulture.Name.StartsWith("ja")

$coreDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$patcher = Join-Path $coreDir "patcher.js"

$exe = Join-Path $env:LOCALAPPDATA "Programs\antigravity\Antigravity.exe"
$asar = Join-Path $env:LOCALAPPDATA "Programs\antigravity\resources\app.asar"

if (-not (Test-Path $exe) -or -not (Test-Path $asar)) {
    if ($isJa) {
        Write-Host "[エラー] Antigravity のインストールが見つかりません: $exe" -ForegroundColor Red
    } else {
        Write-Host "[ERROR] Antigravity installation not found: $exe" -ForegroundColor Red
    }
    exit 1
}

Write-Host "========================================================" -ForegroundColor Cyan
if ($isJa) {
    Write-Host " Antigravity: コンテキストHUD アンインストール (元に戻す)" -ForegroundColor Cyan
} else {
    Write-Host " Antigravity: Context HUD Uninstallation (Restore)" -ForegroundColor Cyan
}
Write-Host "========================================================" -ForegroundColor Cyan
Write-Host ""

# 1. Close Antigravity if running
$wasRunning = [bool](Get-Process Antigravity -ErrorAction SilentlyContinue)
if ($wasRunning) {
    if ($isJa) {
        Write-Host "[1/3] Antigravity を終了しています..." -ForegroundColor Cyan
    } else {
        Write-Host "[1/3] Closing Antigravity..." -ForegroundColor Cyan
    }

    Get-Process Antigravity -ErrorAction SilentlyContinue | ForEach-Object { [void]$_.CloseMainWindow() }
    $deadline = (Get-Date).AddSeconds(10)
    while ((Get-Process Antigravity -ErrorAction SilentlyContinue) -and (Get-Date) -lt $deadline) {
        Start-Sleep -Milliseconds 500
    }
    Get-Process Antigravity -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
} else {
    if ($isJa) {
        Write-Host "[1/3] Antigravity は起動していません (スキップ)" -ForegroundColor Gray
    } else {
        Write-Host "[1/3] Antigravity is not running (Skipping)" -ForegroundColor Gray
    }
}

# 2. Wait for file unlock
if ($isJa) {
    Write-Host "[2/3] ファイルの排他ロック解除を待機中..." -ForegroundColor Cyan
} else {
    Write-Host "[2/3] Waiting for file access..." -ForegroundColor Cyan
}

$deadline = (Get-Date).AddSeconds(15)
while ((Get-Date) -lt $deadline) {
    try {
        $f = [System.IO.File]::Open($asar, "Open", "ReadWrite", "None")
        $f.Close()
        break
    } catch {
        Start-Sleep -Milliseconds 500
    }
}

# 3. Revert patch
if ($isJa) {
    Write-Host "[3/3] パッチを解除して元に戻しています..." -ForegroundColor Cyan
} else {
    Write-Host "[3/3] Reverting patch..." -ForegroundColor Cyan
}

$exitCode = 1
if (Get-Command node -ErrorAction SilentlyContinue) {
    $proc = Start-Process -FilePath "node.exe" -ArgumentList @("`"$patcher`"", "--restore") -Wait -PassThru -WindowStyle Hidden
    $exitCode = $proc.ExitCode
} else {
    $env:ELECTRON_RUN_AS_NODE = "1"
    try {
        $proc = Start-Process -FilePath $exe -ArgumentList @("`"$patcher`"", "--restore") -Wait -PassThru -WindowStyle Hidden
        $exitCode = $proc.ExitCode
    } finally {
        Remove-Item Env:\ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
    }
}

if ($exitCode -ne 0) {
    if ($isJa) {
        Write-Host "[エラー] パッチ解除に失敗しました (終了コード: $exitCode)。" -ForegroundColor Red
        Write-Host "何かキーを押すと終了します..." -ForegroundColor Gray
    } else {
        Write-Host "[ERROR] Revert failed with exit code $exitCode." -ForegroundColor Red
        Write-Host "Press any key to exit..." -ForegroundColor Gray
    }
    [void][System.Console]::ReadKey($true)
    exit $exitCode
}

Write-Host ""
if ($isJa) {
    Write-Host "[成功] パッチの解除が完了しました！" -ForegroundColor Green
} else {
    Write-Host "[SUCCESS] Mod reverted successfully!" -ForegroundColor Green
}

if ($wasRunning) {
    if ($isJa) {
        Write-Host "Antigravity を独立プロセスとして再起動しています..." -ForegroundColor Cyan
    } else {
        Write-Host "Restarting Antigravity as independent process..." -ForegroundColor Cyan
    }
    Start-Process "explorer.exe" -ArgumentList "`"$exe`""
}

Write-Host ""
Write-Host "========================================================" -ForegroundColor Green
if ($isJa) {
    Write-Host "[完了] アンインストールが正常に完了しました！" -ForegroundColor Green
    if ($wasRunning) {
        Write-Host "Antigravity を初期状態で再起動しました。" -ForegroundColor Cyan
    } else {
        Write-Host "Antigravity は初期状態に戻りました。" -ForegroundColor Cyan
    }
    Write-Host ""
    Write-Host "このウィンドウを閉じるか、何かキーを押すと終了します..." -ForegroundColor Gray
} else {
    Write-Host "[SUCCESS] Uninstallation completed successfully!" -ForegroundColor Green
    if ($wasRunning) {
        Write-Host "Antigravity has been restarted in vanilla state." -ForegroundColor Cyan
    } else {
        Write-Host "Antigravity is restored to vanilla state." -ForegroundColor Cyan
    }
    Write-Host ""
    Write-Host "You may close this window or press any key to exit..." -ForegroundColor Gray
}
Write-Host "========================================================" -ForegroundColor Green
[void][System.Console]::ReadKey($true)
