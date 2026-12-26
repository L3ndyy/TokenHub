param(
  [int]$Port = 9222
)
# E2E smoke over CDP: asserts the app booted, rendered a real screen, has navigation,
# and that no local address/port leaked into the UI text.
$ErrorActionPreference = 'Stop'
$cdp = Join-Path $PSScriptRoot 'cdp.ps1'
$expression = @'
JSON.stringify({
  tauri: !!window.__TAURI_INTERNALS__,
  title: document.title,
  readyMs: window.__tokenhubReadyMs || 0,
  textLength: (document.body.innerText || '').trim().length,
  navButtons: document.querySelectorAll('nav button').length,
  leaksLocal: /127\.0\.0\.1|localhost:\d+/i.test(document.body.innerText || '')
})
'@

$raw = & $cdp -Eval $expression -Port $Port
$reply = $raw | ConvertFrom-Json
if (-not $reply.ok) { throw "CDP evaluate failed: $($reply.error)" }
$state = $reply.value | ConvertFrom-Json

$checks = @(
  @{ name = 'webview is Tauri'; ok = [bool]$state.tauri },
  @{ name = 'document title'; ok = $state.title -eq 'Token Hub' },
  @{ name = 'first screen rendered'; ok = $state.textLength -gt 80 },
  @{ name = 'navigation present'; ok = $state.navButtons -ge 4 },
  @{ name = 'no local address in UI'; ok = -not $state.leaksLocal },
  @{ name = 'boot timing recorded'; ok = $state.readyMs -gt 0 }
)

$failed = $false
foreach ($check in $checks) {
  "  [$($check.ok)] $($check.name)"
  if (-not $check.ok) { $failed = $true }
}
"ready in $($state.readyMs) ms"
if ($failed) { exit 1 }