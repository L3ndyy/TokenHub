param(
  [int]$ProcessId = 0,
  [string]$Title = "Token Hub",
  [string]$Out = "shot.png",
  [switch]$Show
)
# Captures a window of a process using PrintWindow with PW_RENDERFULLCONTENT, which renders
# WebView2/Chromium content without bringing the window to the front. Picks the largest
# top-level window of the process (tray icons own tiny hidden windows too).
Add-Type -AssemblyName System.Drawing

$sig = @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public class Win5 {
  public delegate bool EnumProc(IntPtr h, IntPtr p);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr p);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }

  public static IntPtr Largest(uint wanted) {
    IntPtr best = IntPtr.Zero; long bestArea = 0;
    EnumWindows((h, p) => {
      uint pid; GetWindowThreadProcessId(h, out pid);
      if (pid != wanted) return true;
      RECT r; if (!GetWindowRect(h, out r)) return true;
      long area = (long)(r.Right - r.Left) * (r.Bottom - r.Top);
      if (area > bestArea) { bestArea = area; best = h; }
      return true;
    }, IntPtr.Zero);
    return best;
  }
}
'@
if (-not ("Win5" -as [type])) { Add-Type -TypeDefinition $sig }

$proc = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
if (-not $proc) { Write-Error "process $ProcessId not running"; exit 1 }

$h = [Win5]::Largest([uint32]$ProcessId)
if ($h -eq [IntPtr]::Zero) { Write-Error "no window for pid $ProcessId"; exit 1 }

if ($Show) {
  # SW_SHOWNOACTIVATE: the window becomes visible without stealing keyboard focus.
  [void][Win5]::ShowWindow($h, 4)
  Start-Sleep -Milliseconds 1200
}

$r = New-Object Win5+RECT
[void][Win5]::GetWindowRect($h, [ref]$r)
$w = $r.Right - $r.Left
$hh = $r.Bottom - $r.Top
if ($w -le 0 -or $hh -le 0) { Write-Error "bad rect"; exit 1 }

$bmp = New-Object System.Drawing.Bitmap($w, $hh)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$dc = $g.GetHdc()
$ok = [Win5]::PrintWindow($h, $dc, 2)
$g.ReleaseHdc($dc)
$g.Dispose()
if (-not $ok) { Write-Error "PrintWindow failed" }

$full = Join-Path (Get-Location) $Out
$bmp.Save($full, [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
Write-Output "pid=$ProcessId visible=$([Win5]::IsWindowVisible($h)) rect=$($r.Left),$($r.Top) size=${w}x${hh} -> $full"
