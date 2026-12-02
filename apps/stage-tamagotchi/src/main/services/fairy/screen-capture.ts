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
if (-not ('Fairy.HideWindows' -as [type])) { Add-Type -Namespace Fairy -Name HideWindows -MemberDefinition @'
[StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
public delegate bool EnumProc(System.IntPtr hWnd, System.IntPtr lParam);
[DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc callback, System.IntPtr lParam);
[DllImport("user32.dll")] public static extern bool IsWindowVisible(System.IntPtr hWnd);
[DllImport("user32.dll")] public static extern bool IsIconic(System.IntPtr hWnd);
[DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern int GetWindowThreadProcessId(System.IntPtr hWnd, out int processId);
[DllImport("user32.dll")] public static extern bool GetWindowRect(System.IntPtr hWnd, out RECT rect);
[DllImport("user32.dll")] public static extern bool GetWindowDisplayAffinity(System.IntPtr hWnd, out uint affinity);
public static System.Collections.Generic.List<int[]> Rects(int[] pids) {
  var found = new System.Collections.Generic.List<int[]>();
  EnumWindows((h, l) => {
    int pid;
    RECT r;
    GetWindowThreadProcessId(h, out pid);
    if (System.Array.IndexOf(pids, pid) >= 0 && IsWindowVisible(h) && !IsIconic(h) && GetWindowRect(h, out r) && r.Right > r.Left && r.Bottom > r.Top)
      found.Add(new int[] { r.Left, r.Top, r.Right - r.Left, r.Bottom - r.Top });
    return true;
  }, System.IntPtr.Zero);
  return found;
}
'@ }
# Paints the windows of the apps in $names black. Only the window in front covers them, so a part of such a window
# behind another window can turn black too. A window that stays out of captures, such as AIRI's own, covers nothing.
function Hide-FairyWindows($bitmap, $x, $y, $names) {
  if (-not $names) { return }
  $ids = @(Get-Process -Name $names -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
  if (-not $ids.Count) { return }
  $rects = [Fairy.HideWindows]::Rects([int[]]$ids)
  if (-not $rects.Count) { return }
  $region = New-Object System.Drawing.Region
  $region.MakeEmpty()
  foreach ($r in $rects) { $region.Union((New-Object System.Drawing.Rectangle ($r[0] - $x), ($r[1] - $y), $r[2], $r[3])) }
  $front = [Fairy.HideWindows]::GetForegroundWindow()
  $frontId = 0
  [void][Fairy.HideWindows]::GetWindowThreadProcessId($front, [ref]$frontId)
  $affinity = [uint32]0
  [void][Fairy.HideWindows]::GetWindowDisplayAffinity($front, [ref]$affinity)
  $fr = New-Object Fairy.HideWindows+RECT
  if ($ids -notcontains $frontId -and $affinity -eq 0 -and [Fairy.HideWindows]::GetWindowRect($front, [ref]$fr)) {
    $region.Exclude((New-Object System.Drawing.Rectangle ($fr.Left - $x), ($fr.Top - $y), ($fr.Right - $fr.Left), ($fr.Bottom - $fr.Top)))
  }
  $g = [System.Drawing.Graphics]::FromImage($bitmap)
  $g.FillRegion([System.Drawing.Brushes]::Black, $region)
  $g.Dispose()
  $region.Dispose()
}
function Get-FairyShot($x, $y, $w, $h, $tw, $th, $hide) {
  $full = New-Object System.Drawing.Bitmap $w, $h
  $g = [System.Drawing.Graphics]::FromImage($full)
  $g.CopyFromScreen($x, $y, 0, 0, $full.Size)
  $g.Dispose()
  Hide-FairyWindows $full $x $y $hide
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
 * The app names to black out, as a PowerShell array. Only letters, digits, spaces, dots, dashes, and underscores stay,
 * so a name from a settings file cannot break the script.
 *
 * @example
 * hideList(['discord']) // => "@('discord')"
 */
export function hideList(names: readonly string[]) {
  const safe = names.map(name => name.replace(/[^\w .-]/g, '').trim()).filter(Boolean)
  return `@(${safe.map(name => `'${name}'`).join(', ')})`
}

/**
 * Prints `count` small screenshots of `area` as base64 BGRA pixels, separated by spaces. The format is the one of
 * Electron's `NativeImage.toBitmap()`. The windows of the apps in `hide` are black.
 */
export function captureFramesScript(area: CaptureArea, frame: { width: number, height: number }, count: number, gapMs: number, hide: readonly string[] = []) {
  return `${PRELUDE}
$frames = @()
for ($i = 0; $i -lt ${count}; $i++) {
  if ($i) { Start-Sleep -Milliseconds ${gapMs} }
  $small = Get-FairyShot ${area.x} ${area.y} ${area.width} ${area.height} ${frame.width} ${frame.height} ${hideList(hide)}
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

/**
 * Prints one screenshot of `area` as a base64 JPEG, with its longest side at most `maxSide`. The windows of the apps
 * in `hide` are black.
 */
export function captureJpegScript(area: CaptureArea, maxSide: number, quality: number, hide: readonly string[] = []) {
  const size = jpegSize(area, maxSide)
  return `${PRELUDE}
$small = Get-FairyShot ${area.x} ${area.y} ${area.width} ${area.height} ${size.width} ${size.height} ${hideList(hide)}
$codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
$parameters = New-Object System.Drawing.Imaging.EncoderParameters 1
$parameters.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality), ([long]${quality})
$stream = New-Object System.IO.MemoryStream
$small.Save($stream, $codec, $parameters)
$small.Dispose()
[Convert]::ToBase64String($stream.ToArray())
`
}
