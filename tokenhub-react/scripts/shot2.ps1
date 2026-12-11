param(
  [int]$ProcessId = 0,
  [string]$Title = "Token Hub",
  [string]$Out = "shot.png"
)
# Captures a window by title using PrintWindow with PW_RENDERFULLCONTENT, which renders
# WebView2/Chromium content even when the window is not on top of the screen.
Add-Type -AssemblyName System.Drawing

$sig = @'
using System;
using System.Runtime.InteropServices;
public class Win4 {
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindow(string cls, string name);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
}
'@
if (-not ("Win4" -as [type])) { Add-Type -TypeDefinition $sig }

$h = [IntPtr]::Zero
if ($ProcessId -gt 0) {
  $proc = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
  if ($proc) { $h = $proc.MainWindowHandle }
}
if ($h -eq [IntPtr]::Zero) { $h = [Win4]::FindWindow($null, $Title) }
if ($h -eq [IntPtr]::Zero) { Write-Error "window '$Title' not found"; exit 1 }

$r = New-Object Win4+RECT
[void][Win4]::GetWindowRect($h, [ref]$r)
$w = $r.Right - $r.Left
$hh = $r.Bottom - $r.Top
if ($w -le 0 -or $hh -le 0) { Write-Error "bad rect"; exit 1 }

$bmp = New-Object System.Drawing.Bitmap($w, $hh)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$dc = $g.GetHdc()
# 0x2 = PW_RENDERFULLCONTENT
$ok = [Win4]::PrintWindow($h, $dc, 2)
$g.ReleaseHdc($dc)
$g.Dispose()
if (-not $ok) { Write-Error "PrintWindow failed" }

$full = Join-Path (Get-Location) $Out
$bmp.Save($full, [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
Write-Output "visible=$([Win4]::IsWindowVisible($h)) rect=$($r.Left),$($r.Top) size=${w}x${hh} -> $full"
