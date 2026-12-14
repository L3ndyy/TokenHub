param(
  [string]$Eval,
  [string]$Shot,
  [int]$Port = 9222,
  [int]$WaitMs = 0
)
# Talks to the running app's WebView2 over the Chrome DevTools Protocol, so screenshots and
# clicks happen inside the app without bringing the window forward or moving the mouse.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Net.Http

function Get-Target {
  $list = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/json" -TimeoutSec 5
  $page = $list | Where-Object { $_.type -eq 'page' } | Select-Object -First 1
  if (-not $page) { throw "no page target on port $Port" }
  return $page
}

$page = Get-Target
$ws = New-Object System.Net.WebSockets.ClientWebSocket
$ct = [System.Threading.CancellationToken]::None
$ws.ConnectAsync([Uri]$page.webSocketDebuggerUrl, $ct).Wait(10000) | Out-Null
if ($ws.State -ne 'Open') { throw "websocket not open: $($ws.State)" }

function Send-Json($payload) {
  $json = $payload | ConvertTo-Json -Compress -Depth 12
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
  $seg = New-Object System.ArraySegment[byte] -ArgumentList @(, $bytes)
  $task = $ws.SendAsync($seg, [System.Net.WebSockets.WebSocketMessageType]::Text, $true, $ct)
  $task.Wait(15000) | Out-Null
}

function Receive-Json {
  $chunks = New-Object System.Collections.Generic.List[byte]
  while ($true) {
    $buf = New-Object byte[] 262144
    $seg = New-Object System.ArraySegment[byte] -ArgumentList @(, $buf)
    $task = $ws.ReceiveAsync($seg, $ct)
    if (-not $task.Wait(30000)) { throw "cdp timeout" }
    $res = $task.Result
    for ($i = 0; $i -lt $res.Count; $i++) { $chunks.Add($buf[$i]) }
    if ($res.EndOfMessage) { break }
  }
  $text = [System.Text.Encoding]::UTF8.GetString($chunks.ToArray())
  return $text | ConvertFrom-Json
}

# Wait for a matching response id (events are interleaved).
function Call($id, $method, $params) {
  Send-Json @{ id = $id; method = $method; params = $params }
  while ($true) {
    $msg = Receive-Json
    if ($msg.id -eq $id) { return $msg }
  }
}

if ($WaitMs -gt 0) { Start-Sleep -Milliseconds $WaitMs }

$result = $null
if ($Eval) {
  $r = Call 1 'Runtime.evaluate' @{ expression = $Eval; returnByValue = $true; awaitPromise = $true }
  $result = @{ ok = ($null -eq $r.error); value = $r.result.result.value; error = $r.error.message }
  Write-Output ($result | ConvertTo-Json -Compress -Depth 5)
}

if ($Shot) {
  $r = Call 2 'Page.captureScreenshot' @{ format = 'png'; captureBeyondViewport = $false }
  if ($r.error) { throw ($r.error | ConvertTo-Json -Compress) }
  $bytes = [Convert]::FromBase64String($r.result.data)
  [System.IO.File]::WriteAllBytes((Join-Path (Get-Location) $Shot), $bytes)
  Write-Output "shot -> $Shot ($([math]::Round($bytes.Length/1KB)) KB)"
}

$ws.Dispose()