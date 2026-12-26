# Draws the NSIS installer art (header banner and welcome sidebar) in the app's own palette.
# Run from the repo root: powershell -ExecutionPolicy Bypass -File scripts/gen-installer-art.ps1
Add-Type -AssemblyName System.Drawing

$root = Split-Path -Parent $PSScriptRoot
$icons = Join-Path $root 'src-tauri\icons'
New-Item -ItemType Directory -Force -Path $icons | Out-Null

function New-Canvas([int]$w, [int]$h) {
  $bmp = New-Object System.Drawing.Bitmap($w, $h, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::ClearTypeGridFit
  return @($bmp, $g)
}

function Fill-Bg($g, [int]$w, [int]$h) {
  $rect = New-Object System.Drawing.Rectangle(0, 0, $w, $h)
  $bg = New-Object System.Drawing.Drawing2D.LinearGradientBrush($rect, [System.Drawing.Color]::FromArgb(13, 15, 20), [System.Drawing.Color]::FromArgb(24, 28, 38), 90)
  $g.FillRectangle($bg, $rect)
  $bg.Dispose()
}

function Fill-Cloud($g, [float]$x, [float]$y, [float]$scale, [System.Drawing.Color]$color) {
  $brush = New-Object System.Drawing.SolidBrush($color)
  # Three overlapping lobes and a base bar: the same silhouette as CloudMark in the UI.
  $g.FillEllipse($brush, $x + 10 * $scale, $y + 16 * $scale, 22 * $scale, 22 * $scale)
  $g.FillEllipse($brush, $x + 26 * $scale, $y + 4 * $scale, 32 * $scale, 34 * $scale)
  $g.FillEllipse($brush, $x + 48 * $scale, $y + 18 * $scale, 22 * $scale, 22 * $scale)
  $rect = New-Object System.Drawing.RectangleF(($x + 12 * $scale), ($y + 22 * $scale), (52 * $scale), (18 * $scale))
  $g.FillRectangle($brush, $rect)
  $brush.Dispose()
}

# Header banner: 150x57, drawn dark so the white mark reads on any NSIS page background.
$header = Join-Path $icons 'installer-header.bmp'
$h = New-Canvas 150 57
$bmp = $h[0]; $g = $h[1]
Fill-Bg $g 150 57
Fill-Cloud $g 10 8 0.72 ([System.Drawing.Color]::FromArgb(240, 244, 250))
$font = New-Object System.Drawing.Font('Segoe UI Semibold', 10, [System.Drawing.FontStyle]::Bold)
$textBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(234, 238, 245))
$g.DrawString('Token Hub', $font, $textBrush, 68, 19)
$font.Dispose(); $textBrush.Dispose()
$g.Dispose(); $bmp.Save($header, [System.Drawing.Imaging.ImageFormat]::Bmp); $bmp.Dispose()

# Welcome sidebar: 164x314, a quiet vertical panel with the mark and the product line.
$sidebar = Join-Path $icons 'installer-sidebar.bmp'
$s = New-Canvas 164 314
$bmp = $s[0]; $g = $s[1]
Fill-Bg $g 164 314
$halo = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(20, 139, 92, 246))
$g.FillEllipse($halo, -52, -28, 268, 268)
$halo.Dispose()
Fill-Cloud $g 41 56 1.35 ([System.Drawing.Color]::FromArgb(240, 244, 250))
$title = New-Object System.Drawing.Font('Segoe UI Semibold', 14, [System.Drawing.FontStyle]::Bold)
$brush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(234, 238, 245))
$g.DrawString('TokenHub', $title, $brush, 40, 184)
$title.Dispose()
$small = New-Object System.Drawing.Font('Segoe UI', 8.5)
$muted = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(139, 147, 167))
$g.DrawString('Локальный пул ключей', $small, $muted, 40, 212)
$g.DrawString('для OpenCode', $small, $muted, 40, 228)
$small.Dispose(); $muted.Dispose(); $brush.Dispose()
$g.Dispose(); $bmp.Save($sidebar, [System.Drawing.Imaging.ImageFormat]::Bmp); $bmp.Dispose()

Write-Output "installer-header.bmp and installer-sidebar.bmp written to $icons"
