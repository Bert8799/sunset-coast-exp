param(
  [switch]$NoBrowser,
  [switch]$Stop,
  [switch]$Status
)

$ErrorActionPreference = 'Continue'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }
$repo = Split-Path -Parent $PSScriptRoot
$url = 'http://localhost:5173/'
$port = 5173

function Test-Server {
  try {
    $r = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 2
    return $r.StatusCode -eq 200
  } catch {
    return $false
  }
}

function Resolve-Node {
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if ($cmd -and $cmd.Source) { return $cmd.Source }
  $candidates = @(
    'C:\Program Files\nodejs\node.exe',
    'C:\Users\user\AppData\Local\Programs\nodejs\node.exe',
    "$env:LOCALAPPDATA\Programs\nodejs\node.exe"
  )
  foreach ($c in $candidates) { if (Test-Path $c) { return $c } }
  return $null
}

if ($Stop) {
  Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue |
    ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }
  Write-Host 'Server stopped (port 5173).'
  return
}

if ($Status) {
  if (Test-Server) { Write-Host "Running: $url" } else { Write-Host 'Not running' }
  return
}

if (-not (Test-Server)) {
  Write-Host 'Starting Sunset Coast ...'
  $node = Resolve-Node
  if (-not $node) {
    Write-Host 'Node.js not found. Please install Node.js first.' -ForegroundColor Red
    Read-Host 'Press Enter to close'
    exit 1
  }
  $vite = Join-Path $repo 'node_modules\vite\bin\vite.js'
  if (-not (Test-Path $vite)) {
    Write-Host 'Installing dependencies (first run, may take a few minutes) ...'
    Push-Location $repo
    & npm.cmd install
    Pop-Location
  }
  Start-Process -FilePath $node -ArgumentList @("`"$vite`"", '--port', "$port", '--strictPort') -WorkingDirectory $repo -WindowStyle Hidden
  for ($i = 0; $i -lt 60; $i++) {
    Start-Sleep -Milliseconds 500
    if (Test-Server) { break }
  }
  if (-not (Test-Server)) {
    Write-Host 'Server failed to start.' -ForegroundColor Red
    Read-Host 'Press Enter to close'
    exit 1
  }
  Write-Host "Ready: $url"
} else {
  Write-Host "Already running: $url"
}

if (-not $NoBrowser) { Start-Process $url }
