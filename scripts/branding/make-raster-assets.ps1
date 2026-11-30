# Generates the Lenno War raster images that replace the proprietary
# OpenFront ones (proprietary/ is "All Rights Reserved" and is not shipped).
# Files keep their original paths/sizes so no code has to change.
#
# Run from the repo root (Windows PowerShell):
#   powershell -ExecutionPolicy Bypass -File scripts/branding/make-raster-assets.ps1

param(
  [string]$Name1 = "LENNO",
  [string]$Name2 = "WAR"
)

Add-Type -AssemblyName System.Drawing
$ErrorActionPreference = "Stop"

$bg     = [System.Drawing.Color]::FromArgb(255, 24, 24, 27)   # zinc-900
$white  = [System.Drawing.Color]::White
$accent = [System.Drawing.Color]::FromArgb(255, 225, 29, 72)  # rose-600

function New-Canvas([int]$w, [int]$h, [bool]$transparent) {
  $bmp = New-Object System.Drawing.Bitmap $w, $h
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = "AntiAlias"
  $g.TextRenderingHint = "AntiAliasGridFit"
  if ($transparent) { $g.Clear([System.Drawing.Color]::Transparent) } else { $g.Clear($bg) }
  return @($bmp, $g)
}

# Draws "NAME1 NAME2" centered, scaled to fit $maxW x $maxH.
function Draw-Wordmark($g, [int]$w, [int]$h, [double]$fill) {
  $family = New-Object System.Drawing.FontFamily "Arial Black"
  $size = 400.0
  do {
    $font = New-Object System.Drawing.Font $family, $size, ([System.Drawing.FontStyle]::Bold), ([System.Drawing.GraphicsUnit]::Pixel)
    $s1 = $g.MeasureString("$Name1 ", $font)
    $s2 = $g.MeasureString($Name2, $font)
    $tw = $s1.Width + $s2.Width
    $th = [Math]::Max($s1.Height, $s2.Height)
    $size -= 4
  } while (($tw -gt $w * $fill -or $th -gt $h * $fill) -and $size -gt 8)
  $x = ($w - $tw) / 2
  $y = ($h - $th) / 2
  $g.DrawString("$Name1 ", $font, (New-Object System.Drawing.SolidBrush $white), $x, $y)
  $g.DrawString($Name2, $font, (New-Object System.Drawing.SolidBrush $accent), $x + $s1.Width, $y)
}

function Draw-Monogram($g, [int]$w, [int]$h, [double]$fill) {
  $family = New-Object System.Drawing.FontFamily "Arial Black"
  $font = New-Object System.Drawing.Font $family, ([single]($h * $fill)), ([System.Drawing.FontStyle]::Bold), ([System.Drawing.GraphicsUnit]::Pixel)
  $text = $Name1.Substring(0, 1) + $Name2.Substring(0, 1)
  $sz = $g.MeasureString($text, $font)
  $g.DrawString($text, $font, (New-Object System.Drawing.SolidBrush $accent), ($w - $sz.Width) / 2, ($h - $sz.Height) / 2)
}

function Save($bmp, $g, [string]$path) {
  $full = Join-Path (Get-Location) $path
  New-Item -ItemType Directory -Force (Split-Path $full) | Out-Null
  if ($path.EndsWith(".jpg")) {
    $bmp.Save($full, [System.Drawing.Imaging.ImageFormat]::Jpeg)
  } else {
    $bmp.Save($full, [System.Drawing.Imaging.ImageFormat]::Png)
  }
  $g.Dispose(); $bmp.Dispose()
  Write-Host "wrote $path"
}

# Loading-screen logos (transparent, shown over the background image)
$c = New-Canvas 1310 298 $true;  Draw-Wordmark $c[1] 1310 298 0.95; Save $c[0] $c[1] "resources/images/OpenFront.png"
$c = New-Canvas 517 298 $true;   Draw-Monogram $c[1] 517 298 0.8;   Save $c[0] $c[1] "resources/images/OF.png"
$c = New-Canvas 450 85 $true;    Draw-Wordmark $c[1] 450 85 0.95;   Save $c[0] $c[1] "resources/images/OpenFrontLogo.png"

# Social preview image (og:image)
$c = New-Canvas 1200 675 $false; Draw-Wordmark $c[1] 1200 675 0.8;  Save $c[0] $c[1] "resources/images/KeyArt.jpg"

# App icons (PWA manifest / apple-touch-icon). Maskable keeps content in the
# central safe zone.
$c = New-Canvas 512 512 $false;  Draw-Monogram $c[1] 512 512 0.45;  Save $c[0] $c[1] "resources/icons/icon512_maskable.png"
$c = New-Canvas 512 512 $false;  Draw-Monogram $c[1] 512 512 0.6;   Save $c[0] $c[1] "resources/icons/icon512_rounded.png"
