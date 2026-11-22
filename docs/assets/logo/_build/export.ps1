param([string]$Dir, [string]$Tmp)
$ErrorActionPreference = 'Continue'
$edge = "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe"
New-Item -ItemType Directory -Force $Tmp | Out-Null
Add-Type -AssemblyName System.Drawing

function Render-Svg([string]$svg, [string]$out, [string]$scheme) {
  $html = "$out.html"
  "<!doctype html><html><head><meta name='color-scheme' content='$scheme'><style>html,body{margin:0;padding:0;background:transparent}img{display:block;width:512px;height:512px}</style></head><body><img src='file:///$($svg -replace '\\','/')'></body></html>" | Out-File -Encoding utf8 $html
  $flag = if ($scheme -eq 'dark') { '--force-dark-mode' } else { '--blink-settings=preferredColorScheme=1' }
  & $edge --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 --default-background-color=00000000 $flag --window-size=512,512 "--screenshot=$out" "file:///$($html -replace '\\','/')" 2>$null | Out-Null
  Start-Sleep -Milliseconds 400
  if (-not (Test-Path $out)) { throw "render failed: $out" }
}

function Resize-Png([string]$src, [string]$dst, [int]$size) {
  $img = [System.Drawing.Image]::FromFile($src)
  $bmp = New-Object System.Drawing.Bitmap $size, $size, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
  $g.Clear([System.Drawing.Color]::Transparent)
  $g.DrawImage($img, 0, 0, $size, $size)
  $bmp.Save($dst, [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose(); $img.Dispose()
}

# Masters at 512px
Render-Svg "$Dir\favicon.svg"                   "$Tmp\favicon-512.png"   'light'
Render-Svg "$Dir\refraction-app-icon.svg"       "$Tmp\app-icon-512.png"  'light'
Render-Svg "$Dir\refraction-mark.svg"           "$Tmp\mark-512.png"      'light'
Render-Svg "$Dir\refraction-mark-on-light.svg"  "$Tmp\mark-on-light-512.png" 'light'

$png = "$Dir\png"
New-Item -ItemType Directory -Force $png | Out-Null
foreach ($s in 16, 32, 48) { Resize-Png "$Tmp\favicon-512.png" "$png\favicon-$s.png" $s }
Resize-Png "$Tmp\app-icon-512.png" "$png\apple-touch-icon.png" 180
Resize-Png "$Tmp\app-icon-512.png" "$png\icon-192.png" 192
Copy-Item "$Tmp\app-icon-512.png" "$png\icon-512.png" -Force
Copy-Item "$Tmp\mark-512.png" "$png\refraction-mark-512.png" -Force
Copy-Item "$Tmp\mark-on-light-512.png" "$png\refraction-mark-on-light-512.png" -Force

# favicon.ico with PNG-compressed 16/32/48 entries
$sizes = 16, 32, 48
$datas = $sizes | ForEach-Object { ,[System.IO.File]::ReadAllBytes("$png\favicon-$_.png") }
$ms = New-Object System.IO.MemoryStream
$bw = New-Object System.IO.BinaryWriter $ms
$bw.Write([UInt16]0); $bw.Write([UInt16]1); $bw.Write([UInt16]$sizes.Count)
$offset = 6 + 16 * $sizes.Count
for ($i = 0; $i -lt $sizes.Count; $i++) {
  $bw.Write([byte]$sizes[$i]); $bw.Write([byte]$sizes[$i]); $bw.Write([byte]0); $bw.Write([byte]0)
  $bw.Write([UInt16]1); $bw.Write([UInt16]32)
  $bw.Write([UInt32]$datas[$i].Length); $bw.Write([UInt32]$offset)
  $offset += $datas[$i].Length
}
foreach ($d in $datas) { $bw.Write($d) }
$bw.Flush()
[System.IO.File]::WriteAllBytes("$Dir\favicon.ico", $ms.ToArray())
$bw.Dispose()

Get-ChildItem $png, "$Dir\favicon.ico" | ForEach-Object { "{0}  {1} bytes" -f $_.Name, $_.Length }
