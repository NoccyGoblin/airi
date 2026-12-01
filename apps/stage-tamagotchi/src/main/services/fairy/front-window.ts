import type { PowerShellHost } from './pc-actions/powershell-host'

/**
 * FAIRY: the window in front: its app, its title, and where it is in physical screen pixels. Watch together and live
 * mode read it through their PowerShell (./pc-actions/powershell-host.ts).
 */

export interface FrontWindow {
  /** The process name, for example `firefox`. Empty when nothing is in front, for example on the lock screen. */
  name: string
  title: string
  x: number
  y: number
  width: number
  height: number
}

const FRONT_SCRIPT = `
if (-not ('Fairy.Front' -as [type])) { Add-Type -Namespace Fairy -Name Front -MemberDefinition @'
[StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
[DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern int GetWindowThreadProcessId(System.IntPtr hWnd, out int processId);
[DllImport("user32.dll")] public static extern bool GetWindowRect(System.IntPtr hWnd, out RECT rect);
[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(System.IntPtr hWnd, System.Text.StringBuilder text, int count);
'@ }
$h = [Fairy.Front]::GetForegroundWindow()
$id = 0
[void][Fairy.Front]::GetWindowThreadProcessId($h, [ref]$id)
$text = New-Object System.Text.StringBuilder 512
[void][Fairy.Front]::GetWindowText($h, $text, 512)
$r = New-Object Fairy.Front+RECT
[void][Fairy.Front]::GetWindowRect($h, [ref]$r)
$name = if ($id) { (Get-Process -Id $id -ErrorAction SilentlyContinue).ProcessName } else { '' }
@{ name = "$name"; title = $text.ToString(); x = $r.Left; y = $r.Top; width = $r.Right - $r.Left; height = $r.Bottom - $r.Top } | ConvertTo-Json -Compress
`

/** Reads the window in front, or nothing when PowerShell fails. */
export async function readFrontWindow(shell: PowerShellHost): Promise<FrontWindow | undefined> {
  try {
    const front = JSON.parse(await shell.run(FRONT_SCRIPT)) as FrontWindow
    // The idle process stands for "no window", for example while the screen is locked.
    return front.name === 'Idle' ? { ...front, name: '' } : front
  }
  catch {
    return undefined
  }
}
