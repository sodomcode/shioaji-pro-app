# start-local.ps1 - start the three local services for shioaji-pro-app (Windows)
#
#   1. ibforder (Waterland orders, 127.0.0.1:5007, ShioajiTest folder,
#      found via relative paths from this repo - see candidates below)
#   2. shioaji server (Sinotrade quotes, 127.0.0.1:21322, reads repo .env)
#   3. Vite dev server (the app UI, 127.0.0.1:5173)
#
# Usage: double-click start-local.bat in the repo root, or
#   powershell -ExecutionPolicy Bypass -File scripts\start-local.ps1
# If ibforder lives elsewhere:
#   powershell -ExecutionPolicy Bypass -File scripts\start-local.ps1 -IbfDir D:\path\to\ShioajiTest
#
# Services already running (port in use) are skipped, not restarted.
# WARNING: ibforder is the Waterland FORMAL environment and the app
# defaults to Waterland ordering - orders sent are real orders.
# Keep this file ASCII-only: Windows PowerShell 5.1 misreads BOM-less
# UTF-8 Chinese text and fails to parse.

param(
    [string]$IbfDir = "",
    [switch]$NoBrowser
)

$ErrorActionPreference = "Continue"
$RepoDir = Split-Path -Parent $PSScriptRoot
if (-not $IbfDir) {
    # Find ShioajiTest via relative paths from this repo; first candidate
    # that actually contains the ibforder package wins.
    $candidates = @(
        "..\WSL_PythonCode\WSL_PythonCode2026\ShioajiTest",
        "..\WSL_PythonCode\ShioajiTest",
        "..\ShioajiTest",
        ".\ShioajiTest"
    )
    foreach ($rel in $candidates) {
        $full = [System.IO.Path]::GetFullPath((Join-Path $RepoDir $rel))
        if (Test-Path (Join-Path $full "ibforder")) { $IbfDir = $full; break }
    }
    if (-not $IbfDir) {
        $IbfDir = [System.IO.Path]::GetFullPath((Join-Path $RepoDir $candidates[0]))
    }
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
            Write-Host "[OK] $Name ready (127.0.0.1:$Port)" -ForegroundColor Green
            return $true
        }
        Start-Sleep -Milliseconds 800
    }
    Write-Host "[!] $Name not ready within $TimeoutSec s - check its own window" -ForegroundColor Yellow
    return $false
}

Write-Host "=== shioaji-pro-app local start ===" -ForegroundColor Cyan
Write-Host "Repo: $RepoDir"
Write-Host "ibforder: $IbfDir"

if (-not (Test-Path (Join-Path $RepoDir ".env"))) {
    Write-Host "[!] $RepoDir\.env not found - shioaji server will fail without SJ_API_KEY" -ForegroundColor Yellow
    Write-Host "    Copy .env.example to .env and fill in keys + SJ_HTTP_ADDR=127.0.0.1:21322"
}
if (-not (Test-Path $IbfDir)) {
    Write-Host "[!] ibforder folder not found: $IbfDir" -ForegroundColor Yellow
    Write-Host "    Pass -IbfDir with the real ShioajiTest path; Waterland ordering unavailable"
}

# 1. ibforder (relative path resolved above) (Waterland orders)
if (Test-PortOpen 5007) {
    Write-Host "[skip] ibforder already running (5007)"
} else {
    if (Test-Path $IbfDir) {
        Write-Host "Starting ibforder (Waterland orders, FORMAL environment)..." -ForegroundColor Yellow
        Start-ServiceWindow "ibforder (5007)" $IbfDir "uv run python -m ibforder --serve"
    }
}

# 2. shioaji server (Sinotrade quotes)
if (Test-PortOpen 21322) {
    Write-Host "[skip] shioaji server already running (21322)"
} else {
    Write-Host "Starting shioaji server (Sinotrade quotes, simulation)..."
    Start-ServiceWindow "shioaji server (21322)" $RepoDir "shioaji server start --no-open"
}

# 3. Vite dev server (app UI)
if (Test-PortOpen 5173) {
    Write-Host "[skip] Vite dev server already running (5173)"
} else {
    Write-Host "Starting Vite dev server (app UI)..."
    Start-ServiceWindow "shioaji-pro-app dev (5173)" $RepoDir "pnpm dev"
}

Wait-Service "ibforder" 5007 | Out-Null
Wait-Service "shioaji server" 21322 | Out-Null
$appReady = Wait-Service "App (Vite)" 5173

if ($appReady -and -not $NoBrowser) {
    Start-Process "http://127.0.0.1:5173/"
}

Write-Host ""
Write-Host "Reminder: Waterland is FORMAL and the app defaults to it - orders are real." -ForegroundColor Yellow
Write-Host "Stop services by closing their PowerShell windows (or Ctrl+C)."
