import type { PowerShellHost } from './pc-actions/powershell-host'

/**
 * FAIRY: the song or video that plays now, from Windows' media controls (the same as the media flyout of the volume
 * keys). It works for Spotify, browsers, and most players, without any account.
 */

const NOW_PLAYING_SCRIPT = `
Add-Type -AssemblyName System.Runtime.WindowsRuntime
if (-not $global:FairyAsTask) {
  $global:FairyAsTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
}
function Wait-FairyAsync($operation, [type]$type) {
  $task = $global:FairyAsTask.MakeGenericMethod($type).Invoke($null, @($operation))
  [void]$task.Wait(3000)
  $task.Result
}
[void][Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
if (-not $global:FairyMedia) {
  $global:FairyMedia = Wait-FairyAsync ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
}
$session = $global:FairyMedia.GetCurrentSession()
if (-not $session) { '{}'; return }
$properties = Wait-FairyAsync ($session.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
@{ app = $session.SourceAppUserModelId; title = $properties.Title; artist = $properties.Artist; playing = ($session.GetPlaybackInfo().PlaybackStatus -eq 'Playing') } | ConvertTo-Json -Compress
`

export interface NowPlaying {
  app?: string
  title?: string
  artist?: string
  playing?: boolean
}

/** The song as one line, for example `"Blinding Lights" by The Weeknd (Spotify)`, or an empty line when nothing plays. */
export function describeSong(song: NowPlaying | undefined) {
  if (!song?.playing || !song.title)
    return ''
  const last = song.app ? song.app.replace(/\.exe$/i, '').split(/[!\\.]/).filter(Boolean).at(-1) ?? '' : ''
  // Some apps, such as Firefox, report only a hex id.
  const app = /^[0-9a-f]{12,}$/i.test(last) ? '' : last
  return `"${song.title}"${song.artist ? ` by ${song.artist}` : ''}${app ? ` (${app})` : ''}`
}

/** Reads what plays now, or nothing when Windows does not tell. */
export async function readNowPlaying(shell: PowerShellHost): Promise<NowPlaying | undefined> {
  try {
    return JSON.parse(await shell.run(NOW_PLAYING_SCRIPT)) as NowPlaying
  }
  catch {
    return undefined
  }
}
