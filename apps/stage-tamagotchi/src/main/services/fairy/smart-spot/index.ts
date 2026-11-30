import type { createContext } from '@moeru/eventa/adapters/electron/main'
import type { BrowserWindow, Display } from 'electron'
import type { InferOutput } from 'valibot'

import type { Frame } from './layout'

import process from 'node:process'

import { Buffer } from 'node:buffer'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, parse as parsePath } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

import { useLogg } from '@guiiai/logg'
import { defineInvokeHandler } from '@moeru/eventa'
import { errorMessageFrom } from '@moeru/std'
import { screen } from 'electron'
import { boolean, number, object, optional, parse, record, string } from 'valibot'

import { electronGameFocus, electronSmartSpot } from '../../../../shared/eventa'
import { bubbleSay } from '../activity-bubble'
import { windowsKeptOutOfCaptures } from '../look-at-screen'
import { FAIRY_DATA_DIR } from '../memory-files'
import { registerMode } from '../modes'
import { setMouseThroughGameMode } from '../mouse-through'
import { PowerShellHost } from '../pc-actions/powershell-host'
import { isWanderPausedBesides, setWanderPaused } from '../wander'
import { bestSpot, menuGrid, spotCost } from './layout'

/**
 * FAIRY: smart spot. While a game or another app fills the screen, she moves off its menus, action bars, and
 * minimap to a free spot near an edge. She finds them in a few small screenshots on this PC, without the AI.
 *
 * - A drag by the owner during the app wins: she keeps that spot for that app, also next time.
 * - When the owner leaves the app, she goes back to where she was before.
 */

const SETTINGS_FILE = join(FAIRY_DATA_DIR, 'smart-spot.json')
const spotSchema = object({ x: number(), y: number(), width: number(), height: number() })
const settingsSchema = object({ enabled: optional(boolean(), true), spots: optional(record(string(), spotSchema), {}) })
type Settings = InferOutput<typeof settingsSchema>
const log = useLogg('fairy-smart-spot').useGlobalConfig()

const POLL_MS = 3_000
/** Screenshots for one look, this far apart. */
const FRAMES = 3
const FRAME_GAP_MS = 450
const FRAME_WIDTH = 480
/** A move bigger than this that she did not make is the owner's drag. */
const OWNER_MOVE = 12
/** The app must be away this many checks in a row before she goes back, so a quick Alt+Tab does not move her. */
const AWAY_POLLS = 2
/**
 * Apps that can fill the screen but are not games or apps to sit out of the way of: Windows' own surfaces (the
 * desktop, the Start menu, search, the task switcher), terminals, and tools.
 */
const NOT_APPS = new Set([
  'explorer',
  'startmenuexperiencehost',
  'searchhost',
  'shellexperiencehost',
  'lockapp',
  'powershell',
  'pwsh',
  'cmd',
  'conhost',
  'windowsterminal',
  'taskmgr',
  'mstsc',
  'claude',
  'code',
])
const GLIDE_MS = 450
const FRAME_MS = 16

const FRONT_SCRIPT = `
if (-not ('Fairy.Spot' -as [type])) { Add-Type -Namespace Fairy -Name Spot -MemberDefinition @'
[StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
[DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern int GetWindowThreadProcessId(System.IntPtr hWnd, out int processId);
[DllImport("user32.dll")] public static extern bool GetWindowRect(System.IntPtr hWnd, out RECT rect);
'@ }
$h = [Fairy.Spot]::GetForegroundWindow()
$id = 0
[void][Fairy.Spot]::GetWindowThreadProcessId($h, [ref]$id)
$r = New-Object Fairy.Spot+RECT
[void][Fairy.Spot]::GetWindowRect($h, [ref]$r)
$name = (Get-Process -Id $id -ErrorAction SilentlyContinue).ProcessName
@{ name = $name; x = $r.Left; y = $r.Top; width = $r.Right - $r.Left; height = $r.Bottom - $r.Top } | ConvertTo-Json -Compress
`

interface Front { name: string, x: number, y: number, width: number, height: number }

/**
 * Takes the screenshots in the PowerShell process, not in Electron. A capture in Electron's main process blocks it for
 * about a quarter second, and during a game that shows up as mouse lag. GDI captures leave out windows with content
 * protection, as Electron's capture does. It prints one base64 BGRA frame per screenshot, separated by spaces.
 */
