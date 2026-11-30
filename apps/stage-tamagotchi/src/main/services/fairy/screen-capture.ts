/**
 * FAIRY: PowerShell scripts that take screenshots outside Electron's main process.
 *
 * A capture with Electron's `desktopCapturer` blocks the main process for about a quarter second. During a game that
 * shows up as stutter, and live mode captures every second. These scripts run in a PowerShell process instead
 * (../pc-actions/powershell-host.ts). GDI captures leave out windows with content protection, as Electron's do.
 *
 * Areas are in physical screen pixels, for example from `screen.dipToScreenRect(null, display.bounds)`.
 */

export interface CaptureArea {
  x: number
  y: number
  width: number
  height: number
}

const PRELUDE = `
if (-not ('Fairy.CaptureDpi' -as [type])) {
  Add-Type -Namespace Fairy -Name CaptureDpi -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();'
  [void][Fairy.CaptureDpi]::SetProcessDPIAware()
}
Add-Type -AssemblyName System.Drawing
function Get-FairyShot($x, $y, $w, $h, $tw, $th) {
  $full = New-Object System.Drawing.Bitmap $w, $h
  $g = [System.Drawing.Graphics]::FromImage($full)
  $g.CopyFromScreen($x, $y, 0, 0, $full.Size)
  $g.Dispose()
  $small = New-Object System.Drawing.Bitmap $tw, $th, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($small)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBilinear
  $g.DrawImage($full, 0, 0, $tw, $th)
  $g.Dispose()
  $full.Dispose()
  return $small
}
`

/**
 * Prints `count` small screenshots of `area` as base64 BGRA pixels, separated by spaces. The format is the one of
 * Electron's `NativeImage.toBitmap()`.
 */
export function captureFramesScript(area: CaptureArea, frame: { width: number, height: number }, count: number, gapMs: number) {
  return `${PRELUDE}
$frames = @()
for ($i = 0; $i -lt ${count}; $i++) {
  if ($i) { Start-Sleep -Milliseconds ${gapMs} }
  $small = Get-FairyShot ${area.x} ${area.y} ${area.width} ${area.height} ${frame.width} ${frame.height}
  $lock = $small.LockBits((New-Object System.Drawing.Rectangle 0, 0, ${frame.width}, ${frame.height}), [System.Drawing.Imaging.ImageLockMode]::ReadOnly, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $bytes = New-Object byte[] (${frame.width * 4} * ${frame.height})
  [System.Runtime.InteropServices.Marshal]::Copy($lock.Scan0, $bytes, 0, $bytes.Length)
  $small.UnlockBits($lock)
  $small.Dispose()
  $frames += [Convert]::ToBase64String($bytes)
}
$frames -join ' '
`
}

/** The size of a screenshot whose longest side is at most `maxSide`, with the proportions of `area`. */
export function jpegSize(area: CaptureArea, maxSide: number) {
  const scale = Math.min(1, maxSide / Math.max(area.width, area.height))
  return { width: Math.round(area.width * scale), height: Math.round(area.height * scale) }
}

/** Prints one screenshot of `area` as a base64 JPEG, with its longest side at most `maxSide`. */
export function captureJpegScript(area: CaptureArea, maxSide: number, quality: number) {
  const size = jpegSize(area, maxSide)
  return `${PRELUDE}
$small = Get-FairyShot ${area.x} ${area.y} ${area.width} ${area.height} ${size.width} ${size.height}
$codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
$parameters = New-Object System.Drawing.Imaging.EncoderParameters 1
$parameters.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality), ([long]${quality})
$stream = New-Object System.IO.MemoryStream
$small.Save($stream, $codec, $parameters)
$small.Dispose()
[Convert]::ToBase64String($stream.ToArray())
`
}
