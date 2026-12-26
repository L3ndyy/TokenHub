param(
  [int]$ProcessId,
  [string]$Out = "shot.png",
  [int]$X = -2147483648,
  [int]$Y = -2147483648,
  [int]$W = 0,
  [int]$H = 0
)
Add-Type -AssemblyName System.Drawing

$sig = @'
using System;
using System.Runtime.InteropServices;
public class Win3 {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hwnd, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hwnd, int cmd);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
}
'@
if (-not ("Win3" -as [type])) { Add-Type -TypeDefinition $sig }
[void][Win3]::SetProcessDPIAware()

$p = Get-Process -Id $ProcessId -ErrorAction Stop
$h = $p.MainWindowHandle
if ($h -eq [IntPtr]::Zero) { $p.Refresh(); $h = $p.MainWindowHandle }
if ($h -eq [IntPtr]::Zero) { Write-Error "no window handle"; exit 1 }

if ($W -gt 0 -and $H -gt 0) {
  $px = if ($X -eq -2147483648) { 40 } else { $X }
  $py = if ($Y -eq -2147483648) { 40 } else { $Y }
  [void][Win3]::ShowWindow($h, 9)
  [void][Win3]::SetWindowPos($h, [IntPtr]::Zero, $px, $py, $W, $H, 0x0040)
  Start-Sleep -Milliseconds 900
}

$r = New-Object Win3+RECT
[void][Win3]::GetWindowRect($h, [ref]$r)
$w = $r.Right - $r.Left
$hh = $r.Bottom - $r.Top
if ($w -le 0 -or $hh -le 0) { Write-Error "bad rect"; exit 1 }

[void][Win3]::SetForegroundWindow($h)
Start-Sleep -Milliseconds 800

$bmp = New-Object System.Drawing.Bitmap($w, $hh)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($r.Left, $r.Top, 0, 0, (New-Object System.Drawing.Size($w, $hh)))
$g.Dispose()
$full = Join-Path (Get-Location) $Out
$bmp.Save($full, [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
Write-Output "rect=$($r.Left),$($r.Top) size=${w}x${hh} -> $full"
