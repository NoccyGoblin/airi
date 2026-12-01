import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { env } from 'node:process'
import { promisify } from 'node:util'

import { useLogg } from '@guiiai/logg'
import { errorMessageFrom } from '@moeru/std'
import { format } from 'date-fns'
import { app } from 'electron'
import { number, object, optional, parse, string } from 'valibot'

import { FAIRY_DATA_DIR } from '../memory-files'
import { isGameMode } from '../mouse-through'
import { backupDrive, backupDue, backupsToDelete } from './plan'

/**
 * FAIRY: a daily backup of everything that makes her who she is, on another drive, so a broken system drive cannot
 * take her away:
 *
 * - From `fairy-data`: memories, character cards, reactions, settings, the phone pairing, the app signing key, and the
 *   voice samples. The downloaded models, the logs, and the built phone app stay out, because they come back by
 *   themselves.
 * - From the app's own storage: her chats, her settings, and her imported model (IndexedDB, Local Storage, File
 *   System, and model-assets).
 *
 * Each day gets a folder, and the newest few stay. `fairy-data/backup.json` names the folder. It never runs during a
 * game. A file in use, such as a database lock, is skipped.
 */

const log = useLogg('fairy-backup').useGlobalConfig()
const run = promisify(execFile)
const SETTINGS_FILE = join(FAIRY_DATA_DIR, 'backup.json')
const FIRST_CHECK_MS = 3 * 60_000
const CHECK_EVERY_MS = 60 * 60_000
const BACKUP_EVERY_MS = 20 * 60 * 60_000
/** The parts of the app storage that hold her chats, settings, and model. */
const APP_STORAGE_PARTS = ['IndexedDB', 'Local Storage', 'File System', 'model-assets']
/** Folders of `fairy-data` that come back by themselves. */
const SKIP_FOLDERS = ['models', 'logs']
const SKIP_FILES = ['fairy-phone.apk', 'LOCK', '*.lock']

const settingsSchema = object({
  folder: optional(string()),
  keep: optional(number(), 7),
  lastAt: optional(number(), 0),
})

const README = `These are daily backups of the companion, one folder per day.

To bring her back:
1. Quit her (right-click her, Quit AIRI).
2. Copy the "fairy-data" folder of a backup into the project folder, next to start-lumi.vbs.
3. Copy the folders in "app-storage" into %APPDATA%\\@proj-airi\\stage-tamagotchi, and replace what is there.
4. Start her again.
`

async function fixedDrives() {
  const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" | ForEach-Object { "$($_.DeviceID)|$($_.FreeSpace)" }'], { windowsHide: true })
  return stdout.split(/\r?\n/).map(line => line.trim().split('|')).filter(([id]) => id).map(([id, free]) => ({ id, freeBytes: Number(free) || 0 }))
}

/** Copies a folder with robocopy. Exit codes below 8 mean success. */
async function copyFolder(from: string, to: string, extra: string[]) {
  try {
    await run('robocopy', [from, to, '/E', '/R:0', '/W:0', '/NP', '/NFL', '/NDL', '/NJH', '/NJS', ...extra], { windowsHide: true, maxBuffer: 16 * 1024 * 1024 })
  }
  catch (error) {
    const code = (error as { code?: unknown }).code
    if (typeof code !== 'number' || code >= 8)
      throw error
  }
}

export function createBackupService() {
  let settings = parse(settingsSchema, {})
  let running = false
  let timer: ReturnType<typeof setTimeout> | undefined

  async function save() {
    await writeFile(SETTINGS_FILE, `${JSON.stringify(settings, null, 2)}\n`)
  }

  /** The backup folder from the settings, or a new one on the other drive with the most free space. */
  async function folder(): Promise<string> {
    if (settings.folder)
      return settings.folder
    const drive = backupDrive(await fixedDrives(), env.SystemDrive ?? 'C:')
    const chosen = drive ? `${drive.id}\\Lumi backups` : join(app.getPath('documents'), 'Lumi backups')
    settings = { ...settings, folder: chosen }
    await save()
    log.log(`backups go to ${chosen}`)
    return chosen
  }

  async function backUp() {
    const root = await folder()
    const target = join(root, format(new Date(), 'yyyy-MM-dd'))
    const started = Date.now()
    await mkdir(target, { recursive: true })
    await writeFile(join(root, 'README.txt'), README)
    await copyFolder(FAIRY_DATA_DIR, join(target, 'fairy-data'), ['/XD', ...SKIP_FOLDERS.map(name => join(FAIRY_DATA_DIR, name)), '/XF', ...SKIP_FILES])
    const storage = app.getPath('userData')
    for (const part of APP_STORAGE_PARTS) {
      if (existsSync(join(storage, part)))
        await copyFolder(join(storage, part), join(target, 'app-storage', part), ['/XF', ...SKIP_FILES])
    }
    for (const old of backupsToDelete(await readdir(root), settings.keep))
      await rm(join(root, old), { recursive: true, force: true })
    settings = { ...settings, lastAt: Date.now() }
    await save()
    log.log(`backed up to ${target} in ${Math.round((Date.now() - started) / 1000)} s`)
  }

  async function check() {
    if (running || isGameMode() || !backupDue(settings.lastAt, Date.now(), BACKUP_EVERY_MS))
      return
    running = true
    try {
      await backUp()
    }
    catch (error) {
      log.warn(`backup failed: ${errorMessageFrom(error)}`)
    }
    finally {
      running = false
    }
  }

  function loop() {
    void check().finally(() => {
      timer = setTimeout(loop, CHECK_EVERY_MS)
    })
  }

  void (async () => {
    if (existsSync(SETTINGS_FILE))
      settings = parse(settingsSchema, JSON.parse(await readFile(SETTINGS_FILE, 'utf8')))
  })()
    .catch(error => log.warn(`could not read the backup settings: ${errorMessageFrom(error)}`))
    .finally(() => {
      // Later than the start, so the backup does not slow her down while she loads.
      timer = setTimeout(loop, FIRST_CHECK_MS)
    })

  return () => clearTimeout(timer)
}
