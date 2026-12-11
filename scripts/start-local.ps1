# start-local.ps1 — 一次啟動 shioaji-pro-app 本機三個服務（Windows）
#
#   1. shioaji server（永豐報價，127.0.0.1:21322，讀本專案 .env）
#   2. ibforder（國票下單，127.0.0.1:5007，ShioajiTest 目錄）
#   3. Vite dev server（App 畫面，127.0.0.1:5173）
#
# 用法：在專案根目錄雙擊 start-local.bat，或
#   powershell -ExecutionPolicy Bypass -File scripts\start-local.ps1
# ibforder 不在預設位置時：
#   powershell -ExecutionPolicy Bypass -File scripts\start-local.ps1 -IbfDir D:\path\to\ShioajiTest
#
# 已在跑的服務（埠已被占用）會跳過、不重複啟動。
# 注意：國票 ibforder 目前是正式環境，App 預設國票下單，送單即真單。

param(
    [string]$IbfDir = "",
    [switch]$NoBrowser
)

$ErrorActionPreference = "Continue"
$RepoDir = Split-Path -Parent $PSScriptRoot
if (-not $IbfDir) {
    # 預設：與本專案同層的 WSL_PythonCode\ShioajiTest
    $IbfDir = Join-Path (Split-Path -Parent $RepoDir) "WSL_PythonCode\ShioajiTest"
}

function Test-PortOpen([int]$Port) {
    $client = New-Object System.Net.Sockets.TcpClient
    try {
        $async = $client.BeginConnect("127.0.0.1", $Port, $null, $null)
        if ($async.AsyncWaitHandle.WaitOne(500)) {
            $client.EndConnect($async)
            return $true
        }
        return $false
    } catch {
        return $false
    } finally {
        $client.Close()
    }
}

function Start-ServiceWindow([string]$Title, [string]$WorkDir, [string]$Command) {
    $inner = "`$host.UI.RawUI.WindowTitle = '$Title'; Set-Location '$WorkDir'; $Command"
    Start-Process powershell -ArgumentList "-NoExit", "-Command", $inner
}

function Wait-Service([string]$Name, [int]$Port, [int]$TimeoutSec = 60) {
    $deadline = (Get-Date).AddSeconds($TimeoutSec)
    while ((Get-Date) -lt $deadline) {
        if (Test-PortOpen $Port) {
            Write-Host "[OK] $Name 已就緒 (127.0.0.1:$Port)" -ForegroundColor Green
            return $true
        }
        Start-Sleep -Milliseconds 800
    }
    Write-Host "[!] $Name 在 $TimeoutSec 秒內未就緒，請看它自己的視窗輸出" -ForegroundColor Yellow
    return $false
}

Write-Host "=== shioaji-pro-app 本機啟動 ===" -ForegroundColor Cyan
Write-Host "專案目錄: $RepoDir"
Write-Host "ibforder: $IbfDir"

if (-not (Test-Path (Join-Path $RepoDir ".env"))) {
    Write-Host "[!] 找不到 $RepoDir\.env，shioaji server 會因缺 SJ_API_KEY 啟動失敗" -ForegroundColor Yellow
    Write-Host "    請複製 .env.example 為 .env 並填入金鑰與 SJ_HTTP_ADDR=127.0.0.1:21322"
}
if (-not (Test-Path $IbfDir)) {
    Write-Host "[!] 找不到 ibforder 目錄: $IbfDir" -ForegroundColor Yellow
    Write-Host "    請用 -IbfDir 指定 ShioajiTest 的實際路徑；國票下單將無法使用"
}

# 1. shioaji server（永豐報價）
if (Test-PortOpen 21322) {
    Write-Host "[跳過] shioaji server 已在跑 (21322)"
} else {
    Write-Host "啟動 shioaji server（永豐報價，模擬環境）..."
    Start-ServiceWindow "shioaji server (21322)" $RepoDir "shioaji server start --no-open"
}

# 2. ibforder（國票下單）
if (Test-PortOpen 5007) {
    Write-Host "[跳過] ibforder 已在跑 (5007)"
} else {
    if (Test-Path $IbfDir) {
        Write-Host "啟動 ibforder（國票下單，正式環境）..." -ForegroundColor Yellow
        Start-ServiceWindow "ibforder (5007)" $IbfDir "uv run python -m ibforder --serve"
    }
}

# 3. Vite dev server（App）
if (Test-PortOpen 5173) {
    Write-Host "[跳過] Vite dev server 已在跑 (5173)"
} else {
    Write-Host "啟動 Vite dev server（App 畫面）..."
    Start-ServiceWindow "shioaji-pro-app dev (5173)" $RepoDir "pnpm dev"
}

Wait-Service "shioaji server" 21322 | Out-Null
Wait-Service "ibforder" 5007 | Out-Null
$appReady = Wait-Service "App (Vite)" 5173

if ($appReady -and -not $NoBrowser) {
    Start-Process "http://127.0.0.1:5173/"
}

Write-Host ""
Write-Host "提醒：國票為正式環境、App 預設國票下單，送單即真單。" -ForegroundColor Yellow
Write-Host "停止服務：關閉各服務自己的 PowerShell 視窗（或 Ctrl+C）。"
