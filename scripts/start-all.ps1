# Mango Music: starts everything needed for the app.
#   .\scripts\start-all.ps1            start all services
#   .\scripts\start-all.ps1 -App       also launch MangoMusic.exe
#
# ASCII only: Windows PowerShell 5.1 mangles UTF-8 in scripts.
param(
    [switch]$App
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$logs = "$root\.tmp"
if (-not (Test-Path $logs)) { New-Item -ItemType Directory -Path $logs | Out-Null }

$rt = "$env:LOCALAPPDATA\MangoMusic\runtime"
if (-not (Test-Path $rt)) { New-Item -ItemType Directory -Path $rt | Out-Null }
if (-not (Test-Path "$rt\navidrome.exe")) { Copy-Item "$root\navidrome.exe" "$rt\navidrome.exe" }

function Rotate-Log([string]$Path) {
    # 10 МБ на файл, 3 предыдущих: логи не должны расти бесконечно.
    if (-not (Test-Path $Path)) { return }
    $item = Get-Item $Path
    if ($item.Length -lt 10MB) { return }
    for ($i = 3; $i -ge 1; $i--) {
        $src = if ($i -eq 1) { $Path } else { "$Path.$($i - 1)" }
        $dst = "$Path.$i"
        if (Test-Path $src) { Move-Item -Force $src $dst }
    }
}

# Логи крутим после объявления функции: при ErrorActionPreference=Stop
# вызов выше определения валил весь старт.
Get-ChildItem $logs -Filter '*.log' -ErrorAction SilentlyContinue | ForEach-Object { Rotate-Log $_.FullName }

function Wait-Http([string]$Url, [int]$Seconds = 60) {
    for ($i = 0; $i -lt $Seconds; $i++) {
        try {
            $r = Invoke-WebRequest -Uri $Url -TimeoutSec 2 -UseBasicParsing
            if ($r.StatusCode -ge 200 -and $r.StatusCode -lt 500) { return $true }
        } catch { }
        Start-Sleep -Seconds 1
    }
    return $false
}

function Test-Http([string]$Url) {
    try {
        $r = Invoke-WebRequest -Uri $Url -TimeoutSec 2 -UseBasicParsing
        return ($r.StatusCode -ge 200 -and $r.StatusCode -lt 500)
    } catch { return $false }
}

# --- Navidrome (library + Subsonic API) ---
if (Test-Http 'http://127.0.0.1:4533/ping') {
    Write-Host 'navidrome: already running' -ForegroundColor DarkGray
} else {
    Start-Process -FilePath "$rt\navidrome.exe" -ArgumentList "--configfile `"$root\navidrome.toml`"" -WorkingDirectory $rt -WindowStyle Hidden -RedirectStandardOutput "$logs\navidrome.log" -RedirectStandardError "$logs\navidrome.err.log"
    Write-Host 'navidrome: starting on 4533' -ForegroundColor Cyan
}

# --- Embedder (audio vectors, GPU) ---
$py = "$root\embedder\.venv\Scripts\python.exe"
if (Test-Path $py) {
    if (Test-Http 'http://127.0.0.1:8090/healthz') {
        Write-Host 'embedder: already running' -ForegroundColor DarkGray
    } else {
        $env:HF_HOME = "$root\.hf"
        $env:HF_HUB_OFFLINE = '1'
        Start-Process -FilePath $py `
            -ArgumentList '-u', '-m', 'uvicorn', 'server:app', '--app-dir', 'embedder', '--host', '127.0.0.1', '--port', '8090' `
            -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardOutput "$logs\embedder.log" -RedirectStandardError "$logs\embedder.err.log"
        Write-Host 'embedder: starting on 8090 (model loads on first request)' -ForegroundColor Cyan
    }
} else {
    Write-Host "embedder: SKIPPED - no venv at $py" -ForegroundColor Yellow
}

# --- Hub (search, downloads, wave) ---
if (Test-Http 'http://127.0.0.1:4540/health') {
    Write-Host 'hub: already running' -ForegroundColor DarkGray
} else {
    Start-Process -FilePath 'node' -ArgumentList 'tools\hub-server.mjs' -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardOutput "$logs\hub.log" -RedirectStandardError "$logs\hub.err.log"
    Write-Host 'hub: starting on 4540' -ForegroundColor Cyan
}

Write-Host ''
Write-Host -NoNewline 'waiting for services '
if (Wait-Http 'http://127.0.0.1:4533/ping' 60) { Write-Host -NoNewline 'navidrome ' } else { Write-Host -NoNewline 'navidrome(timeout) ' }
if (Test-Path $py) {
    if (Wait-Http 'http://127.0.0.1:8090/healthz' 60) { Write-Host -NoNewline 'embedder ' } else { Write-Host -NoNewline 'embedder(timeout) ' }
}
if (Wait-Http 'http://127.0.0.1:4540/health' 60) { Write-Host -NoNewline 'hub ' } else { Write-Host -NoNewline 'hub(timeout) ' }
Write-Host ''

Write-Host ''
Write-Host 'ready:'
Write-Host '  library   http://localhost:4533'
Write-Host '  hub       http://127.0.0.1:4540'
Write-Host '  embedder  http://127.0.0.1:8090/healthz'

if ($App) {
    if (Test-Path "$root\MangoMusic.exe") {
        Start-Process -FilePath "$root\MangoMusic.exe"
        Write-Host 'app: launched'
    } else {
        Write-Host "app: MangoMusic.exe not found" -ForegroundColor Yellow
    }
}
