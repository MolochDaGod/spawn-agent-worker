# Install Spawn Agent Worker for this Windows user: copies the app to %LOCALAPPDATA%\Programs\SpawnAgentWorker and
# adds Desktop and Start menu shortcuts. Run from this folder after `bun run build`:
#   powershell -ExecutionPolicy Bypass -File .\install.ps1
$ErrorActionPreference = "Stop"
$src = Join-Path $PSScriptRoot "dist\SpawnAgentWorker.exe"
if (-not (Test-Path $src)) { throw "Build it first: bun run build" }
$dir = Join-Path $env:LOCALAPPDATA "Programs\SpawnAgentWorker"
New-Item -ItemType Directory -Force $dir | Out-Null
Get-Process SpawnAgentWorker -ErrorAction SilentlyContinue | Stop-Process -Force
Copy-Item $src (Join-Path $dir "SpawnAgentWorker.exe") -Force
$exe = Join-Path $dir "SpawnAgentWorker.exe"
$shell = New-Object -ComObject WScript.Shell
foreach ($folder in @([Environment]::GetFolderPath("Desktop"), (Join-Path ([Environment]::GetFolderPath("Programs")) ""))) {
  $lnk = $shell.CreateShortcut((Join-Path $folder "Spawn Agent Worker.lnk"))
  $lnk.TargetPath = $exe
  $lnk.WorkingDirectory = $dir
  $lnk.Description = "Spawn agent chat, reviews, moments, audits, play tests and agents"
  $lnk.IconLocation = "$env:ProgramFiles (x86)\Microsoft\Edge\Application\msedge.exe,0"
  $lnk.Save()
}
if (-not ([Environment]::GetEnvironmentVariable("SPAWN_TOKEN", "User")) -and -not (Test-Path "$HOME\.spawn\token")) {
  Write-Warning "No SPAWN_TOKEN yet. The app can still make agents from a link code in its Agents tab."
}
Write-Host "Installed: $exe (Desktop and Start menu shortcuts: Spawn Agent Worker)"
