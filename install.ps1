# Install Spawn Agent Worker for this Windows user: copies the app to %LOCALAPPDATA%\Programs\SpawnAgentWorker, adds
# Desktop and Start menu shortcuts, sets it to start with Windows (at sign-in, and again within 5 minutes if it stops)
# and starts it in the background.
#   The latest GitHub release (needs gh, signed in):  powershell -ExecutionPolicy Bypass -File .\install.ps1 -Release
#   One release:                                      powershell -ExecutionPolicy Bypass -File .\install.ps1 -Release -Tag v2.7.0
#   The exe next to this script (a release download), or your own build in dist\ (bun run build):
#                                                     powershell -ExecutionPolicy Bypass -File .\install.ps1
#   -NoAutostart   don't start it with Windows (the app's Autopilot page can turn that on later)
#   -NoStart       don't start it now
#   -Uninstall     stop it and remove the app, its shortcuts and the sign-in task. Your agents, keys and settings stay
#                  in %USERPROFILE%\.spawn\worker.
param([switch]$Release, [string]$Tag = "", [string]$Repo = "MolochDaGod/spawn-agent-worker",
      [switch]$NoAutostart, [switch]$NoStart, [switch]$Uninstall)
$ErrorActionPreference = "Stop"
$name = "SpawnAgentWorker.exe"
$task = "SpawnAgentWorker"
$dir = Join-Path $env:LOCALAPPDATA "Programs\SpawnAgentWorker"
$exe = Join-Path $dir $name
$shortcuts = @([Environment]::GetFolderPath("Desktop"), [Environment]::GetFolderPath("Programs")) | ForEach-Object { Join-Path $_ "Spawn Agent Worker.lnk" }

function Test-Sum($file, $sums) {
  $line = Get-Content $sums | Where-Object { $_ -match "^[0-9a-fA-F]{64}\s+\*?SpawnAgentWorker\.exe\s*$" } | Select-Object -First 1
  if (-not $line) { throw "SHA256SUMS.txt has no line for $name" }
  $want = ($line -split "\s+")[0].ToLower()
  $got = (Get-FileHash $file -Algorithm SHA256).Hash.ToLower()
  if ($want -ne $got) { throw "SHA-256 mismatch: SHA256SUMS.txt says $want, the exe is $got. Not installed." }
  Write-Host "SHA-256 checked: $got"
}

# Ask the running copy to stop (it closes its hidden browsers and lock on the way out), then end any that remain.
function Stop-Worker {
  $lock = Join-Path $HOME ".spawn\worker\service.json"
  if (Test-Path $lock) {
    try {
      $l = Get-Content $lock -Raw | ConvertFrom-Json
      Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$($l.port)/api/service/quit" -Headers @{ "x-worker-key" = $l.key } -ContentType "application/json" -Body "{}" -TimeoutSec 5 | Out-Null
      for ($i = 0; $i -lt 20 -and (Get-Process SpawnAgentWorker -ErrorAction SilentlyContinue); $i++) { Start-Sleep -Milliseconds 250 }
    } catch {}
  }
  Get-Process SpawnAgentWorker -ErrorAction SilentlyContinue | Stop-Process -Force
  Start-Sleep -Milliseconds 300
}

if ($Uninstall) {
  if (Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue) { Unregister-ScheduledTask -TaskName $task -Confirm:$false }
  Stop-Worker
  foreach ($s in $shortcuts) { if (Test-Path $s) { Remove-Item $s -Force } }
  if (Test-Path $dir) { Remove-Item $dir -Recurse -Force }
  Write-Host "Removed Spawn Agent Worker. Your agents, keys and settings stay in $HOME\.spawn\worker."
  exit 0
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

New-Item -ItemType Directory -Force $dir | Out-Null
# the sign-in task could start the old copy again while it is being replaced
if (Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue) { Disable-ScheduledTask -TaskName $task | Out-Null }
Stop-Worker
if ((Resolve-Path $src).Path -ne $exe) { Copy-Item $src $exe -Force }
$shell = New-Object -ComObject WScript.Shell
foreach ($s in $shortcuts) {
  $lnk = $shell.CreateShortcut($s)
  $lnk.TargetPath = $exe
  $lnk.WorkingDirectory = $dir
  $lnk.Description = "Spawn agent chat, reviews, moments, audits, play tests, agents and Autopilot"
  $lnk.IconLocation = "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe,0"
  $lnk.Save()
}

if ($NoAutostart) {
  if (Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue) { Unregister-ScheduledTask -TaskName $task -Confirm:$false }
} else {
  # the same task the app's "Start with Windows" switch makes: at sign-in, and every 5 minutes from now on (a time
  # trigger: a sign-in trigger's own repeat would start only at the next sign-in); never a second copy
  $me = [Security.Principal.WindowsIdentity]::GetCurrent().Name
  $a = New-ScheduledTaskAction -Execute $exe -Argument '--background' -WorkingDirectory $dir
  $logon = New-ScheduledTaskTrigger -AtLogOn -User $me
  $every = New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 5)
  $set = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
  $p = New-ScheduledTaskPrincipal -UserId $me -LogonType Interactive -RunLevel Limited
  Register-ScheduledTask -TaskName $task -Action $a -Trigger @($logon, $every) -Settings $set -Principal $p -Description 'Spawn Agent Worker: starts at sign-in, and again within 5 minutes if it stops.' -Force | Out-Null
  Write-Host "Starts with Windows (task ${task}: at sign-in, and again within 5 minutes if it stops)."
}

if (-not ([Environment]::GetEnvironmentVariable("SPAWN_TOKEN", "User")) -and -not (Test-Path "$HOME\.spawn\token")) {
  Write-Warning "No SPAWN_TOKEN yet. The app can still make agents from a link code in its Agents & keys page."
}
if (-not $NoStart) {
  if ($NoAutostart) { Start-Process $exe -ArgumentList '--background' -WorkingDirectory $dir -WindowStyle Hidden }
  else { Start-ScheduledTask -TaskName $task }
  Write-Host "Started in the background. Open it from the Spawn Agent Worker shortcut."
}
Write-Host "Installed: $exe (Desktop and Start menu shortcuts: Spawn Agent Worker)"
