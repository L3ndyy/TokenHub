# Generates the TokenHub app icon without any external tooling.
# The mark: a cloud with cut-out eyes, drawn here in GDI+ so the PNG comes out with real alpha.
# Geometry is precomputed for a 1024 px canvas; smaller sizes use the same numbers scaled by `-Scale`.
param(
    [string]$OutDir = "$PSScriptRoot\..\logo",
    [switch]$MarksOnly
)

Add-Type -AssemblyName System.Drawing

# Cloud outline in 1024 space: three circles plus a rounded base, centred with ~30% padding.
$body = @(
    @{ X = 357.0; Y = 556.1; R = 155.0 },
    @{ X = 563.7; Y = 482.3; R = 199.3 },
    @{ X = 696.6; Y = 615.1; R = 125.5 }
)
$baseRect = @{ X = 298.0; Y = 556.1; W = 428.1; H = 184.5; R = 92.3 }
$eyes = @(
    @{ X = 438.2; Y = 570.9; R = 41.3 },
    @{ X = 585.8; Y = 570.9; R = 41.3 }
)

function New-RoundRectPath([double]$x, [double]$y, [double]$w, [double]$h, [double]$r) {
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $d = $r * 2
    $path.AddArc($x, $y, $d, $d, 180, 90)
    $path.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
    $path.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
    $path.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
    $path.CloseFigure()
    return $path
}

# The cloud as a Region: filled outline minus the eyes, so the eyes stay transparent.
function New-CloudRegion([double]$scale) {
    $cloud = New-Object System.Drawing.Drawing2D.GraphicsPath
    $cloud.FillMode = [System.Drawing.Drawing2D.FillMode]::Winding
    foreach ($c in $body) {
        $cloud.AddEllipse(
            [float](($c.X - $c.R) * $scale), [float](($c.Y - $c.R) * $scale),
            [float](2 * $c.R * $scale), [float](2 * $c.R * $scale))
    }
    $cloud.AddPath((New-RoundRectPath ($baseRect.X * $scale) ($baseRect.Y * $scale) ($baseRect.W * $scale) ($baseRect.H * $scale) ($baseRect.R * $scale)), $true)

    $region = New-Object System.Drawing.Region($cloud)
    foreach ($e in $eyes) {
        $eye = New-Object System.Drawing.Drawing2D.GraphicsPath
        $eye.AddEllipse(
            [float](($e.X - $e.R) * $scale), [float](($e.Y - $e.R) * $scale),
            [float](2 * $e.R * $scale), [float](2 * $e.R * $scale))
        $region.Exclude((New-Object System.Drawing.Region($eye)))
    }
    return $region
}

function Save-Png([System.Drawing.Bitmap]$bitmap, [string]$path) {
    $bitmap.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
    $bitmap.Dispose()
    Write-Host "wrote $path"
}

function New-MarkBitmap([int]$size, [System.Drawing.Color]$fill) {
    $bitmap = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bitmap)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.Clear([System.Drawing.Color]::Transparent)
    $scale = $size / 1024.0
    $brush = New-Object System.Drawing.SolidBrush($fill)
    $g.FillRegion($brush, (New-CloudRegion $scale))
    $g.Dispose()
    return $bitmap
}

# Square app icon: squircle plate with a soft vertical gradient, a top rim light and the mark.
function New-IconBitmap([int]$size) {
    $bitmap = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bitmap)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.Clear([System.Drawing.Color]::Transparent)

    $scale = $size / 1024.0
    $radius = [double](1024 * 0.2237) * $scale
    $plate = New-RoundRectPath 0 0 $size $size $radius
    $plateBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
        (New-Object System.Drawing.PointF(0, 0)),
        (New-Object System.Drawing.PointF(0, $size)),
        [System.Drawing.Color]::FromArgb(255, 44, 44, 52),
        [System.Drawing.Color]::FromArgb(255, 13, 13, 17))
    $g.FillPath($plateBrush, $plate)

    # Rim light, inset so the stroke stays inside the plate.
    $inset = [double]$size * 0.006
    $rim = New-RoundRectPath $inset $inset ($size - 2 * $inset) ($size - 2 * $inset) ($radius - $inset)
    $rimBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
        (New-Object System.Drawing.PointF(0, 0)),
        (New-Object System.Drawing.PointF(0, $size)),
        [System.Drawing.Color]::FromArgb(64, 255, 255, 255),
        [System.Drawing.Color]::FromArgb(10, 255, 255, 255))
    $rimPen = New-Object System.Drawing.Pen($rimBrush, [float]([Math]::Max(1, $size * 0.01)))
    $g.DrawPath($rimPen, $rim)

    $g.FillRegion([System.Drawing.Brushes]::White, (New-CloudRegion $scale))
    $g.Dispose()
    return $bitmap
}

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

if (-not $MarksOnly) {
    Save-Png (New-IconBitmap 1024) (Join-Path $OutDir 'tokenhub-icon-1024.png')
    foreach ($size in 512, 256, 128, 64, 48, 32, 16) {
        Save-Png (New-IconBitmap $size) (Join-Path $OutDir "tokenhub-icon-$size.png")
    }
}

Save-Png (New-MarkBitmap 512 ([System.Drawing.Color]::White)) (Join-Path $OutDir 'tokenhub-mark-white-512.png')
Save-Png (New-MarkBitmap 512 ([System.Drawing.Color]::FromArgb(255, 17, 17, 21))) (Join-Path $OutDir 'tokenhub-mark-black-512.png')
