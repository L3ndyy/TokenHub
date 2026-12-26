param(
  [string]$Out = "screen.png"
)
Add-Type -AssemblyName System.Drawing

$sig = @'
using System;
using System.Runtime.InteropServices;
public class Win4 {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
}
'@
if (-not ("Win4" -as [type])) { Add-Type -TypeDefinition $sig }
[void][Win4]::SetProcessDPIAware()

Start-Sleep -Milliseconds 300
$bmp = New-Object System.Drawing.Bitmap(1920, 1080)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen(0, 0, 0, 0, (New-Object System.Drawing.Size(1920, 1080)))
$g.Dispose()
$full = Join-Path (Get-Location) $Out
$bmp.Save($full, [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
Write-Output "-> $full"
