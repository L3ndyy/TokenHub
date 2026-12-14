$ErrorActionPreference = 'Stop'
$exe = Join-Path $env:LOCALAPPDATA 'TokenHub\tokenhub.exe'
$uninst = Join-Path $env:LOCALAPPDATA 'TokenHub\uninstall.exe'
$setup = Join-Path (Get-Location).Path 'tokenhub-react\src-tauri\target\release\bundle\nsis\TokenHub_1.14.3_x64-setup.exe'

$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--remote-debugging-port=9222'
$p = Start-Process -FilePath $exe -PassThru
"started pid=$($p.Id)"
Start-Sleep -Seconds 14

$running = @(Get-CimInstance Win32_Process -Filter "Name='tokenhub.exe'" | Where-Object { $_.CommandLine -notlike '*mcp-memory*' })
"running before install: $($running.Count)"
$before = (Get-Item $uninst).LastWriteTime
"uninstall.exe before: $before"

$r = Start-Process -FilePath $setup -ArgumentList '/S' -PassThru -Wait
"install exit=$($r.ExitCode)"
Start-Sleep -Seconds 4

$after = (Get-Item $uninst).LastWriteTime
"uninstall.exe after:  $after"
"installer really ran: $($before -ne $after)"
"installed version:    $((Get-Item $exe).VersionInfo.ProductVersion)"
$still = @(Get-CimInstance Win32_Process -Filter "Name='tokenhub.exe'" | Where-Object { $_.CommandLine -notlike '*mcp-memory*' })
"app processes left:   $($still.Count)"
