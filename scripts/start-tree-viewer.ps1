param(
  [int]$Port = 8123,
  [switch]$NoBrowser
)

$ErrorActionPreference = "Stop"
$root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$output = Join-Path $root ".local\poc-01\tree-viewer"
$report = Join-Path $output "tree-viewer.html"
$serverScript = Join-Path $PSScriptRoot "static-server.mjs"

function Get-CommandPath {
  param([string]$Name)
  $command = Get-Command $Name -ErrorAction SilentlyContinue
  if (-not $command) { throw "Command not found: $Name. Install it and add it to PATH." }
  return $command.Source
}

$node = Get-CommandPath "node"

function Test-LocalPortAvailable {
  param([int]$Candidate)
  return -not (Get-NetTCPConnection -LocalPort $Candidate -State Listen -ErrorAction SilentlyContinue)
}

$requestedPort = $Port
while (-not (Test-LocalPortAvailable $Port)) {
  $Port++
  if ($Port -gt $requestedPort + 50) {
    throw "No available local port found in the range $requestedPort-$Port."
  }
}

Push-Location $root
$server = $null
try {
  Write-Host "Generating the latest offline passive tree report..." -ForegroundColor Cyan
  & $node "experiments/poc-01-tree-three/generate-viewer.mjs"
  if (-not (Test-Path $report)) { throw "Report generation failed: $report was not created." }

  $serverArgs = @($serverScript, "--port", $Port, "--directory", $output)
  $server = Start-Process -FilePath $node -ArgumentList $serverArgs -WindowStyle Hidden -PassThru
  $url = "http://127.0.0.1:$Port/tree-viewer.html"
  Start-Sleep -Milliseconds 350
  if ($server.HasExited) { throw "The local preview server failed to start." }
  if (-not $NoBrowser) { Start-Process $url | Out-Null }

  if ($Port -ne $requestedPort) {
    Write-Host "Port $requestedPort was busy. Using port $Port instead." -ForegroundColor Yellow
  }
  Write-Host "Passive tree is ready: $url" -ForegroundColor Green
  Write-Host "Close this window or press Ctrl+C to stop this local server." -ForegroundColor DarkGray
  while ($true) {
    if ($server.HasExited) { throw "The local preview server exited unexpectedly." }
    Start-Sleep -Seconds 1
  }
}
finally {
  Pop-Location
  if ($server -and -not $server.HasExited) {
    Stop-Process -Id $server.Id -Force -ErrorAction SilentlyContinue
  }
}