function captureScript(area: { x: number, y: number, width: number, height: number }, frame: { width: number, height: number }) {
  return `
if (-not ('Fairy.SpotDpi' -as [type])) {
  Add-Type -Namespace Fairy -Name SpotDpi -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();'
  [void][Fairy.SpotDpi]::SetProcessDPIAware()
}
Add-Type -AssemblyName System.Drawing
$frames = @()
for ($i = 0; $i -lt ${FRAMES}; $i++) {
  if ($i) { Start-Sleep -Milliseconds ${FRAME_GAP_MS} }
  $full = New-Object System.Drawing.Bitmap ${area.width}, ${area.height}
  $g = [System.Drawing.Graphics]::FromImage($full)
  $g.CopyFromScreen(${area.x}, ${area.y}, 0, 0, $full.Size)
  $g.Dispose()
  $small = New-Object System.Drawing.Bitmap ${frame.width}, ${frame.height}, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($small)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::Bilinear
  $g.DrawImage($full, 0, 0, ${frame.width}, ${frame.height})
  $g.Dispose()
  $full.Dispose()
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

/** The display that a window fills, or nothing when it does not fill one. */
function filledDisplay(front: Front): Display | undefined {
  if (!front.name || front.width <= 0)
    return undefined
  const box = screen.screenToDipRect(null, { x: front.x, y: front.y, width: front.width, height: front.height })
  const display = screen.getDisplayMatching(box)
  const { bounds } = display
  const near = (a: number, b: number) => Math.abs(a - b) <= 2
  return near(box.x, bounds.x) && near(box.y, bounds.y) && box.width >= bounds.width - 2 && box.height >= bounds.height - 2 ? display : undefined
}

export function createSmartSpotService(params: { context: ReturnType<typeof createContext>['context'], window: BrowserWindow }) {
  const { window } = params
  const shell = new PowerShellHost()
  const ownName = parsePath(process.execPath).name.toLowerCase()
  let settings: Settings = { enabled: true, spots: {} }
  /** A full-screen app in front. `moved` tells whether smart spot moved her for it, so she goes back afterwards. */
  let session: { app: string, display: Display, before: { x: number, y: number }, placed?: { x: number, y: number }, ownerSpot: boolean, moved: boolean, away: number } | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false

  async function save() {
    await mkdir(FAIRY_DATA_DIR, { recursive: true })
    await writeFile(SETTINGS_FILE, `${JSON.stringify(settings, null, 2)}\n`)
  }

  async function front(): Promise<Front | undefined> {
    try {
      return JSON.parse(await shell.run(FRONT_SCRIPT)) as Front
    }
    catch {
      return undefined
    }
  }

  /** Glides her window to a point and keeps its size. See the NOTICE in wander about setPosition. */
  async function glide(to: { x: number, y: number }) {
    const from = window.getBounds()
    const started = Date.now()
    while (!window.isDestroyed()) {
      const t = Math.min(1, (Date.now() - started) / GLIDE_MS)
      const ease = 1 - (1 - t) ** 3
      const point = { x: Math.round(from.x + (to.x - from.x) * ease), y: Math.round(from.y + (to.y - from.y) * ease) }
      window.setBounds({ ...point, width: from.width, height: from.height }, false)
      if (session)
        session.placed = point
      if (t >= 1)
        return
      await sleep(FRAME_MS)
    }
  }

  /** A few small screenshots of a display, without her own window in them. */
  async function look(display: Display): Promise<Frame[]> {
    const height = Math.round(FRAME_WIDTH * display.size.height / display.size.width)
    const protect = !windowsKeptOutOfCaptures()
    if (protect)
      window.setContentProtection(true)
    try {
      // Windows needs a moment before a window with new content protection leaves the captures.
      if (protect)
        await sleep(100)
      const area = screen.dipToScreenRect(null, display.bounds)
      const output = await shell.run(captureScript(area, { width: FRAME_WIDTH, height }))
      const frames = output.trim().split(' ').filter(Boolean).map(text => ({ width: FRAME_WIDTH, height, data: new Uint8Array(Buffer.from(text, 'base64')) }))
      if (frames.length !== FRAMES || frames.some(frame => frame.data.length !== FRAME_WIDTH * height * 4))
        throw new Error('the screen capture was empty')
      return frames
    }
    finally {
      if (protect && !window.isDestroyed())
        window.setContentProtection(false)
    }
  }

  /**
   * Looks at the screen once and moves her off the menus. Screen captures during a game can make it stutter, so she
   * looks only when the app comes to the front, never again during it.
   */
  async function findSpot() {
    if (!session)
      return
    const { display } = session
    const grid = menuGrid(await look(display))
    if (!session || window.isDestroyed())
      return
    const bounds = window.getBounds()
    const from = { x: bounds.x - display.bounds.x, y: bounds.y - display.bounds.y }
    const size = { width: bounds.width, height: bounds.height }
    const now = spotCost(grid, display.bounds, { ...from, ...size }, from)
    const best = bestSpot(grid, display.bounds, size, from)
    log.log(`moving off the menus of ${session.app} (menu under her ${Math.round(now.menu * 100)}% → ${Math.round(best.menu * 100)}%)`)
    await glide({ x: display.bounds.x + best.x, y: display.bounds.y + best.y })
  }

  async function start(app: string, display: Display) {
    const bounds = window.getBounds()
    session = { app, display, before: { x: bounds.x, y: bounds.y }, ownerSpot: false, moved: settings.enabled, away: 0 }
    setWanderPaused('smart-spot', true)
    // Game mode: she draws fewer frames while a full-screen app is in front, so the game keeps its speed.
    params.context.emit(electronGameFocus, { active: true })
    setMouseThroughGameMode(true)
    if (!settings.enabled) {
      log.log(`${app} fills the screen: game mode, she stays where she is`)
      return
    }
    const saved = settings.spots[app]
    if (saved) {
      // A spot from another screen size keeps its place in proportion.
      const x = Math.round(saved.x / saved.width * display.bounds.width)
      const y = Math.round(saved.y / saved.height * display.bounds.height)
      session.ownerSpot = true
      log.log(`${app} fills the screen: going to the owner's spot`)
      await glide({ x: display.bounds.x + Math.min(x, display.bounds.width - bounds.width), y: display.bounds.y + Math.min(y, display.bounds.height - bounds.height) })
      return
    }
    log.log(`${app} fills the screen: looking for a free spot`)
    await findSpot()
  }

  async function end() {
    const ended = session
    session = undefined
    setWanderPaused('smart-spot', false)
    params.context.emit(electronGameFocus, { active: false })
    setMouseThroughGameMode(false)
    if (ended?.moved && !window.isDestroyed()) {
      log.log(`${ended.app} is gone: going back`)
      await glide(ended.before)
    }
  }

  /** Notices the owner's drag during the app, and keeps that spot for the app. */
  async function watchForDrag() {
    if (!session?.moved)
      return
    const bounds = window.getBounds()
    if (isWanderPausedBesides('smart-spot') || !session.placed) {
      // A throw, a nap, or a prank moves her now. Where she ends up is not the owner's choice.
      session.placed = { x: bounds.x, y: bounds.y }
      return
    }
    if (Math.hypot(bounds.x - session.placed.x, bounds.y - session.placed.y) <= OWNER_MOVE)
      return
    const { display, app } = session
    session.placed = { x: bounds.x, y: bounds.y }
    session.ownerSpot = true
    settings.spots[app] = { x: bounds.x - display.bounds.x, y: bounds.y - display.bounds.y, width: display.bounds.width, height: display.bounds.height }
    await save()
    log.log(`the owner picked her spot for ${app}`)
    bubbleSay('Okay, I\'ll sit here for this one.', 2500)
  }

  async function tick() {
    const app = await front()
    if (!app || window.isDestroyed() || !window.isVisible())
      return
    // A click on her own window keeps everything as it is.
    if (app.name.toLowerCase() === ownName)
      return
    // The Windows desktop and the Start menu also fill the screen, but they are not apps to sit out of the way of.
    const display = NOT_APPS.has(app.name.toLowerCase()) ? undefined : filledDisplay(app)
    const herDisplay = screen.getDisplayMatching(window.getBounds())
    if (display && display.id === herDisplay.id) {
      if (session?.app !== app.name) {
        if (session)
          await end()
        await start(app.name, display)
        return
      }
      session.away = 0
      await watchForDrag()
      return
    }
    if (session && ++session.away >= AWAY_POLLS)
      await end()
  }

  function loop() {
    if (stopped)
      return
    void tick()
      .catch(error => log.warn(`smart spot check failed: ${errorMessageFrom(error)}`))
      .finally(() => {
        if (!stopped)
          timer = setTimeout(loop, POLL_MS)
      })
  }

  const unregister = registerMode('smartSpot', {
    get: () => settings.enabled,
    set: async (on) => {
      if (on === settings.enabled)
        return
      settings.enabled = on
      await save().catch(error => log.warn(`could not save smart spot: ${errorMessageFrom(error)}`))
    },
  })

  defineInvokeHandler(params.context, electronSmartSpot, async (request) => {
    let changed = false
    if (request?.enabled !== undefined && request.enabled !== settings.enabled) {
      settings.enabled = request.enabled
      changed = true
    }
    if (request?.forget) {
      settings.spots = {}
      if (session)
        session.ownerSpot = false
      changed = true
    }
    if (changed)
      await save().catch(error => log.warn(`could not save smart spot: ${errorMessageFrom(error)}`))
    return { enabled: settings.enabled, apps: Object.keys(settings.spots) }
  })

  void (async () => {
    if (existsSync(SETTINGS_FILE))
      settings = parse(settingsSchema, JSON.parse(await readFile(SETTINGS_FILE, 'utf8')))
  })()
    .catch(error => log.warn(`could not read smart spot: ${errorMessageFrom(error)}`))
    .finally(loop)

  return () => {
    unregister()
    stopped = true
    clearTimeout(timer)
    shell.stop()
    setWanderPaused('smart-spot', false)
  }
}
