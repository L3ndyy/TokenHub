param([int]$ProcessId, [int]$X, [int]$Y)
Add-Type -AssemblyName System.Windows.Forms

$sig = @'
using System;
using System.Runtime.InteropServices;
public class Clicker {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, IntPtr e);
}
'@
if (-not ("Clicker" -as [type])) { Add-Type -TypeDefinition $sig }
[void][Clicker]::SetProcessDPIAware()

[void][Clicker]::SetCursorPos($X, $Y)
Start-Sleep -Milliseconds 250
[Clicker]::mouse_event(0x0002, 0, 0, 0, [IntPtr]::Zero)
Start-Sleep -Milliseconds 80
[Clicker]::mouse_event(0x0004, 0, 0, 0, [IntPtr]::Zero)
Start-Sleep -Milliseconds 400
Write-Output "clicked $X,$Y"
