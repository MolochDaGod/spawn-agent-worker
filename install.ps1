# Install Spawn Agent Worker for this Windows user: copies the app to %LOCALAPPDATA%\Programs\SpawnAgentWorker and
# adds Desktop and Start menu shortcuts.
#   The latest GitHub release (needs gh, signed in):  powershell -ExecutionPolicy Bypass -File .\install.ps1 -Release
#   One release:                                      powershell -ExecutionPolicy Bypass -File .\install.ps1 -Release -Tag v2.1.0
#   The exe next to this script (a release download), or your own build in dist\ (bun run build):
#                                                     powershell -ExecutionPolicy Bypass -File .\install.ps1
param([switch]$Release, [string]$Tag = "", [string]$Repo = "MolochDaGod/spawn-agent-worker")
$ErrorActionPreference = "Stop"
$name = "SpawnAgentWorker.exe"

function Test-Sum($exe, $sums) {
  $line = Get-Content $sums | Where-Object { $_ -match "^[0-9a-fA-F]{64}\s+\*?SpawnAgentWorker\.exe\s*$" } | Select-Object -First 1
  if (-not $line) { throw "SHA256SUMS.txt has no line for $name" }
  $want = ($line -split "\s+")[0].ToLower()
  $got = (Get-FileHash $exe -Algorithm SHA256).Hash.ToLower()
  if ($want -ne $got) { throw "SHA-256 mismatch: SHA256SUMS.txt says $want, the exe is $got. Not installed." }
  Write-Host "SHA-256 checked: $got"
}

if ($Release) {
  if (-not (Get-Command gh -ErrorAction SilentlyContinue)) { throw "gh isn't installed: https://cli.github.com" }
  $tmp = Join-Path ([IO.Path]::GetTempPath()) ("spawn-worker-" + [guid]::NewGuid().ToString("n"))
  New-Item -ItemType Directory $tmp | Out-Null
  $ghArgs = @("release", "download")
  if ($Tag) { $ghArgs += $Tag }
  $ghArgs += @("-R", $Repo, "-p", $name, "-p", "SHA256SUMS.txt", "-D", $tmp)
  & gh @ghArgs
  if ($LASTEXITCODE) { throw "gh release download failed (is gh signed in with access to $Repo?)" }
  $src = Join-Path $tmp $name
  Test-Sum $src (Join-Path $tmp "SHA256SUMS.txt")
} elseif (Test-Path (Join-Path $PSScriptRoot $name)) {
  $src = Join-Path $PSScriptRoot $name
  $sums = Join-Path $PSScriptRoot "SHA256SUMS.txt"
  if (Test-Path $sums) { Test-Sum $src $sums }
} else {
  $src = Join-Path $PSScriptRoot "dist\$name"
  if (-not (Test-Path $src)) { throw "No exe here. Build it (bun run build) or install a release: .\install.ps1 -Release" }
}

$dir = Join-Path $env:LOCALAPPDATA "Programs\SpawnAgentWorker"
New-Item -ItemType Directory -Force $dir | Out-Null
$exe = Join-Path $dir $name
Get-Process SpawnAgentWorker -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Milliseconds 300
if ((Resolve-Path $src).Path -ne $exe) { Copy-Item $src $exe -Force }
$shell = New-Object -ComObject WScript.Shell
foreach ($folder in @([Environment]::GetFolderPath("Desktop"), [Environment]::GetFolderPath("Programs"))) {
  $lnk = $shell.CreateShortcut((Join-Path $folder "Spawn Agent Worker.lnk"))
  $lnk.TargetPath = $exe
  $lnk.WorkingDirectory = $dir
  $lnk.Description = "Spawn agent chat, reviews, moments, audits, play tests and agents"
  $lnk.IconLocation = "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe,0"
  $lnk.Save()
}
if (-not ([Environment]::GetEnvironmentVariable("SPAWN_TOKEN", "User")) -and -not (Test-Path "$HOME\.spawn\token")) {
  Write-Warning "No SPAWN_TOKEN yet. The app can still make agents from a link code in its Agents & keys page."
}
Write-Host "Installed: $exe (Desktop and Start menu shortcuts: Spawn Agent Worker)"
