param(
  [string]$Setup = ''
)
# Console updater: closes the running TokenHub, installs a new build silently, then opens it
# again. Use this instead of running the setup by hand — the setup alone leaves you without
# the tray app (and its local proxy) after it finishes.
$ErrorActionPreference = 'Stop'

$project = Split-Path -Parent $PSScriptRoot
if (-not $Setup) {
  $Setup = (Get-ChildItem (Join-Path $project 'src-tauri\target\release\bundle\nsis\TokenHub_*_x64-setup.exe') |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1).FullName
}
if (-not $Setup -or -not (Test-Path $Setup)) { throw 'Setup executable not found' }

$exe = Join-Path $env:LOCALAPPDATA 'TokenHub\tokenhub.exe'
if (-not (Test-Path $exe)) { throw 'TokenHub is not installed' }

$running = @(Get-CimInstance Win32_Process -Filter "Name='tokenhub.exe'" |
  Where-Object { $_.CommandLine -notlike '*mcp-memory*' })
if ($running.Count -gt 0) {
  "closing TokenHub ($($running.Count) process)..."
  Get-Process TokenHub -ErrorAction SilentlyContinue | ForEach-Object { $_.CloseMainWindow() | Out-Null }
  Start-Sleep -Milliseconds 1200
  if (Get-Process TokenHub -ErrorAction SilentlyContinue) {
    taskkill /f /im TokenHub.exe 2>&1 | Out-Null
  }
  Start-Sleep -Milliseconds 800
}

"installing $Setup ..."
$result = Start-Process -FilePath $Setup -ArgumentList '/S' -PassThru -Wait
if ($result.ExitCode -ne 0) { throw "installer failed with exit code $($result.ExitCode)" }
Start-Sleep -Seconds 2

"opening TokenHub ..."
$app = Start-Process -FilePath $exe -PassThru
Start-Sleep -Seconds 5
$after = @(Get-CimInstance Win32_Process -Filter "Name='tokenhub.exe'" |
  Where-Object { $_.CommandLine -notlike '*mcp-memory*' })
if ($after.Count -eq 0) { throw 'TokenHub did not start after the update' }
"done: pid=$($app.Id) version=$((Get-Item $exe).VersionInfo.ProductVersion)"