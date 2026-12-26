param(
  [string]$Setup = ''
)
$ErrorActionPreference = 'Stop'

$project = Split-Path -Parent $PSScriptRoot
if (-not $Setup) {
  $Setup = (Get-ChildItem (Join-Path $project 'src-tauri\target\release\bundle\nsis\TokenHub_*_x64-setup.exe') |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1).FullName
}
if (-not $Setup -or -not (Test-Path $Setup)) { throw 'Setup executable not found' }

$exe = Join-Path $env:LOCALAPPDATA 'TokenHub\tokenhub.exe'
$uninst = Join-Path $env:LOCALAPPDATA 'TokenHub\uninstall.exe'
$expected = if ((Split-Path -Leaf $Setup) -match '^TokenHub_(.+)_x64-setup\.exe$') { $Matches[1] } else { $null }
"setup: $Setup"
"expected version: $expected"

$platform = @(Get-CimInstance Win32_Process -Filter "Name='tokenhub.exe'" |
  Where-Object { $_.CommandLine -notlike '*mcp-memory*' })
if ($platform.Count -eq 0) {
  $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--remote-debugging-port=9222'
  $started = Start-Process -FilePath $exe -PassThru
  "started app pid=$($started.Id)"
  Start-Sleep -Seconds 14
  $platform = @(Get-CimInstance Win32_Process -Filter "Name='tokenhub.exe'" |
    Where-Object { $_.CommandLine -notlike '*mcp-memory*' })
}
$beforeVersion = (Get-Item $exe).VersionInfo.ProductVersion
$beforeUninstall = (Get-Item $uninst).LastWriteTime
"running before install: $($platform.Count)  version: $beforeVersion  uninstall: $beforeUninstall"

$r = Start-Process -FilePath $Setup -ArgumentList '/S' -PassThru -Wait
"install exit=$($r.ExitCode)"
Start-Sleep -Seconds 3

$afterVersion = (Get-Item $exe).VersionInfo.ProductVersion
$afterUninstall = (Get-Item $uninst).LastWriteTime
"installed version:    $afterVersion"
"uninstaller updated:  $($beforeUninstall -ne $afterUninstall)"

# The silent installer closes the running app. A console installer must bring it back:
# nobody should be left without their proxy just because an update ran.
$platformAfter = @(Get-CimInstance Win32_Process -Filter "Name='tokenhub.exe'" |
  Where-Object { $_.CommandLine -notlike '*mcp-memory*' })
if ($platformAfter.Count -eq 0) {
  $restarted = Start-Process -FilePath $exe -PassThru
  "app restarted pid=$($restarted.Id)"
  Start-Sleep -Seconds 8
  $platformAfter = @(Get-CimInstance Win32_Process -Filter "Name='tokenhub.exe'" |
    Where-Object { $_.CommandLine -notlike '*mcp-memory*' })
}

$checks = @(
  @{ name = 'exit code 0'; ok = ($r.ExitCode -eq 0) },
  @{ name = 'installer really ran'; ok = ($beforeUninstall -ne $afterUninstall) },
  @{ name = 'version changed to expected'; ok = (-not $expected) -or ($afterVersion -eq $expected) },
  @{ name = 'app is running after install'; ok = ($platformAfter.Count -gt 0) }
)
$failed = $false
foreach ($check in $checks) {
  "  [$($check.ok)] $($check.name)"
  if (-not $check.ok) { $failed = $true }
}

if ($failed) { exit 1 }
